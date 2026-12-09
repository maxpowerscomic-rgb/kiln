/**
 * Baked surfaces: real textures (colour, relief, shine, metal) made from code and baked onto a model.
 *
 *   part('trunk', shape, { surf: 'bark' })
 *   part('door', shape, { surf: { type: 'paint', color: '#8c1f2b', wear: 0.6, dirt: 0.4 } })
 *
 * Patterns are solid (worked out in 3D), so they have no seams and fit any shape. Every surface also takes
 * wear on its edges, dirt in its crevices and a layer on its upward faces, worked out from the model itself.
 *
 * This file is the catalogue and the unwrapping (Node). src/render/bake.js draws the textures (browser, GPU).
 */
import * as THREE from 'three';
import { SWATCHES, INDEX } from './palette.js';

/** kind: shader pattern. size: metres per feature. depth: relief in metres. rough / metal. under: what shows where edges are worn. */
export const SURFS = {
  plain:    { kind: 0, color: '#b9b6b0', size: 0.2, depth: 0.0002, rough: 0.5 },
  plastic:  { kind: 0, wear: 0.12, color: '#c9413a', size: 0.15, depth: 0.0001, rough: 0.35 },
  ceramic:  { kind: 0, color: '#e9e4d8', size: 0.12, depth: 0.0002, rough: 0.16, under: '#b79a7c' },
  bone:     { kind: 0, color: '#e6d9bd', color2: '#b59c74', size: 0.06, depth: 0.0006, rough: 0.6 },
  paint:    { kind: 1, color: '#b3262e', size: 0.5, depth: 0.00015, rough: 0.28, under: '#77797d', underMetal: 1, wear: 0.22, dirt: 0.3 },
  metal:    { kind: 2, color: '#b9bec4', size: 0.2, depth: 0.0002, rough: 0.34, metal: 1, under: '#e2e6ea', underMetal: 1 },
  iron:     { kind: 2, color: '#5b5f64', size: 0.12, depth: 0.0006, rough: 0.55, metal: 1, under: '#a9adb2', underMetal: 1 },
  gold:     { kind: 2, color: '#f0bd55', size: 0.15, depth: 0.0002, rough: 0.28, metal: 1, under: '#ffe39a', underMetal: 1 },
  bronze:   { kind: 2, color: '#a9713f', color2: '#4d8a78', size: 0.12, depth: 0.0004, rough: 0.42, metal: 1, under: '#e0a867', underMetal: 1, dirt: 0.5, dirtColor: '#3f7f70' },
  rust:     { kind: 3, color: '#7a3b1e', color2: '#b5642c', size: 0.08, depth: 0.0012, rough: 0.9, under: '#8d8f92', underMetal: 1 },
  rubber:   { kind: 0, color: '#26272a', size: 0.04, depth: 0.0003, rough: 0.86, dirt: 0.5 },
  wood:     { kind: 4, color: '#a8713f', color2: '#6d4122', size: 0.05, depth: 0.0008, rough: 0.62, under: '#cfa06a' },
  planks:   { kind: 5, color: '#9a6b40', color2: '#5b3a20', size: 0.16, depth: 0.008, rough: 0.7, under: '#c69a66' },
  bark:     { kind: 6, color: '#7c6350', color2: '#33261c', size: 0.07, depth: 0.018, rough: 0.95, under: '#9a8068', dirt: 0.2 },
  leaf:     { kind: 7, color: '#5f9a34', color2: '#2f5f1e', size: 0.1, depth: 0.0006, rough: 0.55, under: '#93bd4f', wear: 0.2, dirt: 0 },
  stone:    { kind: 8, color: '#9a958c', color2: '#6f6a62', size: 0.18, depth: 0.008, rough: 0.9, under: '#c4bfb4' },
  rock:     { kind: 9, color: '#a5765a', color2: '#6e4636', size: 0.35, depth: 0.03, rough: 0.94, under: '#d3a684' },
  marble:   { kind: 10, color: '#e8e4de', color2: '#8d8a92', size: 0.4, depth: 0.0002, rough: 0.18 },
  brick:    { kind: 11, color: '#a3513a', color2: '#c2b8a8', size: 0.215, depth: 0.008, rough: 0.9, under: '#cf8a6c' },
  blocks:   { kind: 12, color: '#a79f90', color2: '#7d766a', size: 0.5, depth: 0.018, rough: 0.92, under: '#cdc6b8' },
  plaster:  { kind: 13, color: '#e2d6bd', color2: '#b7a583', size: 0.35, depth: 0.003, rough: 0.92, under: '#f2e9d6' },
  concrete: { kind: 14, color: '#a3a19b', color2: '#7a7872', size: 0.5, depth: 0.002, rough: 0.9, under: '#c9c7c0' },
  tiles:    { kind: 15, color: '#b5573a', color2: '#7a3523', size: 0.22, depth: 0.012, rough: 0.75, under: '#d98a68' },
  fabric:   { kind: 16, color: '#4a6a8f', color2: '#2e4463', size: 0.004, depth: 0.0006, rough: 0.95 },
  leather:  { kind: 17, color: '#6e4327', color2: '#3b2213', size: 0.006, depth: 0.0005, rough: 0.5, under: '#b07d52' },
  scales:   { kind: 18, color: '#4f7a4a', color2: '#26402a', size: 0.03, depth: 0.004, rough: 0.45, under: '#8fb36a' },
  skin:     { kind: 19, color: '#d99a78', color2: '#b8604c', size: 0.05, depth: 0.0004, rough: 0.55, wear: 0, dirt: 0 },
  fur:      { kind: 20, color: '#8a5f3c', color2: '#4a2f1c', size: 0.012, depth: 0.004, rough: 0.95, under: '#b98a60' },
  dirt:     { kind: 21, color: '#6b4d34', color2: '#3f2c1c', size: 0.08, depth: 0.01, rough: 1 },
  sand:     { kind: 21, color: '#dcb377', color2: '#b98a52', size: 0.05, depth: 0.004, rough: 1 },
  snow:     { kind: 21, color: '#f3f7fb', color2: '#c9d8ea', size: 0.15, depth: 0.008, rough: 0.8 },
};
const KEYS = ['type', 'color', 'color2', 'size', 'depth', 'rough', 'metal', 'under', 'underMetal', 'wear', 'dirt', 'dirtColor', 'top', 'topColor', 'axis', 'seed', 'tint', 'vary', 'tileX', 'tileZ', 'fine', 'bands', 'wander'];
const colour = (c, what) => {
  if (typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c)) return c;
  if (INDEX[c] !== undefined) { const s = SWATCHES[INDEX[c]], a = new THREE.Color(s[1]).lerp(new THREE.Color(s[2]), 0.35); return '#' + a.getHexString(); }
  throw new Error(`${what}: "${c}" is not a #rrggbb colour or a swatch name`);
};
/** A part's `surf` with every value filled in. */
export function resolveSurf(s, name = 'part') {
  if (!s) return null;
  const o = typeof s === 'string' ? { type: s } : s, base = SURFS[o.type];
  if (!base) throw new Error(`Part "${name}": unknown surf "${o.type}". Known: ${Object.keys(SURFS).join(', ')}`);
  const bad = Object.keys(o).filter((k) => !KEYS.includes(k)); if (bad.length) throw new Error(`Part "${name}": surf has no "${bad[0]}". It takes ${KEYS.join(', ')}`);
  const r = { wear: 0.4, dirt: 0.35, dirtColor: '#4a3a2a', top: 0, topColor: '#6f8a3a', metal: 0, underMetal: 0, axis: 'y', seed: 0, vary: 0.5, ...base, ...o, type: o.type };
  for (const k of ['color', 'color2', 'under', 'dirtColor', 'topColor']) if (r[k]) r[k] = colour(r[k], `Part "${name}" surf ${k}`);
  if (!r.color2 || (o.color && !o.color2 && base.color2)) { const c = new THREE.Color(r.color); r.color2 = '#' + c.clone().multiplyScalar(0.45).getHexString(); if ([11].includes(r.kind)) r.color2 = base.color2; }
  if (!r.under || (o.color && !o.under && !r.underMetal)) r.under = '#' + new THREE.Color(r.color).lerp(new THREE.Color('#ffffff'), 0.4).getHexString();
  return r;
}

