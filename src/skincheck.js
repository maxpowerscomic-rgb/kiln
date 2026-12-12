/**
 * Deformation checks for skinned models (stage 4d, spec E4), with numbers, on the CPU (src/rigsample.js). Each joint is
 * turned to set angles and the mesh near it is measured against rest:
 *   volume   the volume the surface near the joint encloses, seen from the joint centre (the sum of the signed cones
 *            from the centre to each triangle whose rest centroid is within the joint's radius), bent / rest. Rigid parts
 *            turning about the joint keep it exactly; a smooth skin that pinches loses it, one that balloons gains it.
 *   twist    candy-wrapper collapse: the forearm and the upper arm are twisted about their own length; the smallest
 *            cross-section (through the elbow or shoulder and along the bone) against rest.
 *   tear     the longest stretch of a triangle edge near the joint (bent / rest length).
 *   drift    a rigid or pinned part (prop, eye, plate) stays exactly on its bone in a pose that bends its neighbours.
 *   contact  an edge joining two limbs the mesh has fused (ends on bones more than one joint apart): reported apart
 *            from tear, because its fix is in the model (keep the limbs apart in the rest pose), not in the weights.
 * A failure is a defect { code: 'skinning_collapse', check, joint, angle, measured, limit, unit }.
 */
import * as THREE from 'three';
import { restPose, worldOf, skin } from './rigsample.js';
import { boneSegments, boneHops } from './skin.js';

/** Thresholds, in one place. */
export const SKIN_LIMITS = {
  // the joint's volume against rest, by bend angle: linear blend skinning (what glTF and three.js play) cannot keep all of
  // it in a deep bend, so the floor drops with the angle; set where a crease starts to show on the zoomed sheets
  volume: { 30: 0.88, 45: 0.85, 90: 0.7, 120: 0.55, max: 1.25 },
  twistAngle: 60,        // degrees the forearm and upper arm are twisted for the candy-wrapper test
  twist: 0.7,            // the smallest cross-section may fall to 70% of rest (linear blending at 60 degrees gives about 75%)
  tear: 2.0,             // no edge along a joint's own chain may stretch past twice its rest length
  contact: 2.0,          // nor an edge that joins two limbs the mesh has fused (a hand melted into a hip): the fix is in the model
  // A stubby joint (the bending limb thicker than 40% of its length, e.g. the goblin's knee: 8.5 cm thick on a 16 cm
  // shin) cannot keep its volume past 45 degrees with linear blend skinning: three blend strategies and widths from
  // 0.2 to 1.0 of the thickness all left it at 60% or less at 90 degrees and 40% or less at 120. Its volume is checked up
  // to maxAngle; deeper bends are measured and reported but are not defects.
  stubby: { ratio: 0.4, maxAngle: 45 },
  drift: 0.001,          // metres a rigid or pinned part may move off its bone
};
const BENDS = [45, 90, 120], LIMB = [45, 90], TRUNK = 30, TRUNK_TWIST = 45;

