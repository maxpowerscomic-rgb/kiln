/**
 * The governed learning loop (spec B3 to B8): the lesson store, lesson sets, the lifecycle, selection for a builder
 * prompt, the contradiction check, mining candidates from the evidence store, evaluating two sets, and the report.
 *
 *   lessons/lessons.jsonl     one lesson per line, append-only: a state change appends the lesson again with its audit
 *                             trail extended, and the last line for an id is its current state
 *   lessons/sets/<v>.json     a lesson set: which lessons, in which order, inside which frame text. Never rewritten;
 *                             a new set is a new file, and rolling back is selecting an older one
 *
 * Set v1 is the builder checklist that was REVIEW_LESSONS in server/agent.js, split into lessons with the same wording
 * and order, so the first switch-over gives a byte-identical prompt (test/lessons.test.js proves it for every style).
 * Nothing here changes the reviewer's rubric, the critic or judge prompts, the cheat sheet or the style guides.
 * See docs/lessons.md.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { CODES, defectsOf, countDefects } from './defects.js';
import { classify } from './exemplars.js';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const lessonsDir = (dir) => path.resolve(dir || process.env.KILN_LESSONS_DIR || path.join(ROOT, 'lessons'));
const storeFile = (dir) => path.join(lessonsDir(dir), 'lessons.jsonl');
const setsDir = (dir) => path.join(lessonsDir(dir), 'sets');

export const STATUSES = ['candidate', 'probation', 'active', 'retired', 'rejected'];
export const LEVELS = ['global', 'family', 'subtype', 'style', 'model', 'tool'];
export const BOLD_STYLES = ['low-poly', 'toon', 'voxel'];        // server/agent.js BOLD: styles whose rule is "thick parts, few details"
export const DEFAULT_SET = 'v1';
/** Job-specific picks (probation lessons, opt-in) are capped: at most 12 lessons and 400 tokens, tokens estimated as characters / 4. */
export const MAX_PICKS = 12, MAX_TOKENS = 400;
export const tokens = (text) => Math.ceil(String(text).length / 4);
/** Mining thresholds (spec B3): distinct assets for a family or style lesson, and for a global one (across families). */
export const THRESHOLDS = { scoped: 3, global: 5, globalFamilies: 2, deterministic: 1 };
/** Codes that come from the brief, the research or Kiln itself, not the builder: never a builder lesson. */
export const NOT_BUILDER = new Set(['brief_wrong', 'research_wrong', 'kiln_feature_gap', 'reviewer_unclear']);
const DETERMINISTIC = new Set(['build_error', 'export_invalid']);
const SEVERITY_WEIGHT = { blocker: 4, major: 2, minor: 1, polish: 0.5 };
/** Codes with a direction (thicker or thinner, bigger or smaller, more or less contrast): a lesson for one needs a direction to be approved. */
export const DIRECTIONAL = new Set(['thin_part', 'detail_too_small', 'proportion_wrong', 'colour_value_flat', 'scale_wrong']);
/** Allowed state changes. Anything else is refused. active -> active is approving again, which renews reviewBy. */
const MOVES = { candidate: ['probation', 'active', 'rejected'], probation: ['active', 'retired', 'rejected'], active: ['active', 'probation', 'retired'], retired: ['probation'], rejected: ['candidate'] };

const sha = (t) => crypto.createHash('sha256').update(String(t)).digest('hex');
const today = (now = new Date()) => new Date(now).toISOString().slice(0, 10);
const readJSON = (f, d = null) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };

// ------------------------------------------------------------------ store
export const LESSON_FIELDS = ['id', 'rule', 'wording', 'codes', 'direction', 'scope', 'severity', 'evidenceCount', 'distinctAssets', 'distinctJobs', 'impact', 'examples', 'counterexamples',
  'check', 'expectedBenefit', 'risks', 'sourceEvents', 'created', 'kilnVersion', 'status', 'reviewBy', 'audit', 'measuredEffect'];

/** The problems with a lesson, as sentences. */
export function validateLesson(l) {
  const out = [];
  if (!l || typeof l !== 'object') return ['a lesson is an object'];
  for (const k of LESSON_FIELDS) if (!(k in l)) out.push(`missing field "${k}"`);
  if (!/^[a-z0-9][a-z0-9_.-]{1,63}$/.test(l.id || '')) out.push('id is a short stable name');
  if (!STATUSES.includes(l.status)) out.push(`status "${l.status}" is not one of ${STATUSES.join(', ')}`);
  if (!Array.isArray(l.codes) || l.codes.some((c) => !CODES.has(c))) out.push('codes are taxonomy codes');
  if (l.direction !== null && !['more', 'less'].includes(l.direction)) out.push('direction is more, less or null');
  if (!l.scope || !LEVELS.includes(l.scope.level)) out.push(`scope.level is one of ${LEVELS.join(', ')}`);
  if (!Array.isArray(l.audit)) out.push('audit is a list');
  if (l.reviewBy !== null && !/^\d{4}-\d{2}-\d{2}$/.test(l.reviewBy || '')) out.push('reviewBy is a date (YYYY-MM-DD) or null');
  if (l.wording !== null && typeof l.wording !== 'string') out.push('wording is text or null');
  return out;
}
/**
 * Every lesson's current state (the last line for each id), in the order the ids first appeared. Tolerant: a line that is
 * not a valid lesson (a truncated write, a hand edit) is skipped and listed in the map's `problems`, never thrown.
 */
