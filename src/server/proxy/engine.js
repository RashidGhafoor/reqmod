// ReqMod's interception engine: a local HTTP(S) proxy that the launched Chrome
// is pointed at (--proxy-server). Nothing is attached to the browser, so pages
// see a completely normal Chrome. HTTPS is decrypted with ReqMod's own CA, which
// only that Chrome trusts. Human-verification hosts are tunnelled untouched.
import {EventEmitter} from 'node:events';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import tls from 'node:tls';
import zlib from 'node:zlib';

import {graphqlInfo} from '../rules/graphql.js';
import {matchingRules, needsRequestStage, needsResponseStage} from '../rules/match.js';
import {applyRequest, applyResponse} from '../rules/apply.js';
import {describe} from '../rules/presets.js';
import {noopLog} from '../log.js';

// Upstream TLS trusts Node's bundled roots plus the system store, which on this
// machine includes company roots (e.g. a corporate root CA) that Chrome trusts.
function defaultCAs() {
    const set = new Set(tls.rootCertificates);
    try { for (const c of tls.getCACertificates('system')) set.add(c); } catch { /* older Node */ }
    return [...set];
}
// Traffic that rules never change, whatever they match: changing it can only
// break login or verification, and it is never what you are testing.
const PROTECTED = [
    [u => u.pathname.startsWith('/cdn-cgi/challenge-platform/'), 'Cloudflare verification'],
    [u => /(^|\.)iesnare\.com$/.test(u.hostname), 'Anti-fraud device check (iovation)'],
    [u => /(^|\.)(recaptcha\.net)$/.test(u.hostname) || (/^www\.(google|gstatic)\.com$/.test(u.hostname) && u.pathname.startsWith('/recaptcha/')), 'reCAPTCHA'],
    [u => /(^|\.)hcaptcha\.com$/.test(u.hostname), 'hCaptcha'],
    [u => /(^|\.)(arkoselabs|funcaptcha)\.com$/.test(u.hostname), 'Arkose verification'],
];
export function protectedReason(url, {internal = false} = {}) {
    if (internal) return "Chrome's own background traffic";
    let u;
    try { u = new URL(url); } catch { return null; }
    for (const [test, reason] of PROTECTED) if (test(u)) return reason;
    return null;
}

const CF_COOKIES = /^(__cf_bm|cf_clearance|_cfuvid|__cflb|cf_chl_[\w-]*)$/i;

export const DEFAULT_BYPASS = [
    'challenges.cloudflare.com',
    'hcaptcha.com', '*.hcaptcha.com',
    'recaptcha.net', '*.recaptcha.net',
    'arkoselabs.com', '*.arkoselabs.com',
    'funcaptcha.com', '*.funcaptcha.com',
];

const HOP_BY_HOP = new Set(['connection', 'keep-alive', 'proxy-connection', 'proxy-authorization', 'proxy-authenticate', 'te', 'trailer', 'upgrade']);
const TEXTUAL = /json|text|javascript|ecmascript|xml|html|css|svg|x-www-form-urlencoded|graphql/i;
const FLUSH_MS = 100;
const MAX_BODY = 10 * 1024 * 1024;     // per response kept for the inspector
const BODY_BUDGET = 256 * 1024 * 1024; // all stored bodies together

const sleep = ms => new Promise(r => setTimeout(r, ms));
const pairs = raw => { const out = []; for (let i = 0; i < raw.length; i += 2) out.push([raw[i], raw[i + 1]]); return out; };
const flat = list => list.flatMap(([k, v]) => [k, v]);
const toObj = list => { const o = {}; for (const [k, v] of list) o[k] = o[k] === undefined ? v : `${o[k]}, ${v}`; return o; };
const hasHeader = (list, name) => list.some(([k]) => k.toLowerCase() === name);
const headerOf = (list, name) => list.find(([k]) => k.toLowerCase() === name)?.[1];

function decode(buf, encoding) {
    switch ((encoding || '').trim().toLowerCase()) {
    case 'gzip': case 'x-gzip': return zlib.gunzipSync(buf);
    case 'deflate': try { return zlib.inflateSync(buf); } catch { return zlib.inflateRawSync(buf); }
    case 'br': return zlib.brotliDecompressSync(buf);
    case 'zstd': return zlib.zstdDecompressSync(buf);
    default: return buf;
    }
}

