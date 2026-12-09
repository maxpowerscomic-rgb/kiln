/**
 * Kiln break runtime for Three.js games. One file, no dependencies beyond three.
 * It breaks a Kiln item that was built breakable (`export const breakable = ...` or `kiln break <item>`):
 * the pieces and the cracks between them are already in the model file.
 *
 *   import { kiln } from './kiln-runtime.js';
 *   import { kilnBreak } from './kiln-break.js';
 *   const vase = await kiln.load(new GLTFLoader(), './assets/vase.glb'); scene.add(vase);
 *
 *   kilnBreak.setup({ scene });                              // once. Pieces land on y = 0 with the built-in physics.
 *   kilnBreak.setup({ scene, rapier: RAPIER, world });       // or hand the pieces to your Rapier world: they collide with everything in it
 *
 *   kilnBreak.hit(vase, { point, direction, force: 1 });     // break it where it was hit
 *   kilnBreak.shatter(vase);                                 // all of it at once
 *   kilnBreak.update(dt);                                    // every frame (after world.step() when you use Rapier)
 *   kilnBreak.repair(vase);                                  // put it back together
 *
 * force: 0.2 a tap, 1 a thrown rock or a bullet, 5 a sledgehammer or a grenade, 50 a car, 500 a giant's foot or a bomb.
 * A light hit knocks out the pieces round it; whatever is left with nothing holding it up falls as one chunk and breaks again when it lands.
 * Every crack that opens puffs dust where it is.
 *
 * For bullets and clicks, kilnBreak.pick(vase, raycaster) gives the point on the item, broken or not. kilnBreak.left(vase) is how much still stands (1 to 0).
 * Settings (ground height, how long rubble stays, your own dust, sound hooks) are listed under `cfg` below; pass any of them to setup().
 *
 * Not loading with kiln.load? Call kilnBreak.adopt(root, gltf) once after loading.
 * Drawing the intact item yourself (instanced props)? kilnBreak.burst(gltf, matrixWorld, { point, direction, force, look }) breaks one at that place.
 */
import * as THREE from 'three';

const A = new THREE.Vector3(), B = new THREE.Vector3(), C = new THREE.Vector3(), D = new THREE.Vector3(), M = new THREE.Matrix4(), M2 = new THREE.Matrix4(), Q = new THREE.Quaternion(), COL = new THREE.Color();
const ZERO = new THREE.Matrix4().makeScale(0, 0, 0);
const rnd = (a = 1, b) => (b === undefined ? Math.random() * a : a + Math.random() * (b - a));
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const DIRS = []; for (const x of [-1, 0, 1]) for (const y of [-1, 0, 1]) for (const z of [-1, 0, 1]) if (x || y || z) DIRS.push(new THREE.Vector3(x, y, z).normalize());
const HIDDEN = new THREE.MeshBasicMaterial({ visible: false }), WAS = new WeakMap();          // an intact mesh's own material while its pieces stand in for it

const cfg = {
  scene: null,           // where flying pieces and puffs are added (default: the top of the item's own scene graph)
  ground: null,          // (x, z) => height of the ground there, for the built-in physics (default: flat at y = 0)
  gravity: 9.81,
  maxBodies: 60,         // flying or resting pieces kept at once; the oldest shrink away beyond this
  linger: 8,             // seconds a piece stays once it has come to rest (Infinity keeps the rubble)
  selfCollide: true,     // Rapier only: pieces collide with each other (false is cheaper on a phone)
  standing: true,        // Rapier only: what is left standing of a broken item is solid, so loose pieces land on it (for items that do not move)
  debrisGroup: 0x8000,   // Rapier only: the collision-group bit pieces belong to
  fx: null,              // { puff(x,y,z, vx,vy,vz, size, life, color), fleck(x,y,z, vx,vy,vz, size, life, color) } to draw the dust yourself
  decorate: null,        // (pieceMesh, intactPartMesh, loose) => void: once when a piece first appears, and again with loose = true when it comes away (add an outline, a layer, ...)
  onBreak: null,         // ({ root, point, force, pieces, cracks, material }) => void   for sound and camera shake
  onLand: null,          // ({ point, speed, mass, material }) => void
};
let driver = null, fx = null;
const templates = new WeakMap(), instances = new WeakMap(), bodies = [], broken = new Set();

// ------------------------------------------------------------------ templates: the pieces and cracks of one model file
function samplePoints(meshes) {
  const best = DIRS.map(() => -Infinity), pick = DIRS.map(() => -1), all = [];
  for (const m of meshes) {
    const p = m.geometry.attributes.position, base = all.length / 3;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i); all.push(x, y, z);
      for (let d = 0; d < DIRS.length; d++) { const s = x * DIRS[d].x + y * DIRS[d].y + z * DIRS[d].z; if (s > best[d]) { best[d] = s; pick[d] = base + i; } }
    }
  }
  const ids = [...new Set(pick)].filter((i) => i >= 0), out = new Float32Array(ids.length * 3);
  ids.forEach((id, k) => { out[k * 3] = all[id * 3]; out[k * 3 + 1] = all[id * 3 + 1]; out[k * 3 + 2] = all[id * 3 + 2]; });
  return out;
}
function parse(scenes) {
  let data = null; const nodes = [];
  for (const s of scenes) s.traverse((o) => { if (o.userData?.kilnBreak) data = o.userData.kilnBreak; if (o.userData?.kilnPiece) nodes.push(o); });
  if (!data || !nodes.length) return null;
  const pieces = [], box = new THREE.Box3();
  for (const node of nodes) {
    const d = node.userData.kilnPiece, meshes = node.isMesh ? [node] : node.children.filter((c) => c.isMesh), o = new THREE.Vector3(...d.o);
    const pts = samplePoints(meshes), com = new THREE.Vector3(...d.com).sub(o); let radius = 0;
    for (let i = 0; i < pts.length; i += 3) { radius = Math.max(radius, A.set(pts[i], pts[i + 1], pts[i + 2]).distanceTo(com)); box.expandByPoint(A.add(o)); }
    pieces[d.i] = { i: d.i, node, looks: d.looks || [d.part], parts: d.parts || d.looks || [d.part], frame: d.frame || null, o, material: d.material, mass: d.mass, com, pts, radius, ground: !!d.ground, fixed: !!d.fixed, dust: new THREE.Color(d.dust || '#d9d2c2').getHex(), fleck: new THREE.Color(d.fleck || '#d9d2c2').getHex() };
  }
  const bonds = data.bonds.map(([a, b, x, y, z, area, strength, nx, ny, nz, joint]) => ({ a, b, at: new THREE.Vector3(x, y, z).sub(pieces[a].o), area, strength, n: new THREE.Vector3(nx, ny, nz), joint: !!joint }));
  const links = pieces.map(() => []); bonds.forEach((bd, i) => { links[bd.a].push(i); links[bd.b].push(i); });
  return { pieces, bonds, links, materials: data.materials || {}, size: box.getSize(A).length() || 1, anchored: pieces.some((p) => p.ground || p.fixed) };
}
/**
 * Tell the runtime where a model's pieces are. Not needed after kiln.load. source: the loaded gltf (from your own GLTFLoader),
 * or a root that already has its pieces. Returns null if the model was not built breakable.
 */
