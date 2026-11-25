import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import WebSocket from 'ws';
import {createUiServer} from '../src/server/uiserver.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reqmod-ui-'));
fs.writeFileSync(path.join(dir, 'index.html'), '<h1>ok</h1>');
const token = 'ab'.repeat(32);

const wsOpen = (url, origin) => new Promise(resolve => {
    const ws = new WebSocket(url, {origin});
    ws.on('open', () => resolve(ws));
    ws.on('error', () => resolve(null));
});

test('UI server requires the token, the loopback host, and same-origin WebSockets', async () => {
    let focused = 0;
    const srv = await createUiServer({staticDir: dir, token, onRpc: async (m, p) => (m === 'echo' ? p : Promise.reject(new Error('nope'))), onFocus: () => focused++});
    const base = `http://127.0.0.1:${srv.port}`;
    try {
        assert.equal((await fetch(base + '/')).status, 403);
        const ok = await fetch(srv.url);
        assert.equal(ok.status, 200);
        assert.match(ok.headers.get('set-cookie'), /HttpOnly/);
        assert.equal((await fetch(`http://localhost:${srv.port}/?key=${token}`)).status, 403, 'other Host header rejected');
        assert.equal((await fetch(base + '/../../etc/passwd?key=' + token)).status, 200, 'path traversal falls back to index');
        assert.equal((await fetch(base + '/focus', {method: 'POST', headers: {'x-reqmod-token': token}})).status, 204);
        assert.equal(focused, 1);

        assert.equal(await wsOpen(`ws://127.0.0.1:${srv.port}/?key=${token}`, 'http://evil.example'), null);
        assert.equal(await wsOpen(`ws://127.0.0.1:${srv.port}/`, base), null);
        const ws = await wsOpen(`ws://127.0.0.1:${srv.port}/?key=${token}`, base);
        assert.ok(ws);
        const reply = id => new Promise(r => ws.on('message', d => { const m = JSON.parse(d); if (m.id === id) r(m); }));
        const p1 = reply(1); ws.send(JSON.stringify({id: 1, m: 'echo', p: {a: 1}}));
        assert.deepEqual((await p1).r, {a: 1});
        const p2 = reply(2); ws.send(JSON.stringify({id: 2, m: 'bad'}));
        assert.equal((await p2).e, 'nope');
        ws.close();
    } finally {
        srv.close();
    }
});
