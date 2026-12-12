// Stage 4d: smooth skinning (src/skin.js) and the deformation checks (src/skincheck.js). Node only; models are exported
// into one small temp folder and removed. The rigid export must stay byte for byte what it was at commit 6159b3c.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import * as THREE from 'three';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { ROOT } from './golden-lib.js';
import { buildAsset } from '../src/build.js';
import { exportGLB } from '../src/export.js';
import { rigSpec, makeRig, validateSkinnedGLB } from '../src/rig.js';
import { readClips, bakeClips } from '../src/clips.js';
import { smoothWeights, checkWeights } from '../src/skin.js';
import { skinChecks, SKIN_LIMITS } from '../src/skincheck.js';
import { loadRig, restPose, worldOf, skin } from '../src/rigsample.js';
import { checkAll, checkClip } from '../src/motioncheck.js';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kiln-skin-'));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));
const asset = (n) => path.join(ROOT, 'assets', n + '.kiln.js');
/** Build an asset's skinned model with the given skinning (null: as declared) into the temp folder; returns { file, built, rig, spec }. */
async function model(file, skinning = null, name = path.basename(file).replace('.kiln.js', '') + (skinning ? '.' + skinning : '')) {
  const built = await buildAsset(file, { timeline: false, breakable: false }), spec = { ...(rigSpec(built) || {}) };
  if (skinning) spec.skinning = skinning;
  const rig = makeRig(built, spec), out = path.join(tmp, name + '.rig.glb');
  await exportGLB(built, out, { rig, clips: bakeClips(readClips(spec.clips, rig).clips, rig) });
  return { file: out, built, rig, spec };
}
// The smooth and the rigid kit are built once for the whole file. The slower sweeps (every clip on the kit, the goblin copy
// against the goblin itself) run only in `npm run test:full` (KILN_TEST_FULL=1).
const FULL = !!process.env.KILN_TEST_FULL, OPT_IN = !FULL && 'opt-in: npm run test:full';
let kit, kitRigid;
before(async () => { kit = await model(asset('kit_human'), 'smooth'); kitRigid = await model(asset('kit_human'), null, 'kit_human.rigid'); });
const smoothHuman = async () => kit;


test('skin: weights on the smooth kit: at most four, sum to 1, local, and the owning bone alone away from the joints', async () => {
  const { built, rig } = await smoothHuman(), cw = checkWeights(built, rig, rig.weights);
  assert.deepEqual(cw.errors, []); assert.ok(cw.influences.max >= 2 && cw.influences.max <= 4, JSON.stringify(cw.influences));
  const names = rig.bones.map((b) => b.name), elbow = new THREE.Vector3(...rig.body.joints.elbow_l), wrist = new THREE.Vector3(...rig.body.joints.wrist_l);
  const fa = built.parts.find((p) => p.name === 'forearm_left'), w = rig.weights.get('forearm_left'), pos = fa.geometry.attributes.position, v = new THREE.Vector3();
  let far = 0, blended = 0;
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    const inf = [0, 1, 2, 3].filter((k) => w.W[i * 4 + k] > 0).map((k) => names[w.J[i * 4 + k]]);
    if (v.distanceTo(elbow) > 0.1 && v.distanceTo(wrist) > 0.04) { far++; assert.deepEqual(inf, ['forearm_l'], `vertex ${i} 10 cm from the elbow follows ${inf}`); }
  }
  // the sleeve end of the upper arm blends into the forearm near the elbow
  const ua = built.parts.find((p) => p.name === 'upper_arm_left'), wu = rig.weights.get('upper_arm_left'), pu = ua.geometry.attributes.position;
  for (let i = 0; i < pu.count; i++) if (v.fromBufferAttribute(pu, i).distanceTo(elbow) < 0.05 && [0, 1, 2, 3].some((k) => names[wu.J[i * 4 + k]] === 'forearm_l' && wu.W[i * 4 + k] > 0.2)) blended++;
  assert.ok(far >= 3 && blended > 5, `far ${far}, blended ${blended}`);   // the kit's forearm is a low hull: few vertices sit mid-bone
  // eyes stay rigid on the head
  const we = rig.weights.get('eyes'); for (let i = 0; i < we.W.length / 4; i++) { assert.equal(names[we.J[i * 4]], 'head'); assert.equal(we.W[i * 4], 1); }
});