function adopt(root, source) {
  let t = templates.get(root); if (t) return t;
  if (source && templates.has(source)) t = templates.get(source);
  else {
    const scenes = new Set();
    for (const o of [source, root]) {
      if (!o) continue;
      for (const s of o.scenes || []) scenes.add(s);
      if (o.isObject3D) scenes.add(o); if (o.scene?.isObject3D) scenes.add(o.scene);
      const kept = (o.userData || o.scene?.userData)?.kiln?.pieces; if (kept) scenes.add(kept);
    }
    t = parse([...scenes]);
    if (t && source && typeof source === 'object') templates.set(source, t);
  }
  if (t) templates.set(root, t);
  return t || null;
}

// ------------------------------------------------------------------ one breakable item in the scene
function instanceOf(root) {
  let inst = instances.get(root); if (inst) return inst;
  const t = adopt(root); if (!t) return null;
  let base = null; root.traverse((o) => { if (!base && o.userData?.kilnBreak) base = o; });
  inst = { root, t, base: base || root, look: root, state: new Uint8Array(t.pieces.length), alive: new Uint8Array(t.bonds.length).fill(1), wear: new Float32Array(t.bonds.length), mesh: [], hidden: [], frames: new Map(), looks: new Map(), cracked: new Set(), held: [], opened: false };
  instances.set(root, inst); return inst;        // state: 0 intact, 1 standing as a piece, 2 flying or resting as rubble, 3 gone
}
const frameOf = (inst, p) => { if (!p.frame) return inst.base; let f = inst.frames.get(p.frame); if (f === undefined) inst.frames.set(p.frame, (f = inst.root.getObjectByName(p.frame) || null)); return f; };
const lookOf = (inst, name) => { let m = inst.looks.get(name); if (m === undefined) inst.looks.set(name, (m = inst.look?.getObjectByName(name) || null)); return m && m.isMesh ? m : null; };
/** Where piece i is now: the matrix that takes its own coordinates to the world. */
function worldOf(inst, i, out) {
  const p = inst.t.pieces[i];
  if (inst.state[i] >= 1 && inst.mesh[i]?.parent) { inst.mesh[i].updateWorldMatrix(true, false); return out.copy(inst.mesh[i].matrixWorld); }
  const f = frameOf(inst, p); (f || inst.base).updateWorldMatrix(true, false);
  out.copy((f || inst.base).matrixWorld);
  if (!f && p.frame) out.multiply(M2.makeTranslation(p.o.x, p.o.y, p.o.z));       // its moving part is missing: use the rest pose
  return out;
}
function meshFor(inst, i) {
  if (inst.mesh[i]) return inst.mesh[i];
  const p = inst.t.pieces[i], node = p.node.clone(true);                          // geometry and materials are shared, never copied
  node.position.set(0, 0, 0); node.quaternion.identity(); node.scale.set(1, 1, 1); node.visible = true; node.userData = { kilnPieceOf: i };
  const ms = node.isMesh ? [node] : node.children.filter((c) => c.isMesh);
  ms.forEach((m, k) => {
    const src = lookOf(inst, p.looks[k] || p.looks[0]), was = src && WAS.get(src);
    if (src) { m.material = was || src.material; m.castShadow = src.castShadow; m.receiveShadow = src.receiveShadow; } else m.castShadow = m.receiveShadow = true;
    m.userData = { kilnPieceOf: i }; cfg.decorate?.(m, src, false);
  });
  return (inst.mesh[i] = node);
}
/** First break: the intact meshes stop drawing and every piece takes its place. */
function open(inst) {
  if (inst.opened) return; inst.opened = true; broken.add(inst);
  for (let i = 0; i < inst.t.pieces.length; i++) {
    const p = inst.t.pieces[i], f = frameOf(inst, p), m = meshFor(inst, i);
    if (!f && p.frame) m.position.copy(p.o);
    (f || inst.base).add(m); inst.state[i] = 1;
  }
  if (cfg.standing && driver?.hold) for (let i = 0; i < inst.t.pieces.length; i++) {
    const p = inst.t.pieces[i], w = worldOf(inst, i, new THREE.Matrix4()), c = A.copy(p.com).applyMatrix4(w).clone(), hull = new Float32Array(p.pts.length);
    for (let j = 0; j < p.pts.length; j += 3) { B.set(p.pts[j], p.pts[j + 1], p.pts[j + 2]).applyMatrix4(w).sub(c).multiplyScalar(0.96).add(c); hull[j] = B.x; hull[j + 1] = B.y; hull[j + 2] = B.z; }
    inst.held[i] = driver.hold(hull, inst.t.materials[p.material]?.grip ?? 0.6);
  }
  const names = new Set(inst.t.pieces.flatMap((p) => p.parts));
  for (const n of names) {
    const m = inst.root.getObjectByName(n); if (!m || !m.isMesh || m.userData.kilnPieceOf !== undefined) continue;
    WAS.set(m, m.material); m.userData.kilnHidden = true; m.material = HIDDEN; inst.hidden.push(m);
    for (const c of m.children) if (c.userData?.kilnOutline && c.visible) { c.visible = false; c.userData.kilnHidOutline = true; }
  }
}
const centreOf = (inst) => new THREE.Box3().setFromObject(inst.base).getCenter(new THREE.Vector3());
const scaleOf = (inst) => { inst.base.updateWorldMatrix(true, false); return Math.cbrt(Math.abs(inst.base.matrixWorld.determinant())) || 1; };
const debrisParent = (inst) => { if (cfg.scene) return cfg.scene; let o = inst.root; while (o.parent) o = o.parent; return o; };

