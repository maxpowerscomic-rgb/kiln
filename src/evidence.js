/**
 * The review evidence store (spec B1): one JSON line per review event in jobs/reviews.jsonl, appended and never
 * rewritten in place. Deleting evidence writes a new file without the matching lines (temp file, then rename) and
 * appends a tombstone that says only when, what was asked to be deleted and how many lines went.
 *
 * Nothing here uploads anything. exportEvidence() writes a copy only when it is called with a file, and only the
 * `kiln evidence export <file>` command calls it. See docs/evidence.md for the fields and the privacy rules.
 *
 * KILN_JOBS_DIR (or a `dir` option on every function) points the store somewhere else, so tests never touch jobs/.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { validateDefect } from './defects.js';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const SCHEMA = 5;   // 2 (stage 3): defects; 3 (stage 6): lessonIds; 4 (stage 7): firstDraft; 5 (stage 9 H1): agents. Lines written with an older schema stay valid without the newer fields.
/** The builder's review checklist (REVIEW_LESSONS in server/agent.js) as written on 2026-12-04. Stage 6 replaces this with lesson-set versions. */
export const LESSON_SET = 'static-2026-12-04';
export const FILE = 'reviews.jsonl';
export const evidenceDir = (dir) => path.resolve(dir || process.env.KILN_JOBS_DIR || path.join(ROOT, 'jobs'));
export const evidenceFile = (dir) => path.join(evidenceDir(dir), FILE);
export const sha256 = (x) => crypto.createHash('sha256').update(x).digest('hex');

export const TYPES = ['review', 'judge', 'oversight', 'outcome', 'blocker', 'calibration'];
export const DIAGNOSES = ['unclear_fix', 'model_limit', 'kiln_feature', 'builder_error', 'brief_error', 'research_error', 'style_conflict', 'user_preference', 'reviewer_error', 'unknown'];
export const OUTCOMES = ['accepted', 'rejected', 'abandoned', 'exported', 'manually_repaired'];
export const DECISIONS = ['approved', 'declined', 'added', 'accepted_as_is'];

// Every event carries every field of its schema. [kind, required, since schema (default 1)]. Kinds: str, int, num, bool, arr, obj, hash (64 hex), or a list (enum).
// A later schema adds fields here (stage 3: defects, stage 6: lesson ids) and bumps SCHEMA.
const S = 'str', N = 'num', I = 'int', B = 'bool', A = 'arr', O = 'obj', H = 'hash';
export const FIELDS = {
  schema: [I, true], eventId: [S, true], type: [TYPES, true], time: [S, true], backfilled: [B, true],
  source: [S], refersTo: [S],                                               // source: relative file a backfilled event came from; refersTo: the review an oversight event answers
  jobId: [S], assetId: [S, true], jobKind: [['create', 'edit', 'review']], jobStarted: [S],   // jobStarted: when the job began (backfill uses it to skip rows a live job also wrote)
  family: [S], subtype: [S], stylePreset: [S], styleHash: [H], batchId: [S], kitId: [S],
  promptHash: [H], promptSummary: [S], refHashes: [A],
  builderModel: [S], builderVersion: [S], builderEffort: [S], criticModel: [S], criticVersion: [S], criticEffort: [S],
  briefHash: [H], researchHash: [H], lessonSet: [S],
  round: [I], final: [B], version: [S],
  score: [N], scores: [A], subscores: [O], parts: [O], focal: [S], summary: [S],
  weak: [A], holdingBack: [A], fixes: [A], followup: [A], calibration: [O],
  buildErrors: [A], buildWarnings: [A], triangles: [N], budget: [N],
  oversight: [A], oversightNote: [B], sideBySide: [['draft', 'revision']],
  jobStatus: [S], outcome: [OUTCOMES], seconds: [N], tokens: [N], costUsd: [N],
  refused: [A],                                                             // set only on a minimal event kept after a full one was refused: why it was
  firstDraft: [O, false, 4],
  agents: [O, false, 5],                                                    // schema 5: per role, the provider, model and version of the job's last run for it, or null                                                // schema 4: which first-draft parts were on (exemplars shown, structured brief, candidates), or null
  lessonIds: [A, false, 3],                                                 // schema 3: the lesson ids the builder's prompt carried (src/lessons.js), beside lessonSet
  defects: [A, false, 2],                                                   // schema 2: coded defects (src/defects.js): the build's checks at review time, and the review text mapped to codes
};
/** An event with every field present and null, ready to be filled. */
export const blankEvent = () => Object.fromEntries(Object.keys(FIELDS).map((k) => [k, null]));
/** A stable id from what identifies an event (job, type, round, time; or a backfill source row). */
export const makeEventId = (...parts) => sha256(JSON.stringify(parts)).slice(0, 24);