function kindOf(dest, gql, mime) {
    if (gql) return 'graphql';
    switch (dest) {
    case 'document': return 'doc';
    case 'empty': return 'api';
    case 'script': case 'worker': case 'sharedworker': case 'serviceworker': return 'js';
    case 'style': return 'css';
    case 'image': case 'font': case 'video': case 'audio': case 'track': return 'media';
    case 'websocket': return 'ws';
    default:
        if (/json/i.test(mime || '')) return 'api';
        return 'other';
    }
}

const SUMMARY_KEYS = ['key', 'group', 'method', 'url', 'host', 'path', 'name', 'kind', 'status', 'statusText',
    'mime', 'size', 'startedAt', 'duration', 'error', 'modifiedBy', 'fromCache', 'protected', 'groupHost', 'resend', 'saved'];
export const summary = rec => Object.fromEntries(SUMMARY_KEYS.map(k => [k, rec[k]]));

export class ProxyEngine extends EventEmitter {
    // resolve: {hostname: ip} overrides (tests); upstreamCA: extra CA to trust upstream (tests)
    // hideBrowserTraffic: don't list Chrome's own background requests (updates,
    // dictionaries, sync). Those are 'Sec-Fetch-Site: none' without being a
    // navigation; requests made by pages never are.
    constructor({store, ca, bypass = DEFAULT_BYPASS, upstreamCA = null, resolve = {}, maxRecords = 5000, hideBrowserTraffic = true, log = noopLog, isPaused = () => false}) {
        super();
        this.log = log;
        this.isPaused = isPaused;
        this.hideBrowserTraffic = hideBrowserTraffic;
        this.store = store;
        this.ca = ca;
        this.bypass = bypass.map(h => h.toLowerCase());
        this.resolveMap = resolve;
        this.maxRecords = maxRecords;
        // Built once: parsing ~300 root certificates takes ~40 ms of blocked CPU,
        // and passing `ca` per connection made Node redo it for every new connection.
        this.upstreamTLS = tls.createSecureContext({ca: upstreamCA ? [...defaultCAs(), upstreamCA] : defaultCAs()});
        this.recs = new Map();
        this.groups = new Map();
        this.lastGroup = null;
        this.groupSeq = 0;
        this.seq = 0;
        this.recording = true;
        this.dirty = new Set();
        this.flushTimer = null;
        this.bodyBytes = 0;
        this.sockets = new Set();
        this.contexts = new Map();
        this.agents = {
            http: new http.Agent({keepAlive: true, maxSockets: 64}),
            https: new https.Agent({keepAlive: true, maxSockets: 64}),
        };
    }

    // ---- lifecycle --------------------------------------------------------

    async start(port = 0) {
        const track = s => { this.sockets.add(s); s.on('close', () => this.sockets.delete(s)); };
        this.server = http.createServer((req, res) => this._handle(req, res, null));
        this.server.on('connect', (req, socket, head) => this._onConnect(req, socket, head));
        this.server.on('upgrade', (req, socket, head) => this._onUpgrade(req, socket, head, null));
        this.server.on('connection', track);
        this.server.on('clientError', (_e, socket) => socket.destroy());
        // Decrypted HTTPS requests are fed into this (non-listening) server
        this.mitm = http.createServer((req, res) => this._handle(req, res, req.socket.reqmodTarget));
        this.mitm.on('upgrade', (req, socket, head) => this._onUpgrade(req, socket, head, socket.reqmodTarget));
        this.mitm.on('clientError', (_e, socket) => socket.destroy());
        await new Promise((resolve, reject) => {
            this.server.once('error', reject);
            this.server.listen(port, '127.0.0.1', resolve);
        });
        this.port = this.server.address().port;
        return this.port;
    }

    stop() {
        clearTimeout(this.flushTimer);
        this.server?.close();
        for (const s of this.sockets) s.destroy();
        this.agents.http.destroy();
        this.agents.https.destroy();
    }

    // ---- public API (same shape the UI already uses) ------------------------

    records() { return [...this.recs.values()]; }
    groupList() { return [...this.groups.values()]; }
    setRecording(on) { this.recording = !!on; }
    lastSite() { return this.groups.get(this.lastGroup)?.host ?? null; }

    clear() {
        this.recs.clear();
        this.groups.clear();
        this.lastGroup = null;
        this.dirty.clear();
        this.bodyBytes = 0;
        this.emit('cleared');
    }

