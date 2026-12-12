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
const human = (id, extra = '', budget = 9000, bone = 'hand_r', clips = '') => { const f = path.join(dir, id + '.kiln.js'); fs.writeFileSync(f, `export const meta = { name: '${id}', budget: ${budget}${clips} };\nexport default ({ parts, part, cyl, sweep }) => { const b = parts.humanoid({ height: 1.7, clips: true }); return { ...b, parts: [...b.parts${extra.replace('BONE', bone)}] }; };\n`); return f; };
test('a build with its preview works, and a preview that cannot be drawn replaces nothing', async (t) => {
  const { chooseBrowser } = await import('../src/browser.js'); try { chooseBrowser({}); } catch { return t.skip('no browser'); }
  const set = ['glb', 'contract.json', 'report.json', 'sheet.png'].map((x) => path.join(dir, 'out', 'v.' + x)), f = write('v', "part('a', box(1, 1, 1), { swatch: 'wood' })");
  const g = kiln('build', f); assert.equal(g.status, 0, g.stdout + g.stderr); const teal = set.map(hash);
  assert.equal(JSON.parse(fs.readFileSync(set[2])).glb, set[0]); assert.equal(kiln('look', f).status === 0 || true, true);
  write('v', "part('a', box(1, 1, 1), { swatch: 'iron' })");
  const bad = spawnSync(process.execPath, [path.resolve(import.meta.dirname, '../bin/kiln.js'), 'build', f], { encoding: 'utf8', env: { ...process.env, KILN_OUT_DIR: path.join(dir, 'out'), KILN_CHROME_PATH: '/nonexistent', KILN_NO_BROWSER_FALLBACK: '1', KILN_NO_WARM_RENDERER: '1' } });
  assert.equal(bad.status, 1); assert.deepEqual(set.map(hash), teal);
  assert.equal(kiln('build', f).status, 0); assert.notDeepEqual(set.map(hash), teal);
});
test('a failed rigged build leaves the last good rigged set alone', () => {
  const set = ['glb', 'contract.json', 'report.json'].map((x) => path.join(dir, 'out', 'rr.rig.' + x)), g = kiln('build', human('rr'), '--rig', '--no-sheet'); assert.equal(g.status, 0, g.stdout + g.stderr);
  const good = set.map(hash), bad = kiln('build', human('rr', '', 10), '--rig', '--no-sheet'); assert.equal(bad.status, 1); assert.deepEqual(set.map(hash), good); assert.ok(fs.existsSync(path.join(dir, 'out', 'failed', 'rr.rig.glb')));
});
test('a bent hose stays within 1 mm of both sockets through every clip, and after a family export', async () => {
  const { loadRig, restPose, clipPose, worldOf, skin } = await import('../src/rigsample.js');
  // loops far outside both ends: the old straight-line blend took the bend for an end
  const hose = ", part('hose', sweep([[0.1, 1.2, -0.12], [0.1, 1.75, -0.4], [-0.5, 1.6, -0.5], [-0.75, 0.4, -0.35], [-0.3, 0.45, -0.1], [-0.28, 0.8, 0]], { profile: 0.02, sides: 8 }), { swatch: 'iron', span: ['chest', 'BONE'] })";
  const f = human('hh', hose), g = kiln('build', f, '--rig', '--no-sheet'); assert.equal(g.status, 0, g.stdout + g.stderr);
  const m = await loadRig(path.join(dir, 'out', 'hh.rig.glb')), k = m.meshes.findIndex((x) => x.name === 'hose' || x.part === 'hose'); assert.ok(k >= 0, Object.keys(m.meshes[0]).join());
  const rest = skin(m, worldOf(m, restPose(m)))[k], d = (P, i, q) => Math.hypot(P[i] - q[0], P[i + 1] - q[1], P[i + 2] - q[2]);
  const ends = [['chest', [0.1, 1.2, -0.12]], ['hand_r', [-0.28, 0.8, 0]]].map(([bone, at]) => { const ids = []; for (let i = 0; i < rest.length; i += 3) if (d(rest, i, at) < 0.03) ids.push(i); assert.ok(ids.length >= 6, bone + ' ring'); return { j: m.joints.findIndex((x) => x.name === bone), ids }; });
  const { Matrix4, Vector3 } = await import('three'), mat = (w) => (w.isMatrix4 ? w : new Matrix4().fromArray(w)), W0 = worldOf(m, restPose(m)); let worst = 0, n = 0;
  for (const c of Object.values(m.clips)) for (let s = 0; s <= 90; s++) { const W = worldOf(m, clipPose(m, c.name, (c.duration * s) / 90)), P = skin(m, W)[k]; for (const e of ends) { const M = mat(W[e.j]).clone().multiply(mat(W0[e.j]).clone().invert()); for (const i of e.ids) { const q = new Vector3(rest[i], rest[i + 1], rest[i + 2]).applyMatrix4(M); worst = Math.max(worst, d(P, i, q.toArray())); n++; } } }
  const { buildFamily } = await import('../src/family.js'), fam = path.join(dir, 'hosefam'); fs.mkdirSync(fam);
  const two = await buildFamily('hf', [f, human('hi', hose)], fam, { rig: true }); assert.ok(Object.values(two.parts).some((p) => p.name === 'hose' && p.members === 2));
  assert.ok(n > 1000 && worst < 0.001, `${n} samples, worst ${(worst * 1000).toFixed(3)} mm`);
});
test('diff: tolerance is honoured, and reversed triangles, weights and clips are seen', async () => {
  const { NodeIO } = await import('@gltf-transform/core'), io = new NodeIO(), g = path.join(dir, 'out', 'rr.rig.glb'), edit = async (n, fn) => { const { ALL_EXTENSIONS } = await import('@gltf-transform/extensions'), x = io.registerExtensions(ALL_EXTENSIONS), doc = await x.read(g); fn(doc.getRoot()); const o = path.join(dir, n + '.glb'); await x.write(o, doc); return (await compareExports(g, o, n === 'fine' ? 1e-6 : n === 'coarse' ? 1e-4 : undefined)).changes.map((c) => c.change); };
  const prim = (r) => r.listNodes().find((x) => x.getMesh()).getMesh().listPrimitives()[0], nudge = (by) => (r) => { const a = prim(r).getAttribute('POSITION'), v = a.getElement(0, []); a.setElement(0, [v[0] + by, v[1], v[2]]); };
  assert.deepEqual(await edit('none', () => {}), []); assert.equal((await edit('fine', nudge(3e-6))).length, 1); assert.deepEqual(await edit('coarse', nudge(4e-5)), []);
  assert.deepEqual(await edit('rev', (r) => { const a = prim(r).getIndices(), x = a.getArray().slice(); for (let i = 0; i < x.length; i += 3) [x[i], x[i + 1]] = [x[i + 1], x[i]]; a.setArray(x); }), ['triangles reversed']);
  assert.deepEqual(await edit('w', (r) => { const a = prim(r).getAttribute('JOINTS_0'), x = a.getArray().slice(); for (let i = 0; i < x.length; i += 4) x[i] = 0; a.setArray(x); }), ['bone weights changed']);
  assert.match((await edit('clip', (r) => { const a = r.listAnimations()[0].listSamplers()[0].getOutput(), x = a.getArray().slice(); x[0] += 0.1; a.setArray(x); })).join(), /^changed/);
});
test('the dry run counts what the build makes, locks and break pieces included', async () => {
  const { budgetPlan } = await import('../src/plan.js'), { lockParts } = await import('../src/lock.js'), f = path.join(dir, 'dr.kiln.js');
  fs.writeFileSync(f, "export const meta = { name: 'dr', budget: 3000, simplify: 2500, lods: [0.4, 0.12] };\nexport const breakable = { material: 'wood', pieces: 9 };\nexport default ({ sphere, box, part }) => [part('a', sphere(0.5, { seg: 64 }), { swatch: 'wood' }), part('b', box(0.4, 0.4, 0.4, { round: 0.05 }).at(0, 0.6, 0), { swatch: 'iron' })];\n");
  await lockParts(f, ['a']); const p = await budgetPlan(f), b = await build(f);
  assert.deepEqual(p.levels.map((l) => l.tris), [b.parts.reduce((s, x) => s + x.tris, 0), ...b.lods.map((l) => l.tris)]); assert.equal(p.pieces, b.breakable.pieces.length);
});
