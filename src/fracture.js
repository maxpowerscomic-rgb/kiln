/**
 * Breakable items. At build time every part is cut into solid pieces, and every crack between two pieces
 * is recorded as a bond: where it is, how big it is, how hard it is to open. The pieces travel inside the
 * model file as a second scene ("kiln_pieces"); runtime/kiln-break.js lets a game break the item where it is hit.
 *
 *   export const breakable = true;                                  // in an asset: ceramic, about 12 pieces
 *   export const breakable = { material: 'wood', pieces: 16 };      // or say how
 *   part('pane', shape, { swatch: 'water', finish: 'glass', material: 'glass' })   // one part can differ
 *
 * assets/<id>.break.json (written by the app's Breakable button and by `kiln break`) overrides the code.
 *
 * How a part is cut: seed points are scattered over it, and each piece is the part's solid inside the region
 * nearest one seed (a Voronoi cell). Kiln parts are closed solids, so every piece is a closed solid too, with a
 * real inside face where it was cut. The outside keeps the part's exact colours and shading.
 */
import * as THREE from 'three';
import { mergeVertices, mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import fs from 'node:fs';
import { swatchUV, swatchColor, INDEX } from './palette.js';
import { jointOf } from './export.js';

/**
 * How each material breaks.
 *   density   kg per m3 as built (Kiln parts are solid blocks, so these are lighter than the real thing)
 *   strength  how hard a crack is to open, per m2 of crack
 *   pieces    share of the item's piece count this material takes (0 = never cut, comes away whole)
 *   grain     how many times longer than wide its splinters are
 *   bounce, grip   how pieces land
 *   inside    swatch of a freshly broken face (null = the part's own swatch)
 *   dust      colour of the puffs       puff: how much dust       sparks: bright flecks, 0 to 1
 */
export const MATERIALS = {
  ceramic: { density: 1900, strength: 60, pieces: 1, grain: 1, bounce: 0.25, grip: 0.6, inside: 'cream', dust: '#e9dfce', puff: 1, sparks: 0 },
  glass: { density: 2200, strength: 30, pieces: 1.5, grain: 1, bounce: 0.2, grip: 0.35, inside: null, dust: '#f2fbff', puff: 0.35, sparks: 0.6 },
  stone: { density: 2300, strength: 260, pieces: 0.9, grain: 1, bounce: 0.15, grip: 0.8, inside: null, dust: '#d4cfc5', puff: 1.4, sparks: 0 },
  wood: { density: 550, strength: 170, pieces: 1, grain: 3.2, bounce: 0.3, grip: 0.7, inside: 'wood_light', dust: '#dcc199', puff: 0.7, sparks: 0 },
  metal: { density: 1400, strength: 350, pieces: 0.6, grain: 1, bounce: 0.3, grip: 0.5, inside: null, dust: '#c9cdd2', puff: 0.3, sparks: 1 },
  soft: { density: 300, strength: 250, pieces: 0.4, grain: 1, bounce: 0.05, grip: 0.9, inside: null, dust: '#d9d2c2', puff: 0.5, sparks: 0 },
  fixed: { density: 2300, strength: 1e9, pieces: 0, grain: 1, bounce: 0, grip: 1, inside: null, dust: '#d4cfc5', puff: 0, sparks: 0 },
};
export const BREAK_MATERIALS = Object.keys(MATERIALS);
export const breakFile = (abs) => abs.replace(/\.kiln\.js$/, '.break.json');

/** A part's material: what it says, else what its swatch, finish or surface pattern implies, else the item's. */
export function materialOf(p, fallback) {
  if (p.material && MATERIALS[p.material]) return p.material;
  const f = p.finish?.key || '', s = p.swatch || '', d = p.detail || '';
  if (f === 'glass' || f === 'gem' || s.startsWith('gem_')) return 'glass';
  if (/^(wood|bark)/.test(s) || ['woodgrain', 'planks', 'bark'].includes(d)) return 'wood';
  if (['metal', 'polished', 'chrome'].includes(f) || /^(iron|steel|gold|brass|copper)/.test(s) || ['brushed', 'hammered'].includes(d)) return 'metal';
  if (/^(stone|slate|bone)/.test(s) || d === 'stone') return 'stone';
  if (/^(leaf|moss|hay|rope|leather|skin|water)/.test(s) || ['weave', 'leather', 'scales'].includes(d)) return 'soft';
  return fallback;
}

/** The break settings for an asset: its code's `breakable`, overridden by the sidecar file. null = not breakable. */
export function breakSettings(mod, absFile) {
  let side = null; try { side = JSON.parse(fs.readFileSync(breakFile(absFile), 'utf8')); } catch { /* no sidecar */ }
  const src = mod.breakable === true ? {} : mod.breakable && typeof mod.breakable === 'object' ? mod.breakable : null;
  if (!(side && side.on !== undefined ? side.on : !!src)) return null;
  const { on, ...over } = side || {};
  const s = { material: 'ceramic', pieces: 12, seed: 1, toughness: 1, ...(src || {}), ...over };
  if (!MATERIALS[s.material] || s.material === 'fixed') s.material = 'ceramic';
  s.pieces = Math.max(1, Math.min(60, Math.round(+s.pieces || 12)));
  s.toughness = Math.max(0.05, Math.min(50, +s.toughness || 1));
  s.seed = Math.round(+s.seed || 1);
  if (s.inside && INDEX[s.inside] === undefined) delete s.inside;
  return s;
}

const mulberry = (a) => () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const hashStr = (s) => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; };
const free = (...ms) => { for (const m of ms) try { m?.delete?.(); } catch { /* already freed */ } };
const hex = (rgb) => '#' + rgb.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');
const unhex = (h) => [1, 3, 5].map((k) => parseInt(h.slice(k, k + 2), 16));
const r4 = (v) => +(+v).toFixed(4);

