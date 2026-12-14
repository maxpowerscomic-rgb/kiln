/**
 * Built parts -> GLB. One node per part, one material per finish (all sharing the
 * palette atlas), and one empty node per effect carrying its settings in `extras.kilnFx`.
 */
import { spanWeights } from './hose.js';
import { Document, NodeIO } from '@gltf-transform/core';
import { KHRMaterialsClearcoat, KHRMaterialsIridescence, KHRMaterialsEmissiveStrength, KHRMaterialsTransmission, KHRMaterialsIOR, KHRMaterialsVolume } from '@gltf-transform/extensions';
import { PNG } from 'pngjs';
import fs from 'node:fs';
import path from 'node:path';
import { atlasPixels, SWATCHES } from './palette.js';
import crypto from 'node:crypto';
import { detailPixels } from './details.js';

/** A part's joint with defaults filled in: unit axis, a pivot, a range. */
export function jointOf(p) {
  if (!p.joint || !['hinge', 'spin', 'slide'].includes(p.joint.type)) return null;
  const { type, pivot, axis = type === 'spin' ? [1, 0, 0] : [0, 1, 0], range = type === 'slide' ? [0, 0.3] : [0, 80] } = p.joint;
  const len = Math.hypot(...axis) || 1, c = p.geometry.boundingBox;
  return { type, pivot: (pivot || [(c.min.x + c.max.x) / 2, (c.min.y + c.max.y) / 2, (c.min.z + c.max.z) / 2]).map((v) => +(+v).toFixed(5)), axis: axis.map((v) => +(v / len).toFixed(5)), range };
}
let atlasPNG;
export function atlasBytes() {
  if (atlasPNG) return atlasPNG;
  // Encoding the atlas takes ~0.3 s, so keep one per palette version on disk.
  const key = crypto.createHash('sha1').update(JSON.stringify(SWATCHES)).digest('hex').slice(0, 10), f = path.join(process.env.KILN_CACHE_DIR ? path.resolve(process.env.KILN_CACHE_DIR) : path.join(path.dirname(new URL(import.meta.url).pathname), '..', 'out'), `.atlas-${key}.png`);   // KILN_CACHE_DIR: see render.js
  try { return (atlasPNG = fs.readFileSync(f)); } catch { /* not cached yet */ }
  const { W, H, px } = atlasPixels(); const png = new PNG({ width: W, height: H }); png.data = Buffer.from(px); atlasPNG = PNG.sync.write(png);
  try { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, atlasPNG); } catch { /* read-only is fine */ }
  return atlasPNG;
}
const io = () => new NodeIO().registerExtensions([KHRMaterialsClearcoat, KHRMaterialsIridescence, KHRMaterialsEmissiveStrength, KHRMaterialsTransmission, KHRMaterialsIOR, KHRMaterialsVolume]);

function addGeometry(doc, buf, g, mat, withUV = true) {
  const a = g.attributes, acc = (arr, type) => doc.createAccessor().setArray(arr).setType(type).setBuffer(buf);
  const prim = doc.createPrimitive()
    .setAttribute('POSITION', acc(new Float32Array(a.position.array), 'VEC3'))
    .setAttribute('NORMAL', acc(new Float32Array(a.normal.array), 'VEC3'))
    .setIndices(acc(a.position.count > 65535 ? new Uint32Array(g.index.array) : new Uint16Array(g.index.array), 'SCALAR'))
    .setMaterial(mat);
  if (withUV && a.uv) prim.setAttribute('TEXCOORD_0', acc(new Float32Array(a.uv.array), 'VEC2'));
  if (withUV && a.uv1) prim.setAttribute('TEXCOORD_1', acc(new Float32Array(a.uv1.array), 'VEC2'));   // meta.uv2 (src/uv2.js): the unique second UV set
  if(a.color?.itemSize===4)prim.setMaterial(mat.clone().setAlphaMode('BLEND').setDoubleSided(true));
  if (a.color) prim.setAttribute('COLOR_0', acc(new Float32Array(a.color.array), a.color.itemSize===4?'VEC4':'VEC3'));              // cut-out cards: shading toward the inside of a crown, the base of grass
  if (a.cap) prim.setAttribute('_CAP', acc(new Uint8Array(a.cap.array), 'SCALAR'));          // pieces of a breakable item: 1 on a freshly broken face
  return prim;
}

