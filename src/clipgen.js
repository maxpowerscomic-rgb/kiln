/**
 * Procedural clips for the body kit (parts.humanoid): idle, walk, run, jump, hit, death, attack, wave. Each is driven
 * by the kit's own numbers (bone positions, bend axes, lengths), so it fits any proportions the kit produces, and is
 * baked to keys in Kiln's clip format (src/clips.js): one key per frame per bone, Euler degrees, linear. Nothing new
 * is needed to export or play them; the extra fields (contacts, rootMotion, events, kind) are additive.
 *
 * Legs are solved by two-bone IK with foot planting: foot targets are planned in the character's space (a planted
 * foot moves back at exactly the clip's root speed, so with the root motion applied it stands still), the hips move
 * over them, and thigh and shin turns are solved from hip, knee and ankle with the knee pointing forward (the bend axis
 * of the kit). A planted foot is flat; at lift-off it rolls heel to toe about the ball of the foot (the toe bone stays
 * flat on the ground). A target out of reach lowers the hips instead of stretching the leg.
 *
 *   humanoidClips({ bones, body }, { only: ['walk', 'idle'], walkSpeed: 1.1 }) -> { walk: {...}, idle: {...} }
 */
import * as THREE from 'three';
import { HUMANOID } from './rig.js';
import { sampleTrack } from './clips.js';

const D2R = Math.PI / 180, FPS = 30, REACH = 0.985;            // a leg never straightens past 98.5% of its length
const V = (a) => new THREE.Vector3(...a);
const qAxis = (axis, deg) => new THREE.Quaternion().setFromAxisAngle(V(axis).normalize(), deg * D2R);
const qE = (x = 0, y = 0, z = 0) => new THREE.Quaternion().setFromEuler(new THREE.Euler(x * D2R, y * D2R, z * D2R, 'XYZ'));
const smooth = (u) => u * u * (3 - 2 * u);
/** keys [[t, value, ease]] -> value at t (numbers), with the eases of src/clips.js. */
const curve = (keys, t, ease = 'easeInOut') => sampleTrack(keys.map(([kt, v, e]) => ({ t: kt, v: [].concat(v), ease: e || ease })), t);
const c1 = (keys, t, ease) => curve(keys, t, ease)[0];
export const CLIP_NAMES = ['idle', 'walk', 'run', 'jump', 'hit', 'death', 'attack', 'wave'];

/** The kit's skeleton: bones in parent order with rest offsets. */
function skeleton(bones) {
  const at = (n) => V(Array.isArray(bones[n]) ? bones[n] : bones[n].at);
  return HUMANOID.filter(([n]) => bones[n]).map(([name, parent]) => ({ name, parent, at: at(name), off: parent ? at(name).sub(at(parent)) : at(name) }));
}
/** Forward kinematics: local turns (Map bone -> Quaternion) and a hips move -> Map bone -> { pos, rot } in the asset's space. */
function fk(skel, local, hipsMove) {
  const out = new Map();
  for (const b of skel) {
    const lq = local.get(b.name) || new THREE.Quaternion();
    if (!b.parent) { out.set(b.name, { pos: b.at.clone(), rot: lq.clone() }); continue; }
    const p = out.get(b.parent), off = b.off.clone(); if (b.name === 'hips') off.add(hipsMove);
    out.set(b.name, { pos: p.pos.clone().add(off.applyQuaternion(p.rot)), rot: p.rot.clone().multiply(lq) });
  }
  return out;
}
const basisQ = (x, d) => { const X = x.clone().sub(d.clone().multiplyScalar(x.dot(d))).normalize(); return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(X, d, X.clone().cross(d))); };

/** Everything a generator needs, from the kit's rig declaration. */
function setup(rig) {
  const bones = Array.isArray(rig.bones) ? Object.fromEntries(rig.bones.map((b) => [b.name, b.at])) : Object.fromEntries(Object.entries(rig.bones).map(([n, b]) => [n, Array.isArray(b) ? b : b.at]));   // a makeRig() rig or a declaration
  const body = rig.body, skel = skeleton(bones), B = (n) => V(bones[n]);
  const leg = {};
  for (const s of ['l', 'r']) {
    const hip = B(`upper_leg_${s}`), knee = B(`lower_leg_${s}`), ankle = B(`foot_${s}`), ball = B(`toe_${s}`);
    const l1 = knee.distanceTo(hip), l2 = ankle.distanceTo(knee), T0 = knee.clone().sub(hip).normalize(), S0 = ankle.clone().sub(knee).normalize(), X0 = V(body.axes[`knee_${s}`]);
    leg[s] = { hip, knee, ankle, ball, l1, l2, restThigh: basisQ(X0, T0), restShin: basisQ(X0, S0) };
  }
  const L = body.lengths, legLen = leg.l.l1 + leg.l.l2;
  return { bones, body, skel, B, leg, L, legLen, armAngle: L.arm_angle || 40, armDown: Math.max(0, (L.arm_angle || 40) - 10) };
}

