#!/usr/bin/env node
/**
 * One-time backfill of the review evidence store (docs/evidence.md) from what Kiln already kept:
 * out/*.critic.json, jobs/log.jsonl, jobs/blockers.jsonl and jobs/calibration.jsonl. Every event is marked
 * "backfilled": true. The source files are only read. Running it again adds nothing.
 *
 *   node scripts/backfill-evidence.js [--root=<kiln folder>] [--dir=<evidence folder>] [--dry-run]
 *   npm run evidence:backfill
 *
 * --root reads another copy of a kiln folder; --dir (or KILN_JOBS_DIR) writes reviews.jsonl somewhere other than
 * <root>/jobs. --dry-run prints the counts without writing.
 */
import path from 'node:path';
import { ROOT, backfill, backfillEvents, evidenceFile, validateEvent } from '../src/evidence.js';

const flags = Object.fromEntries(process.argv.slice(2).filter((a) => a.startsWith('--')).map((a) => { const [k, v] = a.slice(2).split('='); return [k, v ?? true]; }));
const root = path.resolve(flags.root || ROOT);
const dir = flags.dir ? path.resolve(flags.dir) : process.env.KILN_JOBS_DIR ? path.resolve(process.env.KILN_JOBS_DIR) : path.join(root, 'jobs');

if (flags['dry-run']) {
  const events = backfillEvents(root), counts = {};
  for (const e of events) counts[e.type] = (counts[e.type] || 0) + 1;
  const bad = events.filter((e) => validateEvent(e).length);
  console.log(`Would write ${events.length} events to ${evidenceFile(dir)} (before skipping ones already there): ${JSON.stringify(counts)}; ${bad.length} would be refused.`);
} else {
  const { counts, refused } = backfill({ root, dir });
  console.log(`Backfilled into ${evidenceFile(dir)}: ${JSON.stringify(counts)}`);
  for (const r of refused) console.log(`  refused ${r.source} (${r.assetId}): ${r.problems.join('; ')}`);
  if (refused.length) process.exitCode = 1;
}
