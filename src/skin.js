/**
 * Smooth skinning from Kiln's own structure (stage 4d, spec E4). Opt-in: `skinning: 'smooth'` in meta.rig, the sidecar
 * or parts.humanoid({ skinning: 'smooth' }); rigid (one bone per part, weight 1) stays the default and its export is
 * unchanged byte for byte.
 *
 * Each vertex belongs to one bone: a kit part's own bone, or on a single skin the bone whose segment is nearest (a
 * bone's segment runs from its pivot toward its child; for a body kit it is the capsule the part was built around,
 * rig.body.segments; bones of the other side of the body are never chosen). Across each end of that bone it blends with
 * the bone on the other side of the joint (its parent at the start, the child whose segment starts there at the end;
 * a kit part only toward its child, so the child's joint ball stays whole and turns like a rigid ball):
 * a smoothstep of the distance past the joint plane, measured along the bone, over a blend width s that is a share of
 * the limb radius (kit) or of the bone's length (single skin). On the joint plane the two are half and half; a width
 * s past it the other bone has it all. (Distance to the segments alone would give every vertex of a joint ball the
 * same distance to both bones, and a whole ball blended half and half collapses when the joint bends.) At most four
 * influences, small ones dropped, normalised to 1. A forearm vertex 10 cm from the elbow follows the forearm alone.
 *
 * Per part (the part option `skin`, or meta.rig.skinParts { part: mode }, which wins):
 *   'smooth'          blended as above (the default for a part with no `bone` option)
 *   'soft'            blended with a wider width (belly, cloth): SOFT times the blend
 *   'rigid'           every vertex on the part's own bone (the default for a part given `bone:`: props, hats, eyes)
 *   { pin: 'bone' }   every vertex on the named bone
 */
import * as THREE from 'three';

export const SKIN = {
  maxInfluences: 4,
  minWeight: 0.02,        // influences under 2% are dropped before normalising
  blendRadius: 1.0,       // kit: blend width as a share of the limb radius at the closest point
  blendLength: 0.25,      // single skin: blend width as a share of the nearest bone's length
  soft: 2.5,              // 'soft' parts blend this much wider
  hops: 2,                // a vertex is only weighted to bones within this many joints of its anchor bone
  crossSection: 0.6,      // single skin: sideways blend width as a share of the vertex's distance from its bone
  maxBlend: 0.35,         // the hand-over across a joint plane is never wider than this share of the bone (a stubby limb would otherwise turn half way along its whole length)
  sideHops: 1,            // single skin: the sideways blend reaches the bones next to the anchor only (parent, children)
};
const sideOf = (b) => (/_l$/.test(b) ? 1 : /_r$/.test(b) ? -1 : 0);
const MAIN_CHILD = { hips: 'spine', spine: 'chest', chest: 'neck', neck: 'head' };

/** Bone segments: { bone: { a, b, r0, r1, len } } from rig.body.segments (kit) or from the bones (pivot to child). */
export function boneSegments(rig) {
  const B = new Map(rig.bones.map((b) => [b.name, b])), out = {};
  for (const sg of rig.body?.segments || []) if (B.has(sg.bone) && !out[sg.bone]) out[sg.bone] = { a: new THREE.Vector3(...sg.from), b: new THREE.Vector3(...sg.to), r0: sg.r[0], r1: sg.r[1] };
  for (const b of rig.bones) {
    if (out[b.name] || b.name === 'root') continue;
    const kids = rig.bones.filter((c) => c.parent === b.name), main = kids.find((c) => c.name === MAIN_CHILD[b.name]) || (kids.length === 1 ? kids[0] : kids.find((c) => sideOf(c.name) === sideOf(b.name) && !/shoulder/.test(c.name)) || kids[0]);
    const a = new THREE.Vector3(...b.at);
    let e;
    if (main) e = new THREE.Vector3(...main.at);
    else { const p = B.get(b.parent), pa = p ? new THREE.Vector3(...p.at) : a.clone().add(new THREE.Vector3(0, -0.1, 0)); e = a.clone().add(a.clone().sub(pa).multiplyScalar(0.5)); }
    out[b.name] = { a, b: e, r0: null, r1: null };
  }
  for (const s of Object.values(out)) s.len = s.a.distanceTo(s.b);
  return out;
}
/** Joints between every two bones of the rig (hops along the hierarchy). */
export function boneHops(rig) {
  const names = rig.bones.map((b) => b.name), adj = new Map(names.map((n) => [n, []]));
  for (const b of rig.bones) if (b.parent) { adj.get(b.name).push(b.parent); adj.get(b.parent).push(b.name); }
  const hops = new Map();
  for (const n of names) { const d = new Map([[n, 0]]), q = [n]; while (q.length) { const x = q.shift(); for (const y of adj.get(x)) if (!d.has(y)) { d.set(y, d.get(x) + 1); q.push(y); } } hops.set(n, d); }
  return (a, b) => hops.get(a)?.get(b) ?? Infinity;
}
const segDistance = (p, s, out) => { const ab = s.b.clone().sub(s.a), L2 = ab.lengthSq(), t = L2 > 1e-12 ? Math.min(1, Math.max(0, p.clone().sub(s.a).dot(ab) / L2)) : 0; out.t = t; return p.distanceTo(s.a.clone().add(ab.multiplyScalar(t))); };

