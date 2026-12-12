// Palette UVs and material assignment (src/palette.js, src/build.js, src/export.js). A plain part's UVs sit inside its
// swatch's cell of the shared atlas; grad and paint move them as documented; plain parts share one material, and a
// part with a detail pattern or a non-standard finish gets its own. Built from strings, checked in the GLB too.
import { test, after, before } from 'node:test';
import assert from 'node:assert/strict';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { COLS, ROWS, CELL, INSET, INDEX, SWATCHES, swatchUV, swatchColor, atlasPixels } from '../src/palette.js';
import { resolveFinish, FINISHES } from '../src/finishes.js';
import { tempDir, buildAll, build } from './helpers.js';

const tmp = tempDir('kiln-palette-');
after(tmp.done);

/** u and v extents of a built part's UVs. */
const uvRange = (p) => { const a = p.geometry.attributes.uv; let u0 = 9, u1 = -9, v0 = 9, v1 = -9; for (let i = 0; i < a.count; i++) { u0 = Math.min(u0, a.getX(i)); u1 = Math.max(u1, a.getX(i)); v0 = Math.min(v0, a.getY(i)); v1 = Math.max(v1, a.getY(i)); } return { u0, u1, v0, v1 }; };
/** The atlas cell of a swatch as [u0, v0, u1, v1]. */
const cell = (name) => { const i = INDEX[name], c = i % COLS, r = Math.floor(i / COLS); return [c / COLS, r / ROWS, (c + 1) / COLS, (r + 1) / ROWS]; };
const inCell = (r, name) => { const [u0, v0, u1, v1] = cell(name); return r.u0 >= u0 && r.u1 <= u1 && r.v0 >= v0 && r.v1 <= v1; };

let R;                                     // the asset every test reads
before(async () => {
  R = await buildAll(tmp.dir, `
export const meta = { name: 'pal_asset', budget: 5000, placeholder: true };
export default ({ box, cyl, part }) => [
  part('red_a', box(1, 1, 1), { swatch: 'red' }),
  part('red_b', box(1, 1, 1).at(2, 0, 0), { swatch: 'red' }),
  part('wood_flat', box(1, 1, 1).at(4, 0, 0), { swatch: 'wood', grad: 'flat' }),
  part('wood_range', box(1, 1, 1).at(6, 0, 0), { swatch: 'wood', grad: [0.2, 0.8] }),
  part('banded', box(1, 1, 1).at(8, 0, 0), { swatch: 'blue', paint: [{ swatch: 'red', band: [0.5, 1] }] }),
  part('grained', cyl(0.5, 1).at(10, 0, 0), { swatch: 'wood', detail: 'woodgrain' }),
  part('shiny', box(1, 1, 1).at(12, 0, 0), { swatch: 'red', finish: 'metal' }),
  part('custom', box(1, 1, 1).at(14, 0, 0), { swatch: 'red', finish: { metallic: 0.5, roughness: 0.2 } }),
  part('asset_lo', box(1, 1, 1).at(16, 0, 0), { swatch: 'red', grad: 'asset' }),
  part('asset_hi', box(1, 1, 1).at(16, 1, 0), { swatch: 'red', grad: 'asset' }),
  part('tops', box(1, 1, 1).at(18, 0, 0), { swatch: 'green', paint: [{ swatch: 'yellow', where: (f) => f.ny > 0.9 }] }),
];`);
});
const part = (n) => R.built.parts.find((p) => p.name === n);

test('palette: the atlas is an 8 x 8 grid of 64 px gradients and swatchUV lands inside a cell, off its edges', () => {
  assert.deepEqual([COLS, ROWS, CELL], [8, 8, 64]);
  assert.ok(SWATCHES.length <= COLS * ROWS);
  const [u0, v0, u1, v1] = cell('red');
  for (const t of [0, 0.5, 1]) for (const u of [0, 0.5, 1]) {
    const [x, y] = swatchUV('red', t, u);
    assert.ok(x > u0 && x < u1 && y > v0 && y < v1, `uv ${x},${y} inside the red cell`);
    assert.ok(x >= u0 + INSET / COLS - 1e-9 && y >= v0 + INSET / ROWS - 1e-9, 'kept off the cell edge');
  }
  assert.deepEqual(swatchUV('red', 0, 0.5), [(INDEX.red % COLS + 0.5) / COLS, (Math.floor(INDEX.red / COLS) + INSET) / ROWS]);   // middle of the column, light end
  assert.ok(swatchUV('red', 0)[1] < swatchUV('red', 1)[1], 't = 1 is lower in the cell (the dark end)');
  assert.deepEqual(swatchUV('red', -5), swatchUV('red', 0)); assert.deepEqual(swatchUV('red', 9), swatchUV('red', 1));   // t is clamped
  assert.throws(() => swatchUV('not_a_swatch', 0), /Unknown swatch "not_a_swatch"/);
  // the picture agrees with the UV: sampling the atlas where swatchUV points gives the swatch's own colours, light above dark
  const { W, H, px } = atlasPixels(), at = ([u, v]) => { const x = Math.floor(u * W), y = Math.floor(v * H), o = (y * W + x) * 4; return [px[o], px[o + 1], px[o + 2]]; };
  const top = at(swatchUV('red', 0)), bottom = at(swatchUV('red', 1)), want = swatchColor('red', 0), wantEnd = swatchColor('red', 1);
  assert.ok(top.every((v, i) => Math.abs(v - want[i]) < 14), `top ${top} vs ${want}`);
  assert.ok(bottom.every((v, i) => Math.abs(v - wantEnd[i]) < 14), `bottom ${bottom} vs ${wantEnd}`);
  assert.ok(top[0] + top[1] + top[2] > bottom[0] + bottom[1] + bottom[2], 'light at the top');
  assert.throws(() => swatchColor('nope', 0), /Unknown swatch/);
});

