/**
 * A skinned Kiln model (<id>.rig.glb) read into plain arrays, and posed on the CPU: sample a clip at a time, or turn
 * bones by hand, run forward kinematics, skin the vertices (up to four weights per vertex). Node only, no browser.
 * Used by the software renderer (src/softrender.js) and the motion checks (src/motioncheck.js).
 */
import * as THREE from 'three';
import { PNG } from 'pngjs';

/**
 * Read a skinned GLB. Returns { name, joints: [{ name, parent, t, r }], ibm: [Matrix4], base: Matrix4, meshes: [{ part,
 * bone, pos, idx, J, W, colors }], clips: { name: { duration, loop, extras, channels: [{ joint, path, times, values }] } } }.
 * colors: per-vertex [r, g, b] 0..1 from the material's base-colour texture at the vertex UV (PNG only) times its factor.
 */
export async function loadRig(file) {
  const { NodeIO } = await import('@gltf-transform/core');
  const { ALL_EXTENSIONS } = await import('@gltf-transform/extensions');
  const doc = await new NodeIO().registerExtensions(ALL_EXTENSIONS).read(file), root = doc.getRoot(), skin = root.listSkins()[0];
  if (!skin) throw new Error(`${file}: no skin (build it with --rig)`);
  const jn = skin.listJoints(), ibmA = skin.getInverseBindMatrices();
  const joints = jn.map((j) => ({ name: j.getName(), parent: jn.indexOf(j.getParentNode()), t: j.getTranslation().slice(), r: j.getRotation().slice() }));
  const top = jn.find((j) => jn.indexOf(j.getParentNode()) < 0)?.getParentNode();
  const base = top ? new THREE.Matrix4().fromArray(top.getWorldMatrix()) : new THREE.Matrix4();
  const ibm = jn.map((_, i) => new THREE.Matrix4().fromArray(ibmA.getElement(i, [])));
  // Textures: PNG with pngjs; JPEG (baked assets) with sharp when it is installed (it is not a Kiln dependency), else the factor alone.
  const images = new Map();
  for (const tex of root.listTextures()) {
    let img = null;
    try {
      if (tex.getMimeType() === 'image/png') img = PNG.sync.read(Buffer.from(tex.getImage()));
      else { const sharp = (await import('sharp').catch(() => null))?.default; if (sharp) { const { data, info } = await sharp(Buffer.from(tex.getImage())).ensureAlpha().raw().toBuffer({ resolveWithObject: true }); img = { width: info.width, height: info.height, data }; } }
    } catch { /* unreadable: use the factor */ }
    images.set(tex, img);
  }
  const imageOf = (tex) => (tex ? images.get(tex) || null : null);
  const meshes = [];
  for (const node of root.listNodes()) {
    if (node.getExtras()?.kilnLod || node.getSkin() !== skin || !node.getMesh()) continue;
    for (const prim of node.getMesh().listPrimitives()) {
      const P = prim.getAttribute('POSITION'), n = P.getCount(), get = (a, size) => { const out = new Float32Array(n * size), e = []; if (a) for (let i = 0; i < n; i++) out.set(a.getElement(i, e), i * size); return out; };
      const mat = prim.getMaterial(), f = mat ? mat.getBaseColorFactor() : [0.8, 0.8, 0.8, 1], img = imageOf(mat?.getBaseColorTexture()), uv = get(prim.getAttribute('TEXCOORD_0'), 2);
      const colors = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) {
        let c = [1, 1, 1];
        if (img && prim.getAttribute('TEXCOORD_0')) {
          const u = uv[i * 2] - Math.floor(uv[i * 2]), v = Math.min(1, Math.max(0, uv[i * 2 + 1])), x = Math.min(img.width - 1, Math.floor(u * img.width)), y = Math.min(img.height - 1, Math.floor(v * img.height)), k = (y * img.width + x) * 4;
          c = [img.data[k] / 255, img.data[k + 1] / 255, img.data[k + 2] / 255];
        }
        colors.set([c[0] * f[0], c[1] * f[1], c[2] * f[2]], i * 3);
      }
      const sk = node.getExtras()?.kilnSkin;   // smooth models say how each part is skinned; a rigid model's parts are all rigid
      meshes.push({ part: node.getExtras()?.kilnPart || node.getName(), bone: node.getExtras()?.bone || null, skin: sk || 'rigid', rigid: !sk || sk === 'rigid' || !!sk.pin, pos: get(P, 3), idx: prim.getIndices() ? prim.getIndices().getArray() : Uint32Array.from({ length: n }, (_, i) => i), J: get(prim.getAttribute('JOINTS_0'), 4), W: get(prim.getAttribute('WEIGHTS_0'), 4), colors });
    }
  }
  const clips = {};
  for (const a of root.listAnimations()) {
    const channels = a.listChannels().map((ch) => { const s = ch.getSampler(); return { joint: jn.indexOf(ch.getTargetNode()), path: ch.getTargetPath(), times: s.getInput().getArray(), values: s.getOutput().getArray() }; }).filter((c) => c.joint >= 0 && (c.path === 'rotation' || c.path === 'translation'));
    const x = a.getExtras()?.kilnClip || {}, duration = x.duration ?? Math.max(0, ...channels.map((c) => c.times.at(-1)));
    clips[a.getName()] = { name: a.getName(), duration, loop: x.loop ?? false, extras: x, channels };
  }
  const skinning = root.listNodes().map((n) => n.getExtras()?.kilnRig?.skinning).find(Boolean) || 'rigid';
  return { name: root.listScenes()[0]?.getName() || 'model', skinning, joints, ibm, base, meshes, clips, index: new Map(joints.map((j, i) => [j.name, i])) };
}

