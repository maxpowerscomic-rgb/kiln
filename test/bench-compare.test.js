// Benchmark comparison and the no-cost paths (bench/compare.js, spread.js, collect.js, rate.js), on fixtures and generated rows:
// compare across two commits and across normal-use results, the spread maths, collect from the evidence store and the log,
// and the blind rating with tiny generated PNGs and scripted answers. Temp folders only.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PNG } from 'pngjs';
import { blankRow, writeResults, readResults } from '../bench/results.js';
import { measures, compareRows, compareFiles, compareText, tallyRatings, applyRatings } from '../bench/compare.js';
import { spread, spreadFromResults, spreadFromLog, readLog, spreadLines } from '../bench/spread.js';
import { collect } from '../bench/collect.js';
import { rate, sideBySide, seeded, readRatings } from '../bench/rate.js';
import { main } from '../bench/cli.js';
import { loadCases, ROOT } from '../bench/cases.js';
import { appendReview, blankEvent, makeEventId, sha256, SCHEMA } from '../src/evidence.js';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kiln-bench-cmp-'));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));
const FIXLOG = path.join(ROOT, 'test', 'fixtures', 'bench', 'log.jsonl');
const row = (o) => ({ ...blankRow(), tier: 'hand', kilnCommit: 'aaa1111', lessonSet: 'static-2026-12-04', ...o });
const near = (a, b, e = 1e-9) => Math.abs(a - b) < e;

test('bench spread maths: range, sample standard deviation, means over cases', () => {
  assert.deepEqual(spread([57, 56, 60]), { n: 3, min: 56, max: 60, range: 4, sd: 2.082 });
  assert.deepEqual(spread([70, 74]), { n: 2, min: 70, max: 74, range: 4, sd: 2.828 });
  assert.deepEqual(spread([65]), { n: 1, min: 65, max: 65, range: 0, sd: null });
  assert.deepEqual(spread([null, NaN, 80, 90]), { n: 2, min: 80, max: 90, range: 10, sd: 7.071 }, 'no score is left out, not counted as zero');
  assert.equal(spread([]).range, null);
  const rv = (o) => row({ tier: 'review', ...o });
  const s = spreadFromResults([rv({ case: 'a', reviewScores: [70, 74] }), rv({ case: 'b', reviewScores: [60, 60, 66] }), rv({ case: 'c', reviewScores: [80] }), rv({ case: 'd', reviewScores: [] })]);
  assert.deepEqual(s.cases.map((c) => [c.name, c.range]), [['a', 4], ['b', 6]]);
  assert.equal(s.meanRange, 5); assert.equal(s.maxRange, 6); assert.ok(near(s.meanSd, +((2.828 + 3.464) / 2).toFixed(2), 0.006));
  // anything that is not review-tier rows made with --repeat is refused, with a message
  assert.throws(() => spreadFromResults([row({ case: 'x', reviewScores: [50, 52] })]), /needs review-tier results made with --repeat.*hand/);
  assert.throws(() => spreadFromResults([rv({ case: 'x', reviewScores: [50] })]), /no case here was reviewed twice/);
  assert.throws(() => spreadFromResults([rv({ case: 'x', reviewScores: [50, 52] }), row({ tier: 'normal-use', case: 'y', reviewScores: [1, 2] })]), /normal-use/);
});

test('bench spread from the log: repeated reviews of one asset, no job between them and within 60 minutes (free, read only, an upper estimate)', () => {
  const before = fs.readFileSync(FIXLOG, 'utf8'), s = spreadFromLog(readLog(FIXLOG));
  const by = Object.fromEntries(s.cases.map((c) => [c.name + ':' + c.scores.join(), c.range]));
  assert.equal(by['wedge:57,56,60'], 4); assert.equal(by['bush:76,76,77'], 1); assert.equal(by['treasure_chest:77,72'], 5); assert.equal(by['willow_tree:57,56'], 1);
  assert.deepEqual(s.cases.filter((c) => c.name === 'sedan').map((c) => c.scores), [[63, 66, 68, 66]], 'the sedan review of the evening before is a day away from the morning ones, and an empty score is skipped');
  assert.ok(!s.cases.some((c) => c.name === 'short_sword_b'), 'a single review between two jobs is not a repeat');
  assert.equal(fs.readFileSync(FIXLOG, 'utf8'), before);
  const t = (m) => `2026-12-02T08:${String(m).padStart(2, '0')}:00.000Z`;
  assert.equal(spreadFromLog([{ id: 'x', kind: 'review', scores: [50], time: t(0) }, { id: 'x', kind: 'edit', scores: [60], time: t(5) }, { id: 'x', kind: 'review', scores: [70], time: t(9) }]).cases.length, 0, 'a job between two reviews splits them');
  const gap = spreadFromLog([{ id: 'x', kind: 'review', scores: [50], time: t(0) }, { id: 'x', kind: 'review', scores: [60], time: t(30) }, { id: 'x', kind: 'review', scores: [58], time: '2026-12-02T09:45:00.000Z' }]);
  assert.deepEqual(gap.cases.map((c) => c.scores), [[50, 60]], 'a review 75 minutes after the last starts a new look');
  assert.match(spreadLines(s, 'Reviewer spread from jobs/log.jsonl').join('\n'), /Edits made outside jobs.*invisible.*upper estimate/);
});

