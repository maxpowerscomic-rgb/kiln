// Stage 4b: procedural clips with leg IK (src/clipgen.js), the additive clip fields, the numeric motion checks
// (src/motioncheck.js) and tb_buddy's waddle walk. Node only; builds go to a temp folder, never out/.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { ROOT } from './golden-lib.js';
import { buildAsset } from '../src/build.js';
import { exportGLB } from '../src/export.js';
import { rigSpec, makeRig, mergeRig } from '../src/rig.js';
import { readClips, bakeClips } from '../src/clips.js';
import { humanoidClips, CLIP_NAMES, solveLeg } from '../src/clipgen.js';
import { loadRig, clipPose, worldOf } from '../src/rigsample.js';
import { checkClip, checkAll, LIMITS } from '../src/motioncheck.js';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kiln-clipgen-'));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));
const env = { ...process.env, KILN_OUT_DIR: tmp, KILN_CACHE_DIR: path.join(ROOT, 'test', '.cache') };
const cli = new Map();
/** `kiln build <id> --rig --no-sheet` into the temp folder; returns { m, body, contract }. */
async function rigged(id) {
  if (!cli.has(id)) {
    try { execFileSync(process.execPath, [path.join(ROOT, 'bin', 'kiln.js'), 'build', id, '--rig', '--no-sheet'], { cwd: ROOT, env, stdio: 'pipe' }); } catch (e) { assert.fail(`${id}: ${e.stdout}\n${e.stderr}`); }
    const contract = JSON.parse(fs.readFileSync(path.join(tmp, id + '.rig.contract.json'), 'utf8'));
    cli.set(id, { m: await loadRig(path.join(tmp, id + '.rig.glb')), body: contract.rig.body || null, contract });
  }
  return cli.get(id);
}
/** A kit body (1.5 m) with extra hand-written clips merged over its rig as meta.rig would be; the body is built once for the file. */
let body15;
async function withClips(clips, name = 'cg_' + Object.keys(clips)[0]) {
  if (!body15) {
    const f = path.join(tmp, 'cg_body.kiln.js');
    fs.writeFileSync(f, `export const meta = { name: 'cg_body', budget: 4000 };\nexport default ({ parts }) => parts.humanoid({ height: 1.5, clips: { only: ['idle'] } });`);
    body15 = await buildAsset(f, { timeline: false, breakable: false });
  }
  const built = body15, spec = mergeRig(rigSpec(built), { clips }), rig = makeRig(built, spec), cl = readClips(spec.clips, rig);
  assert.deepEqual(cl.errors, []);
  const glb = path.join(tmp, name + '.rig.glb'); await exportGLB(built, glb, { rig, clips: bakeClips(cl.clips, rig) });
  return { m: await loadRig(glb), body: spec.body };
}
const fps = 30, frames = (D, fn) => Array.from({ length: Math.round(D * fps) + 1 }, (_, i) => { const t = (D * i) / Math.round(D * fps); return [t, fn(t), 'linear']; });
const failed = (r) => r.checks.filter((k) => !k.pass).map((k) => k.name);

const FULL = !!process.env.KILN_TEST_FULL, OPT_IN = !FULL && 'opt-in: npm run test:full';
test('clipgen (full): every one of the eight clips on kit_human and kit_gob passes every motion check', { skip: OPT_IN }, async () => {
  for (const id of ['kit_human', 'kit_gob']) {
    const { m, body } = await rigged(id);
    for (const r of checkAll(m, { body })) {
      assert.deepEqual(r.defects, [], `${id} ${r.clip}: ${r.checks.filter((k) => !k.pass).map((k) => k.text).join('; ')}`);
      assert.ok(r.checks.length >= 6, `${id} ${r.clip}: ${r.checks.length} checks ran`);
    }
  }
});

test('clipgen: kit_human and kit_gob carry all eight clips, and the walk passes every motion check', async () => {
  for (const id of ['kit_human', 'kit_gob']) {
    const { m, body, contract } = await rigged(id);
    assert.deepEqual(Object.keys(m.clips).sort(), [...CLIP_NAMES].sort(), id);
    for (const r of [checkClip(m, 'walk', { body })]) {
      assert.deepEqual(r.defects, [], `${id} ${r.clip}: ${r.checks.filter((k) => !k.pass).map((k) => k.text).join('; ')}`);
      assert.ok(r.checks.length >= 6, `${id} ${r.clip}: ${r.checks.length} checks ran`);
    }
    // the new clip fields reach the contract (additive) and the model
    const walk = contract.rig.clips.find((c) => c.name === 'walk');
    assert.equal(walk.rootMotion.mode, 'extracted'); assert.ok(walk.rootMotion.speed > 0.3 && walk.rootMotion.perCycle > 0.25, JSON.stringify(walk.rootMotion));
    assert.ok(walk.contacts.foot_l.length && walk.contacts.foot_r.length); assert.deepEqual(Object.keys(walk.events).sort(), ['footstep_l', 'footstep_r']);
    assert.deepEqual(contract.rig.clips.find((c) => c.name === 'jump').events.land.length, 1);
    assert.equal(contract.rig.clips.find((c) => c.name === 'death').loop, false);
    assert.equal(m.clips.run.extras.kind, 'run');
  }
});

