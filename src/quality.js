/**
 * Quality features (stage 9 G, spec G), each opt-in and off by default, so an existing asset builds as before:
 *
 *   breakup   rock and terrain faces that do not read flat: small secondary facets plus low noise pushed along the
 *             surface, scaled to the shape's size and kept inside a triangle budget. Shape.breakup(opts), and the
 *             `breakup` option of rock(), chisel() and rocks.strata / cliff / hoodoo.         (colour_value_flat, part_not_readable)
 *   bevel     the hard edges a .cut / .add leaves, rounded to a width in metres: refined near the bevel size, the
 *             vertices within that width of a sharp edge smoothed (outside corners pull in, inside corners fill), then
 *             flat areas simplified back. Shape.bevel(r) or the part option bevel: r.   (placeholder_primitive, trim_not_proud, part_not_readable)
 *   project   painted detail on palette parts: paint: [{ swatch, project: 'front', shapes: [...] }] splits the triangles
 *             along each shape's outline seen from that side and paints the ones inside.  (colour_value_flat, part_not_readable)
 *   merge / simplify   export options (meta.merge = 'material', meta.simplify = triangles): one primitive per material
 *             with a part-id vertex attribute, and an asset brought down to a triangle budget.  (budget_exceeded, draw calls)
 *
 * Also the measures the tests and the report use: flatShare (how much of a surface is large flat regions) and
 * sharpShare (how many edges are sharp).
 */
import * as THREE from 'three';
import { noise3 } from './detail.js';

