// The governed learning loop (src/lessons.js, server/lesson-prompt.js). Every test works on a temp copy of lessons/;
// the real store is only read (for the v1 proof).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { declaration } from './prompt-freeze-lib.js';
import { readLessons, appendLesson, lessonHistory, readSet, writeSet, listSets, setName, inScope, scopesOverlap, changeState, effectiveStatus, selectLessons, renderSet,
  mine, writeCandidates, evaluate, lessonsReport, MAX_PICKS, MAX_TOKENS, tokens, BOLD_STYLES, THRESHOLDS, latestSet, frozenV1, directionOf, MIN_PAIRS } from '../src/lessons.js';
import { builderLessons, lessonsUsed, beginLessons, endLessons } from '../server/lesson-prompt.js';
import { lessonsPanelData } from '../server/lessons-api.js';
import { recordEvidence } from '../server/evidence-hook.js';
import { logExtras } from '../server/job-log.js';
import { readReviews, blankEvent, SCHEMA } from '../src/evidence.js';
import { mapReviewText } from '../src/defects.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kiln-lessons-'));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));
let n = 0;
/** A copy of the real lessons folder (store and sets), to change freely. */
const copy = () => { const d = path.join(tmp, 'l' + n++); fs.mkdirSync(path.join(d, 'sets'), { recursive: true }); fs.copyFileSync(path.join(ROOT, 'lessons', 'lessons.jsonl'), path.join(d, 'lessons.jsonl')); for (const f of fs.readdirSync(path.join(ROOT, 'lessons', 'sets'))) fs.copyFileSync(path.join(ROOT, 'lessons', 'sets', f), path.join(d, 'sets', f)); return d; };
const NOW = new Date('2026-12-10T12:00:00Z');
const lesson = (o) => ({ id: 'x' + n++, rule: 'r', wording: '- A rule.', codes: ['silhouette_wrong'], direction: null, scope: { level: 'global' }, severity: 'major', evidenceCount: 3, distinctAssets: 3, distinctJobs: 3, impact: 6,
  examples: [], counterexamples: [], check: null, expectedBenefit: 'b', risks: 'r', sourceEvents: [], created: '2026-12-10', kilnVersion: null, status: 'candidate', reviewBy: null, audit: [], measuredEffect: null, ...o });
// The original reviewLessons (frozen at 9d3623e, test/fixtures/lessons/reviewLessons-9d3623e.txt), evaluated with today's REVIEW_LESSONS and BOLD (also frozen).
const SRC = fs.readFileSync(path.join(ROOT, 'server', 'agent.js'), 'utf8');
const original = new Function('styleOf', `${declaration(SRC, 'BOLD')}\n${declaration(SRC, 'REVIEW_LESSONS')}\n${fs.readFileSync(path.join(ROOT, 'test', 'fixtures', 'lessons', 'reviewLessons-9d3623e.txt'), 'utf8')}\nreturn reviewLessons;`);
const STYLES = ['low-poly', 'toon', 'voxel', 'racer-royale', null];

test('set v1 is REVIEW_LESSONS: same wording and order, and the builder\'s text is byte-identical for every style', () => {
  const set = readSet('v1'), store = readLessons();
  const lines = declaration(SRC, 'REVIEW_LESSONS').split('\n');
  assert.deepEqual(set.lessons.filter((id) => store.get(id).position === 'body').map((id) => store.get(id).wording), lines.slice(2, -1), 'same lines, same order');
  assert.deepEqual(set.aliases, ['static-2026-12-04']); assert.equal(setName('static-2026-12-04'), 'v1');
  for (const style of STYLES) {
    const want = original(() => ({ preset: style }))('a');
    assert.equal(builderLessons('a', { style, config: {}, now: NOW }), want, `style ${style}`);
    assert.equal(selectLessons({ style }, { config: { lessons: { set: 'v1' } }, now: NOW }).text, want, `set v1 named in the config, style ${style}`);
  }
  assert.deepEqual(lessonsUsed('asset:a').lessonSet, 'v1', 'a prompt written outside a job is kept under asset:<id>');
});

