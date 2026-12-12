// bench/runner-agent.js against a stub agent that has the real shapes. Nothing here loads server/agent.js as code and
// nothing is spent: the stub's job objects are built from key lists copied from the source, and the last test reads
// server/agent.js as TEXT and fails when those keys, the view function or the decision shapes change, so the stub cannot drift.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { agentRunner, OVERSIGHT_REFUSAL, NOT_LIBRARY, reviewSkips } from '../bench/runner-agent.js';
import { runTier } from '../bench/run.js';
import { loadCases, ROOT } from '../bench/cases.js';

// Copied from server/agent.js (startJob line 497 and reviewItem line 738); the last test checks the copy.
const START_KEYS = ['jobId', 'id', 'kind', 'prompt', 'marks', 'critic', 'rounds', 'oversight', 'models', 'status', 'label', 'log', 'plan', 'started', 'ended', 'builds', 'steps', 'cost', 'usage', 'handoffs', 'reviews', 'awaiting', 'error'];
const REVIEW_KEYS = ['jobId', 'id', 'kind', 'prompt', 'brief', 'research', 'marks', 'log', 'plan', 'builds', 'steps', 'cost', 'usage', 'handoffs', 'reviews', 'started', 'ended', 'rounds', 'models', 'status', 'label'];
const MODELS = { builder: 'claude-opus-5-5', critic: 'claude-fable-5-2' };
const cases = Object.fromEntries(loadCases().map((c) => [c.id, c]));

/** A stub agent: a job per start, a fake clock, and a script that decides what each running job does as time passes. */
function stubAgent({ oversight = false, script = () => {}, stale = [], startError = null, cancelDelay = 0 } = {}) {
  const jobs = [...stale], calls = { startJob: [], reviewItem: [], decide: [], cancelJob: [] };
  let clock = 0, n = 0;
  const view = ({ proc, resolveDecision, ...j }) => ({ ...j, progress: { fraction: 0, secondsLeft: 0, waiting: j.status === 'awaiting' } });   // line 74
  const blank = (keys, o) => ({ ...Object.fromEntries(keys.map((k) => [k, null])), ...o });
  const job = (keys, o) => blank(keys, { marks: [], log: [], plan: [], handoffs: [], reviews: [], builds: 0, steps: 0, cost: 0, usage: { input: 0, cacheWrite: 0, cacheRead: 0, output: 0, local: 0 }, models: MODELS, started: clock, ended: null, awaiting: null, error: null, status: 'starting', ...o });
  const agent = {
    calls, jobs, get clock() { return clock; },
    getConfig: () => ({ oversight, builderModel: MODELS.builder, criticModel: MODELS.critic }),
    listJobs: () => jobs.map(view),
    async startJob(spec) {
      calls.startJob.push(spec); if (startError) throw new Error(startError);
      const j = job(START_KEYS, { jobId: 'job' + ++n, id: 'made_' + n, kind: spec.kind, prompt: spec.prompt, oversight, rounds: 2 }); jobs.push(j); return view(j);
    },
    async reviewItem(id) { calls.reviewItem.push(id); const j = job(REVIEW_KEYS, { jobId: 'rNEW' + ++n, id, kind: 'review', rounds: 0 }); jobs.push(j); return view(j); },
    decide(jobId, decision) { calls.decide.push([jobId, decision]); const j = jobs.find((x) => x.jobId === jobId); if (j?.awaiting) j.decision = decision; },
    // cancelJob only asks the job to stop (agent.js line 732): it ends cancelDelay ms later, or never when that is Infinity
    cancelJob(jobId) { calls.cancelJob.push(jobId); const j = jobs.find((x) => x.jobId === jobId); if (j && !j.ended) j.cancelledAt = clock; },
  };
  /** A sleep that moves the clock and lets every running job act. */
  agent.sleep = async (ms) => { clock += ms; for (const j of jobs) if (!j.ended) { if (j.cancelledAt !== undefined && clock - j.cancelledAt >= cancelDelay) { j.status = 'stopped'; j.ended = clock; } else script(j, clock - j.started, agent); } };
  return agent;
}
const finishOk = (j, scores, cost = 1.25) => { j.reviews = scores.map((score) => ({ score })); j.status = 'done'; j.cost = cost; j.usage = { input: 4, cacheWrite: 1000, cacheRead: 5000, output: 996, local: 0 }; j.builds = 7; j.ended = j.started + 300000; };
const IN_LIBRARY = { loadLib: () => ({ items: { treasure_chest: { prompt: 'a chest' }, basketball_net: { prompt: 'a net' } } }) };
const runner = (agent, o = {}) => agentRunner({ agent, library: IN_LIBRARY, sleep: agent.sleep, now: () => agent.clock, pollMs: 1000, timeoutMs: 60000, graceMs: 5000, ...o });

