/**
 * Levels of detail: lighter copies of a built asset, saved in the same GLB so a game only switches between them.
 *
 *   export const meta = { ..., lods: [0.4, 0.12] }   // triangle share of each extra level vs the full model
 *   lods: false                                      // none
 *   default: [0.4, 0.12] when meta.detail is 'high' or 'hyper'; none for 'game' or no detail
 *
 * Every level keeps each part's own vertices (positions, normals, UVs), so it reuses the SAME textures and UV
 * layout as the full model: no second bake. UV seams are kept by the simplifier (meshoptimizer), so charts do
 * not smear. Each level also has a geometric error cap (a share of the asset's size), so round things such as
 * wheels stop simplifying before they turn into polygons; a level may then come out heavier than its share.
 * Parts that are tiny next to the whole asset are dropped at lower levels, except parts with a joint and
 * parts that other parts ride on.
 *
 * GLB layout (written by src/export.js): level 0 is the default scene, unchanged. Level N is its own scene
 * named "kiln_lod<N>" holding a full copy of the hierarchy: root "<asset>__lod<N>", parts "<part>__lod<N>",
 * anchors "anchor_<name>__lod<N>", effects "fx_<type>_<i>__lod<N>". Every such node carries extras.kilnLod = N
 * and extras.kilnPart / kilnJoint / kilnAnchor / kilnFx as at level 0; joint clips are "spin:<part>__lod<N>".
 * The level-0 root lists them in extras.kilnLods = [{ level, share, tris, scene }].
 */
import { MeshoptSimplifier } from 'meshoptimizer';
import {fibreLevel} from './fibres.js';
import * as THREE from 'three';

const DEFAULT = [0.4, 0.12];
// Per level: largest allowed surface error and smallest part kept, both as a share of the asset's largest side.
const ERROR = [0, 0.004, 0.01, 0.016, 0.024];
// Levels from this one on may simplify across UV seams (see simplifyPart).
const PERMISSIVE_FROM = 1;
const DROP = [0, 0.012, 0.03, 0.05, 0.08];

/** The extra levels an asset asks for: an array of triangle shares (0..1), possibly empty. */
export function lodShares(meta = {}) {
  if (meta.lods === false) return [];
  if (Array.isArray(meta.lods)) {
    const bad = meta.lods.find((s) => !(typeof s === 'number' && s > 0 && s < 1));
    if (bad !== undefined) throw new Error(`meta.lods takes triangle shares between 0 and 1, e.g. [0.4, 0.12]; got ${JSON.stringify(bad)}`);
    return meta.lods.slice(0, 4);
  }
  if (meta.lods !== undefined) throw new Error('meta.lods is an array of triangle shares such as [0.4, 0.12], or false');
  return meta.detail === 'high' || meta.detail === 'hyper' ? DEFAULT : [];
}

/** Keep only the vertices the new index list uses. */
function compact(g, idx) {
  const map = new Int32Array(g.attributes.position.count).fill(-1); let n = 0;
  const out = new Uint32Array(idx.length);
  for (let i = 0; i < idx.length; i++) { let m = map[idx[i]]; if (m < 0) m = map[idx[i]] = n++; out[i] = m; }
  const r = new THREE.BufferGeometry();
  for (const [k, a] of Object.entries(g.attributes)) {
    const s = a.itemSize, src = a.array, dst = new src.constructor(n * s);
    for (let v = 0; v < map.length; v++) if (map[v] >= 0) for (let c = 0; c < s; c++) dst[map[v] * s + c] = src[v * s + c];
    r.setAttribute(k, new THREE.BufferAttribute(dst, s, a.normalized));
  }
  r.setIndex(new THREE.BufferAttribute(n > 65535 ? out : new Uint16Array(out), 1));
  r.computeBoundingBox();
  return r;
}

export function simplifyPart(g, share, maxErr, keepWhole, permissive) {
  const idx = Uint32Array.from(g.index.array), tris = idx.length / 3;
  if (tris <= 8) return g;
  const P = new Float32Array(g.attributes.position.array), N = g.attributes.normal?.array, UV = g.attributes.uv?.array, n = P.length / 3;
  // Normals keep creases; UV weight keeps texture charts from sliding (seams themselves are always kept).
  const A = new Float32Array(n * 5);
  for (let v = 0; v < n; v++) { if (N) A.set([N[v * 3], N[v * 3 + 1], N[v * 3 + 2]], v * 5); if (UV) A.set([UV[v * 2], UV[v * 2 + 1]], v * 5 + 3); }
  const target = Math.min(idx.length, Math.max(12, Math.floor(tris * share)) * 3);
  // Prune removes loose bits (bolts, rivets) smaller than the error cap; the part itself is never emptied if it must stay.
  // Kiln's creased, chart-unwrapped parts split nearly every vertex, so strict seam keeping barely simplifies them.
  // Permissive lets the simplifier cross a seam when the normal and UV change little there (the weights price it).
  const flags = ['ErrorAbsolute', 'Prune', ...(permissive ? ['Permissive'] : [])];
  const [out] = MeshoptSimplifier.simplifyWithAttributes(idx, P, 3, A, 5, [0.25, 0.25, 0.25, UV ? 2 : 0, UV ? 2 : 0], null, target, maxErr, flags);
  if (!out.length) return keepWhole ? g : null;
  return compact(g, out);
}

