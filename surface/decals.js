/**
 * Decal and trim sheets: many small pictures with transparency (scratches, skid marks, cracks,
 * stains, dirt, logos) packed into one atlas with a contract of named rectangles, so a game draws
 * all of them with one material.
 *
 * A sheet is a module in surfaces/<id>.decals.kiln.js:
 *   export const meta = { name, sizes: [1024, 512], seed: 1, about }
 *   export const palette = { rubber: '#3b3238', ... }
 *   export default (d) => [ d.scratches('scratch_a', { px: [256, 128], metres: [0.5, 0.25], ... }), d.skid(...), d.logo(...) ]
 * Each decal is drawn at its own size in pixels at the largest atlas size; `metres` is how big it is meant to be in the world.
 * Maps: color (RGBA, straight alpha, edges bled so mipmaps never fringe), normal, orh (occlusion, roughness, height).
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { noise, rng, smooth, hexToRgb, setPalette, paintOf, CTX } from './ops.js';

const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
const mixc = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

/** A decal's own canvas: colour (sRGB), alpha, height, roughness, all float. */
function canvas(w, h, rough = 0.6) {
  return { w, h, rgb: new Float32Array(w * h * 3), a: new Float32Array(w * h), hgt: new Float32Array(w * h), r: new Float32Array(w * h).fill(rough) };
}
/** Paints one pixel: alpha-over in colour, max in alpha, height added, roughness mixed. */
function put(c, x, y, a, col, hgt = 0, rough = null) {
  if (x < 0 || y < 0 || x >= c.w || y >= c.h || a <= 0) return;
  const i = y * c.w + x;
  for (let k = 0; k < 3; k++) c.rgb[i * 3 + k] = c.a[i] > 0 ? c.rgb[i * 3 + k] + (col[k] - c.rgb[i * 3 + k]) * a : col[k];
  c.a[i] = Math.max(c.a[i], a) + (1 - Math.max(c.a[i], a)) * Math.min(c.a[i], a) * 0.5;
  c.hgt[i] += hgt * a;
  if (rough !== null) c.r[i] += (rough - c.r[i]) * a;
}
/** A soft-edged stroke from (ax, ay) to (bx, by), width w px, with a profile callback for colour and height across it. */
function stroke(c, ax, ay, bx, by, w, paint) {
  const ex = bx - ax, ey = by - ay, el = ex * ex + ey * ey || 1, r = w / 2 + 1.5;
  for (let y = Math.floor(Math.min(ay, by) - r); y <= Math.ceil(Math.max(ay, by) + r); y++) for (let x = Math.floor(Math.min(ax, bx) - r); x <= Math.ceil(Math.max(ax, bx) + r); x++) {
    const px = x + 0.5 - ax, py = y + 0.5 - ay, t = clamp01((px * ex + py * ey) / el), d = Math.hypot(px - ex * t, py - ey * t);
    const cov = 1 - smooth(w / 2 - 0.7, w / 2 + 0.7, d); if (cov <= 0) continue;
    paint(x, y, cov, d / Math.max(0.5, w / 2), t);
  }
}
/** Points along a wobbly path from (x0, y0) heading `ang` for `len` px. */
function path2(r, x0, y0, ang, len, wobble = 0.25, step = 5) {
  const pts = [[x0, y0]]; let a = ang, x = x0, y = y0;
  for (let s = 0; s < len; s += step) { a += (r() - 0.5) * wobble; x += Math.cos(a) * step; y += Math.sin(a) * step; pts.push([x, y]); }
  return pts;
}

