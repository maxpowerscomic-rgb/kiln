/** Size, triangle count and parts of any GLB (for studying references). */
import { NodeIO } from '@gltf-transform/core';
import { getBounds } from '@gltf-transform/core';

/**
 * Width profile along Y: for each horizontal slice, the X and Z extent of the
 * vertices in it. The quickest way to copy a reference's proportions.
 */
export async function profileGLB(file, slices = 40, part = null) {
  const doc = await new NodeIO().read(file);
  const pts = [];
  for (const node of doc.getRoot().listNodes()) {
    const mesh = node.getMesh(); if (!mesh || (part && node.getName() !== part)) continue;
    const m = node.getWorldMatrix();
    for (const p of mesh.listPrimitives()) {
      const a = p.getAttribute('POSITION'), v = [0, 0, 0];
      for (let i = 0; i < a.getCount(); i++) {
        a.getElement(i, v);
        pts.push([m[0] * v[0] + m[4] * v[1] + m[8] * v[2] + m[12], m[1] * v[0] + m[5] * v[1] + m[9] * v[2] + m[13], m[2] * v[0] + m[6] * v[1] + m[10] * v[2] + m[14]]);
      }
    }
  }
  const y0 = Math.min(...pts.map((p) => p[1])), y1 = Math.max(...pts.map((p) => p[1])), dy = (y1 - y0) / slices;
  const rows = [];
  for (let s = 0; s < slices; s++) {
    const lo = y0 + s * dy, hi = lo + dy, in_ = pts.filter((p) => p[1] >= lo && p[1] <= hi);
    if (!in_.length) { rows.push(`${lo.toFixed(3)}..${hi.toFixed(3)}  (no vertices)`); continue; }
    const xs = in_.map((p) => p[0]), zs = in_.map((p) => p[2]);
    rows.push(`${lo.toFixed(3)}..${hi.toFixed(3)}  x ${Math.min(...xs).toFixed(3)}..${Math.max(...xs).toFixed(3)}  z ${Math.min(...zs).toFixed(3)}..${Math.max(...zs).toFixed(3)}  (${in_.length} verts)`);
  }
  return rows.reverse().join('\n');
}

export async function inspectGLB(file) {
  const { ALL_EXTENSIONS } = await import('@gltf-transform/extensions');
  const doc = await new NodeIO().registerExtensions(ALL_EXTENSIONS).read(file);
  const root = doc.getRoot(), scene = root.getDefaultScene() || root.listScenes()[0];
  const b = getBounds(scene);
  // `tris` counts every mesh in the file (levels of detail, breakable pieces); trisDefaultScene only what the default scene draws
  let defaultTris = 0;
  scene.traverse((node) => { const mesh = node.getMesh(); if (mesh) for (const p of mesh.listPrimitives()) { const i = p.getIndices(); defaultTris += (i ? i.getCount() : p.getAttribute('POSITION').getCount()) / 3; } });
  const parts = [];
  for (const node of root.listNodes()) {
    const mesh = node.getMesh(); if (!mesh) continue;
    let tris = 0; for (const p of mesh.listPrimitives()) { const i = p.getIndices(); tris += (i ? i.getCount() : p.getAttribute('POSITION').getCount()) / 3; }
    parts.push({ name: node.getName(), tris, skinned: !!node.getSkin() });
  }
  return {
    file, size: b.max.map((v, i) => +(v - b.min[i]).toFixed(4)), min: b.min.map((v) => +v.toFixed(4)), max: b.max.map((v) => +v.toFixed(4)),
    tris: parts.reduce((s, p) => s + p.tris, 0), trisDefaultScene: defaultTris, parts,
    materials: root.listMaterials().map((m) => m.getName()), animations: root.listAnimations().map((a) => a.getName()),
    // Each animation's length (its last key time), channel count and the nodes it moves; extras.kilnClip says if it loops.
    clips: root.listAnimations().map((a) => { const ch = a.listChannels(), end = Math.max(0, ...a.listSamplers().map((s) => { const i = s.getInput(); return i ? i.getMax([])[0] : 0; })); return { name: a.getName(), duration: +end.toFixed(4), channels: ch.length, targets: [...new Set(ch.map((c) => `${c.getTargetNode()?.getName()}.${c.getTargetPath()}`))], ...(a.getExtras()?.kilnClip && { loop: !!a.getExtras().kilnClip.loop }) }; }),
    // Skinned models (kiln build --rig): each skin with its joints in order, each joint's parent, and the root joint.
    skins: root.listSkins().map((s) => { const js = s.listJoints(), set = new Set(js); return { name: s.getName(), skeleton: s.getSkeleton()?.getName() || null, joints: js.length, bones: js.map((j) => ({ name: j.getName(), parent: set.has(j.getParentNode()) ? j.getParentNode().getName() : null })), skinnedMeshes: root.listNodes().filter((n) => n.getSkin() === s).length }; }),
    joints: root.listSkins().reduce((n, s) => n + s.listJoints().length, 0),
  };
}
