/**
 * Motion checks with numbers (spec E3), computed on the CPU from a skinned model's clip (src/rigsample.js): forward
 * kinematics and skinning at the clip's frame rate, no render. Every clip gets:
 *   foot_slide       a planted foot's sole travelling sideways during a contact interval (root motion added back)
 *   ground           the lowest sole or toe point below y = 0; body_ground: any part well below it
 *   floating         a planted foot's lowest point above the ground
 *   limb_inversion   a knee or elbow bending the wrong way (signed angle about its bend axis; body kits only)
 *   head_stability   head travel and tilt beyond the limits for the clip's kind
 *   loop_seam        pose and velocity jump between the last and first frame of a looping clip
 *   clipping         hands and forearms sinking into the torso or thighs, a foot or shin into the other one
 *                    (capsules of rig.body.segments; body kits only)
 * A failure is a defect { code, check, part, severity, measured, limit, unit, clip, time }. code is one of the two
 * spec codes: 'animation_foot_slide' (foot_slide, ground, body_ground, floating) or 'animation_clipping' (the rest).
 */
import * as THREE from 'three';
import { clipPose, restPose, worldOf, skin } from './rigsample.js';

/** Thresholds, in one place. Distances in metres unless marked as a share of the character's height. */
export const LIMITS = {
  footSlide: 0.02,          // a planted sole may drift 2 cm in a contact interval (IK planting gives ~0)
  ground: 0.01,             // soles and toes may dip 1 cm under y = 0 (a heel-toe roll grazes it)
  bodyGround: 0.03,         // any other part may dip 3 cm (a body lying on the ground is a capsule estimate)
  floating: 0.015,          // a planted foot's lowest point may sit 1.5 cm above the ground
  inversion: 3,             // degrees a knee or elbow may bend backwards
  loopPose: 0.5,            // degrees between the last and first frame of a loop (any bone)
  loopVelocity: 2,          // the change in turn-per-frame across a loop's seam may be 2x the largest change inside the clip, + 0.2 deg
  clipping: 0.35,           // two segments may sink into each other by 35% of the thinner one's radius, beyond how they sit at rest
  // pop: a jump between two frames in the middle of a clip. A frame's step (how far a bone turns or moves from the
  // frame before) is a spike when it is larger than both steps beside it; a fast swing has big steps in a row and a
  // hard stop has a big step before a small one, so neither counts. A single frame off the path counts by its detour. Degrees, and share of height, by clip kind.
  pop: {
    idle: { turn: 2, move: 0.003 }, wave: { turn: 6, move: 0.004 }, walk: { turn: 10, move: 0.006 }, run: { turn: 10, move: 0.008 }, default: { turn: 12, move: 0.01 },
    jump: { turn: 18, move: 0.02 },     // take-off and landing are impacts: the legs and hips change speed at once
    attack: { turn: 40, move: 0.03 },   // the blow stops dead on the hit frame: that stop is the point of an attack
  },
  // head: travel (share of height, from its average position) and tilt (degrees from upright), by clip kind; null = not checked
  head: {
    idle: { travel: 0.04, tilt: 10 }, walk: { travel: 0.06, tilt: 14 }, run: { travel: 0.1, tilt: 20 }, jump: { travel: null, tilt: 30 },
    hit: { travel: 0.12, tilt: 40 }, attack: { travel: 0.16, tilt: 30 },   // an attack may step into the blow wave: { travel: 0.05, tilt: 20 }, death: null, default: { travel: 0.15, tilt: 45 },
  },
};
const CODE = { foot_slide: 'animation_foot_slide', ground: 'animation_foot_slide', body_ground: 'animation_foot_slide', floating: 'animation_foot_slide' };
const PAIRS = (s) => [[[`forearm_${s}`, `hand_${s}`], ['pelvis', 'abdomen', 'chest', 'thigh_left', 'thigh_right']]];   // s: 'left' | 'right' (part names)
const FEET = [[['foot_left', 'toe_left', 'shin_left'], ['foot_right', 'toe_right', 'shin_right']]];

