import {graphqlInfo} from './graphql.js';

export function matchFromRequest(req) {
    const u = new URL(req.url);
    const m = {host: u.host, pathContains: u.pathname, method: String(req.method).toUpperCase()};
    const g = graphqlInfo(req.method, req.url, req.postData);
    if (g && g.operation !== 'anonymous') m.graphqlOperation = g.operation;
    return m;
}

export const newId = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);

export function describe(req) {
    const g = graphqlInfo(req.method, req.url, req.postData);
    if (g) return g.operation;
    const parts = new URL(req.url).pathname.split('/').filter(Boolean);
    return parts.slice(-2).join('/') || '/';
}

export function makePreset(kind, req) {
    const g = graphqlInfo(req.method, req.url, req.postData);
    const label = describe(req);
    const base = {id: newId(), enabled: true, hits: 0, createdAt: Date.now(), match: matchFromRequest(req)};
    switch (kind) {
    case 'fail':
        return {...base, name: `${label} → 500`, actions: {response: {status: 500, body: {mode: 'replace', text: '{"error":"Injected by ReqMod"}'}, setHeaders: {'content-type': 'application/json'}}}};
    case 'delay':
        return {...base, name: `${label} · delay 3 s`, actions: {delayMs: 3000}};
    case 'empty':
        return {...base, name: `${label} · empty data`, actions: {response: {body: {mode: 'replace', text: g ? '{"data":null}' : '{}'}, setHeaders: {'content-type': 'application/json'}}}};
    case 'block':
        return {...base, name: `${label} · blocked`, actions: {block: true}};
    default:
        throw new Error(`unknown preset ${kind}`);
    }
}
