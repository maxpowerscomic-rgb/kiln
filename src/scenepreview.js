/**
 * A quick picture of an assembled scene with no browser: a static GLB (kiln scene build <id> --glb) drawn with the software renderer of
 * src/softrender.js, which draws a "skinned model" of plain arrays. A static scene is wrapped as one with a single bone that never
 * moves (every vertex follows it with weight 1), and the top view is the same model turned onto its back. Imports softrender.js
 * and rigsample.js only; changes nothing in them. Output: one PNG (front, back, side, 3/4 and top), under 400 KB.
 */
import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';
import { PNG } from 'pngjs';
import { canvas, drawFrame, encode } from './softrender.js';
import { restPose } from './rigsample.js';

/** Read a static GLB into the shape softrender draws: { name, joints, ibm, base, meshes, clips, index }. turn: optional Matrix4 applied to every vertex. */
export async function loadStatic(file, turn = null) {
  const { NodeIO } = await import('@gltf-transform/core'), { ALL_EXTENSIONS } = await import('@gltf-transform/extensions');
  const doc = await new NodeIO().registerExtensions(ALL_EXTENSIONS).read(file), root = doc.getRoot(), scene = root.getDefaultScene() || root.listScenes()[0];
  const images = new Map();
  for (const tex of root.listTextures()) { try { images.set(tex, tex.getMimeType() === 'image/png' ? PNG.sync.read(Buffer.from(tex.getImage())) : null); } catch { images.set(tex, null); } }
  const meshes = [];
  scene.traverse((node) => {
    const m = node.getMesh(); if (!m) return;
    const W = new THREE.Matrix4().fromArray(node.getWorldMatrix()); if (turn) W.premultiply(turn);
    for (const prim of m.listPrimitives()) {
      const P = prim.getAttribute('POSITION'), n = P.getCount(), uvA = prim.getAttribute('TEXCOORD_0'), pos = new Float32Array(n * 3), colors = new Float32Array(n * 3), e = [], v = new THREE.Vector3();
      const mat = prim.getMaterial(), f = mat ? mat.getBaseColorFactor() : [0.8, 0.8, 0.8, 1], img = mat ? images.get(mat.getBaseColorTexture()) : null;
      for (let i = 0; i < n; i++) {
        P.getElement(i, e); v.set(e[0], e[1], e[2]).applyMatrix4(W); pos.set(v.toArray(), i * 3);
        let c = [1, 1, 1];
        if (img && uvA) { uvA.getElement(i, e); const u = e[0] - Math.floor(e[0]), t = Math.min(1, Math.max(0, e[1])), x = Math.min(img.width - 1, Math.floor(u * img.width)), y = Math.min(img.height - 1, Math.floor(t * img.height)), k = (y * img.width + x) * 4; c = [img.data[k] / 255, img.data[k + 1] / 255, img.data[k + 2] / 255]; }
        colors.set([c[0] * f[0], c[1] * f[1], c[2] * f[2]], i * 3);
      }
      const J = new Uint8Array(n * 4), Wt = new Float32Array(n * 4); for (let i = 0; i < n; i++) Wt[i * 4] = 1;
      meshes.push({ part: node.getName(), bone: 'root', pos, idx: prim.getIndices().getArray(), J, W: Wt, colors });
    }
  });
  return { name: scene.getName(), joints: [{ name: 'root', parent: -1, t: [0, 0, 0], r: [0, 0, 0, 1] }], ibm: [new THREE.Matrix4()], base: new THREE.Matrix4(), meshes, clips: {}, index: new Map([['root', 0]]) };
}

/** Centre a model on x and z (the renderer centres on x = 0) and return its extents. */
function centre(m) {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const me of m.meshes) for (let i = 0; i < me.pos.length; i += 3) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], me.pos[i + k]); hi[k] = Math.max(hi[k], me.pos[i + k]); }
  const cx = (lo[0] + hi[0]) / 2, cz = (lo[2] + hi[2]) / 2;
  for (const me of m.meshes) for (let i = 0; i < me.pos.length; i += 3) { me.pos[i] -= cx; me.pos[i + 2] -= cz; }
  return { lo: [lo[0] - cx, lo[1], lo[2] - cz], hi: [hi[0] - cx, hi[1], hi[2] - cz] };
}

const TOP = new THREE.Matrix4().set(1, 0, 0, 0, 0, 0, -1, 0, 0, 1, 0, 0, 0, 0, 0, 1);   // (x, y, z) -> (x, -z, y): north up the picture, the camera looking down
/** Draw front, back, side, 3/4 and top of a static GLB into one PNG; returns its path. */
export async function quickPreview(glb, out, { cell = 300, title = null } = {}) {
  const views = ['front', 'back', 'side', '3/4', 'top'], cv = canvas(cell * views.length, cell + 16);
  cv.text(4, 4, (title || path.basename(glb, '.glb')).toUpperCase(), [235, 235, 235]);
  for (const [i, view] of views.entries()) {
    const m = await loadStatic(glb, view === 'top' ? TOP : null), { lo, hi } = centre(m), wide = Math.max(hi[0] - lo[0], hi[2] - lo[2], 0.01), high = Math.max(hi[1] - lo[1], 0.01);
    const ppm = Math.min((cell - 24) / (view === 'top' ? Math.max(high, hi[1] - lo[1]) : high * 1.1), (cell - 8) / (wide * (view === '3/4' ? 1.5 : 1))), ground = Math.round(16 + (view === 'top' ? hi[1] : hi[1]) * ppm * 1);
    drawFrame(cv, m, restPose(m), { view: view === 'top' ? 'front' : view, ppm, ground: Math.min(cell - 4, ground), ox: i * cell, oy: 16, cw: cell, ch: cell });
    cv.text(i * cell + 4, 20, view.toUpperCase(), [160, 160, 170]);
  }
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, encode(cv));
  return out;
}
