/**
 * Cut-out cards: a finely modelled small piece (a leaf spray, a clump of grass, a feather) drawn flat-on into its own
 * texture set WITH an alpha channel, then used as a flat quad (or crossed quads, or a slightly bent quad) that carries that picture.
 * The fine original is never exported: a spray costs 2 triangles instead of thousands.
 *
 *   const spray = k.card(k.fineSpray({ length: 0.5, leaves: 7, seed: 3 }), { surf: { type: 'leaf', color: '#5f9a34' }, bend: 0.3 });
 *   k.place(spray, [{ p, up, turn, size }])  /  k.scatter(ground, [grass], { n: 400 })  /  part('x', spray)
 *   k.tree({ ..., cards: true | { surf, variants, leaves, size, bend } })      k.tuft({ ..., cards: true | { surf, cross } })
 *
 * Cards live in their own material (glTF alphaMode MASK, double sided) and their own texture set, so solid parts are untouched.
 * This file is the Node side (sources, layout, quads); src/render/cardbake.js draws the pictures on the GPU.
 */
import * as THREE from 'three';
import { toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { resolveSurf, TIERS } from './surfs.js';

const V3 = (x, y, z) => new THREE.Vector3(x, y, z), UP = V3(0, 1, 0);
const rnd = (seed = 1) => { let a = (Math.imul(seed | 0, 2654435761) ^ 0x51ed270b) >>> 0; const f = () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; f.in = (lo, hi) => lo + (hi - lo) * f(); return f; };
const cat = (p0, p1, p2, p3, t) => 0.5 * (2 * p1 + (p2 - p0) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t * t + (3 * p1 - p0 - 3 * p2 + p3) * t * t * t);

// Half-widths from stem to tip (share of the widest point). The fine versions have more lobes than src/detail.js's solid leaves.
const FINE = { broad: [0.75, 1, 0.6], narrow: [0.9, 1, 0.6], round: [0.9, 1.05, 0.85], heart: [1, 0.9, 0.5], blade: [1, 0.78, 0.5],
  oak: [0.5, 0.86, 0.66, 0.97, 0.72, 0.92, 0.64, 0.72, 0.38], maple: [0.45, 1, 0.5, 0.95, 0.35, 0.7, 0.25, 0.4] };
const outline = (shape) => { const t = FINE[shape]; if (!t) throw new Error(`fineLeaf: unknown shape "${shape}". Known: ${Object.keys(FINE).join(', ')}`); const p = [0, ...t, 0], n = p.length - 1; return (u) => { const f = Math.min(n - 1e-6, Math.max(0, u * n)), i = Math.floor(f); return Math.max(0, cat(p[Math.max(0, i - 1)], p[i], p[i + 1], p[Math.min(n, i + 2)], f - i)); }; };

/** A raw mesh source: non-indexed positions P, normals N, and R (the coordinates a pattern is worked out in; default = P). */
const empty = () => ({ P: [], N: [], R: [] });
const push = (m, o) => { for (const k of ['P', 'N', 'R']) for (let i = 0; i < o[k].length; i++) m[k].push(o[k][i]); };
function xform(mesh, M) {
  const nm = new THREE.Matrix3().getNormalMatrix(M), v = V3(0, 0, 0), n = V3(0, 0, 0), P = new Float32Array(mesh.P.length), N = new Float32Array(mesh.N.length);
  for (let i = 0; i < P.length; i += 3) { v.set(mesh.P[i], mesh.P[i + 1], mesh.P[i + 2]).applyMatrix4(M); P.set([v.x, v.y, v.z], i); n.set(mesh.N[i], mesh.N[i + 1], mesh.N[i + 2]).applyMatrix3(nm).normalize(); N.set([n.x, n.y, n.z], i); }
  return { P, N, R: mesh.R };
}
const finish = (m) => ({ P: Float32Array.from(m.P), N: Float32Array.from(m.N), R: Float32Array.from(m.R) });

/** One finely tessellated leaf (stem end at the origin, along +Y, facing +Z): a single sheet whose outline follows the leaf shape. R = (along 0..1, across -1..1, leaf id). */
function leafMesh({ shape = 'oak', length = 0.2, width = length * 0.6, fold = 0.3, curl = 0.3, sway = 0, nu = 0, ns = 6, id = 0, petiole = 0.14 } = {}) {
  const prof = outline(shape); nu ||= shape === 'oak' || shape === 'maple' ? 72 : shape === 'blade' ? 24 : 44;
  const pos = [], rest = [], W = ns + 1;
  for (let i = 0; i <= nu; i++) {
    const u = i / nu, hw0 = prof(u) * width / 2, hw = u < petiole ? Math.max(hw0 * Math.min(1, u / petiole), width * 0.03) * (u > 0 ? 1 : 0.6) : hw0;
    for (let j = 0; j <= ns; j++) {
      const s = -1 + (2 * j) / ns, x = s * hw + sway * length * u * u, z = -curl * length * 0.35 * u * u + fold * hw * 0.75 * Math.abs(s) ** 1.2 + 0.012 * length * Math.sin(u * 11 + id * 9) * Math.abs(s) * (u > petiole ? 1 : 0);
      pos.push(x, u * length, z); rest.push(u, s, id);
    }
  }
  const idx = []; for (let i = 0; i < nu; i++) for (let j = 0; j < ns; j++) { const a = i * W + j, b = a + 1, c = a + W, d = c + 1; idx.push(a, b, d, a, d, c); }
  const nor = new Float32Array(pos.length), a = V3(0, 0, 0), b = V3(0, 0, 0), c = V3(0, 0, 0);
  for (let t = 0; t < idx.length; t += 3) { a.fromArray(pos, idx[t] * 3); b.fromArray(pos, idx[t + 1] * 3); c.fromArray(pos, idx[t + 2] * 3); const f = b.sub(a).cross(c.sub(a)); for (let q = 0; q < 3; q++) { nor[idx[t + q] * 3] += f.x; nor[idx[t + q] * 3 + 1] += f.y; nor[idx[t + q] * 3 + 2] += f.z; } }
  const m = empty(); for (let t = 0; t < idx.length; t++) { const i = idx[t]; const l = Math.hypot(nor[i * 3], nor[i * 3 + 1], nor[i * 3 + 2]) || 1; m.P.push(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]); m.N.push(nor[i * 3] / l, nor[i * 3 + 1] / l, nor[i * 3 + 2] / l); m.R.push(rest[i * 3], rest[i * 3 + 1], rest[i * 3 + 2]); }
  return finish(m);
}
/** A thin round stalk through points (xy plane), radii from base to tip. */
function twigMesh(pts, r0, r1, sides = 5) {
  const rings = pts.map((p, i) => { const q = pts[Math.min(pts.length - 1, i + 1)], o = pts[Math.max(0, i - 1)], t = V3(q[0] - o[0], q[1] - o[1], 0).normalize(), b = V3(-t.y, t.x, 0), r = r0 + (r1 - r0) * (i / (pts.length - 1)); return Array.from({ length: sides }, (_, s) => { const th = (s / sides) * Math.PI * 2, n = b.clone().multiplyScalar(Math.cos(th)).add(V3(0, 0, Math.sin(th))); return { p: V3(p[0], p[1], p[2] ?? 0).addScaledVector(n, r), n }; }); });
  const m = empty(), put = (q) => { m.P.push(q.p.x, q.p.y, q.p.z); m.N.push(q.n.x, q.n.y, q.n.z); m.R.push(q.p.x, q.p.y, q.p.z); };
  for (let i = 0; i + 1 < rings.length; i++) for (let s = 0; s < sides; s++) { const s2 = (s + 1) % sides, a = rings[i][s], b = rings[i][s2], c = rings[i + 1][s], d = rings[i + 1][s2]; [a, b, d, a, d, c].forEach(put); }
  return finish(m);
}