test('palette: a plain part\'s UVs all land inside its swatch\'s cell', () => {
  for (const [n, sw] of [['red_a', 'red'], ['red_b', 'red'], ['wood_flat', 'wood'], ['wood_range', 'wood'], ['asset_lo', 'red'], ['asset_hi', 'red'], ['shiny', 'red'], ['custom', 'red']]) {
    const r = uvRange(part(n));
    assert.ok(inCell(r, sw), `${n} uv ${JSON.stringify(r)} is not inside the ${sw} cell ${cell(sw)}`);
  }
  // the whole part range, light end to dark end, is used by the default gradient
  const r = uvRange(part('red_a')), [, v0, , v1] = cell('red');
  assert.ok(Math.abs(r.v0 - (v0 + (INSET * (v1 - v0)))) < 1e-4, 'top of the part is at the light end');
  assert.ok(r.v1 > v0 + 0.85 * (v1 - v0), 'the underside reaches the dark end');
  assert.ok(Math.abs(r.u1 - r.u0) < 1e-6, 'u is one column of the cell (the gradient is vertical)');
  // two parts with the same swatch and shape get the same UVs
  assert.deepEqual(uvRange(part('red_a')), uvRange(part('red_b')));
});

test('palette: grad variants (flat, [from, to], asset) move the UVs along the cell', () => {
  const plain = uvRange(part('red_a')), flat = uvRange(part('wood_flat')), range = uvRange(part('wood_range'));
  const [, wv0, , wv1] = cell('wood'), h = wv1 - wv0;
  // flat: every face of the top and sides sits at the middle of the cell; only the underside darkens
  assert.ok(Math.abs(flat.v0 - (wv0 + (INSET + 0.5 * (1 - 2 * INSET)) * h)) < 1e-4, `flat top at the middle (${flat.v0})`);
  assert.ok(flat.v1 - flat.v0 < plain.v1 - plain.v0, 'flat uses a narrower band than the default gradient');
  // [0.2, 0.8]: the light end starts a fifth of the way down and the dark end stops short of the cell bottom
  assert.ok(Math.abs(range.v0 - (wv0 + (INSET + 0.2 * (1 - 2 * INSET)) * h)) < 1e-4, `range starts 20% down (${range.v0})`);
  assert.ok(range.v1 < wv0 + (1 - INSET) * h - 1e-4, 'and stops before the dark end');
  assert.ok(range.v0 - wv0 > INSET * h + 0.1 * h, 'a range starting later than 0 begins lower than the default gradient');
  // asset: the gradient runs over the whole asset's height, so the upper part starts at the light end and the lower one half way down
  const lo = uvRange(part('asset_lo')), hi = uvRange(part('asset_hi')), [, rv0, , rv1] = cell('red'), rh = rv1 - rv0;
  assert.ok(Math.abs(hi.v0 - (rv0 + INSET * rh)) < 1e-4, `the upper part's top is the light end (${hi.v0})`);
  assert.ok(lo.v0 > hi.v0 + 0.2 * rh, `the lower part's top is further down (${lo.v0} vs ${hi.v0})`);
});

