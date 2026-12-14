/**
 * Rig-ready characters, rigid parts (animation Phase 1).
 *
 * A rig is a skeleton of bones; every part of the asset follows exactly one bone (weight 1, no bending), so the
 * skinned model looks exactly like the plain one until a bone turns. The skinned GLB is an extra file, written only
 * when asked for (`kiln build <asset> --rig` -> out/<asset>.rig.glb); the plain build never changes.
 *
 * Where the rig is declared, later wins:
 *   1. meta.rig in the asset (true, or the object below)
 *   2. assets/<asset>.rig.json beside it (a sidecar, like .options.json and .break.json), for assets whose code
 *      must not be touched. "rig": false in the sidecar switches a meta.rig off.
 *
 *   {
 *     "bones": {                                   // humanoid names (HUMANOID below); leave out bones with no part
 *       "hips":        { "at": [0, 0.28, 0] },     // rest position in the asset's own space (metres)
 *       "spine":       { "at": [0, 0.34, 0] },
 *       "head":        { "part": "head" },         // placed on that part's joint pivot; the part and its riders follow
 *       "hand_l":      { "at": [0.345, 0.325, 0.055], "parts": ["hand_left"], "mirror": true },  // mirror: also hand_r at -x
 *       "tail":        { "at": [0, 0.3, -0.2], "parent": "hips", "parts": ["tail"] }             // your own bone: give a parent
 *     },
 *     "default": "spine",                          // the bone for parts nothing else claims (else "root")
 *     "anchors": { "neck": "spine" },              // anchor -> bone, where the automatic choice is wrong
 *     "rootMotion": "in-place",                    // clips never move the root bone; the game moves the model
 *     "clips": { "wave": { ... } }                 // keyframe clips (src/clips.js)
 *   }
 *
 * What is derived without being written down:
 *   - a part with a hinge/spin/slide joint becomes a bone on its pivot. Its humanoid name is guessed from the part
 *     name (head, neck, arm_left -> upper_arm_l, forearm_right -> forearm_r, leg_left -> upper_leg_l, shoe_left ->
 *     foot_l, ...); otherwise the bone takes the part's name. Its parent is the bone of the part it rides.
 *   - a part follows, in order: its own `bone` option, a bone that lists it in `parts`, the bone made from its own
 *     joint, the bone of the part it rides (through any chain of riders), then the default bone.
 *   - an anchor follows the bone named like it (hand_left -> hand_l) or else the bone of the nearest part.
 *
 * Rest pose (see the cheat sheet): A-pose, facing +Z, origin on the ground between the feet, left and right named
 * from the character's own point of view (its left hand is on +X). Bones rest unrotated, so a clip's rotation is a
 * turn about the asset's own axes from the rest pose.
 */
import fs from 'node:fs';
import * as THREE from 'three';
import { jointOf } from './export.js';
import { clipContract } from './clips.js';
import { smoothWeights, checkWeights, SKIN, weightRamps } from './skin.js';

/** The humanoid bone set, parents first. Suffix _l / _r is the character's own left / right. */
export const HUMANOID = [
  ['root', null], ['hips', 'root'], ['spine', 'hips'], ['chest', 'spine'], ['neck', 'chest'], ['head', 'neck'],
  ...['l', 'r'].flatMap((s) => [
    [`shoulder_${s}`, 'chest'], [`upper_arm_${s}`, `shoulder_${s}`], [`forearm_${s}`, `upper_arm_${s}`], [`hand_${s}`, `forearm_${s}`],
    [`upper_leg_${s}`, 'hips'], [`lower_leg_${s}`, `upper_leg_${s}`], [`foot_${s}`, `lower_leg_${s}`], [`toe_${s}`, `foot_${s}`],
  ]),
];
const CANON = new Map(HUMANOID);
const ORDER = new Map(HUMANOID.map(([n], i) => [n, i]));
export const RIG_CONVENTION = 'kiln-humanoid-1';
export const REST_POSE = 'A-pose, facing +Z, origin on the ground between the feet, left/right from the character\'s own point of view (left = +X)';

export const rigFile = (abs) => abs.replace(/\.kiln\.js$/, '.rig.json');

