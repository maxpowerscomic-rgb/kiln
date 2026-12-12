/**
 * Scene assembly (spec F2): scenes/<id>.scene.json places assets, by position or by attaching one connector to another, and
 * resolveScene turns it into every instance with its world transform, bounds and contract reference.
 *
 *   placement  { id, asset, at: [x, y, z], rot: degrees about Y, options, state }
 *              { id, asset, attach: { to: <placement id>, anchor: 'snap_e', mine: 'snap_w' } }
 *              repeat: { count, step: [dx, dy, dz] } makes copies id_0, id_1, ... each moved by step * i in the world
 *   rules      snap: true (x and z rounded to half the kit grid) or a step in metres; noOverlap: true | { tolerance } (a warning list)
 *
 * An attached piece is moved and turned so its connector meets the other's at the same point, facing the opposite way:
 * M(new) = W(anchor of the other) * turn(180 degrees about the anchor's up) * A(mine)^-1, where an anchor's matrix A is its
 * position and `rot` (degrees, XYZ), and the anchor faces along its local +Z.
 *
 *   kiln scene list | resolve <id> | build <id> [--glb] [--quick] [--out=<dir>]
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as THREE from 'three';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const SCENES_DIR = path.join(ROOT, 'scenes');
const r4 = (v) => +(+v).toFixed(4);
const deg = (d) => (d * Math.PI) / 180;

export function loadScene(id, dir = SCENES_DIR) {
  const file = id.endsWith('.json') ? path.resolve(id) : path.join(dir, `${id}.scene.json`);
  if (!fs.existsSync(file)) throw new Error(`no scene "${id}" (scenes: ${listScenes(dir).join(', ') || 'none'})`);
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}
export const listScenes = (dir = SCENES_DIR) => (fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.scene.json')).map((f) => f.replace(/\.scene\.json$/, '')).sort() : []);

/** Problems with a scene file (empty = valid). */
export function validateScene(scene) {
  const p = [], at = `scene "${scene?.id ?? '?'}"`;
  if (!scene || typeof scene !== 'object') return [`${at}: not an object`];
  if (typeof scene.id !== 'string' || !/^[a-z0-9_]+$/.test(scene.id)) p.push(`${at}: id must be lower-case words with underscores`);
  if (!Array.isArray(scene.placements) || !scene.placements.length) return [...p, `${at}: placements is a list with at least one placement`];
  const seen = new Set();
  for (const [i, pl] of scene.placements.entries()) {
    const w = `${at} placement ${pl?.id ?? i}`;
    if (typeof pl?.id !== 'string' || !/^[a-z0-9_]+$/.test(pl.id)) p.push(`${w}: id must be lower-case words with underscores`);
    if (seen.has(pl?.id)) p.push(`${w}: id used twice`); seen.add(pl?.id);
    if (typeof pl?.asset !== 'string') p.push(`${w}: asset is an asset id`);
    const hasAt = pl?.at !== undefined, hasAttach = pl?.attach !== undefined;
    if (hasAt === hasAttach) p.push(`${w}: give either at or attach`);
    if (hasAt && !(Array.isArray(pl.at) && pl.at.length === 3 && pl.at.every(Number.isFinite))) p.push(`${w}: at is [x, y, z]`);
    if (hasAttach) {
      const a = pl.attach;
      if (!(a && typeof a.to === 'string' && typeof a.anchor === 'string' && typeof a.mine === 'string')) p.push(`${w}: attach is { to, anchor, mine }`);
      else if (pl.rot !== undefined) p.push(`${w}: an attached piece is turned by its connector, so it takes no rot`);
    }
    if (pl?.rot !== undefined && !Number.isFinite(pl.rot)) p.push(`${w}: rot is degrees about Y`);
    if (pl?.repeat !== undefined && !(Number.isInteger(pl.repeat.count) && pl.repeat.count >= 1 && Array.isArray(pl.repeat.step) && pl.repeat.step.length === 3)) p.push(`${w}: repeat is { count >= 1, step: [dx, dy, dz] }`);
  }
  return p;
}

