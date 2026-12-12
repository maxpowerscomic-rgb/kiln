// The incremental build (src/cache.js, src/buildgraph.js, build.js hooks): unrelated work is skipped, a real change is never served stale,
// the output equals a cold build, a damaged entry is rebuilt, the cap evicts, racing writers do not corrupt an entry. Temp folders and a
// small cap only; nothing here starts a browser (a baked asset is built in memory and its charts keyed; the baker is a stand-in).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import * as THREE from 'three';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { createCache, incrementalOn, sha } from '../src/cache.js';
import { hashGeometry, encodeGeoms, decodeGeoms, lodKey, cachedLods, chartKey, bakeCharts, buildGraph, graphText, stageTimer, timingLine, stateModel, sourceHash } from '../src/buildgraph.js';
import * as lodMod from '../src/lod.js';
import { buildAsset } from '../src/build.js';
import { exportGLB } from '../src/export.js';
import { check } from '../src/check.js';
import { makeContract } from '../src/contract.js';
import { tempDir, writeAsset, ROOT } from './helpers.js';
import { sameGeom, lodsEqual, compareToCold } from './incremental-lib.js';

const tmp = tempDir('kiln-incr-');
after(tmp.done);
let n = 0;
const newCache = (o = {}) => createCache({ dir: path.join(tmp.dir, 'c' + ++n), capBytes: 8 * 1024 * 1024, stamp: 'stamp-1', ...o });
const MB = 1024 * 1024;

/** A two-part asset: a ball and a column, each with enough triangles to simplify; options change one of them. The column is the tallest side, so a smaller ball leaves the asset's size (which the LOD limits are shares of) unchanged. */
const SRC = (o = {}) => `export const meta = { name: 'two_part', budget: 60000, placeholder: true, scaleClass: 'prop', lods: ${o.lods ?? '[0.5, 0.2]'}${o.texture ? ', texture: ' + o.texture : ''}${o.baked ? ", detail: 'high'" : ''} };
export const options = { ball: { on: 'ball', min: 0.3, max: 0.6, default: 0.4 }, tone: { on: 'column', choices: ['stone', 'wood'], default: 'stone' } };
${o.breakable ? `export const breakable = ${o.breakable};` : ''}
export default ({ box, sphere, cyl, part }, o) => [
  part('ball', sphere(${o.ballR ?? 'o.ball'}, { seg: 48 }).at(0, ${o.ballR ?? 'o.ball'}, 0)),
  part('column', cyl(0.2, 2, { seg: 32 }).at(0.9, 0, 0), { swatch: o.tone${o.surf ? `, surf: ${o.surf}` : ''}${o.baked && !o.surf ? ", surf: { type: 'stone', color: '#8c8c8c' }" : ''} }),
];`;
const fresh = (base) => `${base}_${++n}`;      // a new file name each time: a module imported twice in one millisecond would be served from the loader's cache
const buildTwo = (o, cache, opts = {}) => buildAsset(writeAsset(tmp.dir, SRC(o), fresh('two_part')), { timeline: false, breakable: !!o?.breakable, cache, ...opts });
const stat = (cache, kind) => ({ hit: 0, miss: 0, corrupt: 0, ...(cache.stats[kind] || {}) });

test('cache: entries round-trip, count hits and misses per kind, and are named by every input', () => {
  const c = newCache();
  assert.equal(c.get('lod', 'abc'), null); c.put('lod', 'abc', Buffer.from('hello')); assert.equal(c.get('lod', 'abc').toString(), 'hello');
  assert.deepEqual([stat(c, 'lod').hit, stat(c, 'lod').miss], [1, 1]); assert.equal(c.summary(), 'lod 1 hit 1 miss');
  assert.notEqual(c.key('lod', 'a', 1), c.key('lod', 'a', 2)); assert.notEqual(c.key('lod', 'a'), c.key('fracture', 'a')); assert.notEqual(c.key('lod', 'a'), createCache({ dir: c.dir, stamp: 'stamp-2' }).key('lod', 'a'), 'the code stamp is part of every key');
  assert.equal(sha(new Float32Array([1, 2])), sha(new Float32Array([1, 2]))); assert.notEqual(sha(new Float32Array([1, 2])), sha(new Float32Array([1, 3])));
  const g = new THREE.SphereGeometry(1, 8, 6), back = decodeGeoms(encodeGeoms([g, null, g]));
  assert.deepEqual([back.length, back[1]], [3, null]); assert.ok(sameGeom(back[0], g) && sameGeom(back[2], g), 'geometry bytes survive exactly');
});

