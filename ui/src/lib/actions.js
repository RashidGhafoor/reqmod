// User actions shared by the list, the details pane, menus and the command bar.
import {call} from './api.js';
import {st, toast, byKey, R} from './store.svelte.js';
import {newRuleFrom, previewMatch} from './rules.js';
import {makePreset} from '$shared/presets.js';

export const run = (m, p) => call(m, p).catch(e => { toast(e.message, 'error'); throw e; });

let detailCache = new Map();
export async function loadDetail(key, {fresh = false} = {}) {
    if (!fresh && detailCache.has(key)) return detailCache.get(key);
    const d = await call('getDetail', {key});
    if (detailCache.size > 50) detailCache.delete(detailCache.keys().next().value);
    // Bodies of finished requests never change, so they're safe to cache
    if (d.detail.status != null && d.body != null) detailCache.set(key, d);
    return d;
}
export const forgetDetail = key => detailCache.delete(key);

const PRESETS = new Set(['fail', 'delay', 'empty', 'block']);

// Opens the rule editor for a request. Nothing is saved until the user saves.
// focus: 'body' | 'status' | 'header' | 'reqBody' | 'fail' | 'delay' | 'empty' | 'block'
export async function openEditor(key, focus = 'body') {
    const rec = byKey(key);
    if (!rec || rec.protected) return;
    try {
        const d0 = await loadDetail(key);
        // rules work from the page's original request, not the already-changed one
        const d = {...d0, postData: d0.originalPostData ?? d0.postData};
        const req = {method: d.detail.method, url: d.detail.url, postData: d.postData ?? undefined};
        const existing = focus === 'body' && rec.modifiedBy.length === 1 ? st.rules.find(r => r.id === rec.modifiedBy[0]) : null;
        let rule;
        if (existing) rule = clone(existing);
        else if (PRESETS.has(focus)) rule = makePreset(focus, req);
        else rule = newRuleFrom(d.detail, d.postData);
        if (st.page === 'rules') st.page = 'traffic';
        st.selectedKey = key;
        st.editor = {rule, isNew: !existing, source: d, focus};
    } catch (e) {
        toast(e.message, 'error');
    }
}
export const editResponse = key => openEditor(key, 'body');

// Opening a rule from anywhere: use the newest matching request in the list as
// the live request to compare against, so edits are highlighted like they are
// when the rule is opened from that request.
export async function editRule(rule) {
    const r = clone(rule);
    let source = null;
    let best = null;
    for (const rec of R.list) {
        if (rec.saved || rec.protected || rec.status == null || !previewMatch(r, rec)) continue;
        if (!best || rec.startedAt > best.startedAt) best = rec;
    }
    if (best) {
        try {
            const d0 = await loadDetail(best.key);
            source = {...d0, postData: d0.originalPostData ?? d0.postData};
        } catch { source = null; }
    }
    st.editor = {rule: r, isNew: false, source, focus: null};
}

export function toggleRule(rule) {
    return run('toggleRule', {id: rule.id, enabled: !rule.enabled});
}

const sq = s => String(s).replace(/'/g, "'\\''");
export async function copyCurl(key) {
    try {
        const d = await loadDetail(key);
        const parts = [`curl '${sq(d.detail.url)}'`];
        if (d.detail.method !== 'GET') parts.push(`-X ${d.detail.method}`);
        for (const [k, v] of Object.entries(d.detail.reqHeaders || {}).sort(([a], [b]) => a.localeCompare(b))) parts.push(`-H '${sq(k)}: ${sq(v)}'`);
        if (d.postData) parts.push(`--data-raw '${sq(d.postData)}'`);
        await navigator.clipboard.writeText(parts.join(' \\\n  '));
        toast('Copied as cURL');
    } catch (e) { toast(e.message, 'error'); }
}

export async function saveRequest(key) {
    try {
        await call('saveRequest', {key});
        toast('Saved', 'ok', {label: 'Open Saved', run: () => { st.page = 'saved'; st.editor = null; }});
    } catch (e) { toast(e.message, 'error'); }
}

export async function copyUrl(key) {
    const rec = byKey(key);
    if (!rec) return;
    await navigator.clipboard.writeText(rec.url).catch(() => {});
    toast('URL copied');
}

// Items for right-click on a row and for the Modify ▾ menu
export function requestMenuItems(rec, {withCopy = true} = {}) {
    const locked = !!rec.protected;
    const ed = focus => () => openEditor(rec.key, focus);
    const items = [
        ...(locked ? [{note: `Protected · ${rec.protected}`}] : []),
        {label: 'Change response body…', hint: 'E', disabled: locked, run: ed('body')},
        {label: 'Change status code…', disabled: locked, run: ed('status')},
        {label: 'Add / remove header…', disabled: locked, run: ed('header')},
        ...(!['GET', 'HEAD', 'OPTIONS'].includes(rec.method) ? [{label: 'Change request body…', disabled: locked, run: ed('reqBody')}] : []),
        {sep: true},
        {label: 'Make it fail (500)', disabled: locked, run: ed('fail')},
        {label: 'Slow it down (3 s)', disabled: locked, run: ed('delay')},
        {label: 'Return empty data', disabled: locked, run: ed('empty')},
        {label: 'Block it', disabled: locked, run: ed('block')},
    ];
    if (withCopy) {
        items.push({sep: true},
            {label: 'Save request', disabled: !!rec.saved, run: () => saveRequest(rec.key)},
            {label: 'Copy as cURL', run: () => copyCurl(rec.key)},
            {label: 'Copy URL', run: () => copyUrl(rec.key)});
    }
    return items;
}

function clone(x) {
    return JSON.parse(JSON.stringify(x));
}