// ------------------------------------------------------------------ flying pieces
function release(inst, ids, vel, ang) {
  const t = inst.t, s = scaleOf(inst), Ws = ids.map((i) => worldOf(inst, i, new THREE.Matrix4()));
  for (const i of ids) if (inst.held[i]) { driver.unhold(inst.held[i]); inst.held[i] = null; }
  let mass = 0; const com = new THREE.Vector3();
  ids.forEach((i, k) => { const m = t.pieces[i].mass * s * s * s; mass += m; com.addScaledVector(A.copy(t.pieces[i].com).applyMatrix4(Ws[k]), m); });
  com.divideScalar(mass || 1);
  const holder = new THREE.Group(); holder.position.copy(com); debrisParent(inst).add(holder);
  const hulls = [], masses = [], half = new THREE.Vector3(0.01, 0.01, 0.01); let radius = 0;
  ids.forEach((i, k) => {
    const p = t.pieces[i], m = meshFor(inst, i), c = A.copy(p.com).applyMatrix4(Ws[k]).clone(), hull = new Float32Array(p.pts.length);
    holder.add(m); M.makeTranslation(-com.x, -com.y, -com.z).multiply(Ws[k]).decompose(m.position, m.quaternion, m.scale);
    if (cfg.decorate && inst.state[i] !== 2) for (const part of m.isMesh ? [m] : m.children) if (part.isMesh && part.userData.kilnPieceOf !== undefined) cfg.decorate(part, null, true);
    for (let j = 0; j < p.pts.length; j += 3) {
      B.set(p.pts[j], p.pts[j + 1], p.pts[j + 2]).applyMatrix4(Ws[k]).sub(c).multiplyScalar(0.9).add(c).sub(com);     // a little smaller than the piece, so neighbours do not start jammed together
      hull[j] = B.x; hull[j + 1] = B.y; hull[j + 2] = B.z; radius = Math.max(radius, B.length()); half.x = Math.max(half.x, Math.abs(B.x)); half.y = Math.max(half.y, Math.abs(B.y)); half.z = Math.max(half.z, Math.abs(B.z));
    }
    hulls.push(hull); masses.push(p.mass * s * s * s); inst.state[i] = 2;
  });
  const mat = t.materials[t.pieces[ids[0]].material] || {};
  const handle = driver.add({ position: com, velocity: vel, angular: ang, mass, masses, hulls, half, radius, bounce: mat.bounce ?? 0.2, grip: mat.grip ?? 0.6 });
  const b = { inst, ids, holder, handle, hulls, mass, radius, v: vel.clone(), age: 0, rest: 0, fade: -1, cool: 0, material: t.pieces[ids[0]].material };
  bodies.push(b); return b;
}
function drop(b, i) {                       // remove body number i and its meshes
  driver.remove(b.handle); b.holder.parent?.remove(b.holder);
  for (const id of b.ids) { b.inst.state[id] = 3; b.inst.mesh[id] = null; }
  bodies.splice(i, 1);
  if (b.inst.auto && b.inst.state.every((v) => v === 3)) { b.inst.root.parent?.remove(b.inst.root); broken.delete(b.inst); }
}

