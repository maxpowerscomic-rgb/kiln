/**
 * The build's dependency graph and the incremental caches built on it (docs/incremental.md, spec F1). Every node has a key: the hash of
 * exactly the inputs that can change its output. A node whose key is unchanged is served from the cache (src/cache.js); anything that
 * changes an input changes the key, so nothing stale is ever served. Used only when incremental mode is on; the default build never
 * calls the caching functions. LODs and the fracture are cached by wrapping their entry calls from outside (src/lod.js and
 * src/fracture.js are not changed).
 */
import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';
import { sha, codeStamp, ROOT } from './cache.js';

// ------------------------------------------------------------------ stage timings (always on, additive)
/** A timer for the build's stages: `await stage('export', () => fn())` times fn; `timings` has ms per stage and `total` once finished. */
export function stageTimer(seed = {}) {
  const t0 = performance.now(), timings = { ...seed };
  const stage = async (name, fn) => { const t = performance.now(); try { return await fn(); } finally { timings[name] = Math.round((timings[name] || 0) + performance.now() - t); } };
  stage.timings = timings;
  /** total = what buildAsset spent before this timer started (seed.total) plus the time since. */
  stage.finish = () => { timings.total = Math.round((seed.total || 0) + performance.now() - t0); return timings; };
  return stage;
}
export const TIMING_KEYS = ['load', 'run', 'parts', 'check', 'lod', 'fracture', 'bake', 'export', 'states', 'sheet', 'total'];
/** "  time  run 12 ms, lod 40 ms, export 9 ms, total 71 ms": the stages that ran. */
export const timingLine = (t) => '  time  ' + TIMING_KEYS.filter((k) => t[k] !== undefined).map((k) => `${k} ${t[k]} ms`).join(', ');

// ------------------------------------------------------------------ hashes of what a node depends on
const bytesOf = (a) => Buffer.from(a.buffer, a.byteOffset, a.byteLength);
/** Hash of a geometry: every attribute (name, size, bytes) and the index. */
export function hashGeometry(g) {
  const parts = [];
  for (const k of Object.keys(g.attributes).sort()) { const a = g.attributes[k]; parts.push(k, a.itemSize, a.normalized ? 1 : 0, bytesOf(a.array)); }
  if (g.index) parts.push('index', g.index.array.constructor.name, bytesOf(g.index.array));
  return sha(...parts);
}
const jointKey = (j) => (j ? { type: j.type, pivot: j.pivot ?? null, axis: j.axis ?? null, range: j.range ?? null } : null);
/** What of a part, besides its geometry, the cached things read. */
export const partFacts = (p) => ({ name: p.name, finish: p.finish?.key, swatch: p.swatch, detail: p.detail || null, detailSize: p.detailSize, voxel: p.voxel || 0, material: p.material || null, joint: jointKey(p.joint), rides: p.rides || null, card: !!p.card, volume: p.volume ?? null, copies: p.shape?.copies ? { tris: p.shape.copies.tris, n: p.shape.copies.n } : null });
const sizeOf = (b) => [b.max.x - b.min.x, b.max.y - b.min.y, b.max.z - b.min.z];

// ------------------------------------------------------------------ geometry on disk
/** A list of geometries (or null) as bytes: a JSON header and the raw arrays. Exact: float and index bytes are stored as they are. */
export function encodeGeoms(list) {
  const blobs = [], header = list.map((g) => {
    if (!g) return null;
    const attrs = Object.entries(g.attributes).map(([name, a]) => { blobs.push(bytesOf(a.array)); return { name, itemSize: a.itemSize, normalized: !!a.normalized, type: a.array.constructor.name, bytes: a.array.byteLength }; });
    let index = null; if (g.index) { blobs.push(bytesOf(g.index.array)); index = { type: g.index.array.constructor.name, bytes: g.index.array.byteLength }; }
    return { attrs, index };
  });
  const head = Buffer.from(JSON.stringify(header)), len = Buffer.alloc(4); len.writeUInt32LE(head.length);
  return Buffer.concat([len, head, ...blobs]);
}
const TYPED = { Float32Array, Uint32Array, Uint16Array, Uint8Array, Int16Array, Int8Array, Float64Array, Int32Array };
export function decodeGeoms(buf) {
  const hl = buf.readUInt32LE(0), header = JSON.parse(buf.subarray(4, 4 + hl).toString()); let off = 4 + hl;
  const take = (type, bytes) => { const T = TYPED[type], out = new T(buf.buffer.slice(buf.byteOffset + off, buf.byteOffset + off + bytes)); off += bytes; return out; };
  return header.map((h) => {
    if (!h) return null;
    const g = new THREE.BufferGeometry();
    for (const a of h.attrs) g.setAttribute(a.name, new THREE.BufferAttribute(take(a.type, a.bytes), a.itemSize, a.normalized));
    if (h.index) g.setIndex(new THREE.BufferAttribute(take(h.index.type, h.index.bytes), 1));
    g.computeBoundingBox();
    return g;
  });
}

