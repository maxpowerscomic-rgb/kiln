/**
 * Defect codes (spec B2): the taxonomy in lessons/taxonomy.json, defect instances, the quarantine for unknown codes,
 * a keyword mapper from review text to codes, and counting over the evidence store (`kiln defects count`).
 *
 * A defect instance: { code, part, severity, evidence, suggestion, scope, confidence, fixedLater, check, measured, limit, source }
 *   severity  blocker | major | minor | polish            source  check | review_text | rig | motion
 *   measured / limit: numbers with the unit in the key name, e.g. { gap_mm: 12.4 } against { gap_mm: 1 }
 *   fixedLater: null until a later review says whether the fix worked.
 * An unknown code is never accepted and never thrown away: it is appended to lessons/quarantine.jsonl for a person to look at.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const TAXONOMY = JSON.parse(fs.readFileSync(path.join(ROOT, 'lessons', 'taxonomy.json'), 'utf8'));
export const CODES = new Map(TAXONOMY.codes.map((c) => [c.code, c]));
export const SEVERITIES = TAXONOMY.severities;
export const SOURCES = ['check', 'review_text', 'rig', 'motion'];
export const lessonsDir = (dir) => path.resolve(dir || process.env.KILN_LESSONS_DIR || path.join(ROOT, 'lessons'));
export const quarantineFile = (dir) => path.join(lessonsDir(dir), 'quarantine.jsonl');

const FIELDS = ['code', 'part', 'severity', 'evidence', 'suggestion', 'scope', 'confidence', 'fixedLater', 'check', 'measured', 'limit', 'source'];
const isNumMap = (o) => o === null || (typeof o === 'object' && !Array.isArray(o) && Object.values(o).every((v) => typeof v === 'number' || typeof v === 'string'));

/** The problems with a defect instance, as sentences; empty when it is valid. */
export function validateDefect(d) {
  if (!d || typeof d !== 'object') return ['a defect is an object'];
  const out = [];
  if (!CODES.has(d.code)) out.push(`unknown code "${d.code}" (taxonomy version ${TAXONOMY.version})`);
  if (!SEVERITIES.includes(d.severity)) out.push(`severity "${d.severity}" is not one of ${SEVERITIES.join(', ')}`);
  if (!SOURCES.includes(d.source)) out.push(`source "${d.source}" is not one of ${SOURCES.join(', ')}`);
  if (typeof d.evidence !== 'string' || !d.evidence) out.push('evidence is a sentence');
  if (d.part !== null && d.part !== undefined && typeof d.part !== 'string') out.push('part is a name or null');
  if (typeof d.confidence !== 'number' || d.confidence < 0 || d.confidence > 1) out.push('confidence is a number from 0 to 1');
  if (![null, true, false].includes(d.fixedLater)) out.push('fixedLater is null, true or false');
  if (!isNumMap(d.measured ?? null) || !isNumMap(d.limit ?? null)) out.push('measured and limit are { name_unit: number } objects or null');
  if (d.scope !== null && (typeof d.scope !== 'object' || Array.isArray(d.scope))) out.push('scope is an object or null');
  return out;
}

/**
 * Fill a defect's defaults from the taxonomy (severity), mark it unknown-until-later, and check it. Returns the defect,
 * or null when its code is unknown: that defect is written to the quarantine file instead.
 */
export function normaliseDefect(d, { dir } = {}) {
  const t = CODES.get(d?.code);
  if (!t) { quarantine(d, { dir }); return null; }
  const out = { code: d.code, part: d.part ?? null, severity: d.severity || t.severity, evidence: String(d.evidence || t.title), suggestion: d.suggestion ?? null, scope: d.scope ?? {},
    confidence: d.confidence ?? (d.source === 'review_text' ? 0.5 : 1), fixedLater: d.fixedLater ?? null, check: d.check ?? null, measured: d.measured ?? null, limit: d.limit ?? null, source: d.source || 'check' };
  for (const [k, v] of Object.entries(d)) if (!FIELDS.includes(k) && v !== undefined) out[k] = v;   // extra notes (gate, warning) ride along
  const problems = validateDefect(out);
  if (problems.length) throw new Error(`defect ${d.code}: ${problems.join('; ')}`);
  return out;
}

/** Record an unknown code for a person to review. Never accepted, never dropped. */
export function quarantine(d, { dir } = {}) {
  fs.mkdirSync(lessonsDir(dir), { recursive: true });
  const row = { time: new Date().toISOString(), code: String(d?.code ?? ''), source: d?.source ?? null, part: d?.part ?? null, evidence: d?.evidence ? String(d.evidence).slice(0, 300) : null, taxonomy: TAXONOMY.version };
  fs.appendFileSync(quarantineFile(dir), JSON.stringify(row) + '\n');
  return row;
}

