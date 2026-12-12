// Defect codes (src/defects.js): the taxonomy, defect instances, the quarantine, the review-text mapper, defectsOf on
// stored evidence, counting, and the evidence schema 2 field. Every file written goes to a temp folder.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { TAXONOMY, CODES, validateDefect, normaliseDefect, quarantineFile, mapReviewText, mapReview, defectsOf, countDefects, MAPPER_VERSION } from '../src/defects.js';
import { validateEvent, blankEvent, appendReview, readReviews, SCHEMA } from '../src/evidence.js';
import { recordEvidence } from '../server/evidence-hook.js';
import { logExtras } from '../server/job-log.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FX = path.join(ROOT, 'test', 'fixtures');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kiln-defects-'));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));
let n = 0;
const fresh = () => { const d = path.join(tmp, 'd' + n++); fs.mkdirSync(d); return d; };
const load = (f) => JSON.parse(fs.readFileSync(path.join(FX, f), 'utf8'));

const B2 = ['silhouette_wrong', 'proportion_wrong', 'missing_named_part', 'part_not_readable', 'placeholder_primitive', 'floating_part', 'parts_not_touching', 'z_fighting', 'buried_part', 'thin_part',
  'detail_too_small', 'recess_painted_not_cut', 'trim_not_proud', 'interior_solid', 'hands_feet_placeholder', 'skin_seam_visible', 'colour_value_flat', 'accent_misused', 'material_finish_wrong',
  'options_missing_or_weak', 'joint_missing', 'anchor_missing', 'state_missing_or_wrong', 'budget_exceeded', 'scale_wrong', 'build_error', 'export_invalid', 'rig_joint_wrong', 'skinning_collapse',
  'animation_foot_slide', 'animation_clipping', 'reviewer_unclear', 'brief_wrong', 'research_wrong', 'kiln_feature_gap', 'user_taste_preference'];

test('the taxonomy is the spec B2 list, versioned, with kind, measurable, severity and checks for every code', () => {
  assert.equal(TAXONOMY.version, 1);
  assert.deepEqual(TAXONOMY.codes.map((c) => c.code), B2);
  for (const c of TAXONOMY.codes) {
    assert.ok(['objective', 'style', 'taste', 'process'].includes(c.kind), c.code);
    assert.ok(TAXONOMY.severities.includes(c.severity) && typeof c.measurable === 'boolean' && Array.isArray(c.checks) && c.title, c.code);
    assert.equal(c.measurable, c.checks.length > 0, `${c.code}: measurable exactly when a check emits it`);
  }
});

