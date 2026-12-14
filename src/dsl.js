/**
 * Kiln modelling vocabulary.
 *
 * Every solid is a Shape wrapping a closed Manifold, so booleans always work.
 * Units are metres, +Y is up, the asset stands on y = 0 and faces +Z.
 *
 * Placement conventions:
 *   box, cyl, cone, lathe, extrude, slab(base)  -> centred on X/Z, base at y = 0
 *   sphere, torus, capsule, blob                 -> centred at the origin
 * Angles are degrees.
 */
import ManifoldModule from 'manifold-3d';
import * as THREE from 'three';
import { MeshoptSimplifier } from 'meshoptimizer';
import { bevelManifold, breakupManifold } from './quality.js';

let wasm;
/** Build tracing state. build.js switches it on and reads `steps` afterwards. */
export const trace = { on: false, depth: 0, steps: [], file: null };
function lineOf() {
  if (!trace.file) return null;
  for (const l of new Error().stack.split('\n')) {
    if (!l.includes(trace.file)) continue;
    const m = l.match(/:(\d+):\d+\)?\s*$/); if (m) return +m[1];
  }
  return null;
}
export async function loadKit() {
  if (!wasm) { wasm = await ManifoldModule(); wasm.setup(); await MeshoptSimplifier.ready; }
  const { Manifold, CrossSection } = wasm;
  const Y_UP = [-90, 0, 0];                 // manifold builds along Z; rotate Z -> Y
  const D = { seg: 16, roundSeg: 4 };

  const round2D = (cs, r, seg) => (r > 0 ? cs.offset(-r, 'Round', 2, seg).offset(r, 'Round', 2, seg) : cs);
  const roundSegs = (r, n) => Math.max(8, Math.round(n * 4));          // circularSegments per 360°

  class Shape {
    /** rest(x, y, z) -> [x, y, z]: where a point sits when a bent thing is straightened out, so bark and grain follow it. copies: a scattered set. */
    constructor(m, rest = null) { this.m = m; this.rest = rest; }
    // ---- transforms (all return new Shapes) ----
    at(x = 0, y = 0, z = 0) { return new Shape(this.m.translate([x, y, z])); }
    move(x, y, z) { return this.at(x, y, z); }
    rot(x = 0, y = 0, z = 0) { return new Shape(this.m.rotate([x, y, z])); }
    scale(x = 1, y = x, z = x) { return new Shape(this.m.scale([x, y, z])); }
    mirror(axis = 'x') { return new Shape(this.m.mirror(axisVec(axis))); }
    /** This shape plus its mirror image across the given axis plane. */
    sym(axis = 'x') { return new Shape(this.m.add(this.m.mirror(axisVec(axis)))); }
    // ---- booleans ----
    add(...o) { return new Shape(Manifold.union([this.m, ...o.map((s) => s.m)])); }
    cut(...o) { return new Shape(this.m.subtract(Manifold.union(o.map((s) => s.m)))); }
    keep(o) { return new Shape(this.m.intersect(o.m)); }
    hull(...o) { return new Shape(Manifold.hull([this.m, ...o.map((s) => s.m)])); }
    // ---- repetition ----
    /** n copies stepping by [dx,dy,dz] (first copy stays put). */
    array(n, dx = 0, dy = 0, dz = 0) { const c = []; for (let i = 0; i < n; i++) c.push(this.m.translate([dx * i, dy * i, dz * i])); return new Shape(Manifold.union(c)); }
    /** n copies rotated evenly around the Y axis (offset first, then radial). */
    radial(n, startDeg = 0) { const c = []; for (let i = 0; i < n; i++) c.push(this.m.rotate([0, startDeg + (360 * i) / n, 0])); return new Shape(Manifold.union(c)); }
    // ---- deformation (refine first so there are vertices to bend) ----
    refine(n = 2) { return new Shape(this.m.refine(n)); }
    refineTo(len) { return new Shape(this.m.refineToLength(len)); }
    /** Round off all edges sharper than `sharp` degrees, then subdivide n times. */
    soften(n = 2, sharp = 60, smoothness = 0) { return new Shape(this.m.smoothOut(sharp, smoothness).refine(n)); }
    /** Round the hard edges (a .cut or .add leaves them) to about r metres; flat areas stay flat (src/quality.js). */
    bevel(r, opts = {}) { return new Shape(bevelManifold(this.m, r, { Manifold, Mesh: wasm.Mesh, ...opts })); }
    /** Break up large flat faces with shallow secondary facets and low noise (rocks, terrain; src/quality.js). */
    breakup(opts = {}) { return new Shape(breakupManifold(this.m, opts)); }
    warp(fn) { return new Shape(this.m.warp((v) => { const r = fn(v[0], v[1], v[2]); if (r) { v[0] = r[0]; v[1] = r[1]; v[2] = r[2]; } })); }
    /** Bend the Y extent into an arc of `deg` degrees, curving toward +X (negative: toward -X). */
    bend(deg) {
      const b = this.bounds(); const len = b.max[1] - b.min[1]; const th = (deg * Math.PI) / 180; if (!th) return this;
      const R = len / th;
      return this.warp((x, y, z) => { const a = ((y - b.min[1]) / len) * th, r = R - x; return [R - r * Math.cos(a), b.min[1] + r * Math.sin(a), z]; });
    }
    /** Scale X/Z linearly from 1 at the bottom to `top` (or [tx,tz]) at the top. */
    taper(top) {
      const [tx, tz] = Array.isArray(top) ? top : [top, top]; const b = this.bounds(); const h = b.max[1] - b.min[1] || 1;
      return this.warp((x, y, z) => { const t = (y - b.min[1]) / h; return [x * (1 + (tx - 1) * t), y, z * (1 + (tz - 1) * t)]; });
    }
    twist(deg) {
      const b = this.bounds(); const h = b.max[1] - b.min[1] || 1;
      return this.warp((x, y, z) => { const a = (((y - b.min[1]) / h) * deg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a); return [x * c - z * s, y, x * s + z * c]; });
    }
    /** Swell the middle outward by `amt` (0.1 = 10%), like a barrel. */
    bulge(amt) {
      const b = this.bounds(); const h = b.max[1] - b.min[1] || 1;
      return this.warp((x, y, z) => { const k = 1 + amt * Math.sin(((y - b.min[1]) / h) * Math.PI); return [x * k, y, z * k]; });
    }
    // ---- queries ----
    bounds() { const bb = this.m.boundingBox(); return { min: [...bb.min], max: [...bb.max] }; }
    size() { const b = this.bounds(); return b.max.map((v, i) => v - b.min[i]); }
    get tris() { return this.m.numTri(); }
    /** Rest the shape on y = 0 and centre it on X/Z. */
    sit() { const b = this.bounds(); return this.at(-(b.min[0] + b.max[0]) / 2, -b.min[1], -(b.min[2] + b.max[2]) / 2); }
  }
  const axisVec = (a) => ({ x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] })[a] || a;

  // ---------------- constructors ----------------
  /** Box, base on y = 0. `round` rounds every edge (radius), `seg` sets rounding smoothness. */
  function box(w, h, d, { round = 0, seg = 2 } = {}) {
    if (!round) return new Shape(Manifold.cube([w, h, d], true).translate([0, h / 2, 0]));
    const r = Math.min(round, w / 2 - 1e-4, h / 2 - 1e-4, d / 2 - 1e-4), pts = [];
    const ball = Manifold.sphere(r, Math.max(4, seg * 4));
    for (const sx of [-1, 1]) for (const sy of [0, 1]) for (const sz of [-1, 1]) pts.push(ball.translate([sx * (w / 2 - r), sy ? h - r : r, sz * (d / 2 - r)]));
    return new Shape(Manifold.hull(pts));
  }
  /** Cylinder from y = 0 to h. r2 = top radius (cone/frustum). `round` rounds the rim edges. */
  function cyl(r, h, { r2 = r, seg = D.seg, round = 0, roundSeg = D.roundSeg } = {}) {
    if (!round) return new Shape(Manifold.cylinder(h, r, r2, seg).rotate(Y_UP));
    return lathe([[0, 0], [r, 0], [r2, h], [0, h]], { seg, round, roundSeg });
  }
  const cone = (r, h, o = {}) => cyl(r, h, { ...o, r2: o.r2 ?? 0 });
  /** Sphere centred on the origin. seg rounds up to a multiple of 4 (geodesic). */
  const sphere = (r, { seg = D.seg } = {}) => new Shape(Manifold.sphere(r, seg));
  /** Capsule along Y, centred on the origin, total height h. */
  const capsule = (r, h, { seg = D.seg } = {}) => { const s = Manifold.sphere(r, seg), o = Math.max(0, h / 2 - r); return new Shape(Manifold.hull([s.translate([0, -o, 0]), s.translate([0, o, 0])])); };
  /**
   * Revolve a profile around Y. Points are [radius, y]. An open profile is closed
   * to the axis automatically. `round` rounds the profile's convex corners.
   */
  function lathe(points, { seg = D.seg, round = 0, roundSeg = D.roundSeg, closed = false, degrees = 360 } = {}) {
    let pts = points.map((p) => [Math.max(0, p[0]), p[1]]);
    if (!closed) { if (pts[0][0] > 0) pts.unshift([0, pts[0][1]]); if (pts.at(-1)[0] > 0) pts.push([0, pts.at(-1)[1]]); }
    // Mirror across the axis so rounding never opens a hole at the centre.
    const full = closed ? pts : [...pts, ...pts.slice().reverse().map(([x, y]) => [-x, y])];
    let cs = new CrossSection([orient(full)], 'Positive');
    cs = round2D(cs, round, roundSegs(round, roundSeg));
    return new Shape(Manifold.revolve(cs, seg, degrees).rotate(Y_UP));
  }
  /** Extrude a plan-view polygon [[x, z], ...] upward by h. scaleTop/twist like a tapered column. */
  function extrude(points, h, { round = 0, roundSeg = D.roundSeg, scaleTop = 1, twist = 0, div = 0 } = {}) {
    let cs = new CrossSection([orient(points.map(([x, z]) => [x, -z]))], 'Positive');
    cs = round2D(cs, round, roundSegs(round, roundSeg));
    return new Shape(Manifold.extrude(cs, h, div, twist, Array.isArray(scaleTop) ? scaleTop : [scaleTop, scaleTop]).rotate(Y_UP));
  }
  /**
   * Side-profile slab: a front-view polygon [[x, y], ...] given thickness d along Z
   * (centred). The workhorse for blades, axe heads, signs, planks and leaves.
   * `round` rounds the outline corners; `bevel` chamfers the front/back faces in.
   */
  function slab(points, d, { round = 0, roundSeg = D.roundSeg, bevel = 0, bevelSteps = 1 } = {}) {
    if (!Number.isInteger(bevelSteps) || bevelSteps < 1 || bevelSteps > 32) throw Error('slab bevelSteps must be 1–32');
    let cs = new CrossSection([orient(points)], 'Positive');
    cs = round2D(cs, round, roundSegs(round, roundSeg));
    const polys = cs.toPolygons();
    if (!bevel || polys.length !== 1) return new Shape(Manifold.extrude(cs, d, 0, 0, [1, 1], true));
    // A bevel too big for a thin outline folds the inset over itself; shrink it until it builds.
    for (let b = Math.min(bevel, d / 2 - 1e-4); b > 1e-4; b *= 0.6) {
      try { return new Shape(chamferSlab(polys[0].map((v) => [v[0], v[1]]), d, b, bevelSteps)); } catch { /* try smaller */ }
    }
    return new Shape(Manifold.extrude(cs, d, 0, 0, [1, 1], true));
  }
  /**
   * Sweep a cross-section along a 3D path: horns, claws, handles, rope, tentacles.
   *   path    : [[x,y,z], ...] (2+ points; densify curves yourself or use arc())
   *   profile : radius (circle) or a 2D polygon [[u,v], ...] around the path
   *   sides   : segments when profile is a radius (default 8)
   *   scale   : number or fn(t) -> number|[su,sv] along the path (0 at an end makes a point)
   *   twist   : degrees of roll from start to end
   */
  function sweep(path, { profile = 0.05, sides = 8, scale = 1, twist = 0 } = {}) {
    const prof = typeof profile === 'number'
      ? Array.from({ length: sides }, (_, i) => { const a = (i / sides) * Math.PI * 2; return [Math.cos(a) * profile, Math.sin(a) * profile]; })
      : orient(profile);
    const P = path.map((p) => new THREE.Vector3(...p)), n = P.length, m = prof.length;
    const T = P.map((p, i) => new THREE.Vector3().subVectors(P[Math.min(n - 1, i + 1)], P[Math.max(0, i - 1)]).normalize());
    let N = Math.abs(T[0].y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
    N = N.sub(T[0].clone().multiplyScalar(N.dot(T[0]))).normalize();
    const verts = [], tris = [], ringStart = [];
    for (let i = 0; i < n; i++) {
      if (i) { N.sub(T[i].clone().multiplyScalar(N.dot(T[i]))).normalize(); }
      const B = new THREE.Vector3().crossVectors(T[i], N);
      const t = n > 1 ? i / (n - 1) : 0, sc = typeof scale === 'function' ? scale(t) : scale;
      const [su, sv] = Array.isArray(sc) ? sc : [sc, sc];
      const roll = (twist * t * Math.PI) / 180, cr = Math.cos(roll), sr = Math.sin(roll);
      ringStart.push(verts.length / 3);
      if (Math.max(su, sv) < 1e-5) { verts.push(P[i].x, P[i].y, P[i].z); continue; }   // pointed end
      for (const [u0, v0] of prof) {
        const u = (u0 * cr - v0 * sr) * su, v = (u0 * sr + v0 * cr) * sv;
        verts.push(P[i].x + N.x * u + B.x * v, P[i].y + N.y * u + B.y * v, P[i].z + N.z * u + B.z * v);
      }
    }
    const ringLen = (i) => ((i + 1 < n ? ringStart[i + 1] : verts.length / 3) - ringStart[i]);
    const lens = ringStart.map((_, i) => ringLen(i));      // measured before any cap adds a vertex, so a ring that closed to a point (scale 0) is still seen as one vertex
    for (let i = 0; i + 1 < n; i++) {
      const A = ringStart[i], Bn = ringStart[i + 1], la = ringLen(i), lb = ringLen(i + 1);
      for (let j = 0; j < m; j++) {
        const k = (j + 1) % m;
        if (la === 1) tris.push(A, Bn + k, Bn + j);
        else if (lb === 1) tris.push(A + j, A + k, Bn);
        else tris.push(A + j, A + k, Bn + k, A + j, Bn + k, Bn + j);
      }
    }
    const cap = (i, flip) => {
      if (lens[i] === 1) return;                         // a pointed end needs no cap: its fan already closes it
      const c = verts.length / 3, S = ringStart[i]; let cx = 0, cy = 0, cz = 0;
      for (let j = 0; j < m; j++) { cx += verts[(S + j) * 3]; cy += verts[(S + j) * 3 + 1]; cz += verts[(S + j) * 3 + 2]; }
      verts.push(cx / m, cy / m, cz / m);
      for (let j = 0; j < m; j++) { const k = (j + 1) % m; flip ? tris.push(c, S + j, S + k) : tris.push(c, S + k, S + j); }
    };
    cap(0, false); cap(n - 1, true);
    if (signedVolume(verts, tris) < 0) for (let i = 0; i < tris.length; i += 3) { const t = tris[i + 1]; tris[i + 1] = tris[i + 2]; tris[i + 2] = t; }
    const mesh = new wasm.Mesh({ numProp: 3, vertProperties: new Float32Array(verts), triVerts: new Uint32Array(tris) });
    mesh.merge();
    return new Shape(new Manifold(mesh));
  }
  /** Points along a circular arc in the XY plane: centre [cx,cy], radius, from a0 to a1 degrees. */
  function arc(cx, cy, r, a0, a1, n = 16, z = 0) {
    return Array.from({ length: n + 1 }, (_, i) => { const a = ((a0 + ((a1 - a0) * i) / n) * Math.PI) / 180; return [cx + Math.cos(a) * r, cy + Math.sin(a) * r, z]; });
  }
  /** Extruded outline whose front and back edges are chamfered inward by b. */
  function chamferSlab(poly, d, b, steps = 1) {
    const p = orient(poly), n = p.length, nrm = [];
    for (let i = 0; i < n; i++) { const a = p[i], c = p[(i + 1) % n]; const dx = c[0] - a[0], dy = c[1] - a[1], l = Math.hypot(dx, dy) || 1; nrm.push([-dy / l, dx / l]); }
    const inset = p.map((v, i) => {
      const n1 = nrm[(i - 1 + n) % n], n2 = nrm[i]; let mx = n1[0] + n2[0], my = n1[1] + n2[1]; const ml = Math.hypot(mx, my) || 1; mx /= ml; my /= ml;
      const k = Math.min(3, 1 / Math.max(0.2, mx * n1[0] + my * n1[1])); return [v[0] + mx * b * k, v[1] + my * b * k];
    });
    // Turn the shoulder through a quarter circle, preserving the original
    // cap vertices, dimensions and single-step chamfer by default.
    const front = [[inset,d/2]];
    for (let j=1;j<steps;j++) {
      const angle = Math.PI*j/(2*steps), w = Math.sin(angle);
      front.push([inset.map((a,i)=>a.map((x,k)=>x+(p[i][k]-x)*w)),d/2-b*(1-Math.cos(angle))]);
    }
    front.push([p,d/2-b]);
    const rings = [...front,...front.slice().reverse().map(([q,z])=>[q,-z])];
    const last = rings.length-1;
    const verts = [], tris = [];
    for (const [ring, z] of rings) for (const v of ring) verts.push(v[0], v[1], z);
    for (let r = 0; r < last; r++) for (let i = 0; i < n; i++) {
      const j = (i + 1) % n, A = r * n, B = (r + 1) * n;
      tris.push(A + i, B + i, B + j, A + i, B + j, A + j);
    }
    const cap = THREE.ShapeUtils.triangulateShape(inset.map((v) => new THREE.Vector2(v[0], v[1])), []);
    for (const [a, b2, c] of cap) { tris.push(a, b2, c); tris.push(last * n + a, last * n + c, last * n + b2); }
    const mesh = new wasm.Mesh({ numProp: 3, vertProperties: new Float32Array(verts), triVerts: new Uint32Array(tris) });
    mesh.merge();
    return new Manifold(mesh);
  }
  /** Torus in the XZ plane, centred on the origin. R = ring radius, r = tube radius. */
  function torus(R, r, { seg = D.seg * 2, tube = 8 } = {}) {
    const cs = CrossSection.circle(r, tube).translate([R, 0]);
    return new Shape(Manifold.revolve(cs, seg).rotate(Y_UP));
  }
  /** Convex hull of shapes and/or points. */
  const hull = (...items) => new Shape(Manifold.hull(items.map((s) => (s instanceof Shape ? s.m : s))));
  const union = (...s) => new Shape(Manifold.union(s.flat().map((x) => x.m)));

  /**
   * Blob: soft shapes that melt into each other with smooth, filleted joins, for
   * organic forms (bushes, creatures, rocks, tree trunks into roots, a nose into a face).
   * Ordinary shapes are exact solids and always meet at a hard crease; a blob is built
   * from distance fields instead, then meshed.
   *
   *   blob([
   *     { ball: [x, y, z, r] },
   *     { egg: [x, y, z, rx, ry, rz] },                     // ellipsoid
   *     { pill: [[x1, y1, z1], [x2, y2, z2], r1, r2?] },     // capsule, optionally tapered
   *     { box: [x, y, z, w, h, d, round?] },                 // centred box
   *     { cut: true, ball: [...] },                          // any item with cut: true carves softly
   *   ], { smooth: 0.08, detail: 0.03 })
   *
   * smooth: how far (metres) the melt between shapes reaches. detail: target edge length in
   * metres (smaller = smoother and more triangles). Positions are in metres, like everything else.
   */
  function blob(items, { smooth = 0.08, detail = 0, tris = 2000 } = {}) {
    const L = (ax, ay, az, bx, by, bz) => Math.hypot(ax - bx, ay - by, az - bz);
    // Each item: a signed distance (no allocations, it runs a million times), a bounding sphere (to skip far items) and its smallest feature size.
    const sd = items.map((it) => {
      if (it.ball) { const [x, y, z, r] = it.ball; return { f: (p) => L(p[0], p[1], p[2], x, y, z) - r, c: [x, y, z], R: r, min: r }; }
      if (it.egg) { const [x, y, z, rx, ry, rz] = it.egg; return { f: (p) => { const q0 = (p[0] - x) / rx, q1 = (p[1] - y) / ry, q2 = (p[2] - z) / rz, k0 = Math.hypot(q0, q1, q2), k1 = Math.hypot(q0 / rx, q1 / ry, q2 / rz); return k1 ? (k0 * (k0 - 1)) / k1 : -Math.min(rx, ry, rz); }, c: [x, y, z], R: Math.max(rx, ry, rz), min: Math.min(rx, ry, rz) }; }
      if (it.pill) {
        const [a, b, r1, r2 = r1] = it.pill, abx = b[0] - a[0], aby = b[1] - a[1], abz = b[2] - a[2], ll = abx * abx + aby * aby + abz * abz || 1;
        return { f: (p) => { const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * abx + (p[1] - a[1]) * aby + (p[2] - a[2]) * abz) / ll)); return L(p[0], p[1], p[2], a[0] + abx * t, a[1] + aby * t, a[2] + abz * t) - (r1 + (r2 - r1) * t); },
          c: [a[0] + abx / 2, a[1] + aby / 2, a[2] + abz / 2], R: Math.sqrt(ll) / 2 + Math.max(r1, r2), min: Math.min(r1, r2) };
      }
      if (it.box) { const [x, y, z, w, h, d, rr = 0] = it.box; return { f: (p) => { const q0 = Math.abs(p[0] - x) - w / 2 + rr, q1 = Math.abs(p[1] - y) - h / 2 + rr, q2 = Math.abs(p[2] - z) - d / 2 + rr; return Math.hypot(Math.max(q0, 0), Math.max(q1, 0), Math.max(q2, 0)) + Math.min(Math.max(q0, q1, q2), 0) - rr; }, c: [x, y, z], R: Math.hypot(w, h, d) / 2, min: Math.min(w, h, d) / 2 }; }
      throw new Error('blob items are { ball }, { egg }, { pill } or { box }, each optionally with cut: true');
    });
    sd.forEach((s2, i) => (s2.k = Math.max(1e-4, items[i].smooth ?? smooth)));      // an item can melt in less (fingers) or more than the rest
    const solid = sd.filter((_, i) => !items[i].cut), cuts = sd.filter((_, i) => items[i].cut);
    const smin = (a, b, k) => { const h = Math.max(k - Math.abs(a - b), 0) / k; return Math.min(a, b) - h * h * k * 0.25; };
    const field = (p) => {
      let d = Infinity;
      for (const s2 of solid) { if (d !== Infinity && L(p[0], p[1], p[2], ...s2.c) - s2.R > d + s2.k) continue; const v = s2.f(p); d = d === Infinity ? v : smin(d, v, s2.k); }
      for (const s2 of cuts) { if (L(p[0], p[1], p[2], ...s2.c) - s2.R > s2.k - d) continue; d = -smin(-d, s2.f(p), s2.k); }
      return d;
    };
    // bounds from the items, padded by the melt distance
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (const s2 of solid) for (let i = 0; i < 3; i++) { lo[i] = Math.min(lo[i], s2.c[i] - s2.R); hi[i] = Math.max(hi[i], s2.c[i] + s2.R); }
    for (let i = 0; i < 3; i++) { lo[i] -= smooth + 0.01; hi[i] += smooth + 0.01; }
    // Grid fine enough that the thinnest item (a finger) keeps its shape, but never more than about 1.2 million samples.
    const span = Math.max(...hi.map((v, i) => v - lo[i])), vol = (hi[0] - lo[0]) * (hi[1] - lo[1]) * (hi[2] - lo[2]);
    const thinnest = Math.min(...solid.map((s2) => s2.min));
    const edge = Math.max(detail || Math.min(span / 28, thinnest * 0.45), Math.cbrt(vol / 1.2e6));
    const m = Manifold.levelSet((p) => -field(p), { min: lo, max: hi }, edge, 0);
    return new Shape(reduce(m, tris) || m.simplify(edge * 0.12));
  }
  /** Cut a dense mesh down to about `tris` triangles, keeping its shape (meshoptimizer). Returns null if the result is not a clean solid. */
  function reduce(m, tris) {
    const mesh = m.getMesh(), n = mesh.numVert, pos = new Float32Array(n * 3);
    if (mesh.triVerts.length / 3 <= tris) return m;
    for (let v = 0; v < n; v++) for (let c = 0; c < 3; c++) pos[v * 3 + c] = mesh.vertProperties[v * mesh.numProp + c];
    const [idx] = MeshoptSimplifier.simplify(new Uint32Array(mesh.triVerts), pos, 3, tris * 3, 0.05);
    const map = new Int32Array(n).fill(-1), vp = [], tv = new Uint32Array(idx.length);
    for (let i = 0; i < idx.length; i++) { const v = idx[i]; if (map[v] < 0) { map[v] = vp.length / 3; vp.push(pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]); } tv[i] = map[v]; }
    try { const out = new Manifold(new wasm.Mesh({ numProp: 3, vertProperties: new Float32Array(vp), triVerts: tv })); return out.status() === 'NoError' && !out.isEmpty() ? out : null; } catch { return null; }
  }

  /**
   * A named, coloured piece of the asset.
   *   swatch   : palette name (see src/palette.js; run `kiln palette`)
   *   grad     : 'part' (default, light top to dark bottom over this part),
   *              'asset' (over the whole asset's height), 'flat', or [from, to] in 0..1
   *   gradAxis : direction the gradient runs: 'y' (default), 'x', 'z', a vector [x,y,z]
   *              (light end points along it), or 'radial' (light centre, dark rim around Y)
   *   paint    : extra colours on the same mesh, later rules win:
   *              { swatch, band: [h0, h1] }  a height band, h = 0 bottom..1 top (cut exactly)
   *              { swatch, where: (f) => boolean }  per triangle, f = { x, y, z, nx, ny, nz, h }
   *              (whole triangles only: `where` cannot split a face, so use it for faces by
   *              direction, e.g. (f) => f.ny > 0.9 for tops)
   *              { swatch, project: 'front'|'back'|'left'|'right'|'side'|'top', shapes: [{ rect: [cx, cy, w, h] } | { circle: [cx, cy, r] } |
   *                { stripe: [cy, h] } | { poly: [[x, y], ...] }], facing: 0.2 }  painted as seen from that side: the triangles are
   *              split along each outline, so stripes, numbers and emblems keep their edges (src/quality.js)
   *   bevel    : metres: round the part's hard edges (what a .cut or .add leaves) to about this width; flat areas stay flat
   *   detail   : surface pattern over the swatch: 'woodgrain', 'planks', 'bark', 'stone', 'brushed',
   *              'hammered', 'weave', 'leather', 'scales' (see src/details.js). Not combinable with paint.
   *   detailSize : metres per repeat of the pattern across the part (default 0.25)
   *   finish   : surface finish name or object (see src/finishes.js): 'chrome', 'pearl', 'glow', ...
   *   smooth   : crease angle in degrees; edges sharper than this stay hard (default 35)
   *   under    : 0..1, how far downward-facing faces darken toward the swatch's dark end (default 0.8)
   *   voxel    : cube size in metres; rebuilds this part out of cubes (the voxel look)
   *   bone     : (characters) the rig bone this part follows, e.g. 'hand_l' (see src/rig.js; used by `kiln build --rig`)
   *   skin     : (smooth skinning, src/skin.js) 'smooth' | 'soft' | 'rigid' | { pin: 'bone' }; only read when the rig asks for skinning: 'smooth'
   *   rides    : name of the part this one is fixed to. It then moves with that part (bands on a lid, a handle on a door)
   *              and the two are one group in the model. Do not repeat the other part's joint.
   *   joint    : makes the part movable in games: { type: 'hinge' | 'spin' | 'slide', pivot: [x, y, z], axis: [x, y, z], range: [from, to] }
   *              hinge and spin turn about `axis` through `pivot` (range in degrees; spin needs none); slide moves along `axis` (range in metres)
   */
  const PART_KEYS = ['id', 'span', 'surf', 'swatch', 'grad', 'gradAxis', 'paint', 'detail', 'detailSize', 'finish', 'smooth', 'under', 'voxel', 'bone', 'joint', 'rides', 'material', 'skin', 'bevel', 'detailNormal'];
  const BREAK_MATERIALS = ['ceramic', 'glass', 'stone', 'wood', 'metal', 'soft', 'fixed'];          // how a part breaks (see src/fracture.js)
  const part = (name, shape, opts = {}) => {
    const { surf = null, swatch = 'grey', grad = 'part', gradAxis = 'y', paint = null, detail = null, detailSize = 0.25, finish = null, smooth = 35, under = 0.8, voxel = 0, bone = null, joint = null, rides = null, material = null, skin = null, bevel = 0, span = null } = opts;
    if (span && !(Array.isArray(span) && span.length === 2 && (span[0]?.bone ?? span[0]) !== (span[1]?.bone ?? span[1]))) throw new Error(`Part "${name}": span is two different bone names, e.g. ['chest', 'hand_r']`);
    if (bevel) shape = shape.bevel(bevel);   // round the part's hard edges (src/quality.js); off unless asked
    const unknown = Object.keys(opts).filter((k) => !PART_KEYS.includes(k));
    if (detail && paint) throw new Error(`Part "${name}": detail and paint cannot be combined; split it into two parts`);
    if (material && !BREAK_MATERIALS.includes(material)) throw new Error(`Part "${name}": unknown material "${material}". Known: ${BREAK_MATERIALS.join(', ')}`);
    const spec = { name, ...(opts.id!==undefined && {id:opts.id}), shape, surf, swatch, grad, gradAxis, paint, detail, detailSize, finish, smooth, under, voxel, bone, joint, rides, material, unknown, ...(skin && { skin }), ...(span && { span }), ...(opts.detailNormal && { detailNormal: opts.detailNormal }) };   // detailNormal: src/normalmap.js
    if (trace.on) trace.steps.push({ op: 'part', shape, name, line: lineOf() });
    return spec;
  };

  /**
   * A visual effect anchored to the asset. The GLB stores where it is and its settings;
   * the moving effect is drawn by src/fx/runtime.js (the viewer uses it; games can copy it).
   *   type : 'fire' | 'smolder' | 'sparkle' | 'glow' | 'smoke'
   *   at   : [x, y, z] position      size : metres      color : '#rrggbb' (optional tint)
   *   rate : speed multiplier        count : particle count (sparkle/embers)
   */
  /** A named attachment point games can find: where a hand grips, a muzzle fires, a rider sits. rot is [x, y, z] degrees. */
  // use / accepts (contract v2, optional): what the anchor is for ('grip', 'seat') and what may attach there; only added when given.
  const anchor = (name, at = [0, 0, 0], { rot = [0, 0, 0], use, accepts } = {}) => ({ anchor: true, name: String(name), at, rot, ...(use !== undefined && { use: String(use) }), ...(accepts !== undefined && { accepts: [].concat(accepts).map(String) }) });
  /**
   * Drawn detail: flat shapes projected onto baked parts from one side, as colour, relief or both.
   *   draw('side', [{ line: [[z, y], ...], groove: 0.006, width: 0.008 }, { text: '27', at: [z, y], size: 0.4, color: '#fff' }], { on: ['body'] })
   * view: 'front' | 'back' | 'left' (+x) | 'right' | 'side' (left and right) | 'top'.  Coordinates are metres: [x, y], [z, y] or [x, z].
   * shapes: { line, curve? } { poly } { rect: [cx, cy, w, h, round] } { circle: [cx, cy, r] } { text, at, size, turn }; each with color, groove or raise (metres), width, outline
   * on: part names (default all). range: [from, to] metres along the view direction, to keep it off whatever is behind. wrap: true carries it over the top of a curved form (colour blocks on a fender).
   */
  const DRAW = { front: [[0, 0, 1], [1, 0, 0], [0, 1, 0]], back: [[0, 0, -1], [1, 0, 0], [0, 1, 0]], left: [[1, 0, 0], [0, 0, 1], [0, 1, 0]], right: [[-1, 0, 0], [0, 0, 1], [0, 1, 0]], top: [[0, 1, 0], [1, 0, 0], [0, 0, 1]] };
  const draw = (view, ops, { on = null, range = [-1e6, 1e6], wrap = false } = {}) => {
    const views = view === 'side' ? ['left', 'right'] : [view]; if (views.some((v) => !DRAW[v])) throw new Error(`draw: unknown view "${view}". Known: side, ${Object.keys(DRAW).join(', ')}`);
    return views.map((v) => { const [n, u, w] = DRAW[v], c = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]]; return { drawn: true, view: v, n, u, v: w, flip: c[0] * n[0] + c[1] * n[1] + c[2] * n[2] < 0, ops: [].concat(ops), on: on && [].concat(on), range: [...range, wrap ? -0.02 : 0.25] }; });
  };
  const FX_TYPES = ['fire', 'smolder', 'sparkle', 'glow', 'smoke'];
  const fx = (type, opts = {}) => {
    if (!FX_TYPES.includes(type)) throw new Error(`Unknown effect "${type}". Known: ${FX_TYPES.join(', ')}`);
    if (trace.on) trace.steps.push({ op: 'fx', type, line: lineOf() });
    const unknown = Object.keys(opts).filter((k) => !['at', 'size', 'color', 'rate', 'intensity', 'random', 'count', 'seed', 'on'].includes(k));
    const { at = [0, 0, 0], size = 0.2, color = null, rate = 1, intensity, random, count } = opts;
    if (opts.seed !== undefined && !Number.isInteger(opts.seed)) throw Error('FX seed must be an integer');
    return { fx: true, type, ...(opts.on !== undefined && {on:opts.on}), ...(opts.seed !== undefined && {seed:opts.seed}), at, size, color, rate, ...(intensity !== undefined && { intensity }), ...(random !== undefined && { random }), ...(count !== undefined && { count }), _unknown: unknown };
  };

  // ---- build tracing: record each top-level modelling call with its source line ----
  const wrap = (fn, name) => function (...a) {
    if (!trace.on) return fn.apply(this, a);
    trace.depth++;
    let r; try { r = fn.apply(this, a); } finally { trace.depth--; }
    if (trace.depth === 0 && r instanceof Shape) trace.steps.push({ op: name, shape: r, inputs: [this, ...a.flat()].filter((x) => x instanceof Shape), line: lineOf() });
    return r;
  };
  for (const k of Object.getOwnPropertyNames(Shape.prototype)) {
    const d = Object.getOwnPropertyDescriptor(Shape.prototype, k);
    if (k === 'constructor' || typeof d.value !== 'function' || ['bounds', 'size'].includes(k)) continue;
    Shape.prototype[k] = wrap(d.value, k);
  }
  const C = { box, cyl, cone, sphere, capsule, lathe, extrude, slab, sweep, torus, hull, union, blob };
  for (const k of Object.keys(C)) C[k] = wrap(C[k], k);

  return { ...C, arc, part, fx, anchor, draw, trace, Shape, defaults: D, Manifold, CrossSection, Mesh: wasm.Mesh };
}

function signedVolume(v, t) {
  let s = 0;
  for (let i = 0; i < t.length; i += 3) {
    const a = t[i] * 3, b = t[i + 1] * 3, c = t[i + 2] * 3;
    s += v[a] * (v[b + 1] * v[c + 2] - v[b + 2] * v[c + 1]) - v[a + 1] * (v[b] * v[c + 2] - v[b + 2] * v[c]) + v[a + 2] * (v[b] * v[c + 1] - v[b + 1] * v[c]);
  }
  return s / 6;
}

/** Make a polygon counter-clockwise (positive area). */
function orient(p) {
  let a = 0; for (let i = 0; i < p.length; i++) { const [x1, y1] = p[i], [x2, y2] = p[(i + 1) % p.length]; a += x1 * y2 - x2 * y1; }
  return a < 0 ? p.slice().reverse() : p;
}
