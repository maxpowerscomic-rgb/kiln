/**
 * Results from normal use, at no cost: what jobs already recorded becomes result rows (tier "normal-use").
 * Sources, read only: the evidence store (jobs/reviews.jsonl, through readReviews) and jobs/log.jsonl.
 *
 * - A job with evidence (it has a jobId): its rows come from the store: a score per review round (first and last, and every
 *   one in reviewScores), the side-by-side result, how many "holding back" items the last review listed, and the outcome event.
 * - A log row (create or edit): its own scores, builds, cost, seconds and models. The store adds to it where it can: a review
 *   event with no jobId (backfilled from out/<asset>.critic.json) for the same asset, written after the job and within three
 *   hours, gives it the holding-back count and the side-by-side result. A backfilled "outcome" event is the log row itself, so it
 *   is not read as a second job.
 * - A log row is skipped when an evidence job of the same asset and kind ended within 30 minutes of it: the same job, seen twice.
 * - Only `create` and `edit` jobs are counted: not "Score it now" reviews, and not the jobs a benchmark run itself started (a job id or
 *   asset id found in a bench/results row is left out).
 * - A job's final score is the side-by-side judge's score when there is a judge event, else its last review's score, so rows from the
 *   log and from the store agree.
 * - `kilnCommit` is the row's own when the log has one, else null (never today's commit). `lessonSet` is the event's value, else null;
 *   the one inference: a log row from a Claude builder dated on or after 2026-12-04 had the checklist `static-2026-12-04`, and says so in
 *   `lessonSetInferred`. `missing` stays null: nobody measured it.
 * - `sheet`: the contact sheet of the saved version (versions/<asset>/v<NNN>/sheet.png) when the job's version label is known and the
 *   file exists, so two jobs can be rated side by side with no new render.
 */
import fs from 'node:fs';
import path from 'node:path';
import { readReviews } from '../src/evidence.js';
import { listVersions } from '../src/versions.js';
import { blankRow, DEFAULT_LESSONS } from './results.js';
import { caseForPrompt, loadCases, sha256, ROOT } from './cases.js';
import { RESULTS_DIR } from './results.js';
import { readLog } from './spread.js';

const finite = (x) => (Number.isFinite(x) ? x : null);
const HOUR = 3600 * 1000;

/** The sheet of the saved version with this label, as a path relative to the kiln folder, or null. */
export function sheetOf(assetId, label, root = ROOT) {
  if (!assetId || label === undefined || label === null || label === '') return null;
  try {
    const v = listVersions(assetId).find((x) => x.label === String(label));
    const f = v && path.join(v.dir, 'sheet.png');
    return f && fs.existsSync(f) ? path.relative(root, f) : null;
  } catch { return null; }
}

const INFER_FROM = '2026-12-04';
/** Job ids and asset ids already in benchmark result files: jobs the benchmark started itself. */
function benchOwn(dir) {
  const jobIds = new Set(), assetIds = new Set();
  try {
    for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.jsonl'))) for (const l of fs.readFileSync(path.join(dir, f), 'utf8').split('\n').filter(Boolean)) {
      const r = JSON.parse(l); if (r.tier === 'normal-use') continue;
      if (r.jobId) jobIds.add(r.jobId); if (r.assetId && r.tier === 'generation') assetIds.add(r.assetId);
    }
  } catch { /* no results yet */ }
  return { jobIds, assetIds };
}

