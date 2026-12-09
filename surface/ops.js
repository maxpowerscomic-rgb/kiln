/**
 * Surface operators: the vocabulary of a surface recipe (surfaces/<id>.surface.kiln.js).
 *
 * Every operator is periodic on the unit tile, so anything built from them tiles with no seam
 * by construction: frequencies are whole numbers per tile, cell grids wrap, and stamps (pebbles,
 * scratches) that cross an edge are drawn again on the other side. Every operator is seeded, so a
 * recipe gives the same picture every time for the same seed, at any size.
 *
 * A Field is a number at each point (u, v) of the tile, both 0..1 with v running down the image.
 * Most operators return 0..1. Fields chain: noise({ scale: 4 }).warp({ amount: 0.05 }).threshold(0.4, 0.6).mul(0.8)
 *
 * Fields are lazy functions, except where an operator needs the whole picture (stamps, blur,
 * norm): those are drawn once per bake at the bake's resolution and then sampled with wrap-around.
 */

// ---------------------------------------------------------------- bake context
/** The bake in progress: its size in pixels. Raster fields are drawn at this size and cached per bake. */
export const CTX = { N: 512, id: 0, kitSeed: 1, kitN: 0 };
/** A fresh seed for an operator called without one (keeps every warp in a recipe different, and different per variant). */
export const nextSeed = () => (CTX.kitSeed * 7919 + (++CTX.kitN) * 104729) % 2147483647;
export function beginBake(N) { CTX.N = N; CTX.id++; }

// ---------------------------------------------------------------- hashing
/** Integer hash of up to three ints to [0, 1). */
export function hash3(x, y, s) {
  let h = Math.imul(x | 0, 0x27d4eb2d) ^ Math.imul(y | 0, 0x165667b1) ^ Math.imul(s | 0, 0x9e3779b9);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b); h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
/** A small seeded random number generator (mulberry32). */
export function rng(seed) { let a = seed >>> 0 || 1; return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const wrapI = (i, p) => ((i % p) + p) % p;
const fract = (x) => x - Math.floor(x);
const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
export const smooth = (a, b, x) => { const t = clamp01((x - a) / (b - a || 1e-9)); return t * t * (3 - 2 * t); };
const intAtLeast1 = (x) => Math.max(1, Math.round(x));

// ---------------------------------------------------------------- the Field type
export class Field {
  constructor(fn) { this.fn = fn; }
  at(u, v) { return this.fn(u, v); }
  map(g) { const f = this.fn; return new Field((u, v) => g(f(u, v), u, v)); }
  add(b) { const f = this.fn, g = lift(b).fn; return new Field((u, v) => f(u, v) + g(u, v)); }
  sub(b) { const f = this.fn, g = lift(b).fn; return new Field((u, v) => f(u, v) - g(u, v)); }
  mul(b) { const f = this.fn, g = lift(b).fn; return new Field((u, v) => f(u, v) * g(u, v)); }
  max(b) { const f = this.fn, g = lift(b).fn; return new Field((u, v) => Math.max(f(u, v), g(u, v))); }
  min(b) { const f = this.fn, g = lift(b).fn; return new Field((u, v) => Math.min(f(u, v), g(u, v))); }
  /** Screen: brightens, never past 1. */
  screen(b) { const f = this.fn, g = lift(b).fn; return new Field((u, v) => 1 - (1 - f(u, v)) * (1 - g(u, v))); }
  /** Mix toward b by t (a field or number). */
  mix(b, t) { const f = this.fn, g = lift(b).fn, k = lift(t).fn; return new Field((u, v) => { const w = k(u, v); return f(u, v) * (1 - w) + g(u, v) * w; }); }
  invert() { return this.map((x) => 1 - x); }
  abs() { return this.map(Math.abs); }
  pow(p) { return this.map((x) => Math.pow(Math.max(0, x), p)); }
  clamp(a = 0, b = 1) { return this.map((x) => Math.min(b, Math.max(a, x))); }
  /** Maps lo..hi onto 0..1 (clamped). */
  remap(lo, hi) { return this.map((x) => clamp01((x - lo) / (hi - lo || 1e-9))); }
  /** Maps 0..1 onto a..b. */
  range(a, b) { return this.map((x) => a + (b - a) * x); }
  /** A soft step from 0 below a to 1 above b. */
  threshold(a, b = a + 0.02) { return this.map((x) => smooth(a, b, x)); }
  /** A band: 1 between a and b, soft by `soft`. */
  band(a, b, soft = 0.02) { return this.map((x) => smooth(a - soft, a + soft, x) * (1 - smooth(b - soft, b + soft, x))); }
  /** Painterly posterising: n flat steps joined by soft ramps (soft 0 = hard steps, 1 = no steps). */
  steps(n, soft = 0.25) { return this.map((x) => { const y = x * n, i = Math.floor(y), f = y - i, s = smooth(0.5 - soft / 2, 0.5 + soft / 2, f); return Math.min(1, (i + (soft >= 1 ? f : s)) / n); }); }
  /** Domain warp: moves where this field is read by a periodic noise (or by two fields [dx, dy]). */
  warp(opts = {}) {
    const f = this.fn;
    if (Array.isArray(opts)) { const [dx, dy] = opts.map((o) => lift(o).fn); return new Field((u, v) => f(u + dx(u, v), v + dy(u, v))); }
    const { amount = 0.04, scale = 3, octaves = 3, seed = nextSeed() } = opts;
    const nx = noise({ scale, octaves, seed: seed + 101 }).fn, ny = noise({ scale, octaves, seed: seed + 202 }).fn;
    return new Field((u, v) => f(u + (nx(u, v) - 0.5) * 2 * amount, v + (ny(u, v) - 0.5) * 2 * amount));
  }
  /** Tiles the field n times inside the tile (n whole, so it stays seamless). */
  repeat(n = 2, m = n) { const f = this.fn; n = intAtLeast1(n); m = intAtLeast1(m); return new Field((u, v) => f(fract(u * n), fract(v * m))); }
  /** Shifts the field (wraps). */
  shift(du, dv = 0) { const f = this.fn; return new Field((u, v) => f(fract(u + du), fract(v + dv))); }
  /** Draws the field at the bake's size and samples that picture (needed before blur and norm; speeds up a field used many times). */
  cache() { return raster((N) => { const a = new Float32Array(N * N); for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) a[y * N + x] = this.fn((x + 0.5) / N, (y + 0.5) / N); return a; }); }
  /** Soft blur; radius is a fraction of the tile. Wraps at the edges. */
  blur(radius = 0.01) { const src = this.cache(); return raster((N) => { const a = src.pixels(N).slice(); boxBlur(a, N, Math.max(1, Math.round(radius * N)), 3); return a; }); }
  /** Stretches the field to fill 0..1 between its lo and hi percentiles, so a recipe's numbers mean the same thing whatever the noise does. */
  norm(lo = 0.01, hi = 0.99) {
    const src = this.cache();
    return raster((N) => { const a = src.pixels(N).slice(), s = Float32Array.from(a).sort(), l = s[Math.floor(lo * (s.length - 1))], h = s[Math.floor(hi * (s.length - 1))]; for (let i = 0; i < a.length; i++) a[i] = clamp01((a[i] - l) / (h - l || 1e-9)); return a; });
  }
}
export const lift = (x) => (x instanceof Field ? x : new Field(typeof x === 'function' ? x : () => +x));
export const constant = (x) => new Field(() => x);