test('with no lessons beyond v1 selected, prompts stay byte-identical: probation lessons are added only with lessons.probation: true, capped', () => {
  const dir = copy(), want = original(() => ({ preset: 'toon' }))('a');
  for (let i = 0; i < 30; i++) appendLesson(lesson({ id: `p-${i}`, status: 'probation', wording: `- Probation rule ${i}: ${'x'.repeat(60)}` }), { dir });
  appendLesson(lesson({ id: 'p-other-style', status: 'probation', wording: '- Only for voxel.', scope: { level: 'style', style: { in: ['voxel'] } } }), { dir });
  assert.equal(selectLessons({ style: 'toon' }, { dir, config: {}, now: NOW }).text, want, 'default: identical');
  assert.equal(selectLessons({ style: 'toon' }, { dir, config: { lessons: { probation: false } }, now: NOW }).text, want);
  const on = selectLessons({ style: 'toon' }, { dir, config: { lessons: { probation: true } }, now: NOW });
  assert.ok(on.text.startsWith(want + '\n- Probation rule'), 'the stable set text first, unchanged; picks after it');
  assert.ok(on.picks.length > 0 && on.picks.length <= MAX_PICKS && tokens(on.text.slice(want.length)) <= MAX_TOKENS, `capped: ${on.picks.length} picks, ${tokens(on.text.slice(want.length))} tokens`);
  assert.ok(!on.picks.includes('p-other-style'), 'out of scope is not picked');
  assert.deepEqual(on.ids.slice(-on.picks.length), on.picks);
});

test('lifecycle: only allowed moves, by a named person; a global lesson needs the owner; every change appends to the store and the audit trail', () => {
  const dir = copy();
  appendLesson(lesson({ id: 'g1' }), { dir }); appendLesson(lesson({ id: 's1', scope: { level: 'style', style: { in: ['toon'] } } }), { dir });
  const lines0 = fs.readFileSync(path.join(dir, 'lessons.jsonl'), 'utf8');
  assert.throws(() => changeState('g1', 'active', { dir, now: NOW }), /--by/);
  assert.throws(() => changeState('g1', 'active', { by: 'builder-bot', dir, now: NOW }), /global: only owner/);
  assert.throws(() => changeState('g1', 'retired', { by: 'owner', dir, now: NOW }), /cannot become retired/);
  const a = changeState('g1', 'active', { by: 'owner', reason: 'evidence on 5 assets', dir, now: NOW });
  assert.deepEqual([a.status, a.audit.at(-1).by, a.audit.at(-1).from, a.audit.at(-1).reason, a.reviewBy], ['active', 'owner', 'candidate', 'evidence on 5 assets', '2027-06-10']);
  assert.equal(changeState('s1', 'active', { by: 'sam', dir, now: NOW }).status, 'active', 'a style lesson may be approved by a named person');
  assert.throws(() => changeState('g1', 'retired', { by: 'sam', dir, now: NOW }), /global: only owner may take it out of use/, 'removing a global lesson needs the owner too');
  assert.equal(changeState('g1', 'retired', { by: 'owner', reason: 'made thin parts worse', dir, now: NOW }).status, 'retired');
  const text = fs.readFileSync(path.join(dir, 'lessons.jsonl'), 'utf8');
  assert.ok(text.startsWith(lines0), 'append-only: every earlier line is still there, unchanged');
  assert.deepEqual(lessonHistory('g1', { dir }).map((l) => l.status), ['candidate', 'active', 'retired']);
  // the owner may name others later
  appendLesson(lesson({ id: 'g2' }), { dir });
  assert.equal(changeState('g2', 'active', { by: 'sam', dir, now: NOW, config: { lessons: { approvers: ['owner', 'sam'] } } }).status, 'active');
});

