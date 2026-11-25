// Session: attaches to every target of the launched Chrome, records network
// traffic, and routes paused requests to the interceptor.
import {EventEmitter} from 'node:events';
import {graphqlInfo} from './rules/graphql.js';
import {patternsFor} from './rules/match.js';
import {describe} from './rules/presets.js';
import {handlePaused} from './interceptor.js';

const NETWORK_TARGETS = new Set(['page', 'iframe', 'worker', 'service_worker', 'shared_worker']);
// Never attach to cross-site iframes (that's where human-verification widgets
// live, and they fail when a debugger is attached) or to Chrome's own UI.
// The page itself, its workers and service workers are still captured.
const ATTACH_FILTER = [
    {type: 'iframe', exclude: true}, {type: 'browser', exclude: true}, {type: 'tab', exclude: true},
    {type: 'browser_ui', exclude: true}, {type: 'other', exclude: true}, {},
];
const AUTO_ATTACH = {autoAttach: true, waitForDebuggerOnStart: true, flatten: true, filter: ATTACH_FILTER};
const FLUSH_MS = 100;
const WEB_URL = /^(https?|wss?):/i;
const INTERNAL = /^(chrome|chrome-untrusted|chrome-extension|devtools|edge):/i;
// Human-verification widgets fail when a debugger is attached to their frame,
// so ReqMod lets go of these targets entirely (the host page stays captured).
const HANDS_OFF = /^https?:\/\/([^/]*\.)?(challenges\.cloudflare\.com|hcaptcha\.com|recaptcha\.net|arkoselabs\.com|funcaptcha\.com)([:/]|$)|^https?:\/\/(www\.)?google\.com\/recaptcha\//i;
export const isHandsOff = url => HANDS_OFF.test((url || '').replace(/^blob:/, ''));

function kindOf(type, gql) {
    if (gql) return 'graphql';
    switch (type) {
    case 'Document': return 'doc';
    case 'XHR': case 'Fetch': case 'EventSource': return 'api';
    case 'Script': return 'js';
    case 'Stylesheet': return 'css';
    case 'Image': case 'Media': case 'Font': return 'media';
    case 'WebSocket': return 'ws';
    default: return 'other';
    }
}

const SUMMARY_KEYS = ['key', 'group', 'targetId', 'method', 'url', 'host', 'path', 'name', 'kind', 'type', 'status', 'statusText',
    'mime', 'size', 'startedAt', 'duration', 'error', 'modifiedBy', 'fromCache'];
export const summary = rec => Object.fromEntries(SUMMARY_KEYS.map(k => [k, rec[k]]));

export class Session extends EventEmitter {
    constructor(cdp, store, {maxRecords = 5000} = {}) {
        super();
        this.cdp = cdp;
        this.store = store;
        this.maxRecords = maxRecords;
        this.sessions = new Map();      // sessionId -> {targetId, type}
        this.recs = new Map();          // key -> record (insertion ordered = ring buffer)
        this.groups = new Map();        // id -> {id, url, at, targetId}
        this.currentGroup = new Map();  // page targetId -> group id
        this.lastGroup = null;
        this.pendingMods = new Map();   // key -> {applied, original}
        this.pages = new Map();         // targetId -> {targetId, url, title}
        this.recording = true;
        this.capturing = false;
        this.dirty = new Set();
        this.flushTimer = null;
        this.groupSeq = 0;
        this._onEvent = this._onEvent.bind(this);
    }

    // start() only lists tabs; nothing is attached until capture(true), so the
    // user can log in (and pass human verification) in an untouched browser.
    async start() {
        this.cdp.on('event', this._onEvent);
        await this.cdp.send('Target.setDiscoverTargets', {discover: true});
    }

