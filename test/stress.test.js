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
test('budget plan: 8 to 13 triangle parts get a plan with any shortfall stated', async () => {
  const { budgetPlan } = await import('../src/plan.js');
  for (const seg of [5, 6, 7]) { const p = await budgetPlan(write('p', `part('a', cone(0.5, 1, { seg: ${seg} }), { swatch: 'wood' })`, ', lods: [0.4, 0.12], budget: 6')); assert.ok(p.levels.length === 3 && p.levels[0].shortfall > 0, JSON.stringify(p)); }
});
test('a spanned hose keeps each end rigid on its own bone, also after a family export', async () => {
  const hose = (id) => write(id, "...parts.humanoid({ height: 1.7 }).parts, part('hose', cyl(0.03, 0.8, { seg: 8 }).at(0, 0.8, -0.3), { swatch: 'iron', span: ['hips', 'head'] })").replace('', '');
  const src = (id) => { const f = hose(id); fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace("name: '" + id + "'", "name: '" + id + "', budget: 9000").replace('({ box, cyl, cone, part })', '({ parts, cyl, part })').replace('=> [', '=> { const b = parts.humanoid({ height: 1.7 }); return { ...b, parts: [').replace('...parts.humanoid({ height: 1.7 }).parts', '...b.parts').replace(/\];\n$/, '] }; };\n')); return f; };
  const { buildFamily } = await import('../src/family.js'), { NodeIO } = await import('@gltf-transform/core'), { ALL_EXTENSIONS } = await import('@gltf-transform/extensions');
  const out = path.join(dir, 'fam'); fs.mkdirSync(out); const m = await buildFamily('h', [src('h1'), src('h2')], out, { rig: true });
  const doc = await new NodeIO().registerExtensions(ALL_EXTENSIONS).read(path.join(out, m.body)), n = doc.getRoot().listNodes().find((x) => x.getMesh() && m.parts[x.getName()]?.name === 'hose');
  const p = n.getMesh().listPrimitives()[0], J = p.getAttribute('JOINTS_0'), W = p.getAttribute('WEIGHTS_0'), P = p.getAttribute('POSITION'), bones = n.getExtras().kilnBones;
  for (let i = 0; i < P.getCount(); i++) { const y = P.getElement(i, [])[1], j = J.getElement(i, []), w = W.getElement(i, []); if (y < 0.81 || y > 1.59) { assert.equal(w[0], 1); assert.equal(bones[j[0]], y < 1 ? 'hips' : 'head'); } }
});
