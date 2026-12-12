// The software renderer (src/softrender.js) and the CPU sampler under it (src/rigsample.js): no browser. A tiny rigged
// figure is built and exported into a temp folder; nothing is written to out/.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { PNG } from 'pngjs';
import { ROOT } from './golden-lib.js';
import { buildAsset } from '../src/build.js';
import { exportGLB } from '../src/export.js';
import { rigSpec, makeRig } from '../src/rig.js';
import { readClips, bakeClips } from '../src/clips.js';
import { loadRig, restPose, turnPose, clipPose, worldOf, skin } from '../src/rigsample.js';
import { canvas, drawFrame, poseSheet, quickSheet, parsePose, encode } from '../src/softrender.js';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kiln-softrender-'));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

// torso and legs below y = 0.6, a head above it that turns about z at the neck
const FIG = `export const meta = { name: 'sr_fig', budget: 4000, rig: { bones: { hips: { at: [0, 0.3, 0] }, head: { at: [0, 0.6, 0], parts: ['head'] } }, default: 'hips',
  clips: { nod: { duration: 1, kind: 'idle', contacts: { hips: [[0, 1]] }, tracks: { head: [[0, { z: 0 }], [0.5, { z: 40 }], [1, { z: 0 }]] } } } } };
export default ({ box, sphere, part }) => [
  part('badge', box(0.1, 0.1, 0.04).at(0, 0.3, 0.1), { swatch: 'red' }),          // drawn first, in front of the body: the z-buffer must keep it
  part('body', box(0.3, 0.6, 0.2), { swatch: 'teal' }),
  part('head', sphere(0.12, { seg: 12 }).at(0, 0.75, 0), { swatch: 'red' }),
];`;
let model;
async function fig() {
  if (model) return model;
  const f = path.join(tmp, 'sr_fig.kiln.js'); fs.writeFileSync(f, FIG);
  const built = await buildAsset(f, { timeline: false, breakable: false }), spec = rigSpec(built), rig = makeRig(built, spec), cl = readClips(spec.clips, rig);
  const glb = path.join(tmp, 'sr_fig.rig.glb'); await exportGLB(built, glb, { rig, clips: bakeClips(cl.clips, rig) });
  return (model = await loadRig(glb));
}
const read = (buf) => PNG.sync.read(buf);

test('rigsample: rest pose skins every vertex back onto the mesh; a turned bone moves only its parts; clips sample with their extras', async () => {
  const m = await fig(), rest = skin(m, worldOf(m, restPose(m)));
  m.meshes.forEach((me, i) => assert.ok(me.pos.every((v, k) => Math.abs(v - rest[i][k]) < 1e-5), me.part));
  const bent = skin(m, worldOf(m, turnPose(m, { head: [0, 0, 90] }))), moved = (i) => m.meshes[i].pos.some((v, k) => Math.abs(v - bent[i][k]) > 1e-4);
  assert.deepEqual(m.meshes.map((me, i) => [me.part, moved(i)]).sort(), [['badge', false], ['body', false], ['head', true]]);
  assert.equal(m.clips.nod.loop, true); assert.deepEqual(m.clips.nod.extras.contacts, { hips: [[0, 1]] }); assert.equal(m.clips.nod.extras.kind, 'idle');
  const mid = clipPose(m, 'nod', 0.5).r[m.index.get('head')];
  assert.ok(Math.abs(Math.abs(mid[2]) - Math.sin((20 * Math.PI) / 180)) < 1e-3, 'the head is turned 40 degrees half way');
  // between two baked frames the turn is interpolated, not held
  const zAt = (t) => Math.abs(clipPose(m, 'nod', t).r[m.index.get('head')][2]), f0 = zAt(3 / 30), f1 = zAt(4 / 30), half = zAt(3.5 / 30);
  assert.ok(half > Math.min(f0, f1) + 1e-5 && half < Math.max(f0, f1) - 1e-5, `${f0} < ${half} < ${f1}`);
  // colour comes from the palette atlas: the red head is redder than the teal body
  const avg = (i) => { const c = m.meshes[i].colors; let r = 0, g = 0; for (let k = 0; k < c.length; k += 3) { r += c[k]; g += c[k + 1]; } return r / g; };
  assert.ok(avg(m.meshes.findIndex((x) => x.part === 'head')) > 1.5 * avg(m.meshes.findIndex((x) => x.part === 'body')));
});

