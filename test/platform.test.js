import {test} from 'node:test';
import assert from 'node:assert/strict';
import {chromeBinary, openCommand} from '../src/server/platform.js';
import {caSha256, listedIn} from '../src/server/proxy/mactrust.js';
import {loadOrCreateCA} from '../src/server/proxy/ca.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

test('Chrome binary per platform', () => {
    delete process.env.REQMOD_CHROME;
    assert.equal(chromeBinary('linux'), 'google-chrome');
    assert.equal(chromeBinary('darwin', () => true), '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome');
    assert.match(chromeBinary('darwin', p => p.includes(os.homedir())), /Applications\/Google Chrome\.app/);
    assert.equal(openCommand('darwin'), 'open');
    assert.equal(openCommand('linux'), 'xdg-open');
});

test('Keychain lookup recognises the CA by SHA-256', () => {
    const ca = loadOrCreateCA(fs.mkdtempSync(path.join(os.tmpdir(), 'reqmod-mac-')));
    const sha = caSha256(ca.caCertPem);
    assert.match(sha, /^[0-9A-F]{64}$/);
    const out = `SHA-256 hash: ${sha}\nSHA-1 hash: ABC\nkeychain: "/Users/x/Library/Keychains/login.keychain-db"`;
    assert.ok(listedIn(out, sha));
    assert.ok(!listedIn('SHA-256 hash: 00FF', sha));
});
