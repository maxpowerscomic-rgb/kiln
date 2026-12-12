#!/usr/bin/env node
/**
 * npm run rig-check -- <model.rig.glb> [out-folder]
 *
 * Loads a skinned Kiln model (kiln build <asset> --rig) in Three.js in a headless browser (viewer/rig-check.html),
 * draws it with a SkeletonHelper, turns its bones one at a time and measures which parts move and whether they move
 * rigidly with their bone. Writes three pictures and rig-check.json to the out folder (default: beside the model):
 *   <name>.rig-check.rest.png      front, side (see-through) and 3/4 with the skeleton and bone names
 *   <name>.rig-check.head-arms.png before / after turning the head and both upper arms
 *   <name>.rig-check.pose.png      every bone turned
 * Exits non-zero if the model has no skin, the rest pose moves anything, or a turned bone moves a part rigidly wrong.
 * Uses its own local port and browser (src/browser.js); it does not start the app or touch out/.
 */
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { launchBrowser } from '../src/browser.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const glb = path.resolve(process.argv[2] || '');
if (!process.argv[2] || !fs.existsSync(glb)) { console.error('usage: npm run rig-check -- <model.rig.glb> [out-folder]'); process.exit(2); }
const outDir = path.resolve(process.argv[3] || path.dirname(glb)), name = path.basename(glb).replace(/\.rig\.glb$|\.glb$/, '');
const MIME = { '.js': 'text/javascript', '.html': 'text/html', '.glb': 'model/gltf-binary', '.json': 'application/json' };
const token = crypto.randomBytes(8).toString('hex');

const server = http.createServer((q, r) => {
  const p = decodeURIComponent(new URL(q.url, 'http://x').pathname);
  const f = p === `/model-${token}.glb` ? glb : /^\/(node_modules|runtime|viewer)\//.test(p) && !p.includes('..') ? path.join(ROOT, p) : null;
  if (!f || !fs.existsSync(f)) { r.writeHead(404); return r.end(); }
  r.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(r);
});
await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
const base = `http://127.0.0.1:${server.address().port}`;
const browser = await launchBrowser(chromium);
let failed = false;
try {
  const page = await browser.newPage({ viewport: { width: 600, height: 700 } });
  page.on('pageerror', (e) => console.error('[rig-check page] ' + e.message));
  await page.goto(base + '/viewer/rig-check.html');
  await page.waitForFunction(() => window.rigReady === true);
  const { result, pictures } = await page.evaluate((u) => window.rigCheck(u), `${base}/model-${token}.glb`);
  fs.mkdirSync(outDir, { recursive: true });
  const files = { rest: `${name}.rig-check.rest.png`, headArms: `${name}.rig-check.head-arms.png`, fullPose: `${name}.rig-check.pose.png` };
  for (const [k, f] of Object.entries(files)) fs.writeFileSync(path.join(outDir, f), Buffer.from(pictures[k].split(',')[1], 'base64'));
  fs.writeFileSync(path.join(outDir, `${name}.rig-check.json`), JSON.stringify(result, null, 2));
  const problems = [];
  if (!result.skins.length) problems.push('no SkinnedMesh in the model');
  if (result.restPoseMaxError > 1e-4) problems.push(`rest pose moves vertices by up to ${result.restPoseMaxError}`);
  // a smooth skin (src/skin.js) blends vertices across joints on purpose: its parts are not meant to follow one bone rigidly
  const { NodeIO } = await import('@gltf-transform/core'), smooth = (await new NodeIO().read(glb)).getRoot().listNodes().some((n) => n.getExtras()?.kilnRig?.skinning === 'smooth');
  for (const [b, t] of Object.entries(result.tests)) { if (t.rigidMaxError > 1e-4 && !smooth) problems.push(`${b}: parts drift from their bone by ${t.rigidMaxError}`); if (!t.moved.length) problems.push(`${b}: turning it moves nothing`); }
  if (smooth) console.log('  smooth skin: blended vertices leave their part\'s bone by design (the drift numbers above); the deformation checks are src/skincheck.js');
  console.log(`${result.skinnedMeshes} skinned meshes, ${result.bones.length} bones; rest pose max error ${result.restPoseMaxError.toExponential(2)}`);
  for (const [b, t] of Object.entries(result.tests)) console.log(`  turn ${b.padEnd(12)} ${t.turn.padEnd(10)} moves: ${t.moved.join(', ')}  (rigid error ${t.rigidMaxError.toExponential(1)}; ${t.stillCount} parts still)`);
  if (result.handOnArm) console.log('  hand on arm: ' + JSON.stringify(result.handOnArm));
  if (result.visorOnHead) console.log('  visor on head: ' + JSON.stringify(result.visorOnHead));
  console.log('  anchors: ' + Object.entries(result.anchors).map(([a, b]) => `${a} -> ${b}`).join(', '));
  for (const f of Object.values(files)) console.log('  picture ' + path.join(outDir, f));
  for (const p of problems) console.log('  PROBLEM ' + p);
  failed = problems.length > 0;
} finally { await browser.close(); server.close(); }
process.exitCode = failed ? 1 : 0;