/** A field drawn as a whole picture once per bake (stamps, blurs), sampled bilinearly with wrap-around. */
export function raster(draw) {
  let key = -1, N = 0, data = null;
  const pixels = (n = CTX.N) => { if (key !== CTX.id || N !== n) { N = n; key = CTX.id; data = draw(n); } return data; };
  const f = new Field((u, v) => {
    const a = pixels(), n = N, x = u * n - 0.5, y = v * n - 0.5, x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0;
    const i0 = wrapI(x0, n), i1 = wrapI(x0 + 1, n), j0 = wrapI(y0, n) * n, j1 = wrapI(y0 + 1, n) * n;
    return (a[j0 + i0] * (1 - fx) + a[j0 + i1] * fx) * (1 - fy) + (a[j1 + i0] * (1 - fx) + a[j1 + i1] * fx) * fy;
  });
  f.pixels = pixels;
  return f;
}

/** In-place box blur with wrap-around, `passes` times (3 passes is close to a gaussian). */
export function boxBlur(a, N, r, passes = 3) {
  const tmp = new Float32Array(N), w = 2 * r + 1;
  for (let p = 0; p < passes; p++) {
    for (let y = 0; y < N; y++) {           // rows
      const row = y * N; let s = 0;
      for (let k = -r; k <= r; k++) s += a[row + wrapI(k, N)];
      for (let x = 0; x < N; x++) { tmp[x] = s / w; s += a[row + wrapI(x + r + 1, N)] - a[row + wrapI(x - r, N)]; }
      a.set(tmp, row);
    }
    for (let x = 0; x < N; x++) {           // columns
      let s = 0;
      for (let k = -r; k <= r; k++) s += a[wrapI(k, N) * N + x];
      for (let y = 0; y < N; y++) { tmp[y] = s / w; s += a[wrapI(y + r + 1, N) * N + x] - a[wrapI(y - r, N) * N + x]; }
      for (let y = 0; y < N; y++) a[y * N + x] = tmp[y];
    }
  }
  return a;
}

