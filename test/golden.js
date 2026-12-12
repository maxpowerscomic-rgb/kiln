#!/usr/bin/env node
/**
 * node test/golden.js update [asset ...]                 re-record test/golden/<asset>.json (no names: all five)
 * node test/golden.js check  [asset ...]                 compare fresh builds with the goldens; exit 1 on a difference
 * node test/golden.js check  <asset> --source=<file>     build another source file (e.g. an edited copy in a temp
 *                                                        folder) and compare it with <asset>'s golden
 * npm scripts: npm run golden:update -- tb_buddy   /   npm run golden:check -- barrel --source=/tmp/x/barrel.kiln.js
 */
import fs from 'node:fs';
import { ASSETS, assetSource, goldenFile, summarizeInTemp, diff, closeRenderer, GOLDEN_DIR } from './golden-lib.js';

const [cmd, ...rest] = process.argv.slice(2);
const source = rest.find((a) => a.startsWith('--source='))?.slice('--source='.length);
const names = rest.filter((a) => !a.startsWith('--'));
const list = names.length ? names : ASSETS;
let failed = false;
try {
  for (const n of list) if (!ASSETS.includes(n)) throw new Error(`"${n}" has no golden; known: ${ASSETS.join(', ')}`);
  if (cmd === 'update') {
    if (source) throw new Error('update records from assets/ only; --source is for check');
    fs.mkdirSync(GOLDEN_DIR, { recursive: true });
    for (const n of list) {
      const s = await summarizeInTemp(assetSource(n));
      fs.writeFileSync(goldenFile(n), JSON.stringify(s, null, 2) + '\n');
      console.log(`recorded ${n}: ${s.triangles} tris, ${s.parts.length} parts, ${s.anchors.length} anchors, ${s.joints.length} joints, ${s.materials} materials`);
    }
  } else if (cmd === 'check') {
    if (source && list.length !== 1) throw new Error('--source needs exactly one asset name (whose golden to compare with)');
    for (const n of list) {
      const golden = JSON.parse(fs.readFileSync(goldenFile(n), 'utf8'));
      const d = diff(await summarizeInTemp(source || assetSource(n)), golden);
      if (d.length) { failed = true; console.log(`FAIL ${n}${source ? ` (source ${source})` : ''}\n  ${d.join('\n  ')}`); }
      else console.log(`ok   ${n}${source ? ` (source ${source})` : ''}`);
    }
  } else throw new Error('usage: node test/golden.js update|check [asset ...] [--source=file]');
} catch (e) { console.error(e.message); failed = true; }
await closeRenderer();
process.exit(failed ? 1 : 0);
