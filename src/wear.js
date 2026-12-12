/**
 * Baked wear and shading (opt-in), worked out in Node from the model's own triangles and written on the unique
 * second UV set (src/uv2.js, TEXCOORD_1). The palette colours and TEXCOORD_0 do not change.
 *
 *   export const meta = { name: 'crate', wear: true }          // or wear: { ao: 1, edges: 0.5, dirt: 0.5, size: 1024 }
 *
 *   ao     0..1  ambient occlusion: hemisphere rays against every triangle of the asset (a small BVH)
 *   edges  0..1  convex edges lighter: distance to the nearest sharp outward edge (dihedral angle)
 *   dirt   0..1  concave edges and corners darker: distance to the nearest sharp inward edge
 *   size         texture side in pixels (256 to 4096, default 1024); samples (AO rays per texel, default 24);
 *   radius       AO reach in metres (default a quarter of the asset's largest side); width: edge band in metres
 *
 * Output: built.wear = { png (R occlusion, G edge mask, B dirt mask), edges (grey PNG: the edge mask, for the
 * emissive lift), settings, stats }. The exporter sets each palette material's occlusionTexture (texCoord 1) and,
 * when edges > 0, a faint emissiveTexture (texCoord 1) so convex edges read lighter in any viewer.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export function wearSettings(meta) {
  const w = meta.wear; if (!w) return null;
  const o = typeof w === 'object' ? w : {};
  const n = (k, d, lo = 0, hi = 1) => { const v = o[k] ?? d; if (typeof v !== 'number' || v < lo || v > hi) throw new Error(`meta.wear.${k} is a number from ${lo} to ${hi}`); return v; };
  return { ao: n('ao', 1), edges: n('edges', 0.5), dirt: n('dirt', 0.5), samples: Math.round(n('samples', 24, 4, 128)), radius: o.radius ?? null, width: o.width ?? null };
}

/** A bounding-volume hierarchy over triangles (flat arrays), for any-hit rays with a maximum distance. */
function makeBVH(T) {
  const n = T.length / 9, ids = new Int32Array(n), C = new Float32Array(n * 3);
  for (let t = 0; t < n; t++) { ids[t] = t; for (let k = 0; k < 3; k++) C[t * 3 + k] = (T[t * 9 + k] + T[t * 9 + 3 + k] + T[t * 9 + 6 + k]) / 3; }
  const nodes = [];      // { min[3], max[3], left, right, start, count }
  const build = (s, e) => {
    const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
    for (let i = s; i < e; i++) { const t = ids[i]; for (let v = 0; v < 3; v++) for (let k = 0; k < 3; k++) { const x = T[t * 9 + v * 3 + k]; if (x < mn[k]) mn[k] = x; if (x > mx[k]) mx[k] = x; } }
    const node = { mn, mx, l: -1, r: -1, s, c: e - s }; nodes.push(node);
    if (e - s <= 4) return nodes.length - 1;
    const ext = [mx[0] - mn[0], mx[1] - mn[1], mx[2] - mn[2]], ax = ext[0] > ext[1] ? (ext[0] > ext[2] ? 0 : 2) : ext[1] > ext[2] ? 1 : 2;
    const sub = Array.from(ids.subarray(s, e)).sort((a, b) => C[a * 3 + ax] - C[b * 3 + ax] || a - b); ids.set(sub, s);
    const m = (s + e) >> 1, me = nodes.length - 1;
    node.l = build(s, m); node.r = build(m, e); node.c = 0; return me;
  };
  build(0, n);
  const N = nodes.length, B = new Float32Array(N * 6), L = new Int32Array(N * 3);
  nodes.forEach((d, i) => { B.set([...d.mn, ...d.mx], i * 6); L.set([d.l, d.r, d.c ? d.s : -1], i * 3); });
  const cnt = new Int32Array(N); nodes.forEach((d, i) => { cnt[i] = d.c; });
  const stack = new Int32Array(128);
  /** true when the ray o + d * t hits a triangle with eps < t < tmax */
  return function hit(ox, oy, oz, dx, dy, dz, tmax) {
    const ix = 1 / dx, iy = 1 / dy, iz = 1 / dz; let sp = 0; stack[sp++] = 0;
    while (sp) {
      const i = stack[--sp], b = i * 6;
      let t1 = (B[b] - ox) * ix, t2 = (B[b + 3] - ox) * ix, lo = Math.min(t1, t2), hi = Math.max(t1, t2);
      t1 = (B[b + 1] - oy) * iy; t2 = (B[b + 4] - oy) * iy; lo = Math.max(lo, Math.min(t1, t2)); hi = Math.min(hi, Math.max(t1, t2));
      t1 = (B[b + 2] - oz) * iz; t2 = (B[b + 5] - oz) * iz; lo = Math.max(lo, Math.min(t1, t2)); hi = Math.min(hi, Math.max(t1, t2));
      if (hi < Math.max(lo, 0) || lo > tmax) continue;
      if (cnt[i]) {
        for (let q = L[i * 3 + 2], qe = q + cnt[i]; q < qe; q++) {
          const o = ids[q] * 9, ax = T[o], ay = T[o + 1], az = T[o + 2], e1x = T[o + 3] - ax, e1y = T[o + 4] - ay, e1z = T[o + 5] - az, e2x = T[o + 6] - ax, e2y = T[o + 7] - ay, e2z = T[o + 8] - az;
          const px = dy * e2z - dz * e2y, py = dz * e2x - dx * e2z, pz = dx * e2y - dy * e2x, det = e1x * px + e1y * py + e1z * pz;
          if (det > -1e-12 && det < 1e-12) continue;
          const inv = 1 / det, sx = ox - ax, sy = oy - ay, sz = oz - az, u = (sx * px + sy * py + sz * pz) * inv; if (u < 0 || u > 1) continue;
          const qx = sy * e1z - sz * e1y, qy = sz * e1x - sx * e1z, qz = sx * e1y - sy * e1x, v = (dx * qx + dy * qy + dz * qz) * inv; if (v < 0 || u + v > 1) continue;
          const t = (e2x * qx + e2y * qy + e2z * qz) * inv; if (t > 1e-6 && t < tmax) return true;
        }
      } else { stack[sp++] = L[i * 3]; stack[sp++] = L[i * 3 + 1]; }
    }
    return false;
  };
}

