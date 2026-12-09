/**
 * The tiling reviewer: numbers for what makes a tiling texture read as cheap.
 *
 * - seams       the jump across the tile's edge against the jump between any two neighbouring pixels (1.0 = no seam)
 * - repeat      how strong the tile's large shapes are, in L* (lightness) units. A tile is invisible when repeated
 *               only if nothing in it is big and distinct; these are the shapes that line up into a grid.
 *                 plain    wavelengths of half a tile or more, seen from above
 *                 grazing  the same along one axis while the other is squeezed five times, as the chase camera sees ground
 * - structure   how much of the detail is pixel-level noise (uniform noise reads as cheap)
 * - contrast    the spread of lightness (p5 to p95): too flat reads as plastic, too wide as busy
 * - palette     how close the colours sit to a reference picture's colours (CIE76 distance in Lab, lightness half-weighted,
 *               because a reference is a lit picture and a texture is not)
 * - normal      the mean tilt of the normal map: nearly flat does nothing, very steep looks crunchy
 * Each check scores up to its weight; the total is out of 100.
 */
import fs from 'node:fs';
import { halve } from './bake.js';

const s2l = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
function lab(r, g, b) {
  const R = s2l(r), G = s2l(g), B = s2l(b);
  const x = (0.4124 * R + 0.3576 * G + 0.1805 * B) / 0.95047, y = 0.2126 * R + 0.7152 * G + 0.0722 * B, z = (0.0193 * R + 0.1192 * G + 0.9505 * B) / 1.08883;
  const f = (t) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116), fx = f(x), fy = f(y), fz = f(z);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}
const pct = (arr, p) => { const s = Float64Array.from(arr).sort(); return s[Math.min(s.length - 1, Math.floor(p * (s.length - 1)))]; };
const lin = (x, good, bad) => Math.max(0, Math.min(1, (bad - x) / (bad - good)));

/** Lightness (L*) of a colour map at size n (wrap-filtered down). */
function lightness(color, N, n) {
  let c = color, s = N; while (s > n) { c = halve(c, s, 3); s /= 2; }
  const L = new Float64Array(s * s); for (let i = 0; i < s * s; i++) L[i] = lab(c[i * 3], c[i * 3 + 1], c[i * 3 + 2])[0];
  return { L, n: s, c };
}

/** Variance (in L*^2) carried by the listed whole-tile frequencies. */
function bandVariance(L, n, kxMax, kyMax) {
  const mean = L.reduce((a, b) => a + b, 0) / L.length, P = n * n, K = Math.max(kxMax, kyMax);
  // row transforms G[y][kx] for kx in -kxMax..kxMax
  const G = Array.from({ length: n }, () => new Float64Array((2 * kxMax + 1) * 2));
  for (let y = 0; y < n; y++) for (let kx = -kxMax; kx <= kxMax; kx++) {
    let re = 0, im = 0; for (let x = 0; x < n; x++) { const a = (-2 * Math.PI * kx * x) / n, f = L[y * n + x] - mean; re += f * Math.cos(a); im += f * Math.sin(a); }
    G[y][(kx + kxMax) * 2] = re; G[y][(kx + kxMax) * 2 + 1] = im;
  }
  let pow = 0;
  for (let kx = -kxMax; kx <= kxMax; kx++) for (let ky = -kyMax; ky <= kyMax; ky++) {
    if (!kx && !ky) continue;
    let re = 0, im = 0;
    for (let y = 0; y < n; y++) { const a = (-2 * Math.PI * ky * y) / n, c = Math.cos(a), s = Math.sin(a), gr = G[y][(kx + kxMax) * 2], gi = G[y][(kx + kxMax) * 2 + 1]; re += gr * c - gi * s; im += gr * s + gi * c; }
    pow += re * re + im * im;
  }
  void K;
  return pow / (P * P);
}

