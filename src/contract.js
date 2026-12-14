/**
 * The asset contract: everything a coding agent needs to use a Kiln asset without opening it.
 * Written beside every build as out/<name>.contract.json, and copied with the model on export.
 *
 * Version 2 (contract.schema.json, docs/contract.md) is additive: every version 1 field keeps its name, type, meaning and
 * place, and the new fields come after them. A game written for version 1 reads a version 2 contract unchanged.
 */
import { mergePlan } from './quality.js';
import * as THREE from 'three';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { jointOf } from './export.js';
import { rigSpec } from './rig.js';
import { importClosure } from './imports.js';
import { kilnCommit } from './commit.js';
import { texturesContract } from './texmaps.js';
import { groundOf } from './check.js';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const CONTRACT_VERSION = 2;
/** Kiln has no version number of its own yet: asset.kilnVersion is package.json's "version" once the owner adds one, else null. */
export const KILN_VERSION = (() => { try { return JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'package.json'), 'utf8')).version || null; } catch { return null; } })();
/** Version 1's top-level keys, in their order (breakable and rig only when they apply). */
export const V1_KEYS = ['kiln', 'name', 'placeholder', 'style', 'conventions', 'size', 'bounds', 'triangles', 'files', 'parts', 'groups', 'joints', 'anchors', 'options', 'breakable', 'states', 'effects', 'usage', 'rig'];
/** Version 2's new top-level keys, after all of version 1's (lods, surfaces and decals only when they apply). */
export const V2_KEYS = ['contractVersion', 'asset', 'lods', 'materials', 'collision', 'ground', 'surfaces', 'decals', 'merged', 'simplified', 'textures', 'provenance', 'licence', 'relations'];
/** Fields version 2 adds inside version 1 entries (additive: the entry keeps every field it had). */
export const V2_NESTED = { effects: ['size', 'color', 'rate', 'intensity', 'random', 'count'], states: ['transitions'], anchors: ['attach'], breakable: ['nodes', 'pieceList'] };
export const LICENCE_OUTPUT = 'none set for this asset (Kiln\'s own Apache-2.0 licence does not decide it; see LICENSE)';

const r = (v) => +(+v).toFixed(4);
// under 1 cm across, four decimals would round real sizes to zero, so those assets keep four significant digits
const fine = (v) => (Math.abs(v) > 1e-9 ? +(+v).toPrecision(4) : 0);
const sha = (x) => crypto.createHash('sha256').update(x).digest('hex');
const readJSON = (f, d = null) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
/** A file read once per process (and again only when it changes): library.json and the evidence store, read for provenance. */
const once = new Map();
function cachedRead(f, parse) {
  let st; try { st = fs.statSync(f); } catch { return null; }
  const k = `${st.mtimeMs}:${st.size}`, hit = once.get(f);
  if (hit?.k === k) return hit.v;
  let v = null; try { v = parse(fs.readFileSync(f, 'utf8')); } catch { /* unreadable */ }
  once.set(f, { k, v }); return v;
}

/**
 * The contract for a built asset. ctx (all optional): { file: source path (default built.file), root: kiln folder for the
 * library, evidence and versions (default this one), rigAnchors: { anchor: bone } in a rigged build, rigged: true for a
 * skinned model, rig: a rig block (src/rig.js rigContract) to include, thirdParty: manifest row ids the build drew on,
 * config: kiln.config.json contents (default read from KILN_CONFIG or the root) }.
 */
export function makeContract(built, report, ctx = {}) {
  return orderContract({ ...contractV1(built, report, ctx), ...(ctx.rig && { rig: ctx.rig }), ...contractV2(built, report, ctx) });
}
/** Version 1 keys first in their order, then version 2's, then anything else (a later version's). */
export function orderContract(c) {
  const keys = [...V1_KEYS, ...V2_KEYS].filter((k) => k in c), rest = Object.keys(c).filter((k) => !keys.includes(k));
  return Object.fromEntries([...keys, ...rest].map((k) => [k, c[k]]));
}