test('opt-in: off by default, on with KILN_INCREMENTAL=1 or "incremental": true in the config (read, never written)', () => {
  assert.equal(incrementalOn({}), false); assert.equal(incrementalOn({ KILN_INCREMENTAL: '1' }), true); assert.equal(incrementalOn({ KILN_INCREMENTAL: '0' }), false);
  const cfg = path.join(tmp.dir, 'cfg.json'); fs.writeFileSync(cfg, JSON.stringify({ incremental: true })); const before = fs.readFileSync(cfg, 'utf8');
  assert.equal(incrementalOn({ KILN_CONFIG: cfg }), true); assert.equal(incrementalOn({ KILN_CONFIG: cfg, KILN_INCREMENTAL: '0' }), false); assert.equal(fs.readFileSync(cfg, 'utf8'), before);
  fs.writeFileSync(cfg, '{}'); assert.equal(incrementalOn({ KILN_CONFIG: cfg }), false);
});

test('unrelated work is skipped: an option that changes one part re-simplifies only that part, and the other part\'s cached bytes are reused', async () => {
  const c = newCache(), first = await buildTwo({}, c);
  assert.deepEqual([stat(c, 'lod').hit, stat(c, 'lod').miss], [0, 2], 'a cold build misses both parts');
  const files1 = new Set(fs.readdirSync(path.join(c.dir, 'lod')));
  // same asset, the ball option changed: the column is a hit, the ball a miss and a new entry
  const src = SRC({}), file = writeAsset(tmp.dir, src, fresh('two_part'));
  const second = await buildAsset(file, { timeline: false, cache: c, options: { ball: 0.3 } });
  assert.deepEqual([stat(c, 'lod').hit, stat(c, 'lod').miss], [1, 3], 'the column hit, the ball missed');
  const files2 = new Set(fs.readdirSync(path.join(c.dir, 'lod'))); assert.equal([...files2].filter((f) => !files1.has(f)).length, 1, 'one new entry, the column\'s old one untouched');
  assert.ok(sameGeom(first.lods[0].parts.get('column'), second.lods[0].parts.get('column')), 'the column\'s levels are the very bytes cached before');
  assert.ok(!sameGeom(first.lods[0].parts.get('ball'), second.lods[0].parts.get('ball')));
  // and the result is what a cold build gives
  const cold = await buildAsset(file, { timeline: false, cache: false, options: { ball: 0.3 } }); assert.ok(lodsEqual(cold.lods, second.lods));
  // a colour option that does not touch the geometry re-bakes only that part's chart (the baker stand-in is asked for it alone)
  const bc = newCache(), asked = [], baker = async (names) => { asked.push(names); return new Map(names.map((nm) => [nm, Buffer.from('tex-' + nm)])); };
  const sf = (color) => `{ type: 'stone', color: '${color}' }`, bf = writeAsset(tmp.dir, SRC({ baked: true, surf: sf('#8c8c8c') }).replace("part('ball', sphere(o.ball, { seg: 48 }).at(0, o.ball, 0))", "part('ball', sphere(o.ball, { seg: 48 }).at(0, o.ball, 0), { surf: 'plain' })"), fresh('two_part_baked'));
  const b1 = await buildAsset(bf, { timeline: false, cache: bc }); await bakeCharts(b1, bc, baker);
  assert.deepEqual(asked, [['ball', 'column']], 'the first bake asks for both charts');
  await bakeCharts(await buildAsset(bf, { timeline: false, cache: bc }), bc, baker); assert.equal(asked.length, 1, 'nothing changed: the baker is not asked');
  const bf2 = writeAsset(tmp.dir, fs.readFileSync(bf, 'utf8').replace('#8c8c8c', '#aa5533'), fresh('two_part_baked'));
  const out = await bakeCharts(await buildAsset(bf2, { timeline: false, cache: bc }), bc, baker);
  assert.deepEqual(asked.at(-1), ['column'], 'only the chart whose surface changed is baked again'); assert.equal(out.get('ball').toString(), 'tex-ball'); assert.equal(stat(bc, 'bake').hit, 3);
});

