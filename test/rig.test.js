// Rig-ready characters (Slice 4): the skinned export (kiln build <asset> --rig), its validation, and that the plain
// build stays unskinned. Everything is written to temporary folders; out/ and assets/ are not touched.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as THREE from 'three';
import { ROOT, closeRenderer } from './golden-lib.js';
import { buildAsset } from '../src/build.js';
import { exportGLB } from '../src/export.js';
import { makeRig, checkRig, validateSkinnedGLB, rigSpec, guessBone, HUMANOID } from '../src/rig.js';
import { inspectGLB } from '../src/inspect.js';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';

after(closeRenderer);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kiln-rig-'));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

// A small block figure with the same shape of data as tb_buddy (hinged head and arms, riders, unjointed legs and
// feet) declared through meta.rig, so the test needs no browser.
const FIGURE = `
export const meta = { name: 'rig_figure', budget: 5000, rig: {
  bones: { hips: { at: [0, 0.4, 0] }, upper_leg_l: { at: [0.1, 0.4, 0], parts: ['leg_left'], mirror: true }, foot_l: { at: [0.1, 0.1, 0], parts: ['foot_left'], mirror: true } },
  default: 'hips' } };
export default ({ box, part, anchor }) => [
  part('torso', box(0.4, 0.4, 0.2).at(0, 0.4, 0)),
  part('head', box(0.3, 0.3, 0.3).at(0, 0.8, 0), { joint: { type: 'hinge', pivot: [0, 0.8, 0], axis: [0, 0, 1], range: [-10, 10] } }),
  part('visor', box(0.2, 0.1, 0.05).at(0, 0.9, 0.15), { rides: 'head' }),
  part('arm_left', box(0.1, 0.3, 0.1).at(0.25, 0.45, 0), { joint: { type: 'hinge', pivot: [0.25, 0.75, 0], axis: [0, 0, 1], range: [-30, 30] } }),
  part('hand_left', box(0.1, 0.1, 0.1).at(0.25, 0.35, 0), { rides: 'arm_left' }),
  part('arm_right', box(0.1, 0.3, 0.1).at(-0.25, 0.45, 0), { joint: { type: 'hinge', pivot: [-0.25, 0.75, 0], axis: [0, 0, 1], range: [-30, 30] } }),
  part('leg_left', box(0.12, 0.3, 0.12).at(0.1, 0.1, 0)), part('leg_right', box(0.12, 0.3, 0.12).at(-0.1, 0.1, 0)),
  part('foot_left', box(0.14, 0.1, 0.25).at(0.1, 0, 0.05)), part('foot_right', box(0.14, 0.1, 0.25).at(-0.1, 0, 0.05)),
  anchor('hand_left', [0.25, 0.37, 0.06]), anchor('crown', [0, 1.2, 0]),
];`;
const figureFile = path.join(tmp, 'rig_figure.kiln.js');
fs.writeFileSync(figureFile, FIGURE);

/** Skinned positions of every part after turning some joints: { part: Float32Array } (glTF skinning maths, no browser). */
function pose(doc, turns = {}) {
  const root = doc.getRoot(), skin = root.listSkins()[0], joints = skin.listJoints(), ibm = skin.getInverseBindMatrices();
  for (const j of joints) j.setRotation([0, 0, 0, 1]);
  for (const [name, [ax, deg]] of Object.entries(turns)) { const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(...{ x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] }[ax]), (deg * Math.PI) / 180); joints.find((j) => j.getName() === name).setRotation(q.toArray()); }
  const M = joints.map((j, i) => new THREE.Matrix4().fromArray(j.getWorldMatrix()).multiply(new THREE.Matrix4().fromArray(ibm.getElement(i, []))));
  const out = {}, v = new THREE.Vector3(), a = [], J = [], W = [];
  for (const node of root.listNodes()) {
    if (!node.getSkin()) continue;
    const prim = node.getMesh().listPrimitives()[0], P = prim.getAttribute('POSITION'), JA = prim.getAttribute('JOINTS_0'), WA = prim.getAttribute('WEIGHTS_0'), arr = new Float32Array(P.getCount() * 3);
    for (let i = 0; i < P.getCount(); i++) {
      P.getElement(i, a); JA.getElement(i, J); WA.getElement(i, W); const s = new THREE.Vector3();
      for (let k = 0; k < 4; k++) if (W[k]) s.addScaledVector(v.set(...a).applyMatrix4(M[J[k]]), W[k]);
      arr.set(s.toArray(), i * 3);
    }
    out[node.getExtras().kilnPart] = arr;
  }
  return out;
}
const moved = (a, b) => Object.keys(a).filter((k) => a[k].some((x, i) => Math.abs(x - b[k][i]) > 1e-4)).sort();
const read = (f) => new NodeIO().registerExtensions(ALL_EXTENSIONS).read(f);

