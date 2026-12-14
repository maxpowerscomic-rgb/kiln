/**
 * Detail tools: the things that make an object rich without writing every piece by hand.
 * Reached from an asset as k.loft, k.tree, k.scatter, k.rock, k.bricks and so on. Everything is seeded: same seed, same result.
 */
import * as THREE from 'three';
import { makeCards } from './cards.js';

export const random = (seed = 1) => { let a = (Math.imul(seed | 0, 2654435761) ^ 0x9e3779b9) >>> 0; const f = () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; f.in = (lo, hi) => lo + (hi - lo) * f(); return f; };
const V3 = (x, y, z) => new THREE.Vector3(x, y, z), UP = V3(0, 1, 0);
const hash = (x, y, z, s) => { let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 2147483647) ^ Math.imul(s, 1274126177); h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
/** Smooth 3D noise, 0..1, five layers deep. */
export function noise3(x, y, z, seed = 0, layers = 4) {
  let a = 0.5, s = 0, w = 0;
  for (let i = 0; i < layers; i++) {
    const X = Math.floor(x), Y = Math.floor(y), Z = Math.floor(z), f = (t) => t * t * (3 - 2 * t), u = f(x - X), v = f(y - Y), t = f(z - Z), h = (i2, j, k) => hash(X + i2, Y + j, Z + k, seed + i), L = (p, q, r) => p + (q - p) * r;
    s += a * L(L(L(h(0, 0, 0), h(1, 0, 0), u), L(h(0, 1, 0), h(1, 1, 0), u), v), L(L(h(0, 0, 1), h(1, 0, 1), u), L(h(0, 1, 1), h(1, 1, 1), u), v), t); w += a; a *= 0.5; x = x * 2.03 + 7.1; y = y * 2.03 + 3.3; z = z * 2.03 + 11.7;
  }
  return s / w;
}