/** Bake settings a source gets from a surf: kinds 22 (veined leaf) and 23 (grass blade) are drawn in src/render/cardbake.js. */
const LEAFSURF = { type: 'leaf', color: '#5f9a34', color2: '#2f5f1e' };

export function makeCards(k) {
  const { Shape, Manifold } = k, reg = [];
  const rot = (deg, axis) => new THREE.Matrix4().makeRotationAxis(axis, (deg * Math.PI) / 180);

  /**
   * fineSpray: a spray of finely modelled leaves with real outlines and veins on a twig, lying flat (twig along +Y, facing +Z), as the source of a card.
   *   leaves, length (twig), size (leaf length), shape (oak, maple, broad, narrow, round, heart), ratio (width / length), spread (degrees off the twig),
   *   surf (leaf colours), twig (a surf), fold, curl, seed
   */
  function fineSpray({ leaves = 7, length = 0.5, size = length * 0.5, shape = 'oak', ratio = 0.62, spread = 48, fold = 0.3, curl = 0.3, surf = LEAFSURF, twig = { type: 'bark', color: '#6b5a3c', color2: '#2e2418' }, seed = 1 } = {}) {
    const r = rnd(seed + 5), leafM = empty(), twigM = empty(), bend = r.in(-0.14, 0.14) * length, pts = []; const nT = 14;
    for (let i = 0; i <= nT; i++) { const u = i / nT; pts.push([bend * Math.sin(u * Math.PI * 0.9) + 0.02 * length * (r() - 0.5), u * length, 0]); }
    const at = (u) => { const f = Math.min(nT - 1e-6, u * nT), i = Math.floor(f), t = f - i; return [pts[i][0] + (pts[i + 1][0] - pts[i][0]) * t, pts[i][1] + (pts[i + 1][1] - pts[i][1]) * t]; };
    const Z = V3(0, 0, 1);
    for (let i = 0; i < leaves; i++) {
      const last = i === leaves - 1, u = last ? 1 : 0.2 + 0.72 * (i / Math.max(1, leaves - 1)) * 0.98, side = i % 2 ? 1 : -1, [px, py] = at(u), s = size * (last ? r.in(0.9, 1.05) : (0.78 + 0.34 * Math.sin(Math.PI * Math.min(1, u * 1.05))) * r.in(0.88, 1.08));
      const ang = last ? r.in(-10, 10) : side * (spread + r.in(-12, 14)) * (1 - 0.35 * u), M = new THREE.Matrix4().makeTranslation(px, py, 0.004 * (leaves - i) + r.in(0, 0.006)).multiply(rot(-ang, Z)).multiply(rot(r.in(-14, 14), UP));
      push(leafM, xform(leafMesh({ shape, length: s, width: s * ratio * r.in(0.9, 1.1), fold: fold * r.in(0.6, 1.3), curl: curl * r.in(0.5, 1.5), id: r(), sway: r.in(-0.06, 0.06) }), M));
    }
    push(twigM, twigMesh(pts, length * 0.011, length * 0.004));
    const parts = [{ ...finish(leafM), surf, kind: 22 }];
    if (twig) parts.push({ ...finish(twigM), surf: twig });
    return parts;
  }
  /** fineTuft: a fan of finely modelled blades from the origin, lying flat (along +Y, facing +Z). */
  function fineTuft({ blades = 14, height = 0.3, width = height * 0.07, spread = 0.5, seed = 1, surf = { type: 'leaf', color: '#7aa83c', color2: '#365c1c' } } = {}) {
    const r = rnd(seed + 9), m = empty(), Z = V3(0, 0, 1);
    for (let i = 0; i < blades; i++) {
      const t = blades === 1 ? 0.5 : i / (blades - 1), a = (t - 0.5) * 2 * spread * 70 + r.in(-6, 6), h = height * r.in(0.55, 1.05) * (1 - 0.35 * Math.abs(t - 0.5) * 2), x = (t - 0.5) * height * 0.12;
      const M = new THREE.Matrix4().makeTranslation(x, 0, 0.003 * (i % 4) + r.in(0, 0.004)).multiply(rot(-a, Z));
      push(m, xform(leafMesh({ shape: 'blade', length: h, width: width * r.in(0.8, 1.3), fold: 0.5, curl: 0.5, ns: 2, nu: 22, sway: (a > 0 ? -1 : 1) * r.in(0.1, 0.28), id: r(), petiole: 0 }), M));
    }
    return [{ ...finish(m), surf, kind: 23 }];
  }

  /**
   * fineLock: a shaggy lock of hair, fur or grass-like strands as a card source: clumped, tapered strands that fan out, sway and end ragged
   * (hanging down from the origin when used with place/scatter hang). strands, length, width (strand root width), spread (0..1 fan), curl (sway), ragged (0..1 tip length variation), surf (colour, dark at root to light at tip via color2 -> color).
   */
  function fineLock({ strands = 20, length = 0.3, width = length * 0.07, spread = 0.35, curl = 0.25, ragged = 0.4, seed = 1, surf = { type: 'fur', color: '#6a4a30', color2: '#2a1a0e' } } = {}) {
    const r = rnd(seed + 21), m = empty(), Z = V3(0, 0, 1);
    for (let i = 0; i < strands; i++) {
      const t = strands === 1 ? 0.5 : i / (strands - 1), c = (t - 0.5) * 2, a = c * spread * 40 + r.in(-5, 5), h = length * (1 - ragged * r() ** 1.5) * (1 - 0.18 * Math.abs(c)), x = c * width * 2.2;
      const M = new THREE.Matrix4().makeTranslation(x, 0, 0.0025 * (i % 5) + r.in(0, 0.003)).multiply(rot(-a, Z));
      push(m, xform(leafMesh({ shape: 'blade', length: h, width: width * r.in(0.8, 1.5), fold: 0.3, curl: 0.4, ns: 2, nu: 26, sway: (c > 0 ? -1 : 1) * curl * r.in(0.1, 1), id: r(), petiole: 0 }), M));
    }
    return [{ ...finish(m), surf, kind: 23 }];
  }

  const toParts = (src, surf) => (Array.isArray(src) && !src.P ? src : [src]).map((s) => {
    if (s && s.P) return { ...s, surf: s.surf || surf };
    if (s && s.shape && !s.m) return toParts(s.shape, s.surf || surf)[0];
    if (s && s.m) {
      const mesh = s.m.getMesh(), np = mesh.numProp, V = mesh.vertProperties, g = new THREE.BufferGeometry(), xyz = new Float32Array((V.length / np) * 3);
      for (let i = 0; i < V.length / np; i++) for (let c = 0; c < 3; c++) xyz[i * 3 + c] = V[i * np + c];
      g.setAttribute('position', new THREE.BufferAttribute(xyz, 3)); g.setIndex(new THREE.BufferAttribute(mesh.triVerts.slice(), 1));
      const q = toCreasedNormals(g.toNonIndexed(), (35 * Math.PI) / 180); return { P: q.attributes.position.array, N: q.attributes.normal.array, R: q.attributes.position.array, surf };
    }
    throw new Error('card: give a shape, a list of shapes, { shape, surf }, or the result of fineSpray / fineTuft');
  });

  /**
   * card(source, { surf, cross, bend, view, margin, shade }) turns a finely modelled piece into a picture on a quad.
   * source: a shape, [shapes], [{ shape, surf }] or fineSpray(...) / fineTuft(...). Model it standing along +Y with its face toward +Z
   * (view: 'side' looks at it from +X, 'top' from +Y). surf: the material of bare shapes.
   * cross: 2 or 3 quads crossing round the vertical axis (grass, shrubs). bend: 0..1 cups the quad (4 to 12 triangles instead of 2).
   * shade: 0..1 darkening toward the base (grass). Returns a shape that place / scatter / part accept; the picture is baked into the card texture set.
   */
  function card(src, { surf = LEAFSURF, cross = 1, bend = 0, view = 'front', margin = 0.004, shade = 0 } = {}) {
    let parts = toParts(src, surf);
    if (view !== 'front') { const M = view === 'side' ? new THREE.Matrix4().set(0, 0, -1, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0, 1) : view === 'top' ? new THREE.Matrix4().set(1, 0, 0, 0, 0, 0, -1, 0, 0, 1, 0, 0, 0, 0, 0, 1) : null; if (!M) throw new Error("card: view is 'front', 'side' or 'top'"); parts = parts.map((p) => { const q = xform(p, M); return { ...q, R: p.kind ? p.R : q.P, surf: p.surf, kind: p.kind }; }); }
    const b = { x0: Infinity, x1: -Infinity, y0: Infinity, y1: -Infinity, z0: Infinity, z1: -Infinity };
    for (const p of parts) for (let i = 0; i < p.P.length; i += 3) { b.x0 = Math.min(b.x0, p.P[i]); b.x1 = Math.max(b.x1, p.P[i]); b.y0 = Math.min(b.y0, p.P[i + 1]); b.y1 = Math.max(b.y1, p.P[i + 1]); b.z0 = Math.min(b.z0, p.P[i + 2]); b.z1 = Math.max(b.z1, p.P[i + 2]); }
    if (!(b.x1 > b.x0 && b.y1 > b.y0)) throw new Error('card: the source has no area seen from the front');
    b.x0 -= margin; b.x1 += margin; b.y0 -= margin; b.y1 += margin; b.z1 += 0.002;
    const item = { id: reg.length, parts, b, w: b.x1 - b.x0, h: b.y1 - b.y0, cross: cross === true ? 2 : Math.max(1, Math.round(cross)), bend, shade, rect: null }; reg.push(item);
    const s = makeSet([item], [new THREE.Matrix4()], [0], { puffAmount: 0 }); s.card = item; return s;
  }

  /** The shape a set of card instances stands in as: a thin hull round every quad, so checks and bounds see something solid. */
  function standIn(items, mats, which) {
    const pts = []; mats.forEach((M, i) => { const it = items[which[i]], zz = it.cross > 1 ? it.w / 2 : 0.0015; for (const x of [it.b.x0, it.b.x1]) for (const y of [it.b.y0, it.b.y1]) for (const z of [-zz, zz]) { const v = V3(x, y, z).applyMatrix4(M); pts.push([v.x, v.y, v.z]); } });
    return Manifold.hull(pts);
  }
  function makeSet(items, mats, which, o = {}) {
    const s = new Shape(standIn(items, mats, which)), set = { cards: true, items, mats, which, puff: o.puff || null, puffAmount: o.puffAmount ?? 0.65, inner: o.inner ?? (o.puff ? 0.4 : 0), tris: 0, n: mats.length };
    s.cardset = s.copies = set;
    const change = (M) => makeSet(items, mats.map((m) => M.clone().multiply(m)), which, { ...o, puff: o.puff && V3(...o.puff).applyMatrix4(M).toArray() });
    s.at = (x = 0, y = 0, z = 0) => change(new THREE.Matrix4().makeTranslation(x, y, z));
    s.rot = (x = 0, y = 0, z = 0) => change(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler((x * Math.PI) / 180, (y * Math.PI) / 180, (z * Math.PI) / 180, 'ZYX')));
    s.scale = (x = 1, y = x, z = x) => change(new THREE.Matrix4().makeScale(x, y, z));
    for (const op of ['cut', 'keep', 'add', 'mirror', 'sym', 'radial', 'array', 'warp']) s[op] = () => { throw new Error(`A card cannot be changed with .${op}(); cards are flat pictures: place them where they belong`); };
    return s;
  }

  /**
   * place for cards: at is [{ p, up, turn, size, item }] as for k.place. puff: [x, y, z] centre the shading normals bend away from (default: each card's own up,
   * which is the surface normal for scatter). puffAmount 0..1. face: true turns each card's front toward the outside of puff (+-60 degrees) so foliage
   * is seen from its lit side. inner: 0..1 how much darker cards deep inside the puff centre are (vertex colour).
   */
  function placeCards(items, at, { puff = null, puffAmount = 0.65, face = true, inner, seed = 7 } = {}) {
    const list = [].concat(items); if (!at.length) throw new Error('nothing to place: no spot matched');
    const cards = list.map((s) => s.card), own = list.map((s) => (s.cardset && s.cardset.mats.length === 1 ? s.cardset.mats[0] : new THREE.Matrix4())), r = rnd(seed), C = puff && V3(...puff);
    const mats = at.map((o) => {
      const y = (o.up || UP).clone().normalize(), ref = Math.abs(y.y) > 0.95 ? V3(1, 0, 0) : UP, x = ref.clone().cross(y).normalize(), z = x.clone().cross(y), a = ((o.turn || 0) * Math.PI) / 180;
      let X = x.clone().multiplyScalar(Math.cos(a)).addScaledVector(z, Math.sin(a));
      if (face && C) { const out = o.p.clone().sub(C); out.addScaledVector(UP, out.length() * 0.6); out.addScaledVector(y, -out.dot(y)); if (out.lengthSq() > 1e-8) { out.normalize().applyAxisAngle(y, (r() - 0.5) * 2 * ((face === true ? 60 : face) * Math.PI) / 180); X = y.clone().cross(out).normalize(); } }
      const Z = X.clone().cross(y), s = o.size || 1;
      return new THREE.Matrix4().makeBasis(X.multiplyScalar(s), y.clone().multiplyScalar(s), Z.multiplyScalar(s)).setPosition(o.p);
    });
    const which = at.map((o, i) => (o.item ?? i) % list.length);
    return makeSet(cards, mats.map((M, i) => (own[which[i]].equals(new THREE.Matrix4()) ? M : M.clone().multiply(own[which[i]]))), which, { puff, puffAmount, inner });
  }

  /** Variants of one spray as cards, for a tree or any scatter: cardSprays({ variants, ...fineSpray options, surf, bend }) */
  function cardSprays({ variants = 5, bend = 0.3, cross = 1, surf, seed = 1, ...o } = {}) {
    return Array.from({ length: variants }, (_, i) => card(fineSpray({ ...o, surf: surf || o.leafSurf || LEAFSURF, seed: seed * 17 + i * 5 }), { surf, bend, cross }));
  }
  function cardTufts({ variants = 3, cross = 2, surf, seed = 1, shade = 0.45, bend = 0, ...o } = {}) {
    return Array.from({ length: variants }, (_, i) => card(fineTuft({ ...o, ...(surf && { surf }), seed: seed * 13 + i * 7 }), { cross, shade, bend }));
  }
  return { card, fineSpray, fineTuft, fineLock, fineLeaf: leafMesh, placeCards, cardSprays, cardTufts, cardRegistry: reg };
}

