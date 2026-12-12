// Breakable export (src/fracture.js, written into the GLB by src/export.js): pieces and bonds, that the pieces add up to
// the intact volume, the second scene "kiln_pieces", extras.kilnBreak, and the contract's `breakable` block.
// Node only: the cutter is manifold, no browser.
import { test, after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { breakSettings, breakFile, materialOf, MATERIALS } from '../src/fracture.js';
import { buildAsset } from '../src/build.js';
import { tempDir, buildAll, writeAsset } from './helpers.js';

const tmp = tempDir('kiln-break-');
after(tmp.done);
const read = (f) => new NodeIO().registerExtensions(ALL_EXTENSIONS).read(f);
const SOURCE = `
export const meta = { name: 'vase_unit', budget: 40000, placeholder: true };
export const breakable = { material: 'ceramic', pieces: 8, seed: 3 };
export default ({ box, sphere, cyl, part }) => [
  part('vase', cyl(0.3, 0.8, { seg: 24 }), { swatch: 'cream' }),
  part('lid', sphere(0.2).at(0, 0.9, 0), { swatch: 'red', material: 'wood' }),
  part('plinth', box(1, 0.1, 1), { swatch: 'stone', material: 'fixed' }),
];`;
let R, B, doc;
before(async () => { R = await buildAll(tmp.dir, SOURCE, { breakable: true }); B = R.built.breakable; doc = await read(R.glb); });

test('breakable: pieces and bonds are made, every part is cut (a fixed part stays one piece), settings are kept', () => {
  assert.ok(B, R.built.breakError);
  assert.deepEqual(B.settings, { material: 'ceramic', pieces: 8, seed: 3, toughness: 1 });
  assert.equal(B.pieces.length, B.stats.pieces); assert.equal(B.bonds.length, B.stats.bonds);
  assert.ok(B.pieces.length >= 8, `asked for 8, got ${B.pieces.length}`);
  assert.ok(B.bonds.length >= B.pieces.length - 1, 'a connected object has at least a spanning set of cracks');
  const by = (n) => B.pieces.filter((p) => p.part === n);
  assert.ok(by('vase').length >= 2 && by('lid').length >= 2, 'no cuttable part comes through whole');
  assert.equal(by('plinth').length, 1); assert.equal(by('plinth')[0].fixed, true); assert.equal(by('plinth')[0].grounded, true);
  assert.deepEqual([...new Set(by('lid').map((p) => p.material))], ['wood'], 'a part can name its own material');
  assert.deepEqual(Object.keys(B.materials).sort(), ['ceramic', 'fixed', 'wood']);
  assert.deepEqual(B.warnings, []);
  // every bond joins two different pieces that exist, once, with a position in the item's own space
  const seen = new Set();
  for (const b of B.bonds) {
    assert.ok(b.a < b.b && b.a >= 0 && b.b < B.pieces.length, `bond ${b.a}-${b.b}`);
    assert.ok(!seen.has(b.a + '-' + b.b), 'no duplicate crack'); seen.add(b.a + '-' + b.b);
    assert.ok(b.at.every(Number.isFinite) && b.strength > 0);
  }
});

test('breakable: the pieces of each part add up to the intact part (volume within 2%)', () => {
  for (const p of R.built.parts) {
    const sum = B.pieces.filter((q) => q.part === p.name).reduce((s, q) => s + q.volume, 0);
    assert.ok(Math.abs(sum - p.volume) <= p.volume * 0.02, `${p.name}: pieces ${sum.toFixed(5)} vs intact ${p.volume.toFixed(5)}`);
  }
  const total = B.pieces.reduce((s, q) => s + q.volume, 0), intact = R.built.parts.reduce((s, p) => s + p.volume, 0);
  assert.ok(Math.abs(total - intact) <= intact * 0.02, `${total} vs ${intact}`);
  // piece masses follow volume x the material's density
  const q = B.pieces.find((x) => x.part === 'vase');
  assert.ok(Math.abs(q.mass - q.volume * MATERIALS.ceramic.density) <= q.mass * 0.02, `mass ${q.mass} for volume ${q.volume}`);
  // every piece is inside the item's bounds
  const bb = R.built.bounds;
  for (const pc of B.pieces) for (let i = 0; i < 3; i++) { assert.ok(pc.box.min.getComponent(i) >= bb.min.getComponent(i) - 0.01 && pc.box.max.getComponent(i) <= bb.max.getComponent(i) + 0.01, `piece ${pc.i} axis ${i}`); }
});

test('breakable: the GLB keeps the intact model as the default scene and the pieces as a second scene', () => {
  assert.deepEqual(doc.getRoot().listScenes().map((s) => s.getName()), ['vase_unit', 'kiln_pieces']);
  assert.equal(doc.getRoot().getDefaultScene().getName(), 'vase_unit');
  const intact = doc.getRoot().getDefaultScene().listChildren()[0];
  assert.deepEqual(intact.listChildren().filter((n) => n.getMesh()).map((n) => n.getName()).sort(), ['lid', 'plinth', 'vase']);
  const holder = doc.getRoot().listScenes().find((s) => s.getName() === 'kiln_pieces').listChildren()[0];
  assert.equal(holder.getName(), 'kiln_piece_set');
  const pieces = holder.listChildren();
  assert.equal(pieces.length, B.pieces.length);
  assert.deepEqual(pieces.map((n) => n.getName()), B.pieces.map((p) => 'piece_' + p.i));
  const x = pieces[0].getExtras().kilnPiece;
  assert.deepEqual(Object.keys(x), ['i', 'part', 'parts', 'looks', 'frame', 'o', 'material', 'mass', 'com', 'dust', 'fleck']);
  assert.equal(x.part, B.pieces[0].part); assert.equal(x.material, B.pieces[0].material);
  const plinth = pieces.find((n) => n.getExtras().kilnPiece.part === 'plinth').getExtras().kilnPiece;
  assert.equal(plinth.fixed, true); assert.equal(plinth.ground, true);
  // pieces have triangles and a cap marker attribute for the broken faces
  const prim = pieces[0].getMesh().listPrimitives()[0];
  assert.ok(prim.getIndices().getCount() > 0 && prim.getAttribute('_CAP'));
  assert.equal(pieces.reduce((s, n) => s + n.getMesh().listPrimitives().reduce((t, p) => t + p.getIndices().getCount() / 3, 0), 0), B.stats.tris);
  // the intact scene's own numbers are what they would be without breaking
  assert.equal(R.contract.triangles, R.built.parts.reduce((s, p) => s + p.tris, 0));
});

test('breakable: extras.kilnBreak lists every piece and a bond row for every crack', () => {
  const kb = doc.getRoot().listNodes().find((n) => n.getName() === 'vase_unit').getExtras().kilnBreak;
  assert.deepEqual(Object.keys(kb), ['v', 'pieces', 'materials', 'bonds']);
  assert.equal(kb.v, 1); assert.equal(kb.pieces, B.pieces.length); assert.deepEqual(Object.keys(kb.materials).sort(), ['ceramic', 'fixed', 'wood']);
  assert.equal(kb.bonds.length, B.bonds.length);
  // [pieceA, pieceB, x, y, z, area, strength, nx, ny, nz, isJoint]
  for (const row of kb.bonds) { assert.equal(row.length, 11); assert.ok(row[0] < row[1] && row[1] < kb.pieces); assert.ok(row[6] > 0); assert.ok([0, 1].includes(row[10])); }
  assert.deepEqual(kb.bonds.map((r) => [r[0], r[1]]), B.bonds.map((b) => [b.a, b.b]));
});

test('breakable: the contract\'s breakable block, exactly, and the usage snippet that goes with it', () => {
  const c = R.contract.breakable;
  // version 1's fields, unchanged and in order, then contract version 2's (docs/contract.md)
  assert.deepEqual(Object.keys(c), ['material', 'asked', 'pieces', 'cracks', 'triangles', 'runtime', 'materials', 'force', 'nodes', 'pieceList']);
  assert.equal(c.material, 'ceramic'); assert.equal(c.asked, 8); assert.equal(c.pieces, B.pieces.length); assert.equal(c.cracks, B.bonds.length);
  assert.equal(c.triangles, B.stats.tris); assert.equal(c.runtime, 'kiln-break.js'); assert.deepEqual(c.materials, ['ceramic', 'wood', 'fixed']);
  assert.match(c.force, /0\.2 a tap/);
  // version 2: where a game finds the pieces, and each piece's node and material
  assert.deepEqual({ ...c.nodes, note: undefined }, { scene: 'kiln_pieces', holder: 'kiln_piece_set', piece: 'piece_<i>', note: undefined }); assert.match(c.nodes.note, /extras\.kilnPiece/);
  assert.deepEqual(c.pieceList, B.pieces.map((p) => ({ i: p.i, node: 'piece_' + p.i, material: p.material, part: p.part ?? null })));
  // it sits between the plain fields and the states in the key order, and nothing else moved
  const keys = Object.keys(R.contract);
  assert.equal(keys.indexOf('breakable'), keys.indexOf('options') + 1);
  assert.equal(keys.indexOf('contractVersion'), 18, 'the 18 version 1 keys come first');
  assert.deepEqual(keys.slice(18), ['contractVersion', 'asset', 'materials', 'collision', 'provenance', 'licence'], 'then version 2\'s');
  assert.match(R.contract.usage.threejs, /import \{ kilnBreak \} from '\.\/kiln-break\.js'/); assert.match(R.contract.usage.threejs, /kilnBreak\.hit\(vaseUnit/);
  // check() reports the stats too
  assert.deepEqual([R.report.breakable.material, R.report.breakable.pieces, R.report.breakable.bonds], ['ceramic', B.pieces.length, B.bonds.length]);
});

test('breakable: the same seed gives the same pieces; another seed gives another cut; off unless asked', async () => {
  const again = await buildAll(tmp.dir, SOURCE.replace('vase_unit', 'vase_again'), { breakable: true });
  assert.deepEqual(again.built.breakable.pieces.map((p) => +p.volume.toFixed(6)), B.pieces.map((p) => +p.volume.toFixed(6)));
  const other = await buildAll(tmp.dir, SOURCE.replace('vase_unit', 'vase_seed').replace('seed: 3', 'seed: 4'), { breakable: true });
  assert.notDeepEqual(other.built.breakable.pieces.map((p) => +p.volume.toFixed(6)), B.pieces.map((p) => +p.volume.toFixed(6)));
  // an asset without `breakable`, and a build asked not to break, carry no pieces
  const plain = await buildAll(tmp.dir, SOURCE.replace(/export const breakable.*\n/, '').replace('vase_unit', 'vase_plain'), { breakable: true });
  assert.equal(plain.built.breakable, undefined); assert.ok(!('breakable' in plain.contract)); assert.deepEqual(plain.info.parts.length, 3);
  const off = await buildAll(tmp.dir, SOURCE.replace('vase_unit', 'vase_off'));       // breakable: false in the helper
  assert.equal(off.built.breakable, undefined);
  assert.deepEqual((await read(plain.glb)).getRoot().listScenes().map((s) => s.getName()), ['vase_plain']);
});

test('breakable: settings are clamped, a sidecar file overrides the code, materials follow looks', async () => {
  assert.equal(breakSettings({}, '/x/a.kiln.js'), null);
  assert.deepEqual(breakSettings({ breakable: true }, '/x/a.kiln.js'), { material: 'ceramic', pieces: 12, seed: 1, toughness: 1 });
  assert.equal(breakSettings({ breakable: { pieces: 500 } }, '/x/a.kiln.js').pieces, 60); assert.equal(breakSettings({ breakable: { pieces: 0 } }, '/x/a.kiln.js').pieces, 12);
  assert.equal(breakSettings({ breakable: { material: 'fixed' } }, '/x/a.kiln.js').material, 'ceramic', 'a whole item cannot be "fixed"');
  assert.equal(breakSettings({ breakable: { material: 'cheese' } }, '/x/a.kiln.js').material, 'ceramic');
  assert.equal(breakFile('/x/a.kiln.js'), '/x/a.break.json');
  assert.equal(materialOf({ finish: { key: 'glass' } }, 'wood'), 'glass'); assert.equal(materialOf({ swatch: 'iron' }, 'wood'), 'metal');
  assert.equal(materialOf({ swatch: 'grey' }, 'stone'), 'stone'); assert.equal(materialOf({ swatch: 'grey', material: 'soft' }, 'stone'), 'soft');
  // a sidecar beside the asset wins over the code: on:false turns it off, other keys override
  const file = writeAsset(tmp.dir, SOURCE.replace('vase_unit', 'vase_side'), 'vase_side');
  fs.writeFileSync(breakFile(file), JSON.stringify({ on: false }));
  assert.equal((await buildAsset(file, { timeline: false })).breakable, undefined);
  fs.writeFileSync(breakFile(file), JSON.stringify({ pieces: 4, material: 'stone' }));
  const side = (await buildAsset(file, { timeline: false })).breakable;
  assert.deepEqual([side.settings.material, side.settings.pieces], ['stone', 4]);
  fs.rmSync(breakFile(file));
  // an unknown material name on a part is refused when the part is made
  await assert.rejects(buildAll(tmp.dir, `export default ({ box, part }) => [part('a', box(1, 1, 1), { material: 'cheese' })];`), /unknown material "cheese"/);
});
