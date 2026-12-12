// Options, states, joints, anchors and effects: how an asset's code declares them (src/build.js, src/export.js) and
// what check() says when they are wrong (src/check.js). Each is read back from the GLB the export wrote, since the
// GLB is what a game loads. Built from strings in a temp folder.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { resolveOptions, normStates, optionsFile, buildAsset } from '../src/build.js';
import { check } from '../src/check.js';
import { tempDir, buildAll, build, writeAsset, boundsOf } from './helpers.js';

const tmp = tempDir('kiln-optstate-');
after(tmp.done);
const read = (f) => new NodeIO().registerExtensions(ALL_EXTENSIONS).read(f);
const node = (doc, name) => doc.getRoot().listNodes().find((n) => n.getName() === name);
const near = (a, b, eps = 1e-5) => a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) < eps);
const warnings = async (source, opts) => check(await build(tmp.dir, source, opts)).warnings;

test('options: defaults, choices that must be listed, ranges that clamp, later layers win', () => {
  const defs = { colour: { on: 'body', choices: ['red', 'blue', 'green'] }, size: { on: 'body', min: 1, max: 3, default: 2 }, depth: { on: 'body', min: 5, max: 9 }, pick: { on: 'body', choices: ['a', 'b'], default: 'b' } };
  assert.deepEqual(resolveOptions(defs), { colour: 'red', size: 2, depth: 5, pick: 'b' });          // first choice, declared default, min
  assert.deepEqual(resolveOptions(defs, { colour: 'blue', size: 2.5 }), { colour: 'blue', size: 2.5, depth: 5, pick: 'b' });
  assert.equal(resolveOptions(defs, { colour: 'purple' }).colour, 'red', 'a value that is not a choice falls back to the default');
  assert.equal(resolveOptions(defs, { pick: 'zzz' }).pick, 'b');
  assert.equal(resolveOptions(defs, { size: 99 }).size, 3); assert.equal(resolveOptions(defs, { size: -4 }).size, 1);    // clamped into the range
  assert.equal(resolveOptions(defs, { size: '2.2' }).size, 2.2, 'numbers given as text are read');
  assert.equal(resolveOptions(defs, { colour: 'blue' }, { colour: 'green' }, null).colour, 'green', 'the last layer that sets it wins');
  assert.deepEqual(resolveOptions(undefined), {});
  assert.deepEqual(resolveOptions(defs, { not_an_option: 1 }), resolveOptions(defs));
  assert.equal(optionsFile('/a/b/chest.kiln.js'), '/a/b/chest.options.json');
});

test('options: a chosen value changes the build; the contract lists choices, ranges and the current value', async () => {
  const src = `
export const meta = { name: 'opt_asset', budget: 5000, placeholder: true };
export const options = { colour: { on: 'body', choices: ['red', 'blue'] }, height: { on: 'body', min: 1, max: 2, default: 1 } };
export default ({ box, part }, o) => [part('body', box(1, o.height, 1), { swatch: o.colour })];`;
  const file = writeAsset(tmp.dir, src, 'opt_asset');
  const base = await buildAsset(file, { timeline: false, breakable: false });
  assert.equal(base.parts[0].swatch, 'red'); assert.equal(boundsOf(base.parts[0]).size[1], 1);
  assert.deepEqual(base.options.values, { colour: 'red', height: 1 });
  const chosen = await buildAsset(file, { timeline: false, breakable: false, options: { colour: 'blue', height: 1.6 } });
  assert.equal(chosen.parts[0].swatch, 'blue'); assert.equal(boundsOf(chosen.parts[0]).size[1], 1.6);
  assert.notEqual(chosen.parts[0].geometry.attributes.uv.getY(0), base.parts[0].geometry.attributes.uv.getY(0), 'a different swatch gives different UVs');
  // out of range: clamped, not an error
  assert.equal(boundsOf((await buildAsset(file, { timeline: false, breakable: false, options: { height: 50 } })).parts[0]).size[1], 2);
  // a saved choice beside the asset (<asset>.options.json) is used, and an explicit option beats it
  fs.writeFileSync(optionsFile(file), JSON.stringify({ colour: 'blue' }));
  assert.equal((await buildAsset(file, { timeline: false, breakable: false })).parts[0].swatch, 'blue');
  assert.equal((await buildAsset(file, { timeline: false, breakable: false, options: { colour: 'red' } })).parts[0].swatch, 'red');
  fs.rmSync(optionsFile(file));
  const { contract } = await buildAll(tmp.dir, src.replace('opt_asset', 'opt_asset2'), { options: { colour: 'blue', height: 1.5 } });
  assert.deepEqual(contract.options, [
    { key: 'colour', label: 'colour', on: ['body'], choices: ['red', 'blue'], value: 'blue' },
    { key: 'height', label: 'height', on: ['body'], min: 1, max: 2, step: 0.02, value: 1.5 },
  ]);
});

