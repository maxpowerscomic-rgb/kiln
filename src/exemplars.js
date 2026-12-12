/**
 * The exemplar index and retrieval (spec C1): compact, source-free descriptions of accepted assets, so a builder can be shown what
 * a good asset of its family looks like. An exemplar is made only from what a build and its contract know. Never the source code,
 * never a prompt, never a reference image, never a path. Nothing here changes any prompt: it builds the index and answers
 * retrieve(); wiring is somebody else's, later. See docs/exemplars.md.
 *
 *   kiln exemplars build [--index=<file>]                         writes exemplars/index.json (generated, git-ignored)
 *   kiln exemplars find --family=<f> --style=<s> --project=<p> [--subtype=<w>] [--n=2] [--index=<file>]
 *   kiln exemplars list [--index=<file>]
 *
 * Projects (a hard rule): every asset belongs to one project (exemplars/projects.json, by id prefix). retrieve() returns only
 * exemplars of the asking job's project, of the `open` projects (Kiln's own demo assets) and of projects or asset ids the owner has
 * listed in `shareable` (empty until the owner fills it in). An asset in no project is 'unassigned' and private to it.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const DIR = path.join(ROOT, 'exemplars');
export const INDEX_FILE = path.join(DIR, 'index.json');
export const SCHEMA = 1;
const readJSON = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
export const loadProjects = (file = path.join(DIR, 'projects.json')) => readJSON(file, { prefixes: {}, default: 'unassigned', open: ['kiln'], shareable: [] });
export const loadFamilies = (file = path.join(DIR, 'families.json')) => readJSON(file, { order: [], keywords: {} });
export const FAMILIES = ['prop', 'weapon_tool', 'vehicle', 'foliage', 'building_kit', 'humanoid', 'creature', 'surface_decal', 'breakable', 'rigged_character', 'other'];

// ------------------------------------------------------------------ project and family
/** The project of an asset id: its exact entry in projects.json `ids`, else the longest matching prefix, else the default ('unassigned'). */
export function projectOf(id, projects = loadProjects()) {
  if (projects.ids && Object.hasOwn(projects.ids, id)) return projects.ids[id];
  const hit = Object.keys(projects.prefixes || {}).filter((p) => id.startsWith(p)).sort((a, b) => b.length - a.length)[0];
  return hit ? projects.prefixes[hit] : projects.default || 'unassigned';
}
/** Words of a name: split on _ - space and case changes, lower-case. */
export const wordsOf = (s) => String(s || '').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
/** { family, subtype } from words alone. No model. */
export function classify({ id, title = '', summary = '' }, table = loadFamilies()) {
  const words = [...wordsOf(id), ...wordsOf(title), ...wordsOf(String(summary).slice(0, 80))];
  for (const family of table.order || []) for (const kw of table.keywords[family] || []) {
    if (words.some((w) => w === kw || (kw.length >= 4 && w.startsWith(kw)))) return { family, subtype: kw };
  }
  return { family: 'other', subtype: null };
}

// ------------------------------------------------------------------ building one exemplar
const r2 = (v) => +(+v).toFixed(2);
const frac = (v, lo, hi) => (hi - lo > 1e-9 ? r2((v - lo) / (hi - lo)) : 0.5);

/**
 * An exemplar from a contract (makeContract output) and what the build adds: { family, subtype, project, accepted, pitfalls, rig,
 * kitPieces, kit, budget, breakable }. The contract's `usage` snippet is never read.
 */
