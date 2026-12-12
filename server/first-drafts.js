/**
 * Better first drafts (spec C1, C2, C4), three parts, each opt-in in kiln.config.json and off by default:
 *
 *   "exemplars": true            the create prompt ends with one or two accepted assets of the same family and project
 *   "briefs": "structured"       the brief also returns a JSON block of required parts, options, joints, anchors, states and
 *                                more; the required names become build checks (src/gates.js checkRequirements)
 *   "candidates": 2..4           the first draft is built N times, cheaply, and the one with the fewest severity-weighted
 *                                defects is kept (the reviewer breaks a tie)
 *
 * server/agent.js passes its unchanged prompts through firstDraftExtras() and briefExtras(); with every part off they
 * return the same string, byte for byte (test/prompt-freeze.test.js, test/first-drafts.test.js). See docs/first-drafts.md.
 */
import fs from 'node:fs';
import path from 'node:path';
import { retrieve, formatExemplar, loadIndex, loadProjects, classify, INDEX_FILE } from '../src/exemplars.js';
import { ROOT, styleOf } from './library.js';

const sev = { blocker: 8, major: 4, minor: 2, polish: 1 };
export const MAX_CANDIDATES = 4;
/** Which parts are on for a job: the config, or the job's own spec (spec.exemplars, spec.briefs, spec.candidates). */
export function partsOn(job = {}, cfg = {}) {
  const ex = job.exemplars ?? cfg.exemplars, br = job.briefs ?? cfg.briefs, ca = job.candidates ?? cfg.candidates;
  const n = Number.isInteger(ca) && ca > 1 ? ca : 0;
  if (n > MAX_CANDIDATES) throw new Error(`candidates: ${n} is more than ${MAX_CANDIDATES}; each is a paid builder run`);
  return { exemplars: ex === true, briefs: br === 'structured' ? 'structured' : null, candidates: n || null };
}

// ------------------------------------------------------------------ exemplars (C1)
/**
 * The project a job belongs to: its library item's batch or folder when exemplars/projects.json maps them
 * ("batches": { "<batch id>": "<project>" }, "folders": { "<folder>": "<project>" }), else its exact id in "ids", else its id prefix, else unassigned.
 * App jobs get ids with no prefix, so the batch or folder is how they find their project.
 */
export function jobProject(job, { projects = loadProjects(), library = null } = {}) {
  const it = library?.items?.[job.id] || {};
  if (it.project) return it.project;                     // F-625: the group the owner put the item in, in the app
  if (it.batch && projects.batches?.[it.batch]) return projects.batches[it.batch];
  if (it.folder && projects.folders?.[it.folder]) return projects.folders[it.folder];
  if (projects.ids && Object.hasOwn(projects.ids, job.id)) return projects.ids[job.id];
  return Object.keys(projects.prefixes || {}).filter((p) => job.id.startsWith(p)).sort((a, b) => b.length - a.length).map((p) => projects.prefixes[p])[0] || projects.default || 'unassigned';
}
/**
 * The first builder prompt, with what the switched-on parts add at its end (after everything the prompt had, so the
 * cached system block and the prompt's own text are untouched). Off: the prompt itself.
 * Side effects on the job: job.exemplarIds (the ids shown) and a log line when the index is missing.
 */
