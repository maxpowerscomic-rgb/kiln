/**
 * Extra fields for the jobs/log.jsonl row a job writes when it ends (server/agent.js). Additive: rows written before
 * stage 3 do not have them, and no existing field changes. Each run in `runs` already names its model.
 *   kilnCommit  short git hash of the Kiln checkout, read once when the server starts ("unknown" without git)
 *   lessonSet, lessonIds  the lesson set and the lessons the builder's prompt carried (stage 6), or null
 *   stageCost   cost in USD by stage, summed over the job's runs (research includes the classify step, review its JSON
 *               repair); "other" is cost the job counted outside its runs (the builder's questions to the reviewer)
 */
import { execFileSync } from 'node:child_process';
import { ROOT } from './library.js';
import { lessonsUsed } from './lesson-prompt.js';
import { firstDraftRecord } from './first-drafts.js';
import { agentsOf } from './adapters/index.js';

export function readCommit(root = ROOT) {
  try { return execFileSync('git', ['-C', root, 'rev-parse', '--short', 'HEAD'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 3000 }).trim() || 'unknown'; } catch { return 'unknown'; }
}
export const KILN_COMMIT = readCommit();

const STAGE = { classify: 'research', research: 'research', brief: 'brief', model: 'model', edit: 'edit', revise: 'revise', fix: 'fix', review: 'review', repair: 'review', judge: 'judge', look: 'look' };

/** Pure: the extra fields for a job's log row. */
export function logExtras(job, commit = KILN_COMMIT) {
  const stageCost = {};
  for (const r of job.runs || []) { const k = STAGE[r.key] || r.key || 'other'; stageCost[k] = +((stageCost[k] || 0) + (r.costUsd || 0)).toFixed(4); }
  const other = +((job.cost || 0) - Object.values(stageCost).reduce((a, b) => a + b, 0)).toFixed(4);
  if (other > 0.0001) stageCost.other = other;
  const l = job.jobId ? lessonsUsed(job.jobId) : null;   // stage 6: the lesson set and lesson ids the builder's prompt carried (null when no Claude builder ran)
  return { kilnCommit: commit, stageCost, lessonSet: l?.lessonSet ?? null, lessonIds: l?.lessonIds ?? null, ...(l?.due?.length && { lessonsDue: l.due }), ...(l?.warning && { lessonsWarning: l.warning }), ...(firstDraftRecord(job) && { firstDraft: firstDraftRecord(job) }), ...(agentsOf(job.runs) && { agents: agentsOf(job.runs) }) };   // agents (stage 9 H1): provider, model and version per role   // firstDraft (stage 7): which first-draft parts were on, exemplar ids shown, candidates   // lessonsDue: lessons due for review or overdue (still in use)
}
