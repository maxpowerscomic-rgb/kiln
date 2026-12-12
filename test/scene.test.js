// Scene assembly (src/scene.js, src/scenepreview.js): placements by position and by connector, repeat, snapping, the overlap report, the
// merged GLB (one mesh per distinct asset, one node per instance), and the real dungeon room. Temp folders only.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { NodeIO, getBounds } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { PNG } from 'pngjs';
import { validateScene, resolveScene, anchorWorld, sceneJSON, buildScene, loadScene, writeSceneGLB } from '../src/scene.js';
import { loadKit } from '../src/kit.js';
import { quickPreview } from '../src/scenepreview.js';
import { tempDir, writeAsset, ROOT } from './helpers.js';

const tmp = tempDir('kiln-scene-');
after(tmp.done);
const dir = path.join(tmp.dir, 'assets'); fs.mkdirSync(dir);
// a 2 x 1 x 1 "block" with connectors at both ends (facing outward) and one on top; a "post" with a foot connector
fs.writeFileSync(path.join(dir, 'block.kiln.js'), `export const meta = { name: 'block', budget: 200, placeholder: true };
export const options = { tone: { on: 'body', choices: ['stone', 'wood'], default: 'stone' } };
export default ({ box, part, anchor }, o) => [part('body', box(2, 1, 1), { swatch: o.tone }),
  anchor('snap_e', [1, 0, 0], { rot: [0, 90, 0] }), anchor('snap_w', [-1, 0, 0], { rot: [0, -90, 0] }), anchor('snap_n', [0, 0, -0.5], { rot: [0, 180, 0] }), anchor('top', [0, 1, 0], { rot: [-90, 0, 0] })];`);
fs.writeFileSync(path.join(dir, 'post.kiln.js'), `export const meta = { name: 'post', budget: 200, placeholder: true };
export default ({ box, cyl, part, anchor }) => [part('shaft', cyl(0.2, 2, { seg: 8 }), { swatch: 'wood' }), part('cap', box(0.6, 0.2, 0.6).at(0, 2, 0), { swatch: 'iron' }), anchor('foot', [0, 0, 0], { rot: [90, 0, 0] })];`);
fs.writeFileSync(path.join(dir, 'tiled.kiln.js'), `export const meta = { name: 'tiled', budget: 5000, placeholder: true };
export default ({ box, part }) => [part('slab', box(1, 0.2, 1), { surf: 'stone' })];`);
const SC = (placements, rules = {}) => ({ id: 'test_scene', placements, rules });
const res = (placements, rules, kit = null) => resolveScene(SC(placements, rules), { assetsDir: dir, kit });
const get = (r, id) => r.instances.find((i) => i.id === id);
const pose = (r, id) => sceneJSON(r).instances.find((i) => i.id === id);
const near = (a, b, e = 1e-3) => a.every((v, i) => Math.abs(v - b[i]) < e);

test('scene file: placements need an id, an asset and either at or attach; mistakes are named', () => {
  const ok = SC([{ id: 'a', asset: 'block', at: [0, 0, 0] }, { id: 'b', asset: 'block', attach: { to: 'a', anchor: 'snap_e', mine: 'snap_w' } }]);
  assert.deepEqual(validateScene(ok), []);
  const bad = (pl, re) => assert.ok(validateScene(SC(pl)).some((p) => re.test(p)), `${re}: ${validateScene(SC(pl))}`);
  bad([{ id: 'a', asset: 'block' }], /either at or attach/); bad([{ id: 'a', asset: 'block', at: [0, 0, 0], attach: { to: 'x', anchor: 'a', mine: 'b' } }], /either at or attach/);
  bad([{ id: 'a', asset: 'block', at: [0, 0] }], /at is \[x, y, z\]/); bad([{ id: 'a', at: [0, 0, 0] }], /asset is an asset id/);
  bad([{ id: 'a', asset: 'block', at: [0, 0, 0] }, { id: 'a', asset: 'block', at: [1, 0, 0] }], /used twice/);
  bad([{ id: 'a', asset: 'block', attach: { to: 'x', anchor: 'a' } }], /attach is \{ to, anchor, mine \}/);
  bad([{ id: 'a', asset: 'block', rot: 10, attach: { to: 'x', anchor: 'a', mine: 'b' } }], /takes no rot/);
  bad([{ id: 'a', asset: 'block', at: [0, 0, 0], repeat: { count: 0, step: [1, 0, 0] } }], /repeat is/); bad([{ id: 'A b', asset: 'block', at: [0, 0, 0] }], /id must be/);
  assert.ok(validateScene({ id: 'x', placements: [] }).length); assert.ok(validateScene(null).length);
});