test('a real change is never served stale: geometry, surf, texture size, break settings, LOD settings and the code version each give a miss and new output', async () => {
  // geometry (LOD key)
  const c = newCache(), a = await buildTwo({}, c), m0 = stat(c, 'lod').miss;
  const b = await buildTwo({ ballR: '0.5' }, c); assert.ok(stat(c, 'lod').miss > m0, 'geometry changed: a miss'); assert.ok(!sameGeom(a.lods[0].parts.get('ball'), b.lods[0].parts.get('ball')), 'and new output');
  // LOD settings
  const m1 = stat(c, 'lod').miss; const d = await buildTwo({ lods: '[0.5, 0.3]' }, c); assert.ok(stat(c, 'lod').miss >= m1 + 2, 'other shares: both parts miss'); assert.equal(d.lods[1].share, 0.3); assert.equal(lodsEqual(a.lods, d.lods), false);
  // asset size (the error and drop limits are shares of it): a taller column changes `big`
  const m2 = stat(c, 'lod').miss; const e = await buildTwo({ ballR: '0.4' }, c).then(() => buildAsset(writeAsset(tmp.dir, SRC({ ballR: '0.4' }).replace('cyl(0.2, 2,', 'cyl(0.2, 3.5,'), fresh('two_part')), { timeline: false, cache: c }));
  assert.equal(stat(c, 'lod').miss - m2, 2, 'the asset got bigger (and the column changed): the ball, whose own geometry did not change, is not served either, because its limits are shares of the asset\'s size');
  // code version stamp: the same cache directory with another stamp serves nothing
  const dir = c.dir, other = createCache({ dir, capBytes: 8 * MB, stamp: 'stamp-2' }); await buildTwo({}, other); assert.deepEqual([stat(other, 'lod').hit, stat(other, 'lod').miss], [0, 2], 'a new code stamp: every key is new');
  // fracture: break settings
  const fc = newCache(), f1 = await buildTwo({ breakable: "{ material: 'ceramic', pieces: 6, seed: 1 }", lods: 'false' }, fc);
  assert.deepEqual([stat(fc, 'fracture').hit, stat(fc, 'fracture').miss], [0, 1]);
  const f2 = await buildTwo({ breakable: "{ material: 'ceramic', pieces: 6, seed: 1 }", lods: 'false' }, fc); assert.deepEqual([stat(fc, 'fracture').hit, stat(fc, 'fracture').miss], [1, 1], 'same settings: a hit');
  const f3 = await buildTwo({ breakable: "{ material: 'ceramic', pieces: 6, seed: 2 }", lods: 'false' }, fc); assert.equal(stat(fc, 'fracture').miss, 2, 'another seed: a miss'); assert.notDeepEqual(f3.breakable.pieces.map((p) => +p.volume.toFixed(6)), f1.breakable.pieces.map((p) => +p.volume.toFixed(6)));
  const f4 = await buildTwo({ breakable: "{ material: 'stone', pieces: 6, seed: 1 }", lods: 'false' }, fc); assert.equal(stat(fc, 'fracture').miss, 3, 'another material: a miss'); assert.equal(f4.breakable.pieces[0].material, 'stone');
  const f5 = await buildTwo({ breakable: "{ material: 'ceramic', pieces: 6, seed: 1 }", ballR: '0.5', lods: 'false' }, fc); assert.equal(stat(fc, 'fracture').miss, 4, 'a part\'s geometry changed: a miss'); void f2; void f5;
  // chart keys: surf settings and the texture size
  const bc = newCache(), mk = (o) => buildAsset(writeAsset(tmp.dir, SRC({ baked: true, lods: 'false', ...o }), fresh('two_part_k')), { timeline: false, cache: bc });
  const k0 = chartKey(bc, await mk({}), (await mk({})).parts[1]), kSurf = (async () => { const x = await mk({ surf: "{ type: 'stone', color: '#112233' }" }); return chartKey(bc, x, x.parts[1]); })(), kTex = (async () => { const x = await mk({ texture: 512 }); return chartKey(bc, x, x.parts[1]); })();
  assert.notEqual(k0, await kSurf, 'a surf setting is in the chart key'); assert.notEqual(k0, await kTex, 'so is the texture size');
  assert.equal(k0, chartKey(bc, await mk({}), (await mk({})).parts[1]), 'and the same inputs give the same key');
  const bs = await mk({}); assert.notEqual(chartKey(bc, bs, bs.parts[1], 'baker-v1'), chartKey(bc, bs, bs.parts[1], 'baker-v2'), 'so is the baker\'s code version');
});

