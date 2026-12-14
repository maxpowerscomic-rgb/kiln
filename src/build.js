/**
 * Asset source file -> finished parts (Three.js geometry with normals and palette UVs),
 * effect anchors, and a build timeline (the model after each line of code).
 *
 * An asset is a module in assets/ :
 *   export const meta = { name, ref?, budget?, origin?, style?, voxel? }
 *   export default (k) => [ k.part('body', shape, { swatch: 'wood' }), k.fx('fire', {...}), ... ]
 */
import * as THREE from 'three';
import { toCreasedNormals, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';
import { loadKit, trace } from './dsl.js';
import { swatchUV } from './palette.js';
import { resolveFinish } from './finishes.js';
import { voxelize } from './voxel.js';
import { resolveSurf, unwrap, TIERS, SURFS } from './surfs.js';

export function manifoldGeometry(m) {
  const mesh = m.getMesh(), np = mesh.numProp, src = mesh.vertProperties, n = src.length / np;
  const xyz = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) xyz[i * 3 + c] = src[i * np + c];
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(xyz, 3));
  g.setIndex(new THREE.BufferAttribute(mesh.triVerts.slice(), 1));
  return g;
}

/**
 * Options are the knobs an asset's code exposes:  export const options = { wheel_size: { on: 'wheels', min: 0.3, max: 0.5, default: 0.4 },
 * bumper: { on: 'front_bumper', choices: ['classic', 'sport'] } }.  The chosen values reach the code as its second argument.
 */
export function resolveOptions(defs = {}, ...layers) {
  const values = {};
  for (const [k, d] of Object.entries(defs)) {
    let v = d.default ?? (d.choices ? d.choices[0] : d.min ?? 0);
    for (const l of layers) if (l && l[k] !== undefined) v = l[k];
    if (d.choices) { if (!d.choices.includes(v)) v = d.default ?? d.choices[0]; }
    else if (typeof d.min === 'number') v = Math.min(d.max ?? Infinity, Math.max(d.min, +v || 0));
    values[k] = v;
  }
  return values;
}
/**
 * States are named presets a game can switch between:  export const states = { on: { glow: { headlights: 1 } },
 * driving: { glow: { headlights: 1 }, spin: { wheel_left: 3 } }, open: { joints: { lid: 1 } }, wrecked: { options: { damage: 'wrecked' } } }
 *   joints  { part: 0..1 }   how far each moving part is open       spin  { part: turns per second }
 *   glow    { part: 0..3 }   brightness of a glowing part (0 = off) hide  [parts]
 *   options { key: value }   a different shape: built as its own model file
 */
