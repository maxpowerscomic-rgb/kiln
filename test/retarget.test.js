// Stage 4c: borrowed clips (src/retarget.js). The first tests build their own source skeleton (a T-pose with legs and
// arms half the kit's length) and prove rest-pose correction, length scaling and foot planting with numbers; they need
// nothing outside the repository. The last test reads the owner's KayKit pack and is skipped when it is not there.
// Builds go to a temp folder; nothing from the pack is written anywhere but there.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import * as THREE from 'three';
import { ROOT } from './golden-lib.js';
import { loadKit } from '../src/dsl.js';
import { makeParts } from '../src/parts.js';
import { sourceFromNodes, retargetClip, kaykitFile, KAYKIT_CLIPS, borrowClips } from '../src/retarget.js';
import { internals } from '../src/clipgen.js';
import { loadRig, clipPose, worldOf, skin } from '../src/rigsample.js';
import { checkClip } from '../src/motioncheck.js';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kiln-retarget-'));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));
const env = { ...process.env, KILN_OUT_DIR: tmp, KILN_CACHE_DIR: path.join(ROOT, 'test', '.cache') };
const { setup, fk, qE } = internals;
const kitRig = async () => { const k = await loadKit(); return makeParts(k).humanoid({ height: 1.75 }).rig; };

/** A small source: T-pose arms along +-X, straight legs, every length half the kit's; bones named like KayKit's. */
function source(clips) {
  const nodes = [], add = (name, parent, t, r = [0, 0, 0, 1]) => { const n = { ref: { name }, name, parent: parent && nodes.find((x) => x.name === parent).ref, t, r }; nodes.push(n); return n; };
  add('hips', null, [0, 0.46, 0]); add('spine', 'hips', [0, 0.1, 0]); add('chest', 'spine', [0, 0.12, 0]); add('head', 'chest', [0, 0.16, 0]);
  for (const [s, x] of [['l', 1], ['r', -1]]) {
    add(`upperarm.${s}`, 'chest', [x * 0.1, 0.1, 0]); add(`lowerarm.${s}`, `upperarm.${s}`, [x * 0.16, 0, 0]); add(`wrist.${s}`, `lowerarm.${s}`, [x * 0.13, 0, 0]); add(`hand.${s}`, `wrist.${s}`, [x * 0.05, 0, 0]);
    add(`upperleg.${s}`, 'hips', [x * 0.05, -0.02, 0]); add(`lowerleg.${s}`, `upperleg.${s}`, [0, -0.21, 0]); add(`foot.${s}`, `lowerleg.${s}`, [0, -0.2, 0]); add(`toes.${s}`, `foot.${s}`, [0, -0.03, 0.07]);
  }
  const ref = (name) => nodes.find((n) => n.name === name).ref;
  return { src: sourceFromNodes(nodes, Object.fromEntries(Object.entries(clips).map(([k, chans]) => [k, chans.map((c) => ({ ...c, node: ref(c.node), interp: 'LINEAR' }))]))), nodes };
}
const track = (node, fn, D = 1, fps = 30, path0 = 'rotation') => { const n = Math.round(D * fps), times = new Float32Array(n + 1), size = path0 === 'rotation' ? 4 : 3, values = new Float32Array((n + 1) * size); for (let i = 0; i <= n; i++) { times[i] = (D * i) / n; values.set(fn(times[i]), i * size); } return { node, path: path0, times, values }; };
const q = (x, y, z) => qE(x, y, z).toArray();
/** The kit pose of a retargeted clip at a frame: world positions of every bone. */
function kitFrame(rig, clip, i) {
  const g = setup(rig), local = new Map(); let hips = new THREE.Vector3();
  for (const [b, keys] of Object.entries(clip.tracks)) { const v = keys[i][1]; if (b === 'hips.pos') hips = new THREE.Vector3(v.x, v.y, v.z); else local.set(b, qE(v.x, v.y, v.z)); }
  return { W: fk(g.skel, local, hips), g, hips };
}