test('the output of an incremental build equals a cold build (levels, pieces, contract, report, every GLB accessor), for an empty and a warm cache: one golden, a breakable with states and levels of detail (the full golden sweep is `npm run test:incremental-full`)', async () => {
  const cacheOf = newCache();
  await compareToCold('barrel', path.join(ROOT, 'assets', 'barrel.kiln.js'), cacheOf, tmp.dir, 'barrel');
  const f = writeAsset(tmp.dir, `export const meta = { name: 'eq_asset', budget: 60000, placeholder: true, lods: [0.5, 0.2] };
export const options = { colour: { on: 'a', choices: ['red', 'blue'] } };
export const states = { blue: { options: { colour: 'blue' } }, open: { joints: { lid: 1 } } };
export const breakable = { material: 'ceramic', pieces: 8, seed: 3 };
export default ({ sphere, box, cyl, part }, o) => [part('a', sphere(0.5, { seg: 24 }).at(0, 0.5, 0), { swatch: o.colour }), part('lid', cyl(0.3, 0.1, { seg: 16 }).at(0, 1, 0), { joint: { type: 'hinge', pivot: [0, 1, 0.3], axis: [1, 0, 0], range: [0, 90] } }), part('stud', box(0.05, 0.05, 0.05).at(0.6, 0.5, 0), { rides: 'lid' })];`, fresh('eq_asset'));
  const w = await compareToCold('eq_asset', f, cacheOf, tmp.dir, 'eq'); assert.ok(w.breakable.pieces.length >= 8 && w.lods.length === 2);
  // an asset that imports another file: also served, and equal to its cold build
  const libDir = path.join(tmp.dir, 'imp'); fs.mkdirSync(libDir);
  fs.writeFileSync(path.join(libDir, 'shapes.js'), "export const post = (k, h) => k.cyl(0.1, h, { seg: 24 });");
  fs.writeFileSync(path.join(libDir, 'importer.kiln.js'), "import { post } from './shapes.js';\nexport const meta = { name: 'importer', budget: 9000, placeholder: true };\nexport default (k) => [k.part('post', post(k, 1.5)), k.part('cap', k.sphere(0.2, { seg: 16 }).at(0, 1.6, 0))];");
  await compareToCold('importer', path.join(libDir, 'importer.kiln.js'), cacheOf, tmp.dir, 'imp');
  assert.ok(stat(cacheOf, 'lod').hit > 0 && stat(cacheOf, 'fracture').hit > 0, 'the warm builds were served from the cache');
});

test('a corrupted or truncated entry is detected and rebuilt, never used', async () => {
  const c = newCache(); c.put('lod', 'k1', Buffer.from('payload-bytes'));
  const f = path.join(c.dir, 'lod', 'k1.bin'), good = fs.readFileSync(f);
  fs.writeFileSync(f, good.subarray(0, good.length - 3)); assert.equal(c.get('lod', 'k1'), null, 'truncated'); assert.ok(!fs.existsSync(f), 'and removed');
  fs.writeFileSync(f, Buffer.concat([good.subarray(0, good.length - 1), Buffer.from([good.at(-1) ^ 1])])); assert.equal(c.get('lod', 'k1'), null, 'one flipped bit'); assert.equal(stat(c, 'lod').corrupt, 2);
  fs.writeFileSync(f, 'garbage'); assert.equal(c.get('lod', 'k1'), null, 'not an entry at all'); fs.writeFileSync(f, ''); assert.equal(c.get('lod', 'k1'), null, 'empty');
  // through a build: damage every LOD entry, build again: the output is a cold build's, and the entries are rewritten whole
  const cc = newCache(), a = await buildTwo({}, cc); for (const e of fs.readdirSync(path.join(cc.dir, 'lod'))) { const p = path.join(cc.dir, 'lod', e); const b = fs.readFileSync(p); fs.writeFileSync(p, b.subarray(0, b.length >> 1)); }
  const b = await buildTwo({}, cc); assert.equal(stat(cc, 'lod').corrupt, 2); assert.ok(lodsEqual(a.lods, b.lods)); assert.equal((await buildTwo({}, cc)).lods.length, 2); assert.ok(stat(cc, 'lod').hit >= 2, 'rebuilt entries are good');
  // a fracture entry damaged inside the payload still fails its checksum
  const fc = newCache(), br = "{ material: 'ceramic', pieces: 6, seed: 1 }", f1 = await buildTwo({ breakable: br, lods: 'false' }, fc), fe = path.join(fc.dir, 'fracture', fs.readdirSync(path.join(fc.dir, 'fracture'))[0]), raw = fs.readFileSync(fe); raw[raw.length - 5] ^= 255; fs.writeFileSync(fe, raw);
  const f2 = await buildTwo({ breakable: br, lods: 'false' }, fc); assert.equal(stat(fc, 'fracture').corrupt, 1); assert.deepEqual(f2.breakable.pieces.map((p) => +p.volume.toFixed(6)), f1.breakable.pieces.map((p) => +p.volume.toFixed(6)));
});