test('states: normalised, kept in the GLB, and a state with options is its own model', async () => {
  const s = normStates({ open: { joints: { lid: 1 } }, Bad_Name: { hide: ['x'] }, 'two words': {}, lit: { glow: { lamp: 2 }, label: 'Lights on' }, quiet: { hide: 'lamp', spin: { wheel: 3 } }, alt: { options: { colour: 'blue' } }, broken: 5 });
  assert.deepEqual(Object.keys(s), ['open', 'lit', 'quiet', 'alt'], 'names are lower-case words; non-objects are dropped');
  assert.deepEqual(s.open, { label: 'open', joints: { lid: 1 }, spin: {}, glow: {}, hide: [], options: null });
  assert.equal(s.lit.label, 'Lights on'); assert.deepEqual(s.quiet.hide, ['lamp']); assert.deepEqual(s.quiet.spin, { wheel: 3 });
  assert.deepEqual(s.alt.options, { colour: 'blue' });
  assert.deepEqual(normStates(undefined), {});
  const { built, glb, contract, report } = await buildAll(tmp.dir, `
export const meta = { name: 'state_asset', budget: 5000, placeholder: true };
export const options = { colour: { on: 'body', choices: ['red', 'blue'] } };
export const states = { open: { joints: { lid: 1 } }, spinning: { spin: { wheel: 2 } }, lit: { glow: { lamp: 1.5 } }, bare: { hide: ['lamp'] }, blue: { options: { colour: 'blue' } } };
export default ({ box, cyl, part }, o) => [
  part('body', box(1, 1, 1), { swatch: o.colour }),
  part('lid', box(1, 0.1, 1).at(0, 1, 0), { joint: { type: 'hinge', pivot: [0, 1, -0.5], axis: [1, 0, 0], range: [0, 100] } }),
  part('wheel', cyl(0.1, 0.1).rot(0, 0, 90).at(0.55, 0.2, 0), { joint: { type: 'spin', pivot: [0.55, 0.2, 0], axis: [1, 0, 0] } }),
  part('lamp', box(0.1, 0.1, 0.1).at(-0.55, 0.5, 0), { finish: 'glow', swatch: 'yellow' }),
];`);
  assert.deepEqual(Object.keys(built.states), ['open', 'spinning', 'lit', 'bare', 'blue']);
  assert.deepEqual(report.stateList, ['open', 'spinning', 'lit', 'bare', 'blue']);
  assert.deepEqual(report.warnings.filter((w) => /state/.test(w)), []);
  const doc = await read(glb), extras = node(doc, 'state_asset').getExtras();
  assert.deepEqual(Object.keys(extras.kilnStates), ['open', 'spinning', 'lit', 'bare', 'blue']);
  assert.deepEqual(extras.kilnStates.open.joints, { lid: 1 }); assert.deepEqual(extras.kilnStates.spinning.spin, { wheel: 2 });
  assert.deepEqual(extras.kilnStates.lit.glow, { lamp: 1.5 }); assert.deepEqual(extras.kilnStates.bare.hide, ['lamp']);
  assert.deepEqual(extras.kilnStates.blue.options, { colour: 'blue' });
  assert.equal(contract.states.find((x) => x.state === 'blue').model, 'state_asset.state-blue.glb');
  assert.ok(!('model' in contract.states.find((x) => x.state === 'open')));
});

