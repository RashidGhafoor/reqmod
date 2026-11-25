// User actions shared by the inspector, list shortcuts and command bar.
import {call} from './api.js';
import {st, toast, byKey} from './store.svelte.js';
import {newRuleFrom} from './rules.js';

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

export async function editResponse(key) {
    const rec = byKey(key);
    if (!rec) return;
    try {
        const d = await loadDetail(key);
        const existing = rec.modifiedBy.length === 1 ? st.rules.find(r => r.id === rec.modifiedBy[0]) : null;
        st.editor = existing
            ? {rule: clone(existing), isNew: false, source: d}
            : {rule: newRuleFrom(d.detail, d.postData), isNew: true, source: d};
    } catch (e) {
        toast(e.message, 'error');
    }
}

export function editRule(rule) {
    st.manager = false;
    st.editor = {rule: clone(rule), isNew: false, source: null};
}

export async function preset(kind, key) {
    try {
        const rule = await call('preset', {kind, key});
        toast(`Rule “${rule.name}” added`, 'ok', {label: 'Reload tab', run: () => run('reloadTab')});
    } catch (e) {
        toast(e.message, 'error');
    }
}

export function toggleRule(rule) {
    return run('toggleRule', {id: rule.id, enabled: !rule.enabled});
}

function clone(x) {
    return JSON.parse(JSON.stringify(x));
}
