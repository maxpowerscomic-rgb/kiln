// The rig-ready body kit (parts.humanoid, stage 4a): both kit characters build through `kiln build --rig` into a
// temp folder with the full 22-bone set, pass the rig checks, and bend at elbow and knee without opening a gap.
// Node only: the skinning maths is done here, no browser. Nothing is written to out/, assets/ or versions/.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import * as THREE from 'three';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { ROOT, closeRenderer } from './golden-lib.js';
import { buildAsset } from '../src/build.js';
import { exportGLB } from '../src/export.js';
import { loadKit } from '../src/dsl.js';
import { makeParts } from '../src/parts.js';
import { HUMANOID, rigSpec, makeRig, checkRig, validateSkinnedGLB } from '../src/rig.js';
import { inspectGLB } from '../src/inspect.js';

after(closeRenderer);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kiln-humanoid-'));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));
const CACHE = path.join(ROOT, 'test', '.cache');
const env = { ...process.env, KILN_OUT_DIR: tmp, KILN_CACHE_DIR: CACHE };
process.env.KILN_CACHE_DIR ||= CACHE;
const asset = (n) => path.join(ROOT, 'assets', n + '.kiln.js');
const CHARACTERS = ['kit_human', 'kit_gob'];

/** `kiln build <id> --rig --no-sheet` into the temp folder: the real CLI path. Returns the rig report. */
const rigBuilds = new Map();
function rigBuild(id) {
  if (!rigBuilds.has(id)) {
    try { execFileSync(process.execPath, [path.join(ROOT, 'bin', 'kiln.js'), 'build', id, '--rig', '--no-sheet'], { cwd: ROOT, env, stdio: 'pipe' }); } catch (e) { assert.fail(`kiln build ${id} --rig failed:\n${e.stdout}\n${e.stderr}`); }
    rigBuilds.set(id, JSON.parse(fs.readFileSync(path.join(tmp, id + '.rig.report.json'), 'utf8')));
  }
  return rigBuilds.get(id);
}
const read = (f) => new NodeIO().registerExtensions(ALL_EXTENSIONS).read(f);

/**
 * Skinned mesh of every part after turning some bones: { part: { pos: Float32Array, idx } } (glTF skinning maths).
 * turns: { bone: [axis [x, y, z], degrees] }.
 */
