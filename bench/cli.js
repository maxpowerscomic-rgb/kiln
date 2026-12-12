/**
 * kiln bench [run] [--tier=hand] [--cases=a,b] [--class=prop] [--lessons=<set>] [--out=<dir>] [--repeat=2] [--sheets] [--confirm-paid] [--oversight=accept-draft|approve-all] [--folder=<name>]
 * kiln bench collect [--since=2026-12-01] [--out=<dir>]     results from jobs already run (no cost)
 * kiln bench compare <A> <B> [--json]                        two result files or folders
 * kiln bench spread <results> | --from-log                   how far the reviewer's score moves on a second look
 * kiln bench rate <A> <B> [--out=<file>] [--seed=n]          blind side-by-side pick of two result sets' contact sheets
 * kiln bench cases                                           list the cases
 * The review and generation tiers cost money: they need --confirm-paid AND KILN_BENCH_PAID=1. See docs/benchmark.md.
 */
import path from 'node:path';
import readline from 'node:readline/promises';
import { loadCases, ROOT } from './cases.js';
import { runTier, summaryTable } from './run.js';
import { writeResults, readResults, kilnCommit, DEFAULT_LESSONS, RESULTS_DIR } from './results.js';

/** A flag counts only when it is bare or =true: `--confirm-paid=false` is not the flag. */
export const flagOn = (v) => v === true || v === 'true';
const SUBS = ['run', 'collect', 'compare', 'spread', 'rate', 'cases'];
/** The plan's figures, in dollars per case. */
export const COST = { review: [0.16, 0.35], generation: [1.3, 3] };
const AVG = { review: 0.255, generation: 1.3 };

/** What a paid run would cost: { cases, runs, low, high, typical }. */
export function estimate(tier, cases, repeat = 1) {
  const runs = cases.length * (tier === 'review' ? repeat : 1), [lo, hi] = COST[tier];
  return { cases: cases.length, runs, low: +(runs * lo).toFixed(2), high: +(runs * hi).toFixed(2), typical: +(runs * AVG[tier]).toFixed(2) };
}

/**
 * Entry point. deps (for tests): { runner, log, env, ask, jobsDir, logFile }; returns the exit code and also sets process.exitCode.
 * A paid tier needs the flag and the environment key; without both nothing is called, not even to build a runner.
 */
export async function main(args, flags = {}, deps = {}) {
  const log = deps.log || ((s) => console.log(s)), env = deps.env || process.env;
  const fail = (msg) => { log(msg); process.exitCode = 1; return 1; };
  try {
    if (args[0] !== undefined && !SUBS.includes(args[0])) return fail(`bench: unknown command "${args[0]}" (${SUBS.join(', ')}). Flags take a value after "=", as in --tier=review.`);
    const sub = args[0] === undefined ? 'run' : args[0], rest = args.slice(1);
    if (sub === 'run' && rest.length) return fail(`bench run takes no arguments (got "${rest[0]}"); flags look like --tier=review`);
    if (sub === 'cases') { for (const c of loadCases()) log(`${c.id.padEnd(26)} ${c.class.padEnd(18)} hand: ${c.hand ?? '-'}${c.baseline ? '  (baseline in the log)' : ''}`); return 0; }
    if (sub === 'run') return await run(flags, { log, env, runner: deps.runner, fail, deps });
    if (sub === 'collect') {
      const { collect } = await import('./collect.js'), rows = collect({ since: flags.since === true ? null : flags.since, jobsDir: deps.jobsDir, logFile: deps.logFile });
      const file = writeResults(rows, { dir: flags.out && flags.out !== true ? path.resolve(flags.out) : RESULTS_DIR, tier: 'normal-use', lessonSet: DEFAULT_LESSONS });
      log(`${rows.length} rows from normal use (${rows.filter((r) => r.case).length} matched to a case) -> ${path.relative(ROOT, file)}`);
      return 0;
    }
    if (sub === 'compare') {
      if (rest.length !== 2) return fail('usage: kiln bench compare <A> <B> [--json]');
      const { compareFiles, compareText } = await import('./compare.js'), c = compareFiles(path.resolve(rest[0]), path.resolve(rest[1]));
      log(flags.json ? JSON.stringify(c, null, 2) : compareText(c));
      return 0;
    }
    if (sub === 'spread') {
      const { spreadFromResults, spreadFromLog, spreadLines, readLog } = await import('./spread.js');
      if (flags['from-log']) { const s = spreadFromLog(readLog(deps.logFile)); log(flags.json ? JSON.stringify(s, null, 2) : spreadLines(s, 'Reviewer spread from jobs/log.jsonl (repeated reviews, no build between)').join('\n')); return 0; }
      if (!rest[0]) return fail('usage: kiln bench spread <results file or folder> | --from-log');
      const s = spreadFromResults(readResults(path.resolve(rest[0])));
      log(flags.json ? JSON.stringify(s, null, 2) : spreadLines(s, 'Reviewer spread in ' + rest[0]).join('\n'));
      return 0;
    }
    if (sub === 'rate') {
      if (rest.length !== 2) return fail('usage: kiln bench rate <A> <B> [--out=<file>]');
      const { rate, RATINGS } = await import('./rate.js');
      const rl = deps.ask ? null : readline.createInterface({ input: process.stdin, output: process.stdout });
      const ask = deps.ask || (async (img, id, n, total) => { log(`\n[${n}/${total}] open ${img}`); return rl.question('Which is better? l = left, r = right, s = same, q = quit: '); });
      try {
        const r = await rate(path.resolve(rest[0]), path.resolve(rest[1]), { ask, out: flags.out && flags.out !== true ? path.resolve(flags.out) : RATINGS, seed: flags.seed ? +flags.seed : undefined });
        log(`${r.pairs} pairs had a sheet in both sets; ${r.ratings.length} rated.`);
      } finally { rl?.close(); }
      return 0;
    }
    return 0;
  } catch (e) { return fail('bench: ' + e.message); }
}

