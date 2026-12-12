/**
 * kiln engine-check <id|all> [--engine=three|three-node|godot]   (docs/engine-check.md)
 *   three        a headless browser page: GLTFLoader and the shipped runtime, textures and all (needs Chrome, see src/browser.js)
 *   three-node   the same checks in Node with the textures stripped (no browser): for CI and `npm test`
 *   godot        `godot --headless --import` on a temp project holding the GLB, if godot is on the PATH (exit 3 when it is not)
 * Exit codes: 0 every check passed, 1 a check failed, 2 usage or build trouble, 3 the engine is not installed.
 * Unity and Unreal are not supported until one is installed and a game needs it.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const EXIT = { ok: 0, failed: 1, usage: 2, notInstalled: 3 };
export const ENGINES = ['three', 'three-node', 'godot'];
const assetOk = (id) => /^[A-Za-z0-9_-]{1,64}$/.test(id);

/** Build an asset's GLB and contract(s) into `dir` (a temp folder) with the CLI: the plain model, and the skinned one when it has a rig. */
export function buildFiles(id, dir, { rig = null, browser = true } = {}) {
  const kiln = (args) => spawnSync(process.execPath, [path.join(ROOT, 'bin', 'kiln.js'), ...args, '--no-sheet'], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, KILN_OUT_DIR: dir, KILN_INCREMENTAL: process.env.KILN_INCREMENTAL ?? '' } });
  const r = kiln(['build', id]); if (r.status !== 0 || !fs.existsSync(path.join(dir, id + '.glb'))) throw new Error(`building ${id} failed:\n${(r.stdout + r.stderr).split('\n').filter((l) => /ERROR|Error|FAIL/.test(l)).slice(0, 4).join('\n') || 'no output'}`);
  const models = [{ label: 'plain model', glb: id + '.glb', contract: id + '.contract.json' }];
  if (rig) { const q = kiln(['build', id, '--rig']); if (q.status !== 0 || !fs.existsSync(path.join(dir, id + '.rig.glb'))) throw new Error(`building ${id} --rig failed:\n${(q.stdout + q.stderr).split('\n').filter((l) => /ERROR|Error|FAIL|rig/.test(l)).slice(0, 4).join('\n')}`); models.push({ label: 'skinned model', glb: id + '.rig.glb', contract: id + '.rig.contract.json' }); }
  return models;
}
/** Whether an asset needs a texture bake (a browser) and whether it declares a rig, from an in-memory build. */
export async function inspectAsset(id) {
  const file = path.join(ROOT, 'assets', id + '.kiln.js'); if (!fs.existsSync(file)) throw new Error(`no asset "${id}"`);
  const { buildAsset } = await import('./build.js'), { rigSpec } = await import('./rig.js'), built = await buildAsset(file, { timeline: false, breakable: false, cache: false });
  return { baked: !!(built.baked || built.cardAtlas), rigged: !!rigSpec(built) };
}

// ------------------------------------------------------------------ Node mode
/** What a game's GLTFLoader does in Node: the GLB from disk, its textures stripped (Node has no image decoder), parsed by three. */
export async function nodeLoaderFor(dir) {
  const { NodeIO } = await import('@gltf-transform/core'), { ALL_EXTENSIONS } = await import('@gltf-transform/extensions'), { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js');
  return { async loadAsync(file) {
    const io = new NodeIO().registerExtensions(ALL_EXTENSIONS), doc = await io.read(path.join(dir, file));
    for (const t of doc.getRoot().listTextures()) t.dispose();
    const bin = await io.writeBinary(doc), loader = new GLTFLoader();
    return new Promise((res, rej) => loader.parse(bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength), '', res, rej));
  } };
}
/** Run the checks on the models in `dir` in Node. `edit(contract, which)` may change a contract first (the tests break one on purpose). */
export async function runNode(models, dir, { edit = null } = {}) {
  const THREE = await import('three'), { checkModel } = await import('./enginecheck-core.js'), loader = await nodeLoaderFor(dir), out = [];
  for (const m of models) { const contract = JSON.parse(fs.readFileSync(path.join(dir, m.contract), 'utf8')); if (edit) edit(contract, m.label); out.push({ label: m.label, results: await checkModel({ contract, loader, THREE, textures: false }) }); }
  return out;
}