/**
 * The rig an asset declares, or null if it declares none. Sidecar over meta.rig (the sidecar replaces it). Under
 * both, a rig a part carries (`spec.rig`, set by parts.humanoid on its pelvis): meta.rig or the sidecar is merged
 * over it (bones by name, a bone's fields one by one; anchors and clips by name), and false switches it off.
 */
export function rigSpec(built) {
  let side; try { side = JSON.parse(fs.readFileSync(rigFile(built.file), 'utf8')); } catch (e) { if (e.code !== 'ENOENT') throw new Error(`${rigFile(built.file)}: ${e.message}`); }
  const fromSide = side === undefined ? undefined : side.rig !== undefined && Object.keys(side).length === 1 ? side.rig : side;
  const v = fromSide !== undefined ? fromSide : built.meta.rig;
  const kit = (built.parts || []).map((p) => p.rig).filter((x) => x && typeof x === 'object').reduce((a, x) => mergeRig(a, x), null);
  if (v === false || v === null) return null;
  if (v === undefined || v === true) return kit || (v === true ? {} : null);
  return kit ? mergeRig(kit, v) : v;
}
/** b over a: top-level fields replaced, bones merged by name (and field by field), anchors and clips by name. */
export function mergeRig(a, b) {
  if (!a) return b;
  const bones = { ...(a.bones || {}) };
  for (const [n, x] of Object.entries(b.bones || {})) bones[n] = x && typeof x === 'object' && bones[n] ? { ...bones[n], ...x } : x;
  return { ...a, ...b, bones, ...((a.anchors || b.anchors) && { anchors: { ...a.anchors, ...b.anchors } }), ...((a.clips || b.clips) && { clips: { ...a.clips, ...b.clips } }) };
}

/** Side of a part or anchor name from its own words: arm_left, left_arm, hand_l -> 'l'. */
const sideOf = (name) => (/(^|_)(left|l)(_|$)/.test(name) ? 'l' : /(^|_)(right|r)(_|$)/.test(name) ? 'r' : null);
/** Humanoid bone for a part or anchor name, or null. Whole words only, so "headlight" is not a head. */
export function guessBone(name) {
  const w = name.toLowerCase().split(/[^a-z0-9]+/), has = (...k) => k.some((x) => w.includes(x)), s = sideOf(name.toLowerCase());
  if (has('upper', 'thigh') && has('leg', 'thigh')) return s && `upper_leg_${s}`;
  if (has('upper') && has('arm')) return s && `upper_arm_${s}`;
  if (has('forearm') || (has('lower') && has('arm'))) return s && `forearm_${s}`;
  if (has('shin', 'calf') || (has('lower') && has('leg'))) return s && `lower_leg_${s}`;
  if (has('hand', 'mitten', 'glove', 'fist')) return s && `hand_${s}`;
  if (has('foot', 'feet', 'shoe', 'boot', 'sneaker')) return s && `foot_${s}`;
  if (has('toe', 'toes')) return s && `toe_${s}`;
  if (has('shoulder', 'clavicle')) return s && `shoulder_${s}`;
  if (has('arm', 'sleeve')) return s && `upper_arm_${s}`;
  if (has('leg', 'thigh')) return s && `upper_leg_${s}`;
  if (has('head', 'skull')) return 'head';
  if (has('neck')) return 'neck';
  if (has('chest', 'torso', 'ribcage')) return 'chest';
  if (has('spine', 'belly', 'abdomen')) return 'spine';
  if (has('hips', 'pelvis')) return 'hips';
  return null;
}
const mirrorName = (n) => n.replace(/(^|_)left(_|$)/, '$1right$2').replace(/_l$/, '_r');
const r5 = (v) => +(+v).toFixed(5);

/**
 * Resolve the declared rig against the built parts.
 * Returns { bones: [{ name, parent, at, parts, from, joint }] (parents first), partBone: { part: bone },
 *           anchors: [{ name, bone, at, rot }], rootMotion, defaultBone, errors, warnings, body? } (body: spec.body, from a kit).
 */
