/**
 * Benchmark cases (bench/cases/<id>.json): what a request looked like, what the result must contain, and which
 * hand-written asset stands for it in the free tier. See docs/benchmark.md.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const CASES_DIR = path.join(ROOT, 'bench', 'cases');
/** The ten classes of spec A4, exactly. */
export const CLASSES = ['prop', 'weapon_tool', 'vehicle', 'foliage', 'building_kit', 'humanoid', 'creature', 'surface_decal', 'breakable', 'rigged_character'];
export const SCALE_CLASSES = ['prop', 'handheld', 'person', 'vehicle', 'building', 'landmark', 'backdrop'];
export const BONES = ['humanoid22', 'any'];
/** The style presets server/library.js chooseStyle accepts: one per styles/<id>.md. A create job with any other style throws. */
export const stylePresets = () => fs.readdirSync(path.join(ROOT, 'styles')).filter((f) => f.endsWith('.md')).map((f) => f.slice(0, -3)).sort();
const NAME_LISTS = ['parts', 'options', 'joints', 'anchors', 'states'], COUNTS = ['minOptions', 'minJoints', 'minAnchors', 'minStates'];
const REQUIRED = ['id', 'class', 'prompt', 'references', 'style', 'budget', 'scaleClass', 'required', 'handExpect', 'rig', 'hand', 'baseline'];
const OPTIONAL = ['breakable', 'note'];

export const sha256 = (x) => crypto.createHash('sha256').update(x).digest('hex');
export const promptHash = (p) => sha256(String(p).trim());
const strings = (a) => Array.isArray(a) && a.every((x) => typeof x === 'string' && x.trim());

/** Problems with one case (empty list = valid). Surface and decal cases have no budget or scale class. */
export function validateCase(c) {
  const p = [], at = `case "${c?.id ?? '?'}"`;
  if (!c || typeof c !== 'object' || Array.isArray(c)) return [`${at}: not an object`];
  for (const k of REQUIRED) if (!(k in c)) p.push(`${at}: missing field ${k}`);
  for (const k of Object.keys(c)) if (!REQUIRED.includes(k) && !OPTIONAL.includes(k)) p.push(`${at}: unknown field ${k}`);
  if ('id' in c && !(typeof c.id === 'string' && /^[a-z0-9_]+$/.test(c.id))) p.push(`${at}: id must be lower-case words with underscores`);
  if ('class' in c && !CLASSES.includes(c.class)) p.push(`${at}: class must be one of ${CLASSES.join(', ')}`);
  if ('prompt' in c && !(typeof c.prompt === 'string' && c.prompt.trim().split(/\s+/).length >= 2)) p.push(`${at}: prompt must be a request in words`);
  if ('references' in c && !strings(c.references)) p.push(`${at}: references must be a list of strings`);
  // required: only what the request itself asks for. A name is allowed only if the prompt literally contains it (case-insensitive, "_" is a space); otherwise use a count.
  // handExpect: the hand asset's own names, for the hand tier only.
  const words = (x) => String(x).toLowerCase().replace(/_/g, ' ');
  for (const [key, obj] of [['required', c.required], ['handExpect', c.handExpect]]) {
    if (!(key in c)) continue;
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) { p.push(`${at}: ${key} must be an object`); continue; }
    for (const k of Object.keys(obj)) if (!NAME_LISTS.includes(k) && !(key === 'required' && COUNTS.includes(k))) p.push(`${at}: ${key}.${k} is not a field`);
    for (const k of NAME_LISTS) if (k in obj && !strings(obj[k])) p.push(`${at}: ${key}.${k} must be a list of strings`);
    if (key === 'required') {
      for (const k of COUNTS) if (k in obj && !(Number.isInteger(obj[k]) && obj[k] >= 0)) p.push(`${at}: required.${k} must be a whole number`);
      for (const k of NAME_LISTS) for (const n of Array.isArray(obj[k]) ? obj[k] : []) if (typeof c.prompt === 'string' && !words(c.prompt).includes(words(n))) p.push(`${at}: required.${k} names "${n}", which the prompt does not contain; use a count (minOptions, minJoints, minAnchors, minStates) or put it in the request`);
    }
  }
  if ('style' in c && !stylePresets().includes(c.style)) p.push(`${at}: style must be a style preset in styles/ (${stylePresets().join(', ')}), because a create job refuses any other`);
  const surface = c.class === 'surface_decal';
  if ('budget' in c) { if (surface ? c.budget !== null : !(Number.isInteger(c.budget) && c.budget > 0)) p.push(`${at}: budget must be a positive integer${surface ? ' (null for a surface)' : ''}`); }
  if ('scaleClass' in c) { if (surface ? c.scaleClass !== null : !SCALE_CLASSES.includes(c.scaleClass)) p.push(`${at}: scaleClass must be one of ${SCALE_CLASSES.join(', ')}${surface ? ' (null for a surface)' : ''}`); }
  if ('rig' in c && c.rig !== null) {
    if (!(c.rig && typeof c.rig === 'object' && BONES.includes(c.rig.bones) && strings(c.rig.clips))) p.push(`${at}: rig must be null or { bones: ${BONES.join(' | ')}, clips: [...] }`);
  }
  if (c.class === 'rigged_character' && c.rig === null) p.push(`${at}: a rigged_character case needs a rig requirement`);
  if ('hand' in c && c.hand !== null && !(typeof c.hand === 'string' && /^((surface|decals):)?[A-Za-z0-9_]+$/.test(c.hand))) p.push(`${at}: hand must be an asset id, "surface:<id>", "decals:<id>" or null`);
  if ('baseline' in c && c.baseline !== null) {
    const b = c.baseline;
    if (!(b && typeof b === 'object' && typeof b.source === 'string' && typeof b.assetId === 'string' && Array.isArray(b.scores) && b.scores.every(Number.isFinite))) p.push(`${at}: baseline must be null or { source, assetId, scores, costUsd, seconds }`);
  }
  return p;
}

