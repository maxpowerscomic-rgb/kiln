/** Result rows: one JSON line per case, every field of spec A4 (null where unknown, never invented). */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { LESSON_SET } from '../src/evidence.js';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const RESULTS_DIR = path.join(ROOT, 'bench', 'results');
export const SCHEMA = 1;
export const TIERS = ['hand', 'review', 'generation', 'normal-use'];
export const OUTCOMES = ['accepted', 'rejected', 'needs_cleanup'];
export const DEFAULT_LESSONS = LESSON_SET;

/** Every field a result row has, with null (or empty) as the starting value. */
export const blankRow = () => ({
  schema: SCHEMA, time: null, tier: null, case: null, class: null, assetId: null, kilnCommit: 'unknown', lessonSet: null,
  lessonSetInferred: false, promptHash: null, promptSummary: null, referenceHashes: [], style: null,
  builderModel: null, builderVersion: null, criticModel: null, criticVersion: null,
  firstDraftScore: null, finalScore: null, reviewScores: [], humanRating: null,
  resultClass: null, buildValid: null, errors: null, warnings: null, defects: {}, defectTotal: null, missing: null, skipped: null,
  triangles: null, budget: null, drawCalls: null, materials: null,
  seconds: null, buildSeconds: null, tokens: null, costUsd: null, builds: null, reviews: null, revisions: null,
  outcome: null, sheet: null, source: null,
  status: null, error: null, jobId: null, oversightPolicy: null, sideBySide: null, holdingBack: null,
  firstDraftParts: null,   // stage 7: which first-draft parts the job had on ({ exemplars, briefs, candidates }), from its log row or evidence; null when none or unknown
});
export const FIELDS = Object.keys(blankRow());

// The commit rule is shared with the contract (src/commit.js); the bench asks afresh each time (files may change between runs).
export { CODE_DIRS, INPUT_PATHS } from '../src/commit.js';
import { kilnCommit as sharedCommit } from '../src/commit.js';
/**
 * `git rev-parse --short HEAD`, plus "+dirty" when anything that decides a result is uncommitted: tracked files changed under
 * the code folders, new (untracked) .js files there, or tracked changes under assets/, styles/, surfaces/ or CHEATSHEET.md.
 */
export function kilnCommit(cwd = ROOT) { return sharedCommit(cwd, { fresh: true }); }
const today = () => new Date().toISOString().slice(0, 10);
const safe = (s) => String(s).replace(/[^A-Za-z0-9._+-]+/g, '_');

/** bench/results/<date>-<commit>-<lesson set>[-<tier>].jsonl ; the hand tier has no tier suffix; an existing file is never overwritten. */
export function resultsFile({ dir = RESULTS_DIR, tier = 'hand', commit = kilnCommit(), lessonSet = DEFAULT_LESSONS, date = today() } = {}) {
  const base = `${date}-${safe(commit)}-${safe(lessonSet)}${tier === 'hand' ? '' : '-' + tier}`;
  let f = path.join(dir, base + '.jsonl'), n = 1;
  while (fs.existsSync(f)) f = path.join(dir, `${base}-${++n}.jsonl`);
  return f;
}
export function writeResults(rows, opts = {}) {
  const f = resultsFile(opts);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
  return f;
}
/** Rows from a .jsonl file, or from every .jsonl in a folder (sorted by name). */
export function readResults(p) {
  const files = fs.statSync(p).isDirectory() ? fs.readdirSync(p).filter((f) => f.endsWith('.jsonl')).sort().map((f) => path.join(p, f)) : [p];
  return files.flatMap((f) => fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l, i) => { try { return JSON.parse(l); } catch { throw new Error(`${f}:${i + 1}: not JSON`); } }));
}
/** Problems with a row (empty = fine): every field present, the right basic types. */
export function validateRow(r) {
  const p = [];
  for (const k of FIELDS) if (!(k in r)) p.push(`missing ${k}`);
  for (const k of Object.keys(r)) if (!FIELDS.includes(k)) p.push(`unknown ${k}`);
  if (!TIERS.includes(r.tier)) p.push('tier');
  if (r.outcome !== null && !OUTCOMES.includes(r.outcome)) p.push('outcome');
  if (r.missing !== null && !Array.isArray(r.missing)) p.push('missing must be a list, or null when nothing was measured');
  for (const k of ['firstDraftScore', 'finalScore', 'tokens', 'costUsd', 'seconds']) if (r[k] !== null && !Number.isFinite(r[k])) p.push(k + ' must be a number or null');
  return p;
}