function pose(doc, turns = {}) {
  const root = doc.getRoot(), skin = root.listSkins()[0], joints = skin.listJoints(), ibm = skin.getInverseBindMatrices();
  for (const j of joints) j.setRotation([0, 0, 0, 1]);
  for (const [name, [axis, deg]] of Object.entries(turns)) joints.find((j) => j.getName() === name).setRotation(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(...axis).normalize(), (deg * Math.PI) / 180).toArray());
  const M = joints.map((j, i) => new THREE.Matrix4().fromArray(j.getWorldMatrix()).multiply(new THREE.Matrix4().fromArray(ibm.getElement(i, []))));
  const out = {}, v = new THREE.Vector3(), a = [], J = [], W = [];
  for (const node of root.listNodes()) {
    if (!node.getSkin()) continue;
    const prim = node.getMesh().listPrimitives()[0], P = prim.getAttribute('POSITION'), JA = prim.getAttribute('JOINTS_0'), WA = prim.getAttribute('WEIGHTS_0'), pos = new Float32Array(P.getCount() * 3);
    for (let i = 0; i < P.getCount(); i++) {
      P.getElement(i, a); JA.getElement(i, J); WA.getElement(i, W); const s = new THREE.Vector3();
      for (let k = 0; k < 4; k++) if (W[k]) s.addScaledVector(v.set(...a).applyMatrix4(M[J[k]]), W[k]);
      pos.set(s.toArray(), i * 3);
    }
    out[node.getExtras().kilnPart] = { pos, idx: prim.getIndices().getArray() };
  }
  return out;
}
const moved = (a, b) => Object.keys(a).filter((k) => a[k].pos.some((x, i) => Math.abs(x - b[k].pos[i]) > 1e-4)).sort();
const maxMove = (a, b) => { let m = 0; for (let i = 0; i < a.length; i += 3) m = Math.max(m, Math.hypot(a[i] - b[i], a[i + 1] - b[i + 1], a[i + 2] - b[i + 2])); return m; };
/** Is point p inside the closed mesh? Ray parity along an odd direction (Moller-Trumbore). */
function inside({ pos, idx }, p) {
  const d = new THREE.Vector3(0.5773, 0.5779, 0.5769).normalize(), o = new THREE.Vector3(...p), A = new THREE.Vector3(), B = new THREE.Vector3(), C = new THREE.Vector3(), e1 = new THREE.Vector3(), e2 = new THREE.Vector3(), h = new THREE.Vector3(), s = new THREE.Vector3(), q = new THREE.Vector3();
  let n = 0;
  for (let t = 0; t < idx.length; t += 3) {
    A.fromArray(pos, idx[t] * 3); B.fromArray(pos, idx[t + 1] * 3); C.fromArray(pos, idx[t + 2] * 3);
    e1.subVectors(B, A); e2.subVectors(C, A); h.crossVectors(d, e2); const det = e1.dot(h); if (Math.abs(det) < 1e-12) continue;
    s.subVectors(o, A); const u = s.dot(h) / det; if (u < 0 || u > 1) continue;
    q.crossVectors(s, e1); const w = d.dot(q) / det; if (w < 0 || u + w > 1) continue;
    if (e2.dot(q) / det > 0) n++;
  }
  return n % 2 === 1;
}
const boxOf = ({ pos }) => new THREE.Box3().setFromArray(pos);
/** A ball of points around c (the centre and 14 points at radius rr): the joint a bend must keep closed. */
const ballPoints = (c, rr) => [[0, 0, 0], [1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1], ...[[1, 1, 1], [1, 1, -1], [1, -1, 1], [1, -1, -1], [-1, 1, 1], [-1, 1, -1], [-1, -1, 1], [-1, -1, -1]].map((v) => v.map((x) => x / Math.sqrt(3)))].map((v) => v.map((x, i) => c[i] + x * rr));

/** The kit itself, called outside an asset (for its numbers). */
let kit;
const humanoid = async (params) => { if (!kit) { const k = await loadKit(); kit = makeParts(k); } return kit.humanoid(params); };

test('humanoid kit: both characters build with --rig; one skin with exactly the 22 humanoid bones and their parents', async () => {
  const parentOf = new Map(HUMANOID);
  for (const id of CHARACTERS) {
    const r = rigBuild(id);
    assert.deepEqual(r.errors, [], `${id}: ${r.errors.join('; ')}`);
    assert.equal(r.rig.skins, 1); assert.equal(r.rig.joints, 22); assert.equal(r.rig.bones, 22);
    const doc = await read(path.join(tmp, id + '.rig.glb')), skins = doc.getRoot().listSkins();
    assert.equal(skins.length, 1);
    const joints = skins[0].listJoints(), names = joints.map((j) => j.getName());
    assert.deepEqual(names.slice().sort(), HUMANOID.map(([n]) => n).sort(), `${id}: joint names`);
    for (const j of joints) {
      const want = parentOf.get(j.getName()), got = j.getParentNode()?.getName();
      if (want) assert.equal(got, want, `${id}: parent of ${j.getName()}`); else assert.ok(!names.includes(got), `${id}: root hangs from the model, not a bone`);
    }
    assert.equal(skins[0].getSkeleton().getName(), 'root');
    // every bone moves at least one part, and every part follows a humanoid bone (the kit needs no sidecar)
    const contract = JSON.parse(fs.readFileSync(path.join(tmp, id + '.rig.contract.json'), 'utf8'));
    for (const b of contract.rig.bones) if (b.name !== 'root') assert.ok(b.parts.length, `${id}: bone ${b.name} moves no part`);
    assert.ok(!fs.existsSync(asset(id).replace(/\.kiln\.js$/, '.rig.json')), `${id} must not need a sidecar`);
    assert.equal(contract.files.rig, undefined);
    // the kit's named points and bend axes reach the rig contract (for leg IK in 4b)
    for (const j of ['hip_l', 'knee_l', 'ankle_l', 'ball_l', 'toe_tip_l', 'elbow_r', 'wrist_r', 'head_top']) assert.equal(contract.rig.body.joints[j].length, 3, j);
    assert.deepEqual(contract.rig.body.axes.knee_l, [1, 0, 0]);
  }
});