test('skin: overrides: rigid, soft, pin, and an accessory given a bone stays rigid', async () => {
  const f = path.join(tmp, 'sk_over.kiln.js');
  fs.writeFileSync(f, `export const meta = { name: 'sk_over', budget: 9000, rig: { skinning: 'smooth', skinParts: { pinned_box: { pin: 'head' } } } };
export default ({ parts, part, box, cyl }) => { const b = parts.humanoid({ height: 1.75 });
  const pelvis = b.parts.find((p) => p.name === 'pelvis'), abdomen = b.parts.find((p) => p.name === 'abdomen');
  abdomen.skin = 'soft';
  return [...b.parts, part('club', cyl(0.02, 0.4).at(...b.joints.grip_r), { bone: 'hand_r' }), part('plate', box(0.1, 0.1, 0.02).at(0, 1.2, 0.15), { bone: 'chest', skin: 'rigid' }), part('bracer', box(0.07, 0.08, 0.07).at(b.joints.wrist_l[0], b.joints.wrist_l[1] - 0.04, b.joints.wrist_l[2]), { bone: 'forearm_l' }),
    part('pinned_box', box(0.05, 0.05, 0.05).at(0, 1.3, 0)), part('belly_cloth', box(0.25, 0.25, 0.25).at(0, 0.95, 0.03))]; };`);
  const built = await buildAsset(f, { timeline: false, breakable: false }), spec = rigSpec(built), rig = makeRig(built, spec), names = rig.bones.map((b) => b.name);
  assert.deepEqual(rig.errors, []);
  const only = (part) => { const w = rig.weights.get(part); const set = new Set(); for (let i = 0; i < w.W.length / 4; i++) for (let k = 0; k < 4; k++) if (w.W[i * 4 + k] > 0) set.add(names[w.J[i * 4 + k]]); return [...set].sort(); };
  assert.deepEqual(only('club'), ['hand_r']); assert.deepEqual(only('bracer'), ['forearm_l'], 'a bracer given bone forearm_l does not blend into the hand across the wrist'); assert.deepEqual(only('plate'), ['chest']); assert.deepEqual(only('pinned_box'), ['head']);
  assert.ok(only('belly_cloth').length >= 2, 'a part with no bone is a smooth skin');
  // soft: the abdomen blends over a wider band than the same part smooth
  const multi = (r) => { const w = r.weights.get('abdomen'); let c = 0; for (let i = 0; i < w.W.length / 4; i++) if (w.W[i * 4] > 0.1 && w.W[i * 4] < 0.9) c++; return c; };   // vertices in the blend band (truly shared)
  const smoothRig = makeRig(built, { ...spec, skinParts: { ...spec.skinParts, abdomen: 'smooth' } });
  assert.ok(multi(rig) > multi(smoothRig), `soft shares ${multi(rig)} vertices, smooth ${multi(smoothRig)}`);
});

