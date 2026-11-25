// ReqMod entry point: single instance, UI window, launched Chrome, RPC.
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

import {launchChrome, resetProfile} from './chrome.js';
import {Cdp} from './cdp.js';
import {Session, summary} from './capture.js';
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
const token = crypto.randomBytes(32).toString('hex');
let browsing = null;            // {chrome, cdp, session}
let chromeState = 'stopped';    // 'stopped' | 'starting' | 'running'
let uiWindow = null;            // {chrome, cdp}
let ui;
let rulesTimer = null;

const chromeInfo = () => ({state: chromeState, tabs: browsing?.session.tabs() ?? [], capturing: !!browsing?.session.capturing});
const broadcast = obj => ui?.broadcast(obj);
const sendRules = () => broadcast({t: 'rules', rules: store.rules()});
const sendRulesSoon = () => { if (!rulesTimer) rulesTimer = setTimeout(() => { rulesTimer = null; sendRules(); }, 500); };
const setChrome = state => { chromeState = state; broadcast({t: 'chrome', chrome: chromeInfo()}); };

async function launchBrowsing() {
    if (browsing || chromeState === 'starting') return;
    setChrome('starting');
    try {
        const chrome = await launchChrome({profileDir: PROFILE, headless: !!process.env.REQMOD_HEADLESS, args: ['--class=reqmod-browser', '--window-size=1400,900']});
        const cdp = await Cdp.connect(chrome.wsUrl);
        const session = new Session(cdp, store);
        session.on('reqs', recs => broadcast({t: 'reqs', recs}));
        session.on('group', group => broadcast({t: 'group', group}));
        session.on('evicted', key => broadcast({t: 'evict', keys: [key]}));
        session.on('cleared', () => broadcast({t: 'cleared'}));
        session.on('tabs', () => broadcast({t: 'chrome', chrome: chromeInfo()}));
        session.on('rules-hit', sendRulesSoon);
        session.on('capture', () => broadcast({t: 'chrome', chrome: chromeInfo()}));
        browsing = {chrome, cdp, session};
        chrome.proc.once('exit', () => {
            session.stop();
            cdp.close();
            if (browsing?.chrome === chrome) browsing = null;
            setChrome('stopped');
        });
        await session.start();
        setChrome('running');
    } catch (e) {
        browsing = null;
        setChrome('stopped');
        broadcast({t: 'toast', kind: 'error', text: e.message});
    }
}

async function stopBrowsing() {
    if (!browsing) return;
    const {chrome} = browsing;
    await chrome.close();
}

function requestFor(key) {
    const rec = browsing?.session.recs.get(key);
    if (!rec) throw new Error('Request no longer in the list');
    return rec;
}

// ---- RPC -------------------------------------------------------------------
const rpc = {
    async getDetail({key}) {
        const s = browsing?.session;
        if (!s) throw new Error('Chrome is not running');
        const detail = s.detail(key);
        if (!detail) throw new Error('Request no longer in the list');
        return {detail, ...(await s.getBody(key))};
    },
    async saveRule({rule}) {
        if (!rule?.id || !rule.match || !rule.actions) throw new Error('Invalid rule');
        store.upsert({hits: 0, createdAt: Date.now(), ...rule});
        await browsing?.session.refreshPatterns();
        sendRules();
        return rule;
    },
    async deleteRule({id}) { store.remove(id); await browsing?.session.refreshPatterns(); sendRules(); },
    async toggleRule({id, enabled}) {
        const r = store.get(id);
        if (!r) throw new Error('Rule not found');
        store.upsert({...r, enabled: !!enabled});
        await browsing?.session.refreshPatterns();
        sendRules();
    },
    async reorderRules({ids}) { store.reorder(ids); sendRules(); },
    async preset({kind, key}) {
        const rec = requestFor(key);
        let postData = rec.postData;
        if (rec.hasPostData && postData == null) postData = (await browsing.session.getBody(key)).postData;
        const rule = makePreset(kind, {method: rec.method, url: rec.url, postData});
        store.upsert(rule);
        await browsing.session.refreshPatterns();
        sendRules();
        return rule;
    },
    exportRules: () => store.rules(),
    async importRules({rules}) {
        if (!Array.isArray(rules)) throw new Error('File does not contain a list of rules');
        const existing = new Set(store.rules().map(r => r.id));
        for (const r of rules) {
            if (!r || typeof r !== 'object' || !r.match || !r.actions) continue;
            store.upsert({...r, id: existing.has(r.id) || !r.id ? crypto.randomUUID() : r.id, hits: 0});
        }
        await browsing?.session.refreshPatterns();
        sendRules();
        return store.rules().length;
    },
    launch: () => launchBrowsing(),
    closeChrome: () => stopBrowsing(),
    async capture({on}) {
        if (!browsing) throw new Error('Launch Chrome first');
        await browsing.session.capture(on);
        return !!on;
    },
    async newTab({url}) {
        if (!browsing) { await launchBrowsing(); return; }
        await browsing.session.newTab(url || 'about:blank');
    },
    async reset() {
        await stopBrowsing();
        resetProfile(PROFILE);
        broadcast({t: 'toast', kind: 'ok', text: 'Profile reset. Starting a clean Chrome…'});
        await launchBrowsing();
    },
    clear() { browsing?.session.clear(); },
    async reloadTab({targetId}) { await browsing?.session.reloadTab(targetId); },
    setRecording({on}) { browsing?.session.setRecording(on); return !!on; },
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
        records: browsing ? browsing.session.records().map(summary) : [],
        groups: browsing?.session.groupList() ?? [],
        rules: store.rules(),
        chrome: chromeInfo(),
    }),
    onFocus: () => focusWindow(),
});

fs.writeFileSync(INSTANCE, JSON.stringify({pid: process.pid, port: ui.port, token}), {mode: 0o600});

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
    const chrome = await launchChrome({profileDir: UI_PROFILE, args: [`--app=${ui.url}`, '--window-size=1320,820', '--class=reqmod']});
    const cdp = await Cdp.connect(chrome.wsUrl);
    uiWindow = {chrome, cdp};
    chrome.proc.once('exit', shutdown);
}

// Chrome starts only when the user clicks Launch Chrome.