test('rig: bones derived from joints, rides and meta.rig; each part follows one bone', async () => {
  const built = await buildAsset(figureFile, { timeline: false, breakable: false });
  const rig = makeRig(built, rigSpec(built));
  assert.deepEqual(rig.errors, []);
  const names = rig.bones.map((b) => b.name);
  assert.deepEqual(names.slice().sort(), ['foot_l', 'foot_r', 'head', 'hips', 'root', 'upper_arm_l', 'upper_arm_r', 'upper_leg_l', 'upper_leg_r'].sort());
  // parents come before children, and the humanoid parents skip bones the figure leaves out
  const parent = Object.fromEntries(rig.bones.map((b) => [b.name, b.parent]));
  for (const [i, b] of rig.bones.entries()) if (b.parent) assert.ok(names.indexOf(b.parent) < i, `${b.name} comes before its parent`);
  assert.equal(parent.head, 'hips'); assert.equal(parent.upper_arm_l, 'hips'); assert.equal(parent.foot_l, 'upper_leg_l'); assert.equal(parent.root, null);
  // joints give the pivot; mirror gives the right side at -x with right-hand parts
  assert.deepEqual(rig.bones.find((b) => b.name === 'head').at, [0, 0.8, 0]);
  assert.deepEqual(rig.bones.find((b) => b.name === 'foot_r').at, [-0.1, 0.1, 0]);
  assert.deepEqual(rig.partBone, { torso: 'hips', head: 'head', visor: 'head', arm_left: 'upper_arm_l', hand_left: 'upper_arm_l', arm_right: 'upper_arm_r', leg_left: 'upper_leg_l', leg_right: 'upper_leg_r', foot_left: 'foot_l', foot_right: 'foot_r' });
  assert.deepEqual(Object.fromEntries(rig.anchors.map((a) => [a.name, a.bone])), { hand_left: 'upper_arm_l', crown: 'head' });
  const rc = checkRig(built, rig);
  assert.deepEqual(rc.errors, []);
  assert.ok(rc.notes.some((n) => /faces \+Z/.test(n)), rc.notes.join('; '));
});