// ------------------------------------------------------------------ breaking
const falloff = (d, r) => { const k = 1 - d / r; return k > 0 ? k * k : 0; };
/** Open the cracks among `ids` that the hit is strong enough for. Returns the cracks opened and how hard each piece was struck. */
function strike(inst, ids, point, force, R, all) {
  const t = inst.t, s = scaleOf(inst), inSet = new Set(ids), W = new Map(), near = new Map(), opened = [];
  for (const i of ids) {
    const p = t.pieces[i], w = worldOf(inst, i, new THREE.Matrix4()); W.set(i, w);
    let d = A.copy(p.com).applyMatrix4(w).distanceTo(point);
    for (let j = 0; j < p.pts.length; j += 3) d = Math.min(d, A.set(p.pts[j], p.pts[j + 1], p.pts[j + 2]).applyMatrix4(w).distanceTo(point));
    near.set(i, falloff(d, R));
  }
  t.bonds.forEach((bd, k) => {
    if (!inst.alive[k] || !inSet.has(bd.a) || !inSet.has(bd.b)) return;
    const at = bd.at.clone().applyMatrix4(W.get(bd.a));
    const stress = force * Math.max(falloff(at.distanceTo(point), R), 0.6 * Math.max(near.get(bd.a), near.get(bd.b)));
    if (all || stress + inst.wear[k] > bd.strength * s * s) { inst.alive[k] = 0; opened.push({ bd, at, a: bd.a, b: bd.b }); }
    else inst.wear[k] += stress * 0.5;            // strained but holding: it gives sooner next time
  });
  return { opened, near, W };
}
function groupsOf(inst, ids) {              // pieces still joined by unbroken cracks
  const t = inst.t, inSet = new Set(ids), seen = new Set(), out = [];
  for (const start of ids) {
    if (seen.has(start)) continue; const g = [], stack = [start]; seen.add(start);
    while (stack.length) { const i = stack.pop(); g.push(i); for (const k of t.links[i]) { if (!inst.alive[k]) continue; const bd = t.bonds[k], j = bd.a === i ? bd.b : bd.a; if (inSet.has(j) && !seen.has(j)) { seen.add(j); stack.push(j); } } }
    out.push(g);
  }
  return out;
}
function stable(inst, g, W) {               // does this standing group's weight sit over the pieces it stands on?
  const t = inst.t, foot = new THREE.Box3(), com = new THREE.Vector3(); let mass = 0;
  for (const i of g) {
    const p = t.pieces[i], w = W.get(i); com.addScaledVector(A.copy(p.com).applyMatrix4(w), p.mass); mass += p.mass;
    if (p.ground) for (let j = 0; j < p.pts.length; j += 3) foot.expandByPoint(A.set(p.pts[j], p.pts[j + 1], p.pts[j + 2]).applyMatrix4(w));
  }
  com.divideScalar(mass || 1); const pad = Math.max(foot.max.x - foot.min.x, foot.max.z - foot.min.z) * 0.08;
  return com.x > foot.min.x - pad && com.x < foot.max.x + pad && com.z > foot.min.z - pad && com.z < foot.max.z + pad;
}
function dust(inst, res, point, force, R, from) {
  const t = inst.t, size = t.size * scaleOf(inst), centre = from || centreOf(inst), baseY = inst.base.getWorldPosition(D).y;
  const list = res.opened.slice().sort((u, v) => v.bd.area - u.bd.area), floorAt = (x, z) => (cfg.ground ? cfg.ground(x, z) : baseY);
  list.forEach((o, n) => {
    const p = t.pieces[o.a], mat = t.materials[p.material] || {}, amount = mat.puff ?? 1, out = A.copy(o.at).sub(centre).setY(0); if (out.lengthSq() < 1e-6) out.set(rnd(-1, 1), 0, rnd(-1, 1)); out.normalize();
    const s = clamp(Math.sqrt(o.bd.area || 0) * scaleOf(inst) * 0.45, size * 0.018, size * 0.06) * (0.55 + 0.45 * amount);
    if (n < 16 && amount > 0.05) puff(o.at.x, o.at.y, o.at.z, out.x * size * rnd(0.15, 0.45), size * rnd(0.1, 0.35), out.z * size * rnd(0.15, 0.45), s * rnd(0.8, 1.25), rnd(0.55, 1.05), p.dust);
    if (n < 40) for (let k = 0, m = 1 + Math.round(rnd(1.4) + (mat.sparks || 0) * 3); k < m; k++) fleck(o.at.x, o.at.y, o.at.z, out.x * size * rnd(0.6, 2.2) + rnd(-0.5, 0.5) * size, size * rnd(0.8, 2.6), out.z * size * rnd(0.6, 2.2) + rnd(-0.5, 0.5) * size, size * rnd(0.008, 0.02), rnd(0.5, 1.1), mat.sparks ? 0xffe08a : p.fleck, floorAt(o.at.x, o.at.z));
  });
  if (point && res.opened.length) {
    const p = t.pieces[res.opened[0].a], s = clamp(R * 0.12, size * 0.025, size * 0.05), n = 3 + Math.min(3, Math.round(Math.pow(force, 0.4)));
    for (let k = 0; k < n; k++) { const a = rnd(6.283), sp = size * rnd(0.2, 0.7); puff(point.x + Math.cos(a) * s, point.y + rnd(-s, s), point.z + Math.sin(a) * s, Math.cos(a) * sp, size * rnd(0.15, 0.5), Math.sin(a) * sp, s * rnd(0.6, 1.15), rnd(0.6, 1.1), p.dust); }
  }
}
/** A crack that opened between two pieces that both stay put: each shifts a hair, so the crack can be seen. */
function showCracks(inst, res) {
  const t = inst.t, k = t.size * 0.0035, e = new THREE.Euler();
  for (const o of res.opened) for (const i of [o.a, o.b]) {
    const p = t.pieces[i], m = inst.mesh[i]; if (inst.state[i] !== 1 || !m || p.fixed || inst.cracked.has(i)) continue;
    inst.cracked.add(i);
    Q.setFromEuler(e.set(rnd(-0.014, 0.014), rnd(-0.014, 0.014), rnd(-0.014, 0.014)));
    m.position.add(A.copy(p.com).sub(B.copy(p.com).applyQuaternion(Q))).add(C.set(rnd(-1, 1), p.ground ? 0 : rnd(-0.4, 0.4), rnd(-1, 1)).multiplyScalar(k)); m.quaternion.premultiply(Q);
  }
}
/** Work out what the opened cracks set free, and throw it. `standing`: these pieces are still part of the item (not a flying chunk). */
function loosen(inst, ids, res, point, direction, force, standing, carry, soft = 1) {
  const t = inst.t, s = scaleOf(inst), touched = new Set(); let freed = 0;
  for (const o of res.opened) { touched.add(o.a); touched.add(o.b); }
  for (const i of ids) if (res.near.get(i) * force >= 0.25) touched.add(i);
  const groups = groupsOf(inst, ids);
  let keep = null;
  if (standing && !t.anchored) { let best = -1; for (const g of groups) { const m = g.reduce((u, i) => u + t.pieces[i].mass, 0); if (m > best) { best = m; keep = g; } } }
  for (const g of groups) {
    if (standing) {
      if (g.some((i) => t.pieces[i].fixed) || g === keep) continue;
      const grounded = g.some((i) => t.pieces[i].ground);
      if (t.anchored && grounded && g.length > 1 && stable(inst, g, res.W)) continue;
      if (t.anchored && grounded && g.length === 1 && !touched.has(g[0])) continue;
      if (!g.some((i) => touched.has(i))) continue;                   // the hit did not reach this group: leave it be
    }
    // how hard this group was struck, and which way it goes
    let f = 0, mass = 0; const com = new THREE.Vector3();
    for (const i of g) { f = Math.max(f, res.near.get(i)); const m = t.pieces[i].mass * s * s * s; mass += m; com.addScaledVector(A.copy(t.pieces[i].com).applyMatrix4(res.W.get(i)), m); }
    com.divideScalar(mass || 1);
    const vel = carry ? carry.clone() : new THREE.Vector3(), ang = new THREE.Vector3(rnd(-1, 1), rnd(-1, 1), rnd(-1, 1));
    if (point) {
      const radial = A.copy(com).sub(point); if (radial.lengthSq() < 1e-8) radial.set(rnd(-1, 1), 0.5, rnd(-1, 1)); radial.normalize();
      const dir = direction ? B.copy(direction).normalize().multiplyScalar(0.55).addScaledVector(radial, 0.6) : B.copy(radial); dir.y += direction ? 0.25 : 0.35; dir.normalize();
      const vmax = (2.2 + 2.2 * Math.log10(1 + force)) * (0.3 + 0.7 * f), dv = Math.min((force * 1.6 * Math.max(f, 0.04)) / (mass || 1), vmax) * rnd(0.8, 1.15);
      vel.addScaledVector(dir, dv * soft);
      if (g.some((i) => touched.has(i))) vel.addScaledVector(radial, 0.35 + 0.4 * f);           // cracks open visibly even on a gentle hit
      ang.normalize().multiplyScalar(Math.min(10, 1.5 + dv * 1.5 / Math.max(0.2, t.pieces[g[0]].radius * s * 3)));
    } else ang.multiplyScalar(0.6);
    release(inst, g, vel, ang); freed += g.length;
  }
  return freed;
}
function hit(root, { point = null, direction = null, force = 1, radius = null, all = false } = {}) {
  const inst = instanceOf(root); if (!inst) return null; ensure();
  const ids = []; for (let i = 0; i < inst.t.pieces.length; i++) if (inst.state[i] < 2) ids.push(i);
  if (!ids.length) return { pieces: 0, cracks: 0, left: 0 };
  const s = scaleOf(inst), p = point ? point.clone() : centreOf(inst);
  const R = radius ?? Math.max(0.25 * Math.pow(Math.max(force, 0.01), 0.4), inst.t.size * s * 0.06);
  const res = strike(inst, ids, p, force, all ? 1e9 : R, all), t = inst.t;
  const loose = (i) => !t.pieces[i].fixed && !t.links[i].some((k) => inst.alive[k]) && res.near.get(i) * force >= 0.25;
  const left = () => inst.state.reduce((n, v) => n + (v < 2 ? 1 : 0), 0) / inst.state.length;
  if (!res.opened.length && !ids.some(loose)) return { pieces: 0, cracks: 0, left: left() };       // too gentle: nothing gives
  open(inst);
  dust(inst, res, point ? p : null, force, R, null);
  const freed = loosen(inst, ids, res, p, direction, force, true, null, all ? 0.5 : 1);        // breaking all of it at once: the pieces drop and spread, they are not blown away
  showCracks(inst, res);
  cfg.onBreak?.({ root, point: p, force, pieces: freed, cracks: res.opened.length, material: t.pieces[res.opened[0]?.a ?? ids[0]].material, left: left() });
  return { pieces: freed, cracks: res.opened.length, left: left() };
}
const shatter = (root, o = {}) => hit(root, { force: 1.5, ...o, all: true });
/** Put the intact meshes back (nothing has come off yet, or everything is being repaired). */
function close(inst) {
  for (const m of inst.hidden) { m.material = WAS.get(m); WAS.delete(m); delete m.userData.kilnHidden; for (const c of m.children) if (c.userData?.kilnHidOutline) { c.visible = true; delete c.userData.kilnHidOutline; } }
  inst.hidden.length = 0;
  for (const h of inst.held) if (h) driver?.unhold?.(h);
  inst.held.length = 0;
  for (let i = 0; i < inst.mesh.length; i++) { const m = inst.mesh[i]; if (m && inst.state[i] < 2) { m.parent?.remove(m); inst.mesh[i] = null; } }
  inst.state.fill(0); inst.alive.fill(1); inst.wear.fill(0); inst.cracked.clear(); inst.opened = false; broken.delete(inst);
}
function repair(root) {
  const inst = instances.get(root); if (!inst) return false;
  for (let i = bodies.length - 1; i >= 0; i--) if (bodies[i].inst === inst) drop(bodies[i], i);
  close(inst); inst.mesh.length = 0; return true;
}
/**
 * Break a copy of the item at a place of your choosing, for games that draw the intact item themselves (instanced props).
 * source: the loaded gltf (or anything adopt() accepts). matrix: the item's world matrix. look: an object to take materials from, by part name.
 * Returns a root you can pass to hit(), shatter() and repair().
 */