/** The part's finished surface (position, normal, colour UV) as a solid the cutter can cut, keeping the look. */
function solidWithLook(k, g) {
  const pos = g.attributes.position, nrm = g.attributes.normal, uv = g.attributes.uv, n = pos.count, vp = new Float32Array(n * 8);
  for (let i = 0; i < n; i++) { vp[i * 8] = pos.getX(i); vp[i * 8 + 1] = pos.getY(i); vp[i * 8 + 2] = pos.getZ(i); vp[i * 8 + 3] = nrm.getX(i); vp[i * 8 + 4] = nrm.getY(i); vp[i * 8 + 5] = nrm.getZ(i); vp[i * 8 + 6] = uv.getX(i); vp[i * 8 + 7] = uv.getY(i); }
  const id = k.Manifold.reserveIDs(1);
  try {
    const mesh = new k.Mesh({ numProp: 8, vertProperties: vp, triVerts: new Uint32Array(g.index.array), runIndex: new Uint32Array([0, g.index.count]), runOriginalID: new Uint32Array([id]) });
    mesh.merge();
    const m = new k.Manifold(mesh);
    if (m.status() !== 'NoError' || m.isEmpty()) { free(m); return null; }
    return { m, id };
  } catch { return null; }
}

/** Seed points spread evenly over a part: random surface points pushed a little inward, each new one kept far from the others. */
function seedsFor(g, n, rand, w) {
  const pos = g.attributes.position, idx = g.index.array, tris = idx.length / 3, cum = new Float64Array(tris);
  const A = new THREE.Vector3(), B = new THREE.Vector3(), C = new THREE.Vector3(), N = new THREE.Vector3(); let total = 0;
  for (let t = 0; t < tris; t++) { A.fromBufferAttribute(pos, idx[t * 3]); B.fromBufferAttribute(pos, idx[t * 3 + 1]); C.fromBufferAttribute(pos, idx[t * 3 + 2]); total += N.subVectors(B, A).cross(C.sub(A)).length() / 2; cum[t] = total; }
  const size = g.boundingBox.getSize(new THREE.Vector3()), depth = Math.min(size.x, size.y, size.z) * 0.18;
  const sample = () => {
    const r = rand() * total; let lo = 0, hi = tris - 1; while (lo < hi) { const mid = (lo + hi) >> 1; if (cum[mid] < r) lo = mid + 1; else hi = mid; }
    A.fromBufferAttribute(pos, idx[lo * 3]); B.fromBufferAttribute(pos, idx[lo * 3 + 1]); C.fromBufferAttribute(pos, idx[lo * 3 + 2]);
    N.subVectors(B, A).cross(new THREE.Vector3().subVectors(C, A)).normalize();
    let u = rand(), v = rand(); if (u + v > 1) { u = 1 - u; v = 1 - v; }
    const d = depth * (0.15 + 0.85 * rand());
    return [A.x + (B.x - A.x) * u + (C.x - A.x) * v - N.x * d, A.y + (B.y - A.y) * u + (C.y - A.y) * v - N.y * d, A.z + (B.z - A.z) * u + (C.z - A.z) * v - N.z * d];
  };
  const d2 = (a, b) => w[0] * (a[0] - b[0]) ** 2 + w[1] * (a[1] - b[1]) ** 2 + w[2] * (a[2] - b[2]) ** 2;
  const seeds = [sample()];
  while (seeds.length < n) {
    let best = null, bd = -1;
    for (let c = 0; c < 5; c++) { const p = sample(); let m = Infinity; for (const s of seeds) m = Math.min(m, d2(p, s)); if (m > bd) { bd = m; best = p; } }
    seeds.push(best);
  }
  return seeds;
}

