/**
 * Headless renders for surfaces and decal sheets, the same way src/render.js renders models: the
 * installed Google Chrome through playwright-core, files served by request interception, and the
 * app's warm Chrome reused when it is running.
 */
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HOST = 'http://kiln.local';
const WARM = path.join(ROOT, 'out', '.renderer.json');
const MIME = { '.js': 'text/javascript', '.html': 'text/html', '.png': 'image/png', '.webp': 'image/webp', '.json': 'application/json', '.css': 'text/css' };
let browser, page, remote = false;

async function getPage() {
  if (page) return page;
  try { const { ws } = JSON.parse(fs.readFileSync(WARM, 'utf8')); browser = await chromium.connect(ws, { timeout: 1500 }); remote = true; } catch { browser = null; remote = false; }
  if (!browser) browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
  page = await browser.newPage({ viewport: { width: 900, height: 700 } });
  page.on('pageerror', (e) => console.error('[surface page] ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') console.error('[surface page] ' + m.text().slice(0, 600)); });
  await page.route(HOST + '/**', async (route) => {
    const p = decodeURIComponent(new URL(route.request().url()).pathname);
    const file = p.startsWith('/fs/') ? p.slice(3) : path.join(ROOT, p);
    if (!fs.existsSync(file)) return route.fulfill({ status: 404, body: 'not found: ' + file });
    route.fulfill({ status: 200, body: fs.readFileSync(file), headers: { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' } });
  });
  await page.goto(HOST + '/surface/preview.html');
  await page.waitForFunction(() => window.kilnSurfaceReady === true);
  return page;
}
export async function closeSurfaceBrowser() { if (remote) { await page?.close().catch(() => {}); await browser?.close().catch(() => {}); } else if (browser) await browser.close().catch(() => {}); browser = page = null; remote = false; }
globalThis.__kilnSurfaceRender = { closeSurfaceBrowser };

export const fileUrl = (f) => HOST + '/fs' + path.resolve(f);

/** Renders the contact sheet of a surface set. payload: see surface/preview.html (urls via fileUrl). */
export async function renderSurfaceSheet(payload, outFile) {
  const p = await getPage();
  const dataUrl = await p.evaluate((pl) => window.renderSurfaceSheet(pl), payload);
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, Buffer.from(dataUrl.split(',')[1], 'base64'));
  return outFile;
}

/** Runs any function the preview page defines (decal sheets use this). */
export async function renderWith(fn, payload, outFile) {
  const p = await getPage();
  const dataUrl = await p.evaluate(([f, pl]) => window[f](pl), [fn, payload]);
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, Buffer.from(dataUrl.split(',')[1], 'base64'));
  return outFile;
}