export function makeRig(built, spec = {}) {
  const errors = [], warnings = [], parts = built.parts, byName = new Map(parts.map((p) => [p.name, p]));
  const decl = new Map();
  for (const [name, b0] of Object.entries(spec.bones || {})) {
    if (!/^[a-z][a-z0-9_]*$/.test(name)) { errors.push(`rig: bone name "${name}" must be lower case letters, digits and _`); continue; }
    const b = { ...(b0 || {}) };
    decl.set(name, b);
    if (b.mirror && /_l$/.test(name)) {
      const m = name.replace(/_l$/, '_r');
      if (!decl.has(m) && !spec.bones[m]) decl.set(m, { ...b, mirror: false, at: b.at && [-b.at[0], b.at[1], b.at[2]], part: b.part && mirrorName(b.part), parts: b.parts && b.parts.map(mirrorName), parent: b.parent && b.parent.replace(/_l$/, '_r') });
    } else if (b.mirror) warnings.push(`rig: "mirror" only works on a bone whose name ends in _l (${name})`);
  }
  // Every movable part is a bone on its pivot, unless a declared bone already claims the part.
  const claimed = new Set([...decl.values()].map((b) => b.part).filter(Boolean));
  for (const p of parts) {
    if (!jointOf(p) || claimed.has(p.name)) continue;
    let name = guessBone(p.name);
    if (!name || decl.has(name)) name = p.name.toLowerCase().replace(/[^a-z0-9_]/g, '_');
    if (decl.has(name)) { warnings.push(`rig: part "${p.name}" has a joint but bone "${name}" is already taken; it follows its parent's bone`); continue; }
    decl.set(name, { part: p.name, auto: true });
  }
  decl.set('root', { at: [0, 0, 0], ...(decl.get('root') || {}) });
  // Positions: declared `at`, else the part's joint pivot, else the pivot of the part it rides, else its centre.
  const originOf = (p, seen = new Set()) => { if (seen.has(p)) return null; seen.add(p); const j = jointOf(p); if (j && j.type !== 'slide') return j.pivot; const up = p.rides && byName.get(p.rides); return up ? originOf(up, seen) : null; };
  for (const [name, b] of decl) {
    if (b.part && !byName.has(b.part)) { (b.at ? warnings : errors).push(`rig: bone "${name}" names part "${b.part}", which does not exist`); if (!b.at) { decl.delete(name); continue; } }
    if (!b.at) {
      const p = byName.get(b.part), o = p && originOf(p);
      if (o) b.at = o;
      else if (p) { const c = p.geometry.boundingBox.getCenter(new THREE.Vector3()); b.at = c.toArray(); warnings.push(`rig: bone "${name}" has no "at" and part "${b.part}" has no joint pivot; placed at the part's centre`); }
      else { errors.push(`rig: bone "${name}" needs "at": [x, y, z] or "part"`); decl.delete(name); continue; }
    }
    if (!Array.isArray(b.at) || b.at.length !== 3 || b.at.some((v) => !Number.isFinite(+v))) { errors.push(`rig: bone "${name}" "at" must be [x, y, z]`); decl.delete(name); continue; }
    b.at = b.at.map(r5);
  }
  // Parents: declared, else the humanoid parent (skipping bones the asset leaves out), else for a joint bone the
  // bone of the part it rides, else root.
  const partOwner = new Map();          // part -> bone, from declarations (filled below, needed for joint parents)
  const humanParent = (name) => { let q = CANON.get(name); while (q && !decl.has(q)) q = CANON.get(q); return q || 'root'; };
  for (const [name, b] of decl) {
    if (name === 'root') { b.parent = null; continue; }
    if (b.parent) { if (!decl.has(b.parent)) { errors.push(`rig: bone "${name}" has parent "${b.parent}", which is not a bone`); b.parent = 'root'; } continue; }
    if (CANON.has(name)) { b.parent = humanParent(name); continue; }
    b.parent = null;                    // decided once parts are owned (a joint bone hangs under the bone of what it rides)
  }
  // Which bone each part follows.
  const listed = new Map();
  for (const [name, b] of decl) for (const pn of [].concat(b.parts || [])) {
    if (!byName.has(pn)) { warnings.push(`rig: bone "${name}" lists part "${pn}", which does not exist`); continue; }
    if (listed.has(pn) && listed.get(pn) !== name) errors.push(`rig: part "${pn}" is listed under two bones ("${listed.get(pn)}" and "${name}"); each part follows exactly one bone`);
    listed.set(pn, name);
  }
  const ownBone = new Map([...decl].filter(([, b]) => b.part).map(([n, b]) => [b.part, n]));
  const defaultBone = spec.default && decl.has(spec.default) ? spec.default : 'root';
  if (spec.default && !decl.has(spec.default)) warnings.push(`rig: default bone "${spec.default}" is not a bone; using root`);
  const boneOf = (p, seen = new Set()) => {
    if (partOwner.has(p.name)) return partOwner.get(p.name);
    let b = null;
    if (p.bone) { if (decl.has(p.bone)) b = p.bone; else warnings.push(`rig: part "${p.name}" asks for bone "${p.bone}", which is not a bone`); }
    b ||= listed.get(p.name) || ownBone.get(p.name);
    if (!b) { const up = p.rides && byName.get(p.rides); b = up && !seen.has(up) ? (seen.add(p), boneOf(up, seen)) : defaultBone; }
    partOwner.set(p.name, b); return b;
  };
  for (const p of parts) boneOf(p);
  for (const [name, b] of decl) if (b.parent === null && name !== 'root') {
    const p = b.part && byName.get(b.part), up = p?.rides && byName.get(p.rides);
    b.parent = up ? partOwner.get(up.name) : defaultBone !== name ? defaultBone : 'root';
    if (b.parent === name) b.parent = 'root';
  }
  // No cycles: walk each bone up to root.
  for (const name of decl.keys()) {
    const seen = new Set([name]); let q = decl.get(name).parent;
    while (q) { if (seen.has(q)) { errors.push(`rig: bones ${[...seen].join(' -> ')} -> ${q} form a loop`); decl.get(name).parent = 'root'; break; } seen.add(q); q = decl.get(q)?.parent; }
  }
  // Parents first: humanoid order, then the asset's own bones in the order they hang.
  const bones = [], placed = new Set();
  const place = (name) => { if (placed.has(name)) return; const b = decl.get(name); if (b.parent) place(b.parent); placed.add(name); bones.push(name); };
  [...decl.keys()].sort((a, b) => (ORDER.get(a) ?? 1e3) - (ORDER.get(b) ?? 1e3)).forEach(place);
  const out = bones.map((name) => {
    const b = decl.get(name), p = b.part && byName.get(b.part), j = p && jointOf(p);
    return { name, parent: b.parent, at: b.at, parts: parts.filter((q) => partOwner.get(q.name) === name).map((q) => q.name), ...(b.part && { from: b.part }), ...(j && { joint: { type: j.type, axis: j.axis, range: j.range, part: p.name } }) };
  });
  // Anchors follow the bone named like them, else the bone of the nearest part (the smallest one that contains it).
  const anchors = (built.anchors || []).map((a) => {
    let bone = spec.anchors?.[a.name];
    if (bone && !decl.has(bone)) { warnings.push(`rig: anchor "${a.name}" is given bone "${bone}", which is not a bone`); bone = null; }
    if (!bone) { const g = guessBone(a.name); if (g && decl.has(g)) bone = g; }
    if (!bone) {
      const pt = new THREE.Vector3(...a.at); let best = null;
      for (const p of parts) { const bb = p.geometry.boundingBox, d = bb.distanceToPoint(pt), v = bb.getSize(new THREE.Vector3()), vol = v.x * v.y * v.z; if (!best || d < best.d - 1e-6 || (Math.abs(d - best.d) <= 1e-6 && vol < best.vol)) best = { d, vol, p }; }
      bone = best ? partOwner.get(best.p.name) : 'root';
    }
    return { name: a.name, bone, at: a.at, rot: a.rot };
  });
  const rootMotion = spec.rootMotion || 'in-place';
  if (!['in-place', 'root'].includes(rootMotion)) warnings.push(`rig: rootMotion is "in-place" or "root", not "${rootMotion}"`);
  const result = { bones: out, partBone: Object.fromEntries(partOwner), anchors, rootMotion, defaultBone, errors, warnings, ...(spec.body && { body: spec.body }) };
  // smooth skinning (src/skin.js), opt-in: weights per vertex, checked against the rules; rigid rigs carry nothing new
  if (spec.skinning !== undefined && !['rigid', 'smooth'].includes(spec.skinning)) warnings.push(`rig: skinning is 'rigid' or 'smooth', not "${spec.skinning}"`);
  if (spec.bendPlanes) result.bendPlanes = spec.bendPlanes;
  if (spec.weightRamps && spec.skinning !== 'smooth') throw Error('weightRamps require smooth skinning');
  if (spec.skinning === 'smooth') {
    result.skinning = 'smooth'; result.weights = smoothWeights(built, result, spec);
    if (spec.weightRamps) weightRamps(built, result, spec.weightRamps);
    const cw = checkWeights(built, result, result.weights); errors.push(...cw.errors); result.skinNotes = cw.notes; result.influences = cw.influences;
  }
  return result;
}