// ---------------------------------------------------------------- noise
const GR = 64, GX = new Float32Array(GR), GY = new Float32Array(GR);
for (let i = 0; i < GR; i++) { GX[i] = Math.cos((i / GR) * Math.PI * 2); GY[i] = Math.sin((i / GR) * Math.PI * 2); }
/** Periodic gradient noise, about -1..1, period px by py lattice cells. */
function grad(i, j, px, py, s, dx, dy) {
  i = i % px; if (i < 0) i += px; j = j % py; if (j < 0) j += py;
  let h = Math.imul(i, 0x27d4eb2d) ^ Math.imul(j, 0x165667b1) ^ Math.imul(s | 0, 0x9e3779b9);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b); h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35); h = ((h ^ (h >>> 16)) >>> 26) & 63;
  return GX[h] * dx + GY[h] * dy;
}
function perlin(x, y, px, py, s) {
  const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy;
  const ux = fx * fx * fx * (fx * (fx * 6 - 15) + 10), uy = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
  const a = grad(ix, iy, px, py, s, fx, fy), b = grad(ix + 1, iy, px, py, s, fx - 1, fy), c = grad(ix, iy + 1, px, py, s, fx, fy - 1), d = grad(ix + 1, iy + 1, px, py, s, fx - 1, fy - 1);
  return 1.41 * ((a + (b - a) * ux) * (1 - uy) + (c + (d - c) * ux) * uy);
}
function valueNoise(x, y, px, py, s) {
  const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy, sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
  const h = (i, j) => hash3(wrapI(i, px), wrapI(j, py), s);
  const a = h(ix, iy), b = h(ix + 1, iy), c = h(ix, iy + 1), d = h(ix + 1, iy + 1);
  return ((a + (b - a) * sx) * (1 - sy) + (c + (d - c) * sx) * sy) * 2 - 1;
}

/**
 * Fractal noise, 0..1.
 *   scale     features across the tile (whole number)      octaves  layers of finer detail
 *   gain      how much each finer layer counts (0.5)       aspect   [x, y] stretch, e.g. [4, 1] for streaks along x
 *   kind      'smooth' | 'ridged' (sharp crests) | 'billow' (soft lumps) | 'value' (blocky, softer)
 */
export function noise({ scale = 4, octaves = 4, gain = 0.5, lacunarity = 2, aspect = [1, 1], kind = 'smooth', seed = 0 } = {}) {
  const sx0 = intAtLeast1(scale * aspect[0]), sy0 = intAtLeast1(scale * aspect[1]), lac = intAtLeast1(lacunarity), base = kind === 'value' ? valueNoise : perlin;
  let norm = 0; for (let o = 0, a = 1; o < octaves; o++, a *= gain) norm += a;
  return new Field((u, v) => {
    let sum = 0, amp = 1, px = sx0, py = sy0;
    for (let o = 0; o < octaves; o++) {
      let n = base(u * px, v * py, px, py, seed * 131 + o * 17 + 7);
      if (kind === 'ridged') n = 1 - Math.abs(n) * 2; else if (kind === 'billow') n = Math.abs(n) * 2 - 1;
      sum += n * amp; amp *= gain; px *= lac; py *= lac;
    }
    return clamp01(0.5 + 0.5 * (sum / norm) * (kind === 'smooth' || kind === 'value' ? 1.25 : 1));
  });
}

// ---------------------------------------------------------------- cells (Voronoi)
/** Periodic Voronoi on a jittered grid of sx by sy cells. Returns { f1, f2, edge, id, cx, cy } in cell units. */
function voronoi(x, y, sx, sy, jitter, s) {
  const ix = Math.floor(x), iy = Math.floor(y);
  let f1 = 1e9, f2 = 1e9, mi = 0, mj = 0, mrx = 0, mry = 0;
  const pt = (i, j) => { const wi = wrapI(i, sx), wj = wrapI(j, sy); return [i + 0.5 + (hash3(wi, wj, s) - 0.5) * jitter, j + 0.5 + (hash3(wi, wj, s + 1) - 0.5) * jitter]; };
  for (let j = iy - 1; j <= iy + 1; j++) for (let i = ix - 1; i <= ix + 1; i++) {
    const [px, py] = pt(i, j), dx = px - x, dy = py - y, d = dx * dx + dy * dy;
    if (d < f1) { f2 = f1; f1 = d; mi = i; mj = j; mrx = dx; mry = dy; } else if (d < f2) f2 = d;
  }
  // Distance to the nearest cell border (exact, after Inigo Quilez): crisp, even-width cracks.
  let edge = 1e9;
  for (let j = mj - 2; j <= mj + 2; j++) for (let i = mi - 2; i <= mi + 2; i++) {
    if (i === mi && j === mj) continue;
    const [px, py] = pt(i, j), rx = px - x, ry = py - y, ex = rx - mrx, ey = ry - mry, l = Math.hypot(ex, ey);
    if (l < 1e-6) continue;
    edge = Math.min(edge, ((mrx + rx) * 0.5 * ex + (mry + ry) * 0.5 * ey) / l);
  }
  return { f1: Math.sqrt(f1), f2: Math.sqrt(f2), edge, id: hash3(wrapI(mi, sx), wrapI(mj, sy), s + 2), ci: wrapI(mi, sx), cj: wrapI(mj, sy) };
}