export function readLessons({ dir } = {}) {
  const m = new Map(); m.problems = [];
  let text = ''; try { text = fs.readFileSync(storeFile(dir), 'utf8'); } catch { m.problems.push(`no lesson store at ${path.relative(ROOT, storeFile(dir)) || storeFile(dir)}`); return m; }
  text.split('\n').forEach((line, i) => {
    if (!line.trim()) return;
    try { const l = JSON.parse(line), bad = validateLesson(l); if (bad.length) throw new Error(bad[0]); m.set(l.id, l); }
    catch (e) { m.problems.push(`lessons.jsonl line ${i + 1} skipped: ${String(e.message).slice(0, 80)}`); }
  });
  return m;
}
/** Every line written for one lesson: its history. */
export function lessonHistory(id, { dir } = {}) {
  let text = ''; try { text = fs.readFileSync(storeFile(dir), 'utf8'); } catch { return []; }
  return text.split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l)).filter((l) => l.id === id);
}
/** Append a lesson (new, or a new state of one). The file is only ever appended to. */
export function appendLesson(l, { dir } = {}) {
  const p = validateLesson(l); if (p.length) throw new Error(`lesson ${l?.id}: ${p.join('; ')}`);
  fs.mkdirSync(lessonsDir(dir), { recursive: true });
  fs.appendFileSync(storeFile(dir), JSON.stringify(l) + '\n');
  return l;
}

// ------------------------------------------------------------------ sets
export const listSets = ({ dir } = {}) => { try { return fs.readdirSync(setsDir(dir)).filter((f) => /^v\d+\.json$/.test(f)).map((f) => f.slice(0, -5)).sort((a, b) => +a.slice(1) - +b.slice(1)); } catch { return []; } };
/** The newest set: the one used when kiln.config.json names none. */
export const latestSet = ({ dir } = {}) => listSets({ dir }).at(-1) || DEFAULT_SET;
export function readSet(version, { dir } = {}) {
  const s = readJSON(path.join(setsDir(dir), version + '.json'));
  if (!s || !Array.isArray(s.lessons) || !s.frame) throw new Error(`no readable lesson set "${version}" (sets: ${listSets({ dir }).join(', ') || 'none'})`);
  return s;
}
/**
 * Write a new set. Sets are never rewritten: an existing version is refused. Every lesson named must exist. The set pins
 * the wording, scope and position each lesson had when the set was made, so selecting it later gives exactly that text.
 */
export function writeSet(set, { dir } = {}) {
  if (!/^v\d+$/.test(set.version || '')) throw new Error('a set version is v<number>');
  const f = path.join(setsDir(dir), set.version + '.json');
  if (fs.existsSync(f)) throw new Error(`lesson set ${set.version} exists; sets are never rewritten, make a new version`);
  const store = readLessons({ dir }), missing = set.lessons.filter((id) => !store.has(id) && !set.pins?.[id]);
  if (missing.length) throw new Error(`lesson set ${set.version}: no lessons ${missing.join(', ')}`);
  const pins = Object.fromEntries(set.lessons.map((id) => { const l = set.pins?.[id] || store.get(id); return [id, { wording: l.wording, scope: l.scope, position: l.position || 'body' }]; }));
  fs.mkdirSync(setsDir(dir), { recursive: true });
  fs.writeFileSync(f, JSON.stringify({ ...set, pins }, null, 2) + '\n', { flag: 'wx' });
  return { ...set, pins };
}
const nextVersion = (dir) => 'v' + (Math.max(0, ...listSets({ dir }).map((v) => +v.slice(1))) + 1);
/** The set a version or one of its aliases names (v1 is also "static-2026-12-04", the name jobs recorded before stage 6). */
export function setName(name, { dir } = {}) {
  if (!name) return null;
  if (!/^[a-z0-9][a-z0-9_.-]{0,40}$/i.test(String(name))) return null;
  for (const v of listSets({ dir })) { const s = readJSON(path.join(setsDir(dir), v + '.json'), {}); if (v === name || (s.aliases || []).includes(name)) return v; }
  return name;
}

// ------------------------------------------------------------------ scope
/** Does a lesson's scope cover a job? ctx: { style (preset or null), family, subtype, model, toolVersion }. */
export function inScope(scope, ctx = {}) {
  if (!scope) return false;
  if (scope.style?.in && !scope.style.in.includes(ctx.style)) return false;
  if (scope.style?.notIn && scope.style.notIn.includes(ctx.style)) return false;
  for (const k of ['family', 'subtype', 'model', 'toolVersion']) if (scope[k] && scope[k] !== ctx[k]) return false;
  return true;
}
/** Could two scopes ever cover the same job? */
export function scopesOverlap(a, b) {
  for (const k of ['family', 'subtype', 'model', 'toolVersion']) if (a[k] && b[k] && a[k] !== b[k]) return false;
  const styles = (s) => (s.style?.in ? new Set(s.style.in) : null), A = styles(a), B = styles(b);
  if (A && B && ![...A].some((x) => B.has(x))) return false;
  if (A && b.style?.notIn && [...A].every((x) => b.style.notIn.includes(x))) return false;
  if (B && a.style?.notIn && [...B].every((x) => a.style.notIn.includes(x))) return false;
  return true;
}
/** Active lessons that contradict `l`: overlapping scope, a shared defect code, and opposite directions (more against less). */
export function contradictions(l, store) {
  if (!l.direction) return [];
  return [...store.values()].filter((o) => o.id !== l.id && o.status === 'active' && o.direction && o.direction !== l.direction && o.codes.some((c) => l.codes.includes(c)) && scopesOverlap(o.scope, l.scope));
}
/** Days before reviewBy from which a lesson is listed as due. */
export const DUE_DAYS = 30;
/**
 * A lesson's status at a moment. By default a lesson past its reviewBy date stays active: reaching a date must not change
 * a builder prompt on its own (no silent learning). It is only reported as overdue until someone approves it again
 * (renews reviewBy) or retires it. With kiln.config.json lessons.expire: "probation" (the owner's choice) an overdue
 * active lesson counts as probation instead, and leaves the prompt.
 */
