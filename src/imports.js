/**
 * The files an asset's code is made of: its source and every module it imports by a relative path, recursively
 * (assets/_mo_lib.js and the like). Shared by the contract's sourceHash (src/contract.js) and, if it wants it, the
 * build cache's import screen (src/buildgraph.js importClosure does the same walk today).
 * Only files inside `within` (default: the kiln folder, plus the source's own folder for assets kept elsewhere) are
 * followed; symlinks are resolved first, so nothing outside is read.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const IMPORT = /(?:\bfrom\s*|\bimport\s*\(?\s*)['"](\.{1,2}\/[^'"]+)['"]/g;

/** [absolute path, ...] of a source file and every relative import it reaches, sorted, the source first. */
export function importClosure(file, { within = null } = {}) {
  const start = fs.realpathSync(path.resolve(file)), roots = (within ? [].concat(within) : [ROOT, path.dirname(start)]).map((r) => { try { return fs.realpathSync(r); } catch { return path.resolve(r); } });
  const inside = (f) => roots.some((r) => f === r || f.startsWith(r + path.sep)), seen = new Set();
  const walk = (f) => {
    let real; try { real = fs.realpathSync(f); } catch { return; }
    if (seen.has(real) || !inside(real) || !fs.statSync(real).isFile()) return;
    seen.add(real);
    for (const m of fs.readFileSync(real, 'utf8').matchAll(IMPORT)) { let t = path.resolve(path.dirname(real), m[1]); if (!/\.[cm]?js$|\.json$/.test(t) && !fs.existsSync(t)) t += '.js'; walk(t); }
  };
  walk(start);
  return [start, ...[...seen].filter((f) => f !== start).sort()];
}
