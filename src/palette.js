/**
 * The shared colour atlas. Every Kiln asset samples one small texture: a grid of
 * vertical gradients (light at the top, darker at the bottom). A part picks a
 * swatch by name and its UVs land inside that swatch, so colour and a soft
 * top-to-bottom shading come for free and every asset batches on one material.
 *
 * Add swatches at the END so existing assets keep their slots.
 * Entries are [name, top, bottom] or [name, top, bottom, mid].
 */
export const COLS = 8, ROWS = 8, CELL = 64;          // 512 x 512 atlas
export const INSET = 0.08;                            // keep UVs off swatch edges (mip bleed)

export const SWATCHES = [
  // woods
  ['wood_light', '#d9a66b', '#a8703f'], ['wood', '#b07a4a', '#7a4b2a'], ['wood_dark', '#7a5034', '#4a2e1d'], ['wood_red', '#a35a3c', '#6b3322'],
  // metals
  ['iron', '#9aa2aa', '#2f343a'], ['steel', '#c3ccd4', '#7d8891'], ['iron_dark', '#565c63', '#2c3035'], ['gold', '#f6d06a', '#c08a2c'],
  ['brass', '#d8b060', '#9a7134'], ['copper', '#d98c5f', '#9a4f31'],
  // stone
  ['stone_light', '#c9c4bc', '#9a948b'], ['stone', '#9c978f', '#6c675f'], ['stone_dark', '#6b6862', '#41403c'], ['slate', '#6f7a86', '#424a55'],
  // skin
  ['skin_light', '#ffd9bf', '#f0b48f'], ['skin', '#f2bd94', '#d18e63'], ['skin_tan', '#cf9468', '#a1683f'], ['skin_dark', '#8f5d3f', '#623b25'],
  // cloth
  ['red', '#e2574c', '#a8302b'], ['crimson', '#c23a4f', '#7d1f33'], ['orange', '#f59a3e', '#c4601d'], ['yellow', '#f7d559', '#d2a12a'],
  ['green', '#7cc35c', '#3f8a37'], ['forest', '#4f8f4a', '#2b5a2f'], ['teal', '#39a7a1', '#1f6b6e'], ['blue', '#4f8fe0', '#2a55a8'],
  ['navy', '#3a4a8f', '#1f2756'], ['purple', '#8a63c9', '#55358f'], ['violet', '#6f4fb0', '#3d2a6e'], ['pink', '#f08bb4', '#c4527f'],
  ['white', '#f7f5f0', '#cfcac2'], ['black', '#3b3b42', '#16161a'],
  // leather / fabric
  ['leather', '#9c6a44', '#5f3c24'], ['leather_dark', '#5e4130', '#33231a'], ['cream', '#f3e3c2', '#cdb48a'], ['grey', '#a7a9ad', '#6e7075'],
  // nature
  ['leaf', '#8fd16a', '#4c9a3e'], ['leaf_dark', '#5aa04f', '#2f6a35'], ['moss', '#9bb55a', '#5f7a33'], ['bark', '#8a6a52', '#54402f'],
  ['sand', '#ecd9a6', '#c4a86d'], ['dirt', '#9a7656', '#634a34'], ['water', '#6fd0e6', '#2f8fbf'],
  // magic / emissive-looking
  ['glow_cyan', '#c9fbff', '#55d6f0'], ['glow_violet', '#e9c9ff', '#a35cf0'], ['glow_gold', '#fff3c2', '#ffbe3d'], ['glow_green', '#e2ffc4', '#7ae35a'],
  ['bone', '#efe6d2', '#c2b393'], ['rope', '#d9b77a', '#a3823f'], ['hay', '#f0d27a', '#c49c3c'],
  ['gem_lime', '#e2ee4e', '#0a4442', '#2f9c50'], ['gem_ruby', '#ff8a8a', '#7a0f2a'], ['gem_sapphire', '#9fd8ff', '#14307a'], ['gem_amethyst', '#e0b8ff', '#4a1f7a'],
];

export const INDEX = Object.fromEntries(SWATCHES.map((s, i) => [s[0], i]));

/** UV for a swatch at gradient position t (0 = top/light, 1 = bottom/dark). glTF UV origin is top-left. */
export function swatchUV(name, t, u = 0.5) {
  const i = INDEX[name];
  if (i === undefined) throw new Error(`Unknown swatch "${name}". Known: ${SWATCHES.map((s) => s[0]).join(', ')}`);
  const col = i % COLS, row = Math.floor(i / COLS);
  const tt = INSET + Math.min(1, Math.max(0, t)) * (1 - 2 * INSET);
  const uu = INSET + Math.min(1, Math.max(0, u)) * (1 - 2 * INSET);
  return [(col + uu) / COLS, (row + tt) / ROWS];
}

const hex = (h) => [1, 3, 5].map((k) => parseInt(h.slice(k, k + 2), 16));

/** The [r, g, b] (0..255) of a swatch at gradient position t (0 = top/light, 1 = bottom/dark). */
export function swatchColor(name, t) {
  const s = SWATCHES[INDEX[name]];
  if (!s) throw new Error(`Unknown swatch "${name}". Known: ${SWATCHES.map((x) => x[0]).join(', ')}`);
  const stops = s[3] ? [hex(s[1]), hex(s[3]), hex(s[2])] : [hex(s[1]), hex(s[2])];
  const f = Math.min(1, Math.max(0, t)) * (stops.length - 1), k0 = Math.min(stops.length - 2, Math.floor(f)), u = f - k0;
  return stops[k0].map((v, k) => Math.round(v + (stops[k0 + 1][k] - v) * u));
}

/** RGBA pixel buffer for the atlas (W*H*4). Unused cells are magenta so a stray UV is obvious. */
export function atlasPixels() {
  const W = COLS * CELL, H = ROWS * CELL, px = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = Math.floor(y / CELL) * COLS + Math.floor(x / CELL);
    const o = (y * W + x) * 4; const s = SWATCHES[i];
    let c = [255, 0, 255];
    if (s) {
      // [name, top, bottom] or [name, top, bottom, mid] for a three-stop gradient
      const t = (y % CELL) / (CELL - 1), stops = s[3] ? [hex(s[1]), hex(s[3]), hex(s[2])] : [hex(s[1]), hex(s[2])];
      const f = t * (stops.length - 1), k0 = Math.min(stops.length - 2, Math.floor(f)), u = f - k0;
      c = stops[k0].map((v, k) => Math.round(v + (stops[k0 + 1][k] - v) * u));
    }
    px[o] = c[0]; px[o + 1] = c[1]; px[o + 2] = c[2]; px[o + 3] = 255;
  }
  return { W, H, px };
}