/**
 * A scattered set (leaves, rivets, pebbles) is many small copies: simplifying each one shreds it, so a lighter level
 * keeps an evenly spread share of whole copies and grows each one about its own centre to keep the cover.
 */
function thinCopies(g, c, share) {
  const per = c.tris * 3, idx = g.index.array;
  if (!c.n || idx.length !== c.n * per) return undefined;   // not laid out copy by copy: use the ordinary path
  const keep = [];
  for (let i = 0; i < c.n; i++) if (Math.floor((i + 1) * share) > Math.floor(i * share)) keep.push(i);
  if (!keep.length) keep.push(0);
  const out = new Uint32Array(keep.length * per);
  keep.forEach((ci, k) => out.set(idx.subarray(ci * per, ci * per + per), k * per));
  const r = compact(g, out), P = r.attributes.position.array, I = r.index.array, grow = Math.min(2.2, 1 / Math.sqrt(share));
  for (let k = 0; k < keep.length; k++) {
    const vs = new Set(); for (let i = k * per; i < k * per + per; i++) vs.add(I[i]);
    let cx = 0, cy = 0, cz = 0; for (const v of vs) { cx += P[v * 3]; cy += P[v * 3 + 1]; cz += P[v * 3 + 2]; }
    cx /= vs.size; cy /= vs.size; cz /= vs.size;
    for (const v of vs) { P[v * 3] = cx + (P[v * 3] - cx) * grow; P[v * 3 + 1] = cy + (P[v * 3 + 1] - cy) * grow; P[v * 3 + 2] = cz + (P[v * 3 + 2] - cz) * grow; }
  }
  r.computeBoundingBox();
  return r;
}

/**
 * built -> [{ level, share, tris, parts: Map(name -> geometry), dropped: [names] }]. Level 0 is not included.
 */
export async function makeLods(built) {
  const shares = lodShares(built.meta);
  if (!shares.length || !built.parts.length) return [];
  await MeshoptSimplifier.ready;
  const size = built.bounds.getSize(new THREE.Vector3()), big = Math.max(size.x, size.y, size.z) || 1;
  // A catalogue sheet is not a single object. Measure each declared module locally.
  const groups = new Map();
  for (const p of built.parts) {
    const group = built.relations?.[p.name]?.group;
    if (!group) continue;
    if (!groups.has(group)) groups.set(group, { box: new THREE.Box3(), members: [] });
    const entry = groups.get(group);
    entry.box.union(p.geometry.boundingBox);
    entry.members.push(p);
  }
  for (const entry of groups.values()) entry.scale = Math.max(...entry.box.getSize(new THREE.Vector3()).toArray());
  const carried = new Set(built.parts.map((p) => p.rides).filter(Boolean));
  for (const e of built.effects || []) if (e.on) carried.add(e.on);
  const full = built.parts.reduce((s, p) => s + p.tris, 0);
  return shares.map((share, i) => {
    const level = i + 1, parts = new Map(), dropped = [];
    let tris = 0;
    for (const p of built.parts) {
      const rule = built.relations?.[p.name] || {};
      const scale = rule.group ? groups.get(rule.group).scale : big;
      const mode = rule.detail?.[i] || 'auto';
      const s = p.geometry.boundingBox.getSize(new THREE.Vector3()), keepWhole = !!p.joint || carried.has(p.name) || rule.essential;
      if (mode === 'omit' && !keepWhole) { dropped.push(p.name); continue; }
      if (mode !== 'auto') {
        const g = mode === 'front' ? frontCap(p.geometry) : p.geometry;
        parts.set(p.name, g); tris += g.index.count / 3;
        continue;
      }
      if(p.fibres && !p.surf && !p.voxel){
        const g=fibreLevel(p,level);
        if(g.index.count/3<p.tris){parts.set(p.name,g); tris+=g.index.count/3;continue;}
      }
      if (!keepWhole && Math.max(s.x, s.y, s.z) < scale * DROP[level]) { dropped.push(p.name); continue; }
      // A part with a joint (wheels, lids) gets a tighter error cap, so it keeps its outline while it moves.
      const thin = p.shape?.copies && !p.joint ? thinCopies(p.geometry, p.shape.copies, share) : undefined;
      const g = thin || simplifyPart(p.geometry, share, scale * ERROR[level] * (p.joint ? 0.2 : 1), keepWhole, level >= PERMISSIVE_FROM) || (keepWhole ? p.geometry : null);
      if (!g) { dropped.push(p.name); continue; }
      parts.set(p.name, g); tris += g.index.count / 3;
    }
    for (const { members } of groups.values()) {
      if (members.some(p => parts.has(p.name))) continue;
      const p = members.reduce((a,b) => a.tris >= b.tris ? a : b);
      dropped.splice(dropped.indexOf(p.name), 1);
      parts.set(p.name,p.geometry); tris += p.tris;
    }
    return { level, share, tris, full, parts, dropped };
  });
}

// Explicitly opt in for flat +Z facades. If no planar cap exists retain the solid.
function frontCap(g) {
  const ids = g.index.array, z = g.boundingBox.max.z, out = [];
  for (let i = 0; i < ids.length; i += 3) {
    const face = ids.subarray(i,i+3);
    if (face.every(v => Math.abs(g.attributes.position.getZ(v)-z) < 1e-6)) out.push(...face);
  }
  return out.length ? compact(g,out) : g;
}