test('contradictions: opposite directions on the same code in overlapping scopes are refused until one is narrowed or retired', () => {
  const dir = copy();
  // v1's own Thickness lesson says "more" for the bold styles: a "thinner" lesson for toon contradicts it
  appendLesson(lesson({ id: 'thinner-toon', codes: ['thin_part'], direction: 'less', scope: { level: 'style', style: { in: ['toon'] } } }), { dir });
  assert.throws(() => changeState('thinner-toon', 'active', { by: 'owner', dir, now: NOW }), /contradicts active v1-thickness \(more on thin_part\)/);
  appendLesson(lesson({ id: 'thicker', codes: ['thin_part'], status: 'active', direction: 'more', scope: { level: 'style', style: { in: ['realistic', 'painted'] } }, reviewBy: '2027-06-10' }), { dir });
  appendLesson(lesson({ id: 'thinner', codes: ['thin_part'], direction: 'less', scope: { level: 'style', style: { in: ['realistic'] } } }), { dir });
  assert.throws(() => changeState('thinner', 'active', { by: 'owner', dir, now: NOW }), /thinner contradicts active thicker \(more on thin_part\)/);
  appendLesson(lesson({ id: 'thinner-sketch', codes: ['thin_part'], direction: 'less', scope: { level: 'style', style: { in: ['sketch'] } } }), { dir });
  assert.equal(changeState('thinner-sketch', 'active', { by: 'owner', dir, now: NOW }).status, 'active', 'a narrower, non-overlapping scope is allowed');
  appendLesson(lesson({ id: 'same-way', codes: ['thin_part'], direction: 'more', scope: { level: 'style', style: { in: ['painted'] } } }), { dir });
  assert.equal(changeState('same-way', 'active', { by: 'owner', dir, now: NOW }).status, 'active', 'the same direction is no contradiction');
  changeState('thicker', 'retired', { by: 'owner', reason: 'superseded', dir, now: NOW });
  assert.equal(changeState('thinner', 'active', { by: 'owner', dir, now: NOW }).status, 'active', 'allowed once the other is retired');
  assert.equal(scopesOverlap({ level: 'family', family: 'sword' }, { level: 'family', family: 'tree' }), false);
  assert.equal(scopesOverlap({ level: 'global' }, { level: 'style', style: { in: ['toon'] } }), true);
  assert.equal(scopesOverlap({ level: 'style', style: { in: ['toon'] } }, { level: 'style', style: { notIn: BOLD_STYLES } }), false);
  assert.equal(inScope({ level: 'style', style: { notIn: BOLD_STYLES } }, { style: null }), true);
});

test('a lesson due or past its reviewBy date stays in use and is reported; only lessons.expire: "probation" drops it; approving again renews it', () => {
  const dir = copy(), toon = original(() => ({ preset: 'toon' }))('a');
  const store = readLessons({ dir }), c = store.get('v1-contact');
  appendLesson({ ...c, reviewBy: '2026-12-01' }, { dir }); appendLesson({ ...store.get('v1-trim'), reviewBy: '2026-12-31' }, { dir });
  // default: a date never changes the prompt on its own
  assert.equal(effectiveStatus({ ...c, reviewBy: '2026-12-01' }, NOW), 'active');
  const d = selectLessons({ style: 'toon' }, { dir, config: {}, now: NOW });
  assert.equal(d.text, toon, 'still byte-identical'); assert.deepEqual(d.expired, []);
  assert.deepEqual(d.due, [{ id: 'v1-contact', reviewBy: '2026-12-01', overdue: true }, { id: 'v1-trim', reviewBy: '2026-12-31', overdue: false }], 'overdue, and due within 30 days');
  beginLessons('due_asset', 'jdue'); builderLessons('due_asset', { style: 'toon', dir, now: NOW });
  assert.deepEqual(logExtras({ id: 'due_asset', jobId: 'jdue', runs: [], cost: 0 }, 'abc').lessonsDue.map((x) => x.id), ['v1-contact', 'v1-trim'], 'the job log line says so'); endLessons('jdue');
  assert.deepEqual(lessonsReport({ dir, now: NOW }).due.map((x) => x.id), ['v1-contact', 'v1-trim'], 'and the report (and the app panel)');
  // the owner's choice: lessons.expire: "probation"
  const p = selectLessons({ style: 'toon' }, { dir, config: { lessons: { expire: 'probation' } }, now: NOW });
  assert.deepEqual(p.expired, ['v1-contact']); assert.ok(!p.text.includes('- Contact:') && !p.ids.includes('v1-contact'));
  // approving again renews the date
  assert.equal(changeState('v1-contact', 'active', { by: 'owner', reason: 'still right', dir, now: NOW }).reviewBy, '2027-06-10');
  assert.deepEqual(selectLessons({ style: 'toon' }, { dir, config: { lessons: { expire: 'probation' } }, now: NOW }).due.map((x) => x.id), ['v1-trim']);
  endLessons('x');
});

