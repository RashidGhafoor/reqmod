// Proxy engine tests: real HTTP/HTTPS servers, Node clients going through the proxy.
import {test, before, after} from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import tls from 'node:tls';
import zlib from 'node:zlib';
import {WebSocketServer, WebSocket} from 'ws';

import {loadOrCreateCA} from '../src/server/proxy/ca.js';
import {ProxyEngine} from '../src/server/proxy/engine.js';
import {createStore} from '../src/server/store.js';

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'reqmod-engine-'));
// A separate CA plays the role of a real website's certificate authority
const siteCA = loadOrCreateCA(path.join(home, 'site-ca'));
const PNG = crypto.randomBytes(5000);
let seenHeaders = null;

function handler(req, res) {
    let body = '';
    req.on('data', c => { body += c; });
    req.on('end', () => {
        seenHeaders = req.headers;
        if (req.url === '/api/job') {
            const json = JSON.stringify({job: {title: 'live', budget: 1500}});
            if ((req.headers['accept-encoding'] || '').includes('gzip')) {
                res.writeHead(200, {'content-type': 'application/json', 'content-encoding': 'gzip'});
                return res.end(zlib.gzipSync(json));
            }
            res.writeHead(200, {'content-type': 'application/json'});
            return res.end(json);
        }
        if (req.url === '/graphql') {
            res.writeHead(200, {'content-type': 'application/json'});
            return res.end(JSON.stringify({data: {op: JSON.parse(body).operationName}}));
        }
        if (req.url === '/img.png') { res.writeHead(200, {'content-type': 'image/png'}); return res.end(PNG); }
        if (req.url === '/echo-body') { res.writeHead(200, {'content-type': 'text/plain'}); return res.end(body); }
        res.writeHead(200, {'content-type': 'text/html'});
        res.end('<h1>hello</h1>');
    });
}

let httpSrv, httpsSrv, wss, store, ca, engine, proxyPort, httpPort, httpsPort;
let paused = false;

before(async () => {
    httpSrv = http.createServer(handler);
    httpsSrv = https.createServer({...siteCA.certFor('localhost')}, handler);
    wss = new WebSocketServer({server: httpsSrv});
    wss.on('connection', ws => ws.on('message', m => ws.send('echo:' + m)));
    await new Promise(r => httpSrv.listen(0, '127.0.0.1', r));
    await new Promise(r => httpsSrv.listen(0, '127.0.0.1', r));
    httpPort = httpSrv.address().port;
    httpsPort = httpsSrv.address().port;

    store = createStore(path.join(home, 'store'));
    ca = loadOrCreateCA(path.join(home, 'ca'));
    engine = new ProxyEngine({store, ca, upstreamCA: siteCA.caCertPem, bypass: ['bypass.test'], resolve: {'bypass.test': '127.0.0.1'}, hideBrowserTraffic: false, isPaused: () => paused});
    proxyPort = await engine.start();
});

after(() => { engine.stop(); httpSrv.close(); httpsSrv.close(); wss.close(); });

// HTTPS request through the proxy using CONNECT; returns the TLS cert the client saw
function viaProxy(url, {method = 'GET', headers = {}, body, trust = ca.caCertPem, connectHost} = {}) {
    const u = new URL(url);
    return new Promise((resolve, reject) => {
        if (u.protocol === 'http:') {
            const req = http.request({host: '127.0.0.1', port: proxyPort, method, path: url, headers: {host: u.host, ...headers}}, res => collect(res, null, resolve));
            req.on('error', reject);
            return req.end(body);
        }
        const target = `${connectHost || u.hostname}:${u.port || 443}`;
        const c = http.request({host: '127.0.0.1', port: proxyPort, method: 'CONNECT', path: target});
        c.on('connect', (res, socket) => {
            const tlsSock = tls.connect({socket, servername: u.hostname, ca: trust}, () => {
                const peer = tlsSock.getPeerCertificate();
                const req = https.request({host: u.hostname, path: u.pathname + u.search, method, headers, createConnection: () => tlsSock}, r => collect(r, peer, resolve));
                req.on('error', reject);
                req.end(body);
            });
            tlsSock.on('error', reject);
        });
        c.on('error', reject);
        c.end();
    });
}
function collect(res, peer, resolve) {
    const chunks = [];
    res.on('data', c => chunks.push(c));
    res.on('end', () => resolve({status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks), peer}));
    res.on('error', () => resolve({status: 0, error: true}));
}
const settle = () => new Promise(r => setTimeout(r, 150));
const rec = suffix => engine.records().filter(r => r.url.endsWith(suffix)).at(-1);
const rule = (id, match, actions) => store.upsert({id, name: id, enabled: true, hits: 0, match, actions});

