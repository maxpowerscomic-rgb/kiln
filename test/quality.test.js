// Stage 9 G: opt-in quality features (src/quality.js). Rock breakup, bevels after booleans, projected paint, and the
// merge / simplify export options. Each is off unless an asset asks for it; the test assets are assets/q9_*.kiln.js.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { ROOT } from './golden-lib.js';
import { buildAsset } from '../src/build.js';
import { exportGLB } from '../src/export.js';
import { makeContract } from '../src/contract.js';
import { validateContract } from '../src/contract-schema.js';
import { flatShare, sharpShare, projectPaint, mergePlan, simplifyBuilt } from '../src/quality.js';
import { check } from '../src/check.js';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kiln-quality-'));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));
const asset = (n) => path.join(ROOT, 'assets', n + '.kiln.js');
const build = (n, options) => buildAsset(asset(n), { timeline: false, breakable: false, options });
const part = (b, name) => b.parts.find((p) => p.name === name);

test('breakup: large flat faces on rocks are broken up, inside the budget; without the option the rock is unchanged', async () => {
  const flat = await build('q9_rock', { faces: 'flat' }), broken = await build('q9_rock', { faces: 'broken' });
  for (const name of ['stack', 'boulder']) {
    const a = flatShare(part(flat, name).geometry), b = flatShare(part(broken, name).geometry);
    assert.ok(b.share < a.share * 0.5, `${name}: flat share ${a.share} -> ${b.share}`);
  }
  assert.equal(flatShare(part(broken, 'boulder').geometry).share, 0);
  const c = check(broken); assert.equal(c.errors.length, 0, c.errors.join('; ')); assert.ok(c.tris <= 9000);
  // the rock kit without breakup: same triangles as a build that never mentions it
  const again = await build('q9_rock', { faces: 'flat' });
  assert.deepEqual(again.parts.map((p) => p.tris), flat.parts.map((p) => p.tris));
});

test('bevel: hard boolean edges are rounded to about the width asked; the outline and the volume hold', async () => {
  const sharp = await build('q9_crate', { edges: 'sharp' }), bev = await build('q9_crate', { edges: 'bevel' });
  const s0 = sharpShare(sharp.parts[0].geometry), s1 = sharpShare(bev.parts[0].geometry);
  assert.ok(s0 > 0.4 && s1 < 0.05, `sharp edge share ${s0} -> ${s1}`);
  const b0 = sharp.parts[0].geometry.boundingBox, b1 = bev.parts[0].geometry.boundingBox;
  for (const k of ['x', 'y', 'z']) { assert.ok(Math.abs(b0.min[k] - b1.min[k]) < 0.004); assert.ok(Math.abs(b0.max[k] - b1.max[k]) < 0.004); }
  assert.ok(sharp.parts[0].shape.m.volume() - bev.parts[0].shape.m.volume() < sharp.parts[0].shape.m.volume() * 0.03);
  assert.equal(bev.parts[0].shape.m.status(), 'NoError');
  assert.equal(check(bev).errors.length, 0);
});

