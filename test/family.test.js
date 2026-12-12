// Family exports (src/family.js) and their loader (runtime/kiln-family.js): a member put back together must equal its full export.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as THREE from 'three';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { buildFamily, splitFamily, partHash } from '../src/family.js';
import { buildAsset } from '../src/build.js';
import { exportGLB } from '../src/export.js';
import { assembleMember } from '../runtime/kiln-family.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kiln-family-')); test.after(() => fs.rmSync(dir, { recursive: true, force: true }));
process.env.KILN_CACHE_DIR = path.join(dir, 'cache'); process.env.KILN_NO_WARM_RENDERER = '1';
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
const load = async (f) => { const d = await io.read(f); for (const t of d.getRoot().listTextures()) t.dispose(); const b = await io.writeBinary(d); return new Promise((ok, no) => new GLTFLoader().parse(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength), '', ok, no)); };
/** Every mesh in every scene: name, contract data, world-space (skinned) vertices. */
const seen = (g) => g.scenes.map((s) => { s.updateMatrixWorld(true); const out = [], v = new THREE.Vector3(); s.traverse((o) => { if (!o.isMesh) return; if (o.isSkinnedMesh) o.skeleton.update(); const P = o.geometry.attributes.position, p = []; for (let i = 0; i < P.count; i++) { o.getVertexPosition(i, v).applyMatrix4(o.matrixWorld); p.push(v.x.toFixed(4), v.y.toFixed(4), v.z.toFixed(4)); } out.push([o.name, JSON.stringify(Object.entries(o.userData).sort()), o.parent.name, p.join().replace(/-0\.0000/g, '0.0000')]); }); return out.sort((a, b) => (a[0] < b[0] ? -1 : 1)); });
const write = (id, src) => { const f = path.join(dir, id + '.kiln.js'); fs.writeFileSync(f, src); return f; };
const sort = (o) => (o && typeof o === 'object' && !Array.isArray(o) ? Object.fromEntries(Object.entries(o).sort().map(([k, v]) => [k, sort(v)])) : o);
const same = (a, b) => { const n = (x) => seen(x).map((s) => s.map((m) => [m[0], JSON.stringify(sort(Object.fromEntries(JSON.parse(m[1])))), m[2], m[3]])); const A = n(a), B = n(b); assert.equal(A.length, B.length); A.forEach((s, i) => { assert.deepEqual(s.map((m) => m[0]), B[i].map((m) => m[0])); s.forEach((m, k) => { assert.equal(B[i][k][1], m[1], m[0] + ' contract data'); assert.equal(B[i][k][2], m[2], m[0] + ' parent'); assert.ok(B[i][k][3] === m[3], m[0] + ' vertices'); }); }); };
const crew = (id, hat, size = 0.2, extra = '') => write(id, `export const meta = { name: '${id}', lods: [0.5], budget: 20000 };
export const breakable = { material: 'ceramic', pieces: 10 };
export default ({ box, sphere, part, anchor }) => [part('body', sphere(0.5, { seg: 72 }), { swatch: 'wood' }), part('arm', box(0.8, 0.2, 0.2).at(0.8, 0, 0), { swatch: 'iron', joint: { type: 'hinge', pivot: [0.45, 0, 0], axis: [0, 0, 1], range: [-60, 60] } }), part('hand', sphere(0.15, { seg: 12 }).at(1.25, 0, 0), { swatch: 'wood', rides: 'arm' }), part('hat', box(${size}, 0.2, ${size}).at(0, 0.55, 0), { swatch: '${hat}' }), anchor('grip', [1.3, 0, 0])${extra}];\n`);

