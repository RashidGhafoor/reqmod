// Rule helpers shared by the editor, strip and manager.
import {diff} from '$shared/jsonpatch.js';
import {matches} from '$shared/match.js';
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
    if (a.response?.body?.mode === 'patch') out.push(`Response body (${a.response.body.patch.length} field${a.response.body.patch.length === 1 ? '' : 's'})`);
    if (a.response?.body?.mode === 'replace') out.push('Response body');
    if (a.response?.setHeaders || a.response?.removeHeaders) out.push('Response headers');
    if (a.request?.setHeaders || a.request?.removeHeaders) out.push('Request headers');
    if (typeof a.request?.body === 'string') out.push('Request body');
    if (a.request?.bodyPatch?.length) out.push(`Request body (${a.request.bodyPatch.length} field${a.request.bodyPatch.length === 1 ? '' : 's'})`);
    if (a.request?.graphql?.query) out.push('GraphQL query');
    if (a.request?.graphql?.variablesPatch?.length) out.push('GraphQL variables');
    if (a.delayMs) out.push(`Delay ${a.delayMs / 1000} s`);
    return out.length ? out : ['No changes yet'];
}

export const REQUEST_TYPES = [['page', 'Page'], ['api', 'API'], ['asset', 'Asset']];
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

// Does a rule match a request already in the list? Used for the editor's live
// "matches N requests" preview. The list holds summaries (no request bodies),
// so GraphQL operations are compared by name and body conditions are ignored.
const DEST_OF_KIND = {doc: 'document', api: 'empty', graphql: 'empty'};
export function previewMatch(rule, rec) {
    const {graphqlOperation, bodyContains, ...rest} = rule.match || {};
    void bodyContains;
    if (graphqlOperation && !(rec.kind === 'graphql' && rec.name.replace(/ \+\d+$/, '') === graphqlOperation)) return false;
    return matches({...rule, match: rest}, {method: rec.method, url: rec.url, dest: DEST_OF_KIND[rec.kind] || 'script'});
}

export function ruleSentence(rule) {
    const when = matchSummary(rule) === 'Every request' ? 'every request on every site' : matchSummary(rule);
    return `WHEN ${when} → THEN ${changeSummary(rule).join(' · ')}`;
}

export function timeAgo(t) {
    if (!t) return null;
    const s = Math.max(0, Math.round((Date.now() - t) / 1000));
    if (s < 60) return 'just now';
    if (s < 3600) return `${Math.round(s / 60)} min ago`;
    if (s < 86400) return `${Math.round(s / 3600)} h ago`;
    return `${Math.round(s / 86400)} d ago`;
}

// A single GraphQL request body → {query, variables, operationName}; null otherwise
export function parseGraphql(postData) {
    if (!postData) return null;
    let doc;
    try { doc = JSON.parse(postData); } catch { return null; }
    if (!doc || Array.isArray(doc) || typeof doc !== 'object' || typeof doc.query !== 'string') return null;
    return {query: doc.query.replace(/^\s*\n/, ''), variables: doc.variables ?? {}, operationName: doc.operationName ?? null};
}

// Re-indent a GraphQL document so nesting reads clearly
export function formatGraphql(q) {
    if (!q.includes('\n')) q = breakLines(q);
    const lines = q.split('\n').map(l => l.trim()).filter(Boolean);
    let depth = 0;
    return lines.map(l => {
        if (/^[})]/.test(l)) depth = Math.max(0, depth - 1);
        const out = '  '.repeat(depth) + l;
        depth += (l.match(/[{(]/g) || []).length - (l.match(/[})]/g) || []).length + (/^[})]/.test(l) ? 1 : 0);
        depth = Math.max(0, depth);
        return out;
    }).join('\n');
}

// Put each field of a one-line query on its own line (strings and arguments untouched)
function breakLines(q) {
    let out = '', paren = 0, brace = 0, inStr = false;
    for (let i = 0; i < q.length; i++) {
        const c = q[i];
        if (inStr) { out += c; if (c === '"' && q[i - 1] !== '\\') inStr = false; continue; }
        if (c === '"') { inStr = true; out += c; continue; }
        if (c === '(') paren++;
        if (c === ')') paren--;
        if (paren === 0 && c === '{') { brace++; out = out.trimEnd() + ' {\n'; continue; }
        if (paren === 0 && c === '}') { brace--; out = out.trimEnd() + '\n}\n'; continue; }
        if (paren === 0 && /[\s,]/.test(c)) {
            const prev = out.trimEnd().slice(-1), next = q.slice(i + 1).trimStart()[0];
            if (brace > 0 && /[\w)\]!]/.test(prev) && next && /[\w.@]/.test(next) && !out.endsWith('\n')) { out = out.trimEnd() + '\n'; continue; }
            if (!out.endsWith('\n') && !out.endsWith(' ')) out += ' ';
            continue;
        }
        out += c;
    }
    return out;
}
