/**
 * Extra texture maps on the exporter's palette materials (docs/textures.md). Off unless the asset asks:
 *   meta.wear (src/wear.js)          occlusionTexture on TEXCOORD_1 (R channel), and a faint emissive lift on convex edges
 *   meta.normals / part detailNormal normalTexture for a `detail` pattern (src/normalmap.js), on TEXCOORD_0 like its colour
 * Baked (`surf`) and card materials already carry their own normal and occlusion maps and are left alone.
 * Returns null when nothing is asked, so the exporter's default path is untouched.
 */
import { PNG } from 'pngjs';
import { normalPixels, normalSettings } from './normalmap.js';

export function textureMaps(doc, built) {
  const wear = built.wear, ns = normalSettings(built.meta), anyNormals = ns.on || built.parts.some((p) => p.detailNormal);
  if (!wear && !anyNormals) return null;
  const wearTex = wear && doc.createTexture('kiln_wear').setImage(wear.png).setMimeType('image/png');
  const edgeTex = wear?.edges && doc.createTexture('kiln_wear_edges').setImage(wear.edges).setMimeType('image/png');
  const ntex = new Map(), made = new Map();
  const normalTexture = (detail) => {
    if (ntex.has(detail)) return ntex.get(detail);
    const { W, H, px } = normalPixels(detail), png = new PNG({ width: W, height: H }); png.data = Buffer.from(px);
    const t = doc.createTexture('kiln_normal_' + detail).setImage(PNG.sync.write(png)).setMimeType('image/png'); ntex.set(detail, t); return t;
  };
  /** The material a part's primitive should use: `m` itself, or a copy with the asked maps. geo: the primitive's geometry. */
  return (m, p, geo) => {
    if (p.card || p.surf) return m;
    const w = !!wear && !!geo.attributes.uv1, n = !!p.detail && (ns.on || !!p.detailNormal);
    if (!w && !n) return m;
    const strength = p.detailNormal?.strength ?? ns.strength, key = `${m.getName()}${w ? '.wear' : ''}${n ? '.n' + strength : ''}`;
    if (made.has(key)) return made.get(key);
    const c = m.clone();             // same name as the plain material, so the contract's materials[] names still match the GLB
    if (n) { c.setNormalTexture(normalTexture(p.detail)).setNormalScale(strength); c.getNormalTextureInfo().setWrapS(10497).setWrapT(33071); }
    if (w) {
      c.setOcclusionTexture(wearTex).setOcclusionStrength(1); c.getOcclusionTextureInfo().setTexCoord(1);
      const lift = wear.settings.edges * 0.18;
      if (edgeTex && lift > 0 && !c.getEmissiveTexture() && c.getEmissiveFactor().every((v) => v === 0)) { c.setEmissiveTexture(edgeTex).setEmissiveFactor([lift, lift, lift]); c.getEmissiveTextureInfo().setTexCoord(1); }
    }
    made.set(key, c); return c;
  };
}

/** After export: drop plain materials that every user swapped for a copy with maps (nothing else refers to them). */
export function pruneUnused(doc) {
  for (const m of doc.getRoot().listMaterials()) if (m.listParents().every((p) => p === doc.getRoot())) m.dispose();
}

/** The contract's `textures` block (only when a texture feature is on), else null. */
export function texturesContract(built) {
  const ns = normalSettings(built.meta), np = built.parts.filter((p) => p.detail && !p.surf && !p.card && (ns.on || p.detailNormal));
  if (!built.uv2 && !built.wear && !np.length) return null;
  const u = built.uv2, w = built.wear;
  return {
    ...(u && { uv2: { attribute: 'TEXCOORD_1', size: u.size, padding: u.padding, texelsPerMetre: u.texelsPerMetre } }),
    ...(w && { wear: { texture: 'kiln_wear', texCoord: 1, size: w.stats.size, channels: { r: 'occlusion', g: 'edge wear', b: 'dirt' }, ao: w.settings.ao, edges: w.settings.edges, dirt: w.settings.dirt, radius: w.settings.radius, width: w.settings.width, emissiveEdges: !!w.edges && w.settings.edges > 0 } }),
    ...(np.length && { normals: { parts: np.map((p) => p.name), strength: ns.strength, tangents: 'derived' } }),
    note: 'uv2: every triangle has its own patch of one square texture in TEXCOORD_1 (three.js uv1); wear: occlusionTexture on TEXCOORD_1 of the palette materials, R occlusion, G edge mask, B dirt mask; normals: normalTexture of a detail pattern on TEXCOORD_0, tangents left to the viewer. See docs/textures.md',
  };
}