    detail(key) {
        const r = this.recs.get(key);
        return r && {...summary(r), reqHeaders: r.reqHeaders, resHeaders: r.resHeaders, hasPostData: !!r.reqBody?.length,
            reqHeadersOriginal: r.reqHeadersOriginal ?? null,
            headerMarks: {req: r.marks?.req || {}, res: r.marks?.res || {}},
            removedHeaders: {req: r.removed?.req || {}, res: r.removed?.res || {}}};
    }

    async getBody(key) {
        const r = this.recs.get(key);
        if (!r) throw new Error('Request no longer in the list');
        const out = {body: null, base64: false, original: r.original ?? null, postData: null, truncated: !!r.truncated};
        if (r.reqBody?.length) out.postData = r.reqBody.toString('utf8');
        if (r.reqBodyOriginal) out.originalPostData = r.reqBodyOriginal.toString('utf8');
        if (r.resBody) {
            let buf = r.resBody;
            if (r.resEncoding) { try { buf = decode(buf, r.resEncoding); } catch { /* show raw */ } }
            if (TEXTUAL.test(r.mime || '') || (!r.mime && isProbablyText(buf))) out.body = buf.toString('utf8');
            else { out.body = buf.toString('base64'); out.base64 = true; }
        }
        return out;
    }

    // ---- Saved requests -----------------------------------------------------

    // Everything needed to show the request again later, as plain JSON.
    async snapshot(key) {
        const r = this.recs.get(key);
        if (!r) throw new Error('Request no longer in the list');
        const b = await this.getBody(key);
        return {
            method: r.method, url: r.url, name: r.name, kind: r.kind, status: r.status, statusText: r.statusText,
            mime: r.mime, size: r.size, duration: r.duration, error: r.error, startedAt: r.startedAt,
            reqHeaders: r.reqHeaders || {}, resHeaders: r.resHeaders || null,
            postData: b.postData, body: b.body, base64: b.base64,
        };
    }

    // Puts a saved request back into the list (under the current page load).
    // Restoring the same one again while it's still listed reuses that entry.
    restore(saved) {
        for (const r of this.recs.values()) if (r.savedId && r.savedId === saved.id) return r.key;
        let u;
        try { u = new URL(saved.url); } catch { throw new Error('Saved request has an invalid URL'); }
        const rec = {
            key: `p${++this.seq}`, group: this.lastGroup, groupHost: this.groups.get(this.lastGroup)?.host ?? u.host,
            method: saved.method, url: u.href, host: u.host, path: u.pathname + u.search, name: saved.name || u.pathname,
            kind: saved.kind || 'other', status: saved.status ?? null, statusText: saved.statusText || '', mime: saved.mime || '',
            size: saved.size || 0, startedAt: Date.now(), duration: saved.duration ?? null, error: saved.error ?? null,
            modifiedBy: [], fromCache: false, saved: true, savedId: saved.id ?? null,
            reqHeaders: saved.reqHeaders || {}, resHeaders: saved.resHeaders || null,
            reqBody: saved.postData ? Buffer.from(saved.postData, 'utf8') : null,
        };
        this.recs.set(rec.key, rec);
        if (saved.body != null) this._storeBody(rec, Buffer.from(saved.body, saved.base64 ? 'base64' : 'utf8'), null);
        this._touch(rec);
        return rec.key;
    }

    // ---- Edit & resend --------------------------------------------------------