import {fairProfile} from './fair-profile.js';
export function makeDetail(k) {
  const { Shape, Manifold, Mesh, box, cyl, sweep, slab, union, sphere } = k;
  const CARDS = makeCards(k);   // cut-out cards (src/cards.js)
  const solid = (verts, tris) => { const m = new Mesh({ numProp: 3, vertProperties: new Float32Array(verts), triVerts: new Uint32Array(tris) }); m.merge(); let o = new Manifold(m); if (o.volume() < 0) { for (let i = 0; i < tris.length; i += 3) [tris[i + 1], tris[i + 2]] = [tris[i + 2], tris[i + 1]]; const m2 = new Mesh({ numProp: 3, vertProperties: new Float32Array(verts), triVerts: new Uint32Array(tris) }); m2.merge(); o = new Manifold(m2); } return o; };
  const cat = (p0, p1, p2, p3, t) => 0.5 * (2 * p1 + (p2 - p0) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t * t + (3 * p1 - p0 - 3 * p2 + p3) * t * t * t);

  /**
   * Loft: one smooth skin through a row of cross-sections. Car and boat bodies, fuselages, bottles, helmets, limbs, handles.
   *   loft([{ at: -2, points: [[0, 0.9], [0.7, 0.85, 1], [0.9, 0.5], [0.8, 0.2, 1], [0, 0.2]] }, ...], { axis: 'z', sym: true })
   * points: [across, up] in order round the section, the same number in every section. A third value of 1 makes that point a hard
   * crease that runs the whole length; others curve. sym: give only the right half, from top centre to bottom centre.
   * A section with hard: true makes a crease across. axis: 'z' (default), 'x' or 'y' (then points are [x, z]).
   */
  function loft(sections, { axis = 'z', sym = false, steps = 5, seg = 4 } = {}) {
    const n = sections[0]?.points.length; if (sections.length < 2 || sections.some((s) => s.points.length !== n)) throw new Error('loft needs two or more sections with the same number of points');
    const S = sections.slice().sort((a, b) => a.at - b.at), corner = S[0].points.map((_, i) => S.some((s) => s.points[i][2]));
    const ring = (s) => {                                              // a section with its curves filled in
      const p = s.points, out = [], last = sym ? n - 1 : n, g = (i) => (sym ? p[Math.max(0, Math.min(n - 1, i))] : p[(i + n) % n]);
      for (let i = 0; i < last; i++) { const a = g(i), b = g(i + 1), h0 = corner[i] , h1 = corner[(i + 1) % n]; let z = g(i - 1), c = g(i + 2); if (h0) z = [2 * a[0] - b[0], 2 * a[1] - b[1]]; if (h1) c = [2 * b[0] - a[0], 2 * b[1] - a[1]]; if (sym && i === 0 && !h0) z = [-b[0], b[1]]; if (sym && i === last - 1 && !h1) c = [-a[0], a[1]]; for (let j = 0; j < seg; j++) { const t = j / seg; out.push([cat(z[0], a[0], b[0], c[0], t), cat(z[1], a[1], b[1], c[1], t)]); } }
      if (!sym) return out; out.push([p[n - 1][0], p[n - 1][1]]);
      return [...out.map((q) => [Math.max(0, q[0]), q[1]]), ...out.slice(1, -1).reverse().map((q) => [-Math.max(0, q[0]), q[1]])];
    };
    const R = S.map(ring), m = R[0].length, rows = [];
    for (let i = 0; i + 1 < S.length; i++) { const a = R[i], b = R[i + 1], z = S[i].hard || !i ? null : R[i - 1], c = S[i + 1].hard || i + 2 >= S.length ? null : R[i + 2], L = S[i + 1].at - S[i].at, kz = z ? L / (S[i].at - S[i - 1].at) : 1, kc = c ? L / (S[i + 2].at - S[i + 1].at) : 1;
      for (let j = 0; j < steps; j++) { const t = j / steps; rows.push([S[i].at + L * t, a.map((q, e) => [0, 1].map((d) => cat(z ? q[d] - (q[d] - z[e][d]) * kz : 2 * q[d] - b[e][d], q[d], b[e][d], c ? b[e][d] + (c[e][d] - b[e][d]) * kc : 2 * b[e][d] - q[d], t)))]); } }
    rows.push([S.at(-1).at, R.at(-1)]);
    const v = [], t = [], put = (x, y, z) => (axis === 'x' ? v.push(z, y, x) : axis === 'y' ? v.push(x, z, y) : v.push(x, y, z));
    for (const [at, r] of rows) for (const q of r) put(q[0], q[1], at);
    for (let i = 0; i + 1 < rows.length; i++) for (let j = 0; j < m; j++) { const A = i * m + j, B = i * m + ((j + 1) % m), C = A + m, D = B + m; t.push(A, B, D, A, D, C); }
    for (const [e, f] of [[0, 1], [rows.length - 1, 0]]) { const r = rows[e][1], o = e * m, c = v.length / 3; put(r.reduce((q, p) => q + p[0], 0) / m, r.reduce((q, p) => q + p[1], 0) / m, rows[e][0]); for (let a = 0; a < m; a++) { const b = (a + 1) % m; f ? t.push(c, o + b, o + a) : t.push(c, o + a, o + b); } }
    return new Shape(solid(v, t));
  }

  /** Surface points of a shape: [{ p, n }], spread evenly. */
  function sample(shape, { n = 100, gap = 0, seed = 1, where = null } = {}) {
    const mesh = shape.m.getMesh(), P = mesh.vertProperties, q = mesh.numProp, T = mesh.triVerts, cum = [], tri = []; let sum = 0; const a = V3(), b = V3(), c = V3(), r = random(seed);
    for (let i = 0; i < T.length; i += 3) { const g = (j, o) => o.set(P[T[i + j] * q], P[T[i + j] * q + 1], P[T[i + j] * q + 2]); g(0, a); g(1, b); g(2, c); const nn = b.clone().sub(a).cross(c.clone().sub(a)), A = nn.length() / 2; if (A < 1e-12) continue; nn.normalize(); sum += A; cum.push(sum); tri.push([a.clone(), b.clone(), c.clone(), nn]); }
    const out = [], cell = new Map(), key = (p, dx = 0, dy = 0, dz = 0) => `${Math.floor(p.x / gap) + dx},${Math.floor(p.y / gap) + dy},${Math.floor(p.z / gap) + dz}`;
    for (let tries = 0; out.length < n && tries < n * 30; tries++) {
      const x = r() * sum; let lo = 0, hi = cum.length - 1; while (lo < hi) { const m = (lo + hi) >> 1; if (cum[m] < x) lo = m + 1; else hi = m; }
      const [A, B, C, nn] = tri[lo]; let u = r(), w = r(); if (u + w > 1) { u = 1 - u; w = 1 - w; } const p = A.clone().addScaledVector(B.clone().sub(A), u).addScaledVector(C.clone().sub(A), w);
      if (where && !where({ x: p.x, y: p.y, z: p.z, nx: nn.x, ny: nn.y, nz: nn.z })) continue;
      if (gap) { let bad = false; for (let dx = -1; dx <= 1 && !bad; dx++) for (let dy = -1; dy <= 1 && !bad; dy++) for (let dz = -1; dz <= 1 && !bad; dz++) for (const o of cell.get(key(p, dx, dy, dz)) || []) if (o.distanceToSquared(p) < gap * gap) { bad = true; break; } if (bad) continue; const kk = key(p); (cell.get(kk) || cell.set(kk, []).get(kk)).push(p); }
      out.push({ p, n: nn });
    }
    return out;
  }
  /** Many copies of one or more small shapes at given places. Copies share texture space, so thousands stay cheap. at: [{ p, up, turn, size, item }] */
  function place(items, at, { puff = null, puffAmount = 0.65, smooth = 40, unique = 48, join = true, hang = 0, ...cardOpts } = {}) {
    if (hang) at = at.map((o) => ({ ...o, up: (o.up || UP).clone().normalize().lerp(V3(0, -1, 0), hang).add(V3(0.02, 0, 0.013)).normalize() }));          // hang: 0..1 turn each item toward straight down (hair, vines, icicles)
    if ([].concat(items).length && [].concat(items).every((s) => s && s.card)) return CARDS.placeCards(items, at, { puff, puffAmount, ...cardOpts });          // cards: see src/cards.js
    const list = [].concat(items).map((s) => s.m); if (!at.length) throw new Error('nothing to place: no spot matched');
    const mats = at.map((o) => { const y = (o.up || UP).clone().normalize(), ref = Math.abs(y.y) > 0.95 ? V3(1, 0, 0) : UP, x = ref.clone().cross(y).normalize(), z = x.clone().cross(y), a = ((o.turn || 0) * Math.PI) / 180, X = x.clone().multiplyScalar(Math.cos(a)).addScaledVector(z, Math.sin(a)), Z = X.clone().cross(y); const s = o.size || 1; return new THREE.Matrix4().makeBasis(X.multiplyScalar(s), y.multiplyScalar(s), Z.multiplyScalar(s)).setPosition(o.p); });
    const which = at.map((o, i) => (o.item ?? i) % list.length), count = which.reduce((c, w) => c + list[w].numTri(), 0);
    // A big set is drawn copy by copy from the list, so its solid is only a stand-in for the checks.
    const heavy = count > 8000, m = heavy ? Manifold.hull(mats.map((M) => { const e = M.elements; return [e[12], e[13], e[14]]; }).concat([[0, 0.001, 0], [0.001, 0, 0.001]].map((d) => [mats[0].elements[12] + d[0], mats[0].elements[13] + d[1], mats[0].elements[14] + d[2]]))) : Manifold.compose(mats.map((M, i) => list[which[i]].transform([...M.elements])));
    const s = new Shape(m); if (!join && !heavy) return s; s.copies = { items: list, mats, which, puff, puffAmount, smooth, unique };
    s.at = (x = 0, y = 0, z = 0) => place(items, at.map((o) => ({ ...o, p: o.p.clone().add(V3(x, y, z)) })), { puff: puff && [puff[0] + x, puff[1] + y, puff[2] + z], puffAmount, smooth, unique, join });
    if (heavy) for (const op of ['rot', 'scale', 'cut', 'keep', 'add', 'mirror', 'sym', 'radial', 'array', 'warp']) s[op] = () => { throw new Error(`A scattered set this big cannot be changed with .${op}(); place it where it belongs, or make it its own part`); };
    return s;
  }
  /**
   * Scatter: cover a surface with copies of something. Leaves, rivets, moss, pebbles, scales, spikes, mushrooms, snow lumps.
   *   scatter(rockShape, [tuftA, tuftB], { n: 60, gap: 0.05, size: [0.7, 1.3], where: (f) => f.ny > 0.6 })
   * Items stand along +Y with their base at y = 0. upright: 0 follows the surface, 1 always points up. sink: metres pushed in.
   */
  function scatter(on, items, { n = 100, gap = 0, seed = 1, size = [0.8, 1.2], where = null, upright = 0, sink = 0, lean = 0, ...rest } = {}) {
    const r = random(seed + 77); return place(items, sample(on, { n, gap, seed, where }).map(({ p, n: nn }) => ({ p: p.addScaledVector(nn, -sink), up: nn.clone().lerp(UP, upright).add(V3(r() - 0.5, r() - 0.5, r() - 0.5).multiplyScalar(lean)), turn: r() * 360, size: Array.isArray(size) ? r.in(...size) : size, item: Math.floor(r() * 99) })), rest);
  }

  /** Roughen: push the surface about with noise. amount: metres. size: metres per lump. detail: edge length to work at. */
  function rough(shape, { amount = 0.02, size = 0.2, seed = 1, detail = 0 } = {}) {
    const f = (x, y, z, o) => noise3(x / size + o, y / size + o * 1.7, z / size - o, seed) - 0.5;
    return new Shape((detail ? shape.m.refineToLength(detail) : shape.m).warp((v) => { const [x, y, z] = v; v[0] = x + 2 * amount * f(x, y, z, 3.1); v[1] = y + 2 * amount * f(x, y, z, 17.3); v[2] = z + 2 * amount * f(x, y, z, 41.9); }));
  }
  /** Chisel: slice n flat facets off a shape, as if carved. depth: 0..1, how far in the cuts may go. */
  function chisel(shape, { n = 14, depth = 0.25, seed = 1, breakup } = {}) {
    const r = random(seed), b = shape.bounds(), c = b.min.map((v, i) => (v + b.max[i]) / 2), h = b.max.map((v, i) => (v - b.min[i]) / 2); let m = shape.m;
    for (let i = 0; i < n; i++) { const y = 1 - (2 * (i + r())) / n, q = Math.sqrt(Math.max(0, 1 - y * y)), a = i * 2.39996 + r() * 0.8, d = V3(Math.cos(a) * q, y, Math.sin(a) * q), ext = Math.hypot(d.x * h[0], d.y * h[1], d.z * h[2]), cutAt = ext * (1 - depth * r()); m = m.trimByPlane([-d.x, -d.y, -d.z], -(d.x * c[0] + d.y * c[1] + d.z * c[2] + cutAt)); }
    return breakup ? new Shape(m).breakup({ seed, ...(typeof breakup === 'object' ? breakup : {}) }) : new Shape(m);   // breakup: opt-in, src/quality.js
  }
  /** Rock: a chiselled stone standing on y = 0. size: [w, h, d]. detail: edge length of its rough surface (0 = clean facets). */
  function rock(size = [1, 0.7, 0.9], { seed = 1, facets = 22, depth = 0.45, roughness = 0.5, detail = 0, breakup } = {}) {
    const [w, h, d] = size; let s = chisel(sphere(1, { seg: 20 }).scale(w * 0.56, h * 0.56, d * 0.56), { n: facets, depth, seed }); const big = Math.max(w, h, d);
    if (detail) s = rough(rough(s, { amount: big * 0.03 * roughness, size: big * 0.3, seed, detail }), { amount: big * 0.008 * roughness, size: big * 0.07, seed: seed + 5 });
    if (breakup) s = s.sit().breakup({ seed, ...(typeof breakup === 'object' ? breakup : {}) });   // opt-in, src/quality.js
    return s.sit();
  }

  // ------------------------------------------------------------------ plants
  const LEAF = { broad: [0.75, 1, 0.6], narrow: [0.9, 1, 0.6], oak: [0.5, 0.95, 0.55, 0.8], maple: [0.55, 1, 0.5, 0.6], round: [0.9, 1.05, 0.85], heart: [1, 0.9, 0.5], blade: [1, 0.7] };          // half-widths from stem to tip
  /** One leaf, stem end at the origin, pointing along +Y. shape: broad, narrow, oak, maple, round, heart, blade. fold and curl: 0..1. */
  function leaf({ shape = 'broad', length = 0.1, width = length * 0.6, fold = 0.35, curl = 0.35 } = {}) {
    const w = LEAF[shape]; if (!w) throw new Error(`leaf: unknown shape "${shape}". Known: ${Object.keys(LEAF).join(', ')}`);
    const n = w.length, v = [], t = [], z = (u) => -curl * length * 0.35 * u * u, th = length * 0.008, put = (x, y, zz) => v.push(x, y, zz) / 3 - 1;
    // A rim round two middle points (front and back), so a leaf is a closed solid of only 4n + 4 triangles.
    const rim = [put(0, 0, 0)]; w.forEach((q, i) => { const u = (i + 1) / (n + 1); rim.push(put((width / 2) * q, u * length, z(u) + fold * width * 0.4 * q)); }); rim.push(put(0, length, z(1))); w.slice().reverse().forEach((q, i) => { const u = (n - i) / (n + 1); rim.push(put((-width / 2) * q, u * length, z(u) + fold * width * 0.4 * q)); });
    const A = put(0, length * 0.5, z(0.5) + th), B = put(0, length * 0.5, z(0.5) - th); rim.forEach((a, i) => { const b = rim[(i + 1) % rim.length]; t.push(A, a, b, B, b, a); });
    return new Shape(solid(v, t));
  }
  /** A spray of leaves or needles on one twig, along +Y: the unit a tree is covered with. */
  function spray({ leaves = 5, seed = 1, length = 0.3, needles = false, ...l } = {}) {
    const r = random(seed), out = [];
    if (needles) { for (let i = 0; i < leaves; i++) { const u = i / leaves, a = i * 137.5; out.push(k.cone(length * 0.045, length * 0.5, { seg: 3 }).rot(0, 0, -(48 - 30 * u)).rot(0, a, 0).at(0, u * length * 0.75, 0)); } return new Shape(Manifold.compose(out.map((s) => s.m))); }
    const size = l.size || length * 0.5; for (let i = 0; i < leaves; i++) { const u = (i + 0.5) / leaves, s = size * r.in(0.8, 1.15); out.push(leaf({ length: s, width: s * (l.ratio || 0.62), shape: l.shape, fold: l.fold, curl: r.in(0.2, 0.7) }).rot(0, 180 * r() - 90, 0).rot(i === leaves - 1 ? 8 : r.in(40, 70), 0, 0).rot(0, i * 137.5, 0).at(0, u * length * 0.85, 0)); }
    return new Shape(Manifold.compose(out.map((s) => s.m)));
  }
  /**
   * Tree: grows branches toward light inside a crown shape, with thickness worked out from what each branch carries.
   *   const t = tree({ height: 8, crown: 'round', spread: 3.2, seed: 4 });   part('wood', t.wood, { surf: 'bark' }), part('leaves', t.leaves, { surf: 'leaf' })
   * crown: 'round', 'wide', 'tall', 'cone', 'vase', 'weeping', or (u) => radius share at height share u of the crown.
   * spread: crown radius. from: share of the height where branches start. limbs: how branchy (points of light). trunk: radius at the base.
   * foliage: total leaf sprays. spray: options for k.spray. roots: how many. lean, gnarl: 0..1. bare: true for a winter tree. needles: true for a conifer (use crown 'cone').
   */
  function tree({ height = 8, crown = 'round', spread = height * 0.38, from = 0.28, limbs = 500, trunk = height * 0.035, foliage = 900, spray: sp = {}, roots = 6, gnarl = 0.35, lean = 0.1, seed = 1, sides = 9, bare = false, needles = false, twig = 0, cards = false } = {}) {
    if (cards && needles) throw new Error('tree: cards are for broadleaf trees; leave cards off for needles');
    const r = random(seed), C0 = height * from, C1 = height, H = C1 - C0, env = typeof crown === 'function' ? crown : { round: (u) => Math.sqrt(Math.max(0, 1 - (2 * u - 1) ** 2 * 0.98)), wide: (u) => Math.pow(Math.max(0, 1 - u), 0.45) * Math.min(1, 0.35 + u * 4), tall: (u) => Math.sin(Math.PI * Math.min(1, 0.12 + u * 0.88)) ** 0.7, cone: (u) => Math.max(0, 1 - u) ** 0.9 * Math.min(1, 0.55 + u * 6), vase: (u) => Math.min(1, 0.2 + u * 1.2) * Math.sqrt(Math.max(0, 1 - u ** 6)), weeping: (u) => Math.sqrt(Math.max(0, 1 - u ** 3)) }[crown];
    if (!env) throw new Error('tree: crown is round, wide, tall, cone, vase, weeping or a function');
    const nodes = [], step = height * 0.022, add = (p, par, d) => { nodes.push({ p, par, d, kids: [], r: 0 }); if (par >= 0) nodes[par].kids.push(nodes.length - 1); return nodes.length - 1; };
    const dir = V3((r() - 0.5) * lean, 1, (r() - 0.5) * lean).normalize(); let cur = add(V3(0, 0, 0), -1, dir), top = needles || crown === 'cone' || crown === 'tall' ? height * 0.96 : C0 + H * 0.3;
    while (nodes[cur].p.y < top) { dir.add(V3(r() - 0.5, 0.12, r() - 0.5).multiplyScalar(gnarl * (needles ? 0.06 : 0.28))).normalize(); cur = add(nodes[cur].p.clone().addScaledVector(dir, step), cur, dir.clone()); }
    if (needles) {                                                                  // a conifer grows whorls of drooping branches
      const trunkN = nodes.length; for (let i = 2; i < trunkN; i++) { const u = (nodes[i].p.y - C0) / H; if (u < 0 || u > 0.985) continue; const cnt = Math.round(2 + 2.4 * (1 - u) + r()); for (let q = 0; q < cnt; q++) { const a = r() * Math.PI * 2, L = spread * env(u) * r.in(0.75, 1.08); let d = V3(Math.cos(a), 0.22 - 0.35 * (1 - u), Math.sin(a)).normalize(), id = i; for (let s = 0; s < L; s += step * 1.6) { d.add(V3(r() - 0.5, r() - 0.5, r() - 0.5).multiplyScalar(0.12)).add(V3(0, s > L * 0.6 ? 0.07 : -0.035, 0)).normalize(); id = add(nodes[id].p.clone().addScaledVector(d, step * 1.6), id, d.clone()); if (limbs > 250 && s > L * 0.2 && r() < 0.8) { const side = d.clone().cross(UP).normalize().multiplyScalar(r() < 0.5 ? -1 : 1).addScaledVector(d, 0.8).normalize(); let j = id; const n2 = Math.round((1 - s / L) * 3 + 1); for (let e = 0; e < n2; e++) j = add(nodes[j].p.clone().addScaledVector(side, step * 1.3), j, side); } } } }
    } else {
      let pts = []; while (pts.length < limbs) { const u = r(), a = r() * Math.PI * 2, R = spread * env(u) * Math.pow(r(), 0.36); if (!(R >= 0)) continue; const wob = 0.82 + 0.36 * noise3(Math.cos(a) * 1.4 + 5, u * 3, Math.sin(a) * 1.4 + 5, seed, 2); pts.push(V3(Math.cos(a) * R * wob, C0 + u * H, Math.sin(a) * R * wob)); }
      const reach = height * 0.35, kill = step * 1.9;
      for (let it = 0; it < 220 && pts.length; it++) {
        const pull = new Map(); for (const q of pts) { let best = -1, bd = reach * reach * (it < 30 ? 9 : 1); for (let i = 0; i < nodes.length; i++) { if (nodes[i].p.y < C0 * 0.85) continue; const d = nodes[i].p.distanceToSquared(q); if (d < bd) { bd = d; best = i; } } if (best >= 0) (pull.get(best) || pull.set(best, V3()).get(best)).add(q.clone().sub(nodes[best].p).normalize()); }
        if (!pull.size) break; const fresh = [];
        for (const [i, d] of pull) { if (nodes[i].kids.length > 3) continue; d.normalize().addScaledVector(nodes[i].d, 0.55).add(V3(r() - 0.5, r() - 0.5, r() - 0.5).multiplyScalar(gnarl * 0.9)).normalize(); fresh.push(add(nodes[i].p.clone().addScaledVector(d, step), i, d)); }
        if (!fresh.length) break; pts = pts.filter((q) => !fresh.some((i) => nodes[i].p.distanceToSquared(q) < kill * kill));
      }
      if (crown === 'weeping') { const tips = nodes.map((n, i) => i).filter((i) => nodes[i].kids.length === 0 || r() < 0.12); for (const i of tips) { let j = i, d = nodes[i].d.clone(); const floor = height * r.in(0.08, 0.3); while (nodes[j].p.y > floor) { d.add(V3((r() - 0.5) * 0.2, -0.34, (r() - 0.5) * 0.2)).normalize(); j = add(nodes[j].p.clone().addScaledVector(d, step * 1.3), j, d.clone()); } } }
    }
    const thin = twig || trunk * 0.045, pw = 2.35; for (let i = nodes.length - 1; i >= 0; i--) { const n = nodes[i]; n.load = n.kids.length ? n.kids.reduce((s, q) => s + nodes[q].load, 0) : 1; } const full = nodes[0].load; for (const n of nodes) n.r = Math.max(thin, trunk * Math.pow(n.load / full, 1 / pw)); for (const n of nodes) if (n.p.y < height * 0.1) n.r *= 1 + 0.65 * Math.exp(-n.p.y / (trunk * 1.6));
    // Follow the thickest child to make whole branches, then skin each one.
    const chains = [], start = [[0, -1]]; while (start.length) { const [i, par] = start.pop(), c = par >= 0 ? [par] : []; let j = i; for (;;) { c.push(j); const q = nodes[j].kids.slice().sort((a, b) => nodes[b].load - nodes[a].load); if (!q.length) break; for (const o of q.slice(1)) start.push([o, j]); j = q[0]; } chains.push({ c, root: par < 0 }); }
    for (let i = 0; i < roots; i++) { const a = ((i + r() * 0.6) / roots) * Math.PI * 2, L = trunk * r.in(3.2, 5.5), c = []; let id = -1; for (let s = 0; s <= 6; s++) { const u = s / 6, b = a + (r() - 0.5) * 0.25; c.push({ p: V3(Math.cos(b) * L * u, trunk * (1.15 * (1 - u) ** 2 - 0.42 * u), Math.sin(b) * L * u), r: trunk * (0.62 * (1 - u) + 0.1) }); } chains.push({ pts: c, root: true }); void id; }
    const segs = [], solids = [], minor = [];
    chains.forEach((ch, ci) => {
      let P = ch.pts || ch.c.map((i) => ({ p: nodes[i].p, r: nodes[i].r })); if (P.length < 2) return; if (!ch.root) P = [{ p: P[0].p, r: Math.min(P[0].r * 0.85, P[1].r * 1.35) }, ...P.slice(1)]; const keep = P[0].r < thin * 2.2 ? 3 : P[0].r < trunk * 0.25 ? 2 : 1; if (keep > 1) P = P.filter((_, i) => i % keep === 0 || i === P.length - 1);
      const R0 = Math.max(...P.map((q) => q.r)), n = R0 > trunk * 0.5 ? sides * 2 : R0 > trunk * 0.18 ? sides : R0 > thin * 2.2 ? 5 : 3, path = P.map((q) => q.p.toArray()), rad = (t) => { const f = t * (P.length - 1), i = Math.min(P.length - 2, Math.floor(f)); return Math.max(1e-4, P[i].r + (P[i + 1].r - P[i].r) * (f - i)) * (t >= 1 && !ch.root ? 0.5 : 1); };
      try { const s = sweep(path, { profile: 1, sides: n, scale: rad }).m; (R0 > trunk * 0.12 ? solids : minor).push(s); } catch { return; }
      let len = ci * 3.17; const T = P.map((q, i) => P[Math.min(P.length - 1, i + 1)].p.clone().sub(P[Math.max(0, i - 1)].p).normalize()); let N = Math.abs(T[0].y) < 0.9 ? UP.clone() : V3(1, 0, 0); for (let i = 0; i + 1 < P.length; i++) { N.sub(T[i].clone().multiplyScalar(N.dot(T[i]))).normalize(); const d = P[i + 1].p.clone().sub(P[i].p), l = d.length(); segs.push({ a: P[i].p, d: d.clone().divideScalar(l || 1), l, r: (P[i].r + P[i + 1].r) / 2, N: N.clone(), B: T[i].clone().cross(N), s: len, o: ci }); len += l; }
    });
    const wood = new Shape(Manifold.compose([Manifold.union(solids), ...minor]).trimByPlane([0, 1, 0], 0));
    const q = V3(); wood.rest = (c) => { let best = segs[0], bd = Infinity; q.set(...c); for (const s of segs) { const x = q.x - s.a.x, y = q.y - s.a.y, z = q.z - s.a.z, t = Math.max(0, Math.min(s.l, x * s.d.x + y * s.d.y + z * s.d.z)), d = Math.hypot(x - s.d.x * t, y - s.d.y * t, z - s.d.z * t) - s.r; if (d < bd) { bd = d; best = s; } } const s = best; return (x, y, z) => { x -= s.a.x; y -= s.a.y; z -= s.a.z; return [x * s.N.x + y * s.N.y + z * s.N.z + s.o * 0.7, s.s + x * s.d.x + y * s.d.y + z * s.d.z, x * s.B.x + y * s.B.y + z * s.B.z]; }; };
    if (bare) return { wood, leaves: null, nodes };
    const ends = nodes.filter((n) => n.r < trunk * (needles ? 0.2 : 0.16) && n.p.y > height * 0.06 && (!needles || n.par > 0)), at = [], L = sp.length || height * 0.045; if (!ends.length) throw new Error('tree: no thin branches to put leaves on; raise limbs');
    for (let i = 0; i < foliage; i++) { const n = ends[Math.floor(r() * ends.length)], out = V3(r() - 0.5, r() * 0.5 - (crown === 'weeping' ? 0.9 : 0.1), r() - 0.5).normalize(); at.push({ p: n.p.clone().addScaledVector(n.d, -step * r()), up: n.d.clone().multiplyScalar(needles ? 1.6 : 0.8).add(out), turn: r() * 360, size: r.in(0.75, 1.25), item: Math.floor(r() * 99) }); }
    for (const n of ends) if (!n.kids.length) at.push({ p: n.p.clone(), up: n.d, turn: r() * 360, size: r.in(0.8, 1.2), item: Math.floor(r() * 99) });
    if (cards) {          // leaf sprays drawn finely once, used as flat cut-out cards
      const c = cards === true ? {} : cards, items = CARDS.cardSprays({ variants: c.variants || 5, bend: c.bend ?? 0.3, surf: c.surf, leaves: c.leaves || sp.leaves || 7, length: c.length || L, size: c.size || sp.size, shape: c.shape || sp.shape || 'oak', ratio: c.ratio || sp.ratio, seed });
      return { wood, leaves: place(items, at, { puff: [0, C0 + H * 0.42, 0], puffAmount: c.puff ?? 0.6, inner: c.inner ?? 0.4, face: c.face ?? true }), nodes };
    }
    const items = [1, 2, 3, 4].map((i) => spray({ needles, ...sp, length: L, leaves: sp.leaves || (needles ? 14 : 5), seed: seed * 10 + i }));
    return { wood, leaves: place(items, at, { puff: [0, C0 + H * (needles ? 0.3 : 0.42), 0], puffAmount: 0.55, unique: 40 }), nodes };
  }
  /** Tuft: a clump of blades (grass, reeds, hair, feathers) standing on y = 0. */
  function tuft({ blades = 14, height = 0.3, width = height * 0.06, spread = height * 0.25, lean = 0.5, seed = 1, cards = false } = {}) {
    if (cards) { const c = cards === true ? {} : cards; return CARDS.cardTufts({ variants: 1, cross: c.cross ?? 2, surf: c.surf, shade: c.shade ?? 0.45, bend: c.bend, blades, height, width, seed })[0]; }
    const r = random(seed), out = []; for (let i = 0; i < blades; i++) { const a = r() * 360, h = height * r.in(0.55, 1.1), q = spread * Math.sqrt(r()); out.push(leaf({ shape: 'blade', length: h, width: width * r.in(0.8, 1.3), fold: 0.6, curl: lean * r.in(0.6, 1.8) }).rot(-lean * 22 * r(), 0, 0).rot(0, a, 0).at(Math.cos(a) * q, 0, Math.sin(a) * q)); } return new Shape(Manifold.compose(out.map((s) => s.m)));
  }

  // ------------------------------------------------------------------ building pieces. All stand on y = 0, centred on x, with their front face toward +z.
  /** Real bricks or stones, each its own block. open: [[x, y, w, h], ...] holes for doors and windows. bond: offset of alternate rows. */
  function bricks(w, h, { brick = [0.215, 0.065, 0.1], joint = 0.01, jitter = 0.004, open = [], bond = 0.5, seed = 1, irregular = 0 } = {}) {
    const r = random(seed), [bw, bh, bd] = brick, out = []; for (let y = 0, row = 0; y < h - bh * 0.4; y += bh + joint, row++) { let x = -w / 2 - (row % 2 ? (bw + joint) * bond : 0); while (x < w / 2 - 0.01) { const L = bw * (1 + irregular * (r() - 0.5)), x0 = Math.max(-w / 2, x), x1 = Math.min(w / 2, x + L); const hh = Math.min(bh, h - y); if (x1 - x0 > bw * 0.15) { let parts = [[x0, x1]]; for (const q of open) if (y + hh / 2 > q[1] && y + hh / 2 < q[1] + q[3]) parts = parts.flatMap(([a, b]) => { const l = q[0] - q[2] / 2, e = q[0] + q[2] / 2; return b <= l || a >= e ? [[a, b]] : [[a, Math.min(b, l)], [Math.max(a, e), b]].filter(([m, n]) => n - m > 0.015); }); for (const [a, b] of parts) out.push(box(b - a, hh, bd).rot(0, (r() - 0.5) * jitter * 120, 0).at((a + b) / 2, y, -bd / 2 + (r() - 0.5) * jitter * 2)); } x += L + joint; } }
    return new Shape(Manifold.compose(out.map((s) => s.m)));
  }
  /** Overlapping shingles, slates or tiles on a flat panel w wide and h up the slope, lying in the XY plane: turn it with .rot(-90 + pitch, 0, 0). */
  function shingles(w, h, { tile = [0.2, 0.3, 0.014], overlap = 0.45, jitter = 0.5, round = false, seed = 1 } = {}) {
    const r = random(seed), [tw, th, td] = tile, gap = th * (1 - overlap), items = []; const one = (W, H) => (round ? slab([[-W / 2, H], [-W / 2, W * 0.35], [-W * 0.3, 0.02 * H], [W * 0.3, 0.02 * H], [W / 2, W * 0.35], [W / 2, H]], td) : slab([[-W / 2, H], [-W / 2, 0], [W / 2, 0], [W / 2, H]], td)); const tilt = (Math.atan2(td * 1.6, gap) * 180) / Math.PI;
    for (let y = 0, row = 0; y < h - gap * 0.3; y += gap, row++) for (let x = -w / 2 - (row % 2 ? tw / 2 : 0); x < w / 2; ) { const W = tw * (1 + jitter * 0.5 * (r() - 0.5)), a = Math.max(-w / 2, x), b = Math.min(w / 2, x + W - tw * 0.03); if (b - a > tw * 0.15) items.push(one(b - a, Math.min(th, h - y + gap * 0.2)).rot(tilt, 0, (r() - 0.5) * jitter * 3).at((a + b) / 2, y + (r() - 0.5) * jitter * gap * 0.18, td * 1.7 + (r() - 0.5) * td * 0.3)); x += W; }
    return new Shape(Manifold.compose(items.map((s) => s.m)));
  }
  /** Boards side by side: floors, doors, fences, cladding. dir: 'up' or 'across'. ragged: 0..1 uneven ends. */
  function boards(w, h, { board = 0.14, thick = 0.025, gap = 0.004, dir = 'up', ragged = 0, warp = 0.3, seed = 1, open = [] } = {}) {
    const r = random(seed), W = dir === 'up' ? w : h, L = dir === 'up' ? h : w, n = Math.max(1, Math.round(W / board)), bw = W / n, out = []; for (let i = 0; i < n; i++) { const c = -W / 2 + bw * (i + 0.5), len = L * (1 - ragged * 0.12 * r()), b = box(bw - gap, len, thick, { round: thick * 0.12, seg: 1 }).rot((r() - 0.5) * warp, 0, (r() - 0.5) * warp).at(0, 0, (r() - 0.5) * thick * 0.25); out.push(dir === 'up' ? b.at(c, 0, 0) : b.at(0, -len / 2, 0).rot(0, 0, 90).at(0, c + W / 2, 0)); }
    let s = new Shape(Manifold.compose(out.map((q) => q.m))); if (open.length) s = s.cut(...open.map((q) => box(q[2], q[3], thick * 6).at(q[0], q[1], 0))); return s;
  }
  /** A window: { frame, glass } shapes, w x h, sill at y = 0. panes: [across, down]. arch: true for a round top. */
  function window_(w = 0.9, h = 1.2, { panes = [2, 3], frame = 0.06, bar = 0.025, depth = 0.1, sill = true, arch = false } = {}) {
    const out = (a) => { const W = w / 2 - a; if (!arch) return [[-W, a], [W, a], [W, h - a], [-W, h - a]]; const pts = [[-W, a], [W, a]]; for (let i = 0; i <= 12; i++) { const t = (i / 12) * Math.PI; pts.push([Math.cos(t) * W, h - w / 2 + Math.sin(t) * W]); } return pts; };
    const hole = slab(out(frame), depth * 2); let f = slab(out(0), depth).cut(hole); const bars = []; for (let i = 1; i < panes[0]; i++) bars.push(box(bar, h, depth * 0.5).at(-w / 2 + frame + ((w - frame * 2) * i) / panes[0], 0, 0)); for (let i = 1; i < panes[1]; i++) bars.push(box(w, bar, depth * 0.5).at(0, frame + ((h - frame * 2) * i) / panes[1] - bar / 2, 0)); if (bars.length) f = f.add(union(...bars).keep(slab(out(frame * 0.5), depth))); if (sill) f = f.add(box(w + 0.14, 0.05, depth + 0.1, { round: 0.01 }).at(0, -0.03, 0.05)); return { frame: f, glass: slab(out(frame * 0.6), 0.012) };
  }
  /** Straight steps, rising toward -z, front step at z = 0. */
  const stairs = (w = 1.2, n = 4, { rise = 0.17, run = 0.28, nose = 0.02 } = {}) => new Shape(Manifold.union(Array.from({ length: n }, (_, i) => box(w, rise, run * (n - i) + nose, { round: 0.008, seg: 1 }).at(0, i * rise, -(run * (n + i) - nose) / 2).m)));
  /** Greebles: a field of small machine-like blocks over a w x h panel (front toward +z), for engines, ships, robots and walls of machinery. */
  function greebles(w, h, { n = 40, depth = 0.05, seed = 1, pipes = 4 } = {}) {
    const r = random(seed), out = []; for (let i = 0; i < n; i++) { const a = w * r.in(0.05, 0.28), b = h * r.in(0.05, 0.28), d = depth * r.in(0.2, 1), x = (r() - 0.5) * (w - a), y = r() * (h - b); out.push(r() < 0.2 ? cyl(Math.min(a, b) / 2, d, { seg: 12 }).rot(90, 0, 0).at(x, y + b / 2, 0) : box(a, b, d, { round: d * 0.12, seg: 1 }).at(x, y, d / 2)); } for (let i = 0; i < pipes; i++) { const y = h * r.in(0.1, 0.9), q = depth * r.in(0.15, 0.3), y2 = h * r.in(0.1, 0.9), x = (r() - 0.5) * w * 0.6; out.push(sweep([[-w / 2, y, depth * 0.8], [x, y, depth * 0.8], [x, y2, depth * 0.8], [w / 2, y2, depth * 0.8]], { profile: q, sides: 8 })); } return new Shape(Manifold.compose(out.map((s) => s.m)));
  }
  // One step in the build replay per call, however many pieces it is made of.
  const quiet = (fn, name) => (...a) => { const t = k.trace; if (!t.on) return fn(...a); t.depth++; let r; try { r = fn(...a); } finally { t.depth--; } if (t.depth === 0) for (const s of r instanceof Shape ? [r] : Object.values(r || {}).filter((x) => x instanceof Shape)) if (s.tris < 20000) t.steps.push({ op: name, shape: s, inputs: a.flat().filter((x) => x instanceof Shape), line: null }); return r; };
  const all = { loft, place, scatter, rough, chisel, rock, leaf, spray, tree, tuft, bricks, shingles, boards, window: window_, stairs, greebles };
  return { ...Object.fromEntries(Object.entries(all).map(([n, f]) => [n, quiet(f, n)])), fairProfile, sample, random, noise: noise3, card: CARDS.card, fineSpray: CARDS.fineSpray, fineTuft: CARDS.fineTuft, fineLock: CARDS.fineLock, fineLeaf: CARDS.fineLeaf };
}
