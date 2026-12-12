// check(built) must keep returning exactly the errors and warnings it did before the measured checks (stage 3) were
// added, for the five golden assets. test/fixtures/check-baseline.json was recorded from the code at commit 537ae07.
// The new checks only add report.defects; with the default gates they add no error.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, ASSETS, assetSource } from './golden-lib.js';
import { buildAsset } from '../src/build.js';
import { check } from '../src/check.js';
import { makeContract } from '../src/contract.js';
import { gateReport, LIMITS } from '../src/gates.js';

const BASE = JSON.parse(fs.readFileSync(path.join(ROOT, 'test', 'fixtures', 'check-baseline.json'), 'utf8'));

for (const asset of ASSETS) {
  test(`${asset}: check.js errors and warnings unchanged; default gates add defects, not errors`, async () => {
    const built = await buildAsset(assetSource(asset), { timeline: false });
    const report = check(built);
    assert.deepEqual({ errors: report.errors, warnings: report.warnings }, BASE[asset]);
    const gated = gateReport(built, { ...report, errors: [...report.errors], warnings: [...report.warnings] }, { gates: { limits: LIMITS }, makeContract });
    assert.deepEqual(gated.errors, BASE[asset].errors, 'warn gates add no error');
    assert.ok(Array.isArray(gated.defects) && gated.defects.every((d) => d.gate === 'warn'));
    for (const w of BASE[asset].warnings) assert.ok(gated.defects.some((d) => d.warning === w) || !/no options|sliver|share a surface|entirely inside|floats apart|paper-thin|base sits|pivot is off/.test(w), `warning coded: ${w}`);
  });
}