/**
 * Solve one leg into `local` (upper_leg, lower_leg, foot, toe): the ankle goes to `ankle` (clamped to reach), the
 * foot turns to footRot and the toe to toeRot (both in the asset's space). The knee points along the pelvis' forward.
 */
function legIK(g, local, hipsMove, s, ankle, footRot, toeRot, pole = null) {
  const W = fk(g.skel, local, hipsMove), hips = W.get('hips'), lg = g.leg[s];
  const H = hips.pos.clone().add(lg.hip.clone().sub(g.B('hips')).applyQuaternion(hips.rot));
  const d = ankle.clone().sub(H), want = d.length(), dist = Math.min(Math.max(want, Math.abs(lg.l1 - lg.l2) + 0.02 * g.legLen), (lg.l1 + lg.l2) * REACH), dn = d.clone().normalize();
  let p = pole ? pole.clone() : new THREE.Vector3(0, 0, 1).applyQuaternion(hips.rot); p.sub(dn.clone().multiplyScalar(p.dot(dn)));
  if (p.lengthSq() < 1e-8) p = new THREE.Vector3(0, 0, 1); p.normalize();
  const a = Math.acos(Math.min(1, Math.max(-1, (lg.l1 ** 2 + dist ** 2 - lg.l2 ** 2) / (2 * lg.l1 * dist))));
  const K = H.clone().add(dn.clone().multiplyScalar(lg.l1 * Math.cos(a))).add(p.clone().multiplyScalar(lg.l1 * Math.sin(a))), A = H.clone().add(dn.clone().multiplyScalar(dist));
  const X = p.clone().cross(dn).normalize(), T = K.clone().sub(H).normalize(), S = A.clone().sub(K).normalize();
  const q1 = basisQ(X, T).multiply(lg.restThigh.clone().invert()), q2 = basisQ(X, S).multiply(lg.restShin.clone().invert());
  local.set(`upper_leg_${s}`, hips.rot.clone().invert().multiply(q1));
  local.set(`lower_leg_${s}`, q1.clone().invert().multiply(q2));
  local.set(`foot_${s}`, q2.clone().invert().multiply(footRot));
  local.set(`toe_${s}`, footRot.clone().invert().multiply(toeRot));
  return { reached: want <= (lg.l1 + lg.l2) * REACH + 1e-9 };
}
/** Highest hips move (y) for which both ankles are within reach. */
function hipsCeiling(g, local, hipsMove, ankles) {
  const W = fk(g.skel, local, hipsMove), hips = W.get('hips');
  let top = Infinity;
  for (const s of ['l', 'r']) {
    const lg = g.leg[s], H = hips.pos.clone().add(lg.hip.clone().sub(g.B('hips')).applyQuaternion(hips.rot)), A = ankles[s];
    const flat = Math.hypot(H.x - A.x, H.z - A.z), r = (lg.l1 + lg.l2) * REACH * 0.995;
    if (flat < r) top = Math.min(top, hipsMove.y + (A.y + Math.sqrt(r * r - flat * flat) - H.y));
  }
  return top;
}
/** Ankle position when the foot pivots on the ball of the foot (pitch > 0 lifts the heel), ball at `ball`. */
const rolledAnkle = (g, s, ball, pitch) => ball.clone().add(g.leg[s].ankle.clone().sub(g.leg[s].ball).applyQuaternion(qAxis([1, 0, 0], pitch)));

/** Arms hanging relaxed (lowered from the A-pose), swung by `swing` degrees (+ = back), elbow bent by `bend`. */
function arm(g, local, s, { swing = 0, bend = 10, out = 0, twist = 0 } = {}) {
  const sign = s === 'l' ? 1 : -1;
  local.set(`upper_arm_${s}`, qE(swing, twist, -sign * (g.armDown - out)));
  local.set(`forearm_${s}`, qAxis(g.body.axes[`elbow_${s}`], bend));
}
/** Turn the head so it looks level (world), plus a small extra turn. */
function levelHead(g, local, hipsMove, extra = qE()) {
  const W = fk(g.skel, local, hipsMove);
  local.set('head', W.get('neck').rot.clone().invert().multiply(extra));
}

/**
 * Bake frames: frame(t, i) -> { local: Map, hips: Vector3 }. Returns the clip's tracks in Kiln's format, one key per
 * frame. A looping clip's last frame is a copy of its first.
 */
