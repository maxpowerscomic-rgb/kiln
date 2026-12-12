/**
 * Borrowed clips (stage 4c): clips of another humanoid skeleton retargeted onto a body kit rig (parts.humanoid), read
 * at build time. Nothing from the source is copied into the repository; the retargeted clips exist only in the build
 * output. First source: the KayKit Adventurers pack (CC0, third_party/manifest.json), read from the owner's local copy
 * (KILN_KAYKIT_DIR, else ~/KayKit-Character-Pack-Adventures-1.0).
 *
 * How a clip is carried over:
 *   1. Bone mapping: each source bone that has a kit bone (MAP) drives it; kit bones the source lacks (neck, shoulders)
 *      follow their parent.
 *   2. Rest-pose correction, per bone: the source's turn away from its own rest pose, D(t) = W(t) * W(rest)^-1 (world),
 *      is applied to a kit bone that is first turned from the kit's rest direction onto the source's rest direction
 *      (the bone toward its child): world = D(t) * C. So "the arm is horizontal" means the same on both, whatever
 *      each rest pose is (KayKit rests in a T-pose, the kit in an A-pose).
 *   3. Limb-length scaling: the hips' travel is scaled by the ratio of hip heights.
 *   4. Foot planting (the 4b solver): a foot is planted where it is low and still on the kit's proportions; while
 *      planted it stays where it landed (moving back at the clip's ground speed for an in-place walk), flat, and the legs
 *      are solved again by two-bone IK; the hips come down if a target is out of reach. Edges blend over a few frames.
 *   5. Arms keep their turns, less one fixed turn toward the body when the source's arms hang wider at ease than the kit's
 *      (KayKit's bulky characters hold them about 50 degrees out; measured on its Idle); then a hand or forearm that sinks into the torso or thighs is turned out from the body until
 *      it clears (the clipping check's capsules are the guide).
 * The result is an ordinary Kiln clip (one key per frame) with contacts, rootMotion, events and kind.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as THREE from 'three';
import { HUMANOID } from './rig.js';
import { internals } from './clipgen.js';

const { setup, fk, legIK, hipsCeiling, bake, smoothLoop, qE, smooth } = internals;
export const KAYKIT_DEFAULT = path.join(os.homedir(), 'KayKit-Character-Pack-Adventures-1.0');
export const kaykitDir = () => process.env.KILN_KAYKIT_DIR || KAYKIT_DEFAULT;
export const kaykitFile = (dir = kaykitDir(), character = 'Knight') => path.join(dir, 'addons', 'kaykit_character_pack_adventures', 'Characters', 'gltf', character + '.glb');
/** Which KayKit clip stands for each kind (the closest one in the pack). */
export const KAYKIT_CLIPS = { idle: 'Idle', walk: 'Walking_A', run: 'Running_A', jump: 'Jump_Full_Short', hit: 'Hit_A', death: 'Death_A', attack: '1H_Melee_Attack_Chop', interact: 'Interact' };
const LOOPS = new Set(['idle', 'walk', 'run']);
const KIND = { interact: 'wave' };
/** Source bone -> kit bone, and the source bone toward which each one points (its "child"). */
export const KAYKIT_MAP = {
  hips: ['hips', 'spine'], spine: ['spine', 'chest'], chest: ['chest', 'head'], head: ['head', null],
  ...Object.fromEntries(['l', 'r'].flatMap((s) => [
    [`upperarm.${s}`, [`upper_arm_${s}`, `lowerarm.${s}`]], [`lowerarm.${s}`, [`forearm_${s}`, `wrist.${s}`]], [`wrist.${s}`, [`hand_${s}`, `hand.${s}`]],
    [`upperleg.${s}`, [`upper_leg_${s}`, `lowerleg.${s}`]], [`lowerleg.${s}`, [`lower_leg_${s}`, `foot.${s}`]], [`foot.${s}`, [`foot_${s}`, `toes.${s}`]], [`toes.${s}`, [`toe_${s}`, null]],
  ])),
};
/** The kit bone toward which each kit bone points (or a named point of rig.body.joints). */
const KIT_CHILD = { hips: 'spine', spine: 'chest', chest: 'neck', head: '@head_top', ...Object.fromEntries(['l', 'r'].flatMap((s) => [[`upper_arm_${s}`, `forearm_${s}`], [`forearm_${s}`, `hand_${s}`], [`hand_${s}`, `@hand_tip_${s}`], [`upper_leg_${s}`, `lower_leg_${s}`], [`lower_leg_${s}`, `foot_${s}`], [`foot_${s}`, `toe_${s}`], [`toe_${s}`, `@toe_tip_${s}`]])) };

