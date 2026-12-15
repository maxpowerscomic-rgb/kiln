#!/usr/bin/env node
/**
 * Kiln MCP server (stdio).
 *
 * Gives any MCP client typed tools for Kiln and returns contact sheets as images.
 * The headless renderer (Chrome, via src/render.js) is launched on the first render
 * and kept warm, so a build-and-look costs a couple of seconds instead of about ten.
 * Geometry builds run in a child process (`node bin/kiln.js build <asset> --no-sheet`)
 * so the WASM kernel's memory is thrown away after every build.
 *
 * stdout carries MCP protocol messages only. Everything else goes to stderr.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { makePaths } from './paths.js';

// Nothing but the transport may write to stdout: send stray console output to stderr.
for (const k of ['log', 'info', 'debug']) console[k] = (...a) => console.error(...a);
const log = (msg) => process.stderr.write(`[kiln-mcp] ${msg}\n`);

// The kiln folder. KILN_MCP_ROOT points the server at another folder with the same layout (assets/, out/, notes/,
// versions/): the path tests use a temp folder so they never touch the real one. Unset, it is this kiln folder.
// With it set, builds write to <root>/out (KILN_OUT_DIR for the child) unless KILN_OUT_DIR is set already.
const CODE_ROOT = fs.realpathSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'));
const ROOT = process.env.KILN_MCP_ROOT ? fs.realpathSync(path.resolve(process.env.KILN_MCP_ROOT)) : CODE_ROOT;
const P = makePaths(ROOT);
const { WORKSPACE, ASSETS, OUT, NOTES, contained, assetName, assetPath, listAssetNames, guardAsset, guardFiles, existingAsset, glbPath, kilnFile, referenceOf } = P;
const KILN_BIN = path.join(CODE_ROOT, 'bin', 'kiln.js');
// src/versions.js always uses this kiln folder's versions/, so with another root the version tools refuse to run
// (after the path checks) rather than touch the real history.
const versionsHere = () => { if (ROOT !== CODE_ROOT) throw new Error(`Versions are not available when KILN_MCP_ROOT points away from ${CODE_ROOT}.`); };
const BUILD_ENV = process.env.KILN_MCP_ROOT && !process.env.KILN_OUT_DIR ? { ...process.env, KILN_OUT_DIR: OUT } : process.env;

const DEFAULT_VIEWS = '3/4,front,side,top', DEFAULT_CELL = 300;
const VIEW_NAMES = ['3/4', 'front', 'side', 'top', 'back', 'low', 'wire', 'silhouette', 'parts', 'close'];
const VIEW_RE = new RegExp(`^(${VIEW_NAMES.join('|')})(@(\\d+\\.?\\d*|\\.\\d+)(x(\\d+\\.?\\d*|\\.\\d+))?)?$`);
const MAX_VIEWS = 12, MAX_SOURCE_BYTES = 1024 * 1024;
const BUILD_TIMEOUT_MS = +(process.env.KILN_MCP_BUILD_TIMEOUT_MS || 120_000);
const MOTION_TIMEOUT_MS = +(process.env.KILN_MCP_MOTION_TIMEOUT_MS || 300_000);   // kiln_motion: one browser, every clip
const CLIP_RE = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;                                   // clip names, as src/clips.js allows them
const IDLE_MS = +(process.env.KILN_MCP_IDLE_MS ?? 10 * 60_000);    // close Chrome after this long unused; 0 = never
const RECYCLE_AFTER = +(process.env.KILN_MCP_RECYCLE_AFTER || 100); // relaunch Chrome after this many renders

// ---------------------------------------------------------------- paths (rules in mcp/paths.js)

function parseViews(views) {
  const list = String(views ?? DEFAULT_VIEWS).split(',').map((v) => v.trim()).filter(Boolean);
  if (!list.length) throw new Error('No views given.');
  if (list.length > MAX_VIEWS) throw new Error(`Too many views (${list.length}); the limit is ${MAX_VIEWS}.`);
  for (const v of list) if (!VIEW_RE.test(v)) throw new Error(`Unknown view "${v}". Views: ${VIEW_NAMES.join(', ')}; add @f to aim at fraction f of the height (zoom 3) or @fxz for zoom z, e.g. "3/4@0.88x4".`);
  return list;
}

// ---------------------------------------------------------------- one job at a time

// The renderer is a single page and builds share out/, so tool calls run strictly in order.
let queue = Promise.resolve();
const serial = (fn) => { const run = queue.then(fn, fn); queue = run.catch(() => {}); return run; };

// ---------------------------------------------------------------- warm renderer

let renderMod = null, renders = 0, idleTimer = null, closing = false;
const loadRender = async () => (renderMod ??= await import('../src/render.js'));
const LOST = /has been closed|browser closed|crash|disconnected|timeout|net::ERR/i;

async function closeRenderer(why) {
  if (!renderMod) return;
  try { await renderMod.closeBrowser(); if (why) log(`renderer closed (${why})`); } catch (e) { log('closing the renderer failed: ' + e.message); }
  renders = 0;
}

/** Run fn(renderModule) against the warm browser; if the browser has died, relaunch once and retry. */
async function withRenderer(fn) {
  const r = await loadRender();
  clearTimeout(idleTimer);
  try {
    try { return await fn(r); } catch (e) {
      if (closing || !LOST.test(String(e?.message))) throw e;
      log('renderer lost, relaunching: ' + String(e.message).split('\n')[0]);
      await closeRenderer();
      return await fn(r);
    }
  } finally {
    if (++renders >= RECYCLE_AFTER) await closeRenderer(`recycled after ${RECYCLE_AFTER} renders`);
    if (IDLE_MS > 0 && !closing) { idleTimer = setTimeout(() => serial(() => closeRenderer('idle')), IDLE_MS); idleTimer.unref(); }
  }
}