function bake(frames, duration, loop, fps = FPS) {
  const n = Math.max(1, Math.round(duration * fps)), tracks = {}, prev = {};
  for (let i = 0; i <= n; i++) {
    const t = (duration * i) / n, f = frames[i];
    for (const [b, q] of f.local) {
      const e = new THREE.Euler().setFromQuaternion(q, 'XYZ'), v = [e.x, e.y, e.z].map((r) => r / D2R);
      if (prev[b]) for (let k = 0; k < 3; k++) { while (v[k] - prev[b][k] > 180) v[k] -= 360; while (v[k] - prev[b][k] < -180) v[k] += 360; }
      prev[b] = v;
      (tracks[b] ||= []).push([t, { x: +v[0].toFixed(3), y: +v[1].toFixed(3), z: +v[2].toFixed(3) }, 'linear']);
    }
    (tracks['hips.pos'] ||= []).push([t, { x: +f.hips.x.toFixed(5), y: +f.hips.y.toFixed(5), z: +f.hips.z.toFixed(5) }, 'linear']);
  }
  for (const [k, keys] of Object.entries(tracks)) {
    if (loop) keys[keys.length - 1] = [keys.at(-1)[0], { ...keys[0][1] }, 'linear'];
    if (keys.every(([, v]) => Math.abs(v.x) < 0.01 && Math.abs(v.y) < 0.01 && Math.abs(v.z) < 0.01)) delete tracks[k];   // never moves
  }
  return tracks;
}
const times = (duration, fps = FPS) => { const n = Math.max(1, Math.round(duration * fps)); return Array.from({ length: n + 1 }, (_, i) => (duration * i) / n); };
/** Cyclic smoothing of a list of numbers (a few passes of a 3-tap average). */
const smoothLoop = (a, passes = 3) => { let x = a.slice(); const n = x.length - 1; for (let p = 0; p < passes; p++) x = x.map((_, i) => { const im = (i - 1 + n) % n, ip = (i + 1) % n; return (x[im === n ? 0 : im] + 2 * x[i % n] + x[ip]) / 4; }); x[n] = x[0]; return x; };

// ---- locomotion: walk and run ----------------------------------------------------------------------------------
/**
 * A gait. Each stance has up to three rockers: the heel (the foot lands toe up and rolls down onto the heel), the
 * flat foot (planted: the contact interval) and the toe (the heel lifts, the foot pivots on the ball, the toe stays
 * flat). Every point on the ground moves back at the clip's root speed, so with the root motion applied it stands still.
 * style: { bounce, sway, width, arms } multiply the vertical bob, the side-to-side sway and roll, the stance width
 * and the arm swing (1 = plain).
 */
