/**
 * Part identity and family exports (docs/family.md). Every mesh node in an export gets a stable hash of what it IS:
 * its geometry, material and textures, and the contract data on it (joint, bone, finish, break piece), not where it
 * sits. A family export ships each distinct part that two or more members use once, in a shared bundle; a member's own
 * file keeps its skeleton, clips, anchors, bonds, placement and unique parts, and names the shared ones by hash.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { Document, NodeIO, Logger, Verbosity } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { prune, dedup, mergeDocuments, unpartition } from '@gltf-transform/functions';

const quiet = new Logger(Verbosity.ERROR);
const io = () => new NodeIO().registerExtensions(ALL_EXTENSIONS);
const bytes = (a) => (a ? Buffer.from(a.buffer, a.byteOffset, a.byteLength) : Buffer.alloc(0));
const meshNodes = (doc) => doc.getRoot().listNodes().filter((n) => n.getMesh());

/** Contract data on a node, split into what belongs to the part (shared) and what belongs to its place in this member. */
export function splitExtras(x) {
  const own = {}, part = structuredClone(x || {});
  for (const k of ['kilnPart', 'kilnLod', 'kilnRides']) if (k in part) { own[k] = part[k]; delete part[k]; }
  if (part.kilnJoint) { const { rest, pivot, ...j } = part.kilnJoint; own.kilnJoint = { ...(rest !== undefined && { rest }), ...(pivot !== undefined && { pivot }) }; part.kilnJoint = j; }
  if (part.kilnPiece) { const { i, ...p } = part.kilnPiece; own.kilnPiece = { i }; part.kilnPiece = p; }
  return { part, own };
}
/** A skinned part's bones, by name, so the same arm matches on skeletons that list their bones in another order. */
function skinOf(node) {
  const s = node.getSkin(); if (!s) return null;
  const ibm = s.getInverseBindMatrices(); return s.listJoints().map((j, i) => ({ name: j.getName(), ibm: ibm ? ibm.getElement(i, []).map((v) => +v.toFixed(5)) : null }));
}
export function partHash(node, imageHash = new Map()) {
  const h = crypto.createHash('sha256'), put = (s) => h.update(String(s)).update('\0'), skin = skinOf(node);
  const image = (t) => { if (!t) return '-'; if (!imageHash.has(t)) imageHash.set(t, crypto.createHash('sha256').update(bytes(t.getImage())).digest('hex')); return imageHash.get(t); };
  for (const p of node.getMesh().listPrimitives()) {
    put('prim');
    for (const s of p.listSemantics().sort()) {
      const a = p.getAttribute(s), arr = a.getArray(); put(s); put(a.getType());
      if (skin && s.startsWith('JOINTS_')) {      // the bones a vertex really follows, by name and bind pose
        const w = p.getAttribute(s.replace('JOINTS', 'WEIGHTS')).getArray(), used = new Set(); for (let i = 0; i < arr.length; i++) if (w[i] > 0) used.add(arr[i]);
        const order = [...used].sort((x, y) => (skin[x].name < skin[y].name ? -1 : 1)), slot = new Map(order.map((b, i) => [b, i])); put(JSON.stringify(order.map((b) => skin[b])));
        h.update(Uint16Array.from(arr, (b, i) => (w[i] > 0 ? slot.get(b) : 0)));
      } else h.update(bytes(arr));
    }
    put('index'); h.update(Uint32Array.from(p.getIndices()?.getArray() || []));
    const m = p.getMaterial(); if (!m) continue;
    put(JSON.stringify([m.getName(), m.getBaseColorFactor(), m.getMetallicFactor(), m.getRoughnessFactor(), m.getEmissiveFactor(), m.getAlphaMode(), m.getAlphaCutoff(), m.getDoubleSided(), m.getNormalScale(), m.getOcclusionStrength(), m.getExtras()]));
    for (const t of [m.getBaseColorTexture(), m.getNormalTexture(), m.getMetallicRoughnessTexture(), m.getOcclusionTexture(), m.getEmissiveTexture()]) put(image(t));
    for (const e of m.listExtensions().sort((a, b) => (a.extensionName < b.extensionName ? -1 : 1))) { put(e.extensionName); for (const k of Object.getOwnPropertyNames(Object.getPrototypeOf(e)).filter((k) => /^get/.test(k)).sort()) { const v = e[k](); put(k); put(v?.getImage ? image(v) : typeof v?.getTexCoord === 'function' ? v.getTexCoord() : JSON.stringify(v)); } }
  }
  put(JSON.stringify(splitExtras(node.getExtras()).part)); return h.digest('hex').slice(0, 20);
}