test('projected paint: each shape covers its own area seen from the front, with crisp edges, on few extra triangles', async () => {
  const plain = await build('q9_shield', { paint: 'plain' }), proj = await build('q9_shield', { paint: 'projected' });
  const p = part(proj, 'shield'), g = p.geometry.toNonIndexed(), P = g.attributes.position, area = {};
  for (let t = 0; t < P.count; t += 3) {
    const A = [0, 1, 2].map((i) => [P.getX(t + i), P.getY(t + i), P.getZ(t + i)]), e1 = A[1].map((x, i) => x - A[0][i]), e2 = A[2].map((x, i) => x - A[0][i]);
    const cr = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]], l = Math.hypot(...cr);
    const f = { x: (A[0][0] + A[1][0] + A[2][0]) / 3, y: (A[0][1] + A[1][1] + A[2][1]) / 3, z: (A[0][2] + A[1][2] + A[2][2]) / 3, nx: cr[0] / l, ny: cr[1] / l, nz: cr[2] / l };
    let sw = p.swatch; for (const r of p.paint) if (r.where(f)) sw = r.swatch; area[sw] = (area[sw] || 0) + l / 2;
  }
  // the star (10 points, radii 0.17 / 0.07) and the 28-sided disc it sits on, against their exact areas
  const star = 10 * 0.5 * 0.17 * 0.07 * Math.sin(Math.PI / 5), disc = 0.5 * 28 * 0.04 * Math.sin((2 * Math.PI) / 28);
  assert.ok(Math.abs(area.crimson - star) < star * 0.03, `star ${area.crimson} vs ${star}`);
  assert.ok(Math.abs(area.cream + area.crimson - disc) < disc * 0.03, `disc ${area.cream + area.crimson} vs ${disc}`);
  assert.ok(area.navy > 0.04);
  assert.ok(p.tris < plain.parts[0].tris * 10, `${plain.parts[0].tris} -> ${p.tris} triangles`);
  assert.equal(check(proj).errors.length, 0);
  assert.throws(() => projectPaint(plain.parts[0].geometry.toNonIndexed(), [{ swatch: 'red', project: 'under', shapes: [] }]), /unknown view/);
});

const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
async function scene(file) {
  const doc = await io.read(file), out = { prims: 0, nodes: new Map() };
  (doc.getRoot().getDefaultScene() || doc.getRoot().listScenes()[0]).traverse((n) => { out.nodes.set(n.getName(), n); for (const p of n.getMesh()?.listPrimitives() || []) out.prims++; });
  return out;
}

test('merge: one primitive per material for static parts; every part is still found, through the contract and the GLB', async () => {
  const b = await buildAsset(asset('sedan'), { timeline: false, breakable: false });   // 27 parts, 10 with joints
  await exportGLB(b, path.join(tmp, 'plain.glb'));
  const plain = await scene(path.join(tmp, 'plain.glb'));
  assert.equal(plain.prims, b.parts.length);
  assert.equal(mergePlan(b).length, 0, 'off unless the asset asks');
  b.meta = { ...b.meta, merge: 'material' };
  await exportGLB(b, path.join(tmp, 'merged.glb'));
  const m = await scene(path.join(tmp, 'merged.glb')), c = makeContract(b, null, {});
  assert.ok(m.prims < plain.prims * 0.7, `draw calls ${plain.prims} -> ${m.prims}`);
  // a part that moves keeps its own node, its joint and its clip
  const moving = b.parts.filter((p) => p.joint || p.rides);
  assert.ok(moving.length >= 4);
  for (const p of moving) assert.ok(m.nodes.has(p.name), `${p.name}: a moving part keeps its node`);
  const anims = (await io.read(path.join(tmp, 'merged.glb'))).getRoot().listAnimations().map((a) => a.getName()), was = (await io.read(path.join(tmp, 'plain.glb'))).getRoot().listAnimations().map((a) => a.getName());
  assert.deepEqual(anims, was);
  assert.deepEqual(validateContract(c).problems, []);
  assert.equal(c.merged.mode, 'material');
  for (const p of b.parts) {
    if (m.nodes.has(p.name)) continue;
    const e = c.merged.nodes.find((x) => x.parts.includes(p.name)); assert.ok(e, `${p.name}: not found`);
    const node = m.nodes.get(e.node), x = node.getExtras().kilnMerged, k = x.parts.indexOf(p.name), [first, count] = x.ranges[k];
    assert.equal(count / 3, p.tris, `${p.name}: its index range`);
    const prim = node.getMesh().listPrimitives()[0], ids = prim.getAttribute('_PART').getArray(), idx = prim.getIndices().getArray();
    for (let i = first; i < first + count; i++) assert.equal(ids[idx[i]], k, `${p.name}: _PART`);
  }
});