function locomotion(g, { run = false, speed, style = {} }) {
  const L = g.legLen, k0 = Math.sqrt(L / 0.85), P = r4((run ? 0.7 : 1.0) * k0), duty = run ? 0.36 : 0.6;
  const st = { bounce: 1, sway: 1, width: 1, arms: 1, ...style };
  const v = r4(Math.min(1.6, Math.max(0.5, (speed || (run ? 3.0 : 1.3) * k0) / ((run ? 3.0 : 1.3) * k0))) * (run ? 3.0 : 1.3) * k0);
  const heelUp = run ? 0 : -18, toeOff = run ? 32 : 34, h1 = run ? 0 : 0.12, h2 = run ? 0.5 : 0.62;   // shares of the stance
  const fps = P < 0.8 ? 60 : FPS, lift = (run ? 0.26 : 0.09) * L, T = times(P, fps), n = T.length - 1, reach0 = v * duty * P * (run ? 0.5 : 0.56);
  const heelRest = (s) => V(g.body.joints[`heel_${s}`]), ballRest = (s) => g.leg[s].ball.clone().setY(0);
  const pivot = (s, rest, dz, pitch) => { const pv = rest.clone().add(new THREE.Vector3(0, 0, dz)); return pv.clone().add(g.leg[s].ankle.clone().sub(rest).applyQuaternion(qAxis([1, 0, 0], pitch))); };
  const widen = (s, a) => { a.x += g.leg[s].ankle.x * (st.width - 1); return a; };
  const stance = (s, u) => {                                     // u: 0 at heel strike .. duty at toe-off
    const dz = reach0 - v * u * P, q = u / duty;
    if (q < h1) { const pitch = heelUp * (1 - smooth(q / h1)); return { ankle: pivot(s, heelRest(s), dz, pitch), pitch, toePitch: pitch }; }
    if (q <= h2) return { ankle: pivot(s, g.leg[s].ankle, dz, 0), pitch: 0, toePitch: 0, planted: true };
    const pitch = toeOff * Math.pow(smooth((q - h2) / (1 - h2)), 1.2);
    return { ankle: pivot(s, ballRest(s), dz, pitch), pitch, toePitch: 0 };
  };
  const footPlan = (s, phi) => {
    const u = (((phi - (s === 'l' ? 0 : 0.5)) % 1) + 1) % 1;
    if (u < duty) { const f = stance(s, u * P / P); f.ankle = widen(s, f.ankle); return f; }
    const k = (u - duty) / (1 - duty), a = widen(s, stance(s, duty - 1e-9).ankle), b = widen(s, stance(s, 0).ankle);
    // forward along a Hermite curve that leaves and lands moving back at the ground's speed, so the foot does not jerk
    const e = smooth(k), up = run ? Math.sin(Math.PI * Math.pow(k, 0.7)) : Math.sin(Math.PI * k), mz = -v * (1 - duty) * P;
    const hz = (2 * k ** 3 - 3 * k ** 2 + 1) * a.z + (k ** 3 - 2 * k ** 2 + k) * mz + (-2 * k ** 3 + 3 * k ** 2) * b.z + (k ** 3 - k ** 2) * mz;
    const ankle = new THREE.Vector3(a.x + (b.x - a.x) * e, a.y + (b.y - a.y) * e + lift * up, hz);
    if (run) ankle.z -= 0.12 * L * Math.sin(Math.PI * Math.min(1, k / 0.6)) ** 2;            // the heel kicks up behind
    const pitch = toeOff * (1 - smooth(Math.min(1, k / 0.5))) + heelUp * smooth(Math.max(0, (k - 0.5) / 0.5)) + (run ? 20 * Math.sin(Math.PI * Math.min(1, k / 0.6)) ** 2 : 0);
    return { ankle, pitch, toePitch: pitch * smooth(Math.min(1, k / 0.35)) };
  };
  const upper = T.map((t, i) => {
    const phi = i / n, local = new Map(), w = 2 * Math.PI * phi;
    const yaw = (run ? -8 : -6) * Math.cos(w), rollZ = (run ? 2 : 3) * st.sway * Math.sin(w);
    local.set('hips', qE(run ? 8 : 2, yaw, rollZ));
    local.set('spine', qE(run ? 7 : 1.5, -yaw * 0.7, -rollZ * 0.6 + (st.sway - 1) * 2 * Math.sin(w))); local.set('chest', qE(run ? 5 : 1, -yaw * 1.0, -rollZ * 0.3));
    for (const s of ['l', 'r']) {
      const c = (s === 'l' ? 1 : -1) * Math.cos(w);            // +1: this arm fully back (its leg forward)
      if (run) arm(g, local, s, { swing: (c > 0 ? 40 * c : 22 * c) * st.arms, bend: 85 + 22 * Math.max(0, -c) - 10 * Math.max(0, c), out: 6 + 6 * Math.max(0, c), twist: (s === 'l' ? -1 : 1) * 24 * Math.max(0, -c) });
      else arm(g, local, s, { swing: (c > 0 ? 22 * c : 28 * c) * st.arms, bend: 14 + 22 * Math.max(0, -c), out: 0 });
    }
    const sway = (run ? 0.004 : 0.01) * st.sway * g.L.height * Math.sin(w);
    // lowest at double support (just after each heel strike), highest over the planted leg; a run is highest in the air
    const bob = run ? -0.06 * L + 0.045 * L * st.bounce * -Math.cos(2 * (w - Math.PI * duty)) : -0.025 * L - 0.015 * L * st.bounce * Math.cos(2 * (w - 2 * Math.PI * 0.06));
    return { local, hips: new THREE.Vector3(sway, bob, 0), phi };
  });
  const plans = upper.map((f) => ({ l: footPlan('l', f.phi), r: footPlan('r', f.phi) }));
  const ys = upper.map((f, i) => Math.min(f.hips.y, hipsCeiling(g, f.local, f.hips, { l: plans[i].l.ankle, r: plans[i].r.ankle })));
  // smooth under the ceiling: alternate a light smoothing pass with the reach limit until the curve settles
  const ceil = upper.map((f, i) => hipsCeiling(g, f.local, new THREE.Vector3(f.hips.x, 0, 0), { l: plans[i].l.ankle, r: plans[i].r.ankle }));
  let sm = ys;
  for (let it = 0; it < 24; it++) sm = smoothLoop(sm, 1).map((y, i) => Math.min(y, ceil[i] - 1e-4));
  const frames = upper.map((f, i) => {
    f.hips.y = sm[i];
    for (const s of ['l', 'r']) { const pl = plans[i][s]; legIK(g, f.local, f.hips, s, pl.ankle, qAxis([1, 0, 0], pl.pitch), qAxis([1, 0, 0], pl.toePitch)); }
    levelHead(g, f.local, f.hips, qE(run ? -6 : 0, 0, 0));
    return f;
  });
  const contactOf = (off) => { const a = (off + h1 * duty) * P, b = (off + h2 * duty) * P; return b <= P + 1e-9 ? [[r4(a), r4(b)]] : a >= P ? [[r4(a - P), r4(b - P)]] : [[0, r4(b - P)], [r4(a), r4(P)]]; };
  return {
    duration: P, loop: true, fps, kind: run ? 'run' : 'walk', trail: 'foot_l', tracks: bake(frames, P, true, fps),
    contacts: { foot_l: contactOf(0), foot_r: contactOf(0.5) },
    rootMotion: { mode: 'extracted', velocity: [0, 0, v], speed: v, perCycle: r4(v * P), note: 'the game moves the model forward at this speed; the clip itself stays in place' },
    events: { footstep_l: [0], footstep_r: [r4(0.5 * P)] },
    phases: { 'left stance': [0, r4(duty * P)], 'right stance': [r4(0.5 * P), r4(Math.min(P, (0.5 + duty) * P))] },
  };
}
const r4 = (x) => +(+x).toFixed(4);

