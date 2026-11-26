import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createSettings} from '../src/server/settings.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'reqmod-settings-'));

test('saved URLs: normalised, persisted, renamed, deleted', () => {
    const dir = tmp();
    const s = createSettings(dir);
    assert.deepEqual(s.get(), {urls: [], rulesPaused: false});
    const a = s.saveUrl({name: 'Local UI', url: 'localhost:4200'});
    assert.equal(a.url, 'http://localhost:4200/');
    const b = s.saveUrl({name: '', url: 'stage.upwork.com/nx/find-work/'});
    assert.equal(b.url, 'https://stage.upwork.com/nx/find-work/');
    assert.equal(b.name, 'stage.upwork.com', 'name defaults to host');
    assert.equal(s.saveUrl({name: 'IP', url: '127.0.0.1:8765/x'}).url, 'http://127.0.0.1:8765/x');
    s.saveUrl({id: a.id, name: 'Local', url: 'http://localhost:4300'});
    s.deleteUrl(b.id);
    const again = createSettings(dir).get();
    assert.deepEqual(again.urls.map(u => [u.name, u.url]), [['Local', 'http://localhost:4300/'], ['IP', 'http://127.0.0.1:8765/x']]);
});

test('invalid URLs are rejected', () => {
    const s = createSettings(tmp());
    assert.throws(() => s.saveUrl({name: 'x', url: ''}), /valid URL/);
    assert.throws(() => s.saveUrl({name: 'x', url: 'ht tp://bad host'}), /valid URL/);
    assert.throws(() => s.saveUrl({name: 'x', url: 'javascript:alert(1)'}), /valid URL/);
});

test('rules pause persists', () => {
    const dir = tmp();
    createSettings(dir).setPaused(true);
    assert.equal(createSettings(dir).get().rulesPaused, true);
});