/** Sharp edges of every part: [ax, ay, az, bx, by, bz, weight (0..1), sign (+1 convex, -1 concave)] per edge. */
function sharpEdges(parts, minAngle = 35) {
  const out = [];
  for (const p of parts) {
    const P = p.geometry.attributes.position.array, I = p.geometry.index.array, key = new Map(), vid = new Int32Array(P.length / 3);
    for (let v = 0; v < vid.length; v++) { const k = `${Math.round(P[v * 3] * 1e5)},${Math.round(P[v * 3 + 1] * 1e5)},${Math.round(P[v * 3 + 2] * 1e5)}`; let d = key.get(k); if (d === undefined) key.set(k, (d = v)); vid[v] = d; }
    const nT = I.length / 3, fn = new Float32Array(nT * 3), cen = new Float32Array(nT * 3), edges = new Map();
    for (let t = 0; t < nT; t++) {
      const a = I[t * 3] * 3, b = I[t * 3 + 1] * 3, c = I[t * 3 + 2] * 3;
      const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2], wx = P[c] - P[a], wy = P[c + 1] - P[a + 1], wz = P[c + 2] - P[a + 2];
      let x = uy * wz - uz * wy, y = uz * wx - ux * wz, z = ux * wy - uy * wx; const l = Math.hypot(x, y, z) || 1; fn.set([x / l, y / l, z / l], t * 3);
      for (let k = 0; k < 3; k++) cen[t * 3 + k] = (P[a + k] + P[b + k] + P[c + k]) / 3;
      for (let e = 0; e < 3; e++) { const i0 = vid[I[t * 3 + e]], i1 = vid[I[t * 3 + (e + 1) % 3]], k = i0 < i1 ? i0 + ',' + i1 : i1 + ',' + i0; const l2 = edges.get(k); if (l2) l2.push(t); else edges.set(k, [i0, i1, t]); }
    }
    for (const l of edges.values()) {
      if (l.length !== 4) continue;          // open or non-manifold edges: left out
      const [i0, i1, ta, tb] = l, d = fn[ta * 3] * fn[tb * 3] + fn[ta * 3 + 1] * fn[tb * 3 + 1] + fn[ta * 3 + 2] * fn[tb * 3 + 2], ang = (Math.acos(Math.max(-1, Math.min(1, d))) * 180) / Math.PI;
      if (ang < minAngle) continue;
      const mx = (P[i0 * 3] + P[i1 * 3]) / 2, my = (P[i0 * 3 + 1] + P[i1 * 3 + 1]) / 2, mz = (P[i0 * 3 + 2] + P[i1 * 3 + 2]) / 2;
      const side = fn[ta * 3] * (cen[tb * 3] - mx) + fn[ta * 3 + 1] * (cen[tb * 3 + 1] - my) + fn[ta * 3 + 2] * (cen[tb * 3 + 2] - mz);
      out.push(P[i0 * 3], P[i0 * 3 + 1], P[i0 * 3 + 2], P[i1 * 3], P[i1 * 3 + 1], P[i1 * 3 + 2], Math.min(1, (ang - minAngle) / 40), side < 0 ? 1 : -1);
    }
  }
  return Float32Array.from(out);
}

