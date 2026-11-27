// ReqMod entry point: single instance, UI window, launched Chrome, RPC.
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

import {launchChrome, resetProfile, openInProfile} from './chrome.js';
import {Cdp} from './cdp.js';
import {ProxyEngine, summary} from './proxy/engine.js';
import {loadOrCreateCA} from './proxy/ca.js';
import {prepareChromeHome} from './proxy/trust.js';
import {createLogger} from './log.js';
import {createSettings} from './settings.js';
import {createSavedStore} from './saved.js';
import {openCommand} from './platform.js';
import {ensureKeychainTrust} from './proxy/mactrust.js';
import {spawn} from 'node:child_process';
import {createStore} from './store.js';
import {createUiServer} from './uiserver.js';
import {makePreset} from './rules/presets.js';

const HOME = process.env.REQMOD_HOME || path.join(os.homedir(), '.local/share/reqmod');
const HERE = path.dirname(fileURLToPath(import.meta.url));
const UI_DIR = path.resolve(process.env.REQMOD_UI_DIR || path.join(HERE, '../../ui/dist'));
const PROFILE = path.join(HOME, 'profile');
const UI_PROFILE = path.join(HOME, 'ui-profile');
const INSTANCE = path.join(HOME, 'instance.json');

fs.mkdirSync(HOME, {recursive: true});

// ---- single instance -------------------------------------------------------
async function focusExisting() {
    let info;
    try { info = JSON.parse(fs.readFileSync(INSTANCE, 'utf8')); } catch { return false; }
    try { process.kill(info.pid, 0); } catch { return false; }
    return new Promise(resolve => {
        const req = http.request({host: '127.0.0.1', port: info.port, path: '/focus', method: 'POST',
            headers: {'x-reqmod-token': info.token, host: `127.0.0.1:${info.port}`}, timeout: 2000},
        res => resolve(res.statusCode === 204));
        req.on('error', () => resolve(false));
        req.on('timeout', () => { req.destroy(); resolve(false); });
        req.end();
    });
}

if (await focusExisting()) process.exit(0);

// ---- state -----------------------------------------------------------------
const store = createStore(HOME);
const settings = createSettings(HOME);
const saved = createSavedStore(HOME);
const sendSaved = () => broadcast({t: 'saved', saved: saved.list()});
const token = crypto.randomBytes(32).toString('hex');
const ca = loadOrCreateCA(path.join(HOME, 'ca'));
const log = createLogger(path.join(HOME, 'logs'), {echo: !!process.env.REQMOD_DEBUG});
const CHROME_HOME = path.join(HOME, 'chrome-home');
log('app.start', {pid: process.pid, node: process.version});
let browsing = null;            // {chrome}
let chromeState = 'stopped';    // 'stopped' | 'starting' | 'running'
let uiWindow = null;            // {chrome, cdp}
let ui;
let rulesTimer = null;

const broadcast = obj => ui?.broadcast(obj);
const sendRules = () => broadcast({t: 'rules', rules: store.rules()});
const sendSettings = () => broadcast({t: 'settings', settings: settings.get()});
const sendRulesSoon = () => { if (!rulesTimer) rulesTimer = setTimeout(() => { rulesTimer = null; sendRules(); }, 500); };

// The proxy runs for the app's whole life; the Chrome window comes and goes.
const engine = new ProxyEngine({store, ca, log, isPaused: () => settings.isPaused()});
const proxyPort = await engine.start();
log('proxy.start', {port: proxyPort});
const chromeInfo = () => ({state: chromeState, site: engine.lastSite()});
const setChrome = state => { chromeState = state; broadcast({t: 'chrome', chrome: chromeInfo()}); };
engine.on('reqs', recs => broadcast({t: 'reqs', recs}));
engine.on('group', group => { broadcast({t: 'group', group}); broadcast({t: 'chrome', chrome: chromeInfo()}); });
engine.on('evicted', key => broadcast({t: 'evict', keys: [key]}));
engine.on('cleared', () => broadcast({t: 'cleared'}));
engine.on('rules-hit', sendRulesSoon);

