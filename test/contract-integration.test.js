// The spec's contract acceptance test (spec D), runnable in Node with three and GLTFLoader.parse (no browser).
// test/contract-consumer.js plays the game: it gets only the contract and the GLB and uses contract fields alone,
// through runtime/kiln-runtime.js and runtime/kiln-break.js. This test, which does know the assets, then checks the
// outcome in the scene graph. Textures are stripped before parsing (Node has no image decoder); nothing else changes.
// The browser version of the same check is scripts/contract-check-browser.js (not run here).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { ROOT, tempDir, buildAll } from './helpers.js';
import { useAsset } from './contract-consumer.js';
import { validateContract } from '../src/contract-schema.js';

const tmp = tempDir('kiln-contract-int-');
after(tmp.done);

/** What a game's GLTFLoader does, in Node: the GLB from disk, its textures stripped, parsed by three. */
const nodeLoader = (glbFile) => ({
  async loadAsync() {
    const io = new NodeIO().registerExtensions(ALL_EXTENSIONS), doc = await io.read(glbFile);
    for (const t of doc.getRoot().listTextures()) t.dispose();
    const bin = await io.writeBinary(doc), loader = new GLTFLoader();
    return new Promise((res, rej) => loader.parse(bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength), '', res, rej));
  },
});
async function game(contract, glb) {
  assert.deepEqual(validateContract(contract).problems, [], 'the contract handed to the game is valid');
  const scene = new THREE.Scene();
  return { scene, g: await useAsset({ contract: JSON.parse(JSON.stringify(contract)), loader: nodeLoader(glb), scene, THREE }) };
}
const v3 = (a) => new THREE.Vector3(...a), near = (a, b, tol = 1e-3) => a.distanceTo(b) < tol;
const worldBox = (root) => { const b = new THREE.Box3(); root.traverse((o) => { if (o.isMesh && o.visible && !o.userData?.kilnPiece) b.expandByObject(o); }); return b; };

/** The joint node turned about the contract's axis through its pivot by the end of its range (or a quarter turn for spin). */
function assertJointMoved(g, contract, part, before) {
  const j = contract.joints.find((x) => x.part === part), node = g.root.userData.kiln.joints[part].node;
  const T = node.matrixWorld.clone().multiply(before.clone().invert());          // the move, in world space
  const pivot = v3(j.pivot).applyMatrix4(g.root.matrixWorld);
  assert.ok(near(pivot.clone().applyMatrix4(T), pivot), `${part}: the pivot stays put`);
  const q = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().extractRotation(T)), deg = j.type === 'spin' ? 90 : j.range[1];
  const want = new THREE.Quaternion().setFromAxisAngle(v3(j.axis).normalize(), (deg * Math.PI) / 180);
  assert.ok(Math.abs(q.dot(want)) > 0.9999, `${part}: turned ${deg} degrees about ${j.axis}`);
}