function contractV1(built, report, ctx) {
  const b = built.bounds, name = built.meta.name;
  const parts = built.parts.map((p) => {
    const bb = p.geometry.boundingBox, j = jointOf(p);
    return { name: p.name, ...(p.id && {id:p.id}), swatch: p.swatch, finish: p.finish.key, triangles: p.tris, min: bb.min.toArray().map(r), max: bb.max.toArray().map(r), ...(p.rides && { rides: p.rides }), ...(j && { joint: { ...j, clip: `${j.type === 'hinge' ? 'open' : j.type}:${p.name}` } }) };
  });
  const joints = parts.filter((p) => p.joint).map((p) => ({ part: p.name, ...p.joint }));
  // groups: a part and everything riding on it (directly or through another rider)
  const rootOf = (p, n = 0) => { const up = p.rides && parts.find((q) => q.name === p.rides); return up && n < 50 ? rootOf(up, n + 1) : p.name; };
  const groups = Object.entries(parts.reduce((g, p) => { (g[rootOf(p)] ||= []).push(p.name); return g; }, {})).filter(([, m]) => m.length > 1).map(([root, members]) => ({ root, parts: members }));
  const anchors = (built.anchors || []).map((a) => ({ name: a.name, node: 'anchor_' + a.name, at: a.at.map(r), rot: a.rot, attach: attachOf(a, ctx) }));
  const tiny = Math.max(...b.getSize(new THREE.Vector3()).toArray()) < 0.01, size = b.getSize(new THREE.Vector3()).toArray().map(tiny ? fine : r);
  const options = Object.entries(built.options?.defs || {}).map(([key, d]) => ({ key, label: d.label || key.replace(/_/g, ' '), on: [].concat(d.on || []), ...(d.choices ? { choices: d.choices } : { min: d.min, max: d.max, step: d.step ?? r((d.max - d.min) / 50) }), value: built.options.values[key] }));
  return {
    kiln: 1, name, placeholder: !!built.meta.placeholder, style: built.meta.style || 'standard',
    conventions: { units: 'metres', up: '+Y', forward: '+Z', origin: (built.meta.origin || 'base') === 'base' ? baseOrigin(built.meta) : 'where the hand grips it' },
    size: { width: size[0], height: size[1], depth: size[2] }, bounds: { min: b.min.toArray().map(tiny ? fine : r), max: b.max.toArray().map(tiny ? fine : r) },
    triangles: report?.tris ?? parts.reduce((s, p) => s + p.triangles, 0),
    files: { model: `${name}.glb`, source: `${name}.kiln.js` },
    parts, groups, joints, anchors, options,
    ...(built.breakable && { breakable: { material: built.breakable.settings.material, asked: built.breakable.settings.pieces, pieces: built.breakable.pieces.length, cracks: built.breakable.bonds.length, triangles: built.breakable.stats.tris, runtime: 'kiln-break.js', materials: [...new Set(built.breakable.pieces.map((p) => p.material))], force: '0.2 a tap, 1 a thrown rock or a bullet, 5 a sledgehammer or a grenade, 50 a car, 500 a giant foot or a bomb',
      nodes: { scene: 'kiln_pieces', holder: 'kiln_piece_set', piece: 'piece_<i>', note: 'the pieces are a second scene in the GLB; each piece node has extras.kilnPiece { i, part, parts } and the bonds are in the root\'s extras.kilnBreak' },
      pieceList: built.breakable.pieces.map((p) => ({ i: p.i, node: 'piece_' + p.i, material: p.material, part: p.part ?? null })) } }),
    states: Object.entries(built.states || {}).map(([state, s]) => ({ state, label: s.label, ...(Object.keys(s.joints).length && { joints: s.joints }), ...(Object.keys(s.spin).length && { spin: s.spin }), ...(Object.keys(s.glow).length && { glow: s.glow }), ...(s.hide.length && { hide: s.hide }), ...(s.options && { options: s.options, model: `${name}.state-${state}.glb` }), transitions: transitionsOf(built, state) })), effects: (report?.effects || built.effects || []).map((e) => ({ type: e.type, at: e.at, on: e.on, ...Object.fromEntries(V2_NESTED.effects.filter((k) => e[k] !== undefined).map((k) => [k, e[k]])) })),
    usage: {
      threejs: [
        `import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';`,
        `import { kiln } from './kiln-runtime.js';`,
        `const ${id(name)} = await kiln.load(new GLTFLoader(), './assets/${name}.glb');   // ${size[0]} x ${size[1]} x ${size[2]} m, faces +Z, stands on y = 0`,
        `scene.add(${id(name)});`,
        ...(joints[0] ? [`kiln.move(${id(name)}, '${joints[0].part}', 1);   // 0 = closed or rest, 1 = fully ${joints[0].type === 'hinge' ? 'open' : joints[0].type === 'spin' ? 'one turn' : 'out'}`] : []),
        ...(anchors[0] ? [`kiln.anchor(${id(name)}, '${anchors[0].name}').add(heldThing);   // attach something at a named point`] : []),
        ...(Object.keys(built.states || {})[0] ? [`kiln.state(${id(name)}, '${Object.keys(built.states)[0]}');   // states: ${Object.keys(built.states).join(', ')}`] : []),
        `kiln.part(${id(name)}, '${parts[0]?.name}');   // any part by name`,
        ...(built.breakable ? [`import { kilnBreak } from './kiln-break.js';   // once: kilnBreak.setup({ scene })  or  kilnBreak.setup({ scene, rapier: RAPIER, world });  every frame: kilnBreak.update(dt)`, `kilnBreak.hit(${id(name)}, { point, direction, force: 1 });   // breaks where it is hit; kilnBreak.shatter(${id(name)}) breaks all of it, kilnBreak.repair(${id(name)}) mends it`] : []),
      ].join('\n'),
    },
  };
}
const id = (n) => n.replace(/[^a-zA-Z0-9]+(.)?/g, (_, c) => (c ? c.toUpperCase() : '')).replace(/^(\d)/, '_$1');