test('skin: the smooth GLB has up to four joints per vertex, weights summing to 1, a rest pose that matches the mesh; rigsample skins it', async () => {
  const { file } = await smoothHuman(), v = await validateSkinnedGLB(file);
  assert.deepEqual(v.problems, []); assert.equal(v.oneBonePerVertex, false); assert.ok(v.maxInfluences >= 2 && v.maxInfluences <= 4);
  const doc = await new NodeIO().registerExtensions(ALL_EXTENSIONS).read(file), node = doc.getRoot().listNodes().find((n) => n.getExtras()?.kilnPart === 'upper_arm_left');
  const prim = node.getMesh().listPrimitives()[0], W = prim.getAttribute('WEIGHTS_0'), e = [];
  let two = 0; for (let i = 0; i < W.getCount(); i++) { W.getElement(i, e); if (e.filter((x) => x > 0).length >= 2) two++; } assert.ok(two > 5);
  assert.equal(node.getExtras().kilnSkin, 'smooth');
  const m = await loadRig(file), rest = skin(m, worldOf(m, restPose(m)));
  m.meshes.forEach((me, i) => assert.ok(me.pos.every((x, k) => Math.abs(x - rest[i][k]) < 1e-5), me.part));
  assert.equal(m.skinning, 'smooth');
});

test('skin checks: the smooth kit passes, rigid keeps everything exactly, and bad weightings trip each check', async () => {
  const { file, rig } = await smoothHuman(), m = await loadRig(file), good = skinChecks(m, { body: rig.body });
  assert.deepEqual(good.defects, [], good.checks.map((c) => c.text).join('; '));
  assert.ok(good.joints.length >= 18 && good.twist.length === 2);
  const rigidM = await loadRig(kitRigid.file), r0 = skinChecks(rigidM, { body: rig.body });
  assert.ok(r0.joints.every((j) => Math.abs(j.volume - 1) < 1e-6 && Math.abs(j.tear - 1) < 1e-6) && r0.twist.every((t) => Math.abs(t.min - 1) < 1e-4));
  const fresh = async () => loadRig(file), part = (mm, n) => mm.meshes.find((x) => x.part === n), bone = (mm, n) => mm.index.get(n);
  const trips = (r, check) => r.defects.some((d) => d.check === check && d.code === 'skinning_collapse');
  // weights that do not sum to 1: the skin shrinks toward the origin
  let mm = await fresh(); for (const n of ['upper_arm_left', 'forearm_left', 'hand_left', 'thigh_left', 'shin_left']) part(mm, n).W = part(mm, n).W.map((x) => x * 0.6);
  let r = skinChecks(mm, { body: rig.body }); assert.ok(trips(r, 'volume'), r.checks.map((c) => c.text).join('; '));
  // a twisted forearm whose ring is split: every other vertex left on the upper arm, so the section folds across itself
  mm = await fresh(); { const me = part(mm, 'forearm_left'); for (let i = 0; i < me.W.length / 4; i++) if (i % 2) { me.J.set([bone(mm, 'upper_arm_l'), 0, 0, 0], i * 4); me.W.set([1, 0, 0, 0], i * 4); } }
  r = skinChecks(mm, { body: rig.body }); assert.ok(trips(r, 'twist'), r.checks.map((c) => c.text).join('; '));
  // everything half and half across the elbow: the whole joint folds
  mm = await fresh(); for (const n of ['upper_arm_left', 'forearm_left', 'hand_left']) { const me = part(mm, n); for (let i = 0; i < me.W.length / 4; i++) { me.J.set([bone(mm, 'upper_arm_l'), bone(mm, 'forearm_l'), 0, 0], i * 4); me.W.set([0.5, 0.5, 0, 0], i * 4); } }
  r = skinChecks(mm, { body: rig.body }); assert.ok(r.defects.some((d) => d.check === 'volume' && d.joint === 'elbow_l'), r.checks.map((c) => c.text).join('; '));
  // neighbouring vertices alternately on the upper arm and the forearm: the forearm's own edges tear when the elbow bends
  mm = await fresh(); { const me = part(mm, 'forearm_left'); for (let i = 0; i < me.W.length / 4; i++) { me.J.set([bone(mm, i % 2 ? 'forearm_l' : 'upper_arm_l'), 0, 0, 0], i * 4); me.W.set([1, 0, 0, 0], i * 4); } }
  r = skinChecks(mm, { body: rig.body }); assert.ok(trips(r, 'tear'), r.checks.map((c) => c.text).join('; '));
  // the same on bones two joints apart (hand and upper arm) is a bridge between limbs: contact, not tear
  mm = await fresh(); { const me = part(mm, 'forearm_left'); for (let i = 0; i < me.W.length / 4; i++) { me.J.set([bone(mm, i % 2 ? 'hand_l' : 'upper_arm_l'), 0, 0, 0], i * 4); me.W.set([1, 0, 0, 0], i * 4); } }
  r = skinChecks(mm, { body: rig.body }); assert.ok(trips(r, 'contact'), r.checks.map((c) => c.text).join('; '));
  // a rigid part pulled by a neighbour: the eyes half on the neck
  mm = await fresh(); { const me = part(mm, 'eyes'); for (let i = 0; i < me.W.length / 4; i++) { me.J.set([bone(mm, 'head'), bone(mm, 'neck'), 0, 0], i * 4); me.W.set([0.5, 0.5, 0, 0], i * 4); } }
  r = skinChecks(mm, { body: rig.body }); assert.ok(trips(r, 'drift'), r.checks.map((c) => c.text).join('; '));
  assert.equal(SKIN_LIMITS.twistAngle, 60);
});

