// Saved requests: snapshots of captured requests (with their response) kept
// across restarts and "Clear list". <dir>/saved.json, written atomically.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const MAX_BODY = 5 * 1024 * 1024;
const cut = s => (typeof s === 'string' && s.length > MAX_BODY ? s.slice(0, MAX_BODY) : s);

export function createSavedStore(dir) {
    fs.mkdirSync(dir, {recursive: true});
    const file = path.join(dir, 'saved.json');
    let items = [];
    try {
        const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
        if (Array.isArray(parsed)) items = parsed.filter(x => x && x.id && x.url && x.method);
    } catch { /* first run or unreadable */ }

    const write = () => {
        const tmp = `${file}.${process.pid}.tmp`;
        fs.writeFileSync(tmp, JSON.stringify(items));
        fs.renameSync(tmp, file);
    };
    const brief = ({id, name, method, url, status, savedAt, mime}) => ({id, name, method, url, status, savedAt, mime});

    return {
        list: () => items.map(brief),
        get: id => items.find(x => x.id === id) || null,
        add(snap) {
            const big = [snap.body, snap.postData].some(s => typeof s === 'string' && s.length > MAX_BODY);
            const e = {...snap, body: cut(snap.body), postData: cut(snap.postData),
                id: crypto.randomUUID(), savedAt: Date.now(), ...(big ? {truncated: true} : {})};
            items.unshift(e);
            write();
            return e;
        },
        rename(id, name) {
            const e = items.find(x => x.id === id);
            if (!e) throw new Error('Saved request not found');
            e.name = String(name || '').trim() || e.name;
            write();
            return brief(e);
        },
        remove(id) { items = items.filter(x => x.id !== id); write(); },
    };
}
