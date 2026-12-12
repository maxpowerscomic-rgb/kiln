/**
 * Which browser Kiln's headless renders use, and with which GPU flags. Used by src/render.js, surface/render.js,
 * bin/trailer.js and the app's warm renderer (viewer/vite.config.js), so they all choose the same way:
 *
 *   1. KILN_CHROME_PATH, if set (any Chrome or Chromium executable).
 *   2. Google Chrome installed in its usual place for this platform.
 *   3. Playwright's own Chromium (`npx playwright-core install chromium`).
 *
 * KILN_NO_BROWSER_FALLBACK=1 stops after the first choice that applies (KILN_CHROME_PATH if it is set, else the
 * installed Chrome), so a missing browser is an error instead of a quiet switch to another one.
 *
 * GPU flags: Metal through ANGLE on macOS (as Kiln always did); on Linux the default ANGLE backend with SwiftShader
 * allowed, so WebGL still works on a machine with no GPU (CI); Windows keeps Chrome's default (D3D11).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const FIX = {
  chrome: 'install Google Chrome (https://www.google.com/chrome/)',
  playwright: 'npx playwright-core install chromium',
  playwrightLinux: 'npx playwright-core install --with-deps chromium',
};

/** Where Google Chrome lives when it is installed normally (the places Playwright's `channel: 'chrome'` looks). */
export function chromeCandidates(platform = process.platform, env = process.env) {
  if (platform === 'darwin') return ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', path.join(os.homedir(), 'Applications/Google Chrome.app/Contents/MacOS/Google Chrome')];
  if (platform === 'win32') return [env.LOCALAPPDATA, env.PROGRAMFILES, env['PROGRAMFILES(X86)']].filter(Boolean).map((d) => path.join(d, 'Google', 'Chrome', 'Application', 'chrome.exe'));
  return ['/opt/google/chrome/chrome'];
}

/** Command-line flags for the GPU on this platform. */
export function gpuArgs(platform = process.platform) {
  if (platform === 'darwin') return ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'];
  if (platform === 'linux') return ['--enable-gpu', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'];
  return ['--enable-gpu', '--ignore-gpu-blocklist'];
}

/**
 * Pick the browser. Returns { how, launch } where `launch` goes straight to chromium.launch / launchServer,
 * or throws an error that says what was looked for and how to fix it.
 * `playwrightPath` is Playwright's own Chromium (chromium.executablePath()); pass it in so this stays testable.
 */
export function chooseBrowser({ env = process.env, platform = process.platform, exists = fs.existsSync, playwrightPath = null } = {}) {
  const looked = [], noFallback = /^(1|true|yes)$/i.test(env.KILN_NO_BROWSER_FALLBACK || '');
  const base = { headless: true, args: gpuArgs(platform) };
  const pick = (how, extra) => ({ how, launch: { ...base, ...extra } });

  const custom = env.KILN_CHROME_PATH;
  if (custom) {
    if (exists(custom)) return pick(`KILN_CHROME_PATH (${custom})`, { executablePath: custom });
    looked.push(`KILN_CHROME_PATH=${custom} (no such file)`);
    if (noFallback) throw noBrowser(looked, platform, true);
    console.warn(`[kiln] KILN_CHROME_PATH=${custom} does not exist; looking for another browser`);
  }

  const chrome = chromeCandidates(platform, env), found = chrome.find((c) => exists(c));
  if (found) return platform === 'darwin' && found === chrome[0] ? pick('installed Google Chrome', { channel: 'chrome' }) : pick(`Google Chrome (${found})`, { executablePath: found });
  looked.push(...chrome.map((c) => `Google Chrome at ${c}`));
  if (noFallback) throw noBrowser(looked, platform, true);

  if (playwrightPath && exists(playwrightPath)) return pick(`Playwright Chromium (${playwrightPath})`, { executablePath: playwrightPath });
  looked.push(`Playwright's Chromium at ${playwrightPath || '(playwright-core reports no path)'}`);
  throw noBrowser(looked, platform, noFallback);
}

function noBrowser(looked, platform, noFallback) {
  const fix = platform === 'linux' ? FIX.playwrightLinux : FIX.playwright;
  const e = new Error([
    'Kiln could not find a browser for rendering (contact sheets, texture bakes, previews).',
    'Looked for:', ...looked.map((l) => '  - ' + l),
    noFallback ? 'KILN_NO_BROWSER_FALLBACK is set, so no other browser was tried.' : null,
    'Fix, any one of:',
    `  - ${fix}        (Playwright's Chromium, found automatically)`,
    `  - ${FIX.chrome}`,
    '  - KILN_CHROME_PATH=/path/to/chrome   (any Chrome or Chromium you already have)',
  ].filter(Boolean).join('\n'));
  e.code = 'KILN_NO_BROWSER';
  return e;
}

/** chromium.launch / launchServer options for this machine. Logs the choice when KILN_DEBUG is set. */
export async function browserLaunchOptions(chromium) {
  let playwrightPath = null;
  try { playwrightPath = chromium.executablePath(); } catch { /* this playwright-core has no Chromium build for the platform */ }
  const { how, launch } = chooseBrowser({ playwrightPath });
  if (process.env.KILN_DEBUG) console.error(`[kiln] browser: ${how}; flags ${launch.args.join(' ')}`);
  return launch;
}

/** Launch a headless browser the Kiln way. */
export async function launchBrowser(chromium) { return chromium.launch(await browserLaunchOptions(chromium)); }

/** Whether to reuse the app's warm renderer (out/.renderer.json). KILN_NO_WARM_RENDERER=1 always launches a browser. */
export const useWarmRenderer = () => !/^(1|true|yes)$/i.test(process.env.KILN_NO_WARM_RENDERER || '');
