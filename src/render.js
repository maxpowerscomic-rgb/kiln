/**
 * Headless renders: contact sheets and comparisons. Uses Chrome (chosen by src/browser.js)
 * through playwright-core (GPU accelerated), and serves files to the page
 * through request interception, so there is no server to manage.
 */
import { chromium } from 'playwright-core';
import { launchBrowser, useWarmRenderer } from './browser.js';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { SWATCHES } from './palette.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let browser, page, remote = false;
// The page and its files are served from a local port: passing big models through the browser's control channel took over a minute.
let files; const token = crypto.randomBytes(8).toString('hex');
const origin = () => new Promise((ok) => {
  const url = () => `http://127.0.0.1:${files.address().port}`; if (files) return ok(url());
  const s = http.createServer((q, r) => { const p = decodeURIComponent(new URL(q.url, 'http://x').pathname), f = p.startsWith(`/fs-${token}/`) ? p.slice(token.length + 4) : /^\/(src|node_modules)\//.test(p) && !p.includes('..') ? path.join(ROOT, p) : null; if (!f || !fs.existsSync(f)) { r.writeHead(404); return r.end(); } r.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(r); });
  s.unref(); s.listen(0, '127.0.0.1', () => { files = s; ok(url()); });
});
const fsBase = async () => `${await origin()}/fs-${token}`;
// The app server keeps one Chrome running and writes its address here; connecting takes ~0.1 s instead of ~2 s to launch.
const WARM = path.join(ROOT, 'out', '.renderer.json');
// Content caches (texture bakes). KILN_CACHE_DIR moves them out of out/ (the tests use it); unset, they stay in out/ as before.
const CACHE = process.env.KILN_CACHE_DIR ? path.resolve(process.env.KILN_CACHE_DIR) : path.join(ROOT, 'out');

const MIME = { '.js': 'text/javascript', '.html': 'text/html', '.glb': 'model/gltf-binary', '.png': 'image/png', '.json': 'application/json', '.css': 'text/css' };

export async function getPage() {
  if (page) return page;
  try { if (!useWarmRenderer()) throw 0; const { ws } = JSON.parse(fs.readFileSync(WARM, 'utf8')); browser = await chromium.connect(ws, { timeout: 1500 }); remote = true; } catch { browser = null; remote = false; }
  if (!browser) browser = await launchBrowser(chromium);
  page = await browser.newPage({ viewport: { width: 800, height: 600 } });
  page.on('pageerror', (e) => console.error('[render page] ' + e.message));
  if (process.env.KILN_DEBUG) page.on('console', (m) => console.error('[render page] ' + m.text()));
  await page.goto((await origin()) + '/src/render/sheet.html');
  await page.waitForFunction(() => window.kilnReady === true);
  return page;
}

/** Disconnect from the warm renderer (it keeps running), or shut down a browser this process launched. */
export async function closeBrowser() { files?.closeAllConnections(); files?.close(); files = null; if (remote) { await page?.close().catch(() => {}); await browser?.close().catch(() => {}); } else if (browser) await browser.close(); browser = page = null; remote = false; }
globalThis.__kilnRender = { closeBrowser };

/**
 * rows: [{ label, glb, stats? }]. All rows share one camera scale so sizes compare honestly.
 * Returns the PNG path.
 */
export async function renderSheet(rows, outFile, { views, cell = 260 } = {}) {
  const p = await getPage(), base = await fsBase();
  const payload = rows.map((r) => ({ label: r.label, lod: r.lod || 0, url: base + path.resolve(r.glb), stats: r.stats ? `${r.stats.tris} tris · ${r.stats.size.map((v) => v.toFixed(2)).join('×')} m` : null }));
  const dataUrl = await p.evaluate(([rows, views, cell]) => window.renderSheet(rows, { views, cell }), [payload, views || null, cell]);
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, Buffer.from(dataUrl.split(',')[1], 'base64'));
  return outFile;
}

/** Draw a model's textures (see src/render/bake.js). Cached by content, so an unchanged model is not drawn twice. */
export async function bakeTextures(job, data) {
  const t0 = performance.now(); bakeTextures.last = { wearReused: false, resultReused: true };
  const dir = path.join(CACHE, '.bake'), key = crypto.createHash('sha1').update(JSON.stringify(job)).update(Buffer.from(data.buffer)).update(fs.readFileSync(path.join(ROOT, 'src/render/bake.js'))).digest('hex').slice(0, 16);
  const file = (n) => path.join(dir, `${key}.${n}.jpg`), names = ['color', 'normal', 'orm'];
  fs.mkdirSync(dir, { recursive: true });
  if (!names.every((n) => fs.existsSync(file(n)))) {
    const bin = path.join(dir, key + '.bin'); fs.writeFileSync(bin, Buffer.from(data.buffer));
    // Dirt and edge maps depend on the shape and its layout, not on paint: keep them (newest 12), so a repaint only redraws colour.
    const wdir = path.join(CACHE, '.wear'), wkey = crypto.createHash('sha1').update(JSON.stringify([1, job.size, job.edge || 0, job.verts, job.parts.map((x) => [x.start, x.count])])).update(Buffer.from(data.buffer)).update(fs.readFileSync(path.join(ROOT, 'src/render/bake.js'))).digest('hex').slice(0, 16);
    const wfile = path.join(wdir, wkey + '.surf'), use = process.env.KILN_WEAR_CACHE !== '0' && !job.testRun, have = use && fs.existsSync(wfile);
    const p = await getPage(), r = await p.evaluate((j) => window.kilnBake(j), { ...job, bin: (await fsBase()) + bin, ...(have ? { wearBin: (await fsBase()) + wfile } : use && { keepWear: true }) });
    bakeTextures.last = { wearReused: r.reused, resultReused: false };
    if (r.wear) { try { fs.mkdirSync(wdir, { recursive: true }); fs.writeFileSync(wfile + '.tmp', Buffer.from(r.wear, 'base64')); fs.renameSync(wfile + '.tmp', wfile); const old = fs.readdirSync(wdir).filter((f) => f.endsWith('.surf')).map((f) => [f, fs.statSync(path.join(wdir, f)).mtimeMs]).sort((a, b) => b[1] - a[1]).slice(12); for (const [f] of old) fs.rmSync(path.join(wdir, f), { force: true }); } catch { /* no cache */ } }
    for (const n of names) fs.writeFileSync(file(n), Buffer.from(r[n].split(',')[1], 'base64'));
    fs.rmSync(bin, { force: true });
    // keep the newest 60 sets
    const old = fs.readdirSync(dir).map((f) => [f, fs.statSync(path.join(dir, f)).mtimeMs]).sort((a, b) => b[1] - a[1]).slice(180); for (const [f] of old) fs.rmSync(path.join(dir, f), { force: true });
  }
  bakeTextures.last.ms = Math.round(performance.now() - t0);
  return Object.fromEntries(names.map((n) => [n, fs.readFileSync(file(n))]));
}

export async function renderPalette(outFile) {
  const p = await getPage();
  const dataUrl = await p.evaluate((sw) => window.renderPalette(sw), SWATCHES);
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, Buffer.from(dataUrl.split(',')[1], 'base64'));
  return outFile;
}