test('clipgen: planted feet stay put to the millimetre, knees never straighten past reach or bend backwards', async () => {
  for (const id of ['kit_human', 'kit_gob']) {
    const { m, body } = await rigged(id);
    for (const clip of ['walk', 'run', 'idle', 'jump']) {
      const r = checkClip(m, clip, { body }), k = (n) => r.checks.find((c) => c.name === n);
      assert.ok(k('foot_slide').measured < 0.002, `${id} ${clip}: planted foot slides ${k('foot_slide').measured} m`);
      assert.ok(k('limb_inversion').measured < -1, `${id} ${clip}: knees and elbows always bend at least a degree the right way (${-k('limb_inversion').measured})`);
    }
  }
  // the clips follow the proportions: the goblin's short legs walk slower with shorter steps
  const h = (await rigged('kit_human')).contract.rig.clips.find((c) => c.name === 'walk'), g = (await rigged('kit_gob')).contract.rig.clips.find((c) => c.name === 'walk');
  assert.ok(g.rootMotion.perCycle < h.rootMotion.perCycle * 0.7 && g.duration < h.duration);
  assert.throws(() => humanoidClips({ bones: { hips: { at: [0, 1, 0] } } }), /body kit/);
  // a target out of reach: the leg stops short of straight (98.5% of its length), the knee still bent forward, never popping straight
  const rig = (await rigged('kit_human')).contract.rig, bones = Object.fromEntries(rig.bones.map((b) => [b.name, { at: b.at }])), kit = { bones, body: rig.body };
  const far = solveLeg(kit, 'l', [0.1, -0.5, 0.3]), near = solveLeg(kit, 'l', [0.1, 0.4, 0.05]);
  assert.equal(far.reached, false); assert.ok(far.kneeDeg > 15 && far.signX > 0, `out of reach: knee ${far.kneeDeg} deg`);
  assert.equal(near.reached, true); assert.ok(near.kneeDeg > 60 && near.signX > 0, `crouched: knee ${near.kneeDeg} deg`);
});

test('motion checks: each check trips on a deliberately bad clip and the clip that is fine passes', async () => {
  const both = { foot_l: [[0, 1]], foot_r: [[0, 1]] };
  const cases = [
    ['foot_slide', { duration: 1, loop: false, kind: 'idle', contacts: both, tracks: { upper_leg_l: [[0, { x: 0 }], [1, { x: -25 }, 'linear']] } }],
    ['ground', { duration: 1, loop: false, kind: 'idle', contacts: both, tracks: { 'hips.pos': [[0, { y: 0 }], [1, { y: -0.12 }, 'linear']] } }],
    ['floating', { duration: 1, loop: false, kind: 'idle', contacts: both, tracks: { 'hips.pos': [[0, { y: 0 }], [1, { y: 0.06 }, 'linear']] } }],
    ['body_ground', { duration: 1, loop: false, kind: 'death', tracks: { 'hips.pos': [[0, { y: 0 }], [1, { y: -0.9 }, 'linear']] } }],
    ['limb_inversion', { duration: 1, loop: false, kind: 'idle', tracks: { lower_leg_l: [[0, { x: 0 }], [1, { x: -40 }, 'linear']] } }],
    ['head_stability', { duration: 1, loop: false, kind: 'idle', tracks: { head: [[0, { x: 0 }], [1, { x: 35 }, 'linear']] } }],
    ['head_stability', { duration: 1, loop: false, kind: 'idle', tracks: { 'hips.pos': [[0, { x: 0 }], [1, { x: 0.15 }, 'linear']] } }],
    ['loop_seam', { duration: 1, loop: true, kind: 'idle', tracks: { upper_arm_l: [[0, { x: 0 }], [1, { x: 30 }, 'linear']] } }],
    ['loop_seam', { duration: 1, loop: true, kind: 'idle', tracks: { upper_arm_l: frames(1, (t) => ({ x: 120 * t * (1 - t) })) } }],
    ['clipping', { duration: 1, loop: false, kind: 'attack', tracks: { upper_arm_l: [[0, { z: 0 }], [1, { z: -80 }, 'linear']] } }],
    ['pop', { duration: 1, loop: false, kind: 'wave', tracks: { upper_arm_l: frames(1, (t) => ({ x: -20 * Math.sin(Math.PI * t) + (t > 0.49 && t < 0.52 ? -12 : 0) })) } }],   // one frame jumps 12 degrees
  ];
  for (const [i, [check, clip]] of cases.entries()) {
    const { m, body } = await withClips({ ['bad' + i]: clip }, 'cg_bad' + i), r = checkClip(m, 'bad' + i, { body });
    assert.ok(failed(r).includes(check), `bad clip ${i} should trip ${check}: ${r.checks.map((k) => `${k.pass ? 'ok' : 'FAIL'} ${k.text}`).join('; ')}`);
    const d = r.defects.find((x) => x.check === check);
    assert.equal(d.code, ['foot_slide', 'ground', 'floating', 'body_ground'].includes(check) ? 'animation_foot_slide' : 'animation_clipping');
    if (check !== 'pop') assert.ok(!failed(r).includes('pop') || i === 7, `bad clip ${i} is smooth, it should not trip pop`);
    for (const k of ['part', 'severity', 'measured', 'limit', 'clip', 'time']) assert.ok(d[k] !== undefined, k);
    if (i === 8) assert.ok(!r.checks.find((k) => k.text.startsWith('loop seam: last frame')).pass === false, 'the smooth arc closes its pose; only the turn reverses');
  }
  // the same body standing still passes everything
  const ok = await withClips({ still: { duration: 1, loop: true, kind: 'idle', contacts: both, tracks: { head: [[0, { y: 0 }], [0.5, { y: 4 }], [1, { y: 0 }]] } } }, 'cg_still');
  assert.deepEqual(failed(checkClip(ok.m, 'still', { body: ok.body })), []);
  assert.equal(LIMITS.footSlide, 0.02);
});


