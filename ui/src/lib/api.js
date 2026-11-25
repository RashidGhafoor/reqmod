// WebSocket RPC client. The session cookie set on first load authenticates it.
let ws = null;
let nextId = 1;
const pending = new Map();
let onMessage = () => {};
let onState = () => {};

export function connect(handler, stateHandler) {
    onMessage = handler;
    onState = stateHandler;
    open();
}

function open() {
    ws = new WebSocket(`ws://${location.host}/`);
    ws.onopen = () => onState(true);
    ws.onmessage = e => {
        const msg = JSON.parse(e.data);
        if (msg.id) {
            const p = pending.get(msg.id);
            if (!p) return;
            pending.delete(msg.id);
            if (msg.e) p.reject(new Error(msg.e)); else p.resolve(msg.r);
        } else {
            onMessage(msg);
        }
    };
    ws.onclose = () => {
        onState(false);
        for (const p of pending.values()) p.reject(new Error('Disconnected from ReqMod'));
        pending.clear();
        setTimeout(open, 1000);
    };
}

export function call(m, p = {}) {
    if (!ws || ws.readyState !== 1) return Promise.reject(new Error('Not connected'));
    const id = nextId++;
    return new Promise((resolve, reject) => {
        pending.set(id, {resolve, reject});
        ws.send(JSON.stringify({id, m, p}));
    });
}