/** files: [{ id, glb }]. Writes <name>.family.glb, <id>.diff.glb and <name>.family.json into dir. */
export async function splitFamily(name, files, dir, { rig = false } = {}) {
  if (files.length < 2) throw new Error('a family needs at least two members');
  if (new Set(files.map((f) => f.id)).size !== files.length) throw new Error('two members have the same name');
  const IO = io(), tag = rig ? '.rig' : '', members = {}, uses = new Map(), docs = [];
  for (const f of files) {
    const doc = await IO.read(f.glb), cache = new Map(), list = meshNodes(doc).map((node) => ({ node, hash: partHash(node, cache) })); docs.push({ f, doc, list }); doc.setLogger(quiet);
    for (const hash of new Set(list.map((x) => x.hash))) uses.set(hash, (uses.get(hash) || 0) + 1);
  }
  const shared = new Set([...uses].filter(([, n]) => n > 1).map(([h]) => h)), placed = new Set(), bundle = new Document().setLogger(quiet), parts = {};
  fs.mkdirSync(dir, { recursive: true });
  for (const { f, list } of docs) {              // the bundle: the first occurrence of every shared part, at the origin
    const take = new Map(); for (const { node, hash } of list) if (shared.has(hash) && !placed.has(hash)) { placed.add(hash); take.set(node.getName(), hash); }
    if (!take.size) continue;
    const src = (await IO.read(f.glb)).setLogger(quiet), scene = src.createScene('shared');
    for (const a of src.getRoot().listAnimations()) a.dispose();
    for (const node of meshNodes(src)) {
      const hash = take.get(node.getName()); if (!hash) continue;
      const bones = skinOf(node)?.map((b) => b.name), keep = src.createNode(hash).setMesh(node.getMesh()).setExtras({ kilnHash: hash, kilnShare: splitExtras(node.getExtras()).part, ...(bones && { kilnBones: bones }) });
      scene.addChild(keep); parts[hash] = { name: (node.getExtras().kilnPart || node.getName()), members: uses.get(hash), tris: node.getMesh().listPrimitives().reduce((s, p) => s + (p.getIndices()?.getCount() || p.getAttribute('POSITION').getCount()) / 3, 0) };
    }
    for (const s of src.getRoot().listScenes()) if (s !== scene) s.dispose();
    for (const n of src.getRoot().listNodes()) if (!n.getExtras().kilnHash) n.dispose();
    for (const s of src.getRoot().listSkins()) s.dispose();
    await src.transform(prune({ keepAttributes: true, keepLeaves: true, keepExtras: true })); mergeDocuments(bundle, src);
  }
  const sc = bundle.getRoot().listScenes(), first = sc[0] || bundle.createScene('shared');
  for (const s of sc.slice(1)) { for (const c of s.listChildren()) first.addChild(c); s.dispose(); }
  bundle.getRoot().setDefaultScene(first); if (!bundle.getRoot().listBuffers().length) bundle.createBuffer();
  await bundle.transform(dedup({ keepUniqueNames: true }), unpartition());
  const body = `${name}${tag}.family.glb`; await IO.write(path.join(dir, body), bundle);
  for (const { f, doc, list } of docs) {
    const own = [], refs = {};
    for (const { node, hash } of list) {
      if (!shared.has(hash)) { own.push(node.getName()); continue; }
      node.setExtras({ ...splitExtras(node.getExtras()).own, kilnShared: hash }).setMesh(null); refs[node.getName()] = hash;
    }
    // skins stay even when every skinned mesh is shared: the skeleton belongs to the member
    await doc.transform(prune({ propertyTypes: ['Mesh', 'Primitive', 'PrimitiveTarget', 'Material', 'Texture', 'Accessor', 'Buffer'], keepAttributes: true, keepLeaves: true, keepExtras: true }));
    const skin = doc.getRoot().listSkins()[0]; if (skin) doc.getRoot().setExtras({ ...doc.getRoot().getExtras(), kilnSkeleton: { bones: skin.listJoints().map((j) => j.getName()), ibm: Array.from(skin.getInverseBindMatrices().getArray()) } });
    const diff = `${f.id}${tag}.diff.glb`; await IO.write(path.join(dir, diff), doc);
    members[f.id] = { diff, bytes: fs.statSync(path.join(dir, diff)).size, fullBytes: fs.statSync(f.glb).size, shared: refs, own };
  }
  const sharedBytes = fs.statSync(path.join(dir, body)).size, shipped = sharedBytes + Object.values(members).reduce((s, m) => s + m.bytes, 0), separately = Object.values(members).reduce((s, m) => s + m.fullBytes, 0);
  const manifest = { version: 2, family: name, rig, body, sharedBytes, parts, members, bytes: { shipped, separately, saved: separately - shipped } };
  fs.writeFileSync(path.join(dir, `${name}${tag}.family.json`), JSON.stringify(manifest, null, 2)); return manifest;
}
export const familyText = (m) => [`family ${m.family}${m.rig ? ' (rigged)' : ''}: ${Object.keys(m.parts).length} distinct parts shared (levels and break pieces counted), ${Object.keys(m.members).length} members`,
  ...Object.entries(m.members).map(([id, x]) => `  ${id}: ${Object.keys(x.shared).length} shared, ${x.own.length} its own${x.own.length ? ' (' + x.own.slice(0, 6).join(', ') + (x.own.length > 6 ? ', ...' : '') + ')' : ''}, ${x.bytes} bytes (was ${x.fullBytes})`),
  `shared bundle ${m.sharedBytes} bytes; all together ${m.bytes.shipped} instead of ${m.bytes.separately}${m.bytes.saved > 0 ? `, ${Math.round((100 * m.bytes.saved) / m.bytes.separately)}% less` : ': NOTHING SAVED, too little is identical'}`].join('\n');

