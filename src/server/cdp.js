import {EventEmitter} from 'node:events';
import WebSocket from 'ws';

// One browser-level CDP connection; child targets are addressed by sessionId
// (flattened sessions), so a single socket carries every tab and worker.
export class Cdp extends EventEmitter {
    static connect(wsUrl) {
        return new Promise((resolve, reject) => {
            const ws = new WebSocket(wsUrl, {perMessageDeflate: false, maxPayload: 512 * 1024 * 1024});
            ws.once('open', () => resolve(new Cdp(ws)));
            ws.once('error', reject);
        });
    }

    constructor(ws) {
        super();
        this.ws = ws;
        this.nextId = 1;
        this.pending = new Map();
        this.closed = false;
        ws.on('message', data => this._onMessage(data));
        ws.on('close', () => this._onClose());
        ws.on('error', () => {});
    }

    send(method, params = {}, sessionId) {
        if (this.closed) return Promise.reject(new Error('CDP connection closed'));
        const id = this.nextId++;
        const msg = {id, method, params};
        if (sessionId) msg.sessionId = sessionId;
        return new Promise((resolve, reject) => {
            this.pending.set(id, {resolve, reject, method});
            this.ws.send(JSON.stringify(msg));
        });
    }

    _onMessage(data) {
        let msg;
        try { msg = JSON.parse(data); } catch { return; }
        if (msg.id) {
            const p = this.pending.get(msg.id);
            if (!p) return;
            this.pending.delete(msg.id);
            if (msg.error) p.reject(new Error(`${p.method}: ${msg.error.message}`));
            else p.resolve(msg.result);
        } else if (msg.method) {
            this.emit('event', msg.method, msg.params || {}, msg.sessionId);
        }
    }

    _onClose() {
        this.closed = true;
        for (const p of this.pending.values()) p.reject(new Error('CDP connection closed'));
        this.pending.clear();
        this.emit('close');
    }

    close() {
        if (!this.closed) this.ws.close();
    }
}
