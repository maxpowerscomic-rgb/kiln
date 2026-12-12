/**
 * The builder's lesson text, from the lesson store (src/lessons.js) instead of the REVIEW_LESSONS constant.
 * server/agent.js calls builderLessons(id) where it used to build the text from REVIEW_LESSONS. With set v1 and no
 * probation lessons (the default), the text is byte for byte what REVIEW_LESSONS gave (test/lessons.test.js). If the
 * store or the set cannot be read, the builder gets the frozen v1 text and the job log says so loudly: never an empty
 * checklist, never a failed job.
 *
 * A job registers itself (beginLessons) when it starts and ends (endLessons) when it is logged; what its builder prompts
 * carried is kept under its job id, for the evidence hook and the job log: lessonsUsed(jobId).
 */
import { selectLessons, frozenV1, setName, listSets } from '../src/lessons.js';

const used = new Map(), jobOf = new Map(), setOf = new Map();
/** Is this the name of a lesson set (a version or an alias)? */
export const knownSet = (name) => typeof name === 'string' && listSets().includes(setName(name) || '');
/** A job starts: remember its id for its asset, and the lesson set it asked for (kiln bench --lessons). An unknown set name is refused. */
export function beginLessons(id, jobId, set = null) {
  if (set != null && !knownSet(set)) throw new Error(`unknown lesson set "${set}" (sets: ${listSets().join(', ')})`);
  jobOf.set(id, jobId); if (set) setOf.set(jobId, set); else setOf.delete(jobId);
}
/** A job has been logged: forget what it used. */
export const endLessons = (jobId) => { used.delete(jobId); setOf.delete(jobId); for (const [id, j] of jobOf) if (j === jobId) jobOf.delete(id); };
/** What a job's builder prompts carried: { lessonSet, lessonIds, picks, due, expired, warning }, or null when it wrote none. */
export const lessonsUsed = (jobId) => used.get(jobId) || null;

/** The lesson text for an asset's builder prompt. style: the asset's style preset (styleOf(id).preset), config: kiln.config.json. */
export function builderLessons(id, { style = null, config = {}, dir, now } = {}) {
  const jobId = jobOf.get(id) ?? `asset:${id}`;
  let s;
  try { s = selectLessons({ style }, { config, dir, now, set: setOf.get(jobId) }); }
  catch (e) { s = { set: 'v1-frozen', text: frozenV1(style), ids: [], picks: [], due: [], expired: [], warning: `LESSON STORE PROBLEM: ${e.message}; the builder got the frozen v1 checklist` }; }
  if (s.warning) console.error(`kiln: ${s.warning}`);
  used.set(jobId, { lessonSet: s.set, lessonIds: s.ids, picks: s.picks, due: s.due, expired: s.expired, ...(s.warning && { warning: s.warning }) });
  return s.text;
}
