// The review evidence store (src/evidence.js) and its hook in the job loop (server/evidence-hook.js, called by
// server/agent.js). Every store lives in a temporary folder; jobs/ and out/ are never written.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { FIELDS, SCHEMA, LESSON_SET, liveSince, appendReview, readReviews, deleteEvidence, exportEvidence, validateEvent, backfill, blankEvent, evidenceFile, sha256 } from '../src/evidence.js';
import { recordEvidence, buildEvent } from '../server/evidence-hook.js';
import { beginLessons, builderLessons, endLessons } from '../server/lesson-prompt.js';
const quiet = (fn) => { const err = console.error; console.error = () => {}; try { return fn(); } finally { console.error = err; } };

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FX = path.join(ROOT, 'test', 'fixtures', 'evidence');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kiln-evidence-'));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));
let n = 0;
const freshDir = () => { const d = path.join(tmp, 'store' + n++); fs.mkdirSync(d, { recursive: true }); return d; };
const load = (f) => JSON.parse(fs.readFileSync(path.join(FX, f), 'utf8'));

/** The recorded job and an out/ folder holding its build report, with the kiln folder's real path put into one warning. */
function recordedJob() {
  const outDir = path.join(tmp, 'out' + n++); fs.mkdirSync(outDir);
  fs.writeFileSync(path.join(outDir, 'fixture_willow.report.json'), fs.readFileSync(path.join(FX, 'report.json'), 'utf8').replaceAll('__ROOT__', ROOT));
  return { job: load('job.json'), outDir };
}
const goodEvent = (over = {}) => ({ ...blankEvent(), schema: SCHEMA, eventId: 'e' + n++, type: 'review', time: '2026-12-02T09:16:05.262Z', backfilled: false, assetId: 'fixture_willow', score: 50, ...over });

test('two recorded reviews of the same asset go through the real hook and both lines are stored', () => {
  const dir = freshDir(), { job, outDir } = recordedJob();
  // As the job loop does: afterReview, push, saveReview (which calls recordEvidence), revise, review again.
  const r1 = load('review1.json'), r2 = load('review2.json');
  beginLessons(job.id, job.jobId); builderLessons(job.id, { style: null, config: {} });   // the job registers and its builder prompt is written (stage 6)
  job.runs.push(r1.run); const rev1 = { ...r1.review, round: 1 }; job.reviews.push(rev1);
  const e1 = recordEvidence(job, rev1, { dir, outDir });
  job.runs.push(r2.builderRun, r2.run); const rev2 = { ...r2.review, round: 2 }; job.reviews.push(rev2);
  const e2 = recordEvidence(job, rev2, { dir, outDir });
  assert.ok(e1 && e2, 'both events recorded');

  const lines = fs.readFileSync(evidenceFile(dir), 'utf8').trim().split('\n');
  assert.equal(lines.length, 2);
  const got = readReviews({ asset: 'fixture_willow' }, { dir });
  assert.deepEqual(got.map((e) => [e.type, e.round, e.score, e.jobId]), [['review', 1, 50, 'fx7k2m9q'], ['review', 2, 62, 'fx7k2m9q']]);
  assert.notEqual(got[0].eventId, got[1].eventId);
  for (const e of got) {
    assert.deepEqual(Object.keys(e).sort(), Object.keys(FIELDS).sort(), 'every field of the schema is present');
    assert.deepEqual(validateEvent(e), []);
    assert.equal(e.lessonSet, 'v1'); assert.equal(e.backfilled, false); assert.equal(e.jobKind, 'create');
    assert.equal(e.promptHash, sha256(job.prompt)); assert.ok(e.promptSummary.length <= 80 && job.prompt.startsWith(e.promptSummary.replace(/…$/, '')));
    assert.equal(e.briefHash, sha256(job.brief)); assert.equal(e.researchHash, sha256(job.research));
    assert.equal(e.builderModel, 'claude-opus-5-5'); assert.equal(e.criticModel, 'claude-fable-5-2'); assert.equal(e.criticEffort, 'medium');
    assert.equal(e.triangles, 8420); assert.equal(e.budget, 9000);
    assert.ok(!JSON.stringify(e).includes(job.prompt) && !JSON.stringify(e).includes(job.brief), 'full prompt and brief are stored as hashes only');
    assert.equal(e.outcome, null, 'unknown fields are null, not invented');
  }
  assert.equal(got[0].builderEffort, 'high'); assert.equal(got[1].builderEffort, 'medium');
  assert.deepEqual(got[0].parts, rev1.parts); assert.equal(got[0].holdingBack.length, 3); assert.equal(got[0].costUsd, 0.385);
  // What afterReview writes to jobs/blockers.jsonl and calibration.jsonl is on the second review's event.
  assert.deepEqual(got[1].calibration, { from: 50, to: 62, promised: 16 + 6 / 2, won: 12 });
  assert.equal(got[1].followup.find((f) => f.status === 'not_fixed').diagnosis, 'unclear_fix');
  // Build messages: paths inside the kiln folder become relative, any other absolute path is blanked.
  assert.ok(got[0].buildWarnings[0].includes('out/fixture_willow.sheet.png') && !got[0].buildWarnings.join().includes(ROOT));
  assert.ok(got[0].buildWarnings[1].includes('<path>') && !got[0].buildWarnings[1].includes('/Users/'));
  // The review objects are not changed (saveReview writes them to out/<id>.critic.json as before).
  assert.deepEqual(Object.keys(rev2).sort(), Object.keys({ ...r2.review, round: 2 }).sort());
});