/** The region nearer seed i than any other seed (distances weighted by w), as a solid. */
function cellFor(k, i, seeds, w, box) {
  const s = box.getSize(new THREE.Vector3()).multiplyScalar(1.2).addScalar(0.05), c = box.getCenter(new THREE.Vector3());
  let cell = k.Manifold.cube([s.x, s.y, s.z], true).translate([c.x, c.y, c.z]);
  const si = seeds[i];
  for (let j = 0; j < seeds.length; j++) {
    if (j === i) continue; const sj = seeds[j];
    const n = [w[0] * (si[0] - sj[0]), w[1] * (si[1] - sj[1]), w[2] * (si[2] - sj[2])], len = Math.hypot(...n); if (len < 1e-9) continue;
    const off = 0.5 * (w[0] * (si[0] ** 2 - sj[0] ** 2) + w[1] * (si[1] ** 2 - sj[1] ** 2) + w[2] * (si[2] ** 2 - sj[2] ** 2)) / len;
    const next = cell.trimByPlane(n, off); free(cell); cell = next;
  }
  const out = cell.asOriginal(); free(cell); return out;
}

/**
 * Read one cut piece back from the cutter: triangles from the part keep its normals and colours,
 * triangles from the cut get a flat normal and the inside colour. Also measures the piece.
 */
