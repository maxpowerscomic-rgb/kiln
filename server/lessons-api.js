/**
 * The app's lessons panel (viewer/main.js) reads GET /api/lessons (viewer/vite.config.js), which returns this: the
 * report of spec B8 (src/lessons.js lessonsReport) plus, per asset, the lesson set its jobs used. Read only.
 */
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './library.js';
import { lessonsReport } from '../src/lessons.js';
import { readReviews } from '../src/evidence.js';

export function lessonsPanelData({ dir, jobsDir, config } = {}) {
  let cfg = config; if (!cfg) { try { cfg = JSON.parse(fs.readFileSync(process.env.KILN_CONFIG || path.join(ROOT, 'kiln.config.json'), 'utf8')); } catch { cfg = {}; } }
  const events = readReviews({}, { dir: jobsDir }), rep = lessonsReport({ events, dir, config: cfg });
  // per asset: its latest event that names a lesson set, preferring one that also lists the lesson ids
  const byAsset = {}; for (const e of events) if (e.lessonSet && (e.lessonIds || !byAsset[e.assetId]?.lessonIds)) byAsset[e.assetId] = { lessonSet: e.lessonSet, lessonIds: e.lessonIds || null, time: e.time };
  return { ...rep, byAsset };
}
