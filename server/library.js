/**
 * The library: display names, folders, prompts and notes for every item.
 * An item's id is its file name (assets/<id>.kiln.js) and never changes, so versions,
 * references and notes stay attached when it is renamed or moved.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { listVersions } from '../src/versions.js';
import { projectOf, loadProjects } from '../src/exemplars.js';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const DIR = { assets: path.join(ROOT, 'assets'), out: path.join(ROOT, 'out'), notes: path.join(ROOT, 'notes'), refs: path.join(ROOT, 'refs'), versions: path.join(ROOT, 'versions'), trash: path.join(ROOT, '.trash') };
const LIB = path.join(ROOT, 'library.json');

const readJSON = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
export const loadLib = () => ({ folders: [], batches: [], items: {}, ...readJSON(LIB, {}) });
export const saveLib = (lib) => fs.writeFileSync(LIB, JSON.stringify(lib, null, 2));

// ------------------------------------------------------------------ styles and batches
/** Style presets: one per file in styles/. The first heading is the name, the first paragraph describes it. */
export function listStyles() {
  const dir = path.join(ROOT, 'styles');
  return fs.readdirSync(dir).filter((f) => f.endsWith('.md')).sort().map((f) => { const t = fs.readFileSync(path.join(dir, f), 'utf8'); return { id: f.slice(0, -3), name: (t.match(/^# (.+)$/m) || [])[1] || f.slice(0, -3), about: (t.match(/^# .+\n+([^#\n].+)/) || [])[1] || '' }; });
}
const cleanStyle = (s) => {
  if (s?.text && String(s.text).trim()) return { text: String(s.text).trim().slice(0, 4000) };
  if (s?.preset && listStyles().some((x) => x.id === s.preset)) return { preset: s.preset };
  throw new Error('Choose a style for this request: an existing batch, a new batch, or a style for this item only');
};
/**
 * What a new request said about style: { batch: '<id>' }, { newBatch: '<name>', preset | text } or { preset | text }.
 * Returns what is stored on the item. Throws when no style was chosen: Kiln has no default style.
 */
export function chooseStyle(choice) {
  const lib = loadLib();
  if (choice?.batch) { if (!lib.batches.some((b) => b.id === choice.batch)) throw new Error('That batch no longer exists'); return { batch: choice.batch }; }
  const style = cleanStyle(choice);
  if (choice.newBatch === undefined) return { style };
  const name = String(choice.newBatch).trim().slice(0, 60); if (!name) throw new Error('Give the new batch a name');
  if (lib.batches.some((b) => b.name.toLowerCase() === name.toLowerCase())) throw new Error(`There is already a batch called "${name}". Pick it from the list, or use another name`);
  const base = name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'batch'; let id = base, n = 2; while (lib.batches.some((b) => b.id === id)) id = `${base}_${n++}`;
  lib.batches.push({ id, name, style, created: new Date().toISOString() }); saveLib(lib);
  return { batch: id };
}
/** An item's style: its batch's, its own, or (items made before styles were asked for) what it was built as. */
export function styleOf(id) {
  const lib = loadLib(), it = lib.items[id] || {}, batch = lib.batches.find((b) => b.id === it.batch);
  let style = batch?.style || it.style;
  if (!style) { const built = readJSON(path.join(DIR.out, id + '.contract.json'), {}).style; style = { preset: built === 'toon' || built === 'voxel' ? built : 'low-poly' }; }
  const text = style.text || (() => { try { return fs.readFileSync(path.join(ROOT, 'styles', style.preset + '.md'), 'utf8'); } catch { return ''; } })();
  return { batch: batch ? { id: batch.id, name: batch.name } : null, preset: style.preset || null, name: style.preset ? listStyles().find((x) => x.id === style.preset)?.name || style.preset : 'Described in words', text, brief: (text.match(/## In brief\n([\s\S]*?)(?=\n## |$)/) || [])[1]?.trim() || text.slice(0, 900) };
}
export const validId = (id) => /^[a-z0-9][a-z0-9_-]{0,60}$/i.test(id || '');

export function uniqueId(text) {
  // "A short sword in the house style: ..." -> "short_sword": drop the article, stop at the first joining word.
  const words = (text || 'item').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter((w, i) => !(i === 0 && ['a', 'an', 'the', 'some', 'make', 'create', 'build', 'model'].includes(w)));
  while (words.length && ['a', 'an', 'the', 'me'].includes(words[0])) words.shift();
  const stop = words.findIndex((w, i) => i > 0 && ['in', 'with', 'that', 'which', 'and', 'for', 'of', 'from', 'like', 'using', 'on', 'made', 'style'].includes(w));
  const base = (stop > 0 ? words.slice(0, stop) : words).slice(0, 3).join('_').slice(0, 32) || 'item';
  let id = base, n = 2;
  while (fs.existsSync(path.join(DIR.assets, id + '.kiln.js')) || loadLib().items[id]) id = `${base}_${n++}`;
  return id;
}

export const readNotes = (id) => readJSON(path.join(DIR.notes, id + '.json'), []);
export const writeNotes = (id, notes) => { fs.mkdirSync(DIR.notes, { recursive: true }); fs.writeFileSync(path.join(DIR.notes, id + '.json'), JSON.stringify(notes, null, 2)); };
export const listRefs = (id) => (fs.existsSync(path.join(DIR.refs, id)) ? fs.readdirSync(path.join(DIR.refs, id)).filter((f) => /\.(png|jpe?g|webp|gif)$/i.test(f)).map((f) => ({ file: f, url: `/kiln-ref/${id}/${encodeURIComponent(f)}`, path: path.join(DIR.refs, id, f) })) : []);

/** Tokens and cost per item, summed over every job recorded in jobs/log.jsonl. */
function usageByItem() {
  const out = {};
  try {
    for (const l of fs.readFileSync(path.join(ROOT, 'jobs', 'log.jsonl'), 'utf8').trim().split('\n')) {
      const r = JSON.parse(l), u = (out[r.id] ||= { jobs: 0, tokens: 0, costUsd: 0, seconds: 0, input: 0, cacheWrite: 0, cacheRead: 0, output: 0 });
      u.jobs++; u.tokens += r.tokens || 0; u.costUsd += r.costUsd || 0; u.seconds += r.seconds || 0;
      for (const k of ['input', 'cacheWrite', 'cacheRead', 'output']) u[k] += r.usage?.[k] || 0;
    }
  } catch { /* no jobs yet */ }
  return out;
}

/**
 * F-625: an item's project, by the exemplars' rule (docs/exemplars.md): an explicit choice made in the app (library.json
 * items[id].project), its batch or folder when projects.json maps them, its exact id, its id prefix, else 'unassigned'.
 */
export const PROJECT_NAMES = { kiln: 'Kiln demos', unassigned: 'Other' };
export function itemProject(id, lib = loadLib(), projects = loadProjects()) {
  const it = lib.items[id] || {};
  if (it.project) return it.project;
  if (it.batch && projects.batches?.[it.batch]) return projects.batches[it.batch];
  if (it.folder && projects.folders?.[it.folder]) return projects.folders[it.folder];
  return projectOf(id, projects);
}
export function setProject(id, project) {
  if (project !== null && !Object.hasOwn(PROJECT_NAMES, project)) throw new Error('Unknown group');
  const lib = loadLib(); lib.items[id] = { ...(lib.items[id] || {}), project: project || null }; saveLib(lib);
}

/** Everything the app needs to draw the library. */
export function state(jobs = []) {
  const lib = loadLib(), usage = usageByItem(), projects = loadProjects();
  const ids = new Set(fs.readdirSync(DIR.assets).filter((f) => f.endsWith('.kiln.js')).map((f) => f.replace('.kiln.js', '')));
  for (const j of jobs) if (j.status !== 'done' && j.status !== 'failed' && j.status !== 'cancelled') ids.add(j.id);
  const items = [...ids].sort().map((id) => {
    const m = lib.items[id] || {}, report = readJSON(path.join(DIR.out, id + '.report.json'), null);
    const has = (ext) => fs.existsSync(path.join(DIR.out, id + ext));
    return {
      id, title: m.title || id, folder: m.folder || null, project: itemProject(id, lib, projects), style: (({ text, brief, ...x }) => x)(styleOf(id)), prompt: m.prompt || null, brief: m.brief || null, test: id.startsWith('_'), report,
      glb: has('.glb') ? `/kiln-out/${id}.glb` : null, timeline: has('.timeline.json') ? `/kiln-out/${id}.timeline.json` : null,
      ref: report?.ref ? '/kiln-fs' + report.ref : null, refs: listRefs(id).map(({ file, url }) => ({ file, url })),
      versions: listVersions(id).map(({ dir, hash, ...v }) => v), critic: readJSON(path.join(DIR.out, id + '.critic.json'), null),
      contract: readJSON(path.join(DIR.out, id + '.contract.json'), null), notes: readNotes(id), usage: usage[id] || null, tweaks: readJSON(path.join(DIR.assets, id + '.tweaks.json'), null),
    };
  });
  return { folders: lib.folders, projects: PROJECT_NAMES, styles: listStyles(), batches: lib.batches.map((b) => ({ id: b.id, name: b.name, style: b.style.preset || null, count: items.filter((i) => i.style.batch?.id === b.id).length })), items };
}

export function rename(id, title) { const lib = loadLib(); lib.items[id] = { ...(lib.items[id] || {}), title: String(title).trim().slice(0, 80) || id }; saveLib(lib); }
export function move(id, folder) { const lib = loadLib(); if (folder && !lib.folders.includes(folder)) lib.folders.push(folder); lib.items[id] = { ...(lib.items[id] || {}), folder: folder || null }; saveLib(lib); }
export function setMeta(id, meta) { const lib = loadLib(); lib.items[id] = { ...(lib.items[id] || {}), ...meta }; saveLib(lib); }

export function folderOp(op, name, to) {
  const lib = loadLib(); name = String(name || '').trim().slice(0, 40);
  if (op === 'add' && name && !lib.folders.includes(name)) lib.folders.push(name);
  if (op === 'rename' && to && lib.folders.includes(name)) { to = String(to).trim().slice(0, 40); lib.folders = lib.folders.map((f) => (f === name ? to : f)); for (const it of Object.values(lib.items)) if (it.folder === name) it.folder = to; }
  if (op === 'remove') { lib.folders = lib.folders.filter((f) => f !== name); for (const it of Object.values(lib.items)) if (it.folder === name) it.folder = null; }   // items become unfiled, never deleted
  saveLib(lib);
}

/** Delete = move everything about the item into .trash/<id>-<time>/ so it can be recovered by hand. */
export function trash(id) {
  const dest = path.join(DIR.trash, `${id}-${new Date().toISOString().replace(/[:.]/g, '-')}`);
  fs.mkdirSync(dest, { recursive: true });
  const mv = (from, to) => { if (fs.existsSync(from)) fs.renameSync(from, path.join(dest, to)); };
  mv(path.join(DIR.assets, id + '.kiln.js'), 'source.kiln.js'); mv(path.join(DIR.assets, id + '.tweaks.json'), 'tweaks.json');
  mv(path.join(DIR.assets, id + '.options.json'), 'options.json'); mv(path.join(DIR.assets, id + '.break.json'), 'break.json'); mv(path.join(DIR.assets, id + '.rig.json'), 'rig.json');
  mv(path.join(DIR.versions, id), 'versions'); mv(path.join(DIR.refs, id), 'refs'); mv(path.join(DIR.notes, id + '.json'), 'notes.json');
  for (const f of fs.existsSync(DIR.out) ? fs.readdirSync(DIR.out) : []) if (f.startsWith(id + '.')) mv(path.join(DIR.out, f), f);
  const lib = loadLib(); fs.writeFileSync(path.join(dest, 'library-entry.json'), JSON.stringify(lib.items[id] || {}, null, 2));
  delete lib.items[id]; saveLib(lib);
  return dest;
}