/** Closest distance between segments p1-q1 and p2-q2, and the parameters along each. */
function segDist(p1, q1, p2, q2) {
  const d1 = q1.clone().sub(p1), d2 = q2.clone().sub(p2), r = p1.clone().sub(p2), a = d1.dot(d1), e = d2.dot(d2), f = d2.dot(r);
  let s, t;
  if (a < 1e-12 && e < 1e-12) { s = t = 0; } else if (a < 1e-12) { s = 0; t = Math.min(1, Math.max(0, f / e)); } else {
    const c = d1.dot(r); if (e < 1e-12) { t = 0; s = Math.min(1, Math.max(0, -c / a)); } else {
      const b = d1.dot(d2), den = a * e - b * b; s = den > 1e-12 ? Math.min(1, Math.max(0, (b * f - c * e) / den)) : 0;
      t = (b * s + f) / e; if (t < 0) { t = 0; s = Math.min(1, Math.max(0, -c / a)); } else if (t > 1) { t = 1; s = Math.min(1, Math.max(0, (b - c) / a)); }
    }
  }
  return { d: p1.clone().add(d1.multiplyScalar(s)).distanceTo(p2.clone().add(d2.multiplyScalar(t))), s, t };
}
const angleOf = (qa, qb) => { const d = Math.abs(qa[0] * qb[0] + qa[1] * qb[1] + qa[2] * qb[2] + qa[3] * qb[3]); return (2 * Math.acos(Math.min(1, d)) * 180) / Math.PI; };

/**
 * Check one clip. m: loadRig(...); body: rig.body of a body kit (or null: inversion and clipping are skipped).
 * Returns { clip, kind, frames, checks: [{ name, pass, text, measured, limit }], defects, numbers }.
 */
