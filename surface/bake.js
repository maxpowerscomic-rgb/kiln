/**
 * Surface recipe -> a matched, seamless tiling set: base colour, normal, roughness, height and
 * ambient occlusion (plus `orh`, the last three packed into one image for games), per variant,
 * at every size asked for. Pure Node: no GPU. Maps are drawn once at the largest size and
 * filtered down with wrap-around, so smaller sizes stay seamless and match the large ones.
 *
 * A recipe is a module in surfaces/:
 *   export const meta = { name, tile: 4, sizes: [1024, 512], variants: 3, seed: 1, bump: 1, ao: 1 }
 *   export const palette = { light: '#f3c99a', shadow: '#b8787a', ... }
 *   export default (k) => ({ layers: [ { color, height, rough, mask, mode }, ... ], shade: { cavity, crest, amount } })
 * See SURFACES.md for the whole format.
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { CTX, beginBake, lift, paintOf, setPalette, makeKit, boxBlur, smooth, toHex } from './ops.js';

const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
const wrapI = (i, p) => ((i % p) + p) % p;
const s2l = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const l2s = (c) => (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055);

export const MAPS = ['color', 'normal', 'roughness', 'height', 'ao', 'orh'];

export async function loadRecipe(file) {
  const abs = path.resolve(file), mod = await import(pathToFileURL(abs).href + '?t=' + Date.now());
  const name = path.basename(abs).replace(/\.surface\.kiln\.js$|\.kiln\.js$|\.js$/, '');
  const meta = { name, tile: 4, sizes: [1024, 512], variants: 2, seed: 1, bump: 1, ao: 1, rotate: true, roughness: 0.8, ...(mod.meta || {}) };
  meta.sizes = [...new Set(meta.sizes.map(Number))].sort((a, b) => b - a);
  for (const s of meta.sizes) if (!(s >= 16 && (s & (s - 1)) === 0)) throw new Error(`sizes must be powers of two (got ${s})`);
  if (typeof mod.default !== 'function') throw new Error(`${path.basename(abs)} needs  export default (k) => ({ layers: [...] })`);
  return { abs, meta, palette: mod.palette || {}, make: mod.default };
}

/** Bakes one variant at size N. Returns float maps. */
export function bakeVariant(recipe, variant, N) {
  const { meta, palette } = recipe, seed = meta.seed * 1000 + variant;
  setPalette(palette);
  const k = makeKit(seed);
  k.palette = palette; k.variant = variant; k.tile = meta.tile;
  const def = recipe.make(k);
  if (!def || !Array.isArray(def.layers) || !def.layers.length) throw new Error('A recipe returns { layers: [ ... ] } with at least one layer');
  beginBake(N);
  const layers = def.layers.filter(Boolean).map((l, i) => {
    if (l.color === undefined && l.height === undefined && l.rough === undefined) throw new Error(`layer ${i + 1}${l.name ? ` (${l.name})` : ''} sets none of color, height, rough`);
    if (l.mode && !['add', 'max', 'set', 'min'].includes(l.mode)) throw new Error(`layer ${l.name || i + 1}: mode is add, max, min or set (got "${l.mode}")`);
    return { name: l.name || `layer ${i + 1}`, mask: lift(l.mask ?? 1).fn, opacity: l.opacity ?? 1, color: l.color === undefined ? null : paintOf(l.color).fn, height: l.height === undefined ? null : lift(l.height).fn, rough: l.rough === undefined ? null : lift(l.rough).fn, mode: l.mode || 'add' };
  });
  const P = N * N, C = new Float32Array(P * 3), H = new Float32Array(P), R = new Float32Array(P).fill(meta.roughness), cover = layers.map(() => 0);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const u = (x + 0.5) / N, v = (y + 0.5) / N, i = y * N + x;
    for (let L = 0; L < layers.length; L++) {
      const l = layers[L], a = clamp01(l.mask(u, v)) * l.opacity;
      if (a <= 0) continue;
      cover[L] += a;
      if (l.color) { const c = l.color(u, v); for (let ch = 0; ch < 3; ch++) C[i * 3 + ch] += (c[ch] - C[i * 3 + ch]) * a; }
      if (l.height) { const h = l.height(u, v); H[i] = l.mode === 'add' ? H[i] + h * a : l.mode === 'max' ? H[i] + (Math.max(H[i], h) - H[i]) * a : l.mode === 'min' ? H[i] + (Math.min(H[i], h) - H[i]) * a : H[i] + (h - H[i]) * a; }
      if (l.rough) R[i] += (l.rough(u, v) - R[i]) * a;
    }
  }
  const pxM = meta.tile / N;          // metres per pixel
  // Painted light and shade from the shape itself: cavities take a coloured shadow, crests a highlight (never grey or black).
  const sh = def.shade || {};
  if (sh.cavity || sh.crest) {
    const r = Math.max(1, Math.round((sh.radius ?? 0.012) * N)), hb = boxBlur(H.slice(), N, r, 3), d = new Float32Array(P);
    for (let i = 0; i < P; i++) d[i] = H[i] - hb[i];
    const sorted = Float32Array.from(d, Math.abs).sort(), scale = sorted[Math.floor(P * 0.97)] || 1e-6;
    const cav = sh.cavity ? paintOf(sh.cavity).at(0, 0) : null, cr = sh.crest ? paintOf(sh.crest).at(0, 0) : null, amt = sh.amount ?? 0.5, cAmt = sh.crestAmount ?? amt * 0.6;
    for (let i = 0; i < P; i++) {
      const t = d[i] / scale;
      if (cav && t < 0) { const w = smooth(0.08, 1, -t) * amt; for (let ch = 0; ch < 3; ch++) C[i * 3 + ch] += (cav[ch] - C[i * 3 + ch]) * w; }
      if (cr && t > 0) { const w = smooth(0.15, 1, t) * cAmt; for (let ch = 0; ch < 3; ch++) C[i * 3 + ch] += (cr[ch] - C[i * 3 + ch]) * w; }
    }
  }
  // Ambient occlusion from the height: how far the surroundings rise above each point, at three reaches.
  const A = new Float32Array(P).fill(1);
  if (meta.ao > 0) {
    const reaches = [0.004, 0.012, 0.035], acc = new Float32Array(P);
    for (const rr of reaches) {
      const r = Math.max(1, Math.round(rr * N)), hb = boxBlur(H.slice(), N, r, 2), rm = r * pxM;
      for (let i = 0; i < P; i++) acc[i] += Math.max(0, Math.atan((hb[i] - H[i]) / rm)) / (Math.PI / 4);
    }
    for (let i = 0; i < P; i++) A[i] = clamp01(1 - (acc[i] / reaches.length) * meta.ao * 1.6);
  }
  // Normal from the height, OpenGL convention (+Y green, as Three.js expects), v up the image.
  const Nm = new Float32Array(P * 3), bump = meta.bump;
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const i = y * N + x, sx = (H[y * N + wrapI(x + 1, N)] - H[y * N + wrapI(x - 1, N)]) / (2 * pxM), sRow = (H[wrapI(y + 1, N) * N + x] - H[wrapI(y - 1, N) * N + x]) / (2 * pxM);
    let nx = -sx * bump, ny = sRow * bump, nz = 1; const l = Math.hypot(nx, ny, nz); nx /= l; ny /= l; nz /= l;
    Nm[i * 3] = nx; Nm[i * 3 + 1] = ny; Nm[i * 3 + 2] = nz;
  }
  let hMin = Infinity, hMax = -Infinity; for (const h of H) { hMin = Math.min(hMin, h); hMax = Math.max(hMax, h); }
  const Hn = new Float32Array(P); for (let i = 0; i < P; i++) Hn[i] = (H[i] - hMin) / (hMax - hMin || 1);
  for (let i = 0; i < P * 3; i++) C[i] = clamp01(C[i]);
  for (let i = 0; i < P; i++) R[i] = clamp01(R[i]);
  return { N, color: C, normal: Nm, roughness: R, height: Hn, ao: A, heightRange: [hMin, hMax], coverage: layers.map((l, i) => ({ name: l.name, share: +(cover[i] / P).toFixed(3) })) };
}