// ---------------------------------------------------------------- builds (child process)

const children = new Set();
const GLB_LINE = /^ {2}glb {3}(.+)\n/m;

/**
 * Run `node bin/kiln.js build <file> --no-sheet` (plus `--rig` for the skinned model). The CLI prints the "glb" line
 * last, after the GLB and report are on disk, and then spends ~0.6 s loading Playwright just to close a browser it
 * never opened; so this resolves as soon as that line arrives and lets the child finish on its own.
 */
const runBuild = (file, extra = []) => runKiln(['build', file, '--no-sheet', ...extra], { early: GLB_LINE });
/** Run `node bin/kiln.js <args>`; resolves { code, out, err } when it exits (or, with `early`, when stdout matches it). */
function runKiln(args, { early = null, timeout = BUILD_TIMEOUT_MS } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [KILN_BIN, ...args], { cwd: CODE_ROOT, env: BUILD_ENV, stdio: ['ignore', 'pipe', 'pipe'] });
    children.add(child);
    let out = '', err = '', settled = false;
    const finish = (code) => { if (!settled) { settled = true; resolve({ code, out, err }); } };
    const timer = setTimeout(() => { err += `\n${args[0] === 'build' ? 'Build' : 'kiln ' + args[0]} timed out after ${timeout} ms.`; child.kill('SIGKILL'); }, timeout);
    child.stdout.on('data', (d) => { out += d; if (early && early.test(out)) finish(null); });
    child.stderr.on('data', (d) => { err += d; });
    child.on('error', (e) => { clearTimeout(timer); children.delete(child); if (!settled) { settled = true; reject(e); } });
    child.on('close', (code) => { clearTimeout(timer); children.delete(child); finish(code); });
  });
}

async function buildAsset(name, { rig = false, only, acceptChanges = false } = {}) {
  const file = existingAsset(name), t0 = Date.now();
  const { code, out, err } = await runBuild(file, [...(rig ? ['--rig'] : []), ...(only ? [`--only=${only.join(',') || 'none'}`] : []), ...(acceptChanges ? ['--accept-changes'] : [])]);
  const m = GLB_LINE.exec(out);
  if (!m) {
    const why = (err || out).split('\n').filter((l) => !/^\s+at .*node:internal/.test(l)).join('\n').trim();   // drop Node's own stack frames
    throw new Error(`Build of "${name}" failed${code != null ? ` (exit ${code})` : ''}:\n${why || '(no output)'}`);
  }
  const reportFile = kilnFile(m[1].replace(/\.glb$/, '.report.json'));
  const report = JSON.parse(fs.readFileSync(reportFile, 'utf8'));
  return { report, reportFile, buildMs: Date.now() - t0 };
}

// ---------------------------------------------------------------- sheets and reports

/** Render the asset's sheet (reference row underneath when it has one). Mutates report.sheet / report.match. */
async function renderAssetSheet(report, { views, cell, score }) {
  const glb = kilnFile(report.glb);
  if (!fs.existsSync(glb)) throw new Error(`Model not built yet: ${glb}`);
  const rows = [{ label: report.name, glb, stats: report }];
  const { ref, warning } = referenceOf(report);
  if (ref) rows.push({ label: 'reference: ' + path.basename(ref), glb: ref });
  const sheetFile = contained(path.join(/[\\/]failed$/.test(path.dirname(glb)) ? path.dirname(glb) : OUT, assetName(report.name) + (report.rig ? '.rig.sheet.png' : '.sheet.png')));   // report.name comes from the asset's meta
  report.sheet = await withRenderer((r) => r.renderSheet(rows, sheetFile, { views, cell }));
  if (ref && score) report.match = await withRenderer((r) => r.matchScore(glb, ref));
  return { sheet: report.sheet, warning };
}

