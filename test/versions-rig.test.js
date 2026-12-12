// Version history keeps the rig sidecar (stage 4a): snapshot saves assets/<id>.rig.json, restore puts it back, and a
// version saved before sidecars were kept still restores without touching the current one. Everything happens in a
// temp folder (KILN_VERSIONS_ROOT); the real assets/, out/ and versions/ are never read or written.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kiln-versions-'));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));
process.env.KILN_VERSIONS_ROOT = tmp;
const { snapshot, restore, listVersions } = await import('../src/versions.js');

const A = (f) => path.join(tmp, 'assets', f);
const write = (f, s) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, s); };
const SRC = "export const meta = { name: 'fig' };\nexport default () => [];\n";
write(A('fig.kiln.js'), SRC);
write(path.join(tmp, 'out', 'fig.glb'), 'glTF');

test('versions: snapshot saves the rig sidecar, a changed sidecar is a new version, restore brings it back', () => {
  write(A('fig.rig.json'), '{ "bones": { "hips": { "at": [0, 0.4, 0] } } }');
  const v1 = snapshot('fig', { note: 'first' });
  assert.equal(v1.n, 1); assert.equal(v1.rigFile, true);
  assert.equal(fs.readFileSync(path.join(v1.dir, 'rig.json'), 'utf8'), '{ "bones": { "hips": { "at": [0, 0.4, 0] } } }');
  assert.ok(v1.dir.startsWith(tmp), 'versions are written under KILN_VERSIONS_ROOT');
  assert.equal(snapshot('fig'), null, 'nothing changed');
  write(A('fig.rig.json'), '{ "bones": { "hips": { "at": [0, 0.5, 0] } } }');
  const v2 = snapshot('fig', { note: 'hips up' });
  assert.equal(v2.n, 2, 'a sidecar change alone makes a new version');
  restore('fig', 1);
  assert.match(fs.readFileSync(A('fig.rig.json'), 'utf8'), /0\.4/);
  // a version saved without a sidecar (and saying so) removes the current one on restore
  fs.rmSync(A('fig.rig.json'));
  const v3 = snapshot('fig', { note: 'no rig' });
  assert.equal(v3.rigFile, false);
  restore('fig', 2);
  assert.match(fs.readFileSync(A('fig.rig.json'), 'utf8'), /0\.5/);
  restore('fig', 3);
  assert.ok(!fs.existsSync(A('fig.rig.json')));
});

test('versions: a version saved before sidecars were kept restores and leaves the current sidecar alone', () => {
  const d = path.join(tmp, 'versions', 'old', 'v001');
  write(path.join(d, 'source.kiln.js'), SRC.replace("'fig'", "'old'"));
  write(path.join(d, 'meta.json'), JSON.stringify({ n: 1, time: '2026-12-01 10:00', note: 'old', by: 'you', draft: false, hash: 'abc' }));   // no "rigFile"
  write(A('old.kiln.js'), 'changed since');
  write(A('old.rig.json'), '{ "default": "spine" }');
  restore('old', 1);
  assert.equal(fs.readFileSync(A('old.kiln.js'), 'utf8'), SRC.replace("'fig'", "'old'"));
  assert.equal(fs.readFileSync(A('old.rig.json'), 'utf8'), '{ "default": "spine" }');
  assert.equal(listVersions('old').length, 1);
});

test('versions: the hash of an asset without options, breakable settings or a rig is what it always was', () => {
  write(A('plain.kiln.js'), SRC);
  const v = snapshot('plain');
  assert.equal(v.hash, crypto.createHash('sha1').update(SRC + '\0').digest('hex').slice(0, 12));
  assert.equal(v.rigFile, false);
});
