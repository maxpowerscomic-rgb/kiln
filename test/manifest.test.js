// Third-party manifest (third_party/manifest.json, src/manifest.js): the real file is valid, its paths exist, and the
// validator refuses rows with no licence or no check date (and the other rules in the plan, stage 1.3).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { ROOT } from './golden-lib.js';
import { validateManifest, validateRow, realDate } from '../src/manifest.js';

const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'third_party', 'manifest.json'), 'utf8'));
const TODAY = '2026-12-09';
const good = () => structuredClone(manifest.rows.find((r) => r.id === 'kaykit-adventurers-1.0'));
const bad = (row, re, msg) => { const p = validateManifest({ manifestVersion: 1, rows: [row] }, { today: TODAY }); assert.ok(p.some((x) => re.test(x)), `${msg}: ${p.join('; ')}`); };

test('manifest: the real manifest is valid', () => {
  assert.deepEqual(validateManifest(manifest), []);
  const ids = manifest.rows.map((r) => r.id);
  assert.ok(ids.includes('kaykit-adventurers-1.0'));
  for (const dep of Object.keys(JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).dependencies)) assert.ok(manifest.rows.some((r) => r.kind === 'code' && r.name.startsWith(dep + ' ')), `a row for ${dep}`);
});


test('manifest: files and licence texts it names exist where they can be checked', () => {
  for (const r of manifest.rows) {
    for (const f of r.filesInRepo) {
      // a file git ignores (audio/*.mp3) may be missing on a fresh clone; anything else must be there
      const ignored = spawnSync('git', ['check-ignore', '-q', f], { cwd: ROOT }).status === 0;
      assert.ok(fs.existsSync(path.join(ROOT, f)) || ignored, `${r.id}: ${f} exists`);
    }
    if (r.kind === 'code' && r.licenceTextReadAt?.startsWith('node_modules/')) assert.ok(fs.existsSync(path.join(ROOT, r.licenceTextReadAt)), `${r.id}: ${r.licenceTextReadAt}`);
  }
});

test('manifest: a row with no licence is refused', () => {
  for (const v of [undefined, '', '   ', null, 5]) { const r = good(); if (v === undefined) delete r.licenceId; else r.licenceId = v; bad(r, /licenceId/, `licenceId ${JSON.stringify(v)}`); }
  const r = good(); r.licenceTextReadAt = null; bad(r, /known licence needs licenceTextReadAt/, 'known licence, no text location');
  const u = good(); u.licenceId = 'unknown'; u.licenceTextReadAt = null; assert.deepEqual(validateRow(u, TODAY), [], 'unknown with null is allowed');
});

test('manifest: a row with no check date, or a wrong one, is refused', () => {
  const r = good(); delete r.dateChecked; bad(r, /missing field dateChecked/, 'no date');
  for (const v of ['', null, '2026-13-01', '2026-02-30', '09/12/2026', '2026-12-10', '2099-01-01']) { const x = good(); x.dateChecked = v; bad(x, /dateChecked/, `date ${v}`); }
  assert.ok(realDate('2024-02-29') && !realDate('2025-02-29'));
});

test('manifest: the other rules (ids, fields, paths)', () => {
  const a = good(), b = good();
  assert.ok(validateManifest({ manifestVersion: 1, rows: [a, b] }, { today: TODAY }).some((x) => /duplicate id/.test(x)));
  for (const k of ['id', 'name', 'kind', 'sourceUrl', 'checkedBy', 'outputMaySell', 'filesInRepo', 'usedFor', 'licenceTextReadAt']) { const r = good(); delete r[k]; bad(r, new RegExp(`missing field ${k}`), k); }
  const k = good(); k.kind = 'spell'; bad(k, /kind must be/, 'kind');
  const s = good(); s.outputMaySell = 'maybe'; bad(s, /outputMaySell/, 'sell');
  for (const f of ['../x.glb', 'a/../b', '/abs/x', '~/x', 'https://x/y']) { const r = good(); r.filesInRepo = [f]; bad(r, /repo-relative/, f); }
  const e = good(); e.extra = 1; bad(e, /unknown field/, 'unknown field');
  assert.ok(validateManifest({ rows: [] }).length === 1);
});