test('joints: hinge, spin and slide each become a node at the pivot and a ready-made clip that ends where the range ends', async () => {
  const { glb, contract } = await buildAll(tmp.dir, `
export const meta = { name: 'joint_asset', budget: 5000, placeholder: true };
export default ({ box, cyl, part }) => [
  part('frame', box(2, 1, 1)),
  part('lid', box(1, 0.1, 1).at(-0.5, 1, 0), { joint: { type: 'hinge', pivot: [-1, 1, 0], axis: [0, 0, 1], range: [0, 90] } }),
  part('wheel', cyl(0.2, 0.1).rot(0, 0, 90).at(1.05, 0.3, 0), { joint: { type: 'spin', pivot: [1.05, 0.3, 0], axis: [1, 0, 0] } }),
  part('drawer', box(0.5, 0.3, 0.6).at(0.2, 0.2, 0.4), { joint: { type: 'slide', axis: [0, 0, 1], range: [0, 0.4] } }),
];`);
  const doc = await read(glb), anim = (n) => doc.getRoot().listAnimations().find((a) => a.getName() === n);
  assert.deepEqual(doc.getRoot().listAnimations().map((a) => a.getName()).sort(), ['open:lid', 'slide:drawer', 'spin:wheel']);
  // the node sits at the pivot (a game turns the node itself) and says so in extras
  assert.ok(near(node(doc, 'lid').getTranslation(), [-1, 1, 0])); assert.deepEqual(node(doc, 'lid').getExtras().kilnJoint.pivot, [-1, 1, 0]);
  assert.equal(node(doc, 'wheel').getExtras().kilnJoint.type, 'spin');
  // hinge: a rotation about +Z from 0 to 90 degrees over 0.8 s
  const hinge = anim('open:lid'), ch = hinge.listChannels()[0], s = ch.getSampler();
  assert.equal(ch.getTargetPath(), 'rotation'); assert.equal(ch.getTargetNode(), node(doc, 'lid'));
  assert.deepEqual(Array.from(s.getInput().getArray()).map((v) => +v.toFixed(4)), [0, 0.8]);
  const q = s.getOutput().getArray(); assert.ok(near(Array.from(q.slice(0, 4)), [0, 0, 0, 1])); assert.ok(near(Array.from(q.slice(4, 8)), [0, 0, Math.SQRT1_2, Math.SQRT1_2]));
  // spin: a full turn in 1 s (9 samples), the last equals the first
  const spin = anim('spin:wheel'), sp = spin.listChannels()[0].getSampler();
  assert.equal(sp.getInput().getCount(), 9); assert.equal(+sp.getInput().getMax([])[0].toFixed(4), 1);
  const sq = sp.getOutput().getArray(); assert.ok(near(Array.from(sq.slice(0, 4)), [0, 0, 0, 1])); assert.ok(near(Array.from(sq.slice(-4)).map(Math.abs), [0, 0, 0, 1]), 'a turn of 360 degrees is the identity (up to sign)');
  // slide: translation along +Z from the rest position by the range
  const sl = anim('slide:drawer').listChannels(), sv = sl[0].getSampler().getOutput().getArray();
  assert.equal(sl[0].getTargetPath(), 'translation');
  const rest = node(doc, 'drawer').getTranslation(); assert.ok(near(Array.from(sv.slice(0, 3)), rest)); assert.ok(near(Array.from(sv.slice(3, 6)), [rest[0], rest[1], rest[2] + 0.4]));
  assert.deepEqual(contract.joints.map((j) => j.clip), ['open:lid', 'spin:wheel', 'slide:drawer']);
  // unit axis and default range filled in by the contract
  const d = contract.joints.find((j) => j.part === 'drawer'); assert.deepEqual(d.axis, [0, 0, 1]); assert.deepEqual(d.range, [0, 0.4]);
  assert.deepEqual(contract.joints.find((j) => j.part === 'wheel').range, [0, 80], 'a spin with no range gets the default');
});