function burst(source, matrix, { parent = null, look = null, shatter: allOfIt = true, ...o } = {}) {
  const t = adopt(source, source); if (!t) return null;
  const home = parent || cfg.scene; if (!home) throw new Error('kilnBreak.burst needs a parent, or kilnBreak.setup({ scene }) first');
  const root = new THREE.Group(); root.name = 'kiln_burst'; templates.set(root, t);
  matrix.decompose(root.position, root.quaternion, root.scale);
  for (const name of new Set(t.pieces.map((p) => p.frame).filter(Boolean))) { const f = new THREE.Group(); f.name = name; f.position.copy(t.pieces.find((p) => p.frame === name).o); root.add(f); }
  home.add(root);
  const inst = instanceOf(root); inst.look = look || source.scene || (source.isObject3D ? source : null); inst.auto = true;
  hit(root, { ...o, all: allOfIt });
  return root;
}

// ------------------------------------------------------------------ every frame
function landed(b, speed) {
  const inst = b.inst, t = inst.t; b.holder.updateWorldMatrix(true, false);
  const low = new THREE.Vector3(0, Infinity, 0);
  for (const h of b.hulls) for (let j = 0; j < h.length; j += 3) { A.set(h[j], h[j + 1], h[j + 2]).applyMatrix4(b.holder.matrixWorld); if (A.y < low.y) low.copy(A); }
  const p = t.pieces[b.ids[0]], s = clamp(Math.cbrt(b.mass / 800) * 0.5, b.radius * 0.25, b.radius * 0.9) * clamp(speed / 5, 0.5, 1.4);
  if ((t.materials[p.material]?.puff ?? 1) > 0.05 && speed > 1.6) for (let k = 0, n = b.ids.length > 1 ? 3 : 1; k < n; k++) { const a = rnd(6.283); puff(low.x, low.y + s * 0.3, low.z, Math.cos(a) * s * 2, s * rnd(0.5, 1.2), Math.sin(a) * s * 2, s * rnd(0.7, 1.1), rnd(0.5, 0.9), p.dust); }
  cfg.onLand?.({ point: low, speed, mass: b.mass, material: b.material });
  if (b.ids.length < 2 || speed < 1.2) return false;
  // a chunk of several pieces breaks again where it lands
  const force = speed * b.mass * 0.12, R = Math.max(b.radius * 0.9, 0.05), res = strike(inst, b.ids, low, force, R, false);
  if (!res.opened.length) return false;
  dust(inst, res, null, force, R, b.holder.position.clone());
  const groups = groupsOf(inst, b.ids); if (groups.length < 2) return false;
  const carry = b.v.clone().multiplyScalar(0.6); carry.y = Math.abs(carry.y) * 0.3;
  driver.remove(b.handle);
  for (const g of groups) { const c = new THREE.Vector3(); for (const i of g) c.add(A.copy(t.pieces[i].com).applyMatrix4(res.W.get(i))); c.divideScalar(g.length).sub(low).setY(0); if (c.lengthSq() > 1e-8) c.normalize(); release(inst, g, carry.clone().addScaledVector(c, rnd(0.4, 1.3)), new THREE.Vector3(rnd(-3, 3), rnd(-3, 3), rnd(-3, 3))); }
  b.holder.parent?.remove(b.holder);
  return true;
}
function update(dt) {
  dt = Math.min(dt, 0.05); fx?.update(dt);
  if (!driver) return;
  driver.step?.(dt);
  const vel = new THREE.Vector3();
  for (let i = bodies.length - 1; i >= 0; i--) {
    const b = bodies[i]; b.age += dt; b.cool -= dt;
    const asleep = driver.read(b.handle, b.holder.position, b.holder.quaternion, vel);
    // landing shows up as a sudden change of speed that gravity does not explain
    const jolt = Math.hypot(vel.x - b.v.x, vel.y - (b.v.y - cfg.gravity * dt), vel.z - b.v.z);
    b.v.copy(vel);
    if (jolt > 1.0 && b.age > 0.06 && b.cool <= 0 && b.fade < 0) { b.cool = 0.25; if (landed(b, jolt)) { bodies.splice(bodies.indexOf(b), 1); continue; } }
    b.rest = asleep ? b.rest + dt : 0;
    if (b.fade < 0 && (b.rest > cfg.linger || b.holder.position.y < -200)) b.fade = 0;
    if (b.fade >= 0) { b.fade += dt / 0.4; if (b.fade >= 1) { drop(b, i); continue; } b.holder.scale.setScalar(1 - b.fade * b.fade); }
  }
  for (let i = 0, over = bodies.reduce((n, b) => n + (b.fade < 0 ? 1 : 0), 0) - cfg.maxBodies; over > 0 && i < bodies.length; i++) if (bodies[i].fade < 0) { bodies[i].fade = 0; over--; }
}

