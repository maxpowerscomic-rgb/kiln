// The export watcher (src/watch.js): files compared part by part before a build may replace the last good one.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kiln-watch-')), out = path.join(dir, 'out'); test.after(() => fs.rmSync(dir, { recursive: true, force: true }));
const kiln = (...a) => { const r = spawnSync(process.execPath, [path.resolve(import.meta.dirname, '../bin/kiln.js'), ...a], { encoding: 'utf8', env: { ...process.env, KILN_OUT_DIR: out } }); return { code: r.status, text: r.stdout + r.stderr }; };
const f = path.join(dir, 'w.kiln.js'), glb = path.join(out, 'w.glb'), hash = () => crypto.createHash('sha1').update(fs.readFileSync(glb)).digest('hex');
const src = ({ hat = 'iron', body = 'wood', x = 0, grip = 1, merge = '' } = {}) => fs.writeFileSync(f, `export const meta = { name: 'w', budget: 9000, lods: [0.5]${merge} };\nexport default ({ sphere, box, part, anchor }) => [part('body', sphere(0.5, { seg: 48 }).sit(), { swatch: '${body}' }), part('pin', box(0.1, 0.1, 0.1).at(${x}, 0.4, 0.5), { swatch: 'wood' }), part('hat', box(0.4, 0.2, 0.4).at(0, 0.95, 0), { swatch: '${hat}' }), anchor('grip', [${grip}, 0, 0])];\n`);
const build = (...a) => kiln('build', f, '--no-sheet', ...a), watch = () => JSON.parse(fs.readFileSync(path.join(out, 'w.report.json'))).watch;

test('a requested repaint passes; anything else that moved or changed colour fails, with numbers, and the good file stays', () => {
  src(); let r = build(); assert.equal(r.code, 0, r.text); r = build('--only=none'); assert.equal(r.code, 0, r.text); assert.match(r.text, /identical to the last good export/);
  src({ hat: 'wood' }); r = build('--only=hat'); assert.equal(r.code, 0, r.text); assert.match(r.text, /LOD0 hat: recoloured.*rgb\(/); assert.deepEqual(new Set(watch().changes.map((c) => c.part)), new Set(['hat']));
  const good = hash();
  src({ hat: 'iron', x: 0.00004 }); r = build('--only=hat'); assert.equal(r.code, 1); assert.match(r.text, /watch: outside --only: LOD0 pin: moved, centre 0\.04 mm/); assert.match(r.text, /LOD1 pin/); assert.equal(hash(), good);
  src({ hat: 'iron', body: 'iron' }); r = build('--only=hat'); assert.equal(r.code, 1); assert.match(r.text, /outside --only: LOD0 body: recoloured/); assert.equal(hash(), good);
  src({ hat: 'wood', grip: 1.002 }); r = build('--only=hat'); assert.equal(r.code, 1); assert.match(r.text, /anchor grip: moved 2 mm/); assert.equal(hash(), good);
  r = build('--only=hat', '--accept-changes'); assert.equal(r.code, 0, r.text); assert.match(r.text, /accepted: outside --only/);
});
test('without --only the changes are listed and nothing is blocked; merged parts are told apart', () => {
  src({ merge: ", merge: 'material'" }); build(); src({ merge: ", merge: 'material'", x: 0.3 }); const r = build(); assert.equal(r.code, 0, r.text);
  assert.deepEqual(new Set(watch().changes.map((c) => c.part)), new Set(['pin'])); assert.match(r.text, /pin: moved, centre 300 mm/);
});
test('a locked part is held by the watcher too, at every level; a deliberate --update is not a violation', async () => {
  src(); build(); assert.equal(kiln('lock', f, 'body').code, 0); let r = build(); assert.equal(r.code, 0, r.text); r = build(); assert.equal(r.code, 0, r.text); const good = hash();
  // the file itself is damaged behind the lock's back: only a comparison of the files can see it
  const { watchExport } = await import('../src/watch.js'), { readLocks } = await import('../src/lock.js'), { NodeIO } = await import('@gltf-transform/core'), { ALL_EXTENSIONS } = await import('@gltf-transform/extensions');
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS), d = await io.read(glb); d.getRoot().listNodes().find((n) => n.getName() === 'body__lod1').setTranslation([0, 0.002, 0]); const bad = path.join(dir, 'bad.glb'); await io.write(bad, d);
  const w = await watchExport({ before: glb, after: bad, locks: readLocks(f), last: JSON.parse(fs.readFileSync(path.join(out, 'w.report.json'))) }); assert.equal(w.violations.length, 1); assert.match(w.violations[0], /^locked: LOD1 body: moved, centre 2 mm/);
  src({ body: 'iron' }); r = build(); assert.equal(r.code, 0, r.text); assert.equal(watch().changes.length, 0); assert.equal(hash(), good);
  assert.equal(kiln('lock', f, 'body', '--update').code, 0); r = build(); assert.equal(r.code, 0, r.text); assert.ok(watch().changes.some((c) => c.part === 'body'));
});

test('baked parts: the requested repaint passes with a neighbour tint noted; a neighbour really repainted fails', async (t) => {
  const { chooseBrowser } = await import('../src/browser.js'); try { chooseBrowser({}); } catch { return t.skip('no browser'); }
  const b = path.join(dir, 'b.kiln.js'), make = (helm, rim) => fs.writeFileSync(b, `export const meta = { name: 'b', budget: 9000, texture: 512 };\nexport default ({ sphere, box, part }) => [part('helm', sphere(0.5, { seg: 32 }).sit(), { surf: { type: 'paint', color: '${helm}' } }), part('rim', box(0.9, 0.1, 0.9).at(0, 0.3, 0), { surf: { type: 'plastic', color: '${rim}' } })];\n`), go = (...a) => kiln('build', b, '--no-sheet', ...a);
  make('#2a8c8c', '#b08040'); let r = go(); assert.equal(r.code, 0, r.text); make('#7722cc', '#b08040'); r = go('--only=helm'); assert.equal(r.code, 0, r.text); assert.match(r.text, /LOD0 helm: recoloured/);
  make('#7722cc', '#a88048'); r = go('--only=helm'); assert.equal(r.code, 1, r.text); assert.match(r.text, /outside --only: LOD0 rim: recoloured/);
});
test('a rigged hand whose bone moved 10 cm is caught, though its mesh data is unchanged', async () => {
  const { NodeIO } = await import('@gltf-transform/core'), { ALL_EXTENSIONS } = await import('@gltf-transform/extensions'), { watchExport } = await import('../src/watch.js'), g = path.join(dir, 'claw.kiln.js'), one = path.join(out, 'claw.rig.glb'), two = path.join(dir, 'two.glb');
  fs.writeFileSync(g, "export const meta = { name: 'claw', budget: 9000 };\nexport default ({ parts }) => parts.humanoid({ height: 1.7, clips: true });\n"); const r = kiln('build', g, '--rig', '--no-sheet'); assert.equal(r.code, 0, r.text);
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS), d = await io.read(one), n = d.getRoot().listNodes().find((x) => x.getExtras().kilnBone === 'hand_r'), t = n.getTranslation(); n.setTranslation([t[0] + 0.1, t[1], t[2]]); await io.write(two, d);
  const w = await watchExport({ before: one, after: two, only: ['head'] }); assert.ok(w.violations.some((v) => /bone hand_r: moved 100 mm/.test(v)), w.violations.join('\n'));
});
