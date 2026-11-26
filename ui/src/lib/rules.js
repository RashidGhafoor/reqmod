// Rule helpers shared by the editor, strip and manager.
import {diff} from '$shared/jsonpatch.js';
import {matchFromRequest, newId, describe} from '$shared/presets.js';

export {matchFromRequest, newId, describe};

export function newRuleFrom(detail, postData) {
    const req = {method: detail.method, url: detail.url, postData};
    return {
        id: newId(), name: `${describe(req)} · edited`, enabled: true, hits: 0,
        match: matchFromRequest(req),
        actions: {},
    };
}

export function blankRule() {
    return {id: newId(), name: 'New rule', enabled: true, hits: 0, match: {}, actions: {}};
}

// Builds the response.body action from the edited text.
export function bodyAction(mode, originalText, editedText) {
    if (mode === 'replace') return {mode: 'replace', text: editedText};
    let a, b;
    try { a = JSON.parse(originalText); } catch { return {mode: 'replace', text: editedText}; }
    try { b = JSON.parse(editedText); } catch { throw new Error('The edited body is not valid JSON'); }
    return {mode: 'patch', patch: diff(a, b)};
}

export function changeSummary(rule) {
    const a = rule.actions || {};
    const out = [];
    if (a.block) out.push('Block');
    if (a.response?.status) out.push(`Status ${a.response.status}`);
    if (a.response?.body?.mode === 'patch') out.push(`${a.response.body.patch.length} field${a.response.body.patch.length === 1 ? '' : 's'}`);
    if (a.response?.body?.mode === 'replace') out.push('Response body');
    if (a.response?.setHeaders || a.response?.removeHeaders) out.push('Response headers');
    if (a.request?.setHeaders || a.request?.removeHeaders) out.push('Request headers');
    if (typeof a.request?.body === 'string') out.push('Request body');
    if (a.delayMs) out.push(`Delay ${a.delayMs / 1000} s`);
    return out.length ? out : ['No changes yet'];
}

export const REQUEST_TYPES = [['page', 'Page'], ['api', 'API'], ['script', 'Script'], ['style', 'Style'], ['media', 'Media'], ['other', 'Other']];
const TYPE_LABEL = Object.fromEntries(REQUEST_TYPES);

export function matchSummary(rule) {
    const m = rule.match || {};
    const parts = [];
    if (m.graphqlOperation) parts.push(m.graphqlOperation);
    if (m.method) parts.push(m.method);
    if (m.host) parts.push(m.host);
    if (m.pathContains) parts.push(m.pathContains);
    if (m.urlRegex) parts.push(`/${m.urlRegex}/`);
    if (m.bodyContains) parts.push(`body ∋ "${m.bodyContains}"`);
    if (m.types?.length) parts.push(m.types.map(t => TYPE_LABEL[t] || t).join('/') + ' only');
    return parts.join(' · ') || 'Every request';
}

export const emptyRule = rule => changeSummary(rule)[0] === 'No changes yet';