async function launchBrowsing(url) {
    if (browsing || chromeState === 'starting') return;
    setChrome('starting');
    try {
        const caFile = path.join(HOME, 'ca', 'ca.pem');
        let env = null;
        const trustArgs = [];
        if (process.platform === 'darwin') {
            // macOS Chrome trusts the Keychain; fall back to the SPKI flag if that's declined
            const trusted = await ensureKeychainTrust(caFile, log).catch(() => false);
            if (!trusted) {
                trustArgs.push(`--ignore-certificate-errors-spki-list=${ca.spki}`);
                broadcast({t: 'toast', kind: 'error', text: 'ReqMod’s certificate wasn’t added to the Keychain, so Chrome will show a warning bar.'});
            }
        } else {
            env = prepareChromeHome(CHROME_HOME, caFile);
        }
        const chrome = await launchChrome({
            profileDir: PROFILE,
            debug: false,
            env,
            stderrFile: path.join(log.dir, 'chrome.log'),
            headless: !!process.env.REQMOD_HEADLESS,
            args: [
                `--proxy-server=http://127.0.0.1:${proxyPort}`,
                '--proxy-bypass-list=<-loopback>',      // capture localhost dev servers too
                ...trustArgs,
                '--class=reqmod-browser',
                '--window-size=1400,900',
                ...(url ? [url] : []),
            ],
        });
        const t0 = Date.now();
        browsing = {chrome, env};
        log('chrome.launch', {pid: chrome.proc.pid, proxyPort});
        chrome.proc.once('exit', (code, signal) => {
            log('chrome.exit', {code, signal, uptimeSec: Math.round((Date.now() - t0) / 1000)});
            if (browsing?.chrome === chrome) browsing = null;
            setChrome('stopped');
        });
        setChrome('running');
    } catch (e) {
        browsing = null;
        log('chrome.launch_failed', {error: e.message});
        setChrome('stopped');
        broadcast({t: 'toast', kind: 'error', text: e.message});
    }
}

async function stopBrowsing() {
    if (browsing) await browsing.chrome.close();
}

function requestFor(key) {
    const rec = engine.recs.get(key);
    if (!rec) throw new Error('Request no longer in the list');
    return rec;
}

// ---- RPC -------------------------------------------------------------------
const rpc = {
    async getDetail({key}) {
        const detail = engine.detail(key);
        if (!detail) throw new Error('Request no longer in the list');
        return {detail, ...(await engine.getBody(key))};
    },
    async saveRule({rule}) {
        if (!rule?.id || !rule.match || !rule.actions) throw new Error('Invalid rule');
        store.upsert({hits: 0, createdAt: Date.now(), ...rule});
        sendRules();
        return rule;
    },
    deleteRule({id}) { store.remove(id); sendRules(); },
    toggleRule({id, enabled}) {
        const r = store.get(id);
        if (!r) throw new Error('Rule not found');
        store.upsert({...r, enabled: !!enabled});
        sendRules();
    },
    reorderRules({ids}) { store.reorder(ids); sendRules(); },
    async preset({kind, key}) {
        const rec = requestFor(key);
        const postData = rec.reqBody?.length ? rec.reqBody.toString('utf8') : undefined;
        const rule = makePreset(kind, {method: rec.method, url: rec.url, postData});
        store.upsert(rule);
        sendRules();
        return rule;
    },
    exportRules: () => store.rules(),
    importRules({rules}) {
        if (!Array.isArray(rules)) throw new Error('File does not contain a list of rules');
        const existing = new Set(store.rules().map(r => r.id));
        for (const r of rules) {
            if (!r || typeof r !== 'object' || !r.match || !r.actions) continue;
            store.upsert({...r, id: existing.has(r.id) || !r.id ? crypto.randomUUID() : r.id, hits: 0});
        }
        sendRules();
        return store.rules().length;
    },
    launch: ({url} = {}) => launchBrowsing(url),
    listUrls: () => settings.get().urls,
    saveUrl({url}) { const saved = settings.saveUrl(url || {}); sendSettings(); return saved; },
    deleteUrl({id}) { settings.deleteUrl(id); sendSettings(); },
    setRulesPaused({paused}) { settings.setPaused(paused); log('rules.paused', {paused: !!paused}); sendSettings(); return !!paused; },
    closeChrome: () => stopBrowsing(),
    async newTab({url}) {
        if (!browsing) return launchBrowsing(url);
        openInProfile(PROFILE, url || 'about:blank', browsing.env);
    },
    async reset() {
        // reopen the page the user was on, just with a clean profile
        const lastUrl = engine.groups.get(engine.lastGroup)?.url ?? null;
        await stopBrowsing();
        resetProfile(PROFILE);
        log('profile.reset');
        broadcast({t: 'toast', kind: 'ok', text: 'Profile reset. Starting a clean Chrome…'});
        await launchBrowsing(lastUrl || undefined);
    },
    clear() { engine.clear(); },
    async saveRequest({key, name}) {
        const snap = await engine.snapshot(key);
        const e = saved.add({...snap, ...(name ? {name} : {})});
        sendSaved();
        return {id: e.id, name: e.name};
    },
    openSaved({id}) {
        const e = saved.get(id);
        if (!e) throw new Error('Saved request not found');
        return engine.restore(e);
    },
    renameSaved({id, name}) { const e = saved.rename(id, name); sendSaved(); return e; },
    deleteSaved({id}) { saved.remove(id); sendSaved(); },
    resend({fromKey, method, url, headers, body}) {
        if (!method || !url) throw new Error('Nothing to send');
        return engine.resend({fromKey, method: String(method).toUpperCase(), url, headers: Array.isArray(headers) ? headers : [], body});
    },
    openLogs() { spawn(openCommand(), [log.dir], {stdio: 'ignore', detached: true}).on('error', () => {}).unref(); },
};

