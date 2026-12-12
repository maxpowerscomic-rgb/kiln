// Surface tiling and decal atlases (surface/bake.js, surface/decals.js; the engine is Node only, no browser or GPU).
// A tiny recipe is baked at the smallest sizes: its edges must meet with no seam (the wrap from the last row or
// column back to the first is no bigger than the steps inside the tile), the same seed gives the same pixels,
// and smaller sizes taken from it still tile. A small decal sheet is built into a temp folder: its named rects
// sit inside the atlas, do not overlap, and match the pixels in the PNG. Nothing is written to out/.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { PNG } from 'pngjs';
import { loadRecipe, bakeVariant, resize, toBytes, MAPS, CHANNELS } from '../surface/bake.js';
import { buildDecals } from '../surface/decals.js';
import { tempDir } from './helpers.js';

const tmp = tempDir('kiln-surf-');
after(tmp.done);
const surfDir = path.join(tmp.dir, 'surfaces');
fs.mkdirSync(surfDir, { recursive: true });

const RECIPE = `
export const meta = { name: 'tiny_ground', tile: 2, sizes: [32, 16], variants: 2, seed: 7, bump: 1.2 };
export const palette = { light: '#e8c99a', base: '#c49a6a', dark: '#7a5a3a', shadow: '#5a4a5a' };
export default ({ noise, cells, ripples, ramp }) => {
  const soft = noise({ scale: 2, octaves: 2 }).norm().cache();
  const rip = ripples({ count: 3 }).cache();
  const cell = cells({ scale: 3 }).cache();
  return { layers: [
    { name: 'ground', color: ramp(soft, ['dark', 'base', 'light']), height: soft.mul(0.01), rough: 0.8 },
    { name: 'ripples', mask: rip.threshold(0.6, 0.9), color: 'light', height: 0.004 },
    { name: 'pebbles', mask: cell.threshold(0.2, 0.6).mul(0.5), color: 'shadow', height: -0.003 },
  ], shade: { cavity: 'shadow', crest: 'light', amount: 0.3 } };
};`;
const recipeFile = path.join(surfDir, 'tiny_ground.surface.kiln.js');
fs.writeFileSync(recipeFile, RECIPE);

/** Mean absolute step between neighbouring columns (or rows), over c channels. wrapStep: the step across the tile edge. */
function steps(a, N, c, axis) {
  let inner = 0, wrap = 0, nInner = 0, nWrap = 0;
  for (let i = 0; i < N; i++) for (let ch = 0; ch < c; ch++) {
    const get = (k) => (axis === 'x' ? a[(i * N + k) * c + ch] : a[(k * N + i) * c + ch]);
    for (let k = 0; k < N - 1; k++) { inner += Math.abs(get(k + 1) - get(k)); nInner++; }
    wrap += Math.abs(get(0) - get(N - 1)); nWrap++;
  }
  return { inner: inner / nInner, wrap: wrap / nWrap };
}
const seamless = (name, a, N, c, label) => {
  for (const axis of ['x', 'y']) {
    const s = steps(a, N, c, axis);
    // the step across the edge is an ordinary step: left edge meets right edge, top meets bottom
    assert.ok(s.wrap <= s.inner * 2 + 0.01, `${label} ${name} seam on ${axis}: wrap step ${s.wrap.toFixed(4)} vs inner ${s.inner.toFixed(4)}`);
  }
};

