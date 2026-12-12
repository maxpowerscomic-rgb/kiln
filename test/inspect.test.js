// GLB inspection (src/inspect.js): size, triangle count, part names, materials, animations and clips of a GLB built in
// the test, and for a rigged build (the rig option, on a tiny jointed figure) its skins, joints and bones.
// Also profileGLB (the width-by-height listing). Temporary folder only; no browser.
import { test, after, before } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { inspectGLB, profileGLB } from '../src/inspect.js';
import { exportGLB } from '../src/export.js';
import { makeRig, rigSpec } from '../src/rig.js';
import { readClips, bakeClips } from '../src/clips.js';
import { tempDir, buildAll, writeAsset, build, ROOT } from './helpers.js';

const tmp = tempDir('kiln-inspect-');
after(tmp.done);

const PLAIN = `
export const meta = { name: 'ins_plain', budget: 5000, placeholder: true };
export default ({ box, sphere, part, anchor, fx }) => [
  part('crate', box(1, 1, 1)),
  part('ball', sphere(0.3).at(1, 0.3, 0), { swatch: 'red', joint: { type: 'spin', pivot: [1, 0.3, 0], axis: [0, 1, 0] } }),
  part('cap', box(0.2, 0.1, 0.2).at(0, 1, 0), { finish: 'metal' }),
  anchor('top', [0, 1.2, 0]), fx('glow', { at: [0, 0.5, 0] }),
];`;

test('inspect: size, bounds, triangles, part names, materials, animations and clips of a plain build', async () => {
  const { built, glb, contract } = await buildAll(tmp.dir, PLAIN);
  const i = await inspectGLB(glb);
  assert.deepEqual(Object.keys(i), ['file', 'size', 'min', 'max', 'tris', 'trisDefaultScene', 'parts', 'materials', 'animations', 'clips', 'skins', 'joints']);
  assert.equal(i.file, glb);
  assert.deepEqual(i.min.map((v) => v + 0), [-0.5, 0, -0.5]);       // + 0 turns a -0 into 0 assert.deepEqual(i.max, [1.3, 1.1, 0.5]); assert.deepEqual(i.size, [1.8, 1.1, 1]);
  assert.deepEqual(i.size, [contract.size.width, contract.size.height, contract.size.depth]);
  assert.equal(i.tris, built.parts.reduce((s, p) => s + p.tris, 0)); assert.equal(i.tris, contract.triangles);
  assert.deepEqual(i.parts.map((p) => p.name), ['crate', 'ball', 'cap']);          // meshes only: the anchor and effect empties are not parts
  assert.deepEqual(i.parts.map((p) => p.tris), built.parts.map((p) => p.tris));
  assert.ok(i.parts.every((p) => p.skinned === false));
  assert.deepEqual(i.materials.sort(), ['kiln_metal', 'kiln_standard']);
  assert.deepEqual(i.animations, ['spin:ball']);
  assert.deepEqual(i.clips, [{ name: 'spin:ball', duration: 1, channels: 1, targets: ['ball.rotation'] }]);
  assert.deepEqual(i.skins, []); assert.equal(i.joints, 0);
});

test('inspect: a model with nothing in it that moves has empty animation lists', async () => {
  const { glb } = await buildAll(tmp.dir, `export const meta = { name: 'ins_still', budget: 1000, placeholder: true };\nexport default ({ box, part }) => [part('only', box(0.5, 2, 0.5))];`);
  const i = await inspectGLB(glb);
  assert.deepEqual([i.animations, i.clips, i.skins, i.joints, i.parts.length, i.tris], [[], [], [], 0, 1, 12]);
  assert.deepEqual(i.size, [0.5, 2, 0.5]);
});