test('rollback is exact: retiring a lesson writes a new set without it; selecting the older set gives its own text back byte for byte', () => {
  const dir = copy(), toon = original(() => ({ preset: 'toon' }))('a');
  changeState('v1-thickness', 'retired', { by: 'owner', reason: 'harmful', dir, now: NOW });
  assert.equal(latestSet({ dir }), 'v2', 'retiring wrote set v2');
  assert.deepEqual(readSet('v2', { dir }).lessons.includes('v1-thickness'), false);
  const latest = selectLessons({ style: 'toon' }, { dir, config: {}, now: NOW });
  assert.equal(latest.set, 'v2'); assert.ok(!latest.text.includes('- Thickness:'), 'the default (latest) set lacks it');
  assert.equal(selectLessons({ style: 'toon' }, { dir, config: { lessons: { set: 'v1' } }, now: NOW }).text, toon, 'v1 renders its pinned text, retired lesson included');
  // approving a new lesson with wording writes the next set; the older ones keep their text
  appendLesson(lesson({ id: 'new-rule', wording: '- New rule.', scope: { level: 'style', style: { in: ['toon'] } } }), { dir });
  assert.equal(changeState('new-rule', 'active', { by: 'sam', dir, now: NOW }).set, 'v3');
  assert.ok(selectLessons({ style: 'toon' }, { dir, config: {}, now: NOW }).text.includes('- New rule.'));
  assert.ok(!selectLessons({ style: 'toon' }, { dir, config: { lessons: { set: 'v2' } }, now: NOW }).text.includes('- New rule.'));
  assert.throws(() => writeSet({ ...readSet('v1', { dir }), version: 'v2' }, { dir }), /never rewritten/);
  assert.deepEqual(listSets({ dir }), ['v1', 'v2', 'v3']);
  beginLessons('bench_asset', 'jb', 'v1'); assert.equal(builderLessons('bench_asset', { style: 'toon', dir, now: NOW }), toon);
  assert.equal(lessonsUsed('jb').lessonSet, 'v1', 'a bench job runs with the set it was given'); endLessons('jb');
});