/**
 * Rest-pose rules, checked against the mesh: feet on the ground, origin between the feet, facing +Z (the
 * character's left on +X, feet pointing +Z), arms in an A-pose, every bone on or near the parts it moves.
 */
export function checkRig(built, rig) {
  const errors = [...rig.errors], warnings = [...rig.warnings], notes = [...(rig.skinNotes || [])];
  const B = new Map(rig.bones.map((b) => [b.name, b])), byName = new Map(built.parts.map((p) => [p.name, p]));
  const bb = built.bounds, size = bb.getSize(new THREE.Vector3()), tol = Math.max(0.005, size.y * 0.01);
  const box = (names) => names.reduce((acc, n) => (byName.has(n) ? acc.union(byName.get(n).geometry.boundingBox) : acc), new THREE.Box3());
  // ground: the model stands on y = 0, and the feet (if it has any) are what touch it
  if (Math.abs(bb.min.y) > tol) errors.push(`rig: the model's lowest point is y = ${bb.min.y.toFixed(3)}; the rest pose stands on y = 0`);
  else notes.push(`stands on the ground (lowest point y = ${bb.min.y.toFixed(4)})`);
  const feet = ['foot_l', 'foot_r'].filter((n) => B.has(n));
  for (const f of feet) {
    const fb = box([...B.get(f).parts, ...descendants(rig, f).flatMap((d) => B.get(d).parts)]);
    if (fb.isEmpty()) { warnings.push(`rig: ${f} moves no part`); continue; }
    if (Math.abs(fb.min.y) > tol) warnings.push(`rig: ${f}'s parts reach down to y = ${fb.min.y.toFixed(3)}, not the ground`);
    if (B.get(f).at[1] < -tol) errors.push(`rig: ${f} is below the ground`);
    const toeward = (fb.min.z + fb.max.z) / 2 - B.get(f).at[2];
    if (toeward < -0.005) warnings.push(`rig: ${f}'s parts reach back (-Z) from the ankle; the character should face +Z`);
  }
  if (feet.length === 2) {
    const [l, r] = feet.map((f) => B.get(f).at), mid = [(l[0] + r[0]) / 2, (l[2] + r[2]) / 2];
    if (Math.hypot(...mid) > Math.max(0.02, size.x * 0.05)) warnings.push(`rig: the origin is not between the feet (feet centre at x ${mid[0].toFixed(3)}, z ${mid[1].toFixed(3)})`);
    else notes.push('origin between the feet');
  }
  // facing: left is the character's own left, which is +X when it faces +Z
  let sides = 0, wrong = [];
  for (const b of rig.bones) if (/_l$/.test(b.name)) {
    const r = B.get(b.name.replace(/_l$/, '_r')); if (!r) continue; sides++;
    if (!(b.at[0] > r.at[0])) wrong.push(b.name);
  }
  if (wrong.length) errors.push(`rig: ${wrong.join(', ')} ${wrong.length > 1 ? 'are' : 'is'} not on +X of the matching _r bone; left is the character's own left, which is +X when it faces +Z`);
  else if (sides) notes.push(`faces +Z (${sides} left/right pairs with left on +X)`);
  // A-pose: each upper arm hangs down and out, between 20 and 70 degrees from straight down
  for (const s of ['l', 'r']) {
    const ua = B.get(`upper_arm_${s}`), fa = B.get(`forearm_${s}`); if (!ua) continue;
    let d;
    if (fa) d = new THREE.Vector3((s === 'l' ? 1 : -1) * (fa.at[0] - ua.at[0]), fa.at[1] - ua.at[1], 0);   // with an elbow: shoulder to elbow, so a held prop does not count
    else {
      const down = [`upper_arm_${s}`, ...descendants(rig, `upper_arm_${s}`)].flatMap((n) => B.get(n).parts), ab = box(down);
      if (ab.isEmpty()) continue;
      // the far end of the arm: the corner of its box farthest from the shoulder, sideways and down
      const tip = new THREE.Vector3(s === 'l' ? ab.max.x : ab.min.x, ab.min.y, 0); d = tip.sub(new THREE.Vector3(ua.at[0], ua.at[1], 0)); d.x = Math.abs(d.x);
    }
    const ang = (Math.atan2(d.x, -d.y) * 180) / Math.PI;
    if (d.y >= 0 || ang < 20 || ang > 70) warnings.push(`rig: upper_arm_${s} is ${ang.toFixed(0)} degrees from hanging straight down; the rest pose is an A-pose (about 30 to 50)`);
    else notes.push(`upper_arm_${s} in A-pose (${ang.toFixed(0)} degrees out from straight down)`);
  }
  // each bone on or near what it moves
  for (const b of rig.bones) {
    if (!b.parts.length) continue;
    const d = box(b.parts).distanceToPoint(new THREE.Vector3(...b.at));
    if (d > Math.max(size.x, size.y, size.z) * 0.08) warnings.push(`rig: bone ${b.name} is ${d.toFixed(3)} m from the parts it moves (${b.parts.join(', ')})`);
  }
  return { errors, warnings, notes };
}

