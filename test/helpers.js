/**
 * Shared set-up for the unit tests (test/dsl-*.test.js, palette, contract, options-states, lod, breakable,
 * surfaces, inspect): a temp folder, a way to write an asset from a string, and a build that never touches
 * out/ or assets/. Texture bakes need Chrome, so none of these helpers start one.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ROOT } from './golden-lib.js';       // also points KILN_CACHE_DIR at test/.cache
import { buildAsset } from '../src/build.js';
import { exportGLB } from '../src/export.js';
import { check } from '../src/check.js';
import { makeContract } from '../src/contract.js';
import { inspectGLB } from '../src/inspect.js';

export { ROOT };

/** A fresh temp folder; remove it with the returned `done()` (call it from `after`). */
export function tempDir(prefix = 'kiln-unit-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  return { dir, done: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

let counter = 0;
/** Write `source` as <dir>/<name>.kiln.js and return the path. `name` is also the asset's name unless meta says otherwise. */
export function writeAsset(dir, source, name = 'unit_' + ++counter) {
  const file = path.join(dir, name + '.kiln.js');
  fs.writeFileSync(file, source);
  return file;
}

/**
 * A one-part asset whose body is `shapeExpr` (an expression using the kit: box, cyl, sphere, ...).
 * Returns the built asset, so a test can read `built.parts[0].geometry.boundingBox`, `.tris`, `.volume`.
 */
export async function buildShape(dir, shapeExpr, partOpts = '') {
  const file = writeAsset(dir, `export const meta = { budget: 50000, placeholder: true };
export default (k) => { const { box, cyl, cone, sphere, capsule, torus, lathe, extrude, slab, sweep, arc, hull, union } = k;
  return [k.part('p', ${shapeExpr}${partOpts ? ', ' + partOpts : ''})]; };`);
  return buildAsset(file, { timeline: false, breakable: false });
}

/** Build source text; `opts` go to buildAsset (options, breakable). */
export async function build(dir, source, opts = {}) {
  return buildAsset(writeAsset(dir, source), { timeline: false, breakable: false, ...opts });
}

/** Everything `kiln build <asset> --no-sheet` writes, into `dir`: { built, report, contract, glb, info }. */
export async function buildAll(dir, source, opts = {}) {
  const built = await build(dir, source, opts);
  const glb = path.join(dir, built.meta.name + '.glb');
  await exportGLB(built, glb);
  const report = { ...check(built), glb };
  const contract = makeContract(built, report);
  fs.writeFileSync(path.join(dir, built.meta.name + '.contract.json'), JSON.stringify(contract, null, 2));
  return { built, report, contract, glb, info: await inspectGLB(glb) };
}

/** Bounds of a part as { min, max, size } (rounded to 4 places). */
export function boundsOf(part) {
  const bb = part.geometry.boundingBox, r = (v) => +v.toFixed(4);
  const min = bb.min.toArray().map(r), max = bb.max.toArray().map(r);
  return { min, max, size: max.map((v, i) => r(v - min[i])) };
}

/** Bounds of a Shape (the DSL object) the same way. */
export function shapeBounds(shape) {
  const b = shape.bounds(), r = (v) => +v.toFixed(4);
  return { min: b.min.map(r), max: b.max.map(r), size: b.max.map((v, i) => r(v - b.min[i])) };
}

export const near = (a, b, eps = 1e-3) => Math.abs(a - b) <= eps;
export const nearAll = (a, b, eps = 1e-3) => a.length === b.length && a.every((v, i) => near(v, b[i], eps));