export const effectiveStatus = (l, now = new Date(), config = {}) => (config.lessons?.expire === 'probation' && l.status === 'active' && l.reviewBy && l.reviewBy < today(now) ? 'probation' : l.status);
/** Active lessons due for review: within DUE_DAYS of reviewBy, or past it. [{ id, reviewBy, overdue }] */
export function dueLessons(lessons, now = new Date()) {
  const soon = new Date(now); soon.setUTCDate(soon.getUTCDate() + DUE_DAYS);
  return lessons.filter((l) => l.status === 'active' && l.reviewBy && l.reviewBy <= today(soon)).map((l) => ({ id: l.id, reviewBy: l.reviewBy, overdue: l.reviewBy < today(now) }));
}

// ------------------------------------------------------------------ lifecycle
/** The people who may make a global lesson active. The owner today; kiln.config.json lessons.approvers may name others later. */
export const approversOf = (config = {}) => config.lessons?.approvers || ['owner'];
/**
 * Change a lesson's state. The only way a lesson moves (kiln lessons approve|reject|retire|probation). Refuses moves the
 * lifecycle does not allow, a global activation by anyone but an approver, and an activation that contradicts an active lesson.
 */
export function changeState(id, to, { by, reason = '', direction, dir, config = {}, now = new Date() } = {}) {
  if (!by || by === true) throw new Error('say who decides: --by=<name>');
  const store = readLessons({ dir }), l0 = store.get(id);
  if (!l0) throw new Error(`no lesson ${id}`);
  const l = direction && direction !== true ? { ...l0, direction: String(direction) } : l0;
  if (l.direction !== null && !['more', 'less'].includes(l.direction)) throw new Error('--direction is more or less');
  if (!(MOVES[l.status] || []).includes(to)) throw new Error(`${id} is ${l.status}; it cannot become ${to} (allowed: ${(MOVES[l.status] || []).join(', ') || 'none'})`);
  const approvers = approversOf(config);
  if (l.scope.level === 'global' && (to === 'active' || l.status === 'active') && !approvers.includes(by)) throw new Error(`${id} is global: only ${approvers.join(' or ')} may ${to === 'active' ? 'make it active' : 'take it out of use'} (--by=${approvers[0]})`);
  if (to === 'active' && l.status !== 'active' && !l.direction && l.codes.some((c) => DIRECTIONAL.has(c))) throw new Error(`${id} is about ${l.codes.filter((c) => DIRECTIONAL.has(c)).join(', ')}, which has a direction: say which with --direction=more|less before approving`);
  if (to === 'active') { const c = contradictions(l, store); if (c.length) throw new Error(`${id} contradicts active ${c.map((x) => `${x.id} (${x.direction} on ${x.codes.filter((k) => l.codes.includes(k)).join(', ')})`).join('; ')}: narrow one's scope or retire one first`); }
  if (to === 'active' && !l.wording && !l.check) throw new Error(`${id} has neither prompt wording nor a check to turn on`);
  const next = { ...l, status: to, audit: [...l.audit, { time: new Date(now).toISOString(), by: String(by), from: l.status, to, reason: String(reason || '') }],
    ...(to === 'active' && { reviewBy: addMonths(now, 6) }) };   // approving (again) renews the review date
  appendLesson(next, { dir });
  // The prompt text changes only through a new set version: approving a lesson with wording adds it, taking one out of use removes it.
  // Older set files keep their text, so selecting one rolls back exactly.
  let cur = null; try { cur = readSet(latestSet({ dir }), { dir }); } catch { /* no sets yet */ }
  if (cur) {
    const inSet = cur.lessons.includes(id), tail = (x) => (cur.pins?.[x]?.position || store.get(x)?.position) === 'tail';
    let lessons = null;
    if (to === 'active' && !inSet && next.wording) lessons = [...cur.lessons.filter((x) => !tail(x)), id, ...cur.lessons.filter(tail)];
    if (to !== 'active' && inSet) lessons = cur.lessons.filter((x) => x !== id);
    if (lessons) { const { pins, version, aliases, ...rest } = cur; next.set = writeSet({ ...rest, version: nextVersion(dir), aliases: [], from: version, created: today(now), pins: Object.fromEntries(Object.entries(pins || {}).filter(([k]) => lessons.includes(k))), lessons }, { dir }).version; }
  }
  return next;
}
const addMonths = (now, n) => { const d = new Date(now); d.setUTCMonth(d.getUTCMonth() + n); return today(d); };

// ------------------------------------------------------------------ selection
/**
 * The text a set gives one job: its frame, then each of its lessons in scope, in order. A set file pins each lesson's
 * wording, scope and position as they were when it was made, so an older set renders exactly its own text whatever the
 * lessons' states are now. (A set without pins, made before pinning, reads them from the store, active lessons only.)
 * With lessons.expire: "probation" an overdue lesson is left out.
 */