test('anchors: a named empty at a position with a rotation in degrees', async () => {
  const { glb, contract } = await buildAll(tmp.dir, `
export const meta = { name: 'anchor_asset', budget: 2000, placeholder: true };
export default ({ box, part, anchor }) => [part('grip', box(0.1, 0.4, 0.1)), anchor('muzzle', [0, 0.4, 0.3], { rot: [0, 90, 0] }), anchor('plain_point', [0.1, 0.1, 0.1])];`);
  const doc = await read(glb), a = node(doc, 'anchor_muzzle');
  assert.ok(a && !a.getMesh());
  assert.ok(near(a.getTranslation(), [0, 0.4, 0.3])); assert.ok(near(a.getRotation(), [0, Math.SQRT1_2, 0, Math.SQRT1_2]));
  assert.equal(a.getExtras().kilnAnchor, 'muzzle'); assert.equal(a.getParentNode().getName(), 'anchor_asset');
  assert.ok(near(node(doc, 'anchor_plain_point').getRotation(), [0, 0, 0, 1]));
  // version 1's fields exactly, then version 2's attach (docs/contract.md)
  assert.deepEqual(contract.anchors.map(({ attach, ...v1 }) => v1), [{ name: 'muzzle', node: 'anchor_muzzle', at: [0, 0.4, 0.3], rot: [0, 90, 0] }, { name: 'plain_point', node: 'anchor_plain_point', at: [0.1, 0.1, 0.1], rot: [0, 0, 0] }]);
  assert.deepEqual(contract.anchors.map((a) => Object.keys(a)), [['name', 'node', 'at', 'rot', 'attach'], ['name', 'node', 'at', 'rot', 'attach']]);
  assert.deepEqual(contract.anchors.map(({ attach: { note, ...a } }) => a), [{ bone: null, facing: [1, 0, 0] }, { bone: null, facing: [0, 0, 1] }], 'facing is the anchor\'s +Z turned by rot');
});

test('effects: fx nodes carry position and settings in the GLB; the report and contract name the part they sit on', async () => {
  const { glb, report, contract } = await buildAll(tmp.dir, `
export const meta = { name: 'fx_asset', budget: 2000, placeholder: true };
export default ({ box, part, fx }) => [part('torch', box(0.1, 0.6, 0.1)), part('base', box(0.4, 0.1, 0.4)),
  fx('fire', { at: [0, 0.7, 0], size: 0.25, color: '#ff8800', rate: 1.5, count: 40 }), fx('sparkle', { at: [0, 0.05, 0.2], intensity: 0.5, wobble: 3 })];`);
  const doc = await read(glb), f = node(doc, 'fx_fire_0'), s = node(doc, 'fx_sparkle_1');
  assert.ok(near(f.getTranslation(), [0, 0.7, 0]));
  assert.deepEqual(f.getExtras().kilnFx, { type: 'fire', size: 0.25, color: '#ff8800', rate: 1.5, count: 40 });
  assert.ok(near(s.getTranslation(), [0, 0.05, 0.2])); assert.equal(s.getExtras().kilnFx.type, 'sparkle'); assert.equal(s.getExtras().kilnFx.intensity, 0.5);
  assert.ok(!('at' in f.getExtras().kilnFx), 'the position is the node\'s, not repeated in the settings');
  assert.deepEqual(report.effects.map((e) => [e.type, e.on]), [['fire', 'torch'], ['sparkle', 'base']]);
  // version 1's fields exactly, then the effect's own settings that version 2 adds
  assert.deepEqual(contract.effects.map(({ type, at, on }) => ({ type, at, on })), [{ type: 'fire', at: [0, 0.7, 0], on: 'torch' }, { type: 'sparkle', at: [0, 0.05, 0.2], on: 'base' }]);
  assert.deepEqual(contract.effects, [{ type: 'fire', at: [0, 0.7, 0], on: 'torch', size: 0.25, color: '#ff8800', rate: 1.5, count: 40 }, { type: 'sparkle', at: [0, 0.05, 0.2], on: 'base', size: 0.2, color: null, rate: 1, intensity: 0.5 }]);
  assert.ok(report.warnings.some((w) => /fx sparkle: unknown option "wobble"/.test(w)), report.warnings.join('; '));
  await assert.rejects(build(tmp.dir, `export default ({ box, part, fx }) => [part('a', box(1, 1, 1)), fx('lava')];`), /Unknown effect "lava"/);
});

