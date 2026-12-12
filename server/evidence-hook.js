/**
 * The link between a job in server/agent.js and the review evidence store (src/evidence.js). agent.js calls
 * recordEvidence() beside saveReview (every reviewer score, the side-by-side judgement and "Score it now"), after an
 * oversight decision, and once when a job ends. buildEvent() is pure: tests feed it a recorded job and review.
 *
 * It adds no text to any prompt, and it can never fail a job: a write error is logged to stderr and swallowed.
 */
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, DIR, listRefs, styleOf } from './library.js';
import { mapReview } from '../src/defects.js';
import { lessonsUsed } from './lesson-prompt.js';
import { firstDraftRecord } from './first-drafts.js';
import { agentsOf } from './adapters/index.js';
import { classify } from '../src/exemplars.js';
/** The family as the exemplar index decides it (words of the id and the request); null for 'other'. */
const familyOf = (job) => { try { const f = classify({ id: job.id, summary: job.prompt || '' }).family; return f === 'other' ? null : f; } catch { return null; } };
import { SCHEMA, LESSON_SET, blankEvent, makeEventId, appendReview, validateEvent, reviewFields, sanitize, sha256, summarize } from '../src/evidence.js';

const hash = (t) => (t ? sha256(String(t)) : null);
const runTokens = (r) => (r ? (r.input || 0) + (r.cacheWrite || 0) + (r.cacheRead || 0) + (r.output || 0) : null);
const jobTokens = (u) => (u ? (u.input || 0) + (u.cacheWrite || 0) + (u.cacheRead || 0) + (u.output || 0) : null);

const DEFECT_FIELDS = ['code', 'part', 'severity', 'evidence', 'suggestion', 'scope', 'confidence', 'fixedLater', 'check', 'measured', 'limit', 'source'];
const compactDefect = (d) => Object.fromEntries(DEFECT_FIELDS.map((k) => [k, d[k] ?? (k === 'scope' ? {} : null)]));

/**
 * One evidence event from what a job knows now. Pure: everything read from disk comes in through ctx.
 * job: the job object of server/agent.js. review: a parsed review (parseReview) or null for an outcome.
 * ctx: { type, report (out/<id>.report.json), style (styleOf), refHashes, decision (oversight), time, root,
 *        runsFrom (index into job.runs where this review's own runs start; recordEvidence tracks it) }.
 * Free text is sanitised (paths, image data, secrets, length) so a real review is stored rather than refused.
 */
export function buildEvent(job, review, ctx = {}) {
  const type = ctx.type || (review?.better ? 'judge' : 'review'), time = ctx.time || new Date().toISOString(), root = ctx.root || ROOT;
  const runs = job.runs || [], builderRun = runs.filter((r) => r.who === 'builder').at(-1);
  // This review's own runs: the reviewer (or judge) run and any JSON repair, recorded since the previous review event.
  // A local reviewer that sees the pictures records no run, so it gets none (not the previous review's numbers).
  const own = review && type !== 'oversight' ? runs.slice(ctx.runsFrom || 0).filter((r) => (type === 'judge' ? r.key === 'judge' : r.key === 'review' || r.key === 'repair')) : [];
  const reviewRun = own.filter((r) => r.key !== 'repair').at(-1) || null;
  const report = ctx.report || null, style = ctx.style || null;
  // The builder's checklist (REVIEW_LESSONS) goes only into CLAUDE_RULES: a local builder gets LOCAL_RULES unless the Claude builder rescued a stage.
  const localBuilder = String(job.models?.builder || '').startsWith('local:') && !(job.handoffs || []).includes('rescue');
  const e = {
    ...blankEvent(), schema: SCHEMA, type, time, backfilled: false,
    jobId: job.jobId ?? null, assetId: job.id, jobKind: ['create', 'edit', 'review'].includes(job.kind) ? job.kind : null,
    stylePreset: style?.preset ?? null, styleHash: style && !style.preset && style.text ? hash(style.text) : null, batchId: style?.batch?.id ?? null,
    jobStarted: job.started ? new Date(job.started).toISOString() : null,
    promptHash: hash(job.prompt), promptSummary: job.prompt ? summarize(job.prompt) : null, refHashes: ctx.refHashes ?? null,
    builderModel: job.models?.builder ?? null, criticModel: job.models?.critic ?? null,
    builderEffort: builderRun?.effort ?? null, criticEffort: runs.filter((r) => r.who === 'critic').at(-1)?.effort ?? null,
    briefHash: hash(job.brief), researchHash: hash(job.research), lessonSet: job.kind === 'review' || localBuilder ? null : (ctx.lessons ?? lessonsUsed(job.jobId))?.lessonSet ?? null,   // null when no builder prompt was written
    lessonIds: job.kind === 'review' || localBuilder ? null : (ctx.lessons ?? lessonsUsed(job.jobId))?.lessonIds ?? null,
    family: job.id ? familyOf(job) : null, firstDraft: job.kind === 'review' ? null : firstDraftRecord(job), agents: agentsOf(job.runs),
    buildErrors: report ? (report.errors || []).map((m) => String(m).slice(0, 300)) : null,
    buildWarnings: report ? (report.warnings || []).map((m) => String(m).slice(0, 300)) : null,
    triangles: report?.tris ?? null, budget: report?.budget ?? null,
  };
  if (review && type !== 'oversight') {
    Object.assign(e, reviewFields(review));
    e.round = Number.isInteger(review.round) ? review.round : e.round;
    // What afterReview logs to jobs/calibration.jsonl: the points the previous review promised against what was won.
    const i = job.reviews ? job.reviews.indexOf(review) : -1, prev = i > 0 ? job.reviews[i - 1] : null;
    if (prev?.holding_back?.length && !review.final) {
      const st = Object.fromEntries((review.followup || []).map((f) => [f.what, f.status]));
      const promised = prev.holding_back.reduce((a, h) => a + (st[h.what] === 'fixed' ? h.points : st[h.what] === 'partly' ? h.points / 2 : 0), 0);
      e.calibration = { from: prev.score, to: review.score, promised: Math.round(promised), won: review.score - prev.score };
    }
    // The model that actually reviewed: an assisted handoff runs the default Claude reviewer instead of the local one.
    e.criticModel = reviewRun?.model ?? e.criticModel; e.criticEffort = reviewRun?.effort ?? null;
    e.seconds = own.length ? own.reduce((a, r) => a + (r.seconds || 0), 0) : null; e.tokens = own.length ? own.reduce((a, r) => a + runTokens(r), 0) : null;
    e.costUsd = own.length ? +own.reduce((a, r) => a + (r.costUsd || 0), 0).toFixed(4) : null;
    // jobStatus stays null on review events: a "Score it now" job has not ended when its review is recorded.
  }
  if (type === 'oversight') {
    const d = ctx.decision || {}, kept = d.fixes || [], fixes = review?.fixes || [];
    e.round = review?.round ?? null; e.refersTo = ctx.refersTo ?? null;
    e.oversight = d.action === 'accept' ? fixes.map((f, index) => ({ index, decision: 'accepted_as_is', textHash: hash(f) }))
      : [...fixes.map((f, index) => ({ index, decision: kept.includes(f) ? 'approved' : 'declined', textHash: hash(f) })),
        ...kept.filter((f) => !fixes.includes(f)).map((f) => ({ index: null, decision: 'added', textHash: hash(f) }))];
    e.oversightNote = !!d.note;
  }
  if (type === 'outcome') {
    e.scores = (job.reviews || []).map((r) => r.score); e.score = e.scores.at(-1) ?? null; e.version = job.version ?? null;
    e.sideBySide = job.keptDraft ? 'draft' : job.reviews?.some((r) => r.final && r.better === 'B') ? 'revision' : null;
    e.jobStatus = job.status ?? null;
    e.seconds = job.ended && job.started ? Math.round((job.ended - job.started) / 1000) : null; e.tokens = jobTokens(job.usage); e.costUsd = typeof job.cost === 'number' ? +job.cost.toFixed(4) : null;
  }
  e.eventId = makeEventId(e.jobId, e.assetId, type, e.round, time);
  // Defects: what the build's checks found at review time (report.defects), and the review's own words mapped to codes.
  if (review && (type === 'review' || type === 'judge')) e.defects = [...(report?.defects || []).map(compactDefect), ...mapReview(review)];
  for (const k of ['promptSummary', 'summary', 'focal', 'fixes', 'weak', 'holdingBack', 'followup', 'buildErrors', 'buildWarnings', 'defects']) e[k] = sanitize(e[k], root);
  return e;
}