export function renderSet(set, store, ctx = {}, now = new Date(), config = {}) {
  const used = [], pin = (id) => set.pins?.[id] || null;
  const line = (id) => {
    const l = store.get(id), p = pin(id) || (l && effectiveStatus(l, now, config) === 'active' ? l : null);
    if (!p) { if (!set.pins) throw new Error(`lesson ${id} of set ${set.version} is missing or not active`); return null; }
    if (l && config.lessons?.expire === 'probation' && effectiveStatus(l, now, config) !== 'active' && l.status === 'active') return null;
    if (!inScope(p.scope, ctx) || p.wording === null) return null;
    used.push(id); return p.wording;
  };
  const pos = (id) => (pin(id) || store.get(id) || {}).position || 'body';
  const body = set.lessons.filter((id) => pos(id) === 'body').map(line).filter((x) => x !== null);
  const tail = set.lessons.filter((id) => pos(id) === 'tail').map(line).filter((x) => x !== null);
  return { text: [...set.frame.before, ...body, ...set.frame.after, ...tail].join('\n'), ids: used };
}
/**
 * The frozen v1 text, from lessons/v1-frozen.txt (REVIEW_LESSONS of 2026-12-04, byte for byte; its hash is in the
 * prompt-freeze fixture), cut for a style exactly as reviewLessons always did. Used when the store or a set cannot be read.
 */
export function frozenV1(style, { dir } = {}) {
  const text = fs.readFileSync(path.join(ROOT, 'lessons', 'v1-frozen.txt'), 'utf8'), bold = BOLD_STYLES.includes(style);
  return text.split('\n').filter((l) => bold || !/^- (Thickness|Readable at full-asset distance):/.test(l)).join('\n') + (bold ? '' : '\nPart thickness and the size and amount of detail follow the style guide.');
}
const rankScore = (l, ctx) => (l.scope.level !== 'global' ? 4 : 0) + (inScope(l.scope, ctx) ? 2 : 0) + (SEVERITY_WEIGHT[l.severity] || 1) + (l.measuredEffect?.gain > 0 ? 3 : 0) + Date.parse(l.created || 0) / 1e14;
/**
 * The lessons for one builder prompt. The set's own text comes first, exactly where REVIEW_LESSONS used to be, so it
 * stays the same job after job (cache-friendly). Only with kiln.config.json lessons.probation: true are probation
 * lessons in scope added after it, ranked (scope, severity, measured benefit, recency) and capped (MAX_PICKS, MAX_TOKENS).
 * Returns { set, text, ids, picks, due, expired, tokens }: due lists the set's lessons due for review or overdue
 * (they stay in use); expired the ones dropped to probation, only with lessons.expire: "probation".
 */
export function selectLessons(ctx = {}, { config = {}, dir, now = new Date(), set: setOverride } = {}) {
  const version = setName(setOverride || config.lessons?.set || latestSet({ dir }), { dir }), store = readLessons({ dir });
  let set, text, ids;
  try { set = readSet(version, { dir }); ({ text, ids } = renderSet(set, store, ctx, now, config)); }
  catch (e) {
    // Never an empty checklist, never a failed job: the frozen v1 text, and a loud warning in the job log.
    return { set: 'v1-frozen', text: frozenV1(ctx.style), ids: [], picks: [], due: [], expired: [], tokens: tokens(frozenV1(ctx.style)),
      warning: `LESSON STORE PROBLEM: ${e.message}; the builder got the frozen v1 checklist (lessons/v1-frozen.txt)${store.problems.length ? '; ' + store.problems.join('; ') : ''}` };
  }
  const expired = set.lessons.filter((id) => store.get(id)?.status === 'active' && effectiveStatus(store.get(id), now, config) === 'probation');
  const due = dueLessons(set.lessons.map((id) => store.get(id)).filter(Boolean), now);
  let picks = [], extra = '';
  if (config.lessons?.probation === true) {
    const pool = [...store.values()].filter((l) => !set.lessons.includes(l.id) && effectiveStatus(l, now, config) === 'probation' && l.wording && inScope(l.scope, ctx)).sort((a, b) => rankScore(b, ctx) - rankScore(a, ctx));
    for (const l of pool) { if (picks.length >= MAX_PICKS || tokens(extra + '\n' + l.wording) > MAX_TOKENS) break; picks.push(l.id); extra += '\n' + l.wording; }
  }
  return { set: version, text: text + extra, ids: [...ids, ...picks], picks, due, expired, tokens: tokens(text + extra), ...(store.problems.length && { warning: `lesson store: ${store.problems.join('; ')}` }) };
}

// ------------------------------------------------------------------ mining
const scopeKey = (s) => JSON.stringify(s);
/**
 * Candidates from the evidence store, deterministically. Groups defects by code and scope (style when known, else
 * global), counts distinct assets and jobs, weights by severity, applies THRESHOLDS, counts declined fixes and
 * reviewer_error diagnoses against a candidate, leaves out brief, research and tool-gap codes, never makes
 * user_taste_preference global, and proposes a check instead of prompt text when a measured check exists for the code.
 * Returns { candidates, skipped: [{ code, scope, why }] }.
 */