/** Evidence fixtures: reviews whose fix text maps to codes, on chosen assets and styles. */
const rev = (asset, fixes, o = {}) => ({ ...blankEvent(), schema: SCHEMA, eventId: 'ev' + n++, type: 'review', time: '2026-12-05T10:00:00Z', backfilled: false, assetId: asset, jobId: 'j' + n, fixes, defects: null, ...o });
test('mining: thresholds by distinct assets, a check proposed for measurable codes, process codes left out, taste never global, declines counted against', () => {
  const thin = 'blade: too thin, thicken it', events = [
    rev('a1', [thin], { stylePreset: 'toon' }), rev('a2', [thin], { stylePreset: 'toon' }), rev('a3', [thin], { stylePreset: 'toon' }), rev('a3', [thin], { stylePreset: 'toon' }),
    rev('b1', ['roof: the silhouette is a flat cap'], { stylePreset: 'voxel' }), rev('b2', ['roof: silhouette too low'], { stylePreset: 'voxel' }),
    { ...rev('c1', []), defects: [{ code: 'export_invalid', part: null, severity: 'blocker', evidence: 'contract /asset missing', confidence: 1, source: 'check', check: 'contract', measured: null, limit: null, suggestion: null, scope: {}, fixedLater: null }] },
    { ...rev('d1', []), defects: [{ code: 'brief_wrong', part: null, severity: 'major', evidence: 'brief asked for a wedge', confidence: 1, source: 'check', check: null, measured: null, limit: null, suggestion: null, scope: {}, fixedLater: null }] },
  ];
  const { candidates, skipped } = mine(events, { now: NOW });
  const byKey = Object.fromEntries(candidates.map((c) => [c.codes[0] + '|' + c.scope.level + (c.scope.style ? ':' + c.scope.style.in : ''), c]));
  assert.ok(byKey['thin_part|style:toon'], 'three distinct toon assets: a style candidate');
  assert.equal(byKey['thin_part|style:toon'].distinctAssets, 3); assert.equal(byKey['thin_part|style:toon'].evidenceCount, 4);
  assert.equal(byKey['thin_part|style:toon'].check, 'thickness'); assert.equal(byKey['thin_part|style:toon'].wording, null, 'a measurable code: a check, not prompt text');
  assert.ok(!byKey['thin_part|global'], 'global needs five assets across two families');
  assert.ok(!byKey['silhouette_wrong|style:voxel'] && skipped.some((s) => s.code === 'silhouette_wrong' && /needs 3/.test(s.why)), 'two assets are not enough');
  assert.ok(byKey['export_invalid|global'], 'a deterministic export failure needs one');
  assert.ok(!candidates.some((c) => c.codes.includes('brief_wrong')), 'brief, research and tool gaps are not builder lessons');
  assert.ok(candidates.every((c) => c.status === 'candidate' && c.audit[0].by === 'kiln lessons mine'));
  // declined fixes count against: decline the thin fix on one asset and the toon candidate falls below three
  const r3 = events[2], declined = { ...blankEvent(), schema: SCHEMA, eventId: 'ov', type: 'oversight', time: r3.time, assetId: 'a3', refersTo: r3.eventId, oversight: [{ index: 0, decision: 'declined', textHash: 'x' }] };
  assert.ok(!mine([...events, declined], { now: NOW }).candidates.some((c) => c.codes[0] === 'thin_part' && c.scope.level === 'style'));
  // taste is never global
  const taste = Array.from({ length: 6 }, (_, i) => ({ ...rev('t' + i, [], { family: i % 2 ? 'chair' : 'sword' }), defects: [{ code: 'user_taste_preference', part: null, severity: 'polish', evidence: 'prefers blue', confidence: 1, source: 'review_text', check: null, measured: null, limit: null, suggestion: null, scope: {}, fixedLater: null }] }));
  const m = mine(taste, { now: NOW });
  assert.ok(!m.candidates.some((c) => c.codes[0] === 'user_taste_preference' && c.scope.level === 'global') && m.skipped.some((s) => /taste is never a global lesson/.test(s.why)));
  // global with enough assets across families
  const glob = Array.from({ length: 6 }, (_, i) => rev('g' + i, ['lid: the silhouette is a flat cap'], { family: i % 2 ? 'chest' : 'crate' }));
  assert.ok(mine(glob, { now: NOW }).candidates.some((c) => c.codes[0] === 'silhouette_wrong' && c.scope.level === 'global'));
  // writing is idempotent and never touches lessons past candidate
  const dir = copy(), w1 = writeCandidates(candidates, { dir }), w2 = writeCandidates(candidates, { dir });
  assert.ok(w1.length === candidates.length && w2.length === 0);
  assert.equal(THRESHOLDS.scoped, 3); assert.equal(THRESHOLDS.global, 5);
});