    // Sends one request from ReqMod itself (rules are not applied). With fromKey,
    // the result replaces that entry in place (its first version is kept as the
    // original to compare against); otherwise a new entry is listed.
    // Resolves with the entry's key.
    resend({fromKey, method, url, headers = [], body = ''}) {
        let u;
        try { u = new URL(url); } catch { return Promise.reject(new Error('Invalid URL')); }
        if (!['http:', 'https:'].includes(u.protocol)) return Promise.reject(new Error('Only http and https can be resent'));
        const from = fromKey ? this.recs.get(fromKey) : null;
        const payload = Buffer.from(body || '', 'utf8');
        const skip = new Set([...HOP_BY_HOP, 'host', 'content-length', 'transfer-encoding']);
        const list = headers.filter(([k]) => k && !skip.has(String(k).toLowerCase())).map(([k, v]) => [String(k), String(v)]);
        list.unshift(['Host', u.host]);
        if (payload.length || !['GET', 'HEAD'].includes(method)) list.push(['Content-Length', String(payload.length)]);
        const postText = payload.length ? payload.toString('utf8') : undefined;
        const gql = graphqlInfo(method, u.href, postText);
        let name;
        try { name = gql ? gql.operation : describe({method, url: u.href, postData: postText}); } catch { name = u.href; }
        if (from) return this._resendInto(from, {method, u, list, payload});
        const group = this.lastGroup;
        const rec = {
            key: `p${++this.seq}`, group, groupHost: this.groups.get(group)?.host ?? null,
            method, url: u.href, host: u.host, path: u.pathname + u.search, name,
            kind: kindOf(null, gql, null), status: null, statusText: '', mime: '', size: 0,
            startedAt: Date.now(), duration: null, error: null, modifiedBy: [], fromCache: false, resend: true,
            reqHeaders: toObj(list), resHeaders: null, reqBody: payload.length ? payload : null,
        };
        this.recs.set(rec.key, rec);
        this._touch(rec);
        return this._send(rec, {method, u, list, payload});
    }

    async _resendInto(rec, {method, u, list, payload}) {
        // keep what the page originally sent and received, once, to compare against
        if (!rec.resent) {
            rec.resent = true;
            if (!rec.reqBodyOriginal) rec.reqBodyOriginal = rec.reqBody ?? Buffer.alloc(0);
            rec.reqHeadersOriginal = rec.reqHeaders || {};
            try {
                const b = await this.getBody(rec.key);
                rec.original = b.body != null && !b.base64 ? b.body : null;
            } catch { rec.original = null; }
        }
        rec.resend = true;
        rec.reqHeaders = toObj(list);
        rec.reqBody = payload.length ? payload : null;
        rec.marks = null;
        rec.removed = null;
        rec.error = null;
        return this._send(rec, {method, u, list, payload});
    }

    _send(rec, {method, u, list, payload}) {
        this.log('resend', {method, url: shortUrl(u.href)});
        const t0 = Date.now();
        return new Promise(resolve => {
            const secure = u.protocol === 'https:';
            const done = () => { rec.duration = Date.now() - t0; this._touch(rec); resolve(rec.key); };
            const upReq = (secure ? https : http).request({
                host: this._resolve(u.hostname), port: Number(u.port) || (secure ? 443 : 80),
                method, path: u.pathname + u.search, headers: flat(list), setHost: false,
                agent: this.agents[secure ? 'https' : 'http'],
                ...(secure ? {servername: net.isIP(u.hostname) ? undefined : u.hostname, secureContext: this.upstreamTLS} : {}),
            });
            upReq.setTimeout(60000, () => upReq.destroy(new Error('Timed out after 60 s')));
            upReq.on('error', e => { rec.error = e.code || e.message; done(); });
            upReq.on('response', async up => {
                const upHeaders = pairs(up.rawHeaders);
                rec.status = up.statusCode;
                rec.statusText = up.statusMessage || '';
                rec.mime = (headerOf(upHeaders, 'content-type') || '').split(';')[0].trim();
                rec.resHeaders = toObj(upHeaders);
                const raw = await readAll(up).catch(() => Buffer.alloc(0));
                rec.size = raw.length;
                this._storeBody(rec, raw, headerOf(upHeaders, 'content-encoding'));
                done();
            });
            upReq.end(payload);
        });
    }

    // ---- CONNECT / TLS ----------------------------------------------------

    _bypassed(host) {
        host = host.toLowerCase();
        return this.bypass.some(b => (b.startsWith('*.') ? host.endsWith(b.slice(1)) : host === b));
    }

    _resolve(host) { return this.resolveMap[host] || host; }