export function mine(events, { library = {}, store = new Map(), now = new Date(), kilnVersion = null } = {}) {
  const styleOfAsset = (id) => { const it = library.items?.[id] || {}, b = (library.batches || []).find((x) => x.id === it.batch), s = b?.style || it.style; return s ? s.preset || null : null; };
  const reviews = events.filter((e) => e.type === 'review' || e.type === 'judge');
  // declined fixes (oversight) and reviewer_error diagnoses, by code
  const against = {};
  for (const ov of events.filter((e) => e.type === 'oversight')) {
    const rev = reviews.find((r) => r.eventId === ov.refersTo); if (!rev) continue;
    for (const d of ov.oversight || []) if (d.decision === 'declined' && d.index !== null) for (const x of defectsOf({ type: 'review', fixes: [rev.fixes?.[d.index]] })) against[x.code] = (against[x.code] || 0) + 1;
  }
  for (const e of reviews) for (const f of e.followup || []) if (f.diagnosis === 'reviewer_error') for (const x of defectsOf({ type: 'review', fixes: [f.what] })) against[x.code] = (against[x.code] || 0) + 1;
  const groups = new Map(), skipped = [];
  const familyOf = (e) => { if (e.family) return e.family; const f = classify({ id: e.assetId }).family; return f === 'other' ? null : f; };   // from the exemplar classifier when the event has none
  for (const e0 of events.filter((x) => ['review', 'judge', 'blocker'].includes(x.type))) {
    const e = { ...e0, family: familyOf(e0) }, style = e.stylePreset || styleOfAsset(e.assetId);
    for (const d of defectsOf(e)) {
      if (NOT_BUILDER.has(d.code)) continue;
      for (const scope of [{ level: 'global' }, ...(style ? [{ level: 'style', style: { in: [style] } }] : []), ...(e.family ? [{ level: 'family', family: e.family }] : [])]) {
        const k = d.code + '|' + scopeKey(scope), g = groups.get(k) || groups.set(k, { code: d.code, scope, assets: new Set(), jobs: new Set(), families: new Set(), n: 0, impact: 0, events: [], examples: [] }).get(k);
        g.n++; g.assets.add(e.assetId); if (e.jobId) g.jobs.add(e.jobId); if (e.family) g.families.add(e.family);
        g.impact += (SEVERITY_WEIGHT[d.severity] || 1) * (d.confidence ?? 1); if (e.eventId && !g.events.includes(e.eventId)) g.events.push(e.eventId);
        if (g.examples.length < 3 && d.evidence) g.examples.push(`${e.assetId}: ${String(d.evidence).slice(0, 160)}`);
      }
    }
  }
  const candidates = [];
  for (const g of groups.values()) {
    const t = CODES.get(g.code), det = DETERMINISTIC.has(g.code), global = g.scope.level === 'global', net = g.assets.size - (against[g.code] || 0);
    const why = global && g.code === 'user_taste_preference' ? 'taste is never a global lesson'
      : det ? (g.assets.size >= THRESHOLDS.deterministic ? null : 'no evidence')
        : global ? (net >= THRESHOLDS.global && g.families.size >= THRESHOLDS.globalFamilies ? null : `global needs ${THRESHOLDS.global} distinct assets across ${THRESHOLDS.globalFamilies} families (has ${net} assets net of ${against[g.code] || 0} declined or disputed, ${g.families.size} known families)`)
          : net >= THRESHOLDS.scoped ? null : `needs ${THRESHOLDS.scoped} distinct assets (has ${net} net of ${against[g.code] || 0} declined or disputed)`;
    if (why) { skipped.push({ code: g.code, scope: g.scope, why }); continue; }
    const id = 'c-' + g.code.replace(/_/g, '-') + '-' + sha(scopeKey(g.scope)).slice(0, 6), checked = t.measurable && t.checks.length;
    const old = store.get(id);
    candidates.push({
      id, rule: `${t.title}${g.scope.level === 'global' ? '' : ` (${g.scope.style ? 'style ' + g.scope.style.in.join(', ') : g.scope.level + ' ' + (g.scope.family || '')})`}`.trim(),
      wording: checked ? null : `- ${t.title}: check your last render for this before handing in.`,   // templated; --word would ask a model to word it (paid, off)
      codes: [g.code], direction: DIRECTIONAL.has(g.code) ? directionOf(g.examples) : null, scope: g.scope, severity: t.severity, evidenceCount: g.n, distinctAssets: g.assets.size, distinctJobs: g.jobs.size, impact: +g.impact.toFixed(2),
      examples: g.examples, counterexamples: against[g.code] ? [`${against[g.code]} declined fixes or reviewer_error diagnoses`] : [],
      check: checked ? t.checks.filter((c) => c !== 'check.js').join(', ') || 'check.js' : null,
      expectedBenefit: checked ? `a measured check (${t.checks.join(', ')}) catches ${g.code} before review, at no token cost` : `fewer first-draft ${g.code} findings in ${g.scope.level === 'global' ? 'all jobs' : 'this scope'}`,
      risks: 'mined from reviewer text (noisy); prompt bloat; may be stale after model or DSL changes',
      sourceEvents: g.events.slice(0, 50), created: old?.created || today(now), kilnVersion, status: old?.status || 'candidate', reviewBy: null,
      audit: old?.audit || [{ time: new Date(now).toISOString(), by: 'kiln lessons mine', from: null, to: 'candidate', reason: 'deterministic mining pass' }], measuredEffect: old?.measuredEffect || null,
    });
  }
  return { candidates, skipped };
}
/** The way the reviewers asked to push a directional code, from their words: more (thicker, bigger, darker) or less; null when unclear. */
export function directionOf(texts) {
  let more = 0, less = 0;
  for (const t of texts) { const x = String(t).toLowerCase(); more += (x.match(/\b(thick\w*|bigger|larger|wider|taller|bolder|darker|deeper|more contrast|too (?:thin|small|slender|narrow|flat|low))\b/g) || []).length; less += (x.match(/\b(thinner|smaller|narrower|shorter|lighter|subtler|too (?:thick|big|large|wide|tall|bulky))\b/g) || []).length; }
  return more > less ? 'more' : less > more ? 'less' : null;
}
/** Write mined candidates to the store: new ones, and changed evidence for ones still candidates. Never touches lessons past candidate. */
export function writeCandidates(candidates, { dir } = {}) {
  const store = readLessons({ dir }), written = [];
  for (const c of candidates) {
    const old = store.get(c.id);
    if (old && old.status !== 'candidate') continue;
    if (old && JSON.stringify({ ...old, audit: 0 }) === JSON.stringify({ ...c, audit: 0 })) continue;
    appendLesson(c, { dir }); written.push(c.id);
  }
  return written;
}

