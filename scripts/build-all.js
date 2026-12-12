#!/usr/bin/env node
/**
 * Does every asset still build? Builds each assets/*.kiln.js in memory, the way `kiln build` does up to the export
 * (buildAsset, check.js, the contract, the measured checks and gates), and fails listing every asset with a build error.
 * Nothing is written: no GLB, no out/ files, no sheet. The texture bake runs in a browser inside the export, so a baked
 * asset is checked up to the bake (its unwrap and layout are built). Option variants and shape-changing state models
 * are not built: the default build is what `kiln build <asset>` checks.
 *
 *   npm run test:assets                    every tracked asset, in up to 4 worker threads
 *   node scripts/build-all.js a b c        only these
 *   node scripts/build-all.js --workers=2  (capped at 4)   --json   one JSON line per asset
 *
 * Exit 0 when every asset builds, 1 when any has an error. Run it before a commit that touches src/ or assets/.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const MAX_WORKERS = 4;

/** Build one asset in memory: { name, ok, errors, tris, ms } (src/buildcheck.js). Never throws. */
export async function buildOne(file) {
  process.env.KILN_CACHE_DIR ||= path.join(ROOT, 'test', '.cache');
  return (await import('../src/buildcheck.js')).buildErrors(file);
}
/** The asset files: every tracked assets/*.kiln.js (git ls-files; all of them outside a git checkout), or the names given. */
export function assetFiles(names = []) {
  const dir = path.join(ROOT, 'assets');
  if (names.length) return names.map((n) => path.join(dir, n.replace(/\.kiln\.js$/, '') + '.kiln.js'));
  let tracked = null; try { tracked = new Set(execFileSync('git', ['ls-files', 'assets'], { cwd: ROOT, encoding: 'utf8' }).split('\n').map((f) => path.basename(f))); } catch { /* not a git checkout */ }
  return fs.readdirSync(dir).filter((f) => f.endsWith('.kiln.js') && !f.startsWith('_') && (!tracked || tracked.has(f))).sort().map((f) => path.join(dir, f));
}
/** Build the files in up to `workers` threads (at most 4). Resolves to the results in file order. */
export async function buildAll(files, { workers = Math.min(MAX_WORKERS, Math.max(1, os.cpus().length - 1)), onResult = () => {} } = {}) {
  const n = Math.max(1, Math.min(MAX_WORKERS, workers, files.length)), results = new Array(files.length);
  if (n === 1) { for (let i = 0; i < files.length; i++) onResult((results[i] = await buildOne(files[i]))); return results; }
  let next = 0;
  await Promise.all(Array.from({ length: n }, () => new Promise((resolve, reject) => {
    const w = new Worker(fileURLToPath(import.meta.url), { workerData: { worker: true } });
    const feed = () => { if (next < files.length) { const i = next++; w.postMessage({ i, file: files[i] }); } else w.terminate().then(resolve); };
    w.on('message', ({ i, result }) => { results[i] = result; onResult(result); feed(); });
    w.on('error', reject); w.once('online', feed);
  })));
  return results;
}

if (!isMainThread && workerData?.worker) {
  parentPort.on('message', async ({ i, file }) => parentPort.postMessage({ i, result: await buildOne(file) }));
} else if (isMainThread && process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2), flags = Object.fromEntries(args.filter((a) => a.startsWith('--')).map((a) => { const [k, v] = a.slice(2).split('='); return [k, v ?? true]; }));
  const files = assetFiles(args.filter((a) => !a.startsWith('--'))), missing = files.filter((f) => !fs.existsSync(f));
  if (missing.length) { console.error(`no asset: ${missing.map((f) => path.basename(f)).join(', ')}`); process.exit(2); }
  const t0 = Date.now(), results = await buildAll(files, { ...(flags.workers && { workers: +flags.workers }), onResult: (r) => (flags.json ? console.log(JSON.stringify(r)) : process.stderr.write(r.ok ? '.' : 'x')) });
  const bad = results.filter((r) => !r.ok);
  if (!flags.json) {
    process.stderr.write('\n');
    for (const r of bad) console.log(`FAIL  ${r.name}\n${r.errors.map((e) => '      ' + e).join('\n')}`);
    console.log(`${results.length - bad.length} of ${results.length} assets build${bad.length ? `; ${bad.length} fail: ${bad.map((r) => r.name).join(', ')}` : ''} (${((Date.now() - t0) / 1000).toFixed(1)} s)`);
  }
  process.exit(bad.length ? 1 : 0);
}