test('the hook records oversight decisions, the side-by-side winner and the outcome; it never throws', () => {
  const dir = freshDir(), { job, outDir } = recordedJob(), rev = { ...load('review1.json').review, round: 1 };
  job.reviews.push(rev); const ev = recordEvidence(job, rev, { dir, outDir });
  const d = { action: 'revise', fixes: [rev.fixes[0], 'crown: my own instruction'], note: 'keep it green' };
  const ov = recordEvidence(job, rev, { type: 'oversight', decision: d, dir, outDir });
  assert.equal(ov.refersTo, ev.eventId);
  assert.deepEqual(ov.oversight.map((o) => o.decision), ['approved', 'declined', 'declined', 'added']);
  assert.equal(ov.oversightNote, true); assert.ok(!JSON.stringify(ov).includes('keep it green') && !JSON.stringify(ov).includes('my own instruction'));
  const judge = { better: 'A', score: 58, summary: 'The draft is better.', fixes: [], round: 3, final: true }; job.reviews.push(judge); job.keptDraft = true;
  assert.equal(recordEvidence(job, judge, { dir, outDir }).sideBySide, 'draft');
  Object.assign(job, { status: 'done', ended: job.started + 905000, version: '1', cost: 2.04, usage: { input: 52, cacheWrite: 183641, cacheRead: 775016, output: 55446, local: 0 } });
  const out = recordEvidence(job, null, { type: 'outcome', dir, outDir });
  assert.deepEqual([out.type, out.scores, out.sideBySide, out.jobStatus, out.version, out.seconds, out.tokens, out.costUsd], ['outcome', [50, 58], 'draft', 'done', '1', 905, 1014155, 2.04]);
  assert.deepEqual(readReviews({ job: 'fx7k2m9q' }, { dir }).map((e) => e.type), ['review', 'oversight', 'judge', 'outcome']);
  // A store that cannot be written (its folder is a file) loses the event but does not fail the job.
  const blocked = path.join(tmp, 'blocked' + n++); fs.writeFileSync(blocked, 'x');
  const err = console.error; console.error = () => {};
  try {
    assert.equal(recordEvidence(job, rev, { dir: blocked, outDir }), null);
    assert.equal(recordEvidence(null, null, { dir }), null, 'a job object with nothing usable in it does not throw either');
  } finally { console.error = err; }
});