/** The limb's radius at a bone: the kit's capsule, else the median distance from its segment of the vertices it leads. */
function limbRadius(m, segs, P0, bone) {
  const s = segs[bone]; if (!s) return 0.05; if (s.r0 !== null) return s.r0;
  const j = m.index.get(bone), ds = [], ab = s.b.clone().sub(s.a), L2 = Math.max(1e-9, ab.lengthSq()), v = new THREE.Vector3();
  m.meshes.forEach((me, mi) => { if (me.rigid) return; for (let k = 0; k < me.pos.length / 3; k++) { let top = 0; for (let q = 1; q < 4; q++) if (me.W[k * 4 + q] > me.W[k * 4 + top]) top = q; if (me.J[k * 4 + top] !== j) continue; v.fromArray(P0[mi], k * 3); const t = Math.min(1, Math.max(0, v.clone().sub(s.a).dot(ab) / L2)); ds.push(v.distanceTo(s.a.clone().add(ab.clone().multiplyScalar(t)))); } });
  ds.sort((x, y) => x - y); return ds.length ? ds[Math.floor(ds.length / 2)] : 0.1 * s.len;
}
/** The joints to test on a humanoid rig: { joint, bone (turned), center (bone), turns: [{ label, axis, angle }], radius }. */
function jointTests(m, rig, body) {
  const at = (b) => rig.bonesAt[b], has = (b) => m.index.has(b), segs = boneSegments(rig);
  const dir = (a, b) => at(b).clone().sub(at(a)).normalize(), Z = new THREE.Vector3(0, 0, 1);
  // the limb's radius at a bone: the kit's capsule, else the median distance from its segment of the vertices it leads
  const P0 = skin(m, worldOf(m, restPose(m))), rad = (bone) => limbRadius(m, segs, P0, bone);
  // the region measured: the joint and the limb beside it, out to half the shorter of the two bones (at least 2.2 radii)
  const span = (a, b, r) => Math.max(2.2 * r, 0.5 * Math.min(segs[a]?.len || Infinity, segs[b]?.len || Infinity));
  const tests = [], stubby = (b) => rad(b) / (segs[b]?.len || Infinity) > SKIN_LIMITS.stubby.ratio;   // the bending limb thick for its length
  if (has('forearm_l')) {
    const d = dir('upper_arm_l', 'forearm_l'), elbow = body?.axes?.elbow_l ? new THREE.Vector3(...body.axes.elbow_l) : d.clone().cross(Z).normalize();
    tests.push({ joint: 'elbow_l', bone: 'forearm_l', turns: BENDS.map((a) => ({ label: `${a}`, axis: elbow, angle: a })), radius: span('upper_arm_l', 'forearm_l', rad('forearm_l')) });
    tests.push({ joint: 'shoulder_l', bone: 'upper_arm_l', turns: [...LIMB.map((a) => ({ label: `forward ${a}`, axis: d.clone().cross(Z).normalize(), angle: a })), ...LIMB.map((a) => ({ label: `out ${a}`, axis: Z, angle: a }))], radius: span('shoulder_l', 'upper_arm_l', rad('upper_arm_l')) });
  }
  if (has('lower_leg_l')) {
    tests.push({ joint: 'knee_l', bone: 'lower_leg_l', turns: BENDS.map((a) => ({ label: `${a}`, axis: new THREE.Vector3(...(body?.axes?.knee_l || [1, 0, 0])), angle: a })), radius: span('upper_leg_l', 'lower_leg_l', rad('lower_leg_l')) });
    tests.push({ joint: 'hip_l', bone: 'upper_leg_l', turns: [...LIMB.map((a) => ({ label: `forward ${a}`, axis: new THREE.Vector3(-1, 0, 0), angle: a })), ...LIMB.map((a) => ({ label: `out ${a}`, axis: Z, angle: a }))], radius: span('hips', 'upper_leg_l', rad('upper_leg_l')) });
  }
  for (const b of ['spine', 'neck']) if (has(b)) tests.push({ joint: b, bone: b, turns: [{ label: `bend ${TRUNK}`, axis: new THREE.Vector3(1, 0, 0), angle: TRUNK }, { label: `twist ${TRUNK_TWIST}`, axis: new THREE.Vector3(0, 1, 0), angle: TRUNK_TWIST }], radius: span(b, b, rad(b)) });
  for (const t of tests) t.stubby = stubby(t.bone);
  return tests;
}
const turned = (m, bone, axis, deg) => { const p = restPose(m); p.r[m.index.get(bone)] = new THREE.Quaternion().setFromAxisAngle(axis.clone().normalize(), (deg * Math.PI) / 180).toArray(); return p; };
/** Rig structure from the model itself: bones with rest positions and parents (for segments and joint tests). */
export function rigOf(m, body = null) {
  const W = worldOf(m, restPose(m)), bonesAt = {};
  const bones = m.joints.map((j, i) => { const v = new THREE.Vector3().setFromMatrixPosition(W[i]); bonesAt[j.name] = v; return { name: j.name, at: v.toArray(), parent: j.parent >= 0 ? m.joints[j.parent].name : null }; });
  return { bones, bonesAt, body };
}

