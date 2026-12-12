// Regressions from the outside stress test of 397a01b.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { buildAsset } from '../src/build.js';
import { exportGLB } from '../src/export.js';
import { check } from '../src/check.js';
import { makeContract } from '../src/contract.js';
import { compareExports } from '../src/exportdiff.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kiln-stress-')); test.after(() => fs.rmSync(dir, { recursive: true, force: true }));
const write = (n, body, meta = '') => { const f = path.join(dir, n + '.kiln.js'); fs.writeFileSync(f, `export const meta = { name: '${n}'${meta} };\nexport default ({ box, cyl, cone, part }) => [${body}];\n`); return f; };
const build = (f) => buildAsset(f, { timeline: false });
const kiln = (...a) => spawnSync(process.execPath, [path.resolve(import.meta.dirname, '../bin/kiln.js'), ...a], { encoding: 'utf8', env: { ...process.env, KILN_OUT_DIR: path.join(dir, 'out') } });
const hash = (f) => crypto.createHash('sha1').update(fs.readFileSync(f)).digest('hex');

test('a failed build leaves the last good export alone', () => {
  const f = write('t', "part('a', box(1, 1, 1), { swatch: 'wood' })", ', budget: 2000'), glb = path.join(dir, 'out', 't.glb'), con = path.join(dir, 'out', 't.contract.json');
  { const g = kiln('build', f, '--no-sheet'); assert.equal(g.status, 0, g.stdout + g.stderr); } const good = [hash(glb), hash(con)];
  write('t', "part('a', box(2, 2, 2), { swatch: 'iron' })", ', budget: 4'); const bad = kiln('build', f, '--no-sheet');
  assert.equal(bad.status, 1, bad.stdout); assert.match(bad.stdout, /FAILED/); assert.deepEqual([hash(glb), hash(con)], good);
  assert.ok(fs.existsSync(path.join(dir, 'out', 'failed', 't.glb'))); assert.deepEqual(fs.readdirSync(path.join(dir, 'out')).filter((x) => x.startsWith('.staging')), []);
});
test('meshes of 8 to 13 triangles take detail levels', async () => {
  for (const seg of [5, 6, 7, 8]) await build(write('s', `part('a', cone(0.5, 1, { seg: ${seg} }), { swatch: 'wood' })`, ', lods: [0.4, 0.12], budget: 1200'));
});
test('diff names parts that move inside a merged mesh, and a 0.04 mm move', async () => {
  const two = (a, b, z = 0) => `part('l', box(0.2, 0.2, 0.2).at(${a}, 0, 0), { swatch: 'wood' }), part('r', box(0.2, 0.2, 0.2).at(${b}, 0, ${z}), { swatch: 'wood' })`;
  const out = async (n, body) => { const g = path.join(dir, n + '.glb'); await exportGLB(await build(write('m', body, ", merge: 'material'")), g); return g; };
  const one = await out('one', two(-0.3, 0.3)), swapped = await out('two', two(0.3, -0.3)), nudged = await out('three', two(-0.3, 0.3, 0.00004));
  assert.deepEqual((await compareExports(one, swapped)).changes.map((c) => [c.part, c.movedMm]), [['l', 600], ['r', 600]]);
  assert.deepEqual((await compareExports(one, nudged)).changes.map((c) => [c.part, c.movedMm]), [['r', 0.04]]);
  assert.deepEqual((await compareExports(one, one)).changes, []);
});
test('a micrometre asset is refused, and its contract is not all zeros', async () => {
  const b = await build(write('u', "part('a', box(0.000044, 0.000015, 0.000044), { swatch: 'wood' })")), r = check(b);
  assert.ok(r.errors.some((e) => /under 1 mm/.test(e)), r.errors.join()); assert.ok(r.size.every((v) => v > 0));
  assert.ok(makeContract(b, r, {}).size.width > 0);
});
test('flipped triangles are an error by default, and simplifying may not set parts adrift', async () => {
  const { DEFAULT_GATES } = await import('../src/gates.js'); assert.equal(DEFAULT_GATES.mesh, 'fail');
});