const anchorMatrix = (a) => new THREE.Matrix4().compose(new THREE.Vector3(...a.at), new THREE.Quaternion().setFromEuler(new THREE.Euler(deg(a.rot[0]), deg(a.rot[1]), deg(a.rot[2]), 'XYZ')), new THREE.Vector3(1, 1, 1));
const FLIP = new THREE.Matrix4().makeRotationY(Math.PI);
/** World position and facing of an instance's anchor. */
export function anchorWorld(inst, name) {
  const a = inst.anchors.find((x) => x.name === name);
  if (!a) throw new Error(`${inst.asset} has no anchor "${name}" (anchors: ${inst.anchors.map((x) => x.name).join(', ') || 'none'})`);
  const W = inst.matrix.clone().multiply(anchorMatrix(a)), pos = new THREE.Vector3().setFromMatrixPosition(W), face = new THREE.Vector3(0, 0, 1).transformDirection(W);
  return { position: pos.toArray().map(r4), facing: face.toArray().map(r4), matrix: W };
}

const boundsOf = (matrix, b) => {
  const box = new THREE.Box3();
  for (let i = 0; i < 8; i++) box.expandByPoint(new THREE.Vector3(i & 1 ? b.max.x : b.min.x, i & 2 ? b.max.y : b.min.y, i & 4 ? b.max.z : b.min.z).applyMatrix4(matrix));
  return box;
};

/**
 * Resolve a scene. build(asset, options) -> { built } gives each asset's built model (default: buildAsset in assetsDir, cached);
 * kit: the kit file's grid is used by `snap: true`. Returns { id, kit, instances, warnings, totals, bounds }.
 */
export async function resolveScene(scene, { assetsDir = path.join(ROOT, 'assets'), kit = null, build = null } = {}) {
  const problems = validateScene(scene);
  if (problems.length) throw new Error(problems.join('; '));
  const cache = new Map(), builder = build || (async (asset, options) => {
    const file = path.join(assetsDir, asset + '.kiln.js');
    if (!fs.existsSync(file)) throw new Error(`asset "${asset}" is not in ${path.relative(ROOT, assetsDir) || assetsDir}`);
    return (await import('./build.js')).buildAsset(file, { timeline: false, breakable: false, options: options || null });
  });
  const builtFor = async (asset, options) => { const k = asset + '|' + JSON.stringify(options || {}); if (!cache.has(k)) cache.set(k, await builder(asset, options)); return cache.get(k); };
  const grid = kit?.grid ?? 1, snapStep = scene.rules?.snap === true ? grid / 2 : Number.isFinite(scene.rules?.snap) ? scene.rules.snap : 0;
  const snap = (v) => (snapStep ? Math.round(v / snapStep) * snapStep : v);
  const instances = [], byId = new Map();
  for (const pl of scene.placements) {
    const built = await builtFor(pl.asset, pl.options), anchors = (built.anchors || []).map((a) => ({ name: a.name, at: a.at, rot: a.rot }));
    let base;
    if (pl.attach) {
      const to = byId.get(pl.attach.to);
      if (!to) throw new Error(`${pl.id}: attach.to "${pl.attach.to}" is not an earlier placement (placements: ${[...byId.keys()].slice(0, 12).join(', ')})`);
      const mine = anchors.find((a) => a.name === pl.attach.mine);
      if (!mine) throw new Error(`${pl.id}: ${pl.asset} has no anchor "${pl.attach.mine}" (anchors: ${anchors.map((a) => a.name).join(', ') || 'none'})`);
      const theirs = anchorWorld(to, pl.attach.anchor);
      base = theirs.matrix.clone().multiply(FLIP).multiply(anchorMatrix(mine).invert());
    } else {
      const [x, y, z] = pl.at;
      base = new THREE.Matrix4().makeTranslation(snap(x), y, snap(z)).multiply(new THREE.Matrix4().makeRotationY(deg(pl.rot || 0)));
    }
    const n = pl.repeat?.count || 1;
    for (let k = 0; k < n; k++) {
      const matrix = pl.repeat ? new THREE.Matrix4().makeTranslation(...pl.repeat.step.map((s) => s * k)).multiply(base) : base.clone();
      const id = n > 1 ? `${pl.id}_${k}` : pl.id, box = boundsOf(matrix, built.bounds);
      const inst = { id, placement: pl.id, asset: pl.asset, contract: `${pl.asset}.contract.json`, options: pl.options || {}, state: pl.state || null, matrix, anchors, built,
        triangles: built.parts.reduce((s, p) => s + p.tris, 0), box, ...(pl.attach && { attach: pl.attach }) };
      instances.push(inst); byId.set(id, inst); if (k === 0 && n > 1) byId.set(pl.id, inst);
    }
  }
  // overlaps: bounds that intersect by more than the tolerance on every axis
  const warnings = [], tol = scene.rules?.noOverlap ? (scene.rules.noOverlap.tolerance ?? 0.05) : null;
  if (tol !== null) for (let i = 0; i < instances.length; i++) for (let j = i + 1; j < instances.length; j++) {
    const a = instances[i].box, b = instances[j].box, o = [0, 1, 2].map((ax) => Math.min(a.max.getComponent(ax), b.max.getComponent(ax)) - Math.max(a.min.getComponent(ax), b.min.getComponent(ax)));
    if (o.every((v) => v > tol)) warnings.push({ a: instances[i].id, b: instances[j].id, overlap_m: o.map(r4) });
  }
  const all = new THREE.Box3(); for (const i of instances) all.union(i.box);
  return { id: scene.id, kit: scene.kit || null, instances, warnings, totals: { instances: instances.length, assets: new Set(instances.map((i) => i.asset)).size, triangles: instances.reduce((s, i) => s + i.triangles, 0) }, bounds: { min: all.min.toArray().map(r4), max: all.max.toArray().map(r4) } };
}

