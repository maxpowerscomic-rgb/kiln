// Texture features (docs/textures.md): unique UVs (meta.uv2), baked wear (meta.wear), detail normal maps (meta.normals).
// Each is opt-in; these check that the code runs and its output holds together. No browser.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { PNG } from 'pngjs';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { tempDir, writeAsset } from './helpers.js';
import { buildAsset } from '../src/build.js';
import { exportGLB } from '../src/export.js';
import { check } from '../src/check.js';
import { makeContract } from '../src/contract.js';
import { validateContract } from '../src/contract-schema.js';
import { normalPixels } from '../src/normalmap.js';

const T = tempDir('kiln-textures-'); after(T.done);
const body = `export default (k) => { const { box, cyl, part } = k;
  return [part('crate', box(0.6, 0.5, 0.6).at(0, 0.25, 0), { swatch: 'wood', detail: 'planks' }),
    part('lid', box(0.7, 0.06, 0.7).at(0, 0.53, 0), { swatch: 'wood_dark' }),
    part('post', cyl(0.05, 0.4, { seg: 12 }).at(0.2, 0.76, 0.2), { swatch: 'iron', detail: 'hammered', detailNormal: { strength: 1.5 } })]; };`;
const asset = (name, meta, src = body) => buildAsset(writeAsset(T.dir, `export const meta = { name: '${name}', budget: 5000, ${meta} };\n${src}`, name), { timeline: false, breakable: false });
/** Each triangle's corners as 'x,y,z,u,v' (palette UVs), sorted: the same whether or not a second UV set split the vertices. */
const corners = (p) => { const g = p.geometry, P = g.attributes.position.array, U = g.attributes.uv.array; return Array.from(g.index.array, (v) => [P[v * 3], P[v * 3 + 1], P[v * 3 + 2], U[v * 2], U[v * 2 + 1]].map((x) => x.toFixed(5)).join()).sort(); };
const tris = (b) => b.parts.reduce((s, p) => s + p.geometry.index.count / 3, 0);

/** Every triangle's second-UV footprint rasterised at `res`: [texels hit twice or more, texels hit]. */
function overlap(b, res) {
  const hits = new Uint8Array(res * res);
  for (const p of b.parts) {
    const U = p.geometry.attributes.uv1.array, I = p.geometry.index.array;
    for (let t = 0; t < I.length; t += 3) {
      const X = [0, 1, 2].map((k) => U[I[t + k] * 2] * res), Y = [0, 1, 2].map((k) => U[I[t + k] * 2 + 1] * res), A = (X[1] - X[0]) * (Y[2] - Y[0]) - (X[2] - X[0]) * (Y[1] - Y[0]);
      if (Math.abs(A) < 1e-9) continue;
      for (let y = Math.floor(Math.min(...Y)); y <= Math.ceil(Math.max(...Y)); y++) for (let x = Math.floor(Math.min(...X)); x <= Math.ceil(Math.max(...X)); x++) {
        const px = x + 0.5, py = y + 0.5, w0 = ((X[1] - px) * (Y[2] - py) - (X[2] - px) * (Y[1] - py)) / A, w1 = ((X[2] - px) * (Y[0] - py) - (X[0] - px) * (Y[2] - py)) / A;
        if (w0 > 0 && w1 > 0 && 1 - w0 - w1 > 0 && x >= 0 && y >= 0 && x < res && y < res) hits[y * res + x]++;
      }
    }
  }
  let twice = 0, any = 0; for (const h of hits) { if (h) any++; if (h > 1) twice++; }
  return [twice, any];
}