// ------------------------------------------------------------------ privacy
const ABS_PATH = /(?:^|[\s'"`(\[{=,:;])(?:~|[A-Za-z]:)?[\\/](?:[\w.@+-]+[\\/])+[\w.@+-]*/;   // /a/b, ~/a/b, C:\a\b (two segments or more)
const IMAGE_DATA = /data:image\/|[A-Za-z0-9+/]{200,}={0,2}/;                                   // data URLs or a long unbroken base64 run
const SECRET_SHAPES = /sk-ant-[\w-]{8,}|\bsk-[A-Za-z0-9]{20,}|\bghp_[A-Za-z0-9]{20,}|\bAKIA[0-9A-Z]{16}\b|-----BEGIN [A-Z ]*PRIVATE KEY-----|\b[A-Z][A-Z0-9_]*(?:KEY|TOKEN|SECRET|PASSWORD)=\S+/;
const SECRET_ENV = /KEY|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIAL|AUTH|COOKIE|SESSION/i;
const envSecrets = () => Object.entries(process.env).filter(([k, v]) => SECRET_ENV.test(k) && v && v.length >= 8).map(([, v]) => v);

/** Turn any absolute path inside the kiln folder into a relative one and blank out any other absolute path. For build messages before they are stored. */
export function scrubPaths(text, root = ROOT) {
  let t = String(text);
  for (const r of new Set([root, fs.existsSync(root) ? fs.realpathSync(root) : root])) t = t.split(r + path.sep).join('').split(r).join('.');
  return t.replace(new RegExp(ABS_PATH.source, 'g'), (m) => m[0].match(/[\s'"`(\[{=,:;]/) ? m[0] + '<path>' : '<path>');
}

const USER_KEYS = new Set(['parts', 'subscores', 'agents']);   // agents: keys are role names (builder, critic, brief, ...)   // their keys are names the user or reviewer chose (part names), not the event's structure
/**
 * Make free text safe to store instead of losing it: paths in the kiln folder become relative, other absolute paths
 * become <path>, image data and secrets are cut out, and long text is shortened. Keys are left alone. Recurses.
 */
export function sanitize(value, root = ROOT) {
  if (typeof value === 'string') {
    let t = scrubPaths(value, root).replace(new RegExp(IMAGE_DATA.source, 'g'), '<data removed>').replace(new RegExp(SECRET_SHAPES.source, 'g'), '<secret removed>');
    for (const v of envSecrets()) t = t.split(v).join('<secret removed>');
    return t.length > 2000 ? t.slice(0, 1999) + '…' : t;
  }
  if (Array.isArray(value)) return value.map((v) => sanitize(v, root));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, sanitize(v, root)]));
  return value;
}

function privacyProblem(value, where, secrets, checkKeys = true) {
  if (typeof value === 'string') {
    if (ABS_PATH.test(value)) return `${where} holds an absolute path; store paths relative to the kiln folder`;
    if (IMAGE_DATA.test(value)) return `${where} looks like raw image or binary data; reference images by hash only`;
    if (SECRET_SHAPES.test(value) || secrets.some((s) => value.includes(s))) return `${where} looks like a secret or an environment value`;
    if (value.length > 4000) return `${where} is longer than 4000 characters; the store keeps summaries, not file contents`;
    return null;
  }
  if (Array.isArray(value)) { for (let i = 0; i < value.length; i++) { const p = privacyProblem(value[i], `${where}[${i}]`, secrets); if (p) return p; } return null; }
  if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      if (checkKeys && /^(env|environment|contents?|source_?code|file_?contents|image|base64|prompt|brief|research)$/i.test(k)) return `${where}.${k} is not allowed: no environment values, file contents, images or full prompt texts`;
      const p = privacyProblem(v, `${where}.${k}`, secrets, !(where === 'event' && USER_KEYS.has(k))); if (p) return p;
    }
  }
  return null;
}

