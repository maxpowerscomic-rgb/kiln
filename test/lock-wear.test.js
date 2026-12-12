// Part locks (src/lock.js) and the quick wear preview (src/wearpreview.js). Everything is written to a temp folder.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PNG } from 'pngjs';
import { buildAsset } from '../src/build.js';
import { check } from '../src/check.js';
import { lockParts, unlockParts, lockFile } from '../src/lock.js';
import { wearPreview } from '../src/wearpreview.js';
import { exportGLB } from '../src/export.js';
import { compareExports } from '../src/exportdiff.js';
import { patchBake } from '../src/patchbake.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kiln-lock-')); test.after(() => fs.rmSync(dir, { recursive: true, force: true }));
const write = (n, body, meta = '') => { const f = path.join(dir, n + '.kiln.js'); fs.writeFileSync(f, `export const meta = { name: '${n}'${meta} };\nexport default ({ box, cyl, sphere, part }) => [${body}];\n`); return f; };
const build = (f) => buildAsset(f, { timeline: false });
const raw = (b, n) => { const g = b.parts.find((p) => p.name === n).geometry; return ['position', 'normal', 'uv'].map((k) => Buffer.from(g.attributes[k].array.buffer).toString('hex')).join('|') + g.index.array.join(); };
const BODY = "part('body', box(1, 1, 1, { round: 0.1 }).cut(cyl(0.2, 2)), { swatch: 'wood', grad: 'asset' })";