/** A source skeleton with clips: a glTF file read into a THREE node tree that can be posed by its animations. */
export async function loadSource(file) {
  const { NodeIO } = await import('@gltf-transform/core');
  const { ALL_EXTENSIONS } = await import('@gltf-transform/extensions');
  const doc = await new NodeIO().registerExtensions(ALL_EXTENSIONS).read(file), root = doc.getRoot();
  return sourceFromNodes(root.listNodes().map((n) => ({ ref: n, name: n.getName(), parent: n.getParentNode(), t: n.getTranslation(), r: n.getRotation(), s: n.getScale() })),
    Object.fromEntries(root.listAnimations().map((a) => [a.getName(), a.listChannels().map((ch) => { const sm = ch.getSampler(); return { node: ch.getTargetNode(), path: ch.getTargetPath(), times: sm.getInput().getArray(), values: sm.getOutput().getArray(), interp: sm.getInterpolation() }; })])));
}
/**
 * The same from plain data (tests build their own): nodes [{ ref, name, parent (ref or null), t, r, s }],
 * clips { name: [{ node (ref), path: 'rotation'|'translation', times, values, interp }] }.
 */
export function sourceFromNodes(nodes, clips) {
  const objs = new Map(), scene = new THREE.Object3D();
  for (const n of nodes) { const o = new THREE.Object3D(); o.name = n.name; o.position.fromArray(n.t); o.quaternion.fromArray(n.r); o.scale.fromArray(n.s || [1, 1, 1]); objs.set(n.ref, o); }
  for (const n of nodes) (n.parent && objs.has(n.parent) ? objs.get(n.parent) : scene).add(objs.get(n.ref));
  const rest = new Map([...objs.values()].map((o) => [o, { p: o.position.clone(), q: o.quaternion.clone(), s: o.scale.clone() }]));
  const byName = new Map([...objs.values()].map((o) => [o.name, o]));
  const chans = Object.fromEntries(Object.entries(clips).map(([name, list]) => [name, list.map((c) => ({ ...c, o: objs.get(c.node), n: c.path === 'rotation' ? 4 : 3 })).filter((c) => c.o && (c.path === 'rotation' || c.path === 'translation'))]));
  const duration = (name) => Math.max(0, ...chans[name].map((c) => c.times[c.times.length - 1]));
  /** Pose the tree at time t of a clip (null: rest). */
  const pose = (name, t) => {
    for (const [o, r] of rest) { o.position.copy(r.p); o.quaternion.copy(r.q); o.scale.copy(r.s); }
    for (const c of name ? chans[name] : []) {
      const T = c.times, n = c.n, cubic = c.interp === 'CUBICSPLINE', at = (i) => Array.from(c.values.slice((cubic ? i * 3 + 1 : i) * n, (cubic ? i * 3 + 1 : i) * n + n));
      let v; if (t <= T[0]) v = at(0); else if (t >= T[T.length - 1]) v = at(T.length - 1);
      else { let i = 1; while (T[i] < t) i++; const u = c.interp === 'STEP' ? 0 : (t - T[i - 1]) / (T[i] - T[i - 1]), a = at(i - 1), b = at(i); v = n === 4 ? new THREE.Quaternion().fromArray(a).slerp(new THREE.Quaternion().fromArray(b), u).toArray() : a.map((x, k) => x + (b[k] - x) * u); }
      if (n === 4) c.o.quaternion.fromArray(v); else c.o.position.fromArray(v);
    }
    scene.updateMatrixWorld(true);
  };
  return { byName, pose, duration, clipNames: Object.keys(chans), has: (n) => n in chans };
}