/** The resolved scene as plain JSON (what `kiln scene build` writes). */
export function sceneJSON(res) {
  const pose = (m) => { const p = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3(); m.decompose(p, q, s); const e = new THREE.Euler().setFromQuaternion(q, 'YXZ'); return { position: p.toArray().map(r4), rotY: r4((e.y * 180) / Math.PI) }; };
  return {
    kiln: 1, type: 'scene', id: res.id, kit: res.kit, totals: res.totals, bounds: res.bounds, warnings: res.warnings,
    instances: res.instances.map((i) => ({ id: i.id, asset: i.asset, contract: i.contract, ...pose(i.matrix), matrix: i.matrix.toArray().map(r4), bounds: { min: i.box.min.toArray().map(r4), max: i.box.max.toArray().map(r4) }, triangles: i.triangles, options: i.options, state: i.state, ...(i.attach && { attach: i.attach }) })),
  };
}

/**
 * One GLB with every instance as a node. An asset's parts become the primitives of ONE mesh (their pivots baked in), shared by every
 * instance of that asset (and options), so N instances of 6 assets are N nodes and 6 meshes. A baked asset (needs a browser for its
 * textures) is refused unless <bakedDir>/<asset>.glb already exists.
 */
export async function writeSceneGLB(res, file, { bakedDir = null } = {}) {
  const { Document, NodeIO } = await import('@gltf-transform/core'), { ALL_EXTENSIONS } = await import('@gltf-transform/extensions');
  const { mergeDocuments, prune, dedup } = await import('@gltf-transform/functions'), { exportGLB } = await import('./export.js');
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS), merged = new Document(), meshes = new Map(), tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kiln-scene-'));
  merged.createBuffer();
  try {
    for (const inst of res.instances) {
      const key = inst.asset + '|' + JSON.stringify(inst.options);
      if (meshes.has(key)) continue;
      let src;
      if (inst.built.baked || inst.built.cardAtlas) {
        const have = bakedDir && path.join(bakedDir, inst.asset + '.glb');
        if (!have || !fs.existsSync(have)) throw new Error(`${inst.asset} needs a texture bake (a browser), so it cannot go into --glb here; build it first so ${inst.asset}.glb exists in the out folder`);
        src = have;
      } else { src = path.join(tmp, `${meshes.size}-${inst.asset}.glb`); await exportGLB(inst.built, src); }
      const doc = await io.read(src), map = mergeDocuments(merged, doc), mesh = merged.createMesh(inst.asset + (Object.keys(inst.options).length ? '+' + Object.values(inst.options).join('+') : ''));
      const sceneRoot = doc.getRoot().getDefaultScene() || doc.getRoot().listScenes()[0];
      sceneRoot.traverse((n) => {
        const m = n.getMesh(); if (!m) return;
        const W = new THREE.Matrix4().fromArray(n.getWorldMatrix()), N = new THREE.Matrix3().getNormalMatrix(W);
        for (const prim of map.get(m).listPrimitives()) {
          const out = merged.createPrimitive().setMaterial(prim.getMaterial()).setIndices(prim.getIndices());
          for (const sem of prim.listSemantics()) {
            const a = prim.getAttribute(sem);
            if (sem === 'POSITION' || sem === 'NORMAL') {
              const arr = new Float32Array(a.getCount() * 3), v = new THREE.Vector3(), e = [];
              for (let i = 0; i < a.getCount(); i++) { a.getElement(i, e); v.set(e[0], e[1], e[2]); if (sem === 'POSITION') v.applyMatrix4(W); else v.applyMatrix3(N).normalize(); arr.set(v.toArray(), i * 3); }
              out.setAttribute(sem, merged.createAccessor().setArray(arr).setType('VEC3').setBuffer(merged.getRoot().listBuffers()[0]));
            } else out.setAttribute(sem, a);
          }
          mesh.addPrimitive(out);
        }
      });
      // drop the source asset's own scene, nodes, meshes and clips: only the combined mesh stays
      for (const s of merged.getRoot().listScenes()) s.dispose();
      for (const n of merged.getRoot().listNodes()) n.dispose();
      for (const a of merged.getRoot().listAnimations()) a.dispose();
      for (const m of merged.getRoot().listMeshes()) if (m !== mesh && ![...meshes.values()].includes(m)) m.dispose();
      meshes.set(key, mesh);
    }
    const scene = merged.createScene(res.id), root = merged.createNode(res.id).setExtras({ kilnScene: { id: res.id, kit: res.kit, instances: res.instances.length } });
    scene.addChild(root);
    for (const inst of res.instances) {
      const mesh = meshes.get(inst.asset + '|' + JSON.stringify(inst.options));
      root.addChild(merged.createNode(inst.id).setMesh(mesh).setMatrix(inst.matrix.toArray()).setExtras({ kilnAsset: inst.asset, kilnOptions: inst.options, kilnState: inst.state, kilnContract: inst.contract }));
    }
    await merged.transform(dedup(), prune());          // dedup: every asset brought its own copy of the palette atlas and materials
    // mergeDocuments brought one buffer per asset: a GLB has one
    const [one, ...extra] = merged.getRoot().listBuffers(); for (const a of merged.getRoot().listAccessors()) a.setBuffer(one); for (const b of extra) b.dispose();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    await io.write(file, merged);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  return file;
}

