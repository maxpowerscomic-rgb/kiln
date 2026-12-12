/**
 * Unique UVs (opt-in): a second UV set, TEXCOORD_1 (three.js attribute `uv1`), in which every bit of the model's
 * surface has its own patch of one square texture. The palette or baked UVs (TEXCOORD_0) are left as they are, so the
 * look does not change; the second set is for baked wear (src/wear.js), lightmaps, or a game or painter's own texture.
 *
 *   export const meta = { name: 'crate', uv2: true }            // or uv2: { size: 2048 }, or unwrap: 'unique'
 *
 * The layout is made by xatlas (npm xatlasjs, MIT; its Node WASM build), all parts in one atlas. Charts are padded by
 * `padding` texels of the target texture (default size / 256, at least 2), so a bake can bleed across seams.
 * Same input, same output: xatlas runs single-threaded in WASM with fixed options.
 * Splitting a chart seam needs its own vertices, so vertex counts grow; triangles, positions and normals do not change.
 */
import * as THREE from 'three';
import { createRequire } from 'node:module';
import path from 'node:path';

let api = null;
async function xatlas() {
  if (api) return api;
  const require = createRequire(import.meta.url), main = require.resolve('xatlasjs/dist/node/xatlas.js'), dir = path.dirname(main);
  const create = require(main), { Api } = await import(new URL('file://' + path.join(dir, 'api.mjs')).href), C = Api(create.default || create);
  api = await new Promise((ok) => { const a = new C(() => ok(a), (f) => path.join(dir, f)); });
  return api;
}

/** The asset's unique-UV settings, or null when it does not ask. meta.wear implies them. */
export function uv2Settings(meta) {
  const o = meta.uv2 ?? (meta.unwrap === 'unique' ? true : null) ?? (meta.wear ? true : null);
  if (!o) return null;
  const size = (typeof o === 'object' && o.size) || (typeof meta.wear === 'object' && meta.wear.size) || 1024;
  if (![256, 512, 1024, 2048, 4096].includes(size)) throw new Error(`meta.uv2 size is 256, 512, 1024, 2048 or 4096, not ${size}`);
  const padding = (typeof o === 'object' && o.padding) || Math.max(2, Math.round(size / 256));
  return { size, padding };
}

const MAXV = 30000;           // xatlasjs takes and returns 16-bit indices per mesh (seams add vertices): bigger parts go in as several meshes
/** Split an indexed geometry's triangles into pieces of at most MAXV vertices each: [{ tris: Int32Array of triangle ids, verts: Int32Array old ids }] */
function pieces(g) {
  const I = g.index.array, n = I.length / 3, out = [];
  let map = new Map(), tris = [];
  const flush = () => { if (tris.length) out.push({ tris: Int32Array.from(tris), verts: Int32Array.from(map.keys()), map }); map = new Map(); tris = []; };
  for (let t = 0; t < n; t++) {
    let add = 0; for (let k = 0; k < 3; k++) if (!map.has(I[t * 3 + k])) add++;
    if (map.size + add > MAXV) flush();
    for (let k = 0; k < 3; k++) { const v = I[t * 3 + k]; if (!map.has(v)) map.set(v, map.size); }
    tris.push(t);
  }
  flush();
  return out;
}

/**
 * Give every part of `built` (cut-out cards excepted) a `uv1` attribute laid out in one atlas.
 * Sets built.uv2 = { size, padding, texelsPerMetre, charts? , parts, vertsBefore, vertsAfter, ms }.
 */
export async function applyUV2(built, settings = uv2Settings(built.meta)) {
  if (!settings) return null;
  const t0 = performance.now(), A = await xatlas(), { size, padding } = settings;
  const parts = built.parts.filter((p) => !p.card && p.geometry.index);
  const jobs = [];
  for (const p of parts) for (const pc of pieces(p.geometry)) jobs.push({ p, pc });
  let tpu = 0, res = null;
  for (let attempt = 0; attempt < 6; attempt++) {
    A.createAtlas();
    for (const j of jobs) {
      const P = j.p.geometry.attributes.position.array, I = j.p.geometry.index.array, V = new Float32Array(j.pc.verts.length * 3), idx = new Uint16Array(j.pc.tris.length * 3);
      j.pc.verts.forEach((v, i) => V.set([P[v * 3], P[v * 3 + 1], P[v * 3 + 2]], i * 3));
      j.pc.tris.forEach((t, i) => { for (let k = 0; k < 3; k++) idx[i * 3 + k] = j.pc.map.get(I[t * 3 + k]); });
      if (!A.addMesh(idx, V)) throw new Error(`uv2: xatlas refused part "${j.p.name}"`);
    }
    const r = A.generateAtlas({}, { resolution: size, padding, texelsPerUnit: tpu, bilinear: true, rotateCharts: true, blockAlign: false, bruteForce: false });
    A.destroyAtlas?.();
    const big = Math.max(r.width, r.height), fits = r.atlasCount === 1 && big <= size;
    if (fits && (!res || r.texelsPerUnit > res.texelsPerUnit)) res = r;
    if (fits && big >= 0.93 * size) break;
    // too big or spilled into a second atlas: shrink; too small: grow. Then lay out again.
    tpu = r.texelsPerUnit * (size / big) * (r.atlasCount > 1 ? 0.8 : fits ? 0.985 : 0.97);
    if (res && tpu <= res.texelsPerUnit) break;
  }
  if (!res) throw new Error('uv2: could not fit the model into one texture');
  const sx = res.width / size, sy = res.height / size;
  // Rebuild each part: new vertices (old attributes copied through xatlas's map), its index, and uv1.
  const per = new Map();
  res.meshes.forEach((m, i) => { const { p, pc } = jobs[i]; if (!per.has(p)) per.set(p, []); per.get(p).push({ m, pc }); });
  let before = 0, after = 0;
  for (const [p, list] of per) {
    const g = p.geometry, n = list.reduce((s, { m }) => s + m.vertexCount, 0), triCount = g.index.count / 3;
    before += g.attributes.position.count; after += n;
    const out = new THREE.BufferGeometry(), attrs = Object.entries(g.attributes), dst = attrs.map(([, a]) => new a.array.constructor(n * a.itemSize));
    const uv1 = new Float32Array(n * 2), index = new Uint32Array(triCount * 3);
    let v0 = 0, w = 0;
    for (const { m, pc } of list) {
      for (let i = 0; i < m.vertexCount; i++) {
        const old = pc.verts[m.oldIndexes[i]];
        attrs.forEach(([, a], k) => { const s = a.itemSize; for (let c = 0; c < s; c++) dst[k][(v0 + i) * s + c] = a.array[old * s + c]; });
        uv1[(v0 + i) * 2] = m.vertex.coords1[i * 2] * sx; uv1[(v0 + i) * 2 + 1] = m.vertex.coords1[i * 2 + 1] * sy;
      }
      for (let i = 0; i < m.index.length; i++) index[w++] = v0 + m.index[i];
      v0 += m.vertexCount;
    }
    attrs.forEach(([k, a], i) => out.setAttribute(k, new THREE.BufferAttribute(dst[i], a.itemSize, a.normalized)));
    out.setAttribute('uv1', new THREE.BufferAttribute(uv1, 2));
    out.setIndex(new THREE.BufferAttribute(n > 65535 ? index : new Uint16Array(index), 1));
    out.computeBoundingBox();
    p.geometry = out;
  }
  const info = { size, padding, texelsPerMetre: +res.texelsPerUnit.toFixed(2), parts: per.size, vertsBefore: before, vertsAfter: after, ms: Math.round(performance.now() - t0) };
  built.uv2 = info;
  return info;
}