test('a prop: placed, state switched, joint to its limit, prop attached to an anchor (contract fields only)', async () => {
  const { contract, glb } = await buildAll(tmp.dir, `
export const meta = { name: 'int_chest', budget: 5000 };
export const states = { open: { joints: { lid: 1 } }, lit: { glow: { lamp: 2 } }, plain: { hide: ['knob'] } };
export default ({ box, sphere, part, anchor }) => [
  part('body', box(1, 0.8, 0.8), { swatch: 'wood' }),
  part('lid', box(1, 0.15, 0.8).at(0, 0.8, 0), { swatch: 'wood', joint: { type: 'hinge', pivot: [0, 0.8, -0.4], axis: [1, 0, 0], range: [0, -100] } }),
  part('knob', sphere(0.05).at(0, 0.9, 0.42), { rides: 'lid' }),
  part('lamp', box(0.1, 0.1, 0.1).at(0.55, 0.3, 0), { swatch: 'yellow', finish: 'glow' }),
  anchor('top', [0, 0.97, 0], { rot: [0, 0, 0], use: 'place' }),
];`);
  const { g } = await game(contract, glb);
  g.place([2, 0, 3]);
  const box = worldBox(g.root);
  assert.ok(Math.abs(box.min.y) < 1e-4, 'stands on the ground'); assert.ok(near(g.root.getWorldPosition(new THREE.Vector3()), v3([2, 0, 3])));
  assert.ok(g.root.getWorldQuaternion(new THREE.Quaternion()).angleTo(new THREE.Quaternion()) < 1e-6, 'faces +Z as built');
  // states: glow, hide, joints
  const lamp = g.root.userData.kiln.parts.lamp, glow0 = lamp.material.emissiveIntensity;
  g.state('lit'); assert.ok(Math.abs(lamp.material.emissiveIntensity - glow0 * 2) < 1e-6, 'lit doubles the lamp');
  g.state('plain'); assert.equal(g.root.userData.kiln.parts.knob.visible, false, 'plain hides the knob');
  assert.ok(Math.abs(lamp.material.emissiveIntensity - glow0) < 1e-6, 'the lamp is back to normal');
  const lid = g.root.userData.kiln.joints.lid.node, rest = lid.matrixWorld.clone();
  g.state('open'); assertJointMoved(g, contract, 'lid', rest);
  g.state('plain'); g.jointToLimit('lid'); assertJointMoved(g, contract, 'lid', rest);
  // anchor
  const prop = new THREE.Object3D(); g.attach('top', prop);
  assert.ok(near(prop.getWorldPosition(new THREE.Vector3()), v3(contract.anchors[0].at).add(v3([2, 0, 3]))), 'the prop sits on the anchor');
});

test('a vehicle: wheels spin and lights change with its states, a door opens to its limit, a driver sits at the anchor', async () => {
  const { contract, glb } = await buildAll(tmp.dir, `
export const meta = { name: 'int_cart', budget: 8000, scaleClass: 'vehicle' };
export const states = { parked: { glow: { lights: 0 } }, driving: { spin: { wheel_front_left: 2, wheel_front_right: 2, wheel_rear_left: 2, wheel_rear_right: 2 }, glow: { lights: 1 } } };
export default ({ box, cyl, part, anchor }) => {
  const wheel = (n, x, z) => part(n, cyl(0.35, 0.2).rot(0, 0, 90).at(x, 0.35, z), { swatch: 'iron', joint: { type: 'spin', pivot: [x, 0.35, z], axis: [1, 0, 0] } });
  return [
    part('body', box(2, 0.8, 4).at(0, 0.5, 0), { swatch: 'red' }),
    part('door', box(0.05, 0.6, 1).at(1.02, 0.6, 0.3), { swatch: 'red', joint: { type: 'hinge', pivot: [1.03, 0.6, 0.8], axis: [0, 1, 0], range: [0, 70] } }),
    part('lights', box(1.6, 0.15, 0.05).at(0, 0.9, 2.01), { swatch: 'yellow', finish: 'glow' }),
    wheel('wheel_front_left', 1.1, 1.3), wheel('wheel_front_right', -1.1, 1.3), wheel('wheel_rear_left', 1.1, -1.3), wheel('wheel_rear_right', -1.1, -1.3),
    anchor('driver_seat', [0.4, 1.0, 0.2], { use: 'seat', accepts: ['character'] }),
  ];
};`);
  assert.equal(contract.collision.shape, 'box');
  const { g } = await game(contract, glb);
  g.place([0, 0, 0]);
  const wheel = g.root.userData.kiln.joints.wheel_front_left.node, wheel0 = wheel.quaternion.clone(), lights = g.root.userData.kiln.parts.lights, glow0 = lights.material.emissiveIntensity;
  g.state('driving');
  const turns = g.root.userData.kiln.joints.wheel_front_left.t;   // 2 turns a second for 2 s: whole turns look like rest, so count them
  assert.ok(Math.abs(turns - 4) < 0.1, `driving turns the wheels: ${turns} turns`); assert.ok(wheel0);
  assert.ok(Math.abs(lights.material.emissiveIntensity - glow0) < 1e-6, 'lights on');
  g.state('parked'); assert.equal(lights.material.emissiveIntensity, 0, 'parked: lights off');
  const door = g.root.userData.kiln.joints.door.node, rest = door.matrixWorld.clone();
  g.jointToLimit('door'); assertJointMoved(g, contract, 'door', rest);
  const driver = new THREE.Object3D(); const a = g.attach('driver_seat', driver);
  assert.ok(near(driver.getWorldPosition(new THREE.Vector3()), v3(a.at)));
  assert.deepEqual(a.attach.accepts, ['character']);
});

