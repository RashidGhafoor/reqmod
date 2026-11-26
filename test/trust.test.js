import {test} from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {loadOrCreateCA} from '../src/server/proxy/ca.js';
import {prepareChromeHome} from '../src/server/proxy/trust.js';
import {createLogger} from '../src/server/log.js';

test('ReqMod Chrome home gets an NSS db that trusts only the ReqMod CA, idempotently', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reqmod-trust-'));
    loadOrCreateCA(path.join(dir, 'ca'));
    const home = path.join(dir, 'chrome-home');
    const env = prepareChromeHome(home, path.join(dir, 'ca', 'ca.pem'), {realHome: dir});
    prepareChromeHome(home, path.join(dir, 'ca', 'ca.pem'), {realHome: dir});
    assert.equal(env.HOME, home);
    const list = execFileSync('certutil', ['-L', '-d', `sql:${home}/.pki/nssdb`]).toString();
    assert.match(list, /ReqMod Local CA\s+C,,/);
    assert.equal(list.match(/ReqMod Local CA/g).length, 1, 'installed once');
});

test('logger writes JSON lines and rotates', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reqmod-log-'));
    const log = createLogger(dir);
    log('hello', {a: 1});
    const line = JSON.parse(fs.readFileSync(log.file, 'utf8').trim());
    assert.equal(line.event, 'hello');
    assert.equal(line.a, 1);
    for (let i = 0; i < 6000; i++) log('fill', {pad: 'x'.repeat(1000)});
    assert.ok(fs.existsSync(log.file + '.1'), 'rotated');
    assert.ok(fs.statSync(log.file).size <= 5 * 1024 * 1024);
});