// ------------------------------------------------------------------ physics: the built-in one, and Rapier
function ensure() { if (!driver) driver = liteDriver(); }
/** Light rigid bodies with no engine: pieces tumble, bounce and slide to rest on the ground. They pass through each other and through walls. */
function liteDriver() {
  const list = new Set(), n = new THREE.Vector3(0, 1, 0), r = new THREE.Vector3(), vp = new THREE.Vector3(), t = new THREE.Vector3(), x = new THREE.Vector3(), y = new THREE.Vector3(), qi = new THREE.Quaternion(), dq = new THREE.Quaternion();
  const invI = (h, v, out) => out.copy(v).applyQuaternion(qi.copy(h.q).invert()).multiply(h.ii).applyQuaternion(h.q);          // world-space inverse inertia times v
  return {
    kind: 'built-in',
    add(d) {
      let len = 0; for (const h of d.hulls) len += h.length; const pts = new Float32Array(len); let o = 0; for (const h of d.hulls) { pts.set(h, o); o += h.length; }
      const big = Math.max(d.half.x, d.half.y, d.half.z) * 0.25, hx = Math.max(d.half.x, big), hy = Math.max(d.half.y, big), hz = Math.max(d.half.z, big), m = d.mass;
      const h = { p: d.position.clone(), q: new THREE.Quaternion(), v: d.velocity.clone(), w: d.angular.clone(), im: 1 / m, ii: new THREE.Vector3(3 / (m * (hy * hy + hz * hz)), 3 / (m * (hx * hx + hz * hz)), 3 / (m * (hx * hx + hy * hy))), pts, e: d.bounce, mu: d.grip, rest: 0, asleep: false };
      list.add(h); return h;
    },
    remove(h) { list.delete(h); },
    read(h, pos, quat, vel) { pos.copy(h.p); quat.copy(h.q); vel.copy(h.v); return h.asleep; },
    step(dt) {
      const sub = Math.max(1, Math.ceil(dt / 0.011)), k = dt / sub, ground = cfg.ground || (() => 0);
      for (const h of list) {
        if (h.asleep) continue;
        for (let s = 0; s < sub; s++) {
          h.v.y -= cfg.gravity * k; h.v.multiplyScalar(1 - 0.05 * k); h.w.multiplyScalar(1 - 0.25 * k);
          h.p.addScaledVector(h.v, k);
          const wl = h.w.length(); if (wl > 1e-5) { dq.setFromAxisAngle(x.copy(h.w).divideScalar(wl), wl * k); h.q.premultiply(dq).normalize(); }
          let deep = 0, touching = false;
          for (let pass = 0; pass < 2; pass++) for (let j = 0; j < h.pts.length; j += 3) {
            r.set(h.pts[j], h.pts[j + 1], h.pts[j + 2]).applyQuaternion(h.q);
            const pen = ground(h.p.x + r.x, h.p.z + r.z) - (h.p.y + r.y); if (pen <= 0) continue;
            touching = true; deep = Math.max(deep, pen);
            vp.copy(h.w).cross(r).add(h.v); const vn = vp.y; if (vn >= 0) continue;
            const jn = (-(1 + (vn < -1.2 ? h.e : 0)) * vn) / (h.im + invI(h, x.copy(r).cross(n), y).cross(r).dot(n));
            h.v.y += jn * h.im; h.w.add(invI(h, x.copy(r).cross(n).multiplyScalar(jn), y));
            vp.copy(h.w).cross(r).add(h.v); t.copy(vp).setY(0); const vt = t.length(); if (vt < 1e-4) continue; t.divideScalar(vt);
            const jt = Math.min(h.mu * jn, vt / (h.im + invI(h, x.copy(r).cross(t), y).cross(r).dot(t)));
            h.v.addScaledVector(t, -jt * h.im); h.w.sub(invI(h, x.copy(r).cross(t).multiplyScalar(jt), y));
          }
          if (touching) { h.p.y += deep * 0.7; h.w.multiplyScalar(1 - 3 * k); h.v.x *= 1 - 1.2 * k; h.v.z *= 1 - 1.2 * k; }
          if (touching && h.v.lengthSq() < 0.05 && h.w.lengthSq() < 0.6) { h.rest += k; if (h.rest > 0.4) { h.asleep = true; h.v.set(0, 0, 0); h.w.set(0, 0, 0); break; } } else h.rest = 0;
        }
      }
    },
  };
}
/** Pieces as bodies in your Rapier world: convex shapes that collide with the world and, after a moment, with each other. */
function rapierDriver(R, world) {
  const fresh = new Set(), bit = () => cfg.debrisGroup & 0xffff;
  const groups = (withEachOther) => ((bit() << 16) | (withEachOther ? 0xffff : 0xffff & ~bit())) >>> 0;
  return {
    kind: 'rapier',
    add(d) {
      const rb = world.createRigidBody(R.RigidBodyDesc.dynamic().setTranslation(d.position.x, d.position.y, d.position.z).setLinvel(d.velocity.x, d.velocity.y, d.velocity.z).setAngvel({ x: d.angular.x, y: d.angular.y, z: d.angular.z }).setLinearDamping(0.05).setAngularDamping(0.4).setCanSleep(true));
      d.hulls.forEach((hull, i) => {
        const desc = (hull.length >= 12 && R.ColliderDesc.convexHull(hull)) || R.ColliderDesc.cuboid(d.half.x, d.half.y, d.half.z);
        world.createCollider(desc.setMass(Math.max(d.masses[i], 1e-4)).setFriction(d.grip).setRestitution(d.bounce).setCollisionGroups(groups(false)), rb);
      });
      const h = { rb, t: 0 }; fresh.add(h); return h;
    },
    remove(h) { fresh.delete(h); try { world.removeRigidBody(h.rb); } catch { /* the world is already gone */ } },
    read(h, pos, quat, vel) { const p = h.rb.translation(), q = h.rb.rotation(), v = h.rb.linvel(); pos.set(p.x, p.y, p.z); quat.set(q.x, q.y, q.z, q.w); vel.set(v.x, v.y, v.z); return h.rb.isSleeping(); },
    hold(hull, grip) { const d = hull.length >= 12 && R.ColliderDesc.convexHull(hull); return d ? world.createCollider(d.setFriction(grip).setCollisionGroups(groups(true))) : null; },      // a solid, unmoving shape
    unhold(c) { try { world.removeCollider(c, true); } catch { /* the world is already gone */ } },
    step(dt) {      // pieces start pressed against their neighbours: let them part before they can collide with each other
      for (const h of fresh) { h.t += dt; if (h.t < 0.3) continue; fresh.delete(h); if (cfg.selfCollide) for (let i = 0; i < h.rb.numColliders(); i++) h.rb.collider(i).setCollisionGroups(groups(true)); }
    },
  };
}

