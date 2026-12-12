// F-622: stage estimates come from past jobs of the same stage, and a stage past its estimate is re-estimated from the time spent.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stageHistory, stageLeft } from '../server/agent.js';

const rows = [60, 120, 180, 600, 900].map((sec, i) => ({ models: { builder: i < 4 ? 'opus' : 'other' }, stages: [{ key: 'model', seconds: sec }, { key: 'review1', seconds: 20 + i }] }));
test('the estimate is the median of the same stage in past jobs (same builder model when 3 or more exist)', () => {
  assert.equal(stageHistory('model', { rows }).expect, 180);
  assert.deepEqual(stageHistory('model', { rows, model: 'opus' }).hist, [60, 120, 180, 600]);
  assert.equal(stageHistory('review', { rows }).expect, 22);
  assert.equal(stageHistory('model', { rows: [] }).hist.length, 0, 'no history: the typical value');
});
test('past its estimate a stage is re-estimated from the jobs that ran at least as long, never a small fixed number', () => {
  const s = { expect: 180, hist: [60, 120, 180, 600, 900] };
  assert.equal(stageLeft(s, 100), 80);
  assert.equal(stageLeft(s, 300), 600, 'longer jobs ran 600 and 900: median 900 minus 300 spent');
  assert.equal(stageLeft(s, 1000), 500, 'longer than any past job: half the time spent');
});
