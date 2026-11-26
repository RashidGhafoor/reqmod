import {test} from 'node:test';
import assert from 'node:assert/strict';

import {diff, applyPatch} from '../src/server/rules/jsonpatch.js';
import {graphqlInfo} from '../src/server/rules/graphql.js';
import {matches, matchingRules, patternsFor} from '../src/server/rules/match.js';
import {applyRequest, applyResponse} from '../src/server/rules/apply.js';
import {makePreset, matchFromRequest} from '../src/server/rules/presets.js';

const rule = (over = {}) => ({id: 'r1', name: 'r', enabled: true, hits: 0, match: {}, actions: {}, ...over});
const req = (over = {}) => ({method: 'GET', url: 'https://stage.upwork.com/api/job?id=1', postData: undefined, headers: {}, ...over});

// --- jsonpatch ---
test('diff/applyPatch round-trips nested objects and arrays', () => {
    const a = {data: {job: {title: 'x', budget: 1500, tags: ['a', 'b', 'c'], gone: 1}}, list: [1, 2]};
    const b = {data: {job: {title: 'x', budget: 99999, tags: ['a', 'z'], added: {k: true}}}, list: [1, 2, 3]};
    const ops = diff(a, b);
    assert.deepEqual(applyPatch(structuredClone(a), ops), b);
    assert.ok(ops.some(o => o.op === 'replace' && o.path === '/data/job/budget' && o.value === 99999));
});

test('diff of identical docs is empty; keys with / and ~ are escaped', () => {
    assert.deepEqual(diff({a: 1}, {a: 1}), []);
    const ops = diff({'a/b': 1, 'c~d': 1}, {'a/b': 2, 'c~d': 3});
    assert.deepEqual(ops.map(o => o.path).sort(), ['/a~1b', '/c~0d']);
    assert.deepEqual(applyPatch({'a/b': 1, 'c~d': 1}, ops), {'a/b': 2, 'c~d': 3});
});

test('applyPatch skips ops whose parent path no longer exists', () => {
    const doc = {data: null};
    assert.deepEqual(applyPatch(doc, [{op: 'replace', path: '/data/job/budget', value: 1}]), {data: null});
});

test('diff replaces root when types differ', () => {
    assert.deepEqual(applyPatch([1], diff([1], {a: 1})), {a: 1});
});

// --- graphql ---
test('graphqlInfo reads operationName, query text, alias and batches', () => {
    const url = 'https://stage.upwork.com/api/graphql/v1';
    assert.deepEqual(graphqlInfo('POST', url, JSON.stringify({operationName: 'jobDetails', query: 'query jobDetails { a }'})), {operation: 'jobDetails', count: 1});
    assert.deepEqual(graphqlInfo('POST', url, JSON.stringify({query: 'query   searchJobs($q: String) { a }'})), {operation: 'searchJobs', count: 1});
    assert.deepEqual(graphqlInfo('POST', url + '?alias=fetchUserProfile', '{}'), {operation: 'fetchUserProfile', count: 1});
    assert.deepEqual(graphqlInfo('POST', url, JSON.stringify([{operationName: 'a', query: '{x}'}, {operationName: 'b', query: '{y}'}])), {operation: 'a', count: 2});
    assert.deepEqual(graphqlInfo('GET', url + '?query=' + encodeURIComponent('query me { a }'), undefined), {operation: 'me', count: 1});
    assert.equal(graphqlInfo('POST', 'https://x.com/api/job', '{"a":1}'), null);
    assert.equal(graphqlInfo('POST', url, 'not json'), null);
});

// --- match ---
test('matches each condition', () => {
    assert.ok(matches(rule({match: {host: 'stage.upwork.com'}}), req()));
    assert.ok(!matches(rule({match: {host: 'www.upwork.com'}}), req()));
    assert.ok(matches(rule({match: {pathContains: '/api/job'}}), req()));
    assert.ok(!matches(rule({match: {pathContains: '/api/other'}}), req()));
    assert.ok(matches(rule({match: {method: 'get'}}), req()));
    assert.ok(!matches(rule({match: {method: 'POST'}}), req()));
    assert.ok(matches(rule({match: {urlRegex: 'job\\?id=\\d'}}), req()));
    assert.ok(!matches(rule({match: {urlRegex: '('}}), req()), 'invalid regex never matches');
    assert.ok(matches(rule({match: {bodyContains: 'needle'}}), req({postData: 'a needle b'})));
    assert.ok(!matches(rule({match: {bodyContains: 'needle'}}), req()));
    const gql = req({method: 'POST', url: 'https://stage.upwork.com/api/graphql/v1', postData: JSON.stringify({operationName: 'jobDetails', query: '{a}'})});
    assert.ok(matches(rule({match: {graphqlOperation: 'jobDetails'}}), gql));
    assert.ok(!matches(rule({match: {graphqlOperation: 'searchJobs'}}), gql));
});

