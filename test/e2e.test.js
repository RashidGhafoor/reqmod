// End-to-end: a real headless Chrome whose traffic goes through ReqMod's proxy
// (no debugger involved in interception; CDP is used here only to read the
// page title for assertions).
import {test, before, after} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';

import {launchChrome} from '../src/server/chrome.js';
import {Cdp} from '../src/server/cdp.js';
import {ProxyEngine} from '../src/server/proxy/engine.js';
import {loadOrCreateCA} from '../src/server/proxy/ca.js';
import {createStore} from '../src/server/store.js';
import {prepareChromeHome} from '../src/server/proxy/trust.js';

const PAGE = `<!doctype html><title>loading</title><script>
(async () => {
  const out = {};
  const get = async p => { try { const r = await fetch(p); return {status: r.status, body: await r.text()}; } catch (e) { return {error: String(e)}; } };
  out.job = await get('/api/job');
  out.other = await get('/api/other');
  out.blocked = await get('/api/blocked');
  document.title = 'done:' + JSON.stringify(out);
})();
</script>`;

function handler(req, res) {
    if (req.url === '/api/job') { res.setHeader('content-type', 'application/json'); return res.end(JSON.stringify({job: {title: 'live', budget: 1500}})); }
    if (req.url === '/api/other') { res.setHeader('content-type', 'application/json'); return res.end('{"other":true}'); }
    if (req.url === '/api/blocked') return res.end('should not arrive');
    res.setHeader('content-type', 'text/html');
    res.end(PAGE);
}

let home, httpSrv, httpsSrv, engine, store, chrome, cdp, httpBase, httpsBase;

before(async () => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'reqmod-e2e-'));
    const siteCA = loadOrCreateCA(path.join(home, 'site-ca'));
    httpSrv = http.createServer(handler);
    httpsSrv = https.createServer(siteCA.certFor('localhost'), handler);
    await new Promise(r => httpSrv.listen(0, '127.0.0.1', r));
    await new Promise(r => httpsSrv.listen(0, '127.0.0.1', r));
    httpBase = `http://127.0.0.1:${httpSrv.address().port}`;
    httpsBase = `https://localhost:${httpsSrv.address().port}`;

    store = createStore(home);
    store.upsert({id: 'patch', name: 'budget', enabled: true, hits: 0, match: {pathContains: '/api/job'},
        actions: {response: {body: {mode: 'patch', patch: [{op: 'replace', path: '/job/budget', value: 99999}]}}}});
    store.upsert({id: 'block', name: 'block', enabled: true, hits: 0, match: {pathContains: '/api/blocked'}, actions: {block: true}});
    const ca = loadOrCreateCA(path.join(home, 'ca'));
    engine = new ProxyEngine({store, ca, upstreamCA: siteCA.caCertPem});
    const port = await engine.start();
    // Trust via a private NSS store (no --ignore-certificate-errors-spki-list flag)
    const env = prepareChromeHome(path.join(home, 'chrome-home'), path.join(home, 'ca', 'ca.pem'), {realHome: home});
    chrome = await launchChrome({
        profileDir: path.join(home, 'profile'), headless: true, env,
        args: [`--proxy-server=http://127.0.0.1:${port}`, '--proxy-bypass-list=<-loopback>'],
    });
    cdp = await Cdp.connect(chrome.wsUrl);
});

after(async () => { cdp?.close(); await chrome?.close(); engine?.stop(); httpSrv?.close(); httpsSrv?.close(); });

async function runPage(url) {
    const {targetId} = await cdp.send('Target.createTarget', {url});
    const deadline = Date.now() + 15000;
    while (Date.now() < deadline) {
        const {targetInfos} = await cdp.send('Target.getTargets');
        const t = targetInfos.find(x => x.targetId === targetId);
        if (t?.title?.startsWith('done:')) return JSON.parse(t.title.slice(5));
        await new Promise(r => setTimeout(r, 100));
    }
    throw new Error('page never finished');
}

for (const [label, baseOf] of [['HTTP', () => httpBase], ['HTTPS (ReqMod CA trusted via private NSS store)', () => httpsBase]]) {
    test(`${label}: rules change matched responses through the proxy, others untouched`, async () => {
        const out = await runPage(baseOf() + '/');
        assert.deepEqual(JSON.parse(out.job.body), {job: {title: 'live', budget: 99999}});
        assert.deepEqual(JSON.parse(out.other.body), {other: true});
        assert.ok(out.blocked.error, 'blocked request fails in the page');
        await new Promise(r => setTimeout(r, 200));
        const recs = engine.records().filter(r => r.url.startsWith(baseOf()));
        const doc = recs.find(r => r.kind === 'doc');
        assert.ok(doc, 'page document captured');
        const job = recs.find(r => r.url.endsWith('/api/job'));
        assert.deepEqual(job.modifiedBy, ['patch']);
        assert.equal(job.group, doc.group, 'grouped under its page load');
        assert.equal(JSON.parse((await engine.getBody(job.key)).original).job.budget, 1500);
    });
}