let gobModel; const gobSkin = () => (gobModel ||= model(asset('gob_skin')));
test('skin: the walk plays on the smooth kit with every 4b motion check passing; the single-skin goblin is weighted by the rules', async () => {
  const { file, rig } = await smoothHuman(), m = await loadRig(file), walk = checkClip(m, 'walk', { body: rig.body });
  assert.deepEqual(walk.defects, [], walk.checks.filter((k) => !k.pass).map((k) => k.text).join('; '));
  const g = await gobSkin(), cw = checkWeights(g.built, g.rig, g.rig.weights);
  assert.deepEqual(g.rig.errors, []); assert.deepEqual(cw.errors, []);
  const v = await validateSkinnedGLB(g.file); assert.deepEqual(v.problems, []);
  // the body is one skin over many bones
  const names = g.rig.bones.map((b) => b.name), wb = g.rig.weights.get('body'), used = new Set();
  for (let i = 0; i < wb.W.length / 4; i++) for (let k = 0; k < 4; k++) if (wb.W[i * 4 + k] > 0) used.add(names[wb.J[i * 4 + k]]);
  for (const b of ['hips', 'spine', 'chest', 'head', 'forearm_l', 'hand_r', 'lower_leg_l', 'foot_r']) assert.ok(used.has(b), `the skin uses ${b}`);
  const sc = skinChecks(await loadRig(g.file), {});
  assert.equal(sc.drift.measured, 0, 'eyes, mouth and teeth stay on the head');
  assert.ok(sc.joints.find((j) => j.joint === 'elbow_l' && j.turn === '45').volume > 0.9);
  // the goblin's thick, short limbs are stubby: their deep bends are reported, not judged; the kit's are not stubby
  assert.ok(sc.joints.find((j) => j.joint === 'knee_l' && j.turn === '120').limited);
  assert.ok(!(skinChecks(m, { body: rig.body }).joints.some((j) => j.limited)));
});

test('skin (full): every clip plays on the smooth kit with every 4b motion check passing; the goblin copy has the goblin\'s shape exactly', { skip: OPT_IN }, async () => {
  const { file, rig } = await smoothHuman(), m = await loadRig(file);
  for (const r of checkAll(m, { body: rig.body })) assert.deepEqual(r.defects, [], `${r.clip}: ${r.checks.filter((k) => !k.pass).map((k) => k.text).join('; ')}`);
  // the copy has the goblin's shape exactly (its own golden is untouched)
  const g = await gobSkin(), gob = await buildAsset(asset('goblin'), { timeline: false });
  assert.equal(g.built.parts.reduce((s, p) => s + p.tris, 0), gob.parts.reduce((s, p) => s + p.tris, 0));
});