test('surface: a recipe loads with its meta, palette and sizes sorted large to small; mistakes are loud', async () => {
  const r = await loadRecipe(recipeFile);
  assert.equal(r.meta.name, 'tiny_ground'); assert.deepEqual(r.meta.sizes, [32, 16]); assert.equal(r.meta.variants, 2); assert.equal(r.meta.tile, 2);
  assert.equal(r.meta.bump, 1.2); assert.equal(r.meta.roughness, 0.8, 'defaults fill in what the recipe leaves out'); assert.equal(r.meta.rotate, true);
  assert.equal(r.palette.base, '#c49a6a');
  const bad = (src, name) => { const f = path.join(surfDir, name + '.surface.kiln.js'); fs.writeFileSync(f, src); return f; };
  await assert.rejects(loadRecipe(bad(`export const meta = { sizes: [100] };\nexport default () => ({ layers: [] });`, 'bad_size')), /powers of two/);
  await assert.rejects(loadRecipe(bad(`export const meta = {};`, 'no_default')), /needs {2}export default/);
  const empty = await loadRecipe(bad(`export const meta = { sizes: [16] };\nexport default () => ({ layers: [] });`, 'no_layers'));
  assert.throws(() => bakeVariant(empty, 0, 16), /at least one layer/);
  const none = await loadRecipe(bad(`export const meta = { sizes: [16] };\nexport default () => ({ layers: [{ name: 'idle' }] });`, 'idle_layer'));
  assert.throws(() => bakeVariant(none, 0, 16), /sets none of color, height, rough/);
  const mode = await loadRecipe(bad(`export const meta = { sizes: [16] };\nexport default () => ({ layers: [{ color: '#ffffff', mode: 'sideways' }] });`, 'bad_mode'));
  assert.throws(() => bakeVariant(mode, 0, 16), /mode is add, max, min or set/);
});

test('surface: every map tiles with no seam (left edge meets right, top meets bottom)', async () => {
  const r = await loadRecipe(recipeFile), N = 32;
  for (const v of [0, 1]) {
    const m = bakeVariant(r, v, N);
    assert.equal(m.N, N);
    assert.equal(m.color.length, N * N * 3); assert.equal(m.height.length, N * N); assert.equal(m.normal.length, N * N * 3);
    for (const [name, c] of [['color', 3], ['normal', 3], ['roughness', 1], ['height', 1], ['ao', 1]]) seamless(name, m[name], N, c, `variant ${v}`);
    // a seam would show as the wrap step standing far above the rest: put a number on colour and height
    for (const [name, c] of [['color', 3], ['height', 1]]) for (const axis of ['x', 'y']) { const s = steps(m[name], N, c, axis); assert.ok(s.inner > 0, `${name} is not flat`); }
    // values are in range: colours and roughness 0..1, normals unit length facing out (z up)
    assert.ok(m.color.every((x) => x >= 0 && x <= 1) && m.roughness.every((x) => x >= 0 && x <= 1) && m.ao.every((x) => x >= 0 && x <= 1));
    for (let i = 0; i < N * N; i += 17) { assert.ok(Math.abs(Math.hypot(m.normal[i * 3], m.normal[i * 3 + 1], m.normal[i * 3 + 2]) - 1) < 1e-4); assert.ok(m.normal[i * 3 + 2] > 0); }
    assert.ok(m.heightRange[1] > m.heightRange[0]);
    assert.deepEqual(m.coverage.map((c) => c.name), ['ground', 'ripples', 'pebbles']); assert.equal(m.coverage[0].share, 1);
  }
  // the seam test is not blind: shift one half of the tile and the wrap step blows up
  const m = bakeVariant(r, 0, N), broken = Float32Array.from(m.color);
  for (let y = 0; y < N; y++) for (let x = N / 2; x < N; x++) for (let ch = 0; ch < 3; ch++) broken[(y * N + x) * 3 + ch] = 1 - broken[(y * N + x) * 3 + ch];
  const s = steps(broken, N, 3, 'x'); assert.ok(s.wrap > s.inner * 2 + 0.01, `a broken tile is caught (${s.wrap.toFixed(3)} vs ${s.inner.toFixed(3)})`);
});

test('surface: every operator repeats exactly once per tile (f(u, v) = f(u + 1, v) = f(u, v + 1))', async () => {
  const { makeKit, beginBake, setPalette } = await import('../surface/ops.js');
  setPalette({ a: '#102030' }); beginBake(64);
  const k = makeKit(5);
  const fields = {
    noise: k.noise({ scale: 3, octaves: 3 }), 'noise ridged': k.noise({ scale: 2, kind: 'ridged' }), 'noise value': k.noise({ scale: 4, kind: 'value' }),
    'cells f1': k.cells({ scale: 4 }), 'cells edge': k.cells({ scale: 4, out: 'edge' }), 'cells id': k.cells({ scale: 4, out: 'id' }), 'cells dome': k.cells({ scale: 3, out: 'dome' }),
    cracks: k.cracks({ scale: 3 }), strata: k.strata({ count: 5 }), ripples: k.ripples({ count: 6 }), weave: k.weave({ count: 6 }),
  };
  let n = 0;
  for (const [name, f] of Object.entries(fields)) for (let i = 0; i < 30; i++) {
    const u = ((i * 0.6180339) % 1), v = ((i * 0.7548776 + 0.13) % 1), here = f.at(u, v);
    assert.ok(Math.abs(here - f.at(u + 1, v)) < 1e-6, `${name}: f(${u.toFixed(3)}, ${v.toFixed(3)}) differs one tile to the right`);
    assert.ok(Math.abs(here - f.at(u, v + 1)) < 1e-6, `${name}: differs one tile up`);
    n++;
  }
  assert.equal(n, 11 * 30);
});