// ------------------------------------------------------------------ measures
/** Triangles of a manifold or indexed geometry as flat arrays: { P: Float64Array (xyz), T: Uint32Array }. */
function trisOf(src) {
  if (src.getMesh) { const mesh = src.getMesh(), np = mesh.numProp, n = mesh.vertProperties.length / np, P = new Float64Array(n * 3); for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) P[i * 3 + c] = mesh.vertProperties[i * np + c]; return { P, T: mesh.triVerts }; }
  const pos = src.attributes.position.array, P = Float64Array.from(pos), T = src.index ? Uint32Array.from(src.index.array) : Uint32Array.from({ length: pos.length / 3 }, (_, i) => i);
  // weld by position so flat regions are found across split vertices
  const key = new Map(), remap = new Uint32Array(P.length / 3), out = []; for (let i = 0; i < P.length / 3; i++) { const k = `${P[i * 3].toFixed(5)},${P[i * 3 + 1].toFixed(5)},${P[i * 3 + 2].toFixed(5)}`; if (!key.has(k)) { key.set(k, out.length / 3); out.push(P[i * 3], P[i * 3 + 1], P[i * 3 + 2]); } remap[i] = key.get(k); }
  return { P: Float64Array.from(out), T: T.map((v) => remap[v]) };
}
function faceData({ P, T }) {
  const nt = T.length / 3, N = new Float64Array(nt * 3), A = new Float64Array(nt), edges = new Map();
  for (let t = 0; t < nt; t++) {
    const a = T[t * 3], b = T[t * 3 + 1], c = T[t * 3 + 2], ux = P[b * 3] - P[a * 3], uy = P[b * 3 + 1] - P[a * 3 + 1], uz = P[b * 3 + 2] - P[a * 3 + 2], vx = P[c * 3] - P[a * 3], vy = P[c * 3 + 1] - P[a * 3 + 1], vz = P[c * 3 + 2] - P[a * 3 + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, l = Math.hypot(nx, ny, nz) || 1e-12;
    N.set([nx / l, ny / l, nz / l], t * 3); A[t] = l / 2;
    for (const [p, q] of [[a, b], [b, c], [c, a]]) { const k = p < q ? p * 4294967296 + q : q * 4294967296 + p; let e = edges.get(k); if (!e) edges.set(k, (e = [])); e.push(t); }
  }
  return { nt, N, A, edges };
}
/**
 * How much of the surface lies in large flat regions: triangles joined across edges that bend less than `angle`
 * degrees; a region counts as large when it holds more than `min` of the total area. Returns { share, regions, largest }.
 */
export function flatShare(src, { angle = 2, min = 0.02 } = {}) {
  const t = trisOf(src), { nt, N, A, edges } = faceData(t), cos = Math.cos((angle * Math.PI) / 180), adj = Array.from({ length: nt }, () => []);
  for (const ts of edges.values()) if (ts.length === 2) { const [p, q] = ts; if (N[p * 3] * N[q * 3] + N[p * 3 + 1] * N[q * 3 + 1] + N[p * 3 + 2] * N[q * 3 + 2] >= cos) { adj[p].push(q); adj[q].push(p); } }
  const seen = new Uint8Array(nt), total = A.reduce((s, x) => s + x, 0), areas = [];
  for (let s = 0; s < nt; s++) { if (seen[s]) continue; let area = 0; const st = [s]; seen[s] = 1; while (st.length) { const f = st.pop(); area += A[f]; for (const g of adj[f]) if (!seen[g]) { seen[g] = 1; st.push(g); } } areas.push(area / total); }
  const big = areas.filter((a) => a > min);
  return { share: +big.reduce((s, x) => s + x, 0).toFixed(4), regions: big.length, largest: +Math.max(0, ...areas).toFixed(4) };
}
/** Share of edges sharper than `angle` degrees (dihedral turn between the two faces). */
export function sharpShare(src, { angle = 60 } = {}) {
  const t = trisOf(src), { N, edges } = faceData(t), cos = Math.cos((angle * Math.PI) / 180); let sharp = 0, all = 0;
  for (const ts of edges.values()) if (ts.length === 2) { all++; const [p, q] = ts; if (N[p * 3] * N[q * 3] + N[p * 3 + 1] * N[q * 3 + 1] + N[p * 3 + 2] * N[q * 3 + 2] < cos) sharp++; }
  return +(sharp / Math.max(1, all)).toFixed(4);
}

// ------------------------------------------------------------------ breakup
/**
 * Break up large flat faces. size: the shape's largest extent. amount: noise height as a share of size (0.018; at
 * 0.012 the change hardly showed in a render).
 * facets: extra shallow chisel cuts (8) that put secondary facets across big faces; depth: how deep, share of the
 * extent (0.05). budget: most triangles to spend (the refinement step is chosen to fit; default 4000).
 */
export function breakupManifold(m, { amount = 0.018, facets = 8, depth = 0.05, seed = 1, budget = 4000, scale = 0.18 } = {}) {
  const b = m.boundingBox(), h = b.max.map((v, i) => (v - b.min[i]) / 2), c = b.min.map((v, i) => (v + b.max[i]) / 2), size = 2 * Math.max(...h);
  let r = seed * 9301 + 49297; const rnd = () => ((r = (r * 233280 + 49297) % 233280) / 233280);
  // shallow facets: planes that only clip the outermost few per cent, from directions spread over the sphere
  for (let i = 0; i < facets; i++) {
    const y = 1 - (2 * (i + rnd())) / facets, q = Math.sqrt(Math.max(0, 1 - y * y)), a = i * 2.39996 + rnd(), d = [Math.cos(a) * q, y * 0.7, Math.sin(a) * q], l = Math.hypot(...d); d.forEach((_, k) => (d[k] /= l));
    const ext = Math.abs(d[0]) * h[0] + Math.abs(d[1]) * h[1] + Math.abs(d[2]) * h[2], off = d[0] * c[0] + d[1] * c[1] + d[2] * c[2] + ext * (1 - depth * (0.4 + rnd()));
    if (d[1] < -0.6) continue;                                   // never shave the base it stands on
    m = m.trimByPlane([-d[0], -d[1], -d[2]], -off);
  }
  // low noise along the surface, at an edge length that fits the budget
  const area = m.surfaceArea(), edge = Math.max(size / 40, Math.sqrt((4 * area) / Math.max(200, budget * 0.8)));
  const s = size * scale, amp = size * amount, base = b.min[1];
  return m.refineToLength(edge).warp((v) => {
    const [x, y, z] = v, f = (o) => noise3(x / s + o, y / s + o * 1.3, z / s - o, seed) - 0.5, g = (o) => noise3(x / (s * 0.35) + o, y / (s * 0.35), z / (s * 0.35) + o, seed + 3) - 0.5;
    const keep = Math.min(1, Math.max(0, (y - base) / (size * 0.04)));   // the base stays flat on the ground
    v[0] = x + amp * keep * (2 * f(3.1) + g(1)); v[1] = y + amp * keep * (2 * f(17.3) + g(2)); v[2] = z + amp * keep * (2 * f(41.9) + g(3));
  });
}

// ------------------------------------------------------------------ bevel
/**
 * Round the sharp edges of a solid to about `r` metres: refine to r / 1.5, smooth the vertices within r of an edge
 * sharper than `sharp` degrees (plain Laplacian: outside corners pull in, inside corners fill), rebuild the solid and
 * simplify flat areas back (tolerance simplify * r: at 0.1 the long triangles it left streaked the shading of flat faces
 * next to a bevel). Stays a valid manifold; returns the original if it cannot.
 */
export function bevelManifold(m0, r, { Manifold, Mesh, sharp = 25, iters = 4, simplify = 0.05 } = {}) {
  if (!(r > 0)) return m0;
  const m = m0.refineToLength(r / 1.5), mesh = m.getMesh(), np = mesh.numProp, PP = mesh.vertProperties, T = mesh.triVerts, nv = PP.length / np;
  const P = new Float64Array(nv * 3); for (let i = 0; i < nv; i++) for (let c = 0; c < 3; c++) P[i * 3 + c] = PP[i * np + c];
  const { N, edges } = faceData({ P, T }), nb = Array.from({ length: nv }, () => new Set()), cos = Math.cos((sharp * Math.PI) / 180);
  for (let t = 0; t < T.length / 3; t++) { const [a, b, c] = [T[t * 3], T[t * 3 + 1], T[t * 3 + 2]]; nb[a].add(b).add(c); nb[b].add(a).add(c); nb[c].add(a).add(b); }
  const dist = new Float64Array(nv).fill(Infinity), q = [];
  for (const [k, ts] of edges) if (ts.length === 2) { const [p, s] = ts; if (N[p * 3] * N[s * 3] + N[p * 3 + 1] * N[s * 3 + 1] + N[p * 3 + 2] * N[s * 3 + 2] < cos) for (const v of [Math.floor(k / 4294967296), k % 4294967296]) if (dist[v]) { dist[v] = 0; q.push(v); } }
  for (let i = 0; i < q.length; i++) { const v = q[i]; for (const w of nb[v]) { const d = dist[v] + Math.hypot(P[v * 3] - P[w * 3], P[v * 3 + 1] - P[w * 3 + 1], P[v * 3 + 2] - P[w * 3 + 2]); if (d < dist[w] && d <= r) { dist[w] = d; q.push(w); } } }
  const moving = []; for (let i = 0; i < nv; i++) if (dist[i] <= r) moving.push(i);
  for (let it = 0; it < iters; it++) { const next = P.slice(); for (const v of moving) { let sx = 0, sy = 0, sz = 0; for (const w of nb[v]) { sx += P[w * 3]; sy += P[w * 3 + 1]; sz += P[w * 3 + 2]; } const n = nb[v].size; next[v * 3] += 0.5 * (sx / n - P[v * 3]); next[v * 3 + 1] += 0.5 * (sy / n - P[v * 3 + 1]); next[v * 3 + 2] += 0.5 * (sz / n - P[v * 3 + 2]); } P.set(next); }
  try {
    const out = new Manifold(new Mesh({ numProp: 3, vertProperties: Float32Array.from(P), triVerts: Uint32Array.from(T) })).simplify(r * simplify);
    return out.status() === 'NoError' && !out.isEmpty() ? out : m0;
  } catch { return m0; }
}

// ------------------------------------------------------------------ projected paint
/** View bases as in dsl.js draw(): [toward the viewer, screen right, screen up]. */
export const VIEW_BASES = { front: [[0, 0, 1], [1, 0, 0], [0, 1, 0]], back: [[0, 0, -1], [-1, 0, 0], [0, 1, 0]], left: [[1, 0, 0], [0, 0, -1], [0, 1, 0]], right: [[-1, 0, 0], [0, 0, 1], [0, 1, 0]], top: [[0, 1, 0], [1, 0, 0], [0, 0, -1]] };
/** A projected shape as a polygon in view coordinates: { rect: [cx, cy, w, h] } | { circle: [cx, cy, r, n] } | { poly: [[x, y], ...] } | { stripe: [cy, h] }. */
export function shapePolygon(s, extent = 100) {
  if (s.rect) { const [cx, cy, w, h] = s.rect; return [[cx - w / 2, cy - h / 2], [cx + w / 2, cy - h / 2], [cx + w / 2, cy + h / 2], [cx - w / 2, cy + h / 2]]; }
  if (s.circle) { const [cx, cy, r, n = 20] = s.circle; return Array.from({ length: n }, (_, i) => [cx + r * Math.cos((2 * Math.PI * i) / n), cy + r * Math.sin((2 * Math.PI * i) / n)]); }
  if (s.stripe) { const [cy, h] = s.stripe; return [[-extent, cy - h / 2], [extent, cy - h / 2], [extent, cy + h / 2], [-extent, cy + h / 2]]; }
  if (s.poly) return s.poly.map(([x, y]) => [x, y]);
  throw new Error('paint project: a shape is { rect }, { circle }, { stripe } or { poly }');
}
const inPoly = (x, y, poly) => { let c = false; for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) { const [xi, yi] = poly[i], [xj, yj] = poly[j]; if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c; } return c; };
/** Split every triangle of a non-indexed geometry (position, normal) that crosses the plane n . p = d. */
export function cutPlane(g, n, d, only = null, eps = 1e-7) {
  const P = g.attributes.position.array, Nn = g.attributes.normal.array, oP = [], oN = [];
  const push = (v) => { oP.push(v[0], v[1], v[2]); oN.push(v[3], v[4], v[5]); }, side = (v) => { const s = v[0] * n[0] + v[1] * n[1] + v[2] * n[2] - d; return s > eps ? 1 : s < -eps ? -1 : 0; };
  const lerp = (a, b) => { const sa = a[0] * n[0] + a[1] * n[1] + a[2] * n[2] - d, sb = b[0] * n[0] + b[1] * n[1] + b[2] * n[2] - d, t = sa / (sa - sb); return a.map((x, i) => x + (b[i] - x) * t); };
  for (let t = 0; t < P.length; t += 9) {
    const v = [0, 1, 2].map((k) => [P[t + k * 3], P[t + k * 3 + 1], P[t + k * 3 + 2], Nn[t + k * 3], Nn[t + k * 3 + 1], Nn[t + k * 3 + 2]]), s = v.map(side);
    if (!(s.includes(1) && s.includes(-1)) || (only && !only(v))) { v.forEach(push); continue; }
    let r = 0; while (r < 3 && !(s[r] !== 0 && s[r] !== s[(r + 1) % 3] && s[r] !== s[(r + 2) % 3])) r++;
    if (r === 3) { r = s.indexOf(0); const a = v[r], b = v[(r + 1) % 3], c = v[(r + 2) % 3], mm = lerp(b, c); [a, b, mm, a, mm, c].forEach(push); continue; }
    const a = v[r], b = v[(r + 1) % 3], c = v[(r + 2) % 3], ab = s[(r + 1) % 3] === 0 ? b : lerp(a, b), ac = s[(r + 2) % 3] === 0 ? c : lerp(a, c);
    [a, ab, ac, ab, b, c, ab, c, ac].forEach(push);
  }
  const out = new THREE.BufferGeometry(); out.setAttribute('position', new THREE.Float32BufferAttribute(oP, 3)); out.setAttribute('normal', new THREE.Float32BufferAttribute(oN, 3)); return out;
}
/**
 * Prepare a part's projected paint rules on its non-indexed geometry: cut along every shape outline (only where the
 * outline crosses the part) and give each rule a `where` that paints a triangle when, seen from the rule's side, its
 * centre is inside a shape and it faces that side. Returns the cut geometry.
 */
