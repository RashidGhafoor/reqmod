// macOS: Chrome trusts certificates from the Keychain. Add ReqMod's CA to the
// user's login keychain once (macOS asks for the password), like Requestly,
// Proxyman and HTTP Toolkit do. Removable any time in Keychain Access.
import {execFile} from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const run = (cmd, args) => new Promise(resolve => {
    execFile(cmd, args, {timeout: 120000}, (err, stdout, stderr) => resolve({ok: !err, out: String(stdout), err: String(stderr || err?.message || '')}));
});

export function caSha256(pem) {
    return new crypto.X509Certificate(pem).fingerprint256.replace(/:/g, '').toUpperCase();
}

// true when `security find-certificate -Z` output lists this certificate
export const listedIn = (findOutput, sha256) => findOutput.toUpperCase().replace(/\s/g, '').includes(`SHA-256HASH:${sha256}`);

export async function ensureKeychainTrust(caPemFile, log = () => {}) {
    const sha = caSha256(fs.readFileSync(caPemFile, 'utf8'));
    const keychain = path.join(os.homedir(), 'Library/Keychains/login.keychain-db');
    const found = await run('security', ['find-certificate', '-a', '-Z', '-c', 'ReqMod Local CA', keychain]);
    if (found.ok && listedIn(found.out, sha)) {
        const verify = await run('security', ['verify-cert', '-c', caPemFile, '-p', 'ssl']);
        if (verify.ok) return true;
    }
    log('keychain.add', {sha256: sha});
    const added = await run('security', ['add-trusted-cert', '-r', 'trustRoot', '-p', 'ssl', '-k', keychain, caPemFile]);
    if (!added.ok) log('keychain.add_failed', {error: added.err.slice(0, 300)});
    return added.ok;
}