/** The decal makers a sheet recipe receives. */
export function decalKit(seed0) {
  let n = 0; const seedOf = (o) => seed0 * 7919 + (++n) * 104729 + (o.seed || 0);
  const col = (c) => paintOf(c).at(0, 0);
  const spec = (name, kind, o, draw, extra = {}) => ({ name, kind, px: o.px, metres: o.metres || [o.px[0] / 512, o.px[1] / 512], tint: !!o.tint, about: o.about || '', draw, ...extra });
  return {
    /** Paint scratches on a car: a cluster of fine strokes mostly one way, bare light paint in the groove, a raised burr beside it. */
    scratches: (name, o) => { const seed = seedOf(o); return spec(name, 'scratches', o, (c) => {
      const r = rng(seed), { count = 14, angle = -6, spread = 14, length = [0.35, 0.95], width = [1.2, 3.2] } = o, bare = col(o.color || 'bare'), deep = col(o.deep || o.color || 'bare'), W = c.w, H = c.h;
      for (let i = 0; i < count; i++) {
        const L = (length[0] + (length[1] - length[0]) * r()) * W, a = ((angle + (r() * 2 - 1) * spread) * Math.PI) / 180, cx = W * (0.15 + 0.7 * r()), cy = H * (0.2 + 0.6 * r());
        const pts = path2(r, cx - (Math.cos(a) * L) / 2, cy - (Math.sin(a) * L) / 2, a, L, 0.05, 4), w0 = width[0] + (width[1] - width[0]) * r() ** 2;
        for (let k = 1; k < pts.length; k++) { const t = k / pts.length, taper = Math.sin(Math.PI * t) ** 0.7, w = Math.max(0.8, w0 * taper);
          stroke(c, ...pts[k - 1], ...pts[k], w + 2.2, (x, y, cov, d) => { const groove = d < w / (w + 2.2); put(c, x, y, cov * (groove ? 1 : 0.45) * Math.min(1, taper * 1.6), groove ? mixc(bare, deep, d * 0.6) : col(o.burr || 'burr'), groove ? -1 : 0.25, groove ? 0.55 : 0.35); }); }
      }
    }); },
    /** A dirt smear: dust thick at the bottom thinning upward in streaks, as thrown up by wheels. */
    smear: (name, o) => { const seed = seedOf(o); return spec(name, 'smear', o, (c) => {
      const streak = noise({ scale: 3, octaves: 2, aspect: [2, 0.5], seed }).fn, blot = noise({ scale: 3, octaves: 4, seed: seed + 1 }).fn, edge = noise({ scale: 5, octaves: 3, seed: seed + 2 }).fn;
      const dark = col(o.dark || 'dirtDark'), light = col(o.light || 'dirt');
      for (let y = 0; y < c.h; y++) for (let x = 0; x < c.w; x++) {
        const u = (x + 0.5) / c.w, v = (y + 0.5) / c.h, side = smooth(0, 0.18, u) * smooth(0, 0.18, 1 - u);
        const up = 1 - v, reach = 0.3 + 0.5 * streak(u, 0.3) + (edge(u, v) - 0.5) * 0.18;
        const a = clamp01((reach - up) * 2.2) * side * (0.6 + 0.4 * blot(u, v));
        put(c, x, y, smooth(0.08, 0.5, a) * (o.opacity ?? 0.92), mixc(light, dark, clamp01(a * 1.2 - 0.2 + (blot(u, v) - 0.5) * 0.5)), 0.3 * a, 0.95);
      }
    }); },
    /** A mud splat: a lumpy main blob and droplets thrown outward, glossy while wet. */
    splat: (name, o) => { const seed = seedOf(o); return spec(name, 'splat', o, (c) => {
      const r = rng(seed), lump = noise({ scale: 5, octaves: 3, seed }).fn, wet = col(o.color || 'mud'), dry = col(o.dry || 'mudDry'), W = c.w, H = c.h, cx = W / 2, cy = H / 2;
      const blob = (bx, by, R, rough) => { for (let y = Math.floor(by - R * 1.4); y <= by + R * 1.4; y++) for (let x = Math.floor(bx - R * 1.4); x <= bx + R * 1.4; x++) {
        const dx = (x + 0.5 - bx) / R, dy = (y + 0.5 - by) / R, ang = Math.atan2(dy, dx), d = Math.hypot(dx, dy) / (0.85 + 0.3 * lump(fractA(ang / (2 * Math.PI)), R / W));
        if (d >= 1) continue; const a = 1 - smooth(0.9, 1.0, d); put(c, x, y, a, mixc(wet, dry, smooth(0.55, 1, d) * 0.6), (1 - d * d) * 1.2, rough);
      } };
      const fractA = (x) => x - Math.floor(x);
      blob(cx, cy, Math.min(W, H) * 0.26, 0.35);
      for (let i = 0; i < (o.drops ?? 26); i++) { const a = r() * Math.PI * 2, d = Math.min(W, H) * (0.28 + 0.2 * r()), R = Math.min(W, H) * (0.015 + 0.05 * r() ** 2); blob(cx + Math.cos(a) * d, cy + Math.sin(a) * d * 0.9, R, 0.3); }
    }); },
    /** A tyre skid mark along v. tile: true repeats seamlessly along its length (lay strips of any length); fade: 'start' | 'end' | 'both' eases it in or out. */
    skid: (name, o) => { const seed = seedOf(o); return spec(name, 'skid', o, (c) => {
      const { grooves = 5, fade = null } = o, rub = col(o.color || 'rubber'), along = noise({ scale: 3, octaves: 3, seed }).fn, fine = noise({ scale: 12, octaves: 2, aspect: [0.25, 1], seed: seed + 1 }).fn, wob = noise({ scale: 2, octaves: 2, seed: seed + 2 }).fn;
      for (let y = 0; y < c.h; y++) for (let x = 0; x < c.w; x++) {
        const u = (x + 0.5) / c.w, v = (y + 0.5) / c.h, uu = u + (wob(0.5, v) - 0.5) * 0.08;
        const band = smooth(0.06, 0.16, uu) * smooth(0.06, 0.16, 1 - uu), tread = 0.78 + 0.22 * smooth(0.25, 0.6, Math.abs(Math.sin(Math.PI * uu * grooves)));
        let a = band * tread * (0.5 + 0.5 * along(0.5, v)) * (0.75 + 0.35 * fine(u, v));
        if (fade === 'end' || fade === 'both') a *= smooth(1.0, 0.55, v + (fine(u, v) - 0.5) * 0.25);
        if (fade === 'start' || fade === 'both') a *= smooth(0.0, 0.3, v + (fine(u, v) - 0.5) * 0.2);
        put(c, x, y, clamp01(a) * (o.opacity ?? 0.85), rub, 0.05, o.rough ?? 0.72);
      }
    }, { repeat: o.tile ? 'v' : null }); },
    /** A branching ground crack with a darker, slightly sunken halo. */
    crack: (name, o) => { const seed = seedOf(o); return spec(name, 'crack', o, (c) => {
      const r = rng(seed), line = col(o.color || 'crack'), halo = col(o.halo || 'crackHalo'), W = c.w, H = c.h;
      const grow = (x, y, a, len, w, depth) => { const pts = path2(r, x, y, a, len, 0.4, 5);
        for (let k = 1; k < pts.length; k++) { const t = k / pts.length, ww = Math.max(0.9, w * (1 - t * 0.8));
          stroke(c, ...pts[k - 1], ...pts[k], ww * 3, (px, py, cov, d) => put(c, px, py, cov * (d < 0.34 ? 1 : 0.45 * (1 - d)), d < 0.34 ? line : halo, d < 0.34 ? -1 : -0.25, 0.95));
          if (depth < 2 && r() < 0.035) grow(pts[k][0], pts[k][1], a + (r() < 0.5 ? -1 : 1) * (0.5 + r() * 0.7), len * (0.3 + 0.3 * r()), ww * 0.7, depth + 1); } };
      const a0 = (o.angle ?? r() * 360) * Math.PI / 180;
      grow(W / 2 - (Math.cos(a0) * W) * 0.42, H / 2 - (Math.sin(a0) * H) * 0.42, a0, Math.hypot(W, H) * 0.8, o.width ?? 3, 0);
    }); },
    /** A stain (oil, water, dirt): an irregular pool, darker at its rim, glossy if `rough` is low. */
    stain: (name, o) => { const seed = seedOf(o); return spec(name, 'stain', o, (c) => {
      const shape = noise({ scale: 3, octaves: 4, seed }).fn, inner = noise({ scale: 7, octaves: 3, seed: seed + 1 }).fn, base = col(o.color || 'oil'), rim = col(o.rim || o.color || 'oil');
      for (let y = 0; y < c.h; y++) for (let x = 0; x < c.w; x++) {
        const u = (x + 0.5) / c.w - 0.5, v = (y + 0.5) / c.h - 0.5, ang = Math.atan2(v, u), rr = Math.hypot(u, v) * 2 / (0.62 + 0.5 * shape(ang / (2 * Math.PI) + 0.5, 0.5));
        if (rr >= 1) continue; const a = (1 - smooth(0.92, 1, rr)) * (o.opacity ?? 0.8) * (0.7 + 0.3 * inner(u + 0.5, v + 0.5)), ring = smooth(0.7, 0.95, rr);
        put(c, x, y, a * (0.75 + 0.25 * ring), mixc(base, rim, ring), 0.02, o.rough ?? 0.2);
      }
    }); },
    /** A logo or emblem from SVG (drawn with sharp), as an opaque sticker with a slight raised edge. Original art only. */
    logo: (name, o) => spec(name, 'logo', o, null, { svg: o.svg, rough: o.rough ?? 0.35 }),
  };
}

