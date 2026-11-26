// Gives ReqMod's Chrome its own certificate store (NSS db) that trusts the
// ReqMod CA. Chrome on Linux reads $HOME/.pki/nssdb, so the browsing Chrome is
// started with HOME pointing at a ReqMod-only folder; the user's own store and
// everyday Chrome are untouched. No command-line flag, so no warning bar.
import {execFileSync} from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const NICK = 'ReqMod Local CA';

export function prepareChromeHome(chromeHome, caPemFile, {realHome = os.homedir()} = {}) {
    const db = path.join(chromeHome, '.pki', 'nssdb');
    fs.mkdirSync(db, {recursive: true, mode: 0o700});
    const sql = `sql:${db}`;
    if (!fs.existsSync(path.join(db, 'cert9.db'))) {
        execFileSync('certutil', ['-N', '-d', sql, '--empty-password'], {stdio: 'pipe'});
    }
    // (Re)install the CA if missing or different (e.g. after the CA was regenerated)
    const want = new crypto.X509Certificate(fs.readFileSync(caPemFile)).fingerprint256;
    let have = null;
    try {
        const pem = execFileSync('certutil', ['-L', '-d', sql, '-n', NICK, '-a'], {stdio: 'pipe'}).toString();
        have = new crypto.X509Certificate(pem).fingerprint256;
    } catch { /* not installed */ }
    if (have !== want) {
        if (have) execFileSync('certutil', ['-D', '-d', sql, '-n', NICK], {stdio: 'pipe'});
        execFileSync('certutil', ['-A', '-d', sql, '-n', NICK, '-t', 'C,,', '-i', caPemFile], {stdio: 'pipe'});
    }
    // Downloads land in the user's real Downloads folder
    const dl = path.join(chromeHome, 'Downloads');
    if (!fs.existsSync(dl)) {
        try { fs.symlinkSync(path.join(realHome, 'Downloads'), dl); } catch { /* ignore */ }
    }
    return {
        HOME: chromeHome,
        // keep fonts, themes, GTK settings and user dirs from the real home
        XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME || path.join(realHome, '.config'),
        XDG_DATA_HOME: process.env.XDG_DATA_HOME || path.join(realHome, '.local/share'),
        XDG_CACHE_HOME: process.env.XDG_CACHE_HOME || path.join(realHome, '.cache'),
    };
}