test('breakable, jointed, multi-level members: shared parts ship once, and each member comes back exactly', async () => {
  const files = [crew('a', 'wood'), crew('b', 'iron', 0.6), crew('c', 'wood', 0.2, ", part('badge', box(0.1, 0.1, 0.1).at(0, 0, 0.5), { swatch: 'iron' })")], out = path.join(dir, 'plain'); fs.mkdirSync(out);
  const m = await buildFamily('crew', files, out), names = Object.values(m.parts).map((p) => p.name);
  for (const n of ['body', 'arm', 'hand', 'hat']) assert.ok(names.includes(n), n); assert.ok(names.some((n) => /^piece_/.test(n)), 'break pieces are shared');
  assert.ok(m.members.b.own.includes('hat') && m.members.c.own.includes('badge') && !m.members.a.own.includes('hat'), `own: ${JSON.stringify(Object.fromEntries(Object.entries(m.members).map(([k, v]) => [k, v.own])))}`);
  assert.deepEqual(['body', 'arm'].map((n) => Object.values(m.parts).filter((p) => p.name === n).length), [2, 1], JSON.stringify(Object.values(m.parts))); assert.ok(m.bytes.saved > 0);
  const bundle = await load(path.join(out, m.body)); let ref = null;
  for (const f of files) {
    const b = await buildAsset(f, { timeline: false, breakable: { ref } }), id = b.meta.name, full = path.join(dir, id + '.glb'); ref ||= b.breakable.ref; await exportGLB(b, full);
    const whole = await load(full), back = assembleMember(THREE, await load(path.join(out, m.members[id].diff)), bundle); same(whole, back);
    for (const g of [whole, back]) g.scene.getObjectByName('arm').rotation.z = 0.7; same(whole, back);       // the hand rides the arm
    assert.deepEqual(back.scene.getObjectByProperty('name', id).userData.kilnBreak, whole.scene.getObjectByProperty('name', id).userData.kilnBreak, 'bonds');
  }
});
test('rigged members keep their own skeleton and clips; shared skinned parts follow it, even when bones are listed in another order', async () => {
  const root = path.resolve(import.meta.dirname, '..'), human = (id, hat, pre = '') => write(id, `export const meta = { name: '${id}', budget: 20000 };
export default ({ parts, part, box }) => { const b = parts.humanoid({ height: 1.7 }); return { ...b, parts: [${pre}...b.parts, part('hat', box(0.2, 0.1, 0.2).at(0, 1.75, 0), { swatch: '${hat}', bone: 'head' })] }; };\n`);
  const files = [human('r1', 'wood'), human('r2', 'iron')], out = path.join(dir, 'rig'); fs.mkdirSync(out);
  const m = await buildFamily('crew', files, out, { rig: true }), bundle = await load(path.join(out, m.body)); assert.deepEqual(m.members.r1.own, ['hat']); assert.ok(Object.keys(m.members.r1.shared).length >= 20);
  const { rigSpec, makeRig } = await import('../src/rig.js'), { readClips, bakeClips } = await import('../src/clips.js');
  const pose = (g, names) => { for (const [n, r] of names) g.scene.getObjectByName(n).rotation.x = r; };
  for (const [k, f] of files.entries()) {
    const b = await buildAsset(f, { timeline: false, breakable: false }), spec = rigSpec(b), rig = makeRig(b, spec), full = path.join(dir, `r${k}.glb`); await exportGLB(b, full, { rig, clips: bakeClips(readClips(spec.clips, rig).clips, rig) });
    const whole = await load(full), back = assembleMember(THREE, await load(path.join(out, m.members[b.meta.name].diff)), bundle); same(whole, back);
    assert.deepEqual(back.animations.map((a) => [a.name, a.tracks.length]), whole.animations.map((a) => [a.name, a.tracks.length]));
    for (const g of [whole, back]) pose(g, [['upper_arm_l', -1.2], ['forearm_l', -0.8], ['head', 0.3], ['upper_leg_r', -0.9]]); same(whole, back);
    if (k === 0) {       // the same member with its skeleton listed backwards: still the same parts, still the same pose
      const d = await io.read(full), skin = d.getRoot().listSkins()[0], J = skin.listJoints(), n = J.length, I = skin.getInverseBindMatrices().getArray(), back2 = new Float32Array(I.length), hashes = new Map(d.getRoot().listNodes().filter((x) => x.getMesh()).map((x) => [x.getName(), partHash(x)]));
      J.forEach((_, i) => back2.set(I.subarray(i * 16, i * 16 + 16), (n - 1 - i) * 16)); skin.getInverseBindMatrices().setArray(back2); J.forEach((j) => skin.removeJoint(j)); [...J].reverse().forEach((j) => skin.addJoint(j));
      const done = new Set(); for (const x of d.getRoot().listMeshes()) for (const p of x.listPrimitives()) { const a = p.getAttribute('JOINTS_0'); if (!a || done.has(a)) continue; done.add(a); a.setArray(a.getArray().map((v) => n - 1 - v)); }
      for (const x of d.getRoot().listNodes()) if (x.getMesh() && p0(x)) assert.equal(partHash(x), hashes.get(x.getName()), x.getName());
      const rev = path.join(dir, 'rev.glb'); await io.write(rev, d); const o2 = path.join(dir, 'rig2'), m2 = await splitFamily('x', [{ id: 'fwd', glb: full }, { id: 'rev', glb: rev }], o2, { rig: true }); assert.deepEqual(m2.members.rev.own, []);
      const B = await load(path.join(o2, m2.body)), one = await load(rev), two = assembleMember(THREE, await load(path.join(o2, m2.members.rev.diff)), B); for (const g of [one, two]) pose(g, [['upper_arm_l', -1.2], ['head', 0.3]]); same(one, two);
    }
  }
});
const p0 = (x) => x.getSkin();
test('part identity ignores where a part sits, and sees a change of shape, colour or joint', async () => {
  const hash = async (swatch, w, range) => { const f = write('h', `export const meta = { name: 'h' };\nexport default ({ box, part }) => [part('p', box(${w}, 1, 1), { swatch: '${swatch}', joint: { type: 'hinge', pivot: [0, 0, 0], axis: [0, 0, 1], range: [0, ${range}] } })];\n`), g = path.join(dir, 'h.glb'); await exportGLB(await buildAsset(f, { timeline: false }), g); const n = (await io.read(g)).getRoot().listNodes().find((x) => x.getMesh()); const one = partHash(n); n.setTranslation([5, 0, 0]); assert.equal(partHash(n), one); return one; };
  const all = [await hash('wood', 1, 90), await hash('iron', 1, 90), await hash('wood', 2, 90), await hash('wood', 1, 45)]; assert.equal(new Set(all).size, 4); assert.equal(await hash('wood', 1, 90), all[0]);
});