    _onConnect(req, socket, head) {
        const [hostname, portStr] = splitHostPort(req.url);
        const port = Number(portStr) || 443;
        socket.on('error', () => {});
        if (this._bypassed(hostname)) {
            const t0 = Date.now();
            let upBytes = 0, downBytes = 0;
            this.log('tunnel.open', {host: hostname, port});
            const up = net.connect(port, this._resolve(hostname), () => {
                socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
                if (head?.length) up.write(head);
                up.pipe(socket);
                socket.pipe(up);
            });
            socket.on('data', c => { upBytes += c.length; });
            up.on('data', c => { downBytes += c.length; });
            up.on('error', e => { this.log('tunnel.error', {host: hostname, error: e.code || e.message}); socket.destroy(); });
            socket.on('close', () => {
                up.destroy();
                this.log('tunnel.close', {host: hostname, sent: upBytes, received: downBytes, ms: Date.now() - t0});
            });
            return;
        }
        socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
        if (head?.length) socket.unshift(head);
        const tlsSock = new tls.TLSSocket(socket, {
            isServer: true,
            secureContext: this._context(hostname),
            SNICallback: (name, cb) => { try { cb(null, this._context(name)); } catch (e) { cb(e); } },
            ALPNProtocols: ['http/1.1'],
        });
        tlsSock.reqmodTarget = {hostname, port};
        tlsSock.on('error', e => {
            // e.g. "alert unknown ca": Chrome did not trust ReqMod's certificate
            this.log('tls.client_error', {host: hostname, error: e.code || e.message});
            socket.destroy();
        });
        this.mitm.emit('connection', tlsSock);
    }

    _context(host) {
        if (!this.contexts.has(host)) {
            if (this.contexts.size > 2000) this.contexts.delete(this.contexts.keys().next().value);
            this.contexts.set(host, tls.createSecureContext(this.ca.certFor(host)));
        }
        return this.contexts.get(host);
    }

    // ---- HTTP requests ----------------------------------------------------

    async _handle(req, res, target) {
        const secure = !!target;
        let url, hostname, port;
        try {
            if (secure) {
                hostname = target.hostname;
                port = target.port;
                // The CONNECT target is authoritative; the Host header can't redirect us
                const h = hostname.includes(':') ? `[${hostname}]` : hostname;
                url = `https://${port === 443 ? h : `${h}:${port}`}${req.url}`;
            } else {
                const u = new URL(req.url);
                if (u.protocol !== 'http:') throw new Error('bad url');
                url = u.href;
                hostname = u.hostname;
                port = Number(u.port) || 80;
            }
        } catch {
            res.writeHead(400, {'content-type': 'text/plain'}).end('ReqMod proxy: bad request');
            return;
        }
        const u = new URL(url);
        const pathAndQuery = u.pathname + u.search;

        const reqBody = await readAll(req).catch(() => null);
        if (reqBody === null) return;
        const postText = reqBody.length && reqBody.length < 4 * 1024 * 1024 ? reqBody.toString('utf8') : undefined;
        let headerList = pairs(req.rawHeaders).filter(([k]) => !HOP_BY_HOP.has(k.toLowerCase()));

        const internal = this.hideBrowserTraffic && isBrowserInternal(headerList, secure);
        const fromPage = !internal;
        const guard = protectedReason(url, {internal});
        const rules = guard || this.isPaused() ? [] : matchingRules(this.store.rules(), {
            method: req.method, url, postData: postText,
            dest: headerOf(headerList, 'sec-fetch-dest'), accept: headerOf(headerList, 'accept'),
        });
        const rec = this.recording && fromPage ? this._newRecord(req, url, u, headerList, reqBody, postText) : null;
        if (rec && guard) rec.protected = guard;

        // Request stage
        const reqRules = rules.filter(needsRequestStage);
        let body = reqBody;
        if (reqRules.length) {
            const a = applyRequest(reqRules, {headers: toObj(headerList), postData: postText});
            if (a.delayMs) await sleep(a.delayMs);
            this._applied(rec, a.applied);
            if (a.block) {
                if (rec) { rec.error = 'Blocked by rule'; rec.duration = Date.now() - rec.startedAt; this._touch(rec); }
                req.socket.destroy();
                return;
            }
            if (a.headers) {
                if (rec) this._markHeaders(rec, 'req', reqRules.filter(r => a.applied.includes(r.id)), headerList);
                headerList = Object.entries(a.headers).map(([k, v]) => [k, String(v)]);
                if (rec) rec.reqHeaders = toObj(headerList);   // show what was actually sent
            }
            if (a.postData !== undefined) {
                body = Buffer.from(a.postData, 'utf8');
                if (rec) { rec.reqBodyOriginal = reqBody; rec.reqBody = body; }   // show what was sent
            }
        }
        if (body !== reqBody || hasHeader(headerList, 'content-length')) {
            headerList = headerList.filter(([k]) => !['content-length', 'transfer-encoding'].includes(k.toLowerCase()));
            if (body.length || !['GET', 'HEAD'].includes(req.method)) headerList.push(['Content-Length', String(body.length)]);
        }

        const mod = secure ? https : http;
        const upReq = mod.request({
            host: this._resolve(hostname),
            port,
            method: req.method,
            path: pathAndQuery,
            headers: flat(headerList),
            setHost: false,
            agent: this.agents[secure ? 'https' : 'http'],
            ...(secure ? {servername: net.isIP(hostname) ? undefined : hostname, secureContext: this.upstreamTLS} : {}),
        });
        let finished = false;
        req.on('close', () => { if (!finished) upReq.destroy(); });

        upReq.on('error', e => {
            finished = true;
            this.log('upstream.error', {method: req.method, url: shortUrl(url), error: e.code || e.message});
            if (rec) { rec.error = e.code || e.message; rec.duration = Date.now() - rec.startedAt; this._touch(rec); }
            if (!res.headersSent) res.writeHead(502, {'content-type': 'text/plain'}).end(`ReqMod could not reach ${hostname}: ${e.message}`);
            else res.destroy();
        });

        upReq.on('response', async up => {
            const upHeaders = pairs(up.rawHeaders);
            const mime = (headerOf(upHeaders, 'content-type') || '').split(';')[0].trim();
            const encoding = headerOf(upHeaders, 'content-encoding');
            if (rec) {
                rec.status = up.statusCode;
                rec.statusText = up.statusMessage || '';
                rec.mime = mime;
                rec.resHeaders = toObj(upHeaders);
                if (rec.kind === 'other') rec.kind = kindOf(null, false, mime);
                this._touch(rec);
            }
            this._cloudflareSignals(url, up, upHeaders, fromPage);
            const resRules = up.statusCode >= 200 && up.statusCode !== 304 ? rules.filter(needsResponseStage) : [];
            try {
                if (resRules.length) await this._respondModified(up, res, upHeaders, encoding, resRules, rec);
                else await this._respondStream(up, res, upHeaders, encoding, rec);
            } catch {
                if (!res.headersSent) res.writeHead(502).end(); else res.destroy();
            } finally {
                finished = true;
                if (rec) { rec.duration = Date.now() - rec.startedAt; this._touch(rec); }
            }
        });

        upReq.end(body);
    }