const kindOk = (kind, v) => (Array.isArray(kind) ? kind.includes(v)
  : kind === S ? typeof v === 'string' : kind === N ? typeof v === 'number' && Number.isFinite(v) : kind === I ? Number.isInteger(v)
    : kind === B ? typeof v === 'boolean' : kind === A ? Array.isArray(v) : kind === O ? !!v && typeof v === 'object' && !Array.isArray(v)
      : kind === H ? typeof v === 'string' && /^[0-9a-f]{64}$/.test(v) : false);

/** The problems with an event, as sentences; empty when it may be stored. */
export function validateEvent(e) {
  if (!e || typeof e !== 'object' || Array.isArray(e)) return ['an event is an object'];
  const out = [];
  const sv = Number.isInteger(e.schema) ? e.schema : SCHEMA, inSchema = ([, , since = 1]) => since <= sv;
  for (const k of Object.keys(e)) if (!(k in FIELDS) || !inSchema(FIELDS[k])) out.push(`unknown field "${k}" (schema ${sv} fields only)`);
  for (const [k, [kind, required, since = 1]] of Object.entries(FIELDS)) {
    if (since > sv) continue;
    if (!(k in e)) { out.push(`missing field "${k}" (unknown values are null, not left out)`); continue; }
    const v = e[k];
    if (v === null) { if (required) out.push(`"${k}" is required`); continue; }
    if (!kindOk(kind, v)) out.push(`"${k}" should be ${Array.isArray(kind) ? 'one of ' + kind.join(', ') : { str: 'a string', num: 'a number', int: 'a whole number', bool: 'true or false', arr: 'a list', obj: 'an object', hash: 'a sha256 hex string' }[kind]}`);
  }
  if (e.schema !== undefined && e.schema !== null && !(Number.isInteger(e.schema) && e.schema >= 1 && e.schema <= SCHEMA)) out.push(`schema ${e.schema} is not 1 to ${SCHEMA}`);
  for (const [i, d] of (Array.isArray(e.defects) ? e.defects : []).entries()) { const bad = validateDefect(d); if (bad.length) out.push(`defects[${i}]: ${bad.join('; ')}`); }
  if (typeof e.assetId === 'string' && !/^[a-z0-9][a-z0-9_-]{0,63}$/i.test(e.assetId)) out.push('"assetId" is not an asset name');
  if (typeof e.time === 'string' && Number.isNaN(Date.parse(e.time))) out.push('"time" is not a date');
  if (typeof e.promptSummary === 'string' && e.promptSummary.length > 120) out.push('"promptSummary" is longer than 120 characters');
  if (Array.isArray(e.refHashes) && !e.refHashes.every((h) => typeof h === 'string' && /^[0-9a-f]{64}$/.test(h))) out.push('"refHashes" holds something other than sha256 hashes');
  for (const f of Array.isArray(e.followup) ? e.followup : []) if (f?.diagnosis != null && !DIAGNOSES.includes(f.diagnosis)) out.push(`follow-up diagnosis "${f.diagnosis}" is not one of ${DIAGNOSES.join(', ')}`);
  for (const d of Array.isArray(e.oversight) ? e.oversight : []) if (!DECISIONS.includes(d?.decision)) out.push(`oversight decision "${d?.decision}" is not one of ${DECISIONS.join(', ')}`);
  const p = privacyProblem(e, 'event', envSecrets()); if (p) out.push(p);
  return out;
}

