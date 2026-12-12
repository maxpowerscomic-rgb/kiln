#!/usr/bin/env node
/**
 * node scripts/retarget.js <source.glb> <clip> [--as=name] [--fps=30] [--arms=1] [--map=kaykit] > clip.json
 *
 * Retarget one clip of a skinned humanoid GLB (first map: KayKit's Adventurers rig, e.g. Knight.glb) onto Kiln's
 * humanoid bones, and print it as a Kiln keyframe clip (src/clips.js format: degrees per frame, linear) that can be
 * pasted into a rig sidecar's "clips" block. The source file is only read; nothing is copied.
 *
 * Method: for each mapped bone, its change of world rotation from the source's rest pose, D(t) = W(t) * W(rest)^-1,
 * becomes the Kiln bone's world rotation (Kiln bones rest unrotated). Arms get a rest-pose correction C, the turn
 * from Kiln's A-pose arm to the source's rest arm (KayKit rests in a T-pose), so the arm points where the source's
 * arm points: world = D(t) * C. --arms=0..1 blends that correction (0 = no correction: the source's arm change is
 * applied to the A-pose arm). Hips height changes are scaled by the ratio of hip heights. Bones the source has
 * beyond the map (elbows, knees, toes, fingers) are dropped: Kiln's rigid characters may not have them.
 *
 * Before using a source: its pack's licence file must be found and quoted in third_party/manifest.json.
 */
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import * as THREE from 'three';

const [src, clipName] = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const flags = Object.fromEntries(process.argv.slice(2).filter((a) => a.startsWith('--')).map((a) => { const [k, v] = a.slice(2).split('='); return [k, v ?? true]; }));
if (!src || !clipName) { console.error('usage: node scripts/retarget.js <source.glb> <clip> [--as=name] [--fps=30] [--arms=1] [--hips=0.28] [--drop=foot_l,foot_r] [--rest=a,b,c] > clip.json'); process.exit(2); }
const fps = +(flags.fps || 30), armK = flags.arms === undefined ? 1 : +flags.arms;

// source bone -> Kiln bone, and Kiln's own parents (for local rotations)
const MAPS = {
  kaykit: { hips: 'hips', chest: 'spine', head: 'head', 'upperarm.l': 'upper_arm_l', 'upperarm.r': 'upper_arm_r', 'hand.l': 'hand_l', 'hand.r': 'hand_r', 'upperleg.l': 'upper_leg_l', 'upperleg.r': 'upper_leg_r', 'foot.l': 'foot_l', 'foot.r': 'foot_r' },
};
const map = { ...MAPS[flags.map || 'kaykit'] };
// --drop=foot_l,foot_r leaves Kiln bones out (their parts then simply follow their parent)
for (const b of String(flags.drop || '').split(',').filter(Boolean)) for (const [s, k] of Object.entries(map)) if (k === b) delete map[s];
const PARENT = { hips: null, spine: 'hips', head: 'spine', upper_arm_l: 'spine', upper_arm_r: 'spine', hand_l: 'upper_arm_l', hand_r: 'upper_arm_r', upper_leg_l: 'hips', upper_leg_r: 'hips', foot_l: 'upper_leg_l', foot_r: 'upper_leg_r' };
// Kiln A-pose arm directions (shoulder -> hand) for the rest correction; tb_buddy's by default, --rest=x,y,z for the left arm
const restL = new THREE.Vector3(...(flags.rest ? flags.rest.split(',').map(Number) : [0.185, -0.225, 0.055])).normalize();
const kilnHips = +(flags.hips || 0.28);