    // Logs what Cloudflare tells us about this browser: challenges, blocks, and
    // its bot-management cookies being (re)set. This is what to read when
    // human verification starts failing.
    _cloudflareSignals(url, up, upHeaders, fromPage) {
        const server = (headerOf(upHeaders, 'server') || '').toLowerCase();
        if (server !== 'cloudflare' || !fromPage) return;
        const mitigated = headerOf(upHeaders, 'cf-mitigated');
        const cookies = upHeaders.filter(([k]) => k.toLowerCase() === 'set-cookie')
            .map(([, v]) => v.split('=')[0].trim()).filter(n => CF_COOKIES.test(n));
        if (!mitigated && !cookies.length && ![403, 429, 503].includes(up.statusCode)) return;
        this.log('cloudflare', {
            url: shortUrl(url), status: up.statusCode, mitigated: mitigated || undefined,
            ray: headerOf(upHeaders, 'cf-ray'), setCookies: cookies.length ? cookies : undefined,
        });
    }

    async _respondStream(up, res, upHeaders, encoding, rec) {
        res.writeHead(up.statusCode, up.statusMessage, flat(upHeaders.filter(([k]) => !HOP_BY_HOP.has(k.toLowerCase()))));
        const chunks = [];
        let size = 0;
        let truncated = false;
        up.on('data', c => {
            size += c.length;
            if (!rec) return;
            if (size <= MAX_BODY) chunks.push(c); else truncated = true;
        });
        up.pipe(res);
        await new Promise(resolve => { up.on('end', resolve); up.on('error', resolve); res.on('close', resolve); });
        if (rec) {
            rec.size = size;
            if (chunks.length) this._storeBody(rec, Buffer.concat(chunks), encoding);
            rec.truncated = truncated;
        }
    }

