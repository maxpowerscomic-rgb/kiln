/** How far the reviewer's score moves when it looks at the same thing again. */
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './cases.js';

const mean = (a) => a.reduce((s, v) => s + v, 0) / a.length;
/** { n, min, max, range, sd } of a list of numbers; sd is the sample standard deviation (n - 1), null for one value. */
export function spread(values) {
  const v = values.filter(Number.isFinite);
  if (!v.length) return { n: 0, min: null, max: null, range: null, sd: null };
  const m = mean(v), sd = v.length > 1 ? Math.sqrt(v.reduce((s, x) => s + (x - m) ** 2, 0) / (v.length - 1)) : null;
  return { n: v.length, min: Math.min(...v), max: Math.max(...v), range: Math.max(...v) - Math.min(...v), sd: sd === null ? null : +sd.toFixed(3) };
}
const summarize = (groups) => {
  const per = groups.map(([name, scores]) => ({ name, scores, ...spread(scores) })).filter((g) => g.n >= 2);
  return { cases: per, meanRange: per.length ? +mean(per.map((g) => g.range)).toFixed(2) : null, meanSd: per.length ? +mean(per.map((g) => g.sd)).toFixed(2) : null, maxRange: per.length ? Math.max(...per.map((g) => g.range)) : null };
};

/**
 * From result rows made by `kiln bench --tier=review --repeat=2` (or more): the same hand asset, looked at again. Anything else is
 * refused: rows of another tier, or a review-tier row with a single score, are not repeats of one thing.
 */
export function spreadFromResults(rows) {
  const bad = rows.filter((r) => r.tier !== 'review');
  if (bad.length) throw new Error(`spread needs review-tier results made with --repeat (same case, same asset state); this file has ${[...new Set(bad.map((r) => r.tier))].join(', ')} rows. For old history use --from-log.`);
  const by = new Map();
  for (const r of rows) if ((r.reviewScores?.length || 0) >= 1) by.set(r.case ?? r.assetId, [...(by.get(r.case ?? r.assetId) || []), ...r.reviewScores]);
  if (![...by.values()].some((v) => v.length >= 2)) throw new Error('spread needs review-tier results made with --repeat=2 or more: no case here was reviewed twice');
  return summarize([...by.entries()]);
}
/**
 * From jobs/log.jsonl, free: runs of `review` rows on the same asset with no create or edit of that asset between them AND each
 * within 60 minutes of the one before (the log is in time order). The log only knows about jobs: an edit made outside one (by
 * hand, in the app's Save) is invisible to it, so a pair may have seen different models, and the figures are an upper estimate.
 * Read only.
 */
export const LOG_GAP_MS = 60 * 60 * 1000;
export const LOG_CAVEAT = 'Edits made outside jobs (by hand, the app\'s Save) are invisible to the log, so a pair may have seen different models: treat these figures as an upper estimate of the reviewer\'s own noise.';
export function spreadFromLog(logRows) {
  const open = new Map(), groups = [];
  const close = (id) => { const g = open.get(id); if (g && g.scores.length >= 2) groups.push([id, g.scores]); open.delete(id); };
  for (const r of logRows) {
    if (r.kind === 'review') {
      const s = (r.scores || []).filter(Number.isFinite), at = Date.parse(r.time);
      if (!s.length) continue;
      const g = open.get(r.id);
      if (g && at - g.at > LOG_GAP_MS) close(r.id);            // an hour passed: not the same look any more
      const cur = open.get(r.id) || open.set(r.id, { scores: [], at }).get(r.id);
      cur.scores.push(s.at(-1)); cur.at = at;
    } else close(r.id);
  }
  for (const id of [...open.keys()]) close(id);
  return summarize(groups);
}
export const readLog = (file = path.join(ROOT, 'jobs', 'log.jsonl')) => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean) : []);

export function spreadLines(s, title) {
  if (!s.cases.length) return [`${title}: no case was reviewed twice, so there is no spread to report.`];
  return [title, ...(title.includes('log') ? [LOG_CAVEAT] : []), ...s.cases.map((c) => `  ${c.name.padEnd(24)} scores ${c.scores.join(', ').padEnd(16)} range ${c.range}  sd ${c.sd}`), `  mean range ${s.meanRange} points, mean sd ${s.meanSd}, widest range ${s.maxRange} (${s.cases.length} cases)`];
}