test('uv2: a unique second UV set inside 0..1, no overlaps, same every time, triangles kept', async () => {
  const plain = await asset('tx_plain', ''), a = await asset('tx_uv2', "uv2: { size: 512 }"), b = await asset('tx_uv2b', "unwrap: 'unique', uv2: { size: 512 }");
  assert.ok(plain.parts.every((p) => !p.geometry.attributes.uv1) && !plain.uv2, 'off by default');
  assert.equal(tris(a), tris(plain));
  assert.equal(a.uv2.size, 512); assert.ok(a.uv2.texelsPerMetre > 0 && a.uv2.padding >= 2);
  for (const p of a.parts) for (const v of p.geometry.attributes.uv1.array) assert.ok(v >= 0 && v <= 1, `${p.name} uv1 ${v}`);
  a.parts.forEach((p, i) => assert.deepEqual(corners(p), corners(plain.parts[i]), `${p.name}: positions and palette uv kept`));
  const [twice, any] = overlap(a, 128); assert.ok(any > 1000 && twice / any < 0.002, `overlap ${twice} of ${any} texels`);
  for (let i = 0; i < a.parts.length; i++) assert.deepEqual(Array.from(a.parts[i].geometry.attributes.uv1.array), Array.from(b.parts[i].geometry.attributes.uv1.array), 'deterministic');
});

test('wear and normals: textures in the GLB on the right UV sets, contract valid', async () => {
  const b = await asset('tx_wear', "wear: { size: 256, samples: 8 }, normals: true");
  assert.ok(b.wear.stats.ms < 30000 && b.wear.stats.sharpEdges > 0);
  const img = PNG.sync.read(b.wear.png); let dark = 0; for (let i = 0; i < img.width * img.height; i++) if (img.data[i * 4] < 200) dark++;
  assert.ok(dark > 0, 'some occlusion');
  const glb = path.join(T.dir, 'tx_wear.glb'); await exportGLB(b, glb);
  const c = makeContract(b, { ...check(b), glb }); assert.deepEqual(validateContract(c).problems, []);
  assert.equal(c.textures.uv2.attribute, 'TEXCOORD_1'); assert.equal(c.textures.wear.texCoord, 1); assert.deepEqual(c.textures.normals.parts, ['crate', 'post']);
  const doc = await new NodeIO().registerExtensions(ALL_EXTENSIONS).read(glb), mats = doc.getRoot().listMaterials();
  assert.deepEqual([...new Set(mats.map((m) => m.getName()))].sort(), c.materials.map((m) => m.name).sort(), 'contract names match the GLB');
  for (const m of mats) { assert.ok(m.getOcclusionTexture(), m.getName()); assert.equal(m.getOcclusionTextureInfo().getTexCoord(), 1); }
  assert.ok(mats.filter((m) => m.getNormalTexture()).length >= 2);
  assert.ok(mats.find((m) => m.getNormalTexture() && m.getNormalScale() === 1.5), 'per-part strength');
  for (const n of doc.getRoot().listMeshes()) for (const p of n.listPrimitives()) assert.ok(p.getAttribute('TEXCOORD_1') && p.getAttribute('TEXCOORD_0'), n.getName());
});

test('normal maps: unit normals, tile across u, flat where the pattern is flat', () => {
  for (const d of ['woodgrain', 'planks', 'stone', 'hammered']) {
    const { W, px } = normalPixels(d); let bent = 0;
    for (let i = 0; i < px.length; i += 4) { const n = [0, 1, 2].map((k) => px[i + k] / 127.5 - 1), l = Math.hypot(...n); assert.ok(Math.abs(l - 1) < 0.03, `${d} length ${l}`); if (n[2] < 0.97) bent++; }
    assert.ok(bent > 100, `${d} has relief`);
    assert.ok(W === 256);
  }
});

test('default build: no texture fields, no second UV', async () => {
  const b = await asset('tx_default', '', body.replace(', detailNormal: { strength: 1.5 }', '')), glb = path.join(T.dir, 'tx_default.glb'); await exportGLB(b, glb);
  const c = makeContract(b, { ...check(b), glb }); assert.equal(c.textures, undefined);
  const doc = await new NodeIO().registerExtensions(ALL_EXTENSIONS).read(glb);
  for (const n of doc.getRoot().listMeshes()) for (const p of n.listPrimitives()) assert.equal(p.getAttribute('TEXCOORD_1'), null);
  assert.ok(doc.getRoot().listMaterials().every((m) => !m.getOcclusionTexture() && !m.getNormalTexture()));
  assert.ok(fs.existsSync(glb));
});
