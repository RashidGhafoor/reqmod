import {applyPatch} from './jsonpatch.js';

const lc = s => s.toLowerCase();

// rules: already-matched, in list order. req.headers: {name: value}.
export function applyRequest(rules, req) {
    let headers = null;
    let postData;
    let delayMs = 0;
    let block = false;
    const applied = [];
    for (const r of rules) {
        const a = r.actions || {};
        let used = false;
        if (a.request) {
            const rq = a.request;
            if (rq.setHeaders || rq.removeHeaders) {
                headers ??= {...(req.headers || {})};
                const drop = new Set([...(rq.removeHeaders || []), ...Object.keys(rq.setHeaders || {})].map(lc));
                for (const k of Object.keys(headers)) if (drop.has(lc(k))) delete headers[k];
                Object.assign(headers, rq.setHeaders || {});
            }
            if (rq.setHeaders || rq.removeHeaders) used = true;
            if (typeof rq.body === 'string') { postData = rq.body; used = true; }
            if (Array.isArray(rq.bodyPatch) && rq.bodyPatch.length) {
                let doc;
                try { doc = JSON.parse(postData ?? req.postData ?? ''); } catch { doc = undefined; }
                if (doc !== undefined && doc !== null && typeof doc === 'object') {
                    postData = JSON.stringify(applyPatch(doc, rq.bodyPatch));
                    used = true;
                }
            }
            if (rq.graphql) {
                const edited = editGraphql(postData ?? req.postData, rq.graphql);
                if (edited !== null) { postData = edited; used = true; }
            }
        }
        if (a.delayMs > 0) { delayMs += a.delayMs; used = true; }
        if (a.block) { block = true; used = true; }
        if (used) applied.push(r.id);
    }
    return {headers: headers ?? undefined, postData, delayMs, block, applied};
}

// GraphQL request edit: {query?: string, variablesPatch?: JsonPatch[]}.
// Only what was edited changes; the live variables and other fields are kept.
// Returns the new body, or null if the body isn't a GraphQL JSON request.
export function editGraphql(body, edit) {
    let doc;
    try { doc = JSON.parse(body ?? ''); } catch { return null; }
    const items = Array.isArray(doc) ? doc : [doc];
    if (!items.length || !items.every(i => i && typeof i === 'object' && ('query' in i || 'operationName' in i || i.extensions?.persistedQuery))) return null;
    for (const item of items) {
        if (typeof edit.query === 'string') {
            item.query = edit.query;
            // a saved hash of the old query would make the server reject the new one
            if (item.extensions?.persistedQuery) {
                delete item.extensions.persistedQuery;
                if (!Object.keys(item.extensions).length) delete item.extensions;
            }
        }
        if (Array.isArray(edit.variablesPatch) && edit.variablesPatch.length) {
            item.variables = applyPatch(structuredClone(item.variables ?? {}), edit.variablesPatch);
        }
    }
    return JSON.stringify(doc);
}

// res: {status, headers: [{name, value}], body: string (utf-8 text)}
export function applyResponse(rules, res) {
    let {status, body} = res;
    let headers = res.headers.slice();
    const applied = [];
    let bodyChanged = false;
    for (const r of rules) {
        const rs = r.actions?.response;
        if (!rs) continue;
        let used = false;
        if (rs.body?.mode === 'patch') {
            let doc;
            try { doc = JSON.parse(body); } catch { doc = undefined; }
            if (doc !== undefined) {
                body = JSON.stringify(applyPatch(doc, rs.body.patch ?? []));
                bodyChanged = used = true;
            }
        } else if (rs.body?.mode === 'replace') {
            body = rs.body.text ?? '';
            bodyChanged = used = true;
        }
        if (rs.status) { status = rs.status; used = true; }
        if (rs.setHeaders || rs.removeHeaders) {
            const drop = new Set([...(rs.removeHeaders || []), ...Object.keys(rs.setHeaders || {})].map(lc));
            headers = headers.filter(h => !drop.has(lc(h.name)));
            for (const [name, value] of Object.entries(rs.setHeaders || {})) headers.push({name, value: String(value)});
            used = true;
        }
        if (used) applied.push(r.id);
    }
    if (bodyChanged) {
        // Chrome recomputes length; a stale length or encoding header would corrupt the body
        headers = headers.filter(h => !['content-length', 'content-encoding'].includes(lc(h.name)));
    }
    return {status, headers, body, applied};
}
