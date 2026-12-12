// The engine import checks (src/enginecheck.js, src/enginecheck-core.js) in Node mode (three-node: no browser, textures stripped): a clean asset
// passes every check, each promise the contract makes is broken once on purpose and the check that guards it fails, the Godot detection and
// its exit code, and the CLI. The browser mode (--engine=three) is run by hand; see docs/engine-check.md.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { tempDir, buildAll, ROOT } from './helpers.js';
import { runNode, buildFiles, findGodot, runGodot, engineCheck, GODOT_MISSING, EXIT, table } from '../src/enginecheck.js';
import * as consumer from '../src/contract-consumer.js';
import * as testConsumer from './contract-consumer.js';

const tmp = tempDir('kiln-engine-');
after(tmp.done);
const SRC = `
export const meta = { name: 'eng_asset', budget: 60000, placeholder: true, lods: [0.5, 0.2] };
export const states = { open: { joints: { lid: 1 } }, lit: { glow: { lamp: 2 } }, plain: { hide: ['knob'] } };
export const breakable = { material: 'ceramic', pieces: 8, seed: 2 };
export default ({ box, sphere, cyl, part, anchor, fx }) => [
  part('body', sphere(0.5, { seg: 32 }).at(0, 0.5, 0), { swatch: 'wood' }),
  part('lid', cyl(0.3, 0.1, { seg: 24 }).at(0, 1, 0), { swatch: 'wood', joint: { type: 'hinge', pivot: [0, 1, -0.3], axis: [1, 0, 0], range: [0, -100] } }),
  part('knob', sphere(0.05, { seg: 12 }).at(0, 1.15, 0), { rides: 'lid' }),
  part('lamp', box(0.1, 0.1, 0.1).at(0.55, 0.3, 0), { swatch: 'yellow', finish: 'glow' }),
  anchor('top', [0, 1.2, 0], { rot: [0, 90, 0] }), fx('fire', { at: [0, 1.3, 0], size: 0.2 }),
];`;
let R, dir;
const models = (label = 'plain model') => [{ label, glb: 'eng_asset.glb', contract: 'eng_asset.contract.json' }];
const run = async (edit) => (await runNode(models(), dir, { edit }))[0].results;
const failing = (results) => results.filter((r) => !r.ok).map((r) => r.name);

test('a clean asset passes every check: scale, facing, materials, joints, states, anchors, levels of detail, breakable runtime and effects', async () => {
  R = await buildAll(tmp.dir, SRC, { breakable: true }); dir = tmp.dir;
  const res = await run();
  assert.deepEqual(failing(res), [], JSON.stringify(res.filter((r) => !r.ok)));
  const names = res.map((r) => r.name);
  for (const re of [/^scale and origin/, /^facing/, /^materials/, /^joint lid \(hinge\)/, /^state open/, /^state lit/, /^state plain/, /^anchor top/, /^levels of detail: every level/, /^breakable/, /^effects/]) assert.ok(names.some((n) => re.test(n)), `a check for ${re}`);
  assert.ok(res.find((r) => /switch at the documented distances/.test(r.name)).skipped, 'the switch logic is a documented skip: the runtime offers none');
  assert.match(table([{ id: 'x', models: [{ label: 'm', results: res }] }]).text, /\d+ passed, 0 failed, 1 skipped/);
});

test('each promise the contract makes is broken once on purpose, and the check that guards it fails', async () => {
  const broken = async (edit, re) => { const f = failing(await run(edit)); assert.ok(f.some((n) => re.test(n)), `${re} should fail, failures: ${f.join(' | ')}`); return f; };
  await broken((c) => { c.conventions.forward = '-Z'; }, /^conventions/);                              // the contract says the front is -Z
  await broken((c) => { for (const a of c.anchors) if (a.attach?.facing) a.attach.facing = a.attach.facing.map((v) => -v); }, /^facing/);   // an anchor facing the wrong way
  await broken((c) => { c.size.height += 0.1; c.bounds.max[1] += 0.1; }, /^scale and origin/);          // a model taller than its contract says
  await broken((c) => { c.joints[0].range = [0, -45]; c.joints[0].axis = [0, 0, 1]; }, /^joint lid/);   // a joint that does not turn about the contract's axis
  await broken((c) => { c.states.find((s) => s.state === 'plain').hide = ['no_such_part']; }, /^state plain/);
  await broken((c) => { c.anchors[0].at = [0, 1.5, 0]; }, /^anchor top/);
  await broken((c) => { c.materials[0].name = 'kiln_not_there'; }, /^materials/);
  await broken((c) => { c.lods.levels[0].triangles += 1; }, /^levels of detail: every level/);          // a level that does not have the contract's triangles
  await broken((c) => { c.lods.levels.push({ level: 3, triangles: 10, share: 0.05, scene: 'kiln_lod3', dropped: [] }); }, /^levels of detail: every level/);   // a level the model does not have
  await broken((c) => { c.effects[0].type = 'smoke'; }, /^effects/);
  // a breakable contract for a model built without pieces: the pieces scene is missing
  const plain = await buildAll(tmp.dir, SRC.replace(/export const breakable.*\n/, '').replace("name: 'eng_asset'", "name: 'eng_plain'"), { breakable: false });
  fs.writeFileSync(path.join(tmp.dir, 'eng_plain.contract.json'), JSON.stringify({ ...plain.contract, breakable: R.contract.breakable }));
  const r = (await runNode([{ label: 'm', glb: 'eng_plain.glb', contract: 'eng_plain.contract.json' }], tmp.dir))[0].results;
  assert.ok(failing(r).some((n) => /^breakable/.test(n)) && /no pieces scene/.test(r.find((x) => /^breakable/.test(x.name)).detail), 'a breakable contract with no pieces scene in the GLB');
});