// ---------------------------------------------------------------------------------------------------- geometry and texture layout

/** Local vertices of one card (its quad, bent or crossed): positions, normals, 0..1 position in the card (t = across, v = up), indices. */
function template(it) {
  const cols = it.bend > 0 ? 2 : 1, rows = 1, { x0, x1, y0, y1 } = it.b, xc = (x0 + x1) / 2, P = [], N = [], T = [], I = [];
  for (let q = 0; q < it.cross; q++) {
    const ang = (Math.PI * q) / it.cross, c = Math.cos(ang), s = Math.sin(ang), base = P.length / 3;
    for (let j = 0; j <= rows; j++) for (let i = 0; i <= cols; i++) {
      const t = i / cols, v = j / rows, x = x0 + (x1 - x0) * t, y = y0 + (y1 - y0) * v, e = 2 * t - 1, w = it.w, h = it.h;
      const z = it.bend * w * 0.22 * (1 - e * e) - it.bend * h * 0.1 * v * v, dzx = -it.bend * w * 0.22 * 2 * e * 2 / w, dzy = -it.bend * h * 0.2 * v / h;
      const n = V3(-dzx, -dzy, 1).normalize(), lx = x - xc;
      P.push(xc + lx * c + z * s, y, -lx * s + z * c); N.push(n.x * c + n.z * s, n.y, -n.x * s + n.z * c); T.push(t, v);
    }
    for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) { const a = base + j * (cols + 1) + i, b = a + 1, d = a + cols + 1, e2 = d + 1; I.push(a, b, e2, a, e2, d); }
  }
  return { P, N, T, I };
}