/** The jump across the tile's edge, ranked against the jump across every line inside the tile. 1 = an ordinary line; a seam stands far above them all. */
function seamRatio(arr, N, ch) {
  const col = (x0, x1) => { let s = 0; for (let k = 0; k < N; k++) for (let c = 0; c < ch; c++) s += Math.abs(arr[(k * N + x1) * ch + c] - arr[(k * N + x0) * ch + c]); return s; };
  const row = (y0, y1) => { let s = 0; for (let k = 0; k < N; k++) for (let c = 0; c < ch; c++) s += Math.abs(arr[(y1 * N + k) * ch + c] - arr[(y0 * N + k) * ch + c]); return s; };
  const cols = [], rows = []; for (let m = 1; m < N; m++) { cols.push(col(m - 1, m)); rows.push(row(m - 1, m)); }
  const top = (a) => a.sort((x, y) => x - y)[Math.floor(a.length * 0.98)] || 1e-6;
  return Math.max(col(N - 1, 0) / top(cols), row(N - 1, 0) / top(rows));
}

/** Colours of a reference picture: k-means in Lab over a downsampled copy (optional region as fractions [x0, y0, x1, y1]). */
export async function referenceColours(image, region, k = 14) {
  const { getSharp } = await import('./bake.js'), sharp = await getSharp();
  if (!sharp || !fs.existsSync(image)) return null;
  const meta = await sharp(image).metadata(), [x0, y0, x1, y1] = region || [0, 0, 1, 1];
  const left = Math.round(x0 * meta.width), top = Math.round(y0 * meta.height), width = Math.max(8, Math.round((x1 - x0) * meta.width)), height = Math.max(8, Math.round((y1 - y0) * meta.height));
  const { data, info } = await sharp(image).extract({ left, top, width, height }).resize(160, Math.max(8, Math.round((160 * height) / width))).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const px = []; for (let i = 0; i < info.width * info.height; i++) px.push(lab(data[i * 3] / 255, data[i * 3 + 1] / 255, data[i * 3 + 2] / 255));
  px.sort((a, b) => a[0] - b[0]);
  let C = Array.from({ length: k }, (_, i) => px[Math.floor(((i + 0.5) / k) * px.length)].slice());
  for (let it = 0; it < 12; it++) {
    const sum = C.map(() => [0, 0, 0, 0]);
    for (const p of px) { let bi = 0, bd = 1e9; C.forEach((c, i) => { const d = (p[0] - c[0]) ** 2 + (p[1] - c[1]) ** 2 + (p[2] - c[2]) ** 2; if (d < bd) { bd = d; bi = i; } }); const s = sum[bi]; s[0] += p[0]; s[1] += p[1]; s[2] += p[2]; s[3]++; }
    C = C.map((c, i) => (sum[i][3] ? [sum[i][0] / sum[i][3], sum[i][1] / sum[i][3], sum[i][2] / sum[i][3]] : c));
  }
  return C;
}

