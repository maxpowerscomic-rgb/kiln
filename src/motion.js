/**
 * Motion sheets: a skinned model's keyframe clips played by THREE.AnimationMixer in headless Chrome and drawn as a
 * labelled contact sheet per clip (viewer/motion.html): frames at even times from the front, the side and 3/4, phase
 * bars, a motion trail and speed strip of one bone, arm-to-head and ground checks, and measured loop closure.
 * Used by `kiln motion <asset> [clip]`. Its own local port and browser (src/browser.js); it never starts the app.
 */
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { launchBrowser } from './browser.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MIME = { '.js': 'text/javascript', '.html': 'text/html', '.glb': 'model/gltf-binary', '.json': 'application/json' };

/**
 * Draw one motion sheet per clip. Returns [{ clip, file, ...numbers }] (see viewer/motion.html for the numbers).
 * glb: a <name>.rig.glb with clips. outDir/name: sheets are written as <outDir>/<name>.<clip>.motion.png.
 */
export async function motionSheets(glb, clips, outDir, name, opts = {}) {
  const token = crypto.randomBytes(8).toString('hex');
  const server = http.createServer((q, r) => {
    const p = decodeURIComponent(new URL(q.url, 'http://x').pathname);
    const f = p === `/model-${token}.glb` ? glb : /^\/(node_modules|runtime|viewer)\//.test(p) && !p.includes('..') ? path.join(ROOT, p) : null;
    if (!f || !fs.existsSync(f)) { r.writeHead(404); return r.end(); }
    r.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(r);
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  const base = `http://127.0.0.1:${server.address().port}`, browser = await launchBrowser(chromium), out = [];
  try {
    const page = await browser.newPage({ viewport: { width: 400, height: 400 } });
    page.on('pageerror', (e) => console.error('[motion page] ' + e.message));
    await page.goto(base + '/viewer/motion.html');
    await page.waitForFunction(() => window.motionReady === true);
    fs.mkdirSync(outDir, { recursive: true });
    for (const clip of clips) {
      const r = await page.evaluate(([u, c, o]) => window.motionSheet(u, c, o), [`${base}/model-${token}.glb`, clip, opts]);
      if (r.error) { out.push({ clip, error: r.error }); continue; }
      const file = path.join(outDir, `${name}.${clip}.motion.png`);
      fs.writeFileSync(file, Buffer.from(r.png.split(',')[1], 'base64'));
      delete r.png; out.push({ ...r, file });
    }
  } finally { await browser.close(); server.closeAllConnections?.(); server.close(); }
  return out;
}

/** Problems a motion sheet's numbers show: an arm through the head, the model under the ground, a loop that jumps. */
export function motionProblems(r) {
  const p = [];
  if (r.error) return [r.error];
  if (r.minArmToHead !== null && r.minArmToHead < 0.01) p.push(`${r.clip}: an arm comes within ${(r.minArmToHead * 100).toFixed(1)} cm of the head (it may pass through)`);
  if (r.lowest < -0.005) p.push(`${r.clip}: the model dips ${(-r.lowest * 100).toFixed(1)} cm below the ground`);
  if (r.loop && r.loopCheck.lastVsFirstDeg > 0.05) p.push(`${r.clip}: the last frame is ${r.loopCheck.lastVsFirstDeg} degrees from the first, so the loop jumps`);
  if (r.loop && r.loopCheck.runOnVsQuarterDeg > 0.5) p.push(`${r.clip}: played on past its end the mixer does not repeat it (${r.loopCheck.runOnVsQuarterDeg} degrees off)`);
  if (r.maxTurnFromStartDeg < 0.5 && !r.tracks.some((t) => /position$/.test(t))) p.push(`${r.clip}: nothing turns more than half a degree`);
  return p;
}