    async capture(on) {
        on = !!on;
        if (on === this.capturing) return;
        this.capturing = on;
        if (on) {
            await this.cdp.send('Target.setAutoAttach', AUTO_ATTACH);
        } else {
            await this.cdp.send('Target.setAutoAttach', {autoAttach: false, waitForDebuggerOnStart: false, flatten: true});
            // Detaching a top-level session also drops its child workers
            const top = [...this.sessions].filter(([, s]) => !s.parent).map(([sid]) => sid);
            this.sessions.clear();
            await Promise.allSettled(top.map(sessionId => this.cdp.send('Target.detachFromTarget', {sessionId})));
        }
        this.emit('capture', on);
    }

    stop() {
        this.cdp.off('event', this._onEvent);
        clearTimeout(this.flushTimer);
    }

    // ---- public API -------------------------------------------------------

    records() { return [...this.recs.values()]; }
    groupList() { return [...this.groups.values()]; }
    tabs() { return [...this.pages.values()]; }

    detail(key) {
        const r = this.recs.get(key);
        return r && {...summary(r), reqHeaders: r.reqHeaders, resHeaders: r.resHeaders, hasPostData: r.hasPostData};
    }

    async getBody(key) {
        const r = this.recs.get(key);
        if (!r) throw new Error('Request no longer in the list');
        const out = {body: null, base64: false, original: r.original ?? null, postData: r.postData ?? null};
        if (r.hasPostData && out.postData == null) {
            out.postData = await this.cdp.send('Network.getRequestPostData', {requestId: r.requestId}, r.sessionId)
                .then(x => x.postData).catch(() => null);
        }
        if (r.finished && !r.error) {
            const b = await this.cdp.send('Network.getResponseBody', {requestId: r.requestId}, r.sessionId).catch(() => null);
            if (b) { out.body = b.body; out.base64 = b.base64Encoded; }
        }
        return out;
    }

    clear() {
        this.recs.clear();
        this.groups.clear();
        this.currentGroup.clear();
        this.lastGroup = null;
        this.dirty.clear();
        this.emit('cleared');
    }

    setRecording(on) { this.recording = !!on; }

    async refreshPatterns() {
        const patterns = patternsFor(this.store.rules());
        await Promise.allSettled([...this.sessions].map(([sid, s]) =>
            NETWORK_TARGETS.has(s.type) ? this._applyFetch(sid, patterns) : null));
    }

    // Open blank first, then navigate once we're listening, so the page's own
    // document request is captured too.
    async newTab(url = 'about:blank') {
        if (!this.capturing) return this.cdp.send('Target.createTarget', {url});
        const {targetId} = await this.cdp.send('Target.createTarget', {url: 'about:blank'});
        if (url === 'about:blank') return {targetId};
        const deadline = Date.now() + 3000;
        let sid;
        while (Date.now() < deadline) {
            sid = [...this.sessions].find(([, s]) => s.targetId === targetId && s.ready)?.[0];
            if (sid) break;
            await new Promise(r => setTimeout(r, 25));
        }
        await this.cdp.send('Page.navigate', {url}, sid);
        return {targetId};
    }

    // Without a targetId, reload the tab the user most recently loaded a page in.
    async reloadTab(targetId) {
        targetId ??= this.groups.get(this.lastGroup)?.targetId
            ?? [...this.pages.values()].reverse().find(p => !INTERNAL.test(p.url || ''))?.targetId;
        const entry = [...this.sessions].find(([, s]) => s.type === 'page' && (!targetId || s.targetId === targetId));
        if (entry) return this.cdp.send('Page.reload', {}, entry[0]);
        // Not capturing: attach just long enough to reload
        targetId ??= [...this.pages.values()].reverse().find(p => !INTERNAL.test(p.url || ''))?.targetId;
        if (!targetId) return;
        const {sessionId} = await this.cdp.send('Target.attachToTarget', {targetId, flatten: true});
        await this.cdp.send('Page.reload', {}, sessionId).finally(() => this.cdp.send('Target.detachFromTarget', {sessionId}).catch(() => {}));
    }

    // ---- internals --------------------------------------------------------

    _applyFetch(sid, patterns) {
        return patterns.length
            ? this.cdp.send('Fetch.enable', {patterns}, sid)
            : this.cdp.send('Fetch.disable', {}, sid);
    }