/** The same text the CLI prints after a build. */
function formatReport(r) {
  const L = [];
  L.push(`${r.errors.length ? 'FAIL' : 'ok'}  ${r.name}: ${r.tris} tris (budget ${r.budget}), ${r.parts} parts, size ${r.size.join(' x ')} m`);
  for (const p of r.partList || []) L.push(`      ${p.name.padEnd(16)} ${String(p.tris).padStart(5)} tris  ${p.swatch}${p.finish && p.finish !== 'standard' ? '  [' + p.finish + ']' : ''}${p.voxel ? '  voxel ' + p.voxel : ''}`);
  for (const e of r.effects || []) L.push(`      fx ${e.type} at ${e.at.join(', ')} size ${e.size}`);
  if (r.rig) {
    L.push(`      rig: ${r.rig.skins} skin, ${r.rig.joints} joints, ${r.rig.skinnedPrimitives} skinned meshes, ${r.rig.vertices} vertices (one bone each: ${r.rig.oneBonePerVertex}, weights sum to 1: ${r.rig.weightsSumToOne}, rest pose matches mesh: ${r.rig.restMatchesMesh}, no loops: ${r.rig.noCycles})`);
    for (const l of r.rig.tree || []) L.push('        ' + l);
    L.push(`      anchors: ${Object.entries(r.rig.anchors || {}).map(([a, b]) => a + ' -> ' + b).join(', ') || 'none'}`);
    for (const c of r.rig.checks || []) L.push('      ok    ' + c);
    for (const c of r.rig.clips || []) L.push(`      clip  ${c.name}: ${c.duration} s${c.loop ? ', loops' : ''}, bones ${c.bones.join(', ')}`);
  }
  if (r.match) L.push(`  match ${r.match.score}/100 vs reference  (silhouette overlap: ${Object.entries(r.match.views).map(([k, v]) => k + ' ' + v + '%').join(', ')}; triangles ${r.match.triRatio}x)`);
  for (const e of r.errors) L.push('  ERROR ' + e);
  for (const w of r.warnings || []) L.push('  warn  ' + w);
  for (const l of r.watchLines || []) L.push('  ' + l);
  L.push(`  glb   ${r.glb}`);
  if (r.sheet) L.push(`  sheet ${r.sheet}`);
  return L.join('\n');
}

const text = (t) => ({ type: 'text', text: t });
function image(file) {
  const buf = fs.readFileSync(file);
  const dims = buf.length > 24 ? `${buf.readUInt32BE(16)}x${buf.readUInt32BE(20)}` : '?';
  return { block: { type: 'image', data: buf.toString('base64'), mimeType: 'image/png' }, dims, bytes: buf.length };
}

/** Build, render the sheet, score against the reference, save the report: what `kiln build` does. */
async function buildAndLook(name, { views, cell, rig = false, only, acceptChanges = false }, extraLines = []) {
  const viewList = parseViews(views);
  const { report, reportFile, buildMs } = await buildAsset(name, { rig, only, acceptChanges });
  // a rig build with errors writes its report but no model: say why, with nothing to draw
  if (rig && report.errors.length) return { content: [text([formatReport(report), ...extraLines, `  no sheet: the rig build failed (build ${buildMs} ms)`].join('\n'))], isError: true };
  const t1 = Date.now();
  const { sheet, warning } = await renderAssetSheet(report, { views: viewList, cell, score: true });
  const renderMs = Date.now() - t1;
  fs.writeFileSync(kilnFile(reportFile), JSON.stringify(report, null, 2));
  const img = image(sheet);
  const lines = [formatReport(report)];
  if (warning) lines.push('  warn  ' + warning);
  lines.push(...extraLines, `  views ${viewList.join(',')}  (sheet ${img.dims} px; build ${buildMs} ms, render ${renderMs} ms)`);
  return { content: [text(lines.join('\n')), img.block], isError: report.errors.length > 0 || undefined };
}

// ---------------------------------------------------------------- server

// Stated in every tool that runs asset code. See docs/security.md.
const RUNS_CODE = 'An asset file (.kiln.js) is a program: building it runs its JavaScript on this machine with the user\'s permissions, and it can read or write any file the user can. Only build asset files you wrote or have read; building one from someone else is running their code.';

const server = new McpServer(
  { name: 'kiln', version: '0.1.0' },
  {
    instructions: [
      'Kiln builds small JavaScript asset files (assets/<name>.kiln.js) into game-ready GLB models and renders contact sheets so you can look at the result.',
      'Typical loop: kiln_list_assets, kiln_read_asset, then kiln_write_asset (writes the source, builds, and returns the report and the sheet in one call). Use kiln_snapshot before a risky rewrite and kiln_restore to go back.',
      'Trust: ' + RUNS_CODE + ' The path rules (asset names, files inside the kiln folder, GLBs inside the workspace) limit what a tool call can name; they do not limit what the asset code does. kiln_build, kiln_motion, kiln_write_asset and kiln_restore run asset code; no tool calls a paid API.',
      'Units are metres, +Y is up, models face +Z. Read the "match" line and compare your row with the reference row on the sheet. kiln_palette shows the swatch names; kiln_profile gives a reference model\'s width at each height.',
      `Views: ${VIEW_NAMES.join(', ')}. "view@f" aims at fraction f of the height with 3x zoom, "view@fxz" sets zoom z (e.g. "3/4@0.88x4"). Default sheet is "${DEFAULT_VIEWS}" at cell ${DEFAULT_CELL}; ask for more views or a larger cell only when you need the detail.`,
    ].join('\n'),
  },
);

const viewsArg = z.string().max(400).optional().describe(`Comma-separated views, e.g. "3/4,front,side@0.8x4". Names: ${VIEW_NAMES.join(', ')}. "view@f" aims at fraction f of the model's height with 3x zoom; "view@fxz" uses zoom z. Default "${DEFAULT_VIEWS}".`);
const cellArg = z.number().int().min(64).max(1024).optional().describe(`Pixel size of each square image on the sheet. Default ${DEFAULT_CELL}. Larger cells cost more image tokens.`);
const assetArg = z.string().describe('Asset name: the file name in assets/ without ".kiln.js" (letters, digits, _ and - only), e.g. "barrel".');
const glbArg = z.string().describe(`Path to a .glb file. Absolute, or relative to the kiln folder (e.g. "out/barrel.glb", "versions/barrel/v001/model.glb"). Must be under ${WORKSPACE}.`);