// ------------------------------------------------------------------ version 2
/**
 * Which states may follow a state. Any state may follow any other unless the asset declares otherwise with
 * meta.transitions = { <state>: [<next state>, ...] }; Kiln never invents a restriction.
 */
function transitionsOf(built, state) {
  const declared = built.meta.transitions?.[state];
  return Array.isArray(declared) ? declared.filter((n) => n !== state && n in (built.states || {})) : Object.keys(built.states || {}).filter((n) => n !== state);
}
/** How to attach to an anchor: the bone it rides in a rigged model, the way it faces (its +Z turned by rot), and what it is for when declared. */
function attachOf(a, ctx) {
  const e = new THREE.Euler(...(a.rot || [0, 0, 0]).map((d) => (d * Math.PI) / 180)), f = new THREE.Vector3(0, 0, 1).applyEuler(e).toArray().map((v) => r(Math.abs(v) < 1e-9 ? 0 : v));
  return { bone: ctx.rigAnchors?.[a.name] ?? null, facing: f, ...(a.use !== undefined && { use: a.use }), ...(a.accepts !== undefined && { accepts: [].concat(a.accepts) }),
    note: 'add a child to the anchor node; its +Z points along facing' };
}
/**
 * One sha256 over everything that decides the build: the source, every module it imports inside the kiln folder (or its own
 * folder), and the sidecars (tweaks, options, break, rig). sources lists them relative to the source's folder.
 */