const jobLog = (job) => (t) => { if (Array.isArray(job.log)) job.log.push({ t: Date.now(), kind: 'error', text: String(t).slice(0, 700) }); };   // into the job's own log
export function firstDraftExtras(prompt, job, cfg, { index = null, indexFile = INDEX_FILE, projects = null, library = null, log = jobLog(job) } = {}) {
  const on = partsOn(job, cfg);
  let out = prompt;
  if (on.exemplars && job.kind === 'create') {
    let idx = index;
    if (!idx) { try { idx = loadIndex(indexFile); } catch { log(`Exemplars are on, but there is no index (${path.relative(ROOT, indexFile)}): carrying on without them. Run kiln exemplars build.`); } }
    if (idx) {
      let lib = library; if (!lib) { try { lib = JSON.parse(fs.readFileSync(path.join(ROOT, 'library.json'), 'utf8')); } catch { lib = {}; } }
      const p = projects || loadProjects(), project = jobProject(job, { projects: p, library: lib }), { family, subtype } = classify({ id: job.id, summary: job.prompt });
      // an unassigned job sees only open projects (Kiln's own demo assets), never another unassigned asset: it may be any game's
      if (project === (p.default || 'unassigned')) idx = { ...idx, exemplars: idx.exemplars.filter((e) => (p.open || []).includes(e.project)) };
      let style = null; try { style = styleOf(job.id).preset; } catch { /* unknown */ }
      const picks = retrieve({ family, subtype, style: style || null, project, n: 2 }, { index: idx, projects: p });
      job.exemplarIds = picks.map((e) => e.id);
      if (picks.length) out += `\n\nExemplars: accepted Kiln assets of the same kind (${family}). Use their part plans, proportions and pitfalls as a guide; do not copy them:\n${picks.map((e) => formatExemplar(e)).join('\n\n')}`;
      else log(`Exemplars are on, but none of family ${family} may be shown to project ${project}`);
    }
  }
  if (on.candidates && job.candidate != null) out += `\n\nThis is candidate ${job.candidate + 1} of ${on.candidates}: one quick first draft with ONE build. ${VARIANT[job.candidate % VARIANT.length]} The candidate with the fewest measured defects is kept.`;
  return out;
}
const VARIANT = ['Use the most conventional part plan for this object.', 'Try a different part plan: split or merge the main masses another way.', 'Favour a bolder silhouette: exaggerate the main proportions as the style allows.', 'Favour fewer, chunkier parts with clean contact between them.'];

// ------------------------------------------------------------------ structured briefs (C2)
/** At most this many names per list, each a part-style name; the record kept in library.json is at most MAX_BRIEF_CHARS. */
export const MAX_NAMES = 40, MAX_BRIEF_CHARS = 4000, NAME = /^[a-z0-9][a-z0-9_-]{0,63}$/i;
export const BRIEF_FIELDS = ['silhouette', 'parts', 'minThickness_m', 'options', 'joints', 'anchors', 'states', 'rig', 'budget', 'scaleClass', 'origin', 'facing', 'pitfalls', 'checks'];
const LIST_FIELDS = ['parts', 'options', 'joints', 'anchors', 'states'];
// pitfalls are asked for as "short phrases" and checks are often written as phrases too (2026-12-10: the validator
// required part-style names, so every structured brief logged "wrong type, dropped pitfalls, checks"). They are free text.
const PHRASE_FIELDS = ['pitfalls', 'checks'], MAX_PHRASE = 160;
/**
 * The brief prompt, plus (only with briefs: "structured") a request for a BRIEF_JSON line and the family's known
 * pitfalls from the defect counts. Off: the prompt itself.
 */
