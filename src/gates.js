/**
 * Measured checks and quality gates (spec C3, H3). Each check is a small function over the built asset that returns
 * defects with numbers (src/defects.js). gateReport() runs them in every `kiln build`, adds `report.defects` and
 * `report.checks` to the report, and applies the gates from kiln.config.json:
 *
 *   "gates": { "checks": "off" | "on", "default": "warn", "<code or check>": "off" | "warn" | "fail", "limits": { ... } }
 *
 * warn (the default): listed in the report and printed as one line, `  defect <code> <part>: <evidence>`; the build passes.
 * fail: also added to `errors`, so the build exits 1 (and a job sends it straight back to the builder, as any build error).
 * off: not reported. check.js keeps its own errors and warnings word for word; a warning that is the same finding as a
 * defect is attached to it (`warning`) and not printed twice. See docs/checks.md.
 */
import * as THREE from 'three';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { TIERS } from './surfs.js';
import { measured as overlapData, groundOf } from './check.js';
import { normaliseDefect, TAXONOMY } from './defects.js';
import { validateContract } from './contract-schema.js';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** Every threshold in one place. Override any of them under gates.limits in kiln.config.json. */
export const LIMITS = {
  touch_mm: 1,                    // a gap up to this counts as touching (sinking 2 to 5 mm in is the house rule; 1 mm allows for rounding)
  floatSearchShare: 0.1,          // nothing within this share of the asset's largest size: floating_part; a nearer gap: parts_not_touching
  boldStyles: ['low-poly', 'toon', 'voxel', 'standard'],   // "standard" is the build's name for no meta.style, which Kiln treats as low-poly
  boldThinShare: 1 / 100,         // bold styles: no part thinner than 1/100 of the asset's largest size (about 2.6 px in a 260 px cell: it reads as a line) ...
                                  // REVIEW_LESSONS asks first drafts for 1/12; as a check that flagged 152 of 187 existing assets (docs/defect-census.md), so it is a goal, not a defect
  thinOnlyOverShare: 0.25,        // ... checked on structural parts: those whose own largest size is at least this share of the asset
  thin_mm: 2,                     // other styles: an absolute minimum
  sheetCell_px: 260,              // the contact sheet's default cell (src/render.js): the whole asset fits about one cell
  readableShare: 0.02,            // a part under 2% of the asset size does not read at full-asset distance
  pairwiseMaxTris: 20000,         // above this, the pairwise checks are skipped (as check.js does for overlaps)
  splitMaxTris: 6000,             // thickness: a part over this many triangles is judged whole, not solid by solid
  buriedShare: 0.97,              // share of a part's volume inside another (check.js uses the same)
  flippedShare: 0.02,             // share of a part's triangles whose winding disagrees with their stored normals
  uvSlack: 1e-3,
  materials: { game: 8, high: 16, hyper: 32 },
  drawCalls: { game: 40, high: 120, hyper: 400 },  // one mesh per part; game matches check.js's "parts is a lot"
  scale: { handheld: [0.05, 1], person: [0.3, 2.5], prop: [0.3, 3], vehicle: [2, 15], building: [4, 40], landmark: [30, 60], backdrop: [20, 50] },  // CHEATSHEET.md "Scale classes"
};

const r1 = (v) => Math.round(v * 10) / 10, r3 = (v) => Math.round(v * 1000) / 1000;
const mm = (m) => r1(m * 1000);
const D = (code, part, evidence, extra = {}) => ({ code, part, evidence, source: 'check', ...extra });
const solid = (p) => !p.card && p.shape?.m && p.volume > 0 && p.tris > 0;
const largest = (box) => { const s = box.getSize(new THREE.Vector3()); return Math.max(s.x, s.y, s.z); };

// ------------------------------------------------------------------ contact: floating_part, parts_not_touching
/** The gap between two parts' meshes, searching outwards in steps (a minGap query costs more the wider it looks). */
function meshGap(A, B, d, search, big, touch, best = Infinity) {
  for (let len = Math.min(search, Math.max(d * 1.25, d + big * 0.005, touch * 2)); ; len = Math.min(search, len * 3)) {
    const g = A.shape.m.minGap(B.shape.m, len);
    if (g < len) return g;
    if (len >= search || len >= best) return Infinity;
  }
}
/**
 * Parts that touch (mesh gap up to touch_mm) form groups. The group with the most volume is the main mass; every other
 * group, a single part or a cluster of parts touching only each other, is measured against it: a gap under 10% of the
 * asset's size is parts_not_touching, a larger one floating_part.
 */