/**
 * opts.rig (from src/rig.js makeRig): write a skinned model instead: one bone node per rig bone, one skin, and each
 * part a skinned mesh in the asset's own space whose every vertex follows its part's bone with weight 1. Anchors
 * hang under their bone. No levels of detail, breakable pieces or joint clips in this file.
 * opts.clips (with rig; from src/clips.js bakeClips): keyframe clips, one glTF animation each, LINEAR samplers aimed at
 * the bone nodes' rotation / translation. extras.kilnClip on each animation says { loop, duration, fps }.
 */
import {transfer} from './transfer.js';
export async function exportGLB(built, outFile, { rig = null, clips = [], animatedLevels = false } = {}) {
  const doc = new Document();
  const buf = doc.createBuffer();
  const atlas = doc.createTexture('kiln_palette').setImage(atlasBytes()).setMimeType('image/png');
  const mats = new Map(), dtex = new Map();
  // Baked assets: one set of textures for the whole model. Painted parts add a clear coat; a tinted part takes its colour from the material, so a game can recolour it.
  let maps = null;
  if (built.baked) { const { bakeTextures } = await import('./render.js'), r = await bakeTextures(built.baked.job, built.baked.data); maps = Object.fromEntries(Object.entries(r).map(([k, img]) => [k, doc.createTexture('kiln_baked_' + k).setImage(img).setMimeType('image/jpeg')])); }
  // Cut-out cards (src/cards.js): their own texture set, alpha cut-out, double sided. Solid parts never use it.
  let cmaps = null;
  if (built.cardAtlas) { const { bakeCardTextures } = await import('./render.js'), r = await bakeCardTextures(built.cardAtlas.job, built.cardAtlas.data); cmaps = { color: doc.createTexture('kiln_cards_color').setImage(r.color).setMimeType('image/png'), normal: doc.createTexture('kiln_cards_normal').setImage(r.normal).setMimeType('image/jpeg'), orm: doc.createTexture('kiln_cards_orm').setImage(r.orm).setMimeType('image/jpeg') }; fs.mkdirSync(path.dirname(outFile), { recursive: true }); fs.writeFileSync(path.join(path.dirname(outFile), built.meta.name + '.cards.png'), r.preview); }
  const cardMaterial = () => { if (mats.has('cards')) return mats.get('cards'); const m = doc.createMaterial('kiln_cards').setBaseColorTexture(cmaps.color).setNormalTexture(cmaps.normal).setMetallicRoughnessTexture(cmaps.orm).setOcclusionTexture(cmaps.orm).setMetallicFactor(1).setRoughnessFactor(1).setAlphaMode('MASK').setAlphaCutoff(built.meta.cardCutoff ?? 0.5).setDoubleSided(true); mats.set('cards', m); return m; };
  const bakedMaterial = (s) => {
    const coat = s.kind === 1, key = `baked${coat ? '_coat' : ''}${s.tint ? '_' + (typeof s.tint === 'string' ? s.tint : 'tint') + s.color : ''}`; if (mats.has(key)) return mats.get(key);
    const m = doc.createMaterial('kiln_' + key.replace('#', '_')).setBaseColorTexture(maps.color).setNormalTexture(maps.normal).setMetallicRoughnessTexture(maps.orm).setOcclusionTexture(maps.orm).setMetallicFactor(1).setRoughnessFactor(1);
    if (s.tint) { const c = [1, 3, 5].map((i) => parseInt(s.color.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)), top = Math.max(...c, 0.02); m.setBaseColorFactor([...c.map((v) => v), 1]); m.setExtras({ kilnTint: s.color }); void top; }
    if (coat) m.setExtension('KHR_materials_clearcoat', doc.createExtension(KHRMaterialsClearcoat).createClearcoat().setClearcoatFactor(0.8).setClearcoatRoughnessFactor(0.08));
    mats.set(key, m); return m;
  };
  const detailTexture = (swatch, detail) => {
    const k = swatch + '.' + detail; if (dtex.has(k)) return dtex.get(k);
    const { W, H, px } = detailPixels(swatch, detail), png = new PNG({ width: W, height: H }); png.data = Buffer.from(px);
    const t = doc.createTexture('kiln_' + k).setImage(PNG.sync.write(png)).setMimeType('image/png'); dtex.set(k, t); return t;
  };
  const material = (f, p) => {
    const key = f.key + (p?.detail ? `.${p.swatch}.${p.detail}` : '');
    if (mats.has(key)) return mats.get(key);
    const tex = p?.detail ? detailTexture(p.swatch, p.detail) : atlas;
    const m = doc.createMaterial('kiln_' + key).setBaseColorTexture(tex).setMetallicFactor(f.metallic ?? 0).setRoughnessFactor(f.roughness ?? 0.6);
    if (p?.detail) m.getBaseColorTextureInfo().setWrapS(10497).setWrapT(33071);          // repeat across, clamp along the gradient
    if (f.emissive) {
      m.setEmissiveTexture(tex).setEmissiveFactor([1, 1, 1].map((v) => v * Math.min(1, f.emissive)));
      if (f.emissive > 1) m.setExtension('KHR_materials_emissive_strength', doc.createExtension(KHRMaterialsEmissiveStrength).createEmissiveStrength().setEmissiveStrength(f.emissive));
    }
    if (f.clearcoat) m.setExtension('KHR_materials_clearcoat', doc.createExtension(KHRMaterialsClearcoat).createClearcoat().setClearcoatFactor(f.clearcoat).setClearcoatRoughnessFactor(f.clearcoatRoughness ?? 0.05));
    if (f.iridescence) {
      const [t0, t1] = f.iridescenceThickness || [100, 400];
      m.setExtension('KHR_materials_iridescence', doc.createExtension(KHRMaterialsIridescence).createIridescence().setIridescenceFactor(f.iridescence).setIridescenceIOR(f.iridescenceIOR ?? 1.3).setIridescenceThicknessMinimum(t0).setIridescenceThicknessMaximum(t1));
    }
    if (f.transmission) {
      m.setExtension('KHR_materials_transmission', doc.createExtension(KHRMaterialsTransmission).createTransmission().setTransmissionFactor(f.transmission));
      m.setExtension('KHR_materials_volume', doc.createExtension(KHRMaterialsVolume).createVolume().setThicknessFactor(f.thickness ?? 0.05));
    }
    if (f.ior) m.setExtension('KHR_materials_ior', doc.createExtension(KHRMaterialsIOR).createIOR().setIOR(f.ior));
    mats.set(key, m);
    return m;
  };
  const root = doc.createNode(built.meta.name);
  root.setExtras({ ...(built.relations && { kilnRelations: built.relations }), ...(built.meta.style === 'toon' && { kilnStyle: 'toon' }), ...(Object.keys(built.states || {}).length && { kilnStates: built.states }) });
  const acc = (arr, type) => doc.createAccessor().setArray(arr).setType(type).setBuffer(buf);
  // A part that rides on another is a child of that part's node, so moving the parent moves the whole group in any engine.
  const byName = new Map(built.parts.map((p) => [p.name, p])), nodes = new Map();
  const parentOf = (p) => (p.rides && byName.has(p.rides) && p.rides !== p.name ? byName.get(p.rides) : null);
  const originOf = (p, seen = new Set()) => { if (seen.has(p)) return [0, 0, 0]; seen.add(p); const j = jointOf(p), up = parentOf(p); return j ? j.pivot : up ? originOf(up, seen) : [0, 0, 0]; };
  // A ready-made clip per movable part, so any engine can play it: "open:<part>", "spin:<part>" or "slide:<part>".
  const jointClip = (node, j, local, name) => {
    const n = j.type === 'spin' ? 9 : 2, dur = j.type === 'spin' ? 1 : 0.8, times = new Float32Array(n), vals = new Float32Array(n * (j.type === 'slide' ? 3 : 4));
    for (let i = 0; i < n; i++) {
      const t = i / (n - 1); times[i] = t * dur;
      if (j.type === 'slide') { const d = j.range[0] + (j.range[1] - j.range[0]) * t; vals.set([local[0] + j.axis[0] * d, local[1] + j.axis[1] * d, local[2] + j.axis[2] * d], i * 3); }
      else { const a = ((j.type === 'spin' ? 360 * t : j.range[0] + (j.range[1] - j.range[0]) * t) * Math.PI) / 180, sn = Math.sin(a / 2); vals.set([j.axis[0] * sn, j.axis[1] * sn, j.axis[2] * sn, Math.cos(a / 2)], i * 4); }
    }
    const sampler = doc.createAnimationSampler().setInput(acc(times, 'SCALAR')).setOutput(acc(vals, j.type === 'slide' ? 'VEC3' : 'VEC4')).setInterpolation('LINEAR');
    doc.createAnimation(`${j.type === 'hinge' ? 'open' : j.type}:${name}`).addSampler(sampler).addChannel(doc.createAnimationChannel().setTargetNode(node).setTargetPath(j.type === 'slide' ? 'translation' : 'rotation').setSampler(sampler));
  };
  // Extra maps (docs/textures.md: meta.wear, meta.normals, part detailNormal), off unless asked: tx(m, p, geo) gives the material with them.
  const txm = built.wear || built.meta.normals || built.parts.some((p) => p.detailNormal) ? (await import('./texmaps.js')).textureMaps(doc, built) : null, tx = (m, p, geo) => (txm ? txm(m, p, geo) : m);
  let bones;
  if (rig) bones = addSkinned(doc, buf, built, rig, root, acc, (p) => (p.card ? cardMaterial() : p.surf ? bakedMaterial(p.surf) : tx(material(p.finish, p), p, p.geometry)), clips, animatedLevels);
  else {
  // meta.merge: 'material' (src/quality.js): plain static parts that share a material become one primitive each, with a
  // _PART vertex attribute and extras.kilnMerged { attribute, parts, ranges }; every other part keeps its own node.
  const plan = (await import('./quality.js')).mergePlan(built), merged = new Set(plan.flatMap((m) => m.parts.map((p) => p.name)));
  for (const m of plan) {
    const { geometry, ranges } = (await import('./quality.js')).mergeGeometries(m.parts), prim = addGeometry(doc, buf, geometry, material(m.parts[0].finish, m.parts[0]));
    prim.setAttribute('_PART', acc(geometry.attributes.part.array, 'SCALAR'));
    root.addChild(doc.createNode(m.node).setMesh(doc.createMesh(m.node).addPrimitive(prim)).setExtras({ kilnMerged: { attribute: '_PART', parts: m.parts.map((p) => p.name), ranges } }));
  }
  for (const p of built.parts) {
    if (merged.has(p.name)) continue;
    const j = jointOf(p), up = parentOf(p), o = originOf(p), po = up ? originOf(up) : [0, 0, 0];
    // A movable part's node sits at its pivot, so a game turns or slides the node itself.
    const geo = o.some((v) => v) ? p.geometry.clone().translate(-o[0], -o[1], -o[2]) : p.geometry;
    const mesh = doc.createMesh(p.name).addPrimitive(addGeometry(doc, buf, geo, p.card ? cardMaterial() : p.surf ? bakedMaterial(p.surf) : tx(material(p.finish, p), p, geo)));
    const node = doc.createNode(p.name).setMesh(mesh).setExtras({ ...(p.id && {kilnId:p.id}), swatch: p.swatch, finish: p.finish.key, bone: p.bone, ...(j && { kilnJoint: { ...j, rest: o.map((v, i) => +(v - po[i]).toFixed(5)) } }), ...(up && { kilnRides: up.name }) });
    node.setTranslation(o.map((v, i) => v - po[i])); nodes.set(p.name, node);
    if (j) jointClip(node, j, o.map((v, i) => v - po[i]), p.name);
  }
  for (const p of built.parts) { if (merged.has(p.name)) continue; const up = parentOf(p); (up ? nodes.get(up.name) : root).addChild(nodes.get(p.name)); }
  for (const a of built.anchors || []) {
    const r = a.rot.map((d) => (d * Math.PI) / 360), [cx, cy, cz] = r.map(Math.cos), [sx, sy, sz] = r.map(Math.sin);
    root.addChild(doc.createNode('anchor_' + a.name).setTranslation(a.at).setRotation([sx * cy * cz + cx * sy * sz, cx * sy * cz - sx * cy * sz, cx * cy * sz + sx * sy * cz, cx * cy * cz - sx * sy * sz]).setExtras({ kilnAnchor: a.name }));
  }
  }
  const addEffects = (parent, owners, suffix='', level=0) => built.effects.forEach((e,i)=>{
    const {at,...settings}=e;
    const bone=rig && e.on && rig.partBone[e.on];
    const owner=bone ? bones.get(bone) : e.on && owners.get(e.on);
    const pivot=bone ? rig.bones.find(b=>b.name===bone).at : owner ? originOf(byName.get(e.on)) : [0,0,0];
    (owner || parent).addChild(doc.createNode(`fx_${e.type}_${i}${suffix}`)
      .setTranslation(at.map((v,k)=>v-pivot[k])).setExtras({kilnFx:settings,...(level && {kilnLod:level})}));
  });
  addEffects(root,nodes);
  const scene = doc.createScene(built.meta.name).addChild(root);
  if(rig && animatedLevels && built.lods?.length){
    doc.getRoot().setDefaultScene(scene);
    for(const l of built.lods) doc.createScene('kiln_lod'+l.level);
    // The root holds the skeleton, anchors and FX shared by all scenes.
    for(const node of root.listChildren().slice())if(node.getMesh()){
      root.removeChild(node);
      const level=node.getExtras().kilnLod;
      (level?doc.getRoot().listScenes().find(s=>s.getName()==='kiln_lod'+level):scene).addChild(node);
    }
    for(const s of doc.getRoot().listScenes())if(s!==scene)s.addChild(root);
    root.setExtras({...root.getExtras(),kilnLods:built.lods.map(l=>({level:l.level,scene:'kiln_lod'+l.level,tris:l.tris}))});
  }
  if (built.lods?.length && !rig) {
    // Lighter levels (src/lod.js): scene "kiln_lod<N>", a full copy of the hierarchy with every name suffixed "__lod<N>".
    // Same materials and textures as level 0; the default scene stays level 0, so a game that ignores levels sees no change.
    const quat = (a) => { const r = a.rot.map((d) => (d * Math.PI) / 360), [cx, cy, cz] = r.map(Math.cos), [sx, sy, sz] = r.map(Math.sin); return [sx * cy * cz + cx * sy * sz, cx * sy * cz - sx * cy * sz, cx * cy * sz + sx * sy * cz, cx * cy * cz - sx * sy * sz]; };
    for (const L of built.lods) {
      const sfx = '__lod' + L.level, lroot = doc.createNode(built.meta.name + sfx).setExtras({ ...(built.meta.style === 'toon' && { kilnStyle: 'toon' }), ...(Object.keys(built.states || {}).length && { kilnStates: built.states }), kilnLod: L.level });
      const lnodes = new Map(), kept = built.parts.filter((p) => L.parts.has(p.name));
      for (const p of kept) {
        const j = jointOf(p), up = parentOf(p), o = originOf(p), po = up ? originOf(up) : [0, 0, 0], g = L.parts.get(p.name);
        const geo = o.some((v) => v) ? g.clone().translate(-o[0], -o[1], -o[2]) : g;
        const mesh = doc.createMesh(p.name + sfx).addPrimitive(addGeometry(doc, buf, geo, p.card ? cardMaterial() : p.surf ? bakedMaterial(p.surf) : tx(material(p.finish, p), p, geo)));
        const node = doc.createNode(p.name + sfx).setMesh(mesh).setExtras({ ...(p.id && {kilnId:p.id}), kilnPart: p.name, kilnLod: L.level, swatch: p.swatch, finish: p.finish.key, bone: p.bone, ...(j && { kilnJoint: { ...j, rest: o.map((v, i) => +(v - po[i]).toFixed(5)) } }), ...(up && { kilnRides: up.name }) });
        node.setTranslation(o.map((v, i) => v - po[i])); lnodes.set(p.name, node);
        if (j) jointClip(node, j, o.map((v, i) => v - po[i]), p.name + sfx);
      }
      for (const p of kept) { const up = parentOf(p); (up && lnodes.has(up.name) ? lnodes.get(up.name) : lroot).addChild(lnodes.get(p.name)); }
      for (const a of built.anchors || []) lroot.addChild(doc.createNode('anchor_' + a.name + sfx).setTranslation(a.at).setRotation(quat(a)).setExtras({ kilnAnchor: a.name, kilnLod: L.level }));
      addEffects(lroot,lnodes,sfx,L.level);
      doc.createScene('kiln_lod' + L.level).addChild(lroot);
    }
    root.setExtras({ ...root.getExtras(), kilnLods: built.lods.map((L) => ({ level: L.level, share: L.share, tris: L.tris, scene: 'kiln_lod' + L.level, ...(L.dropped.length && { dropped: L.dropped }) })) });
    doc.getRoot().setDefaultScene(scene);
  }
  if (built.breakable && !rig) {
    // A breakable item: its pieces are a second scene ("kiln_pieces"), so anything that shows the default scene shows the intact model only.
    // Each piece is drawn in the frame of the part it moves with (a lid's pieces sit at the lid's pivot), so it breaks in whatever pose the item is in.
    const B = built.breakable, holder = doc.createNode('kiln_piece_set'), r4 = (v) => +(+v).toFixed(4), p4 = (v) => +(+v).toPrecision(4);
    for (const pc of B.pieces) {
      const o = pc.frame && byName.has(pc.frame) ? originOf(byName.get(pc.frame)) : [0, 0, 0], mesh = doc.createMesh('piece_' + pc.i);
      for (const pr of pc.prims) mesh.addPrimitive(addGeometry(doc, buf, o.some((v) => v) ? pr.geometry.clone().translate(-o[0], -o[1], -o[2]) : pr.geometry, material(pr.part.finish, pr.part)));
      holder.addChild(doc.createNode('piece_' + pc.i).setMesh(mesh).setExtras({ kilnPiece: { i: pc.i, part: pc.part, parts: pc.parts, looks: pc.prims.map((pr) => pr.part.name), frame: pc.frame, o: o.map(r4), material: pc.material, mass: p4(pc.mass), com: pc.com.map(r4), ...(pc.grounded && { ground: true }), ...(pc.fixed && { fixed: true }), dust: pc.dust, fleck: pc.fleck } }));
    }
    // bonds: [pieceA, pieceB, x, y, z, area, strength, nx, ny, nz, isJoint]  (positions in the item's own space, at rest)
    root.setExtras({ ...root.getExtras(), kilnBreak: { v: 1, pieces: B.pieces.length, materials: B.materials, bonds: B.bonds.map((b) => [b.a, b.b, ...b.at.map(r4), p4(b.area), p4(b.strength), ...b.n.map((v) => +v.toFixed(3)), b.joint ? 1 : 0]) } });
    doc.createScene('kiln_pieces').addChild(holder);
    doc.getRoot().setDefaultScene(scene);
  }
  if (txm) (await import('./texmaps.js')).pruneUnused(doc);         // plain copies every part swapped for one with maps
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  await io().write(outFile, doc);
  return outFile;
}