// ------------------------------------------------------------------ levels of detail, one part at a time
/** The key of one part's levels: its geometry, what makes it kept or dropped, the shares, the asset's size (the error and drop limits are shares of it). */
export function lodKey(cache, built, p, shares, geoHash = hashGeometry(p.geometry)) {
  const carried = built.parts.some((q) => q.rides === p.name);
  return cache.key('lod', geoHash, { joint: !!p.joint, carried, copies: partFacts(p).copies, shares, big: Math.max(...sizeOf(built.bounds)), tol: 1 });
}
/**
 * built.lods with every part's levels served from the cache when its key is unchanged. A missed part is simplified by the real makeLods
 * on its own (with a stand-in that rides on it when other parts ride on it, so it is kept whole as it would be among the others), at the
 * same asset size. The result equals makeLods(built).
 */
export async function cachedLods(built, cache, lodMod) {
  const shares = lodMod.lodShares(built.meta);
  if (!shares.length || !built.parts.length) return lodMod.makeLods(built);
  const per = new Map();
  for (const p of built.parts) {
    const geo = hashGeometry(p.geometry), key = lodKey(cache, built, p, shares, geo), hit = cache.get('lod', key);
    if (hit) { per.set(p.name, decodeGeoms(hit)); continue; }
    const carried = built.parts.some((q) => q.rides === p.name), ghost = carried ? [standIn(p.name)] : [];
    const lods = await lodMod.makeLods({ meta: built.meta, bounds: built.bounds, parts: [p, ...ghost] });
    const levels = shares.map((_, i) => lods[i].parts.get(p.name) || null);
    cache.put('lod', key, encodeGeoms(levels)); per.set(p.name, levels);
  }
  const full = built.parts.reduce((s, p) => s + p.tris, 0);
  return shares.map((share, i) => {
    const parts = new Map(), dropped = []; let tris = 0;
    for (const p of built.parts) { const g = per.get(p.name)[i]; if (!g) { dropped.push(p.name); continue; } parts.set(p.name, g); tris += g.index.count / 3; }
    return { level: i + 1, share, tris, full, parts, dropped };
  });
}
function standIn(rides) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([0, 0, 0, 1e-3, 0, 0, 0, 1e-3, 0]), 3)); g.setIndex(new THREE.BufferAttribute(new Uint16Array([0, 1, 2]), 1)); g.computeBoundingBox();
  return { name: '__stand_in__', rides, geometry: g, tris: 1, joint: null, shape: null };
}

// ------------------------------------------------------------------ the fracture, as a whole
export function fractureKey(cache, built, settings) {
  const parts = built.parts.map((p) => [partFacts(p), hashGeometry(p.geometry)]);
  return cache.key('fracture', parts, settings, { origin: built.meta.origin || 'base', bounds: [built.bounds.min.toArray(), built.bounds.max.toArray()] });
}
const r3v = (b) => ({ min: b.min.toArray(), max: b.max.toArray() });
function encodeFracture(B) {
  const geoms = [], pieces = B.pieces.map((pc) => ({ ...pc, box: r3v(pc.box), prims: pc.prims.map((pr) => { geoms.push(pr.geometry); return { part: pr.part.name }; }) }));
  const meta = Buffer.from(JSON.stringify({ settings: B.settings, pieces, bonds: B.bonds, warnings: B.warnings, materials: B.materials, stats: B.stats })), len = Buffer.alloc(4); len.writeUInt32LE(meta.length);
  return Buffer.concat([len, meta, encodeGeoms(geoms)]);
}
function decodeFracture(buf, built) {
  const ml = buf.readUInt32LE(0), M = JSON.parse(buf.subarray(4, 4 + ml).toString()), geoms = decodeGeoms(buf.subarray(4 + ml)); let gi = 0;
  const byName = new Map(built.parts.map((p) => [p.name, p]));
  const pieces = M.pieces.map((pc) => ({ ...pc, box: new THREE.Box3(new THREE.Vector3(...pc.box.min), new THREE.Vector3(...pc.box.max)), prims: pc.prims.map((pr) => ({ part: byName.get(pr.part), geometry: geoms[gi++] })) }));
  return { settings: M.settings, pieces, bonds: M.bonds, warnings: M.warnings, materials: M.materials, stats: M.stats };
}
/** fracture(k, built, settings) served from the cache when the parts, the settings and the asset's bounds are unchanged. */
export function cachedFracture(k, built, settings, cache, fracture) {
  const key = fractureKey(cache, built, settings), hit = cache.get('fracture', key);
  if (hit) { try { return decodeFracture(hit, built); } catch { /* unreadable: cut again */ } }
  const B = fracture(k, built, settings);
  cache.put('fracture', key, encodeFracture(B));
  return B;
}