// ------------------------------------------------------------------ evaluation
/** Used only when no measurement exists: the stage 2 plan's estimate of the reviewer's spread. */
export const REVIEWER_SPREAD = 5;
export const MIN_PAIRS = 3;
const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
/**
 * The reviewer's own spread: the mean score range of repeated reviews of the same thing, from bench/spread.js on
 * jobs/log.jsonl (stage 2; read only), with its source and date. The plan's estimate (5) only when nothing is measured.
 */
export async function measuredSpread() {
  try {
    const { spreadFromLog, readLog } = await import('../bench/spread.js'), s = spreadFromLog(readLog());
    if (s?.meanRange) return { points: s.meanRange, source: `kiln bench spread on jobs/log.jsonl: mean range of ${s.cases.length} repeated reviews (an upper estimate)`, date: today() };
  } catch { /* no measurement */ }
  return { points: REVIEWER_SPREAD, source: 'no measurement yet: the plan\'s estimate (3 to 5 points), upper end', date: null };
}
/**
 * Compare two lesson sets on bench result rows. Only cases run with both sets count: each pair is the same case, once with
 * A and once with B. First-draft defect rate by code, first-draft score, revisions, cost, new defects, decline rate;
 * whether the score difference beats the reviewer's measured spread, or B prevents a deterministic failure A has.
 * Fewer than MIN_PAIRS pairs: "not enough pairs". Approval stays manual. key: which field splits the rows (default lessonSet).
 */
export function evaluate(rows, a, b, { dir, spread = { points: REVIEWER_SPREAD, source: 'default' }, key = (r) => setName(r.lessonSet, { dir }), norm = (x) => setName(x, { dir }) } = {}) {
  const A = norm(a), B = norm(b), caseOf = (r) => r.case ?? r.assetId;
  const byCase = (v) => { const m = new Map(); for (const r of rows) if (key(r) === v && caseOf(r)) (m.get(caseOf(r)) || m.set(caseOf(r), []).get(caseOf(r))).push(r); return m; };
  const ma = byCase(A), mb = byCase(B), pairs = [...ma.keys()].filter((c) => mb.has(c));
  const side = (m) => {
    const rs = pairs.flatMap((c) => m.get(c)), byCode = {};
    for (const r of rs) for (const [k, n] of Object.entries(r.defects || {})) byCode[k] = (byCode[k] || 0) + n;
    return { rows: rs.length, firstDraftScore: mean(rs.map((r) => r.firstDraftScore).filter((x) => typeof x === 'number')), revisions: mean(rs.map((r) => r.revisions).filter((x) => typeof x === 'number')),
      costUsd: mean(rs.map((r) => r.costUsd).filter((x) => typeof x === 'number')), defectRate: Object.fromEntries(Object.entries(byCode).map(([k, n]) => [k, +(n / (rs.length || 1)).toFixed(3)])),
      buildInvalid: rs.filter((r) => r.buildValid === false).length, declineRate: mean(rs.map((r) => (typeof r.declined === 'number' && typeof r.fixes === 'number' && r.fixes ? r.declined / r.fixes : null)).filter((x) => x !== null)) };
  };
  const sa = side(ma), sb = side(mb), pts = spread.points;
  const newDefects = Object.keys(sb.defectRate).filter((k) => !(k in sa.defectRate) || sb.defectRate[k] > sa.defectRate[k]);
  const scoreGain = sa.firstDraftScore !== null && sb.firstDraftScore !== null ? +(sb.firstDraftScore - sa.firstDraftScore).toFixed(2) : null;
  const enough = pairs.length >= MIN_PAIRS, beyond = enough && scoreGain !== null && Math.abs(scoreGain) > pts, prevents = enough && sa.buildInvalid > 0 && sb.buildInvalid === 0;
  return { a: A, b: B, pairs: pairs.length, sideA: sa, sideB: sb, scoreGain, spread, beyondSpread: beyond, newDefects, preventsDeterministicFailure: prevents,
    verdict: !enough ? `not enough pairs: ${pairs.length} case${pairs.length === 1 ? '' : 's'} run with both ${A} and ${B} (at least ${MIN_PAIRS} needed); nothing can be concluded`
      : beyond && scoreGain > 0 ? `${B} scores ${scoreGain} points higher on first drafts over ${pairs.length} pairs, beyond the reviewer's spread of ${pts} (${spread.source}): its probation lessons may be approved (by hand)`
        : prevents ? `${B} prevents a deterministic build failure ${A} has, over ${pairs.length} pairs: its lessons may be approved (by hand)` : `no gain beyond the reviewer's spread of ${pts} over ${pairs.length} pairs (difference ${scoreGain ?? 'unknown'}): keep the lessons on probation` };
}

