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
            if (typeof rq.body === 'string') postData = rq.body;
            used = true;
        }
        if (a.delayMs > 0) { delayMs += a.delayMs; used = true; }
        if (a.block) { block = true; used = true; }
        if (used) applied.push(r.id);
    }
    return {headers: headers ?? undefined, postData, delayMs, block, applied};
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