// ------------------------------------------------------------------ browser mode
const PAGE = (models) => `<!doctype html><meta charset="utf-8"><title>Kiln engine check</title><pre id="log"></pre>
<script type="importmap">{ "imports": { "three": "/node_modules/three/build/three.module.js", "three/addons/": "/node_modules/three/examples/jsm/" } }</script>
<script type="module">
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { checkModel } from '/src/enginecheck-core.js';
import { attachFx } from '/src/fx/runtime.js';
const loader = { loadAsync: (f) => new GLTFLoader().loadAsync('/out/' + f) }, out = [];
try {
  for (const m of ${JSON.stringify(models)}) {
    const contract = await (await fetch('/out/' + m.contract)).json(), results = await checkModel({ contract, loader, THREE, textures: true });
    // the effects runtime attaches to the loaded model without throwing
    if ((contract.effects || []).length) { try { const gl = await loader.loadAsync(contract.files.model); const fx = attachFx(gl.scene); results.push({ name: 'effects runtime (src/fx/runtime.js): attachFx starts every effect', ok: !!fx, skipped: false, detail: '' }); } catch (e) { results.push({ name: 'effects runtime (src/fx/runtime.js): attachFx starts every effect', ok: false, skipped: false, detail: String(e.message || e) }); } }
    out.push({ label: m.label, results });
  }
} catch (e) { out.push({ label: 'page', results: [{ name: 'the check page ran', ok: false, detail: String(e.stack || e) }] }); }
window.__engineCheck = out;
</script>`;
export async function runBrowser(models, dir) {
  const { chromium } = await import('playwright-core'), { launchBrowser } = await import('./browser.js');
  const types = { '.js': 'text/javascript', '.json': 'application/json', '.glb': 'model/gltf-binary', '.html': 'text/html', '.png': 'image/png', '.jpg': 'image/jpeg' };
  const server = http.createServer((req, res) => {
    const u = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (u === '/') { res.writeHead(200, { 'content-type': 'text/html' }); return res.end(PAGE(models)); }
    const f = path.resolve(u.startsWith('/out/') ? path.join(dir, u.slice(5)) : path.join(ROOT, u));
    if (!(f.startsWith(path.resolve(dir) + path.sep) || f.startsWith(path.join(ROOT, 'src') + path.sep) || f.startsWith(path.join(ROOT, 'runtime') + path.sep) || f.startsWith(path.join(ROOT, 'node_modules', 'three') + path.sep))) { res.writeHead(403); return res.end(); }
    fs.readFile(f, (e, b) => { if (e) { res.writeHead(404); return res.end(); } res.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' }); res.end(b); });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  let browser; try {
    browser = await launchBrowser(chromium);
    const page = await browser.newPage(), errors = []; page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.waitForFunction(() => window.__engineCheck, null, { timeout: 120000 });
    const res = await page.evaluate(() => window.__engineCheck);
    if (errors.length) res.push({ label: 'page', results: [{ name: 'no uncaught errors in the page', ok: false, detail: errors[0] }] });
    return res;
  } finally { await browser?.close().catch(() => {}); server.close(); }
}

// ------------------------------------------------------------------ Godot
/** The godot executable on the PATH, or null. */
export function findGodot(env = process.env) {
  for (const dir of String(env.PATH || '').split(path.delimiter)) for (const n of ['godot', 'godot4', 'Godot']) { const f = path.join(dir, n); try { if (fs.statSync(f).isFile()) return f; } catch { /* not here */ } }
  return null;
}
export const GODOT_MISSING = 'Godot is not installed (no `godot` on the PATH); install it or skip. kiln engine-check --engine=godot exits with code 3 until it is.';
/** godot --headless --import on a temp project holding the GLB: ERROR lines in its output are failures. */
export function runGodot(glbFiles, { env = process.env } = {}) {
  const godot = findGodot(env); if (!godot) return { missing: true };
  const proj = fs.mkdtempSync(path.join(os.tmpdir(), 'kiln-godot-'));
  try {
    fs.writeFileSync(path.join(proj, 'project.godot'), 'config_version=5\n[application]\nconfig/name="kiln-engine-check"\n');
    for (const f of glbFiles) fs.copyFileSync(f, path.join(proj, path.basename(f)));
    const r = spawnSync(godot, ['--headless', '--path', proj, '--import'], { encoding: 'utf8', timeout: 180000, env });
    const lines = (r.stdout + '\n' + r.stderr).split('\n').map((l) => l.trim()).filter(Boolean), errors = lines.filter((l) => /^(ERROR|SCRIPT ERROR|USER ERROR)|Failed to|cannot import/i.test(l));
    const imported = glbFiles.map((f) => fs.existsSync(path.join(proj, path.basename(f) + '.import')));
    return { missing: false, godot, status: r.status, errors, imported, results: glbFiles.map((f, i) => ({ name: `godot imports ${path.basename(f)}`, ok: r.status === 0 && !errors.length && imported[i], detail: errors[0] || (imported[i] ? '' : 'no .import file was written') })) };
  } finally { fs.rmSync(proj, { recursive: true, force: true }); }
}

// ------------------------------------------------------------------ output
export function table(all) {
  const lines = []; let fail = 0, pass = 0, skip = 0;
  for (const a of all) {
    lines.push(`${a.id}${a.note ? '  (' + a.note + ')' : ''}`);
    for (const m of a.models || []) { if (m.label) lines.push(`  ${m.label}`); for (const r of m.results) { const tag = r.skipped ? 'skip' : r.ok ? 'ok  ' : 'FAIL'; if (r.skipped) skip++; else if (r.ok) pass++; else fail++; lines.push(`    ${tag}  ${r.name}${r.detail ? ' - ' + r.detail : ''}`); } }
  }
  lines.push(`${pass} passed, ${fail} failed, ${skip} skipped`);
  return { text: lines.join('\n'), pass, fail, skip };
}

/** Check one or more assets. Returns { all, exit }. log: where lines go. */
export async function engineCheck(ids, { engine = 'three', log = console.log, edit = null } = {}) {
  if (!ENGINES.includes(engine)) throw Object.assign(new Error(`--engine is one of ${ENGINES.join(', ')} (Unity and Unreal are not supported)`), { exit: EXIT.usage });
  if (engine === 'godot' && !findGodot()) { log(GODOT_MISSING); return { all: [], exit: EXIT.notInstalled }; }
  for (const id of ids) if (!assetOk(id)) throw Object.assign(new Error(`"${id}" is not an asset name`), { exit: EXIT.usage });
  const all = [];
  for (const id of ids) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kiln-engine-'));
    try {
      const info = await inspectAsset(id);
      if (info.baked && engine === 'three-node') { all.push({ id, note: 'skipped: needs a texture bake (a browser); use --engine=three', models: [] }); continue; }
      const models = buildFiles(id, dir, { rig: info.rigged });
      if (engine === 'godot') { const g = runGodot(models.map((m) => path.join(dir, m.glb))); all.push({ id, models: [{ label: `godot ${path.basename(g.godot || '')}`, results: g.results }] }); continue; }
      const res = engine === 'three-node' ? await runNode(models, dir, { edit }) : await runBrowser(models, dir);
      all.push({ id, models: res });
    } catch (e) { all.push({ id, models: [{ label: '', results: [{ name: 'the check ran', ok: false, detail: e.message.replace(/\s*\n\s*/g, ' ').trim() }] }] }); }
    finally { fs.rmSync(dir, { recursive: true, force: true }); }
  }
  const t = table(all); log(t.text);
  return { all, exit: t.fail ? EXIT.failed : EXIT.ok };
}

export async function main(args, flags = {}) {
  const engine = flags.engine === undefined ? 'three' : String(flags.engine);
  let ids = args;
  if (ids[0] === 'all') ids = fs.readdirSync(path.join(ROOT, 'assets')).filter((f) => f.endsWith('.kiln.js') && !f.startsWith('_')).map((f) => f.replace('.kiln.js', '')).sort();
  try {
    if (!ids.length && engine !== 'godot') throw Object.assign(new Error('usage: kiln engine-check <asset|all> [--engine=three|three-node|godot]'), { exit: EXIT.usage });
    const r = await engineCheck(ids, { engine }); process.exitCode = r.exit; } catch (e) { console.error('engine-check: ' + e.message); process.exitCode = e.exit ?? EXIT.usage; }
}
