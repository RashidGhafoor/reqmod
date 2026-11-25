// Handles Fetch.requestPaused: applies rules at request and response stage.
// Every path ends in exactly one continue/fulfill/fail call, so a page never hangs.
import {matchingRules, needsRequestStage, needsResponseStage} from './rules/match.js';
import {applyRequest, applyResponse} from './rules/apply.js';

const sleep = ms => new Promise(r => setTimeout(r, ms));
const toB64 = s => Buffer.from(s, 'utf8').toString('base64');
const headerArray = obj => Object.entries(obj).map(([name, value]) => ({name, value: String(value)}));

export async function handlePaused(cdp, sessionId, p, {rules, onApplied}) {
    const {requestId, request} = p;
    const isResponse = p.responseStatusCode !== undefined || p.responseErrorReason !== undefined;
    const send = (m, params) => cdp.send(m, {requestId, ...params}, sessionId);
    const req = {method: request.method, url: request.url, postData: request.postData, headers: request.headers};

    try {
        if (!isResponse) {
            const matched = matchingRules(rules(), req).filter(needsRequestStage);
            if (!matched.length) return await send('Fetch.continueRequest');
            const a = applyRequest(matched, req);
            if (a.delayMs) await sleep(a.delayMs);
            onApplied(p.networkId, a.applied, null);
            if (a.block) return await send('Fetch.failRequest', {errorReason: 'BlockedByClient'});
            const params = {};
            if (a.headers) params.headers = headerArray(a.headers);
            if (a.postData !== undefined) params.postData = toB64(a.postData);
            return await send('Fetch.continueRequest', params);
        }

        if (p.responseErrorReason) return await send('Fetch.continueRequest');
        const matched = matchingRules(rules(), req).filter(needsResponseStage);
        if (!matched.length) return await send('Fetch.continueRequest');

        const status = p.responseStatusCode;
        if (status >= 300 && status < 400) return await send('Fetch.continueRequest'); // redirects have no body

        const needsBody = matched.some(r => r.actions.response.body);
        let raw = null;
        let text = '';
        if (needsBody) {
            raw = await send('Fetch.getResponseBody');
            text = raw.base64Encoded ? Buffer.from(raw.body, 'base64').toString('utf8') : raw.body;
        }
        const out = applyResponse(matched, {status, headers: p.responseHeaders || [], body: text});
        if (!out.applied.length) return await send('Fetch.continueRequest');

        let body;
        if (needsBody && out.body !== text) body = toB64(out.body);
        else if (needsBody) body = raw.base64Encoded ? raw.body : toB64(raw.body);
        else body = (await send('Fetch.getResponseBody').then(r => (r.base64Encoded ? r.body : toB64(r.body))).catch(() => ''));

        onApplied(p.networkId, out.applied, needsBody && out.body !== text ? text : null);
        // getResponseBody returns decoded bytes, so encoding/length headers must go
        const headers = out.headers.filter(h => !/^(content-encoding|content-length)$/i.test(h.name));
        return await send('Fetch.fulfillRequest', {responseCode: out.status, responseHeaders: headers, body});
    } catch {
        // Target gone, body unavailable, etc.: let the request through untouched.
        await send('Fetch.continueRequest').catch(() => {});
    }
}
