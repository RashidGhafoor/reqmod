import {graphqlInfo} from './graphql.js';

const regexCache = new Map();
function regex(src) {
    if (!regexCache.has(src)) {
        let re = null;
        try { re = new RegExp(src); } catch { re = null; }
        regexCache.set(src, re);
    }
    return regexCache.get(src);
}

// What kind of request this is, for the "request type" condition.
// Chrome tells us via Sec-Fetch-Dest; Accept is the fallback for plain HTTP.
export const REQUEST_TYPES = ['page', 'api', 'asset'];
const OLD_TYPES = {script: 'asset', style: 'asset', media: 'asset', other: 'asset'};
export function requestType({dest, accept} = {}) {
    switch ((dest || '').toLowerCase()) {
    case 'document': case 'iframe': case 'frame': case 'embed': case 'object': return 'page';
    case 'empty': return 'api';
    case '': break;
    default: return 'asset';
    }
    if (/text\/html/i.test(accept || '')) return 'page';
    if (/json|graphql/i.test(accept || '')) return 'api';
    return 'asset';
}

// req: {method, url, postData?, dest?, accept?}
export function matches(rule, req) {
    const m = rule.match || {};
    let u;
    try { u = new URL(req.url); } catch { return false; }
    if (m.host && u.host.toLowerCase() !== m.host.toLowerCase()) return false;
    if (m.pathContains && !(u.pathname + u.search).includes(m.pathContains)) return false;
    if (m.method && String(req.method).toUpperCase() !== m.method.toUpperCase()) return false;
    if (m.urlRegex) {
        const re = regex(m.urlRegex);
        if (!re || !re.test(req.url)) return false;
    }
    if (m.bodyContains && !(req.postData || '').includes(m.bodyContains)) return false;
    if (Array.isArray(m.types) && m.types.length && !m.types.includes(requestType(req))) return false;
    if (m.graphqlOperation) {
        const g = graphqlInfo(req.method, req.url, req.postData);
        if (!g || g.operation !== m.graphqlOperation) return false;
    }
    return true;
}

export const matchingRules = (rules, req) => rules.filter(r => r.enabled && matches(r, req));

export const needsRequestStage = r => !!(r.actions?.request || r.actions?.block || r.actions?.delayMs);
export const needsResponseStage = r => !!r.actions?.response;

const wild = s => s.replace(/[\\*?]/g, c => '\\' + c);

function urlPattern(match = {}) {
    const host = match.host ? `*://${wild(match.host)}` : '';
    const path = match.pathContains ? `*${wild(match.pathContains)}` : '';
    return host || path ? `${host}${path}*` : '*';
}

// Fetch.enable patterns: only URLs that some enabled rule could touch get paused.
export function patternsFor(rules) {
    const out = new Map();
    for (const r of rules) {
        if (!r.enabled) continue;
        const urlP = urlPattern(r.match);
        if (needsRequestStage(r)) out.set(`Request ${urlP}`, {urlPattern: urlP, requestStage: 'Request'});
        if (needsResponseStage(r)) out.set(`Response ${urlP}`, {urlPattern: urlP, requestStage: 'Response'});
    }
    return [...out.values()];
}

// Empty strings mean "no condition"; strip them so the rule file says what it does
export function normalizeRule(rule) {
    const match = {};
    for (const [k, v] of Object.entries(rule.match || {})) {
        const val = typeof v === 'string' ? v.trim() : v;
        if (val === '' || val == null || (Array.isArray(val) && !val.length)) continue;
        match[k] = k === 'types' && Array.isArray(val)
            ? REQUEST_TYPES.filter(t => val.some(v => (OLD_TYPES[v] || v) === t))
            : val;
    }
    if (Array.isArray(match.types) && !match.types.length) delete match.types;
    return {...rule, match};
}

export const isCatchAll = rule => Object.keys(normalizeRule(rule).match).length === 0;