function readFragment(m, partID, insideUV) {
  const mesh = m.getMesh(), np = mesh.numProp, V = mesh.vertProperties, T = mesh.triVerts, runs = mesh.runOriginalID, ri = mesh.runIndex;
  const P = [], Nn = [], U = [], K = [], caps = [];
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), fn = new THREE.Vector3(), e = new THREE.Vector3();
  let vol = 0, cx = 0, cy = 0, cz = 0, area = 0;
  const box = new THREE.Box3();
  for (let r = 0; r < runs.length; r++) {
    const surface = np >= 8 && runs[r] === partID;
    for (let t = ri[r]; t < ri[r + 1]; t += 3) {
      const i0 = T[t] * np, i1 = T[t + 1] * np, i2 = T[t + 2] * np;
      a.set(V[i0], V[i0 + 1], V[i0 + 2]); b.set(V[i1], V[i1 + 1], V[i1 + 2]); c.set(V[i2], V[i2 + 1], V[i2 + 2]);
      fn.subVectors(b, a).cross(e.subVectors(c, a)); const ar = fn.length() / 2; if (ar < 1e-12) continue;
      fn.normalize(); area += ar;
      const v6 = a.dot(e.copy(b).cross(c)) / 6; vol += v6; cx += v6 * (a.x + b.x + c.x) / 4; cy += v6 * (a.y + b.y + c.y) / 4; cz += v6 * (a.z + b.z + c.z) / 4;
      box.expandByPoint(a); box.expandByPoint(b); box.expandByPoint(c);
      P.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
      if (surface) {
        for (const i of [i0, i1, i2]) {
          let nx = V[i + 3], ny = V[i + 4], nz = V[i + 5]; const l = Math.hypot(nx, ny, nz);
          if (l < 1e-6) { nx = fn.x; ny = fn.y; nz = fn.z; } else { nx /= l; ny /= l; nz /= l; }
          Nn.push(nx, ny, nz); U.push(V[i + 6], V[i + 7]); K.push(0);
        }
      } else {
        const mid = [(a.x + b.x + c.x) / 3, (a.y + b.y + c.y) / 3, (a.z + b.z + c.z) / 3];
        for (const q of [a, b, c]) { Nn.push(fn.x, fn.y, fn.z); const [u, v] = insideUV(q, fn); U.push(u, v); K.push(1); }
        caps.push({ a: a.toArray(), b: b.toArray(), c: c.toArray(), n: fn.toArray(), mid, area: ar });
      }
    }
  }
  if (!P.length || !(vol > 0)) return null;
  let g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(Nn, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2)); g.setAttribute('cap', new THREE.Uint8BufferAttribute(K, 1));
  g = mergeVertices(g, 1e-5); g.computeBoundingBox();
  return { geometry: g, caps, volume: vol, com: [cx / vol, cy / vol, cz / vol], box, area, tris: g.index.count / 3 };
}

const inTri = (p, t, tol) => {
  const [ax, ay, az] = t.a, [nx, ny, nz] = t.n;
  if (Math.abs((p[0] - ax) * nx + (p[1] - ay) * ny + (p[2] - az) * nz) > tol) return false;
  const edge = (u, v) => { const ex = v[0] - u[0], ey = v[1] - u[1], ez = v[2] - u[2], px = p[0] - u[0], py = p[1] - u[1], pz = p[2] - u[2]; return (ey * pz - ez * py) * nx + (ez * px - ex * pz) * ny + (ex * py - ey * px) * nz; };
  const lim = -tol * Math.sqrt(t.area);
  return edge(t.a, t.b) >= lim && edge(t.b, t.c) >= lim && edge(t.c, t.a) >= lim;
};

/**
 * Cut a built asset into pieces.  k: the modelling kit (for the solid cutter).  built: { meta, parts, bounds }.
 * Returns { settings, pieces, bonds, materials, stats, warnings }.
 */