// ------------------------------------------------------------------ state models
const SIDECARS = ['.options.json', '.tweaks.json', '.break.json', '.rig.json', '.lock.json'];
/** Hash of an asset's source and the sidecar files that change what it builds. */
export function sourceHash(file) {
  const abs = path.resolve(file), base = abs.replace(/\.kiln\.js$/, ''), read = (f) => (fs.existsSync(f) ? fs.readFileSync(f) : '');
  return sha(read(abs), ...SIDECARS.map((e) => read(base + e)));
}
/**
 * One state model (a state that changes the shape through options): with a cache, the GLB bytes are reused when the source, its sidecars
 * and the option values are the same as in another build; without one, make() just runs. make() writes the GLB to `outFile`.
 */
export async function stateModel(file, values, outFile, make, cache = null) {
  if (!cache) { await make(); return 'built'; }
  const key = cache.key('state', sourceHash(file), values), hit = cache.get('state', key);
  if (hit) { fs.mkdirSync(path.dirname(outFile), { recursive: true }); fs.writeFileSync(outFile, hit); return 'cached'; }
  await make();
  try { cache.put('state', key, fs.readFileSync(outFile)); } catch { /* no entry */ }
  return 'built';
}

// ------------------------------------------------------------------ texture bake: keys per chart
let bakerStamp;
/** The baker's code version: its browser-side source and the unwrap that lays charts out. */
export const bakerVersion = () => (bakerStamp ||= sha(fs.existsSync(path.join(ROOT, 'src/render/bake.js')) ? fs.readFileSync(path.join(ROOT, 'src/render/bake.js')) : '', fs.readFileSync(path.join(ROOT, 'src/surfs.js'))));
/** The key of one part's texture work: its geometry, its surface settings, the drawn views that touch it, the texture size and the baker's version. */
export function chartKey(cache, built, p, version = bakerVersion()) {
  const job = built.baked?.job, list = built.parts.filter((q) => q.surf), i = list.indexOf(p), bit = job?.parts?.[i]?.bit ?? 0;
  // the drawn views that touch this part (bit k of its mask), with their rectangles, which are measured over the whole model
  const touching = (job?.layers || []).filter((l, k) => (bit >> k) & 1).map((l) => ({ n: l.n, ops: l.ops, range: l.range, flip: l.flip, u: l.u, v: l.v, rect: l.rect }));
  // the part's geometry includes its atlas uv, so a change anywhere that moves its chart changes the key
  return cache.key('bake', hashGeometry(p.geometry), p.surf || null, touching, job?.size ?? null, { painted: job?.painted ?? 0, relief: job?.relief ?? 1, ppm: job?.ppm ?? null }, version);
}
/**
 * Bake per part through `baker(names) -> Map(name -> Buffer)`, asking it only for the parts whose chart key missed. The real baker
 * (src/render/bake.js through src/render.js) draws the whole atlas in one browser call, so this is exercised with a stand-in; see docs/incremental.md.
 */
export async function bakeCharts(built, cache, baker) {
  const parts = built.parts.filter((p) => p.surf), out = new Map(), missing = [];
  for (const p of parts) { const key = chartKey(cache, built, p), hit = cache.get('bake', key); if (hit) out.set(p.name, hit); else missing.push([p, key]); }
  if (missing.length) { const got = await baker(missing.map(([p]) => p.name)); for (const [p, key] of missing) { const b = got.get(p.name); out.set(p.name, b); cache.put('bake', key, b); } }
  return out;
}