test('surface: same seed, same pixels; another variant, other pixels; smaller sizes stay seamless and match the large one', async () => {
  const r = await loadRecipe(recipeFile), a = bakeVariant(r, 0, 32), b = bakeVariant(r, 0, 32), c = bakeVariant(r, 1, 32);
  assert.deepEqual(Array.from(a.color), Array.from(b.color)); assert.deepEqual(Array.from(a.height), Array.from(b.height));
  assert.notDeepEqual(Array.from(a.color), Array.from(c.color));
  // the smaller size is filtered from the large one with wrap-around
  const small = resize(a, 16);
  assert.equal(small.N, 16); assert.equal(small.color.length, 16 * 16 * 3);
  for (const [name, ch] of [['color', 3], ['normal', 3], ['height', 1], ['ao', 1], ['roughness', 1]]) seamless(name, small[name], 16, ch, 'resized');
  const mean = (x) => x.reduce((s, v) => s + v, 0) / x.length;
  // the corner pixels of the small map are filtered across the tile edge (wrap-around), not clamped at it: [1 3 3 1] x [1 3 3 1] / 64
  const wrap = (i) => ((i % 32) + 32) % 32, w4 = [1, 3, 3, 1];
  for (const [x, y] of [[0, 0], [15, 15], [0, 15]]) {
    let want = 0; for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) want += w4[i] * w4[j] * a.height[wrap(2 * y - 1 + j) * 32 + wrap(2 * x - 1 + i)];
    assert.ok(Math.abs(small.height[y * 16 + x] - want / 64) < 1e-6, `height (${x}, ${y}) at 16 px is the wrapped filter of the 32 px map`);
  }
  assert.ok(Math.abs(mean(small.height) - mean(a.height)) < 0.03, 'the average is kept'); assert.ok(Math.abs(mean(small.color) - mean(a.color)) < 0.03);
  for (let i = 0; i < 16 * 16; i += 11) assert.ok(Math.abs(Math.hypot(small.normal[i * 3], small.normal[i * 3 + 1], small.normal[i * 3 + 2]) - 1) < 1e-4, 'resized normals are unit length');
  assert.equal(resize(a, 32), a, 'no change when the size is already there');
  // 8-bit maps: right lengths, and orh packs occlusion, roughness, height in that order
  const bytes = toBytes(a);
  for (const k of MAPS) assert.equal(bytes[k].length, 32 * 32 * CHANNELS[k], k);
  for (let i = 0; i < 32 * 32; i += 13) { assert.equal(bytes.orh[i * 3], bytes.ao[i]); assert.equal(bytes.orh[i * 3 + 1], bytes.roughness[i]); assert.equal(bytes.orh[i * 3 + 2], bytes.height[i]); }
  assert.equal(bytes.height.reduce((m, v) => Math.max(m, v), 0), 255, 'height is normalised to the full range');
});

const DECALS = `
export const meta = { name: 'tiny_decals', sizes: [128], seed: 3, pad: 4, about: 'a small test sheet' };
export const palette = { bare: '#e8e0d0', burr: '#b0a898', dirt: '#8a6a4a', dirtDark: '#4a3a2a', rubber: '#2a2428', crack: '#3a3030' };
export default ({ scratches, smear, skid }) => [
  scratches('scratch_a', { px: [48, 24], metres: [0.4, 0.2], count: 4 }),
  smear('smear_a', { px: [40, 56], metres: [0.3, 0.4] }),
  skid('skid_a', { px: [20, 70], metres: [0.2, 0.7], tile: true }),
  scratches('scratch_b', { px: [30, 30], metres: [0.2, 0.2], count: 3 }),
];`;