test('plain HTTP passes through and is recorded with its body', async () => {
    const r = await viaProxy(`http://127.0.0.1:${httpPort}/page`);
    assert.equal(r.status, 200);
    assert.equal(r.body.toString(), '<h1>hello</h1>');
    await settle();
    const x = rec('/page');
    assert.equal(x.status, 200);
    assert.equal(x.method, 'GET');
    assert.equal((await engine.getBody(x.key)).body, '<h1>hello</h1>');
});

test('HTTPS is decrypted with a certificate from ReqMod\'s CA and forwarded to the real server', async () => {
    const r = await viaProxy(`https://localhost:${httpsPort}/page`);
    assert.equal(r.status, 200);
    assert.equal(r.body.toString(), '<h1>hello</h1>');
    assert.match(r.peer.issuer.CN, /ReqMod/);
    await settle();
    assert.equal(rec('/page').host, `localhost:${httpsPort}`);
});

test('patch rule edits a gzip JSON response; original is kept; other fields stay live', async () => {
    rule('patch', {pathContains: '/api/job'}, {response: {body: {mode: 'patch', patch: [{op: 'replace', path: '/job/budget', value: 99999}]}}});
    const r = await viaProxy(`https://localhost:${httpsPort}/api/job`, {headers: {'accept-encoding': 'gzip, deflate, br'}});
    assert.deepEqual(JSON.parse(r.body), {job: {title: 'live', budget: 99999}});
    assert.equal(r.headers['content-encoding'], undefined, 'sent uncompressed after editing');
    await settle();
    const x = rec('/api/job');
    assert.deepEqual(x.modifiedBy, ['patch']);
    const b = await engine.getBody(x.key);
    assert.equal(JSON.parse(b.body).job.budget, 99999);
    assert.equal(JSON.parse(b.original).job.budget, 1500);
    store.flush();
    assert.ok(store.get('patch').hits >= 1);
    store.remove('patch');
});

test('unmodified compressed responses stream through untouched but show decoded in the inspector', async () => {
    const r = await viaProxy(`https://localhost:${httpsPort}/api/job`, {headers: {'accept-encoding': 'gzip'}});
    assert.equal(r.headers['content-encoding'], 'gzip');
    assert.equal(JSON.parse(zlib.gunzipSync(r.body)).job.budget, 1500);
    await settle();
    assert.equal(JSON.parse((await engine.getBody(rec('/api/job').key)).body).job.budget, 1500);
});

test('request header rule reaches the server; GraphQL operation matching uses the request body', async () => {
    rule('hdr', {graphqlOperation: 'getUser'}, {request: {setHeaders: {'X-Flag': 'on'}}, response: {status: 418}});
    const ok = await viaProxy(`https://localhost:${httpsPort}/graphql`, {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({operationName: 'getUser', query: 'query getUser { a }'})});
    assert.equal(ok.status, 418);
    assert.equal(seenHeaders['x-flag'], 'on');
    const other = await viaProxy(`https://localhost:${httpsPort}/graphql`, {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({operationName: 'searchItems', query: 'query searchItems { a }'})});
    assert.equal(other.status, 200);
    assert.equal(seenHeaders['x-flag'], undefined);
    await settle();
    const recs = engine.records().filter(r => r.url.endsWith('/graphql'));
    assert.equal(recs.at(-2).name, 'getUser');
    assert.equal(recs.at(-2).kind, 'graphql');
    assert.equal((await engine.getBody(recs.at(-2).key)).postData.includes('getUser'), true);
    store.remove('hdr');
});

test('request body rule replaces what the server receives', async () => {
    rule('body', {pathContains: '/echo-body'}, {request: {body: 'replaced'}});
    const r = await viaProxy(`https://localhost:${httpsPort}/echo-body`, {method: 'POST', body: 'original'});
    assert.equal(r.body.toString(), 'replaced');
    store.remove('body');
});

test('block fails the request; delay holds it', async () => {
    rule('block', {pathContains: '/blocked'}, {block: true});
    const b = await viaProxy(`https://localhost:${httpsPort}/blocked`).catch(e => ({error: e.code || true}));
    assert.ok(b.error || b.status === 0, 'blocked request errors in the client');
    await settle();
    assert.match(rec('/blocked').error, /Blocked/);
    store.remove('block');

    rule('delay', {pathContains: '/slow'}, {delayMs: 400});
    const t0 = Date.now();
    await viaProxy(`https://localhost:${httpsPort}/slow`);
    assert.ok(Date.now() - t0 >= 380);
    store.remove('delay');
});