export function normStates(states) {
  const out = {};
  for (const [name, s] of Object.entries(states || {})) { if (!/^[a-z0-9_]+$/.test(name) || !s || typeof s !== 'object') continue; out[name] = { label: s.label || name.replace(/_/g, ' '), joints: s.joints || {}, spin: s.spin || {}, glow: s.glow || {}, hide: [].concat(s.hide || []), options: s.options || null }; }
  return out;
}
export const optionsFile = (abs) => abs.replace(/\.kiln\.js$/, '.options.json');
export async function buildAsset(file, { timeline = true, options = null, breakable = true, cache, locks = true, draft = false, geometryOnly = false, draftMeshes = null, textures = true } = {}) {   // locks: false ignores assets/<id>.lock.json; draft: parts only, no wear, levels or pieces
  const abs = path.resolve(file), T = { t0: performance.now() }, lap = (name) => { const n = performance.now(); T[name] = Math.round((T[name] || 0) + n - T.last); T.last = n; };    // stage timings (built.timings), always on
  T.last = T.t0;
  if (geometryOnly && !draft) throw Error("geometryOnly requires draft mode");
  const k = await loadKit();
  // Reusable parametric pieces (gem, hoop, rivets, ...) live in src/parts.js as k.parts.*
  if (fs.existsSync(new URL('./parts.js', import.meta.url))) k.parts = (await import('./parts.js')).makeParts(k);
  Object.assign(k, (await import('./detail.js')).makeDetail(k));
  k.batch = (await import('./batch.js')).makeBatch(k);
  k.fibres=(await import('./fibres.js')).makeFibres(k);
  k.vehicle = (await import('./vehicle.js')).makeVehicle(k);
  k.rocks = (await import('./rockkit.js')).makeRocks(k);
  Object.assign(k, (await import('./blend.js')).makeBlend(k));
  lap('load');
  Object.assign(trace, { on: timeline, depth: 0, steps: [], file: path.basename(abs) });
  // Incremental mode (KILN_INCREMENTAL=1, or "incremental": true in kiln.config.json; the `cache` option overrides it) serves the asset's own run, each part's levels and the fracture from a content-addressed cache; the default path is unchanged.
  const inc = cache === false ? null : cache || (await import('./cache.js')).incrementalCache(), graph = inc ? await import('./buildgraph.js') : null;
  let mod, specs, runLook = null, restored = null, lockReport = null, lockedSpecs = null;
  const lockMod = fs.existsSync(abs.replace(/\.kiln\.js$/, '.lock.json')) && locks ? await import('./lock.js') : null, locked = lockMod?.readLocks(abs) || null;     // parts kept exactly as they were (src/lock.js)
  try {
    mod = await import(pathToFileURL(abs).href + '?t=' + Date.now());
    let saved = null; try { saved = JSON.parse(fs.readFileSync(optionsFile(abs), 'utf8')); } catch { /* none chosen yet */ }
    var optionDefs = mod.options || {}, optionValues = resolveOptions(optionDefs, saved, options);
    if (inc && !locked && !draft) { runLook = graph.runLookup(inc, abs, optionValues, k, timeline); if (runLook.state === 'hit') restored = runLook.core; }     // with a replay (kiln build) the entry also holds the trace's timeline data
    if (!restored) specs = await mod.default(k, optionValues);
  } finally { trace.on = false; }
  lap('run');
  const meta = { name: path.basename(abs).replace(/\.kiln\.js$|\.js$/, ''), budget: 2000, ...(mod.meta || {}) };
  if (meta.ref && !path.isAbsolute(meta.ref)) meta.ref = path.resolve(path.dirname(abs), meta.ref);
  const makeCore = async () => {            // everything from the run's specs to the parts' final geometry: what the run cache stores
  specs = (Array.isArray(specs) ? specs : specs.parts).flat().filter(Boolean);
  if (locked) ({ specs, report: lockReport } = lockMod.applyLocks(specs, locked, k));
  // Effect settings adjusted with the app's sliders live beside the asset and override the code's values.
  let tweaks = {}; try { tweaks = JSON.parse(fs.readFileSync(abs.replace(/\.kiln\.js$/, '.tweaks.json'), 'utf8')); } catch { /* none */ }
  const effects = specs.filter((s) => s.fx).map(({ fx, _unknown, ...e }, i) => ({ ...e, ...(tweaks.fx?.[i] || {}), ...(_unknown?.length && { _unknown }) }));
  const anchors = specs.filter((s) => s.anchor).map(({ anchor, ...a }) => a);
  const drawn = specs.filter((s) => s.drawn);
  specs = specs.filter((s) => !s.fx && !s.anchor && !s.drawn);
  if (meta.detail && !TIERS[meta.detail]) throw new Error(`meta.detail is 'game', 'high' or 'hyper', not "${meta.detail}"`);
  if (draft) lockedSpecs = specs.map((s) => ({ ...s }));
  // One baked part makes the whole asset baked, so every surface matches.
  const baking = meta.style !== 'toon' && meta.style !== 'voxel' && (specs.some((s) => s.surf && !s.shape.cardset) || meta.surface === 'baked');

  // Cut-out cards (src/cards.js) have their own texture set and material: lay them out first, so every card knows its place in the atlas.
  const cardSets = specs.filter((s) => s.shape.cardset).map((s) => s.shape.cardset), cardAtlas = cardSets.length ? (await import('./cards.js')).prepareCards(cardSets, meta) : null;
  const { cardsGeometry } = cardAtlas ? await import('./cards.js') : {};
  const names = new Set(), ids=new Set();
  const parts = specs.map((s) => {
    const id=s.id??meta.partIds?.[s.name]??s.name;
    if(typeof id!=='string'||!id.trim()||ids.has(id)&&!names.has(s.name))throw Error('Invalid or duplicate part ID '+id+' on '+s.name);
    ids.add(id);
    if(s.id!==undefined||meta.partIds?.[s.name]!==undefined)s={...s,id};
    if (names.has(s.name)) throw new Error(`Two parts are both named "${s.name}"`);
    names.add(s.name);
    const voxel = s.voxel || (meta.style === 'voxel' ? meta.voxel || 0.05 : 0);
    const card = !!s.shape.cardset;
    return { ...s, voxel, card, finish: resolveFinish(s.finish), surf: baking && !card ? resolveSurf(s.surf || autoSurf(s), s.name) : null, status: s.shape.m.status(), volume: s.shape.m.volume(), geometry: card ? cardsGeometry(s.shape.cardset, cardAtlas.size) : s.shape.copies ? copiesGeometry(s.shape.copies) : manifoldGeometry(s.shape.m) };
  });

  // A native option may affect arbitrary geometry. Compare actual raw mesh
  // bytes before reusing crease processing, never trust option hints alone.
  const meshHash=geometryOnly&&draftMeshes?(await import('./buildgraph.js')).hashGeometry:null;
  const all = new THREE.Box3();
  for (const p of parts) { p.geometry.computeBoundingBox(); all.union(p.geometry.boundingBox); }

  for (const p of parts) {
    // Non-indexed triangles with normals: creased for smooth parts, cube faces for voxel parts.
    if (p.card) { p.tris = p.geometry.index.count / 3; continue; }          // a card set is already indexed, with its own uv and shading
    const key=meshHash&&!p.voxel&&!p.shape.copies ? meshHash(p.geometry)+'/'+p.smooth : null;
    const prior=key&&(draftMeshes.next.get(key)||draftMeshes.previous.get(key));
    if(prior){
      p.geometry=prior;p.tris=prior.attributes.position.count/3;
      draftMeshes.next.set(key,prior);draftMeshes.hits++;
      continue;
    }
    let g = p.voxel ? voxelize(p.geometry, p.voxel) : p.shape.copies ? p.geometry : toCreasedNormals(p.geometry.toNonIndexed(), (p.smooth * Math.PI) / 180);
    g.computeBoundingBox();
    if(key)draftMeshes.next.set(key,g);
    if (geometryOnly) { p.geometry = g; p.tris = g.attributes.position.count / 3; continue; }
    if (p.surf) { p.flat = g; p.tris = g.attributes.position.count / 3; continue; }
    // Height bands cut the triangles exactly at their edges, so colour boundaries are crisp.
    if (p.paint && !p.voxel) {
      const b0 = g.boundingBox, cuts = new Set();
      for (const r of p.paint) if (r.band) for (const hgt of r.band) if (hgt > 0 && hgt < 1) cuts.add(b0.min.y + hgt * (b0.max.y - b0.min.y));
      for (const y of cuts) g = cutAtY(g, y);
      // projected paint (src/quality.js): split along each shape's outline seen from its side; only rules that ask for it
      if (p.paint.some((r) => r.project)) g = (await import('./quality.js')).projectPaint(g, p.paint);
      g.computeBoundingBox();
    }
    const bb = p.grad === 'asset' ? (p.lockBox ? new THREE.Box3(new THREE.Vector3(...p.lockBox[0]), new THREE.Vector3(...p.lockBox[1])) : all) : g.boundingBox, own = g.boundingBox;
    const [g0, g1] = Array.isArray(p.grad) ? p.grad : [0, 1];
    const pos = g.attributes.position, nrm = g.attributes.normal, cyA = g.attributes.cy, uv = new Float32Array(pos.count * 2);
    // Gradient direction: project onto an axis (light end = far along it), or radial around Y.
    const ax = p.gradAxis === 'radial' ? null : new THREE.Vector3(...(Array.isArray(p.gradAxis) ? p.gradAxis : { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] }[p.gradAxis] || [0, 1, 0])).normalize();
    let lo = Infinity, hi = -Infinity, rMax = 1e-9;
    const cxz = [(bb.min.x + bb.max.x) / 2, (bb.min.z + bb.max.z) / 2], v = new THREE.Vector3();
    const proj = (i) => { v.fromBufferAttribute(pos, i); if (cyA) v.y = cyA.getX(i); return ax ? v.dot(ax) : Math.hypot(v.x - cxz[0], v.z - cxz[1]); };
    if (ax) for (const c of [0, 1, 2, 3, 4, 5, 6, 7]) { const d = new THREE.Vector3(c & 1 ? bb.max.x : bb.min.x, c & 2 ? bb.max.y : bb.min.y, c & 4 ? bb.max.z : bb.min.z).dot(ax); lo = Math.min(lo, d); hi = Math.max(hi, d); }
    else for (let i = 0; i < pos.count; i++) rMax = Math.max(rMax, proj(i));
    const hOwn = own.max.y - own.min.y || 1;
    const sx = own.max.x - own.min.x, sz = own.max.z - own.min.z;
    const round = p.detail && Math.abs(sx - sz) < 0.15 * Math.max(sx, sz), turns = Math.max(1, Math.round((Math.PI * (sx + sz) / 2) / p.detailSize));
    const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), fn = new THREE.Vector3();
    for (let t = 0; t < pos.count; t += 3) {
      let swatch = p.swatch;
      if (p.paint) {
        a.fromBufferAttribute(pos, t); b.fromBufferAttribute(pos, t + 1); c.fromBufferAttribute(pos, t + 2);
        fn.subVectors(b, a).cross(c.clone().sub(a)).normalize();
        const cx = (a.x + b.x + c.x) / 3, cy = (a.y + b.y + c.y) / 3, cz = (a.z + b.z + c.z) / 3;
        const f = { x: cx, y: cy, z: cz, nx: fn.x, ny: fn.y, nz: fn.z, h: (cy - own.min.y) / hOwn };
        for (const rule of p.paint) if (rule.band ? f.h >= rule.band[0] && f.h <= rule.band[1] : rule.where(f)) swatch = rule.swatch;
      }
      for (let i = t; i < t + 3; i++) {
        let tt = p.grad === 'flat' ? 0.5 : ax ? (hi - proj(i)) / (hi - lo || 1) : proj(i) / rMax;
        tt = g0 + (g1 - g0) * tt;
        // Faces that point straight down take the dark end of the swatch: the "dark underside line".
        const down = Math.min(1, Math.max(0, (-nrm.getY(i) - 0.7) / 0.3));
        tt += (1 - tt) * down * p.under;
        if (p.detail) { uv[i * 2 + 1] = 0.004 + Math.min(1, Math.max(0, tt)) * 0.992; continue; }   // own texture: v is the gradient
        const [u, w] = swatchUV(swatch, tt);
        uv[i * 2] = u; uv[i * 2 + 1] = w;
      }
      if (p.detail) {
        // u runs across the gradient: around the part if it is round, else along the face's own plane.
        a.fromBufferAttribute(pos, t); b.fromBufferAttribute(pos, t + 1); c.fromBufferAttribute(pos, t + 2);
        fn.subVectors(b, a).cross(c.clone().sub(a)).normalize();
        const us = [a, b, c].map((q) => (round ? (Math.atan2(q.z - cxz[1], q.x - cxz[0]) / (2 * Math.PI) + 0.5) * turns : (Math.abs(fn.x) > Math.abs(fn.z) ? q.z : q.x) / p.detailSize));
        if (round) { const mx = Math.max(...us); for (let k = 0; k < 3; k++) if (mx - us[k] > turns / 2) us[k] += turns; }   // keep a triangle on one side of the seam
        for (let k = 0; k < 3; k++) uv[(t + k) * 2] = us[k];
      }
    }
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    g.deleteAttribute('cy');
    g = mergeVertices(g, 1e-6);
    g.computeBoundingBox();
    p.geometry = g;
    p.tris = g.index.count / 3;
  }
  lap('parts');
  const baked = baking && !geometryOnly ? unwrapBaked(parts, drawn, meta) : null;
  lap('bake');                                  // the unwrap and chart layout (Node); the texture bake itself runs in the browser inside export
  const bounds = new THREE.Box3();
  for (const p of parts) bounds.union(p.geometry.boundingBox);
  return { parts, baked, effects, anchors, cardAtlas, bounds };
  };
  const { parts, baked, effects, anchors, cardAtlas, bounds } = restored || await makeCore();
  const tlCold = restored ? restored.timeline : timeline ? makeTimeline(abs) : null;          // the replay data (a cached run carries its own)
  if (runLook && !restored) { const core = { parts, baked, effects, anchors, cardAtlas, bounds, timeline: tlCold }; if (runLook.state === 'miss') graph.runStore(inc, runLook, core); else if (runLook.state === 'verify') graph.runVerify(inc, runLook, core); }
  const built = { runCache: runLook ? { state: runLook.state, reason: runLook.reason || null } : null, meta, parts, baked, effects, anchors, cardAtlas, options: { defs: optionDefs, values: optionValues }, states: normStates(mod.states), bounds, file: abs, timeline: tlCold, ...(lockReport && { locked: lockReport }) };
  for (const e of effects) if (e.on !== undefined && (!e.on || !parts.some(p=>p.name===e.on))) throw Error('Unknown FX parent '+e.on);
  if (mod.relations) {
    const rules = typeof mod.relations === 'function' ? mod.relations(parts.map(p => p.name), optionValues) : mod.relations;
    built.relations = (await import('../runtime/kiln-relations.js')).resolveRelations(parts, rules);
    const { MATERIALS } = await import('./fracture.js');
    for (const [name, rule] of Object.entries(built.relations)) {
      if (Object.hasOwn(MATERIALS,rule.material)) {
        const {puff,bounce,sparks,dust} = MATERIALS[rule.material];
        built.relations[name] = {...rule, response:{puff,bounce,sparks,dust,...rule.response}};
      }
    }
  }
  if (draft) { built.specs = lockedSpecs; return built; }
  // meta.simplify: N triangles (src/quality.js): level 0 brought down to about N with meshoptimizer; off unless asked.
  if (meta.simplify > 0) await (await import('./quality.js')).simplifyBuilt(built, meta.simplify);
  // Textures (docs/textures.md), off unless asked: meta.uv2 / unwrap: 'unique' adds a unique second UV set (src/uv2.js); meta.wear bakes occlusion and edge wear on it (src/wear.js).
  if (meta.uv2 || meta.unwrap === 'unique' || meta.wear) { await (await import('./uv2.js')).applyUV2(built); if (meta.wear && textures) built.wear = (await import('./wear.js')).bakeWear(built); lap('textures'); }
  // Lighter levels of detail, saved beside level 0 in the same GLB (see src/lod.js). meta.lods: [shares] | false.
  // Incremental mode (KILN_INCREMENTAL=1, or "incremental": true in kiln.config.json; `cache` overrides it) serves each part's levels and the fracture from a content-addressed cache; the default path is unchanged.
  const lodMod = await import('./lod.js');
  built.lods = inc && !parts.some(p=>p.fibres) && !built.relations && !effects.some(e=>e.on) ? await graph.cachedLods(built, inc, lodMod) : await lodMod.makeLods(built); lap('lod');
  // A breakable item also carries its pieces and the cracks between them (see src/fracture.js). Off unless the asset asks for it.
  const { breakSettings, fracture } = await import('./fracture.js');
  const bs = breakable === false ? null : breakSettings(mod, abs);
  if (bs && breakable?.ref) bs.ref = breakable.ref;      // family exports only
  if (bs && parts.length) {
    try { built.breakable = inc ? graph.cachedFracture(k, built, bs, inc, fracture) : fracture(k, built, bs); }
    catch (e) { built.breakError = `could not be made breakable: ${e.message}`; }
  }
  if (locked) {      // locked parts go back exactly, at every level; anything that cannot is reported, never altered to fit
    const pin = lockMod.pinLevels(built, locked, THREE);
    built.conflicts = [...(built.conflicts || []), ...pin.conflicts, ...lockMod.budgetConflicts(built, pin)]; built.pinned = pin.pinned;
  }
  lap('fracture');
  built.timings = { load: T.load, run: T.run, parts: T.parts, bake: T.bake, lod: T.lod, fracture: T.fracture, total: Math.round(performance.now() - T.t0) };
  return built;
}