/**
 * Cells: stones, plates, scales, crazing.
 *   scale   cells across the tile          jitter  0 = a square grid .. 1 = fully random
 *   out     'f1' distance to the centre (0 at centre), 'edge' distance to the border (0 on it, 1 deep inside),
 *           'id' a random 0..1 per cell, 'dome' a rounded bump per cell, 'plate' a flat-topped plate with bevelled sides
 *   gap     for 'dome' and 'plate': how far from the border the cell starts rising (0..0.5)
 */
export function cells({ scale = 6, jitter = 0.85, out = 'f1', gap = 0.06, bevel = 0.18, aspect = [1, 1], seed = 0 } = {}) {
  const sx = intAtLeast1(scale * aspect[0]), sy = intAtLeast1(scale * aspect[1]), s = seed * 131 + 5;
  const pick = {
    f1: (c) => clamp01(c.f1 / 0.85),
    f2: (c) => clamp01(c.f2 / 1.2),
    edge: (c) => clamp01(c.edge / 0.5),
    id: (c) => c.id,
    dome: (c) => { const e = clamp01((c.edge - gap) / 0.45); return Math.sqrt(1 - (1 - e) * (1 - e)); },
    plate: (c) => smooth(gap, gap + bevel, c.edge),
  }[out];
  if (!pick) throw new Error(`cells: out must be one of f1, f2, edge, id, dome, plate (got "${out}")`);
  const make = (pk) => new Field((u, v) => pk(voronoi(u * sx, v * sy, sx, sy, jitter, s)));
  const f = make(pick);
  // The same cells read other ways: c.id, c.edge, c.f1, c.dome, c.plate (warp them with the same { seed } to keep them aligned)
  for (const [k, pk] of Object.entries({ f1: null, f2: null, edge: null, id: null, dome: null, plate: null })) void pk, Object.defineProperty(f, k, { get: () => make({ f1: (c) => clamp01(c.f1 / 0.85), f2: (c) => clamp01(c.f2 / 1.2), edge: (c) => clamp01(c.edge / 0.5), id: (c) => c.id, dome: (c) => { const e = clamp01((c.edge - gap) / 0.45); return Math.sqrt(1 - (1 - e) * (1 - e)); }, plate: (c) => smooth(gap, gap + bevel, c.edge) }[k]) });
  return f;
}

// ---------------------------------------------------------------- cracks
/**
 * Cracks: a network of thin dark lines that wander, with gaps, finer branches and varying width.
 * Returns 1 on a crack, 0 away from it.
 *   scale   plates across the tile          width   line width as a fraction of the tile
 *   warp    how much the lines wander       gaps    0..1, the share of crack segments that fade out
 *   levels  1 or 2 (2 adds a finer network inside the plates)
 */