test('inspect: levels of detail count in the triangle total, since they are meshes in the file (current behaviour)', async () => {
  // inspectGLB sums every mesh node in the file, so the extra scenes of a model with LODs add to `tris`, while size and bounds
  // come from the default scene only. That makes tris larger than contract.triangles for such a model. Noted in the report; not changed here.
  const { glb, contract } = await buildAll(tmp.dir, `export const meta = { name: 'ins_lod', budget: 40000, placeholder: true, lods: [0.5] };\nexport default ({ sphere, part }) => [part('ball', sphere(0.5, { seg: 48 }).at(0, 0.5, 0))];`);
  const i = await inspectGLB(glb);
  assert.ok(i.tris > contract.triangles, `${i.tris} counts the level-1 mesh as well as the ${contract.triangles} of level 0`);
  assert.deepEqual(i.parts.map((p) => p.name), ['ball', 'ball__lod1']);
  assert.deepEqual(i.size, [contract.size.width, contract.size.height, contract.size.depth]);
  // the default scene's own count is the model's, and the CLI shows both when they differ
  assert.equal(i.trisDefaultScene, contract.triangles); assert.ok(i.trisDefaultScene < i.tris);
  const { spawnSync } = await import('node:child_process'), cli = (f) => JSON.parse(spawnSync(process.execPath, [path.join(ROOT, 'bin', 'kiln.js'), 'inspect', f], { encoding: 'utf8' }).stdout);
  assert.deepEqual([cli(glb).tris, cli(glb).trisDefaultScene], [i.tris, i.trisDefaultScene]);
  const plain = await buildAll(tmp.dir, `export const meta = { name: 'ins_nolod', budget: 1000, placeholder: true };\nexport default ({ box, part }) => [part('a', box(1, 1, 1))];`);
  assert.equal(cli(plain.glb).trisDefaultScene, undefined, 'equal counts: only tris is shown'); assert.equal((await inspectGLB(plain.glb)).trisDefaultScene, 12);
});

const FIGURE = `
export const meta = { name: 'ins_figure', budget: 5000, placeholder: true, rig: {
  bones: { hips: { at: [0, 0.4, 0] }, upper_leg_l: { at: [0.1, 0.4, 0], parts: ['leg_left'], mirror: true } }, default: 'hips' } };
export default ({ box, part, anchor }) => [
  part('torso', box(0.4, 0.4, 0.2).at(0, 0.4, 0)),
  part('head', box(0.3, 0.3, 0.3).at(0, 0.8, 0), { joint: { type: 'hinge', pivot: [0, 0.8, 0], axis: [0, 0, 1], range: [-10, 10] } }),
  part('visor', box(0.2, 0.1, 0.05).at(0, 0.9, 0.15), { rides: 'head' }),
  part('arm_left', box(0.1, 0.3, 0.1).at(0.25, 0.45, 0), { joint: { type: 'hinge', pivot: [0.25, 0.75, 0], axis: [0, 0, 1], range: [-30, 30] } }),
  part('arm_right', box(0.1, 0.3, 0.1).at(-0.25, 0.45, 0), { joint: { type: 'hinge', pivot: [-0.25, 0.75, 0], axis: [0, 0, 1], range: [-30, 30] } }),
  part('leg_left', box(0.12, 0.3, 0.12).at(0.1, 0.1, 0)), part('leg_right', box(0.12, 0.3, 0.12).at(-0.1, 0.1, 0)),
  anchor('crown', [0, 1.2, 0]),
];`;
let figure;
before(async () => { figure = await build(tmp.dir, FIGURE); });