/** Indexed geometry of a set of card instances, laid out copy by copy (so src/lod.js can keep a share of whole cards): position, normal, uv, color. */
export function cardsGeometry(set, size) {
  const T = set.items.map(template), nv = Math.max(...T.map((t) => t.P.length / 3)), ni = Math.max(...T.map((t) => t.I.length)), n = set.mats.length;
  const P = new Float32Array(n * nv * 3), N = new Float32Array(P.length), UV = new Float32Array(n * nv * 2), COL = new Float32Array(P.length).fill(1), idx = new Uint32Array(n * ni);
  const C = set.puff && V3(...set.puff), nm = new THREE.Matrix3(), v = V3(0, 0, 0), nn = V3(0, 0, 0), o = V3(0, 0, 0), up = V3(0, 0, 0);
  let R = 1e-6; if (C) for (const M of set.mats) R = Math.max(R, V3(M.elements[12], M.elements[13], M.elements[14]).distanceTo(C));
  for (let i = 0; i < n; i++) {
    const M = set.mats[i], it = set.items[set.which[i]], t = T[set.which[i]], rc = it.rect; if (!rc) throw new Error('card: not laid out');
    nm.getNormalMatrix(M); up.set(M.elements[4], M.elements[5], M.elements[6]).normalize();
    for (let j = 0; j < nv; j++) {
      const q = Math.min(j, t.P.length / 3 - 1), w = (i * nv + j);
      v.set(t.P[q * 3], t.P[q * 3 + 1], t.P[q * 3 + 2]).applyMatrix4(M); nn.set(t.N[q * 3], t.N[q * 3 + 1], t.N[q * 3 + 2]).applyMatrix3(nm).normalize();
      if (set.puffAmount > 0) { if (C) { o.copy(v).sub(C); o.y *= 0.3; o.normalize(); } else o.copy(up); nn.lerp(o, set.puffAmount).normalize(); }
      P.set([v.x, v.y, v.z], w * 3); N.set([nn.x, nn.y, nn.z], w * 3);
      UV[w * 2] = (rc[0] + t.T[q * 2] * rc[2]) / size; UV[w * 2 + 1] = (rc[1] + (1 - t.T[q * 2 + 1]) * rc[3]) / size;
      let g = 1; if (it.shade) g *= 1 - it.shade * (1 - t.T[q * 2 + 1]) ** 1.4; if (C && set.inner) { const d = Math.min(1, v.distanceTo(C) / R); g *= 1 - set.inner * (1 - d) ** 1.5; }
      COL[w * 3] = COL[w * 3 + 1] = COL[w * 3 + 2] = g;
    }
    for (let j = 0; j < ni; j++) idx[i * ni + j] = i * nv + (j < t.I.length ? t.I[j] : 0);
  }
  set.tris = ni / 3; set.n = n;
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.BufferAttribute(N, 3)); g.setAttribute('uv', new THREE.BufferAttribute(UV, 2)); g.setAttribute('color', new THREE.BufferAttribute(COL, 3));
  g.setIndex(new THREE.BufferAttribute(n * nv > 65535 ? idx : new Uint16Array(idx), 1)); g.computeBoundingBox(); return g;
}

