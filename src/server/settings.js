// App settings: saved launch URLs and the "pause all rules" switch.
// <dir>/settings.json, written atomically.
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';

const DEFAULTS = {urls: [], rulesPaused: false};

export function normalizeUrl(input) {
    let s = String(input || '').trim();
    if (!s) throw new Error('Enter a valid URL');
    if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) {
        const host = s.split(/[/:?#]/)[0];
        const local = host === 'localhost' || net.isIP(host) || host.endsWith('.local') || host.endsWith('.localhost');
        s = (local ? 'http://' : 'https://') + s;
    }
    let u;
    try { u = new URL(s); } catch { throw new Error('Enter a valid URL'); }
    if (!['http:', 'https:'].includes(u.protocol) || !u.hostname) throw new Error('Enter a valid URL');
    return u.href;
}

export function createSettings(dir) {
    fs.mkdirSync(dir, {recursive: true});
    const file = path.join(dir, 'settings.json');
    let data = structuredClone(DEFAULTS);
    try {
        const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
        data = {
            urls: Array.isArray(parsed.urls) ? parsed.urls.filter(u => u && u.id && u.url) : [],
            rulesPaused: !!parsed.rulesPaused,
        };
    } catch { /* first run or unreadable: defaults */ }

    const write = () => {
        const tmp = `${file}.${process.pid}.tmp`;
        fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
        fs.renameSync(tmp, file);
    };

    return {
        get: () => structuredClone(data),
        isPaused: () => data.rulesPaused,
        setPaused(paused) { data.rulesPaused = !!paused; write(); },
        saveUrl({id, name, url}) {
            const href = normalizeUrl(url);
            const entry = {id: id || crypto.randomUUID(), name: String(name || '').trim() || new URL(href).host, url: href};
            const i = data.urls.findIndex(u => u.id === entry.id);
            if (i >= 0) data.urls[i] = entry; else data.urls.push(entry);
            write();
            return entry;
        },
        deleteUrl(id) { data.urls = data.urls.filter(u => u.id !== id); write(); },
    };
}