export function cracks({ scale = 4, width = 0.004, jitter = 0.9, warp = 0.35, gaps = 0.25, levels = 2, seed = 0 } = {}) {
  const lvl = [];
  for (let L = 0; L < Math.max(1, Math.min(3, levels)); L++) {
    const sc = intAtLeast1(scale * Math.pow(2, L)), s = seed * 131 + 311 + L * 53;
    const wx = noise({ scale: Math.max(2, sc), octaves: 3, seed: s + 1 }).fn, wy = noise({ scale: Math.max(2, sc), octaves: 3, seed: s + 2 }).fn;
    const thick = noise({ scale: sc * 2, octaves: 2, seed: s + 3 }).fn, gapN = noise({ scale: sc * 1.5, octaves: 2, seed: s + 4 }).fn;
    lvl.push({ sc, s, wx, wy, thick, gapN, w: width * Math.pow(0.55, L), gaps: Math.min(0.95, gaps + L * 0.3) });
  }
  const f = new Field((u, v) => {
    let out = 0;
    for (const l of lvl) {
      const a = warp / l.sc, uu = u + (l.wx(u, v) - 0.5) * 2 * a, vv = v + (l.wy(u, v) - 0.5) * 2 * a;
      const c = voronoi(uu * l.sc, vv * l.sc, l.sc, l.sc, jitter, l.s), d = c.edge / l.sc;      // distance to the crack in tile units
      const w = l.w * (0.35 + 1.3 * l.thick(u, v)), aa = 0.9 / CTX.N, ww = Math.max(w, aa);
      const line = 1 - smooth(ww * 0.5, ww * 0.5 + aa * 1.5, d);
      const keep = smooth(l.gaps - 0.08, l.gaps + 0.08, l.gapN(u, v) * 0.9 + c.id * 0.2);
      out = Math.max(out, line * keep * (w < aa ? w / aa : 1));
    }
    return out;
  });
  // The plates between the main cracks: f.id is a random 0..1 per plate, f.inside is 0 on a crack rising to 1 deep in a plate.
  const l0 = lvl[0], cellAt = (u, v) => { const a = warp / l0.sc; return voronoi((u + (l0.wx(u, v) - 0.5) * 2 * a) * l0.sc, (v + (l0.wy(u, v) - 0.5) * 2 * a) * l0.sc, l0.sc, l0.sc, jitter, l0.s); };
  f.id = new Field((u, v) => cellAt(u, v).id);
  f.inside = new Field((u, v) => clamp01(cellAt(u, v).edge / 0.5));
  return f;
}

// ---------------------------------------------------------------- strata
/**
 * Strata: horizontal bands of uneven thickness, like layered rock or sediment. Returns a 0..1 tone per band
 * with soft or hard steps between them; `.edges` on the result gives the lines between bands.
 *   count   bands down the tile (whole)     warp   how much the bands wave (fraction of the tile)
 *   sharp   0 soft blend .. 1 hard edge     tilt   whole-number slope (keeps it seamless), 0 = level
 */
export function strata({ count = 8, warp = 0.04, sharp = 0.7, tilt = 0, seed = 0 } = {}) {
  count = intAtLeast1(count); const s = seed * 131 + 401;
  // uneven band widths that still add up to the whole tile
  const r = rng(s), w = Array.from({ length: count }, () => 0.35 + r() * 1.3), tot = w.reduce((a, b) => a + b, 0), edges = [0];
  for (const x of w) edges.push(edges.at(-1) + x / tot);
  const tone = Array.from({ length: count }, (_, i) => hash3(i, 7, s));
  const wv = noise({ scale: 2, octaves: 4, seed: s + 1 }).fn, fine = noise({ scale: 9, octaves: 2, seed: s + 2 }).fn;
  const find = (t) => { let lo = 0, hi = count; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (edges[m] <= t) lo = m; else hi = m; } return lo; };
  const phase = r();                                                   // so no band edge sits on the tile edge
  const pos = (u, v) => fract(v + phase + tilt * u + (wv(u, v) - 0.5) * 2 * warp + (fine(u, v) - 0.5) * warp * 0.25);
  const at = (u, v) => {
    const t = pos(u, v), i = find(t), a = edges[i], b = edges[i + 1], f = (t - a) / (b - a);
    const soft = (1 - sharp) * 0.5 + 0.02, nxt = tone[(i + 1) % count];
    return tone[i] + (nxt - tone[i]) * smooth(1 - soft, 1, f) * 0.5 + (tone[(i + count - 1) % count] - tone[i]) * (1 - smooth(0, soft, f)) * 0.5;
  };
  const f = new Field(at);
  f.edges = (width = 0.003) => new Field((u, v) => { const t = pos(u, v), i = find(t), d = Math.min(t - edges[i], edges[i + 1] - t), ww = Math.max(width, 0.9 / CTX.N); return 1 - smooth(ww * 0.5, ww * 0.5 + 1.5 / CTX.N, d); });
  f.ledge = () => new Field((u, v) => { const t = pos(u, v), i = find(t); return (t - edges[i]) / (edges[i + 1] - edges[i]); });   // 0 at a band's top, 1 at its bottom
  return f;
}

// ---------------------------------------------------------------- ripples
/**
 * Ripples: wind ripples on sand or water. Height 0..1, gentle on the windward side, steep on the lee side.
 *   count   ripples across the tile         dir   whole-number direction [x, y], e.g. [1, 0] or [2, 1]
 *   asym    where the crest sits (0.5 symmetric, 0.75 wind-blown)
 *   warp    how much the crests wander      breakup  0..1, how often ripples fade and merge
 */