/** How a part is skinned: 'smooth', 'soft', 'rigid' or { pin }. */
export function skinMode(part, spec = {}) {
  const m = spec.skinParts?.[part.name] ?? part.skin;
  if (m) return m;
  return part.bone ? 'rigid' : 'smooth';
}

/**
 * Weights for every part: Map part -> { J: Uint8Array(n * 4) (indices into rig.bones), W: Float32Array(n * 4), mode }.
 * rig: from makeRig (bones, partBone, body); spec: the rig declaration (skinParts).
 */
export function smoothWeights(built, rig, spec = {}) {
  const index = new Map(rig.bones.map((b, i) => [b.name, i])), segs = boneSegments(rig), hop = boneHops(rig), names = rig.bones.map((b) => b.name).filter((n) => n !== 'root' && segs[n]);
  const out = new Map(), p = new THREE.Vector3(), tmp = {};
  for (const part of built.parts) {
    const pos = part.geometry.attributes.position, n = pos.count, J = new Uint8Array(n * 4), W = new Float32Array(n * 4), mode = skinMode(part, spec), own = rig.partBone[part.name] || 'root';
    const fixed = typeof mode === 'object' && mode.pin ? mode.pin : mode === 'rigid' ? own : null;
    if (fixed) { const j = index.has(fixed) ? index.get(fixed) : index.get(own); for (let v = 0; v < n; v++) { J[v * 4] = j; W[v * 4] = 1; } out.set(part.name, { J, W, mode }); continue; }
    const single = !part.bone && !(rig.body && rig.body.segments?.some((s) => s.part === part.name));   // a skin with no bone of its own
    const width = mode === 'soft' ? SKIN.soft : 1;
    for (let v = 0; v < n; v++) {
      p.fromBufferAttribute(pos, v);
      // the bone the vertex belongs to: a kit part's own bone; on a single skin the nearest bone segment on its side
      let anchor = own, t = 0;
      if (single || !segs[own]) {
        let bestD = Infinity;
        for (const b of names) { if (sideOf(b) && Math.sign(p.x) === -sideOf(b) && Math.abs(p.x) > 0.01) continue; const dd = segDistance(p, segs[b], tmp); if (dd < bestD) { bestD = dd; anchor = b; } }
      }
      const sa = segs[anchor];
      // where the vertex is along its bone, unclamped: below 0 it is past the joint at the bone's start, above 1 past its end
      const ab = sa.b.clone().sub(sa.a), L2 = Math.max(1e-12, ab.lengthSq()); t = p.clone().sub(sa.a).dot(ab) / L2;
      const r = sa.r0 !== null ? sa.r0 + (sa.r1 - sa.r0) * Math.min(1, Math.max(0, t)) : null;
      const dist = segDistance(p, sa, tmp), len = Math.sqrt(L2), sw = Math.max(0.006, Math.min(Math.max(r !== null ? SKIN.blendRadius * r : SKIN.blendLength * sa.len, SKIN.blendRadius * dist), SKIN.maxBlend * len) * width);   // about as wide as the limb is thick, never past a share of the bone
      const ws = new Map([[anchor, 1]]), step = (x) => (x <= -1 ? 0 : x >= 1 ? 1 : (x + 1) ** 2 * (2 - x) / 4);   // smoothstep from -1 to 1
      // across the joint at the start: the parent takes over behind the joint plane, half and half on it
      const parent = rig.bones.find((x) => x.name === anchor)?.parent;
      // (a kit part blends only forward, into the child: its own joint ball stays whole on its bone, so the elbow stays round)
      if (single && parent && parent !== 'root' && segs[parent]) { const k = step((t * len) / sw); ws.set(anchor, k); ws.set(parent, 1 - k); }
      // across the joint at the end: the main child (the bone whose segment starts there) takes over past it
      const child = rig.bones.filter((x) => x.parent === anchor && segs[x.name] && segs[x.name].a.distanceTo(sa.b) < 0.25 * len + 1e-6 && !(sideOf(x.name) && sideOf(x.name) !== sideOf(anchor) && sideOf(anchor)))
        .sort((x, y) => segs[x.name].a.distanceTo(sa.b) - segs[y.name].a.distanceTo(sa.b) || segDistance(p, segs[x.name], tmp) - segDistance(p, segs[y.name], tmp))[0];
      if (child && !(sideOf(child.name) && Math.sign(p.x) === -sideOf(child.name) && Math.abs(p.x) > 0.01)) { const k = step(((t - 1) * len) / sw); ws.set(child.name, (ws.get(child.name) || 0) + k * ws.get(anchor)); ws.set(anchor, ws.get(anchor) * (1 - k)); }
      // a single skin also blends sideways where a joint branches (the crotch: a thigh beside the hips and the other
      // thigh): a vertex alongside its bone (between the two joint planes) blends with the bone's parent and siblings weighs in by how much farther its segment is than the anchor's, over a width
      // tied to the local cross-section (the vertex's own distance from its bone), so the hand-over is as wide as the
      // limb is thick
      if (single) {
        const d0 = segDistance(p, sa, tmp), width2 = Math.max(0.01, SKIN.crossSection * d0 * width);
        for (const b of names) {
          const kin = b === parent || rig.bones.find((x) => x.name === b)?.parent === parent;   // the parent or a sibling: a branch
          if (b === anchor || !kin || t < 0 || t > 1 || hop(anchor, b) > SKIN.sideHops || (sideOf(b) && Math.sign(p.x) === -sideOf(b) && Math.abs(p.x) > 0.01)) continue;
          const g = Math.exp(-(((segDistance(p, segs[b], tmp) - d0) / width2) ** 2)); if (g < 0.02) continue;
          ws.set(b, Math.max(ws.get(b) || 0, g * Math.max(...ws.values())));
        }
      }
      let list = [...ws].map(([bb, w]) => ({ b: bb, w })).filter((x) => x.w > 0).sort((x, y) => y.w - x.w).slice(0, SKIN.maxInfluences);
      let sum = list.reduce((acc, x) => acc + x.w, 0); list = list.filter((x) => x.w / sum >= SKIN.minWeight && hop(list[0].b, x.b) <= SKIN.hops); sum = list.reduce((acc, x) => acc + x.w, 0);   // all within reach of the strongest
      list.forEach((x, k) => { J[v * 4 + k] = index.get(x.b); W[v * 4 + k] = x.w / sum; });
    }
    out.set(part.name, { J, W, mode });
  }
  return out;
}