test('binary responses are byte-for-byte intact', async () => {
    const r = await viaProxy(`https://localhost:${httpsPort}/img.png`);
    assert.deepEqual(r.body, PNG);
    await settle();
    const b = await engine.getBody(rec('/img.png').key);
    assert.ok(b.base64);
    assert.deepEqual(Buffer.from(b.body, 'base64'), PNG);
});

test('bypass hosts are tunnelled untouched: the client sees the site\'s own certificate', async () => {
    const before = engine.records().length;
    const r = await viaProxy(`https://bypass.test:${httpsPort}/page`, {trust: siteCA.caCertPem, connectHost: 'bypass.test'}).catch(e => ({error: e.message}));
    // site cert is for "localhost", so hostname check fails — but the issuer proves it was not decrypted
    assert.ok(r.error ? /localhost|altnames|hostname/i.test(r.error) : !/ReqMod/.test(r.peer.issuer.CN), JSON.stringify(r));
    await settle();
    assert.equal(engine.records().length, before, 'nothing recorded for bypassed hosts');
});

test('unreachable upstream gives a 502 and a recorded error', async () => {
    const r = await viaProxy('http://127.0.0.1:1/nothing');
    assert.equal(r.status, 502);
    await settle();
    assert.ok(rec('/nothing').error);
});

test('WebSockets work through the proxy', async () => {
    const agent = new https.Agent();
    agent.createConnection = (opts, cb) => {
        const c = http.request({host: '127.0.0.1', port: proxyPort, method: 'CONNECT', path: `localhost:${httpsPort}`});
        c.on('connect', (_res, socket) => cb(null, tls.connect({socket, servername: 'localhost', ca: ca.caCertPem})));
        c.on('error', cb);
        c.end();
    };
    const ws = new WebSocket(`wss://localhost:${httpsPort}/socket`, {agent});
    const msg = await new Promise((resolve, reject) => {
        ws.on('open', () => ws.send('hi'));
        ws.on('message', m => resolve(String(m)));
        ws.on('error', reject);
    });
    ws.close();
    assert.equal(msg, 'echo:hi');
});

test('pausing recording stops the list but rules still apply', async () => {
    rule('st', {pathContains: '/paused'}, {response: {status: 204}});
    engine.setRecording(false);
    const n = engine.records().length;
    const r = await viaProxy(`https://localhost:${httpsPort}/paused`);
    assert.equal(r.status, 204);
    await settle();
    assert.equal(engine.records().length, n);
    engine.setRecording(true);
    store.remove('st');
});

test('page loads start groups (Sec-Fetch-Dest: document)', async () => {
    engine.clear();
    await viaProxy(`https://localhost:${httpsPort}/page?nav`, {headers: {'sec-fetch-dest': 'document', 'sec-fetch-mode': 'navigate'}});
    await viaProxy(`https://localhost:${httpsPort}/api/job`, {headers: {'sec-fetch-dest': 'empty'}});
    await settle();
    const [doc, api] = [rec('/page?nav'), rec('/api/job')];
    assert.equal(doc.kind, 'doc');
    assert.ok(doc.group);
    assert.equal(api.group, doc.group);
    assert.equal(engine.groupList().at(-1).url, `https://localhost:${httpsPort}/page?nav`);
});