/** A clip with both feet planted where they stand: frame(t) -> { local, hips } for the upper body; legs by IK. */
function standing(g, duration, loop, frame, { feet } = {}) {
  const frames = times(duration).map((t) => {
    const f = frame(t), ank = { l: g.leg.l.ankle.clone(), r: g.leg.r.ankle.clone(), ...(feet && feet(t)) };
    const top = hipsCeiling(g, f.local, f.hips, ank); if (f.hips.y > top) f.hips.y = top;
    for (const s of ['l', 'r']) { const fr = f.footRot?.[s] || new THREE.Quaternion(); legIK(g, f.local, f.hips, s, ank[s], fr, f.toeRot?.[s] || fr); }
    if (!f.keepHead) levelHead(g, f.local, f.hips, f.head || qE());
    return f;
  });
  return bake(frames, duration, loop);
}

// ---- the other clips ----------------------------------------------------------------------------------------------
function idle(g) {
  const D = 4, L = g.legLen, H = g.L.height;
  const tracks = standing(g, D, true, (t) => {
    const w = (2 * Math.PI * t) / D, b = Math.sin(2 * w), local = new Map();
    local.set('hips', qE(0, 2 * Math.sin(w), -1.5 * Math.sin(w)));
    local.set('spine', qE(-0.8 * b, -1 * Math.sin(w), 1 * Math.sin(w))); local.set('chest', qE(-1.5 * b, -1 * Math.sin(w), 0.5 * Math.sin(w)));
    for (const s of ['l', 'r']) arm(g, local, s, { swing: 2 * Math.sin(w + (s === 'l' ? 0 : 1)), bend: 12 + 2 * b, out: 1 + 0.8 * b });
    return { local, hips: new THREE.Vector3(0.014 * H * Math.sin(w), -0.02 * L + 0.004 * L * b, 0), head: qE(1.5 * Math.sin(w + 1), 4 * Math.sin(w + 0.3), 0) };
  });
  return { duration: D, loop: true, kind: 'idle', trail: 'head', tracks, contacts: { foot_l: [[0, D]], foot_r: [[0, D]] }, rootMotion: 'in-place', phases: { 'weight left': [0, 2], 'weight right': [2, 4] } };
}

function jump(g) {
  const D = 1.4, L = g.legLen, crouch = 0.2 * L, up = 0.28 * L, tTake = 0.44, tLand = 0.86;
  const hipsY = (t) => {
    if (t <= tTake) return c1([[0, 0], [0.3, -crouch, 'easeInOut'], [tTake, -0.015 * L, 'easeIn']], t);
    if (t < tLand) { const u = (t - tTake) / (tLand - tTake); return -0.015 * L + 4 * up * u * (1 - u); }
    return c1([[tLand, -0.015 * L], [1.0, -0.17 * L, 'easeOut'], [D, 0, 'easeInOut']], t);
  };
  const air = (t) => (t > tTake && t < tLand ? Math.sin(Math.PI * (t - tTake) / (tLand - tTake)) : 0);
  const tracks = standing(g, D, false, (t) => {
    const local = new Map(), lean = c1([[0, 0], [0.3, 22], [tTake, -4, 'easeOut'], [0.65, 0], [tLand, 4], [1.0, 16, 'easeOut'], [D, 0]], t);
    local.set('hips', qE(lean * 0.5, 0, 0)); local.set('spine', qE(lean * 0.4, 0, 0)); local.set('chest', qE(lean * 0.3, 0, 0));
    const sw = (tt) => c1([[0, 0], [0.2, 40], [0.55, -150, 'easeInOut'], [0.74, -115], [0.95, -20], [1.15, 12], [D, 0]], Math.max(0, Math.min(D, tt)));
    for (const s of ['l', 'r']) arm(g, local, s, { swing: sw(s === 'l' ? t - 0.05 : t), bend: 12 + 30 * air(t) + (s === 'l' ? 8 * air(t) : 0), out: (s === 'l' ? 10 : 5) * air(t) });   // elbows soft, the left arm a beat behind
    return { local, hips: new THREE.Vector3(0, hipsY(t), 0), footRot: { l: qAxis([1, 0, 0], 18 * air(t)), r: qAxis([1, 0, 0], 18 * air(t)) } };
  }, { feet: (t) => { if (!(t > tTake && t < tLand)) return null; const y = (hipsY(t) + 0.015 * L) * smooth(Math.min(1, (t - tTake) / 0.12)), tuck = 0.16 * L * air(t); /* the feet peel off the ground */ return Object.fromEntries(['l', 'r'].map((s) => [s, g.leg[s].ankle.clone().add(new THREE.Vector3(0, y + tuck, -0.05 * L * air(t)))])); } });
  return { duration: D, loop: false, kind: 'jump', trail: 'hips', tracks, contacts: { foot_l: [[0, tTake - 0.04], [tLand, D]], foot_r: [[0, tTake - 0.04], [tLand, D]] }, rootMotion: 'in-place', events: { takeoff: [tTake], land: [tLand] }, phases: { anticipation: [0, 0.3], 'take-off': [0.3, tTake], air: [tTake, tLand], landing: [tLand, 1.0], settle: [1.0, D] } };
}