test('retarget: rest-pose correction: a T-pose source arm hanging 50 degrees down lands on the kit arm pointing the same way', async () => {
  const rig = await kitRig();
  const { src } = source({ arms: [track('upperarm.l', () => q(0, 0, -50)), track('upperarm.r', () => q(0, 0, 50)), track('lowerarm.l', () => q(0, 0, -30))] });
  const { clip } = retargetClip(src, 'arms', rig, { kind: 'idle' });
  const { W } = kitFrame(rig, clip, 5);
  src.pose('arms', 5 / 30);
  const wp = (n) => src.byName.get(n).getWorldPosition(new THREE.Vector3());
  for (const [a, b, ka, kb] of [['upperarm.l', 'lowerarm.l', 'upper_arm_l', 'forearm_l'], ['upperarm.r', 'lowerarm.r', 'upper_arm_r', 'forearm_r'], ['lowerarm.l', 'wrist.l', 'forearm_l', 'hand_l']]) {
    const sd = wp(b).sub(wp(a)).normalize(), kd = W.get(kb).pos.clone().sub(W.get(ka).pos).normalize();
    assert.ok(sd.angleTo(kd) < 0.5 * Math.PI / 180, `${ka}: ${(sd.angleTo(kd) * 180 / Math.PI).toFixed(2)} deg off the source's direction`);
  }
  // with no turn at all, the kit arm takes the source's rest pose: horizontal (a T-pose), whatever its own A-pose
  const still = retargetClip(source({ s: [track('hips', () => q(0, 0, 0))] }).src, 's', rig, { kind: 'idle' }).clip, k0 = kitFrame(rig, still, 0).W;
  const d = k0.get('forearm_l').pos.clone().sub(k0.get('upper_arm_l').pos).normalize();
  assert.ok(Math.abs(d.y) < 0.01 && d.x > 0.99, `rest arm ${d.toArray().map((x) => x.toFixed(3))}`);
});

test('retarget: limb-length scaling: the hips travel by the ratio of hip heights', async () => {
  const rig = await kitRig();
  const { src } = source({ bob: [track('hips', (t) => [0, 0.46 + 0.05 * Math.sin(Math.PI * t), 0.02 * t], 1, 30, 'translation')] });
  const { clip, report } = retargetClip(src, 'bob', rig, { kind: 'idle' });
  const g = setup(rig), srcHeight = 0.46 - (0.46 - 0.02 - 0.21 - 0.2 - 0.03), want = g.B('hips').y / srcHeight;   // hips above the toes
  assert.ok(Math.abs(report.hipsScale - want) < 1e-3, `${report.hipsScale} vs ${want}`);
  const mid = clip.tracks['hips.pos'][15][1], end = clip.tracks['hips.pos'].at(-1)[1];
  assert.ok(Math.abs(mid.y - 0.05 * want) < 0.02 * want, `hips up ${mid.y} (want about ${0.05 * want})`);   // lowered a little where the legs cannot reach
  assert.ok(Math.abs(end.z - 0.02 * want) < 1e-3, `hips forward ${end.z} (want ${0.02 * want})`);
});

test('retarget: foot planting: an in-place source gait gets contacts, a measured root speed, and planted feet that do not slide', async () => {
  const rig = await kitRig(), D = 1;
  // stance: a straight leg sweeps from 20 degrees forward to 20 back at an even rate (the foot moves back, in place);
  // swing: it comes forward again with the knee bent so the foot clears the ground
  const u = (s, t) => ((t / D + (s === 'l' ? 0 : 0.5)) % 1 + 1) % 1, sm = (x) => x * x * (3 - 2 * x);
  const hip = (s, t) => { const k = u(s, t); return k < 0.5 ? -20 + 80 * k : 20 - 40 * sm((k - 0.5) / 0.5); };
  const knee = (s, t) => { const k = u(s, t); return k < 0.5 ? 0 : 60 * Math.sin(Math.PI * (k - 0.5) / 0.5); };
  const legs = ['l', 'r'].flatMap((s) => [track(`upperleg.${s}`, (t) => q(hip(s, t), 0, 0), D), track(`lowerleg.${s}`, (t) => q(knee(s, t), 0, 0), D)]);
  const { src } = source({ walk: legs });
  const { clip, report } = retargetClip(src, 'walk', rig, { kind: 'walk', loop: true });
  assert.ok(clip.contacts.foot_l.length && clip.contacts.foot_r.length, JSON.stringify(clip.contacts));
  assert.equal(typeof clip.rootMotion, 'object'); assert.ok(clip.rootMotion.speed > 0.2 && clip.rootMotion.velocity[2] > 0, JSON.stringify(clip.rootMotion));
  // bake it into a real model of the kit and run the motion checks on it
  const f = path.join(tmp, 'rt_walk.kiln.js');
  fs.writeFileSync(f, `export const meta = { name: 'rt_walk', budget: 4000, rig: { clips: ${JSON.stringify({ walk: clip })} } };\nexport default ({ parts }) => parts.humanoid({ height: 1.75 });`);
  execFileSync(process.execPath, [path.join(ROOT, 'bin', 'kiln.js'), 'build', f, '--rig', '--no-sheet'], { cwd: ROOT, env, stdio: 'pipe' });
  const m = await loadRig(path.join(tmp, 'rt_walk.rig.glb')), body = JSON.parse(fs.readFileSync(path.join(tmp, 'rt_walk.rig.contract.json'), 'utf8')).rig.body;
  const r = checkClip(m, 'walk', { body }), slide = r.checks.find((k) => k.name === 'foot_slide');
  assert.ok(slide.measured < 0.003, `planted foot slides ${slide.measured} m`);
  assert.ok(r.checks.find((k) => k.name === 'ground').measured < 0.01);
  assert.equal(report.contacts.foot_l.length, clip.contacts.foot_l.length);
});

