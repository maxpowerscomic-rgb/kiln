/**
 * Built parts -> GLB. One node per part, one material per finish (all sharing the
 * palette atlas), and one empty node per effect carrying its settings in `extras.kilnFx`.
 */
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
  const key = crypto.createHash('sha1').update(JSON.stringify(SWATCHES)).digest('hex').slice(0, 10), f = path.join(path.dirname(new URL(import.meta.url).pathname), '..', 'out', `.atlas-${key}.png`);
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
  if (a.color) prim.setAttribute('COLOR_0', acc(new Float32Array(a.color.array), 'VEC3'));              // cut-out cards: shading toward the inside of a crown, the base of grass
  if (a.cap) prim.setAttribute('_CAP', acc(new Uint8Array(a.cap.array), 'SCALAR'));          // pieces of a breakable item: 1 on a freshly broken face
  return prim;
}

export async function exportGLB(built, outFile) {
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
  root.setExtras({ ...(built.meta.style === 'toon' && { kilnStyle: 'toon' }), ...(Object.keys(built.states || {}).length && { kilnStates: built.states }) });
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
  for (const p of built.parts) {
    const j = jointOf(p), up = parentOf(p), o = originOf(p), po = up ? originOf(up) : [0, 0, 0];
    // A movable part's node sits at its pivot, so a game turns or slides the node itself.
    const geo = o.some((v) => v) ? p.geometry.clone().translate(-o[0], -o[1], -o[2]) : p.geometry;
    const mesh = doc.createMesh(p.name).addPrimitive(addGeometry(doc, buf, geo, p.card ? cardMaterial() : p.surf ? bakedMaterial(p.surf) : material(p.finish, p)));
    const node = doc.createNode(p.name).setMesh(mesh).setExtras({ swatch: p.swatch, finish: p.finish.key, bone: p.bone, ...(j && { kilnJoint: { ...j, rest: o.map((v, i) => +(v - po[i]).toFixed(5)) } }), ...(up && { kilnRides: up.name }) });
    node.setTranslation(o.map((v, i) => v - po[i])); nodes.set(p.name, node);
    if (j) jointClip(node, j, o.map((v, i) => v - po[i]), p.name);
  }
  for (const p of built.parts) { const up = parentOf(p); (up ? nodes.get(up.name) : root).addChild(nodes.get(p.name)); }
  for (const a of built.anchors || []) {
    const r = a.rot.map((d) => (d * Math.PI) / 360), [cx, cy, cz] = r.map(Math.cos), [sx, sy, sz] = r.map(Math.sin);
    root.addChild(doc.createNode('anchor_' + a.name).setTranslation(a.at).setRotation([sx * cy * cz + cx * sy * sz, cx * sy * cz - sx * cy * sz, cx * cy * sz + sx * sy * cz, cx * cy * cz - sx * sy * sz]).setExtras({ kilnAnchor: a.name }));
  }
  built.effects.forEach((e, i) => {
    const { at, ...settings } = e;
    root.addChild(doc.createNode(`fx_${e.type}_${i}`).setTranslation(at).setExtras({ kilnFx: settings }));
  });
  const scene = doc.createScene(built.meta.name).addChild(root);
  if (built.lods?.length) {
    // Lighter levels (src/lod.js): scene "kiln_lod<N>", a full copy of the hierarchy with every name suffixed "__lod<N>".
    // Same materials and textures as level 0; the default scene stays level 0, so a game that ignores levels sees no change.
    const quat = (a) => { const r = a.rot.map((d) => (d * Math.PI) / 360), [cx, cy, cz] = r.map(Math.cos), [sx, sy, sz] = r.map(Math.sin); return [sx * cy * cz + cx * sy * sz, cx * sy * cz - sx * cy * sz, cx * cy * sz + sx * sy * cz, cx * cy * cz - sx * sy * sz]; };
    for (const L of built.lods) {
      const sfx = '__lod' + L.level, lroot = doc.createNode(built.meta.name + sfx).setExtras({ ...(built.meta.style === 'toon' && { kilnStyle: 'toon' }), ...(Object.keys(built.states || {}).length && { kilnStates: built.states }), kilnLod: L.level });
      const lnodes = new Map(), kept = built.parts.filter((p) => L.parts.has(p.name));
      for (const p of kept) {
        const j = jointOf(p), up = parentOf(p), o = originOf(p), po = up ? originOf(up) : [0, 0, 0], g = L.parts.get(p.name);
        const geo = o.some((v) => v) ? g.clone().translate(-o[0], -o[1], -o[2]) : g;
        const mesh = doc.createMesh(p.name + sfx).addPrimitive(addGeometry(doc, buf, geo, p.card ? cardMaterial() : p.surf ? bakedMaterial(p.surf) : material(p.finish, p)));
        const node = doc.createNode(p.name + sfx).setMesh(mesh).setExtras({ kilnPart: p.name, kilnLod: L.level, swatch: p.swatch, finish: p.finish.key, bone: p.bone, ...(j && { kilnJoint: { ...j, rest: o.map((v, i) => +(v - po[i]).toFixed(5)) } }), ...(up && { kilnRides: up.name }) });
        node.setTranslation(o.map((v, i) => v - po[i])); lnodes.set(p.name, node);
        if (j) jointClip(node, j, o.map((v, i) => v - po[i]), p.name + sfx);
      }
      for (const p of kept) { const up = parentOf(p); (up && lnodes.has(up.name) ? lnodes.get(up.name) : lroot).addChild(lnodes.get(p.name)); }
      for (const a of built.anchors || []) lroot.addChild(doc.createNode('anchor_' + a.name + sfx).setTranslation(a.at).setRotation(quat(a)).setExtras({ kilnAnchor: a.name, kilnLod: L.level }));
      built.effects.forEach((e, i) => { const { at, ...settings } = e; lroot.addChild(doc.createNode(`fx_${e.type}_${i}${sfx}`).setTranslation(at).setExtras({ kilnFx: settings, kilnLod: L.level })); });
      doc.createScene('kiln_lod' + L.level).addChild(lroot);
    }
    root.setExtras({ ...root.getExtras(), kilnLods: built.lods.map((L) => ({ level: L.level, share: L.share, tris: L.tris, scene: 'kiln_lod' + L.level, ...(L.dropped.length && { dropped: L.dropped }) })) });
    doc.getRoot().setDefaultScene(scene);
  }
  if (built.breakable) {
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
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  await io().write(outFile, doc);
  return outFile;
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
