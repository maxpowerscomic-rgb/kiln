/**
 * The real paid runner: reviewer passes and create jobs through server/agent.js. NEVER imported by tests (they inject a stub
 * with the same shapes) or by the free tier; server/agent.js is loaded only inside the functions, after bench/cli.js has passed
 * both paid-run keys.
 *
 * What the agent really returns (server/agent.js, read 2026-12-10):
 *   startJob(spec) and reviewItem(id) return view(job) (line 74): a COPY of the job at that moment, { ...job, progress }.
 *     It does not update afterwards. Poll listJobs() (line 73), which gives fresh views, and match on `jobId`.
 *   The job object (startJob line 497, reviewItem line 738) carries: jobId, id, kind, status, started, ended (null until it
 *     finishes), builds, cost (dollars, a number), usage { input, cacheWrite, cacheRead, output, local }, models { builder, critic },
 *     reviews [{ score, ... }] (every review, a final re-score included), error (text or null), awaiting ({ round, review } while it
 *     waits for a decision), oversight (a copy of getConfig().oversight when it started).
 *   Everything the result needs is in that view, so jobs/log.jsonl (line 656) is not read: its row is built from the same fields.
 *   tokens = input + cacheWrite + cacheRead + output (usageMeta, line 662); seconds = (ended - started) / 1000.
 *   decide(jobId, decision) (line 731): { action: 'accept' } takes the draft as it is; anything else approves `decision.fixes`
 *     (strings from review.fixes) and an optional `note` (lines 595 to 600).
 *   cancelJob(jobId) (line 732) stops a job.
 *   getConfig().oversight (line 40): when on, a job pauses after each review that has fixes until decide() is called.
 *
 * Side effects of a real run, which the owner pays for and keeps: a create job makes a library item (library.json) and
 * assets/<id>.kiln.js, versions/<id>/, out/<id>.* and a row in jobs/log.jsonl and jobs/reviews.jsonl; a review writes
 * out/<id>.critic.json and the same two rows. The created asset id is recorded in the result row.
 */
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
export const OVERSIGHT_POLICIES = ['accept-draft', 'approve-all'];
/** Why a review is not started: reviewItem (agent.js line 735) takes its request from the library item, so anything else is scored against the wrong prompt. */
export const NOT_LIBRARY = 'not a library item with this request; the reviewer would score it against the wrong prompt';
/** The case ids a review-tier run would skip: hand asset not in the library, or with no prompt there. lib = loadLib() from server/library.js (read only). */
export const reviewSkips = (cases, lib) => cases.filter((c) => !c.hand || !!c.hand.includes(':') || !String(lib?.items?.[c.hand]?.prompt || '').trim()).map((c) => c.id);
export const OVERSIGHT_REFUSAL = 'Critic oversight is on in kiln.config.json, so every job would stop and wait for a human decision. Turn Critic oversight off for a benchmark run, or pass --oversight=accept-draft|approve-all.';

/**
 * options:
 *   agent      the module with { startJob, reviewItem, listJobs, decide, cancelJob, getConfig } (tests give a stub); default server/agent.js
 *   oversight  null, 'accept-draft' or 'approve-all': what to do when a job waits for a decision (only when given)
 *   folder     library folder name for the items a generation run creates
 *   library    { loadLib } from server/library.js (tests give a stub); a review is started only for an item the library holds with a prompt
 *   timeoutMs  longest a job may run before it is cancelled (default 45 minutes); graceMs: how long after cancelling to wait for it to really end
 *   pollMs, now, sleep   polling interval, a clock and a wait function (tests inject fakes)
 */
