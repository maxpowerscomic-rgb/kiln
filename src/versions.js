/**
 * Version history. A version is a numbered folder holding the source code and the
 * built model at that moment, plus a note saying what changed:
 *   versions/<asset>/v003/{ source.kiln.js, tweaks.json?, options.json?, break.json?, rig.json?, model.glb, timeline.*, sheet.png, meta.json }
 * Nothing is ever overwritten: restoring an old version saves it again as the newest.
 * rig.json (assets/<asset>.rig.json, the rig sidecar) is saved since 2026-12-09; meta.json then says "rigFile": true or
 * false. Restoring a version saved before that leaves the current sidecar alone (the version never recorded one).
 * KILN_VERSIONS_ROOT points all of this at another folder with the same layout (assets/, out/, versions/); the tests
 * use it. Unset, it is this kiln folder.
 *
 * Labels: a version you were shown is a whole number (1, 2, 3). Work the builder did
 * before a review is a draft, numbered after the last whole version: 0.1, 0.2, then 1.1.
 * `n` is the plain running count used for folders and never changes.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const CODE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const root = () => (process.env.KILN_VERSIONS_ROOT ? path.resolve(process.env.KILN_VERSIONS_ROOT) : CODE_ROOT);
const dir = (name) => path.join(root(), 'versions', name);
const pad = (n) => 'v' + String(n).padStart(3, '0');
const srcFile = (name) => path.join(root(), 'assets', name + '.kiln.js');
export const tweaksFile = (name) => path.join(root(), 'assets', name + '.tweaks.json');
export const optionsFile = (name) => path.join(root(), 'assets', name + '.options.json');
export const breakFile = (name) => path.join(root(), 'assets', name + '.break.json');
export const rigFile = (name) => path.join(root(), 'assets', name + '.rig.json');
const read = (f) => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : '');
// An empty extra file adds nothing, so the hash of an asset without options, breakable settings or a rig is what it always was.
const hashOf = (name) => crypto.createHash('sha1').update(read(srcFile(name)) + '\0' + read(tweaksFile(name)) + [optionsFile, breakFile, rigFile].map((f) => read(f(name)) && '\0' + read(f(name))).join('')).digest('hex').slice(0, 12);

export function listVersions(name) {
  if (!fs.existsSync(dir(name))) return [];
  let major = 0, draft = 0;
  return fs.readdirSync(dir(name)).filter((d) => /^v\d+$/.test(d)).sort().map((d) => {
    const meta = JSON.parse(fs.readFileSync(path.join(dir(name), d, 'meta.json'), 'utf8'));
    if (meta.draft) draft++; else { major++; draft = 0; }
    return { ...meta, label: meta.draft ? `${major}.${draft}` : String(major), dir: path.join(dir(name), d) };
  });
}

/**
 * Save the current source and build as a new version. Returns null if nothing changed.
 * If nothing changed but the last version was a draft and this save is not, the draft is
 * promoted to a whole-number version instead (a draft that passed review becomes the version).
 */
export function snapshot(name, { note = '', by = 'you', draft = false, extra = {} } = {}) {
  const out = path.join(root(), 'out');
  if (!fs.existsSync(srcFile(name))) throw new Error(`No asset "${name}"`);
  const h = hashOf(name), all = listVersions(name), last = all.at(-1);
  if (last && last.hash === h) {
    if (last.draft && !draft) {
      const { dir: d, label, ...meta } = last;
      fs.writeFileSync(path.join(d, 'meta.json'), JSON.stringify({ ...meta, draft: false, note: note || meta.note, ...extra }, null, 2));
      return listVersions(name).at(-1);
    }
    return null;
  }
  const n = (last?.n || 0) + 1, d = path.join(dir(name), pad(n));
  fs.mkdirSync(d, { recursive: true });
  fs.copyFileSync(srcFile(name), path.join(d, 'source.kiln.js'));
  if (fs.existsSync(tweaksFile(name))) fs.copyFileSync(tweaksFile(name), path.join(d, 'tweaks.json'));
  if (fs.existsSync(optionsFile(name))) fs.copyFileSync(optionsFile(name), path.join(d, 'options.json'));
  if (fs.existsSync(breakFile(name))) fs.copyFileSync(breakFile(name), path.join(d, 'break.json'));
  const rigFileSaved = fs.existsSync(rigFile(name));
  if (rigFileSaved) fs.copyFileSync(rigFile(name), path.join(d, 'rig.json'));
  for (const [from, to] of [['.glb', 'model.glb'], ['.timeline.glb', 'timeline.glb'], ['.timeline.json', 'timeline.json'], ['.sheet.png', 'sheet.png']]) {
    const f = path.join(out, name + from); if (fs.existsSync(f)) fs.copyFileSync(f, path.join(d, to));
  }
  let report = null; try { report = JSON.parse(fs.readFileSync(path.join(out, name + '.report.json'), 'utf8')); } catch { /* not built */ }
  const meta = { n, time: new Date().toISOString().slice(0, 16).replace('T', ' '), note, by, draft, hash: h, tris: report?.tris, parts: report?.parts, match: report?.match?.score, rigFile: rigFileSaved, ...extra };
  fs.writeFileSync(path.join(d, 'meta.json'), JSON.stringify(meta, null, 2));
  return listVersions(name).at(-1);
}

/**
 * snapshot() for people and agents (the CLI and MCP): first builds the current source in memory (src/buildcheck.js,
 * nothing written) and refuses to save a version whose build has errors, unless `force`. Jobs (server/agent.js) call
 * snapshot() directly, as before. Returns { version, refused, errors }: version is snapshot()'s result (null: no change).
 */
export async function snapshotChecked(name, opts = {}, { force = false } = {}) {
  if (!fs.existsSync(srcFile(name))) throw new Error(`No asset "${name}"`);
  if (!force) {
    const { buildErrors } = await import('./buildcheck.js'), res = await buildErrors(srcFile(name));
    if (!res.ok) return { version: null, refused: true, errors: res.errors };
  }
  return { version: snapshot(name, opts), refused: false, errors: [] };
}

/** Copy version n's source (and effect tweaks) back into assets/. The caller rebuilds and snapshots. */
export function restore(name, n) {
  const v = listVersions(name).find((x) => x.n === n);
  if (!v) throw new Error(`${name} has no version ${n}`);
  fs.copyFileSync(path.join(v.dir, 'source.kiln.js'), srcFile(name));
  const t = path.join(v.dir, 'tweaks.json');
  if (fs.existsSync(t)) fs.copyFileSync(t, tweaksFile(name)); else fs.rmSync(tweaksFile(name), { force: true });
  const o = path.join(v.dir, 'options.json');
  if (fs.existsSync(o)) fs.copyFileSync(o, optionsFile(name)); else fs.rmSync(optionsFile(name), { force: true });
  const b = path.join(v.dir, 'break.json');
  if (fs.existsSync(b)) fs.copyFileSync(b, breakFile(name)); else fs.rmSync(breakFile(name), { force: true });
  // The rig sidecar: put back if the version has one, removed if the version recorded that it had none, and left as
  // it is for a version saved before sidecars were kept (meta.json has no "rigFile").
  const g = path.join(v.dir, 'rig.json');
  if (fs.existsSync(g)) fs.copyFileSync(g, rigFile(name)); else if (v.rigFile === false) fs.rmSync(rigFile(name), { force: true });
  return v;
}
