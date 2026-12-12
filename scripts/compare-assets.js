#!/usr/bin/env node
/**
 * Did any existing model change? Builds every tracked assets/*.kiln.js in memory (no export, no timeline) twice: with
 * the code and assets of an earlier commit (default 9e19fc1, extracted with `git archive`) and with this checkout, and
 * compares per part: name, triangle count and a hash of positions and UVs (plus each part's bounds, the anchors and the
 * levels of detail). Nothing is written to out/.
 *
 *   node scripts/compare-assets.js                         every tracked asset, up to 4 worker processes
 *   node scripts/compare-assets.js --ref=9e19fc1 a b c     only these assets
 *   node scripts/compare-assets.js --old=<dir>             an already-extracted tree (with node_modules) instead of --ref
 *   node scripts/compare-assets.js --expect=a,b,c          assets changed on purpose (default: the ten of the ground and
 *                                                          budget fixes); --json writes the full result to stdout
 *
 * Prints three lists: identical, changed on purpose (with what moved and by how much) and changed by accident.
 * Exit 1 when the third list is not empty (or a build that worked before now fails).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync, fork } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SELF = fileURLToPath(import.meta.url);
export const MAX_WORKERS = 4;
/** The assets the ground and budget fixes of 85c8081 edited on purpose. */
export const EXPECTED = ['dropship', 'rrl_blimp', 'rrl_chopper', 'rrl_towplane', 'mo_dummy', 'mo_turret_wreck', 'rr_reeds', 'mo_kit', 'rr_ruin', 'kit_cottage'];
const TASKS_PER_WORKER = 30;          // a worker process is replaced after this many builds (keeps memory flat)
const TASK_TIMEOUT = 10 * 60 * 1000;

const sha = (...arrs) => { const h = crypto.createHash('sha256'); for (const a of arrs) if (a) h.update(Buffer.from(a.buffer, a.byteOffset, a.byteLength)); return h.digest('hex').slice(0, 16); };
const r4 = (v) => Math.round(v * 1e4) / 1e4;

/** Build one asset with the code under `root`: a plain summary (never throws). */
export async function summarise(root, file) {
  const t0 = Date.now(), name = path.basename(file).replace(/\.kiln\.js$/, '');
  try {
    const { buildAsset } = await import(pathToFileURL(path.join(root, 'src', 'build.js')).href);
    const built = await buildAsset(file, { timeline: false });
    const parts = built.parts.map((p) => {
      const g = p.geometry, pos = g.attributes.position?.array, uv = g.attributes.uv?.array;
      g.computeBoundingBox();
      return { name: p.name, tris: p.tris, verts: g.attributes.position?.count ?? 0, pos: sha(pos), uv: sha(uv), index: sha(g.index?.array),
        min: g.boundingBox.min.toArray().map(r4), max: g.boundingBox.max.toArray().map(r4) };
    });
    const lods = (built.lods || []).map((L) => ({ level: L.level, tris: L.tris }));
    return { name, ok: true, parts, bounds: { min: built.bounds.min.toArray().map(r4), max: built.bounds.max.toArray().map(r4) },
      anchors: JSON.stringify(built.anchors || []), lods: JSON.stringify(lods), breakable: built.breakable ? (built.breakable.pieces?.length ?? 1) : 0, ms: Date.now() - t0 };
  } catch (e) {
    return { name, ok: false, error: String(e?.message || e).split('\n')[0].slice(0, 300), ms: Date.now() - t0 };
  }
}