export async function loadSheet(file) {
  const abs = path.resolve(file), mod = await import(pathToFileURL(abs).href + '?t=' + Date.now());
  const meta = { name: path.basename(abs).replace(/\.decals\.kiln\.js$/, ''), sizes: [1024, 512], seed: 1, pad: 8, ...(mod.meta || {}) };
  meta.sizes = [...new Set(meta.sizes.map(Number))].sort((a, b) => b - a);
  return { abs, meta, palette: mod.palette || {}, make: mod.default };
}

/** Skyline packing, tallest first: each decal goes where it sits highest up the atlas. Returns rects in pixels at size S (top-left origin). */
function pack(items, S, pad) {
  const order = items.map((it, i) => ({ it, i })).sort((a, b) => b.it.px[1] - a.it.px[1] || b.it.px[0] - a.it.px[0]);
  const sky = new Int32Array(S).fill(pad), out = [];
  for (const { it, i } of order) {
    const [w, h] = it.px; let best = null;
    for (let x = pad; x + w + pad <= S; x += 2) {
      let y = 0; for (let k = Math.max(0, x - pad); k < Math.min(S, x + w + pad); k++) y = Math.max(y, sky[k]);
      if (y + h + pad <= S && (!best || y < best.y)) best = { x, y };
    }
    if (!best) throw new Error(`The decals do not fit a ${S} px atlas (stopped at "${it.name}"). Make some smaller or raise meta.sizes[0].`);
    out[i] = { x: best.x, y: best.y, w, h };
    for (let k = Math.max(0, best.x - pad); k < Math.min(S, best.x + w + pad); k++) sky[k] = best.y + h + pad * 2;
  }
  return out;
}