test('check warnings: a state or option that names something missing', async () => {
  const w = await warnings(`
export const meta = { name: 'warn_asset', budget: 5000 };
export const options = { colour: { on: 'body', choices: ['red', 'blue'] }, glow: { on: 'ghost_part', choices: ['on', 'off'] }, nowhere: { choices: ['a'] } };
export const states = { open: { joints: { lid: 1 }, hide: ['phantom'] }, shut: { joints: { body: 0 } }, wild: { options: { not_a_key: 'x' } }, ok: { hide: ['body'] } };
export default ({ box, part }) => [part('body', box(1, 1, 1)), part('lid', box(1, 0.1, 1).at(0, 1, 0))];`);
  const has = (re) => assert.ok(w.some((x) => re.test(x)), `${re} in:\n${w.join('\n')}`);
  has(/state "open": "phantom" is not a part/);
  has(/state "shut": part "body" has no joint to move/);
  has(/state "open": part "lid" has no joint to move/);
  has(/state "wild": "not_a_key" is not an option/);
  has(/option "glow": its part "ghost_part" does not exist/);
  has(/option "nowhere": say which part it changes/);
  assert.ok(!w.some((x) => /state "ok"/.test(x)), 'a state that names real things is quiet');
  assert.ok(!w.some((x) => /option "colour"/.test(x)));
  // a state that names a part which is not there at all
  const missing = await warnings(`export const meta = { budget: 1000, placeholder: true };
export const states = { gone: { glow: { nothing: 1 } } };
export default ({ box, part }) => [part('a', box(1, 1, 1))];`);
  assert.ok(missing.some((x) => /state "gone": "nothing" is not a part/.test(x)), missing.join('; '));
  // a non-placeholder with no options at all is told to expose some
  const none = await warnings(`export const meta = { budget: 1000 };\nexport default ({ box, part }) => [part('a', box(1, 1, 1))];`);
  assert.ok(none.some((x) => /no options/.test(x)));
  // an option with neither choices nor a range is an error, not a warning
  const bad = check(await build(tmp.dir, `export const meta = { budget: 1000 };
export const options = { broken: { on: 'a' } };
export default ({ box, part }) => [part('a', box(1, 1, 1))];`));
  assert.ok(bad.errors.some((x) => /option "broken": needs choices/.test(x)), bad.errors.join('; '));
  // a joint of an unknown type is an error
  const j = check(await build(tmp.dir, `export const meta = { budget: 1000, placeholder: true };
export default ({ box, part }) => [part('a', box(1, 1, 1)), part('b', box(1, 1, 1).at(0, 1, 0), { joint: { type: 'wobble', pivot: [0, 1, 0] } })];`));
  assert.ok(j.errors.some((x) => /joint type "wobble"/.test(x)), j.errors.join('; '));
});