test('a defect is validated and normalised; an unknown code goes to the quarantine, not into the results', () => {
  const dir = fresh();
  const d = normaliseDefect({ code: 'thin_part', part: 'blade', evidence: 'blade is 3 mm thick, under 8 mm', measured: { thickness_mm: 3 }, limit: { thickness_mm: 8 }, check: 'thickness' }, { dir });
  assert.deepEqual([d.severity, d.confidence, d.fixedLater, d.source, d.suggestion], ['major', 1, null, 'check', null]);
  assert.deepEqual(validateDefect(d), []);
  assert.ok(validateDefect({ ...d, severity: 'huge' }).length && validateDefect({ ...d, confidence: 2 }).length && validateDefect({ ...d, measured: { gap: [1] } }).length);
  assert.equal(normaliseDefect({ code: 'wobbly_wheels', part: 'wheel', evidence: 'the wheels wobble', source: 'review_text' }, { dir }), null);
  const q = fs.readFileSync(quarantineFile(dir), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.deepEqual([q.length, q[0].code, q[0].part, q[0].taxonomy], [1, 'wobbly_wheels', 'wheel', 1]);
  assert.throws(() => normaliseDefect({ code: 'thin_part', evidence: 'x', severity: 'huge' }, { dir }), /severity/);
});

test('the review-text mapper codes real reviewer sentences and leaves unmappable ones uncoded', () => {
  for (const c of load('defects/review-sentences.json').cases) {
    const got = mapReviewText(c.text);
    assert.deepEqual(got.map((d) => d.code).sort(), [...c.codes].sort(), c.text);
    for (const d of got) {
      assert.deepEqual(validateDefect(d), [], c.text);
      assert.equal(d.source, 'review_text'); assert.ok(d.confidence > 0 && d.confidence < 1, 'modest confidence'); assert.equal(d.check, `mapper_v${MAPPER_VERSION}`);
      if (c.part) assert.equal(d.part, c.part);
    }
  }
  const r = mapReview({ holding_back: [{ what: 'Side scoop is a painted hole', points: 10 }], fixes: ['side_scoops: cut a real scoop, it is a painted hole now'], followup: [{ what: 'x', diagnosis: 'kiln_feature', discrepancy: 'no smooth melt between lofts' }] });
  assert.deepEqual(r.map((d) => [d.code, d.part]), [['recess_painted_not_cut', null], ['recess_painted_not_cut', 'side_scoops'], ['kiln_feature_gap', null]]);
});

test('defectsOf: an event keeps its own defects; a backfilled one is mapped from its stored text at read time', () => {
  const back = { ...blankEvent(), schema: 1, type: 'review', assetId: 'w', backfilled: true, holdingBack: [{ what: 'Crown is a smooth mushroom cap', points: 12 }], fixes: ['trunk: It is slender for the brief'], weak: [{ part: 'seat', why: 'Barely visible.' }] };
  delete back.defects;
  assert.deepEqual(defectsOf(back).map((d) => d.code).sort(), ['silhouette_wrong', 'thin_part'], 'fixes and holding-back items only: weak-part reasons are not read');
  assert.deepEqual(defectsOf({ ...back, holdingBack: [], fixes: [], summary: 'The outline is too thin and floats', followup: [{ what: 'Trunk too slender', status: 'fixed' }, { what: 'Crown is a plain flat slab', status: 'partly' }] }).map((d) => d.code), ['placeholder_primitive'], 'never the summary; only follow-ups not fixed');
  assert.deepEqual(defectsOf({ ...back, defects: [] }), []);
  assert.deepEqual(defectsOf({ ...back, type: 'outcome' }), []);
  assert.deepEqual(defectsOf({ ...back, type: 'blocker', holdingBack: null, fixes: null, weak: null, followup: [{ what: 'x', diagnosis: 'unclear_fix', discrepancy: 'two readings' }] }).map((d) => d.code), ['reviewer_unclear']);
});

test('evidence schema 2: events carry defects; schema 1 lines stay valid; a bad defect makes the event refused', () => {
  assert.equal(SCHEMA, 5, 'schema 5 (stage 9) adds agents, 4 firstDraft, 3 lessonIds, 2 defects');
  const old = { ...blankEvent(), schema: 1, eventId: 'e1', type: 'review', time: '2026-12-02T09:16:05.262Z', backfilled: true, assetId: 'w' }; delete old.defects; delete old.lessonIds; delete old.firstDraft; delete old.agents;
  assert.deepEqual(validateEvent(old), [], 'a schema 1 line without defects');
  assert.ok(validateEvent({ ...old, defects: [] }).some((p) => /unknown field "defects"/.test(p)), 'schema 1 has no defects field');
  const ev = { ...old, schema: SCHEMA, lessonIds: null, firstDraft: null, agents: null, defects: mapReviewText('seat: Barely visible through the glass.') };
  assert.deepEqual(validateEvent(ev), []);
  assert.ok(validateEvent({ ...ev, defects: [{ ...ev.defects[0], code: 'nope' }] }).some((p) => /unknown code/.test(p)));
});

test('the hook stores the build report\'s defects and the mapped review text on a review event', () => {
  const dir = fresh(), out = fresh(), job = load('evidence/job.json'), rev = { ...load('evidence/review1.json').review, round: 1 };
  const report = { ...load('evidence/report.json'), defects: [{ code: 'parts_not_touching', part: 'curtain', severity: 'minor', evidence: 'curtain stands 6 mm off crown', suggestion: null, scope: {}, confidence: 1, fixedLater: null, check: 'contact', measured: { gap_mm: 6 }, limit: { gap_mm: 1 }, source: 'check', gate: 'warn' }] };
  fs.writeFileSync(path.join(out, 'fixture_willow.report.json'), JSON.stringify(report).replaceAll('__ROOT__', ROOT));
  job.reviews.push(rev);
  const e = recordEvidence(job, rev, { dir, outDir: out });
  assert.equal(e.schema, SCHEMA); assert.equal(e.refused, null);
  const { gate, ...stored } = report.defects[0];
  assert.deepEqual(e.defects[0], stored, 'the check\'s defect as the report had it, without its gate');
  assert.ok(e.defects.some((d) => d.source === 'review_text' && d.code === 'thin_part'), 'mapped from the review');
  assert.deepEqual(defectsOf(readReviews({}, { dir })[0]), e.defects);
});

test('count: defects by code, model and asset over stored events; models joined from the job for backfilled reviews; --since', () => {
  const ev = (o) => ({ ...blankEvent(), schema: SCHEMA, eventId: 'c' + n++, time: '2026-12-02T10:00:00.000Z', backfilled: false, ...o });
  const events = [
    ev({ type: 'review', assetId: 'a', builderModel: 'opus', stylePreset: 'toon', defects: mapReviewText('blade: too thin, thicken it') }),
    ev({ type: 'review', assetId: 'b', builderModel: 'sonnet', defects: [...mapReviewText('pole: thicken it'), ...mapReviewText('lid: z-fighting with the rim')] }),
    ev({ type: 'review', assetId: 'b', builderModel: 'sonnet', time: '2026-12-05T10:00:00.000Z', defects: mapReviewText('pole: still thin') }),
    { ...ev({ type: 'review', assetId: 'c', backfilled: true, time: '2026-12-01T09:00:00.000Z', fixes: ['rod: thicken it'] }), defects: null },
    ev({ type: 'outcome', assetId: 'c', backfilled: true, time: '2026-12-01T09:00:30.000Z', builderModel: 'opus' }),
  ];
  const byCode = countDefects(events);
  assert.deepEqual(byCode[0], { key: { code: 'thin_part' }, instances: 4, assets: 3, weighted: 1.6, fromText: 4 });
  assert.deepEqual(byCode.find((g) => g.key.code === 'z_fighting'), { key: { code: 'z_fighting' }, instances: 1, assets: 1, weighted: 0.6, fromText: 1 });
  const byModel = countDefects(events, { by: ['code', 'model'] }).filter((g) => g.key.code === 'thin_part');
  assert.deepEqual(byModel.map((g) => [g.key.model, g.instances, g.assets]), [['opus', 2, 2], ['sonnet', 2, 1]], 'the backfilled review takes opus from its job');
  assert.equal(countDefects(events, { since: '2026-12-03' })[0].instances, 1);
  assert.throws(() => countDefects(events, { by: ['colour'] }), /--by/);
  // The command, over a temp store.
  const dir = fresh(); for (const e of events) appendReview(e, { dir });
  const r = spawnSync(process.execPath, [path.join(ROOT, 'bin', 'kiln.js'), 'defects', 'count', '--by=code,asset'], { encoding: 'utf8', env: { ...process.env, KILN_JOBS_DIR: dir } });
  assert.equal(r.status, 0, r.stderr); assert.match(r.stdout, /^code\s+asset\s+instances\s+assets\s+weighted\s+from text$/m); assert.match(r.stdout, /thin_part\s+b\s+2\s+1\s+0\.8\s+2/); assert.match(r.stdout, /from text: instances mapped from the reviewer's words/);
  assert.equal(spawnSync(process.execPath, [path.join(ROOT, 'bin', 'kiln.js'), 'defects', 'list'], { encoding: 'utf8', env: { ...process.env, KILN_JOBS_DIR: dir } }).status, 1);
});

test('count: a backfilled blocker that repeats a stored review\'s follow-up diagnosis counts once', () => {
  const ev = (o) => ({ ...blankEvent(), schema: SCHEMA, eventId: 'b' + n++, time: '2026-12-02T09:24:39.000Z', backfilled: true, assetId: 'w', ...o });
  const fu = { what: 'Crown reads as a mushroom cap', status: 'not_fixed', why: 'one wide cap', diagnosis: 'unclear_fix', discrepancy: 'smaller balls needed' };
  const review = ev({ type: 'review', defects: null, fixes: [], holdingBack: [], followup: [fu] });
  const blocker = ev({ type: 'blocker', defects: null, followup: [{ ...fu, status: null }] });
  const other = ev({ type: 'blocker', defects: null, assetId: 'v', followup: [{ ...fu, status: null }] });
  const g = countDefects([review, blocker, other], { by: ['code', 'asset'] }).filter((x) => x.key.code === 'reviewer_unclear');
  assert.deepEqual(g.map((x) => [x.key.asset, x.instances]).sort(), [['v', 1], ['w', 1]]);
});

test('job log: kilnCommit and cost by stage from the job\'s runs, additive', () => {
  const job = load('evidence/job.json'), r2 = load('evidence/review2.json');
  job.runs.push(r2.builderRun, r2.run, { key: 'repair', who: 'critic', model: 'claude-haiku-5-5', costUsd: 0.01 }); job.cost = 0.2228 + 0.5009 + 0.2451 + 0.2911 + 0.01 + 0.05;
  const ex = logExtras(job, 'abc1234');
  assert.deepEqual({ ...ex, agents: undefined }, { kilnCommit: 'abc1234', stageCost: { brief: 0.2228, model: 0.5009, revise: 0.2451, review: 0.3011, other: 0.05 }, lessonSet: null, lessonIds: null, agents: undefined }, 'no Claude builder ran for this job: no lessons');
  assert.deepEqual(ex.agents.critic, { provider: 'claude-code', model: 'claude-haiku-5-5', version: null }, 'stage 9: provider, model and version per role (the repair run was the last critic run)');
  assert.match(logExtras({ runs: [], cost: 0 }).kilnCommit, /^([0-9a-f]{7,}|unknown)$/);
  const src = fs.readFileSync(path.join(ROOT, 'server', 'agent.js'), 'utf8');
  assert.equal(src.match(/\.\.\.logExtras\(job\) \}\) \+ '\\n'\);/g)?.length, 2, 'both log rows carry the extras, after every existing field');
});