export function projectPaint(g, rules) {
  for (const rule of rules) {
    if (!rule.project) continue;
    const views = rule.project === 'side' ? ['left', 'right'] : [rule.project];
    if (views.some((v) => !VIEW_BASES[v])) throw new Error(`paint project: unknown view "${rule.project}" (side, ${Object.keys(VIEW_BASES).join(', ')})`);
    const polys = [].concat(rule.shapes || []).map((s) => shapePolygon(s)), facing = rule.facing ?? 0.2, tests = [];
    for (const view of views) {
      const [nrm, u, v] = VIEW_BASES[view];
      for (const poly of polys) {
        for (let i = 0; i < poly.length; i++) {
          const [x1, y1] = poly[i], [x2, y2] = poly[(i + 1) % poly.length], a = y1 - y2, b = x2 - x1, l = Math.hypot(a, b) || 1;
          const n3 = [0, 1, 2].map((k) => (a * u[k] + b * v[k]) / l), d = (a * x1 + b * y1) / l;
          // cut only triangles that face this side and overlap the outline edge (seen from the side), snapping within
          // 0.2 mm, so a 28-sided circle does not slice the whole part into slivers
          const lo = [Math.min(x1, x2) - 1e-4, Math.min(y1, y2) - 1e-4], hi = [Math.max(x1, x2) + 1e-4, Math.max(y1, y2) + 1e-4];
          g = cutPlane(g, n3, d, (vs) => {
            const e1 = [0, 1, 2].map((k) => vs[1][k] - vs[0][k]), e2 = [0, 1, 2].map((k) => vs[2][k] - vs[0][k]);
            const fn = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
            if (fn[0] * nrm[0] + fn[1] * nrm[1] + fn[2] * nrm[2] <= 0) return false;
            const pu = vs.map((q) => q[0] * u[0] + q[1] * u[1] + q[2] * u[2]), pv = vs.map((q) => q[0] * v[0] + q[1] * v[1] + q[2] * v[2]);
            return Math.max(...pu) >= lo[0] && Math.min(...pu) <= hi[0] && Math.max(...pv) >= lo[1] && Math.min(...pv) <= hi[1];
          }, 2e-4);
        }
        tests.push((f) => f.nx * nrm[0] + f.ny * nrm[1] + f.nz * nrm[2] > facing && inPoly(f.x * u[0] + f.y * u[1] + f.z * u[2], f.x * v[0] + f.y * v[1] + f.z * v[2], poly));
      }
    }
    rule.where = (f) => tests.some((t) => t(f));
  }
  return g;
}