    async _respondModified(up, res, upHeaders, encoding, resRules, rec) {
        const raw = await readAll(up);
        const needsBody = resRules.some(r => r.actions.response.body);
        let text = '';
        if (needsBody) {
            try { text = decode(raw, encoding).toString('utf8'); } catch { text = ''; }
        }
        const out = applyResponse(resRules, {status: up.statusCode, headers: upHeaders.map(([name, value]) => ({name, value})), body: text});
        if (!out.applied.length) {
            // e.g. a patch rule on a non-JSON body: pass the original through
            res.writeHead(up.statusCode, up.statusMessage, flat(upHeaders.filter(([k]) => !HOP_BY_HOP.has(k.toLowerCase()))));
            res.end(raw);
            if (rec) { rec.size = raw.length; this._storeBody(rec, raw, encoding); }
            return;
        }
        this._applied(rec, out.applied);
        if (rec) this._markHeaders(rec, 'res', resRules.filter(r => out.applied.includes(r.id)), upHeaders);
        const bodyChanged = needsBody && out.body !== text;
        const payload = bodyChanged ? Buffer.from(out.body, 'utf8') : raw;
        let headers = out.headers.map(h => [h.name, h.value]).filter(([k]) => !HOP_BY_HOP.has(k.toLowerCase()));
        headers = headers.filter(([k]) => !['content-length', 'transfer-encoding'].includes(k.toLowerCase())
            && !(bodyChanged && k.toLowerCase() === 'content-encoding'));
        headers.push(['Content-Length', String(payload.length)]);
        res.writeHead(out.status, out.status === up.statusCode ? up.statusMessage : undefined, flat(headers));
        res.end(payload);
        if (rec) {
            if (out.status !== rec.status) rec.status = out.status;
            rec.resHeaders = toObj(headers);
            rec.size = payload.length;
            this._storeBody(rec, payload, bodyChanged ? null : encoding);
            if (bodyChanged) rec.original = text;
        }
    }

    // ---- WebSockets -------------------------------------------------------

    _onUpgrade(req, socket, head, target) {
        let hostname, port, secure, path;
        if (target) {
            ({hostname, port} = target);
            secure = true;
            path = req.url;
        } else {
            try {
                const u = new URL(req.url);
                hostname = u.hostname; port = Number(u.port) || 80; secure = false; path = u.pathname + u.search;
            } catch { socket.destroy(); return; }
        }
        socket.on('error', () => {});
        const defPort = secure ? 443 : 80;
        const url = `${secure ? 'wss' : 'ws'}://${port === defPort ? hostname : `${hostname}:${port}`}${path}`;
        const rec = this.recording ? this._newRecord(req, url, new URL(url), pairs(req.rawHeaders), Buffer.alloc(0), undefined, 'ws') : null;
        const onUp = () => {
            const lines = [`${req.method} ${path} HTTP/1.1`, ...pairs(req.rawHeaders).map(([k, v]) => `${k}: ${v}`), '', ''];
            up.write(lines.join('\r\n'));
            if (head?.length) up.write(head);
            up.pipe(socket);
            socket.pipe(up);
            if (rec) { rec.status = 101; rec.statusText = 'Switching Protocols'; rec.duration = Date.now() - rec.startedAt; this._touch(rec); }
        };
        const up = secure
            ? tls.connect({host: this._resolve(hostname), port, servername: net.isIP(hostname) ? undefined : hostname, secureContext: this.upstreamTLS, ALPNProtocols: ['http/1.1']}, onUp)
            : net.connect(port, this._resolve(hostname), onUp);
        up.on('error', e => {
            if (rec) { rec.error = e.code || e.message; this._touch(rec); }
            socket.destroy();
        });
        socket.on('close', () => up.destroy());
    }

    // ---- records ----------------------------------------------------------

    _newRecord(req, url, u, headerList, reqBody, postText, forcedKind) {
        const dest = (headerOf(headerList, 'sec-fetch-dest') || '').toLowerCase();
        const gql = graphqlInfo(req.method, url, postText);
        if (dest === 'document') {
            const g = {id: ++this.groupSeq, url, host: u.host, at: Date.now()};
            this.groups.set(g.id, g);
            this.lastGroup = g.id;
            this.emit('group', g);
        }
        let name;
        try { name = gql ? (gql.count > 1 ? `${gql.operation} +${gql.count - 1}` : gql.operation) : describe({method: req.method, url, postData: postText}); } catch { name = url; }
        const rec = {
            key: `p${++this.seq}`, group: this.lastGroup, groupHost: this.groups.get(this.lastGroup)?.host ?? null,
            method: req.method, url, host: u.host, path: u.pathname + u.search, name,
            kind: forcedKind || kindOf(dest, gql, null),
            status: null, statusText: '', mime: '', size: 0,
            startedAt: Date.now(), duration: null, error: null, modifiedBy: [], fromCache: false,
            reqHeaders: toObj(headerList), resHeaders: null, reqBody: reqBody?.length ? reqBody : null,
        };
        this.recs.set(rec.key, rec);
        while (this.recs.size > this.maxRecords) {
            const oldest = this.recs.values().next().value;
            this._dropBody(oldest);
            this.recs.delete(oldest.key);
            this.dirty.delete(oldest.key);
            this.emit('evicted', oldest.key);
        }
        this._touch(rec);
        return rec;
    }

