/**
 * Cel-shaded ("toon") look for Kiln assets: flat bands of light instead of smooth
 * shading, plus a dark ink outline. An asset asks for it with meta.style = 'toon';
 * the GLB carries extras.kilnStyle = 'toon' on its root, and any Three.js game can
 * apply the same look with:
 *
 *   import { applyToon } from './toon.js';
 *   applyToon(gltf.scene);            // once, after loading
 *
 * Materials keep their colour map (the palette atlas) and emissive glow.
 */
import * as THREE from 'three';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

let ramp;
function gradientMap() {
  if (ramp) return ramp;
  // three bands: shadow, mid, lit
  const data = new Uint8Array([90, 90, 90, 255, 175, 175, 175, 255, 255, 255, 255, 255]);
  ramp = new THREE.DataTexture(data, 3, 1, THREE.RGBAFormat);
  ramp.minFilter = ramp.magFilter = THREE.NearestFilter; ramp.needsUpdate = true;
  return ramp;
}

const outlineMat = (thickness) => {
  const m = new THREE.MeshBasicMaterial({ color: 0x1b1714, side: THREE.BackSide });
  m.onBeforeCompile = (sh) => { sh.vertexShader = sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>\n transformed += normalize(normal) * ${thickness.toFixed(5)};`); };
  return m;
};

/** True if this loaded model asked for the toon look. */
export const wantsToon = (root) => { let t = false; root.traverse((o) => { if (o.userData?.kilnStyle === 'toon') t = true; }); return t; };

/**
 * Convert every mesh under root to toon shading and add outlines.
 * thickness: outline width in metres (default 1% of the model's size).
 * Returns a function that undoes it.
 */
export function applyToon(root, { thickness } = {}) {
  const box = new THREE.Box3().setFromObject(root), size = box.getSize(new THREE.Vector3()).length() || 1;
  const t = thickness ?? Math.max(0.003, size * 0.011);
  const undo = [];
  const meshes = []; root.traverse((o) => { if (o.isMesh && !o.userData.kilnFxLayer && !o.userData.kilnOutline) meshes.push(o); });
  for (const m of meshes) {
    const src = m.material;
    const toon = new THREE.MeshToonMaterial({ map: src.map || null, color: src.color?.clone() || new THREE.Color(1, 1, 1), gradientMap: gradientMap(), emissive: src.emissive?.clone() || new THREE.Color(0), emissiveMap: src.emissiveMap || null, emissiveIntensity: src.emissiveIntensity ?? 1, transparent: src.transparent, opacity: src.opacity, ...(src.aoMap && { aoMap: src.aoMap }) });   // aoMap: baked wear (docs/textures.md)
    m.material = toon; m.userData.base = toon;
    // Outline: an inflated copy drawn inside-out. Smooth normals so hard edges do not crack.
    const g = m.geometry.clone(); g.deleteAttribute('uv'); g.deleteAttribute('normal'); if (g.attributes.uv1) g.deleteAttribute('uv1');   // a second UV set (meta.uv2) splits seams the outline must not
    const smooth = mergeVertices(g, 1e-4); smooth.computeVertexNormals();
    const line = new THREE.Mesh(smooth, outlineMat(t)); line.userData.kilnOutline = true; line.castShadow = false; line.raycast = () => {};
    m.add(line);
    undo.push(() => { m.material = src; m.userData.base = src; m.remove(line); smooth.dispose(); line.material.dispose(); toon.dispose(); });
  }
  return () => undo.forEach((f) => f());
}

/**
 * Ink outlines for the pieces of a broken toon item. Hand it to the break runtime:  kilnBreak.setup({ decorate: inkPiece })
 * A piece still standing is outlined along its outside only, so unbroken seams stay clean; once it comes away it is
 * outlined all the way round, broken faces included. Items that are not toon are left alone.
 */
export function inkPiece(mesh, src, loose) {
  let o = mesh.children.find((c) => c.userData?.kilnOutline);
  if (!o) {
    const line = src?.children.find((c) => c.userData?.kilnOutline); if (!line) return;
    o = new THREE.Mesh(undefined, line.material); o.userData.kilnOutline = true; o.castShadow = false; o.raycast = () => {}; mesh.add(o);
  }
  const ud = mesh.geometry.userData, key = loose ? 'kilnInkAll' : 'kilnInkSkin';
  o.geometry = ud[key] || (ud[key] = inkGeometry(mesh.geometry, !loose));
}
function inkGeometry(g, skinOnly) {
  const c = new THREE.BufferGeometry(); c.setAttribute('position', g.attributes.position);
  let ix = Array.from(g.index.array); const cap = g.attributes._cap;            // _cap: 1 on a freshly broken face
  if (skinOnly && cap) { const keep = []; for (let i = 0; i < ix.length; i += 3) if (!(cap.getX(ix[i]) && cap.getX(ix[i + 1]) && cap.getX(ix[i + 2]))) keep.push(ix[i], ix[i + 1], ix[i + 2]); ix = keep; }
  c.setIndex(ix); const s = mergeVertices(c, 1e-4); s.computeVertexNormals(); return s;
}