test('the cap evicts the least recently used entries and a build still succeeds, even under a one-byte cap', async () => {
  const c = newCache({ capBytes: 3500 }); const blob = (x) => Buffer.alloc(1000, x);
  c.put('lod', 'a', blob(1)); await new Promise((r) => setTimeout(r, 15)); c.put('lod', 'b', blob(2)); await new Promise((r) => setTimeout(r, 15)); c.put('lod', 'c', blob(3));
  await new Promise((r) => setTimeout(r, 15)); assert.ok(c.get('lod', 'a'), 'a is read, so it is now the most recently used'); await new Promise((r) => setTimeout(r, 15));
  c.put('lod', 'd', blob(4)); assert.ok(c.size() <= 3500, `${c.size()} bytes`);
  assert.equal(c.get('lod', 'b'), null, 'b was the least recently used'); assert.ok(c.get('lod', 'a') && c.get('lod', 'd'));
  const tiny = newCache({ capBytes: 1 }), built = await buildTwo({}, tiny), cold = await buildTwo({}, false);
  assert.ok(lodsEqual(built.lods, cold.lods), 'a cache too small to keep anything does not change the result'); assert.ok(tiny.entries() <= 1, `${tiny.entries()} entries`);
  const ro = newCache(); fs.writeFileSync(path.join(tmp.dir, 'afile'), 'x'); const broken = createCache({ dir: path.join(tmp.dir, 'afile', 'sub'), stamp: 's' });
  assert.equal(broken.put('lod', 'k', Buffer.from('x')), false, 'a cache that cannot write is skipped'); assert.ok(lodsEqual((await buildTwo({}, broken)).lods, cold.lods)); void ro;
});

test('two builds racing on one entry never corrupt it (write to a temporary name, then rename)', async () => {
  // deterministic half: every byte of an entry is written to a temporary name first; the final name only ever appears by rename
  { const c0 = newCache(), written = [], orig = fs.writeFileSync; fs.writeFileSync = (f, ...a) => { written.push(String(f)); return orig(f, ...a); };
    try { c0.put('lod', 'atomic', Buffer.alloc(5000, 7)); } finally { fs.writeFileSync = orig; }
    assert.ok(written.length === 1 && written[0].endsWith('.tmp'), `written to ${written}`); assert.ok(c0.get('lod', 'atomic')); }
  const dir = path.join(tmp.dir, 'race'), script = path.join(tmp.dir, 'race.mjs');
  fs.writeFileSync(script, `import { createCache } from ${JSON.stringify(path.join(ROOT, 'src', 'cache.js'))};
const c = createCache({ dir: ${JSON.stringify(dir)}, stamp: 's', capBytes: 64 * 1024 * 1024 }), payload = Buffer.alloc(300000, +process.argv[2]);
let bad = 0, seen = 0;
for (let i = 0; i < 15; i++) { c.put('lod', 'same', payload); const g = c.get('lod', 'same'); if (g) { seen++; if (g.length !== 300000 || !g.every((b) => b === g[0])) bad++; } }
console.log(JSON.stringify({ bad, seen, corrupt: c.stats.lod?.corrupt || 0 }));`);
  const runs = await Promise.all([1, 2, 3].map((i) => new Promise((res) => { let out = ''; const p = spawn(process.execPath, [script, String(i)]); p.stdout.on('data', (d) => (out += d)); p.on('close', () => res(JSON.parse(out))); })));
  for (const r of runs) { assert.equal(r.bad, 0, 'never a mixed or half-written entry'); assert.equal(r.corrupt, 0); assert.ok(r.seen > 0); }
  const c = createCache({ dir, stamp: 's' }), fin = c.get('lod', 'same'); assert.ok(fin && fin.length === 300000 && fin.every((b) => b === fin[0]), 'the survivor is whole'); assert.ok(!fs.readdirSync(path.join(dir, 'lod')).some((f) => f.endsWith('.tmp')), 'no temp files left');
});