test('placing by position: at moves, rot turns about Y in degrees, bounds follow, instances carry their contract reference and triangles', async () => {
  const r = await res([{ id: 'a', asset: 'block', at: [1, 0, 2] }, { id: 'b', asset: 'block', at: [0, 0, 0], rot: 90 }]);
  assert.deepEqual([pose(r, 'a').position, pose(r, 'a').rotY, pose(r, 'b').rotY], [[1, 0, 2], 0, 90]);
  assert.deepEqual(pose(r, 'a').bounds, { min: [0, 0, 1.5], max: [2, 1, 2.5] });
  assert.ok(near(pose(r, 'b').bounds.min, [-0.5, 0, -1]) && near(pose(r, 'b').bounds.max, [0.5, 1, 1]), 'a 2 x 1 block turned a quarter turn is 1 x 2');
  assert.equal(get(r, 'a').contract, 'block.contract.json'); assert.equal(get(r, 'a').triangles, 12);
  assert.deepEqual(r.totals, { instances: 2, assets: 1, triangles: 24 });
  assert.deepEqual(r.bounds, { min: [-0.5, 0, -1], max: [2, 1, 2.5] }, 'the scene bounds are the union of the instances');
  await assert.rejects(res([{ id: 'a', asset: 'nothere', at: [0, 0, 0] }]), /asset "nothere" is not in/);
});

test('attach: the two connectors coincide and face opposite ways (to 1 mm), whatever the other piece\'s turn', async () => {
  const r = await res([
    { id: 'a', asset: 'block', at: [3, 0.5, -2], rot: 30 },
    { id: 'b', asset: 'block', attach: { to: 'a', anchor: 'snap_e', mine: 'snap_w' } },
    { id: 'c', asset: 'block', attach: { to: 'b', anchor: 'snap_e', mine: 'snap_n' } },          // a different connector of mine: it turns a quarter
    { id: 'd', asset: 'post', attach: { to: 'a', anchor: 'top', mine: 'foot' } },                  // up and down connectors
  ]);
  for (const [a, an, b, bn] of [['a', 'snap_e', 'b', 'snap_w'], ['b', 'snap_e', 'c', 'snap_n'], ['a', 'top', 'd', 'foot']]) {
    const A = anchorWorld(get(r, a), an), B = anchorWorld(get(r, b), bn);
    assert.ok(near(A.position, B.position, 1e-3), `${a}.${an} meets ${b}.${bn}: ${A.position} vs ${B.position}`);
    assert.ok(near(A.facing, B.facing.map((v) => -v), 1e-3), `facing opposite: ${A.facing} vs ${B.facing}`);
  }
  // the second block continues the first end to end (same turn), the third is turned a quarter
  assert.equal(pose(r, 'b').rotY, 30); assert.ok(Math.abs(Math.abs(pose(r, 'c').rotY - 30)) > 80);
  // the post stands on top of the block, upright
  assert.ok(near(pose(r, 'd').position, anchorWorld(get(r, 'a'), 'top').position, 1e-3)); assert.ok(near(pose(r, 'd').bounds.min.slice(1, 2), [1.5], 1e-3));
  await assert.rejects(res([{ id: 'a', asset: 'block', at: [0, 0, 0] }, { id: 'b', asset: 'block', attach: { to: 'a', anchor: 'snap_zz', mine: 'snap_w' } }]), /block has no anchor "snap_zz"/);
  await assert.rejects(res([{ id: 'b', asset: 'block', attach: { to: 'a', anchor: 'snap_e', mine: 'snap_w' } }]), /attach.to "a" is not an earlier placement/);
  await assert.rejects(res([{ id: 'a', asset: 'block', at: [0, 0, 0] }, { id: 'b', asset: 'block', attach: { to: 'a', anchor: 'snap_e', mine: 'nope' } }]), /block has no anchor "nope"/);
});