/** Reviews a baked variant (float maps from bake.js). ref: { image, region } or null. */
export async function reviewSurface(maps, { ref = null, tile = 4 } = {}) {
  const N = maps.N, out = { checks: {}, notes: [] };
  // seams
  const seam = Math.max(seamRatio(maps.color, N, 3), seamRatio(maps.height, N, 1));
  out.checks.seams = { value: +seam.toFixed(2), weight: 15, score: 15 * lin(seam, 1.1, 1.8), says: seam <= 1.1 ? 'no seam' : 'the tile edge jumps more than any line inside it' };
  // repeat
  const { L: L128 } = lightness(maps.color, N, 128);
  const plain = Math.sqrt(bandVariance(L128, 128, 2, 2));
  const graze = Math.sqrt(Math.max(bandVariance(L128, 128, 2, 10), bandVariance(L128, 128, 10, 2)));
  out.checks.repeat = { value: +plain.toFixed(2), unit: 'L*', weight: 15, score: 15 * lin(plain, 1.5, 5), says: plain <= 2.2 ? 'few large shapes to line up' : plain <= 3.5 ? 'faint large shapes: use stochastic tiling on big areas' : 'large distinct shapes: the repeat will show without stochastic tiling' };
  out.checks.repeatGrazing = { value: +graze.toFixed(2), unit: 'L*', weight: 15, score: 15 * lin(graze, 2.5, 7), says: graze <= 3.6 ? 'holds at a grazing angle' : 'bands may line up at a grazing angle' };
  // structure: share of the variance in pixel-level noise
  const { L: L512, n: n512 } = lightness(maps.color, N, Math.min(N, 512));
  const mean = L512.reduce((a, b) => a + b, 0) / L512.length;
  let vt = 0, vh = 0;
  for (let y = 0; y < n512; y++) for (let x = 0; x < n512; x++) {
    const i = y * n512 + x, nb = (L512[y * n512 + ((x + 1) % n512)] + L512[y * n512 + ((x + n512 - 1) % n512)] + L512[((y + 1) % n512) * n512 + x] + L512[((y + n512 - 1) % n512) * n512 + x]) / 4;
    vt += (L512[i] - mean) ** 2; vh += (L512[i] - nb) ** 2;
  }
  const hf = vh / Math.max(1e-6, vt);
  out.checks.structure = { value: +hf.toFixed(3), weight: 15, score: 15 * lin(hf, 0.06, 0.3), says: hf <= 0.1 ? 'detail is shapes, not grain' : hf <= 0.2 ? 'some pixel-level busyness' : 'much of the detail is pixel noise (reads as cheap)' };
  // contrast
  const spread = pct(L512, 0.95) - pct(L512, 0.05);
  const cScore = spread < 10 ? lin(-spread, -10, -3) : spread > 45 ? lin(spread, 45, 65) : 1;
  out.checks.contrast = { value: +spread.toFixed(1), unit: 'L* p5-p95', weight: 15, score: 15 * cScore, says: spread < 10 ? 'flat' : spread > 45 ? 'busy' : 'in range' };
  // normal
  let tilt = 0; for (let i = 0; i < N * N; i++) tilt += Math.hypot(maps.normal[i * 3], maps.normal[i * 3 + 1]); tilt /= N * N;
  const nScore = tilt < 0.03 ? lin(-tilt, -0.03, -0.005) : tilt > 0.45 ? lin(tilt, 0.45, 0.75) : 1;
  out.checks.normal = { value: +tilt.toFixed(3), weight: 10, score: 10 * nScore, says: tilt < 0.03 ? 'nearly flat' : tilt > 0.45 ? 'very steep' : 'in range' };
  // palette fit
  if (ref?.image) {
    const C = await referenceColours(ref.image, ref.region);
    if (C) {
      const { c: c64, n: n64 } = (() => { let c = maps.color, s = N; while (s > 64) { c = halve(c, s, 3); s /= 2; } return { c, n: s }; })();
      const ds = [];
      for (let i = 0; i < n64 * n64; i++) { const p = lab(c64[i * 3], c64[i * 3 + 1], c64[i * 3 + 2]); let bd = 1e9; for (const r of C) bd = Math.min(bd, Math.sqrt(0.25 * (p[0] - r[0]) ** 2 + (p[1] - r[1]) ** 2 + (p[2] - r[2]) ** 2)); ds.push(bd); }
      const m = ds.reduce((a, b) => a + b, 0) / ds.length;
      out.checks.palette = { value: +m.toFixed(1), unit: 'mean distance', p90: +pct(ds, 0.9).toFixed(1), weight: 15, score: 15 * lin(m, 8, 25), says: m <= 8 ? 'sits in the reference colours' : m <= 15 ? 'near the reference colours' : 'off the reference colours', ref: { image: ref.image, region: ref.region || null } };
    }
  }
  const got = Object.values(out.checks), max = got.reduce((a, c) => a + c.weight, 0);
  for (const c of got) c.score = +c.score.toFixed(1);
  out.score = Math.round((got.reduce((a, c) => a + c.score, 0) / max) * 100);
  out.notes.push(`tile ${tile} m; repeat numbers are lightness differences (L*), about 1 is the smallest a person sees on a large flat area`);
  if (!out.checks.palette) out.notes.push('no reference picture: palette fit not checked (meta.ref = { image, region })');
  return out;
}

export function reviewLines(r) {
  return Object.entries(r.checks).map(([k, c]) => `${c.score >= c.weight * 0.7 ? 'ok  ' : 'warn'} ${k.padEnd(13)} ${String(c.value).padStart(6)} ${c.unit ? c.unit.padEnd(16) : ''.padEnd(16)} ${c.score}/${c.weight}  ${c.says}`);
}
