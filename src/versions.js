/**
 * Version history. A version is a numbered folder holding the source code and the
 * built model at that moment, plus a note saying what changed:
 *   versions/<asset>/v003/{ source.kiln.js, tweaks.json?, model.glb, timeline.*, sheet.png, meta.json }
 * Nothing is ever overwritten: restoring an old version saves it again as the newest.
 *
 * Labels: a version you were shown is a whole number (1, 2, 3). Work the builder did
 * before a review is a draft, numbered after the last whole version: 0.1, 0.2, then 1.1.
 * `n` is the plain running count used for folders and never changes.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = (name) => path.join(ROOT, 'versions', name);
const pad = (n) => 'v' + String(n).padStart(3, '0');
const srcFile = (name) => path.join(ROOT, 'assets', name + '.kiln.js');
export const tweaksFile = (name) => path.join(ROOT, 'assets', name + '.tweaks.json');
export const optionsFile = (name) => path.join(ROOT, 'assets', name + '.options.json');
export const breakFile = (name) => path.join(ROOT, 'assets', name + '.break.json');
const read = (f) => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : '');
const hashOf = (name) => crypto.createHash('sha1').update(read(srcFile(name)) + '\0' + read(tweaksFile(name)) + (read(optionsFile(name)) && '\0' + read(optionsFile(name))) + (read(breakFile(name)) && '\0' + read(breakFile(name)))).digest('hex').slice(0, 12);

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
  const out = path.join(ROOT, 'out');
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
  for (const [from, to] of [['.glb', 'model.glb'], ['.timeline.glb', 'timeline.glb'], ['.timeline.json', 'timeline.json'], ['.sheet.png', 'sheet.png']]) {
    const f = path.join(out, name + from); if (fs.existsSync(f)) fs.copyFileSync(f, path.join(d, to));
  }
  let report = null; try { report = JSON.parse(fs.readFileSync(path.join(out, name + '.report.json'), 'utf8')); } catch { /* not built */ }
  const meta = { n, time: new Date().toISOString().slice(0, 16).replace('T', ' '), note, by, draft, hash: h, tris: report?.tris, parts: report?.parts, match: report?.match?.score, ...extra };
  fs.writeFileSync(path.join(d, 'meta.json'), JSON.stringify(meta, null, 2));
  return listVersions(name).at(-1);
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
  return v;
}