/** All cases in a folder, sorted by id. Throws on a file that is not JSON. */
export function loadCases(dir = CASES_DIR) {
  return fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort().map((f) => {
    try { return JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); } catch (e) { throw new Error(`${f}: ${e.message}`); }
  });
}

/** Problems with the whole set: each case valid, ids unique and equal to the file name's, every class covered. */
export function validateSet(cases, files = null) {
  const p = [], seen = new Set();
  for (const c of cases) { p.push(...validateCase(c)); if (seen.has(c.id)) p.push(`duplicate case id "${c.id}"`); seen.add(c.id); }
  if (files) for (const [i, f] of files.entries()) if (cases[i] && f !== cases[i].id + '.json') p.push(`file ${f} holds case "${cases[i].id}"`);
  for (const k of CLASSES) if (!cases.some((c) => c.class === k)) p.push(`no case for class ${k}`);
  return p;
}

const norm = (s) => String(s).trim().replace(/\s+/g, ' ');
/**
 * The first create job in the log whose prompt matches. jobs/log.jsonl keeps only the first 120 characters of a prompt,
 * so a match is on those 120 characters (a shorter prompt must match whole).
 */
export function baselineFor(prompt, logRows) {
  const p = norm(prompt).slice(0, 120);
  for (const r of logRows) {
    if (r.kind !== 'create' || !r.prompt) continue;
    if (norm(r.prompt).slice(0, 120) === p) return { source: 'jobs/log.jsonl', matchedOn: 'first 120 characters of the prompt', assetId: r.id, scores: r.scores || [], costUsd: r.costUsd ?? null, seconds: r.seconds ?? null };
  }
  return null;
}
/** The id of the case whose prompt starts like this logged prompt (first 120 characters), else null. */
export function caseForPrompt(prompt, cases) {
  if (!prompt) return null;
  const p = norm(prompt).slice(0, 120);
  return cases.find((c) => norm(c.prompt).slice(0, 120) === p)?.id ?? null;
}