/** A part without its own surf in a baked asset gets one that suits its swatch and finish. Glass and lights keep their own material. */
function autoSurf(s) {
  const f = typeof s.finish === 'string' ? s.finish : null, w = s.swatch || 'grey';
  if (['glass', 'glow', 'ember', 'gem', 'pearl'].includes(f) || (s.finish && !f)) return null;
  const type = ['metal', 'polished', 'chrome'].includes(f) ? 'metal' : f === 'glossy' ? 'paint' : /^wood/.test(w) ? 'wood' : /^stone|slate/.test(w) ? 'stone' : w === 'bark' ? 'bark' : /leaf|forest/.test(w) ? 'leaf' : /iron|steel|brass|copper/.test(w) ? 'iron' : w === 'gold' ? 'gold' : /leather/.test(w) ? 'leather' : /dirt|sand/.test(w) ? 'dirt' : /skin/.test(w) ? 'skin' : 'plain';
  return { type, color: w, ...(f === 'chrome' && { rough: 0.06, wear: 0 }), ...(f === 'polished' && { rough: 0.18 }), ...(f === 'matte' && type === 'plain' && { rough: 0.9 }), ...(f === 'satin' && { rough: 0.38 }) };
}
/** Geometry of a scattered set, written copy by copy (so copies can share texture space), with optional normals that puff outward from a centre. */
function copiesGeometry(c) {
  const src = c.items.map((m) => toCreasedNormals(manifoldGeometry(m).toNonIndexed(), (c.smooth ?? 40) * Math.PI / 180)), per = Math.max(...src.map((g) => g.attributes.position.count));
  const P = new Float32Array(c.mats.length * per * 3), N = new Float32Array(P.length), v = new THREE.Vector3(), n = new THREE.Vector3(), o = new THREE.Vector3(), nm = new THREE.Matrix3();
  c.mats.forEach((M, i) => { const g = src[c.which[i]], k = g.attributes.position.count; nm.getNormalMatrix(M); for (let j = 0; j < per; j++) { const q = Math.min(j, k - 1); v.fromBufferAttribute(g.attributes.position, q).applyMatrix4(M); n.fromBufferAttribute(g.attributes.normal, q).applyMatrix3(nm).normalize(); if (c.puff) { o.copy(v).sub(o.set(...c.puff)).normalize(); n.lerp(o, c.puffAmount ?? 0.65).normalize(); } const w = (i * per + j) * 3; P.set([v.x, v.y, v.z], w); N.set([n.x, n.y, n.z], w); } });
  c.tris = per / 3; c.n = c.mats.length;
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.BufferAttribute(N, 3)); return g;
}
/** Lay every baked part out in one texture and gather what the renderer needs to draw it. */
function unwrapBaked(parts, drawn, meta) {
  const list = parts.filter((p) => p.surf), size = meta.texture || TIERS[meta.detail || 'game'].texture;
  const r = unwrap(list.map((p) => ({ geometry: p.flat, copies: p.shape.copies })), size), verts = r.parts.reduce((s, o) => s + o.n * 3, 0);
  const A = { P: new Float32Array(verts * 3), N: new Float32Array(verts * 3), uv: new Float32Array(verts * 2), U: new Float32Array(verts * 3), V: new Float32Array(verts * 3), Q: new Float32Array(verts * 3) };
  let at = 0; const jobParts = [], names = new Set(list.map((p) => p.name));
  for (const l of drawn) for (const n of l.on || []) if (!names.has(n)) throw new Error(`draw('${l.view}'): "${n}" is not a baked part`);
  r.parts.forEach((o, i) => {
    const p = list[i], g = p.flat, P = g.attributes.position.array, rest = p.shape.rest;
    A.P.set(P, at * 3); A.N.set(g.attributes.normal.array, at * 3); A.uv.set(o.uv, at * 2); A.U.set(o.U, at * 3); A.V.set(o.V, at * 3);
    if (rest) for (let t = 0; t < o.n; t++) { const c = [0, 1, 2].map((k) => (P[t * 9 + k] + P[t * 9 + 3 + k] + P[t * 9 + 6 + k]) / 3); const f = rest(c); for (let k = 0; k < 3; k++) A.Q.set(f(P[t * 9 + k * 3], P[t * 9 + k * 3 + 1], P[t * 9 + k * 3 + 2]), (at + t * 3 + k) * 3); } else A.Q.set(P, at * 3);
    jobParts.push({ start: at, count: o.unique * 3, surf: p.surf, bit: drawn.reduce((b, l, k) => b | (!l.on || l.on.includes(p.name) ? 1 << k : 0), 0) });
    at += o.n * 3;
    g.setAttribute('uv', new THREE.BufferAttribute(o.uv, 2)); for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k);
    p.geometry = mergeVertices(g, 1e-6); p.geometry.computeBoundingBox(); delete p.flat;
  });
  if (drawn.length > 6) throw new Error("draw: at most 6 views in one asset ('side' counts as two)");
  const layers = drawn.map((l, k) => { const xs = [], ys = []; for (let i = 0; i < verts; i++) { const x = A.P[i * 3], y = A.P[i * 3 + 1], z = A.P[i * 3 + 2]; xs.push(x * l.u[0] + y * l.u[1] + z * l.u[2]); ys.push(x * l.v[0] + y * l.v[1] + z * l.v[2]); } const mn = (a) => a.reduce((m, v) => (v < m ? v : m), Infinity), mx = (a) => a.reduce((m, v) => (v > m ? v : m), -Infinity), x0 = mn(xs), y0 = mn(ys); return { n: l.n, u: l.u, v: l.v, flip: l.flip, ops: l.ops, range: l.range, mask: 1 << k, rect: [x0 - 0.01, y0 - 0.01, mx(xs) - x0 + 0.02, mx(ys) - y0 + 0.02] }; });
  const data = new Float32Array(verts * 17); let o = 0; for (const k of ['P', 'N', 'uv', 'U', 'V', 'Q']) { data.set(A[k], o); o += A[k].length; }
  return { data, job: { size, verts, parts: jobParts, layers, painted: meta.painted ?? 0, relief: meta.relief ?? 1, ppm: r.pixelsPerMetre }, pixelsPerMetre: Math.round(r.pixelsPerMetre), charts: r.charts };
}