/**
 * The weight rules, checked: each vertex has at most four influences summing to 1, and every bone it uses is on its own
 * side of the body and within two joints of its strongest bone. Returns { errors, notes, influences: { max, mean } }.
 */
export function checkWeights(built, rig, weights) {
  const errors = [], hop = boneHops(rig), names = rig.bones.map((b) => b.name), p = new THREE.Vector3();
  let max = 0, total = 0, count = 0, bad = { sum: 0, far: 0, side: 0 };
  for (const part of built.parts) {
    const w = weights.get(part.name); if (!w) continue;
    const pos = part.geometry.attributes.position;
    for (let v = 0; v < pos.count; v++) {
      p.fromBufferAttribute(pos, v);
      const inf = [0, 1, 2, 3].filter((k) => w.W[v * 4 + k] > 0), sum = inf.reduce((a, k) => a + w.W[v * 4 + k], 0);
      max = Math.max(max, inf.length); total += inf.length; count++;
      if (Math.abs(sum - 1) > 1e-4) bad.sum++;
      const top = inf.reduce((a, k) => (w.W[v * 4 + k] > w.W[v * 4 + a] ? k : a), inf[0]), tb = names[w.J[v * 4 + top]];
      for (const k of inf) { const b = names[w.J[v * 4 + k]]; if (hop(tb, b) > SKIN.hops) bad.far++; if (sideOf(b) && Math.sign(p.x) === -sideOf(b) && Math.abs(p.x) > 0.01 && w.mode !== 'rigid' && !w.mode?.pin) bad.side++; }
    }
  }
  if (bad.sum) errors.push(`skin: ${bad.sum} vertices have weights that do not sum to 1`);
  if (max > SKIN.maxInfluences) errors.push(`skin: a vertex has ${max} influences (at most ${SKIN.maxInfluences})`);
  if (bad.far) errors.push(`skin: ${bad.far} influences reach a bone more than ${SKIN.hops} joints from the vertex's strongest bone`);
  if (bad.side) errors.push(`skin: ${bad.side} influences reach a bone on the other side of the body`);
  const notes = errors.length ? [] : [`smooth skin: up to ${max} bones per vertex (mean ${(total / Math.max(1, count)).toFixed(2)}), weights sum to 1, every bone within ${SKIN.hops} joints and on the vertex's side`];
  return { errors, notes, influences: { max, mean: +(total / Math.max(1, count)).toFixed(3) } };
}

// Art-directed seams. Coordinates are rest-space metres along the chosen axis.
export function weightRamps(built,rig,ramps){
  for(const [name,{from,to,start,end,axis='y'}] of Object.entries(ramps)){
    const part=built.parts.find(p=>p.name===name), d=['x','y','z'].indexOf(axis);
    const a=rig.bones.findIndex(b=>b.name===from), b=rig.bones.findIndex(b=>b.name===to);
    if(!part||part.span||a<0||b<0||a===b||d<0||![start,end].every(Number.isFinite)||start===end)
      throw Error('Invalid weight ramp for '+name);
    const position=part.geometry.attributes.position;
    const J=new Uint16Array(position.count*4), W=new Float32Array(position.count*4);
    for(let v=0;v<position.count;v++){
      const u=Math.min(1,Math.max(0,(position.getComponent(v,d)-start)/(end-start)));
      const w=u*u*(3-2*u);
      J[v*4]=a;J[v*4+1]=b;W[v*4]=1-w;W[v*4+1]=w;
    }
    rig.weights.set(name,{J,W,mode:{ramp:{from,to,start,end,axis}}});
  }
}