function hit(g) {
  const D = 0.8, L = g.legLen;
  const tracks = standing(g, D, false, (t) => {
    const k = (keys) => c1(keys, t), local = new Map(), back = k([[0, 0], [0.08, -14, 'easeOut'], [0.3, -6], [D, 0]]);
    local.set('hips', qE(back * 0.3, k([[0, 0], [0.08, 6, 'easeOut'], [D, 0]]), 0)); local.set('spine', qE(back * 0.6, 0, 0)); local.set('chest', qE(back, k([[0, 0], [0.1, 8, 'easeOut'], [D, 0]]), 0));
    for (const s of ['l', 'r']) arm(g, local, s, { swing: k([[0, 0], [0.1, 12, 'easeOut'], [0.4, 4], [D, 0]]), bend: k([[0, 12], [0.1, 35, 'easeOut'], [D, 12]]), out: k([[0, 0], [0.1, s === 'l' ? 26 : 18, 'easeOut'], [0.45, 4], [D, 0]]) });   // arms fly out, the torso carries them back
    return { local, hips: new THREE.Vector3(0, k([[0, -0.01 * L], [0.12, -0.07 * L, 'easeOut'], [D, -0.01 * L]]), k([[0, 0], [0.1, -0.03 * L, 'easeOut'], [D, 0]])), head: qE(k([[0, 0], [0.07, -22, 'easeOut'], [0.35, 4], [D, 0]]), 0, k([[0, 0], [0.1, 6], [D, 0]])) };
  });
  return { duration: D, loop: false, kind: 'hit', trail: 'head', tracks, contacts: { foot_l: [[0, D]], foot_r: [[0, D]] }, rootMotion: 'in-place', events: { hit: [0] }, phases: { impact: [0, 0.12], recover: [0.12, D] } };
}

function attack(g, { held = false } = {}) {
  // A one-handed overhead chop with the right hand: the weight rocks back and the chest turns away (wind-up), the left
  // foot steps forward and the chest drives the arm down (strike, the "hit" event), a held follow-through, and the
  // foot steps back. The free hand guards in front of the chest.
  const D = 1.3, L = g.legLen, tUp = 0.36, tHit = 0.5, step = 0.3 * L, lg = g.leg.l;
  const stepK = (t) => c1([[0, 0], [0.12, 0], [0.44, 1, 'easeInOut'], [0.85, 1], [1.1, 0, 'easeInOut'], [D, 0]], t);
  const lift = (t) => 0.07 * L * (t > 0.12 && t < 0.44 ? Math.sin(Math.PI * (t - 0.12) / 0.32) : t > 0.85 && t < 1.1 ? Math.sin(Math.PI * (t - 0.85) / 0.25) : 0);
  const tracks = standing(g, D, false, (t) => {
    const k = (keys) => c1(keys, t), local = new Map(), yaw = k([[0, 0], [tUp, -34], [tHit, 26, 'easeIn'], [0.75, 24], [1.15, 0], [D, 0]]);
    local.set('hips', qE(k([[0, 0], [tHit, 8], [0.75, 8], [1.15, 0]]), yaw * 0.35, 0)); local.set('spine', qE(k([[0, 0], [tUp, -8], [tHit, 12, 'easeIn'], [0.75, 12], [1.15, 0]]), yaw * 0.3, 0)); local.set('chest', qE(k([[0, 0], [tUp, -5], [tHit, 8, 'easeIn'], [0.75, 8], [1.15, 0]]), yaw * 0.45, 0));
    local.set('upper_arm_r', qE(k([[0, 0], [tUp, -165], [tHit, -32, 'easeIn'], [0.75, -26], [1.15, 0], [D, 0]]), 0, g.armDown));
    local.set('forearm_r', qAxis(g.body.axes.elbow_r, k([[0, 12], [tUp, 105], [tHit, 6, 'easeIn'], [0.75, 10], [1.15, 12], [D, 12]])));
    local.set('hand_r', qE(k([[0, 0], [tUp, -25], [tHit, 20, 'easeIn'], [0.75, 15], [1.15, 0]]), 0, 0));
    // the guard: the elbow bends first and the arm comes up after it; going back, the arm drops first
    const lift = k([[0, 0], [0.12, 0], [0.3, 1], [0.95, 1], [1.12, 0]]), fold = k([[0, 0], [0.15, 1], [1.0, 1], [1.25, 0]]), guard = Math.max(lift, fold);
    arm(g, local, 'l', { swing: -38 * lift, bend: 12 + 98 * fold, out: -4 * guard, twist: -28 * guard });
    return { local, hips: new THREE.Vector3(0, k([[0, -0.015 * L], [tUp, -0.04 * L], [tHit, -0.07 * L, 'easeIn'], [0.75, -0.07 * L], [1.15, -0.015 * L], [D, -0.015 * L]]), k([[0, 0], [tUp, -0.05 * L], [tHit, 0.14 * L, 'easeIn'], [0.75, 0.13 * L], [1.15, 0], [D, 0]])), head: qE(4 * guard, -yaw * 0.6, 0) };
  }, { feet: (t) => ({ l: lg.ankle.clone().add(new THREE.Vector3(0, lift(t), step * stepK(t))) }) });
  return { duration: D, loop: false, kind: 'attack', trail: 'hand_r', tracks, contacts: { foot_l: [[0, 0.12], [0.44, 0.85], [1.1, D]], foot_r: [[0, D]] }, rootMotion: 'in-place', events: { hit: [tHit], footstep_l: [0.44, 1.1] }, phases: { 'wind-up': [0, tUp], strike: [tUp, tHit], 'follow-through': [tHit, 0.75], recovery: [0.75, D] }, ...(held && { note: 'swings what hand_r holds' }) };
}

