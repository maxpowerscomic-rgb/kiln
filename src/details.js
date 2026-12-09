/**
 * Surface detail: a small procedural texture laid over a swatch's gradient.
 *   part('shaft', shape, { swatch: 'wood_red', detail: 'woodgrain', detailSize: 0.25 })
 * The pattern runs along the gradient (so wood grain follows the part's length) and
 * repeats every `detailSize` metres across it. Each (swatch, detail) pair gets its own
 * 256px texture in the GLB. Patterns are stylised, not photographic.
 */
import { swatchColor } from './palette.js';

const fract = (x) => x - Math.floor(x);
const hash = (x, y) => fract(Math.sin(x * 127.1 + y * 311.7) * 43758.5453);
/** Value noise that repeats every `px` cells in x, so textures tile around a part. */
function pn(x, y, px) {
  const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy, sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
  const h = (a, b) => hash(((a % px) + px) % px, b);
  return (h(ix, iy) * (1 - sx) + h(ix + 1, iy) * sx) * (1 - sy) + (h(ix, iy + 1) * (1 - sx) + h(ix + 1, iy + 1) * sx) * sy;
}
const S = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const TAU = Math.PI * 2;

/** Each pattern returns a brightness multiplier for (u, v) in 0..1; u wraps, v runs along the gradient. */
export const DETAILS = {
  woodgrain(u, v) {
    const warp = pn(u * 6, v * 3, 6) * 1.1 + pn(u * 12, v * 9, 12) * 0.25;
    const band = 0.5 + 0.5 * Math.sin(TAU * (u * 9 + warp));
    const line = 1 - S(0.0, 0.16, band);                                   // thin dark grain lines
    const knot = S(0.82, 0.9, pn(u * 4 + 9, v * 5 + 3, 4));               // the odd darker patch
    return 0.9 + 0.14 * band - 0.2 * line - 0.07 * knot + 0.05 * (pn(u * 48, v * 6, 48) - 0.5);
  },
  planks(u, v) {
    const gap = Math.abs(fract(u * 4) - 0.5) * 2, edge = 1 - S(0.9, 0.985, gap) * 0.45;
    const tone = 0.93 + 0.12 * hash(Math.floor(u * 4), 7);
    return DETAILS.woodgrain(u * 1.0 + Math.floor(u * 4) * 0.37, v) * edge * tone;
  },
  bark(u, v) {
    const ridge = 0.5 + 0.5 * Math.sin(TAU * (u * 12 + pn(u * 6, v * 6, 6) * 1.4));
    return 0.78 + 0.3 * S(0.2, 0.8, ridge) - 0.1 * pn(u * 24, v * 14, 24);
  },
  stone(u, v) {
    const blot = pn(u * 5, v * 5, 5), fine = pn(u * 40, v * 40, 40), crack = 1 - S(0.0, 0.05, Math.abs(pn(u * 7 + 3, v * 7, 7) - 0.5));
    return 0.88 + 0.18 * blot + 0.06 * (fine - 0.5) - 0.18 * crack;
  },
  brushed(u, v) { return 0.94 + 0.1 * pn(u * 4, v * 140, 4) + 0.04 * (pn(u * 2, v * 30, 2) - 0.5); },
  hammered(u, v) { const c = pn(u * 14, v * 14, 14), d = pn(u * 14 + 5, v * 14 + 5, 14); return 0.9 + 0.16 * S(0.35, 0.75, c) - 0.08 * S(0.5, 0.9, d); },
  weave(u, v) { const a = Math.sin(TAU * u * 16), b = Math.sin(TAU * v * 16); return 0.9 + 0.1 * a * b + 0.05 * Math.abs(a) - 0.04 * Math.abs(b); },
  leather(u, v) { const c = pn(u * 22, v * 22, 22), w = pn(u * 5, v * 5, 5); return 0.9 + 0.1 * w - 0.12 * S(0.62, 0.8, c); },
  scales(u, v) {
    const row = Math.floor(v * 8), x = fract(u * 8 + (row % 2) * 0.5) - 0.5, y = fract(v * 8) - 0.35, d = Math.hypot(x, y * 1.15);
    return 0.86 + 0.2 * S(0.55, 0.1, d) - 0.12 * S(0.42, 0.5, d);
  },
};

export const SIZE = 256;
export function detailPixels(swatch, detail) {
  const fn = DETAILS[detail]; if (!fn) throw new Error(`Unknown detail "${detail}". Known: ${Object.keys(DETAILS).join(', ')}`);
  const px = new Uint8Array(SIZE * SIZE * 4);
  for (let y = 0; y < SIZE; y++) {
    const v = y / (SIZE - 1), base = swatchColor(swatch, v);
    for (let x = 0; x < SIZE; x++) {
      const m = fn(x / SIZE, v), o = (y * SIZE + x) * 4;
      for (let k = 0; k < 3; k++) px[o + k] = Math.max(0, Math.min(255, Math.round(base[k] * m)));
      px[o + 3] = 255;
    }
  }
  return { W: SIZE, H: SIZE, px };
}