// ------------------------------------------------------------------ dust puffs and flecks
function makeFx() {
  const PN = 96, FN = 160;
  const ball = new THREE.IcosahedronGeometry(1, 1), bp = ball.attributes.position, shade = new Float32Array(bp.count * 3);
  for (let i = 0; i < bp.count; i++) { const k = 0.8 + 0.2 * clamp((bp.getY(i) + 0.7) / 1.2, 0, 1); shade.set([k, k, k * (1 + (1 - k) * 0.12)], i * 3); }
  ball.setAttribute('color', new THREE.BufferAttribute(shade, 3));
  const mk = (geo, mat, count) => { const m = new THREE.InstancedMesh(geo, mat, count); m.instanceMatrix.setUsage(THREE.DynamicDrawUsage); m.frustumCulled = false; m.castShadow = m.receiveShadow = false; m.raycast = () => {}; for (let i = 0; i < count; i++) { m.setMatrixAt(i, ZERO); m.setColorAt(i, COL.set(0xffffff)); } m.userData.kilnFxLayer = true; return m; };
  const puffs = mk(ball, new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false }), PN), flecks = mk(new THREE.TetrahedronGeometry(1, 0), new THREE.MeshBasicMaterial({ toneMapped: false }), FN);
  const pool = (count) => ({ n: count, head: 0, d: new Float32Array(count * 11) });      // x y z vx vy vz t life size spin floor
  const P = pool(PN), F = pool(FN);
  const put = (pl, mesh, x, y, z, vx, vy, vz, size, life, color, floor = -Infinity) => { const i = pl.head; pl.head = (i + 1) % pl.n; pl.d.set([x, y, z, vx, vy, vz, 0, life, size, rnd(6.283), floor], i * 11); mesh.setColorAt(i, COL.set(color)); mesh.instanceColor.needsUpdate = true; };
  const E = new THREE.Euler();
  return {
    attach(scene) { if (puffs.parent !== scene) scene.add(puffs, flecks); },
    puff: (...a) => put(P, puffs, ...a), fleck: (...a) => put(F, flecks, ...a),
    update(dt) {
      let any = false;
      for (let i = 0; i < PN; i++) {
        const o = i * 11, d = P.d; if (d[o + 7] <= 0) continue; any = true;
        const t = (d[o + 6] += dt) / d[o + 7]; if (t >= 1) { d[o + 7] = 0; puffs.setMatrixAt(i, ZERO); continue; }
        const drag = Math.exp(-2.4 * dt); d[o + 3] *= drag; d[o + 5] *= drag; d[o + 4] = d[o + 4] * drag + d[o + 8] * 0.9 * dt;
        d[o] += d[o + 3] * dt; d[o + 1] += d[o + 4] * dt; d[o + 2] += d[o + 5] * dt;
        const pop = Math.min(t / 0.14, 1), s = d[o + 8] * (1 - (1 - pop) * (1 - pop)) * (1 + 0.6 * t) * (1 - clamp((t - 0.45) / 0.55, 0, 1) ** 2);
        puffs.setMatrixAt(i, M.compose(A.set(d[o], d[o + 1], d[o + 2]), Q.setFromEuler(E.set(0, d[o + 9] + t, 0)), B.set(s, s * 0.88, s)));
      }
      if (any) puffs.instanceMatrix.needsUpdate = true; any = false;
      for (let i = 0; i < FN; i++) {
        const o = i * 11, d = F.d; if (d[o + 7] <= 0) continue; any = true;
        const t = (d[o + 6] += dt) / d[o + 7]; if (t >= 1) { d[o + 7] = 0; flecks.setMatrixAt(i, ZERO); continue; }
        d[o + 4] -= cfg.gravity * dt; d[o] += d[o + 3] * dt; d[o + 1] += d[o + 4] * dt; d[o + 2] += d[o + 5] * dt;
        if (d[o + 1] < d[o + 10]) { d[o + 1] = d[o + 10]; d[o + 4] *= -0.3; d[o + 3] *= 0.5; d[o + 5] *= 0.5; }
        const s = d[o + 8] * (1 - clamp((t - 0.7) / 0.3, 0, 1));
        flecks.setMatrixAt(i, M.compose(A.set(d[o], d[o + 1], d[o + 2]), Q.setFromEuler(E.set(d[o + 9] + t * 9, d[o + 9] * 2 + t * 7, 0)), B.set(s, s * 0.45, s * 1.6)));
      }
      if (any) flecks.instanceMatrix.needsUpdate = true;
    },
    dispose() { puffs.parent?.remove(puffs, flecks); puffs.geometry.dispose(); puffs.material.dispose(); flecks.geometry.dispose(); flecks.material.dispose(); },
  };
}
function own() {            // the built-in dust, added to the scene the first time it is needed
  if (!fx) fx = makeFx();
  const first = broken.values().next().value, home = cfg.scene || (first && debrisParent(first));
  if (home) fx.attach(home);
  return fx;
}
function puff(...a) { if (cfg.fx?.puff) cfg.fx.puff(...a); else own().puff(...a); }
function fleck(...a) { if (cfg.fx?.fleck) cfg.fx.fleck(...a); else own().fleck(...a); }