export function checkClip(m, clipName, { body = null, fps: fps0, height } = {}) {
  const c = m.clips[clipName]; if (!c) throw new Error(`no clip "${clipName}"`);
  const fps = fps0 || c.extras?.fps || 30;   // the clip's own frame rate, so every baked frame is looked at
  const x = c.extras || {}, kind = x.kind || clipName, D = c.duration, n = Math.max(1, Math.round(D * fps)), T = Array.from({ length: n + 1 }, (_, i) => (D * i) / n);
  const rest = skin(m, worldOf(m, restPose(m))), H = height || Math.max(...rest.flatMap((p) => { let h = 0; for (let i = 1; i < p.length; i += 3) h = Math.max(h, p[i]); return [h]; }));
  const vel = x.rootMotion && typeof x.rootMotion === 'object' ? x.rootMotion.velocity : [0, 0, 0];
  const poses = T.map((t) => clipPose(m, clipName, t)), Ws = poses.map((p) => worldOf(m, p)), Ps = Ws.map((W) => skin(m, W));
  const checks = [], defects = [];
  const add = (name, part, measured, limit, unit, time, text, worse = (a, b) => a > b) => {
    const pass = !(measured !== null && worse(measured, limit));
    checks.push({ name, pass, text, measured, limit, unit });
    if (!pass) defects.push({ code: CODE[name] || 'animation_clipping', check: name, part, severity: Math.abs(measured) > 2 * Math.abs(limit) ? 'major' : 'minor', measured: +measured.toFixed(4), limit, unit, clip: clipName, time: +time.toFixed(3) });
  };
  const cm = (v) => (v * 100).toFixed(1);
  // feet: which meshes follow each foot (its toe too)
  const footMeshes = (f) => m.meshes.map((me, i) => [me, i]).filter(([me]) => me.bone === f || me.bone === f.replace(/^foot_/, 'toe_')).map(([, i]) => i);
  const feet = ['foot_l', 'foot_r'].filter((f) => m.index.has(f));
  // ground: soles and toes
  let low = Infinity, lowAt = 0, lowPart = '', bodyLow = Infinity, bodyAt = 0, bodyPart = '';
  Ps.forEach((P, k) => P.forEach((pos, i) => {
    const isFoot = feet.some((f) => footMeshes(f).includes(i));
    for (let v = 1; v < pos.length; v += 3) {
      if (isFoot && pos[v] < low) { low = pos[v]; lowAt = T[k]; lowPart = m.meshes[i].part; }
      if (!isFoot && pos[v] < bodyLow) { bodyLow = pos[v]; bodyAt = T[k]; bodyPart = m.meshes[i].part; }
    }
  }));
  if (Number.isFinite(low)) add('ground', lowPart, -low, LIMITS.ground, 'm', lowAt, `ground: feet ${low < 0 ? cm(-low) + ' cm under' : 'above'} y = 0 (limit ${cm(LIMITS.ground)})`);
  if (Number.isFinite(bodyLow)) add('body_ground', bodyPart, -bodyLow, LIMITS.bodyGround, 'm', bodyAt, `body lowest ${cm(bodyLow)} cm (limit -${cm(LIMITS.bodyGround)})`);
  // sliding and floating while planted
  let slide = 0, slideAt = 0, slidePart = '', float = 0, floatAt = 0, floatPart = '', planted = 0;
  for (const f of feet) {
    const ids = footMeshes(f); if (!ids.length) continue;
    let minY = Infinity; for (const i of ids) for (let v = 1; v < rest[i].length; v += 3) minY = Math.min(minY, rest[i][v]);
    const sole = ids.map((i) => { const vs = []; for (let v = 0; v < rest[i].length / 3; v++) if (rest[i][v * 3 + 1] < minY + 0.012 * H) vs.push(v); return [i, vs]; });
    const soleAt = (k) => { const s = [0, 0, 0]; let c0 = 0; for (const [i, vs] of sole) for (const v of vs) { for (let q = 0; q < 3; q++) s[q] += Ps[k][i][v * 3 + q]; c0++; } return s.map((q, j) => q / c0 + vel[j] * T[k]); };
    for (const [a, b] of (x.contacts || {})[f] || []) {
      const ks = T.map((t, k) => [t, k]).filter(([t]) => t >= a - 1e-6 && t <= b + 1e-6).map(([, k]) => k); if (!ks.length) continue;
      planted++;
      const s0 = soleAt(ks[0]);
      for (const k of ks) {
        const s = soleAt(k), d = Math.hypot(s[0] - s0[0], s[2] - s0[2]); if (d > slide) { slide = d; slideAt = T[k]; slidePart = f; }
        let fy = Infinity; for (const i of ids) for (let v = 1; v < Ps[k][i].length; v += 3) fy = Math.min(fy, Ps[k][i][v]);
        if (fy > float) { float = fy; floatAt = T[k]; floatPart = f; }
      }
    }
  }
  if (planted) {
    add('foot_slide', slidePart, slide, LIMITS.footSlide, 'm', slideAt, `foot slide ${cm(slide)} cm while planted (limit ${cm(LIMITS.footSlide)})`);
    add('floating', floatPart, float, LIMITS.floating, 'm', floatAt, `planted foot up to ${cm(float)} cm above ground (limit ${cm(LIMITS.floating)})`);
  }
  // knees and elbows: signed bend about the bend axis (carried by the upper bone)
  if (body?.axes) {
    let worst = Infinity, wAt = 0, wPart = '';
    const J = (W, b) => new THREE.Vector3().setFromMatrixPosition(W[m.index.get(b)]), R = (W, b) => new THREE.Quaternion().setFromRotationMatrix(W[m.index.get(b)]);
    for (const s of ['l', 'r']) for (const [a, b, cc, ax, upper] of [[`upper_leg_${s}`, `lower_leg_${s}`, `foot_${s}`, `knee_${s}`, `upper_leg_${s}`], [`upper_arm_${s}`, `forearm_${s}`, `hand_${s}`, `elbow_${s}`, `upper_arm_${s}`]]) {
      if (![a, b, cc].every((q) => m.index.has(q)) || !body.axes[ax]) continue;
      Ws.forEach((W, k) => {
        const p0 = J(W, a), p1 = J(W, b), p2 = J(W, cc), t = p1.clone().sub(p0).normalize(), u = p2.clone().sub(p1).normalize(), axis = new THREE.Vector3(...body.axes[ax]).applyQuaternion(R(W, upper));
        const ang = (Math.atan2(t.clone().cross(u).dot(axis), t.dot(u)) * 180) / Math.PI;
        if (ang < worst) { worst = ang; wAt = T[k]; wPart = ax.replace(/_([lr])$/, (q, z) => (z === 'l' ? '_left' : '_right')); }
      });
    }
    if (Number.isFinite(worst)) add('limb_inversion', wPart, -worst, LIMITS.inversion, 'deg', wAt, `knees and elbows bend at least ${worst.toFixed(1)} deg the right way (limit -${LIMITS.inversion})`);
  }
  // head
  const hl = kind in LIMITS.head ? LIMITS.head[kind] : LIMITS.head.default;
  if (hl && m.index.has('head')) {
    const hp = Ws.map((W) => new THREE.Vector3().setFromMatrixPosition(W[m.index.get('head')])), mean = hp.reduce((a, b) => a.add(b), new THREE.Vector3()).divideScalar(hp.length);
    let travel = 0, tAt = 0, tilt = 0, tiltAt = 0;
    hp.forEach((p, k) => { const d = p.distanceTo(mean); if (d > travel) { travel = d; tAt = T[k]; } const up = new THREE.Vector3(0, 1, 0).applyQuaternion(new THREE.Quaternion().setFromRotationMatrix(Ws[k][m.index.get('head')])), a = (Math.acos(Math.min(1, up.y)) * 180) / Math.PI; if (a > tilt) { tilt = a; tiltAt = T[k]; } });
    if (hl.travel !== null) add('head_stability', 'head', travel / H, hl.travel, 'share of height', tAt, `head travel ${cm(travel)} cm (limit ${cm(hl.travel * H)} for ${kind})`);
    add('head_stability', 'head', tilt, hl.tilt, 'deg', tiltAt, `head tilt up to ${tilt.toFixed(1)} deg (limit ${hl.tilt} for ${kind})`);
  }
  // pop: inside the clip (the seam is the loop check's): the largest spike in a bone's step from one frame to the next
  if (n > 2) {
    const R = poses.map((p) => p.r), Tr = poses.map((p) => p.t);
    let turn = 0, tAt = 0, tPart = '', move = 0, mAt = 0, mPart = '';
    m.joints.forEach((jt, j) => {
      const rs = T.slice(1).map((_, k) => angleOf(R[k][j], R[k + 1][j])), ms = T.slice(1).map((_, k) => Math.hypot(...[0, 1, 2].map((q) => Tr[k + 1][j][q] - Tr[k][j][q])) / H);
      for (let k = 1; k < n - 1; k++) {
        // a step larger than both beside it (the bone jumps and stays), or a frame that leaves the path and comes back
        // (half the detour: there and back, against the straight way from the frame before to the frame after)
        const detour = (rs[k - 1] + rs[k] - angleOf(R[k - 1][j], R[k + 1][j])) / 2;
        const a = Math.max(rs[k] - Math.max(rs[k - 1], rs[k + 1]), detour); if (a > turn) { turn = a; tAt = T[k]; tPart = jt.name; }
        const d = ms[k] - Math.max(ms[k - 1], ms[k + 1]); if (d > move) { move = d; mAt = T[k + 1]; mPart = jt.name; }
      }
    });
    const pl = LIMITS.pop[kind] || LIMITS.pop.default;
    add('pop', tPart || 'none', turn, pl.turn, 'deg', tAt, `pop: a bone jumps ${turn.toFixed(1)} deg more in one frame than beside it${tPart ? ' (' + tPart + ')' : ''} (limit ${pl.turn} for ${kind})`);
    add('pop', mPart || 'none', move, pl.move, 'share of height', mAt, `pop: a bone jumps ${(move * H * 100).toFixed(2)} cm more in one frame than beside it${mPart ? ' (' + mPart + ')' : ''} (limit ${(pl.move * H * 100).toFixed(1)})`);
  }
  // loop seam: the pose, and the turn per frame (as a rotation, so a reversal counts), across the seam
  if (c.loop && n > 2) {
    const R = poses.map((p) => p.r.map((q) => new THREE.Quaternion(...q)));
    const step = (k, j) => R[k + 1][j].clone().multiply(R[k][j].clone().invert());      // turn from frame k to k + 1
    const qang = (a, b) => angleOf(a.toArray(), b.toArray());
    let pose = 0, velJump = 0, acc = 0;
    m.joints.forEach((_, j) => {
      pose = Math.max(pose, qang(R[0][j], R[n][j]));
      velJump = Math.max(velJump, qang(step(0, j), step(n - 1, j)));
      for (let k = 1; k < n - 1; k++) acc = Math.max(acc, qang(step(k, j), step(k - 1, j)));
    });
    add('loop_seam', 'pose', pose, LIMITS.loopPose, 'deg', D, `loop seam: last frame ${pose.toFixed(2)} deg from the first (limit ${LIMITS.loopPose})`);
    const lim = LIMITS.loopVelocity * acc + 0.2;
    add('loop_seam', 'velocity', velJump, +lim.toFixed(3), 'deg per frame', D, `loop seam: turn per frame changes ${velJump.toFixed(2)} deg (limit ${lim.toFixed(2)})`);
  }
  // clipping between segment capsules
  if (body?.segments) {
    const seg = new Map(body.segments.map((s) => [s.part, s]));
    const cap = (W, name) => { const s = seg.get(name); if (!s || !m.index.has(s.bone)) return null; const i = m.index.get(s.bone), S = W[i].clone().multiply(m.ibm[i]); return { p: new THREE.Vector3(...s.from).applyMatrix4(S), q: new THREE.Vector3(...s.to).applyMatrix4(S), r: s.r }; };
    const depth = (A, B) => { const { d, s, t } = segDist(A.p, A.q, B.p, B.q), ra = A.r[0] + (A.r[1] - A.r[0]) * s, rb = B.r[0] + (B.r[1] - B.r[0]) * t; return { over: ra + rb - d, rmin: Math.min(ra, rb) }; };
    const W0 = worldOf(m, restPose(m));
    let worst = -Infinity, wAt = 0, wPart = '';
    for (const [as, bs] of [...PAIRS('left'), ...PAIRS('right'), ...FEET]) for (const a of as) for (const b of bs) {
      const A0 = cap(W0, a), B0 = cap(W0, b); if (!A0 || !B0) continue;
      const base = Math.max(0, depth(A0, B0).over);
      Ws.forEach((W, k) => { const { over, rmin } = depth(cap(W, a), cap(W, b)), ex = (over - base) / rmin; if (ex > worst) { worst = ex; wAt = T[k]; wPart = `${a} / ${b}`; } });
    }
    if (Number.isFinite(worst)) add('clipping', wPart, worst, LIMITS.clipping, 'share of radius', wAt, `clipping: ${wPart} sink ${Math.max(0, worst * 100).toFixed(0)}% of a radius (limit ${LIMITS.clipping * 100}%)`);
  }
  return { clip: clipName, kind, duration: D, loop: c.loop, frames: n + 1, checks, defects, pass: !defects.length };
}

/** Every clip of a model. */
export const checkAll = (m, opts) => Object.keys(m.clips).filter((n) => m.clips[n].extras && m.clips[n].extras.duration !== undefined).map((n) => checkClip(m, n, opts));
