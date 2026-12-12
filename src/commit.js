/**
 * The Kiln commit a result was made with: `git rev-parse --short HEAD`, plus "+dirty" when anything that decides a result
 * is uncommitted (tracked changes under the code folders, new .js files there, or tracked changes to asset sources,
 * style guides, surface recipes or the cheat sheet). "unknown" without git. Shared by the bench (bench/results.js) and
 * the contract (src/contract.js); read once per process per folder.
 */
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
/** Folders whose tracked, changed files make the commit "dirty": the code that produces results. */
export const CODE_DIRS = ['src', 'bin', 'server', 'bench', 'mcp', 'surface', 'runtime'];
/** Other folders and files that change what a result means: asset sources, style guides, surface recipes, the cheat sheet (the builder's prompt). */
export const INPUT_PATHS = ['assets', 'styles', 'surfaces', 'CHEATSHEET.md'];
const cache = new Map();
export function kilnCommit(cwd = ROOT, { fresh = false } = {}) {
  if (!fresh && cache.has(cwd)) return cache.get(cwd);
  const r = spawnSync('git', ['rev-parse', '--short', 'HEAD'], { cwd, encoding: 'utf8' });
  let v = 'unknown';
  if (r.status === 0 && r.stdout.trim()) {
    const out = (...a) => { const x = spawnSync('git', a, { cwd, encoding: 'utf8' }); return x.status === 0 ? x.stdout.trim() : ''; };
    const dirty = out('status', '--porcelain', '--untracked-files=no', '--', ...CODE_DIRS, ...INPUT_PATHS)
      || out('ls-files', '--others', '--exclude-standard', '--', ...CODE_DIRS.map((d) => d + '/*.js'));    // a pathspec glob also matches in subfolders
    v = r.stdout.trim() + (dirty ? '+dirty' : '');
  }
  cache.set(cwd, v);
  return v;
}