test('a surface repaint reuses the dirt and edge maps and gives the same textures as a full bake', async (t) => {
  const { chooseBrowser } = await import('../src/browser.js'); try { chooseBrowser({}); } catch { return t.skip('no browser'); }
  const { bakeTextures, closeBrowser } = await import('../src/render.js'); t.after(() => closeBrowser());
  const tag = Date.now() % 1e6 / 1e7 + 0.9;      // a shape no cache has seen
  const go = async (c) => { const b = await buildAsset(write('rp', `export const meta = { name: 'rp', texture: 256 };\nexport default ({ box, part }) => [part('p', box(${tag}, 1, 1, { round: 0.1 }), { surf: { type: 'paint', color: '${c}', wear: 0.8 } })];\n`), { timeline: false }); return [await bakeTextures(b.baked.job, b.baked.data), bakeTextures.last.wearReused, b]; };
  const one = await go('#aa2222'), two = await go('#7722cc'); assert.deepEqual([one[1], two[1]], [false, true]);
  assert.ok(!one[0].color.equals(two[0].color)); assert.ok(one[0].normal.equals(two[0].normal));
  const full = await bakeTextures({ ...two[2].baked.job, testRun: 1 }, two[2].baked.data); assert.ok(full.color.equals(two[0].color) && full.orm.equals(two[0].orm));
});