// ------------------------------------------------------------------ the graph, for `kiln build <id> --graph`
/** Nodes { id, kind, key, deps, note } for a built asset. Keys are full hashes; print them shortened. */
export function buildGraph(built, cache = { key: (k, ...i) => sha(codeStamp(), k, ...i) }) {
  const nodes = [], add = (id, kind, key, deps = [], note = '') => nodes.push({ id, kind, key, deps, note });
  const optionValues = built.options?.values || {};
  add('source', 'source', sha(sourceHash(built.file)), [], path.basename(built.file));
  add('options', 'options', sha(optionValues, Object.keys(built.options?.defs || {})), ['source'], Object.entries(optionValues).map(([k, v]) => `${k}=${v}`).join(' ') || 'none');
  const geo = new Map();
  for (const p of built.parts) { const h = hashGeometry(p.geometry); geo.set(p.name, h); add('part:' + p.name, 'geometry', sha(h, partFacts(p)), ['source', 'options'], `${p.tris} tris`); }
  const mats = new Map(); for (const p of built.parts) { const k = p.finish.key + (p.detail ? `.${p.swatch}.${p.detail}` : ''); (mats.get(k) || mats.set(k, []).get(k)).push(p.name); }
  for (const [k, names] of mats) add('material:' + k, 'material', sha(k), names.map((n) => 'part:' + n), `${names.length} parts`);
  if (built.baked) { for (const p of built.parts.filter((q) => q.surf)) add('bake:' + p.name, 'bake', chartKey(cache, built, p), ['part:' + p.name], `surf ${p.surf.type || ''}, texture ${built.baked.job.size}`); }
  for (const [sn, s] of Object.entries(built.states || {})) if (s.options) add('state:' + sn, 'state', cache.key('state', sourceHash(built.file), { ...optionValues, ...s.options }), ['source', 'options'], JSON.stringify(s.options));
  const shares = built.lods?.length ? built.lods.map((l) => l.share) : [];
  if (shares.length) for (const p of built.parts) add('lod:' + p.name, 'lod', lodKey(cache, built, p, shares, geo.get(p.name)), ['part:' + p.name], `levels ${shares.join(', ')}`);
  if (built.breakable) add('fracture', 'fracture', fractureKey(cache, built, built.breakable.settings), built.parts.map((p) => 'part:' + p.name), `${built.breakable.pieces.length} pieces`);
  add('render', 'render', sha(nodes.filter((n) => n.kind !== 'options').map((n) => n.key)), nodes.filter((n) => ['geometry', 'bake', 'lod', 'fracture'].includes(n.kind)).map((n) => n.id).slice(0, 4).concat(['...']), 'contact sheet: every part, the levels, the pieces');
  return nodes;
}
export function graphText(nodes) {
  const w = Math.max(...nodes.map((n) => n.id.length)) + 2;
  return nodes.map((n) => `${n.id.padEnd(w)}${n.kind.padEnd(9)}${n.key.slice(0, 12)}  <- ${n.deps.join(', ') || '-'}${n.note ? '   ' + n.note : ''}`).join('\n');
}

// ------------------------------------------------------------------ the source run
/**
 * Caching the asset's own run (opt-in, same switch). What is cached is everything the later stages read from the run: each part's final
 * geometry, settings and (as a raw mesh, rebuilt on first use) its solid, the baked atlas job, anchors, effects and bounds. It is served
 * only when the asset is provably the same code and the same inputs, and only for assets that behave deterministically:
 *   1. a static screen refuses assets whose source or imports contain Math.random(, Date., new Date, fs., node: imports, require(, process.env,
 *      process.hrtime or performance.now (a cheap text screen: it can refuse an asset that only mentions them in a comment);
 *   2. an asset that holds something a cache cannot store (a function in a part's settings other than a per-triangle paint rule, scattered
 *      copies, cut-out cards, a straightening function for baked bends) is refused;
 *   3. a new entry is "unverified": the next build of the asset runs the code again and compares the two results byte for byte before the
 *      entry is trusted; a mismatch records the asset as uncacheable (cache entry kind "uncacheable") and it is never served.
 */
