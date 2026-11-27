// Client state. Records live in a raw (non-proxied) array that is replaced per
// animation frame, so thousands of rows stay cheap.
import {SvelteSet} from 'svelte/reactivity';

class Records {
    list = $state.raw([]);
    groups = $state.raw({});
}
export const R = new Records();

export const st = $state({
    connected: null,   // null until the first connection attempt finishes
    chrome: {state: 'stopped', site: null},
    settings: {urls: [], rulesPaused: false},
    rules: [],
    saved: [],         // saved requests (brief: id, name, method, url, status, savedAt)
    savedSel: null,
    page: 'traffic',   // 'traffic' | 'rules' | 'saved'
    focus: null,       // the site (page host) the list shows; null until a page has loaded
    selectedKey: null,
    kind: 'all',
    text: '',
    editor: null,      // {rule, isNew, source: {detail, body, original, base64}}
    palette: false,
    menu: null,        // {x, y, items, minWidth?} — the one open dropdown/context menu
    urlDialog: null,   // {id?, name, url} — save/edit a launch URL
    toast: null,       // {text, kind, action?: {label, run}}
    confirm: null,     // {title, body, okLabel, danger, run}
});
export const collapsed = new SvelteSet();

const index = new Map();
let queue = [];
let evictQ = new Set();
let scheduled = false;

function flush() {
    scheduled = false;
    let list = R.list;
    if (evictQ.size) {
        list = list.filter(r => !evictQ.has(r.key));
        evictQ = new Set();
        index.clear();
        list.forEach((r, i) => index.set(r.key, i));
    } else {
        list = list.slice();
    }
    for (const rec of queue) {
        const i = index.get(rec.key);
        if (i === undefined) { index.set(rec.key, list.length); list.push(rec); } else list[i] = rec;
    }
    queue = [];
    R.list = list;
}
const schedule = () => { if (!scheduled) { scheduled = true; requestAnimationFrame(flush); } };

export function setAll(records, groups) {
    queue = []; evictQ = new Set(); index.clear();
    records.forEach((r, i) => index.set(r.key, i));
    R.list = records;
    R.groups = Object.fromEntries(groups.map(g => [g.id, g]));
}
export function upsert(recs) { queue.push(...recs); schedule(); }
export function evict(keys) { for (const k of keys) evictQ.add(k); schedule(); }
export function addGroup(g) { R.groups = {...R.groups, [g.id]: g}; }
export function clearAll() { setAll([], []); st.selectedKey = null; }
export const byKey = key => { const i = index.get(key); return i === undefined ? null : R.list[i]; };

let toastTimer;
export function toast(text, kind = 'ok', action = null, ms = 3500) {
    clearTimeout(toastTimer);
    st.toast = {text, kind, action};
    toastTimer = setTimeout(() => { st.toast = null; }, ms);
}