test('softrender: a turned head changes pixels only where the head is; the image has the asked size', async () => {
  const m = await fig(), a = read(poseSheet(m, {}, { views: ['front'], skeleton: false, title: 'x' })), b = read(poseSheet(m, { head: [0, 0, 60] }, { views: ['front'], skeleton: false, title: 'x' }));
  assert.equal(a.width, 220); assert.equal(a.height, 316);
  let top = 0, bottom = 0, firstDiff = Infinity;
  for (let y = 0; y < a.height; y++) for (let x = 0; x < a.width; x++) {
    const k = (y * a.width + x) * 4, d = a.data[k] !== b.data[k] || a.data[k + 1] !== b.data[k + 1] || a.data[k + 2] !== b.data[k + 2];
    if (!d) continue; firstDiff = Math.min(firstDiff, y);
    if (y < a.height * 0.45) top++; else bottom++;
  }
  assert.ok(top > 200, `the head region changed (${top} pixels)`);
  assert.equal(bottom, 0, 'the body and legs are pixel for pixel the same');
});

test('softrender: the origin lands on the ground line; parsePose reads bone.axis=degrees', async () => {
  const m = await fig(), cv = canvas(200, 300), ppm = 300, ground = 260;
  const { joints } = drawFrame(cv, m, restPose(m), { view: 'front', ppm, ground, cw: 200, ch: 300 });
  const root = joints[m.index.get('root')];
  assert.ok(Math.abs(root[0] - 100) < 1e-6 && Math.abs(root[1] - ground) < 1e-6, `root at ${root}`);
  // the lowest drawn pixel of the body sits on the ground row
  let lowest = -1; for (let y = 0; y < ground; y++) for (let x = 60; x < 140; x++) { const q = (y * 200 + x) * 4; if (cv.data[q] !== 34 || cv.data[q + 1] !== 36 || cv.data[q + 2] !== 42) lowest = Math.max(lowest, y); }
  assert.ok(Math.abs(lowest - (ground - 1)) <= 1, `body bottom at row ${lowest}, ground ${ground}`);
  // the badge in front of the body wins the z-buffer though it is drawn first
  const k = (Math.round(ground - 0.35 * ppm) * 200 + 100) * 4;
  assert.ok(cv.data[k] > 1.5 * cv.data[k + 1], `the pixel in front is the red badge (${cv.data[k]}, ${cv.data[k + 1]}, ${cv.data[k + 2]})`);
  assert.deepEqual(parsePose('forearm_l.x=-90, lower_leg_l.x=90,forearm_l.z=5'), { forearm_l: [-90, 0, 5], lower_leg_l: [90, 0, 0] });
  assert.throws(() => parsePose('forearm_l=90'), /bone\.axis=degrees/);
});

test('softrender: a quick sheet of a full character clip stays under 400 KB, with the checks drawn', async () => {
  execFileSync(process.execPath, [path.join(ROOT, 'bin', 'kiln.js'), 'build', 'kit_gob', '--rig', '--no-sheet'], { cwd: ROOT, env: { ...process.env, KILN_OUT_DIR: tmp, KILN_CACHE_DIR: path.join(ROOT, 'test', '.cache') }, stdio: 'pipe' });
  const m = await loadRig(path.join(tmp, 'kit_gob.rig.glb')), t0 = Date.now();
  const png = quickSheet(m, { clip: 'walk', checks: [{ pass: true, text: 'foot slide 0.0 cm' }, { pass: false, text: 'made up' }] });
  const img = read(png);
  assert.ok(png.length < 400 * 1024, `${png.length} bytes`);
  assert.equal(img.width % 160, 0); assert.ok(img.width >= 160 * 9, 'at least nine frames across'); assert.ok(img.height > 3 * 220);
  assert.ok(Date.now() - t0 < 15000);
  // the failed check is drawn in red near the top
  let red = 0; for (let y = 10; y < 30; y++) for (let x = 0; x < 200; x++) { const k = (y * img.width + x) * 4; if (img.data[k] > 200 && img.data[k + 1] < 140) red++; }
  assert.ok(red > 10, 'a FAIL line is drawn');
});

test('softrender: a busy picture is written again with fewer colour levels to stay under the size limit', () => {
  const cv = canvas(300, 300); let seed = 7; const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
  for (let i = 0; i < cv.data.length; i += 4) { cv.data[i] = 255 * rnd(); cv.data[i + 1] = 255 * rnd(); cv.data[i + 2] = 255 * rnd(); }
  const exact = encode(cv, Infinity), small = encode(cv, exact.length * 0.75);
  assert.ok(small.length <= exact.length * 0.75, `${small.length} of ${exact.length}`);
  const img = PNG.sync.read(small); assert.equal(img.width, 300);
});