/** Register a tool whose handler runs in the serial queue and reports failures as tool errors. */
function tool(name, config, handler) {
  server.registerTool(name, config, (args) => serial(async () => {
    const t0 = Date.now();
    try {
      const res = await handler(args || {});
      log(`${name} ${Date.now() - t0} ms`);
      return res;
    } catch (e) {
      log(`${name} failed after ${Date.now() - t0} ms: ${e.message}`);
      return { content: [text(`kiln: ${e.message}`)], isError: true };
    }
  }));
}

import {guide,milestones} from '../src/milestones.js';
let preferences={};
tool('kiln_milestone',{
 title:'Refresh character tools for this milestone',
 description:'Call at each character milestone. Returns MCP commands, core techniques and installed recipes. Focus describes the current goal. Prefer and later reorder matching IDs for this connection. Empty arrays reset them.',
 inputSchema:{stage:z.enum(milestones),focus:z.string().max(180).optional(),
 prefer:z.array(z.string().max(64)).max(16).optional(),later:z.array(z.string().max(64)).max(16).optional(),
 sort:z.enum(['relevance','name','category']).optional()}
},async args=>{
 for(const k of ['prefer','later','sort'])if(args[k]!==undefined)preferences[k]=args[k];
 return {content:[text(JSON.stringify(guide({...preferences,...args},contained(path.join(ROOT,'extensions')))))]};
});

tool('kiln_capabilities', {
  title: 'Find construction tools and project extensions',
  description: 'Rank installed JSON components and core techniques. Returns examples and parameter names without running asset code.',
  inputSchema: { query: z.string().max(300), limit: z.number().int().min(1).max(10).optional() },
}, async ({query,limit})=>{
  const {capabilities}=await import('../src/capabilities.js');
  return {content:[text(JSON.stringify(capabilities(query,contained(path.join(ROOT,'extensions')),limit)))]};
});

// One draft per stdio connection. The tool queue serializes access. Only
// JSON recipes reach this handler, never executable native asset paths.
let draftSession,draftDir;
function closeDraft(){
  if(draftDir)fs.rmSync(draftDir,{recursive:true,force:true});
  draftSession=draftDir=undefined;
}
process.once('exit',closeDraft);
tool('kiln_draft', {
  title:'Compose and refine a reusable draft',
  description:'One live draft per connection. Open a brief with id, kind custom and components from kiln_capabilities. Edit atomically with edits [{component,params,at}, {add:{use,name}}, {remove:name}, {overrides:{part:{swatch}}}]. Use revision to reject stale edits. Preview returns an image. Source returns standalone Kiln code plus the reusable brief. No project writes.',
  inputSchema:{
    op:z.enum(['open','edit','inspect','preview','source','close']),
    brief:z.record(z.string(),z.unknown()).optional(),
    edits:z.array(z.record(z.string(),z.unknown())).min(1).max(256).optional(),
    only:z.array(z.string()).optional(),revision:z.number().int().nonnegative().optional(),
    mode:z.enum(['studio','silhouette','reflection','draft']).optional(),image:z.boolean().optional()
  }
},async args=>{
  if(args.op==='close'){closeDraft();return {content:[text('Closed')]} }
  if(JSON.stringify(args).length>262144)throw Error('Draft request exceeds 256 KiB');
  if(!draftSession){
    const {createSession}=await import('../src/session.js');
    draftDir??=fs.mkdtempSync(path.join(os.tmpdir(),'kiln-draft-'));
    draftSession=await createSession(contained(path.join(ROOT,'extensions')),draftDir);
  }
  const {sheet,...result}=await draftSession(args);
  const content=[text(JSON.stringify(result))];
  if(sheet){
    try{content.push(image(sheet).block)}finally{fs.rmSync(sheet,{force:true})}
  }
  return {content};
});

tool('kiln_build', {
  title: 'Build an asset and look at it',
  description: 'Build assets/<asset>.kiln.js into out/<asset>.glb, check it, and render a contact sheet. Returns the text report (triangles, parts, size, errors, warnings, match score against the reference if the asset has one) and the sheet as a PNG image, with the reference model in a second row when there is one. ' + RUNS_CODE,
  inputSchema: { asset: assetArg, views: viewsArg, cell: cellArg, rig: z.boolean().optional().describe('Build the skinned model instead (out/<asset>.rig.glb, .rig.contract.json, .rig.report.json, .rig.sheet.png), as `kiln build <asset> --rig`: bones from the asset\'s joints, a body kit (parts.humanoid), meta.rig or assets/<asset>.rig.json. The report adds the bone tree, the anchors\' bones and the rest-pose checks. The plain model is not touched. Default false.'),
    only: z.array(z.string().regex(/^[^,]+$/)).optional().describe('The parts you mean to change. Every export is compared with the last good one, part by part at every detail level; with this set, a change to anything else fails the build and the last good model stays. [] means nothing may change. Anchors are "anchor grip", clips "clip walk".'),
    accept_changes: z.boolean().optional().describe('Let reported violations through, only when the user agreed to them.') },
}, ({ asset, views, cell = DEFAULT_CELL, rig = false, only, accept_changes = false }) => buildAndLook(assetName(asset), { views, cell, rig, only, acceptChanges: accept_changes }));