/** What buildEvent needs from disk: the build report, the style, and the reference images by hash. */
function context(job, outDir) {
  const ctx = {};
  try { ctx.report = JSON.parse(fs.readFileSync(path.join(outDir, job.id + '.report.json'), 'utf8')); } catch { /* not built */ }
  try { ctx.style = styleOf(job.id); } catch { /* unknown */ }
  try { ctx.refHashes = listRefs(job.id).map((r) => sha256(fs.readFileSync(r.path))); } catch { /* none */ }
  return ctx;
}

/** The smallest event that still says a review happened, for when the full one is refused: ids, type, time, score, round and why. */
export function minimalEvent(e, problems) {
  const keep = ['schema', 'eventId', 'type', 'time', 'backfilled', 'jobId', 'assetId', 'jobKind', 'jobStarted', 'round', 'final', 'score', 'scores', 'refersTo', 'sideBySide', 'jobStatus'];
  return { ...blankEvent(), ...Object.fromEntries(keep.map((k) => [k, e[k] ?? null])), refused: problems.map((p) => String(p).slice(0, 200)) };
}

const runsSeen = new WeakMap();  // job -> how many of its runs belong to reviews already recorded
const eventIds = new WeakMap();   // review object -> its event id; kept here so the review itself (saved to out/<id>.critic.json) is not changed
/** The id of the event recorded for a review object, if any. */
export const eventIdOf = (review) => (review ? eventIds.get(review) ?? null : null);

/**
 * Record one event for a job. Never throws: the job must not fail because evidence could not be written.
 * opts: { type, decision, refersTo, dir (evidence folder; default KILN_JOBS_DIR or jobs/), outDir (default out/) }.
 * Returns the stored event, or null.
 */
export function recordEvidence(job, review, opts = {}) {
  try {
    // cancelJob answers a waiting oversight question with "accept" to unblock the job: that is not the user's decision.
    if (opts.type === 'oversight' && job.cancelled) return null;
    let event = buildEvent(job, review, { ...context(job, opts.outDir || DIR.out), runsFrom: runsSeen.get(job) || 0, ...opts, refersTo: opts.type === 'oversight' ? eventIdOf(review) : null });
    const problems = validateEvent(event);
    if (problems.length) { event = minimalEvent(event, problems); console.error(`kiln: evidence for ${job.id} kept in short form: ${problems.join('; ')}`); }
    appendReview(event, { dir: opts.dir });
    if (review && opts.type !== 'oversight') { eventIds.set(review, event.eventId); runsSeen.set(job, (job.runs || []).length); }   // an oversight event points back at its review
    return event;
  } catch (e) {
    console.error(`kiln: evidence not recorded for ${job?.id}: ${e.message}`);
    return null;
  }
}