/** Export members and split them. opts.rig: the skinned models with their clips; otherwise plain models, levels and break pieces. */
export async function buildFamily(name, files, dir, { rig = false } = {}) {
  const { buildAsset } = await import('./build.js'), { exportGLB } = await import('./export.js'), full = [], tmp = fs.mkdtempSync(path.join(dir, '.full-'));
  let ref = null;       // break pieces are shared out by the first breakable member's size
  try {
    for (const f of files) {
      const b = await buildAsset(f, { timeline: false, breakable: rig ? false : { ref }, cache: false }), id = b.meta.name, glb = path.join(tmp, id + '.glb'); let opts = {};
      if (b.breakable && !ref) ref = b.breakable.ref;
      const { check } = await import('./check.js'), bad = check(b).errors; if (bad.length) throw new Error(`${id} does not build cleanly, so no family was written: ${bad.join('; ')}`);
      if (rig) {
        const { rigSpec, makeRig, checkRig } = await import('./rig.js'), { readClips, bakeClips } = await import('./clips.js'), spec = rigSpec(b); if (!spec) throw new Error(`${id} declares no rig`);
        if (spec.borrow) throw new Error(`${id} borrows clips (meta.rig.borrow), which a family export does not include`);
        const r = makeRig(b, spec), cl = readClips(spec.clips, r), e = [...checkRig(b, r).errors, ...cl.errors]; if (e.length) throw new Error(`${id}: ${e.join('; ')}`);
        opts = { rig: r, clips: bakeClips(cl.clips, r) };
      }
      await exportGLB(b, glb, opts); full.push({ id, glb });
    }
    return await splitFamily(name, full, dir, { rig });
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}
