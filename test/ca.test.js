import {test} from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import tls from 'node:tls';
import {loadOrCreateCA} from '../src/server/proxy/ca.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'reqmod-ca-'));

test('CA is created once, kept private, and reused', () => {
    const dir = tmp();
    const a = loadOrCreateCA(dir);
    const b = loadOrCreateCA(dir);
    assert.equal(a.spki, b.spki, 'same CA on second load');
    assert.equal(fs.statSync(path.join(dir, 'ca.key')).mode & 0o077, 0, 'key not readable by others');
    const x = new crypto.X509Certificate(a.caCertPem);
    assert.ok(x.ca, 'is a CA certificate');
    const expected = crypto.createHash('sha256').update(x.publicKey.export({type: 'spki', format: 'der'})).digest('base64');
    assert.equal(a.spki, expected, 'SPKI hash matches what Chrome expects');
});

test('host certificates chain to the CA, cover the host and are cached', () => {
    const ca = loadOrCreateCA(tmp());
    const c1 = ca.certFor('stage.upwork.com');
    const c2 = ca.certFor('stage.upwork.com');
    assert.equal(c1, c2, 'cached');
    const leaf = new crypto.X509Certificate(c1.cert);
    assert.ok(leaf.verify(new crypto.X509Certificate(ca.caCertPem).publicKey), 'signed by CA');
    assert.ok(leaf.checkHost('stage.upwork.com'));
    assert.ok(!leaf.checkHost('evil.example'));
    assert.ok(new crypto.X509Certificate(ca.certFor('127.0.0.1').cert).checkIP('127.0.0.1'), 'IP SAN for IP hosts');
    // usable as a TLS context
    assert.ok(tls.createSecureContext(c1));
});