test('clip fields: bad contacts, events, rootMotion and kind are refused with a reason', () => {
  const rig = { bones: [{ name: 'root' }, { name: 'foot_l' }], rootMotion: 'in-place' };
  const bad = { a: { duration: 1, contacts: { foot_l: [[0.5, 2]] }, tracks: {} }, b: { duration: 1, events: { Hit: [0.2] }, tracks: {} }, c: { duration: 1, rootMotion: { mode: 'flying' }, tracks: {} }, d: { duration: 1, kind: 'Walk Fast', tracks: {} }, e: { duration: 1, events: { hit: [3] }, tracks: {} } };
  const r = readClips(bad, rig);
  for (const re of [/contacts\.foot_l/, /event name "Hit"/, /rootMotion/, /"kind"/, /event "hit" has a time outside/]) assert.ok(r.errors.some((e) => re.test(e)), `${re}: ${r.errors.join('; ')}`);
  const good = readClips({ g: { duration: 1, contacts: { foot_l: [[0, 1]], nope: [[0, 1]] }, events: { land: 0.5 }, rootMotion: { mode: 'extracted', velocity: [0, 0, 1] }, kind: 'walk', tracks: {} } }, rig);
  assert.deepEqual(good.errors, []); assert.deepEqual(good.clips[0].contacts, { foot_l: [[0, 1]] }); assert.deepEqual(good.clips[0].events, { land: [0.5] });
  assert.ok(good.warnings.some((w) => /nope/.test(w)));
});

test('kiln motion --quick and --pose: sheets and the numbers, no browser, into KILN_OUT_DIR only', async () => {
  await rigged('kit_gob');
  const run = (...a) => execFileSync(process.execPath, [path.join(ROOT, 'bin', 'kiln.js'), 'motion', 'kit_gob', ...a, '--no-build'], { cwd: ROOT, env, stdio: 'pipe' }).toString();
  const out = run('idle', '--quick');
  assert.match(out, /^ok {4}idle: 4 s, loops; \d+ checks, 0 failed/m);
  const sheet = path.join(tmp, 'kit_gob.idle.quick.png'), data = JSON.parse(fs.readFileSync(path.join(tmp, 'kit_gob.motion.json'), 'utf8'));
  assert.ok(fs.statSync(sheet).size < 400 * 1024); assert.equal(data[0].clip, 'idle'); assert.equal(data[0].pass, true); assert.ok(data[0].checks.length >= 8);
  assert.match(run('--pose=forearm_l.x=-90,lower_leg_l.x=90'), /pose forearm_l\.x=-90,lower_leg_l\.x=90/);
  assert.ok(fs.existsSync(path.join(tmp, 'kit_gob.pose.quick.png')));
  assert.ok(!fs.existsSync(path.join(ROOT, 'out', 'kit_gob.idle.quick.png')));
});

test('clipgen: the attack steps into the blow: the left foot lifts, lands forward for the strike, and comes back', async () => {
  const { m, contract } = await rigged('kit_human'), L = contract.rig.body.lengths.thigh + contract.rig.body.lengths.shin, j = m.index.get('foot_l');
  const at = (t) => { const e = worldOf(m, clipPose(m, 'attack', t))[j].elements; return [e[12], e[13], e[14]]; };
  const a0 = at(0), mid = at(0.28), hit = at(0.5), end = at(1.3);
  assert.ok(hit[2] - a0[2] > 0.2 * L, `foot forward ${hit[2] - a0[2]} at the hit`);
  assert.ok(mid[1] - a0[1] > 0.03 * L, `foot lifted ${mid[1] - a0[1]} while stepping`);
  assert.ok(Math.abs(end[2] - a0[2]) < 0.01, 'and back where it started');
  assert.deepEqual(m.clips.attack.extras.contacts.foot_l.length, 3);
});