function wave(g, side = 'r') {
  // The raised arm is turned about its own length so the elbow's one hinge bends the forearm up toward the head,
  // and the wave is the elbow opening and closing: no turn a real elbow cannot make. A character holding something
  // in its right hand waves with the left.
  const s = side, o = s === 'l' ? 'r' : 'l', sg = s === 'l' ? 1 : -1, D = 2, L = g.legLen, B = g.B;
  const d0 = B(`forearm_${s}`).sub(B(`upper_arm_${s}`)).normalize(), X0 = V(g.body.axes[`elbow_${s}`]), rest = basisQ(X0, d0).invert();
  const d1 = new THREE.Vector3(sg * Math.sin(125 * D2R), -Math.cos(125 * D2R), 0.25).normalize(), F1 = new THREE.Vector3(0, 1, 0).sub(d1.clone().multiplyScalar(d1.y)).normalize();
  const raised = basisQ(d1.clone().cross(F1), d1).multiply(rest);
  const tracks = standing(g, D, true, (t) => {
    const k = (keys) => c1(keys, t), local = new Map(), up = k([[0, 0], [0.4, 1, 'easeInOut'], [1.5, 1], [1.85, 0, 'easeInOut'], [D, 0]]);
    const w = Math.sin(2 * Math.PI * 1.8 * (t - 0.4)) * k([[0, 0], [0.4, 0], [0.65, 1], [1.25, 1], [1.5, 0], [D, 0]]);
    local.set(`shoulder_${s}`, qE(0, 0, sg * 8 * up)); local.set('chest', qE(0, 0, sg * 3 * up)); local.set('spine', qE(0, 0, -sg * 2 * up));
    arm(g, local, s, { bend: 12 }); arm(g, local, o, { swing: 0, bend: 12, out: -2 * up });
    const parent = fk(g.skel, local, new THREE.Vector3()).get(`shoulder_${s}`).rot, relaxed = parent.clone().multiply(local.get(`upper_arm_${s}`));
    local.set(`upper_arm_${s}`, parent.clone().invert().multiply(relaxed.slerp(raised, up)));
    local.set(`forearm_${s}`, qAxis(g.body.axes[`elbow_${s}`], 12 + (48 + 20 * w) * up));
    local.set(`hand_${s}`, qAxis(g.body.axes[`elbow_${s}`], -10 * w * up));
    return { local, hips: new THREE.Vector3(sg * 0.006 * g.L.height * up, -0.03 * L, 0), head: qE(-3 * up, sg * 8 * up, sg * 5 * up) };
  });
  return { duration: D, loop: true, kind: 'wave', trail: `hand_${s}`, tracks, contacts: { foot_l: [[0, D]], foot_r: [[0, D]] }, rootMotion: 'in-place', phases: { raise: [0, 0.4], wave: [0.4, 1.5], lower: [1.5, 1.85], rest: [1.85, D] } };
}

/** Lowest point of the body above the ground (capsules of rig.body.segments, without the legs), for a pose. */
function lowestBody(g, local, hipsMove) {
  const W = fk(g.skel, local, hipsMove); let lo = Infinity;
  for (const sg of g.body.segments || []) {
    if (/leg|foot|toe/.test(sg.bone)) continue;
    const b = W.get(sg.bone); if (!b) continue;
    for (const [p, r] of [[sg.from, sg.r[0]], [sg.to, sg.r[1]]]) lo = Math.min(lo, V(p).sub(g.B(sg.bone)).applyQuaternion(b.rot).add(b.pos).y - r);
  }
  return lo;
}

