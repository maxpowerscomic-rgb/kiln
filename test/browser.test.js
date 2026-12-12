// Browser choice (src/browser.js): order, platform flags, and the no-browser error. No browser is launched here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chooseBrowser, gpuArgs } from '../src/browser.js';

const MAC_CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', LINUX_CHROME = '/opt/google/chrome/chrome', PW = '/cache/ms-playwright/chromium/chrome';
const only = (...files) => (f) => files.includes(f);
const quiet = (fn) => { const w = console.warn; console.warn = () => {}; try { return fn(); } finally { console.warn = w; } };

test('macOS with Chrome installed: channel chrome with Metal, as before', () => {
  const { launch } = chooseBrowser({ env: {}, platform: 'darwin', exists: only(MAC_CHROME), playwrightPath: PW });
  assert.equal(launch.channel, 'chrome');
  assert.equal(launch.executablePath, undefined);
  assert.deepEqual(launch.args, ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist']);
  assert.equal(launch.headless, true);
});

test('Metal only on macOS', () => {
  for (const p of ['linux', 'win32']) assert.ok(!gpuArgs(p).some((a) => a.includes('metal')), p);
  assert.ok(gpuArgs('linux').includes('--enable-unsafe-swiftshader'));
});

test('KILN_CHROME_PATH comes first', () => {
  const { launch } = chooseBrowser({ env: { KILN_CHROME_PATH: '/my/chromium' }, platform: 'linux', exists: only('/my/chromium', LINUX_CHROME, PW), playwrightPath: PW });
  assert.equal(launch.executablePath, '/my/chromium');
});

test('Linux: installed Chrome, else Playwright Chromium', () => {
  assert.equal(chooseBrowser({ env: {}, platform: 'linux', exists: only(LINUX_CHROME, PW), playwrightPath: PW }).launch.executablePath, LINUX_CHROME);
  assert.equal(chooseBrowser({ env: {}, platform: 'linux', exists: only(PW), playwrightPath: PW }).launch.executablePath, PW);
});

test('a missing KILN_CHROME_PATH falls back unless KILN_NO_BROWSER_FALLBACK is set', () => {
  const r = quiet(() => chooseBrowser({ env: { KILN_CHROME_PATH: '/nonexistent' }, platform: 'darwin', exists: only(MAC_CHROME), playwrightPath: PW }));
  assert.equal(r.launch.channel, 'chrome');
  assert.throws(() => chooseBrowser({ env: { KILN_CHROME_PATH: '/nonexistent', KILN_NO_BROWSER_FALLBACK: '1' }, platform: 'darwin', exists: only(MAC_CHROME), playwrightPath: PW }),
    (e) => e.code === 'KILN_NO_BROWSER' && /KILN_CHROME_PATH=\/nonexistent/.test(e.message) && /npx playwright-core install chromium/.test(e.message));
});

test('no browser at all: the error names every place looked and the fix', () => {
  assert.throws(() => chooseBrowser({ env: {}, platform: 'linux', exists: () => false, playwrightPath: PW }), (e) => {
    assert.match(e.message, /Google Chrome at \/opt\/google\/chrome\/chrome/);
    assert.match(e.message, new RegExp(`Playwright's Chromium at ${PW}`));
    assert.match(e.message, /npx playwright-core install --with-deps chromium/);
    return true;
  });
});