/** Halves a float map (c channels) with a [1 3 3 1] filter that wraps, so the smaller map stays seamless. */
export function halve(src, N, c) {
  const M = N / 2, out = new Float32Array(M * M * c), w = [1, 3, 3, 1];
  for (let y = 0; y < M; y++) for (let x = 0; x < M; x++) for (let ch = 0; ch < c; ch++) {
    let s = 0;
    for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) s += w[i] * w[j] * src[(wrapI(2 * y - 1 + j, N) * N + wrapI(2 * x - 1 + i, N)) * c + ch];
    out[(y * M + x) * c + ch] = s / 64;
  }
  return out;
}

/** Reduces a baked variant to size M (a power of two below its size). */
export function resize(maps, M) {
  let cur = maps;
  while (cur.N > M) {
    const N = cur.N, nm = halve(cur.normal, N, 3);
    for (let i = 0; i < nm.length; i += 3) { const l = Math.hypot(nm[i], nm[i + 1], nm[i + 2]) || 1; nm[i] /= l; nm[i + 1] /= l; nm[i + 2] /= l; }
    cur = { ...cur, N: N / 2, color: halveLinear(cur.color, N), normal: nm, roughness: halve(cur.roughness, N, 1), height: halve(cur.height, N, 1), ao: halve(cur.ao, N, 1) };
  }
  return cur;
}
function halveLinear(c, N) { const lin = c.map(s2l), h = halve(lin, N, 3); return h.map(l2s); }

