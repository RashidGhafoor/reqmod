import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createStore} from '../src/server/store.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'reqmod-store-'));
const r = id => ({id, name: id, enabled: true, hits: 0, match: {}, actions: {}});

test('upsert, remove, reorder persist across instances', () => {
    const dir = tmp();
    const s = createStore(dir);
    assert.deepEqual(s.rules(), []);
    s.upsert(r('a')); s.upsert(r('b')); s.upsert({...r('a'), name: 'A2'});
    assert.deepEqual(s.rules().map(x => x.name), ['A2', 'b']);
    s.reorder(['b', 'a']);
    s.remove('b');
    s.upsert(r('c'));
    assert.deepEqual(createStore(dir).rules().map(x => x.id), ['a', 'c']);
});

test('bumpHits increments and persists', () => {
    const dir = tmp();
    const s = createStore(dir);
    s.upsert(r('a'));
    s.bumpHits(['a', 'a', 'missing']);
    s.flush();
    assert.equal(createStore(dir).rules()[0].hits, 2);
});

test('corrupt rules.json is kept as .bak and store starts empty', () => {
    const dir = tmp();
    fs.writeFileSync(path.join(dir, 'rules.json'), '{nope');
    const s = createStore(dir);
    assert.deepEqual(s.rules(), []);
    assert.equal(fs.readFileSync(path.join(dir, 'rules.json.bak'), 'utf8'), '{nope');
});

test('replaceAll validates input shape', () => {
    const s = createStore(tmp());
    assert.throws(() => s.replaceAll({}), /array/);
    s.replaceAll([r('x')]);
    assert.equal(s.rules()[0].id, 'x');
});