export async function buildDecals(file, flags = {}) {
  const { halve, writePNG, writeWebP, getSharp } = await import('./bake.js');
  const t0 = Date.now(), sheet = await loadSheet(file), meta = sheet.meta, id = meta.name, S = meta.sizes[0], warnings = [];
  if (flags.sizes) meta.sizes = String(flags.sizes).split(',').map(Number).sort((a, b) => b - a);
  setPalette(sheet.palette); CTX.N = S;
  const items = sheet.make(decalKit(meta.seed)).filter(Boolean);
  const names = new Set(); for (const it of items) { if (names.has(it.name)) throw new Error(`Two decals are both named "${it.name}"`); names.add(it.name); }
  const rects = pack(items, S, meta.pad);
  const C = new Float32Array(S * S * 3), A = new Float32Array(S * S), H = new Float32Array(S * S), R = new Float32Array(S * S).fill(0.6);
  const sharp = await getSharp();
  for (const [k, it] of items.entries()) {
    const rc = rects[k], c = canvas(it.px[0], it.px[1]);
    if (it.kind === 'logo') {
      if (!sharp) { warnings.push(`${it.name}: logos need sharp; left empty`); continue; }
      const { data } = await sharp(Buffer.from(it.svg)).resize(it.px[0], it.px[1], { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
      for (let i = 0; i < it.px[0] * it.px[1]; i++) { const a = data[i * 4 + 3] / 255; c.a[i] = a; for (let ch = 0; ch < 3; ch++) c.rgb[i * 3 + ch] = data[i * 4 + ch] / 255; c.r[i] = it.rough; }
      // a slight raised sticker edge: height from blurred alpha
      for (let i = 0; i < c.a.length; i++) c.hgt[i] = c.a[i] * 0.4;
    } else it.draw(c);
    for (let y = 0; y < rc.h; y++) for (let x = 0; x < rc.w; x++) {
      const s = y * rc.w + x, d = (rc.y + y) * S + rc.x + x;
      A[d] = c.a[s]; H[d] = c.hgt[s]; R[d] = c.r[s]; for (let ch = 0; ch < 3; ch++) C[d * 3 + ch] = c.rgb[s * 3 + ch];
    }
  }
  // Bleed colour into the clear pixels around each decal, so filtering never pulls in black.
  bleed(C, A, S, meta.pad * 2);
  // normal from height (height units are "pixels of relief" scaled by meta.bump)
  const Nm = new Float32Array(S * S * 3), bump = meta.bump ?? 1.2;
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const i = y * S + x, hx = (H[y * S + Math.min(S - 1, x + 1)] - H[y * S + Math.max(0, x - 1)]) / 2, hy = (H[Math.min(S - 1, y + 1) * S + x] - H[Math.max(0, y - 1) * S + x]) / 2;
    let nx = -hx * bump, ny = hy * bump, nz = 1; const l = Math.hypot(nx, ny, nz); Nm[i * 3] = nx / l; Nm[i * 3 + 1] = ny / l; Nm[i * 3 + 2] = nz / l;
  }
  const dir = path.join(path.dirname(path.dirname(file)), 'out', 'surfaces', id); fs.mkdirSync(dir, { recursive: true });
  const bytes = {}, files = {};
  let cur = { N: S, C, A, H, R, Nm };
  for (const size of meta.sizes) {
    while (cur.N > size) {
      const N = cur.N, premul = new Float32Array(N * N * 3); for (let i = 0; i < N * N; i++) for (let ch = 0; ch < 3; ch++) premul[i * 3 + ch] = cur.C[i * 3 + ch] * cur.A[i];
      const A2 = halve(cur.A, N, 1), P2 = halve(premul, N, 3), C2 = new Float32Array(P2.length);
      const Cs = halve(cur.C, N, 3);                 // colour where alpha is ~0 (already bled)
      for (let i = 0; i < A2.length; i++) for (let ch = 0; ch < 3; ch++) C2[i * 3 + ch] = A2[i] > 0.02 ? P2[i * 3 + ch] / A2[i] : Cs[i * 3 + ch];
      const n2 = halve(cur.Nm, N, 3); for (let i = 0; i < n2.length; i += 3) { const l = Math.hypot(n2[i], n2[i + 1], n2[i + 2]) || 1; n2[i] /= l; n2[i + 1] /= l; n2[i + 2] /= l; }
      cur = { N: N / 2, C: C2, A: A2, H: halve(cur.H, N, 1), R: halve(cur.R, N, 1), Nm: n2 };
    }
    const P = size * size, b = (x) => Math.round(clamp01(x) * 255), rgba = new Uint8Array(P * 4), nrm = new Uint8Array(P * 3), orh = new Uint8Array(P * 3);
    let hmax = 1e-6; for (const h of cur.H) hmax = Math.max(hmax, Math.abs(h));
    for (let i = 0; i < P; i++) {
      for (let ch = 0; ch < 3; ch++) { rgba[i * 4 + ch] = b(cur.C[i * 3 + ch]); nrm[i * 3 + ch] = b(cur.Nm[i * 3 + ch] * 0.5 + 0.5); }
      rgba[i * 4 + 3] = b(cur.A[i]); orh[i * 3] = b(1 - Math.max(0, -cur.H[i] / hmax) * 0.5); orh[i * 3 + 1] = b(cur.R[i]); orh[i * 3 + 2] = b(0.5 + cur.H[i] / hmax / 2);
    }
    bytes[size] = 0;
    for (const [map, buf, ch, q] of [['color', rgba, 4, 90], ['normal', nrm, 3, 90], ['orh', orh, 3, 86]]) {
      if (size === S) await writePNG(path.join(dir, `${id}-${map}-${size}.png`), buf, size, ch);
      const w = await writeWebP(path.join(dir, `${id}-${map}-${size}.webp`), buf, size, ch, q);
      if (w) bytes[size] += fs.statSync(w).size; else warnings.push('WebP could not be written: PNG only');
      files[map] = `${id}-${map}-{size}.webp`;
    }
  }
  const contract = {
    kiln: 1, type: 'decals', name: id, about: meta.about || '', source: `surfaces/${path.basename(file)}`, sizes: meta.sizes, palette: sheet.palette,
    maps: { color: { colorSpace: 'srgb', alpha: 'straight (not premultiplied); colour bled outward under clear pixels' }, normal: { colorSpace: 'linear', convention: 'OpenGL (+Y green)' }, orh: { colorSpace: 'linear', r: 'ao', g: 'roughness', b: 'height (0.5 = flat)' } },
    files, masters: `${id}-{map}-${S}.png`,
    rects: items.map((it, k) => {
      const rc = rects[k];
      return { name: it.name, kind: it.kind, px: [rc.x, rc.y, rc.w, rc.h], uv: [+(rc.x / S).toFixed(5), +(1 - (rc.y + rc.h) / S).toFixed(5), +((rc.x + rc.w) / S).toFixed(5), +(1 - rc.y / S).toFixed(5)], metres: it.metres, tint: it.tint, ...(it.repeat && { repeat: it.repeat }), ...(it.about && { about: it.about }) };
    }),
    conventions: { px: '[x, y, w, h] at the largest size, top-left origin', uv: '[u0, v0, u1, v1] in Three.js UV space (flipY textures): (u0, v0) is the bottom-left corner', repeat: "'v': the decal tiles along its height; lay it with uv.v running past 1 inside its rect by using fract() or by stacking quads" },
    usage: { threejs: [
      `import { DecalGeometry } from 'three/addons/geometries/DecalGeometry.js';`,
      `const atlas = { map: colorTex, normalMap: normalTex, roughnessMap: orhTex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4 };`,
      `const r = contract.rects.find((d) => d.name === '${items[0]?.name}');   // r.uv = [u0, v0, u1, v1], r.metres = [w, h]`,
      `// a decal quad or DecalGeometry: remap its 0..1 UVs into r.uv, size it r.metres`,
    ].join('\n') },
  };
  fs.writeFileSync(path.join(dir, id + '.contract.json'), JSON.stringify(contract, null, 2));
  const report = { name: id, type: 'decals', rects: items.length, sizes: meta.sizes, bytes, ms: Date.now() - t0, warnings: [...new Set(warnings)] };
  fs.writeFileSync(path.join(dir, id + '.report.json'), JSON.stringify(report, null, 2));
  if (!flags['no-sheet']) {
    const { renderWith, fileUrl } = await import('./render.js');
    report.sheet = await renderWith('renderDecalSheet', { title: id, about: meta.about || '', contract, maps: { color: fileUrl(path.join(dir, `${id}-color-${S}.png`)), normal: fileUrl(path.join(dir, `${id}-normal-${S}.png`)), orh: fileUrl(path.join(dir, `${id}-orh-${S}.png`)) }, bytes }, path.join(dir, id + '.sheet.png'));
  }
  return report;
}

/** Spreads opaque colour outward into clear pixels (a few rings), so mip levels never average in black. */
function bleed(C, A, S, rings) {
  const has = new Uint8Array(S * S); for (let i = 0; i < S * S; i++) has[i] = A[i] > 0.01 ? 1 : 0;
  for (let ring = 0; ring < rings; ring++) {
    const add = [];
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      const i = y * S + x; if (has[i]) continue;
      let n = 0, r = 0, g = 0, b = 0;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const xx = x + dx, yy = y + dy; if (xx < 0 || yy < 0 || xx >= S || yy >= S) continue; const j = yy * S + xx; if (!has[j]) continue; n++; r += C[j * 3]; g += C[j * 3 + 1]; b += C[j * 3 + 2]; }
      if (n) add.push([i, r / n, g / n, b / n]);
    }
    if (!add.length) break;
    for (const [i, r, g, b] of add) { C[i * 3] = r; C[i * 3 + 1] = g; C[i * 3 + 2] = b; has[i] = 1; }
  }
}
export { hexToRgb };
