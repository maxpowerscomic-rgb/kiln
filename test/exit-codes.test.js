// Exit codes of the CLI: a failed build and a failed render must exit non-zero. Each case runs bin/kiln.js as its
// own process and reads the exit status. Broken assets are temp copies; output goes to a temp KILN_OUT_DIR, never out/.
// (`kiln ask` keeps two deliberate exit(0) paths, "questions used up" and "reviewer could not answer", so an agent
// carries on; it spends API money, so it is not run here.)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let tmp, env;
before(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kiln-exit-'));
  env = { ...process.env, KILN_OUT_DIR: path.join(tmp, 'out'), KILN_CACHE_DIR: path.join(tmp, 'cache'), KILN_NO_WARM_RENDERER: '1', KILN_JOB: '' };
});
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const kiln = (args, extra = {}) => spawnSync(process.execPath, [path.join(ROOT, 'bin/kiln.js'), ...args], { cwd: ROOT, env: { ...env, ...extra }, encoding: 'utf8', timeout: 120000 });
const barrelCopy = (name, edit) => { const f = path.join(tmp, name + '.kiln.js'); fs.writeFileSync(f, edit(fs.readFileSync(path.join(ROOT, 'assets/barrel.kiln.js'), 'utf8'))); return f; };
const NO_BROWSER = { KILN_CHROME_PATH: path.join(os.tmpdir(), 'kiln-no-such-browser'), KILN_NO_BROWSER_FALLBACK: '1' };

test('build: a good asset exits 0', () => {
  const r = kiln(['build', 'barrel', '--no-sheet']);
  assert.equal(r.status, 0, r.stderr);
});

test('build: an asset that does not run exits 1', () => {
  const r = kiln(['build', barrelCopy('broken_syntax', (s) => s + '\nthis is not javascript (\n'), '--no-sheet']);
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stderr, /^kiln: /m);
});

test('build: an asset that fails its checks (over budget) exits 1', () => {
  const r = kiln(['build', barrelCopy('broken_budget', (s) => s.replace(/budget: *\d+/, 'budget: 10')), '--no-sheet']);
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /ERROR .*over the budget/);
});

test('build: an unknown asset exits 1', () => {
  assert.equal(kiln(['build', 'no_such_asset_here', '--no-sheet']).status, 1);
});

test('render: no browser exits 1 with the clear message (build with sheet, and compare)', () => {
  const b = kiln(['build', 'barrel'], NO_BROWSER);
  assert.equal(b.status, 1, b.stdout + b.stderr);
  assert.match(b.stderr, /could not find a browser/);
  assert.match(b.stderr, /npx playwright-core install/);
  assert.ok(!fs.existsSync(path.join(env.KILN_OUT_DIR, 'barrel.sheet.png')), 'a failed render must not leave a sheet');
  const c = kiln(['compare', path.join(env.KILN_OUT_DIR, 'barrel.glb'), '--out=' + path.join(tmp, 'c.png')], NO_BROWSER);
  assert.equal(c.status, 1, c.stdout + c.stderr);
  assert.match(c.stderr, /could not find a browser/);
});

test('render: a file that is not a GLB exits 1 (uses a real browser when there is one)', () => {
  const bad = path.join(tmp, 'bad.glb'); fs.writeFileSync(bad, 'not a glb');
  const r = kiln(['compare', bad, '--out=' + path.join(tmp, 'bad.png')]);
  assert.equal(r.status, 1, r.stdout + r.stderr);
});