/**
 * meta.simplify: N (triangles). Brings the default scene (level 0) down to about N triangles with meshoptimizer, every
 * part by the same share; a part with a joint keeps a tighter error cap, no part is dropped, cut-out cards are left as
 * they are. Records built.simplified = { asked, before, after }. Off unless the asset asks for it.
 */
export async function simplifyBuilt(built, target) {
  const { simplifyPart } = await import('./lod.js'), { MeshoptSimplifier } = await import('meshoptimizer');
  await MeshoptSimplifier.ready;
  const live = built.parts.filter((p) => !p.card && p.geometry.index), before = built.parts.reduce((s, p) => s + p.tris, 0);
  const fixed = before - live.reduce((s, p) => s + p.tris, 0);
  const size = built.bounds.getSize(new THREE.Vector3()), big = Math.max(size.x, size.y, size.z) || 1;
  const adrift = async () => { const { checkContact } = await import('./gates.js'); return new Set(checkContact(built).filter((d) => d.code === 'floating_part' || d.code === 'parts_not_touching').map((d) => d.part)); };
  const loose = before > target && live.length ? await adrift() : null;
  if (before > target && live.length) {
    // two passes: the share asked, then a tighter one if the error caps held some parts back
    for (const pass of [0, 1]) {
      const now = live.reduce((s, p) => s + p.tris, 0) + fixed;
      if (now <= target * 1.02) break;
      const share = Math.max(0.02, (target - fixed) / (now - fixed));
      for (const p of live) {
        const g = simplifyPart(p.geometry, share, big * (pass ? 0.06 : 0.03) * (p.joint ? 0.3 : 1), true, true);
        if (g && g !== p.geometry) { g.computeBoundingBox(); p.geometry = g; p.tris = g.index.count / 3; }
      }
    }
  }
  if (loose) { const now = [...(await adrift())].filter((n) => !loose.has(n)); if (now.length) (built.conflicts ||= []).push(`simplifying to ${target} triangles set ${now.length} part${now.length > 1 ? 's' : ''} adrift (${now.slice(0, 8).join(', ')}${now.length > 8 ? ', ...' : ''}): raise meta.simplify`); }
  built.simplified = { asked: target, before, after: built.parts.reduce((s, p) => s + p.tris, 0) };
  return built.simplified;
}

