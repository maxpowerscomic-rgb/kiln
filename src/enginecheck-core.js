/**
 * The engine import checks (spec H2), in a form that runs unchanged in Node and in a browser page: it imports only `three` and the shipped
 * runtime, and is handed a loader (anything with loadAsync(url) -> gltf). It plays the game of src/contract-consumer.js against one
 * model and its contract, and verifies what the contract promises: scale, origin and facing, materials (and, with textures, their
 * images), joints, states, anchors, keyframe clips (no NaN, root motion as declared, foot contacts on the ground), levels of detail, the
 * breakable runtime and effects. Returns [{ name, ok, skipped?, detail }]. See docs/engine-check.md.
 */
import { kiln } from '../runtime/kiln-runtime.js';
import { kilnBreak } from '../runtime/kiln-break.js';
import { useAsset } from './contract-consumer.js';

const near = (a, b, tol = 1e-3) => Math.abs(a - b) <= tol;
const fmt = (v) => (Array.isArray(v) ? '[' + v.map((x) => +(+x).toFixed(4)).join(', ') + ']' : +(+v).toFixed(4));

export async function checkModel({ contract, loader, THREE, textures = false, label = '' }) {
  const out = [], v3 = (a) => new THREE.Vector3(...a);
  const add = (name, ok, detail = '', skipped = false) => out.push({ name, ok: !!ok, skipped, detail: String(detail) });
  const check = async (name, fn) => { try { const r = await fn(); if (r?.skip) add(name, true, r.skip, true); else add(name, r === undefined || r === true || (r && r.ok !== false), r?.detail ?? ''); } catch (e) { add(name, false, e.message || e); } };
  const fresh = async () => { const scene = new THREE.Scene(), g = await useAsset({ contract: JSON.parse(JSON.stringify(contract)), loader, scene, THREE }); return { scene, g }; };
  const meshTris = (obj, skip = () => false) => { let n = 0; obj.traverse((o) => { if (o.isMesh && !skip(o)) { const gm = o.geometry; n += (gm.index ? gm.index.count : gm.attributes.position.count) / 3; } }); return n; };
  const worldBox = (root) => { const b = new THREE.Box3(); root.traverse((o) => { if (o.isMesh && o.visible && !o.userData?.kilnPiece && !o.userData?.kilnFxLayer) b.expandByObject(o); }); return b; };
  const settle = (s = 2) => { for (let t = 0; t < s; t += 1 / 30) kiln.update(1 / 30); };

  let { scene, g } = await fresh().catch((e) => { add(label + 'load', false, e.message); return {}; });
  if (!g) return out;
  add('loads with kiln.load (parts, joints, anchors found)', true, `${Object.keys(g.root.userData.kiln.parts).length} parts, ${Object.keys(g.root.userData.kiln.joints).length} joints`);

  // ---- scale, origin, facing
  await check('conventions: units metres, +Y up, facing +Z', () => { const c = contract.conventions; return c.units === 'metres' && c.up === '+Y' && c.forward === '+Z' ? { detail: `origin: ${c.origin}` } : { ok: false, detail: `${c.units} ${c.up} ${c.forward}: the runtime assumes metres, +Y, +Z` }; });
  await check('scale and origin: world size and bounds equal the contract\'s', () => {
    g.place([0, 0, 0]); const b = worldBox(g.root).translate(g.root.position.clone().negate()), size = b.getSize(new THREE.Vector3()).toArray(), want = [contract.size.width, contract.size.height, contract.size.depth], tol = (i) => 2e-3 + 2e-3 * want[i];
    for (let i = 0; i < 3; i++) if (!near(size[i], want[i], tol(i))) return { ok: false, detail: `size ${fmt(size)} against the contract's ${fmt(want)}` };
    const base = /base/.test(contract.conventions.origin);
    const rest = contract.ground?.offset ?? 0;   // a declared resting height (contract v2 ground), else y = 0
    if (base && !near(b.min.y, rest, 1e-2)) return { ok: false, detail: `a base-origin model should rest on y = ${fmt(rest)}; its lowest point is ${fmt(b.min.y)} (the contract says: ${contract.conventions.origin})` };
    for (let i = 0; i < 3; i++) if (!near(b.min.getComponent(i), contract.bounds.min[i], tol(i)) || !near(b.max.getComponent(i), contract.bounds.max[i], tol(i))) return { ok: false, detail: `bounds ${fmt(b.min.toArray())}..${fmt(b.max.toArray())} against ${fmt(contract.bounds.min)}..${fmt(contract.bounds.max)}` };
    return { detail: `${fmt(size)} m, lowest point ${fmt(b.min.y)}` };
  });
  // meta.merge: 'material' (docs/quality.md): every contract part is still found by name, with its own triangles and bounds
  if (contract.merged) await check('merged parts: kiln.part finds every contract part', async () => {
    const { g: m } = await fresh(), names = new Set(contract.merged.nodes.flatMap((n) => n.parts));
    for (const p of contract.parts) {
      const o = kiln.part(m.root, p.name); if (!o?.isMesh) return { ok: false, detail: `${p.name}: not found` };
      if (!names.has(p.name)) continue;
      const tris = (o.geometry.drawRange.count === Infinity ? o.geometry.index.count : o.geometry.drawRange.count) / 3, b = o.geometry.boundingBox;
      if (tris !== p.triangles) return { ok: false, detail: `${p.name}: ${tris} triangles against the contract's ${p.triangles}` };
      if (p.min && (!b.min.toArray().every((v, i) => near(v, p.min[i], 2e-3)) || !b.max.toArray().every((v, i) => near(v, p.max[i], 2e-3)))) return { ok: false, detail: `${p.name}: bounds ${fmt(b.min.toArray())}..${fmt(b.max.toArray())} against ${fmt(p.min)}..${fmt(p.max)}` };
    }
    return { detail: `${contract.parts.length} parts, ${names.size} of them merged into ${contract.merged.nodes.length} node(s)` };
  });
  await check('facing: the root keeps the identity turn, and anchors face where the contract says', () => {
    g.place([0, 0, 0]); if (g.root.getWorldQuaternion(new THREE.Quaternion()).angleTo(new THREE.Quaternion()) > 1e-6) return { ok: false, detail: 'the root is turned' };
    let n = 0;
    for (const a of contract.anchors || []) { const f = a.attach?.facing; if (!f) continue; const node = kiln.anchor(g.root, a.name); if (!node) return { ok: false, detail: `no anchor node ${a.name}` }; node.updateWorldMatrix(true, false); const d = new THREE.Vector3(0, 0, 1).transformDirection(node.matrixWorld); if (d.distanceTo(v3(f)) > 2e-3) return { ok: false, detail: `${a.name} faces ${fmt(d.toArray())}, the contract says ${fmt(f)}` }; n++; }
    return { detail: n ? `${n} anchors face as declared` : 'no anchor declares a facing' };
  });

  // ---- materials
  await check('materials: every contract material is in the model' + (textures ? ', with its images loaded' : ''), () => {
    const used = new Map(); g.root.traverse((o) => { if (o.isMesh) used.set(o.material.name, o.material); });
    const missing = (contract.materials || []).filter((m) => !used.has(m.name)).map((m) => m.name);
    if (missing.length) return { ok: false, detail: `missing: ${missing.join(', ')}` };
    if (!textures) return { detail: `${used.size} materials (textures not checked in this mode)` };
    for (const m of used.values()) {
      const img = m.map?.image; if (!img || !(img.width > 0)) return { ok: false, detail: `${m.name}: its base-colour image did not load` };
      if (m.map.colorSpace !== THREE.SRGBColorSpace) return { ok: false, detail: `${m.name}: base colour is ${m.map.colorSpace}, not sRGB` };
      if (m.normalMap && m.normalMap.colorSpace !== THREE.NoColorSpace) return { ok: false, detail: `${m.name}: the normal map is ${m.normalMap.colorSpace}, not linear` };
      if (m.emissiveMap && m.emissiveMap.image && !(m.emissiveMap.image.width > 0)) return { ok: false, detail: `${m.name}: the emissive image did not load` };
    }
    return { detail: `${used.size} materials, every image loaded, colour spaces right` };
  });

  // ---- joints
  for (const j of contract.joints || []) await check(`joint ${j.part} (${j.type}): moves to its limit about its axis`, () => {
    const rec = g.root.userData.kiln.joints[j.part]; if (!rec) return { ok: false, detail: 'no joint node in the model' };
    g.root.updateMatrixWorld(true); const before = rec.node.matrixWorld.clone(), pivot = v3(j.pivot || [0, 0, 0]);
    kiln.move(g.root, j.part, j.type === 'spin' ? 0.25 : 1); g.root.updateMatrixWorld(true);
    const T = rec.node.matrixWorld.clone().multiply(before.clone().invert()), axis = v3(j.axis).normalize();
    kiln.move(g.root, j.part, 0); g.root.updateMatrixWorld(true);
    if (j.type === 'slide') { const d = new THREE.Vector3().setFromMatrixPosition(T); return d.distanceTo(axis.clone().multiplyScalar(j.range[1])) < 2e-3 ? { detail: `${fmt(j.range[1])} m along ${fmt(j.axis)}` } : { ok: false, detail: `moved ${fmt(d.toArray())}, expected ${fmt(j.range[1])} m along ${fmt(j.axis)}` }; }
    const q = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().extractRotation(T)), deg = j.type === 'spin' ? 90 : j.range[1], want = new THREE.Quaternion().setFromAxisAngle(axis, (deg * Math.PI) / 180);
    if (Math.abs(q.dot(want)) < 0.9999) return { ok: false, detail: `did not turn ${deg} degrees about ${fmt(j.axis)}` };
    const p = pivot.clone().applyMatrix4(g.root.matrixWorld); if (p.clone().applyMatrix4(T).distanceTo(p) > 2e-3) return { ok: false, detail: 'the pivot moved: it turns about another point' };
    return { detail: `${deg} degrees about ${fmt(j.axis)} through ${fmt(j.pivot)}` };
  });

  // ---- states
  const base = {}; g.root.traverse((o) => { if (o.isMesh && o.material?.emissiveIntensity !== undefined) base[o.userData?.kilnPart || o.name] = o.material.emissiveIntensity; });
  for (const s of contract.states || []) await check(`state ${s.state}: switches (${['glow', 'hide', 'joints', 'model'].filter((k) => s[k]).join(', ') || 'nothing to change'})`, async () => {
    ({ scene, g } = await fresh()); try { g.place([0, 0, 0]); } catch { /* reported by the conventions check */ } g.state(s.state);
    for (const p of s.hide || []) { const n = kiln.part(g.root, p); if (!n) return { ok: false, detail: `no part ${p} to hide` }; if (n.visible) return { ok: false, detail: `${p} is still visible` }; }
    if (s.glow) {
      // the runtime sets glow on a part's material, and parts of one finish share one material: a state that gives two of them different glow cannot be shown
      const byMat = new Map(); for (const [n, o] of Object.entries(g.root.userData.kiln.parts)) if (o.material?.emissive) (byMat.get(o.material) || byMat.set(o.material, []).get(o.material)).push([n, s.glow[n] ?? 1]);
      for (const [m, list] of byMat) if (new Set(list.map(([, v]) => v)).size > 1 && list.some(([n]) => n in s.glow)) return { ok: false, detail: `parts ${list.map(([n, v]) => `${n} (${v})`).join(', ')} share the material ${m.name}, but the state gives them different glow: the runtime sets glow per material, so the last part wins` };
      for (const [p, v] of Object.entries(s.glow)) { const n = kiln.part(g.root, p); if (!n) return { ok: false, detail: `no part ${p} to light` }; const b0 = n.material.userData?.glow0 ?? base[p]; if (b0 > 0 && !near(n.material.emissiveIntensity, b0 * v, 1e-3 * Math.max(1, b0 * v))) return { ok: false, detail: `${p} glows ${fmt(n.material.emissiveIntensity)}, expected ${fmt(b0 * v)}` }; }
    }
    for (const [p, v] of Object.entries(s.joints || {})) { const r = g.root.userData.kiln.joints[p]; if (!r || !near(r.t, v, 0.02)) return { ok: false, detail: `joint ${p} is at ${r ? fmt(r.t) : 'missing'}, expected ${v}` }; }
    if (s.model) { const gl = await loader.loadAsync(s.model); if (!meshTris(gl.scene)) return { ok: false, detail: `${s.model} has no meshes` }; }
    return { detail: s.model ? `option model ${s.model} loads` : '' };
  });
  ({ scene, g } = await fresh()); try { g.place([0, 0, 0]); } catch { /* the conventions check has already said so */ }

  // ---- anchors
  for (const a of contract.anchors || []) await check(`anchor ${a.name}: at ${fmt(a.at)}`, () => {
    const node = kiln.anchor(g.root, a.name); if (!node) return { ok: false, detail: 'no anchor node in the model' };
    g.root.updateMatrixWorld(true); const p = node.getWorldPosition(new THREE.Vector3()).sub(g.root.position);
    return p.distanceTo(v3(a.at)) < 2e-3 ? { detail: '' } : { ok: false, detail: `it is at ${fmt(p.toArray())}` };
  });

  // ---- keyframe clips (a skinned model)
  const clips = contract.rig?.clips || [];
  for (const c of clips) await check(`clip ${c.name}: plays (bones move, no NaN, ${contract.rig.rootMotion?.policy === 'root' ? 'root motion' : 'in place'}${c.contacts ? ', feet land' : ''})`, () => {
    ({ scene, g } = { scene, g }); const root = g.root, k = root.userData.kiln, bones = Object.values(k.bones); if (!bones.length) return { ok: false, detail: 'the model has no bones' };
    const action = kiln.play(root, c.name, { fade: 0 }); if (!action) return { ok: false, detail: 'no such animation in the model' };
    const N = 24, samples = [], times = Array.from({ length: N + 1 }, (_, i) => (c.duration * i) / N), rootBone = k.bones[contract.rig.bones?.[0]?.name] || bones[0];
    for (const t of times) { k.mixer.setTime(t); root.updateMatrixWorld(true); samples.push(Object.fromEntries(Object.entries(k.bones).map(([n, b]) => [n, b.getWorldPosition(new THREE.Vector3())]))); }
    for (const s of samples) for (const [n, p] of Object.entries(s)) if (![p.x, p.y, p.z].every(Number.isFinite)) return { ok: false, detail: `bone ${n} is not a number (NaN) during the clip` };
    let moved = 0; for (const n of Object.keys(k.bones)) for (const s of samples) moved = Math.max(moved, s[n].distanceTo(samples[0][n]));
    if (moved < 1e-3) return { ok: false, detail: 'no bone moved: the clip does nothing' };
    if (contract.rig.rootMotion?.policy !== 'root') { const rn = rootBone.name; let drift = 0; for (const s of samples) drift = Math.max(drift, s[rn].distanceTo(samples[0][rn])); if (drift > 0.01) return { ok: false, detail: `declared in place, but the root bone ${rn} travels ${fmt(drift)} m` }; }
    const H = contract.size.height, tol = 0.03 * H + 0.01;
    for (const [foot, spans] of Object.entries(c.contacts || {})) {
      if (!k.bones[foot]) return { ok: false, detail: `contact names ${foot}, which is not a bone` };
      const ys = samples.map((s) => s[foot].y), low = Math.min(...ys);
      for (const [a, b] of spans) { const t = (a + b) / 2; k.mixer.setTime(t); root.updateMatrixWorld(true); const y = k.bones[foot].getWorldPosition(new THREE.Vector3()).y; if (y - low > tol) return { ok: false, detail: `${foot} is ${fmt(y - low)} m above its lowest point in its contact ${fmt([a, b])}` }; }
    }
    k.mixer.stopAllAction(); root.updateMatrixWorld(true);
    return { detail: `${c.duration} s, largest bone travel ${fmt(moved)} m` };
  });

  // ---- levels of detail
  if (contract.lods?.levels?.length) {
    await check('levels of detail: every level loads, with the contract\'s triangles', () => {
      const lv = contract.lods.levels, loaded = g.root.userData.kiln.lods;
      if (loaded.length !== lv.length) return { ok: false, detail: `the model has ${loaded.length} level scenes, the contract lists ${lv.length}` };
      const own = meshTris(g.root, (o) => o.userData?.kilnPiece), want0 = contract.triangles;
      if (Math.abs(own - want0) > 0) return { ok: false, detail: `level 0 draws ${own} triangles, the contract says ${want0}` };
      let prev = own;
      for (const [i, L] of lv.entries()) {
        const sc = loaded[i], t = meshTris(sc); if (sc.name !== L.scene) return { ok: false, detail: `level ${L.level} scene is ${sc.name}, expected ${L.scene}` };
        if (t !== L.triangles) return { ok: false, detail: `level ${L.level} has ${t} triangles, the contract says ${L.triangles}` };
        if (t > prev) return { ok: false, detail: `level ${L.level} (${t}) is heavier than the one before (${prev})` };
        for (const d of L.dropped || []) { let found = false; sc.traverse((o) => { if (o.isMesh && o.name === `${d}__lod${L.level}`) found = true; }); if (found) return { ok: false, detail: `${d} is listed as dropped at level ${L.level} but is in it` }; }
        prev = t;
      }
      return { detail: `${[own, ...lv.map((L) => L.triangles)].join(' > ')} triangles` };
    });
    add('levels of detail: the switch at the documented distances', true, 'the runtime offers no switch (the contract records no distances: pick them per game), so only the levels are checked', true);
  }

  // ---- breakable runtime
  if (contract.breakable) await check('breakable: setup, hit releases pieces with the contract\'s materials, repair restores', async () => {
    ({ scene, g } = await fresh()); try { g.place([0, 0, 0]); } catch { /* reported by the conventions check */ } const root = g.root;
    if (!kilnBreak.breakable(root)) return { ok: false, detail: 'the model carries no pieces scene (kiln_pieces)' };
    const have = new Set(); root.userData.kiln.pieces.traverse((o) => { if (o.userData?.kilnPiece) have.add(o.userData.kilnPiece.material); });
    const want = new Set(contract.breakable.materials); for (const m of want) if (!have.has(m)) return { ok: false, detail: `the pieces have no ${m} piece (they have: ${[...have].join(', ')})` };
    const nodes = contract.breakable.pieceList?.length || contract.breakable.pieces; let count = 0; root.userData.kiln.pieces.traverse((o) => { if (o.userData?.kilnPiece) count++; });
    if (count !== nodes) return { ok: false, detail: `${count} piece nodes, the contract lists ${nodes}` };
    kilnBreak.setup({ scene }); const b = worldBox(root), c = b.getCenter(new THREE.Vector3());
    if (kilnBreak.left(root) !== 1) return { ok: false, detail: 'not whole before the hit' };
    kilnBreak.hit(root, { point: c, direction: new THREE.Vector3(0, -1, 0), force: 50, all: true }); for (let t = 0; t < 1; t += 1 / 30) kilnBreak.update(1 / 30);
    const left = kilnBreak.left(root), flying = kilnBreak.bodies; if (!(left < 1) || flying < 1) return { ok: false, detail: `a hard hit left ${left} of it standing with ${flying} pieces loose` };
    kilnBreak.clear(); kilnBreak.repair(root); const after = kilnBreak.left(root); if (after !== 1) return { ok: false, detail: `repair left ${after}` };
    return { detail: `${count} pieces; a hit left ${fmt(left)}, ${flying} loose; repaired to 1` };
  });

  // ---- effects
  if ((contract.effects || []).length) await check('effects: every contract effect has its node and settings', () => {
    const found = []; g.root.traverse((o) => { if (o.userData?.kilnFx) found.push(o); });
    if (found.length !== contract.effects.length) return { ok: false, detail: `${found.length} effect nodes, the contract lists ${contract.effects.length}` };
    for (const [i, e] of contract.effects.entries()) { const n = found[i]; if (n.userData.kilnFx.type !== e.type) return { ok: false, detail: `effect ${i} is ${n.userData.kilnFx.type}, expected ${e.type}` }; g.root.updateMatrixWorld(true); if (n.getWorldPosition(new THREE.Vector3()).sub(g.root.position).distanceTo(v3(e.at)) > 2e-3) return { ok: false, detail: `effect ${i} is not at ${fmt(e.at)}` }; }
    return { detail: found.map((n) => n.userData.kilnFx.type).join(', ') };
  });
  return out;
}