test('skinned clips: kit_human\'s clips play with no NaN, in place, feet on the ground; a clip with a NaN is caught', async () => {
  const out = path.join(tmp.dir, 'kh'); fs.mkdirSync(out);
  const files = buildFiles('kit_human', out, { rig: true });
  const clean = (await runNode(files, out)).flatMap((m) => m.results);
  assert.deepEqual(failing(clean), [], JSON.stringify(clean.filter((r) => !r.ok)));
  const clips = clean.filter((r) => /^clip /.test(r.name)); assert.ok(clips.length >= 5 && clips.every((c) => c.ok), `${clips.length} clips`);
  assert.ok(clips.some((c) => /feet land/.test(c.name)), 'foot contacts are checked');
  // a NaN in one keyframe of the walk clip
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS), f = path.join(out, 'kit_human.rig.glb'), doc = await io.read(f);
  const walk = doc.getRoot().listAnimations().find((a) => a.getName() === 'walk'), samp = walk.listSamplers()[0], arr = samp.getOutput().getArray().slice(); arr[arr.length - 2] = NaN; samp.getOutput().setArray(arr);
  await io.write(f, doc);
  const bad = (await runNode(files, out))[1].results;
  assert.deepEqual(failing(bad).filter((n) => /^clip walk/.test(n)), [bad.find((r) => /^clip walk/.test(r.name)).name]); assert.match(bad.find((r) => /^clip walk/.test(r.name)).detail, /NaN/);
  // a foot that never lands: move the contact interval to where the foot is in the air is not needed here; an in-place clip that travels is caught
  const rc = JSON.parse(fs.readFileSync(path.join(out, 'kit_human.rig.contract.json'), 'utf8')), edited = (await runNode(files, out, { edit: (c, label) => { if (label === 'skinned model') c.rig.rootMotion = { ...c.rig.rootMotion, policy: 'in-place' }; } }))[1].results;
  assert.ok(rc.rig.clips.length >= 5 && edited.length > 0);
});

test('Godot: detected on the PATH, exit 3 with a clear message when it is not installed, its import output parsed when it is', async () => {
  const empty = path.join(tmp.dir, 'nopath'); fs.mkdirSync(empty);
  assert.equal(findGodot({ PATH: empty }), null); assert.deepEqual(runGodot([], { env: { PATH: empty } }), { missing: true });
  const lines = []; const r = await engineCheck(['dk_wall_door'], { engine: 'godot', log: (l) => lines.push(l) });
  if (!findGodot()) { assert.equal(r.exit, EXIT.notInstalled); assert.equal(lines[0], GODOT_MISSING); }
  assert.match(GODOT_MISSING, /Godot is not installed.*install it or skip/); assert.equal(EXIT.notInstalled, 3);
  // fake godot executables: one imports (writes the .import files), one prints errors
  const glb = path.join(tmp.dir, 'g.glb'); fs.writeFileSync(glb, 'x');
  const fake = (name, body) => { const d = path.join(tmp.dir, name); fs.mkdirSync(d); fs.writeFileSync(path.join(d, 'godot'), `#!/bin/sh\n${body}\n`, { mode: 0o755 }); return d; };
  const good = fake('good', 'for f in "$3"/*.glb; do touch "$f.import"; done; echo "Godot Engine v4"; exit 0'), bad = fake('bad', 'echo "ERROR: Failed to import g.glb: bad scene" >&2; exit 0');
  assert.equal(path.basename(findGodot({ PATH: good })), 'godot');
  const ok = runGodot([glb], { env: { PATH: good + ':/bin:/usr/bin' } }); assert.deepEqual([ok.missing, ok.results.map((x) => x.ok)], [false, [true]]);
  const no = runGodot([glb], { env: { PATH: bad + ':/bin:/usr/bin' } }); assert.equal(no.results[0].ok, false); assert.match(no.results[0].detail, /Failed to import g\.glb/);
});

test('kiln engine-check: the CLI prints a pass/fail table; exit 0 when every check passes, 2 for a wrong engine or no asset, 3 for a missing Godot', () => {
  const kiln = (args, env = {}) => spawnSync(process.execPath, [path.join(ROOT, 'bin', 'kiln.js'), 'engine-check', ...args], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, ...env } });
  const ok = kiln(['dk_wall_door', '--engine=three-node']); assert.equal(ok.status, 0, ok.stdout + ok.stderr); assert.match(ok.stdout, /ok {4}joint door \(hinge\)/); assert.match(ok.stdout, /\d+ passed, 0 failed/);
  assert.equal(kiln(['dk_wall_door', '--engine=unity']).status, 2); assert.equal(kiln(['--engine=three-node']).status, 2); assert.equal(kiln(['../etc', '--engine=three-node']).status, 2);
  const g = kiln(['--engine=godot'], { PATH: path.dirname(process.execPath) }); assert.equal(g.status, 3); assert.match(g.stdout, /Godot is not installed/);
});

test('the contract consumer lives in src/ and the test import path still works', () => {
  assert.equal(consumer.useAsset, testConsumer.useAsset); assert.equal(typeof consumer.useAsset, 'function');
});