/**
 * meta.merge: 'material'. Which parts the exporter merges into one primitive per material: plain static parts only (no
 * joint, not riding and not ridden, not named by any state, not a card or a baked part), and only where two or more
 * share a material. Returns [{ key, node, parts: [part] }] (empty unless the asset asks). Everything else keeps its node.
 */
export function mergePlan(built) {
  if (built.meta?.merge !== 'material' || built.relations) return [];
  const ridden = new Set(built.parts.map((p) => p.rides).filter(Boolean)), named = new Set();
  for (const e of built.effects || []) if (e.on) named.add(e.on);
  for (const s of Object.values(built.states || {})) for (const k of ['joints', 'spin', 'glow']) for (const n of Object.keys(s[k] || {})) named.add(n);
  for (const s of Object.values(built.states || {})) for (const n of s.hide || []) named.add(n);
  const groups = new Map();
  for (const p of built.parts) {
    if (p.card || p.surf || p.joint || p.rides || ridden.has(p.name) || named.has(p.name) || p.geometry.attributes.color || p.geometry.attributes.cap) continue;
    const key = p.finish.key + (p.detail ? `.${p.swatch}.${p.detail}` : '');   // the exporter's own material key
    (groups.get(key) || groups.set(key, []).get(key)).push(p);
  }
  return [...groups].filter(([, ps]) => ps.length > 1).map(([key, ps]) => ({ key, node: 'merged_' + key.replace(/[^A-Za-z0-9_]/g, '_'), parts: ps }));
}