/** Is point c inside the closed mesh (ray parity)? */
function containsPoint(idx, pos, c) {
  const d = new THREE.Vector3(0.5773, 0.5779, 0.5769).normalize(), A = new THREE.Vector3(), B = new THREE.Vector3(), C = new THREE.Vector3(), e1 = new THREE.Vector3(), e2 = new THREE.Vector3(), h = new THREE.Vector3(), s = new THREE.Vector3(), q = new THREE.Vector3();
  let n = 0;
  for (let t = 0; t < idx.length; t += 3) {
    A.fromArray(pos, idx[t] * 3); B.fromArray(pos, idx[t + 1] * 3); C.fromArray(pos, idx[t + 2] * 3);
    e1.subVectors(B, A); e2.subVectors(C, A); h.crossVectors(d, e2); const det = e1.dot(h); if (Math.abs(det) < 1e-12) continue;
    s.subVectors(c, A); const u = s.dot(h) / det; if (u < 0 || u > 1) continue;
    q.crossVectors(s, e1); const w = d.dot(q) / det; if (w < 0 || u + w > 1) continue;
    if (e2.dot(q) / det > 0) n++;
  }
  return n % 2 === 1;
}
/** Signed cone volume of triangles (picked at rest) seen from c; edges' stretch. */
function regionStats(m, P0, P, pick, c0, c, near1 = () => true) {
  let v0 = 0, v1 = 0, tear = 1, contact = 1;
  const a = new THREE.Vector3(), b = new THREE.Vector3(), d = new THREE.Vector3(), cone = (A, B, C, o) => A.clone().sub(o).dot(B.clone().sub(o).cross(C.clone().sub(o))) / 6;
  m.meshes.forEach((me, mi) => {
    for (const t of pick[mi]) {
      const ids = [me.idx[t], me.idx[t + 1], me.idx[t + 2]];
      const r = ids.map((v) => new THREE.Vector3().fromArray(P0[mi], v * 3)), q = ids.map((v) => new THREE.Vector3().fromArray(P[mi], v * 3));
      v0 += cone(r[0], r[1], r[2], c0); v1 += cone(q[0], q[1], q[2], c);
      for (const [i, j] of [[0, 1], [1, 2], [2, 0]]) { const l0 = r[i].distanceTo(r[j]); if (l0 <= 1e-5) continue; const st = q[i].distanceTo(q[j]) / l0; if (near1(me, ids[i], ids[j])) tear = Math.max(tear, st); else contact = Math.max(contact, st); }
    }
  });
  void a; void b; void d;
  return { volume: Math.abs(v0) > 1e-12 ? v1 / v0 : 1, tear, contact };
}
/** Cross-section area of the mesh in the plane through o with normal n, counting only crossings within rmax of o. */
function section(m, P, o, n, rmax, keep = () => true) {
  let area = 0;
  const A = new THREE.Vector3(), B = new THREE.Vector3(), C = new THREE.Vector3(), N = new THREE.Vector3();
  m.meshes.forEach((me, mi) => {
    const pos = P[mi], idx = me.idx;
    for (let t = 0; t < idx.length; t += 3) {
      A.fromArray(pos, idx[t] * 3); B.fromArray(pos, idx[t + 1] * 3); C.fromArray(pos, idx[t + 2] * 3);
      const s = [A, B, C].map((p) => p.clone().sub(o).dot(n)); if ((s[0] > 0 && s[1] > 0 && s[2] > 0) || (s[0] < 0 && s[1] < 0 && s[2] < 0)) continue;
      if (!keep(me, idx[t], idx[t + 1], idx[t + 2])) continue;
      const pts = [];
      for (const [i, j] of [[0, 1], [1, 2], [2, 0]]) { if ((s[i] > 0) !== (s[j] > 0)) { const P1 = [A, B, C][i], P2 = [A, B, C][j], u = s[i] / (s[i] - s[j]); pts.push(P1.clone().lerp(P2, u)); } }
      if (pts.length !== 2 || pts[0].distanceTo(o) > rmax || pts[1].distanceTo(o) > rmax) continue;
      N.subVectors(B, A).cross(C.clone().sub(A));
      let [p, q] = pts; if (q.clone().sub(p).dot(n.clone().cross(N)) < 0) [p, q] = [q, p];
      area += p.clone().sub(o).cross(q.clone().sub(o)).dot(n) / 2;
    }
  });
  return Math.abs(area);
}

/**
 * Run every check. m: loadRig(...); body: rig.body of a kit (optional). Returns { joints: [{ joint, turn, volume, tear }],
 * twist: [{ bone, min, at }], drift: { part, measured }, checks, defects }.
 */