test('inspect: a rigged GLB (rig option) reports its skin, joints, bones and their parents, and every part as skinned', async () => {
  const rig = makeRig(figure, rigSpec(figure));
  assert.deepEqual(rig.errors, []);
  const plainFile = path.join(tmp.dir, 'fig.glb'), skinnedFile = path.join(tmp.dir, 'fig.rig.glb');
  await exportGLB(figure, plainFile); await exportGLB(figure, skinnedFile, { rig });
  const plain = await inspectGLB(plainFile), s = await inspectGLB(skinnedFile);
  assert.deepEqual([plain.skins.length, plain.joints], [0, 0]);
  assert.equal(s.skins.length, 1); assert.equal(s.joints, rig.bones.length);
  const [skin] = s.skins;
  assert.equal(skin.name, 'kiln_rig'); assert.equal(skin.skeleton, 'root'); assert.equal(skin.joints, rig.bones.length);
  assert.equal(skin.skinnedMeshes, figure.parts.length, 'one skinned mesh per part');
  assert.deepEqual(skin.bones.map((b) => b.name), rig.bones.map((b) => b.name), 'joints in the order the rig lists them');
  const parent = Object.fromEntries(skin.bones.map((b) => [b.name, b.parent]));
  assert.equal(parent.root, null); assert.equal(parent.hips, 'root'); assert.equal(parent.head, 'hips'); assert.equal(parent.upper_leg_l, 'hips');
  for (const b of skin.bones) if (b.parent) assert.ok(skin.bones.findIndex((x) => x.name === b.parent) < skin.bones.findIndex((x) => x.name === b.name), 'parents come first');
  // same mesh as the plain build; parts report themselves as skinned; a part named like a bone is "<part>_mesh" so the bone keeps the name
  assert.equal(s.tris, plain.tris); assert.deepEqual(s.size, plain.size);
  assert.ok(s.parts.every((p) => p.skinned === true));
  assert.deepEqual(s.parts.map((p) => p.name).filter((n) => /head/.test(n)), ['head_mesh']);
  assert.deepEqual(s.parts.map((p) => p.name.replace(/_mesh$/, '')).sort(), figure.parts.map((p) => p.name).sort());
  assert.deepEqual(s.animations, [], 'no joint clips in a skinned file, and none made up');
});

test('inspect: clips baked into the rigged GLB show their name, duration, loop flag and the bones they move', async () => {
  const rig = makeRig(figure, rigSpec(figure));
  const { clips, errors } = readClips({ nod: { duration: 1, tracks: { head: [[0, { z: 0 }], [0.5, { z: 8 }, 'easeInOut'], [1, { z: 0 }]] } }, sway: { duration: 2, loop: false, tracks: { hips: [[0, { y: 0 }], [2, { y: 20 }]], 'hips.pos': [[0, { y: 0 }], [2, { y: 0.01 }]] } } }, rig);
  assert.deepEqual(errors, []);
  const file = path.join(tmp.dir, 'fig.clips.glb');
  await exportGLB(figure, file, { rig, clips: bakeClips(clips, rig) });
  const i = await inspectGLB(file);
  assert.deepEqual(i.animations, ['nod', 'sway']);
  const nod = i.clips.find((c) => c.name === 'nod'), sway = i.clips.find((c) => c.name === 'sway');
  assert.equal(nod.duration, 1); assert.equal(nod.loop, true); assert.deepEqual(nod.targets, ['head.rotation']); assert.equal(nod.channels, 1);
  assert.equal(sway.duration, 2); assert.equal(sway.loop, false); assert.deepEqual(sway.targets.sort(), ['hips.rotation', 'hips.translation']); assert.equal(sway.channels, 2);
  assert.equal(i.skins.length, 1);
});

test('inspect: profileGLB lists width by height, top first; a part filter narrows it', async () => {
  const file = writeAsset(tmp.dir, `export const meta = { name: 'ins_profile', budget: 1000, placeholder: true };
export default ({ box, part }) => [part('base', box(2, 0.5, 2)), part('mast', box(0.2, 1.5, 0.2).at(0, 0.5, 0))];`);
  const { exportGLB: exp } = await import('../src/export.js'), { buildAsset } = await import('../src/build.js');
  const glb = path.join(tmp.dir, 'ins_profile.glb'); await exp(await buildAsset(file, { timeline: false, breakable: false }), glb);
  const rows = (await profileGLB(glb, 4)).split('\n');
  assert.equal(rows.length, 4);
  assert.match(rows[0], /^1\.500\.\.2\.000 {2}x -0\.100\.\.0\.100 {2}z -0\.100\.\.0\.100/);   // the mast only, at the top
  assert.match(rows[3], /x -1\.000\.\.1\.000 {2}z -1\.000\.\.1\.000/);                          // the base, at the bottom
  const mast = (await profileGLB(glb, 4, 'mast')).split('\n');
  assert.ok(mast.every((r) => /x -0\.100\.\.0\.100/.test(r) || /no vertices/.test(r)));
});