/** Visit every texel centre a triangle covers in UV space (size px): cb(x, y, w0, w1, w2). */
function raster(u, size, cb) {
  const X = [u[0] * size, u[2] * size, u[4] * size], Y = [u[1] * size, u[3] * size, u[5] * size];
  const area = (X[1] - X[0]) * (Y[2] - Y[0]) - (X[2] - X[0]) * (Y[1] - Y[0]); if (Math.abs(area) < 1e-12) return;
  const x0 = Math.max(0, Math.floor(Math.min(...X))), x1 = Math.min(size - 1, Math.ceil(Math.max(...X))), y0 = Math.max(0, Math.floor(Math.min(...Y))), y1 = Math.min(size - 1, Math.ceil(Math.max(...Y)));
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    const px = x + 0.5, py = y + 0.5;
    const w0 = ((X[1] - px) * (Y[2] - py) - (X[2] - px) * (Y[1] - py)) / area, w1 = ((X[2] - px) * (Y[0] - py) - (X[0] - px) * (Y[2] - py)) / area, w2 = 1 - w0 - w1;
    if (w0 < -1e-6 || w1 < -1e-6 || w2 < -1e-6) continue;
    cb(x, y, w0, w1, w2);
  }
}

/** Fill uncovered texels from covered neighbours, `n` rings out (so bilinear filtering never reaches empty texels). */
function dilate(img, mask, size, ch, n) {
  for (let r = 0; r < n; r++) {
    const add = [];
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      if (mask[y * size + x]) continue;
      let c = 0; const s = new Float32Array(ch);
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const xx = x + dx, yy = y + dy; if (xx < 0 || yy < 0 || xx >= size || yy >= size || !mask[yy * size + xx]) continue; c++; for (let k = 0; k < ch; k++) s[k] += img[(yy * size + xx) * ch + k]; }
      if (c) add.push([y * size + x, s.map((v) => v / c)]);
    }
    for (const [i, s] of add) { mask[i] = 1; img.set(s, i * ch); }
  }
}