// ------------------------------------------------------------------ the API
/** Settings (all optional, call any time). Pass { rapier: RAPIER, world } to put the pieces in your Rapier world. */
function setup({ rapier, world, physics, ...rest } = {}) {
  Object.assign(cfg, rest);
  const swap = (next) => { clear(); for (const inst of broken) { for (const h of inst.held) if (h) driver?.unhold?.(h); inst.held.length = 0; } driver = next; };
  if (rapier && world) swap(rapierDriver(rapier, world)); else if (physics === 'built-in') swap(liteDriver());
  return kilnBreak;
}
/** Remove every flying and resting piece (the items they came from stay broken; use repair() to mend one). */
function clear() { for (let i = bodies.length - 1; i >= 0; i--) drop(bodies[i], i); }
/** The piece of a broken or intact item under a ray: { point, object } or null. For bullets and clicks. */
function pick(root, raycaster) {
  const list = []; root.traverse((o) => { if (!o.isMesh || o.userData.kilnHidden || o.userData.kilnOutline || o.userData.kilnFxLayer) return; for (let p = o; p; p = p.parent) { if (!p.visible) return; if (p === root) break; } list.push(o); });
  const h = raycaster.intersectObjects(list, false)[0]; return h ? { point: h.point, object: h.object } : null;
}
export const kilnBreak = {
  setup, adopt, hit, shatter, repair, burst, update, clear, pick,
  /** True if this loaded model carries pieces. */
  breakable: (root) => !!adopt(root),
  /** How much of the item still stands: 1 untouched, 0 all gone. */
  left: (root) => { const i = instances.get(root); return i ? i.state.reduce((n, v) => n + (v < 2 ? 1 : 0), 0) / i.state.length : 1; },
  /** Flying and resting pieces right now. */
  get bodies() { return bodies.length; },
  /** 'rapier' or 'built-in'. */
  get physics() { return driver?.kind || 'built-in'; },
};
export default kilnBreak;