test('evaluate: only cases run with both sets count; not enough pairs says so; the spread is the measured one, with its source', async () => {
  const row = (set, c, score, o = {}) => ({ lessonSet: set, case: c, firstDraftScore: score, revisions: 1, costUsd: 1.2, defects: { thin_part: 1 }, buildValid: true, ...o });
  const spread = { points: 4, source: 'kiln bench spread on jobs/log.jsonl', date: '2026-12-10' };
  const rows = [row('static-2026-12-04', 'c1', 60), row('static-2026-12-04', 'c2', 62), row('static-2026-12-04', 'c3', 58), row('static-2026-12-04', 'only-a', 10),
    row('v2', 'c1', 70, { defects: {} }), row('v2', 'c2', 68, { defects: { z_fighting: 1 } }), row('v2', 'c3', 66), row('v2', 'only-b', 99)];
  const big = evaluate(rows, 'v1', 'v2', { dir: path.join(ROOT, 'lessons'), spread });
  assert.deepEqual([big.a, big.pairs, big.scoreGain, big.beyondSpread, big.newDefects], ['v1', 3, 8, true, ['z_fighting']], 'the unpaired cases (10 and 99) are left out');
  assert.match(big.verdict, /over 3 pairs, beyond the reviewer's spread of 4 \(kiln bench spread on jobs\/log\.jsonl\): its probation lessons may be approved \(by hand\)/);
  const small = evaluate([row('v1', 'a', 60), row('v1', 'b', 60), row('v1', 'c', 60), row('v2', 'a', 63), row('v2', 'b', 62), row('v2', 'c', 63)], 'v1', 'v2', { spread });
  assert.equal(small.beyondSpread, false); assert.match(small.verdict, /keep the lessons on probation/);
  const det = evaluate([row('v1', 'a', 60, { buildValid: false }), row('v1', 'b', 60), row('v1', 'c', 60), row('v2', 'a', 61), row('v2', 'b', 60), row('v2', 'c', 60)], 'v1', 'v2', { spread });
  assert.equal(det.preventsDeterministicFailure, true); assert.match(det.verdict, /prevents a deterministic build failure/);
  const few = evaluate([row('v1', 'a', 50), row('v1', 'b', 50), row('v2', 'a', 90), row('v2', 'b', 90)], 'v1', 'v2', { spread });
  assert.deepEqual([few.pairs, few.beyondSpread], [2, false]); assert.match(few.verdict, new RegExp(`^not enough pairs: 2 cases run with both v1 and v2 \\(at least ${MIN_PAIRS} needed\\)`));
  const { measuredSpread } = await import('../src/lessons.js'), m = await measuredSpread();
  assert.ok(typeof m.points === 'number' && m.points > 0 && /bench spread|no measurement/.test(m.source), JSON.stringify(m));
});

test('jobs record the lesson set and the lesson ids: evidence events and the job log', () => {
  const evDir = path.join(tmp, 'ev' + n++), job = { jobId: 'jl', id: 'lesson_asset', kind: 'create', prompt: 'a crate', models: { builder: 'claude-opus-5-5', critic: 'claude-fable-5-2' }, runs: [], reviews: [], usage: {}, cost: 0, started: Date.now() };
  beginLessons('lesson_asset', 'jl'); builderLessons('lesson_asset', { style: 'racer-royale', config: {}, now: NOW });
  const review = { score: 60, fixes: [], round: 1 }; job.reviews.push(review);
  const e = recordEvidence(job, review, { dir: evDir, outDir: tmp });
  assert.equal(e.lessonSet, 'v1'); assert.deepEqual(e.lessonIds, readSet('v1').lessons.filter((id) => !['v1-thickness', 'v1-readable'].includes(id)), 'racer-royale: the bold-only lessons left out, the tail in');
  assert.deepEqual(readReviews({}, { dir: evDir })[0].lessonIds, e.lessonIds);
  const log = logExtras(job, 'abc1234'); assert.deepEqual([log.lessonSet, log.lessonIds], ['v1', e.lessonIds]);
  assert.equal(recordEvidence({ ...job, models: { builder: 'local:x|y' } }, { ...review }, { dir: evDir, outDir: tmp }).lessonIds, null, 'a local builder got no checklist');
});

test('report and the app panel\'s data: every item of spec B8', () => {
  const dir = copy(); appendLesson(lesson({ id: 'cand-1' }), { dir }); appendLesson(lesson({ id: 'gone', status: 'retired', audit: [{ time: '2026-12-09T00:00:00Z', by: 'owner', from: 'active', to: 'retired', reason: 'made it worse' }] }), { dir });
  const events = [rev('a1', ['blade: too thin'], { stylePreset: 'toon', lessonSet: 'v1', lessonIds: ['v1-main-mass'], round: 1 }), { ...rev('a1', []), type: 'outcome', lessonSet: 'v1', score: 70, scores: [60, 70], costUsd: 1.5 }];
  const r = lessonsReport({ events, dir, config: {}, now: NOW });
  assert.equal(r.currentSet, 'v1');
  assert.ok(r.topDefects.length && r.topDefectsByFamily.length, 'frequent defect codes by style and family');
  assert.ok(r.firstDraftTrend.length, 'first-draft defect trend');
  assert.deepEqual(r.candidates.map((x) => x.id), ['cand-1'], 'candidates awaiting approval');
  assert.equal(r.active.length, 13, 'active lessons with scope, evidence and effect'); assert.ok('measuredEffect' in r.active[0] && 'scope' in r.active[0]);
  assert.deepEqual(r.retired.map((x) => [x.id, x.why, x.by]), [['gone', 'made it worse', 'owner']], 'retired and rejected, and why');
  assert.ok(r.jobs.length === 2 && r.jobs.every((j) => j.lessonSet === 'v1' && j.jobId), 'the set each job used');
  assert.deepEqual(r.effectBySet.v1, { jobs: 1, meanFirstScore: 60, meanCostUsd: 1.5 }, 'cost and quality by set');
  const evDir = path.join(tmp, 'ev' + n++); fs.mkdirSync(evDir); fs.writeFileSync(path.join(evDir, 'reviews.jsonl'), events.map((e) => JSON.stringify(e)).join('\n') + '\n');
  const panel = lessonsPanelData({ dir, jobsDir: evDir, config: {} });
  assert.deepEqual(panel.byAsset.a1.lessonIds, ['v1-main-mass']); assert.equal(panel.candidates.length, 1);
});

test('kiln lessons: approve needs --by, --word refuses without --confirm-paid and KILN_LESSONS_PAID=1, an unknown subcommand exits 1', () => {
  const dir = copy(); appendLesson(lesson({ id: 'cli-1', scope: { level: 'style', style: { in: ['toon'] } } }), { dir });
  const kiln = (...a) => spawnSync(process.execPath, [path.join(ROOT, 'bin', 'kiln.js'), 'lessons', ...a, '--dir=' + dir], { encoding: 'utf8', env: { ...process.env, KILN_LESSONS_PAID: '' } });
  assert.equal(kiln('approve', 'cli-1').status, 1);
  const ok = kiln('approve', 'cli-1', '--by=owner', '--reason=on 3 toon assets'); assert.equal(ok.status, 0, ok.stderr); assert.match(ok.stdout, /cli-1 is now active/);
  const word = kiln('mine', '--word'); assert.equal(word.status, 1); assert.match(word.stderr, /--confirm-paid and KILN_LESSONS_PAID=1; nothing was run/);
  assert.equal(kiln('bogus').status, 1);
  const list = kiln('list'); assert.equal(list.status, 0); assert.match(list.stdout, /cli-1\s+active/);
});

test('the v1 lessons are well formed, and only the bold-style ones are scoped', () => {
  const store = readLessons(), set = readSet('v1');
  for (const id of set.lessons) assert.ok(store.get(id)?.status === 'active', id);
  assert.deepEqual(set.lessons.filter((id) => store.get(id).scope.level !== 'global'), ['v1-thickness', 'v1-readable', 'v1-style-tail']);
  assert.equal(renderSet(set, store, { style: 'toon' }, NOW).ids.length, 12); assert.equal(renderSet(set, store, { style: null }, NOW).ids.length, 11);
  assert.ok(mapReviewText('blade: too thin').length);
});

test('a missing or corrupt store never empties the checklist or fails a job: the frozen v1 text, and a loud warning', () => {
  const want = (st) => original(() => ({ preset: st }))('a');
  for (const st of STYLES) assert.equal(frozenV1(st), want(st), `the frozen copy is v1, style ${st}`);
  // a truncated last line: skipped and reported, the rest still works
  const d1 = copy(); fs.appendFileSync(path.join(d1, 'lessons.jsonl'), '{"id":"half-writ');
  const t = selectLessons({ style: 'toon' }, { dir: d1, config: {}, now: NOW });
  assert.equal(t.text, want('toon')); assert.match(t.warning, /line 14 skipped/);
  // no lessons.jsonl: the set's pinned text still renders, with a warning
  const d2 = copy(); fs.rmSync(path.join(d2, 'lessons.jsonl'));
  const m = selectLessons({ style: null }, { dir: d2, config: {}, now: NOW });
  assert.equal(m.text, want(null)); assert.match(m.warning, /no lesson store/);
  // no set file: the frozen v1 text
  const d3 = copy(); fs.rmSync(path.join(d3, 'sets', 'v1.json'));
  const f = selectLessons({ style: 'voxel' }, { dir: d3, config: {}, now: NOW });
  assert.equal(f.text, want('voxel')); assert.equal(f.set, 'v1-frozen'); assert.match(f.warning, /LESSON STORE PROBLEM/);
  // a set file that does not parse: the same, through the builder, into the job log
  const d4 = copy(); fs.writeFileSync(path.join(d4, 'sets', 'v1.json'), '{ not json');
  beginLessons('broken', 'jbroken'); const err = console.error; let said = ''; console.error = (x) => { said += x; };
  try { assert.equal(builderLessons('broken', { style: 'toon', dir: d4, now: NOW }), want('toon')); } finally { console.error = err; }
  assert.match(said, /LESSON STORE PROBLEM/); assert.match(logExtras({ id: 'broken', jobId: 'jbroken', runs: [], cost: 0 }, 'abc').lessonsWarning, /LESSON STORE PROBLEM/); endLessons('jbroken');
});

test('a job may ask only for a lesson set that exists', () => {
  assert.throws(() => beginLessons('a', 'j1', '../taxonomy'), /unknown lesson set/);
  assert.throws(() => beginLessons('a', 'j1', 'v99'), /unknown lesson set/);
  beginLessons('a', 'j1', 'static-2026-12-04'); beginLessons('a', 'j1', 'v1'); endLessons('j1');
});

test('mining: family from the exemplar classifier when events have none, so global lessons can be mined; direction from the reviewers\' words', () => {
  const ids = ['oak_tree_a', 'pine_tree_b', 'short_sword_c', 'battle_axe_d', 'willow_tree_e', 'long_sword_f'];
  const events = ids.map((id) => rev(id, ['crown: the silhouette is a flat cap, too thin, thicken it']));
  const { candidates } = mine(events, { now: NOW });
  const g = candidates.find((c) => c.codes[0] === 'silhouette_wrong' && c.scope.level === 'global');
  assert.ok(g, 'six assets across foliage and weapons: a global candidate');
  assert.ok(candidates.some((c) => c.scope.level === 'family'), 'and family candidates');
  assert.equal(candidates.find((c) => c.codes[0] === 'thin_part')?.direction, 'more');
  assert.equal(directionOf(['make it thinner', 'too thick']), 'less'); assert.equal(directionOf(['looks off']), null);
});

test('a lesson for a directional code needs a direction before it can be approved', () => {
  const dir = copy();
  appendLesson(lesson({ id: 'dir-1', codes: ['thin_part'], direction: null, scope: { level: 'style', style: { in: ['realistic'] } } }), { dir });
  assert.throws(() => changeState('dir-1', 'active', { by: 'sam', dir, now: NOW }), /--direction=more\|less/);
  assert.equal(changeState('dir-1', 'active', { by: 'sam', direction: 'more', dir, now: NOW }).direction, 'more');
});
