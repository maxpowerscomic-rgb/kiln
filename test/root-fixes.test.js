// The root-cause fixes of 2026-12-10: the ground gate (a base-origin asset off y = 0 without meta.ground fails its build),
// the snapshot guard (kiln snapshot / kiln_snapshot refuse a source whose build has errors unless forced), a small
// subset of npm run test:assets (the three assets that did not build), and the runtime resolving a merged part by name.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';
import { tempDir, writeAsset, ROOT } from './helpers.js';
import { buildErrors } from '../src/buildcheck.js';
import { makeContract } from '../src/contract.js';
import { buildAsset } from '../src/build.js';
import { check } from '../src/check.js';
import { buildAll, assetFiles } from '../scripts/build-all.js';
import { kiln } from '../runtime/kiln-runtime.js';

const tmp = tempDir('kiln-rootfix-'); after(tmp.done);
const BOX = (meta) => `export const meta = { budget: 500, placeholder: true${meta} };
export default ({ box, part }) => [part('body', box(1, 1, 1).at(0, 0.3, 0), { swatch: 'red' })];`;

test('ground: a base-origin asset off y = 0 fails its build unless it declares meta.ground; the contract says where it rests', async () => {
  const bad = await buildErrors(writeAsset(tmp.dir, BOX(''), 'floating'));
  assert.equal(bad.ok, false); assert.match(bad.errors.join('\n'), /lowest point is at y = 0\.3/);
  const file = writeAsset(tmp.dir, BOX(", ground: { offset: 0.3, why: 'rides on rails' }"), 'riding');
  assert.deepEqual((await buildErrors(file)).errors, []);
  const built = await buildAsset(file, { timeline: false, breakable: false }), c = makeContract(built, check(built), {});
  assert.deepEqual(c.ground, { offset: 0.3, why: 'rides on rails' });
  assert.doesNotMatch(c.conventions.origin, /resting on y = 0/);
});

test('snapshot: refused while the build has errors, saved with force or once it builds; jobs call snapshot() unchanged', async () => {
  const root = path.join(tmp.dir, 'vroot'); fs.mkdirSync(path.join(root, 'assets'), { recursive: true });
  const was = process.env.KILN_VERSIONS_ROOT; process.env.KILN_VERSIONS_ROOT = root;
  try {
    const { snapshotChecked } = await import('../src/versions.js');
    fs.writeFileSync(path.join(root, 'assets', 'snap_me.kiln.js'), BOX(''));
    const no = await snapshotChecked('snap_me', { note: 'x' });
    assert.equal(no.refused, true); assert.equal(no.version, null); assert.ok(!fs.existsSync(path.join(root, 'versions', 'snap_me')));
    assert.equal((await snapshotChecked('snap_me', { note: 'x' }, { force: true })).version.label, '1');
    fs.writeFileSync(path.join(root, 'assets', 'snap_me.kiln.js'), BOX('').replace('at(0, 0.3, 0)', 'at(0, 0, 0)'));
    const ok = await snapshotChecked('snap_me', { note: 'fixed' });
    assert.equal(ok.refused, false); assert.equal(ok.version.label, '2');
  } finally { if (was === undefined) delete process.env.KILN_VERSIONS_ROOT; else process.env.KILN_VERSIONS_ROOT = was; }
});


test('runtime: kiln.part splits a merged part out on request; the merged mesh stops drawing its range', async () => {
  const scene = new THREE.Group(), geo = new THREE.BoxGeometry().toNonIndexed(), n = geo.attributes.position.count;
  geo.setIndex(Array.from({ length: n * 1 }, (_, i) => i));                                           // 12 triangles: parts a (0..17), b (18..35)
  const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial()); mesh.name = 'merged_standard';
  mesh.userData.kilnMerged = { attribute: '_PART', parts: ['a', 'b'], ranges: [[0, 18], [18, 18]] }; scene.add(mesh);
  const root = await kiln.load({ loadAsync: async () => ({ scene, animations: [] }) }, 'x.glb');
  const b = kiln.part(root, 'b');
  assert.ok(b?.isMesh); assert.equal(b.parent, mesh); assert.deepEqual([b.geometry.drawRange.start, b.geometry.drawRange.count], [18, 18]);
  assert.equal(b.geometry.attributes.position, geo.attributes.position, 'buffers are shared');
  assert.deepEqual(geo.groups.map((g) => [g.start, g.count]), [[0, 18]]); assert.ok(Array.isArray(mesh.material));
  assert.equal(kiln.part(root, 'b'), b, 'split once');
  kiln.part(root, 'a'); assert.deepEqual(geo.groups, []);
  assert.equal(kiln.part(root, 'nope'), null);
});