export function collect({ since = null, jobsDir = undefined, logFile = undefined, cases = loadCases(), resultsDir = RESULTS_DIR } = {}) {
  const own = benchOwn(resultsDir);
  const cutoff = since ? Date.parse(since) : null;
  if (since && Number.isNaN(cutoff)) throw new Error(`--since needs a date like 2026-12-01, got "${since}"`);
  const keep = (t) => cutoff === null || Date.parse(t) >= cutoff;
  const lessons = (r, rev) => {
    if (rev?.lessonSet) return { lessonSet: rev.lessonSet, lessonSetInferred: false };
    if (r.lessonSet) return { lessonSet: r.lessonSet, lessonSetInferred: false };
    return String(r.time).slice(0, 10) >= INFER_FROM && /^claude/.test(r.models?.builder || '') ? { lessonSet: DEFAULT_LESSONS, lessonSetInferred: true } : { lessonSet: null, lessonSetInferred: false };
  };
  const caseOf = (summary, hash) => {
    const byHash = hash && cases.find((c) => sha256(c.prompt.trim()) === hash);
    if (byHash) return byHash.id;
    const s = String(summary || '').replace(/…$/, '').trim().replace(/\s+/g, ' ');
    return s.length >= 12 ? cases.find((c) => c.prompt.trim().replace(/\s+/g, ' ').startsWith(s))?.id ?? null : null;
  };
  const classOf = (id) => (id ? cases.find((c) => c.id === id).class : null);
  const events = readReviews({}, { dir: jobsDir });
  const jobs = new Map(), loose = [];
  for (const e of events) {
    if (e.jobId) { if (keep(e.time) && !own.jobIds.has(e.jobId)) (jobs.get(e.jobId) || jobs.set(e.jobId, []).get(e.jobId)).push(e); }
    else if (e.type === 'review') loose.push(e);                      // backfilled from out/<asset>.critic.json
  }
  const rows = [], seen = [];
  for (const [jobId, ev] of jobs) {
    if (!ev.some((e) => ['create', 'edit'].includes(e.jobKind))) continue;                // "Score it now" and benchmark reviews are not jobs of this kind
    const judge = ev.filter((e) => e.type === 'judge').sort((a, b) => a.time.localeCompare(b.time)).at(-1);
    const reviews = ev.filter((e) => e.type === 'review').sort((a, b) => (a.round ?? 0) - (b.round ?? 0) || a.time.localeCompare(b.time)), outcome = ev.find((e) => e.type === 'outcome');
    if (!reviews.length && !outcome) continue;
    const first = reviews[0] || outcome, last = reviews.at(-1) || outcome, scores = reviews.map((e) => finite(e.score)).filter((s) => s !== null);
    const done = outcome || last, cid = caseOf(first.promptSummary, first.promptHash);
    rows.push({ ...blankRow(), firstDraftParts: done.firstDraft ?? last.firstDraft ?? null, time: done.time, tier: 'normal-use', source: 'evidence', case: cid, class: classOf(cid), assetId: last.assetId, jobId, kilnCommit: null, lessonSet: last.lessonSet ?? null,
      promptHash: first.promptHash ?? null, promptSummary: first.promptSummary ?? null, style: first.stylePreset ?? null,
      builderModel: last.builderModel ?? null, builderVersion: last.builderVersion ?? null, criticModel: last.criticModel ?? null, criticVersion: last.criticVersion ?? null,
      firstDraftScore: scores[0] ?? null, finalScore: finite(judge?.score) ?? (scores.length ? scores.at(-1) : null), reviewScores: scores, reviews: scores.length, revisions: Math.max(0, scores.length - 1),
      triangles: finite(last.triangles), budget: finite(last.budget), buildValid: last.buildErrors ? last.buildErrors.length === 0 : null, errors: last.buildErrors ? last.buildErrors.length : null, warnings: last.buildWarnings ? last.buildWarnings.length : null,
      seconds: finite(done.seconds), tokens: finite(done.tokens), costUsd: finite(done.costUsd), outcome: ['accepted', 'rejected'].includes((outcome || last).outcome) ? (outcome || last).outcome : null, status: done.jobStatus ?? null,
      sideBySide: ev.map((e) => e.sideBySide).find(Boolean) ?? null, holdingBack: last.holdingBack ? last.holdingBack.length : null, sheet: sheetOf(last.assetId, last.version) });
    seen.push({ asset: last.assetId, kind: last.jobKind, at: Date.parse(done.time) });
  }
  for (const r of readLog(logFile)) {
    if (!['create', 'edit'].includes(r.kind) || !keep(r.time)) continue;
    const at = Date.parse(r.time);
    if (own.assetIds.has(r.id)) continue;
    if (seen.some((s) => s.asset === r.id && s.kind === r.kind && Math.abs(s.at - at) < 30 * 60 * 1000)) continue;
    const scores = (r.scores || []).filter(Number.isFinite), cid = r.kind === 'create' ? caseForPrompt(r.prompt, cases) : null;
    // a loose (backfilled) review of this asset, written after the job and within three hours: the job's last review
    const rev = loose.filter((e) => e.assetId === r.id && Date.parse(e.time) >= at && Date.parse(e.time) - at < 3 * HOUR).sort((a, b) => a.time.localeCompare(b.time)).at(-1);
    rows.push({ ...blankRow(), time: r.time, tier: 'normal-use', source: rev ? 'log+evidence' : 'log', case: cid, class: classOf(cid), assetId: r.id, kilnCommit: r.kilnCommit ?? null, ...lessons(r, rev),
      promptHash: r.prompt ? sha256(r.prompt.trim()) : null, promptSummary: r.prompt ? r.prompt.slice(0, 80) : null,
      builderModel: r.models?.builder ?? null, criticModel: r.models?.critic ?? null, firstDraftScore: scores[0] ?? null, finalScore: scores.length ? scores.at(-1) : null, reviewScores: scores,
      builds: finite(r.builds), reviews: scores.length, revisions: Math.max(0, scores.length - 1), tokens: finite(r.tokens), costUsd: finite(r.costUsd), seconds: finite(r.seconds), status: r.status ?? null,
      sideBySide: rev?.sideBySide ?? null, holdingBack: rev?.holdingBack ? rev.holdingBack.length : null, sheet: sheetOf(r.id, r.version), firstDraftParts: r.firstDraft ?? null });
  }
  return rows.sort((a, b) => a.time.localeCompare(b.time));
}