/** One indexed geometry from several parts, with _PART (index into parts) per vertex and each part's index range. */
export function mergeGeometries(parts) {
  const geos = parts.map((p) => p.geometry), uv = geos.every((g) => g.attributes.uv);
  const nv = geos.reduce((s, g) => s + g.attributes.position.count, 0), ni = geos.reduce((s, g) => s + g.index.count, 0);
  const P = new Float32Array(nv * 3), N = new Float32Array(nv * 3), U = uv ? new Float32Array(nv * 2) : null, id = new Uint16Array(nv), I = new Uint32Array(ni), ranges = [];
  let v0 = 0, i0 = 0;
  geos.forEach((g, k) => {
    const n = g.attributes.position.count;
    P.set(g.attributes.position.array, v0 * 3); N.set(g.attributes.normal.array, v0 * 3); if (U) U.set(g.attributes.uv.array, v0 * 2); id.fill(k, v0, v0 + n);
    const src = g.index.array; for (let i = 0; i < src.length; i++) I[i0 + i] = src[i] + v0;
    ranges.push([i0, src.length]); v0 += n; i0 += src.length;
  });
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(P, 3)); out.setAttribute('normal', new THREE.BufferAttribute(N, 3));
  if (U) out.setAttribute('uv', new THREE.BufferAttribute(U, 2));
  out.setAttribute('part', new THREE.BufferAttribute(id, 1)); out.setIndex(new THREE.BufferAttribute(I, 1));
  return { geometry: out, ranges };
}
