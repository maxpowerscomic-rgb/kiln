/**
 * Game-readiness checks. Errors mean the asset is broken; warnings mean it will
 * probably look or behave wrong in a game.
 */
import {skinCheck} from './skin-check.js';
import * as THREE from 'three';
import { TIERS, SURFS } from './surfs.js';

/** What the overlap test below measured for a built asset, so src/gates.js can code the same findings without measuring again. */
export const measured = new WeakMap();

export function check(built) {
  const tier = TIERS[built.meta.detail || 'game'];
  const errors = [], warnings = [], { meta, parts } = built;
  warnings.push(...skinCheck(built));
  errors.push(...(built.conflicts || []));
  // locked parts (src/lock.js): say when the locked copy stood in for the code
  for (const l of built.locked || []) if (l.state !== 'same') warnings.push(`part "${l.name}" is locked: ${l.state === 'changed' ? 'the code differs, and the locked copy was used' : 'the code no longer makes it, and the locked copy was kept'} (kiln unlock to let the code decide)`);
  const tris = parts.reduce((s, p) => s + p.tris, 0);
  const bb = built.bounds, size = bb.getSize(new THREE.Vector3());
  { const big = Math.max(size.x, size.y, size.z); if (parts.length && big < 0.001) errors.push(`the whole asset is ${(big * 1e6).toFixed(1)} micrometres across: under 1 mm, so the units are almost certainly wrong (Kiln works in metres)`); }

  if (meta.budget && tris > meta.budget) errors.push(`${tris} triangles is over the budget of ${meta.budget}`);
  // Detail-explosion guard: no asset may exceed the hard ceiling, whatever budget it sets,
  // and piles of tiny pieces are flagged before they eat time and triangles.
  const CEILING = tier.ceiling, MAX_PARTS = tier === TIERS.game ? 40 : 120;
  if (tris > CEILING) errors.push(`${tris} triangles is over the ceiling of ${CEILING} for ${tier.label.toLowerCase()}; simplify, merge parts or raise meta.detail`);
  if (parts.length > MAX_PARTS) warnings.push(`${parts.length} parts is a lot (more than ${MAX_PARTS}); merge small pieces into the parts they belong to`);
  const big = Math.max(size.x, size.y, size.z) || 1;
  const tiny = parts.filter((p) => { const ps = p.geometry.boundingBox.getSize(new THREE.Vector3()); return Math.max(ps.x, ps.y, ps.z) < big * 0.025; });
  if (tier === TIERS.game && !built.baked && tiny.length > 6) warnings.push(`${tiny.length} parts are under 2.5% of the object's size (${tiny.slice(0, 5).map((p) => p.name).join(', ')}...); detail that small does not read, so drop or merge it`);
  // meta.origin: 'base' (default, stands on y=0) or 'grip' (held props: origin where the hand holds it)
  if ((meta.origin || 'base') === 'base') {
    // meta.ground { offset, why }: a base that is off y = 0 on purpose (rides on rails, planted into the soil); src/gates.js checkGround fails anything else
    const g = groundOf(meta), want = g.ok ? g.offset : 0;
    if (Math.abs(bb.min.y - want) > 0.002) warnings.push(`base sits at y=${bb.min.y.toFixed(3)} (should rest on y=${g.ok && g.offset ? want.toFixed(3) + ', its declared meta.ground offset' : '0'})`);
    const cx = (bb.min.x + bb.max.x) / 2, cz = (bb.min.z + bb.max.z) / 2;
    if (Math.hypot(cx, cz) > Math.max(size.x, size.z) * 0.15) warnings.push(`pivot is off-centre by (${cx.toFixed(3)}, ${cz.toFixed(3)})`);
  }

  for (const p of parts) {
    if (p.status !== 'NoError') errors.push(`${p.name}: not a valid solid (${p.status})`);
    if (p.volume <= 0) errors.push(`${p.name}: empty or inside-out (volume ${p.volume.toFixed(6)})`);
    if (p.tris === 0) errors.push(`${p.name}: has no triangles`);
    const s = p.geometry.boundingBox.getSize(new THREE.Vector3());
    if (Math.min(s.x, s.y, s.z) < 0.002) warnings.push(`${p.name}: paper-thin (${(Math.min(s.x, s.y, s.z) * 1000).toFixed(1)} mm)`);
    // degenerate triangles
    const pos = p.geometry.attributes.position, idx = p.geometry.index.array; let deg = 0;
    const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
    for (let i = 0; i < idx.length; i += 3) {
      a.fromBufferAttribute(pos, idx[i]); b.fromBufferAttribute(pos, idx[i + 1]); c.fromBufferAttribute(pos, idx[i + 2]);
      if (b.sub(a).cross(c.sub(a)).length() < 1e-12) deg++;
    }
    if (deg) warnings.push(`${p.name}: ${deg} sliver triangles`);
  }
  // options the vocabulary does not have are ignored by the build, so say so instead of silently doing nothing
  for (const p of parts) for (const k of p.unknown || []) warnings.push(`${p.name}: unknown option "${k}" (ignored; see the cheat sheet for the options that exist)`);
  for (const e of built.effects) for (const k of e._unknown || []) warnings.push(`fx ${e.type}: unknown option "${k}" (ignored)`);
  for (const e of built.effects) delete e._unknown;
  // breakable items: say what could not be cut
  if (built.breakError) warnings.push('breakable: ' + built.breakError);
  for (const w of built.breakable?.warnings || []) warnings.push('breakable: ' + w);
  // movable parts: the joint must be one Kiln knows, and its pivot should be on or near the part it moves
  for (const p of parts) if (p.joint) {
    const j = p.joint;
    if (!['hinge', 'spin', 'slide'].includes(j.type)) errors.push(`${p.name}: joint type "${j.type}" is not hinge, spin or slide`);
    else if (!Array.isArray(j.pivot) && j.type !== 'slide') errors.push(`${p.name}: a ${j.type} joint needs pivot: [x, y, z]`);
    else if (j.pivot && p.geometry.boundingBox.distanceToPoint(new THREE.Vector3(...j.pivot)) > big * 0.15) warnings.push(`${p.name}: joint pivot is far from the part it moves`);
  }
  // states must only name parts, joints and options that exist
  for (const [sn, s2] of Object.entries(built.states || {})) {
    for (const n of [...Object.keys(s2.joints), ...Object.keys(s2.spin), ...Object.keys(s2.glow), ...s2.hide]) if (!parts.some((p) => p.name === n)) warnings.push(`state "${sn}": "${n}" is not a part`);
    for (const n of [...Object.keys(s2.joints), ...Object.keys(s2.spin)]) { const p = parts.find((q) => q.name === n); if (p && !p.joint) warnings.push(`state "${sn}": part "${n}" has no joint to move`); }
    for (const k of Object.keys(s2.options || {})) if (!(k in (built.options?.defs || {}))) warnings.push(`state "${sn}": "${k}" is not an option`);
  }
  // riding parts: the part they ride on must exist, and the chain must end somewhere
  for (const p of parts) if (p.rides) {
    if (!parts.some((q) => q.name === p.rides)) warnings.push(`${p.name}: rides on "${p.rides}", which is not a part`);
    else { let q = p, n = 0; while (q?.rides && n++ < 50) q = parts.find((x) => x.name === q.rides); if (n >= 50) errors.push(`${p.name}: rides in a loop`); }
  }
  // every asset should expose a few options, and each should name parts that exist
  const defs = built.options?.defs || {}, names = new Set(parts.map((p) => p.name));
  if (!meta.placeholder && !Object.keys(defs).length) warnings.push('no options: export 2 to 6 `options` (a part style, a size, the main colour) so variants and per-part choices work');
  for (const [k, d] of Object.entries(defs)) {
    const on = [].concat(d.on || []);
    if (!on.length) warnings.push(`option "${k}": say which part it changes with on: '<part>'`);
    for (const n of on) if (!names.has(n)) warnings.push(`option "${k}": its part "${n}" does not exist`);
    if (!d.choices && !(typeof d.min === 'number' && typeof d.max === 'number' && d.max > d.min)) errors.push(`option "${k}": needs choices: [...] or min and max`);
  }
  // Overlaps between parts. Two kinds are visible in a render:
  //  - shared surfaces: two parts have faces in the same plane, facing the same way, over the same area. The renderer cannot
  //    decide which to draw, so the surface flickers and speckles (z-fighting).
  //  - a part swallowed whole by another: it cannot be seen at all.
  // Sinking a part a few millimetres into its neighbour is correct and is not flagged.
  const tri = { a: new THREE.Vector3(), b: new THREE.Vector3(), c: new THREE.Vector3(), n: new THREE.Vector3(), m: new THREE.Vector3() };
  const faces = (p) => (p._faces ||= (() => {
    const pos = p.geometry.attributes.position, idx = p.geometry.index.array, out = [];
    for (let i = 0; i < idx.length; i += 3) {
      tri.a.fromBufferAttribute(pos, idx[i]); tri.b.fromBufferAttribute(pos, idx[i + 1]); tri.c.fromBufferAttribute(pos, idx[i + 2]);
      tri.n.subVectors(tri.b, tri.a).cross(tri.m.subVectors(tri.c, tri.a)); const area = tri.n.length() / 2; if (area < 1e-8) continue;
      tri.n.normalize(); out.push({ a: tri.a.clone(), b: tri.b.clone(), c: tri.c.clone(), n: tri.n.clone(), d: tri.n.dot(tri.a), area, mid: tri.a.clone().add(tri.b).add(tri.c).divideScalar(3) });
    }
    return out;
  })());
  const inside = (pt, f) => { const e = (u, v) => tri.m.subVectors(v, u).cross(tri.n.subVectors(pt, u)).dot(f.n) >= -1e-9; return e(f.a, f.b) && e(f.b, f.c) && e(f.c, f.a); };
  const surface = (p) => faces(p).reduce((s2, f) => s2 + f.area, 0);
  const pairs = []; measured.set(built, { pairs, overlapSkipped: !(parts.length > 1 && tris <= 20000) });
  if (parts.length > 1 && tris <= 20000) for (let i = 0; i < parts.length; i++) for (let k = i + 1; k < parts.length; k++) {
    const A = parts[i], B = parts[k];
    if (!A.geometry.boundingBox.clone().expandByScalar(0.0005).intersectsBox(B.geometry.boundingBox)) continue;
    // shared surfaces: bucket B's faces by plane, then test A's face centres against them (and the other way round)
    const key = (f) => `${Math.round(f.n.x * 50)},${Math.round(f.n.y * 50)},${Math.round(f.n.z * 50)},${Math.round(f.d * 2000)}`;
    let shared = 0;
    for (const [X, Y] of [[A, B], [B, A]]) {
      const planes = new Map(); for (const f of faces(Y)) { const q = key(f); (planes.get(q) || planes.set(q, []).get(q)).push(f); }
      for (const f of faces(X)) { const hit = planes.get(key(f)); if (hit && hit.some((g) => Math.abs(g.d - f.d) < 0.0004 && g.n.dot(f.n) > 0.999 && inside(f.mid, g))) shared += f.area; }
    }
    shared /= 2;
    const small = Math.min(surface(A), surface(B));
    const pair = { a: A.name, b: B.name, shared, sharedLimit: Math.max(small * 0.03, big * big * 0.0008), inside: null, small: null, big: null }; pairs.push(pair);
    if (shared > Math.max(small * 0.03, big * big * 0.0008)) warnings.push(`${A.name} and ${B.name} share a surface (about ${(shared * 1e4).toFixed(0)} cm2 in the same plane): it will flicker. Move one of them 2 to 5 mm in or out, or cut the overlap away`);
    // swallowed parts: how much of the smaller part's volume is inside the other
    try {
      const va = A.volume, vb = B.volume, inter = A.shape.m.intersect(B.shape.m).volume(), smallV = Math.min(va, vb), who = va <= vb ? [A, B] : [B, A];
      if (smallV > 0) Object.assign(pair, { inside: inter / smallV, small: who[0].name, big: who[1].name });
      if (smallV > 0 && inter / smallV > 0.97) warnings.push(`${who[0].name} is entirely inside ${who[1].name}, so it cannot be seen. Move it out, or cut an opening for it`);
    } catch { /* an invalid solid is reported above */ }
  }
  for (const p of parts) delete p._faces;
  // floating parts: every part should touch or overlap another one
  if (parts.length > 1) for (const p of parts) {
    const pb = p.geometry.boundingBox.clone().expandByScalar(0.002);
    if (!parts.some((q) => q !== p && pb.intersectsBox(q.geometry.boundingBox))) warnings.push(`${p.name}: floats apart from every other part`);
  }
  return {
    name: meta.name, tris, budget: meta.budget, parts: parts.length,
    stateList: Object.keys(built.states || {}),
    ...(built.breakable && { breakable: { material: built.breakable.settings.material, asked: built.breakable.settings.pieces, ...built.breakable.stats } }),
    optionList: Object.entries(defs).map(([key, d]) => ({ key, on: [].concat(d.on || []), ...(d.choices ? { choices: d.choices } : { min: d.min, max: d.max }) })),
    size: [size.x, size.y, size.z].map((v) => (+v.toFixed(4) || +v.toPrecision(4))),
    partList: parts.map((p) => ({ name: p.name, swatch: p.surf ? 'surf ' + Object.keys(SURFS).find((k) => SURFS[k].kind === p.surf.kind && (p.surf.type ? k === p.surf.type : true)) : p.swatch, finish: p.finish.key, detail: p.detail || undefined, voxel: p.voxel || undefined, tris: p.tris, joint: p.joint ? p.joint.type : undefined, rides: p.rides || undefined })),
    // each effect names the part it sits on: the one whose bounds are nearest to its position
    effects: built.effects.map((e) => {
      const pt = new THREE.Vector3(...e.at), c = new THREE.Vector3(); let best = null, bd = Infinity;
      for (const p of parts) { const d = p.geometry.boundingBox.clampPoint(pt, c).distanceTo(pt) + p.geometry.boundingBox.getSize(c).length() * 1e-3; if (d < bd) { bd = d; best = p.name; } }
      return { ...e, on: e.on ?? best };
    }),
    ...(built.baked && { baked: { texture: built.baked.job.size, pixelsPerMetre: built.baked.pixelsPerMetre, pieces: built.baked.charts } }), detail: built.meta.detail || 'game',
    errors, warnings,
  };
}

/**
 * meta.ground: { offset, why } declares that a base-origin asset's lowest point is `offset` metres from y = 0 on purpose
 * (positive: it rides above the ground, e.g. wheels on rails; negative: planted into it). Without it the base rests on y = 0.
 * Returns { ok, offset, why, problem }: ok false with a problem when it is declared wrongly.
 */
export function groundOf(meta = {}) {
  const g = meta.ground; if (g == null) return { ok: true, offset: 0, why: null, declared: false };
  if (typeof g !== 'object' || !Number.isFinite(g.offset) || Math.abs(g.offset) > 2 || typeof g.why !== 'string' || !g.why.trim()) return { ok: false, offset: 0, why: null, declared: true, problem: 'meta.ground must be { offset: <metres, -2..2>, why: \'<reason>\' }' };
  return { ok: true, offset: g.offset, why: g.why.trim().slice(0, 200), declared: true };
}
