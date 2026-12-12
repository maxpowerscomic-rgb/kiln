// Level-of-detail generation (src/lod.js, written into the GLB by src/export.js): each extra level has fewer triangles,
// its bounds stay close to the full model's, parts that cannot be seen are dropped and listed, parts that move or carry
// others are never dropped, and level 0 is untouched. Everything runs in Node (no baking).
import { test, after, before } from 'node:test';
import assert from 'node:assert/strict';
import { NodeIO, getBounds } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { lodShares, makeLods } from '../src/lod.js';
import { tempDir, buildAll, build } from './helpers.js';

const tmp = tempDir('kiln-lod-');
after(tmp.done);
const read = (f) => new NodeIO().registerExtensions(ALL_EXTENSIONS).read(f);
const body = (lods) => `
export const meta = { name: 'lod_unit', budget: 40000, placeholder: true${lods === undefined ? '' : ', lods: ' + lods} };
export default ({ box, sphere, cyl, part, anchor }) => [
  part('ball', sphere(0.5, { seg: 64 }).at(0, 0.5, 0)),
  part('post', cyl(0.1, 1.5, { seg: 48 }).at(0.8, 0, 0), { joint: { type: 'hinge', pivot: [0.8, 0, 0], axis: [0, 0, 1], range: [0, 45] } }),
  part('pip', box(0.02, 0.02, 0.02).at(0, 1.1, 0)),
  part('knob', sphere(0.05, { seg: 16 }).at(0.8, 1.55, 0), { rides: 'post' }),
  anchor('mark', [0, 1, 0]),
];`;
let R, doc, plain;
before(async () => {
  R = await buildAll(tmp.dir, body('[0.5, 0.2]'));
  doc = await read(R.glb);
  plain = await buildAll(tmp.dir, body('false').replace('lod_unit', 'lod_plain'));
});
const sceneBounds = (name) => getBounds(doc.getRoot().listScenes().find((s) => s.getName() === name));

test('lod: which assets get levels (meta.lods, meta.detail)', async () => {
  assert.deepEqual(lodShares({}), []); assert.deepEqual(lodShares({ lods: false }), []); assert.deepEqual(lodShares({ detail: 'game' }), []);
  assert.deepEqual(lodShares({ detail: 'high' }), [0.4, 0.12]); assert.deepEqual(lodShares({ detail: 'hyper' }), [0.4, 0.12]);
  assert.deepEqual(lodShares({ lods: [0.3], detail: 'high' }), [0.3]);
  assert.deepEqual(lodShares({ lods: [0.9, 0.7, 0.5, 0.3, 0.1] }), [0.9, 0.7, 0.5, 0.3], 'at most four extra levels');
  for (const bad of [[0], [1], [2], ['half'], [-0.1]]) assert.throws(() => lodShares({ lods: bad }), /triangle shares between 0 and 1/);
  assert.throws(() => lodShares({ lods: 0.5 }), /meta.lods is an array/);
  // none asked for: nothing is made, and a model with no parts has no levels
  assert.deepEqual(plain.built.lods, []);
  assert.deepEqual(await makeLods({ meta: { lods: [0.5] }, parts: [] }), []);
});

test('lod: each level has fewer triangles than the one before, and the share is roughly met', () => {
  const full = R.built.parts.reduce((s, p) => s + p.tris, 0), [l1, l2] = R.built.lods;
  assert.equal(R.built.lods.length, 2);
  assert.deepEqual(R.built.lods.map((l) => [l.level, l.share]), [[1, 0.5], [2, 0.2]]);
  assert.equal(l1.full, full);
  assert.ok(l1.tris < full && l2.tris < l1.tris, `${full} > ${l1.tris} > ${l2.tris}`);
  assert.ok(l1.tris <= full * 0.6, `level 1 is about half (${l1.tris} of ${full})`);
  assert.ok(l2.tris <= full * 0.3, `level 2 is about a fifth (${l2.tris} of ${full})`);
  // the number reported is the number in the geometry
  for (const l of R.built.lods) assert.equal(l.tris, [...l.parts.values()].reduce((s, g) => s + g.index.count / 3, 0));
  // and the GLB says the same in extras.kilnLods
  const root = doc.getRoot().listNodes().find((n) => n.getName() === 'lod_unit');
  assert.deepEqual(root.getExtras().kilnLods.map((l) => [l.level, l.share, l.tris, l.scene]), [[1, 0.5, l1.tris, 'kiln_lod1'], [2, 0.2, l2.tris, 'kiln_lod2']]);
});