test('bench compare: works across two commits, shows deltas, and counts a missing score as "no score", not zero', () => {
  const A = [row({ case: 'p1', class: 'prop', buildValid: true, firstDraftScore: 60, finalScore: 70, seconds: 100, tokens: 1000, costUsd: 1, defects: { floating_part: 2 }, missing: ['part:x'], kilnCommit: 'aaa1111' }),
    row({ case: 'p2', class: 'prop', buildValid: false, firstDraftScore: null, finalScore: null, seconds: 50, defects: { floating_part: 1, z_fight: 1 }, kilnCommit: 'aaa1111' }),
    row({ case: 'v1', class: 'vehicle', buildValid: true, firstDraftScore: 50, finalScore: 60, kilnCommit: 'aaa1111' })];
  const B = [row({ case: 'p1', class: 'prop', buildValid: true, firstDraftScore: 70, finalScore: 74, seconds: 90, tokens: 900, costUsd: 0.9, defects: {}, missing: [], kilnCommit: 'bbb2222' }),
    row({ case: 'p2', class: 'prop', buildValid: true, firstDraftScore: 66, finalScore: 70, seconds: 50, kilnCommit: 'bbb2222' }),
    row({ case: 'v1', class: 'vehicle', buildValid: true, firstDraftScore: null, finalScore: null, kilnCommit: 'bbb2222' })];
  const c = compareRows(A, B);
  assert.deepEqual([c.A.commits, c.B.commits], [['aaa1111'], ['bbb2222']]);
  const prop = c.byClass.prop;
  assert.deepEqual([prop.A.cases, prop.A.buildValid, prop.B.buildValid], [2, 0.5, 1]);
  assert.equal(prop.A.firstDraft, 60, 'the null first draft of p2 is left out of the mean'); assert.equal(prop.A.firstScored, 1);
  assert.equal(prop.B.firstDraft, 68); assert.equal(prop.delta.firstDraft, 8); assert.equal(prop.delta.final, 2);
  assert.equal(prop.A.defectTotal, 4); assert.equal(prop.B.defectTotal, 0); assert.equal(prop.delta.defectTotal, -4); assert.deepEqual(prop.A.topDefects, ['floating_part:3', 'z_fight:1']);
  assert.equal(prop.A.missing, 1); assert.equal(prop.delta.missing, -1);
  assert.equal(c.byClass.vehicle.B.firstDraft, null); assert.equal(c.byClass.vehicle.delta.firstDraft, null, 'no score on one side: no delta, not a drop to zero');
  assert.equal(c.overall.A.firstDraft, 55); assert.equal(c.overall.B.firstDraft, 68); assert.equal(c.overall.delta.firstDraft, 13);
  const text = compareText(c);
  assert.match(text, /A: 3 rows, commit aaa1111/); assert.match(text, /B: 3 rows, commit bbb2222/);
  assert.match(text, /prop\s+2\/2\s+0\.50\s+1\s+60\s+68\s+\+8\s+70\s+72\s+\+2/); assert.match(text, /vehicle\s+1\/1\s+1\s+1\s+50\s+-\s+-\s+60\s+-\s+-\s/); assert.match(text, /ALL/);
  assert.match(text, /A "-" is no score or not measured, not zero/);
  assert.match(text, /Paired by case id: 3 cases on both sides.*Left out: 0 only in A, 0 only in B/s);
});