tool('kiln_motion', {
  title: 'Motion sheets of a rigged character',
  description: 'Rebuild the skinned model (out/<asset>.rig.glb, as kiln_build with rig) and draw one motion sheet per keyframe clip (out/<asset>.<clip>.motion.png): frames over time from the front, side and 3/4, phase bars, a trail and speed strip of one bone, and checks (arm to head, lowest point, loop seam). Returns the numbers per clip and the sheets as PNG images. Clips live in meta.rig.clips or assets/<asset>.rig.json. ' + RUNS_CODE,
  inputSchema: {
    asset: assetArg,
    clip: z.string().max(64).optional().describe('Only this clip (letters, digits, _ and -). Default: every clip.'),
    frames: z.number().int().min(4).max(24).optional().describe('Time steps per clip (each drawn from front, side and 3/4). Default: 8 to 12, by clip length.'),
  },
}, async ({ asset, clip, frames }) => {
  const name = guardAsset(asset), file = existingAsset(name);     // every per-asset file, .rig.* included, stays in the kiln folder
  if (clip !== undefined && !CLIP_RE.test(clip)) throw new Error(`Invalid clip name ${JSON.stringify(clip)}: letters, digits, _ and - only, starting with a letter.`);
  if (clip) contained(path.join(OUT, `${name}.${clip}.motion.png`));
  const { report, buildMs } = await buildAsset(name, { rig: true });
  if (report.errors.length) return { content: [text(`${formatReport(report)}\n  no motion sheet: the rig build failed (build ${buildMs} ms)`)], isError: true };
  const { inspectGLB } = await import('../src/inspect.js');
  const have = (await inspectGLB(kilnFile(report.glb))).clips.filter((c) => c.loop !== undefined).map((c) => c.name);
  if (!have.length) throw new Error(`"${name}" has no keyframe clips; add "clips" to meta.rig or assets/${name}.rig.json (see docs/characters.md).`);
  if (clip && !have.includes(clip)) throw new Error(`"${name}" has no clip "${clip}". Clips: ${have.join(', ')}.`);
  const want = clip ? [clip] : have;
  for (const c of want) { if (!CLIP_RE.test(c)) throw new Error(`Clip name ${JSON.stringify(c)} cannot name a file.`); contained(path.join(OUT, `${name}.${c}.motion.png`)); }
  const t1 = Date.now(), { code, out, err } = await runKiln(['motion', file, ...(clip ? [clip] : []), '--no-build', ...(frames ? [`--frames=${frames}`] : [])], { timeout: MOTION_TIMEOUT_MS });
  const sheets = [...out.matchAll(/^\s+sheet (.+)$/gm)].map((m) => kilnFile(m[1].trim()));
  const lines = out.split('\n').filter((l) => /^(ok|CHECK)\s|^\s+(warn|sheet)\s/.test(l));
  if (!sheets.length) throw new Error(`No motion sheet was drawn${code != null ? ` (exit ${code})` : ''}:\n${(err || out).trim() || '(no output)'}`);
  lines.push(`  clips ${want.join(', ')}  (rig build ${buildMs} ms, sheets ${Date.now() - t1} ms)`);
  return { content: [text(lines.join('\n')), ...sheets.map((f) => image(f).block)] };
});

tool('kiln_look', {
  title: 'Re-render the sheet of the last build',
  description: 'Render a contact sheet of the asset\'s last build without rebuilding it: use it to see other views or a close-up (e.g. views "back,low,3/4@0.88x4"). Returns the last build\'s report and the sheet image.',
  inputSchema: { asset: assetArg, views: viewsArg, cell: cellArg },
  annotations: { idempotentHint: true },
}, async ({ asset, views, cell = DEFAULT_CELL }) => {
  const name = assetName(asset); existingAsset(name);
  const viewList = parseViews(views), reportFile = path.join(OUT, name + '.report.json');
  if (!fs.existsSync(reportFile)) throw new Error(`"${name}" has not been built yet. Call kiln_build first.`);
  const report = JSON.parse(fs.readFileSync(reportFile, 'utf8'));
  const t0 = Date.now();
  const { sheet, warning } = await renderAssetSheet(report, { views: viewList, cell, score: false });
  const img = image(sheet);
  const lines = [formatReport(report)];
  if (warning) lines.push('  warn  ' + warning);
  lines.push(`  views ${viewList.join(',')}  (sheet ${img.dims} px; render ${Date.now() - t0} ms; not rebuilt)`);
  return { content: [text(lines.join('\n')), img.block] };
});

tool('kiln_engine_check', {
  title: 'Engine import check',
  description: 'Build the asset into a temp folder and load its GLB and contract the way a game does (three.js GLTFLoader and the shipped runtime), then check what the contract promises: scale, facing, origin, materials, joints, states, anchors, clips, levels of detail, breakable runtime. Returns a pass/fail table. engine "three" uses a headless browser (textures included); "three-node" needs no browser and skips textured assets.',
  inputSchema: { asset: assetArg, engine: z.enum(['three', 'three-node']).optional().describe('Default three-node.') },
  annotations: { readOnlyHint: true },
}, async ({ asset, engine = 'three-node' }) => {
  const name = assetName(asset); existingAsset(name);
  const { code, out, err } = await runKiln(['engine-check', name, `--engine=${engine}`]);
  return { content: [text((out || err).trim() + (code ? `\n(exit ${code})` : ''))] };
});