export function sourceHash(file) {
  const base = path.dirname(fs.realpathSync(file));
  const files = [...importClosure(file), ...['.tweaks.json', '.options.json', '.break.json', '.rig.json', '.lock.json'].map((x) => file.replace(/\.kiln\.js$/, x)).filter((f) => fs.existsSync(f))];
  const h = crypto.createHash('sha256'), rel = (f) => path.relative(base, fs.realpathSync(f)).split(path.sep).join('/');
  for (const f of files) h.update(rel(f) + '\0').update(fs.readFileSync(f)).update('\0');
  return { sourceHash: h.digest('hex'), sources: files.map(rel) };
}
/**
 * The saved version this build is, by src/versions.js's own hash of the source and sidecars: { version: "3" } when the newest
 * whole version was saved from exactly this source, else { version: null, versionNote: "unsaved changes since version 3" }
 * (or no note when nothing is saved).
 */
function savedVersion(name, file) {
  const root = process.env.KILN_VERSIONS_ROOT ? path.resolve(process.env.KILN_VERSIONS_ROOT) : ROOT, dir = path.join(root, 'versions', name);
  if (!fs.existsSync(dir)) return { version: null };
  const read = (f) => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : ''), side = (x) => file.replace(/\.kiln\.js$/, x);
  const now = crypto.createHash('sha1').update(read(file) + '\0' + read(side('.tweaks.json')) + ['.options.json', '.break.json', '.rig.json'].map((x) => read(side(x)) && '\0' + read(side(x))).join('')).digest('hex').slice(0, 12);   // as src/versions.js hashOf
  let major = 0, last = null;
  for (const d of fs.readdirSync(dir).filter((x) => /^v\d+$/.test(x)).sort()) { const m = readJSON(path.join(dir, d, 'meta.json'), {}); if (!m.draft) { major++; last = { label: String(major), hash: m.hash }; } }
  if (!last) return { version: null };
  return last.hash === now ? { version: last.label } : { version: null, versionNote: `unsaved changes since version ${last.label}` };
}
/** Material keys and names exactly as src/export.js makes them. */
/** conventions.origin for a base-origin asset: y = 0, or the declared resting height (meta.ground), so it is never false. */
function baseOrigin(meta) {
  const g = groundOf(meta);
  if (!g.declared || !g.ok || !g.offset) return 'centre of the base, resting on y = 0';
  return `centre of the base at y = 0; its lowest point is at y = ${+g.offset.toFixed(4)} on purpose (${g.why}); see ground`;
}
function materialsOf(built) {
  const mats = new Map();
  for (const p of built.parts) {
    const s = p.surf, key = p.card ? 'cards' : s ? `baked${s.kind === 1 ? '_coat' : ''}${s.tint ? '_' + (typeof s.tint === 'string' ? s.tint : 'tint') + s.color : ''}` : p.finish.key + (p.detail ? `.${p.swatch}.${p.detail}` : '');
    const m = mats.get(key) || mats.set(key, { name: 'kiln_' + key.replace('#', '_'), parts: [], finish: p.card || s ? null : p.finish.key,
      texture: p.card ? 'cards' : s ? 'baked' : p.detail ? 'detail' : 'palette', palette: !p.card && !s && !p.detail, alphaMode: p.card ? 'MASK' : 'OPAQUE',
      ...(p.finish?.transmission && !s && !p.card && { transmission: p.finish.transmission }), ...(p.finish?.emissive && !s && !p.card && { emissive: p.finish.emissive }) }).get(key);
    m.parts.push(p.name);
  }
  // stateSplit: parts of one glowing material that some state lights differently. runtime/kiln-runtime.js gives each its
  // own copy of the material on the first kiln.state call (the same rule), so per-part glow shows; a game with its own
  // runtime must do the same. Absent when no state needs it: the material stays shared.
  const states = Object.values(built.states || {}), named = new Set(states.flatMap((st) => Object.keys(st.glow || {})));
  for (const m of mats.values()) {
    if (!m.emissive || m.parts.length < 2 || !states.some((st) => st.glow && new Set(m.parts.map((n) => st.glow[n] ?? 1)).size > 1)) continue;
    const split = m.parts.filter((n) => named.has(n)); if (split.length) m.stateSplit = split;
  }
  return [...mats.values()];
}
const SHAPES = ['box', 'capsule', 'cylinder', 'sphere', 'convex'], INTENTS = ['static', 'dynamic', 'character', 'trigger'];
/**
 * A collision proxy. meta.collision { shape, size, centre, intent } declares one. Otherwise it is derived from the
 * bounds: a rigged model or a person-class asset gets a capsule (radius half the larger of width and depth, the full
 * height, intent character); anything else a box the size of its bounds (intent static).
 */