// ------------------------------------------------------------------ review text -> codes
// Keyword and pattern rules over the reviewer's own words. The reviewer's prompt is not changed; this only reads what it wrote.
// Version the rules: counts made with different mapper versions are not comparable.
export const MAPPER_VERSION = 1;
const RULES = [
  ['silhouette_wrong', /\bsilhouette\b|\boutline\b|single convex lump|is not a [\w -]*wedge|\b(?:jellyfish|mushroom|tentacles?|bobsled|banana leaves)\b/i, 0.5],
  ['proportion_wrong', /\bproportion|\btoo (?:small|big|large|low|high|tall|short|wide|narrow|long|slender)\b|\btiny lump\b|(?:lower|raise|widen|enlarge|shrink)\b[^.]*?\d+ ?%/i, 0.4],
  ['thin_part', /\b(?:thin|slender|thicken|paper[- ]thin|needle|spiky|spikes?)\b/i, 0.4],
  ['placeholder_primitive', /\b(?:plain|flat-sided|flat|bare) (?:\w+ )?(?:box|boxes|slab|slabs|strip|cylinder|ball|cube|block)\b|stacked slabs|placeholder|plain primitive/i, 0.5],
  ['hands_feet_placeholder', /\bmittens?\b|\b(?:hands?|feet|foot|fingers?|thumbs?|toes?)\b[^.]*\b(?:cubes?|blocks?|boxes|no fingers|placeholder)\b/i, 0.6],
  ['recess_painted_not_cut', /\bpainted (?:hole|on|recess|slot)|\bis a painted\b|\bcut a real\b|\breal (?:cut|hole|recess)\b/i, 0.6],
  ['trim_not_proud', /\b(?:stand|stands|standing) proud\b|\bproud of\b|\bundercut\b|\bsits flush\b/i, 0.5],
  ['floating_part', /\b(?:floats?|floating|hovers?|stands off)\b|\bgap between\b|\bnot touching\b/i, 0.5],
  ['z_fighting', /\bz-?fight|\bflicker|\bcoplanar\b/i, 0.6],
  ['buried_part', /\bhidden inside\b|\bburied\b|\bswallowed\b|\bhides? under\b/i, 0.5],
  ['part_not_readable', /\bdo(?:es)? not read as\b|\bdoesn'?t read\b|\b(?:hardly|barely) read|\bhard to tell\b|\bunreadable\b|\bnot readable\b|\bcannot be seen\b|\b(?:barely|not) visible\b|\bnot seen\b|\blost between\b/i, 0.5],
  ['detail_too_small', /\btoo small to read\b|\btiny dots\b|\boutline noise\b|\bnoise\b/i, 0.4],
  ['interior_solid', /\bsolid (?:inside|block|interior)\b|\bnot hollow\b|\bfilled[- ]in\b|\bmake it hollow\b/i, 0.6],
  ['skin_seam_visible', /\bvisible seam\b|\bstuck onto\b|\bscrewed into\b|\bmelt(?:ed)? (?:together|in)\b/i, 0.5],
  ['colour_value_flat', /\bflat (?:\w+ )?(?:colou?r|tone|green|red|grey|copper|orange|brown)\b|\bone flat\b|\bsingle tone\b|\bsame flat\b|\buntextured\b|\bno (?:light-to-dark|gradient)\b/i, 0.5],
  ['accent_misused', /\baccent\b/i, 0.5],
  ['material_finish_wrong', /\b(?:matte|glossy|plastic|finish|emissive|chrome|metallic)\b|\brather than plastic\b/i, 0.4],
  ['options_missing_or_weak', /\boptions?\b/i, 0.5],
  ['joint_missing', /\bjoint\b|\bno hinge\b|\bshould (?:open|move|hinge|spin)\b/i, 0.5],
  ['anchor_missing', /\banchors?\b/i, 0.5],
  ['state_missing_or_wrong', /\bstates?\b/i, 0.4],
  ['budget_exceeded', /\bover (?:the )?budget\b|\btoo many triangles\b/i, 0.6],
  ['scale_wrong', /\bscale class\b|\boverall size\b|\bagainst the [\d.]+ ?m brief\b/i, 0.4],
  ['missing_named_part', /\bmissing\b|\bno render shows\b|\bis not there\b|\babsent\b/i, 0.4],
  ['kiln_feature_gap', /\bcannot be done with\b|\bkiln (?:cannot|can't)\b|\bvocabulary cannot\b/i, 0.6],
];
const DIAGNOSIS_CODE = { kiln_feature: 'kiln_feature_gap', unclear_fix: 'reviewer_unclear' };
// Words that turn a rule's match around ("not thin enough" asks for thinner, "no missing parts" is praise).
const NOT = {
  thin_part: /\b(?:not )?(?:too |very )?(?:thin|slender) enough\b|\bthicker than\b|\btoo thick\b|\bover-?thick\b|\bnot (?:be )?thicken|^\s*not (?:too )?(?:thin|slender)\b/i,   // "not a thin plate" is still a thin plate
  missing_named_part: /\b(?:no|nothing|none|never|isn't|is not)\b[^.;]{0,20}\bmissing\b/i,
  floating_part: /\b(?:no|nothing|none)\b[^.;]{0,20}\bfloat|\bnot floating\b/i,
  z_fighting: /\b(?:no|without)\b[^.;]{0,20}\b(?:z-?fight|flicker)/i,
  detail_too_small: /\bnoise texture\b/i,
  options_missing_or_weak: /\boptions? (?:are|is|look|looks) (?:good|fine|right|clear)\b/i,
};
// A clause that only praises is not a defect, even inside a fix ("the nozzle reads well, but the fins are too thin").
const POSITIVE = /\b(?:reads? (?:well|clearly|right|fine)|looks? (?:right|good|great|fine|correct|clean)|(?:is|are) (?:good|fine|right|correct|great|clean|solid|clear|well placed)|works? well|well done|nicely|no (?:missing|problems?|issues?|gaps?))\b/i;
const PROBLEM = /\b(?:too|missing|lacks?|wrong|should|needs?|rebuild|replace|thicken|widen|broken|hidden|cannot|barely|hardly|only|instead)\b/i;
const clauses = (t) => String(t).split(/(?<=[.;!?])\s+|,\s+(?:but|while|although|though|yet)\s+|\s+but\s+/i).filter((c) => c.trim());

/** The part a fix names: "body_shell: ..." or "Ruby gem: ...". */
const partOf = (t) => { const m = String(t).match(/^\s*([\w][\w ,()'-]{0,40}?)\s*:\s/); return m ? m[1].trim() : null; };

/** Coded defects found in one piece of review text. Unmapped text gives an empty list: no code is forced. */
export function mapReviewText(text, { part = undefined, severity = undefined } = {}) {
  const t = String(text || ''), p = part === undefined ? partOf(t) : part, out = [], hit = new Set();
  for (const c of clauses(t.replace(/^\s*[\w][\w ,()'-]{0,40}?\s*:\s/, ''))) {
    if (POSITIVE.test(c) && !PROBLEM.test(c)) continue;
    for (const [code, re] of RULES) if (re.test(c) && !NOT[code]?.test(c)) hit.add(code);
  }
  for (const [code, , confidence] of RULES) if (hit.has(code)) out.push({ code, part: p, severity: severity || CODES.get(code).severity, evidence: t.slice(0, 300), suggestion: null, scope: {}, confidence, fixedLater: null, check: `mapper_v${MAPPER_VERSION}`, measured: null, limit: null, source: 'review_text' });
  return out;
}

/**
 * Coded defects for a whole review, one per code and part. Only text that is a problem by construction is read: the
 * fixes, the holding-back items, and follow-ups not marked fixed (plus their diagnoses). Never the summary or the
 * part grades and their reasons, which also carry praise.
 */
export function mapReview(r = {}) {
  const open = (r.followup || []).filter((f) => f.status !== 'fixed');
  const all = [
    ...(r.holdingBack || r.holding_back || []).flatMap((h) => mapReviewText(h.what, { part: null, severity: (h.points || 0) >= 8 ? 'major' : 'minor' })),
    ...(r.fixes || []).flatMap((f) => mapReviewText(f)),
    ...open.flatMap((f) => mapReviewText(f.what, { part: null })),
    ...open.filter((f) => DIAGNOSIS_CODE[f.diagnosis]).map((f) => ({ code: DIAGNOSIS_CODE[f.diagnosis], part: null, severity: CODES.get(DIAGNOSIS_CODE[f.diagnosis]).severity, evidence: String(f.discrepancy || f.what).slice(0, 300), suggestion: null, scope: {}, confidence: 0.7, fixedLater: null, check: `mapper_v${MAPPER_VERSION}`, measured: null, limit: null, source: 'review_text' })),
  ];
  const seen = new Set();
  return all.filter((d) => { const k = d.code + '|' + (d.part || ''); if (seen.has(k)) return false; seen.add(k); return true; });
}

/** The defects of a stored evidence event: its own `defects` when it has them, else mapped now from its stored review text. */
export function defectsOf(e) {
  if (Array.isArray(e?.defects)) return e.defects;
  if (!e || !['review', 'judge', 'blocker'].includes(e.type)) return [];
  return mapReview({ holdingBack: e.holdingBack, fixes: e.fixes, followup: e.followup });
}

// ------------------------------------------------------------------ counting
const KEYS = { code: (d) => d.code, style: (d, e) => e.stylePreset || '(unknown)', model: (d, e) => e.builderModel || '(no builder)', critic: (d, e) => e.criticModel || '(unknown)', asset: (d, e) => e.assetId, family: (d, e) => e.family || '(unknown)', source: (d) => d.source, kind: (d) => CODES.get(d.code)?.kind || '?' };

const pick = (o) => (o ? { builderModel: o.builderModel, criticModel: o.criticModel, stylePreset: o.stylePreset ?? null } : {});
/**
 * A review recorded without its models (the backfilled critic files) takes them from the job that wrote it: the same
 * asset's outcome event that ended at, or up to an hour after, the review.
 */
function jobFinder(events) {
  const ends = new Map();
  for (const e of events) if (e.type === 'outcome' && (e.builderModel || e.criticModel)) (ends.get(e.assetId) || ends.set(e.assetId, []).get(e.assetId)).push(e);
  return (e) => { const t = Date.parse(e.time); return (ends.get(e.assetId) || []).filter((o) => { const d = Date.parse(o.time) - t; return d >= -1000 && d <= 3600e3; }).sort((a, b) => Date.parse(a.time) - Date.parse(b.time))[0] || null; };
}

/** Groups of defects over evidence events: [{ key: {code, ...}, instances, assets }], most instances first. */
export function countDefects(events, { by = ['code'], since = null } = {}) {
  for (const b of by) if (!KEYS[b]) throw new Error(`--by takes ${Object.keys(KEYS).join(', ')}`);
  const t0 = since ? Date.parse(since) : null, groups = new Map(), jobOf = jobFinder(events);
  // A backfilled blocker row repeats a diagnosis that a stored review's follow-up already has: count it once.
  const seen = new Set(events.filter((e) => e.type === 'review' || e.type === 'judge').flatMap((e) => (e.followup || []).filter((f) => f.diagnosis).map((f) => `${e.assetId}|${f.what}|${f.diagnosis}`)));
  if (since && Number.isNaN(t0)) throw new Error(`--since needs a date, not "${since}"`);
  for (const e of events) {
    if (t0 !== null && Date.parse(e.time) < t0) continue;
    if (e.type === 'blocker' && (e.followup || []).every((f) => seen.has(`${e.assetId}|${f.what}|${f.diagnosis}`))) continue;
    const ctx = e.builderModel || e.criticModel ? e : { ...e, ...pick(jobOf(e)) };
    for (const d of defectsOf(e)) {
      const key = Object.fromEntries(by.map((b) => [b, KEYS[b](d, ctx)])), k = JSON.stringify(key);
      const g = groups.get(k) || groups.set(k, { key, instances: 0, assets: new Set(), weighted: 0, fromText: 0 }).get(k);
      g.instances++; g.assets.add(e.assetId); g.weighted += d.confidence ?? 1; if (d.source === 'review_text') g.fromText++;
    }
  }
  return [...groups.values()].map((g) => ({ key: g.key, instances: g.instances, assets: g.assets.size, weighted: +g.weighted.toFixed(2), fromText: g.fromText })).sort((a, b) => b.instances - a.instances || b.assets - a.assets);
}

/** `kiln defects count [--by=code,style,model,asset] [--since=<date>] [--top=N]` over jobs/reviews.jsonl (read only). */
export async function cli(args, flags) {
  const [sub] = args;
  if (sub !== 'count') throw new Error('kiln defects count [--by=code,style,model,critic,asset,family,source,kind] [--since=<date>] [--top=N]');
  const { readReviews } = await import('./evidence.js');
  const by = String(flags.by && flags.by !== true ? flags.by : 'code').split(',').map((s) => s.trim()).filter(Boolean);
  const rows = countDefects(readReviews(), { by, since: flags.since && flags.since !== true ? flags.since : null });
  const top = flags.top ? +flags.top : rows.length;
  if (!rows.length) { console.log('No defects in the evidence store.'); return; }
  const w = by.map((b) => Math.max(b.length, ...rows.slice(0, top).map((r) => String(r.key[b]).length)));
  console.log([...by.map((b, i) => b.padEnd(w[i])), 'instances', 'assets', 'weighted', 'from text'].join('  '));
  for (const r of rows.slice(0, top)) console.log([...by.map((b, i) => String(r.key[b]).padEnd(w[i])), String(r.instances).padStart(9), String(r.assets).padStart(6), r.weighted.toFixed(1).padStart(8), String(r.fromText).padStart(9)].join('  '));
  console.log(`${rows.length} group${rows.length === 1 ? '' : 's'}. instances: every coded defect; assets: distinct assets; weighted: instances times their confidence;`);
  console.log(`from text: instances mapped from the reviewer's words (mapper v${MAPPER_VERSION}, confidence 0.4 to 0.7), the rest measured by checks. Taxonomy v${TAXONOMY.version}.`);
}