export function descendants(rig, name) {
  const out = []; const walk = (n) => { for (const b of rig.bones) if (b.parent === n) { out.push(b.name); walk(b.name); } }; walk(name); return out;
}

/**
 * Read a written GLB back and check its skins: joints, inverse bind matrices that put every joint's rest pose back
 * to identity (so the rest pose matches the mesh), JOINTS_0 / WEIGHTS_0 on every skinned primitive, weights that
 * sum to 1, one bone per vertex (rigid), no joint index out of range, and a joint tree without loops.
 */
export async function validateSkinnedGLB(file) {
  const { NodeIO } = await import('@gltf-transform/core');
  const { ALL_EXTENSIONS } = await import('@gltf-transform/extensions');
  const doc = await new NodeIO().registerExtensions(ALL_EXTENSIONS).read(file), root = doc.getRoot();
  const problems = [], skins = root.listSkins();
  let vertices = 0, rigid = 0, prims = 0, maxInfluences = 0;
  if (!skins.length) problems.push('no skin');
  for (const skin of skins) {
    const joints = skin.listJoints(), ibm = skin.getInverseBindMatrices();
    if (!ibm || ibm.getCount() !== joints.length) problems.push(`skin ${skin.getName()}: ${ibm ? ibm.getCount() : 0} inverse bind matrices for ${joints.length} joints`);
    const M = new THREE.Matrix4(), I = new THREE.Matrix4(), e = [];
    joints.forEach((j, i) => {
      if (!ibm) return;
      I.fromArray(ibm.getElement(i, e)); M.fromArray(j.getWorldMatrix()).multiply(I);
      const id = new THREE.Matrix4().identity().elements, off = Math.max(...M.elements.map((v, k) => Math.abs(v - id[k])));
      if (off > 1e-4) problems.push(`joint ${j.getName()}: rest pose does not match the mesh (world x inverse bind is off identity by ${off.toExponential(2)})`);
      const seen = new Set(); for (let q = j; q; q = q.getParentNode()) { if (seen.has(q)) { problems.push(`joint ${j.getName()}: its parents form a loop`); break; } seen.add(q); }
    });
    const names = joints.map((j) => j.getName()); if (new Set(names).size !== names.length) problems.push('two joints share a name; clips would bind to the first');
  }
  for (const node of root.listNodes()) {
    const skin = node.getSkin(), mesh = node.getMesh(); if (!skin || !mesh) continue;
    const n = skin.listJoints().length;
    for (const p of mesh.listPrimitives()) {
      prims++;
      const J = p.getAttribute('JOINTS_0'), W = p.getAttribute('WEIGHTS_0'), count = p.getAttribute('POSITION').getCount();
      if (!J || !W) { problems.push(`${node.getName()}: skinned mesh without JOINTS_0 / WEIGHTS_0`); continue; }
      if (J.getCount() !== count || W.getCount() !== count) problems.push(`${node.getName()}: JOINTS_0 / WEIGHTS_0 count differs from POSITION`);
      const j = [], w = [];
      for (let i = 0; i < count; i++) {
        J.getElement(i, j); W.getElement(i, w); vertices++;
        const sum = w[0] + w[1] + w[2] + w[3];
        if (Math.abs(sum - 1) > 1e-4) { problems.push(`${node.getName()} vertex ${i}: weights sum to ${sum}`); break; }
        if (j.some((x, k) => w[k] > 0 && x >= n)) { problems.push(`${node.getName()} vertex ${i}: joint index out of range`); break; }
        const inf = w.filter((x) => x > 0).length; maxInfluences = Math.max(maxInfluences, inf); if (inf === 1) rigid++;
      }
    }
  }
  // Clips: every channel moves a joint of the skin, its times go forward, and a looping clip ends where it starts.
  const jointSet = new Set(skins.flatMap((s) => s.listJoints()));
  for (const a of root.listAnimations()) {
    if (!a.getExtras()?.kilnClip) continue;
    for (const ch of a.listChannels()) {
      const node = ch.getTargetNode(), s = ch.getSampler(), times = s.getInput().getArray(), vals = s.getOutput(), n = vals.getCount();
      if (!jointSet.has(node)) problems.push(`clip ${a.getName()}: a channel moves "${node?.getName()}", which is not a joint of the skin`);
      for (let i = 1; i < times.length; i++) if (!(times[i] > times[i - 1])) { problems.push(`clip ${a.getName()}: times do not go forward`); break; }
      if (a.getExtras().kilnClip.loop) {
        const f = vals.getElement(0, []), l = vals.getElement(n - 1, []), dot = f.length === 4 ? Math.abs(f.reduce((s2, x, k) => s2 + x * l[k], 0)) : null;
        const off = dot !== null ? 1 - dot : Math.max(...f.map((x, k) => Math.abs(x - l[k])));
        if (off > 1e-5) problems.push(`clip ${a.getName()}: ${node.getName()}.${ch.getTargetPath()} does not end where it starts, so the loop jumps`);
      }
    }
  }
  return {
    skins: skins.map((s) => ({ name: s.getName(), joints: s.listJoints().map((j) => j.getName()), skeleton: s.getSkeleton()?.getName() || null })),
    skinnedPrimitives: prims, vertices, oneBonePerVertex: vertices > 0 && rigid === vertices, maxInfluences, animations: root.listAnimations().map((a) => a.getName()), problems,
  };
}