/** Lay every used card out in one atlas and describe the bake job for the browser. sets: the card sets of the asset's parts. */
export function prepareCards(sets, meta = {}) {
  const used = [...new Set(sets.flatMap((s) => s.items))], S = meta.cardTexture || Math.min(2048, TIERS[meta.detail || 'game'].texture), pad = 6, maxPpm = meta.cardRes || 1600;
  const order = used.slice().sort((a, b) => b.h - a.h);
  const pack = (k, commit) => { let x = pad, y = pad, row = 0; for (const c of order) { const w = Math.max(8, Math.round(c.w * k)) + pad, h = Math.max(8, Math.round(c.h * k)) + pad; if (w + pad > S) return false; if (x + w > S) { x = pad; y += row; row = 0; } if (y + h > S) return false; if (commit) c.rect = [x, y, w - pad, h - pad]; x += w; row = Math.max(row, h); } return true; };
  let lo = 0, hi = maxPpm; if (pack(hi, false)) lo = hi; else for (let i = 0; i < 24; i++) { const m = (lo + hi) / 2; if (pack(m, false)) lo = m; else hi = m; }
  if (!lo || !pack(lo, true)) throw new Error('The cards do not fit in their texture; raise meta.cardTexture or use fewer, smaller card sources');
  const parts = [], cards = []; let n = 0;
  for (const it of used) { const ids = []; for (const p of it.parts) { const s = { ...resolveSurf(p.surf || LEAFSURF, 'card'), wear: 0, dirt: 0, top: 0 }; if (p.kind) { s.kind = p.kind; s.depth = Math.max(s.depth, 0.0014); } ids.push(parts.length); parts.push({ start: n, count: p.P.length / 3, surf: s }); n += p.P.length / 3; } cards.push({ rect: it.rect, b: [it.b.x0, it.b.x1, it.b.y0, it.b.y1, it.b.z0, it.b.z1], parts: ids, ppm: it.rect[2] / it.w }); }
  const data = new Float32Array(n * 9); let at = 0; for (const key of ['P', 'N', 'R']) for (const it of used) for (const p of it.parts) { data.set(p[key], at); at += p[key].length; }
  return { size: S, ppm: Math.round(lo), count: used.length, data, job: { size: S, verts: n, parts, cards, painted: meta.painted ?? 0, relief: meta.relief ?? 1 } };
}