test('humanoid kit: weights sum to 1, one bone per vertex, rest pose matches the mesh, and the rig checks pass', async () => {
  for (const id of CHARACTERS) {
    const r = rigBuild(id), v = await validateSkinnedGLB(path.join(tmp, id + '.rig.glb'));
    assert.deepEqual(v.problems, [], id);
    assert.equal(v.oneBonePerVertex, true); assert.equal(r.rig.weightsSumToOne, true); assert.equal(r.rig.restMatchesMesh, true); assert.equal(r.rig.noCycles, true);
    const checks = r.rig.checks.join('\n');
    for (const re of [/stands on the ground/, /origin between the feet/, /faces \+Z \(8 left\/right pairs/, /upper_arm_l in A-pose/, /upper_arm_r in A-pose/]) assert.match(checks, re, `${id}: ${checks}`);
    assert.deepEqual(r.warnings.filter((w) => /^rig:/.test(w)), [], id);
    // anchors ride their bones: in the report and as children of the bone nodes in the GLB
    assert.equal(r.rig.anchors.hand_left, 'hand_l'); assert.equal(r.rig.anchors.hand_right, 'hand_r'); assert.equal(r.rig.anchors.head_top, 'head');
    const doc = await read(path.join(tmp, id + '.rig.glb')), node = (n) => doc.getRoot().listNodes().find((x) => x.getName() === n);
    assert.equal(node('anchor_hand_right').getParentNode().getName(), 'hand_r');
    assert.equal(node('anchor_head_top').getParentNode().getName(), 'head');
  }
  assert.equal(rigBuild('kit_gob').rig.partBone.club, 'hand_r', 'the club follows the right hand');
  // the A-pose is measured shoulder to elbow when there is an elbow, so the held club does not count
  assert.match(rigBuild('kit_gob').rig.checks.join('\n'), /upper_arm_r in A-pose \(35 degrees/);
});

test('humanoid kit: elbow and knee bend 90 degrees; only the forearm and hand (shin, foot and toe) move, and the joint stays closed', async () => {
  for (const id of CHARACTERS) {
    rigBuild(id);
    const doc = await read(path.join(tmp, id + '.rig.glb')), contract = JSON.parse(fs.readFileSync(path.join(tmp, id + '.rig.contract.json'), 'utf8'));
    const { axes, joints, lengths } = contract.rig.body, rest = pose(doc), at = Object.fromEntries(contract.rig.bones.map((b) => [b.name, b.at]));
    const extra = id === 'kit_gob' ? ['club'] : [];
    const cases = [
      { bone: 'forearm_l', axis: axes.elbow_l, parent: 'upper_arm_left', child: 'forearm_left', moves: ['forearm_left', 'hand_left'], joint: joints.elbow_l, len: lengths.forearm },
      { bone: 'forearm_r', axis: axes.elbow_r, parent: 'upper_arm_right', child: 'forearm_right', moves: ['forearm_right', 'hand_right', ...extra], joint: joints.elbow_r, len: lengths.forearm },
      { bone: 'lower_leg_l', axis: axes.knee_l, parent: 'thigh_left', child: 'shin_left', moves: ['foot_left', 'shin_left', 'toe_left'], joint: joints.knee_l, len: lengths.shin },
      { bone: 'lower_leg_r', axis: axes.knee_r, parent: 'thigh_right', child: 'shin_right', moves: ['foot_right', 'shin_right', 'toe_right'], joint: joints.knee_r, len: lengths.shin },
    ];
    for (const c of cases) {
      assert.deepEqual(at[c.bone], c.joint, `${id}: ${c.bone} sits on its joint`);
      const bent = pose(doc, { [c.bone]: [c.axis, 90] });
      assert.deepEqual(moved(rest, bent), c.moves.slice().sort(), `${id}: ${c.bone} moves exactly these parts`);
      // the far end really swung: about sqrt(2) times the segment length
      assert.ok(maxMove(rest[c.child].pos, bent[c.child].pos) > c.len * 1.2, `${id}: ${c.child} swung`);
      // the natural way: the forearm comes forward (+Z), the shin goes back (-Z)
      const dz = boxOf(bent[c.child]).getCenter(new THREE.Vector3()).z - boxOf(rest[c.child]).getCenter(new THREE.Vector3()).z;
      assert.ok(/forearm/.test(c.bone) ? dz > c.len * 0.3 : dz < -c.len * 0.3, `${id}: ${c.bone} bends the natural way (centre moved ${dz.toFixed(3)} m in z)`);
      // no gap: a ball around the joint stays inside both the parent and the bent child
      const rr = 0.5 * Math.min(...[c.parent, c.child].map((p) => { const b = boxOf(rest[p]).getSize(new THREE.Vector3()); return Math.min(b.x, b.z) / 2; }));
      for (const q of ballPoints(c.joint, rr)) {
        assert.ok(inside(bent[c.parent], q), `${id}: ${c.parent} does not cover the ${c.bone} joint at ${q.map((x) => x.toFixed(3))}`);
        assert.ok(inside(bent[c.child], q), `${id}: bent ${c.child} leaves a gap at the joint (${q.map((x) => x.toFixed(3))})`);
      }
    }
  }
});

test('humanoid kit: in the rest pose the hands are clear of the thighs and the body', async () => {
  for (const id of CHARACTERS) {
    rigBuild(id);
    const rest = pose(await read(path.join(tmp, id + '.rig.glb')));
    for (const s of ['left', 'right']) {
      const hand = boxOf(rest['hand_' + s]);
      for (const p of ['thigh_left', 'thigh_right', 'pelvis', 'abdomen']) assert.ok(!hand.intersectsBox(boxOf(rest[p])), `${id}: hand_${s} starts inside ${p}`);
      assert.ok(hand.min.y > 0.02, `${id}: hand_${s} reaches the ground`);
    }
  }
});

test('humanoid kit: height and head ratio move the bones as expected', async () => {
  const a = await humanoid({}), b = await humanoid({ height: 2.1 }), c = await humanoid({ headRatio: 0.25 });
  // height scales every bone and length by the same factor
  for (const [n, v] of Object.entries(a.bones)) v.forEach((x, i) => assert.ok(Math.abs(b.bones[n][i] - x * 1.2) < 1e-4, `${n}[${i}]: ${b.bones[n][i]} vs ${x * 1.2}`));
  assert.ok(Math.abs(b.lengths.thigh - a.lengths.thigh * 1.2) < 1e-4);
  // a bigger head takes its room from the torso: legs stay, the neck base drops by the extra head height, the head pivot more
  const dh = c.lengths.head - a.lengths.head;
  assert.ok(Math.abs(dh - 1.75 * (0.25 - 0.135)) < 1e-4);
  for (const n of ['upper_leg_l', 'lower_leg_l', 'foot_l', 'toe_l']) assert.deepEqual(c.bones[n], a.bones[n], n);
  assert.ok(Math.abs(a.bones.neck[1] - c.bones.neck[1] - dh) < 1e-4, 'neck drops by the extra head height');
  assert.ok(c.bones.upper_arm_l[1] < a.bones.upper_arm_l[1] - dh * 0.9, 'shoulders drop with it');
  assert.ok(Math.abs(c.bones.head[1] - (1.75 - 0.85 * c.lengths.head)) < 1e-4);
  // lengths in metres win over shares; the knee sits a shin above the ankle
  const d = await humanoid({ lengths: { shin: 0.5 } });
  assert.ok(Math.abs(d.bones.lower_leg_l[1] - d.bones.foot_l[1] - 0.5) < 1e-4);
  // the same through an asset's options: kit_human at 1.95 m
  const tall = await buildAsset(asset('kit_human'), { timeline: false, breakable: false, options: { height: 1.95 } }), base = await buildAsset(asset('kit_human'), { timeline: false, breakable: false });
  const bt = rigSpec(tall).bones, bb = rigSpec(base).bones;
  assert.ok(Math.abs(bt.head.at[1] / bb.head.at[1] - 1.95 / 1.75) < 1e-4);
  assert.ok(Math.abs(tall.bounds.max.y - 1.95) < 0.005 && Math.abs(base.bounds.max.y - 1.75) < 0.005);
  // nonsense is refused with a reason
  await assert.rejects(async () => humanoid({ armAngle: 90 }), /armAngle/);
  await assert.rejects(async () => humanoid({ headRatio: 0.6 }), /head/);
  await assert.rejects(async () => humanoid({ thigh: 0.45, shin: 0.45 }), /torso/);
});

test('humanoid kit: meta.rig is merged over the kit (a nudged bone, added clips), and rig: false switches it off', async () => {
  const src = (rig) => `export const meta = { name: 'kit_merge', budget: 4000${rig ? ', rig: ' + rig : ''} };
export default ({ parts }) => parts.humanoid({ height: 1.5 });`;
  const f = path.join(tmp, 'kit_merge.kiln.js');
  fs.writeFileSync(f, src(`{ bones: { head: { at: [0, 1.3, 0.01] }, neck: { parts: [] } }, clips: { nod: { duration: 1, tracks: { head: [[0, { x: 0 }], [0.5, { x: 10 }]] } } } }`));
  const built = await buildAsset(f, { timeline: false, breakable: false }), spec = rigSpec(built);
  assert.deepEqual(spec.bones.head.at, [0, 1.3, 0.01]);
  assert.equal(spec.bones.neck.at.length, 3, 'a bone named without "at" keeps the kit\'s position (merged field by field)');
  assert.equal(Object.keys(spec.bones).length, 22, 'the other bones are kept');
  assert.ok(spec.clips.nod && spec.body.joints.knee_l);
  const rig = makeRig(built, spec);
  assert.deepEqual(rig.errors, []);
  assert.equal(rig.bones.length, 22);
  fs.writeFileSync(f, src('false'));
  assert.equal(rigSpec(await buildAsset(f, { timeline: false, breakable: false })), null);
  fs.writeFileSync(f, src(''));
  assert.equal(Object.keys(rigSpec(await buildAsset(f, { timeline: false, breakable: false })).bones).length, 22);
  // a sidecar wins over meta.rig and is merged over the kit too
  fs.writeFileSync(f.replace(/\.kiln\.js$/, '.rig.json'), JSON.stringify({ bones: { hips: { at: [0, 0.8, 0] } }, default: 'spine' }));
  const s2 = rigSpec(await buildAsset(f, { timeline: false, breakable: false }));
  assert.deepEqual(s2.bones.hips.at, [0, 0.8, 0]); assert.equal(s2.default, 'spine'); assert.equal(Object.keys(s2.bones).length, 22);
});

test('humanoid kit: the plain build of each character is unskinned, in budget, and carries its anchors', async () => {
  for (const id of CHARACTERS) {
    const built = await buildAsset(asset(id), { timeline: false }), glb = path.join(tmp, id + '.plain.glb');
    await exportGLB(built, glb);
    const ins = await inspectGLB(glb), tris = built.parts.reduce((s, p) => s + p.tris, 0);
    assert.equal(ins.skins.length, 0); assert.equal(ins.joints, 0);
    assert.ok(tris <= built.meta.budget, `${id}: ${tris} triangles, budget ${built.meta.budget}`);
    assert.deepEqual(built.anchors.map((a) => a.name).sort(), ['hand_left', 'hand_right', 'head_top']);
    assert.ok(Math.abs(built.bounds.min.y) < 1e-6, `${id} stands on y = 0`);
    const rc = checkRig(built, makeRig(built, rigSpec(built)));
    assert.deepEqual(rc.errors, []);
  }
  // a default human stays under about 3 000 triangles
  const human = await buildAsset(asset('kit_human'), { timeline: false });
  assert.ok(human.parts.reduce((s, p) => s + p.tris, 0) < 3000);
});