export function ripples({ count = 14, dir = [1, 0], asym = 0.72, warp = 0.5, breakup = 0.4, seed = 0 } = {}) {
  const s = seed * 131 + 503, [dx, dy] = dir.map((x) => Math.round(x));
  const wv = noise({ scale: 3, octaves: 3, seed: s }).fn, amp = noise({ scale: 4, octaves: 2, seed: s + 1 }).fn, fine = noise({ scale: count, octaves: 2, aspect: [dy ? 1 : 0.25, dx ? 1 : 0.25], seed: s + 2 }).fn;
  const phase = rng(s + 9)();
  return new Field((u, v) => {
    const ph = phase + count * (u * dx + v * dy) + (wv(u, v) - 0.5) * 2 * warp * 2 + (fine(u, v) - 0.5) * 0.35;
    const p = fract(ph), h = p < asym ? smooth(0, asym, p) : 1 - smooth(asym, 1, p);
    const k = smooth(breakup * 0.6, breakup * 0.6 + 0.35, amp(u, v));
    return 0.5 + (h - 0.5) * k;
  });
}

// ---------------------------------------------------------------- stamps: pebbles, scratches
/** Draws a stamp of radius r (pixels) at (cx, cy) with wrap-around; fn(dx, dy) returns a value or -1 to skip. */
function stamp(a, N, cx, cy, r, fn, combine = Math.max) {
  const x0 = Math.floor(cx - r - 1), x1 = Math.ceil(cx + r + 1), y0 = Math.floor(cy - r - 1), y1 = Math.ceil(cy + r + 1);
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    const val = fn(x + 0.5 - cx, y + 0.5 - cy); if (val < 0) continue;
    const k = wrapI(y, N) * N + wrapI(x, N); a[k] = combine(a[k], val);
  }
}

/**
 * Pebbles: scattered small stones (or leaves, shape: 'leaf') as height 0..1. `.mask` on the result is their coverage and `.id` a random
 * 0..1 per stone, for colouring each one differently.
 *   count   stones per tile                 size   [min, max] diameter as a fraction of the tile (small ones are common)
 *   round   0 angular .. 1 round            squash 0 circular .. 0.6 flattened
 *   where   a field: stones only where it is high (drifts, gutters)
 *   shape   'stone' (default) or 'leaf' (pointed almonds with a middle crease; squash sets how slim)
 *   angle   all turned about this way (degrees) instead of any way
 */
export function pebbles({ count = 160, size = [0.008, 0.03], round = 0.6, squash = 0.35, shape = 'stone', angle = null, where = null, seed = 0 } = {}) {
  const s = seed * 131 + 601, wf = where ? lift(where).fn : null;
  const list = (() => {
    const r = rng(s), out = [];
    for (let tries = 0; out.length < count && tries < count * 20; tries++) {
      const x = r(), y = r(), k = r();
      if (wf && r() > wf(x, y)) continue;
      out.push({ x, y, d: size[0] + (size[1] - size[0]) * k * k, rot: angle === null ? r() * Math.PI * 2 : (angle * Math.PI) / 180 + (r() - 0.5) * 0.6, sq: shape === 'leaf' ? 1 - squash * (0.8 + 0.2 * r()) : 1 - r() * squash, sides: 5 + Math.floor(r() * 4), id: r(), h: 0.6 + 0.4 * r() });
    }
    return out.sort((a, b) => a.d - b.d);
  })();
  const draw = (which) => (N) => {
    const a = new Float32Array(N * N);
    for (const p of list) {
      const R = (p.d * N) / 2, c = Math.cos(p.rot), sn = Math.sin(p.rot);
      stamp(a, N, p.x * N, p.y * N, R, (dx, dy) => {
        const lx = (dx * c + dy * sn) / R, ly = (-dx * sn + dy * c) / (R * p.sq);
        let d = Math.hypot(lx, ly);
        if (shape === 'leaf') {                                            // an almond with a point at each end and a crease down the middle
          if (Math.abs(lx) >= 1) return -1;
          const half = Math.pow(1 - lx * lx, 0.75) + 1e-4; d = Math.max(Math.abs(lx), Math.abs(ly) / half);
          if (d >= 1) return -1;
          const aa = 1 - smooth(1 - 1.5 / R, 1, d);
          if (which === 'mask') return aa; if (which === 'id') return p.id;
          return p.h * (0.55 + 0.45 * (1 - Math.abs(ly) / half)) * Math.pow(1 - Math.abs(lx), 0.3) * aa;
        }
        if (round < 1) { const ang = Math.atan2(ly, lx), seg = (Math.PI * 2) / p.sides, poly = Math.cos(seg / 2) / Math.cos(fract(ang / seg) * seg - seg / 2); d = d / (poly * (1 - round) + round); }
        if (d >= 1) return -1;
        const edgeAA = 1 - smooth(1 - 1.2 / R, 1, d);
        if (which === 'mask') return edgeAA;
        if (which === 'id') return d < 0.98 ? p.id : -1;
        return p.h * Math.pow(1 - d * d, 0.5 + 0.5 * (1 - round) * 0.5) * edgeAA;
      }, which === 'id' ? (o, n) => n : Math.max);
    }
    return a;
  };
  const f = raster(draw('height'));
  f.mask = raster(draw('mask')); f.id = raster(draw('id'));
  return f;
}