/** Match score out of 100 against a reference GLB: 85% outline overlap, 15% triangle economy. */
export async function matchScore(glb, refGlb) {
  const p = await getPage();
  const r = await p.evaluate(([a, b]) => window.matchScore(a, b), [(await fsBase()) + path.resolve(glb), (await fsBase()) + path.resolve(refGlb)]);
  const iou = Object.values(r.views).reduce((s, v) => s + v, 0) / 3, ratio = r.trisA / Math.max(1, r.trisB);
  const economy = Math.min(1, Math.max(0, 1 - (ratio - 1.2) / 1.8));
  return { score: Math.round(iou * 85 + economy * 15), views: Object.fromEntries(Object.entries(r.views).map(([k, v]) => [k, Math.round(v * 100)])), triRatio: +ratio.toFixed(2) };
}

/** Draw the texture set for cut-out cards (see src/cards.js and src/render/cardbake.js). Cached by content. Returns { color (RGBA png), normal, orm (jpeg), preview (png on magenta) }. */
export async function bakeCardTextures(job, data) {
  const dir = path.join(CACHE, '.bake'), key = crypto.createHash('sha1').update(JSON.stringify(job)).update(Buffer.from(data.buffer)).update(fs.readFileSync(path.join(ROOT, 'src/render/cardbake.js'))).update(fs.readFileSync(path.join(ROOT, 'src/render/bake.js'))).digest('hex').slice(0, 16);
  const file = (n, e) => path.join(dir, `card-${key}.${n}.${e}`), names = [['color', 'png'], ['alpha', 'png'], ['normal', 'jpg'], ['orm', 'jpg']];
  fs.mkdirSync(dir, { recursive: true });
  if (!names.every(([n, e]) => fs.existsSync(file(n, e)))) {
    const bin = path.join(dir, 'card-' + key + '.bin'); fs.writeFileSync(bin, Buffer.from(data.buffer));
    const p = await getPage(), r = await p.evaluate((j) => window.kilnBakeCards(j), { ...job, bin: (await fsBase()) + bin });
    for (const [n, e] of names) fs.writeFileSync(file(n, e), Buffer.from(r[n].split(',')[1], 'base64'));
    fs.rmSync(bin, { force: true });
  }
  // colour and coverage travel as two opaque pictures (a canvas would throw away the colour under clear pixels); join them here
  const { PNG } = await import('pngjs'), col = PNG.sync.read(fs.readFileSync(file('color', 'png'))), al = PNG.sync.read(fs.readFileSync(file('alpha', 'png'))), prev = new PNG({ width: col.width, height: col.height });
  for (let i = 0; i < col.width * col.height; i++) { const a = al.data[i * 4], t = a / 255, o = i * 4; col.data[o + 3] = a; prev.data[o] = col.data[o] * t + 208 * (1 - t); prev.data[o + 1] = col.data[o + 1] * t + 32 * (1 - t); prev.data[o + 2] = col.data[o + 2] * t + 208 * (1 - t); prev.data[o + 3] = 255; }
  return { color: PNG.sync.write(col), normal: fs.readFileSync(file('normal', 'jpg')), orm: fs.readFileSync(file('orm', 'jpg')), preview: PNG.sync.write(prev) };
}