const doc = await new NodeIO().registerExtensions(ALL_EXTENSIONS).read(src), root = doc.getRoot();
const anim = root.listAnimations().find((a) => a.getName() === clipName);
if (!anim) { console.error(`no clip "${clipName}"; it has: ${root.listAnimations().map((a) => a.getName()).join(', ')}`); process.exit(1); }
// a THREE copy of the node tree at rest
const objs = new Map();
for (const n of root.listNodes()) { const o = new THREE.Object3D(); o.name = n.getName(); o.position.fromArray(n.getTranslation()); o.quaternion.fromArray(n.getRotation()); o.scale.fromArray(n.getScale()); objs.set(n, o); }
const scene = new THREE.Object3D();
for (const n of root.listNodes()) { const p = n.getParentNode(); (p && objs.has(p) ? objs.get(p) : scene).add(objs.get(n)); }
const byName = new Map([...objs.values()].map((o) => [o.name, o]));
for (const s of Object.keys(map)) if (!byName.has(s)) { console.error(`source has no bone "${s}"`); process.exit(1); }
const rest = new Map([...objs.values()].map((o) => [o, { p: o.position.clone(), q: o.quaternion.clone(), s: o.scale.clone() }]));
scene.updateMatrixWorld(true);
const worldQ = (o) => o.getWorldQuaternion(new THREE.Quaternion());
const restW = Object.fromEntries(Object.keys(map).map((s) => [s, worldQ(byName.get(s))]));
const hipsRestY = byName.get('hips').getWorldPosition(new THREE.Vector3()).y, hipsRest = byName.get('hips').getWorldPosition(new THREE.Vector3());
// rest correction for each arm: Kiln's A-pose arm direction -> the source's rest arm direction (upper arm -> hand)
const srcDir = (side) => byName.get(`hand.${side}`).getWorldPosition(new THREE.Vector3()).sub(byName.get(`upperarm.${side}`).getWorldPosition(new THREE.Vector3())).normalize();
const C = {
  l: new THREE.Quaternion().slerp(new THREE.Quaternion().setFromUnitVectors(restL, srcDir('l')), armK),
  r: new THREE.Quaternion().slerp(new THREE.Quaternion().setFromUnitVectors(restL.clone().setX(-restL.x), srcDir('r')), armK),
};
// sample the source clip (LINEAR, STEP, CUBICSPLINE values)
const chans = anim.listChannels().map((ch) => { const s = ch.getSampler(); return { o: objs.get(ch.getTargetNode()), path: ch.getTargetPath(), t: s.getInput().getArray(), v: s.getOutput().getArray(), n: s.getOutput().getElementSize(), interp: s.getInterpolation() }; });
const duration = Math.max(...chans.map((c) => c.t[c.t.length - 1]));
function evalChan(c, t) {
  const T = c.t, n = c.n, cubic = c.interp === 'CUBICSPLINE', val = (i) => Array.from(c.v.slice((cubic ? i * 3 + 1 : i) * n, (cubic ? i * 3 + 1 : i) * n + n));
  if (t <= T[0]) return val(0); if (t >= T[T.length - 1]) return val(T.length - 1);
  let i = 1; while (T[i] < t) i++;
  const u = c.interp === 'STEP' ? 0 : (t - T[i - 1]) / (T[i] - T[i - 1]), a = val(i - 1), b = val(i);
  if (c.path === 'rotation') return new THREE.Quaternion().fromArray(a).slerp(new THREE.Quaternion().fromArray(b), u).toArray();
  return a.map((x, k) => x + (b[k] - x) * u);
}
const frames = Math.max(1, Math.round(duration * fps)), tracks = Object.fromEntries(Object.values(map).map((b) => [b, []])), hipsPos = [];
const prevE = {};
for (let i = 0; i <= frames; i++) {
  const t = (duration * i) / frames;
  for (const [o, r] of rest) { o.position.copy(r.p); o.quaternion.copy(r.q); o.scale.copy(r.s); }
  for (const c of chans) { const v = evalChan(c, t); if (c.path === 'rotation') c.o.quaternion.fromArray(v); else if (c.path === 'translation') c.o.position.fromArray(v); else if (c.path === 'scale') c.o.scale.fromArray(v); }
  scene.updateMatrixWorld(true);
  const W = {};
  for (const [s, b] of Object.entries(map)) {
    const D = worldQ(byName.get(s)).multiply(restW[s].clone().invert());
    const side = /_([lr])$/.exec(b)?.[1];
    W[b] = /^(upper_arm|hand)_/.test(b) ? D.multiply(C[side]) : D;
  }
  for (const b of Object.keys(W)) {
    let up = PARENT[b]; while (up && !W[up]) up = PARENT[up];      // a dropped parent: hang from the next one up
    const local = up ? W[up].clone().invert().multiply(W[b]) : W[b].clone();
    const e = new THREE.Euler().setFromQuaternion(local, 'XYZ'), deg = [e.x, e.y, e.z].map((r) => (r * 180) / Math.PI);
    if (prevE[b]) for (let k = 0; k < 3; k++) { while (deg[k] - prevE[b][k] > 180) deg[k] -= 360; while (deg[k] - prevE[b][k] < -180) deg[k] += 360; }
    prevE[b] = deg; tracks[b].push([+t.toFixed(4), { x: +deg[0].toFixed(2), y: +deg[1].toFixed(2), z: +deg[2].toFixed(2) }, 'linear']);
  }
  const hp = byName.get('hips').getWorldPosition(new THREE.Vector3()).sub(hipsRest).multiplyScalar(kilnHips / hipsRestY);
  hipsPos.push([+t.toFixed(4), { x: +hp.x.toFixed(4), y: +hp.y.toFixed(4), z: +hp.z.toFixed(4) }, 'linear']);
}
// the source loops: make the last frame the first exactly, so the Kiln clip closes without a jump
for (const k of [hipsPos, ...Object.values(tracks)]) k[k.length - 1][1] = { ...k[0][1] };
const out = { duration: +duration.toFixed(4), loop: true, ease: 'linear', fps, source: { file: src.split('/').slice(-1)[0], clip: clipName, method: `world-delta retarget, arm rest correction ${armK}` }, tracks: { 'hips.pos': hipsPos, ...tracks } };
console.log(JSON.stringify({ [flags.as || clipName.toLowerCase()]: out }));