tool('kiln_compare', {
  title: 'Compare GLB files side by side',
  description: 'Render any GLB files as rows of one contact sheet at the same camera scale, so their sizes compare honestly. Writes out/compare.png and returns it as an image.',
  inputSchema: { glbs: z.array(glbArg).min(1).max(8).describe('GLB paths, one row each, top to bottom.'), views: viewsArg, cell: cellArg },
  annotations: { idempotentHint: true },
}, async ({ glbs, views, cell = DEFAULT_CELL }) => {
  const viewList = parseViews(views), files = glbs.map(glbPath);
  const base = files.map((f) => path.basename(f));
  const rows = files.map((f, i) => ({ glb: f, label: base.indexOf(base[i]) !== base.lastIndexOf(base[i]) ? path.relative(WORKSPACE, f).split(path.sep).slice(-3).join('/') : base[i] }));
  const sheet = await withRenderer((r) => r.renderSheet(rows, contained(path.join(OUT, 'compare.png')), { views: viewList, cell }));
  const img = image(sheet);
  return { content: [text(`${rows.map((r, i) => `row ${i + 1}: ${r.glb}`).join('\n')}\nviews ${viewList.join(',')}  (sheet ${img.dims} px)\nsheet ${sheet}`), img.block] };
});

tool('kiln_lock', {
  title: 'Lock parts so they cannot drift',
  description: 'Keep named parts exactly as they are now: shape, position, colours and material settings. Every later build uses the locked copy whatever the code says, and puts the part back if the code dropped it; the build report says when that happened. With no parts, lists what is locked. action "unlock" lets the code decide again; "update" replaces a locked copy with the code\'s current version. Writes assets/<asset>.lock.json. ' + RUNS_CODE,
  inputSchema: { asset: assetArg, parts: z.array(z.string()).optional().describe('Part names, or ["all"].'), action: z.enum(['lock', 'unlock', 'update']).optional().describe('Default "lock".') },
}, async ({ asset, parts = [], action = 'lock' }) => {
  const name = assetName(asset); guardAsset(name); const f = existingAsset(name), L = await import('../src/lock.js'); let said = '';
  if (parts.length) { if (action === 'unlock') said = `Unlocked: ${L.unlockParts(f, parts).join(', ')}\n`; else { const r = await L.lockParts(f, parts, { relock: action === 'update' }); said = `Locked: ${r.locked.join(', ') || 'nothing new'}${r.already.length ? `\nAlready locked, left as they were: ${r.already.join(', ')}` : ''}\n`; } }
  return { content: [text(`${said}Locked parts of ${name}: ${Object.keys(L.readLocks(f)?.parts || {}).join(', ') || 'none'}`)] };
});

tool('kiln_wear_preview', {
  title: 'Preview wear before baking',
  description: 'A quick picture of the asset clean and with light, medium and heavy wear (worn edges, dirt in crevices), plus the settings in its code and any you pass. No browser, no bake, no GLB: use it to choose meta.wear or surf wear/dirt values, then build once. Approximate: grain, scratches and shine only show in a real build. ' + RUNS_CODE,
  inputSchema: { asset: assetArg, edges: z.number().min(0).max(1).optional(), dirt: z.number().min(0).max(1).optional(), ao: z.number().min(0).max(1).optional(), views: z.array(z.enum(['3/4', 'front', 'side', 'back', 'top'])).optional() },
}, async ({ asset, ...o }) => {
  const name = assetName(asset); guardAsset(name); const r = await (await import('../src/wearpreview.js')).wearPreview(existingAsset(name), o);
  return { content: [text(`rows: ${r.rows.join(', ')}; ${(r.ms / 1000).toFixed(1)} s\n${r.notes.join('\n')}`), { type: 'image', data: r.png.toString('base64'), mimeType: 'image/png' }] };
});

tool('kiln_diff', {
  title: 'What moved between two exports',
  description: 'Compare two exported GLBs: every named part that moved, resized, reshaped, appeared or vanished, at every detail level, in millimetres. Keep a copy of the old GLB before rebuilding.',
  inputSchema: { before: glbArg, after: glbArg }, annotations: { readOnlyHint: true },
}, async ({ before, after }) => { const D = await import('../src/exportdiff.js'); return { content: [text(D.diffText(await D.compareExports(glbPath(before), glbPath(after))))] }; });

tool('kiln_patch_bake', {
  title: 'Timed test bake of one part',
  description: 'Bake one named part at the asset\'s final texture size, see it close up, and get the time it took plus a rough estimate for the whole asset. ' + RUNS_CODE,
  inputSchema: { asset: assetArg, part: z.string(), view: z.enum(['3/4', 'front', 'side', 'back', 'top']).optional() },
}, async ({ asset, part, view }) => { const name = assetName(asset); guardAsset(name); const P = await import('../src/patchbake.js'), r = await P.patchBake(existingAsset(name), part, { view }); return { content: [text(P.patchText(r)), { type: 'image', data: r.png.toString('base64'), mimeType: 'image/png' }] }; });