test('borrow: a missing pack is a plain warning and the build carries on without borrowed clips', async () => {
  const rig = await kitRig(), r = await borrowClips(rig, { from: 'kaykit', dir: path.join(tmp, 'no-such-pack') });
  assert.deepEqual(r.clips, {}); assert.match(r.warnings[0], /KayKit pack is not at .*KILN_KAYKIT_DIR/);
  const out = execFileSync(process.execPath, [path.join(ROOT, 'bin', 'kiln.js'), 'build', 'kit_gob', '--rig', '--no-sheet', '--borrow'], { cwd: ROOT, env: { ...env, KILN_KAYKIT_DIR: path.join(tmp, 'no-such-pack') }, stdio: 'pipe' }).toString();
  assert.match(out, /^ok {2}kit_gob/m); assert.match(out, /warn {2}borrow: the KayKit pack is not at/); assert.ok(!/clip {2}kk_/.test(out));
});

const pack = fs.existsSync(kaykitFile());
test('borrow (real KayKit pack): eight kk_ clips on kit_gob, the club stays in the hand, every clip checked', { skip: pack ? false : `the KayKit pack is not at ${kaykitFile()} (set KILN_KAYKIT_DIR)` }, async () => {
  execFileSync(process.execPath, [path.join(ROOT, 'bin', 'kiln.js'), 'build', 'kit_gob', '--rig', '--no-sheet', '--borrow'], { cwd: ROOT, env, stdio: 'pipe' });
  const m = await loadRig(path.join(tmp, 'kit_gob.rig.glb')), body = JSON.parse(fs.readFileSync(path.join(tmp, 'kit_gob.rig.contract.json'), 'utf8')).rig.body;
  const kk = Object.keys(m.clips).filter((c) => c.startsWith('kk_')).sort();
  assert.deepEqual(kk, Object.keys(KAYKIT_CLIPS).map((k) => 'kk_' + k).sort());
  const ci = m.meshes.findIndex((me) => me.part === 'club'), hj = m.index.get('hand_r');
  for (const c of kk) {
    const D = m.clips[c].duration, n = Math.round(D * 30); let d0 = null, drift = 0;
    for (let k = 0; k <= n; k += 3) {
      const W = worldOf(m, clipPose(m, c, (D * k) / n)), P = skin(m, W)[ci], h = new THREE.Vector3().setFromMatrixPosition(W[hj]), d = new THREE.Vector3(P[0], P[1], P[2]).distanceTo(h);
      if (d0 === null) d0 = d; drift = Math.max(drift, Math.abs(d - d0));
    }
    assert.ok(drift < 0.001, `${c}: the club moves ${drift} m against the hand`);
    const r = checkClip(m, c, { body }), get = (n2) => r.checks.find((k) => k.name === n2);
    // the acceptance line: no severe sliding or inversion (the other checks are reported, see docs/characters.md)
    if (get('foot_slide')) assert.ok(get('foot_slide').measured < 0.02, `${c}: slide ${get('foot_slide').measured}`);
    assert.ok(get('limb_inversion').measured < 3, `${c}: inversion ${get('limb_inversion').measured}`);
  }
  // nothing from the pack in tracked files: only the temp folder holds the retargeted clips
  assert.ok(!fs.readFileSync(path.join(ROOT, 'assets', 'kit_gob.kiln.js'), 'utf8').includes('kk_'));
});
