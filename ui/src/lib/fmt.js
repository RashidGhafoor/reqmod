export function bytes(n) {
    if (n == null || n === 0) return '—';
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10240 ? 1 : 0)} kB`;
    return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

export function ms(n) {
    if (n == null) return '…';
    if (n < 1000) return `${n} ms`;
    return `${(n / 1000).toFixed(n < 10000 ? 2 : 1)} s`;
}

export function clock(t) {
    return new Date(t).toLocaleTimeString([], {hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false});
}

export function statusClass(rec) {
    if (rec.error) return 'bad';
    if (rec.status == null) return 'dim';
    if (rec.status >= 500) return 'bad';
    if (rec.status >= 400) return 'warn';
    return 'mut'; // success is the normal case: keep it quiet so errors and rules stand out
}

export function statusText(rec) {
    if (rec.error) return rec.error.startsWith('Blocked') || rec.error === 'net::ERR_BLOCKED_BY_CLIENT' ? 'blocked' : 'failed';
    return rec.status == null ? '…' : String(rec.status);
}

// Pretty-print JSON when it parses; large bodies are left as-is to stay snappy.
export function pretty(text) {
    if (text == null) return {text: '', json: false};
    if (text.length > 3_000_000) return {text, json: false};
    const t = text.trimStart();
    if (t[0] !== '{' && t[0] !== '[') return {text, json: false};
    try { return {text: JSON.stringify(JSON.parse(text), null, 2), json: true}; } catch { return {text, json: false}; }
}

export function hostPath(url) {
    try { const u = new URL(url); return {host: u.host, path: u.pathname + u.search}; } catch { return {host: '', path: url}; }
}

export const KIND_LABEL = {doc: 'Doc', api: 'API', graphql: 'GraphQL', js: 'JS', css: 'CSS', media: 'Media', ws: 'WS', other: 'Other'};
