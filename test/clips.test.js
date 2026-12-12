// Keyframe clips (Slice 5): the clip format (degrees in, quaternions out, easing, loop closure, unknown bones), their
// export as glTF animations aimed at the skin's joints, and tb_buddy's own clips. Temporary folders only.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as THREE from 'three';
import { ROOT, closeRenderer } from './golden-lib.js';
import { buildAsset } from '../src/build.js';
import { exportGLB } from '../src/export.js';
import { makeRig, rigSpec, validateSkinnedGLB, rigContract } from '../src/rig.js';
import { readClips, bakeClips, sampleTrack, degToQuat, EASE } from '../src/clips.js';
import { inspectGLB } from '../src/inspect.js';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';

after(closeRenderer);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kiln-clips-'));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));
const read = (f) => new NodeIO().registerExtensions(ALL_EXTENSIONS).read(f);
const near = (a, b, eps = 1e-5) => a.every((x, i) => Math.abs(x - b[i]) < eps);
const sameRot = (a, b, eps = 1e-5) => Math.abs(Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]) - 1) < eps;

const RIG = { rootMotion: 'in-place', bones: [
  { name: 'root', parent: null, at: [0, 0, 0] }, { name: 'hips', parent: 'root', at: [0, 0.3, 0] },
  { name: 'spine', parent: 'hips', at: [0, 0.4, 0] }, { name: 'upper_arm_r', parent: 'spine', at: [-0.2, 0.5, 0] } ] };

test('clips: degrees in, quaternions out, Euler order XYZ like THREE.Euler', () => {
  assert.ok(near(degToQuat([0, 0, -90]), [0, 0, -Math.SQRT1_2, Math.SQRT1_2]));
  assert.ok(near(degToQuat([90, 0, 0]), [Math.SQRT1_2, 0, 0, Math.SQRT1_2]));
  const e = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.3, -0.5, 1.1, 'XYZ')).toArray();
  assert.ok(near(degToQuat([0.3, -0.5, 1.1].map((r) => (r * 180) / Math.PI)), e));
  const zyx = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.3, -0.5, 1.1, 'ZYX')).toArray();
  assert.ok(near(degToQuat([0.3, -0.5, 1.1].map((r) => (r * 180) / Math.PI), 'ZYX'), zyx));
});

test('clips: easing shapes the way into each key', () => {
  assert.equal(EASE.linear(0.5), 0.5); assert.equal(EASE.easeIn(0.5), 0.125); assert.equal(EASE.easeOut(0.5), 0.875);
  assert.equal(EASE.easeInOut(0.5), 0.5); assert.ok(EASE.easeInOut(0.25) < 0.25); assert.equal(EASE.step(0.99), 0);
  for (const f of Object.values(EASE)) { assert.ok(Math.abs(f(0)) < 1e-9); assert.ok(Math.abs(f(1) - 1) < 1e-9); }
  assert.ok(Math.max(...Array.from({ length: 99 }, (_, i) => EASE.easeOutBack((i + 1) / 100))) > 1, 'easeOutBack passes the key');
  const keys = [{ t: 0, v: [0, 0, 0] }, { t: 1, v: [0, 0, -100], ease: 'easeIn' }, { t: 2, v: [0, 0, 0], ease: 'linear' }];
  assert.deepEqual(sampleTrack(keys, 0.5), [0, 0, -12.5]);
  assert.deepEqual(sampleTrack(keys, 1.5), [0, 0, -50]);
  assert.deepEqual(sampleTrack(keys, 5), [0, 0, 0]);
});