export function agentRunner({ agent = null, library = null, oversight = null, folder = null, timeoutMs = 45 * 60 * 1000, graceMs = 2 * 60 * 1000, pollMs = 3000, now = Date.now, sleep = wait } = {}) {
  if (oversight !== null && !OVERSIGHT_POLICIES.includes(oversight)) throw new Error(`--oversight is ${OVERSIGHT_POLICIES.join(' or ')} (got "${oversight}")`);
  let A = agent;
  const load = async () => (A ||= await import('../server/agent.js'));
  const byId = (jobs, jobId) => jobs.find((j) => j.jobId === jobId);

  /** Wait until the job with this jobId has `ended`; apply the oversight policy to each wait for a decision; cancel it on timeout. */
  async function finish(a, jobId) {
    const t0 = now(), decided = new Set();
    for (;;) {
      const j = byId(a.listJobs(), jobId);
      if (j && j.ended) return { job: j, timedOut: false };
      if (j && j.status === 'awaiting' && j.awaiting && oversight && !decided.has(j.awaiting.round)) {
        decided.add(j.awaiting.round);
        a.decide(jobId, oversight === 'accept-draft' ? { action: 'accept' } : { action: 'approve', fixes: j.awaiting.review.fixes || [], note: '' });
      }
      if (now() - t0 > timeoutMs) {
        a.cancelJob(jobId);
        // cancelJob only asks the job to stop (line 732); wait until listJobs() shows it ended, or a second job on the same item would be refused
        const t1 = now();
        for (;;) {
          const k = byId(a.listJobs(), jobId);
          if (k?.ended) return { job: k, timedOut: true, stillRunning: false };
          if (now() - t1 > graceMs) return { job: k || j || null, timedOut: true, stillRunning: true };
          await sleep(pollMs);
        }
      }
      await sleep(pollMs);
    }
  }
  const numbers = (j) => ({ tokens: j.usage.input + j.usage.cacheWrite + j.usage.cacheRead + j.usage.output, costUsd: +j.cost.toFixed(4), seconds: j.ended ? Math.round((j.ended - j.started) / 1000) : null });
  const scoresOf = (j) => j.reviews.map((r) => r.score).filter(Number.isFinite);
  const failed = (status, error, extra = {}) => ({ status, error, scores: [], ...extra });

  return {
    /** Refuse, before anything is started, a generation run that would wait for a human. Called once by runTier. */
    async prepare(tier) {
      if (tier !== 'generation') return;
      const a = await load();
      if (a.getConfig().oversight && !oversight) throw new Error(OVERSIGHT_REFUSAL);
    },
    async review(caseDef, ctx) {
      const a = await load();
      const lib = (library || (await import('../server/library.js'))).loadLib();
      if (reviewSkips([caseDef], lib).length) return failed('skipped', NOT_LIBRARY);
      let started;
      try { started = await a.reviewItem(ctx.assetId); } catch (e) { return failed('failed', e.message); }
      const { job, timedOut, stillRunning } = await finish(a, started.jobId);
      if (timedOut) return failed('timeout', `did not finish within ${Math.round(timeoutMs / 1000)} s and was cancelled${stillRunning ? ', but it had not stopped when we stopped waiting' : ''}`, { stillRunning, ...(job ? { ...numbers(job), models: job.models } : {}) });
      const s = scoresOf(job);
      return { status: job.status, error: job.error, score: job.status === 'done' && s.length ? s.at(-1) : null, models: job.models, ...numbers(job) };
    },
    async generate(caseDef, ctx = {}) {   // ctx.lessonSet (stage 6, kiln bench --lessons <set>): the job's builder uses that lesson set
      const a = await load();
      let started;
      // spec fields read by startJob (line 492 onward): kind, prompt, style ({ preset } is what chooseStyle accepts), title, folder, rounds
      try { started = await a.startJob({ kind: 'create', prompt: caseDef.prompt, style: { preset: caseDef.style }, ...(folder && { folder }), ...(ctx.lessonSet && { lessons: ctx.lessonSet }) }); } catch (e) { return failed('failed', e.message, { oversightPolicy: oversight }); }
      const { job, timedOut, stillRunning } = await finish(a, started.jobId);
      const base = { assetId: started.id, jobId: started.jobId, oversightPolicy: oversight };
      if (timedOut) return failed('timeout', `did not finish within ${Math.round(timeoutMs / 1000)} s and was cancelled`, { ...base, stillRunning, ...(job ? { ...numbers(job), models: job.models, builds: job.builds } : {}) });
      return { ...base, status: job.status, error: job.error, scores: job.status === 'done' ? scoresOf(job) : [], models: job.models, builds: job.builds, ...numbers(job) };
    },
  };
}