test('matchingRules keeps list order and skips disabled', () => {
    const rs = [rule({id: 'a'}), rule({id: 'b', enabled: false}), rule({id: 'c'})];
    assert.deepEqual(matchingRules(rs, req()).map(r => r.id), ['a', 'c']);
});

test('patternsFor derives Fetch patterns only from enabled rules', () => {
    assert.deepEqual(patternsFor([]), []);
    const rs = [
        rule({id: 'a', match: {host: 'stage.upwork.com', pathContains: '/api/graphql'}, actions: {response: {status: 500}}}),
        rule({id: 'b', enabled: false, match: {host: 'x.com'}, actions: {block: true}}),
        rule({id: 'c', match: {host: 'stage.upwork.com'}, actions: {request: {setHeaders: {'x-a': '1'}}}}),
    ];
    const ps = patternsFor(rs);
    assert.ok(ps.some(p => p.requestStage === 'Response' && p.urlPattern === '*://stage.upwork.com*/api/graphql*'));
    assert.ok(ps.some(p => p.requestStage === 'Request' && p.urlPattern === '*://stage.upwork.com*'));
    assert.ok(!ps.some(p => p.urlPattern.includes('x.com')));
});

// --- apply ---
const jsonRes = (obj, status = 200) => ({status, headers: [{name: 'Content-Type', value: 'application/json'}, {name: 'Content-Length', value: '10'}], body: JSON.stringify(obj)});

test('patch rule edits only changed fields of the live response', () => {
    const r = rule({actions: {response: {body: {mode: 'patch', patch: [{op: 'replace', path: '/job/budget', value: 99999}]}}}});
    const out = applyResponse([r], jsonRes({job: {budget: 1, title: 'live'}}));
    assert.deepEqual(JSON.parse(out.body), {job: {budget: 99999, title: 'live'}});
    assert.deepEqual(out.applied, ['r1']);
    assert.ok(!out.headers.some(h => h.name.toLowerCase() === 'content-length'), 'stale content-length dropped');
});

test('patch rule on non-JSON body passes through untouched', () => {
    const r = rule({actions: {response: {body: {mode: 'patch', patch: [{op: 'replace', path: '/a', value: 1}]}}}});
    const res = {status: 200, headers: [{name: 'Content-Type', value: 'text/html'}], body: '<html>'};
    const out = applyResponse([r], res);
    assert.equal(out.body, '<html>');
    assert.deepEqual(out.applied, []);
});

test('replace body, status, set/remove response headers', () => {
    const r = rule({actions: {response: {status: 503, body: {mode: 'replace', text: 'down'}, setHeaders: {'X-Mod': 'yes', 'content-type': 'text/plain'}, removeHeaders: ['Content-Length']}}});
    const out = applyResponse([r], jsonRes({a: 1}));
    assert.equal(out.status, 503);
    assert.equal(out.body, 'down');
    assert.deepEqual(out.headers.filter(h => h.name.toLowerCase() === 'content-type'), [{name: 'content-type', value: 'text/plain'}]);
    assert.ok(out.headers.some(h => h.name === 'X-Mod' && h.value === 'yes'));
});

test('two rules apply in list order', () => {
    const r1 = rule({id: 'a', actions: {response: {body: {mode: 'patch', patch: [{op: 'replace', path: '/n', value: 1}]}}}});
    const r2 = rule({id: 'b', actions: {response: {body: {mode: 'patch', patch: [{op: 'replace', path: '/n', value: 2}]}}}});
    const out = applyResponse([r1, r2], jsonRes({n: 0}));
    assert.equal(JSON.parse(out.body).n, 2);
    assert.deepEqual(out.applied, ['a', 'b']);
});

test('rules without response actions are not counted by applyResponse', () => {
    const out = applyResponse([rule({actions: {delayMs: 100}})], jsonRes({a: 1}));
    assert.deepEqual(out.applied, []);
});

test('applyRequest sets/removes headers, replaces body, sums delay, blocks', () => {
    const r1 = rule({id: 'a', actions: {request: {setHeaders: {'X-Flag': 'on'}, removeHeaders: ['cookie']}, delayMs: 1000}});
    const r2 = rule({id: 'b', actions: {request: {body: '{"x":1}'}, delayMs: 500}});
    const out = applyRequest([r1, r2], req({headers: {Cookie: 'c', Accept: '*/*'}, postData: '{}'}));
    assert.deepEqual(out.headers, {Accept: '*/*', 'X-Flag': 'on'});
    assert.equal(out.postData, '{"x":1}');
    assert.equal(out.delayMs, 1500);
    assert.equal(out.block, false);
    assert.deepEqual(out.applied, ['a', 'b']);
    assert.equal(applyRequest([rule({actions: {block: true}})], req()).block, true);
});

