/**
 * Golden checks: build an asset into a temporary folder (never out/) and reduce the result to the facts other
 * projects depend on: triangle count, bounds, part names, anchors, joints, material count, and that the GLB and
 * contract were written. test/golden/<asset>.json holds the recorded facts.
 *
 * The build is the same as `kiln build <asset> --no-sheet` (buildAsset, exportGLB, check, makeContract) minus the
 * replay timeline and state models. Assets with baked textures still need Chrome for the bake; the bake cache goes
 * to test/.cache (KILN_CACHE_DIR), so nothing in out/ is read for output, written or pruned.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const GOLDEN_DIR = path.join(ROOT, 'test', 'golden');
export const ASSETS = ['barrel', 'goblin'];
export const TOL = 1e-3;              // metres (and degrees for joint ranges); bounds are rounded to 4 places by the contract
const EXACT = new Set(['triangles', 'materials']);

process.env.KILN_CACHE_DIR ||= path.join(ROOT, 'test', '.cache');

export const goldenFile = (asset) => path.join(GOLDEN_DIR, asset + '.json');
export const assetSource = (asset) => path.join(ROOT, 'assets', asset + '.kiln.js');

/** Build `source` into `dir` and return the summary that goes in a golden file. */
export async function summarize(source, dir) {
  const { buildAsset } = await import('../src/build.js');
  const { exportGLB } = await import('../src/export.js');
  const { check } = await import('../src/check.js');
  const { makeContract } = await import('../src/contract.js');
  const { NodeIO, getBounds } = await import('@gltf-transform/core');
  const { ALL_EXTENSIONS } = await import('@gltf-transform/extensions');

  const built = await buildAsset(source, { timeline: false });
  const name = built.meta.name, glb = path.join(dir, name + '.glb'), contractFile = path.join(dir, name + '.contract.json');
  await exportGLB(built, glb);
  const report = { ...check(built), glb };
  fs.writeFileSync(contractFile, JSON.stringify(makeContract(built, report), null, 2));

  const contract = JSON.parse(fs.readFileSync(contractFile, 'utf8'));
  const doc = await new NodeIO().registerExtensions(ALL_EXTENSIONS).read(glb);
  const root = doc.getRoot(), scene = root.getDefaultScene() || root.listScenes()[0], gb = getBounds(scene);
  const r4 = (v) => +v.toFixed(4);
  return {
    asset: name,
    files: { glb: fs.existsSync(glb) && fs.statSync(glb).size > 0, contract: fs.existsSync(contractFile) },
    triangles: contract.triangles,
    bounds: contract.bounds,
    glbBounds: { min: gb.min.map(r4), max: gb.max.map(r4) },
    parts: contract.parts.map((p) => p.name),
    anchors: contract.anchors.map((a) => ({ name: a.name, at: a.at, rot: a.rot })),
    joints: contract.joints.map(({ part, type, pivot, axis, range }) => ({ part, type, pivot, axis, range })),
    materials: root.listMaterials().length,
  };
}

/** Differences between a summary and its golden, as readable lines (empty when they match). */
export function diff(actual, golden, where = '') {
  const out = [];
  const key = where.split(/[.[]/).filter(Boolean).pop()?.replace(/\]$/, '');
  if (typeof golden === 'number' && typeof actual === 'number') {
    const ok = EXACT.has(key) ? actual === golden : Math.abs(actual - golden) <= TOL;
    if (!ok) out.push(`${where}: expected ${golden}, got ${actual}`);
  } else if (Array.isArray(golden)) {
    if (!Array.isArray(actual)) out.push(`${where}: expected a list, got ${JSON.stringify(actual)}`);
    else if (actual.length !== golden.length) out.push(`${where}: expected ${golden.length} items ${JSON.stringify(golden).slice(0, 300)}, got ${actual.length} ${JSON.stringify(actual).slice(0, 300)}`);
    else golden.forEach((g, i) => out.push(...diff(actual[i], g, `${where}[${i}]`)));
  } else if (golden && typeof golden === 'object') {
    if (!actual || typeof actual !== 'object') out.push(`${where}: expected an object, got ${JSON.stringify(actual)}`);
    else for (const k of new Set([...Object.keys(golden), ...Object.keys(actual)])) {
      if (!(k in actual)) out.push(`${where}.${k}: missing`);
      else if (!(k in golden)) out.push(`${where}.${k}: not in the golden (re-record it if this is new on purpose)`);
      else out.push(...diff(actual[k], golden[k], where ? `${where}.${k}` : k));
    }
  } else if (actual !== golden) out.push(`${where}: expected ${JSON.stringify(golden)}, got ${JSON.stringify(actual)}`);
  return out;
}

/** Build into a fresh temporary folder, summarize, and remove the folder. */
export async function summarizeInTemp(source) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kiln-golden-'));
  try { return await summarize(source, dir); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

/** Shut down the browser a texture bake may have started, so the process can exit. */
export async function closeRenderer() {
  if (globalThis.__kilnRender) await Promise.race([globalThis.__kilnRender.closeBrowser(), new Promise((r) => setTimeout(r, 500))]);
}