test('bench compare: pairs by case, refuses mixed tiers, leaves unmatched rows out of the averages, shows "-" for a side with nothing', async () => {
  const dirA = path.join(tmp, 'A'), dirB = path.join(tmp, 'B');
  const fA = writeResults([row({ case: 'foliage_willow', class: 'foliage', buildValid: true, firstDraftScore: 64, finalScore: 62, kilnCommit: 'aaa1111' }), row({ case: 'prop_only_a', class: 'prop', buildValid: true, defects: { z_fight: 3 } })], { dir: dirA, tier: 'hand', commit: 'aaa1111', date: '2026-12-09' });
  const fixtureJobs = path.join(tmp, 'jobs'); fs.mkdirSync(fixtureJobs);
  const rows = collect({ jobsDir: fixtureJobs, logFile: FIXLOG, resultsDir: path.join(tmp, 'none') });
  writeResults(rows, { dir: dirB, tier: 'normal-use', commit: 'ccc3333', date: '2026-12-10' });
  const c = compareFiles(fA, dirB, { tier: null });
  assert.deepEqual(c.B.tiers, ['normal-use']);
  assert.deepEqual([c.paired.cases, c.paired.onlyA, c.paired.unmatchedRowsA, c.paired.unmatchedRowsB > 0], [1, ['prop_only_a'], 0, true], 'the willow is the one case in both; the rows with no case are counted apart');
  assert.equal(c.overall.B.cases, 1, 'unmatched normal-use rows are not averaged in'); assert.equal(c.overall.B.firstDraft, 64);
  assert.equal(c.byClass.prop.A.cases, 0, 'a class with no paired cases has none on either side');
  assert.deepEqual([c.byClass.prop.A.defectTotal, c.byClass.prop.A.firstDraft, c.byClass.prop.delta.defectTotal], [null, null, null], 'and "-" everywhere, defects too (the z_fight of the unpaired case is not counted)');
  const text = compareText(c); assert.match(text, /Left out: 1 only in A \(prop_only_a\)/); assert.match(text, /Not matched to a case \(not averaged in\): A 0 rows, B \d+ rows/);
  assert.match(text, /prop\s+0\/0\s+-\s+-\s+-\s+-\s+-\s+-\s+-\s+-\s+-\/-/);
  // refuses a side that mixes tiers, unless --tier picks one
  const mixed = [row({ case: 'a', class: 'prop' }), row({ tier: 'review', case: 'b', class: 'prop' })];
  assert.throws(() => compareRows(mixed, [row({ case: 'a', class: 'prop' })]), /A mixes tiers \(hand, review\).*--tier=<name>/);
  assert.equal(compareRows(mixed, [row({ case: 'a', class: 'prop' })], { tier: 'hand' }).paired.cases, 1);
  const out = []; assert.equal(await main(['compare', fA, dirB], {}, { log: (s) => out.push(s) }), 0);
  assert.match(out.join('\n'), /tier normal-use/);
  const json = []; await main(['compare', fA, dirB], { json: true }, { log: (s) => json.push(s) });
  assert.deepEqual(Object.keys(JSON.parse(json.join('\n'))), ['A', 'B', 'paired', 'overall', 'byClass']);
  const both = path.join(tmp, 'both'); fs.mkdirSync(both); fs.copyFileSync(fA, path.join(both, 'a.jsonl')); fs.copyFileSync(path.join(dirB, fs.readdirSync(dirB)[0]), path.join(both, 'b.jsonl'));
  const bad = []; assert.equal(await main(['compare', both, fA], {}, { log: (s) => bad.push(s) }), 1); process.exitCode = 0; assert.match(bad.join(), /mixes tiers/);
  assert.equal(await main(['compare', fA], {}, { log: () => {} }), 1); process.exitCode = 0;
  assert.deepEqual(measures([]).cases, 0); assert.equal(measures([]).defectTotal, null);
});

