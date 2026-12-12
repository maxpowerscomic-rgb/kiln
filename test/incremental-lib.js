// Shared by test/incremental.test.js and test/incremental-full.js: "an incremental build equals a cold build".
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { sha } from '../src/cache.js';
import { hashGeometry } from '../src/buildgraph.js';
import { buildAsset } from '../src/build.js';
import { exportGLB } from '../src/export.js';
import { check } from '../src/check.js';
import { makeContract } from '../src/contract.js';

export const sameGeom = (a, b) => hashGeometry(a) === hashGeometry(b);
export const lodsEqual = (a, b) => a.length === b.length && a.every((l, i) => l.level === b[i].level && l.share === b[i].share && l.tris === b[i].tris && l.full === b[i].full && JSON.stringify(l.dropped) === JSON.stringify(b[i].dropped) && JSON.stringify([...l.parts.keys()]) === JSON.stringify([...b[i].parts.keys()]) && [...l.parts].every(([k, g]) => sameGeom(g, b[i].parts.get(k))));
const strip = (r) => JSON.parse(JSON.stringify(r, (k, v) => (['ms', 'lap', 'timings', 'glb'].includes(k) ? undefined : v)));
const hashes = async (glb) => { const doc = await new NodeIO().registerExtensions(ALL_EXTENSIONS).read(glb); return doc.getRoot().listAccessors().map((a) => sha(a.getArray())).sort(); };
const breakOf = (b) => (b.breakable ? { ...b.breakable, pieces: b.breakable.pieces.map((p) => ({ ...p, prims: p.prims.map((q) => [q.part.name, hashGeometry(q.geometry)]) })) } : null);

/**
 * Build `file` cold (default path), then through the cache until the run is served from it (an empty cache, a verification build, then a
 * served build); compare levels, parts, pieces, report, contract and (when no browser is needed) every GLB accessor with the cold build.
 * expectServed: the asset is cacheable, so the last build must say its run was a hit.
 */
export async function compareToCold(label, file, cache, tmpDir, tag, { glb = true, expectServed = true } = {}) {
  const cold = await buildAsset(file, { timeline: false, cache: false }), warms = [];
  for (let i = 0; i < 3; i++) warms.push(await buildAsset(file, { timeline: false, cache }));
  if (expectServed) { assert.deepEqual(warms.map((w) => w.runCache.state), ['miss', 'verified', 'hit'], `${label}: the run is stored, verified, then served`); }
  const rc = check(cold);
  for (const [kind, w] of [['empty cache', warms[0]], ['verification build', warms[1]], ['served run', warms[2]]]) {
    assert.ok(lodsEqual(cold.lods, w.lods), `${label} ${kind}: levels`);
    assert.deepEqual(w.parts.map((p) => hashGeometry(p.geometry)), cold.parts.map((p) => hashGeometry(p.geometry)), `${label} ${kind}: parts`);
    assert.deepEqual(strip(breakOf(w)), strip(breakOf(cold)), `${label} ${kind}: pieces and bonds`);
    const rw = check(w); assert.deepEqual(strip(rw), strip(rc), `${label} ${kind}: report`);
    assert.deepEqual(strip(makeContract(w, rw)), strip(makeContract(cold, rc)), `${label} ${kind}: contract`);
  }
  if (glb && !cold.baked && !cold.cardAtlas) { const a = path.join(tmpDir, tag + '-cold.glb'), b = path.join(tmpDir, tag + '-warm.glb'); await exportGLB(cold, a); await exportGLB(warms[2], b); assert.deepEqual(await hashes(b), await hashes(a), `${label}: every GLB accessor`); fs.rmSync(a); fs.rmSync(b); }
  return warms[2];
}
