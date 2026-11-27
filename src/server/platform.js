// Small OS differences: where Chrome lives, how to open a folder.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const MAC_CHROME = [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    path.join(os.homedir(), 'Applications/Google Chrome.app/Contents/MacOS/Google Chrome'),
    '/Applications/Google Chrome Beta.app/Contents/MacOS/Google Chrome Beta',
];

export function chromeBinary(platform = process.platform, exists = fs.existsSync) {
    if (process.env.REQMOD_CHROME) return process.env.REQMOD_CHROME;
    if (platform === 'darwin') return MAC_CHROME.find(p => exists(p)) || MAC_CHROME[0];
    return 'google-chrome';
}

export const openCommand = (platform = process.platform) => (platform === 'darwin' ? 'open' : 'xdg-open');