test('server/agent.js calls the hook beside saveReview, after an oversight decision and when a job ends; importing it starts nothing', async () => {
  const src = fs.readFileSync(path.join(ROOT, 'server', 'agent.js'), 'utf8');
  assert.match(src, /import \{ recordEvidence \} from '\.\/evidence-hook\.js';/);
  assert.match(src, /const saveReview = \(job, review, rescored\) => \{ fs\.writeFileSync\(path\.join\(DIR\.out, job\.id \+ '\.critic\.json'\)[^\n]*if \(rescored\) recordEvidence\(job, review\); \};/);
  assert.match(src, /job\.awaiting = null; job\.resolveDecision = null;\n\s*recordEvidence\(job, review, \{ type: 'oversight', decision: d \}\);/);
  assert.match(src, /appendFileSync\(path\.join\(ROOT, 'jobs', 'log\.jsonl'\)[^\n]*\n[^\n]*\n\s*recordEvidence\(job, null, \{ type: 'outcome' \}\);/);
  const agent = await import('../server/agent.js');
  assert.deepEqual(agent.listJobs(), []);
});

test('a malformed event is refused and nothing is written', () => {
  const dir = freshDir();
  const bad = {
    'missing asset id': goodEvent({ assetId: null }),
    'asset id that is a path': goodEvent({ assetId: '../out' }),
    'field left out': (() => { const e = goodEvent(); delete e.score; return e; })(),
    'unknown field': goodEvent({ promptText: 'a short sword' }),
    'score as text': goodEvent({ score: '60' }),
    'wrong type name': goodEvent({ type: 'opinion' }),
    'wrong schema': goodEvent({ schema: 99 }),
    'bad diagnosis': goodEvent({ followup: [{ what: 'x', status: 'not_fixed', diagnosis: 'bad_luck' }] }),
    'absolute path outside the kiln folder': goodEvent({ fixes: ['crown: copy the shape from /Users/someone/Desktop/willow.glb'] }),
    'windows path': goodEvent({ summary: 'see C:\\Users\\someone\\refs\\a.png' }),
    'home path': goodEvent({ buildWarnings: ['read ~/secrets/notes.txt'] }),
    'raw image data': goodEvent({ summary: 'data:image/png;base64,iVBORw0KGgo=' }),
    'base64 blob': goodEvent({ fixes: ['A'.repeat(300)] }),
    'reference image by content, not hash': goodEvent({ refHashes: ['refs/fixture_willow/a.png'] }),
    'environment object': goodEvent({ calibration: { env: { HOME: 'x' } } }),
    'environment object inside a follow-up': goodEvent({ followup: [{ what: 'x', status: 'fixed', environment: 'x' }] }),
    'full prompt in a nested field': goodEvent({ calibration: { prompt: 'A weeping willow tree' } }),
    'api key shape': goodEvent({ summary: 'used sk-ant-api03-abcdefghijklmnop' }),
    'prompt summary too long': goodEvent({ promptSummary: 'x'.repeat(121) }),
  };
  process.env.KILN_TEST_API_KEY = 'zz-test-secret-value-123';
  bad['environment value'] = goodEvent({ summary: 'the key is zz-test-secret-value-123' });
  try {
    for (const [why, e] of Object.entries(bad)) {
      assert.ok(validateEvent(e).length > 0, `refused: ${why}`);
      assert.throws(() => appendReview(e, { dir }), /evidence event refused/, why);
    }
  } finally { delete process.env.KILN_TEST_API_KEY; }
  assert.equal(fs.existsSync(evidenceFile(dir)), false, 'nothing written');
  assert.deepEqual(validateEvent(goodEvent({ summary: 'trim 3/4 view; see out/wedge.sheet.png and https://example.com/a/b' })), [], 'relative paths, view names and URLs are fine');
  assert.deepEqual(validateEvent(goodEvent({ parts: { image: 3, content: 2, brief: 4, env: 1 } })), [], 'part names are the user\'s, not the event\'s structure');
});

test('delete removes the matching lines, keeps the rest byte-identical and leaves a content-free tombstone', () => {
  const dir = freshDir();
  const events = [goodEvent({ assetId: 'keep_me', jobId: 'j1', summary: 'one' }), goodEvent({ assetId: 'drop_me', jobId: 'j2', summary: 'SECRET-ISH REVIEW TEXT', score: 77 }),
    goodEvent({ assetId: 'keep_me', jobId: 'j3', summary: 'two' }), goodEvent({ assetId: 'drop_me', jobId: 'j4', summary: 'more review text' }), goodEvent({ assetId: 'other', jobId: 'j5' })];
  for (const e of events) appendReview(e, { dir });
  const before = fs.readFileSync(evidenceFile(dir), 'utf8').trim().split('\n');
  assert.equal(deleteEvidence({ asset: 'drop_me' }, { dir }), 2);
  const after1 = fs.readFileSync(evidenceFile(dir), 'utf8').trim().split('\n');
  assert.deepEqual(after1.slice(0, -1), [before[0], before[2], before[4]], 'kept lines are byte-identical, in order');
  const tomb = JSON.parse(after1.at(-1));
  assert.deepEqual(Object.keys(tomb).sort(), ['count', 'deleted', 'schema', 'time', 'type']);
  assert.deepEqual([tomb.type, tomb.count, tomb.deleted], ['tombstone', 2, { asset: 'drop_me', job: null }]);
  const tombNoTime = JSON.stringify({ ...JSON.parse(after1.at(-1)), time: null });   // the time stamp may contain any digits
  assert.ok(!tombNoTime.includes('REVIEW TEXT') && !tombNoTime.includes('77') && !tombNoTime.includes('j2'), 'tombstone carries no content');
  assert.deepEqual(readReviews({}, { dir }).map((e) => e.jobId), ['j1', 'j3', 'j5'], 'tombstones are not listed as events');
  assert.equal(readReviews({ tombstones: true }, { dir }).length, 1);
  assert.equal(deleteEvidence({ job: 'j3' }, { dir }), 1);
  assert.deepEqual(readReviews({}, { dir }).map((e) => e.jobId), ['j1', 'j5']);
  assert.equal(fs.readdirSync(dir).join(), 'reviews.jsonl', 'no temp file left behind');
  assert.throws(() => deleteEvidence({}, { dir }), /say what to delete/);
});

test('export writes only when asked, and only to the file named', () => {
  const dir = freshDir();
  appendReview(goodEvent({ assetId: 'a1' }), { dir }); appendReview(goodEvent({ assetId: 'a2' }), { dir });
  readReviews({}, { dir }); deleteEvidence({ asset: 'nothing_here' }, { dir });
  assert.deepEqual(fs.readdirSync(dir), ['reviews.jsonl'], 'append, read and delete export nothing');
  assert.throws(() => exportEvidence(undefined, {}, { dir }), /needs a file/);
  const file = path.join(tmp, 'export' + n++, 'evidence.jsonl');
  assert.equal(exportEvidence(file, { asset: 'a2' }, { dir }), 1);
  const lines = fs.readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.deepEqual(lines.map((e) => e.assetId), ['a2']);
  // The CLI: list and export work, an unknown subcommand and a delete with nothing named exit non-zero.
  const cli = (...a) => spawnSync(process.execPath, [path.join(ROOT, 'bin', 'kiln.js'), 'evidence', ...a], { env: { ...process.env, KILN_JOBS_DIR: dir }, encoding: 'utf8' });
  const list = cli('list', '--asset=a1'); assert.equal(list.status, 0); assert.match(list.stdout, /a1[\s\S]*1 event/);
  const out2 = path.join(tmp, 'export' + n++ + '.jsonl'); assert.equal(cli('export', out2).status, 0); assert.equal(fs.readFileSync(out2, 'utf8').trim().split('\n').length, 2);
  assert.equal(cli('bogus').status, 1); assert.equal(cli('delete').status, 1); assert.equal(cli('export').status, 1);
  const del = cli('delete', '--asset=a1'); assert.equal(del.status, 0); assert.match(del.stdout, /Deleted 1 event/);
});

test('backfill from a fixture kiln folder marks every event, reads its sources only, and adds nothing the second time', () => {
  // The fixture files sit flat in test/fixtures/evidence/backfill (out/ and jobs/ are git-ignored); lay them out as a kiln folder.
  const dir = freshDir(), root = path.join(tmp, 'kiln' + n++);
  const files = ['out/fixture_willow.critic.json', 'out/fixture_sword.critic.json', 'jobs/log.jsonl', 'jobs/blockers.jsonl', 'jobs/calibration.jsonl'];
  for (const f of files) { fs.mkdirSync(path.join(root, path.dirname(f)), { recursive: true }); fs.copyFileSync(path.join(FX, 'backfill', path.basename(f)), path.join(root, f)); }
  const hashes = () => files.map((f) => sha256(fs.readFileSync(path.join(root, f))));
  const h0 = hashes();
  const first = backfill({ root, dir });
  assert.deepEqual(first.counts, { review: 1, judge: 1, outcome: 3, blocker: 1, calibration: 2, skipped: 0, refused: 0 });
  const events = readReviews({}, { dir });
  assert.equal(events.length, 8);
  assert.ok(events.every((e) => e.backfilled === true && validateEvent(e).length === 0 && files.includes(e.source)));
  const judge = events.find((e) => e.type === 'judge');
  assert.deepEqual([judge.assetId, judge.sideBySide, judge.final, judge.round], ['fixture_willow', 'draft', true, 4]);
  const willow = events.find((e) => e.type === 'outcome' && e.assetId === 'fixture_willow');
  assert.deepEqual([willow.scores, willow.builderEffort, willow.criticEffort, willow.promptHash, willow.lessonSet], [[57, 69, 72, 66], 'high', 'medium', null, null], 'the log keeps only 120 characters of the prompt, so no hash is invented');
  assert.equal(events.find((e) => e.type === 'blocker').followup[0].diagnosis, 'unclear_fix');
  const text = fs.readFileSync(evidenceFile(dir), 'utf8');
  const second = backfill({ root, dir });
  assert.deepEqual(second.counts, { review: 0, judge: 0, outcome: 0, blocker: 0, calibration: 0, skipped: 8, refused: 0 });
  assert.equal(fs.readFileSync(evidenceFile(dir), 'utf8'), text, 'second run leaves the store byte-identical');
  // Deleted evidence is not brought back by a later backfill.
  deleteEvidence({ asset: 'fixture_sword' }, { dir });
  assert.equal(backfill({ root, dir }).counts.outcome, 0);
  assert.equal(readReviews({ asset: 'fixture_sword' }, { dir }).length, 0);
  assert.deepEqual(hashes(), h0, 'source files unchanged');
  // The script: same result through npm's entry point, into another temp store.
  const d2 = freshDir(), r = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'backfill-evidence.js'), '--root=' + root, '--dir=' + d2], { encoding: 'utf8' });
  assert.equal(r.status, 0); assert.match(r.stdout, /"outcome":3/);
});