/** The contract's rig block. */
export function rigContract(rig, validation, files, clips = []) {
  const B = new Map(rig.bones.map((b) => [b.name, b]));
  return {
    convention: RIG_CONVENTION, skinning: rig.skinning || 'rigid', restPose: REST_POSE, model: files.model,
    ...(rig.skinning === 'smooth' && { skinWeights: { method: 'distance to bone segments (src/skin.js)', maxInfluences: SKIN.maxInfluences, influences: rig.influences, parts: Object.fromEntries([...rig.weights].map(([p, w]) => [p, typeof w.mode === 'object' ? w.mode : String(w.mode)])) } }),
    bones: rig.bones.map((b) => {
      const p = b.parent ? B.get(b.parent).at : [0, 0, 0];
      return { name: b.name, parent: b.parent, rest: { translation: b.at.map((v, i) => r5(v - p[i])), rotation: [0, 0, 0, 1], scale: [1, 1, 1] }, at: b.at, parts: b.parts, ...(b.from && { from: b.from }), ...(b.joint && { joint: b.joint }) };
    }),
    hierarchy: tree(rig),
    clips: clipContract(clips),
    anchors: rig.anchors.map((a) => ({ name: a.name, node: 'anchor_' + a.name, bone: a.bone, at: a.at })),
    ...(rig.body && { body: rig.body }),             // a body kit's named points, bend axes and lengths (parts.humanoid)
    rootMotion: rig.rootMotion === 'root'
      ? { policy: 'root', bone: 'root', note: 'clips may move the root bone; the game should copy its motion to the model and zero it' }
      : { policy: 'in-place', bone: 'root', note: 'clips never move the root bone; the game moves the whole model' },
    validation,
  };
}
/** Indented bone tree, one line per bone, for reports and the contract. */
export function tree(rig) {
  const lines = [], walk = (n, d) => { const b = rig.bones.find((x) => x.name === n); lines.push(`${'  '.repeat(d)}${n}${b.parts.length ? '  [' + b.parts.join(', ') + ']' : ''}`); for (const c of rig.bones) if (c.parent === n) walk(c.name, d + 1); };
  walk('root', 0); return lines;
}