/** Resolve, write <out>/<id>.scene.json and, with glb, <out>/<id>.glb. */
export async function buildScene(scene, { out, glb = false, kit = null, assetsDir, build = null } = {}) {
  if (!out) throw new Error('say where to write (--out=<folder>, or KILN_OUT_DIR)');
  const res = await resolveScene(scene, { kit, assetsDir, build });
  fs.mkdirSync(out, { recursive: true });
  const jsonFile = path.join(out, `${res.id}.scene.json`);
  fs.writeFileSync(jsonFile, JSON.stringify(sceneJSON(res), null, 2));
  const files = { json: jsonFile };
  if (glb) files.glb = await writeSceneGLB(res, path.join(out, `${res.id}.glb`), { bakedDir: out });
  return { res, files };
}

export async function main(args, flags = {}) {
  const [sub, id] = args;
  if (sub === 'list' || !sub) { for (const s of listScenes()) { const sc = loadScene(s); console.log(`${s.padEnd(18)} ${sc.placements.length} placements${sc.kit ? ', kit ' + sc.kit : ''}  ${sc.about || ''}`); } return; }
  if (!['resolve', 'build'].includes(sub) || !id) throw new Error('usage: kiln scene list | resolve <id> | build <id> [--glb] [--quick] [--out=<folder>]');
  const scene = loadScene(id), kit = scene.kit ? (await import('./kit.js')).loadKit(scene.kit) : null;
  const out = flags.out && flags.out !== true ? path.resolve(String(flags.out)) : process.env.KILN_OUT_DIR ? path.resolve(process.env.KILN_OUT_DIR) : path.join(ROOT, 'out');
  if (sub === 'resolve') { const res = await resolveScene(scene, { kit }); console.log(JSON.stringify(sceneJSON(res), null, 2)); return; }
  const { res, files } = await buildScene(scene, { out, glb: !!flags.glb || !!flags.quick, kit });
  console.log(`scene ${res.id}: ${res.totals.instances} instances of ${res.totals.assets} assets, ${res.totals.triangles} triangles, bounds ${res.bounds.min.join(',')} to ${res.bounds.max.join(',')}`);
  for (const w of res.warnings) console.log(`  warn  ${w.a} and ${w.b} overlap by ${w.overlap_m.join(' x ')} m`);
  console.log(`  json  ${files.json}`); if (files.glb) console.log(`  glb   ${files.glb}`);
  if (flags.quick) { const png = await (await import('./scenepreview.js')).quickPreview(files.glb, path.join(out, `${res.id}.quick.png`)); console.log(`  quick ${png}`); }
}