// ------------------------------------------------------------------ report
/** Everything spec B8 asks for, as data: for `kiln lessons report` and the app's lessons panel. */
export function lessonsReport({ events = [], rows = [], dir, config = {}, now = new Date() } = {}) {
  const store = readLessons({ dir }), list = [...store.values()], current = setName(config.lessons?.set || latestSet({ dir }), { dir });
  const byStatus = (s) => list.filter((l) => effectiveStatus(l, now, config) === s);
  const firstReviews = events.filter((e) => e.type === 'review' && (e.round === 1 || e.round === null));
  const trend = {}; for (const e of firstReviews) { const k = String(e.time).slice(0, 7); (trend[k] ||= { reviews: 0, defects: 0 }); trend[k].reviews++; trend[k].defects += defectsOf(e).length; }
  const jobs = new Map(); for (const e of events) if (e.jobId && (e.lessonSet || e.lessonIds)) jobs.set(e.jobId, { jobId: e.jobId, assetId: e.assetId, lessonSet: e.lessonSet, lessonIds: e.lessonIds || null, time: e.time });
  const effect = {}; for (const e of events.filter((x) => x.type === 'outcome')) { const k = setName(e.lessonSet, { dir }) || '(none)'; (effect[k] ||= { jobs: 0, scores: [], cost: [] }); effect[k].jobs++; if (typeof e.score === 'number') effect[k].scores.push(e.scores?.[0] ?? e.score); if (typeof e.costUsd === 'number') effect[k].cost.push(e.costUsd); }
  for (const r of rows) { const k = setName(r.lessonSet, { dir }) || '(none)'; (effect[k] ||= { jobs: 0, scores: [], cost: [] }); effect[k].jobs++; if (typeof r.firstDraftScore === 'number') effect[k].scores.push(r.firstDraftScore); if (typeof r.costUsd === 'number') effect[k].cost.push(r.costUsd); }
  const brief = (l) => ({ id: l.id, rule: l.rule, codes: l.codes, scope: l.scope, status: effectiveStatus(l, now, config), evidence: { count: l.evidenceCount, assets: l.distinctAssets, jobs: l.distinctJobs }, measuredEffect: l.measuredEffect, reviewBy: l.reviewBy, check: l.check });
  return {
    currentSet: current, sets: listSets({ dir }),
    topDefects: countDefects(events, { by: ['code', 'style'] }).slice(0, 15), topDefectsByFamily: countDefects(events, { by: ['code', 'family'] }).slice(0, 15),
    firstDraftTrend: Object.entries(trend).sort().map(([month, t]) => ({ month, reviews: t.reviews, defectsPerReview: +(t.defects / t.reviews).toFixed(2) })),
    candidates: byStatus('candidate').map(brief), probation: byStatus('probation').map(brief), active: byStatus('active').map(brief),
    due: dueLessons(list, now), expired: list.filter((l) => l.status === 'active' && effectiveStatus(l, now, config) === 'probation').map((l) => l.id),
    retired: [...byStatus('retired'), ...byStatus('rejected')].map((l) => ({ ...brief(l), why: l.audit.at(-1)?.reason || '', by: l.audit.at(-1)?.by || null, when: l.audit.at(-1)?.time || null })),
    jobs: [...jobs.values()].slice(-20),
    effectBySet: Object.fromEntries(Object.entries(effect).map(([k, v]) => [k, { jobs: v.jobs, meanFirstScore: mean(v.scores), meanCostUsd: mean(v.cost) }])),
  };
}