tool('kiln_family', {
  title: 'Share one body across a family',
  description: 'Build the named assets and write one shared GLB (each distinct part that two or more members use, with its joint, bone and break data, at every detail level) plus a small difference GLB per member and a manifest, under out/family/<name>/. Load with runtime/kiln-family.js. ' + RUNS_CODE,
  inputSchema: { family: z.string(), assets: z.array(assetArg).min(2), rig: z.boolean().optional().describe('Split the skinned models and their clips instead of the plain ones.') },
}, async ({ family, assets, rig = false }) => {
  if (!/^[\w-]+$/.test(family)) throw new Error('family is letters, digits, _ and -');
  const F = await import('../src/family.js'), dir = kilnFile(path.join('out', 'family', family)), files = assets.map((a) => { const n = assetName(a); guardAsset(n); return existingAsset(n); });
  fs.mkdirSync(dir, { recursive: true }); return { content: [text(F.familyText(await F.buildFamily(family, files, dir, { rig })))] };
});

tool('kiln_inspect', {
  title: 'Inspect a GLB',
  description: 'Size, bounds, triangle count, parts, materials and animations of any GLB, as JSON. Use it to study a reference model.',
  inputSchema: { glb: glbArg },
  annotations: { readOnlyHint: true },
}, async ({ glb }) => {
  const { inspectGLB } = await import('../src/inspect.js');
  return { content: [text(JSON.stringify(await inspectGLB(glbPath(glb)), null, 2))] };
});

tool('kiln_profile', {
  title: 'Width profile of a GLB',
  description: 'The X and Z extent of a model at each height slice, top slice first: the quickest way to copy a reference\'s proportions into a lathe profile.',
  inputSchema: {
    glb: glbArg,
    slices: z.number().int().min(1).max(400).optional().describe('Number of height slices. Default 40.'),
    part: z.string().max(200).optional().describe('Only measure the node with this name (see kiln_inspect for part names).'),
  },
  annotations: { readOnlyHint: true },
}, async ({ glb, slices = 40, part }) => {
  const { profileGLB } = await import('../src/inspect.js');
  return { content: [text(await profileGLB(glbPath(glb), slices, part || null))] };
});

tool('kiln_palette', {
  title: 'Show the swatch palette',
  description: 'Render the shared colour atlas as a chart with every swatch labelled by name (writes out/palette.png). Returns the swatch names and the chart image.',
  inputSchema: {},
  annotations: { idempotentHint: true },
}, async () => {
  const file = await withRenderer((r) => r.renderPalette(contained(path.join(OUT, 'palette.png'))));
  const { SWATCHES } = await import('../src/palette.js');
  return { content: [text(`${SWATCHES.length} swatches: ${SWATCHES.map((s) => s[0]).join(', ')}\nchart ${file}`), image(file).block] };
});

tool('kiln_list_assets', {
  title: 'List assets',
  description: 'Every asset in assets/, with its last build\'s triangle count, budget, size, error count, reference file and match score, and how many saved versions and viewer notes it has. JSON.',
  inputSchema: {},
  annotations: { readOnlyHint: true },
}, async () => {
  const { listVersions } = await import('../src/versions.js');
  const assets = listAssetNames().map((name) => {
    const a = { name, source: path.join('assets', name + '.kiln.js'), built: false };
    try { guardFiles(name); } catch (e) { a.refused = e.message; return a; }   // a symlink leading out: read nothing for it
    try {
      const r = JSON.parse(fs.readFileSync(path.join(OUT, name + '.report.json'), 'utf8'));
      Object.assign(a, { built: true, tris: r.tris, budget: r.budget, parts: r.parts, size: r.size, errors: r.errors?.length || 0, warnings: r.warnings?.length || 0, glb: r.glb, reference: r.ref || null, match: r.match?.score ?? null });
    } catch { /* never built */ }
    try { versionsHere(); a.versions = listVersions(name).length; } catch { a.versions = 0; }
    try { a.notes = JSON.parse(fs.readFileSync(path.join(NOTES, name + '.json'), 'utf8')).length; } catch { a.notes = 0; }
    return a;
  });
  return { content: [text(JSON.stringify({ root: ROOT, assets }, null, 2))] };
});

tool('kiln_read_asset', {
  title: 'Read an asset\'s source',
  description: 'Return the JavaScript source of assets/<asset>.kiln.js.',
  inputSchema: { asset: assetArg },
  annotations: { readOnlyHint: true },
}, async ({ asset }) => ({ content: [text(fs.readFileSync(existingAsset(assetName(asset)), 'utf8'))] }));

tool('kiln_write_asset', {
  title: 'Write an asset, build it and look',
  description: 'Write the full source to assets/<asset>.kiln.js (creating or replacing it), then build and return the report and the contact sheet, exactly like kiln_build: one call to edit and look. The previous source is NOT kept unless you saved it with kiln_snapshot first. If the build fails the new source stays on disk so you can fix it. ' + RUNS_CODE,
  inputSchema: {
    asset: assetArg,
    source: z.string().min(1).describe('The complete new contents of the asset file (an ES module exporting `meta` and a default builder function). `meta.name` should equal the asset name.'),
    views: viewsArg, cell: cellArg,
  },
  annotations: { destructiveHint: true },
}, async ({ asset, source, views, cell = DEFAULT_CELL }) => {
  const name = guardAsset(asset), file = assetPath(name);     // name rule, and no symlink out of the kiln folder
  parseViews(views);                                           // reject bad views before touching the file
  if (Buffer.byteLength(source) > MAX_SOURCE_BYTES) throw new Error(`Source is too large (limit ${MAX_SOURCE_BYTES} bytes).`);
  const existed = fs.existsSync(file);
  fs.mkdirSync(ASSETS, { recursive: true });
  const tmp = contained(path.join(ASSETS, `.${name}.kiln.js.${process.pid}.tmp`));
  fs.rmSync(tmp, { force: true });                             // a stale temp file (or a link planted there) is removed, not followed
  fs.writeFileSync(tmp, source, { flag: 'wx' });
  fs.renameSync(tmp, file);
  const wrote = `  wrote ${file} (${existed ? 'replaced' : 'new'}, ${Buffer.byteLength(source)} bytes)`;
  try { return await buildAndLook(name, { views, cell }, [wrote]); } catch (e) { throw new Error(`${e.message}\n${wrote.trim()}; the file was written, the build did not succeed.`); }
});