test('buildEvent is pure: same job, review and time give the same event', () => {
  const { job } = recordedJob(), rev = { ...load('review1.json').review, round: 1 }; job.reviews.push(rev);
  const a = buildEvent(job, rev, { time: '2026-12-02T09:16:05.262Z' }), b = buildEvent(job, rev, { time: '2026-12-02T09:16:05.262Z' });
  assert.deepEqual(a, b);
  assert.equal(a.refHashes, null, 'no references passed in: unknown, not empty');
});

test('a real review is sanitised and stored, never dropped by the privacy rules', () => {
  const dir = freshDir(), { job, outDir } = recordedJob();
  job.prompt = 'Make a lamp like /Users/me/Desktop/ref.png with a brass foot';
  const rev = { ...load('review1.json').review, round: 1, parts: { image: 3, content: 2, brief: 4, env: 1 }, focal: 'image',
    summary: 'Good. The base matches ~/refs/lamp.png and C:\\refs\\a.png too.',
    fixes: ['image: copy the curve from /Users/me/Desktop/ref.png, see also out/fixture_willow.sheet.png', 'base: x' + ' long'.repeat(1000), 'data:image/png;base64,' + 'A'.repeat(400)] };
  job.reviews.push(rev);
  const e = recordEvidence(job, rev, { dir, outDir });
  assert.ok(e, 'stored'); assert.equal(e.refused, null, 'the full event, not the short form');
  const line = fs.readFileSync(evidenceFile(dir), 'utf8');
  assert.ok(!/\/Users\/|~\/refs|C:\\\\/.test(line), 'no absolute path in the stored line');
  assert.match(e.promptSummary, /^Make a lamp like <path>/);
  assert.deepEqual(e.parts, rev.parts, 'part names kept as they are');
  assert.match(e.fixes[0], /^image: copy the curve from <path>, see also out\/fixture_willow\.sheet\.png$/);
  assert.ok(e.fixes[1].length <= 2000 && !e.fixes[2].includes('AAAA'));
  assert.deepEqual(validateEvent(JSON.parse(line)), []);
});