export function briefExtras(prompt, job, cfg, { familyPitfalls = null } = {}) {
  if (partsOn(job, cfg).briefs !== 'structured') return prompt;
  const pit = familyPitfalls ?? pitfallsFor(job);
  return `${prompt}
Then add one last line: BRIEF_JSON: followed by one JSON object (no line breaks inside it) with these keys: "silhouette" ({ "landmarks": [...], "proportions": { "<name>": <ratio> } }), "parts" (the required part names, snake_case, as they will be named in the file), "minThickness_m" (number), "options", "joints", "anchors" and "states" (name lists, empty when none), "rig" ({ "needed": true|false, "clips": [...] }), "budget" (triangles), "scaleClass", "origin" ("base" or "grip"), "facing" ("+Z"), "pitfalls" (short phrases), "checks" (names of the build checks that apply).${pit.length ? `\nKnown pitfalls for this kind of object (from past reviews): ${pit.join('; ')}.` : ''}`;
}
/** The family's most frequent defect codes in the evidence store (read only), as "code (n)". */
export function pitfallsFor(job, { events = null } = {}) {
  try {
    const { family } = classify({ id: job.id, summary: job.prompt });
    const ev = events ?? fs.readFileSync(path.join(process.env.KILN_JOBS_DIR || path.join(ROOT, 'jobs'), 'reviews.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
    const counts = {};
    for (const e of ev) { if (!['review', 'judge'].includes(e.type) || classify({ id: e.assetId }).family !== family) continue; for (const c of codesOf(e)) counts[c] = (counts[c] || 0) + 1; }
    return Object.entries(counts).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([c, n]) => `${c.replace(/_/g, ' ')} (${n})`);
  } catch { return []; }
}
let defectsOfFn = null;
const codesOf = (e) => (defectsOfFn ? defectsOfFn(e) : []).map((d) => d.code);
export const useDefectsOf = (fn) => { defectsOfFn = fn; };
import('../src/defects.js').then((m) => useDefectsOf(m.defectsOf)).catch(() => {});

/**
 * Validate a structured brief. Unknown fields and missing ones are tolerated and listed; a field of the wrong type is
 * dropped (never passed on to the checks). Returns { fields, required, missing, unknown, dropped }.
 */
export function parseStructuredBrief(obj) {
  const fields = {}, dropped = [], unknown = [], o = obj && typeof obj === 'object' && !Array.isArray(obj) ? obj : {};
  const names = (v) => (Array.isArray(v) && v.length <= MAX_NAMES && v.every((x) => typeof x === 'string' && NAME.test(x.trim())) ? v.map((x) => x.trim()) : null);   // part-style names only, at most 40
  const phrases = (v) => { const a = typeof v === 'string' ? [v] : v; return Array.isArray(a) && a.length <= MAX_NAMES && a.every((x) => typeof x === 'string' || (x && typeof x === 'object' && typeof (x.name ?? x.what ?? x.text) === 'string'))
    ? a.map((x) => String(typeof x === 'string' ? x : x.name ?? x.what ?? x.text).trim().slice(0, MAX_PHRASE)).filter(Boolean) : null; };   // a list of short phrases (one string, or {name|what|text} objects, also taken)
  for (const [k, v] of Object.entries(o)) {
    if (!BRIEF_FIELDS.includes(k)) { unknown.push(k); continue; }
    const ok = PHRASE_FIELDS.includes(k) ? phrases(v) : LIST_FIELDS.includes(k) ? names(v) : k === 'minThickness_m' || k === 'budget' ? (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null)
      : ['scaleClass', 'origin', 'facing'].includes(k) ? (typeof v === 'string' && v.length <= 32 ? v : null)
        : k === 'rig' ? (v && typeof v === 'object' && typeof v.needed === 'boolean' ? { needed: v.needed, clips: names(v.clips || []) || [] } : null)
          : k === 'silhouette' ? (v && typeof v === 'object' ? { landmarks: names(v.landmarks || []) || [], proportions: Object.fromEntries(Object.entries(v.proportions || {}).filter(([, x]) => typeof x === 'number')) } : null) : null;
    if (ok === null) dropped.push(k); else fields[k] = ok;
  }
  const missing = BRIEF_FIELDS.filter((k) => !(k in fields) && !dropped.includes(k));
  return { fields, required: { parts: fields.parts || [], options: fields.options || [], joints: fields.joints || [], anchors: fields.anchors || [], states: fields.states || [] }, missing, unknown, dropped };
}
/**
 * The brief text a job keeps. Off: exactly as before (trimmed, at most 1600 characters). Structured: the BRIEF_JSON line
 * is taken out and parsed into job.briefStructured (with a log line for anything missing, unknown or dropped).
 */
export function takeBrief(text, job, cfg, log = () => {}) {
  if (partsOn(job, cfg).briefs !== 'structured') return text.trim().slice(0, 1600);
  const m = text.match(/^\s*BRIEF_JSON:\s*(\{.*\})\s*$/m);
  let parsed = null; if (m) { try { parsed = JSON.parse(m[1]); } catch { log('The structured brief\'s JSON did not parse; the brief is used as text only'); } } else log('The brief came back without a BRIEF_JSON line; it is used as text only');
  if (parsed) {
    const p = parseStructuredBrief(parsed);
    job.briefStructured = { ...p.fields, required: p.required };
    if (JSON.stringify(job.briefStructured).length > MAX_BRIEF_CHARS) { job.briefStructured = { required: p.required }; log(`Structured brief: over ${MAX_BRIEF_CHARS} characters; only the required names are kept`); }
    if (p.missing.length || p.unknown.length || p.dropped.length) log(`Structured brief: ${[p.missing.length && 'missing ' + p.missing.join(', '), p.unknown.length && 'unknown ' + p.unknown.join(', '), p.dropped.length && 'wrong type, dropped ' + p.dropped.join(', ')].filter(Boolean).join('; ')}`);
  }
  return (m ? text.replace(m[0], '') : text).trim().slice(0, 1600);
}

// ------------------------------------------------------------------ candidates (C4)
/** The severity-weighted defect count of a build report: lower is better; a build with errors is out. */
export const weightOf = (report) => (!report || report.errors?.length ? Infinity : (report.defects || []).reduce((a, d) => a + (sev[d.severity] || 1) * (d.confidence ?? 1), 0));
/**
 * The candidate loop's bookkeeping. io: { readReport() -> report, readSource() -> text, writeSource(text), review() -> score }.
 * add(i, cost) after each candidate's build; failed(i, error, cost) when it would not build; finish() picks one:
 * lowest weight, then the reviewer for candidates within `margin` of each other, writes its source back and returns
 * { chosen, list, reviewed }.
 */
export function candidatePlan(n, io, { margin = 1 } = {}) {
  const list = [];
  return {
    n, list,
    add(i, cost = 0) { const r = io.readReport(); list.push({ i, weight: weightOf(r), defects: (r?.defects || []).length, errors: r?.errors?.length || 0, cost, source: io.readSource() }); },
    failed(i, error, cost = 0) { list.push({ i, weight: Infinity, defects: null, errors: 1, cost, error: String(error?.message || error).slice(0, 200), source: io.readSource() }); },
    async finish() {
      const ok = list.filter((c) => c.weight < Infinity).sort((a, b) => a.weight - b.weight || a.i - b.i);
      if (!ok.length) throw new Error(`none of the ${n} candidates built cleanly`);
      let chosen = ok[0], reviewed = false;
      const tied = ok.filter((c) => c.weight - ok[0].weight <= margin).slice(0, 2);   // one tie-break at most: the two best
      if (tied.length > 1 && io.review) {
        reviewed = true;
        for (const c of tied) { io.writeSource(c.source); const r = await io.review(c); c.score = typeof r === 'object' && r ? r.score ?? null : r; if (typeof r === 'object' && r?.cost) c.cost += r.cost; }
        chosen = tied.slice().sort((a, b) => (b.score ?? -1) - (a.score ?? -1) || a.weight - b.weight || a.i - b.i)[0];
      }
      io.writeSource(chosen.source);
      return { chosen: chosen.i, reviewed, list: list.map(({ source, ...c }) => c) };
    },
  };
}

// ------------------------------------------------------------------ what a job records
/** For the job log and the evidence store: which parts were on, the exemplar ids shown, and the candidates' numbers. */
export function firstDraftRecord(job, cfg = {}) {
  let on = job.firstDraftOn; if (!on) { try { on = partsOn(job, cfg); } catch { on = { exemplars: false, briefs: null, candidates: null }; } }
  if (!on.exemplars && !on.briefs && !on.candidates) return null;
  return { exemplars: on.exemplars ? job.exemplarIds || [] : null, briefs: on.briefs, structured: on.briefs ? !!job.briefStructured : null, candidates: on.candidates ? job.candidateResult || null : null,
    ...(job.reviewingCandidate != null && { reviewOfCandidate: job.reviewingCandidate }) };   // a tie-break review is recorded as a review of that candidate
}

/** The first-draft fields a job spec may carry (spec.exemplars, spec.briefs, spec.candidates), checked: more than MAX_CANDIDATES is refused. */
export function firstDraftSpec(spec = {}) {
  const out = {}; for (const k of ['exemplars', 'briefs', 'candidates']) if (spec[k] !== undefined) out[k] = spec[k];
  partsOn(out, {});
  return out;
}
/**
 * The candidate loop for a create job with candidates on, else null. io reads and writes the asset's files in DIR;
 * review(c) is the job's tie-break (build the written source, review it, return the score).
 */
export function candidatesFor(job, cfg, { dir, review = null, margin = 1 } = {}) {
  const on = job.firstDraftOn || partsOn(job, cfg);
  if (!on.candidates || job.kind !== 'create') return null;
  const src = path.join(dir.assets, job.id + '.kiln.js'), rep = path.join(dir.out, job.id + '.report.json');
  return candidatePlan(on.candidates, {
    readReport: () => { try { return JSON.parse(fs.readFileSync(rep, 'utf8')); } catch { return null; } },
    readSource: () => { try { return fs.readFileSync(src, 'utf8'); } catch { return ''; } },
    writeSource: (t) => fs.writeFileSync(src, t),
    review,
  }, { margin });
}

/**
 * The first draft: once, as always, or (candidates on) N independent cheap drafts. Each draft starts with no asset file on
 * disk: the one before is moved aside to out/.candidates/<job>/ first, so no candidate reads or edits another. A candidate
 * whose builder run throws is dropped, not the job. The winner's source is put back and the folder removed. When no
 * candidate builds cleanly, the best broken one goes back to the builder for its one fix (the old path), not a failed job.
 *   draft() -> the builder's summary (server/agent.js passes its own builder call)    build(withFix) -> finalBuild
 * Returns the candidates' result, or null when candidates are off.
 */
export async function firstDraftLoop({ job, plan, dir, draft, build, log = () => {} }) {
  if (!plan) { job.summary = await draft(); await build(true); return null; }
  const src = path.join(dir.assets, job.id + '.kiln.js'), aside = path.join(dir.out, '.candidates', String(job.jobId || job.id));
  fs.mkdirSync(aside, { recursive: true });
  const stash = (i) => { if (fs.existsSync(src)) { fs.copyFileSync(src, path.join(aside, `${i}.kiln.js`)); fs.rmSync(src); } };
  try {
    for (let i = 0; i < plan.n; i++) {
      fs.rmSync(src, { force: true });
      job.candidate = i; log(`Candidate ${i + 1} of ${plan.n}`);
      const c0 = job.cost || 0;
      try { job.summary = await draft(); } catch (e) { if (job.cancelled) throw e; log(`Candidate ${i + 1} failed: ${String(e.message).slice(0, 120)}`); plan.failed(i, e, (job.cost || 0) - c0); stash(i); continue; }
      await build(false).then(() => plan.add(i, (job.cost || 0) - c0), (e) => plan.failed(i, e, (job.cost || 0) - c0));
      stash(i);
    }
    job.candidate = null;
    let result;
    try { result = await plan.finish(); }
    catch (e) {
      // none built cleanly: the best broken one (the first with a source) goes back to the builder, as a single draft would
      const best = plan.list.find((c) => c.source); if (!best) throw e;
      fs.writeFileSync(src, best.source); log(`No candidate built cleanly; candidate ${best.i + 1} goes back to the builder for its fix`);
      result = { chosen: best.i, reviewed: false, fallback: true, list: plan.list.map(({ source, ...c }) => c) };
    }
    if (!result.fallback) log(`Kept candidate ${result.chosen + 1} of ${plan.n} (${result.list.map((c) => `${c.i + 1}: ${c.weight === Infinity ? 'did not build' : 'defect weight ' + c.weight}, $${(c.cost || 0).toFixed(2)}`).join('; ')}${result.reviewed ? '; the reviewer broke a tie' : ''})`);
    await build(true);
    return result;
  } finally { job.candidate = null; fs.rmSync(aside, { recursive: true, force: true }); }
}

/**
 * The required names a build checks (bin/kiln.js), from the item's structured brief in library.json: only while
 * kiln.config.json has briefs: "structured" (a brief does not outlive its switch), validated again, at most 40 per list.
 */
export function requiredFor(name, { config = null, library = null } = {}) {
  let cfg = config; if (!cfg) { try { cfg = JSON.parse(fs.readFileSync(process.env.KILN_CONFIG || path.join(ROOT, 'kiln.config.json'), 'utf8')); } catch { cfg = {}; } }
  if (cfg.briefs !== 'structured') return null;
  let lib = library; if (!lib) { try { lib = JSON.parse(fs.readFileSync(process.env.KILN_LIBRARY || path.join(ROOT, 'library.json'), 'utf8')); } catch { return null; } }
  const r = lib.items?.[name]?.briefStructured?.required; if (!r) return null;
  return parseStructuredBrief({ parts: r.parts, options: r.options, joints: r.joints, anchors: r.anchors, states: r.states }).required;
}