/** Compare two summaries of one asset: null when identical, else a list of plain differences. */
export function differences(a, b) {
  if (!a.ok || !b.ok) return a.ok === b.ok && a.error === b.error ? null : [`build: before ${a.ok ? 'ok' : 'failed (' + a.error + ')'}, now ${b.ok ? 'ok' : 'failed (' + b.error + ')'}`];
  const out = [], A = new Map(a.parts.map((p) => [p.name, p])), B = new Map(b.parts.map((p) => [p.name, p]));
  const gone = [...A.keys()].filter((n) => !B.has(n)), added = [...B.keys()].filter((n) => !A.has(n));
  if (gone.length) out.push(`parts removed: ${gone.join(', ')}`);
  if (added.length) out.push(`parts added: ${added.join(', ')}`);
  if (!gone.length && !added.length && a.parts.map((p) => p.name).join() !== b.parts.map((p) => p.name).join()) out.push('part order changed');
  for (const [n, p] of A) {
    const q = B.get(n); if (!q) continue;
    if (p.tris === q.tris && p.pos === q.pos && p.uv === q.uv && p.index === q.index) continue;
    const d = [0, 1, 2].map((i) => [r4(q.min[i] - p.min[i]), r4(q.max[i] - p.max[i])]);
    const what = [p.tris !== q.tris && `triangles ${p.tris} -> ${q.tris}`, p.pos !== q.pos && 'positions', p.uv !== q.uv && 'UVs', p.index !== q.index && p.tris === q.tris && 'index'].filter(Boolean).join(', ');
    const shift = d.every(([lo, hi]) => Math.abs(lo - hi) < 1e-4) ? `moved by (${d.map(([lo]) => lo).join(', ')}) m` : `bounds min moved (${d.map(([lo]) => lo).join(', ')}), max moved (${d.map(([, hi]) => hi).join(', ')}) m`;
    out.push(`${n}: ${what}; ${d.every(([lo, hi]) => !lo && !hi) ? 'same bounds' : shift}`);
  }
  if (a.bounds.min.join() !== b.bounds.min.join() || a.bounds.max.join() !== b.bounds.max.join()) out.push(`asset bounds ${JSON.stringify(a.bounds)} -> ${JSON.stringify(b.bounds)}`);
  if (a.anchors !== b.anchors) out.push('anchors changed');
  if (a.lods !== b.lods) out.push(`levels of detail ${a.lods} -> ${b.lods}`);
  if (a.breakable !== b.breakable) out.push(`breakable pieces ${a.breakable} -> ${b.breakable}`);
  return out.length ? out : null;
}

/** Run tasks [{ root, file, cache }] in up to `workers` child processes. Resolves to results in task order. */
export function runPool(tasks, { workers = MAX_WORKERS, onResult = () => {} } = {}) {
  const n = Math.max(1, Math.min(MAX_WORKERS, workers, tasks.length)), results = new Array(tasks.length);
  let next = 0;
  const lane = () => new Promise((resolve) => {
    let child = null, done = 0, timer = null, cur = -1;
    const spawn = () => { child = fork(SELF, ['--worker'], { stdio: ['ignore', 'ignore', 'inherit', 'ipc'], env: { ...process.env, KILN_INCREMENTAL: '' } }); done = 0;
      child.on('message', ({ i, result }) => { clearTimeout(timer); results[i] = result; onResult(result, tasks[i]); cur = -1; done++; feed(); });
      child.on('exit', () => { if (cur >= 0) { clearTimeout(timer); const t = tasks[cur]; results[cur] = { name: path.basename(t.file).replace(/\.kiln\.js$/, ''), ok: false, error: 'the worker process died' }; onResult(results[cur], t); cur = -1; spawn(); feed(); } }); };
    const feed = () => {
      if (next >= tasks.length) { child.removeAllListeners('exit'); child.kill(); return resolve(); }
      if (done >= TASKS_PER_WORKER) { child.removeAllListeners('exit'); child.kill(); spawn(); }
      cur = next++; const t = tasks[cur];
      timer = setTimeout(() => child.kill('SIGKILL'), TASK_TIMEOUT);
      child.send({ i: cur, ...t });
    };
    spawn(); feed();
  });
  return Promise.all(Array.from({ length: n }, lane)).then(() => results);
}

/** The tracked asset files of this checkout (git ls-files), as names. */
export function trackedAssets() {
  return execFileSync('git', ['ls-files', 'assets/*.kiln.js'], { cwd: ROOT, encoding: 'utf8' }).split('\n').filter(Boolean).map((f) => path.basename(f).replace(/\.kiln\.js$/, '')).sort();
}
/** Extract the tree of `ref` into a fresh directory with node_modules linked; returns its path. */
export function extract(ref, dir = fs.mkdtempSync(path.join(os.tmpdir(), `kiln-compare-${ref}-`))) {
  fs.mkdirSync(dir, { recursive: true });
  const tar = execFileSync('git', ['archive', ref], { cwd: ROOT, maxBuffer: 1 << 30 });
  execFileSync('tar', ['-x', '-C', dir], { input: tar });
  fs.symlinkSync(path.join(ROOT, 'node_modules'), path.join(dir, 'node_modules'));
  return dir;
}