test('Chrome\'s own background requests (no Sec-Fetch headers) are proxied but not listed', async () => {
    const quiet = new ProxyEngine({store, ca, upstreamCA: siteCA.caCertPem});
    const port = await quiet.start();
    const saved = proxyPort;
    proxyPort = port;
    try {
        const bg = await viaProxy(`https://localhost:${httpsPort}/page?bg`);
        assert.equal(bg.status, 200, 'still works');
        await viaProxy(`https://localhost:${httpsPort}/page?bg2`, {headers: {'sec-fetch-site': 'none', 'sec-fetch-mode': 'no-cors', 'sec-fetch-dest': 'empty'}});
        await viaProxy(`https://localhost:${httpsPort}/page?fromPage`, {headers: {'sec-fetch-site': 'same-origin', 'sec-fetch-mode': 'cors', 'sec-fetch-dest': 'empty'}});
        await viaProxy(`http://127.0.0.1:${httpPort}/page?bgHttp`);
        await viaProxy(`https://localhost:${httpsPort}/page?bgDownload`, {headers: {'sec-fetch-site': 'none', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'empty'}});
        await viaProxy(`http://127.0.0.1:${httpPort}/page?httpSite`, {headers: {referer: `http://127.0.0.1:${httpPort}/`}});
        await viaProxy(`https://localhost:${httpsPort}/page?typed`, {headers: {'sec-fetch-site': 'none', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document'}});
        await settle();
        const urls = quiet.records().map(r => r.url);
        assert.ok(!urls.some(u => u.endsWith('?bg') || u.endsWith('?bg2')), 'background requests hidden');
        assert.ok(urls.some(u => u.endsWith('?typed')), 'a page you navigate to is listed');
        assert.ok(!urls.some(u => u.endsWith('?bgHttp')), 'plain-HTTP background download hidden');
        assert.ok(!urls.some(u => u.endsWith('?bgDownload')), 'Chrome model download (navigate + empty) hidden');
        assert.ok(urls.some(u => u.endsWith('?httpSite')), 'plain-HTTP page request listed');
        assert.ok(urls.some(u => u.endsWith('?fromPage')), 'page request listed');
    } finally {
        proxyPort = saved;
        quiet.stop();
    }
});

test('protected traffic is never modified by rules, even catch-all ones, but is still listed', async () => {
    rule('all', {}, {request: {setHeaders: {'X-All': '1'}}, response: {status: 418}});
    const normal = await viaProxy(`https://localhost:${httpsPort}/page?normal`, {headers: {'sec-fetch-site': 'same-origin', 'sec-fetch-mode': 'cors'}});
    assert.equal(normal.status, 418, 'catch-all applies to normal traffic');
    const cf = await viaProxy(`https://localhost:${httpsPort}/cdn-cgi/challenge-platform/h/g/x`, {headers: {'sec-fetch-site': 'same-origin', 'sec-fetch-mode': 'cors'}});
    assert.equal(cf.status, 200, 'Cloudflare challenge path untouched');
    assert.equal(seenHeaders['x-all'], undefined);
    await settle();
    const rec = engine.records().filter(r => r.url.includes('/cdn-cgi/challenge-platform/')).at(-1);
    assert.match(rec.protected, /Cloudflare/);
    assert.deepEqual(rec.modifiedBy, []);
    store.remove('all');
});

test('pausing all rules: nothing applies, hits unchanged; lastHitAt recorded on hits; records carry groupHost', async () => {
    rule('p1', {pathContains: '/api/job'}, {response: {status: 418}});
    const r1 = await viaProxy(`https://localhost:${httpsPort}/api/job`);
    assert.equal(r1.status, 418);
    store.flush();
    assert.ok(store.get('p1').lastHitAt > 0, 'lastHitAt set');
    const hits = store.get('p1').hits;
    paused = true;
    const r2 = await viaProxy(`https://localhost:${httpsPort}/api/job`);
    assert.equal(r2.status, 200, 'paused: rule not applied');
    store.flush();
    assert.equal(store.get('p1').hits, hits, 'paused: no hits counted');
    paused = false;
    store.remove('p1');

    engine.clear();
    await viaProxy(`https://localhost:${httpsPort}/page?gh`, {headers: {'sec-fetch-dest': 'document', 'sec-fetch-mode': 'navigate'}});
    await viaProxy(`https://localhost:${httpsPort}/api/job`, {headers: {'sec-fetch-dest': 'empty'}});
    await settle();
    const {summary} = await import('../src/server/proxy/engine.js');
    assert.equal(summary(rec('/api/job')).groupHost, `localhost:${httpsPort}`);
});

test('headers changed by rules are marked in the details (added / changed / removed)', async () => {
    rule('hm', {pathContains: '/api/job'}, {
        request: {setHeaders: {'X-Flag': 'on', 'Accept': 'text/plain'}, removeHeaders: ['x-remove-me']},
        response: {setHeaders: {'X-Served-By': 'reqmod'}, removeHeaders: ['content-type']},
    });
    await viaProxy(`https://localhost:${httpsPort}/api/job`, {headers: {accept: 'application/json', 'x-remove-me': '1'}});
    await settle();
    const d = engine.detail(rec('/api/job').key);
    assert.deepEqual(d.headerMarks.req, {'x-flag': 'added', accept: 'changed', 'x-remove-me': 'removed'});
    assert.deepEqual(d.headerMarks.res, {'x-served-by': 'added', 'content-type': 'removed'});
    assert.equal(d.reqHeaders['X-Flag'], 'on', 'request headers shown as actually sent');
    assert.equal(d.removedHeaders.req['x-remove-me'], '1', 'removed request header keeps its old value');
    assert.equal(d.removedHeaders.res['content-type'], 'application/json');
    store.remove('hm');
});

test('GraphQL query edit reaches the server with live variables intact', async () => {
    rule('gq', {pathContains: '/echo-body'}, {request: {graphql: {query: 'query Q($a: Int) { x { placeholder } }'}}});
    const sent = JSON.stringify({operationName: 'Q', query: 'query Q($a: Int) { x }', variables: {a: 5}});
    const r = await viaProxy(`https://localhost:${httpsPort}/echo-body`, {method: 'POST', headers: {'content-type': 'application/json'}, body: sent});
    const got = JSON.parse(r.body.toString());
    assert.match(got.query, /placeholder/);
    assert.deepEqual(got.variables, {a: 5});
    store.remove('gq');
});

test('JSON request body field edit reaches the server; other fields stay live', async () => {
    rule('bp', {pathContains: '/echo-body'}, {request: {bodyPatch: [{op: 'replace', path: '/amount', value: 0}]}});
    const r = await viaProxy(`https://localhost:${httpsPort}/echo-body`, {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({amount: 50, currency: 'PKR'})});
    assert.deepEqual(JSON.parse(r.body.toString()), {amount: 0, currency: 'PKR'});
    store.remove('bp');
});

test('details show the request body actually sent, plus the original when a rule changed it', async () => {
    rule('sb', {pathContains: '/echo-body'}, {request: {bodyPatch: [{op: 'replace', path: '/n', value: 2}]}});
    await viaProxy(`https://localhost:${httpsPort}/echo-body`, {method: 'POST', headers: {'content-type': 'application/json'}, body: '{"n":1}'});
    await settle();
    const b = await engine.getBody(rec('/echo-body').key);
    assert.equal(b.postData, '{"n":2}', 'sent body');
    assert.equal(b.originalPostData, '{"n":1}', 'original body');
    store.remove('sb');
});

test('resend: sends one edited request without rules and records the result', async () => {
    rule('rs', {pathContains: '/echo-body'}, {request: {bodyPatch: [{op: 'replace', path: '/n', value: 999}]}});
    engine.clear();
    await viaProxy(`https://localhost:${httpsPort}/page?r`, {headers: {'sec-fetch-dest': 'document', 'sec-fetch-mode': 'navigate'}});
    await settle();
    const page = rec('/page?r');
    const key = await engine.resend({
        fromKey: page.key, method: 'POST', url: `https://localhost:${httpsPort}/echo-body`,
        headers: [['Content-Type', 'application/json'], ['X-Try', 'yes'], ['Content-Length', '999']], body: '{"n":1}',
    });
    await settle();
    const r = engine.recs.get(key);
    assert.equal(key, page.key, 'the same entry is updated, no new row');
    assert.equal(r.resend, true);
    assert.equal(r.status, 200);
    const b = await engine.getBody(key);
    assert.equal(b.body, '{"n":1}', 'rules not applied; body sent as typed');
    assert.equal(b.postData, '{"n":1}');
    assert.equal(b.originalPostData, '', 'what the page first sent is kept');
    assert.ok(b.original != null, 'the first response is kept to compare against');
    assert.equal(engine.detail(key).reqHeadersOriginal['sec-fetch-dest'], 'document');
    assert.equal(seenHeaders['x-try'], 'yes');
    assert.deepEqual(r.modifiedBy, []);
    const bad = await engine.resend({method: 'GET', url: 'http://127.0.0.1:1/x', headers: [], body: ''});
    await settle();
    assert.ok(engine.recs.get(bad).error, 'unreachable server is recorded as an error');
    store.remove('rs');
});

test('saved requests: snapshot a request, restore it into the list later with its bodies', async () => {
    await viaProxy(`https://localhost:${httpsPort}/echo-body`, {method: 'POST', headers: {'content-type': 'application/json', 'x-keep': '1'}, body: '{"a":1}'});
    await settle();
    const snap = await engine.snapshot(rec('/echo-body').key);
    assert.equal(snap.method, 'POST');
    assert.equal(snap.postData, '{"a":1}');
    assert.equal(snap.body, '{"a":1}');
    assert.equal(snap.reqHeaders['x-keep'], '1');
    engine.clear();
    const key = engine.restore({...snap, id: 'abc'});
    assert.equal(engine.restore({...snap, id: 'abc'}), key, 'restoring twice reuses the entry');
    await settle();
    const r = engine.recs.get(key);
    assert.equal(r.saved, true);
    assert.equal(r.status, 200);
    const b = await engine.getBody(key);
    assert.equal(b.postData, '{"a":1}');
    assert.equal(b.body, '{"a":1}');
});