// ------------------------------------------------------------------ kiln lessons ...
export async function cli(args, flags) {
  const [sub, id] = args, dir = flags.dir && flags.dir !== true ? flags.dir : undefined;
  const config = readJSON(process.env.KILN_CONFIG || path.join(ROOT, 'kiln.config.json'), {}) || {};
  const { readReviews } = await import('./evidence.js');
  if (['approve', 'reject', 'retire', 'probation'].includes(sub)) {
    if (!id) throw new Error(`kiln lessons ${sub} <id> --by=<name> [--reason=...]`);
    const to = { approve: 'active', reject: 'rejected', retire: 'retired', probation: 'probation' }[sub];
    const l = changeState(id, to, { by: flags.by, reason: flags.reason === true ? '' : flags.reason, direction: flags.direction, dir, config });
    console.log(`${l.id} is now ${l.status}${l.reviewBy && to === 'active' ? ` (review by ${l.reviewBy})` : ''}.${l.set ? ` New lesson set ${l.set} (older sets keep their text; select one with lessons.set to roll back).` : ''}`);
  } else if (sub === 'list') {
    for (const l of readLessons({ dir }).values()) console.log(`${l.id.padEnd(28)} ${effectiveStatus(l, new Date(), config).padEnd(10)} ${l.scope.level.padEnd(7)} ${l.codes.join(',')}`);
  } else if (sub === 'mine') {
    if (flags.word) {
      if (!flags['confirm-paid'] || process.env.KILN_LESSONS_PAID !== '1') throw new Error('--word asks a model to word each rule (paid). It needs --confirm-paid and KILN_LESSONS_PAID=1; nothing was run');
      throw new Error('--word is not built in this stage (no budget); the deterministic pass ran without it');
    }
    const lib = readJSON(path.join(ROOT, 'library.json'), {}) || {}, { candidates, skipped } = mine(readReviews(), { library: lib, store: readLessons({ dir }), kilnVersion: null });
    const written = flags['dry-run'] ? [] : writeCandidates(candidates, { dir });
    console.log(`${candidates.length} candidate${candidates.length === 1 ? '' : 's'}${flags['dry-run'] ? ' (dry run: not written)' : `, ${written.length} written to lessons/lessons.jsonl`}; ${skipped.length} groups below the thresholds.`);
    for (const c of candidates) console.log(`  ${c.id}  ${c.codes.join(',')}  ${c.scope.level}${c.scope.style ? ' ' + c.scope.style.in : ''}  ${c.distinctAssets} assets, impact ${c.impact}  ${c.check ? 'check: ' + c.check : 'prompt: ' + c.wording}`);
    if (flags.verbose) for (const s of skipped) console.log(`  below: ${s.code} ${s.scope.level}${s.scope.style ? ' ' + s.scope.style.in : ''}: ${s.why}`);
  } else if (sub === 'evaluate') {
    const [a, b, ...files] = args.slice(1);
    if (!a || !b || !files.length) throw new Error('kiln lessons evaluate <set A> <set B> <results.jsonl ...>   or   kiln lessons evaluate --part=exemplars|briefs|candidates off on <results.jsonl ...>');
    const rows = files.flatMap((f) => fs.readFileSync(f, 'utf8').split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l)));
    // --part=exemplars|briefs|candidates: compare jobs with that first-draft part off against on (stage 7), from bench rows' firstDraftParts
    const part = flags.part && flags.part !== true ? String(flags.part) : null;
    if (part && !['exemplars', 'briefs', 'candidates'].includes(part)) throw new Error('--part is exemplars, briefs or candidates');
    const partKey = (r) => (r.firstDraftParts?.[part] && (!Array.isArray(r.firstDraftParts[part]) || r.firstDraftParts[part].length) ? 'on' : 'off');
    const r = evaluate(rows, a, b, { dir, spread: flags.spread && flags.spread !== true ? { points: +flags.spread, source: '--spread' } : await measuredSpread(), ...(part && { key: partKey, norm: (x) => x }) });
    console.log(`${r.pairs} pair${r.pairs === 1 ? '' : 's'} (cases run with both sets); reviewer spread ${r.spread.points} points: ${r.spread.source}`);
    console.log(`${r.a}: ${r.sideA.rows} rows, first draft ${r.sideA.firstDraftScore ?? '-'}, revisions ${r.sideA.revisions ?? '-'}, cost ${r.sideA.costUsd ?? '-'}`);
    console.log(`${r.b}: ${r.sideB.rows} rows, first draft ${r.sideB.firstDraftScore ?? '-'}, revisions ${r.sideB.revisions ?? '-'}, cost ${r.sideB.costUsd ?? '-'}`);
    console.log(`new or higher defects with ${r.b}: ${r.newDefects.join(', ') || 'none'}`);
    console.log(r.verdict);
  } else if (sub === 'report') {
    const rep = lessonsReport({ events: readReviews(), dir, config });
    if (flags.json) { console.log(JSON.stringify(rep, null, 2)); return; }
    console.log(`Lesson set in use: ${rep.currentSet} (sets: ${rep.sets.join(', ')})`);
    console.log('\nMost frequent defects by code and style:'); for (const g of rep.topDefects.slice(0, 10)) console.log(`  ${g.key.code} / ${g.key.style}: ${g.instances} on ${g.assets} assets`);
    console.log('\nFirst-draft defects per first review, by month:'); for (const t of rep.firstDraftTrend) console.log(`  ${t.month}: ${t.defectsPerReview} (${t.reviews} reviews)`);
    for (const [label, ls] of [['Candidates awaiting approval', rep.candidates], ['Probation', rep.probation], ['Active', rep.active]]) { console.log(`\n${label}: ${ls.length}`); for (const l of ls) console.log(`  ${l.id}  ${l.scope.level}  ${l.codes.join(',')}  evidence ${l.evidence.assets ?? '-'} assets  effect ${l.measuredEffect ? JSON.stringify(l.measuredEffect) : 'not measured'}`); }
    if (rep.due.length) console.log(`\nDue for review (still in use until approved again or retired): ${rep.due.map((d) => `${d.id} ${d.overdue ? 'OVERDUE since' : 'by'} ${d.reviewBy}`).join(', ')}`);
    if (rep.expired.length) console.log(`Dropped to probation (lessons.expire: "probation"): ${rep.expired.join(', ')}`);
    console.log(`\nRetired and rejected: ${rep.retired.length}`); for (const l of rep.retired) console.log(`  ${l.id}  ${l.status}  ${l.why} (${l.by}, ${l.when})`);
    console.log('\nLesson set by job (latest):'); for (const j of rep.jobs) console.log(`  ${j.jobId}  ${j.assetId}  ${j.lessonSet}`);
    console.log('\nEffect by set (mean first-draft score, mean cost):'); for (const [k, v] of Object.entries(rep.effectBySet)) console.log(`  ${k}: ${v.jobs} jobs, ${v.meanFirstScore?.toFixed?.(1) ?? '-'}, $${v.meanCostUsd?.toFixed?.(2) ?? '-'}`);
  } else throw new Error('kiln lessons list | mine [--dry-run] [--verbose] | approve|reject|retire|probation <id> --by=<name> [--reason=...] | evaluate <A> <B> <results...> | report [--json]');
}
