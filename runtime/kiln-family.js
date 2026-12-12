/**
 * Puts a family member back together in three.js: its own file plus the parts it shares with the others.
 *   const crew = familyLoader(THREE, new GLTFLoader(), './out/family/crew/crew.family.json');
 *   const gltf = await crew.load('medic');            // like loader.loadAsync: scene, scenes (levels, break pieces), animations
 *   const medic = await kiln.load(crew, 'medic');     // or through kiln-runtime.js: joints, states, clips, break pieces
 * The bundle is fetched once; members share its geometry and materials in memory too.
 */
const merge = (a, b) => { const o = { ...a }; for (const [k, v] of Object.entries(b || {})) o[k] = v && typeof v === 'object' && !Array.isArray(v) && o[k] ? { ...o[k], ...v } : v; return o; };

/** member: a parsed <id>.diff.glb; bundle: the parsed <name>.family.glb. Returns member with every shared part in place. */
export function assembleMember(THREE, member, bundle) {
  const parts = new Map(), skeletonData = member.userData?.kilnSkeleton || member.asset?.extras?.kilnSkeleton || member.parser?.json?.extras?.kilnSkeleton, remapped = new Map();
  for (const s of bundle.scenes) s.traverse((o) => { if (o.userData.kilnHash) parts.set(o.userData.kilnHash, o); });
  for (const scene of member.scenes) {
    const slots = [], bones = new Map(); scene.traverse((o) => { if (o.userData.kilnShared) slots.push(o); bones.set(o.userData.kilnBone || o.name, o); });
    if (!slots.length) continue; scene.updateMatrixWorld(true); let skeleton = null;
    for (const slot of slots) {
      const src = parts.get(slot.userData.kilnShared); if (!src) throw new Error(`the family bundle has no part ${slot.userData.kilnShared} (${slot.name}): bundle and member come from different exports`);
      const names = src.userData.kilnBones, make = (m) => {
        if (!names) return new THREE.Mesh(m.geometry, m.material);
        if (!skeleton) { const D = skeletonData; skeleton = new THREE.Skeleton(D.bones.map((n) => { const b = bones.get(n); if (!b) throw new Error(`bone ${n} is missing`); return b; }), D.bones.map((_, i) => new THREE.Matrix4().fromArray(D.ibm, i * 16))); }
        const same = names.length === skeletonData.bones.length && names.every((n, i) => n === skeletonData.bones[i]); let g = m.geometry;
        if (!same) {            // this member lists its bones in another order: same part, other numbers
          g = remapped.get(m.geometry); if (!g) { g = m.geometry.clone(); const a = g.attributes.skinIndex, w = g.attributes.skinWeight, to = names.map((n) => skeletonData.bones.indexOf(n)); for (let v = 0; v < a.count; v++) for (let c = 0; c < 4; c++) { const b = to[a.getComponent(v, c)]; if (b < 0 && w.getComponent(v, c) > 0) throw new Error(`bone ${names[a.getComponent(v, c)]} is missing`); a.setComponent(v, c, Math.max(0, b)); } remapped.set(m.geometry, g); }
        }
        const s = new THREE.SkinnedMesh(g, m.material); s.bind(skeleton, new THREE.Matrix4()); return s;
      };
      let node; if (src.isMesh) node = make(src); else { node = new THREE.Group(); for (const c of src.children.filter((x) => x.isMesh)) { const m = make(c); m.name = slot.name + '_' + node.children.length; node.add(m); } }
      const { kilnShared, ...own } = slot.userData; node.name = slot.name; node.userData = merge(src.userData.kilnShare, own);
      node.position.copy(slot.position); node.quaternion.copy(slot.quaternion); node.scale.copy(slot.scale); node.visible = slot.visible;
      const up = slot.parent, at = up.children.indexOf(slot); for (const c of [...slot.children]) node.add(c); up.add(node); up.children.pop(); up.children[at] = node; slot.parent = null;
    }
    scene.updateMatrixWorld(true);
  }
  return member;
}
export function familyLoader(THREE, loader, manifestUrl) {
  const base = manifestUrl.slice(0, manifestUrl.lastIndexOf('/') + 1); let manifest = null, bundle = null;
  const load = async (id) => {
    const m = await (manifest ||= fetch(manifestUrl).then((r) => { if (!r.ok) throw new Error(`${manifestUrl}: ${r.status}`); return r.json(); })); if (!m.members[id]) throw new Error(`no family member ${id}. Members: ${Object.keys(m.members).join(', ')}`);
    bundle ||= loader.loadAsync(base + m.body); return assembleMember(THREE, await loader.loadAsync(base + m.members[id].diff), await bundle);
  };
  return { load, loadAsync: load };
}
