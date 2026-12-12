// The asset contract (src/contract.js): makeContract on a tiny asset. The exact key lists are asserted on purpose, so
// a field that is renamed, dropped or added without a decision fails here, loudly, before a game finds out.
// Contract changes are additive only: a new field means adding it to the list below in the same change.
import { test, after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tempDir, buildAll } from './helpers.js';

const tmp = tempDir('kiln-contract-');
after(tmp.done);

const SOURCE = `
export const meta = { name: 'chest_unit', budget: 5000, style: 'toon' };
export const options = { tint: { on: 'body', choices: ['red', 'blue'], label: 'Body colour' }, lid_size: { on: 'lid', min: 0.5, max: 1, default: 0.8 } };
export const states = { open: { joints: { lid: 1 } }, lit: { glow: { lamp: 1 } }, plain: { hide: ['knob'] }, blue: { options: { tint: 'blue' } } };
export default ({ box, sphere, part, anchor, fx }, o) => [
  part('body', box(1, 1, 1), { swatch: o.tint }),
  part('lid', box(1, 0.2, 1).at(0, 1, 0), { joint: { type: 'hinge', pivot: [0, 1, -0.5], axis: [1, 0, 0], range: [0, 90] } }),
  part('knob', sphere(0.1).at(0, 1.3, 0), { rides: 'lid' }),
  part('lamp', box(0.2, 0.2, 0.2).at(0.8, 0, 0), { swatch: 'yellow', finish: 'glow' }),
  anchor('top', [0, 1.2, 0], { rot: [0, 90, 0] }),
  fx('fire', { at: [0, 1.4, 0], size: 0.3, color: '#ff8800' }),
];`;
let R, C;
before(async () => { R = await buildAll(tmp.dir, SOURCE); C = R.contract; });

test('contract: the top-level fields, exactly, in order', () => {
  // Version 1's keys, unchanged and in their order, then version 2's (contract v2 is additive: docs/contract.md).
  assert.deepEqual(Object.keys(C), ['kiln', 'name', 'placeholder', 'style', 'conventions', 'size', 'bounds', 'triangles', 'files', 'parts', 'groups', 'joints', 'anchors', 'options', 'states', 'effects', 'usage',
    'contractVersion', 'asset', 'materials', 'collision', 'provenance', 'licence']);
  assert.equal(C.contractVersion, 2);
  assert.equal(C.kiln, 1);
  assert.equal(C.name, 'chest_unit'); assert.equal(C.placeholder, false); assert.equal(C.style, 'toon');
  assert.deepEqual(C.conventions, { units: 'metres', up: '+Y', forward: '+Z', origin: 'centre of the base, resting on y = 0' });
  assert.deepEqual(C.files, { model: 'chest_unit.glb', source: 'chest_unit.kiln.js' });
  assert.deepEqual(Object.keys(C.size), ['width', 'height', 'depth']);
  assert.deepEqual(Object.keys(C.bounds), ['min', 'max']);
  // the file written beside the model is the same object
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(tmp.dir, 'chest_unit.contract.json'), 'utf8')), C);
});

test('contract: size, bounds and triangles agree with each other, the build and the GLB', () => {
  assert.deepEqual(C.bounds.min, [-0.5, 0, -0.5]); assert.deepEqual(C.bounds.max, [0.9, 1.4, 0.5]);     // the lamp reaches x 0.9
  assert.deepEqual([C.size.width, C.size.height, C.size.depth], C.bounds.max.map((v, i) => +(v - C.bounds.min[i]).toFixed(4)));
  assert.equal(C.triangles, R.report.tris);
  assert.equal(C.triangles, C.parts.reduce((s, p) => s + p.triangles, 0));
  assert.equal(C.triangles, R.info.tris);
  assert.deepEqual(R.info.size, [C.size.width, C.size.height, C.size.depth]);
});

test('contract: each part has name, swatch, finish, triangles and bounds; joints and riders add fields', () => {
  assert.deepEqual(C.parts.map((p) => p.name), ['body', 'lid', 'knob', 'lamp']);
  assert.deepEqual(Object.keys(C.parts[0]), ['name', 'swatch', 'finish', 'triangles', 'min', 'max']);
  assert.deepEqual(Object.keys(C.parts[1]), ['name', 'swatch', 'finish', 'triangles', 'min', 'max', 'joint']);
  assert.deepEqual(Object.keys(C.parts[2]), ['name', 'swatch', 'finish', 'triangles', 'min', 'max', 'rides']);
  const body = C.parts[0], lid = C.parts[1], knob = C.parts[2], lamp = C.parts[3];
  assert.deepEqual([body.swatch, body.finish, body.triangles, body.min, body.max], ['red', 'standard', 12, [-0.5, 0, -0.5], [0.5, 1, 0.5]]);
  assert.deepEqual([lid.min, lid.max], [[-0.5, 1, -0.5], [0.5, 1.2, 0.5]]);
  assert.equal(knob.rides, 'lid');
  assert.deepEqual([lamp.swatch, lamp.finish], ['yellow', 'glow']);
  // every part's numbers are in metres, rounded to four places, min below max
  for (const p of C.parts) for (let i = 0; i < 3; i++) { assert.ok(p.min[i] < p.max[i]); assert.equal(p.min[i], +p.min[i].toFixed(4)); }
});

