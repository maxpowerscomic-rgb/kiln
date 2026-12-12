// F-624: a removed reference picture leaves refs/<id>/ (to .trash), with its credit, and is no longer listed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { removeRef } from '../server/refs.js';
import { DIR, listRefs } from '../server/library.js';

test('removeRef moves the picture and its credit to the trash; bad names are refused', () => {
  const id = '_test_rmref', dir = path.join(DIR.refs, id); fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'a.png'), 'x'); fs.writeFileSync(path.join(dir, 'b.png'), 'y');
  fs.writeFileSync(path.join(dir, 'credits.json'), JSON.stringify([{ file: 'a.png', by: 'p' }, { file: 'b.png', by: 'q' }]));
  try {
    assert.throws(() => removeRef(id, '../a.png')); assert.throws(() => removeRef(id, 'credits.json')); assert.throws(() => removeRef(id, 'nope.png'));
    const dest = removeRef(id, 'a.png');
    assert.deepEqual(listRefs(id).map((r) => r.file), ['b.png']);
    assert.ok(fs.existsSync(path.join(dest, 'a.png')));
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'credits.json'), 'utf8')).map((c) => c.file), ['b.png']);
    fs.rmSync(dest, { recursive: true });
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