export function checkContact(built, L = LIMITS) {
  const parts = built.parts.filter(solid), big = largest(built.bounds) || 1, out = [];
  if (parts.length < 2) return out;
  const touch = L.touch_mm / 1000, search = big * L.floatSearchShare;
  const up = parts.map((_, i) => i), find = (i) => (up[i] === i ? i : (up[i] = find(up[i]))), join = (i, j) => { up[find(i)] = find(j); };
  // Pass 1, cheap: pairs check.js already found overlapping join at once; the rest get queries limited to the touch
  // distance, skipped for pairs already known to be in one group.
  const idx = new Map(parts.map((p, i) => [p.name, i]));
  for (const q of overlapData.get(built)?.pairs || []) if (q.inside > 0 && idx.has(q.a) && idx.has(q.b)) join(idx.get(q.a), idx.get(q.b));
  for (let i = 0; i < parts.length; i++) for (let j = i + 1; j < parts.length; j++) {
    if (find(i) === find(j) || boxGap(parts[i].geometry.boundingBox, parts[j].geometry.boundingBox) > touch) continue;
    if (parts[i].shape.m.minGap(parts[j].shape.m, touch * 1.5) <= touch) join(i, j);
  }
  const groups = new Map();
  parts.forEach((p, i) => (groups.get(find(i)) || groups.set(find(i), []).get(find(i))).push(p));
  if (groups.size < 2) return out;
  const vol = (g) => g.reduce((a, p) => a + p.volume, 0), list = [...groups.values()].sort((a, b) => vol(b) - vol(a)), main = list[0];
  // Pass 2, only for the groups apart from the main mass: the nearest gap to it.
  for (const g of list.slice(1)) {
    let best = Infinity, from = null, near = null;
    for (const A of g) {
      const ab = A.geometry.boundingBox, cands = main.map((B) => ({ B, d: boxGap(ab, B.geometry.boundingBox) })).sort((x, y) => x.d - y.d);
      for (const { B, d } of cands) { if (d > search || d >= best) break; const gap = meshGap(A, B, d, search, big, touch, best); if (gap < best) { best = gap; from = A.name; near = B.name; } }
    }
    const lead = g.slice().sort((a, b) => b.volume - a.volume)[0].name, who = g.length > 1 ? `${g.map((p) => p.name).join(', ')} (touching only each other)` : lead;
    if (best < search) out.push(D('parts_not_touching', from, `${who} ${g.length > 1 ? 'stand' : 'stands'} ${mm(best)} mm off ${near}, the nearest part of the main mass; sink it 2 to 5 mm in`, { measured: { gap_mm: mm(best) }, limit: { gap_mm: L.touch_mm }, suggestion: `move ${g.length > 1 ? 'the group' : from} ${mm(best) + 3} mm towards ${near}`, ...(g.length > 1 && { group: g.map((p) => p.name) }) }));
    else {
      const A = g.find((p) => p.name === lead), nb = main.map((B) => ({ B, d: boxGap(A.geometry.boundingBox, B.geometry.boundingBox) })).sort((x, y) => x.d - y.d)[0];
      const gap = A.shape.m.minGap(nb.B.shape.m, big * 2);
      out.push(D('floating_part', lead, `${who} ${g.length > 1 ? 'touch' : 'touches'} nothing of the main mass: ${mm(gap)} mm from ${nb.B.name}`, { measured: { gap_mm: mm(gap) }, limit: { gap_mm: L.touch_mm }, suggestion: `attach ${g.length > 1 ? 'the group' : lead} to the part it belongs to, sunk 2 to 5 mm in`, ...(g.length > 1 && { group: g.map((p) => p.name) }) }));
    }
  }
  return out;
}
const boxGap = (a, b) => Math.hypot(Math.max(0, a.min.x - b.max.x, b.min.x - a.max.x), Math.max(0, a.min.y - b.max.y, b.min.y - a.max.y), Math.max(0, a.min.z - b.max.z, b.min.z - a.max.z));

// ------------------------------------------------------------------ overlaps: z_fighting, buried_part (numbers from check.js)
export function checkOverlaps(built, L = LIMITS) {
  const data = overlapData.get(built), out = [];
  if (!data) return out;
  for (const p of data.pairs) {
    if (p.shared > p.sharedLimit) out.push(D('z_fighting', p.a, `${p.a} and ${p.b} share about ${Math.round(p.shared * 1e4)} cm2 in the same plane: it will flicker`, { measured: { shared_cm2: Math.round(p.shared * 1e4) }, limit: { shared_cm2: Math.round(p.sharedLimit * 1e4) }, suggestion: `move ${p.a} or ${p.b} 2 to 5 mm in or out, or cut the overlap away`, other: p.b }));
    if (p.inside !== null && p.inside > L.buriedShare) out.push(D('buried_part', p.small, `${Math.round(p.inside * 100)}% of ${p.small} is inside ${p.big}, so it cannot be seen`, { measured: { inside_pct: Math.round(p.inside * 100) }, limit: { inside_pct: Math.round(L.buriedShare * 100) }, suggestion: `move ${p.small} out of ${p.big}, or cut an opening for it`, other: p.big }));
  }
  return out;
}