const SCREEN = [[/\bMath\.random\s*\(/, 'Math.random'], [/\bDate\.|new Date\b/, 'Date'], [/\bfs\./, 'fs'], [/(?:from\s+|import\s*\(\s*|import\s+)['"]node:/, 'node: import'], [/\brequire\s*\(/, 'require'], [/\bprocess\.(?:env|hrtime)/, 'process'], [/\bperformance\.now/, 'performance.now']];
/** [path, text] of an asset and every file it imports from the project (relative imports, recursively). */
export function importClosure(file) {
  const seen = new Map(), re = /(?:\bfrom\s*|\bimport\s*\(?\s*)['"](\.{1,2}\/[^'"]+)['"]/g;
  const walk = (f) => {
    if (seen.has(f) || !fs.existsSync(f)) return;
    const text = fs.readFileSync(f, 'utf8'); seen.set(f, text);
    for (const m of text.matchAll(re)) { let t = path.resolve(path.dirname(f), m[1]); if (!/\.[cm]?js$|\.json$/.test(t)) t += '.js'; walk(t); }
  };
  walk(path.resolve(file));
  return [...seen.entries()].sort(([a], [b]) => a.localeCompare(b));
}
/** The first reason the source of an asset (and what it imports) must not be cached, or null. */
export function screenSource(files) {
  for (const [f, text] of files) { const code = text.replace(/\/\*[\s\S]*?\*\//g, ''); for (const [re, why] of SCREEN) if (re.test(code)) return `${why} in ${path.basename(f)}`; }
  return null;
}
class Uncacheable extends Error {}
const raw = (a) => ({ numProp: a.numProp, vertProperties: Float32Array.from(a.vertProperties), triVerts: Uint32Array.from(a.triVerts) });

/** The core of a built asset as bytes; throws Uncacheable when something cannot be stored. */
export function serializeCore({ parts, baked, effects, anchors, bounds, cardAtlas, timeline = null }) {
  if (cardAtlas) throw new Uncacheable('cut-out cards');
  const geoms = [], blobs = [];
  const metas = parts.map((p) => {
    if (p.card || p.shape?.copies || p.shape?.cardset) throw new Uncacheable(`scattered copies or cards in part "${p.name}"`);
    if (p.shape?.rest) throw new Uncacheable(`a straightening function (bend with a baked surface) in part "${p.name}"`);
    const f = {};
    for (const [k, v] of Object.entries(p)) {
      if (['shape', 'geometry', 'paint'].includes(k)) continue;
      JSON.stringify(v, (kk, x) => { if (typeof x === 'function') throw new Uncacheable(`a function in part "${p.name}".${k}`); return x; });
      f[k] = v;
    }
    const mesh = raw(p.shape.m.getMesh()); blobs.push(mesh.vertProperties, mesh.triVerts); geoms.push(p.geometry);
    return { fields: f, paint: p.paint ? p.paint.map((r) => ({ swatch: r.swatch, ...(r.band && { band: r.band }), ...(r.where && { perTriangle: true }) })) : null, numProp: mesh.numProp, vp: mesh.vertProperties.byteLength, tv: mesh.triVerts.byteLength };
  });
  // the replay (kiln build writes it as <id>.timeline.json and .timeline.glb): the source lines, the per-line states and each work-in-progress shape's geometry
  const tl = timeline ? { source: timeline.source, states: timeline.states, ids: timeline.shapes.map((x) => x.id), count: timeline.shapes.length } : null;
  const tgeoms = timeline ? timeline.shapes.map((x) => x.geometry) : [];
  const head = JSON.stringify({ tl, metas, effects, anchors, bounds: { min: bounds.min.toArray(), max: bounds.max.toArray() }, baked: baked ? { job: baked.job, pixelsPerMetre: baked.pixelsPerMetre, charts: baked.charts, bytes: baked.data.byteLength } : null }, (k, x) => { if (typeof x === 'function') throw new Uncacheable('a function in effects, anchors or the baked job'); return x; });
  const g = encodeGeoms([...geoms, ...tgeoms]), hb = Buffer.from(head), len = Buffer.alloc(8); len.writeUInt32LE(hb.length, 0); len.writeUInt32LE(g.length, 4);
  return Buffer.concat([len, hb, g, ...blobs.map(bytesOf), ...(baked ? [bytesOf(baked.data)] : [])]);
}
/** The core back from bytes. k is the modelling kit (for rebuilding each part's solid when something first reads it). */
export function deserializeCore(buf, k) {
  const hl = buf.readUInt32LE(0), gl = buf.readUInt32LE(4), H = JSON.parse(buf.subarray(8, 8 + hl).toString()), geoms = decodeGeoms(buf.subarray(8 + hl, 8 + hl + gl));
  let off = 8 + hl + gl; const take = (T, bytes) => { const out = new T(buf.buffer.slice(buf.byteOffset + off, buf.byteOffset + off + bytes)); off += bytes; return out; };
  const parts = H.metas.map((m, i) => {
    const vertProperties = take(Float32Array, m.vp), triVerts = take(Uint32Array, m.tv); let solid = null;
    const shape = { copies: undefined, rest: null, get m() { return (solid ||= new k.Manifold(new k.Mesh({ numProp: m.numProp, vertProperties, triVerts }))); } };
    return { ...m.fields, paint: m.paint ? m.paint.map((r) => ({ ...r, where: r.perTriangle ? () => false : undefined })) : null, shape, geometry: geoms[i] };
  });
  const bounds = new THREE.Box3(new THREE.Vector3(...H.bounds.min), new THREE.Vector3(...H.bounds.max));
  const baked = H.baked ? { data: take(Float32Array, H.baked.bytes), job: H.baked.job, pixelsPerMetre: H.baked.pixelsPerMetre, charts: H.baked.charts } : null;
  const timeline = H.tl ? { source: H.tl.source, states: H.tl.states, shapes: H.tl.ids.map((id, i) => ({ id, geometry: geoms[H.metas.length + i] })) } : null;
  return { parts, baked, effects: H.effects, anchors: H.anchors, bounds, cardAtlas: null, timeline };
}

/**
 * Look the run up. Returns { state, key, codeKey, reason?, core? }:
 *   'uncacheable' (screen, an earlier mismatch or a refusal; reason says why) | 'miss' | 'verify' (an unverified entry: run again, then runVerify) | 'hit' (verified: core is ready).
 */
export function runLookup(cache, file, optionValues, k, timeline = false) {
  const files = importClosure(file), why = screenSource(files);
  if (why) { cache.note('run', 'uncacheable'); return { state: 'uncacheable', reason: why }; }
  const base = file.replace(/\.kiln\.js$/, ''), side = SIDECARS.map((e) => (fs.existsSync(base + e) ? fs.readFileSync(base + e) : ''));
  const codeKey = cache.key('runcode', files.map(([f, t]) => [path.relative(ROOT, f), t]), side), key = cache.key('run', codeKey, optionValues, { timeline: !!timeline });
  const bad = cache.get('uncacheable', codeKey); if (bad) { cache.note('run', 'uncacheable'); return { state: 'uncacheable', reason: bad.toString(), codeKey, key }; }
  const entry = cache.get('run', key); if (!entry) return { state: 'miss', key, codeKey };
  const ok = cache.get('runok', key);
  if (!ok) { cache.stats.run.hit--; cache.note('run', 'verify'); return { state: 'verify', key, codeKey, entry }; }
  try { return { state: 'hit', key, codeKey, core: deserializeCore(entry, k) }; } catch { return { state: 'miss', key, codeKey }; }
}
/** After a cold run on a miss: store the result unverified (or record why it cannot be stored). */
export function runStore(cache, lookup, core) {
  try { cache.put('run', lookup.key, serializeCore(core)); } catch (e) { if (!(e instanceof Uncacheable)) throw e; cache.put('uncacheable', lookup.codeKey, Buffer.from(e.message)); lookup.state = 'uncacheable'; lookup.reason = e.message; cache.note('run', 'uncacheable'); }
}
/** After a cold run on an unverified entry: equal bytes trust it, different bytes make the asset uncacheable for good. */
export function runVerify(cache, lookup, core) {
  let now; try { now = serializeCore(core); } catch (e) { if (!(e instanceof Uncacheable)) throw e; cache.put('uncacheable', lookup.codeKey, Buffer.from(e.message)); lookup.state = 'uncacheable'; lookup.reason = e.message; return; }
  if (Buffer.compare(now, lookup.entry) === 0) { cache.put('runok', lookup.key, Buffer.from('1')); lookup.state = 'verified'; cache.note('run', 'verified'); }
  else { const why = 'the asset built differently twice (not deterministic)'; cache.put('uncacheable', lookup.codeKey, Buffer.from(why)); lookup.state = 'uncacheable'; lookup.reason = why; cache.note('run', 'uncacheable'); }
}
