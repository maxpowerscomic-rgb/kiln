/** Compare two exported GLBs: which named parts moved, changed, appeared or vanished, at every detail level (docs/locks.md). */
import { NodeIO, getBounds } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';

const turn = (W, n) => { const r = [0, 1, 2].map((k) => W[k] * n[0] + W[4 + k] * n[1] + W[8 + k] * n[2]), l = Math.hypot(...r) || 1; return r.map((x) => x / l); };
const apart = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
/** Pair up the triangles of two parts within tol: same order first, else by place. null when some triangle has no partner. */
function pairCorners(A, B, tol) {
  if (A.length !== B.length) return null;
  if (A.every((c, i) => apart(c.p, B[i].p) <= tol)) return A.map((c, i) => [c, B[i]]);
  const cell = Math.max(tol, 1e-7) * 2, mid = (C, t) => [0, 1, 2].map((k) => (C[t].p[k] + C[t + 1].p[k] + C[t + 2].p[k]) / 3), grid = new Map(), out = [], used = new Set();
  for (let t = 0; t < B.length; t += 3) { const k = mid(B, t).map((x) => Math.floor(x / cell)).join(); if (!grid.has(k)) grid.set(k, []); grid.get(k).push(t); }
  let flipped = false;
  for (let t = 0; t < A.length; t += 3) {
    const g = mid(A, t).map((x) => Math.floor(x / cell)); let hit = null, back = null;
    for (let x = -1; x <= 1 && !hit; x++) for (let y = -1; y <= 1 && !hit; y++) for (let z = -1; z <= 1 && !hit; z++) for (const u of grid.get([g[0] + x, g[1] + y, g[2] + z].join()) || []) {
      if (used.has(u)) continue;
      for (let r = 0; r < 3 && !hit; r++) { const f = [0, 1, 2].map((k) => u + ((k + r) % 3)), b = [0, 1, 2].map((k) => u + ((r - k + 3) % 3)); if (f.every((i, k) => apart(A[t + k].p, B[i].p) <= tol)) hit = [u, f]; else if (!back && b.every((i, k) => apart(A[t + k].p, B[i].p) <= tol)) back = [u, b]; }
      if (hit) break;
    }
    if (!hit && back) { hit = back; flipped = true; } if (!hit) return null;
    used.add(hit[0]); hit[1].forEach((i, k) => out.push([A[t + k], B[i]]));
  }
  out.flipped = flipped; return out;
}
const weightsApart = (a, b) => (a || b ? Math.max(...[...new Set([...Object.keys(a || {}), ...Object.keys(b || {})])].map((k) => Math.abs((a?.[k] || 0) - (b?.[k] || 0)))) : 0);
/** Clips by name: length and every key of every track (positions within tol metres, turns within 0.0005). */
async function clipChanges(a, b, tol) {
  const read = async (f) => { const doc = await new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder }).read(f); return new Map(doc.getRoot().listAnimations().map((x) => [x.getName(), new Map(x.listChannels().map((c) => [`${c.getTargetNode()?.getName()}.${c.getTargetPath()}`, { t: c.getSampler().getInput().getArray(), v: c.getSampler().getOutput().getArray(), m: c.getSampler().getInterpolation() }]))])); };
  const A = await read(a), B = await read(b), out = [];
  for (const n of new Set([...A.keys(), ...B.keys()])) {
    const p = A.get(n), q = B.get(n); if (!p || !q) { out.push({ clip: n, change: p ? 'removed' : 'added' }); continue; }
    const tracks = [...new Set([...p.keys(), ...q.keys()])].filter((k) => { const x = p.get(k), y = q.get(k); if (!x || !y || x.m !== y.m || x.t.length !== y.t.length || x.v.length !== y.v.length) return true; const lim = /translation$/.test(k) ? tol : 0.0005; return x.t.some((v, i) => Math.abs(v - y.t[i]) > 1e-4) || x.v.some((v, i) => Math.abs(v - y.v[i]) > lim); });
    if (tracks.length) out.push({ clip: n, change: 'changed', tracks });
  }
  return out;
}
/** Map(level -> Map(part -> { min, max, centre, tris, points })) in world space. */
export async function partsByLevel(file) {
  await MeshoptDecoder.ready;
  const doc = await new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder }).read(file), levels = new Map();
  for (const scene of doc.getRoot().listScenes()) {
    const m = /^kiln_lod(\d+)$/.exec(scene.getName()), level = m ? +m[1] : scene === (doc.getRoot().getDefaultScene() || doc.getRoot().listScenes()[0]) ? 0 : null; if (level === null) continue;
    const parts = new Map(); levels.set(level, parts);
    scene.traverse((n) => {
      const mesh = n.getMesh(); if (!mesh) return;
      const own = (n.getExtras().kilnPart || n.getName()).replace(/__lod\d+$/, ''), W = n.getWorldMatrix(), merged = n.getExtras().kilnMerged;
      const entry = (name) => { let e = parts.get(name); if (!e) parts.set(name, (e = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity], tris: 0, corners: [] })); return e; };
      for (const prim of mesh.listPrimitives()) {
        // a merged node holds several named parts: _PART says whose each vertex is
        const P = prim.getAttribute('POSITION'), ids = merged ? prim.getAttribute(merged.attribute) : null, name = (i) => (ids ? merged.parts[ids.getScalar(i)] : own), v = [0, 0, 0];
        const index = prim.getIndices(), count = index ? index.getCount() : P.getCount();
        const N = prim.getAttribute('NORMAL'), J = prim.getAttribute('JOINTS_0'), G = prim.getAttribute('WEIGHTS_0'), bones = n.getSkin()?.listJoints().map((j) => j.getName()), seen = new Map();
        const vertex = (i) => { let c = seen.get(i); if (c) return c; P.getElement(i, v); c = { p: [0, 1, 2].map((k) => W[k] * v[0] + W[4 + k] * v[1] + W[8 + k] * v[2] + W[12 + k]), n: N ? turn(W, N.getElement(i, [])) : null, w: null };
          if (J && G && bones) { const j = J.getElement(i, []), g = G.getElement(i, []); c.w = {}; j.forEach((x, k) => { if (g[k] > 0) c.w[bones[x]] = (c.w[bones[x]] || 0) + g[k]; }); } seen.set(i, c); return c; };
        for (let t = 0; t < count; t += 3) {
          const ids3 = [0, 1, 2].map((k) => (index ? index.getScalar(t + k) : t + k)), e = entry(name(ids3[0])); e.tris += 1;
          for (const i of ids3) { const c = vertex(i); e.corners.push(c); for (let k = 0; k < 3; k++) { e.min[k] = Math.min(e.min[k], c.p[k]); e.max[k] = Math.max(e.max[k], c.p[k]); } }
        }
      }
    });
    for (const e of parts.values()) e.centre = e.min.map((v, k) => (v + e.max[k]) / 2);
  }
  return levels;
}
const mm = (x) => Math.round(x * 1e6) / 1e3;      // metres -> millimetres, three decimals
export async function compareExports(a, b, tolerance = 0.00001) {
  const A = await partsByLevel(a), B = await partsByLevel(b), rows = [];
  for (const level of [...new Set([...A.keys(), ...B.keys()])].sort((x, y) => x - y)) {
    if (!A.has(level) || !B.has(level)) { rows.push({ level, part: '*', change: A.has(level) ? 'level removed' : 'level added' }); continue; }
    for (const name of new Set([...A.get(level).keys(), ...B.get(level).keys()])) {
      const p = A.get(level).get(name), q = B.get(level).get(name);
      if (!p || !q) { rows.push({ level, part: name, change: p ? 'removed' : 'added' }); continue; }
      const move = q.centre.map((v, k) => v - p.centre[k]), size = q.max.map((v, k) => (v - q.min[k]) - (p.max[k] - p.min[k]));
      const moved = Math.hypot(...move) > tolerance, resized = Math.max(...size.map(Math.abs)) > tolerance, pairs = pairCorners(p.corners, q.corners, tolerance), shape = !pairs && !(moved && pairCorners(p.corners.map((c) => ({ ...c, p: c.p.map((x, k) => x + move[k]) })), q.corners, Math.max(tolerance, 1e-6)));
      const turned = pairs?.flipped, shaded = pairs && !turned && pairs.some(([x, y]) => x.n && y.n && apart(x.n, y.n) > 0.01), reskinned = pairs && pairs.some(([x, y]) => weightsApart(x.w, y.w) > 0.005);
      if (moved || resized || shape || turned || shaded || reskinned) rows.push({ level, part: name, change: moved ? 'moved' : resized ? 'resized' : shape ? 'reshaped' : turned ? 'triangles reversed' : reskinned ? 'bone weights changed' : 'normals changed', alsoReshaped: shape, movedMm: mm(Math.hypot(...move)), moveMm: move.map(mm), sizeMm: size.map(mm), tris: [p.tris, q.tris] });
    }
  }
  for (const c of await clipChanges(a, b, tolerance)) rows.push({ level: 0, part: `clip ${c.clip}`, change: c.change + (c.tracks ? ` (${c.tracks.slice(0, 6).join(', ')}${c.tracks.length > 6 ? ', ...' : ''})` : '') });
  return { a, b, levels: [...new Set([...A.keys(), ...B.keys()])].sort((x, y) => x - y), changes: rows };
}
export function diffText(r) {
  const head = `compared levels ${r.levels.join(', ')}: ${r.changes.length ? r.changes.length + ' differences' : 'no part differs'}`;
  return [head, ...r.changes.map((c) => `  LOD${c.level} ${c.part}: ${c.change}${c.movedMm !== undefined ? `, centre ${c.movedMm} mm (x ${c.moveMm[0]}, y ${c.moveMm[1]}, z ${c.moveMm[2]}), size ${c.sizeMm.join(' / ')} mm, triangles ${c.tris[0]} -> ${c.tris[1]}` : ''}`)].join('\n');
}
