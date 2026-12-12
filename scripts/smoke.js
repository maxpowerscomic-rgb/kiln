#!/usr/bin/env node
/**
 * npm run smoke: first-run check that needs no browser. Builds one asset (barrel) with `kiln build --no-sheet` into
 * a temporary folder (KILN_OUT_DIR, KILN_CACHE_DIR; out/ is not touched), inspects the GLB with `kiln inspect`,
 * and checks the contract exists and agrees with the GLB. Exits non-zero on any failure.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ASSET = 'barrel';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kiln-smoke-'));
const env = { ...process.env, KILN_OUT_DIR: path.join(tmp, 'out'), KILN_CACHE_DIR: path.join(tmp, 'cache') };
const kiln = (...args) => spawnSync(process.execPath, [path.join(ROOT, 'bin/kiln.js'), ...args], { cwd: ROOT, env, encoding: 'utf8', timeout: 180000 });
const fail = (msg, r) => { console.error(`SMOKE FAILED: ${msg}`); if (r) console.error(`exit ${r.status}${r.signal ? ' signal ' + r.signal : ''}\n--- stdout\n${r.stdout}\n--- stderr\n${r.stderr}`); process.exitCode = 1; };

try {
  console.log(`node ${process.version} on ${process.platform}-${process.arch}; output in ${tmp}`);
  const t0 = Date.now(), b = kiln('build', ASSET, '--no-sheet');
  if (b.status !== 0) throw fail(`kiln build ${ASSET} --no-sheet`, b);
  const glb = path.join(env.KILN_OUT_DIR, ASSET + '.glb'), contractFile = path.join(env.KILN_OUT_DIR, ASSET + '.contract.json');
  if (!fs.existsSync(glb) || fs.statSync(glb).size < 100) throw fail(`no GLB at ${glb}`);
  if (!fs.existsSync(contractFile)) throw fail(`no contract at ${contractFile}`);
  console.log(`build ok in ${Date.now() - t0} ms: ${path.basename(glb)} ${fs.statSync(glb).size} bytes`);

  const i = kiln('inspect', glb);
  if (i.status !== 0) throw fail('kiln inspect', i);
  const info = JSON.parse(i.stdout), contract = JSON.parse(fs.readFileSync(contractFile, 'utf8'));
  const problems = [];
  if (!(info.tris > 0)) problems.push(`GLB has ${info.tris} triangles`);
  if (!(info.parts?.length > 0)) problems.push('GLB has no parts');
  if (!info.size?.every((v) => v > 0)) problems.push(`GLB size ${JSON.stringify(info.size)}`);
  if (contract.name !== ASSET) problems.push(`contract name is ${contract.name}`);
  if (contract.triangles !== info.tris) problems.push(`contract says ${contract.triangles} triangles, GLB has ${info.tris}`);
  if (contract.parts?.length !== info.parts.length) problems.push(`contract has ${contract.parts?.length} parts, GLB has ${info.parts.length}`);
  if (problems.length) throw fail(problems.join('; '));
  console.log(`inspect ok: ${info.tris} tris, ${info.parts.length} parts, size ${info.size.join(' x ')} m; contract matches`);
  console.log('smoke ok');
} catch (e) {
  if (e) fail(e.stack || String(e));
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