/** Rest pose: { t: [[x,y,z]], r: [[x,y,z,w]] } per joint. */
export const restPose = (m) => ({ t: m.joints.map((j) => j.t.slice()), r: m.joints.map((j) => j.r.slice()) });

/** A clip's pose at time t (seconds, clamped to the clip). Linear keys; rotations slerped. */
export function clipPose(m, clipName, t) {
  const c = m.clips[clipName]; if (!c) throw new Error(`no clip "${clipName}" (clips: ${Object.keys(m.clips).join(', ') || 'none'})`);
  const p = restPose(m), q = [];
  for (const ch of c.channels) {
    const T = ch.times, n = T.length, size = ch.path === 'rotation' ? 4 : 3, tt = Math.min(T[n - 1], Math.max(T[0], t));
    let i = 1; while (i < n - 1 && T[i] < tt) i++;
    const i0 = Math.max(0, i - 1), u = n > 1 && T[i] > T[i0] ? (tt - T[i0]) / (T[i] - T[i0]) : 0;
    if (size === 4) { THREE.Quaternion.slerpFlat(q, 0, ch.values, i0 * 4, ch.values, i * 4, u); p.r[ch.joint] = q.slice(0, 4); }
    else p.t[ch.joint] = [0, 1, 2].map((k) => ch.values[i0 * 3 + k] + (ch.values[i * 3 + k] - ch.values[i0 * 3 + k]) * u);
  }
  return p;
}

/** Rest pose with some bones turned: { bone: [x, y, z] } degrees (Euler XYZ, about the parent's axes, as clips are written). */
export function turnPose(m, turns = {}, from = restPose(m)) {
  const p = { t: from.t.map((v) => v.slice()), r: from.r.map((v) => v.slice()) };
  for (const [b, deg] of Object.entries(turns)) {
    const i = m.index.get(b); if (i === undefined) throw new Error(`no bone "${b}"`);
    p.r[i] = new THREE.Quaternion().setFromEuler(new THREE.Euler(...deg.map((d) => (d * Math.PI) / 180), 'XYZ')).toArray();
  }
  return p;
}

/** World matrix of every joint for a pose (parents come first in a Kiln skin, but any order works). */
export function worldOf(m, pose) {
  const W = new Array(m.joints.length), done = (i) => {
    if (W[i]) return W[i];
    const j = m.joints[i], L = new THREE.Matrix4().compose(new THREE.Vector3(...pose.t[i]), new THREE.Quaternion(...pose.r[i]), new THREE.Vector3(1, 1, 1));
    return (W[i] = (j.parent >= 0 ? done(j.parent).clone() : m.base.clone()).multiply(L));
  };
  m.joints.forEach((_, i) => done(i));
  return W;
}

/** Skinned positions of every mesh: [Float32Array] in the order of m.meshes. Up to four weights per vertex. */
export function skin(m, W) {
  const S = W.map((w, i) => w.clone().multiply(m.ibm[i]).elements);
  return m.meshes.map((me) => {
    const n = me.pos.length / 3, out = new Float32Array(n * 3);
    for (let v = 0; v < n; v++) {
      const x = me.pos[v * 3], y = me.pos[v * 3 + 1], z = me.pos[v * 3 + 2]; let ox = 0, oy = 0, oz = 0;
      for (let k = 0; k < 4; k++) {
        const w = me.W[v * 4 + k]; if (!w) continue;
        const e = S[me.J[v * 4 + k]];
        ox += w * (e[0] * x + e[4] * y + e[8] * z + e[12]); oy += w * (e[1] * x + e[5] * y + e[9] * z + e[13]); oz += w * (e[2] * x + e[6] * y + e[10] * z + e[14]);
      }
      out[v * 3] = ox; out[v * 3 + 1] = oy; out[v * 3 + 2] = oz;
    }
    return out;
  });
}

/** Joint world positions: [[x, y, z]]. */
export const jointPositions = (W) => W.map((w) => [w.elements[12], w.elements[13], w.elements[14]]);