/**
 * Retarget one source clip onto a kit rig ({ bones, body }, a makeRig() rig or the kit's declaration).
 * opts: { map (KAYKIT_MAP), loop, kind, fps (30), name }. Returns { clip, report }.
 */
export function retargetClip(src, clipName, rig, opts = {}) {
  if (!src.has(clipName)) throw new Error(`retarget: the source has no clip "${clipName}"`);
  const g = setup(rig), map = opts.map || KAYKIT_MAP, fps = opts.fps || 30, loop = !!opts.loop, kind = opts.kind || 'idle';
  const missing = Object.keys(map).filter((s) => !src.byName.has(s)); if (missing.length) throw new Error(`retarget: the source has no bone ${missing.join(', ')}`);
  const W = (s) => src.byName.get(s), wq = (o) => o.getWorldQuaternion(new THREE.Quaternion()), wp = (o) => o.getWorldPosition(new THREE.Vector3());
  // rest: the source's world rotations, and each bone's correction onto the source's rest direction
  src.pose(null, 0);
  const restQ = {}, C = {}, kitDir = (b) => { const c = KIT_CHILD[b], to = c[0] === '@' ? new THREE.Vector3(...g.body.joints[c.slice(1)]) : g.B(c); return to.sub(g.B(b)).normalize(); };
  for (const [s, [b, child]] of Object.entries(map)) {
    restQ[s] = wq(W(s));
    const sd = child && src.byName.has(child) ? wp(W(child)).sub(wp(W(s))) : new THREE.Vector3(0, 1, 0).applyQuaternion(restQ[s]);
    C[b] = new THREE.Quaternion().setFromUnitVectors(kitDir(b), sd.normalize());
  }
  const lowest = Math.min(...['l', 'r'].map((s) => (src.byName.has(`toes.${s}`) ? wp(W(`toes.${s}`)).y : wp(W(`foot.${s}`)).y)));
  const srcHips = wp(W('hips')), scale = g.B('hips').y / Math.max(1e-6, srcHips.y - lowest);
  const D = +src.duration(clipName).toFixed(4), n = Math.max(1, Math.round(D * fps)), T = Array.from({ length: n + 1 }, (_, i) => (D * i) / n);
  const parentOf = new Map(HUMANOID);
  // 1-3: rotations and hips travel, frame by frame
  const frames = T.map((t) => {
    src.pose(clipName, t);
    const world = new Map();
    for (const [s, [b]] of Object.entries(map)) world.set(b, wq(W(s)).multiply(restQ[s].clone().invert()).multiply(C[b]));
    // proportions: a source whose arms hang far out from a bulky body has them brought in by a fixed turn of the whole arm
    if (opts.armDrop && world.has('chest')) for (const s of ['l', 'r']) { const ch = world.get('chest'), q = ch.clone().multiply(qE(0, 0, (s === 'l' ? -1 : 1) * opts.armDrop)).multiply(ch.clone().invert()); for (const b of [`upper_arm_${s}`, `forearm_${s}`, `hand_${s}`]) if (world.has(b)) world.set(b, q.clone().multiply(world.get(b))); }
    const local = new Map(), wOf = (b) => { if (b === 'root' || !b) return new THREE.Quaternion(); if (world.has(b)) return world.get(b); const q = wOf(parentOf.get(b)); world.set(b, q); return q; };
    for (const [b] of HUMANOID) if (b !== 'root' && g.bones[b]) local.set(b, wOf(parentOf.get(b)).clone().invert().multiply(wOf(b)));
    const hips = wp(W('hips')).sub(srcHips).multiplyScalar(scale);
    return { t, local, hips };
  });
  // 4: contacts on the kit's proportions: a foot whose ankle and ball are near their rest heights and that moves slowly
  const FK = frames.map((f) => fk(g.skel, f.local, f.hips)), L = g.legLen;
  const contacts = {}, plan = { l: [], r: [] };
  let vel = new THREE.Vector3(), velN = 0;
  for (const s of ['l', 'r']) {
    const ank = FK.map((W2) => W2.get(`foot_${s}`).pos), ball = FK.map((W2) => W2.get(`toe_${s}`).pos), base = Math.min(...ank.map((p) => p.y));
    const low = ank.map((p, i) => p.y < base + 0.06 * L && ball[i].y < g.leg[s].ball.y + 0.08 * L);
    const iv = []; let a = null;
    low.forEach((v, i) => { if (v && a === null) a = i; if ((!v || i === n) && a !== null) { const b = v ? i : i - 1; if (b - a >= 1) iv.push([a, b]); a = null; } });
    for (const [a0, b0] of iv) for (let i = a0 + 1; i <= b0; i++) { vel.add(ank[i].clone().sub(ank[i - 1]).multiplyScalar(fps)); velN++; }
    contacts[`foot_${s}`] = iv; plan[s] = { ank, iv };
  }
  if (velN) vel.divideScalar(velN); vel.y = 0;
  if (vel.length() < 0.05) vel.set(0, 0, 0);
  // targets: planted feet on the ground and moving with the ground; blended in and out over three frames
  const targets = { l: [], r: [] }, footRots = { l: [], r: [] }, plantW = { l: [], r: [] };
  for (const s of ['l', 'r']) {
    const { ank, iv } = plan[s];
    frames.forEach((f, i) => { targets[s][i] = ank[i].clone(); footRots[s][i] = FK[i].get(`foot_${s}`).rot.clone(); plantW[s][i] = 0; });
    for (const [a, b] of iv) {
      const p0 = ank[a].clone().setY(g.leg[s].ankle.y);
      for (let i = Math.max(0, a - 3); i <= Math.min(n, b + 3); i++) {
        const w = i < a ? smooth((i - (a - 4)) / 4) : i > b ? smooth(((b + 4) - i) / 4) : 1;
        const target = p0.clone().add(vel.clone().multiplyScalar(T[i] - T[a]));
        if (w > plantW[s][i]) { plantW[s][i] = w; targets[s][i] = ank[i].clone().lerp(target, w); footRots[s][i] = FK[i].get(`foot_${s}`).rot.clone().slerp(new THREE.Quaternion(), w); }
      }
    }
  }
  // hips: lowered where a target is out of reach, smoothly
  const ceil = frames.map((f, i) => hipsCeiling(g, f.local, new THREE.Vector3(f.hips.x, 0, f.hips.z), { l: targets.l[i], r: targets.r[i] }));
  let ys = frames.map((f, i) => Math.min(f.hips.y, ceil[i] - 1e-4));
  for (let it = 0; it < 12; it++) {
    const sm = loop ? smoothLoop(ys, 1) : ys.map((y, i) => (i === 0 || i === n ? y : (ys[i - 1] + 2 * y + ys[i + 1]) / 4));
    ys = sm.map((y, i) => Math.min(frames[i].hips.y, y, ceil[i] - 1e-4));
  }
  // feet never under the ground: a swinging foot whose sole or toe would dip below y = 0 is lifted (capsules of the kit)
  const footLow = (W2, s) => Math.min(...[`foot_${s === 'l' ? 'left' : 'right'}`, `toe_${s === 'l' ? 'left' : 'right'}`].map((part) => { const sg = (g.body.segments || []).find((x) => x.part === part); if (!sg) return Infinity; const b = W2.get(sg.bone); return Math.min(...[[sg.from, sg.r[0]], [sg.to, sg.r[1]]].map(([p, r]) => new THREE.Vector3(...p).sub(g.B(sg.bone)).applyQuaternion(b.rot).add(b.pos).y - r)); }));
  const restLow = { l: footLow(fk(g.skel, new Map(), new THREE.Vector3()), 'l'), r: footLow(fk(g.skel, new Map(), new THREE.Vector3()), 'r') };
  // first pass: how far each swinging foot must be lifted; then that lift, spread and smoothed over time, so it never pops
  const need = { l: [], r: [] }, toes = { l: [], r: [] };
  frames.forEach((f, i) => {
    f.hips.y = ys[i];
    for (const s of ['l', 'r']) {
      toes[s][i] = FK[i].get(`toe_${s}`).rot.clone().slerp(new THREE.Quaternion(), plantW[s][i]);
      const tgt = targets[s][i].clone(); let lift = 0;
      for (let k = 0; k < 4; k++) { legIK(g, f.local, f.hips, s, tgt, footRots[s][i], toes[s][i]); const dip = restLow[s] - footLow(fk(g.skel, f.local, f.hips), s); if (dip <= 1e-4) break; tgt.y += dip; lift += dip; }
      need[s][i] = lift;
    }
  });
  for (const s of ['l', 'r']) {
    let a = need[s].map((_, i) => Math.max(...need[s].slice(Math.max(0, i - 2), i + 3)));
    for (let it = 0; it < 3; it++) a = a.map((v, i) => (v * 2 + (a[i - 1] ?? v) + (a[i + 1] ?? v)) / 4);
    a = a.map((v, i) => Math.max(v * (1 - plantW[s][i]), need[s][i]));   // a planted foot stays on the ground
    frames.forEach((f, i) => legIK(g, f.local, f.hips, s, targets[s][i].clone().setY(targets[s][i].y + a[i]), footRots[s][i], toes[s][i]));
  }
  // 5: hands out of the body
  let pushed = 0;
  const segs = new Map((g.body.segments || []).map((sg) => [sg.part, sg]));
  const cap = (W2, part) => { const sg = segs.get(part); if (!sg) return null; const b = W2.get(sg.bone), tr = (p) => new THREE.Vector3(...p).sub(g.B(sg.bone)).applyQuaternion(b.rot).add(b.pos); return { p: tr(sg.from), q: tr(sg.to), r: sg.r }; };
  const segDist = (A, B) => { let best = Infinity; for (let i = 0; i <= 8; i++) for (let j = 0; j <= 8; j++) { const a = A.p.clone().lerp(A.q, i / 8), b = B.p.clone().lerp(B.q, j / 8), ra = A.r[0] + (A.r[1] - A.r[0]) * i / 8, rb = B.r[0] + (B.r[1] - B.r[0]) * j / 8; best = Math.min(best, a.distanceTo(b) - ra - rb); } return best; };
  const sink = (W2, s) => Math.min(...[`forearm_${s === 'l' ? 'left' : 'right'}`, `hand_${s === 'l' ? 'left' : 'right'}`].flatMap((a) => ['pelvis', 'abdomen', 'chest', 'thigh_left', 'thigh_right'].map((b) => { const A = cap(W2, a), B2 = cap(W2, b); return A && B2 ? segDist(A, B2) : Infinity; })));
  if (segs.size) frames.forEach((f) => {
    for (const s of ['l', 'r']) {
      for (let k = 0; k < 12; k++) {
        const W2 = fk(g.skel, f.local, f.hips); if (sink(W2, s) > -0.15 * (segs.get(`hand_${s === 'l' ? 'left' : 'right'}`)?.r[1] || 0.02)) break;
        f.local.set(`upper_arm_${s}`, qE(0, 0, (s === 'l' ? 1 : -1) * 3).multiply(f.local.get(`upper_arm_${s}`))); pushed++;
      }
    }
  });
  const tracks = bake(frames, D, loop, fps);
  const ivT = Object.fromEntries(Object.entries(contacts).map(([k, iv]) => [k, iv.map(([a, b]) => [+T[a].toFixed(4), +T[b].toFixed(4)])]));
  const events = {};
  for (const s of ['l', 'r']) if (ivT[`foot_${s}`].length && LOOPS.has(kind)) events[`footstep_${s}`] = ivT[`foot_${s}`].map(([a]) => a);
  if (kind === 'jump') { const all = [...ivT.foot_l, ...ivT.foot_r].map(([a]) => a).filter((a) => a > 0.05).sort((x, y) => x - y); if (all.length) events.land = [all[0]]; }
  if (kind === 'attack' || kind === 'hit') { let best = 0, at = 0; FK.forEach((W2, i) => { if (!i) return; const v = W2.get('hand_r').pos.distanceTo(FK[i - 1].get('hand_r').pos); if (v > best) { best = v; at = T[i]; } }); events.hit = [+at.toFixed(4)]; }
  const speed = +vel.length().toFixed(4);
  const clip = {
    duration: D, loop, fps, kind, tracks, contacts: ivT, ...(Object.keys(events).length && { events }),
    rootMotion: speed ? { mode: 'extracted', velocity: vel.clone().multiplyScalar(-1).toArray().map((x) => +x.toFixed(4)), speed, perCycle: +(speed * D).toFixed(4), note: 'measured from the planted feet of the in-place source clip' } : 'in-place',
  };
  return { clip, report: { source: clipName, frames: n + 1, hipsScale: +scale.toFixed(4), speed, contacts: ivT, armPushes: pushed } };
}