/**
 * Scratches: thin slightly curved strokes, as 0..1 (1 in the groove).
 *   count   strokes per tile                length  [min, max] as a fraction of the tile
 *   width   [min, max] as a fraction of the tile
 *   angle   main direction in degrees       spread  how far each stroke may turn from it (degrees; 180 = any way)
 *   curve   0 straight .. 1 strongly bent   where   a field: strokes start only where it is high
 */
export function scratches({ count = 40, length = [0.04, 0.2], width = [0.0012, 0.003], angle = 0, spread = 180, curve = 0.25, where = null, seed = 0 } = {}) {
  const s = seed * 131 + 701, wf = where ? lift(where).fn : null, r = rng(s), list = [];
  for (let tries = 0; list.length < count && tries < count * 20; tries++) {
    const x = r(), y = r(); if (wf && r() > wf(x, y)) continue;
    const L = length[0] + (length[1] - length[0]) * r(), a = ((angle + (r() * 2 - 1) * spread) * Math.PI) / 180, bend = (r() * 2 - 1) * curve * L * 0.5;
    list.push({ x, y, L, a, bend, w: width[0] + (width[1] - width[0]) * r(), depth: 0.5 + 0.5 * r() });
  }
  return raster((N) => {
    const a = new Float32Array(N * N);
    for (const sc of list) {
      const ux = Math.cos(sc.a), uy = Math.sin(sc.a), nx = -uy, ny = ux, segs = Math.max(4, Math.ceil((sc.L * N) / 6));
      const pt = (t) => { const along = (t - 0.5) * sc.L, off = sc.bend * (1 - (2 * t - 1) ** 2); return [(sc.x + ux * along + nx * off) * N, (sc.y + uy * along + ny * off) * N]; };
      for (let k = 0; k < segs; k++) {
        const t0 = k / segs, t1 = (k + 1) / segs, [ax, ay] = pt(t0), [bx, by] = pt(t1), tm = (t0 + t1) / 2;
        const taper = Math.sin(Math.PI * tm) ** 0.6, W = Math.max(0.7, (sc.w * N) / 2 * taper), ex = bx - ax, ey = by - ay, el = ex * ex + ey * ey || 1;
        stamp(a, N, (ax + bx) / 2, (ay + by) / 2, Math.hypot(ex, ey) / 2 + W + 1, (dx, dy) => {
          const px = dx + (ax + bx) / 2 - ax, py = dy + (ay + by) / 2 - ay, t = Math.max(0, Math.min(1, (px * ex + py * ey) / el)), d = Math.hypot(px - ex * t, py - ey * t);
          const v = 1 - smooth(W - 0.6, W + 0.6, d); return v > 0 ? v * sc.depth * Math.min(1, taper * 1.5) : -1;
        });
      }
    }
    return a;
  });
}

// ---------------------------------------------------------------- weave
/**
 * Weave: over-and-under threads, as height 0..1. `.across` gives 1 where the across-thread is on top.
 *   count   threads across the tile (whole, even)     gap   space between threads (0..0.4)
 */
export function weave({ count = 12, gap = 0.12, twill = 1, seed = 0 } = {}) {
  count = intAtLeast1(count / 2) * 2; const fuzz = noise({ scale: count * 2, octaves: 2, seed: seed * 131 + 801 }).fn;
  const prof = (f) => { const d = Math.abs(f - 0.5) * 2; return d > 1 - gap * 2 ? 0 : Math.sqrt(1 - (d / (1 - gap * 2)) ** 2); };
  const top = (u, v) => { const i = Math.floor(u * count), j = Math.floor(v * count); return ((i + j * twill) % 2 + 2) % 2 === 0; };
  const f = new Field((u, v) => {
    const fx = fract(u * count), fy = fract(v * count), across = top(u, v);
    const along = Math.sin(Math.PI * (across ? fx : fy)) * 0.25;                // a thread dips where it goes under
    const h = across ? prof(fy) * (0.75 + along) : prof(fx) * (0.75 + along);
    return clamp01(h * (0.9 + 0.2 * fuzz(u, v)));
  });
  f.across = new Field((u, v) => (top(u, v) ? 1 : 0));
  return f;
}