export function collisionOf(built, ctx = {}) {
  const b = built.bounds, s = b.getSize(new THREE.Vector3()), c = b.getCenter(new THREE.Vector3()), centre = c.toArray().map(r);
  const d = built.meta.collision;
  if (d && typeof d === 'object') {
    const shape = SHAPES.includes(d.shape) ? d.shape : 'box';   // an unknown shape is a build warning and a defect (src/gates.js checkCollision)
    return { shape, size: d.size ?? (shape === 'capsule' ? { radius: r(Math.max(s.x, s.z) / 2), height: r(s.y) } : [s.x, s.y, s.z].map(r)), centre: d.centre ?? centre, intent: INTENTS.includes(d.intent) ? d.intent : 'static', source: 'declared', note: 'declared in meta.collision' };
  }
  // a rigged character, by the same facts in the plain build and the --rig build (src/rig.js rigSpec: meta.rig, a .rig.json, a body kit)
  if (ctx.rigged || built.meta.scaleClass === 'person' || safe(() => rigSpec(built))) return { shape: 'capsule', size: { radius: r(Math.max(s.x, s.z) / 2), height: r(s.y) }, centre, intent: 'character', source: 'derived', note: 'derived: a rigged or person-class asset gets a capsule round its bounds (radius half the larger of width and depth, full height); set meta.collision to declare one' };
  return { shape: 'box', size: [s.x, s.y, s.z].map(r), centre, intent: 'static', source: 'derived', note: 'derived: a box the size of the bounds; set meta.collision to declare a shape, size or intent' };
}
function configOf(ctx) {
  if (ctx.config) return ctx.config;
  return readJSON(process.env.KILN_CONFIG || path.join(ctx.root || ROOT, 'kiln.config.json'), {}) || {};
}
/**
 * Where the asset came from, as ids and hashes (never file contents): the brief and style from library.json, and the
 * lesson set, models and job of its latest review or job in the evidence store. Prompt text only when kiln.config.json
 * has contract.includePrompt: true. Everything is read only.
 */