/**
 * The borrowed set for a kit rig: { clips: { kk_walk: {...}, ... }, warnings, used: { kind: source clip } }.
 * spec: { from: 'kaykit', only: [kinds], dir }. A missing pack is a warning, not an error: the build carries on.
 */
export async function borrowClips(rig, spec = {}) {
  const from = spec.from || 'kaykit', warnings = [], clips = {}, used = {};
  if (from !== 'kaykit') return { clips, used, warnings: [`borrow: unknown source "${from}" (only "kaykit")`] };
  const file = kaykitFile(spec.dir || kaykitDir());
  if (!fs.existsSync(file)) return { clips, used, warnings: [`borrow: the KayKit pack is not at ${path.dirname(path.dirname(path.dirname(path.dirname(path.dirname(file)))))} (set KILN_KAYKIT_DIR); no borrowed clips in this build`] };
  if (!rig?.body?.axes) return { clips, used, warnings: ['borrow: borrowed clips need a body kit rig (parts.humanoid)'] };
  const src = await loadSource(file);
  // how far out the source's arms hang when it stands at ease, against the kit's relaxed 10 to 12 degrees
  let armDrop = 0;
  if (spec.armDrop !== undefined) armDrop = +spec.armDrop;
  else if (src.has(KAYKIT_CLIPS.idle)) {
    const g = setup(rig), { clip } = retargetClip(src, KAYKIT_CLIPS.idle, rig, { kind: 'idle', fps: 10 }), local = new Map();
    for (const [b, keys] of Object.entries(clip.tracks)) if (!b.includes('.')) { const v = keys[0][1]; local.set(b, qE(v.x, v.y, v.z)); }
    const W2 = fk(g.skel, local, new THREE.Vector3()), d = W2.get('forearm_l').pos.clone().sub(W2.get('upper_arm_l').pos);
    armDrop = Math.max(0, (Math.atan2(d.x, -d.y) * 180) / Math.PI - 12);
  }
  for (const kind of spec.only || Object.keys(KAYKIT_CLIPS)) {
    const name = KAYKIT_CLIPS[kind]; if (!name) { warnings.push(`borrow: no KayKit clip chosen for "${kind}"`); continue; }
    try { const { clip, report } = retargetClip(src, name, rig, { loop: LOOPS.has(kind), kind: KIND[kind] || kind, armDrop }); clips['kk_' + kind] = clip; used[kind] = { clip: name, armDrop: +armDrop.toFixed(1), ...report }; }
    catch (e) { warnings.push(`borrow: ${kind} (${name}): ${e.message}`); }
  }
  return { clips, used, warnings };
}