// ---------------------------------------------------------------- colour
const hex = (h) => { const s = h.replace('#', ''); const n = s.length === 3 ? s.split('').map((c) => c + c).join('') : s; return [0, 2, 4].map((k) => parseInt(n.slice(k, k + 2), 16) / 255); };
export const toHex = (c) => '#' + c.map((x) => Math.round(clamp01(x) * 255).toString(16).padStart(2, '0')).join('');

/** A colour at every point: [r, g, b] 0..1 (sRGB). */
export class Paint {
  constructor(fn) { this.fn = fn; }
  at(u, v) { return this.fn(u, v); }
  /** Mix toward another paint by a field. */
  mix(b, t) { const f = this.fn, g = paintOf(b).fn, k = lift(t).fn; return new Paint((u, v) => { const w = clamp01(k(u, v)), x = f(u, v), y = g(u, v); return [x[0] + (y[0] - x[0]) * w, x[1] + (y[1] - x[1]) * w, x[2] + (y[2] - x[2]) * w]; }); }
  /** Lightens (above 0.5) or darkens (below) by a field: amount 0.2 = up to 20% either way. */
  shade(t, amount = 0.2) { const f = this.fn, k = lift(t).fn; return new Paint((u, v) => { const m = 1 + (k(u, v) - 0.5) * 2 * amount, c = f(u, v); return [c[0] * m, c[1] * m, c[2] * m]; }); }
  /** Per-point variety: value, warmth and saturation drift driven by a field (a cell id, a noise). */
  vary(t, { value = 0.1, warmth = 0.04, sat = 0.08 } = {}) {
    const f = this.fn, k = lift(t).fn;
    return new Paint((u, v) => { const c = f(u, v), x = (k(u, v) - 0.5) * 2, m = 1 + x * value, l = (c[0] + c[1] + c[2]) / 3, sm = 1 + x * sat; return [(l + (c[0] - l) * sm) * m * (1 + x * warmth), (l + (c[1] - l) * sm) * m, (l + (c[2] - l) * sm) * m * (1 - x * warmth)]; });
  }
}
let PAL = {};
export function setPalette(p) { PAL = p || {}; }
/** A palette slot name, a hex colour, an [r, g, b] array or a Paint, as a Paint. */
export function paintOf(c) {
  if (c instanceof Paint) return c;
  if (Array.isArray(c)) return new Paint(() => c);
  if (typeof c === 'string') {
    const h = PAL[c] ?? (c.startsWith('#') ? c : null);
    if (!h) throw new Error(`Unknown palette slot "${c}". Slots: ${Object.keys(PAL).join(', ') || 'none (add export const palette = { ... })'}`);
    const rgb = hex(h); return new Paint(() => rgb);
  }
  throw new Error('A colour must be a palette slot name, a #hex colour or a paint (ramp, ...)');
}
/**
 * A ramp: colours along a field. stops: ['shadow', 'mid', 'light'] spaced evenly, or [[0, 'shadow'], [0.7, 'mid'], [1, 'light']].
 */
export function ramp(field, stops) {
  const f = lift(field).fn, st = stops.map((s, i) => (Array.isArray(s) && typeof s[0] === 'number' ? [s[0], paintOf(s[1]).at(0, 0)] : [i / Math.max(1, stops.length - 1), paintOf(s).at(0, 0)]));
  return new Paint((u, v) => {
    const t = clamp01(f(u, v)); let i = 0; while (i < st.length - 2 && t > st[i + 1][0]) i++;
    const [a, ca] = st[i], [b, cb] = st[Math.min(st.length - 1, i + 1)], w = b > a ? clamp01((t - a) / (b - a)) : 0;
    return [ca[0] + (cb[0] - ca[0]) * w, ca[1] + (cb[1] - ca[1]) * w, ca[2] + (cb[2] - ca[2]) * w];
  });
}
export { hex as hexToRgb };

/** The operators a recipe receives, with seeds derived from the recipe's seed, the variant and the call order. */
export function makeKit(baseSeed) {
  CTX.kitSeed = baseSeed; CTX.kitN = 0;
  const seeded = (fn) => (o = {}) => fn({ ...o, seed: (nextSeed() + (o.seed || 0) * 15485863) % 2147483647 });
  return {
    noise: seeded(noise), cells: seeded(cells), cracks: seeded(cracks), strata: seeded(strata), ripples: seeded(ripples),
    pebbles: seeded(pebbles), scratches: seeded(scratches), weave: seeded(weave),
    warp: (field, o = {}) => lift(field).warp(Array.isArray(o) ? o : { ...o, seed: (nextSeed() + (o.seed || 0)) % 2147483647 }),
    blend: (a, b, t) => lift(a).mix(b, t),
    mask: (field, a, b) => lift(field).threshold(a, b),
    constant, ramp, paint: paintOf, Field, Paint, smooth,
  };
}
