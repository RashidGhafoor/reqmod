// Append-only JSON-lines log with simple size-based rotation.
// ~/.local/share/reqmod/logs/reqmod.log (+ .1, .2)
import fs from 'node:fs';
import path from 'node:path';

const MAX_BYTES = 5 * 1024 * 1024;
const KEEP = 3;

export function createLogger(dir, {echo = false} = {}) {
    fs.mkdirSync(dir, {recursive: true});
    const file = path.join(dir, 'reqmod.log');
    let size = fs.existsSync(file) ? fs.statSync(file).size : 0;

    function rotate() {
        for (let i = KEEP - 1; i >= 1; i--) {
            const from = i === 1 ? file : `${file}.${i - 1}`;
            if (fs.existsSync(from)) fs.renameSync(from, `${file}.${i}`);
        }
        size = 0;
    }

    function log(event, fields = {}) {
        const line = JSON.stringify({t: new Date().toISOString(), event, ...fields}) + '\n';
        try {
            if (size + line.length > MAX_BYTES) rotate();
            fs.appendFileSync(file, line);
            size += line.length;
        } catch { /* logging must never break the app */ }
        if (echo) process.stderr.write(line);
    }
    log.dir = dir;
    log.file = file;
    return log;
}

export const noopLog = Object.assign(() => {}, {dir: null, file: null});