test('runner: a review is matched by its jobId, so an older finished review of the same asset is never returned', async () => {
  const stale = { jobId: 'rOLD', id: 'treasure_chest', kind: 'review', status: 'done', ended: 5, started: 1, reviews: [{ score: 99 }], cost: 9, usage: { input: 1, cacheWrite: 1, cacheRead: 1, output: 1, local: 0 }, models: MODELS, error: null };
  const a = stubAgent({ stale: [stale], script: (j, t) => { if (j.jobId.startsWith('rNEW') && t >= 6000) finishOk(j, [71], 0.19); } });
  const r = await runner(a).review(cases.prop_treasure_chest, { assetId: 'treasure_chest' });
  assert.equal(r.score, 71, 'the new review, not the stale 99');
  assert.deepEqual([r.status, r.error, r.models, r.tokens, r.costUsd, r.seconds], ['done', null, MODELS, 7000, 0.19, 300]);
  assert.deepEqual(a.calls.reviewItem, ['treasure_chest']);
});

test('runner: a generation job gives scores in order, builds, tokens, cost, seconds, models and the id of the asset it made', async () => {
  const a = stubAgent({ script: (j, t) => { if (t >= 4000) finishOk(j, [58, 66, 72]); } });
  const g = await runner(a, { folder: 'bench' }).generate(cases.prop_treasure_chest);
  assert.deepEqual([g.status, g.assetId, g.jobId, g.scores, g.builds, g.tokens, g.costUsd, g.seconds, g.models, g.oversightPolicy], ['done', 'made_1', 'job1', [58, 66, 72], 7, 7000, 1.25, 300, MODELS, null]);
  assert.deepEqual(a.calls.startJob, [{ kind: 'create', prompt: cases.prop_treasure_chest.prompt, style: { preset: 'toon' }, folder: 'bench' }], 'style goes in as { preset }, which chooseStyle accepts');
  assert.equal(a.calls.decide.length, 0);
});

test('runner: with Critic oversight on and no policy the run is refused before any job starts', async () => {
  const a = stubAgent({ oversight: true });
  await assert.rejects(runTier({ tier: 'generation', cases: [cases.prop_treasure_chest, cases.weapon_mage_staff], runner: runner(a), commit: 'x' }), (e) => e.message === OVERSIGHT_REFUSAL);
  assert.match(OVERSIGHT_REFUSAL, /Turn Critic oversight off for a benchmark run, or pass --oversight=accept-draft\|approve-all/);
  assert.deepEqual([a.calls.startJob.length, a.calls.reviewItem.length, a.calls.decide.length], [0, 0, 0]);
  assert.throws(() => agentRunner({ agent: a, oversight: 'yes' }), /--oversight is accept-draft or approve-all/);
  // the review tier has no oversight stop (reviewItem never waits), so it is not refused
  const ok = stubAgent({ oversight: true, script: (j, t) => { if (t >= 2000) finishOk(j, [60], 0.2); } });
  await runner(ok).prepare('review');
});