test('repeat and snap: copies step in the world and are named id_0, id_1, ...; snap rounds x and z to the grid (not y)', async () => {
  const r = await res([{ id: 'row', asset: 'block', at: [0, 0, 0], repeat: { count: 4, step: [2, 0, 0.5] } }, { id: 'loose', asset: 'post', at: [1.37, 0.2, -2.6] }], { snap: true }, { grid: 2 });
  assert.deepEqual(r.instances.map((i) => i.id), ['row_0', 'row_1', 'row_2', 'row_3', 'loose']);
  assert.deepEqual([0, 1, 2, 3].map((k) => pose(r, 'row_' + k).position), [[0, 0, 0], [2, 0, 0.5], [4, 0, 1], [6, 0, 1.5]]);
  assert.deepEqual(pose(r, 'loose').position, [1, 0.2, -3], 'x and z snapped to half the 2 m grid, y kept');
  const free = await res([{ id: 'loose', asset: 'post', at: [1.37, 0.2, -2.6] }], {});
  assert.deepEqual(pose(free, 'loose').position, [1.37, 0.2, -2.6]);
  const step = await res([{ id: 'loose', asset: 'post', at: [1.37, 0.2, -2.6] }], { snap: 0.5 });
  assert.deepEqual(pose(step, 'loose').position, [1.5, 0.2, -2.5]);
  // an attach after a repeat can name a copy
  const r2 = await res([{ id: 'row', asset: 'block', at: [0, 0, 0], repeat: { count: 2, step: [2, 0, 0] } }, { id: 'end', asset: 'block', attach: { to: 'row_1', anchor: 'snap_e', mine: 'snap_w' } }]);
  assert.deepEqual(pose(r2, 'end').position, [4, 0, 0]);
});

test('overlap report: bounds that intersect by more than the tolerance are listed; touching pieces are not', async () => {
  const touching = await res([{ id: 'a', asset: 'block', at: [0, 0, 0] }, { id: 'b', asset: 'block', at: [2, 0, 0] }, { id: 'c', asset: 'block', at: [4.04, 0, 0] }], { noOverlap: true });
  assert.deepEqual(touching.warnings, []);
  const over = await res([{ id: 'a', asset: 'block', at: [0, 0, 0] }, { id: 'b', asset: 'block', at: [1.5, 0, 0.2] }], { noOverlap: true });
  assert.deepEqual(over.warnings, [{ a: 'a', b: 'b', overlap_m: [0.5, 1, 0.8] }]);
  assert.deepEqual((await res([{ id: 'a', asset: 'block', at: [0, 0, 0] }, { id: 'b', asset: 'block', at: [1.96, 0, 0] }], { noOverlap: { tolerance: 0.1 } })).warnings, [], 'inside the tolerance');
  assert.equal((await res([{ id: 'a', asset: 'block', at: [0, 0, 0] }, { id: 'b', asset: 'block', at: [1.5, 0, 0] }], {})).warnings.length, 0, 'the rule is opt-in');
});

test('merged GLB: one mesh per distinct asset (and options), one node per instance, the union of the instances\' bounds, a baked asset refused', async () => {
  const r = await res([{ id: 'row', asset: 'block', at: [0, 0, 0], repeat: { count: 3, step: [2, 0, 0] } }, { id: 'wooden', asset: 'block', at: [0, 0, 3], options: { tone: 'wood' } },
    { id: 'p1', asset: 'post', at: [-2, 0, 0], rot: 45 }, { id: 'p2', asset: 'post', at: [7, 0, 4] }]);
  const out = path.join(tmp.dir, 'out1'), f = await writeSceneGLB(r, path.join(out, 'room.glb'));
  const doc = await new NodeIO().registerExtensions(ALL_EXTENSIONS).read(f), root = doc.getRoot();
  assert.equal(root.listMeshes().length, 3, 'block, wooden block, post: one mesh each');
  assert.equal(root.listNodes().filter((n) => n.getMesh()).length, 6, 'one node per instance'); assert.equal(root.listNodes().length, 7, 'plus the scene node');
  assert.equal(root.listScenes().length, 1); assert.equal(root.listBuffers().length, 1);
  const meshOf = (id) => root.listNodes().find((n) => n.getName() === id).getMesh();
  assert.equal(meshOf('row_0'), meshOf('row_2')); assert.equal(meshOf('p1'), meshOf('p2')); assert.notEqual(meshOf('row_0'), meshOf('wooden'));
  const b = getBounds(root.listScenes()[0]), want = r.bounds;
  assert.ok(near(b.min, want.min, 1e-3) && near(b.max, want.max, 1e-3), `${b.min} ${b.max} vs ${want.min} ${want.max}`);
  const n = root.listNodes().find((x) => x.getName() === 'wooden'); assert.deepEqual([n.getExtras().kilnAsset, n.getExtras().kilnOptions], ['block', { tone: 'wood' }]);
  assert.equal(root.listMaterials().length <= 3, true); assert.equal(root.listTextures().length, 1, 'the palette atlas is shared, not copied per asset');
  // a part with a pivot (a hinged door) keeps its place: the merged mesh has every part of the asset as a primitive
  assert.equal(meshOf('p1').listPrimitives().length, 2);
  const baked = await res([{ id: 't', asset: 'tiled', at: [0, 0, 0] }]);
  await assert.rejects(writeSceneGLB(baked, path.join(out, 'baked.glb')), /tiled needs a texture bake \(a browser\)/);
});