test('an event still refused after sanitising is kept in short form, with the reasons', () => {
  const dir = freshDir(), { job, outDir } = recordedJob();
  const rev = { ...load('review2.json').review, round: 2, followup: [{ what: 'crown', status: 'not_fixed', diagnosis: 'bad_luck' }] }; job.reviews.push(rev);
  const e = quiet(() => recordEvidence(job, rev, { dir, outDir }));
  assert.ok(e); assert.deepEqual([e.type, e.score, e.round, e.assetId, e.jobId], ['review', 62, 2, 'fixture_willow', 'fx7k2m9q']);
  assert.equal(e.fixes, null); assert.ok(e.refused.some((r) => /bad_luck/.test(r)));
  assert.deepEqual(readReviews({}, { dir }).map((x) => x.eventId), [e.eventId]);
});

test('a cancelled job records no oversight decision', () => {
  const dir = freshDir(), { job, outDir } = recordedJob(), rev = { ...load('review1.json').review, round: 1 };
  job.reviews.push(rev); recordEvidence(job, rev, { dir, outDir });
  job.cancelled = true;   // cancelJob then resolves the waiting decision with { action: 'accept' }
  assert.equal(recordEvidence(job, rev, { type: 'oversight', decision: { action: 'accept' }, dir, outDir }), null);
  assert.deepEqual(readReviews({}, { dir }).map((e) => e.type), ['review']);
});