function death(g) {
  const D = 2.2, L = g.legLen, H = g.L.height;
  const frames = times(D).map((t) => {
    const k = (keys) => c1(keys, t), local = new Map();
    const fall = k([[0, 0], [0.2, -8, 'easeOut'], [0.7, -18], [1.3, -82, 'easeIn'], [1.45, -76, 'easeOut'], [1.6, -80], [D, -80]]);
    local.set('hips', qE(fall, k([[0, 0], [1.3, 8], [D, 8]]), 0));
    local.set('spine', qE(k([[0, 0], [0.2, -8, 'easeOut'], [0.7, 6], [1.3, -4], [D, -4]]), 0, 0));
    local.set('chest', qE(k([[0, 0], [0.2, -6, 'easeOut'], [0.7, 8], [1.3, -2], [D, -2]]), 0, 0));
    local.set('neck', qE(k([[0, 0], [1.3, 0], [1.5, 10, 'easeOut'], [D, 6]]), 0, 0));
    local.set('head', qE(k([[0, 0], [0.15, -20, 'easeOut'], [0.7, 15], [1.3, 0], [D, 0]]), k([[0, 0], [1.45, 0], [1.9, 35, 'easeOut'], [D, 35]]), 0));
    for (const s of ['l', 'r']) arm(g, local, s, { swing: k([[0, 0], [0.2, 4, 'easeOut'], [0.7, 8], [1.3, -6], [1.8, 14], [D, 14]]), bend: k([[0, 12], [0.7, 35], [1.4, 18, 'easeOut'], [1.8, 6], [D, 6]]), out: k([[0, 0], [0.2, 10, 'easeOut'], [0.7, 22], [1.3, 30], [D, 34]]) });   // the arms come down onto the ground
    const hips = new THREE.Vector3(0, k([[0, 0], [0.2, -0.03 * L], [0.7, -0.45 * L, 'easeIn'], [1.3, -0.9 * H, 'easeIn'], [D, -0.9 * H]]), k([[0, 0], [0.7, -0.2 * L], [1.3, -0.45 * L, 'easeIn'], [D, -0.45 * L]]));
    return { local, hips };
  });
  // the ground holds the body up: raise the hips wherever the torso, head or arms would sink
  // after the fall the legs slide down and the knees drop outward, so the body rests
  frames.forEach((f, i) => {
    const t = times(D)[i], rest = smooth(Math.min(1, Math.max(0, (t - 1.3) / 0.6)));
    const low = lowestBody(g, f.local, f.hips); if (low < 0) f.hips.y -= low;
    const hipsRot = fk(g.skel, f.local, f.hips).get('hips').rot;
    for (const s of ['l', 'r']) {
      const sg = s === 'l' ? 1 : -1, ankle = g.leg[s].ankle.clone().add(new THREE.Vector3(sg * 0.12 * L * rest, 0.03 * L * rest, 0.42 * L * rest));
      const pole = new THREE.Vector3(0, 0, 1).applyQuaternion(hipsRot).lerp(new THREE.Vector3(sg, 0.3, 0), 0.85 * rest).normalize();
      legIK(g, f.local, f.hips, s, ankle, qAxis([0, 0, 1], -sg * 18 * rest), qAxis([0, 0, 1], -sg * 18 * rest), pole);   // feet tip out onto their outer edges
    }
  });
  return { duration: D, loop: false, kind: 'death', trail: 'head', tracks: bake(frames, D, false), contacts: { foot_l: [[0, 1.3]], foot_r: [[0, 1.3]] }, rootMotion: 'in-place', events: { land: [1.3] }, phases: { hit: [0, 0.2], buckle: [0.2, 0.7], fall: [0.7, 1.3], settle: [1.3, D] } };
}

/**
 * The clip set for a body kit rig ({ bones, body } as parts.humanoid declares it). opts: { only: [names],
 * walkSpeed, runSpeed (m/s; the stride is fitted within limits), held: true when hand_r holds something (it then
 * waves with the left hand) }.
 */
export function humanoidClips(rig, opts = {}) {
  if (!rig?.body?.axes || !rig.bones) throw new Error('humanoidClips: needs a body kit rig (parts.humanoid): bones and body');
  const g = setup(rig), want = opts.only || CLIP_NAMES, out = {};
  const make = { idle: () => idle(g), walk: () => locomotion(g, { speed: opts.walkSpeed, style: opts.gait }), run: () => locomotion(g, { run: true, speed: opts.runSpeed, style: opts.gait }), jump: () => jump(g), hit: () => hit(g), death: () => death(g), attack: () => attack(g, opts), wave: () => wave(g, opts.held ? 'l' : 'r') };
  for (const n of want) { if (!make[n]) throw new Error(`humanoidClips: no clip "${n}" (${CLIP_NAMES.join(', ')})`); out[n] = make[n](); }
  return out;
}

/** For tests: the leg solver on a body kit rig. solveLeg(rig, 'l', [x, y, z]) -> { knee bend in degrees, ankle reached }. */
export function solveLeg(rig, s, ankle, hipsMove = [0, 0, 0]) {
  const g = setup(rig), local = new Map(), r = legIK(g, local, V(hipsMove), s, V(ankle), new THREE.Quaternion(), new THREE.Quaternion());
  const e = new THREE.Euler().setFromQuaternion(local.get(`lower_leg_${s}`), 'XYZ');
  return { kneeDeg: (2 * Math.acos(Math.min(1, Math.abs(local.get(`lower_leg_${s}`).w))) * 180) / Math.PI, signX: Math.sign(e.x), reached: r.reached };
}

/** The pieces src/retarget.js builds on (not a stable API). */
export const internals = { setup, fk, legIK, hipsCeiling, bake, times, smoothLoop, qAxis, qE, smooth, lowestBody };
