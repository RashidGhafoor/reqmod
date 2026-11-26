import fs from 'node:fs';
import path from 'node:path';
import {normalizeRule} from './rules/match.js';

// Rules live in <dir>/rules.json. Writes are atomic (tmp + rename); hit counts
// are batched so a busy page doesn't rewrite the file on every request.
export function createStore(dir) {
    fs.mkdirSync(dir, {recursive: true});
    const file = path.join(dir, 'rules.json');
    let rules = [];
    if (fs.existsSync(file)) {
        const raw = fs.readFileSync(file, 'utf8');
        try {
            const parsed = JSON.parse(raw);
            rules = (Array.isArray(parsed.rules) ? parsed.rules : Array.isArray(parsed) ? parsed : []).map(normalizeRule);
        } catch {
            fs.writeFileSync(file + '.bak', raw);
            rules = [];
        }
    }

    let hitTimer = null;
    const write = () => {
        clearTimeout(hitTimer);
        hitTimer = null;
        const tmp = `${file}.${process.pid}.tmp`;
        fs.writeFileSync(tmp, JSON.stringify({version: 1, rules}, null, 2));
        fs.renameSync(tmp, file);
    };

    return {
        rules: () => rules,
        get: id => rules.find(r => r.id === id),
        upsert(rule) {
            rule = normalizeRule(rule);
            const i = rules.findIndex(r => r.id === rule.id);
            if (i >= 0) rules[i] = rule; else rules.push(rule);
            write();
            return rule;
        },
        remove(id) { rules = rules.filter(r => r.id !== id); write(); },
        reorder(ids) {
            const pos = new Map(ids.map((id, i) => [id, i]));
            rules = [...rules].sort((a, b) => (pos.get(a.id) ?? 1e9) - (pos.get(b.id) ?? 1e9));
            write();
        },
        replaceAll(list) {
            if (!Array.isArray(list)) throw new Error('rules must be an array');
            rules = list;
            write();
        },
        bumpHits(ids) {
            let changed = false;
            for (const id of ids) {
                const r = rules.find(x => x.id === id);
                if (r) { r.hits = (r.hits || 0) + 1; r.lastHitAt = Date.now(); changed = true; }
            }
            if (changed && !hitTimer) hitTimer = setTimeout(write, 2000);
        },
        flush() { if (hitTimer) write(); },
    };
}
