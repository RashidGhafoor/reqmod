// End-to-end: real headless Chrome launched by ReqMod against a local server.
import {test, before, after} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

import {launchChrome, resetProfile} from '../src/server/chrome.js';
import {Cdp} from '../src/server/cdp.js';
import {Session} from '../src/server/capture.js';
import {createStore} from '../src/server/store.js';
import {makePreset} from '../src/server/rules/presets.js';

const PAGE = `<!doctype html><title>loading</title><script>
(async () => {
  const out = {};
  const get = async p => { try { const r = await fetch(p); return {status: r.status, body: await r.text()}; } catch (e) { return {error: String(e)}; } };
  out.job = await get('/api/job');
  out.other = await get('/api/other');
  out.blocked = await get('/api/blocked');
  out.png = await get('/img.png');
  out.gql = await (await fetch('/graphql', {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({operationName: 'jobDetails', query: 'query jobDetails { a }'})})).text();
  document.title = 'done:' + JSON.stringify(out);
})();
</script>`;
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000002000154a24f5d0000000049454e44ae426082', 'hex');

let server, base, home, chrome, cdp, session, store;
let seenHeader = null;

before(async () => {
    server = http.createServer((req, res) => {
        if (req.url === '/api/job') { seenHeader = req.headers['x-flag'] ?? null; res.setHeader('content-type', 'application/json'); return res.end(JSON.stringify({job: {title: 'live', budget: 1500}})); }
        if (req.url === '/api/other') { res.setHeader('content-type', 'application/json'); return res.end('{"other":true}'); }
        if (req.url === '/api/blocked') return res.end('should not arrive');
        if (req.url === '/img.png') { res.setHeader('content-type', 'image/png'); return res.end(PNG); }
        if (req.url === '/graphql') { let b = ''; req.on('data', c => { b += c; }); return req.on('end', () => { res.setHeader('content-type', 'application/json'); res.end('{"data":{"ok":1}}'); }); }
        res.setHeader('content-type', 'text/html');
        res.end(PAGE);
    });
    await new Promise(r => server.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${server.address().port}`;
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'reqmod-e2e-'));
    store = createStore(home);
    const jobReq = {method: 'GET', url: `${base}/api/job`};
    store.upsert({id: 'patch', name: 'budget', enabled: true, hits: 0, match: {host: new URL(base).host, pathContains: '/api/job'},
        actions: {request: {setHeaders: {'X-Flag': 'on'}}, response: {body: {mode: 'patch', patch: [{op: 'replace', path: '/job/budget', value: 99999}]}}}});
    store.upsert({...makePreset('block', {method: 'GET', url: `${base}/api/blocked`}), id: 'block'});
    store.upsert({id: 'png-status', name: 'png header', enabled: true, hits: 0, match: {pathContains: '/img.png'}, actions: {response: {setHeaders: {'x-mod': '1'}}}});
    store.upsert({id: 'gql', name: 'gql', enabled: true, hits: 0, match: {graphqlOperation: 'jobDetails'}, actions: {response: {status: 418}}});
    store.upsert({id: 'off', name: 'disabled', enabled: false, hits: 0, match: {pathContains: '/api/other'}, actions: {response: {status: 500}}});
    void jobReq;
    chrome = await launchChrome({profileDir: path.join(home, 'profile'), headless: true});
    cdp = await Cdp.connect(chrome.wsUrl);
    session = new Session(cdp, store);
    await session.start();
    await session.capture(true);
});

after(async () => {
    session?.stop();
    cdp?.close();
    await chrome?.close();
    server?.close();
});

async function runPage() {
    const {targetId} = await session.newTab(base + '/');
    const deadline = Date.now() + 15000;
    while (Date.now() < deadline) {
        const {targetInfos} = await cdp.send('Target.getTargets');
        const t = targetInfos.find(x => x.targetId === targetId);
        if (t?.title?.startsWith('done:')) return JSON.parse(t.title.slice(5));
        await new Promise(r => setTimeout(r, 100));
    }
    throw new Error('page never finished');
}

test('rules modify matched traffic and leave the rest alone', async () => {
    const out = await runPage();
    assert.deepEqual(JSON.parse(out.job.body), {job: {title: 'live', budget: 99999}});
    assert.equal(seenHeader, 'on', 'request header rule reached the server');
    assert.deepEqual(JSON.parse(out.other.body), {other: true}, 'disabled rule does nothing');
    assert.equal(out.other.status, 200);
    assert.ok(out.blocked.error, 'blocked request fails in the page');
    assert.equal(out.png.status, 200);
    assert.equal(out.gql, '{"data":{"ok":1}}');
});

test('records show what was modified, bodies load on demand, binary stays intact', async () => {
    await new Promise(r => setTimeout(r, 300));
    const recs = session.records();
    const job = recs.find(r => r.url.endsWith('/api/job'));
    assert.ok(job, 'job request captured');
    assert.deepEqual(job.modifiedBy, ['patch']);
    const body = await session.getBody(job.key);
    assert.equal(JSON.parse(body.body).job.budget, 99999);
    assert.equal(JSON.parse(body.original).job.budget, 1500);
    const other = recs.find(r => r.url.endsWith('/api/other'));
    assert.deepEqual(other.modifiedBy, []);
    const gql = recs.find(r => r.url.endsWith('/graphql'));
    assert.equal(gql.kind, 'graphql');
    assert.equal(gql.name, 'jobDetails');
    assert.equal(gql.status, 418);
    const png = recs.find(r => r.url.endsWith('/img.png'));
    const pngBody = await session.getBody(png.key);
    assert.ok(pngBody.base64);
    assert.deepEqual(Buffer.from(pngBody.body, 'base64'), PNG);
    assert.ok(recs.some(r => r.kind === 'doc'), 'page document captured');
    store.flush();
    assert.ok(store.get('patch').hits >= 1);
});

test('turning a rule off takes effect on the next request', async () => {
    store.upsert({...store.get('patch'), enabled: false});
    await session.refreshPatterns();
    const out = await runPage();
    assert.equal(JSON.parse(out.job.body).job.budget, 1500);
});

test('resetProfile removes the profile directory', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reqmod-prof-'));
    fs.writeFileSync(path.join(dir, 'x'), '1');
    resetProfile(dir);
    assert.equal(fs.existsSync(dir), false);
});

test('newTab with a URL captures the page document itself and groups by page load', async () => {
    session.clear();
    await session.newTab(base + '/?second');
    const deadline = Date.now() + 10000;
    let doc;
    while (Date.now() < deadline && !doc) {
        doc = session.records().find(r => r.kind === 'doc' && r.url.endsWith('/?second'));
        await new Promise(r => setTimeout(r, 100));
    }
    assert.ok(doc, 'document request captured');
    assert.ok(doc.group, 'document started a page-load group');
    await new Promise(r => setTimeout(r, 800));
    const job = session.records().find(r => r.url.endsWith('/api/job'));
    assert.equal(job.group, doc.group, 'page requests share the group');
    assert.ok(session.records().every(r => /^https?:/.test(r.url)), 'only web URLs recorded');
});

test('reloadTab with no target reloads the tab of the latest page load', async () => {
    const before = session.groupList().length;
    const lastUrl = session.groupList().at(-1).url;
    await session.reloadTab();
    const deadline = Date.now() + 5000;
    while (Date.now() < deadline && session.groupList().length === before) await new Promise(r => setTimeout(r, 50));
    assert.equal(session.groupList().length, before + 1);
    assert.equal(session.groupList().at(-1).url, lastUrl);
});

test('capture off detaches everything; nothing is recorded or modified', async () => {
    await session.capture(false);
    assert.equal(session.sessions.size, 0);
    session.clear();
    store.upsert({...store.get('patch'), enabled: true});
    const {targetId} = await session.newTab(base + '/?off');
    const deadline = Date.now() + 15000;
    let out;
    while (Date.now() < deadline && !out) {
        const {targetInfos} = await cdp.send('Target.getTargets');
        const t = targetInfos.find(x => x.targetId === targetId);
        if (t?.title?.startsWith('done:')) out = JSON.parse(t.title.slice(5));
        else await new Promise(r => setTimeout(r, 100));
        if (t) assert.equal(t.attached, false, 'tab is not attached while capture is off');
    }
    assert.equal(JSON.parse(out.job.body).job.budget, 1500, 'rules do not apply while disconnected');
    assert.equal(session.records().length, 0);
    await session.capture(true);
    assert.ok(session.sessions.size > 0, 'reconnect attaches again');
});