test('a breakable: the pieces named in the contract are found and released', async () => {
  const { contract, glb } = await buildAll(tmp.dir, fs.readFileSync(path.join(ROOT, 'assets', 'vase.kiln.js'), 'utf8'), { breakable: true });
  assert.ok(contract.breakable && contract.breakable.pieceList.length === contract.breakable.pieces);
  const { g, scene } = await game(contract, glb);
  g.place([0, 0, 0]);
  const pieceScene = g.root.userData.kiln.pieces, names = new Set();
  pieceScene.traverse((o) => { if (o.userData?.kilnPiece) names.add(o.name); });
  assert.deepEqual([...names].sort(), contract.breakable.pieceList.map((p) => p.node).sort(), 'every piece the contract lists is in the model, by node name');
  const left = g.breakAll();
  assert.ok(left < 1, `released: ${left} of it still stands`);
  let flying = 0; scene.traverse((o) => { if (o.userData?.kilnPieceOf !== undefined) flying++; });   // kiln-break.js marks each released piece
  assert.ok(flying > 0, `pieces are in the scene: ${flying}`);
});

test('a rigged character (kit_human): a clip plays and moves the bones the contract names; a prop attaches at a hand anchor', async () => {
  const out = path.join(tmp.dir, 'rig'); fs.mkdirSync(out, { recursive: true });
  const r = spawnSync(process.execPath, [path.join(ROOT, 'bin', 'kiln.js'), 'build', 'kit_human', '--rig', '--no-sheet'], { encoding: 'utf8', env: { ...process.env, KILN_OUT_DIR: out } });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const contract = JSON.parse(fs.readFileSync(path.join(out, 'kit_human.rig.contract.json'), 'utf8'));
  assert.equal(contract.collision.shape, 'capsule');
  const { g } = await game(contract, path.join(out, contract.files.model));
  g.place([1, 0, -1]);
  const clip = contract.rig.clips.find((c) => c.loop && c.bones.length > 3) || contract.rig.clips[0];
  const bones = g.root.userData.kiln.bones, rest = Object.fromEntries(clip.bones.map((b) => [b, bones[b].quaternion.clone()]));
  g.play(clip.name, 0.37);
  const moved = clip.bones.filter((b) => bones[b].quaternion.angleTo(rest[b]) > 1e-3);
  assert.ok(moved.length >= Math.min(3, clip.bones.length), `${clip.name} moved ${moved.length} of ${clip.bones.length} bones`);
  const a = contract.anchors.find((x) => x.attach.bone);
  assert.ok(a, 'kit_human has an anchor on a bone');
  const prop = new THREE.Object3D(); g.attach(a.name, prop);
  let up = prop.parent; while (up && !up.isBone) up = up.parent;
  assert.equal(up?.name, a.attach.bone, `the anchor rides ${a.attach.bone}, as the contract says`);
  assert.ok(near(prop.getWorldPosition(new THREE.Vector3()), g.root.userData.kiln.anchors[a.name].getWorldPosition(new THREE.Vector3())), 'the prop is at the anchor, wherever the clip has moved it');
});
