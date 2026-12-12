/**
 * Path rules for the Kiln MCP server, kept apart from server.js so the tests can call them directly.
 *
 * These rules limit what a tool CALLER can name: which files the server reads, renders or writes on
 * the caller's behalf. They do not limit the asset code itself. A .kiln.js file is a program; building
 * it runs it with this user's permissions, and it can read or write anything this user can.
 *
 * The rules:
 * - An asset name is letters, digits, _ and - only (1 to 64 characters): no slash, backslash, dot or empty name.
 * - Every per-asset file the server reads or writes (assets/, out/, notes/, versions/) must resolve, after
 *   following symlinks, inside the kiln folder. A symlink that leads out is refused, before any read or write.
 * - A GLB a caller names (kiln_compare, kiln_inspect, kiln_profile), and an asset's reference model, must
 *   resolve inside the workspace (the folder that holds the kiln folder).
 */
import fs from 'node:fs';
import path from 'node:path';

export const isInside = (base, p) => { const rel = path.relative(base, p); return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel)); };

export const ASSET_FILES = ['.kiln.js', '.tweaks.json', '.options.json', '.break.json', '.rig.json', '.lock.json'];
export const OUT_FILES = ['.glb', '.report.json', '.contract.json', '.sheet.png', '.timeline.glb', '.timeline.json', '.rig.glb', '.rig.report.json', '.rig.contract.json', '.rig.sheet.png', '.motion.json'];

/** realpath of p, or of its nearest existing ancestor with the rest appended (for files not written yet). */
function resolveReal(p) {
  let cur = path.resolve(p);
  const rest = [];
  for (;;) {
    try { return path.join(fs.realpathSync(cur), ...rest); } catch (e) {
      if (e.code !== 'ENOENT' && e.code !== 'ENOTDIR') throw e;
      // A dangling symlink: judge it by where it points (a later write would create the file there).
      let link = null;
      try { if (fs.lstatSync(cur).isSymbolicLink()) link = fs.readlinkSync(cur); } catch { /* does not exist */ }
      if (link !== null) return resolveReal(path.resolve(path.dirname(cur), link, ...rest));
      const up = path.dirname(cur);
      if (up === cur) return path.join(cur, ...rest);
      rest.unshift(path.basename(cur)); cur = up;
    }
  }
}

/** All path rules, for a kiln folder at `root` (already a real path). */
export function makePaths(root) {
  const ROOT = root;
  const WORKSPACE = path.dirname(ROOT);                       // GLB paths may live anywhere under here
  const ASSETS = path.join(ROOT, 'assets'), OUT = path.join(ROOT, 'out'), NOTES = path.join(ROOT, 'notes'), VERSIONS = path.join(ROOT, 'versions');

  /** Refuse a path that is, or will be once written, outside `base` after following symlinks. Returns the path unchanged. */
  function contained(p, base = ROOT, what = 'the kiln folder') {
    const abs = path.resolve(p);
    if (!isInside(base, abs)) throw new Error(`Path is outside ${what}: ${abs}`);
    const real = resolveReal(abs);
    if (!isInside(base, real)) throw new Error(`Refused: ${abs} leads outside ${what} (to ${real}) through a symlink.`);
    return abs;
  }

  function assetName(name) {
    if (typeof name !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(name)) throw new Error(`Invalid asset name ${JSON.stringify(name)}: use letters, digits, _ and - only (no path, no extension).`);
    return name;
  }
  const assetPath = (name) => path.join(ASSETS, assetName(name) + '.kiln.js');
  const listAssetNames = () => (fs.existsSync(ASSETS) ? fs.readdirSync(ASSETS) : []).filter((f) => f.endsWith('.kiln.js')).map((f) => f.slice(0, -'.kiln.js'.length)).sort();

  /** Every file the server may read or write for this asset, checked: none may lead out of the kiln folder. */
  function guardAsset(name) { return guardFiles(assetName(name)); }
  /** The same checks for a name already read from assets/ (so it holds no slash), without the name rule. */
  function guardFiles(name) {
    for (const ext of ASSET_FILES) contained(path.join(ASSETS, name + ext));
    for (const ext of OUT_FILES) contained(path.join(OUT, name + ext));
    contained(path.join(NOTES, name + '.json'));
    const vdir = contained(path.join(VERSIONS, name));
    if (fs.existsSync(vdir)) for (const v of fs.readdirSync(vdir)) {
      const d = contained(path.join(vdir, v));
      if (fs.statSync(d).isDirectory()) for (const f of fs.readdirSync(d)) contained(path.join(d, f));
    }
    return name;
  }

  function existingAsset(name) {
    const f = assetPath(name);
    guardAsset(name);
    if (!fs.existsSync(f)) throw new Error(`No asset "${name}". Assets: ${listAssetNames().join(', ') || '(none)'}`);
    return f;
  }

  /** A caller-supplied GLB path: relative paths resolve against the kiln folder; the real file must be under WORKSPACE. */
  function glbPath(p) {
    if (typeof p !== 'string' || !p.trim()) throw new Error('Missing GLB path.');
    const abs = path.resolve(ROOT, p);
    const outside = (f) => new Error(`GLB paths must be under ${WORKSPACE} (got ${f}).`);
    if (!isInside(WORKSPACE, abs)) throw outside(abs);
    if (path.extname(abs).toLowerCase() !== '.glb') throw new Error(`Not a .glb file: ${p}`);
    if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) throw new Error(`No such file: ${abs}`);
    const real = fs.realpathSync(abs);                          // a symlink must not lead out of the workspace either
    if (!isInside(WORKSPACE, real)) throw outside(real);
    return real;
  }

  /** A path Kiln itself reported (GLB, report) or a file the server writes: must stay inside the kiln folder, symlinks included. */
  const kilnFile = (p) => contained(path.resolve(ROOT, p));

  /** An asset's reference model, from its build report: shown only if it resolves inside the workspace. */
  function referenceOf(report) {
    if (!report.ref) return { ref: null };
    if (!fs.existsSync(report.ref)) return { ref: null, warning: `reference not found: ${report.ref}` };
    const real = fs.realpathSync(report.ref);
    if (!isInside(WORKSPACE, real)) return { ref: null, warning: `reference is outside ${WORKSPACE}, not shown: ${real}` };
    return { ref: real };
  }

  return { ROOT, WORKSPACE, ASSETS, OUT, NOTES, VERSIONS, contained, assetName, assetPath, listAssetNames, guardAsset, guardFiles, existingAsset, glbPath, kilnFile, referenceOf };
}