/** 8-bit pixel buffers for each map: RGB for colour, normal and orh; one channel for the rest. */
export function toBytes(m) {
  const P = m.N * m.N, b = (x) => Math.round(clamp01(x) * 255);
  const color = new Uint8Array(P * 3), normal = new Uint8Array(P * 3), orh = new Uint8Array(P * 3), roughness = new Uint8Array(P), height = new Uint8Array(P), ao = new Uint8Array(P);
  for (let i = 0; i < P; i++) {
    for (let ch = 0; ch < 3; ch++) { color[i * 3 + ch] = b(m.color[i * 3 + ch]); normal[i * 3 + ch] = b(m.normal[i * 3 + ch] * 0.5 + 0.5); }
    roughness[i] = b(m.roughness[i]); height[i] = b(m.height[i]); ao[i] = b(m.ao[i]);
    orh[i * 3] = ao[i]; orh[i * 3 + 1] = roughness[i]; orh[i * 3 + 2] = height[i];
  }
  return { color, normal, roughness, height, ao, orh };
}
export const CHANNELS = { color: 3, normal: 3, orh: 3, roughness: 1, height: 1, ao: 1 };

/** Averages used for distance fade: the colour (linear average, written as sRGB hex), roughness, occlusion. */
export function means(m) {
  const P = m.N * m.N, c = [0, 0, 0]; let r = 0, a = 0;
  for (let i = 0; i < P; i++) { for (let ch = 0; ch < 3; ch++) c[ch] += s2l(m.color[i * 3 + ch]); r += m.roughness[i]; a += m.ao[i]; }
  return { color: toHex(c.map((x) => l2s(x / P))), roughness: +(r / P).toFixed(3), ao: +(a / P).toFixed(3) };
}

// ---------------------------------------------------------------- image files
let sharpMod;
/** sharp (WebP and image reading) if it can be found from Kiln; Kiln does not add it as a dependency. */
export async function getSharp() {
  if (sharpMod !== undefined) return sharpMod;
  try { sharpMod = (await import('sharp')).default; } catch { sharpMod = null; }
  return sharpMod;
}
export async function writePNG(file, bytes, N, ch) {
  const { PNG } = await import('pngjs'), png = new PNG({ width: N, height: N }), P = N * N;
  for (let i = 0; i < P; i++) { for (let k = 0; k < 3; k++) png.data[i * 4 + k] = bytes[i * ch + (ch === 1 ? 0 : k)]; png.data[i * 4 + 3] = ch === 4 ? bytes[i * 4 + 3] : 255; }
  fs.writeFileSync(file, PNG.sync.write(png));
  return file;
}
/** WebP through sharp, else the cwebp command, else none (PNG only). Returns the file or null. */
export async function writeWebP(file, bytes, N, ch, quality = 88, { lossless = false } = {}) {
  const sharp = await getSharp();
  if (sharp) {
    await sharp(Buffer.from(bytes), { raw: { width: N, height: N, channels: ch === 1 ? 1 : ch } }).webp({ quality, lossless, effort: 5, smartSubsample: true, alphaQuality: 100 }).toFile(file);
    return file;
  }
  try {
    const { spawnSync } = await import('node:child_process'), tmp = file + '.tmp.png';
    await writePNG(tmp, bytes, N, ch);
    const r = spawnSync('cwebp', ['-quiet', '-q', String(quality), ...(lossless ? ['-lossless'] : []), tmp, '-o', file]);
    fs.rmSync(tmp, { force: true });
    return r.status === 0 ? file : null;
  } catch { return null; }
}
export const QUALITY = { color: 86, normal: 90, orh: 86, roughness: 84, height: 88, ao: 84 };