test('a locked part is identical after its code changes, the asset grows, or the code drops it', async () => {
  const f = write('a', `${BODY}, part('lid', box(1, 0.2, 1).at(0, 1, 0), { swatch: 'iron' })`), first = raw(await build(f), 'body');
  assert.deepEqual((await lockParts(f, ['body'])).locked, ['body']);
  let b = await build(f); assert.equal(raw(b, 'body'), first); assert.deepEqual(b.locked, [{ name: 'body', state: 'same' }]);
  const lid = raw(b, 'lid');
  write('a', "part('body', box(2, 1, 1), { swatch: 'iron' }), part('lid', box(1, 3, 1).at(0, 1, 0), { swatch: 'iron' })");
  b = await build(f); assert.equal(raw(b, 'body'), first); assert.notEqual(raw(b, 'lid'), lid, 'an unlocked part still follows the code');
  assert.equal(b.locked[0].state, 'changed'); assert.ok(check(b).warnings.some((w) => /"body" is locked.*code differs/.test(w)));
  write('a', "part('lid', box(1, 3, 1), { swatch: 'iron' })");
  b = await build(f); assert.equal(raw(b, 'body'), first); assert.equal(b.locked[0].state, 'missing');
});
test('locking again keeps the copy; --update takes the code; unlock removes the file', async () => {
  const f = write('b', BODY); await lockParts(f, ['all']); const one = raw(await build(f), 'body');
  write('b', "part('body', box(2, 1, 1), { swatch: 'iron' })");
  assert.deepEqual((await lockParts(f, ['body'])).already, ['body']); assert.equal(raw(await build(f), 'body'), one);
  await lockParts(f, ['body'], { relock: true }); const b = await build(f); assert.notEqual(raw(b, 'body'), one); assert.equal(b.locked[0].state, 'same');
  unlockParts(f, ['body']); assert.ok(!fs.existsSync(lockFile(f))); assert.equal((await build(f)).locked, undefined);
});
test('what cannot be kept exact is refused, all or nothing; a broken lock file stops the build', async () => {
  const f = write('c', `${BODY}, part('p', box(1, 1, 1).at(3, 0, 0), { swatch: 'iron', paint: [{ swatch: 'wood', where: (q) => q.x > 3 }] })`);
  await assert.rejects(lockParts(f, ['body', 'p']), /nothing was locked[\s\S]*function/); assert.ok(!fs.existsSync(lockFile(f)));
  await assert.rejects(lockParts(f, ['nope']), /no part named nope/);
  fs.writeFileSync(lockFile(f), '{'); await assert.rejects(build(f), /cannot be read/);
});
test('baked surfaces lock too', async () => {
  const f = write('d', "part('body', box(1, 1, 1), { surf: { type: 'paint', color: '#8c1f2b', wear: 0.6 } })"), pos = async () => { const a = (await build(f)).parts.find((p) => p.name === 'body').geometry.attributes.position.array, v = new Set(); for (let i = 0; i < a.length; i += 3) v.add(`${a[i]},${a[i + 1]},${a[i + 2]}`); return [...v].sort().join('|'); };   // the chart layout may reorder them
  const one = await pos(); await lockParts(f, ['body']); write('d', "part('body', box(2, 1, 1), { surf: 'steel' }), part('x', box(1, 1, 1).at(3, 0, 0), { surf: 'paint' })"); assert.equal(await pos(), one);
  assert.equal((await build(f)).parts.find((p) => p.name === 'body').surf.type, 'paint');
});
test('wear preview: more wear changes the picture more, the code\'s settings get a row, bad values are refused', async () => {
  const f = write('e', BODY, ', wear: { edges: 0.9, dirt: 0.1 }'), before = fs.readFileSync(f, 'utf8'), r = await wearPreview(f, { edges: 0.2, cell: 120, views: ['3/4'] });
  assert.deepEqual(r.rows, ['clean', 'light', 'medium', 'heavy', 'as set', 'yours']);
  const p = PNG.sync.read(r.png), H = p.height / 6, diff = (a) => { let s = 0; for (let y = 14; y < H; y++) for (let x = 0; x < p.width; x++) s += Math.abs(p.data[((y + a * H) * p.width + x) * 4] - p.data[(y * p.width + x) * 4]); return s; };
  assert.ok(diff(1) > 0 && diff(3) > diff(2) && diff(2) > diff(1), [1, 2, 3].map(diff).join()); assert.equal(fs.readFileSync(f, 'utf8'), before);
  await assert.rejects(wearPreview(f, { dirt: 2 }), /0 to 1/);
});
test('locked parts are identical at every detail level; a budget shortfall is counted, not fixed; diff sees only what changed', async () => {
  const meta = ', lods: [0.5, 0.2], budget: 4000', ball = "part('ball', sphere(0.5, { seg: 24 }), { swatch: 'iron' })", box = (y) => `, part('box', box(0.4, 0.4, 0.4).at(2, ${y}, 0), { swatch: 'wood' })`;
  const make = (body, m = meta) => { const f = path.join(dir, 'l.kiln.js'); fs.writeFileSync(f, `export const meta = { name: 'l'${m} };\nexport default ({ box, sphere, part }) => [${body}];\n`); return f; };
  const f = make(ball + box(0)); await lockParts(f, ['ball']);
  const a = path.join(dir, 'a.glb'), b = path.join(dir, 'b.glb'), levels = async () => { const x = await build(f); return { x, s: [x.parts[0].geometry, ...x.lods.map((L) => L.parts.get('ball'))].map((g) => g && Array.from(g.attributes.position.array).join()) }; };
  const one = await levels(); await exportGLB(one.x, a);
  make(ball.replace('0.5', '0.8') + box(1)); const two = await levels(); await exportGLB(two.x, b);
  assert.deepEqual(two.s, one.s); assert.deepEqual(two.x.conflicts, []);
  const d = await compareExports(a, b); assert.ok(d.changes.length && d.changes.every((c) => c.part === 'box' && c.movedMm > 900), JSON.stringify(d.changes));
  make(ball + box(0), ', lods: [0.5, 0.2], budget: 100'); const over = await levels();
  assert.deepEqual(over.s, one.s); const msg = check(over.x).errors.join(' | ');
  assert.match(msg, new RegExp(`level 0 is ${over.x.parts.reduce((n, p) => n + p.tris, 0) - 100} triangles short`)); assert.match(msg, /level 1 is \d+ triangles short/);
});
test('a repaint reuses the dirt and edge maps; a shape change bakes again', async () => {
  process.env.KILN_CACHE_DIR = dir;
  const w = (sw, size = 1) => write('w', `part('body', box(${size}, 1, 1, { round: 0.1 }), { swatch: '${sw}' })`, ', wear: { size: 256, samples: 4 }');
  const one = (await build(w('wood'))).wear, two = (await build(w('iron'))).wear, three = (await build(w('iron', 2))).wear;
  delete process.env.KILN_CACHE_DIR;
  assert.ok(!one.stats.cached && two.stats.cached && !three.stats.cached); assert.ok(one.png.equals(two.png));
});
test('a timed patch bake draws the picked part and estimates the whole', async () => {
  const f = write('pb', "part('rim', cyl(0.5, 0.2), { swatch: 'iron' }), part('top', box(0.4, 0.4, 0.4).at(0, 0.3, 0), { swatch: 'wood' })");
  const r = await patchBake(f, 'rim'); assert.ok(r.png.length > 500 && r.estimateSeconds[1] >= r.estimateSeconds[0]); await assert.rejects(patchBake(f, 'x'), /pick a part: rim, top/);
});