export function fracture(k, built, settings) {
  const t0 = Date.now(), { parts, bounds } = built, warnings = [], lap = {}; let tl = t0;
  const mark = (name) => { const now = Date.now(); lap[name] = now - tl; tl = now; };
  const D = bounds.getSize(new THREE.Vector3()).length() || 1, tol = Math.max(0.002, D * 0.004);
  const byName = new Map(parts.map((p) => [p.name, p]));
  const poseRoot = (p, n = 0) => (jointOf(p) ? p : p.rides && byName.has(p.rides) && p.rides !== p.name && n < 50 ? poseRoot(byName.get(p.rides), n + 1) : null);

  // ---- how many pieces each part gets: by its share of the item's surface, scaled by its material
  const info = parts.map((p) => {
    const matName = materialOf(p, settings.material), mat = MATERIALS[matName];
    const pos = p.geometry.attributes.position, idx = p.geometry.index.array; let area = 0;
    const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
    for (let t = 0; t < idx.length; t += 3) { a.fromBufferAttribute(pos, idx[t]); b.fromBufferAttribute(pos, idx[t + 1]); c.fromBufferAttribute(pos, idx[t + 2]); area += b.sub(a).cross(c.sub(a)).length() / 2; }
    return { p, matName, mat, area, root: poseRoot(p) };
  });
  const cuttable = info.filter((x) => x.mat.pieces > 0), ownArea = cuttable.reduce((s, x) => s + x.area, 0) || 1;
  // A family export (src/family.js) shares piece counts out by one member's size, so an identical part breaks identically in all of them.
  const totalArea = settings.ref?.area || ownArea, across = settings.ref?.size || D;
  // No part comes through a break untouched: every part but a 'fixed' one is cut at least twice (three times if it is a big part).
  for (const x of info) {
    if (!(x.mat.pieces > 0)) { x.n = 1; continue; }
    const s = x.p.geometry.boundingBox.getSize(new THREE.Vector3()), share = Math.max(s.x, s.y, s.z) / across, least = share >= 0.15 ? 3 : 2;
    x.n = Math.max(least, Math.min(40, Math.round(settings.pieces * (x.area / totalArea) * x.mat.pieces)));
  }

  // ---- cut each part
  const frags = [];
  for (const x of info) {
    const { p, mat, matName } = x, g = p.geometry, size = g.boundingBox.getSize(new THREE.Vector3());
    const insideSwatch = settings.inside || mat.inside || p.swatch;
    const insideUV = p.detail
      ? (q, n) => [(Math.abs(n.x) > Math.abs(n.z) ? q.z : q.x) / p.detailSize, 0.004 + 0.3 * 0.992]
      : (q, n) => swatchUV(insideSwatch, 0.3 + 0.3 * (0.5 - 0.5 * n.y));
    const whole = (why) => {            // the part as one piece, exactly as built
      if (why) warnings.push(`${p.name}: ${why}, so it stays in one piece`);
      const gg = g.clone(); gg.computeBoundingBox(); gg.setAttribute('cap', new THREE.Uint8BufferAttribute(new Uint8Array(gg.attributes.position.count), 1));
      const c = gg.boundingBox.getCenter(new THREE.Vector3());
      frags.push({ x, cell: 0, geometry: gg, caps: [], volume: Math.max(p.volume || 0, 1e-9), com: c.toArray(), box: gg.boundingBox.clone(), area: x.area, tris: gg.index.count / 3, m: p.shape.m, seeds: null });
    };
    if (p.voxel) { whole(x.n > 1 ? 'voxel parts cannot be cut yet' : ''); continue; }
    const solid = solidWithLook(k, g);
    if (!solid) { whole(x.n > 1 ? 'its surface could not be turned back into a solid' : ''); continue; }
    try {
      // splinters run along the grain: the part's long axis, or up if it has none
      const w = [1, 1, 1];
      if (mat.grain > 1) { const dims = [size.x, size.y, size.z], long = dims.indexOf(Math.max(...dims)), sorted = dims.slice().sort((u, v) => v - u); w[sorted[0] > sorted[1] * 1.35 ? long : 1] = 1 / (mat.grain * mat.grain); }
      const rand = mulberry(hashStr(p.name) ^ (settings.seed * 2654435761));
      const seeds = x.n > 1 ? seedsFor(g, x.n, rand, w) : null, before = frags.length;
      const cells = seeds ? seeds.map((_, i) => i) : [0];
      for (const i of cells) {
        const cell = seeds ? cellFor(k, i, seeds, w, g.boundingBox) : null;
        const cut = cell ? solid.m.intersect(cell) : solid.m;
        if (!cut.isEmpty()) for (const comp of cut.decompose()) {
          const f = readFragment(comp, solid.id, insideUV);
          if (f) frags.push({ x, cell: i, ...f, m: comp, seeds, w }); else free(comp);
        }
        if (cell) free(cell, cut);
      }
      if (frags.length === before) whole('cutting it left nothing');
    } catch (e) { warnings.push(`${p.name}: could not be cut (${e.message}), so it stays in one piece`); frags.length = frags.findLastIndex((f) => f.x !== x) + 1; whole(''); }
  }
  frags.forEach((f, i) => (f.i = i));
  mark('cut');

  // ---- bonds: cracks inside a part (the shared cut faces), then contacts between parts
  const bond = new Map(), key = (a, b) => (a < b ? a + ':' + b : b + ':' + a);
  const addBond = (a, b, area, at, n) => {
    const kk = key(a, b); let o = bond.get(kk); if (!o) bond.set(kk, (o = { a: Math.min(a, b), b: Math.max(a, b), area: 0, x: 0, y: 0, z: 0, n: [0, 0, 0] }));
    o.area += area; o.x += at[0] * area; o.y += at[1] * area; o.z += at[2] * area; const s = a < b ? 1 : -1; o.n[0] += n[0] * area * s; o.n[1] += n[1] * area * s; o.n[2] += n[2] * area * s;
  };
  const byPart = new Map(); for (const f of frags) (byPart.get(f.x) || byPart.set(f.x, []).get(f.x)).push(f);
  for (const list of byPart.values()) {
    for (const f of list) {
      if (!f.seeds) continue; const si = f.seeds[f.cell], w = f.w;
      const d2 = (q, s) => w[0] * (q[0] - s[0]) ** 2 + w[1] * (q[1] - s[1]) ** 2 + w[2] * (q[2] - s[2]) ** 2;
      for (const t of f.caps) {
        const di = d2(t.mid, si); let j = -1, bd = Infinity;
        for (let s = 0; s < f.seeds.length; s++) { if (s === f.cell) continue; const d = Math.abs(d2(t.mid, f.seeds[s]) - di); if (d < bd) { bd = d; j = s; } }
        t.nb = j;
      }
    }
    for (const f of list) for (const t of f.caps) {
      // the piece on the other side of this cut face: the one in the neighbouring cell whose own cut face covers this point
      const other = list.find((q) => q !== f && q.cell === t.nb && q.caps.some((u) => u.nb === f.cell && inTri(t.mid, u, tol * 0.5)));
      if (other) addBond(f.i, other.i, t.area / 2, t.mid, t.n);
    }
  }
  mark('cracks');
  const grow = (b) => b.clone().expandByScalar(tol);
  let pairs = 0, cuts = 0;
  for (let i = 0; i < frags.length; i++) for (let j = i + 1; j < frags.length; j++) {
    const A = frags[i], B = frags[j];
    if (A.x === B.x || A.x.root !== B.x.root || !grow(A.box).intersectsBox(B.box)) continue;
    pairs++;
    try {
      if (A.m.minGap(B.m, tol) >= tol) continue;
      cuts++;
      const inter = A.m.intersect(B.m);
      if (!inter.isEmpty() && inter.volume() > 1e-10) {
        const bb = inter.boundingBox(), at = [0, 1, 2].map((c) => (bb.min[c] + bb.max[c]) / 2);
        addBond(i, j, Math.max(inter.surfaceArea() / 2, 1e-5), at, [B.com[0] - A.com[0], B.com[1] - A.com[1], B.com[2] - A.com[2]]);
      } else {
        const o = grow(A.box).intersect(grow(B.box)), s = o.getSize(new THREE.Vector3()), dims = [s.x, s.y, s.z].sort((u, v) => v - u);
        addBond(i, j, Math.max(Math.min(dims[0] * dims[1] * 0.5, A.area / 6, B.area / 6), 1e-5), o.getCenter(new THREE.Vector3()).toArray(), [B.com[0] - A.com[0], B.com[1] - A.com[1], B.com[2] - A.com[2]]);
      }
      free(inter);
    } catch { /* an awkward pair: leave it unbonded */ }
  }

  mark('contacts');
  // ---- crumbs join the neighbour they are stuck to, so rivets stay on their band and specks do not become bodies
  const parent = frags.map((_, i) => i), find = (i) => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const dimOf = (f) => { const s = f.box.getSize(new THREE.Vector3()); return Math.max(s.x, s.y, s.z); };
  const members = () => { const m = new Map(); frags.forEach((f, i) => { const r = find(i); (m.get(r) || m.set(r, []).get(r)).push(f); }); return m; };
  const strongest = (set) => {
    const mine = new Set(set.map((f) => f.i)), sum = new Map();
    for (const o of bond.values()) { const ia = mine.has(o.a), ib = mine.has(o.b); if (ia === ib) continue; const other = find(ia ? o.b : o.a); if (frags[other].x.root !== set[0].x.root) continue; sum.set(other, (sum.get(other) || 0) + o.area); }
    let best = -1, ba = 0; for (const [r, a] of sum) if (a > ba) { ba = a; best = r; } return best;
  };
  for (const f of frags.slice().sort((u, v) => u.volume - v.volume)) {
    if (dimOf(f) >= D * 0.03 || f.x.matName === 'fixed') continue;
    const to = strongest([f]); if (to >= 0 && frags[to].x.matName !== 'fixed') parent[find(f.i)] = to;
  }
  const cap = Math.max(settings.pieces * 2, 24) + parts.length;
  for (let guard = 0; guard < 500; guard++) {
    const m = members(); if (m.size <= cap) break;
    const small = [...m.values()].filter((s) => s[0].x.matName !== 'fixed').sort((u, v) => u.reduce((s, f) => s + f.volume, 0) - v.reduce((s, f) => s + f.volume, 0));
    let merged = false;
    for (const s of small) { const to = strongest(s); if (to >= 0) { parent[find(s[0].i)] = to; merged = true; break; } }
    if (!merged) break;
  }

  // ---- pieces
  const groups = [...members().values()], pieceOf = new Map();
  const floorY = bounds.min.y + Math.max(0.004, (bounds.max.y - bounds.min.y) * 0.012), standing = (built.meta.origin || 'base') === 'base';
  const matKey = (p) => p.finish.key + (p.detail ? `.${p.swatch}.${p.detail}` : '');
  const pieces = groups.map((set, i) => {
    set.sort((u, v) => v.volume - u.volume); for (const f of set) pieceOf.set(f.i, i);
    const main = set[0], mat = main.x.mat, box = new THREE.Box3(); let mass = 0, vol = 0; const com = [0, 0, 0];
    for (const f of set) { const m = f.volume * f.x.mat.density; mass += m; vol += f.volume; for (let c = 0; c < 3; c++) com[c] += f.com[c] * m; box.union(f.box); }
    const byMat = new Map(); for (const f of set) { const kk = matKey(f.x.p); (byMat.get(kk) || byMat.set(kk, { part: f.x.p, geos: [] }).get(kk)).geos.push(f.geometry); }
    const prims = [...byMat.values()].map((o) => ({ part: o.part, geometry: o.geos.length > 1 ? mergeGeometries(o.geos) : o.geos[0] }));
    const dust = unhex(mat.dust), sw = swatchColor(main.x.p.swatch, 0.3);
    return {
      i, part: main.x.p.name, parts: [...new Set(set.map((f) => f.x.p.name))], frame: main.x.root?.name || null, material: main.x.matName,
      volume: vol, mass: Math.max(mass, 1e-4), com: com.map((v) => v / (mass || 1)), box, prims, tris: prims.reduce((s, o) => s + o.geometry.index.count / 3, 0),
      grounded: standing && box.min.y <= floorY, fixed: main.x.matName === 'fixed',
      dust: hex(dust.map((v, c) => v * 0.6 + sw[c] * 0.4)), fleck: hex(swatchColor(settings.inside || mat.inside || main.x.p.swatch, 0.35)),
    };
  });

  // ---- bonds between pieces (cracks inside one piece are gone), each with its strength
  const merged = new Map();
  for (const o of bond.values()) {
    const a = pieceOf.get(o.a), b = pieceOf.get(o.b); if (a === b) continue;
    const kk = key(a, b), flip = (a < b) !== (o.a < o.b) ? -1 : 1; let m = merged.get(kk); if (!m) merged.set(kk, (m = { a: Math.min(a, b), b: Math.max(a, b), area: 0, x: 0, y: 0, z: 0, n: [0, 0, 0] }));
    m.area += o.area; m.x += o.x; m.y += o.y; m.z += o.z; for (let c = 0; c < 3; c++) m.n[c] += o.n[c] * flip;
  }
  const bonds = [...merged.values()].map((m) => {
    const sa = MATERIALS[pieces[m.a].material].strength, sb = MATERIALS[pieces[m.b].material].strength, l = Math.hypot(...m.n) || 1;
    return { a: m.a, b: m.b, at: [m.x / m.area, m.y / m.area, m.z / m.area], n: m.n.map((v) => v / l), area: m.area, strength: m.area * Math.min(sa, sb) * settings.toughness };
  });
  // a moving part hangs on by its joint: one bond at the pivot between it and what it is mounted on
  const typical = bonds.length ? bonds.map((b) => b.strength).sort((u, v) => u - v)[bonds.length >> 1] : 1;
  for (const x of info) {
    const j = jointOf(x.p); if (!j) continue;
    const up = x.p.rides && byName.get(x.p.rides), upRoot = up ? poseRoot(up) : null, pv = new THREE.Vector3(...j.pivot);
    const nearest = (root) => { let best = -1, bd = Infinity; for (const pc of pieces) { if ((pc.frame || null) !== (root?.name || null)) continue; const d = pc.box.distanceToPoint(pv); if (d < bd) { bd = d; best = pc.i; } } return best; };
    const a = nearest(x.p), b = nearest(upRoot);
    if (a >= 0 && b >= 0 && a !== b && !bonds.some((o) => o.a === Math.min(a, b) && o.b === Math.max(a, b))) bonds.push({ a: Math.min(a, b), b: Math.max(a, b), at: j.pivot.slice(), n: [0, 1, 0], area: 0, strength: typical * 2, joint: true });
  }
  const bonded = new Set(bonds.flatMap((b) => [b.a, b.b]));
  for (const pc of pieces) {
    if (bonded.has(pc.i) || pc.fixed || pieces.length < 2) continue;
    let best = null, bd = Infinity; const c = new THREE.Vector3(...pc.com), q = new THREE.Vector3();
    for (const other of pieces) { if (other === pc || (other.frame || null) !== (pc.frame || null)) continue; const d = other.box.distanceToPoint(c); if (d < bd) { bd = d; best = other; } }
    if (!best || bd > D * 0.25) continue;
    best.box.clampPoint(c, q);
    bonds.push({ a: Math.min(pc.i, best.i), b: Math.max(pc.i, best.i), at: [(c.x + q.x) / 2, (c.y + q.y) / 2, (c.z + q.z) / 2], n: [0, 1, 0], area: 0, strength: typical * 0.5, loose: true });
    bonded.add(pc.i);
  }
  for (const f of frags) if (f.m !== f.x.p.shape.m) free(f.m);

  const used = [...new Set(pieces.map((p) => p.material))];
  const out = {
    settings, pieces, bonds, warnings,
    materials: Object.fromEntries(used.map((n) => { const { bounce, grip, puff, sparks } = MATERIALS[n]; return [n, { bounce, grip, puff, sparks }]; })),
    stats: { pieces: pieces.length, bonds: bonds.length, tris: pieces.reduce((s, p) => s + p.tris, 0), mass: r4(pieces.reduce((s, p) => s + p.mass, 0)), ms: Date.now() - t0, lap: { ...lap, pairs, cuts } },
  };
  Object.defineProperty(out, 'ref', { value: { area: totalArea, size: across } });      // for family exports; not part of the result that is cached or exported
  return out;
}