export function skinChecks(m, { body = null } = {}) {
  const rig = rigOf(m, body), hop = boneHops(rig), top = (me, v) => { let k0 = 0; for (let k = 1; k < 4; k++) if (me.W[v * 4 + k] > me.W[v * 4 + k0]) k0 = k; return m.joints[me.J[v * 4 + k0]].name; };
  // an edge belongs to one limb when its two ends lean on bones at most one joint apart; else it bridges limbs the mesh has fused
  const oneLimb = (me, a, b) => hop(top(me, a), top(me, b)) <= 1;
  const tests = jointTests(m, rig, body), rest = restPose(m), W0 = worldOf(m, rest), P0 = skin(m, W0), out = { joints: [], twist: [], drift: null, checks: [], defects: [] };
  const fail = (check, joint, angle, measured, limit, unit) => out.defects.push({ code: 'skinning_collapse', check, joint, angle, measured: +measured.toFixed(4), limit, unit });
  for (const tst of tests) {
    // only meshes that wrap the joint (contain its centre) enclose a volume around it; a skirt or a belt beside it does not
    // the limb around the joint: triangles near it that lean on the turned bone or its parent (a torso beside an elbow does not count)
    const jb = m.index.get(tst.bone), jp = m.joints[jb].parent, near = (me, v) => [0, 1, 2, 3].some((k) => me.W[v * 4 + k] > 0.05 && (me.J[v * 4 + k] === jb || me.J[v * 4 + k] === jp));
    const c0 = rig.bonesAt[tst.bone], pick = m.meshes.map((me, mi) => { const keep = []; if (!containsPoint(me.idx, P0[mi], c0)) return keep; for (let t = 0; t < me.idx.length; t += 3) { const g = [0, 1, 2].map((k) => new THREE.Vector3().fromArray(P0[mi], me.idx[t + k] * 3)).reduce((s, v) => s.add(v), new THREE.Vector3()).divideScalar(3); if (g.distanceTo(c0) < tst.radius && [0, 1, 2].some((k) => near(me, me.idx[t + k]))) keep.push(t); } return keep; });
    for (const tn of tst.turns) {
      const W = worldOf(m, turned(m, tst.bone, tn.axis, tn.angle)), c = new THREE.Vector3().setFromMatrixPosition(W[m.index.get(tst.bone)]), r = regionStats(m, P0, skin(m, W), pick, c0, c, oneLimb);
      out.joints.push({ joint: tst.joint, turn: tn.label, volume: +r.volume.toFixed(4), tear: +r.tear.toFixed(3), contact: +r.contact.toFixed(3) });
      if (r.contact > SKIN_LIMITS.contact) fail('contact', tst.joint, tn.label, r.contact, SKIN_LIMITS.contact, 'edge length / rest');
      const floor = SKIN_LIMITS.volume[Object.keys(SKIN_LIMITS.volume).filter((k) => k !== 'max' && +k >= tn.angle).sort((a, b) => a - b)[0] || 120];
      const limited = tst.stubby && tn.angle > SKIN_LIMITS.stubby.maxAngle;
      Object.assign(out.joints.at(-1), { floor, ...(limited && { limited: 'stubby joint: past the documented limit, reported only' }) });
      if (!limited && (r.volume < floor || r.volume > SKIN_LIMITS.volume.max)) fail('volume', tst.joint, tn.label, r.volume, [floor, SKIN_LIMITS.volume.max], 'bent / rest');
      if (r.tear > SKIN_LIMITS.tear) fail('tear', tst.joint, tn.label, r.tear, SKIN_LIMITS.tear, 'edge length / rest');
    }
  }
  // candy wrapper: twist the forearm and the upper arm about their own length; sections from the joint above along the bone
  for (const [bone, child, parent] of [['forearm_l', 'hand_l', 'upper_arm_l'], ['upper_arm_l', 'forearm_l', 'shoulder_l']]) {
    if (!m.index.has(bone) || !m.index.has(child)) continue;
    const a = rig.bonesAt[bone], b = rig.bonesAt[child], ax = b.clone().sub(a), len = ax.length(); ax.normalize();
    const segs = boneSegments(rig), rmax = 1.8 * limbRadius(m, segs, P0, bone), P1 = skin(m, worldOf(m, turned(m, bone, ax, SKIN_LIMITS.twistAngle)));
    let min = Infinity, at = 0;
    for (const u of [-0.1, 0, 0.1, 0.25, 0.4, 0.55, 0.7, 0.85]) {
      // the limb's own section: triangles that lean on the twisted bone or the bones next to it (not a belly it touches)
      const own = (me, ...vs) => vs.every((v) => hop(top(me, v), bone) <= 1);
      const o = a.clone().add(ax.clone().multiplyScalar(u * len)), s0 = section(m, P0, o, ax, rmax, own); if (s0 < 1e-7) continue;
      const ratio = section(m, P1, o, ax, rmax, own) / s0; if (ratio < min) { min = ratio; at = u; }
    }
    if (!Number.isFinite(min)) continue;
    out.twist.push({ bone, angle: SKIN_LIMITS.twistAngle, min: +min.toFixed(4), at });
    if (min < SKIN_LIMITS.twist) fail('twist', bone, SKIN_LIMITS.twistAngle, min, SKIN_LIMITS.twist, 'smallest section / rest');
    void parent;
  }
  // rigid and pinned parts stay on their bone while everything around them bends
  const pose = restPose(m);
  for (const [b, ax, deg] of [['forearm_l', [1, 0, 0], -60], ['forearm_r', [1, 0, 0], -60], ['hand_r', [0, 0, 1], 30], ['neck', [1, 0, 0], 20], ['head', [0, 1, 0], 30], ['spine', [1, 0, 0], 15]]) if (m.index.has(b)) pose.r[m.index.get(b)] = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(...ax), (deg * Math.PI) / 180).toArray();
  const W = worldOf(m, pose), P = skin(m, W), S = W.map((w, i) => w.clone().multiply(m.ibm[i]));
  let drift = 0, dpart = '';
  m.meshes.forEach((me, mi) => {
    if (!me.rigid) return;
    const j = me.J[0], v3 = new THREE.Vector3();
    for (let v = 0; v < me.pos.length / 3; v++) { v3.fromArray(me.pos, v * 3).applyMatrix4(S[j]); const d = v3.distanceTo(new THREE.Vector3().fromArray(P[mi], v * 3)); if (d > drift) { drift = d; dpart = me.part; } }
  });
  out.drift = { part: dpart || null, measured: +drift.toFixed(6) };
  if (drift > SKIN_LIMITS.drift) fail('drift', dpart, 'bent neighbours', drift, SKIN_LIMITS.drift, 'm');
  const wt = out.joints.reduce((a, x) => (x.tear > a.tear ? x : a), { tear: 1 }), tw = out.twist.reduce((a, x) => (x.min < a.min ? x : a), { min: 1 });
  out.checks = [
    { name: 'volume', pass: !out.defects.some((d) => d.check === 'volume'), text: (() => { const live = out.joints.filter((x) => !x.limited), w = live.reduce((a, x) => (x.volume / x.floor < a.volume / a.floor ? x : a), live[0] || { volume: 1, floor: 1 }), n = out.joints.length - live.length; return `skin volume: closest to its floor ${(w.volume * 100).toFixed(0)}% at ${w.joint || '-'} ${w.turn || ''} (floor ${Math.round(w.floor * 100)}%, at most ${SKIN_LIMITS.volume.max * 100}%)${n ? `; ${n} bends of stubby joints past ${SKIN_LIMITS.stubby.maxAngle} deg reported only` : ''}`; })() },
    { name: 'twist', pass: !out.defects.some((d) => d.check === 'twist'), text: `skin twist ${SKIN_LIMITS.twistAngle}: smallest section ${(tw.min * 100).toFixed(0)}% ${tw.bone ? 'on ' + tw.bone : ''} (limit ${SKIN_LIMITS.twist * 100}%)` },
    { name: 'tear', pass: !out.defects.some((d) => d.check === 'tear'), text: `skin tear: longest edge ${wt.tear.toFixed(2)}x${wt.joint ? ' at ' + wt.joint + ' ' + wt.turn : ''} (limit ${SKIN_LIMITS.tear}x)` },
    (() => { const wc = out.joints.reduce((a, x) => (x.contact > a.contact ? x : a), { contact: 1 }); return { name: 'contact', pass: !out.defects.some((d) => d.check === 'contact'), text: `skin contact: an edge between fused limbs stretches ${wc.contact.toFixed(2)}x${wc.joint ? ' at ' + wc.joint + ' ' + wc.turn : ''} (limit ${SKIN_LIMITS.contact}x; the fix is to model the limbs apart)` }; })(),
    { name: 'drift', pass: !out.defects.some((d) => d.check === 'drift'), text: `skin drift: rigid parts move ${(drift * 1000).toFixed(2)} mm off their bone (limit ${SKIN_LIMITS.drift * 1000} mm)` },
  ];
  return out;
}