if (process.argv.includes('--worker')) {
  process.on('message', async ({ i, root, file, cache }) => { process.env.KILN_CACHE_DIR = cache; process.send({ i, result: await summarise(root, file) }); });
} else if (process.argv[1] && path.resolve(process.argv[1]) === SELF) {
  const args = process.argv.slice(2), flags = Object.fromEntries(args.filter((a) => a.startsWith('--')).map((a) => { const [k, v] = a.slice(2).split('='); return [k, v ?? true]; }));
  const ref = flags.ref || '9e19fc1', expected = new Set(flags.expect ? String(flags.expect).split(',').filter(Boolean) : EXPECTED);
  const names = args.filter((a) => !a.startsWith('--')).map((a) => a.replace(/\.kiln\.js$/, ''));
  const old = flags.old ? path.resolve(flags.old) : extract(ref), cacheRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'kiln-compare-cache-'));
  const list = names.length ? names : trackedAssets(), tasks = [];
  for (const n of list) {
    const was = path.join(old, 'assets', n + '.kiln.js');
    if (fs.existsSync(was)) tasks.push({ side: 'old', root: old, file: was, cache: path.join(cacheRoot, 'old') });
    tasks.push({ side: 'new', root: ROOT, file: path.join(ROOT, 'assets', n + '.kiln.js'), cache: path.join(cacheRoot, 'new') });
  }
  const t0 = Date.now();
  const results = await runPool(tasks, { workers: +(flags.workers || MAX_WORKERS), onResult: (r) => process.stderr.write(r.ok ? '.' : 'x') });
  process.stderr.write('\n');
  fs.rmSync(cacheRoot, { recursive: true, force: true });
  const by = new Map(); tasks.forEach((t, i) => { const r = results[i]; (by.get(r.name) || by.set(r.name, {}).get(r.name))[t.side] = r; });
  const same = [], onPurpose = [], accident = [], fresh = [], brokenBoth = [];
  for (const n of list) {
    const { old: a, new: b } = by.get(n) || {};
    if (!a) { fresh.push({ name: n, ok: b?.ok, error: b?.error }); continue; }
    const d = differences(a, b);
    if (!d) (a.ok ? same : brokenBoth).push(n);
    else (expected.has(n) ? onPurpose : accident).push({ name: n, d });
  }
  if (flags.json) console.log(JSON.stringify({ ref, same, onPurpose, accident, fresh, brokenBoth, results: Object.fromEntries(by) }, null, 1));
  else {
    console.log(`identical (${same.length}): ${same.join(', ')}`);
    if (brokenBoth.length) console.log(`\nfailed to build before and now, the same way (${brokenBoth.length}): ${brokenBoth.join(', ')}`);
    if (fresh.length) console.log(`\nnew since ${ref} (${fresh.length}): ${fresh.map((f) => f.name + (f.ok ? '' : ' (fails: ' + f.error + ')')).join(', ')}`);
    console.log(`\nchanged on purpose (${onPurpose.length}):`); for (const c of onPurpose) console.log(`  ${c.name}\n${c.d.map((x) => '    ' + x).join('\n')}`);
    const missing = [...expected].filter((n) => list.includes(n) && !onPurpose.some((c) => c.name === n));
    if (missing.length) console.log(`  (expected to change but identical: ${missing.join(', ')})`);
    console.log(`\nchanged by accident (${accident.length}):`); for (const c of accident) console.log(`  ${c.name}\n${c.d.map((x) => '    ' + x).join('\n')}`);
    console.log(`\n${list.length} assets, ${tasks.length} builds, ${((Date.now() - t0) / 1000).toFixed(0)} s`);
  }
  if (!flags.old) fs.rmSync(old, { recursive: true, force: true });
  process.exit(accident.length ? 1 : 0);
}
