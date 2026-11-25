// Minimal RFC 6902 subset (add / remove / replace) with JSON-pointer paths.
const esc = k => String(k).replace(/~/g, '~0').replace(/\//g, '~1');
const unesc = k => k.replace(/~1/g, '/').replace(/~0/g, '~');
const isObj = v => v !== null && typeof v === 'object';
const kind = v => (Array.isArray(v) ? 'array' : isObj(v) ? 'object' : 'scalar');

export function diff(a, b, path = '', ops = []) {
    if (kind(a) !== kind(b) || kind(a) === 'scalar') {
        if (!Object.is(a, b)) ops.push({op: 'replace', path, value: structuredClone(b)});
        return ops;
    }
    if (Array.isArray(a)) {
        const n = Math.min(a.length, b.length);
        for (let i = 0; i < n; i++) diff(a[i], b[i], `${path}/${i}`, ops);
        for (let i = a.length - 1; i >= b.length; i--) ops.push({op: 'remove', path: `${path}/${i}`});
        for (let i = a.length; i < b.length; i++) ops.push({op: 'add', path: `${path}/${i}`, value: structuredClone(b[i])});
        return ops;
    }
    for (const k of Object.keys(a)) {
        if (!(k in b)) ops.push({op: 'remove', path: `${path}/${esc(k)}`});
        else diff(a[k], b[k], `${path}/${esc(k)}`, ops);
    }
    for (const k of Object.keys(b)) {
        if (!(k in a)) ops.push({op: 'add', path: `${path}/${esc(k)}`, value: structuredClone(b[k])});
    }
    return ops;
}

// Applies ops in order; an op whose parent no longer exists is skipped, so a
// rule keeps working when the live response changes shape.
export function applyPatch(doc, ops) {
    for (const {op, path, value} of ops) {
        if (path === '') {
            if (op !== 'remove') doc = structuredClone(value);
            continue;
        }
        const keys = path.slice(1).split('/').map(unesc);
        const last = keys.pop();
        let parent = doc;
        for (const k of keys) {
            parent = isObj(parent) ? parent[k] : undefined;
            if (!isObj(parent)) break;
        }
        if (!isObj(parent)) continue;
        if (Array.isArray(parent)) {
            const i = last === '-' ? parent.length : Number(last);
            if (!Number.isInteger(i) || i < 0) continue;
            if (op === 'remove') { if (i < parent.length) parent.splice(i, 1); }
            else if (op === 'add') parent.splice(Math.min(i, parent.length), 0, structuredClone(value));
            else if (i < parent.length) parent[i] = structuredClone(value);
        } else if (op === 'remove') {
            delete parent[last];
        } else {
            parent[last] = structuredClone(value);
        }
    }
    return doc;
}