// ------------------------------------------------------------------ the store
const readLines = (file) => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').filter((l) => l.trim()) : []);
const parse = (l) => { try { return JSON.parse(l); } catch { return null; } };

/** Validate and append one event. Throws with every problem when the event may not be stored. */
export function appendReview(event, { dir } = {}) {
  const problems = validateEvent(event);
  if (problems.length) { const err = new Error('evidence event refused: ' + problems.join('; ')); err.problems = problems; throw err; }
  fs.mkdirSync(evidenceDir(dir), { recursive: true });
  fs.appendFileSync(evidenceFile(dir), JSON.stringify(event) + '\n');
  return event;
}

const matches = (e, f) => (!f.asset || e.assetId === f.asset) && (!f.job || e.jobId === f.job) && (!f.type || e.type === f.type) && (f.backfilled === undefined || e.backfilled === f.backfilled);

/** Events in the order they were written. filter: { asset, job, type, backfilled, tombstones } (tombstones: true lists only those). */
export function readReviews(filter = {}, { dir } = {}) {
  return readLines(evidenceFile(dir)).map(parse).filter(Boolean).filter((e) => (filter.tombstones ? e.type === 'tombstone' : e.type !== 'tombstone' && matches(e, filter)));
}

/** Remove every event of an asset and/or a job. Other lines stay byte-identical. Returns the number removed. */
export function deleteEvidence({ asset, job } = {}, { dir } = {}) {
  if (!asset && !job) throw new Error('say what to delete: an asset id, a job id or both');
  const file = evidenceFile(dir);
  if (!fs.existsSync(file)) return 0;
  const hit = (l) => { const e = parse(l); return !!e && e.type !== 'tombstone' && matches(e, { asset, job }); };
  const text = fs.readFileSync(file, 'utf8'), lines = text.split('\n').filter((l) => l.trim());
  const keep = lines.filter((l) => !hit(l)), count = lines.length - keep.length;
  const tomb = { schema: SCHEMA, type: 'tombstone', time: new Date().toISOString(), deleted: { asset: asset || null, job: job || null }, count };
  const tmp = `${file}.${process.pid}.tmp`;
  let body = keep.map((l) => l + '\n').join('');
  // A line appended by a running job while this was being written is carried over (filtered the same way), not lost.
  const late = fs.readFileSync(file, 'utf8').slice(text.length).split('\n').filter((l) => l.trim() && !hit(l));
  body += late.map((l) => l + '\n').join('') + JSON.stringify(tomb) + '\n';
  fs.writeFileSync(tmp, body);
  fs.renameSync(tmp, file);
  return count;
}

/** Write the events (no tombstones) to a file the user named, as JSON lines. Only `kiln evidence export <file>` calls this. */
export function exportEvidence(file, filter = {}, { dir } = {}) {
  if (!file) throw new Error('export needs a file to write: kiln evidence export <file>');
  const events = readReviews(filter, { dir });
  fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  fs.writeFileSync(file, events.map((e) => JSON.stringify(e)).join('\n') + (events.length ? '\n' : ''));
  return events.length;
}

// ------------------------------------------------------------------ backfill
const rel = (root, f) => path.relative(root, f).split(path.sep).join('/');
const readJSONL = (f) => readLines(f).map(parse).filter(Boolean);
const tokensOf = (u) => (u ? (u.input || 0) + (u.cacheWrite || 0) + (u.cacheRead || 0) + (u.output || 0) : null);

/** A stored review (out/<id>.critic.json or a live review object) in the event's field names. */
export function reviewFields(r) {
  return {
    score: typeof r.score === 'number' ? r.score : null, parts: r.parts && typeof r.parts === 'object' ? r.parts : null, focal: r.focal ?? null, summary: r.summary ? String(r.summary) : null,
    weak: Array.isArray(r.weak) ? r.weak : null, holdingBack: Array.isArray(r.holding_back) ? r.holding_back : null, fixes: Array.isArray(r.fixes) ? r.fixes.map(String) : null,
    followup: Array.isArray(r.followup) ? r.followup.map((f) => ({ what: String(f.what), status: f.status ?? null, why: f.why ?? null, diagnosis: f.diagnosis ?? null, discrepancy: f.discrepancy ?? null })) : null,
    round: Number.isInteger(r.round) ? r.round : null, final: typeof r.final === 'boolean' ? r.final : null,
    sideBySide: r.better === 'A' ? 'draft' : r.better === 'B' ? 'revision' : null,
  };
}