tool('kiln_notes', {
  title: 'Read or clear viewer notes',
  description: 'Notes the user left on individual parts in the live viewer (notes/<asset>.json): time, part, text, and the 3D point and camera position they were looking from. Set clear to true to delete them once handled; the cleared notes are returned one last time.',
  inputSchema: { asset: assetArg, clear: z.boolean().optional().describe('Delete the notes file after reading it. Default false.') },
}, async ({ asset, clear = false }) => {
  const name = guardAsset(asset), f = path.join(NOTES, name + '.json');
  if (!fs.existsSync(f)) return { content: [text(JSON.stringify({ asset: name, notes: [] }, null, 2))] };
  const notes = JSON.parse(fs.readFileSync(f, 'utf8'));
  if (clear) fs.rmSync(f);
  return { content: [text(JSON.stringify({ asset: name, cleared: clear || undefined, notes }, null, 2))] };
});

tool('kiln_snapshot', {
  title: 'Save a version',
  description: 'Save the asset\'s current source and built model as a new numbered version in versions/<asset>/, with a note saying what changed. Does nothing if the source has not changed since the last version. Refused when the current source does not build cleanly (its errors are returned), unless force is true.',
  inputSchema: { asset: assetArg, note: z.string().max(500).optional().describe('What changed or why this version matters.'), force: z.boolean().optional().describe('Save even though the current build has errors.') },
}, async ({ asset, note = '', force = false }) => {
  const name = assetName(asset); existingAsset(name); versionsHere();
  const { snapshotChecked } = await import('../src/versions.js');
  const res = await snapshotChecked(name, { note, by: 'agent' }, { force }), v = res.version;
  if (res.refused) return { isError: true, content: [text(`not saved: the current build of ${name} has errors (fix them, or pass force: true):\n${res.errors.map((e) => '  ' + e).join('\n')}`)] };
  return { content: [text(v ? `saved v${v.n} of ${name}${note ? ': ' + note : ''}` : 'no change since the last version')] };
});

tool('kiln_versions', {
  title: 'List saved versions',
  description: 'The saved versions of an asset, oldest first: number, time, note, author, triangle count, match score and the folder holding that version\'s source and model.glb (usable with kiln_compare). JSON.',
  inputSchema: { asset: assetArg },
  annotations: { readOnlyHint: true },
}, async ({ asset }) => {
  const name = guardAsset(asset); versionsHere();
  const { listVersions } = await import('../src/versions.js');
  return { content: [text(JSON.stringify({ asset: name, versions: listVersions(name).map(({ hash, ...v }) => v) }, null, 2))] };
});

tool('kiln_restore', {
  title: 'Restore a version',
  description: 'Make a saved version current again: copies its source back to assets/<asset>.kiln.js (replacing the current source; snapshot first if it is worth keeping), rebuilds, saves the result as the newest version, and returns the report and contact sheet. ' + RUNS_CODE,
  inputSchema: { asset: assetArg, version: z.number().int().min(1).describe('Version number from kiln_versions.'), views: viewsArg, cell: cellArg },
  annotations: { destructiveHint: true },
}, async ({ asset, version, views, cell = DEFAULT_CELL }) => {
  const name = guardAsset(asset);                              // the version files read and the asset files replaced
  parseViews(views); versionsHere();
  const { restore, snapshot } = await import('../src/versions.js');
  restore(name, version);
  const res = await buildAndLook(name, { views, cell }, [`  restored v${version}`]);
  const v = snapshot(name, { note: `Restored v${version}`, by: 'agent' });
  res.content[0].text += `\n  ${v ? `saved v${v.n}` : 'already current'}`;
  return res;
});

// ---------------------------------------------------------------- lifecycle

async function shutdown(why, code = 0) {
  if (closing) return;
  closing = true;
  log(`shutting down (${why})`);
  clearTimeout(idleTimer);
  for (const c of children) c.kill();
  await Promise.race([closeRenderer(), new Promise((r) => setTimeout(r, 4000))]);
  process.exit(code);
}
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, () => shutdown(sig));
process.stdin.on('end', () => shutdown('stdin ended'));
process.stdin.on('close', () => shutdown('stdin closed'));
process.on('uncaughtException', (e) => { log('uncaught: ' + (e.stack || e)); shutdown('uncaught exception', 1); });
process.on('unhandledRejection', (e) => { log('unhandled rejection: ' + (e?.stack || e)); });

server.server.onclose = () => shutdown('client disconnected');
await server.connect(new StdioServerTransport());
log(`ready: ${ROOT}`);