    // Which headers the applied rules added, changed or removed (for the details view)
    _markHeaders(rec, side, rules, before) {
        const key = side === 'req' ? 'request' : 'response';
        const old = new Map(before.map(([k, v]) => [k.toLowerCase(), v]));
        const marks = (rec.marks ??= {})[side] ??= {};
        const removed = (rec.removed ??= {})[side] ??= {};
        for (const r of rules) {
            const act = r.actions?.[key];
            if (!act) continue;
            for (const name of act.removeHeaders || []) {
                const n = name.toLowerCase();
                if (old.has(n)) { marks[n] = 'removed'; removed[n] = old.get(n); }
            }
            for (const [name, value] of Object.entries(act.setHeaders || {})) {
                const n = name.toLowerCase();
                if (!old.has(n)) marks[n] = 'added';
                else if (String(old.get(n)) !== String(value)) marks[n] = 'changed';
                delete removed[n];
            }
        }
    }

    _applied(rec, ids) {
        if (!ids?.length) return;
        this.store.bumpHits(ids);
        this.emit('rules-hit', ids);
        if (rec) { rec.modifiedBy = [...new Set([...rec.modifiedBy, ...ids])]; this._touch(rec); }
    }

    _storeBody(rec, buf, encoding) {
        this._dropBody(rec);
        rec.resBody = buf;
        rec.resEncoding = encoding || null;
        this.bodyBytes += buf.length;
        // Over budget: forget the oldest bodies (the list entries stay)
        if (this.bodyBytes > BODY_BUDGET) {
            for (const r of this.recs.values()) {
                if (this.bodyBytes <= BODY_BUDGET * 0.8) break;
                if (r !== rec) this._dropBody(r);
            }
        }
    }

    _dropBody(rec) {
        if (rec?.resBody) { this.bodyBytes -= rec.resBody.length; rec.resBody = null; }
    }

    _touch(rec) {
        if (!this.recs.has(rec.key)) return;
        this.dirty.add(rec.key);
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

function readAll(stream) {
    return new Promise((resolve, reject) => {
        const chunks = [];
        stream.on('data', c => chunks.push(c));
        stream.on('end', () => resolve(Buffer.concat(chunks)));
        stream.on('error', reject);
        stream.on('aborted', () => reject(new Error('aborted')));
    });
}

function splitHostPort(s) {
    const m = /^\[([^\]]+)\]:(\d+)$/.exec(s) || /^([^:]+):(\d+)$/.exec(s);
    return m ? [m[1], m[2]] : [s, '443'];
}

function shortUrl(url) {
    try { const u = new URL(url); return u.origin + u.pathname; } catch { return url; }
}

function isBrowserInternal(headerList, secure) {
    const site = (headerOf(headerList, 'sec-fetch-site') || '').toLowerCase();
    const mode = (headerOf(headerList, 'sec-fetch-mode') || '').toLowerCase();
    // No Sec-Fetch headers: Chrome only omits them for plain-HTTP sites, and page
    // requests there still carry a Referer; Chrome's own downloads have neither.
    if (!site) return secure || !hasHeader(headerList, 'referer');
    if (site !== 'none') return false;
    // a real navigation targets a document or frame; Chrome's own downloads
    // (e.g. optimization-guide models) are 'navigate' with destination 'empty'
    const dest = (headerOf(headerList, 'sec-fetch-dest') || '').toLowerCase();
    return !(mode === 'navigate' && ['document', 'iframe', 'frame', 'embed', 'object'].includes(dest));
}

function isProbablyText(buf) {
    const n = Math.min(buf.length, 512);
    for (let i = 0; i < n; i++) if (buf[i] === 0) return false;
    return true;
}