function provenanceOf(built, ctx) {
  const root = ctx.root || ROOT, name = built.meta.name, lib = cachedRead(path.join(root, 'library.json'), JSON.parse) || {}, it = lib.items?.[name] || null;
  let ev = [];
  ev = (cachedRead(path.join(process.env.KILN_JOBS_DIR || path.join(root, 'jobs'), 'reviews.jsonl'), (t) => t.split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean)) || []).filter((e) => e.assetId === name && e.type !== 'tombstone');
  const last = ev.filter((e) => e.builderModel || e.criticModel || e.jobId).at(-1) || null, batch = (lib.batches || []).find((b) => b.id === it?.batch), st = batch?.style || it?.style || null;
  const cfg = configOf(ctx);
  return {
    brief: it?.brief ? sha(String(it.brief)) : null,
    style: st ? (st.preset ? { preset: st.preset } : { described: sha(String(st.text || '')) }) : built.meta.style ? { preset: built.meta.style } : null,
    lessonSet: ev.filter((e) => e.lessonSet).at(-1)?.lessonSet ?? null,
    models: last ? { builder: last.builderModel ?? null, critic: last.criticModel ?? null } : null,
    job: last?.jobId ?? null,
    promptHash: it?.prompt ? sha(String(it.prompt)) : null,
    ...(cfg.contract?.includePrompt === true && it?.prompt && { prompt: String(it.prompt) }),
    note: 'hashes are sha256; prompt text is included only when kiln.config.json sets contract.includePrompt: true',
  };
}
function licenceOf(ctx) {
  const rows = readJSON(path.join(ROOT, 'third_party', 'manifest.json'), { rows: [] })?.rows || [], ids = new Set(rows.map((x) => x.id));
  return { output: LICENCE_OUTPUT, thirdParty: [...new Set(ctx.thirdParty || [])].filter((x) => ids.has(x)), note: 'thirdParty lists third_party/manifest.json rows this build drew on; see each row for its licence' };
}
function contractV2(built, report, ctx) {
  const file = ctx.file || built.file, src = file && fs.existsSync(file) ? sourceHash(file) : { sourceHash: null, sources: [] };
  const lods = built.lods || [], baked = built.baked, layers = baked?.job?.layers?.length || 0;
  return {
    contractVersion: CONTRACT_VERSION,
    ...(built.relations && { relations: built.relations }),
    asset: { id: built.meta.name, ...(file && fs.existsSync(file) ? safe(() => savedVersion(built.meta.name, file)) || { version: null } : { version: null }), ...src, kilnVersion: KILN_VERSION, kilnCommit: kilnCommit() },
    ...(lods.length && { lods: { levels: lods.map((L) => ({ level: L.level, triangles: L.tris, share: L.share, scene: 'kiln_lod' + L.level, dropped: L.dropped || [] })),
      note: 'level 0 is the default scene; level N is the scene kiln_lod<N> with nodes named <part>__lod<N>. The build records no switch distances: share is each level\'s triangle cost against level 0, so pick distances or screen sizes per game (THREE.LOD)' } }),
    materials: materialsOf(built),
    ...(built.meta.merge === 'material' && { merged: mergedOf(built) }),
    ...(built.simplified && { simplified: built.simplified }),
    ...((built.uv2 || built.wear || built.meta.normals || built.parts.some((p) => p.detailNormal)) && texturesOf(built)),         // docs/textures.md, only when a texture feature is on
    collision: collisionOf(built, ctx),
    ...((built.meta.origin || 'base') === 'base' && groundOf(built.meta).declared && groundOf(built.meta).ok && { ground: { offset: groundOf(built.meta).offset, why: groundOf(built.meta).why } }),
    ...((baked || built.meta.surfaces) && { surfaces: { baked: baked ? built.parts.filter((p) => p.surf).map((p) => ({ part: p.name, type: p.surf.type || null, color: p.surf.color || null })) : [], texture: baked ? baked.job.size : null, declared: [].concat(built.meta.surfaces || []), note: 'baked: the material each part was baked with; declared: surface sets (surfaces/<id>) the asset names in meta.surfaces' } }),
    ...((layers || built.meta.decals) && { decals: { drawn: layers, declared: [].concat(built.meta.decals || []), note: 'drawn: artwork layers drawn into the baked texture (draw()); declared: decal sheets the asset names in meta.decals' } }),
    provenance: provenanceOf(built, ctx),
    licence: licenceOf(ctx),
  };
}
const safe = (fn) => { try { return fn() ?? null; } catch { return null; } };
function texturesOf(built) { const t = texturesContract(built); return t ? { textures: t } : {}; }       // docs/textures.md
// meta.merge: 'material' (src/quality.js mergePlan): which parts share one node, and where each one's triangles are
function mergedOf(built) {
  return { mode: 'material', attribute: '_PART', nodes: mergePlan(built).map((m) => ({ node: m.node, material: 'kiln_' + m.key, parts: m.parts.map((p) => p.name) })),
    note: 'each listed node holds several parts in one primitive; vertex attribute _PART is the index into parts, and the node\'s extras.kilnMerged.ranges gives each part\'s [first index, index count]. Parts not listed keep their own node' };
}