/** The events the backfill would write for one kiln folder: the critic files, the job log, the blockers and the calibration log. */
export function backfillEvents(root = ROOT) {
  const out = [], base = { ...blankEvent(), schema: SCHEMA, backfilled: true };
  const outDir = path.join(root, 'out'), jobs = path.join(root, 'jobs');
  for (const f of (fs.existsSync(outDir) ? fs.readdirSync(outDir) : []).filter((x) => x.endsWith('.critic.json')).sort()) {
    const r = parse(fs.readFileSync(path.join(outDir, f), 'utf8')); if (!r) continue;
    const assetId = f.slice(0, -'.critic.json'.length), time = r.time || fs.statSync(path.join(outDir, f)).mtime.toISOString(), src = rel(root, path.join(outDir, f));
    out.push({ ...base, ...reviewFields(r), type: r.better ? 'judge' : 'review', eventId: makeEventId('backfill', src, time), time, source: src, assetId });
  }
  const logSrc = rel(root, path.join(jobs, 'log.jsonl'));
  for (const r of readJSONL(path.join(jobs, 'log.jsonl'))) {
    const runs = r.runs || [], builder = runs.filter((x) => x.who === 'builder').at(-1), critic = runs.filter((x) => x.key === 'review' || x.key === 'judge').at(-1);
    out.push({ ...base, type: 'outcome', eventId: makeEventId('backfill', logSrc, r.time, r.id, r.kind), time: r.time, source: logSrc, assetId: r.id,
      jobKind: ['create', 'edit', 'review'].includes(r.kind) ? r.kind : null, promptSummary: r.prompt ? summarize(r.prompt) : null,
      builderModel: r.models?.builder ?? null, criticModel: r.models?.critic ?? null, builderEffort: builder?.effort ?? null, criticEffort: critic?.effort ?? null,
      score: Array.isArray(r.scores) && r.scores.length ? r.scores.at(-1) : null, scores: Array.isArray(r.scores) ? r.scores : null, version: r.version ?? null,
      jobStatus: r.status ?? null, seconds: r.seconds ?? null, tokens: r.tokens ?? tokensOf(r.usage), costUsd: r.costUsd ?? null });
  }
  const blSrc = rel(root, path.join(jobs, 'blockers.jsonl'));
  for (const r of readJSONL(path.join(jobs, 'blockers.jsonl'))) {
    out.push({ ...base, type: 'blocker', eventId: makeEventId('backfill', blSrc, r.time, r.id, r.what), time: r.time, source: blSrc, assetId: r.id,
      followup: [{ what: String(r.what), status: null, why: r.why ?? null, diagnosis: DIAGNOSES.includes(r.diagnosis) ? r.diagnosis : 'unknown', discrepancy: r.discrepancy ?? null }] });
  }
  const caSrc = rel(root, path.join(jobs, 'calibration.jsonl'));
  for (const r of readJSONL(path.join(jobs, 'calibration.jsonl'))) {
    out.push({ ...base, type: 'calibration', eventId: makeEventId('backfill', caSrc, r.time, r.id, r.from, r.to), time: r.time, source: caSrc, assetId: r.id, score: r.to ?? null,
      calibration: { from: r.from ?? null, to: r.to ?? null, promised: r.promised ?? null, won: r.won ?? null } });
  }
  return out.map((e) => ({ ...e, ...sanitize({ summary: e.summary, fixes: e.fixes, weak: e.weak, holdingBack: e.holdingBack, followup: e.followup, focal: e.focal, promptSummary: e.promptSummary }, root) }));
}