test('state models: a state\'s model is reused when its source and option values equal another build\'s, and not when either changed', async () => {
  const c = newCache(), file = writeAsset(tmp.dir, SRC(), fresh('two_part_state')), out = path.join(tmp.dir, 'state.glb');
  let makes = 0; const make = (tag) => async () => { makes++; fs.writeFileSync(out, 'glb-' + tag); };
  assert.equal(await stateModel(file, { ball: 0.4, tone: 'wood' }, out, make('a'), c), 'built'); assert.equal(fs.readFileSync(out, 'utf8'), 'glb-a');
  fs.rmSync(out); assert.equal(await stateModel(file, { ball: 0.4, tone: 'wood' }, out, make('b'), c), 'cached'); assert.equal(fs.readFileSync(out, 'utf8'), 'glb-a', 'the earlier model, byte for byte'); assert.equal(makes, 1);
  assert.equal(await stateModel(file, { ball: 0.4, tone: 'stone' }, out, make('c'), c), 'built', 'other option values'); assert.equal(await stateModel(file, { tone: 'wood', ball: 0.4 }, out, make('c'), c), 'cached', 'the order of the option values does not matter');
  const before = sourceHash(file); fs.appendFileSync(file, '\n// edit'); assert.notEqual(sourceHash(file), before); assert.equal(await stateModel(file, { ball: 0.4, tone: 'wood' }, out, make('d'), c), 'built', 'the source changed');
  fs.writeFileSync(file.replace('.kiln.js', '.options.json'), '{"tone":"wood"}'); assert.notEqual(sourceHash(file), before + 'x');
  fs.rmSync(out, { force: true }); assert.equal(await stateModel(file, {}, out, make('e'), null), 'built'); assert.equal(await stateModel(file, {}, out, make('e'), null), 'built', 'without a cache it always builds');
});

test('graph and timings: nodes with keys and dependencies; report timings per stage; a line only when asked', async () => {
  const c = newCache(), built = await buildTwo({ breakable: "{ material: 'ceramic', pieces: 6, seed: 1 }" }, c, { breakable: true });
  const g = buildGraph(built, c), by = Object.fromEntries(g.map((x) => [x.id, x]));
  assert.deepEqual(g.map((x) => x.kind).filter((k, i, a) => a.indexOf(k) === i), ['source', 'options', 'geometry', 'material', 'lod', 'fracture', 'render']);
  assert.deepEqual(by['lod:ball'].deps, ['part:ball']); assert.deepEqual(by.fracture.deps, ['part:ball', 'part:column']); assert.deepEqual(by['part:ball'].deps, ['source', 'options']);
  assert.equal(by['lod:ball'].key, lodKey(c, built, built.parts[0], [0.5, 0.2])); assert.match(graphText(g), /^source\s+source\s+[0-9a-f]{12}/);
  const g2 = buildGraph(await buildTwo({ breakable: "{ material: 'ceramic', pieces: 6, seed: 1 }", ballR: '0.35' }, c, { breakable: true }), c), by2 = Object.fromEntries(g2.map((x) => [x.id, x]));
  assert.notEqual(by['part:ball'].key, by2['part:ball'].key); assert.equal(by['part:column'].key, by2['part:column'].key, 'the column is the same node'); assert.equal(by['lod:column'].key, by2['lod:column'].key); assert.notEqual(by.fracture.key, by2.fracture.key);
  const t = built.timings; assert.deepEqual(Object.keys(t), ['load', 'run', 'parts', 'bake', 'lod', 'fracture', 'total']); assert.ok(t.total >= t.run + t.parts && Object.values(t).every((v) => Number.isFinite(v) && v >= 0));
  const st = stageTimer(t); await st('export', async () => 1); st.finish(); assert.ok('export' in st.timings && st.timings.total >= t.total);
  assert.match(timingLine({ run: 12, lod: 40, export: 9, total: 71 }), /^ {2}time {2}run 12 ms, lod 40 ms, export 9 ms, total 71 ms$/);
});

test('kiln build: the default output has no timing line and report.json has timings; --timings and incremental mode print the stages and the cache hits', () => {
  const out = path.join(tmp.dir, 'cli-out'), cache = path.join(tmp.dir, 'cli-cache'); fs.mkdirSync(out);
  const run = (args, env = {}) => spawnSync(process.execPath, [path.join(ROOT, 'bin', 'kiln.js'), 'build', 'dk_floor', '--no-sheet', ...args], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, KILN_OUT_DIR: out, KILN_CACHE_DIR: cache, KILN_INCREMENTAL: '', ...env } });
  const plain = run([]); assert.equal(plain.status, 0, plain.stderr); assert.ok(!/ time /.test(plain.stdout) && !/ cache /.test(plain.stdout), 'nothing extra by default');
  const rep = JSON.parse(fs.readFileSync(path.join(out, 'dk_floor.report.json'), 'utf8')); assert.ok(rep.timings.total > 0 && 'export' in rep.timings && 'check' in rep.timings && 'states' in rep.timings);
  const inc = run(['--timings'], { KILN_INCREMENTAL: '1', KILN_INCREMENTAL_CAP_MB: '4' }); assert.equal(inc.status, 0, inc.stderr); assert.match(inc.stdout, /^ {2}time {2}load \d+ ms, run \d+ ms.*total \d+ ms$/m); assert.match(inc.stdout, /^ {2}cache /m);
  const g = spawnSync(process.execPath, [path.join(ROOT, 'bin', 'kiln.js'), 'build', 'dk_wall', '--graph'], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, KILN_OUT_DIR: out, KILN_CACHE_DIR: cache } });
  assert.match(g.stdout, /^graph dk_wall\nsource /); assert.match(g.stdout, /part:plinth\s+geometry\s+[0-9a-f]{12}\s+<- source, options/); assert.ok(!fs.existsSync(path.join(out, 'dk_wall.glb')), '--graph writes nothing');
});