export function exemplarFromContract(contract, extra = {}) {
  const b = contract.bounds, lo = b.min, hi = b.max, size = [contract.size.width, contract.size.height, contract.size.depth], H = Math.max(size[1], 1e-9);
  const parts = contract.parts.map((p) => {
    const ph = p.max[1] - p.min[1];
    return { name: p.name, material: p.surf || p.swatch, finish: p.finish === 'standard' ? undefined : p.finish, tris: p.triangles, share: r2(ph / H),
      at: [frac((p.min[0] + p.max[0]) / 2, lo[0], hi[0]), frac((p.min[1] + p.max[1]) / 2, lo[1], hi[1]), frac((p.min[2] + p.max[2]) / 2, lo[2], hi[2])], ...(p.rides && { rides: p.rides }) };
  });
  const clean = (o) => JSON.parse(JSON.stringify(o));      // drops undefined
  return clean({
    id: contract.name, project: extra.project ?? 'unassigned', family: extra.family ?? 'other', subtype: extra.subtype ?? null, style: contract.style === 'standard' ? 'low-poly' : contract.style,   // 'standard' is the build's name for no meta.style, which Kiln treats as low-poly
    scaleClass: extra.scaleClass ?? null,
    accepted: extra.accepted ?? null, size: size.map(r2), proportions: [r2(size[0] / H), 1, r2(size[2] / H)], triangles: contract.triangles, budget: extra.budget ?? null,
    parts,
    options: contract.options.map((o) => ({ key: o.key, on: o.on, ...(o.choices ? { choices: o.choices } : { range: [o.min, o.max] }) })),
    joints: contract.joints.map((j) => ({ part: j.part, type: j.type, range: j.range })),
    anchors: contract.anchors.map((a) => ({ name: a.name, at: [frac(a.at[0], lo[0], hi[0]), frac(a.at[1], lo[1], hi[1]), frac(a.at[2], lo[2], hi[2])] })),
    states: contract.states.map((s) => s.state),
    breakable: contract.breakable ? { material: contract.breakable.material, pieces: contract.breakable.pieces } : null,
    rig: extra.rig ?? null, kit: extra.kit ?? null, kitPieces: extra.kitPieces ?? [], pitfalls: extra.pitfalls ?? [],
  });
}

const NOT_PIECES = new Set(['push', 'pop', 'shift', 'unshift', 'map', 'filter', 'forEach', 'reduce', 'concat', 'slice', 'splice', 'flat', 'flatMap', 'find', 'some', 'every', 'includes', 'sort', 'reverse', 'join', 'at', 'keys', 'values', 'entries']);
/**
 * The names of the parts.* helpers (src/parts.js) an asset's source calls: names only, never the source. `known` (the helper names that
 * exist) filters out a local array that happens to be called `parts`; without it, array methods are left out.
 */
export function kitPiecesIn(sourceText, known = null) {
  const names = [...String(sourceText).matchAll(/\bparts\.([A-Za-z][A-Za-z0-9_]*)\s*\(/g)].map((m) => m[1]).filter((n) => (known ? known.includes(n) : !NOT_PIECES.has(n)));
  return [...new Set(names.map((n) => 'parts.' + n))].sort();
}

// ------------------------------------------------------------------ what counts as accepted
/**
 * { basis: 'hand' | 'version' | 'score', score } or null (not accepted). No quality judgement is made here.
 *  jobs      the asset's create/edit rows in jobs/log.jsonl ({ status, scores })
 *  versions  listVersions(id) entries ({ draft })
 *  rejected  true when the evidence store records a rejected or abandoned outcome for it
 */
export function acceptance({ jobs = [], versions = [], rejected = false }) {
  if (rejected) return null;
  const done = jobs.filter((j) => j.status === 'done' && (j.scores || []).length), final = done.length ? done.at(-1).scores.at(-1) : null;
  const whole = versions.some((v) => !v.draft);
  if (whole) return { basis: 'version', score: final };
  if (done.length) return { basis: 'score', score: final };
  if (!jobs.length) return { basis: 'hand', score: null };
  return null;
}

// ------------------------------------------------------------------ building the index
const readLines = (f) => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean) : []);

/**
 * Build the index in memory: every asset in `assetsDir` (not starting with `_`) that builds without errors and is accepted.
 * Nothing is exported and nothing is written but the returned object. options: { assetsDir, logFile, library, events, versionsOf,
 * kitsDir, projects, families, only }.
 */
