// Golden tests: rebuilding these assets must give the same triangle count, bounds, part names, anchors, joints and
// material count as recorded in test/golden/<asset>.json. Re-record: npm run golden:update -- <asset>
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { ASSETS, assetSource, goldenFile, summarizeInTemp, diff, closeRenderer } from './golden-lib.js';

after(closeRenderer);

for (const asset of ASSETS) {
  test(`golden: ${asset}`, async () => {
    assert.ok(fs.existsSync(goldenFile(asset)), `no golden for ${asset}; record it with: npm run golden:update -- ${asset}`);
    const golden = JSON.parse(fs.readFileSync(goldenFile(asset), 'utf8'));
    const actual = await summarizeInTemp(assetSource(asset));
    assert.ok(actual.files.glb, 'GLB was not written');
    assert.ok(actual.files.contract, 'contract was not written');
    const d = diff(actual, golden);
    assert.equal(d.length, 0, `${asset} differs from test/golden/${asset}.json:\n  ${d.join('\n  ')}\n(if the change is intended: npm run golden:update -- ${asset})`);
  });
}

// The net must catch a real change: a copy of the barrel (in a temp folder; assets/ is not touched) made taller.
test('golden check fails when an asset changes size', async () => {
  const os = await import('node:os'), path = await import('node:path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kiln-golden-size-')), copy = path.join(dir, 'barrel.kiln.js');
  try {
    const src = fs.readFileSync(assetSource('barrel'), 'utf8');
    assert.match(src, /const H = 0\.2117,/, 'the barrel source changed; pick another line to edit in this test');
    fs.writeFileSync(copy, src.replace('const H = 0.2117,', 'const H = 0.30,'));
    const d = diff(await summarizeInTemp(copy), JSON.parse(fs.readFileSync(goldenFile('barrel'), 'utf8')));
    assert.ok(d.some((l) => l.startsWith('bounds.max[1]')), `expected a height difference, got: ${d.join('; ') || 'none'}`);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
