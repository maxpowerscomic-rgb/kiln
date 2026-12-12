/** Compare two exported GLBs: which named parts moved, changed, appeared or vanished, at every detail level (docs/locks.md). */
import { NodeIO, getBounds } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';

/** Map(level -> Map(part -> { min, max, centre, tris, points })) in world space. */
export async function partsByLevel(file) {
  await MeshoptDecoder.ready;
  const doc = await new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder }).read(file), levels = new Map();
  for (const scene of doc.getRoot().listScenes()) {
    const m = /^kiln_lod(\d+)$/.exec(scene.getName()), level = m ? +m[1] : scene === (doc.getRoot().getDefaultScene() || doc.getRoot().listScenes()[0]) ? 0 : null; if (level === null) continue;
    const parts = new Map(); levels.set(level, parts);
    scene.traverse((n) => {
      const mesh = n.getMesh(); if (!mesh) return;
      const name = (n.getExtras().kilnPart || n.getName()).replace(/__lod\d+$/, ''), W = n.getWorldMatrix();
      const e = parts.get(name) || { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity], tris: 0, points: new Set() }; parts.set(name, e);
      for (const prim of mesh.listPrimitives()) {
        const P = prim.getAttribute('POSITION'), v = [0, 0, 0]; e.tris += (prim.getIndices()?.getCount() || P.getCount()) / 3;
        for (let i = 0; i < P.getCount(); i++) { P.getElement(i, v); const w = [0, 1, 2].map((k) => W[k] * v[0] + W[4 + k] * v[1] + W[8 + k] * v[2] + W[12 + k]); for (let k = 0; k < 3; k++) { e.min[k] = Math.min(e.min[k], w[k]); e.max[k] = Math.max(e.max[k], w[k]); } e.points.add(w.map((x) => x.toFixed(4)).join()); }
      }
    });
    for (const e of parts.values()) e.centre = e.min.map((v, k) => (v + e.max[k]) / 2);
  }
  return levels;
}
const mm = (x) => Math.round(x * 1e4) / 10;      // metres -> millimetres, one decimal
export async function compareExports(a, b, tolerance = 0.0005) {
  const A = await partsByLevel(a), B = await partsByLevel(b), rows = [];
  for (const level of [...new Set([...A.keys(), ...B.keys()])].sort((x, y) => x - y)) {
    if (!A.has(level) || !B.has(level)) { rows.push({ level, part: '*', change: A.has(level) ? 'level removed' : 'level added' }); continue; }
    for (const name of new Set([...A.get(level).keys(), ...B.get(level).keys()])) {
      const p = A.get(level).get(name), q = B.get(level).get(name);
      if (!p || !q) { rows.push({ level, part: name, change: p ? 'removed' : 'added' }); continue; }
      const move = q.centre.map((v, k) => v - p.centre[k]), size = q.max.map((v, k) => (v - q.min[k]) - (p.max[k] - p.min[k]));
      const moved = Math.hypot(...move) > tolerance, resized = Math.max(...size.map(Math.abs)) > tolerance, shape = p.tris !== q.tris || p.points.size !== q.points.size || [...p.points].some((x) => !q.points.has(x));
      if (moved || resized || shape) rows.push({ level, part: name, change: moved ? 'moved' : resized ? 'resized' : 'reshaped', movedMm: mm(Math.hypot(...move)), moveMm: move.map(mm), sizeMm: size.map(mm), tris: [p.tris, q.tris] });
    }
  }
  return { a, b, levels: [...new Set([...A.keys(), ...B.keys()])].sort((x, y) => x - y), changes: rows };
}
export function diffText(r) {
  const head = `compared levels ${r.levels.join(', ')}: ${r.changes.length ? r.changes.length + ' differences' : 'no part differs'}`;
  return [head, ...r.changes.map((c) => `  LOD${c.level} ${c.part}: ${c.change}${c.movedMm !== undefined ? `, centre ${c.movedMm} mm (x ${c.moveMm[0]}, y ${c.moveMm[1]}, z ${c.moveMm[2]}), size ${c.sizeMm.join(' / ')} mm, triangles ${c.tris[0]} -> ${c.tris[1]}` : ''}`)].join('\n');
}