async function run(flags, { log, env, runner, fail, deps }) {
  if (flags.tier === true) return fail('--tier needs a value, written --tier=review (not --tier review)');
  const tier = flags.tier === undefined ? 'hand' : String(flags.tier);
  if (!['hand', 'review', 'generation'].includes(tier)) return fail(`--tier is hand, review or generation (got "${tier}")`);
  let cases = loadCases();
  if (flags.cases && flags.cases !== true) {
    const want = String(flags.cases).split(','), bad = want.filter((w) => !cases.some((c) => c.id === w));
    if (bad.length) return fail(`no such case: ${bad.join(', ')}`);
    cases = cases.filter((c) => want.includes(c.id));
  }
  if (flags.class && flags.class !== true) { cases = cases.filter((c) => String(flags.class).split(',').includes(c.class)); if (!cases.length) return fail(`no case in class ${flags.class}`); }
  const repeat = Math.max(1, Math.min(5, +flags.repeat || 1)), lessonSet = flags.lessons && flags.lessons !== true ? String(flags.lessons) : DEFAULT_LESSONS;
  if (repeat > 1 && tier !== 'review') return fail('--repeat is for the review tier');
  if (tier !== 'hand') {
    // a review is only started for a library item with its request; the rest are skipped and cost nothing
    let skipped = [];
    if (tier === 'review') { const lib = deps.library || (await import('../server/library.js')); skipped = (await import('./runner-agent.js')).reviewSkips(cases, lib.loadLib()); }
    const e = estimate(tier, cases.filter((c) => !skipped.includes(c.id)), repeat);       // skipped cases still get a row, and cost nothing
    if (tier === 'review') log(`${skipped.length} of the cases would be skipped (not a library item with this request; the reviewer would score it against the wrong prompt)${skipped.length ? ': ' + skipped.join(', ') : ''}.`);
    log(`The ${tier} tier costs money: ${e.runs} ${tier === 'review' ? 'reviewer pass(es)' : 'create job(s)'} over ${e.cases} case(s), about $${e.typical} (range $${e.low} to $${e.high}), from the plan's figures.`);
    if (!flagOn(flags['confirm-paid']) || env.KILN_BENCH_PAID !== '1') return fail('Not started, nothing was called. To run it, give --confirm-paid and set KILN_BENCH_PAID=1 in the environment.');
    if (!runner) runner = (await import('./runner-agent.js')).agentRunner({ library: deps.library, oversight: flags.oversight && flags.oversight !== true ? String(flags.oversight) : null, folder: flags.folder && flags.folder !== true ? String(flags.folder) : null });
  }
  const t0 = Date.now(), rows = await runTier({ tier, cases, runner, repeat, lessonSet, sheets: flagOn(flags.sheets) ? { dir: path.join(flags.out && flags.out !== true ? path.resolve(flags.out) : RESULTS_DIR, 'sheets') } : null });
  const dir = flags.out && flags.out !== true ? path.resolve(flags.out) : RESULTS_DIR;
  const file = writeResults(rows, { dir, tier, lessonSet, commit: kilnCommit() });
  log(summaryTable(rows));
  log(`\n${rows.length} cases in ${((Date.now() - t0) / 1000).toFixed(1)} s -> ${path.relative(ROOT, file)}`);
  return 0;
}