export async function buildIndex({ assetsDir = path.join(ROOT, 'assets'), logFile = path.join(ROOT, 'jobs', 'log.jsonl'), library = readJSON(path.join(ROOT, 'library.json'), { items: {} }), events = null,
  versionsOf = null, kitsDir = path.join(ROOT, 'kits'), projects = loadProjects(), families = loadFamilies(), only = null, onSkip = () => {} } = {}) {
  const { buildAsset } = await import('./build.js'), { check } = await import('./check.js'), { makeContract } = await import('./contract.js');
  const { defectsOf } = await import('./defects.js'), { listVersions } = await import('./versions.js'), { readReviews } = await import('./evidence.js');
  const evs = events ?? readReviews({});
  const log = readLines(logFile).filter((r) => ['create', 'edit'].includes(r.kind));
  const known = await (async () => { try { const k = await (await import('./dsl.js')).loadKit(); return Object.keys((await import('./parts.js')).makeParts(k)); } catch { return null; } })();
  const kitOf = new Map(); for (const f of fs.existsSync(kitsDir) ? fs.readdirSync(kitsDir).filter((x) => x.endsWith('.kit.json')) : []) { const k = readJSON(path.join(kitsDir, f), {}); for (const m of k.members || []) kitOf.set(m.asset, k.id); }
  const ids = fs.readdirSync(assetsDir).filter((f) => f.endsWith('.kiln.js') && !f.startsWith('_')).map((f) => f.replace(/\.kiln\.js$/, '')).filter((id) => !only || only.includes(id)).sort();
  const items = [], skipped = [];
  for (const id of ids) {
    const rejected = evs.some((e) => e.assetId === id && e.type === 'outcome' && ['rejected', 'abandoned'].includes(e.outcome));
    const accepted = acceptance({ jobs: log.filter((r) => r.id === id), versions: versionsOf ? versionsOf(id) : listVersions(id), rejected });
    if (!accepted) { skipped.push({ id, why: 'no accepted outcome' }); onSkip(id, 'no accepted outcome'); continue; }
    const file = path.join(assetsDir, id + '.kiln.js');
    let built, report;
    try { built = await buildAsset(file, { timeline: false, breakable: true }); report = check(built); } catch (e) { skipped.push({ id, why: 'does not build' }); onSkip(id, 'does not build'); continue; }
    if (report.errors.length) { skipped.push({ id, why: 'build errors' }); onSkip(id, 'build errors'); continue; }
    const contract = makeContract(built, report), lib = library.items?.[id] || {};
    const { family, subtype } = classify({ id, title: lib.title || '', summary: lib.prompt || '' }, families);
    let rig = null;
    try { const { rigSpec, makeRig } = await import('./rig.js'), spec = rigSpec(built); if (spec) { const r = makeRig(built, spec); rig = { bones: r.bones.length, clips: Object.keys(Array.isArray(spec.clips) ? Object.fromEntries(spec.clips.map((c) => [c.name, 1])) : spec.clips || {}) }; } } catch { /* no rig */ }
    const codes = new Map();
    for (const e of evs.filter((x) => x.assetId === id)) for (const d of defectsOf(e)) codes.set(d.code, (codes.get(d.code) || 0) + 1);
    const pitfalls = [...codes.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 5).map(([code, n]) => ({ code, n }));
    const ex = exemplarFromContract(contract, { project: projectOf(id, projects), family: rig ? 'rigged_character' : family, subtype, scaleClass: built.meta.scaleClass ?? null, accepted, budget: built.meta.budget ?? null, rig, kit: kitOf.get(id) ?? null,
      kitPieces: kitPiecesIn(fs.readFileSync(file, 'utf8'), known), pitfalls });
    for (const p of built.parts) if (p.surf?.type) { const part = ex.parts.find((q) => q.name === p.name); if (part) part.material = 'surf:' + p.surf.type; }     // a baked part is described by its surface type
    items.push(ex);
  }
  return { schema: SCHEMA, built: new Date().toISOString(), count: items.length, skipped: skipped.length, exemplars: items };
}
export function writeIndex(index, file = INDEX_FILE) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(index)); return file; }
export function loadIndex(file = INDEX_FILE) {
  if (!fs.existsSync(file)) throw new Error(`no exemplar index at ${path.relative(ROOT, file) || file}: run  kiln exemplars build`);
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

// ------------------------------------------------------------------ retrieval
/** May an exemplar be shown to a job of `project`? Its own project, an open project, or something the owner put in `shareable`. */
export function allowed(ex, project, projects = loadProjects()) {
  const asking = project || projects.default || 'unassigned', share = new Set(projects.shareable || []);
  const own = projects.ids && Object.hasOwn(projects.ids, ex.id) ? projects.ids[ex.id] : ex.project;   // an exact id in projects.json wins over what the index recorded, so no rebuild is needed
  return own === asking || (projects.open || []).includes(own) || share.has(own) || share.has(ex.id);
}
const BASIS = { hand: 12, version: 6, score: 2 };
/** Rank value: family and subtype, style, how it was accepted, its score, and few known pitfalls. */
export function rankOf(ex, q) {
  let s = 0;
  if (q.family && ex.family === q.family) s += 100;
  if (q.subtype && ex.subtype === q.subtype) s += 20;
  if (q.style && ex.style === q.style) s += 10;
  s += BASIS[ex.accepted?.basis] ?? 0;
  s += (ex.accepted?.score ?? 0) / 10;
  s -= Math.min(5, (ex.pitfalls || []).reduce((a, p) => a + p.n, 0)) * 0.7;
  return s;
}
/**
 * retrieve({ family, subtype, style, project, n }) -> at most n exemplars (default 2), best first, only of the family when one is asked
 * for, and only those the project may see. options: { index, projects }.
 */
export function retrieve(q = {}, { index = null, projects = loadProjects() } = {}) {
  const idx = index || loadIndex(), n = Math.max(1, Math.min(10, q.n ?? 2));
  return idx.exemplars.filter((e) => allowed(e, q.project, projects) && (!q.family || e.family === q.family))
    .map((e) => ({ e, s: rankOf(e, q) })).sort((a, b) => b.s - a.s || a.e.id.localeCompare(b.e.id)).slice(0, n).map((x) => x.e);
}

// ------------------------------------------------------------------ the text form
export const LIMITS = { words: 120, chars: 900 };
const pct = (v) => Math.round(v * 100);
const words = (s) => s.split(/\s+/).filter(Boolean).length;
/**
 * One exemplar as compact text for a builder: part plan and proportions first, then options, joints, anchors, then known pitfalls.
 * At most 120 words and 900 characters: the part list is shortened first (the biggest parts stay), then the rest.
 */
export function formatExemplar(e, limits = LIMITS) {
  if (!limits || typeof limits !== 'object') limits = LIMITS;       // so that [].map(formatExemplar) cannot pass an index as the limits
  const head = `${e.id} (${e.family}${e.subtype ? '/' + e.subtype : ''}, ${e.style}): ${e.size.join(' x ')} m, w:h:d = ${e.proportions.join(':')}, ${e.triangles}${e.budget ? '/' + e.budget : ''} tris.`;
  const partText = (p) => `${p.name}(${p.material}${p.finish ? ',' + p.finish : ''},${pct(p.share)}%h,y${pct(p.at[1])}${p.rides ? ',on ' + p.rides : ''})`;
  const biggest = [...e.parts].sort((a, b) => b.share - a.share || b.tris - a.tris);
  const tails = (k) => {
    const out = [];
    if (e.options.length) out.push('Options: ' + e.options.slice(0, k).map((o) => `${o.key}${o.choices ? '[' + o.choices.join('|') + ']' : '[' + o.range.join('-') + ']'}>${[].concat(o.on).join('+')}`).join(', ') + '.');
    if (e.joints.length) out.push('Joints: ' + e.joints.slice(0, k).map((j) => `${j.part} ${j.type} ${j.range.join('..')}`).join(', ') + '.');
    if (e.anchors.length) out.push('Anchors: ' + e.anchors.slice(0, k).map((a) => `${a.name}@${a.at.map(pct).join(',')}`).join(', ') + '.');
    if (e.states.length) out.push('States: ' + e.states.slice(0, k).join(', ') + '.');
    if (e.breakable) out.push(`Breakable ${e.breakable.material}, ${e.breakable.pieces} pieces.`);
    if (e.rig) out.push(`Rig: ${e.rig.bones} bones${e.rig.clips.length ? ', clips ' + e.rig.clips.slice(0, 4).join('/') : ''}.`);
    const uses = [...(e.kitPieces || []), ...(e.kit ? ['kit ' + e.kit] : [])];
    if (uses.length) out.push('Uses: ' + uses.slice(0, k).join(', ') + '.');
    if (e.pitfalls?.length) out.push('Known pitfalls: ' + e.pitfalls.slice(0, 3).map((p) => p.code).join(', ') + '.');
    return out;
  };
  for (let np = biggest.length; np >= 1; np--) for (let k = 6; k >= 1; k--) {
    const plan = 'Parts: ' + biggest.slice(0, np).map(partText).join(' ') + (np < biggest.length ? ` +${biggest.length - np} more.` : '');
    const text = [head, plan, ...tails(k)].join(' ');
    if (words(text) <= limits.words && text.length <= limits.chars) return text;
  }
  return head.slice(0, limits.chars);
}

// ------------------------------------------------------------------ command line
export async function main(args, flags = {}) {
  const sub = args[0], file = flags.index && flags.index !== true ? path.resolve(String(flags.index)) : INDEX_FILE;
  if (sub === 'build') {
    const index = await buildIndex({ onSkip: (id, why) => { if (flags.verbose) console.log(`  skip ${id}: ${why}`); } }), out = writeIndex(index, file);
    const by = (k) => index.exemplars.reduce((m, e) => ((m[e[k]] = (m[e[k]] || 0) + 1), m), {}), kb = Math.round(fs.statSync(out).size / 1024);
    console.log(`${index.count} exemplars indexed (${index.skipped} assets skipped), ${kb} KB -> ${path.relative(ROOT, out) || out}`);
    console.log('  by family:  ' + Object.entries(by('family')).sort().map(([k, v]) => `${k} ${v}`).join(', '));
    console.log('  by project: ' + Object.entries(by('project')).sort().map(([k, v]) => `${k} ${v}`).join(', '));
    return;
  }
  if (sub === 'find') {
    const q = { family: flags.family && flags.family !== true ? String(flags.family) : undefined, subtype: flags.subtype && flags.subtype !== true ? String(flags.subtype) : undefined, style: flags.style && flags.style !== true ? String(flags.style) : undefined, project: flags.project && flags.project !== true ? String(flags.project) : undefined, n: flags.n ? +flags.n : 2 };
    if (q.family && !FAMILIES.includes(q.family)) throw new Error(`--family is one of ${FAMILIES.join(', ')}`);
    const found = retrieve(q, { index: loadIndex(file) });
    if (!found.length) { console.log('no exemplar for that family and project (an exemplar of another project is never shown unless the owner has put it in shareable)'); return; }
    console.log(found.map((e) => formatExemplar(e)).join('\n\n'));
    return;
  }
  if (sub === 'list' || !sub) { const idx = loadIndex(file); for (const e of idx.exemplars) console.log(`${e.id.padEnd(24)} ${e.project.padEnd(13)} ${e.family.padEnd(17)} ${String(e.subtype ?? '-').padEnd(10)} ${e.accepted.basis}${e.accepted.score != null ? ' ' + e.accepted.score : ''}`); return; }
  throw new Error('usage: kiln exemplars build | find --family=<f> [--style=<s>] [--project=<p>] [--subtype=<w>] [--n=2] | list');
}