export function bakeWear(built, settings = wearSettings(built.meta), { only = null } = {}) {   // only: texels of one part (a timed test bake), never cached
  if (!settings) return null;
  const t0 = performance.now(), size = built.uv2.size, tpm = built.uv2.texelsPerMetre;
  // The maps depend on shape and settings only, never on colour: a repaint reuses them. KILN_WEAR_CACHE=0 turns this off.
  const key = crypto.createHash('sha1').update(JSON.stringify([2, settings, size, built.uv2.padding]));
  for (const p of built.parts) { const g = p.geometry; for (const a of [g.attributes.position, g.attributes.normal, g.attributes.uv1, g.index]) if (a) key.update(Buffer.from(a.array.buffer, a.array.byteOffset, a.array.byteLength)); key.update('|'); }
  const cacheFile = only || process.env.KILN_WEAR_CACHE === '0' ? null : path.join(process.env.KILN_CACHE_DIR ? path.resolve(process.env.KILN_CACHE_DIR) : path.join(ROOT, 'out'), '.wear', key.digest('hex').slice(0, 20) + '.json');
  if (cacheFile && fs.existsSync(cacheFile)) { try { const c = JSON.parse(fs.readFileSync(cacheFile, 'utf8')), b = (x) => x && Buffer.from(x, 'base64'); return { png: b(c.png), edges: b(c.edges), settings: c.settings, stats: { ...c.stats, ms: Math.round(performance.now() - t0), cached: true } }; } catch { /* bake again */ } }
  const parts = built.parts.filter((p) => p.geometry.attributes.uv1);
  const big = Math.max(...built.bounds.max.toArray().map((v, i) => v - built.bounds.min.getComponent(i)), 1e-3);
  const radius = settings.radius ?? big * 0.25, width = Math.max(settings.width ?? big * 0.012, 2.5 / tpm), eps = big * 1e-4;
  // every triangle of the asset (cut-out cards too: they shade what is under them)
  let nt = 0; for (const p of built.parts) nt += p.geometry.index ? p.geometry.index.count / 3 : p.geometry.attributes.position.count / 3;
  const T = new Float32Array(nt * 9); let w = 0;
  for (const p of built.parts) { const P = p.geometry.attributes.position.array, I = p.geometry.index?.array, n = I ? I.length : P.length / 3; for (let i = 0; i < n; i++) { const v = I ? I[i] : i; T[w++] = P[v * 3]; T[w++] = P[v * 3 + 1]; T[w++] = P[v * 3 + 2]; } }
  const hit = makeBVH(T), E = sharpEdges(parts);
  // edge grid: cells of `reach` metres, each listing the edges near it
  const reach = width * 2.2, grid = new Map(), cell = (x) => Math.floor(x / reach);
  for (let e = 0; e < E.length / 8; e++) {
    const o = e * 8, lo = [0, 1, 2].map((k) => cell(Math.min(E[o + k], E[o + 3 + k]) - reach)), hi = [0, 1, 2].map((k) => cell(Math.max(E[o + k], E[o + 3 + k]) + reach));
    if ((hi[0] - lo[0] + 1) * (hi[1] - lo[1] + 1) * (hi[2] - lo[2] + 1) > 4096) continue;
    for (let x = lo[0]; x <= hi[0]; x++) for (let y = lo[1]; y <= hi[1]; y++) for (let z = lo[2]; z <= hi[2]; z++) { const k = x + ',' + y + ',' + z, l = grid.get(k); if (l) l.push(o); else grid.set(k, [o]); }
  }
  const edgeAt = (x, y, z) => {
    let cv = 0, cc = 0; const l = grid.get(cell(x) + ',' + cell(y) + ',' + cell(z)); if (!l) return [0, 0];
    for (const o of l) {
      const ax = E[o], ay = E[o + 1], az = E[o + 2], dx = E[o + 3] - ax, dy = E[o + 4] - ay, dz = E[o + 5] - az, L2 = dx * dx + dy * dy + dz * dz || 1e-12;
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy + (z - az) * dz) / L2)), d = Math.hypot(x - ax - dx * t, y - ay - dy * t, z - az - dz * t);
      if (E[o + 7] > 0) { if (d < width) cv = Math.max(cv, E[o + 6] * (1 - d / width) ** 1.5); }
      else if (d < width * 2.2) cc = Math.max(cc, E[o + 6] * (1 - d / (width * 2.2)) ** 2);
    }
    return [cv, cc];
  };
  // AO at half the texture size (at most 512), smoothed, then read back bilinearly
  const R = Math.min(512, size / 2), ao = new Float32Array(R * R), aoMask = new Uint8Array(R * R), S = settings.samples;
  const dirs = []; for (let i = 0; i < S; i++) { const a = (i + 0.5) / S, phi = i * 2.399963; dirs.push([Math.cos(phi) * Math.sqrt(a), Math.sin(phi) * Math.sqrt(a), Math.sqrt(1 - a)]); }   // cosine-weighted spiral
  let rays = 0;
  const each = (res, cb) => { for (const p of parts) { if (only && p.name !== only) continue; const g = p.geometry, P = g.attributes.position.array, N = g.attributes.normal.array, U = g.attributes.uv1.array, I = g.index.array; for (let t = 0; t < I.length; t += 3) { const a = I[t], b = I[t + 1], c = I[t + 2]; const uvs = [U[a * 2], U[a * 2 + 1], U[b * 2], U[b * 2 + 1], U[c * 2], U[c * 2 + 1]];
    raster(uvs, res, (x, y, w0, w1, w2) => { const at = (A, k, s) => A[a * s + k] * w0 + A[b * s + k] * w1 + A[c * s + k] * w2; let nx = at(N, 0, 3), ny = at(N, 1, 3), nz = at(N, 2, 3); const l = Math.hypot(nx, ny, nz) || 1; cb(x, y, at(P, 0, 3), at(P, 1, 3), at(P, 2, 3), nx / l, ny / l, nz / l); }); } } };
  if (settings.ao > 0) each(R, (x, y, px, py, pz, nx, ny, nz) => {
    const i = y * R + x; if (aoMask[i]) return;
    // tangent frame, turned per texel so neighbouring texels sample different directions
    const tx0 = Math.abs(nx) < 0.9 ? 1 : 0, ty0 = tx0 ? 0 : 1; let tx = ty0 * nz, ty = -tx0 * nz, tz = tx0 * ny - ty0 * nx; const tl = Math.hypot(tx, ty, tz); tx /= tl; ty /= tl; tz /= tl;
    const bx = ny * tz - nz * ty, by = nz * tx - nx * tz, bz = nx * ty - ny * tx, rot = ((x * 7 + y * 13) % 17) / 17 * Math.PI * 2, cr = Math.cos(rot), sr = Math.sin(rot);
    let open = 0; const ox = px + nx * eps, oy = py + ny * eps, oz = pz + nz * eps;
    for (const [a, b, c] of dirs) { const u = a * cr - b * sr, v = a * sr + b * cr, dx = tx * u + bx * v + nx * c, dy = ty * u + by * v + ny * c, dz = tz * u + bz * v + nz * c; if (!hit(ox, oy, oz, dx, dy, dz, radius)) open++; }
    rays += S; ao[i] = open / S; aoMask[i] = 1;
  });
  if (settings.ao > 0) { const sm = new Float32Array(ao); for (let y = 0; y < R; y++) for (let x = 0; x < R; x++) { if (!aoMask[y * R + x]) continue; let s = 0, c = 0; for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const xx = x + dx, yy = y + dy; if (xx >= 0 && yy >= 0 && xx < R && yy < R && aoMask[yy * R + xx]) { s += ao[yy * R + xx]; c++; } } sm[y * R + x] = s / c; } ao.set(sm); dilate(ao, aoMask, R, 1, 4); }
  const aoAt = (x, y) => { if (!(settings.ao > 0)) return 1; const fx = Math.max(0, Math.min(R - 1, (x + 0.5) * R / size - 0.5)), fy = Math.max(0, Math.min(R - 1, (y + 0.5) * R / size - 0.5)), x0 = Math.floor(fx), y0 = Math.floor(fy), x1 = Math.min(R - 1, x0 + 1), y1 = Math.min(R - 1, y0 + 1), u = fx - x0, v = fy - y0; return (ao[y0 * R + x0] * (1 - u) + ao[y0 * R + x1] * u) * (1 - v) + (ao[y1 * R + x0] * (1 - u) + ao[y1 * R + x1] * u) * v; };
  // full size: occlusion, edge mask, dirt mask
  const img = new Float32Array(size * size * 3).fill(1), mask = new Uint8Array(size * size);
  each(size, (x, y, px, py, pz) => {
    const i = y * size + x; if (mask[i]) return; mask[i] = 1;
    const [cv, cc] = edgeAt(px, py, pz), a = aoAt(x, y), dirt = Math.min(1, cc + 0.6 * Math.max(0, 0.6 - a));
    const occ = (1 - settings.ao * (1 - a ** 1.6)) * (1 - 0.85 * settings.dirt * dirt);
    img[i * 3] = Math.max(0, Math.min(1, occ)); img[i * 3 + 1] = cv; img[i * 3 + 2] = dirt;
  });
  dilate(img, mask, size, 3, Math.max(2, built.uv2.padding));
  for (let i = 0; i < size * size; i++) if (!mask[i]) { img[i * 3] = 1; img[i * 3 + 1] = 0; img[i * 3 + 2] = 0; }
  const png = new PNG({ width: size, height: size }), eg = new PNG({ width: size, height: size }), q = (v) => Math.round(Math.max(0, Math.min(1, v)) * 255);
  for (let i = 0; i < size * size; i++) {
    png.data[i * 4] = q(img[i * 3]); png.data[i * 4 + 1] = q(img[i * 3 + 1]); png.data[i * 4 + 2] = q(img[i * 3 + 2]); png.data[i * 4 + 3] = 255;
    const e = q(img[i * 3 + 1]); eg.data[i * 4] = eg.data[i * 4 + 1] = eg.data[i * 4 + 2] = e; eg.data[i * 4 + 3] = 255;
  }
  const baked = { png: PNG.sync.write(png), edges: settings.edges > 0 && E.length ? PNG.sync.write(eg) : null, settings: { ...settings, radius: +radius.toFixed(4), width: +width.toFixed(4) }, stats: { size, aoSize: R, rays, sharpEdges: E.length / 8, ms: Math.round(performance.now() - t0) } };
  if (cacheFile) { try { fs.mkdirSync(path.dirname(cacheFile), { recursive: true }); fs.writeFileSync(cacheFile, JSON.stringify({ png: baked.png.toString('base64'), edges: baked.edges?.toString('base64') || null, settings: baked.settings, stats: baked.stats })); } catch { /* no cache */ } }
  return baked;
}