// --- presets ---
test('matchFromRequest pins host, path, method and graphql operation', () => {
    const gql = req({method: 'POST', url: 'https://stage.upwork.com/api/graphql/v1?alias=jobDetails', postData: JSON.stringify({operationName: 'jobDetails', query: '{a}'})});
    assert.deepEqual(matchFromRequest(gql), {host: 'stage.upwork.com', pathContains: '/api/graphql/v1', method: 'POST', graphqlOperation: 'jobDetails'});
    assert.deepEqual(matchFromRequest(req()), {host: 'stage.upwork.com', pathContains: '/api/job', method: 'GET'});
});

test('makePreset builds fail / delay / empty / block rules', () => {
    const gql = req({method: 'POST', url: 'https://stage.upwork.com/api/graphql/v1', postData: JSON.stringify({operationName: 'jobDetails', query: '{a}'})});
    const fail = makePreset('fail', req());
    assert.equal(fail.actions.response.status, 500);
    assert.equal(fail.enabled, true);
    assert.ok(fail.id && fail.name.includes('500'));
    assert.equal(makePreset('delay', req()).actions.delayMs, 3000);
    assert.deepEqual(makePreset('empty', gql).actions.response.body, {mode: 'replace', text: '{"data":null}'});
    assert.equal(makePreset('block', req()).actions.block, true);
    assert.ok(makePreset('empty', gql).name.includes('jobDetails'));
});


test('normalizeRule drops empty conditions; isCatchAll flags rules with none', async () => {
    const {normalizeRule, isCatchAll} = await import('../src/server/rules/match.js');
    const r = normalizeRule({id: 'x', match: {host: '', pathContains: '  ', method: '', graphqlOperation: 'jobDetails'}, actions: {}});
    assert.deepEqual(r.match, {graphqlOperation: 'jobDetails'});
    assert.ok(isCatchAll({match: {host: '', pathContains: ''}}));
    assert.ok(!isCatchAll(r));
});

test('requestType classifies from Sec-Fetch-Dest, falling back to Accept', async () => {
    const {requestType} = await import('../src/server/rules/match.js');
    assert.equal(requestType({dest: 'document'}), 'page');
    assert.equal(requestType({dest: 'iframe'}), 'page');
    assert.equal(requestType({dest: 'empty'}), 'api');
    assert.equal(requestType({dest: 'script'}), 'asset');
    assert.equal(requestType({dest: 'font'}), 'asset');
    assert.equal(requestType({accept: 'text/html,application/xhtml+xml'}), 'page');
    assert.equal(requestType({accept: 'application/json'}), 'api');
    assert.equal(requestType({}), 'asset');
});

test('types condition limits a rule to request types', () => {
    const r = rule({match: {types: ['api']}});
    assert.ok(matches(r, req({dest: 'empty'})));
    assert.ok(!matches(r, req({dest: 'document'})), 'page loads excluded');
    assert.ok(matches(rule({match: {types: ['api', 'page']}}), req({dest: 'document'})));
    assert.ok(matches(rule({match: {types: []}}), req({dest: 'script'})), 'empty list = any type');
});

test('normalizeRule drops an empty types list', async () => {
    const {normalizeRule} = await import('../src/server/rules/match.js');
    assert.deepEqual(normalizeRule({match: {types: []}}).match, {});
});

test('protectedReason covers verification, anti-fraud and Chrome-internal traffic only', async () => {
    const {protectedReason} = await import('../src/server/proxy/engine.js');
    assert.match(protectedReason('https://stage.upwork.com/cdn-cgi/challenge-platform/h/g/x'), /Cloudflare/);
    assert.match(protectedReason('https://mpsnare.iesnare.com/snare.js'), /fraud/i);
    assert.match(protectedReason('https://www.google.com/recaptcha/api2/anchor'), /reCAPTCHA/);
    assert.match(protectedReason('https://www.gstatic.com/recaptcha/releases/x/recaptcha__en.js'), /reCAPTCHA/);
    assert.match(protectedReason('https://update.googleapis.com/x', {internal: true}), /Chrome/);
    assert.equal(protectedReason('https://stage.upwork.com/api/graphql/v1'), null);
    assert.equal(protectedReason('https://www.google.com/search?q=recaptcha'), null);
    assert.equal(protectedReason('https://iesnare.com.evil.example/x'), null);
});

test('request types are page / api / asset; old types migrate to asset', async () => {
    const {requestType, normalizeRule} = await import('../src/server/rules/match.js');
    assert.equal(requestType({dest: 'script'}), 'asset');
    assert.equal(requestType({dest: 'style'}), 'asset');
    assert.equal(requestType({dest: 'image'}), 'asset');
    assert.equal(requestType({}), 'asset', 'unknown requests count as assets');
    assert.deepEqual(normalizeRule({match: {types: ['script', 'media', 'api', 'other']}}).match.types, ['api', 'asset']);
});
