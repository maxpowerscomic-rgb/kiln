// Per-part glow in states (runtime/kiln-runtime.js splitGlow): two glow parts share one material, a state lights them
// differently, and the runtime gives each its own material copy on the first switch, so both show. The contract names
// those parts (materials[].stateSplit) and the engine check's state test passes. An asset whose states light a material
// one way keeps its shared material (same draw calls).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { tempDir, buildAll } from './helpers.js';
import { runNode } from '../src/enginecheck.js';
import { kiln } from '../runtime/kiln-runtime.js';

const tmp = tempDir('kiln-glow-'); after(tmp.done);
const SRC = (states) => `
export const meta = { name: 'glow_pair', budget: 2000, placeholder: true };
export const states = ${states};
export default ({ box, part }) => [
  part('body', box(1, 0.4, 2).at(0, 0.2, 0), { swatch: 'red' }),
  part('headlights', box(0.8, 0.1, 0.05).at(0, 0.3, 1.02), { swatch: 'yellow', finish: 'glow' }),
  part('taillights', box(0.8, 0.1, 0.05).at(0, 0.3, -1.02), { swatch: 'yellow', finish: 'glow' }),
];`;
const models = [{ label: 'plain model', glb: 'glow_pair.glb', contract: 'glow_pair.contract.json' }];

test('two glow parts of one material, lit differently by a state: the contract names them and the engine check passes', async () => {
  const { contract } = await buildAll(tmp.dir, SRC(`{ driving: { glow: { headlights: 1, taillights: 0.2 } }, off: { glow: { headlights: 0, taillights: 0 } } }`));
  const glow = contract.materials.find((m) => m.emissive);
  assert.deepEqual([glow.parts, glow.stateSplit], [['headlights', 'taillights'], ['headlights', 'taillights']]);
  const res = (await runNode(models, tmp.dir))[0].results, states = res.filter((r) => /^state /.test(r.name));
  assert.equal(states.length, 2); assert.deepEqual(states.filter((r) => !r.ok), [], JSON.stringify(states));
});

test('one glow value per material: no stateSplit, the material stays shared', async () => {
  const { contract } = await buildAll(tmp.dir, SRC(`{ on: { glow: { headlights: 2, taillights: 2 } }, off: { glow: { headlights: 0, taillights: 0 } } }`));
  assert.equal(contract.materials.find((m) => m.emissive).stateSplit, undefined);
});

// the runtime alone, with a scene made by hand (what GLTFLoader gives)
const model = (states) => {
  const scene = new THREE.Group(), lit = new THREE.MeshStandardMaterial({ emissive: 0xffff00, emissiveIntensity: 1.5 }), dull = new THREE.MeshStandardMaterial();
  const mesh = (name, m) => { const o = new THREE.Mesh(new THREE.BoxGeometry(), m); o.name = name; scene.add(o); return o; };
  mesh('body', dull); mesh('trim', dull); mesh('headlights', lit); mesh('taillights', lit); mesh('marker', lit);
  scene.userData.kilnStates = states;
  return kiln.load({ loadAsync: async () => ({ scene, animations: [] }) }, 'x.glb');
};
const mats = (root) => Object.fromEntries(Object.entries(root.userData.kiln.parts).map(([n, o]) => [n, o.material]));

test('the runtime: each glow part a state names gets its own copy once; the others keep the shared material', async () => {
  const root = await model({ driving: { glow: { headlights: 1, taillights: 0.2 }, hide: [] }, off: { glow: { headlights: 0, taillights: 0 } } });
  const before = mats(root);
  kiln.state(root, 'driving');
  const p = root.userData.kiln.parts;
  assert.deepEqual([p.headlights.material.emissiveIntensity, p.taillights.material.emissiveIntensity, p.marker.material.emissiveIntensity].map((v) => +v.toFixed(6)), [1.5, 0.3, 1.5]);
  assert.notEqual(p.headlights.material, p.taillights.material);
  assert.equal(p.marker.material, before.marker, 'a part no state names keeps the shared material');
  assert.equal(p.body.material, p.trim.material, 'materials that do not glow are never split');
  assert.equal(p.headlights.material.map, before.headlights.map, 'textures stay shared');
  const once = mats(root); kiln.state(root, 'off'); kiln.state(root, 'driving');
  assert.deepEqual(mats(root), once, 'split once, not on every switch');
  assert.deepEqual(root.userData.kiln.glowSplit, ['headlights', 'taillights']);
});

test('the runtime: states that light a material one way change nothing about materials (as before)', async () => {
  const root = await model({ on: { glow: { headlights: 2, taillights: 2, marker: 2 } }, off: { glow: { headlights: 0, taillights: 0, marker: 0 } } });
  const before = mats(root); kiln.state(root, 'on');
  assert.deepEqual(mats(root), before); assert.equal(root.userData.kiln.parts.headlights.material.emissiveIntensity, 3);
  assert.deepEqual(root.userData.kiln.glowSplit, []);
});