test('clips: a loop closes on its first key, and baked frames start and end on the same pose', () => {
  const { clips, warnings, errors } = readClips({ wave: { duration: 1.6, tracks: { upper_arm_r: [[0, { z: 0 }], [0.3, { z: -150 }, 'easeInOut'], [1.0, { z: -120 }]], 'spine.pos': [[0, { y: 0 }], [0.8, { y: -0.01 }]] } } }, RIG);
  assert.deepEqual(errors, []); assert.deepEqual(warnings, []);
  const c = clips[0];
  assert.equal(c.loop, true); assert.deepEqual(c.bones, ['upper_arm_r', 'spine']);
  assert.equal(c.tracks[0].keys.at(-1).t, 1.6); assert.deepEqual(c.tracks[0].keys.at(-1).v, [0, 0, 0]);
  const [b] = bakeClips(clips, RIG), arm = b.tracks[0], pos = b.tracks[1];
  assert.equal(arm.times.length, Math.round(1.6 * 30) + 1); assert.equal(arm.times.at(-1), Math.fround(1.6));
  assert.ok(sameRot(arm.values.slice(0, 4), arm.values.slice(-4)));
  // -150 degrees: the quaternion at 0.3 s is a turn of 150 degrees about -Z
  const i = Math.round(0.3 * 30), q = arm.values.slice(i * 4, i * 4 + 4);
  assert.ok(sameRot(q, degToQuat([0, 0, -150]), 1e-4));
  // neighbouring quaternions stay on one side, so LINEAR (slerp) never takes the long way
  for (let k = 1; k < arm.times.length; k++) { const a = arm.values.slice((k - 1) * 4, k * 4), z = arm.values.slice(k * 4, k * 4 + 4); assert.ok(a[0] * z[0] + a[1] * z[1] + a[2] * z[2] + a[3] * z[3] > 0); }
  // a move is added to the bone's rest translation in its parent (spine rests 0.1 above hips)
  assert.ok(near(pos.values.slice(0, 3), [0, 0.1, 0])); assert.ok(near(pos.values.slice(24 * 3, 24 * 3 + 3), [0, 0.09, 0]));
  // a loop that ends somewhere else is warned about; a one-shot clip is not closed
  assert.match(readClips({ a: { duration: 1, tracks: { spine: [[0, { x: 0 }], [1, { x: 10 }]] } } }, RIG).warnings[0], /loop will jump/);
  assert.deepEqual(readClips({ a: { duration: 1, loop: false, tracks: { spine: [[0, { x: 0 }], [0.5, { x: 10 }]] } } }, RIG).clips[0].tracks[0].keys.length, 2);
});

test('clips: unknown bones and a root under in-place are skipped with a warning; bad keys are errors', () => {
  const r = readClips({ wave: { duration: 1, tracks: { forearm_r: [[0, { z: 0 }]], root: [[0, { y: 0 }]], 'root.pos': [[0, { y: 1 }]], spine: [[0, { z: 0 }], [0.5, { z: 5 }]] } } }, RIG);
  assert.deepEqual(r.errors, []);
  assert.ok(r.warnings.some((w) => /no bone "forearm_r"/.test(w)));
  assert.equal(r.warnings.filter((w) => /in-place/.test(w)).length, 2);
  assert.deepEqual(r.clips[0].bones, ['spine']);
  const bad = (tracks, extra = {}) => readClips({ x: { duration: 1, ...extra, tracks } }, RIG).errors;
  assert.match(bad({ spine: [[0.5, { z: 0 }], [0.2, { z: 1 }]] })[0], /forward in time/);
  assert.match(bad({ spine: [[2, { z: 0 }]] })[0], /outside/);
  assert.match(bad({ spine: [[0, { z: 'a' }]] })[0], /bad key/);
  assert.match(bad({ spine: [[0, { z: 0 }, 'bouncy']] })[0], /unknown ease/);
  assert.match(bad({ 'spine.scale': [[0, { z: 0 }]] })[0], /must be/);
  assert.match(readClips({ x: { tracks: {} } }, RIG).errors[0], /duration/);
});