test('runner: --oversight=accept-draft answers each wait with accept; approve-all approves every fix; the policy is recorded', async () => {
  const waits = (j, t, a) => {
    if (t >= 2000 && !j.awaiting && !j.decision && !j.ended) { j.status = 'awaiting'; j.awaiting = { round: 1, review: { score: 55, fixes: ['trunk: wider', 'crown: lobes'] } }; }
    if (j.decision) { j.awaiting = null; finishOk(j, j.decision.action === 'accept' ? [55] : [55, 68]); }
  };
  const accept = stubAgent({ oversight: true, script: waits });
  const rows = await runTier({ tier: 'generation', cases: [cases.prop_treasure_chest], runner: runner(accept, { oversight: 'accept-draft' }), commit: 'x' });
  assert.deepEqual(accept.calls.decide, [['job1', { action: 'accept' }]]);
  assert.deepEqual([rows[0].oversightPolicy, rows[0].reviewScores, rows[0].resultClass, rows[0].jobId, rows[0].assetId], ['accept-draft', [55], 'ok', 'job1', 'made_1']);
  const all = stubAgent({ oversight: true, script: waits });
  const rows2 = await runTier({ tier: 'generation', cases: [cases.prop_treasure_chest], runner: runner(all, { oversight: 'approve-all' }), commit: 'x' });
  assert.deepEqual(all.calls.decide, [['job1', { action: 'approve', fixes: ['trunk: wider', 'crown: lobes'], note: '' }]]);
  assert.deepEqual([rows2[0].oversightPolicy, rows2[0].firstDraftScore, rows2[0].finalScore, rows2[0].revisions], ['approve-all', 55, 68, 1]);
  // a decision is given once per round, however often the job is polled while it waits
  assert.equal(all.calls.decide.length, 1);
});


/** The top-level keys of the `const job = { ... }` literal that follows `from` in the source text. */
function jobKeys(src, from) {
  let p = src.indexOf('const job = {', from) + 'const job = '.length, depth = 0, quote = null, tok = '', out = [];
  for (; p < src.length; p++) {
    const c = src[p];
    if (quote) { if (c === '\\') p++; else if (c === quote) quote = null; continue; }
    if ("'\"`".includes(c)) { quote = c; continue; }
    if ('{[('.includes(c)) { depth++; if (depth === 1) continue; } else if ('}])'.includes(c)) { depth--; if (depth === 0) break; }
    if (depth === 1) { if (c === ',') { out.push(tok.trim().split(/[:\s]/)[0]); tok = ''; } else tok += c; } else tok += c;
  }
  out.push(tok.trim().split(/[:\s]/)[0]);
  return out.filter(Boolean);
}



test('drift: the stub\'s job keys, the view function and the decision shapes still match server/agent.js (read as text)', () => {
  const src = fs.readFileSync(path.join(ROOT, 'server', 'agent.js'), 'utf8');
  assert.deepEqual(jobKeys(src, src.indexOf('export async function startJob')), START_KEYS, 'startJob\'s job object changed: update START_KEYS and check bench/runner-agent.js');
  assert.deepEqual(jobKeys(src, src.indexOf('export async function reviewItem')), REVIEW_KEYS, 'reviewItem\'s job object changed: update REVIEW_KEYS');
  assert.ok(src.includes('const view = ({ proc, resolveDecision, ...j }) => ({ ...j, progress: progress(j) });'), 'view() changed: the runner reads the copy listJobs returns');
  assert.ok(src.includes('export const listJobs = () => [...jobs.values()].map(view);'));
  assert.match(src, /export function decide\(jobId, decision\)/); assert.match(src, /export function cancelJob\(jobId\)/); assert.match(src, /export const getConfig = /);
  assert.match(src, /export async function startJob\(spec\)/); assert.match(src, /export async function reviewItem\(id\)/);
  // the wait for a decision and what decide() accepts
  assert.ok(src.includes("job.status = 'awaiting'") && src.includes('job.awaiting = { round, review }'));
  assert.ok(src.includes("if (d.action === 'accept')") && src.includes('d.fixes?.length ? d.fixes : []') && src.includes("note = d.note || ''"));
  assert.ok(src.includes('oversight: !!cfg.oversight') && src.includes("kind === 'create' ? chooseStyle(spec.style)"));
  assert.ok(src.includes('tokens: job.usage.input + job.usage.cacheWrite + job.usage.cacheRead + job.usage.output') && src.includes('costUsd: +job.cost.toFixed(4)'));
  assert.ok(src.includes('folder: spec.folder || null'), 'startJob passes spec.folder to the library item');
  // the stub builds its start view from exactly those keys
  const a = stubAgent(); return a.startJob({ kind: 'create', prompt: 'x' }).then((v) => assert.deepEqual(Object.keys(v), [...START_KEYS, 'progress']));
});