ui = await createUiServer({
    staticDir: UI_DIR,
    token,
    onRpc: (m, p) => {
        if (!Object.hasOwn(rpc, m)) throw new Error(`Unknown method ${m}`);
        return rpc[m](p);
    },
    onConnect: send => send({
        t: 'init',
        records: engine.records().map(summary),
        groups: engine.groupList(),
        rules: store.rules(),
        settings: settings.get(),
        saved: saved.list(),
        chrome: chromeInfo(),
    }),
    onFocus: () => focusWindow(),
});

fs.writeFileSync(INSTANCE, JSON.stringify({pid: process.pid, port: ui.port, token}), {mode: 0o600});

// Chrome restores an app window's last saved size/position, which would
// override --start-maximized; drop it so ReqMod always opens maximized.
function forgetWindowPlacement(profileDir) {
    const file = path.join(profileDir, 'Default', 'Preferences');
    try {
        const prefs = JSON.parse(fs.readFileSync(file, 'utf8'));
        if (prefs.browser?.app_window_placement) {
            delete prefs.browser.app_window_placement;
            fs.writeFileSync(file, JSON.stringify(prefs));
        }
    } catch { /* first run or unreadable: nothing to forget */ }
}

async function focusWindow() {
    if (!uiWindow) return;
    try {
        const {targetInfos} = await uiWindow.cdp.send('Target.getTargets');
        const page = targetInfos.find(t => t.type === 'page');
        if (!page) return;
        const {windowId} = await uiWindow.cdp.send('Browser.getWindowForTarget', {targetId: page.targetId});
        await uiWindow.cdp.send('Browser.setWindowBounds', {windowId, bounds: {windowState: 'normal'}});
        await uiWindow.cdp.send('Target.activateTarget', {targetId: page.targetId});
    } catch { /* best effort */ }
}

let shuttingDown = false;
async function shutdown() {
    if (shuttingDown) return;
    shuttingDown = true;
    store.flush();
    try { fs.rmSync(INSTANCE, {force: true}); } catch { /* ignore */ }
    await Promise.allSettled([stopBrowsing(), uiWindow?.chrome.close()]);
    engine.stop();
    ui.close();
    process.exit(0);
}
// A tab or worker can vanish mid-call; log it instead of letting Node exit.
process.on('unhandledRejection', e => console.error('ReqMod:', e?.message || e));
process.on('uncaughtException', e => console.error('ReqMod:', e?.stack || e));
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

if (process.env.REQMOD_NO_WINDOW) {
    console.log(`ReqMod UI: ${ui.url}`);
} else {
    forgetWindowPlacement(UI_PROFILE);
    const chrome = await launchChrome({profileDir: UI_PROFILE, args: [`--app=${ui.url}`, '--start-maximized', '--class=reqmod']});
    const cdp = await Cdp.connect(chrome.wsUrl);
    uiWindow = {chrome, cdp};
    chrome.proc.once('exit', shutdown);
    maximizeWindow(cdp);
}

// --start-maximized isn't always honoured for --app windows; maximize explicitly
async function maximizeWindow(cdp) {
    for (let i = 0; i < 40; i++) {
        try {
            const {targetInfos} = await cdp.send('Target.getTargets');
            const page = targetInfos.find(t => t.type === 'page');
            if (page) {
                const {windowId} = await cdp.send('Browser.getWindowForTarget', {targetId: page.targetId});
                await cdp.send('Browser.setWindowBounds', {windowId, bounds: {windowState: 'maximized'}});
                return;
            }
        } catch { /* window not ready yet */ }
        await new Promise(r => setTimeout(r, 100));
    }
}

// Chrome starts only when the user clicks Launch Chrome.