    // parentSid: the session that auto-attached this one (undefined = browser).
    // A child session can only be released through its parent.
    async _attach(sessionId, info, waiting, parentSid) {
        if (!NETWORK_TARGETS.has(info.type) || info.type === 'iframe'
            || (info.type !== 'page' && (isHandsOff(info.url) || INTERNAL.test(info.url || '')))) {
            if (waiting) await this.cdp.send('Runtime.runIfWaitingForDebugger', {}, sessionId).catch(() => {});
            await this.cdp.send('Target.detachFromTarget', {sessionId}, parentSid).catch(() => {});
            return;
        }
        if (!this.capturing) {
            if (waiting) await this.cdp.send('Runtime.runIfWaitingForDebugger', {}, sessionId).catch(() => {});
            await this.cdp.send('Target.detachFromTarget', {sessionId}, parentSid).catch(() => {});
            return;
        }
        this.sessions.set(sessionId, {targetId: info.targetId, type: info.type, parent: parentSid});
        const send = (m, p) => this.cdp.send(m, p, sessionId);
        const jobs = [];
        if (NETWORK_TARGETS.has(info.type)) {
            jobs.push(send('Network.enable', {maxPostDataSize: 1024 * 1024}));
            const patterns = patternsFor(this.store.rules());
            if (patterns.length) jobs.push(send('Fetch.enable', {patterns}));
        }
        if (info.type === 'page') jobs.push(send('Target.setAutoAttach', AUTO_ATTACH));
        await Promise.allSettled(jobs);
        const entry = this.sessions.get(sessionId);
        if (entry) entry.ready = true;
        if (waiting) await send('Runtime.runIfWaitingForDebugger').catch(() => {});
    }

    _onEvent(method, p, sid) {
        switch (method) {
        case 'Target.attachedToTarget':
            this._attach(p.sessionId, p.targetInfo, p.waitingForDebugger, sid);
            return;
        case 'Target.detachedFromTarget':
            this.sessions.delete(p.sessionId);
            return;
        case 'Target.targetCreated':
        case 'Target.targetInfoChanged':
            if (p.targetInfo.type === 'page') {
                this.pages.set(p.targetInfo.targetId, {targetId: p.targetInfo.targetId, url: p.targetInfo.url, title: p.targetInfo.title});
                this.emit('tabs', this.tabs());
            }
            return;
        case 'Target.targetDestroyed':
            if (this.pages.delete(p.targetId)) this.emit('tabs', this.tabs());
            return;
        case 'Fetch.requestPaused':
            handlePaused(this.cdp, sid, p, {
                rules: () => this.store.rules(),
                onApplied: (networkId, applied, original) => this._markModified(sid, networkId, applied, original),
            });
            return;
        case 'Network.requestWillBeSent': return this._onRequest(sid, p);
        case 'Network.responseReceived': return this._update(sid, p.requestId, r => {
            r.status = p.response.status;
            r.statusText = p.response.statusText;
            r.mime = p.response.mimeType;
            r.resHeaders = p.response.headers;
            r.fromCache = !!(p.response.fromDiskCache || p.response.fromServiceWorker || p.response.fromPrefetchCache);
        });
        case 'Network.loadingFinished': return this._update(sid, p.requestId, r => {
            r.size = p.encodedDataLength;
            r.duration = Math.round((p.timestamp - r.ts) * 1000);
            r.finished = true;
        });
        case 'Network.loadingFailed': return this._update(sid, p.requestId, r => {
            r.error = p.blockedReason ? `Blocked (${p.blockedReason})` : p.errorText;
            r.duration = Math.round((p.timestamp - r.ts) * 1000);
            r.finished = true;
        });
        default:
        }
    }