// ------------------------------------------------------------------ thickness: thin_part
/** Principal axes of a part's vertices (Jacobi on the 3x3 covariance), and its extent along each. */
function principalExtents(g) {
  const P = g.attributes.position, n = P.count, c = [0, 0, 0];
  for (let i = 0; i < n; i++) { c[0] += P.getX(i); c[1] += P.getY(i); c[2] += P.getZ(i); }
  c[0] /= n; c[1] /= n; c[2] /= n;
  const A = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (let i = 0; i < n; i++) { const v = [P.getX(i) - c[0], P.getY(i) - c[1], P.getZ(i) - c[2]]; for (let r = 0; r < 3; r++) for (let s = 0; s < 3; s++) A[r][s] += v[r] * v[s]; }
  const V = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  for (let sweep = 0; sweep < 12; sweep++) for (const [p, q] of [[0, 1], [0, 2], [1, 2]]) {
    if (Math.abs(A[p][q]) < 1e-12) continue;
    const th = (A[q][q] - A[p][p]) / (2 * A[p][q]), t = Math.sign(th || 1) / (Math.abs(th) + Math.sqrt(th * th + 1)), cs = 1 / Math.sqrt(t * t + 1), sn = t * cs;
    for (let k = 0; k < 3; k++) { const akp = A[k][p], akq = A[k][q]; A[k][p] = cs * akp - sn * akq; A[k][q] = sn * akp + cs * akq; }
    for (let k = 0; k < 3; k++) { const apk = A[p][k], aqk = A[q][k]; A[p][k] = cs * apk - sn * aqk; A[q][k] = sn * apk + cs * aqk; }
    for (let k = 0; k < 3; k++) { const vkp = V[k][p], vkq = V[k][q]; V[k][p] = cs * vkp - sn * vkq; V[k][q] = sn * vkp + cs * vkq; }
  }
  const ext = [0, 1, 2].map((j) => { let lo = Infinity, hi = -Infinity; for (let i = 0; i < n; i++) { const d = P.getX(i) * V[0][j] + P.getY(i) * V[1][j] + P.getZ(i) * V[2][j]; if (d < lo) lo = d; if (d > hi) hi = d; } return hi - lo; });
  return ext;
}
/**
 * A part's thickness: the smaller of (a) its smallest side along its own principal axes and (b) 6 x volume / surface.
 * (a) is exact for flat plates and straight rods at any angle (a diagonal rod has a big axis-aligned box, but not a big
 * principal-axis box); (b) is exact for cubes and spheres and never below the true thickness of a box, rod or ball, and
 * catches curved thin shells that (a) misses (within a factor of 3). So chunky parts never read as thin.
 */
export function thickness(p) {
  const ext = principalExtents(p.geometry), area = p.shape.m.surfaceArea();
  return Math.min(Math.min(...ext), area > 0 ? (6 * p.volume) / area : Infinity);
}
/** The same measure for one manifold solid (a piece of a part). */
function solidThickness(m) {
  const mesh = m.getMesh(), np = mesh.numProp, src = mesh.vertProperties, n = src.length / np, xyz = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) xyz[i * 3 + c] = src[i * np + c];
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(xyz, 3));
  const area = m.surfaceArea();
  return Math.min(Math.min(...principalExtents(g)), area > 0 ? (6 * m.volume()) / area : Infinity);
}
/** Thin by design: a glass finish or material, or a name that says pane, window, flag, cloth, leaf, frond, wire, rope and the like. Cards are not solids, so never checked. */
const THIN_NAMES = /(?:^|_)(?:glass|pane|panes|window|windows|windscreen|windshield|visor|lens|banner|flag|flags|sail|sails|cloth|canvas|tarp|curtain|curtains|paper|sign|decal|sticker|frond|fronds|leaf|leaves|petal|petals|reed|reeds|grass|net|mesh|wire|wires|cable|cables|rope|ropes|lines)(?:_|$)/i;   // panes, cloth, foliage blades, wires and ropes
export const thinByDesign = (p) => p.finish?.key === 'glass' || p.material === 'glass' || THIN_NAMES.test(p.name);
/**
 * The style an asset is judged by, as Kiln decides it (server/library.js styleOf): meta.style when the code sets one,
 * else the item's batch or own preset in library.json, "described" for a style written in words, else "standard"
 * (items from before styles were asked for, which Kiln treats as low-poly). library.json is only read.
 */