test('contract: groups come from rides, joints carry the clip name a game plays', () => {
  assert.deepEqual(C.groups, [{ root: 'lid', parts: ['lid', 'knob'] }]);          // a lone part is not a group
  assert.deepEqual(C.joints, [{ part: 'lid', type: 'hinge', pivot: [0, 1, -0.5], axis: [1, 0, 0], range: [0, 90], clip: 'open:lid' }]);
  assert.deepEqual(Object.keys(C.joints[0]), ['part', 'type', 'pivot', 'axis', 'range', 'clip']);
  assert.deepEqual(C.parts[1].joint, { type: 'hinge', pivot: [0, 1, -0.5], axis: [1, 0, 0], range: [0, 90], clip: 'open:lid' });
  // the clip named in the contract exists in the GLB
  assert.ok(R.info.animations.includes(C.joints[0].clip), `${R.info.animations} has ${C.joints[0].clip}`);
});

test('contract: anchors, options, states and effects', () => {
  assert.deepEqual(C.anchors, [{ name: 'top', node: 'anchor_top', at: [0, 1.2, 0], rot: [0, 90, 0], attach: { bone: null, facing: [1, 0, 0], note: 'add a child to the anchor node; its +Z points along facing' } }]);
  assert.deepEqual(C.options.map((o) => Object.keys(o)), [['key', 'label', 'on', 'choices', 'value'], ['key', 'label', 'on', 'min', 'max', 'step', 'value']]);
  assert.deepEqual(C.options[0], { key: 'tint', label: 'Body colour', on: ['body'], choices: ['red', 'blue'], value: 'red' });
  assert.deepEqual(C.options[1], { key: 'lid_size', label: 'lid size', on: ['lid'], min: 0.5, max: 1, step: 0.01, value: 0.8 });
  assert.deepEqual(C.states, [
    { state: 'open', label: 'open', joints: { lid: 1 }, transitions: ['lit', 'plain', 'blue'] },
    { state: 'lit', label: 'lit', glow: { lamp: 1 }, transitions: ['open', 'plain', 'blue'] },
    { state: 'plain', label: 'plain', hide: ['knob'], transitions: ['open', 'lit', 'blue'] },
    { state: 'blue', label: 'blue', options: { tint: 'blue' }, model: 'chest_unit.state-blue.glb', transitions: ['open', 'lit', 'plain'] },
  ]);
  // the part the effect sits nearest to; version 2 adds the effect's own settings (v1 kept only type, at, on)
  assert.deepEqual(C.effects, [{ type: 'fire', at: [0, 1.4, 0], on: 'knob', size: 0.3, color: '#ff8800', rate: 1 }]);
});

test('contract: the usage snippet names the asset, the first joint, anchor and state, and the first part', () => {
  assert.deepEqual(Object.keys(C.usage), ['threejs']);
  const u = C.usage.threejs;
  assert.match(u, /const chestUnit = await kiln\.load\(new GLTFLoader\(\), '\.\/assets\/chest_unit\.glb'\)/);
  assert.match(u, /kiln\.move\(chestUnit, 'lid', 1\)/);
  assert.match(u, /kiln\.anchor\(chestUnit, 'top'\)/);
  assert.match(u, /kiln\.state\(chestUnit, 'open'\);.*open, lit, plain, blue/);
  assert.match(u, /kiln\.part\(chestUnit, 'body'\)/);
  assert.match(u, /faces \+Z, stands on y = 0/); assert.match(u, new RegExp(`${C.size.width} x ${C.size.height} x ${C.size.depth} m`));
  assert.ok(!/kilnBreak/.test(u), 'no breakable lines for a model that does not break');
});

test('contract: an asset with nothing special has empty lists and a minimal snippet; a held prop says where its origin is', async () => {
  const { contract } = await buildAll(tmp.dir, `
export const meta = { name: 'bare_unit', budget: 1000, placeholder: true, origin: 'grip' };
export default ({ box, part }) => [part('only', box(0.1, 0.5, 0.1))];`);
  assert.deepEqual(Object.keys(contract), Object.keys(C), 'same key list whatever the asset');
  for (const k of ['groups', 'joints', 'anchors', 'options', 'states', 'effects']) assert.deepEqual(contract[k], [], k);
  assert.equal(contract.placeholder, true); assert.equal(contract.style, 'standard');
  assert.equal(contract.conventions.origin, 'where the hand grips it');
  assert.ok(!/kiln\.move|kiln\.anchor|kiln\.state/.test(contract.usage.threejs));
  assert.match(contract.usage.threejs, /kiln\.part\(bareUnit, 'only'\)/);
  assert.deepEqual(Object.keys(contract.parts[0]), ['name', 'swatch', 'finish', 'triangles', 'min', 'max']);
});

test('contract: slide and spin joints name their clips slide:<part> and spin:<part>', async () => {
  const { contract, info } = await buildAll(tmp.dir, `
export const meta = { name: 'drawer_unit', budget: 2000, placeholder: true };
export default ({ box, cyl, part }) => [
  part('frame', box(1, 1, 1)),
  part('drawer', box(0.8, 0.3, 0.9).at(0, 0.3, 0.1), { joint: { type: 'slide', axis: [0, 0, 1], range: [0, 0.5] } }),
  part('wheel', cyl(0.2, 0.1).rot(0, 0, 90).at(0.7, 0.2, 0), { joint: { type: 'spin', pivot: [0.7, 0.2, 0], axis: [1, 0, 0] } }),
];`);
  assert.deepEqual(contract.joints.map((j) => [j.part, j.type, j.clip]), [['drawer', 'slide', 'slide:drawer'], ['wheel', 'spin', 'spin:wheel']]);
  assert.deepEqual(contract.joints[0].range, [0, 0.5]);
  assert.deepEqual(info.animations.sort(), ['slide:drawer', 'spin:wheel']);
});
