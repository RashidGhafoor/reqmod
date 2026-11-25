// Detects GraphQL requests and extracts a display/match name.
const OP_RE = /^\s*(?:query|mutation|subscription)\s+([A-Za-z_][\w]*)/;

function opOf(item) {
    if (!item || typeof item !== 'object') return null;
    if (typeof item.operationName === 'string' && item.operationName) return item.operationName;
    if (typeof item.query === 'string') return item.query.match(OP_RE)?.[1] ?? null;
    return null;
}
const looksGql = item => item && typeof item === 'object' &&
    ('query' in item || 'operationName' in item || item.extensions?.persistedQuery);

export function graphqlInfo(method, url, postData) {
    let u;
    try { u = new URL(url); } catch { return null; }
    const alias = u.searchParams.get('alias');
    const isGqlPath = /graphql/i.test(u.pathname);

    if (String(method).toUpperCase() === 'GET') {
        const q = u.searchParams.get('query');
        const name = u.searchParams.get('operationName') || q?.match(OP_RE)?.[1] || alias;
        return (q || alias) && (isGqlPath || q) ? {operation: name || 'anonymous', count: 1} : null;
    }

    let body;
    try { body = postData ? JSON.parse(postData) : undefined; } catch { body = undefined; }
    const items = Array.isArray(body) ? body : body !== undefined ? [body] : [];
    if (items.length && items.every(looksGql)) {
        return {operation: opOf(items[0]) || alias || 'anonymous', count: items.length};
    }
    if (alias && isGqlPath) return {operation: alias, count: 1};
    return null;
}