test('kiln scene build: writes the resolved JSON (instances, transforms, contract references, totals, bounds) and, with glb, the GLB', async () => {
  const out = path.join(tmp.dir, 'out2'), scene = SC([{ id: 'a', asset: 'block', at: [0, 0, 0] }, { id: 'b', asset: 'post', at: [3, 0, 0] }]);
  const { files, res: r } = await buildScene(scene, { out, glb: true, assetsDir: dir });
  const j = JSON.parse(fs.readFileSync(files.json, 'utf8'));
  assert.deepEqual(Object.keys(j), ['kiln', 'type', 'id', 'kit', 'totals', 'bounds', 'warnings', 'instances']);
  assert.deepEqual(Object.keys(j.instances[0]), ['id', 'asset', 'contract', 'position', 'rotY', 'matrix', 'bounds', 'triangles', 'options', 'state']);
  assert.equal(j.instances[1].contract, 'post.contract.json'); assert.equal(j.instances[0].matrix.length, 16); assert.equal(j.totals.instances, 2);
  assert.ok(fs.existsSync(files.glb)); assert.equal(r.totals.triangles, j.totals.triangles);
  await assert.rejects(buildScene(scene, { glb: false, assetsDir: dir }), /say where to write/);
});

test('the dungeon room: resolves with no overlap warnings, every attach closes to 1 mm, and the loop of walls comes back to where it started', async () => {
  const scene = loadScene('dungeon_room'), kit = loadKit('dungeon'), r = await resolveScene(scene, { kit });
  assert.deepEqual(r.warnings, [], JSON.stringify(r.warnings));
  assert.deepEqual(r.totals.instances, 9 + 4 + 8 + 2 + 2 + 0 + 0); assert.equal(r.totals.assets, 6);
  for (const pl of scene.placements.filter((p) => p.attach)) {
    const inst = get(r, pl.id), to = get(r, pl.attach.to), A = anchorWorld(to, pl.attach.anchor), B = anchorWorld(inst, pl.attach.mine);
    assert.ok(near(A.position, B.position, 1e-3), `${pl.id}: ${A.position} vs ${B.position}`); assert.ok(near(A.facing, B.facing.map((v) => -v), 1e-3), `${pl.id} faces opposite`);
  }
  const A = anchorWorld(get(r, 'wall_w2'), 'snap_e'), B = anchorWorld(get(r, 'corner_nw'), 'snap_s');
  assert.ok(near(A.position, B.position, 1e-3) && near(A.facing, B.facing.map((v) => -v), 1e-3), 'the ring of walls closes');
  assert.deepEqual(r.bounds, { min: [-3.25, 0, -3.25], max: [3.25, 3.2, 3.25] });
  assert.ok(r.totals.triangles < 6000);
  // inside faces look into the room: every wall's +Z (its inside) points at the room's centre
  for (const id of ['wall_n', 'door_n', 'wall_e1', 'wall_s1', 'wall_w1']) { const inst = get(r, id), p = pose(r, id).position, face = anchorWorld(inst, 'snap_s').facing, to = [-p[0], -p[2]]; assert.ok(face[0] * to[0] + face[2] * to[1] > 0, `${id} faces the room`); }
  // the torches hang on the walls' inner faces, 1.8 m above the floor tiles' top
  const t = pose(r, 'torch_n'); assert.ok(Math.abs(t.position[1] - 1.7) < 1e-3 && t.position[2] > -3 + 0.2);
});

test('the dungeon room: the merged GLB and the quick picture (software renderer, one PNG under 400 KB)', async () => {
  const out = path.join(tmp.dir, 'room'), { files } = await buildScene(loadScene('dungeon_room'), { out, glb: true, kit: loadKit('dungeon') });
  const doc = await new NodeIO().registerExtensions(ALL_EXTENSIONS).read(files.glb), root = doc.getRoot(), inst = root.listNodes().filter((n) => n.getMesh());
  assert.equal(inst.length, 25); assert.equal(root.listMeshes().length, 10, 'six assets, four with an options variant in the room');
  const png = await quickPreview(files.glb, path.join(out, 'room.quick.png')), bytes = fs.readFileSync(png), img = PNG.sync.read(bytes);
  assert.ok(bytes.length < 400 * 1024, `${bytes.length} bytes`); assert.ok(img.width >= 1200 && img.height >= 300);
  let coloured = 0; for (let i = 0; i < img.data.length; i += 4) if (Math.abs(img.data[i] - 34) > 20 || Math.abs(img.data[i + 2] - 42) > 20) coloured++;
  assert.ok(coloured > img.width * img.height * 0.2, 'the picture is not empty');
});