test('bench compare: reads the owner\'s picks from bench/ratings.jsonl, per side; humanRating stays null without one', () => {
  const A = [row({ case: 'c1', class: 'prop', sheet: 'sheets/a1.png' }), row({ case: 'c2', class: 'prop', sheet: 'sheets/a2.png' })], B = [row({ case: 'c1', class: 'prop', sheet: 'sheets/b1.png' }), row({ case: 'c2', class: 'prop', sheet: 'sheets/b2.png' })];
  const ratings = [{ case: 'c1', pick: 'left', leftSheet: 'sheets/b1.png', rightSheet: 'sheets/a1.png' }, { case: 'c2', pick: 'same', leftSheet: 'sheets/a2.png', rightSheet: 'sheets/b2.png' }, { case: 'c9', pick: 'left', leftSheet: 'x', rightSheet: 'y' }];
  assert.deepEqual(tallyRatings(A, B, ratings), { A: 0, B: 1, same: 1 });
  assert.deepEqual(applyRatings(structuredClone(A), ratings).map((r) => r.humanRating), ['not preferred', 'same']);
  assert.deepEqual(applyRatings(structuredClone(B), ratings).map((r) => r.humanRating), ['preferred', 'same']);
  assert.deepEqual(applyRatings(structuredClone(A), []).map((r) => r.humanRating), [null, null]);
  const c = compareRows(A, B, { ratings }); assert.deepEqual(c.ratings, { A: 0, B: 1, same: 1 });
  assert.match(compareText(c), /Owner's picks \(bench\/ratings\.jsonl\): A preferred 0, B preferred 1, same 1\./);
  assert.equal(compareRows(A, B).ratings, undefined);
});

test('bench collect: evidence and log rows become normal-use results, matched to a case by prompt, first and last score per job', () => {
  const jobs = path.join(tmp, 'jobs2'); fs.mkdirSync(jobs);
  const prompt = 'a cartoony cel-shaded wooden treasure chest with metal bands and a lock';
  const ev = (jobId, round, score, extra = {}) => appendReview({ ...blankEvent(), schema: SCHEMA, eventId: makeEventId(jobId, round), type: 'review', time: `2026-12-05T10:0${round}:00.000Z`, backfilled: false, assetId: 'chest_x', jobId, jobKind: 'create', round, score, promptHash: sha256(prompt), promptSummary: prompt.slice(0, 40) + '…', lessonSet: 'static-2026-12-04', builderModel: 'claude-opus-5-5', criticModel: 'claude-fable-5-2', triangles: 800, budget: 900, buildErrors: [], buildWarnings: ['w'], costUsd: 1.1, seconds: 300, tokens: 5000, ...extra }, { dir: jobs });
  ev('jobA', 1, 55); ev('jobA', 2, 68); ev('jobA', 3, 72, { outcome: 'accepted' });
  appendReview({ ...blankEvent(), schema: SCHEMA, eventId: makeEventId('other'), type: 'review', time: '2026-12-06T10:00:00.000Z', backfilled: false, assetId: 'mystery', jobId: 'jobB', jobKind: 'create', round: 1, score: 40, promptHash: sha256('something else'), promptSummary: 'something else' }, { dir: jobs });
  const all = collect({ jobsDir: jobs, logFile: FIXLOG, resultsDir: path.join(tmp, 'none') }), evRows = all.filter((r) => r.source === 'evidence');
  const a = evRows.find((r) => r.assetId === 'chest_x');
  assert.deepEqual([a.tier, a.case, a.class, a.firstDraftScore, a.finalScore, a.reviews, a.revisions, a.outcome, a.kilnCommit, a.lessonSet], ['normal-use', 'prop_treasure_chest', 'prop', 55, 72, 3, 2, 'accepted', null, 'static-2026-12-04']);
  assert.deepEqual([a.missing, a.lessonSetInferred], [null, false], 'nobody measured the required items; the lesson set is the event\'s own');
  assert.deepEqual([a.builderModel, a.criticModel, a.costUsd, a.seconds, a.tokens, a.triangles, a.budget, a.buildValid, a.warnings], ['claude-opus-5-5', 'claude-fable-5-2', 1.1, 300, 5000, 800, 900, true, 1]);
  const m = evRows.find((r) => r.assetId === 'mystery'); assert.deepEqual([m.case, m.class, m.firstDraftScore, m.costUsd, m.buildValid], [null, null, 40, null, null], 'unknown stays null');
  const logRows = all.filter((r) => r.source === 'log'), willow = logRows.find((r) => r.assetId === 'willow_tree');
  assert.deepEqual([willow.case, willow.firstDraftScore, willow.finalScore, willow.reviews, willow.revisions, willow.costUsd, willow.seconds], ['foliage_willow', 64, 62, 4, 3, 2.3652, 607]);
  assert.equal(logRows.find((r) => r.assetId === 'short_sword_b' && r.reviews === 2)?.case, null, 'an edit job is not matched to a case');
  assert.ok(logRows.every((r) => r.tier === 'normal-use' && !('note' in r)));
  assert.equal(collect({ jobsDir: jobs, resultsDir: path.join(tmp, 'none'), logFile: FIXLOG, since: '2026-12-05' }).filter((r) => r.source === 'log').length, 0, '--since drops the older log rows');
  assert.equal(collect({ jobsDir: jobs, resultsDir: path.join(tmp, 'none'), logFile: FIXLOG, since: '2026-12-06' }).filter((r) => r.source === 'evidence').length, 1);
  assert.throws(() => collect({ jobsDir: jobs, since: 'yesterday' }), /--since needs a date/);
  const written = path.join(tmp, 'collected'); const before = fs.readFileSync(FIXLOG, 'utf8');
  return main(['collect'], { out: written }, { jobsDir: jobs, logFile: FIXLOG, log: () => {} }).then((code) => {
    assert.equal(code, 0); const f = readResults(written); assert.ok(f.length >= all.length - 0); assert.equal(fs.readFileSync(FIXLOG, 'utf8'), before, 'the log is only read');
  });
});

const png = (w, h, rgb) => { const p = new PNG({ width: w, height: h }); for (let i = 0; i < w * h; i++) p.data.set([...rgb, 255], i * 4); return PNG.sync.write(p); };

test('bench rate: blinded side by side, shuffled by a seed, the pick stored with its un-blinding; scripted answers', async () => {
  const sheets = path.join(tmp, 'sheets'); fs.mkdirSync(sheets);
  fs.writeFileSync(path.join(sheets, 'a1.png'), png(8, 4, [255, 0, 0])); fs.writeFileSync(path.join(sheets, 'b1.png'), png(4, 4, [0, 0, 255]));
  fs.writeFileSync(path.join(sheets, 'a2.png'), png(6, 6, [255, 0, 0])); fs.writeFileSync(path.join(sheets, 'b2.png'), png(6, 6, [0, 0, 255]));
  const mk = (name, rows) => writeResults(rows, { dir: path.join(tmp, 'rate-' + name), tier: 'hand', commit: name, date: '2026-12-10' });
  const fa = mk('a', [row({ case: 'c1', sheet: path.join(sheets, 'a1.png') }), row({ case: 'c2', sheet: path.join(sheets, 'a2.png') }), row({ case: 'c3', sheet: null })]);
  const fb = mk('b', [row({ case: 'c1', sheet: path.join(sheets, 'b1.png') }), row({ case: 'c2', sheet: path.join(sheets, 'b2.png') }), row({ case: 'c3', sheet: 'x.png' })]);
  // composing: equal heights, a gap, the left image's colour on the left, and no text or names anywhere (just pixels)
  const both = PNG.sync.read(sideBySide(fs.readFileSync(path.join(sheets, 'a1.png')), fs.readFileSync(path.join(sheets, 'b1.png')), 12, { labelWidth: 0 }));
  assert.equal(both.height, 4); assert.equal(both.width, 8 + 12 + 4); assert.deepEqual(Array.from(both.data.slice(0, 4)), [255, 0, 0, 255]); assert.deepEqual(Array.from(both.data.slice((both.width - 1) * 4, both.width * 4)), [0, 0, 255, 255]);
  const seen = [], out = path.join(tmp, 'ratings.jsonl'), answers = ['x', 'L', 'q'];
  const r = await rate(fa, fb, { out, seed: 3, ask: async (img, id) => { seen.push([id, path.basename(img), PNG.sync.read(fs.readFileSync(img)).width]); return answers.shift(); } });
  assert.equal(r.pairs, 2, 'c3 has no sheet in both sets'); assert.equal(r.ratings.length, 1);
  assert.deepEqual(seen.map((s) => s[1]), ['pair-1.png', 'pair-1.png', 'pair-2.png'], 'an answer that is not l, r, s or q asks again; file names carry no case or run name');
  const rec = JSON.parse(fs.readFileSync(out, 'utf8').trim());
  assert.deepEqual(Object.keys(rec), ['time', 'case', 'left', 'right', 'leftSheet', 'rightSheet', 'pick', 'winner', 'seed']);
  assert.equal(rec.case, 'c1'); assert.equal(rec.pick, 'left'); assert.equal(rec.seed, 3); assert.ok([rec.left, rec.right].sort().join() === 'A,B');
  assert.equal(rec.winner, rec.left, 'a pick of the left image is the set that was on the left');
  // the same seed lays the pairs out the same way; the order changes with the seed
  assert.equal(seeded(3)(), seeded(3)()); const sides = (seed) => [0, 1, 2, 3, 4, 5, 6, 7].map(() => 0).map((_, i) => seeded(seed + i)() < 0.5);
  assert.notDeepEqual(sides(1), sides(2));
  // r and s, both stored with the un-blinding, appended to the file
  const out2 = path.join(tmp, 'ratings2.jsonl'), a2 = ['r', 's'];
  await rate(fa, fb, { out: out2, seed: 11, ask: async () => a2.shift() });
  const [p1, p2] = fs.readFileSync(out2, 'utf8').trim().split('\n').map(JSON.parse);
  assert.equal(p1.pick, 'right'); assert.equal(p1.winner, p1.right); assert.equal(p2.pick, 'same'); assert.equal(p2.winner, 'same');
  const cli = path.join(tmp, 'ratings3.jsonl'); const msgs = [];
  assert.equal(await main(['rate', fa, fb], { out: cli, seed: '5' }, { ask: async () => 's', log: (s) => msgs.push(s) }), 0);
  assert.equal(fs.readFileSync(cli, 'utf8').trim().split('\n').length, 2); assert.match(msgs.at(-1), /2 pairs had a sheet in both sets; 2 rated/);
});

test('bench cases are all valid inputs to collect: every case prompt matches itself', () => {
  for (const c of loadCases()) assert.equal(collect({ jobsDir: path.join(tmp, 'jobs'), logFile: path.join(tmp, 'none.jsonl'), cases: [c] }).length, 0);
});

test('bench collect: uses the evidence store where it adds to the log (side-by-side result, holding-back count, outcome, sheet) and never counts a job twice', () => {
  const jobs = path.join(tmp, 'jobs3'); fs.mkdirSync(jobs);
  const T = (t) => `2026-12-07T${t}:00.000Z`, prompt = 'a weeping willow tree';
  const base = { ...blankEvent(), schema: SCHEMA, backfilled: false, assetId: 'willow_live', jobKind: 'create', promptHash: sha256(prompt), promptSummary: prompt, lessonSet: 'static-2026-12-04', version: '1' };
  const add = (e) => appendReview({ ...base, ...e }, { dir: jobs });
  add({ eventId: makeEventId('r1'), type: 'review', time: T('10:00'), jobId: 'live1', round: 1, score: 50, holdingBack: [{ what: 'a', points: 5 }, { what: 'b', points: 5 }, { what: 'c', points: 5 }] });
  add({ eventId: makeEventId('r2'), type: 'review', time: T('10:20'), jobId: 'live1', round: 2, score: 64, holdingBack: [{ what: 'a', points: 5 }], sideBySide: 'revision' });
  add({ eventId: makeEventId('o1'), type: 'outcome', time: T('10:30'), jobId: 'live1', outcome: 'accepted', jobStatus: 'done', seconds: 700, tokens: 9000, costUsd: 2.5 });
  // a backfilled review (no job id) for a log job, and a backfilled outcome that is just the log row again
  add({ eventId: makeEventId('b1'), type: 'review', time: '2026-12-01T09:47:06.980Z', backfilled: true, assetId: 'short_sword_b', jobKind: null, promptHash: null, promptSummary: null, round: null, score: 73, holdingBack: [{ what: 'x', points: 3 }, { what: 'y', points: 4 }], sideBySide: 'draft', version: null });
  add({ eventId: makeEventId('b2'), type: 'outcome', time: '2026-12-01T09:44:33.334Z', backfilled: true, assetId: 'short_sword_b', jobKind: 'create', score: 68, source: 'jobs/log.jsonl' });
  // a saved version with a contact sheet, found through KILN_VERSIONS_ROOT
  const vroot = path.join(tmp, 'vroot'), vdir = path.join(vroot, 'versions', 'willow_live', 'v001'); fs.mkdirSync(vdir, { recursive: true });
  fs.writeFileSync(path.join(vdir, 'meta.json'), JSON.stringify({ n: 1, time: T('10:25'), note: 'x', by: 'kiln' })); fs.writeFileSync(path.join(vdir, 'sheet.png'), 'png');
  process.env.KILN_VERSIONS_ROOT = vroot;
  try {
    const rows = collect({ jobsDir: jobs, logFile: FIXLOG, resultsDir: path.join(tmp, 'none') }), live = rows.filter((r) => r.assetId === 'willow_live');
    assert.equal(live.length, 1, 'one job, one row');
    assert.deepEqual([live[0].source, live[0].jobId, live[0].reviewScores, live[0].firstDraftScore, live[0].finalScore, live[0].sideBySide, live[0].holdingBack, live[0].outcome, live[0].costUsd, live[0].seconds, live[0].case], ['evidence', 'live1', [50, 64], 50, 64, 'revision', 1, 'accepted', 2.5, 700, 'foliage_willow']);
    assert.equal(path.resolve(ROOT, live[0].sheet), path.join(vdir, 'sheet.png'), 'the saved version\'s sheet');
  } finally { delete process.env.KILN_VERSIONS_ROOT; }
  process.env.KILN_VERSIONS_ROOT = path.join(tmp, 'empty-root');           // no saved versions anywhere
  const rows = collect({ jobsDir: jobs, logFile: FIXLOG, resultsDir: path.join(tmp, 'none') });
  delete process.env.KILN_VERSIONS_ROOT;
  const sword = rows.filter((r) => r.assetId === 'short_sword_b' && r.source.startsWith('log'));
  const create = sword.find((r) => r.finalScore === 68);
  assert.deepEqual([create.source, create.sideBySide, create.holdingBack], ['log+evidence', 'draft', 2], 'the backfilled review adds what the log lacks');
  assert.equal(rows.filter((r) => r.assetId === 'short_sword_b' && r.firstDraftScore === 68).length, 1, 'the backfilled outcome is not a second job');
  assert.equal(rows.filter((r) => r.sheet).length, 0, 'no version, no sheet: nothing is guessed');
});

test('bench rate: a missing ratings file is fine, and a pair already rated is not asked again', async () => {
  const none = path.join(tmp, 'no-such', 'ratings.jsonl'); assert.deepEqual(readRatings(none), []);
  const sheets = path.join(tmp, 'sheets2'); fs.mkdirSync(sheets);
  fs.writeFileSync(path.join(sheets, 'a.png'), png(4, 4, [1, 2, 3])); fs.writeFileSync(path.join(sheets, 'b.png'), png(4, 4, [4, 5, 6]));
  const mk = (n, sheet) => writeResults([row({ case: 'k1', sheet })], { dir: path.join(tmp, 'rr-' + n), tier: 'hand', commit: n, date: '2026-12-10' });
  const A = mk('a', path.join(sheets, 'a.png')), B = mk('b', path.join(sheets, 'b.png')), out = path.join(tmp, 'new-dir', 'ratings.jsonl');
  const first = await rate(A, B, { out, seed: 1, ask: async () => 'l' });
  assert.equal(first.ratings.length, 1); assert.equal(readRatings(out).length, 1);
  const again = await rate(A, B, { out, seed: 2, ask: async () => { throw new Error('asked again'); } });
  assert.deepEqual([again.pairs, again.ratings.length], [0, 0]);
});

test('bench collect: final = the judge\'s score; only create and edit jobs; the benchmark\'s own jobs left out; commit and lesson set never invented', () => {
  const jobs = path.join(tmp, 'jobs4'); fs.mkdirSync(jobs);
  const prompt = 'a weeping willow tree', T = (m) => `2026-12-08T10:${String(m).padStart(2, '0')}:00.000Z`;
  const base = { ...blankEvent(), schema: SCHEMA, backfilled: false, assetId: 'willow_j', promptHash: sha256(prompt), promptSummary: prompt };
  const add = (e) => appendReview({ ...base, ...e }, { dir: jobs });
  add({ eventId: makeEventId('j1'), type: 'review', time: T(0), jobId: 'jobJ', jobKind: 'create', round: 1, score: 60, lessonSet: null });
  add({ eventId: makeEventId('j2'), type: 'review', time: T(10), jobId: 'jobJ', jobKind: 'create', round: 2, score: 58, lessonSet: null });
  add({ eventId: makeEventId('j3'), type: 'judge', time: T(11), jobId: 'jobJ', jobKind: 'create', score: 66, sideBySide: 'draft', lessonSet: null });
  add({ eventId: makeEventId('s1'), type: 'review', time: T(20), assetId: 'willow_j', jobId: 'rScore', jobKind: 'review', round: 1, score: 44 });          // "Score it now"
  add({ eventId: makeEventId('b1'), type: 'review', time: T(30), assetId: 'bench_made', jobId: 'jobBench', jobKind: 'create', round: 1, score: 70 });        // started by the benchmark
  const results = path.join(tmp, 'bench-results'); fs.mkdirSync(results);
  fs.writeFileSync(path.join(results, 'g.jsonl'), JSON.stringify({ ...blankRow(), tier: 'generation', case: 'x', assetId: 'bench_made', jobId: 'jobBench' }) + '\n');
  const logFile = path.join(tmp, 'log4.jsonl'), L = (o) => JSON.stringify({ time: '2026-12-05T09:00:00.000Z', status: 'done', seconds: 10, builds: 3, tokens: 5, costUsd: 0.5, scores: [55, 61], prompt: 'a small oak tree', ...o });
  fs.writeFileSync(logFile, [L({ id: 'oak_new', kind: 'create', models: { builder: 'claude-opus-5-5', critic: 'claude-fable-5-2' }, kilnCommit: 'abc1234' }),
    L({ id: 'oak_old', kind: 'create', time: '2026-12-02T09:00:00.000Z', models: { builder: 'claude-opus-5-5' } }), L({ id: 'oak_local', kind: 'create', models: { builder: 'local:qwen' } }),
    L({ id: 'oak_score', kind: 'review' }), L({ id: 'bench_made', kind: 'create', models: { builder: 'claude-opus-5-5' } })].join('\n') + '\n');
  const rows = collect({ jobsDir: jobs, logFile, resultsDir: results }), by = Object.fromEntries(rows.map((r) => [r.assetId, r]));
  assert.deepEqual([by.willow_j.firstDraftScore, by.willow_j.finalScore, by.willow_j.reviewScores, by.willow_j.sideBySide], [60, 66, [60, 58], 'draft'], 'the judge\'s 66 is the final score, as the log would have it');
  assert.ok(!('rScore' in Object.fromEntries(rows.map((r) => [r.jobId, 1]))) && rows.filter((r) => r.assetId === 'willow_j').length === 1, 'a Score-it-now review is not a job');
  assert.ok(!by.bench_made, 'a job the benchmark started is not normal use (neither its evidence nor its log row)');
  assert.ok(!by.oak_score, 'a review row in the log is not a job');
  assert.deepEqual([by.oak_new.kilnCommit, by.oak_new.lessonSet, by.oak_new.lessonSetInferred], ['abc1234', 'static-2026-12-04', true], 'the row\'s own commit; the one documented inference, marked as inferred');
  assert.deepEqual([by.oak_old.kilnCommit, by.oak_old.lessonSet, by.oak_old.lessonSetInferred], [null, null, false], 'before 2026-12-04: no lesson set, and no commit');
  assert.deepEqual([by.oak_local.lessonSet, by.oak_local.lessonSetInferred], [null, false], 'a local model was not given the Claude builder checklist');
  assert.ok(rows.every((r) => r.missing === null && r.kilnCommit !== 'unknown'));
});

test('bench rate: the label column of a sheet (the asset name and stats) is painted over before it is shown', async () => {
  const w = 400, mk = (rgb) => { const p = new PNG({ width: w, height: 20 }); for (let i = 0; i < w * 20; i++) p.data.set([...rgb, 255], i * 4); return PNG.sync.write(p); };
  const both = PNG.sync.read(sideBySide(mk([250, 10, 10]), mk([10, 10, 250])));
  const px = (x, y = 5) => Array.from(both.data.slice((y * both.width + x) * 4, (y * both.width + x) * 4 + 4));
  assert.deepEqual(px(0), [29, 32, 36, 255]); assert.deepEqual(px(169), [29, 32, 36, 255]); assert.deepEqual(px(170), [250, 10, 10, 255], 'the pictures start after the 170 px label column');
  assert.deepEqual(px(w + 12), [29, 32, 36, 255]); assert.deepEqual(px(w + 12 + 170), [10, 10, 250, 255], 'the right-hand sheet too');
  assert.equal(both.width, 2 * w + 12);
});