test('palette: paint bands cut the part exactly at the band edge and colour each side from its own cell', () => {
  const p = part('banded');
  assert.ok(p.tris > 12, `the band edge adds triangles (${p.tris})`);
  const pos = p.geometry.attributes.position, uv = p.geometry.attributes.uv, idx = p.geometry.index, red = cell('red'), blue = cell('blue');
  const inside = (u, v, c) => u >= c[0] && u <= c[2] && v >= c[1] && v <= c[3];
  let above = 0, below = 0;
  for (let t = 0; t < idx.count; t += 3) {
    const ys = [0, 1, 2].map((k) => pos.getY(idx.getX(t + k))), cy = (ys[0] + ys[1] + ys[2]) / 3, c = [0, 1, 2].map((k) => [uv.getX(idx.getX(t + k)), uv.getY(idx.getX(t + k))]);
    const want = cy >= 0.5 ? red : blue;
    assert.ok(c.every(([u, v]) => inside(u, v, want)), `triangle at height ${cy.toFixed(2)} should use the ${cy >= 0.5 ? 'red' : 'blue'} cell`);
    assert.ok(Math.max(...ys) <= 0.5 + 1e-6 || Math.min(...ys) >= 0.5 - 1e-6, 'no triangle crosses the band edge');
    cy >= 0.5 ? above++ : below++;
  }
  assert.ok(above > 0 && below > 0);
  // paint where: whole triangles by direction; the top faces take the yellow cell, the rest stay green
  const tops = part('tops'), tp = tops.geometry.attributes.position, tu = tops.geometry.attributes.uv, ti = tops.geometry.index, yellow = cell('yellow'), green = cell('green');
  let y = 0, g = 0;
  for (let t = 0; t < ti.count; t += 3) {
    const i = ti.getX(t), top = [0, 1, 2].every((k) => Math.abs(tp.getY(ti.getX(t + k)) - 1) < 1e-6);
    const u = tu.getX(i), v = tu.getY(i);
    if (top) { assert.ok(inside(u, v, yellow)); y++; } else { assert.ok(inside(u, v, green)); g++; }
  }
  assert.equal(y, 2); assert.equal(g, 10);
});

test('palette: plain parts share one material; a detail or a non-standard finish gets its own', async () => {
  const doc = await new NodeIO().registerExtensions(ALL_EXTENSIONS).read(R.glb);
  const matOf = Object.fromEntries(doc.getRoot().listNodes().filter((n) => n.getMesh()).map((n) => [n.getName(), n.getMesh().listPrimitives()[0].getMaterial().getName()]));
  const plain = ['red_a', 'red_b', 'wood_flat', 'wood_range', 'banded', 'asset_lo', 'asset_hi', 'tops'];
  assert.equal(new Set(plain.map((n) => matOf[n])).size, 1, 'swatches differ by UV, not by material');
  assert.equal(matOf.red_a, 'kiln_standard');
  assert.equal(matOf.grained, 'kiln_standard.wood.woodgrain');
  assert.equal(matOf.shiny, 'kiln_metal');
  assert.match(matOf.custom, /^kiln_custom_/);
  assert.equal(new Set(Object.values(matOf)).size, 4);
  assert.equal(doc.getRoot().listMaterials().length, 4);
  assert.equal(R.info.materials.length, 4);
  // the shared material samples the one atlas, the finish sets how it reacts to light
  const std = doc.getRoot().listMaterials().find((m) => m.getName() === 'kiln_standard'), metal = doc.getRoot().listMaterials().find((m) => m.getName() === 'kiln_metal');
  assert.equal(std.getBaseColorTexture().getName(), 'kiln_palette');
  assert.equal(metal.getBaseColorTexture().getName(), 'kiln_palette');
  assert.equal(metal.getMetallicFactor(), 1); assert.equal(std.getMetallicFactor(), 0);
  assert.equal(R.contract.parts.find((p) => p.name === 'shiny').finish, 'metal');
  assert.equal(R.contract.parts.find((p) => p.name === 'red_a').finish, 'standard');
  // the detail part has its own texture and tiles across it: u runs past 1 where the atlas parts stay in one cell
  const grain = uvRange(part('grained'));
  assert.ok(grain.u1 > 1, `detail u repeats (${grain.u1})`);
  const gt = doc.getRoot().listMaterials().find((m) => m.getName() === 'kiln_standard.wood.woodgrain').getBaseColorTexture();
  assert.equal(gt.getName(), 'kiln_wood.woodgrain');
});

test('palette: a build of only plain parts has exactly one material, however many swatches it uses', async () => {
  const { info } = await buildAll(tmp.dir, `
export const meta = { name: 'pal_plain', budget: 5000, placeholder: true };
export default ({ box, part }) => ['red', 'blue', 'wood', 'iron', 'leaf', 'gold'].map((s, i) => part('p_' + s, box(1, 1, 1).at(i * 1.5, 0, 0), { swatch: s }));`);
  assert.equal(info.materials.length, 1);
});

test('palette: mistakes are loud (unknown swatch or finish, detail with paint)', async () => {
  await assert.rejects(build(tmp.dir, `export default ({ box, part }) => [part('x', box(1, 1, 1), { swatch: 'no_such_colour' })];`), /Unknown swatch "no_such_colour"/);
  await assert.rejects(build(tmp.dir, `export default ({ box, part }) => [part('x', box(1, 1, 1), { finish: 'no_such_finish' })];`), /Unknown finish "no_such_finish"/);
  await assert.rejects(build(tmp.dir, `export default ({ box, part }) => [part('x', box(1, 1, 1), { detail: 'stone', paint: [{ swatch: 'red', band: [0, 1] }] })];`), /detail and paint cannot be combined/);
  assert.equal(resolveFinish(null).key, 'standard');
  assert.equal(resolveFinish('chrome').metallic, FINISHES.chrome.metallic);
  assert.throws(() => resolveFinish('nope'), /Unknown finish/);
});