test('rig: skinned GLB has one skin, inverse bind matrices, one joint per vertex at weight 1, and a rest pose that matches the mesh', async () => {
  const built = await buildAsset(figureFile, { timeline: false, breakable: false });
  const rig = makeRig(built, rigSpec(built)), plain = path.join(tmp, 'fig.glb'), skinned = path.join(tmp, 'fig.rig.glb');
  await exportGLB(built, plain);
  await exportGLB(built, skinned, { rig });
  const v = await validateSkinnedGLB(skinned);
  assert.deepEqual(v.problems, []);
  assert.equal(v.skins.length, 1);
  assert.equal(v.skins[0].joints.length, rig.bones.length);
  assert.equal(v.skins[0].skeleton, 'root');
  assert.equal(v.oneBonePerVertex, true);
  assert.equal(v.skinnedPrimitives, built.parts.length);
  // the plain build is not skinned, and has the same triangles and bounds as the skinned one at rest
  const ip = await inspectGLB(plain), is = await inspectGLB(skinned);
  assert.equal(ip.skins.length, 0); assert.equal(ip.joints, 0);
  assert.equal(is.skins.length, 1); assert.equal(is.joints, rig.bones.length);
  assert.equal(is.tris, ip.tris);
  // rest pose: skinning with unturned bones gives back the stored positions exactly
  const doc = await read(skinned), rest = pose(doc);
  for (const node of doc.getRoot().listNodes()) if (node.getSkin()) {
    const P = node.getMesh().listPrimitives()[0].getAttribute('POSITION').getArray(), R = rest[node.getExtras().kilnPart];
    assert.ok(R.every((x, i) => Math.abs(x - P[i]) < 1e-6), `${node.getName()} moves at rest`);
  }
  // the head moves the head and what rides it; the arm carries the hand that rides it; nothing else moves
  assert.deepEqual(moved(rest, pose(doc, { head: ['z', 30] })), ['head', 'visor']);
  assert.deepEqual(moved(rest, pose(doc, { upper_arm_l: ['z', 40] })), ['arm_left', 'hand_left']);
  assert.deepEqual(moved(rest, pose(doc, { hips: ['y', 20] })), ['arm_left', 'arm_right', 'hand_left', 'head', 'torso', 'visor'].concat(['foot_left', 'foot_right', 'leg_left', 'leg_right']).sort());
  // anchors hang under their bone
  const anchor = doc.getRoot().listNodes().find((n) => n.getName() === 'anchor_hand_left');
  assert.equal(anchor.getParentNode().getName(), 'upper_arm_l');
});

test('rig: loops, a part under two bones and unknown parents are errors', async () => {
  const built = await buildAsset(figureFile, { timeline: false, breakable: false });
  const loop = makeRig(built, { bones: { tail_a: { at: [0, 0.3, -0.1], parent: 'tail_b' }, tail_b: { at: [0, 0.3, -0.2], parent: 'tail_a' } } });
  assert.ok(loop.errors.some((e) => /loop/.test(e)), loop.errors.join('; '));
  // even after a loop is reported, the bones that come out hang from root without one
  for (const b of loop.bones) { const seen = new Set(); for (let q = b.name; q; q = loop.bones.find((x) => x.name === q).parent) { assert.ok(!seen.has(q)); seen.add(q); } }
  const twice = makeRig(built, { bones: { hips: { at: [0, 0.4, 0], parts: ['torso'] }, chest: { at: [0, 0.6, 0], parts: ['torso'] } } });
  assert.ok(twice.errors.some((e) => /exactly one bone/.test(e)), twice.errors.join('; '));
  const orphan = makeRig(built, { bones: { tail: { at: [0, 0.3, -0.1], parent: 'nope' } } });
  assert.ok(orphan.errors.some((e) => /not a bone/.test(e)));
  // left on the wrong side is a facing error
  const flipped = makeRig(built, { bones: { foot_l: { at: [-0.1, 0.1, 0], parts: ['foot_right'] }, foot_r: { at: [0.1, 0.1, 0], parts: ['foot_left'] } } });
  assert.ok(checkRig(built, flipped).errors.some((e) => /\+X/.test(e)));
});

test('rig: humanoid names are guessed from part names, whole words only', () => {
  assert.equal(guessBone('arm_left'), 'upper_arm_l');
  assert.equal(guessBone('forearm_right'), 'forearm_r');
  assert.equal(guessBone('leg_left'), 'upper_leg_l');
  assert.equal(guessBone('shoe_right'), 'foot_r');
  assert.equal(guessBone('hand_l'), 'hand_l');
  assert.equal(guessBone('head'), 'head');
  assert.equal(guessBone('headlight_left'), null);
  assert.equal(guessBone('arm'), null);            // no side, no guess
  assert.equal(new Set(HUMANOID.map(([n]) => n)).size, 22);
});

