/**
 * Normal maps for the palette path's `detail` patterns (opt-in). Each pattern in src/details.js is a brightness
 * multiplier where dark means a groove, crack, gap or dent; that same function is read here as a height and turned
 * into a tangent-space normal map (glTF convention: +X along u, +Y up the image, i.e. toward smaller v), laid on the
 * part with the colour texture's own UVs, so it tiles with it (repeat across, clamp along the gradient).
 *
 *   export const meta = { normals: true }                 // every detail part; or normals: { strength: 0.8 }
 *   part('lid', shape, { swatch: 'wood', detail: 'planks', detailNormal: true })   // one part; or { strength: 1.5 }
 *
 * Strength is the glTF normalScale (1 by default). No tangents are written: glTF viewers derive them (three.js does it
 * per pixel from the UV derivatives), which is right for these UVs.
 */
import { DETAILS, SIZE } from './details.js';

export const DEFAULT_STRENGTH = 1;
const SLOPE = 24;              // height (brightness) per texel -> normal tilt, before normalScale

export function normalSettings(meta) {
  const o = meta.normals;
  if (!o) return { on: false, strength: DEFAULT_STRENGTH };
  const strength = typeof o === 'object' ? o.strength ?? DEFAULT_STRENGTH : DEFAULT_STRENGTH;
  if (typeof strength !== 'number' || strength < 0 || strength > 4) throw new Error('meta.normals.strength is a number from 0 to 4');
  return { on: true, strength };
}

const cache = new Map();
/** RGBA pixels (SIZE x SIZE) of the pattern's normal map. Linear data, not colour. */
export function normalPixels(detail) {
  if (cache.has(detail)) return cache.get(detail);
  const fn = DETAILS[detail]; if (!fn) throw new Error(`Unknown detail "${detail}". Known: ${Object.keys(DETAILS).join(', ')}`);
  const H = new Float32Array(SIZE * SIZE);
  for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) H[y * SIZE + x] = fn(x / SIZE, y / (SIZE - 1));
  const h = (x, y) => H[Math.min(SIZE - 1, Math.max(0, y)) * SIZE + (((x % SIZE) + SIZE) % SIZE)];
  const px = new Uint8Array(SIZE * SIZE * 4);
  for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) {
    const dx = (h(x + 1, y) - h(x - 1, y)) / 2, dy = (h(x, y + 1) - h(x, y - 1)) / (y === 0 || y === SIZE - 1 ? 1 : 2);
    let nx = -dx * SLOPE, ny = dy * SLOPE, nz = 1; const l = Math.hypot(nx, ny, nz); nx /= l; ny /= l; nz /= l;
    const o = (y * SIZE + x) * 4; px[o] = Math.round((nx * 0.5 + 0.5) * 255); px[o + 1] = Math.round((ny * 0.5 + 0.5) * 255); px[o + 2] = Math.round((nz * 0.5 + 0.5) * 255); px[o + 3] = 255;
  }
  const r = { W: SIZE, H: SIZE, px }; cache.set(detail, r); return r;
}
