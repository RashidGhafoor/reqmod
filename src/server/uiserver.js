// Serves the built UI and a WebSocket RPC channel on 127.0.0.1 only.
// Every HTTP/WS request must carry the session token (query ?key= once, then cookie).
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import {WebSocketServer} from 'ws';

const TYPES = {
    '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css',
    '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json', '.woff2': 'font/woff2',
};

function cookieToken(req) {
    const m = /(?:^|;\s*)reqmod=([a-f0-9]+)/.exec(req.headers.cookie || '');
    return m?.[1];
}

export async function createUiServer({staticDir, token, onRpc, onConnect, onFocus}) {
    let port = 0;
    const hostOk = req => req.headers.host === `127.0.0.1:${port}`; // blocks DNS-rebinding
    const authed = (req, url) => url.searchParams.get('key') === token || cookieToken(req) === token
        || req.headers['x-reqmod-token'] === token;

    const server = http.createServer((req, res) => {
        const url = new URL(req.url, 'http://x');
        if (!hostOk(req) || !authed(req, url)) { res.writeHead(403).end('Forbidden'); return; }
        if (req.method === 'POST' && url.pathname === '/focus') { onFocus?.(); res.writeHead(204).end(); return; }

        const headers = {'cache-control': 'no-store', 'x-content-type-options': 'nosniff'};
        if (url.searchParams.get('key') === token) headers['set-cookie'] = `reqmod=${token}; HttpOnly; SameSite=Strict; Path=/`;
        let file = path.normalize(path.join(staticDir, decodeURIComponent(url.pathname)));
        if (!file.startsWith(staticDir)) { res.writeHead(404).end(); return; }
        if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(staticDir, 'index.html');
        fs.readFile(file, (err, data) => {
            if (err) { res.writeHead(404).end('UI not built'); return; }
            res.writeHead(200, {...headers, 'content-type': TYPES[path.extname(file)] || 'application/octet-stream'});
            res.end(data);
        });
    });

    const wss = new WebSocketServer({noServer: true, perMessageDeflate: false});
    server.on('upgrade', (req, socket, head) => {
        const url = new URL(req.url, 'http://x');
        const originOk = req.headers.origin === `http://127.0.0.1:${port}`;
        if (!hostOk(req) || !originOk || !authed(req, url)) { socket.destroy(); return; }
        wss.handleUpgrade(req, socket, head, ws => wss.emit('connection', ws));
    });

    wss.on('connection', ws => {
        ws.on('message', async data => {
            let msg;
            try { msg = JSON.parse(data); } catch { return; }
            try {
                const r = await onRpc(msg.m, msg.p || {});
                ws.send(JSON.stringify({id: msg.id, r: r ?? null}));
            } catch (e) {
                ws.send(JSON.stringify({id: msg.id, e: e.message || String(e)}));
            }
        });
        onConnect?.(obj => ws.send(JSON.stringify(obj)));
    });

    await new Promise(r => server.listen(0, '127.0.0.1', r));
    port = server.address().port;

    return {
        port,
        url: `http://127.0.0.1:${port}/?key=${token}`,
        broadcast(obj) {
            const s = JSON.stringify(obj);
            for (const c of wss.clients) if (c.readyState === 1) c.send(s);
        },
        close: () => { for (const c of wss.clients) c.terminate(); server.close(); },
    };
}