test('decals: named rects sit inside the atlas, do not overlap, and match the pixels in the PNG', async () => {
  const file = path.join(surfDir, 'tiny_decals.decals.kiln.js');
  fs.writeFileSync(file, DECALS);
  const report = await buildDecals(file, { 'no-sheet': true });
  assert.equal(report.rects, 4); assert.deepEqual(report.sizes, [128]);
  const out = path.join(tmp.dir, 'out', 'surfaces', 'tiny_decals');
  assert.ok(fs.existsSync(out), 'built beside the recipe, not in the repo\'s out/');
  const contract = JSON.parse(fs.readFileSync(path.join(out, 'tiny_decals.contract.json'), 'utf8')), S = 128, pad = 4;
  assert.equal(contract.type, 'decals'); assert.deepEqual(contract.sizes, [128]);
  assert.deepEqual(contract.rects.map((r) => r.name), ['scratch_a', 'smear_a', 'skid_a', 'scratch_b'], 'in the order the recipe lists them');
  assert.deepEqual(contract.rects.map((r) => r.px.slice(2)), [[48, 24], [40, 56], [20, 70], [30, 30]], 'each rect is its decal\'s own size in pixels');
  assert.deepEqual(contract.rects.map((r) => r.metres), [[0.4, 0.2], [0.3, 0.4], [0.2, 0.7], [0.2, 0.2]]);
  assert.equal(contract.rects[2].repeat, 'v');
  for (const r of contract.rects) {
    const [x, y, w, h] = r.px;
    assert.ok(x >= pad && y >= pad && x + w <= S - pad && y + h <= S - pad, `${r.name} inside the atlas with its margin`);
    // uv = [u0, v0, u1, v1] in Three.js space (v up), consistent with px (y down)
    assert.deepEqual(r.uv, [+(x / S).toFixed(5), +(1 - (y + h) / S).toFixed(5), +((x + w) / S).toFixed(5), +(1 - y / S).toFixed(5)]);
    assert.ok(r.uv[0] >= 0 && r.uv[2] <= 1 && r.uv[1] >= 0 && r.uv[3] <= 1 && r.uv[0] < r.uv[2] && r.uv[1] < r.uv[3]);
  }
  for (let i = 0; i < contract.rects.length; i++) for (let j = i + 1; j < contract.rects.length; j++) {
    const [ax, ay, aw, ah] = contract.rects[i].px, [bx, by, bw, bh] = contract.rects[j].px;
    const apart = ax + aw + pad <= bx || bx + bw + pad <= ax || ay + ah + pad <= by || by + bh + pad <= ay;
    assert.ok(apart, `${contract.rects[i].name} and ${contract.rects[j].name} overlap or touch`);
  }
  // the atlas image: opaque pixels inside the rects, nothing outside them
  const png = PNG.sync.read(fs.readFileSync(path.join(out, 'tiny_decals-color-128.png')));
  assert.deepEqual([png.width, png.height], [128, 128]);
  const inside = (x, y) => contract.rects.some((r) => x >= r.px[0] && x < r.px[0] + r.px[2] && y >= r.px[1] && y < r.px[1] + r.px[3]);
  let inCount = 0, outCount = 0;
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) { const a = png.data[(y * S + x) * 4 + 3]; if (inside(x, y)) { if (a > 0) inCount++; } else if (a > 0) outCount++; }
  assert.equal(outCount, 0, 'no decal pixel strays outside its rect');
  for (const r of contract.rects) { let n = 0; for (let y = r.px[1]; y < r.px[1] + r.px[3]; y++) for (let x = r.px[0]; x < r.px[0] + r.px[2]; x++) if (png.data[(y * S + x) * 4 + 3] > 0) n++; assert.ok(n > 10, `${r.name} has drawn pixels (${n})`); }
  assert.ok(inCount > 100);
  assert.deepEqual(Object.keys(contract.maps), ['color', 'normal', 'orh']);
  assert.match(contract.usage.threejs, /contract\.rects\.find\(\(d\) => d\.name === 'scratch_a'\)/);
});

