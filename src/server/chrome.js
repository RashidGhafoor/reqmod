import {spawn} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const BASE_ARGS = [
    '--remote-debugging-port=0',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-gpu-memory-buffer-video-frames',
    '--disable-background-mode',
];

const sleep = ms => new Promise(r => setTimeout(r, ms));

// Launches Chrome on its own profile with remote debugging; resolves once the
// DevTools endpoint is known. Rejects if Chrome exits first (e.g. the profile is
// already open in another Chrome, which then just opens a window there).
export async function launchChrome({profileDir, args = [], headless = false, binary = process.env.REQMOD_CHROME || 'google-chrome', timeoutMs = 15000}) {
    fs.mkdirSync(profileDir, {recursive: true});
    const portFile = path.join(profileDir, 'DevToolsActivePort');
    fs.rmSync(portFile, {force: true});

    const argv = [`--user-data-dir=${profileDir}`, ...BASE_ARGS, ...(headless ? ['--headless=new'] : []), ...args];
    const proc = spawn(binary, argv, {stdio: 'ignore'});
    let exited = false;
    let spawnError = null;
    proc.once('exit', () => { exited = true; });
    proc.once('error', e => { spawnError = e; exited = true; });

    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
        if (spawnError) throw new Error(`Could not start Chrome (${binary}): ${spawnError.message}`);
        if (exited) throw new Error('Chrome exited during startup (is this profile already open in another Chrome window?)');
        try {
            const [port, wsPath] = fs.readFileSync(portFile, 'utf8').trim().split('\n');
            if (port && wsPath) {
                const wsUrl = `ws://127.0.0.1:${port.trim()}${wsPath.trim()}`;
                return {
                    proc,
                    wsUrl,
                    get running() { return !exited; },
                    close: () => new Promise(resolve => {
                        if (exited) return resolve();
                        proc.once('exit', resolve);
                        proc.kill('SIGTERM');
                        setTimeout(() => { if (!exited) proc.kill('SIGKILL'); }, 3000).unref();
                    }),
                };
            }
        } catch { /* not written yet */ }
        await sleep(50);
    }
    proc.kill('SIGKILL');
    throw new Error('Timed out waiting for Chrome to start');
}

export function resetProfile(profileDir) {
    fs.rmSync(profileDir, {recursive: true, force: true});
}