test('lod: bounds stay within tolerance of the full model, and the lighter levels keep its pivot and ground', () => {
  const full = sceneBounds('lod_unit'), big = Math.max(...full.max.map((v, i) => v - full.min[i]));
  for (const name of ['kiln_lod1', 'kiln_lod2']) {
    const b = sceneBounds(name);
    for (let i = 0; i < 3; i++) {
      assert.ok(Math.abs(b.min[i] - full.min[i]) <= big * 0.03, `${name} min[${i}] ${b.min[i]} vs ${full.min[i]}`);
      assert.ok(Math.abs(b.max[i] - full.max[i]) <= big * 0.03, `${name} max[${i}] ${b.max[i]} vs ${full.max[i]}`);
    }
    assert.ok(Math.abs(b.min[1]) < 0.01, `${name} still rests on y = 0`);
  }
});

test('lod: part names survive (suffixed per level) or are listed as dropped; movers and carriers are never dropped', () => {
  const all = R.built.parts.map((p) => p.name);
  for (const l of R.built.lods) {
    const kept = [...l.parts.keys()];
    assert.deepEqual([...kept, ...l.dropped].sort(), all.slice().sort(), `level ${l.level}: every part is kept or listed as dropped`);
    for (const n of ['post', 'knob']) assert.ok(kept.includes(n), `${n} (a joint, a rider) is kept at level ${l.level}`);
    const names = new Set(doc.getRoot().listNodes().filter((n) => n.getMesh() && n.getName().endsWith('__lod' + l.level)).map((n) => n.getName()));
    assert.deepEqual([...names].sort(), kept.map((n) => `${n}__lod${l.level}`).sort());
    for (const n of kept) assert.equal(doc.getRoot().listNodes().find((x) => x.getName() === `${n}__lod${l.level}`).getExtras().kilnPart, n, 'kilnPart gives the level-0 name back');
  }
  assert.deepEqual(R.built.lods[0].dropped, [], 'a 2 cm cube is still kept at level 1');
  assert.deepEqual(R.built.lods[1].dropped, ['pip'], 'and dropped at level 2, where 2 cm is under the threshold');
  const root = doc.getRoot().listNodes().find((n) => n.getName() === 'lod_unit');
  assert.deepEqual(root.getExtras().kilnLods[1].dropped, ['pip']); assert.ok(!('dropped' in root.getExtras().kilnLods[0]));
});

test('lod: level 0 is exactly the model without levels; levels share materials, UVs, joint clips and anchors', async () => {
  // the default scene and its numbers do not change because levels exist
  assert.equal(doc.getRoot().getDefaultScene().getName(), 'lod_unit');
  assert.equal(R.contract.triangles, plain.contract.triangles);
  assert.deepEqual(R.contract.bounds, plain.contract.bounds); assert.deepEqual(R.contract.parts, plain.contract.parts);
  assert.deepEqual(R.contract.joints, plain.contract.joints);
  assert.deepEqual(doc.getRoot().listScenes().map((s) => s.getName()), ['lod_unit', 'kiln_lod1', 'kiln_lod2']);
  assert.equal(doc.getRoot().listMaterials().length, 1, 'no second material, no second bake');
  assert.equal(R.info.materials.length, 1);
  const lod1 = doc.getRoot().listNodes().find((n) => n.getName() === 'ball__lod1'), prim = lod1.getMesh().listPrimitives()[0];
  assert.ok(prim.getAttribute('TEXCOORD_0') && prim.getAttribute('NORMAL'), 'UVs and normals are kept');
  assert.equal(prim.getMaterial(), doc.getRoot().listNodes().find((n) => n.getName() === 'ball').getMesh().listPrimitives()[0].getMaterial());
  // the joint's clip exists for every level, the anchor too, and the node carries its level
  assert.deepEqual(doc.getRoot().listAnimations().map((a) => a.getName()), ['open:post', 'open:post__lod1', 'open:post__lod2']);
  assert.ok(doc.getRoot().listNodes().some((n) => n.getName() === 'anchor_mark__lod2'));
  assert.equal(lod1.getExtras().kilnLod, 1);
  // detail 'high' asks for the default two levels with no meta.lods at all
  const high = await build(tmp.dir, body().replace('placeholder: true', "placeholder: true, detail: 'high'").replace('lod_unit', 'lod_high'));
  assert.deepEqual(high.lods.map((l) => l.share), [0.4, 0.12]);
});

test('lod: a lighter level really is lighter in the file (accessor counts), not just in the report', () => {
  const count = (suffix) => doc.getRoot().listNodes().filter((n) => n.getMesh() && (suffix ? n.getName().endsWith(suffix) : !/__lod/.test(n.getName())))
    .reduce((s, n) => s + n.getMesh().listPrimitives().reduce((t, p) => t + p.getIndices().getCount() / 3, 0), 0);
  const a = count(''), b = count('__lod1'), c = count('__lod2');
  assert.equal(a, R.contract.triangles); assert.ok(a > b && b > c, `${a} > ${b} > ${c}`);
});