/** Detail levels: triangle ceiling, texture size, and how much a model should carry. */
export const TIERS = {
  game:  { ceiling: 12000, texture: 1024, label: 'Game-ready' },
  high:  { ceiling: 80000, texture: 2048, label: 'High detail' },
  hyper: { ceiling: 400000, texture: 4096, label: 'Hyper detail' },
};

/**
 * Unwrap: group neighbouring triangles that face roughly the same way, flatten each group along its own
 * direction, and pack the groups into one square. Returns per-part non-indexed arrays ready to bake.
 * parts: [{ geometry (non-indexed: position, normal), rest?, copies? }]   size: texture side in pixels
 */
export function unwrap(parts, size) {
  const charts = [], out = [];
  for (const p of parts) {
    const g = p.geometry, P = g.attributes.position.array, n = P.length / 9, U = new Float32Array(n * 9), V = new Float32Array(n * 9), uv = new Float32Array(n * 6), fn = new Float32Array(n * 3), area = new Float32Array(n);
    for (let t = 0; t < n; t++) {
      const o = t * 9, ax = P[o + 3] - P[o], ay = P[o + 4] - P[o + 1], az = P[o + 5] - P[o + 2], bx = P[o + 6] - P[o], by = P[o + 7] - P[o + 1], bz = P[o + 8] - P[o + 2];
      const x = ay * bz - az * by, y = az * bx - ax * bz, z = ax * by - ay * bx, l = Math.hypot(x, y, z) || 1; fn[t * 3] = x / l; fn[t * 3 + 1] = y / l; fn[t * 3 + 2] = z / l; area[t] = l / 2;
    }
    // Copies of one scattered item share the texture space of the first few dozen.
    const per = p.copies?.tris || 0, unique = per ? Math.min(p.copies.n, p.copies.unique || 48) * per : n;
    const ids = new Map(), keys = new Int32Array(unique * 3), M = 67108864; for (let i = 0; i < unique * 3; i++) { const k = `${Math.round(P[i * 3] * 2e4)},${Math.round(P[i * 3 + 1] * 2e4)},${Math.round(P[i * 3 + 2] * 2e4)}`; let d = ids.get(k); if (d === undefined) ids.set(k, (d = ids.size)); keys[i] = d; }
    const edges = new Map(), ek = (a, b) => (a < b ? a * M + b : b * M + a);
    for (let t = 0; t < unique; t++) for (let e = 0; e < 3; e++) { const k = ek(keys[t * 3 + e], keys[t * 3 + (e + 1) % 3]), l = edges.get(k); if (l) l.push(t); else edges.set(k, [t]); }
    const chartOf = new Int32Array(unique).fill(-1), order = [...Array(unique).keys()].sort((a, b) => area[b] - area[a]);
    for (const seed of order) {
      if (chartOf[seed] >= 0) continue;
      const N = [fn[seed * 3], fn[seed * 3 + 1], fn[seed * 3 + 2]], list = [seed], stack = [seed], id = charts.length; chartOf[seed] = id;
      while (stack.length) {
        const t = stack.pop();
        for (let e = 0; e < 3; e++) { for (const u of edges.get(ek(keys[t * 3 + e], keys[t * 3 + (e + 1) % 3]))) if (chartOf[u] < 0 && (area[u] < 1e-10 || fn[u * 3] * N[0] + fn[u * 3 + 1] * N[1] + fn[u * 3 + 2] * N[2] > 0.72)) { chartOf[u] = id; list.push(u); stack.push(u); } }
      }
      // Axes: u horizontal where possible, v up, so patterns and text stand upright in the texture.
      const nv = new THREE.Vector3(...N), up = Math.abs(nv.y) > 0.9 ? new THREE.Vector3(0, 0, -1) : new THREE.Vector3(0, 1, 0);
      const u = new THREE.Vector3().crossVectors(up, nv).normalize(), v = new THREE.Vector3().crossVectors(nv, u);
      let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
      for (const t of list) for (let c = 0; c < 3; c++) {
        const i = t * 9 + c * 3, a = P[i] * u.x + P[i + 1] * u.y + P[i + 2] * u.z, b = P[i] * v.x + P[i + 1] * v.y + P[i + 2] * v.z;
        uv[t * 6 + c * 2] = a; uv[t * 6 + c * 2 + 1] = b; u0 = Math.min(u0, a); u1 = Math.max(u1, a); v0 = Math.min(v0, b); v1 = Math.max(v1, b);
        U.set([u.x, u.y, u.z], i); V.set([v.x, v.y, v.z], i);
      }
      charts.push({ uv, list, u0, v0, w: u1 - u0, h: v1 - v0 });
    }
    out.push({ p, n, per, unique, uv, U, V });
  }
  // Shelf packing at the largest scale that fits.
  charts.forEach((c) => { c.s = Math.max(c.w, c.h); }); const sorted = charts.slice().sort((a, b) => b.h - a.h), pad = size >= 2048 ? 4 : 3;
  const pack = (k, commit) => { let x = pad, y = pad, row = 0; for (const c of sorted) { const w = Math.ceil(c.w * k) + pad, h = Math.ceil(c.h * k) + pad; if (w + pad > size) return false; if (x + w > size) { x = pad; y += row; row = 0; } if (y + h > size) return false; if (commit) { c.x = x; c.y = y; } x += w; row = Math.max(row, h); } return true; };
  let lo = 0, hi = size / Math.max(1e-6, ...charts.map((c) => c.s)); for (let i = 0; i < 26; i++) { const m = (lo + hi) / 2; if (pack(m, false)) lo = m; else hi = m; }
  if (!lo || !pack(lo, true)) throw new Error('The model has too many separate surfaces for its texture; use a higher detail level or merge small pieces');
  for (const c of charts) for (const t of c.list) for (let k = 0; k < 3; k++) { const i = t * 6 + k * 2; c.uv[i] = (c.x + (c.uv[i] - c.u0) * lo + 0.5) / size; c.uv[i + 1] = 1 - (c.y + (c.uv[i + 1] - c.v0) * lo + 0.5) / size; }   // v runs down the image, so "up" on the model is up in the picture
  for (const o of out) if (o.per) for (let t = o.unique; t < o.n; t++) { const s = t % o.unique; o.uv.copyWithin(t * 6, s * 6, s * 6 + 6); o.U.copyWithin(t * 9, s * 9, s * 9 + 9); o.V.copyWithin(t * 9, s * 9, s * 9 + 9); }
  return { parts: out, pixelsPerMetre: lo, charts: charts.length };
}
