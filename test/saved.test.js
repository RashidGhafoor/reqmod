import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createSavedStore} from '../src/server/saved.js';

test('saved requests persist, rename and delete', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reqmod-saved-'));
    const s = createSavedStore(dir);
    const a = s.add({method: 'GET', url: 'https://app.example.com/a', name: 'a', postData: null, body: 'x'});
    assert.ok(a.id && a.savedAt);
    s.rename(a.id, 'First');
    const again = createSavedStore(dir);
    assert.equal(again.list()[0].name, 'First');
    assert.equal(again.get(a.id).body, 'x');
    again.remove(a.id);
    assert.equal(createSavedStore(dir).list().length, 0);
});

test('very large bodies are trimmed when saving', () => {
    const s = createSavedStore(fs.mkdtempSync(path.join(os.tmpdir(), 'reqmod-saved-')));
    const big = 'x'.repeat(6 * 1024 * 1024);
    const e = s.add({method: 'GET', url: 'https://app.example.com/b', name: 'b', body: big});
    assert.ok(e.body.length <= 5 * 1024 * 1024);
    assert.equal(e.truncated, true);
});
