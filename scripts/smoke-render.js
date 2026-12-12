#!/usr/bin/env node
/**
 * npm run smoke:render: the render path. Builds one asset with no sheet into a temporary folder, then renders it
 * with `kiln compare` in a freshly launched browser (KILN_NO_WARM_RENDERER=1, so the app's warm Chrome is not used)
 * and checks the PNG has a picture in it. Fails loudly, with the browser message, when no browser can be found.
 * The browser is chosen by src/browser.js (KILN_CHROME_PATH, installed Chrome, Playwright's Chromium).
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ASSET = 'barrel';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kiln-smoke-render-'));
const env = { ...process.env, KILN_OUT_DIR: path.join(tmp, 'out'), KILN_CACHE_DIR: path.join(tmp, 'cache'), KILN_NO_WARM_RENDERER: '1' };
const kiln = (...args) => spawnSync(process.execPath, [path.join(ROOT, 'bin/kiln.js'), ...args], { cwd: ROOT, env, encoding: 'utf8', timeout: 180000 });
const fail = (msg, r) => {
  console.error('\n==================== RENDER SMOKE FAILED ====================');
  console.error(msg);
  if (r) console.error(`exit ${r.status}${r.signal ? ' signal ' + r.signal : ''}\n--- stdout\n${r.stdout}\n--- stderr\n${r.stderr}`);
  console.error('==============================================================\n');
  process.exitCode = 1;
};

try {
  const b = kiln('build', ASSET, '--no-sheet');
  if (b.status !== 0) throw fail(`kiln build ${ASSET} --no-sheet failed (before any rendering)`, b);
  const glb = path.join(env.KILN_OUT_DIR, ASSET + '.glb'), png = path.join(tmp, 'sheet.png');
  const t0 = Date.now(), r = kiln('compare', glb, '--out=' + png);
  if (r.status !== 0) throw fail(/could not find a browser/.test(r.stderr) ? 'No browser for rendering. See the message below for what was looked for and the fix.' : 'kiln compare (render) failed', r);
  if (!fs.existsSync(png)) throw fail(`kiln compare exited 0 but wrote no PNG at ${png}`, r);
  const img = PNG.sync.read(fs.readFileSync(png)), colours = new Set();
  for (let i = 0; i < img.data.length; i += 4 * 97) colours.add(img.data.readUInt32BE(i));
  if (img.width < 100 || img.height < 100 || colours.size < 20) throw fail(`the sheet looks empty: ${img.width}x${img.height}, ${colours.size} distinct sampled colours`);
  console.log(`render ok in ${Date.now() - t0} ms: ${img.width}x${img.height} sheet, ${colours.size} distinct sampled colours`);
  console.log('smoke:render ok');
} catch (e) {
  if (e) fail(e.stack || String(e));
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