let libCache = null;
export function styleFor(built, lib = null) {
  if (built.meta.style) return built.meta.style;
  if (!lib) { const f = path.join(ROOT, 'library.json'); try { const t = fs.statSync(f).mtimeMs; if (libCache?.t !== t) libCache = { t, lib: JSON.parse(fs.readFileSync(f, 'utf8')) }; lib = libCache.lib; } catch { lib = {}; } }
  const it = lib.items?.[built.meta.name] || {}, batch = (lib.batches || []).find((b) => b.id === it.batch), st = batch?.style || it.style;
  return st ? st.preset || 'described' : 'standard';
}
export function checkThickness(built, L = LIMITS, { library = null } = {}) {
  const style = styleFor(built, library), big = largest(built.bounds) || 1, bold = L.boldStyles.includes(style), declared = new Set([].concat(built.meta.thin || []));
  const min = bold ? big * L.boldThinShare : L.thin_mm / 1000, out = [];
  for (const p of built.parts.filter(solid)) {
    if (declared.has(p.name) || p.shape.copies || thinByDesign(p)) continue;
    if (bold && largest(p.geometry.boundingBox) < big * L.thinOnlyOverShare) continue;
    // A part made of several separate solids (rivets, rungs, a pair of lights) is judged solid by solid: only the
    // structural ones (at least thinOnlyOverShare of the asset in bold styles) count, and the thinnest of those.
    let t = Infinity;
    const pieces = p.tris <= L.splitMaxTris ? p.shape.m.decompose() : [p.shape.m];   // splitting a big scattered part (a 1 200-shingle roof) costs seconds
    if (pieces.length > 1) { for (const m of pieces) { const bb = m.boundingBox(), ext = Math.max(...bb.max.map((v, i) => v - bb.min[i])); if (bold && ext < big * L.thinOnlyOverShare) continue; t = Math.min(t, solidThickness(m)); } }
    else t = thickness(p);
    if (t === Infinity) continue;
    if (t < min) out.push(D('thin_part', p.name, `${p.name} is ${mm(t)} mm thick, under the ${style} style's minimum of ${mm(min)} mm${bold ? ` (1/${Math.round(1 / L.boldThinShare)} of the asset's largest size)` : ''}`, { measured: { thickness_mm: mm(t) }, limit: { thickness_mm: mm(min) }, suggestion: `make ${p.name} at least ${mm(min)} mm thick, or list it in meta.thin if the request says thin`, scope: { style } }));
  }
  return out;
}

// ------------------------------------------------------------------ detail size: detail_too_small
export function checkDetailSize(built, L = LIMITS) {
  const big = largest(built.bounds) || 1, px = L.sheetCell_px / big, out = [];
  for (const p of built.parts) {
    const e = largest(p.geometry.boundingBox), on = e * px;
    if (on < 1) out.push(D('detail_too_small', p.name, `${p.name} is ${mm(e)} mm across: under one pixel (${r1(on)} px) in a ${L.sheetCell_px} px contact-sheet cell`, { severity: 'minor', measured: { size_mm: mm(e), pixels: r1(on) }, limit: { pixels: 1 }, suggestion: `drop ${p.name} or make it part of a larger piece` }));
    else if (e < big * L.readableShare) out.push(D('detail_too_small', p.name, `${p.name} is ${mm(e)} mm across, under ${L.readableShare * 100}% of the asset (${mm(big * L.readableShare)} mm): it will not read at full-asset distance`, { measured: { size_mm: mm(e), pixels: r1(on) }, limit: { size_mm: mm(big * L.readableShare) }, suggestion: `make ${p.name} bolder or drop it` }));
  }
  return out;
}

// ------------------------------------------------------------------ requirements: what a brief or benchmark case asks for
/** required: { parts, options, joints, anchors, states } by name. Missing names become defects. */
export function checkRequirements(built, required = {}) {
  const out = [], names = built.parts.map((p) => p.name), defs = built.options?.defs || {};
  const has = (n) => names.includes(n) || names.some((x) => x.split('_').join(' ').match(new RegExp(`\\b${String(n).replace(/[^\w]/g, '').replace(/_/g, ' ')}\\b`)));
  for (const n of required.parts || []) if (!has(n)) out.push(D('missing_named_part', n, `no part named "${n}" (parts: ${names.slice(0, 12).join(', ')}${names.length > 12 ? ', ...' : ''})`, { check: 'requirements' }));
  for (const n of required.options || []) {
    const d = defs[n];
    if (!d) out.push(D('options_missing_or_weak', null, `no option "${n}" (options: ${Object.keys(defs).join(', ') || 'none'})`, { check: 'requirements' }));
    else if (d.choices && d.choices.length < 2) out.push(D('options_missing_or_weak', null, `option "${n}" has ${d.choices.length} choice`, { check: 'requirements', measured: { choices: d.choices.length }, limit: { choices: 2 } }));
  }
  for (const n of required.joints || []) { const p = built.parts.find((q) => q.name === n) || built.parts.find((q) => has(n) && q.name.includes(n)); if (!p?.joint) out.push(D('joint_missing', n, p ? `${p.name} has no joint` : `no part "${n}" to carry a joint`, { check: 'requirements' })); }
  const anchors = (built.anchors || []).map((a) => a.name);
  for (const n of required.anchors || []) if (!anchors.includes(n)) out.push(D('anchor_missing', null, `no anchor "${n}" (anchors: ${anchors.join(', ') || 'none'})`, { check: 'requirements' }));
  const states = Object.keys(built.states || {});
  for (const n of required.states || []) if (!states.includes(n)) out.push(D('state_missing_or_wrong', null, `no state "${n}" (states: ${states.join(', ') || 'none'})`, { check: 'requirements' }));
  return out;
}

// ------------------------------------------------------------------ budget and scale
export function checkBudget(built) {
  const tris = built.parts.reduce((s, p) => s + p.tris, 0), tier = TIERS[built.meta.detail || 'game'], out = [];
  if (built.meta.budget && tris > built.meta.budget) out.push(D('budget_exceeded', null, `${tris} triangles is over the budget of ${built.meta.budget}`, { severity: 'blocker', measured: { triangles: tris }, limit: { triangles: built.meta.budget } }));
  if (tris > tier.ceiling) out.push(D('budget_exceeded', null, `${tris} triangles is over the ${tier.label.toLowerCase()} ceiling of ${tier.ceiling}`, { severity: 'blocker', measured: { triangles: tris }, limit: { triangles: tier.ceiling }, check: 'ceiling' }));
  return out;
}
export function checkScale(built, L = LIMITS) {
  const cls = built.meta.scaleClass;
  if (!cls) return { skipped: 'no meta.scaleClass' };
  const range = L.scale[cls], size = largest(built.bounds);
  if (!range) return [D('scale_wrong', null, `meta.scaleClass "${cls}" is not one of ${Object.keys(L.scale).join(', ')}`, { severity: 'minor' })];
  return size < range[0] || size > range[1] ? [D('scale_wrong', null, `${r3(size)} m is outside the ${cls} range of ${range[0]} to ${range[1]} m`, { measured: { size_m: r3(size) }, limit: { min_m: range[0], max_m: range[1] }, suggestion: `scale the whole asset to ${range[0]} to ${range[1]} m, or set the right meta.scaleClass` })] : [];
}

// ------------------------------------------------------------------ facing: only where the asset itself says which way it faces
/** Parts named *_left / *_right sit on +X / -X when the asset faces +Z. Anything else cannot be told, so it is not checked. */
export function checkFacing(built) {
  const sides = built.parts.map((p) => ({ p, m: p.name.match(/(?:^|_)(left|right)(?:_|$)/) })).filter((x) => x.m);
  if (!sides.length) return { skipped: 'no _left/_right parts to tell the facing from' };
  const c = new THREE.Vector3(), wrong = sides.filter(({ p, m }) => { const x = p.geometry.boundingBox.getCenter(c).x; return m[1] === 'left' ? x < -1e-4 : x > 1e-4; });
  return wrong.length > sides.length / 2 ? [D('export_invalid', null, `${wrong.length} of ${sides.length} left/right parts are on the wrong side (left should be +X when facing +Z, e.g. ${wrong[0].p.name}): the asset faces -Z`, { check: 'facing', measured: { wrong_sides: wrong.length }, limit: { wrong_sides: 0 }, suggestion: 'turn the whole asset 180 degrees about Y, or swap the left and right names' })] : [];
}

// ------------------------------------------------------------------ mesh and materials: export_invalid
export function checkMesh(built, L = LIMITS, { withEdges = false } = {}) {
  const out = [], a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), n = new THREE.Vector3(), s = new THREE.Vector3();
  for (const p of built.parts.filter((q) => !q.card && q.tris > 0)) {
    const g = p.geometry, P = g.attributes.position, N = g.attributes.normal, idx = g.index ? g.index.array : null, count = idx ? idx.length : P.count;
    const key = (i) => `${Math.round(P.getX(i) * 1e5)},${Math.round(P.getY(i) * 1e5)},${Math.round(P.getZ(i) * 1e5)}`, edges = new Map();
    let vol = 0, flipped = 0, tris = 0;
    for (let t = 0; t < count; t += 3) {
      const i0 = idx ? idx[t] : t, i1 = idx ? idx[t + 1] : t + 1, i2 = idx ? idx[t + 2] : t + 2;
      a.fromBufferAttribute(P, i0); b.fromBufferAttribute(P, i1); c.fromBufferAttribute(P, i2);
      vol += a.dot(s.copy(b).cross(c)) / 6; tris++;
      n.subVectors(b, a).cross(s.subVectors(c, a));
      if (N) { const nn = N.getX(i0) + N.getX(i1) + N.getX(i2), ny = N.getY(i0) + N.getY(i1) + N.getY(i2), nz = N.getZ(i0) + N.getZ(i1) + N.getZ(i2); if (n.x * nn + n.y * ny + n.z * nz < 0) flipped++; }
      if (withEdges && !p.voxel && !p.shape?.copies && n.lengthSq() > 1e-24) { const k = [key(i0), key(i1), key(i2)];   // zero-area slivers (check.js counts them) would look non-manifold
        for (const [u, v] of [[0, 1], [1, 2], [2, 0]]) { const e = k[u] < k[v] ? k[u] + '|' + k[v] : k[v] + '|' + k[u]; edges.set(e, (edges.get(e) || 0) + 1); } }
    }
    const nonManifold = [...edges.values()].filter((x) => x > 2).length;
    if (withEdges && nonManifold) out.push(D('export_invalid', p.name, `${p.name} has ${nonManifold} non-manifold edges (shared by more than two triangles)`, { check: 'non_manifold', severity: 'minor', measured: { non_manifold_edges: nonManifold }, limit: { non_manifold_edges: 0 } }));
    if (vol < 0) out.push(D('export_invalid', p.name, `${p.name} is inside out: its triangles enclose ${r3(vol * 1e6)} cm3`, { check: 'mesh', severity: 'blocker', measured: { signed_volume_cm3: r3(vol * 1e6) }, limit: { signed_volume_cm3: 0 } }));
    else if (tris && flipped / tris > L.flippedShare) out.push(D('export_invalid', p.name, `${p.name}: ${flipped} of ${tris} triangles face against their normals (flipped)`, { check: 'mesh', measured: { flipped_pct: r1((100 * flipped) / tris) }, limit: { flipped_pct: L.flippedShare * 100 } }));
    const uv = g.attributes.uv;
    if (uv && !p.detail && !p.surf) { let bad = 0; for (let i = 0; i < uv.count; i++) { const u = uv.getX(i), v = uv.getY(i); if (u < -L.uvSlack || u > 1 + L.uvSlack || v < -L.uvSlack || v > 1 + L.uvSlack) bad++; } if (bad) out.push(D('export_invalid', p.name, `${p.name}: ${bad} palette UVs outside 0..1`, { check: 'mesh', measured: { uvs_outside: bad }, limit: { uvs_outside: 0 } })); }
  }
  return out;
}
/** Material keys as src/export.js makes them: one per finish (and swatch+detail texture), one per baked surface kind, one for card sets. */
export function materialKeys(built) {
  return new Set(built.parts.map((p) => (p.card ? 'cards' : p.surf ? `baked${p.surf.kind === 1 ? '_coat' : ''}${p.surf.tint ? '_' + (typeof p.surf.tint === 'string' ? p.surf.tint : 'tint') + p.surf.color : ''}` : p.finish.key + (p.detail ? `.${p.swatch}.${p.detail}` : ''))));
}
export function checkMaterials(built, L = LIMITS) {
  const tier = built.meta.detail || 'game', out = [], mats = materialKeys(built).size, calls = built.parts.length, tex = built.meta.texture || TIERS[tier].texture;
  if (mats > L.materials[tier]) out.push(D('export_invalid', null, `${mats} materials, over ${L.materials[tier]} for ${tier}`, { check: 'materials', measured: { materials: mats }, limit: { materials: L.materials[tier] } }));
  if (calls > L.drawCalls[tier]) out.push(D('export_invalid', null, `${calls} draw calls (one mesh per part), over ${L.drawCalls[tier]} for ${tier}`, { check: 'draw_calls', measured: { draw_calls: calls }, limit: { draw_calls: L.drawCalls[tier] } }));
  if (built.baked && tex > TIERS[tier].texture) out.push(D('export_invalid', null, `texture ${tex} px, over ${TIERS[tier].texture} px for ${tier}`, { check: 'texture', measured: { texture_px: tex }, limit: { texture_px: TIERS[tier].texture } }));
  return out;
}

// ------------------------------------------------------------------ contract: required keys and types (stage 5 adds the schema)
let schemaCheck = null;
/** Stage 5 sets this to its schema validator: fn(contract) -> [problem sentences]. */
export const setContractValidator = (fn) => { schemaCheck = fn; };
export function checkContract(contract) {
  // contract.schema.json checks every field (src/contract-schema.js); each problem starts with the path of the bad field.
  const v = validateContract(contract);   // a build writes version 2; a version 1 contract here is out of date
  const problems = [...v.problems.map((p) => `contract ${p}`), ...(v.version === 1 ? [`contract is ${v.notes[0]}`] : []), ...(schemaCheck ? schemaCheck(contract) : [])];
  return problems.map((p) => D('export_invalid', null, p, { check: 'contract', severity: 'blocker' }));
}

// ------------------------------------------------------------------ rig: an adapter over an existing .rig.report.json (src/rig.js unchanged)
export function rigDefects(rigReport) {
  return [...(rigReport?.errors || []), ...(rigReport?.warnings || [])].filter((m) => /rig|bone|joint|skin|weight|bind|rest pose|loop/i.test(m)).map((m) => {
    const skin = /skin|weight|bind|rest pose|inverse/i.test(m), err = (rigReport.errors || []).includes(m);
    return { code: skin ? 'skinning_collapse' : 'rig_joint_wrong', part: (m.match(/^(?:rig:\s*)?([\w-]+):/) || [])[1] || null, evidence: m.slice(0, 300), source: 'rig', check: 'rig', severity: err ? 'major' : 'minor', warning: err ? null : m };
  });
}

// ------------------------------------------------------------------ check.js's own findings, coded
const CODED = [
  [/triangles is over the budget/, 'budget_exceeded', 'budget'], [/over the ceiling/, 'budget_exceeded', 'ceiling'],
  [/parts is a lot/, 'export_invalid', 'draw_calls'], [/parts are under 2\.5%/, 'detail_too_small', 'check.js'],
  [/^base sits at y=/, 'export_invalid', 'ground'], [/^pivot is off-centre/, 'export_invalid', 'origin'],
  [/: not a valid solid|: has no triangles|rides in a loop|rides on ".*", which is not a part|: unknown option|^fx .*unknown option|^breakable: /, 'build_error', 'check.js'],
  [/: empty or inside-out/, 'export_invalid', 'mesh'], [/: \d+ sliver triangles/, 'export_invalid', 'degenerate'],
  [/: paper-thin/, 'thin_part', 'thickness'],
  [/joint type ".*" is not|a \w+ joint needs pivot|joint pivot is far/, 'rig_joint_wrong', 'check.js'],
  [/^state "/, 'state_missing_or_wrong', 'check.js'],
  [/^no options:|^option "/, 'options_missing_or_weak', 'check.js'],
  [/share a surface/, 'z_fighting', 'overlap'], [/is entirely inside/, 'buried_part', 'overlap'], [/floats apart from every other part/, 'floating_part', 'contact'],
];
const FLOAT = new Set(['floating_part', 'parts_not_touching']);   // the same finding at two distances
function codeMessage(m) {
  for (const [re, code, check] of CODED) if (re.test(m)) {
    const part = /^(no options|base sits|pivot is|state "|option "|fx |breakable:|\d+ (triangles|parts))/.test(m) ? null : (m.match(/^([\w-]+)(?: and [\w-]+)?(?::| is entirely| floats| share)/) || [])[1] || null;
    return { code, check, part };
  }
  return null;
}

// ------------------------------------------------------------------ gates
export const GATE_VALUES = ['off', 'warn', 'fail'];
/**
 * Gates that are not `warn` unless the config says so. contract: an invalid contract would break the games that read it,
 * so it fails the build. non_manifold: Kiln parts come from manifold solids, so an edge
 * shared by more than two triangles in the exported mesh means two solids of one part touching along a seam, or welded
 * coincident vertices, not a broken export. It fired on good assets (docs/defect-census.md), so it is off unless asked for.
 */
export const DEFAULT_GATES = { mesh: 'fail', non_manifold: 'off', contract: 'fail', ground: 'fail' };   // ground: a base that does not rest where its contract says (y = 0, or its declared meta.ground offset) fails the build   // contract: a contract that fails contract.schema.json is a build error (stage 5)

/**
 * The gates from kiln.config.json (or KILN_CONFIG), with LIMITS merged under gates.limits. Values are read case-blind;
 * anything that is not off, warn or fail is treated as warn and listed in `problems`, so no defect is ever hidden by a typo.
 */
export function loadGates(file = process.env.KILN_CONFIG || path.join(ROOT, 'kiln.config.json')) {
  let g = {}; try { g = JSON.parse(fs.readFileSync(file, 'utf8')).gates || {}; } catch { /* defaults */ }
  return normaliseGates(g);
}
export function normaliseGates(g = {}) {
  const out = { ...DEFAULT_GATES }, problems = [];
  for (const [k, v] of Object.entries(g)) {
    if (k === 'limits' || k === 'problems') continue;
    const val = String(v).toLowerCase(), ok = k === 'checks' ? ['on', 'off'].includes(val) : GATE_VALUES.includes(val);
    if (!ok) problems.push(`gates."${k}" is "${v}", not ${k === 'checks' ? 'on or off' : 'off, warn or fail'}; treated as ${k === 'checks' ? 'on' : 'warn'}`);
    out[k] = ok ? val : k === 'checks' ? 'on' : 'warn';
  }
  return { ...out, limits: { ...LIMITS, ...(g.limits || {}) }, problems: [...(g.problems || []), ...problems] };
}
/**
 * The gate for a defect: its code's, else its check's, else the default. One exception: the contract check's own gate wins
 * over its code (export_invalid), so quieting mesh findings with "export_invalid": "warn" never lets an invalid contract
 * through; "contract": "warn" (or "off") is the way to relax that check on purpose.
 */
const gateOf = (d, gates) => (d.check === 'contract' && gates.contract ? gates.contract : null) ?? gates[d.code] ?? (d.check && gates[d.check]) ?? gates.default ?? 'warn';
/** The contract gate alone, for a contract written outside gateReport (kiln build --rig): { defects, errors }. */
export function contractGate(contract, gates = loadGates()) {
  if (gates.checks === 'off' || gates.contract === 'off') return { defects: [], errors: [] };
  const defects = checkContract(contract).map((d) => normaliseDefect({ ...d, gate: gateOf(d, gates) })).filter((d) => d.gate !== 'off');
  return { defects, errors: defects.filter((d) => d.gate === 'fail').map((d) => `defect ${d.code} ${d.part || '-'}: ${d.evidence}`) };
}
/** meta.collision with a shape the contract does not know: a warning and a defect, never a quiet box. */
export function checkCollision(built) {
  const d = built.meta.collision;
  if (!d || typeof d !== 'object') return { skipped: 'no meta.collision' };
  return ['box', 'capsule', 'cylinder', 'sphere', 'convex'].includes(d.shape) ? [] : [D('export_invalid', null, `meta.collision: shape "${d.shape}" is not box, capsule, cylinder, sphere or convex; the contract uses a box`, { check: 'collision', severity: 'minor' })];
}

/** The checks, in order. Each is (built, limits) -> defects, or { skipped: why }. pairwise: skipped above pairwiseMaxTris. Tests may stub one. */
/**
 * A base-origin asset rests on y = 0, or on its declared meta.ground offset (src/check.js groundOf). Anything else would
 * make the contract's "resting on y = 0" false, and games would place it floating or sunk. Gate: fail by default.
 */
export function checkGround(built) {
  if ((built.meta.origin || 'base') !== 'base') return [];
  const g = groundOf(built.meta), minY = built.bounds.min.y;
  if (!g.ok) return [D('export_invalid', null, g.problem, { check: 'ground', severity: 'major' })];
  if (Math.abs(minY - g.offset) <= 0.002) return [];
  return [D('export_invalid', null, `the lowest point is at y = ${r3(minY)}, but a base-origin asset rests on y = ${r3(g.offset)}${g.declared ? ' (its meta.ground offset)' : ''}: move it, or declare meta.ground: { offset, why } if it is meant to be off the ground`,
    { check: 'ground', severity: 'major', measured: { min_y_m: r3(minY) }, limit: { rest_y_m: r3(g.offset), tolerance_m: 0.002 } })];
}
export const CHECKS = {
  contact: { fn: (b, L) => checkContact(b, L), pairwise: true },
  overlap: { fn: (b, L) => (overlapData.get(b)?.overlapSkipped ? { skipped: `over ${L.pairwiseMaxTris} triangles (check.js)` } : checkOverlaps(b, L)), pairwise: true },
  thickness: { fn: (b, L) => checkThickness(b, L) },
  detail_size: { fn: (b, L) => checkDetailSize(b, L) },
  budget: { fn: (b) => checkBudget(b) },
  scale: { fn: (b, L) => checkScale(b, L) },
  facing: { fn: (b) => checkFacing(b) },
  mesh: { fn: (b, L) => checkMesh(b, L) },
  non_manifold: { fn: (b, L) => checkMesh(b, L, { withEdges: true }).filter((d) => d.check === 'non_manifold') },
  materials: { fn: (b, L) => checkMaterials(b, L) },
  collision: { fn: (b) => checkCollision(b) },
  ground: { fn: (b) => checkGround(b) },
};

/** Every check over a built asset. required: optional requirements; report: the check.js report (its messages are coded). Never throws. */
export function runChecks(built, { report = null, required = null, gates = loadGates() } = {}) {
  const L = gates.limits, tris = built.parts.reduce((s, p) => s + p.tris, 0), ms = {}, skipped = [], found = [];
  const run = (name, fn, pairwise = false) => {
    if (gates[name] === 'off') { skipped.push({ check: name, why: 'gate off' }); return; }
    if (pairwise && tris > L.pairwiseMaxTris) { skipped.push({ check: name, why: `over ${L.pairwiseMaxTris} triangles` }); return; }
    const t = performance.now(); let r;
    try { r = fn(); } catch (e) { skipped.push({ check: name, why: 'failed: ' + String(e?.message || e).slice(0, 120) }); return; } finally { ms[name] = r1(performance.now() - t); }
    if (r && !Array.isArray(r)) { skipped.push({ check: name, why: r.skipped }); return; }
    for (const d of r || []) found.push({ ...d, check: d.check || name });
  };
  for (const [name, c] of Object.entries(CHECKS)) run(name, () => c.fn(built, L), c.pairwise);
  if (required) run('requirements', () => checkRequirements(built, required));
  // check.js's own errors and warnings: the same finding, coded. A measured defect of the same code and part takes the message.
  const mirrored = [];
  try {
    for (const [kind, list] of [['error', report?.errors || []], ['warning', report?.warnings || []]]) for (const m of list) {
      const c = codeMessage(m); if (!c) continue;
      const same = found.find((d) => (d.code === c.code || (FLOAT.has(d.code) && FLOAT.has(c.code))) && d.check === c.check && (d.part ?? null) === c.part && !d.warning && !d.error);
      if (same) { same[kind] = m; continue; }
      mirrored.push({ code: c.code, part: c.part, evidence: m, source: 'check', check: c.check, ...(kind === 'error' ? { error: m, severity: 'blocker' } : { warning: m }) });
    }
  } catch (e) { skipped.push({ check: 'check.js', why: 'failed: ' + String(e?.message || e).slice(0, 120) }); }
  const defects = [];
  for (const d of [...found, ...mirrored]) {
    try { const g = gateOf(d, gates); if (g === 'off') continue; const n = normaliseDefect({ ...d, gate: g }); if (n) defects.push(n); }
    catch (e) { skipped.push({ check: d.check || '?', why: 'failed: ' + String(e?.message || e).slice(0, 120) }); }
  }
  return { defects, checks: { ms, skipped, taxonomy: TAXONOMY.version, ...(gates.problems?.length && { config: gates.problems }) } };
}

/**
 * The build's hook: run the checks, put `defects` and `checks` on the report, and turn fail-gated defects into errors.
 * makeContract is passed in so the contract checked is the one that will be written. Returns the report. It never throws:
 * a fault of its own is recorded under checks and printed, and the build goes on as it would without checks.
 */
export function gateReport(built, report, { required = null, gates = loadGates(), makeContract = null, contract = null } = {}) {
  try {
    if (gates.checks === 'off') { report.checks = { off: true }; report.defects = []; return withLines(report); }
    const t = performance.now(), { defects, checks } = runChecks(built, { report, required, gates });
    // a collision shape the contract cannot use is a build warning too, printed once (as the warning)
    for (const d of defects) if (d.check === 'collision' && !d.warning) { report.warnings.push(d.evidence); d.warning = d.evidence; }
    if ((contract || makeContract) && gates.contract !== 'off') {
      const t2 = performance.now();
      try { for (const d of checkContract(contract || makeContract(built, report))) { const g = gateOf(d, gates); if (g !== 'off') defects.push(normaliseDefect({ ...d, gate: g })); } }
      catch (e) { checks.skipped.push({ check: 'contract', why: 'failed: ' + String(e?.message || e).slice(0, 120) }); }
      checks.ms.contract = r1(performance.now() - t2);
    }
    checks.ms.total = r1(performance.now() - t);
    for (const d of defects) if (d.gate === 'fail' && !d.error) report.errors.push(`defect ${d.code} ${d.part || '-'}: ${d.evidence}`);
    report.defects = defects;
    report.checks = checks;
  } catch (e) {
    report.defects = report.defects || [];
    report.checks = { ms: {}, skipped: [{ check: 'gates', why: 'failed: ' + String(e?.message || e).slice(0, 120) }] };
  }
  return withLines(report);
}
/** The printed lines ride on the report without being saved in it (not enumerable, so not in report.json). */
const withLines = (report) => Object.defineProperty(report, 'printLines', { value: defectLines(report), enumerable: false, configurable: true });

/**
 * The lines `kiln build` prints for the checks: warn-gated defects that check.js has not already printed (as a warning
 * or an error), checks that were skipped for size or failed, and gate values in the config that are not off/warn/fail.
 */
export function defectLines(report) {
  const lines = (report.defects || []).filter((d) => d.gate === 'warn' && !d.warning && !d.error).map((d) => `  defect ${d.code} ${d.part || '-'}: ${d.evidence}`);
  const sk = (report.checks?.skipped || []).filter((s) => /^over |^failed/.test(s.why));
  if (sk.length) lines.push(`  checks skipped: ${sk.map((s) => `${s.check} (${s.why})`).join('; ')}`);
  for (const c of report.checks?.config || []) lines.push(`  gates ${c}`);
  return lines;
}