test('decals: a duplicate name and a sheet too big for its atlas are refused', async () => {
  const dup = path.join(surfDir, 'dup.decals.kiln.js');
  fs.writeFileSync(dup, `export const meta = { sizes: [128], pad: 4 };\nexport default ({ scratches }) => [scratches('same', { px: [20, 20], metres: [0.1, 0.1] }), scratches('same', { px: [20, 20], metres: [0.1, 0.1] })];`);
  await assert.rejects(buildDecals(dup, { 'no-sheet': true }), /Two decals are both named "same"/);
  const big = path.join(surfDir, 'big.decals.kiln.js');
  fs.writeFileSync(big, `export const meta = { sizes: [128], pad: 4 };\nexport default ({ scratches }) => [scratches('a', { px: [100, 100], metres: [0.1, 0.1] }), scratches('b', { px: [100, 100], metres: [0.1, 0.1] })];`);
  await assert.rejects(buildDecals(big, { 'no-sheet': true }), /do not fit a 128 px atlas \(stopped at "/);
});

test('model surfaces (src/surfs.js): surf names resolve with every value filled in, tiers set ceilings, unwrap packs charts inside the texture', async () => {
  const { resolveSurf, SURFS, TIERS, unwrap } = await import('../src/surfs.js');
  const THREE = await import('three');
  const wood = resolveSurf('wood', 'plank');
  assert.equal(wood.type, 'wood'); assert.equal(wood.kind, SURFS.wood.kind);
  for (const k of ['wear', 'dirt', 'top', 'metal', 'axis', 'seed', 'vary', 'color', 'color2', 'under']) assert.ok(k in wood, k);
  assert.match(wood.color, /^#[0-9a-f]{6}$/i);
  assert.equal(resolveSurf(null), null);
  assert.equal(resolveSurf({ type: 'paint', color: 'red' }, 'door').color.length, 7, 'a swatch name becomes a hex colour');
  assert.equal(resolveSurf({ type: 'paint', color: '#8c1f2b', wear: 0.6 }).wear, 0.6);
  assert.throws(() => resolveSurf('lava', 'rock'), /Part "rock": unknown surf "lava"/);
  assert.throws(() => resolveSurf({ type: 'wood', sparkle: 1 }, 'p'), /surf has no "sparkle"/);
  assert.throws(() => resolveSurf({ type: 'wood', color: 'not-a-colour' }, 'p'), /is not a #rrggbb colour or a swatch name/);
  assert.deepEqual(Object.keys(TIERS), ['game', 'high', 'hyper']);
  assert.deepEqual(Object.values(TIERS).map((t) => t.texture), [1024, 2048, 4096]);
  assert.ok(TIERS.game.ceiling < TIERS.high.ceiling && TIERS.high.ceiling < TIERS.hyper.ceiling);
  // unwrap a unit cube: six flat charts, packed so every UV lies inside 0..1 and no two charts share a texel
  const g = new THREE.BoxGeometry(1, 1, 1).toNonIndexed();
  const r = unwrap([{ geometry: g }], 256);
  assert.equal(r.charts, 6); assert.ok(r.pixelsPerMetre > 20 && r.pixelsPerMetre <= 256);
  const uv = r.parts[0].uv; assert.equal(uv.length, 12 * 3 * 2);
  assert.ok(uv.every((v) => v >= 0 && v <= 1), 'all UVs inside the texture');
  const taken = new Map();
  for (let t = 0; t < 12; t++) {
    const xs = [0, 1, 2].map((k) => uv[t * 6 + k * 2] * 256), ys = [0, 1, 2].map((k) => uv[t * 6 + k * 2 + 1] * 256);
    const cx = Math.floor((xs[0] + xs[1] + xs[2]) / 3), cy = Math.floor((ys[0] + ys[1] + ys[2]) / 3), key = cx + ',' + cy;
    assert.ok(!taken.has(key) || Math.floor(t / 2) === Math.floor(taken.get(key) / 2), `triangle ${t} is on top of triangle ${taken.get(key)}`);
    taken.set(key, t);
  }
});