/**
 * Write the backfill into the store once. Running it again adds nothing: an event whose id is already stored is skipped,
 * and so is one for an asset or job whose evidence was deleted (a tombstone names it). Source files are only read.
 */
export function backfill({ root = ROOT, dir } = {}) {
  const stored = readReviews({}, { dir }), have = new Set(stored.map((e) => e.eventId)), tombs = readReviews({ tombstones: true }, { dir });
  const gone = (e) => tombs.some((t) => (!t.deleted?.asset || t.deleted.asset === e.assetId) && (!t.deleted?.job || t.deleted.job === e.jobId));
  // Once the hook is live, a live job writes the same review to out/<id>.critic.json, jobs/log.jsonl, blockers and calibration
  // as to the store. Every one of those rows is written after its job started, so rows at or after the start of the earliest
  // job that has live events are already in the store and are skipped.
  const cutoff = liveSince(stored);
  const counts = { review: 0, judge: 0, outcome: 0, blocker: 0, calibration: 0, skipped: 0, refused: 0 }, refused = [];
  for (const e of backfillEvents(root)) {
    if (have.has(e.eventId) || gone(e) || (cutoff !== null && Date.parse(e.time) >= cutoff)) { counts.skipped++; continue; }
    try { appendReview(e, { dir }); have.add(e.eventId); counts[e.type]++; } catch (err) { counts.refused++; refused.push({ source: e.source, assetId: e.assetId, problems: err.problems || [err.message] }); }
  }
  return { counts, refused };
}

/** When the earliest job with live (not backfilled) events started, in ms; null when there are none. */
export function liveSince(events) {
  const ts = events.filter((e) => !e.backfilled).map((e) => Date.parse(e.jobStarted || e.time)).filter((t) => !Number.isNaN(t));
  return ts.length ? Math.min(...ts) : null;
}

/** A short, single-line summary of a request: the first 80 characters. The full text is only ever stored as a hash. */
export const summarize = (t) => { const s = String(t).replace(/\s+/g, ' ').trim(); return s.length > 80 ? s.slice(0, 79).replace(/\s+\S*$/, '') + '…' : s; };

// ------------------------------------------------------------------ kiln evidence ...
/** `kiln evidence list|delete|export`. Throws on a wrong subcommand so the CLI exits non-zero. */
export async function cli(args, flags) {
  const [sub, file] = args, filter = { asset: flags.asset, job: flags.job };
  for (const k of ['asset', 'job']) if (flags[k] === true) throw new Error(`--${k} needs a value: --${k}=<id>`);
  if (sub === 'list') {
    const events = readReviews(filter);
    if (!events.length) { console.log(`No evidence${filter.asset ? ' for ' + filter.asset : ''}${filter.job ? ' for job ' + filter.job : ''} in ${rel(ROOT, evidenceFile()) || evidenceFile()}.`); return; }
    for (const e of events) console.log([e.time.slice(0, 19).replace('T', ' '), e.type.padEnd(11), e.assetId.padEnd(24), (e.jobId || '-').padEnd(10), e.score ?? '-', e.backfilled ? '(backfilled)' : ''].join('  ').trimEnd());
    console.log(`${events.length} event${events.length === 1 ? '' : 's'}`);
  } else if (sub === 'delete') {
    if (!filter.asset && !filter.job) throw new Error('kiln evidence delete --asset=<id> | --job=<id>');
    const n = deleteEvidence(filter);
    console.log(`Deleted ${n} event${n === 1 ? '' : 's'}${filter.asset ? ' of ' + filter.asset : ''}${filter.job ? ' from job ' + filter.job : ''}. A tombstone line records the deletion (no content).`);
  } else if (sub === 'export') {
    if (!file) throw new Error('kiln evidence export <file> [--asset=<id>] [--job=<id>]');
    const n = exportEvidence(path.resolve(file), filter);
    console.log(`Wrote ${n} event${n === 1 ? '' : 's'} to ${file}. Nothing was uploaded.`);
  } else throw new Error('kiln evidence list [--asset=<id>] [--job=<id>] | delete --asset=<id>|--job=<id> | export <file>');
}