test('backfill after the hook is live does not duplicate what live jobs already recorded', () => {
  const dir = freshDir(), root = path.join(tmp, 'kiln' + n++);
  const files = ['out/fixture_willow.critic.json', 'out/fixture_sword.critic.json', 'jobs/log.jsonl', 'jobs/blockers.jsonl', 'jobs/calibration.jsonl'];
  for (const f of files) { fs.mkdirSync(path.join(root, path.dirname(f)), { recursive: true }); fs.copyFileSync(path.join(FX, 'backfill', path.basename(f)), path.join(root, f)); }
  // A live job on fixture_willow started at 09:00 and wrote its review, critic file, log row, blocker and calibration rows after that.
  const { job, outDir } = recordedJob(), rev = { ...load('review2.json').review, round: 1 }; job.reviews.push(rev);
  recordEvidence(job, rev, { dir, outDir, time: '2026-12-02T09:26:13.069Z' });
  assert.equal(liveSince(readReviews({}, { dir })), Date.parse('2026-12-02T09:00:00Z'));
  const { counts } = backfill({ root, dir });
  assert.deepEqual(counts, { review: 1, judge: 0, outcome: 2, blocker: 0, calibration: 0, skipped: 5, refused: 0 }, 'only the older fixture_sword rows are added');
  assert.equal(readReviews({ asset: 'fixture_willow' }, { dir }).length, 1);
});

test('lessonSet is the checklist the builder really got', () => {
  const { job } = recordedJob(), rev = { ...load('review1.json').review, round: 1 }; job.reviews.push(rev);
  endLessons(job.jobId);   // the fixture job id was used by a test above
  assert.equal(buildEvent(job, rev).lessonSet, null, 'no builder prompt written yet: nothing is claimed');
  beginLessons(job.id, job.jobId); builderLessons(job.id, { style: null, config: {} });
  assert.equal(buildEvent(job, rev).lessonSet, 'v1', 'the set its builder prompt carried');
  job.models.builder = 'local:http://127.0.0.1:1234|qwen';
  assert.equal(buildEvent(job, rev).lessonSet, null, 'a local builder gets LOCAL_RULES, which has no checklist');
  job.handoffs = ['rescue'];
  assert.equal(buildEvent(job, rev).lessonSet, 'v1', 'the Claude builder rescued a stage with CLAUDE_RULES');
  endLessons(job.jobId); assert.equal(buildEvent(job, rev).lessonSet, null, 'forgotten when the job ends');
  job.kind = 'review'; assert.equal(buildEvent(job, rev).lessonSet, null, '"Score it now" has no builder');
});

test('critic time, cost and model belong to the review itself', () => {
  const dir = freshDir(), { job, outDir } = recordedJob();
  job.models.critic = 'local:http://127.0.0.1:1234|llava';
  const r1 = load('review1.json'); job.runs.push(r1.run);   // assisted handoff: the default Claude reviewer ran it
  const rev1 = { ...r1.review, round: 1 }; job.reviews.push(rev1);
  const e1 = recordEvidence(job, rev1, { dir, outDir });
  assert.deepEqual([e1.criticModel, e1.criticEffort, e1.costUsd, e1.seconds], ['claude-fable-5-2', 'medium', 0.385, 39]);
  const rev2 = { ...load('review2.json').review, round: 2 }; job.reviews.push(rev2);   // the local model saw the pictures itself: no run
  const e2 = recordEvidence(job, rev2, { dir, outDir });
  assert.deepEqual([e2.criticModel, e2.criticEffort, e2.costUsd, e2.seconds, e2.tokens], [job.models.critic, null, null, null, null]);
  job.runs.push({ ...r1.run, costUsd: 0.3 }, { key: 'repair', who: 'critic', model: 'claude-haiku-5-5', effort: 'low', seconds: 3, input: 1, cacheWrite: 0, cacheRead: 0, output: 9, costUsd: 0.01 });
  const rev3 = { ...load('review2.json').review, round: 3 }; job.reviews.push(rev3);
  assert.deepEqual(recordEvidence(job, rev3, { dir, outDir }).costUsd, 0.31, 'a JSON repair is part of the review it repaired');
});