const walkRun = async (file, cache, o = {}) => (await buildAsset(file, { timeline: false, cache, ...o })).runCache?.state;

test('the source run: stored, verified, then served; keyed by the asset, everything it imports, its sidecars, the option values and the code', async () => {
  const dir = path.join(tmp.dir, 'run1'); fs.mkdirSync(dir);
  const lib = path.join(dir, 'lib.js'), file = path.join(dir, 'runner.kiln.js'), put = (h) => fs.writeFileSync(lib, `export const tall = ${h};`);
  put(1.5);
  const write = (extra = '') => fs.writeFileSync(file, `import { tall } from './lib.js';\nexport const meta = { name: 'runner', budget: 9000, placeholder: true };\nexport const options = { w: { on: 'post', choices: [0.1, 0.2], default: 0.1 } };\nexport default (k, o) => [k.part('post', k.cyl(o.w, tall, { seg: 12 }))];${extra}`);
  write(); const c = newCache();
  assert.deepEqual([await walkRun(file, c), await walkRun(file, c), await walkRun(file, c), await walkRun(file, c)], ['miss', 'verified', 'hit', 'hit']);
  // an option change is a miss; going back to the earlier option is a hit again (already verified)
  assert.equal(await walkRun(file, c, { options: { w: 0.2 } }), 'miss'); assert.equal(await walkRun(file, c, { options: { w: 0.1 } }), 'hit', 'the earlier option\'s entry is still good');
  assert.equal(await walkRun(file, c, { options: { w: 0.2 } }), 'verified', 'the new option is verified on its second build');
  // the imported file changed: a miss, and the output follows it (never the old height)
  // (a running process keeps the module it already imported, so only the key is checked here; each `kiln build` is a fresh process)
  put(2.5); assert.equal(await walkRun(file, c), 'miss', 'the imported file changed: a new key, never the old entry');
  // the asset's own source, a sidecar, and the code stamp each change the key
  write('\n// edited'); assert.equal(await walkRun(file, c), 'miss');
  fs.writeFileSync(file.replace('.kiln.js', '.tweaks.json'), '{}'); assert.equal(await walkRun(file, c), 'miss');
  assert.equal(await walkRun(file, createCache({ dir: c.dir, capBytes: 8 * MB, stamp: 'other-code' })), 'miss', 'a code change anywhere in src/');
  // the cache is off by default (and with cache: false); a build with the replay timeline has its own entries (they hold the replay data too)
  assert.equal((await buildAsset(file, { timeline: false, cache: false })).runCache, null);
  assert.deepEqual([await walkRun(file, c, { timeline: true }), await walkRun(file, c, { timeline: true }), await walkRun(file, c, { timeline: true })], ['miss', 'verified', 'hit']);
});

test('the determinism guard: a screened source is never cached, and an asset that builds differently twice is caught on its verification build and never served', async () => {
  const dir = path.join(tmp.dir, 'run2'); fs.mkdirSync(dir); const c = newCache();
  const asset = (name, body, head = '') => { const f = path.join(dir, name + '.kiln.js'); fs.writeFileSync(f, `${head}export const meta = { name: '${name}', budget: 9000, placeholder: true };\nexport default (k) => [${body}];`); return f; };
  // the static screen: random, dates, files, process.env, node: imports (and not a comment that merely says so)
  for (const [name, body, head, why] of [['rnd', "k.part('a', k.box(1 + Math.random(), 1, 1))", '', /Math\.random in rnd/], ['dt', "k.part('a', k.box(1, 1 + (Date.now() % 2), 1))", '', /Date in dt/], ['fsr', "k.part('a', k.box(1, 1, 1))", "import fs from 'node:fs';\n", /node: import in fsr|fs in fsr/], ['env', "k.part('a', k.box(1, 1, +process.env.KILN_X || 1))", '', /process in env/]]) {
    const f = asset(name, body, head), b1 = await buildAsset(f, { timeline: false, cache: c }), b2 = await buildAsset(f, { timeline: false, cache: c });
    assert.deepEqual([b1.runCache.state, b2.runCache.state], ['uncacheable', 'uncacheable']); assert.match(b1.runCache.reason, why);
  }
  assert.equal(c.entries(), 0, 'nothing of a screened asset was stored');
  assert.equal(await walkRun(asset('quiet', "k.part('a', k.box(1, 1, 1))", '// mentions Math.random( and Date.now only here\n'), c), 'uncacheable', 'a cheap text screen: a line comment that mentions them is refused too (block comments are ignored)');
  // a counter the screen cannot see: the second build differs from the first, so the entry is never trusted
  const f = asset('ctr', "k.part('a', k.box(1, 1 + (globalThis.__kiln_ctr = (globalThis.__kiln_ctr || 0) + 1) * 0.01, 1))");
  const states = []; for (let i = 0; i < 4; i++) states.push((await buildAsset(f, { timeline: false, cache: c })).runCache);
  assert.deepEqual(states.map((s) => s.state), ['miss', 'uncacheable', 'uncacheable', 'uncacheable']); assert.match(states[1].reason, /built differently twice/);
  assert.equal(c.stats.run.uncacheable >= 3, true); delete globalThis.__kiln_ctr;
});