/** The skinned body of exportGLB(built, file, { rig }): bones, one skin, skinned part meshes, anchors on their bones. */
function addSkinned(doc, buf, built, rig, root, acc, materialOf, clips = [], levels = false) {
  const bones = new Map(), at = new Map(rig.bones.map((b) => [b.name, b.at])), q = (a) => { const r = a.rot.map((d) => (d * Math.PI) / 360), [cx, cy, cz] = r.map(Math.cos), [sx, sy, sz] = r.map(Math.sin); return [sx * cy * cz + cx * sy * sz, cx * sy * cz - sx * cy * sz, cx * cy * sz + sx * sy * cz, cx * cy * cz - sx * sy * sz]; };
  const local = (b) => { const p = b.parent ? at.get(b.parent) : [0, 0, 0]; return b.at.map((v, i) => +(v - p[i]).toFixed(6)); };
  for (const b of rig.bones) {                 // parents first (makeRig orders them)
    const t = local(b);
    const node = doc.createNode(b.name).setTranslation(t).setExtras({ kilnBone: b.name, ...(b.joint && { kilnJoint: { ...b.joint, pivot: b.at, rest: t } }) });
    (b.parent ? bones.get(b.parent) : root).addChild(node); bones.set(b.name, node);
  }
  // Bones rest unrotated, so each inverse bind matrix is just the bone's rest position moved back to the origin.
  const ibm = new Float32Array(16 * rig.bones.length);
  rig.bones.forEach((b, i) => { ibm.set([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -b.at[0], -b.at[1], -b.at[2], 1], i * 16); });
  const skin = doc.createSkin('kiln_rig').setSkeleton(bones.get('root')).setInverseBindMatrices(acc(ibm, 'MAT4'));
  for (const b of rig.bones) skin.addJoint(bones.get(b.name));
  const index = new Map(rig.bones.map((b, i) => [b.name, i])), boneNames = new Set(index.keys());
  const tiers=levels?built.lods||[]:[];

  for(const tier of [null,...tiers]) for (const original of built.parts) {
    if(tier&&!tier.parts.has(original.name))continue;
    const p=tier?{...original,geometry:tier.parts.get(original.name)}:original;
    const bone = rig.partBone[p.name], prim = addGeometry(doc, buf, p.geometry, materialOf(p)), n = p.geometry.attributes.position.count;
    let J = rig.bones.length > 255 ? new Uint16Array(n * 4) : new Uint8Array(n * 4), W = new Float32Array(n * 4);
    let sw = rig.weights?.get(p.name);
    if(sw && tier)sw=transfer(original.geometry,p.geometry,sw);                                   // smooth skinning (src/skin.js): up to four bones per vertex
    if (p.span) {      // a hose or cable: each end rigid on its own bone, blended along its length (src/hose.js)
      const { bones: [a, b], w } = spanWeights(p, at), ia = index.get(a), ib = index.get(b);
      for (let i = 0; i < n; i++) { if (w[i] === 0 || w[i] === 1) { J[i * 4] = w[i] ? ib : ia; W[i * 4] = 1; } else { J[i * 4] = ia; J[i * 4 + 1] = ib; W[i * 4] = 1 - w[i]; W[i * 4 + 1] = 1 - W[i * 4]; } }
    } else if (sw) { J.set(sw.J); W = sw.W; } else for (let i = 0; i < n; i++) { J[i * 4] = index.get(bone); W[i * 4] = 1; }
    prim.setAttribute('JOINTS_0', acc(J, 'VEC4')).setAttribute('WEIGHTS_0', acc(W, 'VEC4'));
    // A part named like a bone (the head) keeps its name in extras.kilnPart; the node is "<part>_mesh" so clips find the bone.
    const node = doc.createNode(tier ? p.name+'__lod'+tier.level : boneNames.has(p.name) ? p.name + '_mesh' : p.name).setMesh(doc.createMesh(p.name).addPrimitive(prim)).setSkin(skin)
      .setExtras({ ...(tier && {kilnLod:tier.level}), ...(p.id && {kilnId:p.id}), kilnPart: p.name, swatch: p.swatch, finish: p.finish.key, bone, ...(p.rides && { kilnRides: p.rides }), ...(sw && { kilnSkin: sw.mode }) });
    root.addChild(node);
  }
  for (const a of rig.anchors) {
    const b = at.get(a.bone);
    bones.get(a.bone).addChild(doc.createNode('anchor_' + a.name).setTranslation(a.at.map((v, i) => v - b[i])).setRotation(q(a)).setExtras({ kilnAnchor: a.name, bone: a.bone }));
  }
  root.setExtras({ ...root.getExtras(), kilnRig: { convention: 'kiln-humanoid-1', skinning: rig.skinning || 'rigid', rootMotion: rig.rootMotion, bones: rig.bones.map((b) => b.name) } });
  // Keyframe clips: one animation per clip, one channel per track. Every track of a clip shares one time accessor.
  for (const c of clips) {
    const anim = doc.createAnimation(c.name).setExtras({ kilnClip: { loop: c.loop, duration: c.duration, fps: c.fps, ...(c.phases?.length && { phases: c.phases }), ...(c.trail && { trail: c.trail }), ...(c.contacts && { contacts: c.contacts }), ...(c.rootMotion && { rootMotion: c.rootMotion }), ...(c.events && { events: c.events }), ...(c.kind && { kind: c.kind }) } }), input = c.tracks.length ? acc(c.tracks[0].times, 'SCALAR') : null;
    for (const t of c.tracks) {
      const s = doc.createAnimationSampler().setInput(input).setOutput(acc(t.values, t.path === 'rotation' ? 'VEC4' : 'VEC3')).setInterpolation('LINEAR');
      anim.addSampler(s).addChannel(doc.createAnimationChannel().setTargetNode(bones.get(t.bone)).setTargetPath(t.path).setSampler(s));
    }
  }
  return bones;
}

/** The build replay: every work-in-progress shape as a clay mesh (node "s<id>") plus timeline.json. */
export async function exportTimeline(built, outBase) {
  const tl = built.timeline; if (!tl) return null;
  const doc = new Document(), buf = doc.createBuffer();
  const clay = doc.createMaterial('kiln_clay').setBaseColorFactor([0.78, 0.74, 0.7, 1]).setRoughnessFactor(0.85).setMetallicFactor(0);
  const root = doc.createNode('timeline');
  for (const s of tl.shapes) root.addChild(doc.createNode('s' + s.id).setMesh(doc.createMesh('s' + s.id).addPrimitive(addGeometry(doc, buf, s.geometry, clay, false))));
  doc.createScene('timeline').addChild(root);
  if (tl.shapes.length) await io().write(outBase + '.timeline.glb', doc);
  fs.writeFileSync(outBase + '.timeline.json', JSON.stringify({ source: tl.source, states: tl.states, hasShapes: tl.shapes.length > 0 }));
  return outBase + '.timeline.json';
}