    _onRequest(sid, p) {
        const s = this.sessions.get(sid);
        if (!s) return;
        const key = `${sid}:${p.requestId}`;
        const prev = this.recs.get(key);
        if (prev && p.redirectResponse) {
            // Same requestId is reused for each redirect hop: archive the previous hop
            this.recs.delete(key);
            prev.key = `${key}~${p.timestamp}`;
            prev.status = p.redirectResponse.status;
            prev.resHeaders = p.redirectResponse.headers;
            prev.finished = true;
            prev.duration = Math.round((p.timestamp - prev.ts) * 1000);
            this._store(prev);
        }
        if (!this.recording || !WEB_URL.test(p.request.url) || this._internal(s, p)) return;

        if (p.type === 'Document' && s.type === 'page' && p.frameId === s.targetId) {
            const g = {id: ++this.groupSeq, url: p.request.url, at: Math.round(p.wallTime * 1000), targetId: s.targetId};
            this.groups.set(g.id, g);
            this.currentGroup.set(s.targetId, g.id);
            this.lastGroup = g.id;
            this.emit('group', g);
        }

        const {request} = p;
        let u;
        try { u = new URL(request.url); } catch { u = {host: '', pathname: request.url, search: ''}; }
        const gql = graphqlInfo(request.method, request.url, request.postData);
        const rec = {
            key, sessionId: sid, requestId: p.requestId, targetId: s.targetId,
            group: this.currentGroup.get(s.targetId) ?? this.lastGroup,
            method: request.method, url: request.url, host: u.host, path: u.pathname + u.search,
            name: gql ? (gql.count > 1 ? `${gql.operation} +${gql.count - 1}` : gql.operation) : safeDescribe(request),
            kind: kindOf(p.type, gql), type: p.type,
            status: null, statusText: '', mime: '', size: 0,
            startedAt: Math.round(p.wallTime * 1000), ts: p.timestamp, duration: null,
            error: null, modifiedBy: [], fromCache: false, finished: false,
            reqHeaders: request.headers, resHeaders: null,
            postData: request.postData, hasPostData: !!request.hasPostData,
        };
        const mod = this.pendingMods.get(key);
        if (mod) {
            this.pendingMods.delete(key);
            rec.modifiedBy = mod.applied;
            rec.original = mod.original;
        }
        this._store(rec);
    }

    // Chrome's own pages (new tab page, settings) make lots of noise; hide them
    _internal(s, p) {
        if (INTERNAL.test(p.initiator?.url || '') || INTERNAL.test(p.documentURL || '')) return true;
        const page = this.pages.get(s.targetId);
        return !!page && INTERNAL.test(page.url || '') && p.type !== 'Document';
    }

    _store(rec) {
        this.recs.set(rec.key, rec);
        while (this.recs.size > this.maxRecords) {
            const oldest = this.recs.keys().next().value;
            this.recs.delete(oldest);
            this.dirty.delete(oldest);
            this.emit('evicted', oldest);
        }
        this._touch(rec.key);
    }

    _update(sid, requestId, fn) {
        const r = this.recs.get(`${sid}:${requestId}`);
        if (!r) return;
        fn(r);
        this._touch(r.key);
    }

    _markModified(sid, networkId, applied, original) {
        if (!applied.length) return;
        this.store.bumpHits(applied);
        this.emit('rules-hit', applied);
        const key = `${sid}:${networkId}`;
        const r = this.recs.get(key);
        if (r) {
            r.modifiedBy = [...new Set([...r.modifiedBy, ...applied])];
            if (original != null) r.original = original;
            this._touch(key);
        } else {
            const m = this.pendingMods.get(key) || {applied: [], original: null};
            m.applied = [...new Set([...m.applied, ...applied])];
            if (original != null) m.original = original;
            this.pendingMods.set(key, m);
            if (this.pendingMods.size > 500) this.pendingMods.delete(this.pendingMods.keys().next().value);
        }
    }

    _touch(key) {
        this.dirty.add(key);
        if (!this.flushTimer) {
            this.flushTimer = setTimeout(() => {
                this.flushTimer = null;
                const recs = [...this.dirty].map(k => this.recs.get(k)).filter(Boolean).map(summary);
                this.dirty.clear();
                if (recs.length) this.emit('reqs', recs);
            }, FLUSH_MS);
        }
    }
}

function safeDescribe(request) {
    try { return describe(request); } catch { return request.url; }
}