test('the replay timeline is cached with the run: a served build writes the same timeline.json and timeline.glb as a cold build', async () => {
  const { exportTimeline } = await import('../src/export.js'), file = path.join(ROOT, 'assets', 'barrel.kiln.js'), c = newCache(), dir = path.join(tmp.dir, 'tl'); fs.mkdirSync(dir);
  const bytes = (b, tag) => exportTimeline(b, path.join(dir, tag)).then(() => ['timeline.json', 'timeline.glb'].map((e) => fs.readFileSync(path.join(dir, `${tag}.${e}`))));
  const cold = await bytes(await buildAsset(file, { cache: false }), 'cold'), states = [];
  for (let i = 0; i < 3; i++) { const w = await buildAsset(file, { cache: c }); states.push(w.runCache.state); const got = await bytes(w, 'w' + i); assert.ok(got[0].equals(cold[0]) && got[1].equals(cold[1]), `build ${i} (${w.runCache.state}): the replay equals the cold build's`); }
  assert.deepEqual(states, ['miss', 'verified', 'hit']); assert.ok(cold[1].length > 100, 'the barrel has work-in-progress shapes: a real timeline.glb');
});

test('kiln build with KILN_INCREMENTAL=1, three times in a row: the third prints a run hit and writes the same GLB, contract and replay as a cold build', () => {
  const cache = path.join(tmp.dir, 'cli3-cache'), cold = path.join(tmp.dir, 'cli3-cold'), inc = path.join(tmp.dir, 'cli3-inc'); fs.mkdirSync(cold); fs.mkdirSync(inc);
  const run = (out, env) => spawnSync(process.execPath, [path.join(ROOT, 'bin', 'kiln.js'), 'build', 'barrel', '--no-sheet', '--timings'], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, KILN_OUT_DIR: out, KILN_CACHE_DIR: cache, KILN_INCREMENTAL: '', ...env } });
  const c0 = run(cold, {}); assert.equal(c0.status, 0, c0.stderr); assert.ok(!/ cache /.test(c0.stdout), 'a default build prints no cache line');
  const outs = [1, 2, 3].map(() => run(inc, { KILN_INCREMENTAL: '1', KILN_INCREMENTAL_CAP_MB: '4' })); for (const o of outs) assert.equal(o.status, 0, o.stderr);
  assert.match(outs[0].stdout, /cache run 1 miss/); assert.match(outs[1].stdout, /cache run .*1 verified/); assert.match(outs[2].stdout, /cache run 1 hit/);
  for (const f of ['barrel.glb', 'barrel.contract.json', 'barrel.timeline.json', 'barrel.timeline.glb']) assert.ok(fs.readFileSync(path.join(cold, f)).equals(fs.readFileSync(path.join(inc, f))), `${f} equals the cold build's`);
  const rc = JSON.parse(fs.readFileSync(path.join(cold, 'barrel.report.json'), 'utf8')), ri = JSON.parse(fs.readFileSync(path.join(inc, 'barrel.report.json'), 'utf8'));
  const strip = (r) => JSON.parse(JSON.stringify(r, (k, v) => (['timings', 'ms', 'lap', 'glb', 'watch', 'watchLines'].includes(k) ? undefined : v))); assert.deepEqual(strip(ri), strip(rc), 'the report too (minus timings)');
  // no wall-clock assertion here (it flakes on a loaded machine): the served run is proved by the hit line and the equal files
});