/** Split every triangle that crosses the plane y = Y (non-indexed geometry with normals). */
function cutAtY(g, Y) {
  const P = g.attributes.position.array, N = g.attributes.normal.array, oP = [], oN = [];
  const push = (v) => { oP.push(v[0], v[1], v[2]); oN.push(v[3], v[4], v[5]); };
  const lerp = (a, b) => { const t = (Y - a[1]) / (b[1] - a[1]); return a.map((x, i) => x + (b[i] - x) * t); };
  for (let t = 0; t < P.length; t += 9) {
    const v = [0, 1, 2].map((k) => [P[t + k * 3], P[t + k * 3 + 1], P[t + k * 3 + 2], N[t + k * 3], N[t + k * 3 + 1], N[t + k * 3 + 2]]);
    const side = v.map((x) => (x[1] > Y + 1e-7 ? 1 : x[1] < Y - 1e-7 ? -1 : 0));
    if (!(side.includes(1) && side.includes(-1))) { v.forEach(push); continue; }
    // rotate so vertex 0 is alone on its side (or on the plane)
    let r = 0; while (!(side[r] !== 0 && side[r] !== side[(r + 1) % 3] && side[r] !== side[(r + 2) % 3]) && r < 3) r++;
    if (r === 3) { r = side.indexOf(0); }                          // one vertex on the plane, others either side
    const a = v[r], b = v[(r + 1) % 3], c = v[(r + 2) % 3], sb = side[(r + 1) % 3], sc = side[(r + 2) % 3];
    if (side[r] === 0) { const m = lerp(b, c); [a, b, m, a, m, c].forEach(push); continue; }
    const ab = sb === 0 ? b : lerp(a, b), ac = sc === 0 ? c : lerp(a, c);
    [a, ab, ac, ab, b, c, ab, c, ac].forEach(push);
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(oP, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(oN, 3));
  return out;
}

/**
 * Turn the trace into a replay: for each source line that modelled something, which
 * work-in-progress shapes exist (shown as clay) and which parts are finished (shown coloured).
 */
function makeTimeline(file) {
  const ids = new Map(); const id = (s) => { if (!ids.has(s)) ids.set(s, ids.size); return ids.get(s); };
  const live = new Set(), done = [], fx = [], states = [];
  for (const st of trace.steps) {
    if (st.op === 'part') { live.delete(st.shape); if (!done.some((d) => d.name === st.name)) done.push({ name: st.name, shape: st.shape }); }
    else if (st.op === 'fx') fx.push(st.type);
    else { for (const i of st.inputs) live.delete(i); live.add(st.shape); }
    const state = { line: st.line, op: st.op, wip: [...live].filter((s) => !done.some((d) => d.shape === s)).map(id), parts: done.map((d) => d.name), fx: fx.length };
    const prev = states.at(-1);
    if (prev && prev.line === st.line) states[states.length - 1] = state; else states.push(state);   // one state per line
  }
  const used = new Set(states.flatMap((s) => s.wip));
  const shapes = [...ids.entries()].filter(([, i]) => used.has(i)).map(([s, i]) => {
    const g = toCreasedNormals(manifoldGeometry(s.m).toNonIndexed(), (35 * Math.PI) / 180);
    return { id: i, geometry: mergeVertices(g, 1e-6) };
  });
  return { source: fs.readFileSync(file, 'utf8').split('\n'), states, shapes };
}