// The block figure from rig.test.js, with two clips declared in meta.rig.
const FIGURE = `
export const meta = { name: 'clip_figure', budget: 5000, rig: {
  bones: { hips: { at: [0, 0.4, 0] }, upper_leg_l: { at: [0.1, 0.4, 0], parts: ['leg_left'], mirror: true } }, default: 'hips',
  clips: {
    wave: { duration: 1.2, tracks: { upper_arm_r: [[0, { z: 0 }], [0.3, { z: -100 }], [0.9, { z: -100 }]], head: [[0, { z: 0 }], [0.4, { z: -6 }]], forearm_r: [[0, { z: 0 }]] } },
    hop: { duration: 0.6, loop: false, tracks: { 'hips.pos': [[0, { y: 0 }], [0.3, { y: 0.1 }, 'easeOut'], [0.6, { y: 0 }, 'easeIn']] } } } } };
export default ({ box, part }) => [
  part('torso', box(0.4, 0.4, 0.2).at(0, 0.4, 0)),
  part('head', box(0.3, 0.3, 0.3).at(0, 0.8, 0), { joint: { type: 'hinge', pivot: [0, 0.8, 0], axis: [0, 0, 1], range: [-10, 10] } }),
  part('arm_left', box(0.1, 0.3, 0.1).at(0.25, 0.45, 0), { joint: { type: 'hinge', pivot: [0.25, 0.75, 0], axis: [0, 0, 1], range: [-30, 30] } }),
  part('arm_right', box(0.1, 0.3, 0.1).at(-0.25, 0.45, 0), { joint: { type: 'hinge', pivot: [-0.25, 0.75, 0], axis: [0, 0, 1], range: [-30, 30] } }),
  part('leg_left', box(0.12, 0.3, 0.12).at(0.1, 0.15, 0)), part('leg_right', box(0.12, 0.3, 0.12).at(-0.1, 0.15, 0)),
];`;

test('clips: the skinned GLB carries one animation per clip, every channel on a joint of the skin; the plain build carries none of them', async () => {
  const file = path.join(tmp, 'clip_figure.kiln.js'); fs.writeFileSync(file, FIGURE);
  const built = await buildAsset(file, { timeline: false, breakable: false }), spec = rigSpec(built), rig = makeRig(built, spec);
  const cl = readClips(spec.clips, rig);
  assert.deepEqual(cl.errors, []); assert.ok(cl.warnings.some((w) => /forearm_r/.test(w)));
  const skinned = path.join(tmp, 'f.rig.glb'), plain = path.join(tmp, 'f.glb');
  await exportGLB(built, skinned, { rig, clips: bakeClips(cl.clips, rig) });
  await exportGLB(built, plain);
  const v = await validateSkinnedGLB(skinned);
  assert.deepEqual(v.problems, []); assert.deepEqual(v.animations.sort(), ['hop', 'wave']);
  const doc = await read(skinned), joints = new Set(doc.getRoot().listSkins()[0].listJoints());
  for (const a of doc.getRoot().listAnimations()) for (const ch of a.listChannels()) {
    assert.ok(joints.has(ch.getTargetNode()), `${a.getName()} -> ${ch.getTargetNode().getName()} is a joint`);
    assert.equal(ch.getSampler().getInterpolation(), 'LINEAR');
  }
  const ins = await inspectGLB(skinned), wave = ins.clips.find((c) => c.name === 'wave'), hop = ins.clips.find((c) => c.name === 'hop');
  assert.equal(wave.duration, 1.2); assert.equal(wave.loop, true); assert.deepEqual(wave.targets.sort(), ['head.rotation', 'upper_arm_r.rotation']);
  assert.equal(hop.duration, 0.6); assert.equal(hop.loop, false); assert.deepEqual(hop.targets, ['hips.translation']);
  // the plain export has only the ready-made joint clips (open:<part>), never the keyframe clips, and no skin
  const pins = await inspectGLB(plain);
  assert.equal(pins.skins.length, 0);
  assert.ok(pins.animations.every((n) => /^(open|spin|slide):/.test(n)), pins.animations.join(', '));
  // the contract lists each clip
  const c = rigContract(rig, {}, { model: 'f.rig.glb' }, cl.clips).clips;
  assert.deepEqual(c.map((x) => [x.name, x.duration, x.loop, x.bones]), [['wave', 1.2, true, ['upper_arm_r', 'head']], ['hop', 0.6, false, ['hips']]]);
  // a looping clip that jumps is caught when the GLB is read back
  const jump = path.join(tmp, 'jump.rig.glb'), bad = bakeClips(cl.clips, rig); bad[0].tracks[0].values.set([0, 0, 0.5, Math.sqrt(0.75)], bad[0].tracks[0].values.length - 4);
  await exportGLB(built, jump, { rig, clips: bad });
  assert.ok((await validateSkinnedGLB(jump)).problems.some((p) => /does not end where it starts/.test(p)));
});

