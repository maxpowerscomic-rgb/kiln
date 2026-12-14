/**
 * Kiln runtime for Three.js games. One small file, no dependencies beyond three.
 *
 *   import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
 *   import { kiln } from './kiln-runtime.js';
 *   const car = await kiln.load(new GLTFLoader(), './assets/sedan.glb');
 *   scene.add(car);
 *   kiln.move(car, 'door_front_left', 1);          // 0 = closed, 1 = fully open
 *   kiln.animate(car, 'door_front_left', 1, 0.6);  // ease there over 0.6 s (call kiln.update(dt) each frame)
 *   kiln.spin(car, 'wheel_front_left', 6);         // radians per second, until you pass 0
 *   kiln.anchor(car, 'driver_seat').add(driver);   // attach something at a named point
 *   kiln.part(car, 'hood').visible = false;        // any part by name
 *   kiln.state(car, 'braking');                    // a named preset: lights, moving parts, spin (kiln.states(car) lists them)
 *   kiln.bone(buddy, 'head').rotation.z = 0.2;     // skinned models (<name>.rig.glb): turn a bone, its parts follow
 *   kiln.play(buddy, 'wave');                      // a keyframe clip of a skinned model, cross-faded from the last one (kiln.update(dt))
 *
 * Every Kiln model is in metres, +Y up, facing +Z, and stands on y = 0 at its origin.
 */
import * as THREE from 'three';

const Q = new THREE.Quaternion(), V = new THREE.Vector3();
const tweens = new Set(), spins = new Map(), mixers = new Set();

/**
 * Parts of one finish share one material, so glow set on it reaches all of them. When some state gives parts of one
 * material different glow, each of those parts that a state's glow names gets its own clone of the material (textures
 * stay shared), once. Materials no state splits are left shared: same draw calls, same behaviour as before.
 * Returns the names of the parts that got their own material.
 */
function splitGlow(k) {
  const byMat = new Map();
  const glows = (m) => m?.emissive && (m.emissive.getHex() !== 0 || m.emissiveMap);   // a material that really glows
  for (const [n, o] of Object.entries(k.parts)) if (glows(o.material)) (byMat.get(o.material) || byMat.set(o.material, []).get(o.material)).push(n);
  const split = [];
  for (const [m, names] of byMat) {
    if (names.length < 2) continue;
    const differs = Object.values(k.states).some((st) => st?.glow && new Set(names.map((n) => st.glow[n] ?? 1)).size > 1);
    if (!differs) continue;
    const named = new Set(Object.values(k.states).flatMap((st) => Object.keys(st?.glow || {})));
    for (const n of names) if (named.has(n)) { m.userData.glow0 ??= m.emissiveIntensity ?? 1; k.parts[n].material = m.clone(); split.push(n); }
  }
  return split;
}

/**
 * A part of a merged mesh (meta.merge: 'material'), asked for by name: it becomes a child mesh of its own that shares
 * the merged mesh's buffers and draws only its index range, and the merged mesh stops drawing that range (geometry
 * groups). So hiding, moving or recolouring it touches that part alone; parts never asked for stay in one draw call.
 */
function splitMerged(k, name) {
  const at = k?.merged?.[name]; if (!at) return null;
  const { mesh, i } = at, info = mesh.userData.kilnMerged, src = mesh.geometry, [start, count] = info.ranges[i];
  const g = new THREE.BufferGeometry(); for (const [a, attr] of Object.entries(src.attributes)) g.setAttribute(a, attr);
  g.setIndex(src.index); g.setDrawRange(start, count);
  const pos = src.attributes.position, idx = src.index, box = new THREE.Box3();
  for (let j = start; j < start + count; j++) box.expandByPoint(V.fromBufferAttribute(pos, idx.getX(j)));
  g.boundingBox = box; g.boundingSphere = box.getBoundingSphere(new THREE.Sphere());
  const mat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material, o = new THREE.Mesh(g, mat);
  o.name = name; o.userData.kilnPart = name; o.castShadow = mesh.castShadow; o.receiveShadow = mesh.receiveShadow;
  mesh.add(o); k.parts[name] = o; delete k.merged[name];
  // the merged mesh draws what is left: one group per run of parts not split out (a material array makes three.js use groups)
  (mesh.userData.kilnSplit ??= new Set()).add(i);
  src.clearGroups(); let run = null;
  info.ranges.forEach(([s0, c0], j) => { if (mesh.userData.kilnSplit.has(j)) { run = null; return; } if (run && run.start + run.count === s0) run.count += c0; else { run = { start: s0, count: c0 }; src.addGroup(s0, c0, 0); } src.groups.at(-1).count = run.count; });
  if (!Array.isArray(mesh.material)) mesh.material = [mesh.material];
  return o;
}

export const kiln = {
  /** Load a Kiln GLB. Returns its root object; parts, joints and anchors are found by name. */
  async load(loader, url) {
    const gltf = await loader.loadAsync(url), root = gltf.scene;
    root.userData.kiln = { joints: {}, anchors: {}, parts: {}, bones: {}, states: {}, state: null };
    root.animations = gltf.animations || [];          // THREE.AnimationClip.findByName(root.animations, 'idle')
    // A breakable item carries its pieces in a second scene; kiln-break.js breaks it (kilnBreak.hit(root, { point, force })).
    const pieces = (gltf.scenes || []).find((s) => { let has = false; if (s !== root) s.traverse((o) => { if (o.userData?.kilnPiece) has = true; }); return has; });
    if (pieces) root.userData.kiln.pieces = pieces;
    // Lighter levels of detail (meta.lods): scene "kiln_lod<N>" per level; lods[N-1] is level N. Its nodes are named "<part>__lod<N>".
    root.userData.kiln.lods = (gltf.scenes || []).filter((s) => /^kiln_lod\d+$/.test(s.name)).sort((a, b) => +a.name.slice(8) - +b.name.slice(8));
    root.traverse((o) => {
      const k = root.userData.kiln;
      if (o.userData?.kilnRelations) k.relations = o.userData.kilnRelations;
      if (o.userData?.kilnStates) k.states = o.userData.kilnStates;
      // In a skinned model (<name>.rig.glb) joints sit on bones; a joint answers to its bone's name and to the part it came from.
      if (o.userData?.kilnJoint) { const j = { node: o, ...o.userData.kilnJoint, t: 0 }; k.joints[o.name] = j; if (o.userData.kilnJoint.part) k.joints[o.userData.kilnJoint.part] ??= j; }
      if (o.isBone) k.bones[o.name] = o;
      if (o.userData?.kilnAnchor) k.anchors[o.userData.kilnAnchor] = o;
      if (o.isMesh) { k.parts[o.userData?.kilnPart || o.name] = o; o.castShadow = o.receiveShadow = true; }
      // meta.merge: 'material' (docs/quality.md): one mesh holds several static parts; extras.kilnMerged says which and where
      if (o.isMesh && o.userData?.kilnMerged) (k.merged ??= {}), o.userData.kilnMerged.parts.forEach((n, i) => { k.merged[n] = { mesh: o, i }; });
    });
    return root;
  },
  /** A part by name. A part merged with others (meta.merge) is split out on first request: see splitMerged. */
  part: (root, name) => root.userData.kiln?.parts[name] || splitMerged(root.userData.kiln, name) || root.getObjectByName(name) || null,
  /** A bone of a skinned model (<name>.rig.glb): turn it and the parts that follow it move. See the contract's rig block. */
  bone: (root, name) => root.userData.kiln?.bones[name] || null,
  anchor: (root, name) => root.userData.kiln?.anchors[name] || root.getObjectByName('anchor_' + name) || null,
  joints: (root) => Object.keys(root.userData.kiln?.joints || {}),
  /** Names of the model's clips (keyframe clips of a skinned model, and the ready-made joint clips). */
  clips: (root) => (root.animations || []).map((c) => c.name),
  /**
   * Play a clip by name, cross-fading from the one playing before (fade seconds). Loops if the clip was made to loop
   * (its contract says so) unless { loop } says otherwise; a clip that does not loop holds its last frame.
   * Returns the THREE.AnimationAction, or null if there is no such clip. Needs kiln.update(dt) in your frame loop.
   */
  play(root, name, { fade = 0.25, loop, speed = 1 } = {}) {
    const clip = THREE.AnimationClip.findByName(root.animations || [], name), k = root.userData.kiln; if (!clip || !k) return null;
    k.mixer ??= new THREE.AnimationMixer(root); mixers.add(k.mixer);
    const action = k.mixer.clipAction(clip), loops = loop ?? clip.userData?.kilnClip?.loop ?? true;
    action.setLoop(loops ? THREE.LoopRepeat : THREE.LoopOnce, Infinity); action.clampWhenFinished = !loops; action.timeScale = speed;
    if (k.action === action && action.isRunning()) return action;
    action.reset().setEffectiveWeight(1).play();
    if (k.action && k.action !== action && fade > 0) action.crossFadeFrom(k.action, fade, false); else if (k.action && k.action !== action) k.action.stop();
    k.action = action; return action;
  },
  /** Set a movable part: t = 0 is rest, 1 is the end of its range (for a spin part, one full turn). */
  move(root, name, t) {
    const j = root.userData.kiln?.joints[name]; if (!j) return false;
    j.t = t;
    const amount = j.type === 'spin' ? 360 * t : j.range[0] + (j.range[1] - j.range[0]) * t;
    if (j.type === 'slide') j.node.position.set(...(j.rest || j.pivot)).addScaledVector(V.set(...j.axis), amount);
    else j.node.quaternion.copy(Q.setFromAxisAngle(V.set(...j.axis), (amount * Math.PI) / 180));
    return true;
  },
  /** Ease a movable part to t over `seconds`. Needs kiln.update(dt) in your frame loop. */
  animate(root, name, to, seconds = 0.5) {
    const j = root.userData.kiln?.joints[name]; if (!j) return false;
    for (const tw of tweens) if (tw.root === root && tw.name === name) tweens.delete(tw);
    tweens.add({ root, name, from: j.t, to, time: 0, seconds: Math.max(0.01, seconds) });
    return true;
  },
  /** Keep a spin part turning at `speed` radians per second (0 stops it). Needs kiln.update(dt). */
  spin(root, name, speed) { const key = root.uuid + ':' + name; if (speed) spins.set(key, { root, name, speed }); else spins.delete(key); },
  states: (root) => Object.keys(root.userData.kiln?.states || {}),
  /**
   * Switch to a named state. Moving parts ease there over `seconds`; glow and visibility change at once.
   * Returns the state. If it has `options`, the shape itself differs: load `<name>.state-<state>.glb` (see the contract) and swap models.
   */
  state(root, name, seconds = 0.4) {
    const k = root.userData.kiln, s = k?.states?.[name]; if (!s) return null;
    k.glowSplit ??= splitGlow(k);   // once: parts a state lights differently from their material-mates get their own material
    for (const j of Object.keys(k.joints)) if (k.joints[j].type !== 'spin') kiln.animate(root, j, s.joints?.[j] ?? 0, seconds);
    for (const j of Object.keys(k.joints)) if (k.joints[j].type === 'spin') kiln.spin(root, j, (s.spin?.[j] || 0) * 2 * Math.PI);
    for (const [n, o] of Object.entries(k.parts)) {
      o.visible = !(s.hide || []).includes(n);
      const m = o.material; if (!m?.emissive) continue;
      m.userData.glow0 ??= m.emissiveIntensity ?? 1; m.emissiveIntensity = m.userData.glow0 * (s.glow?.[n] ?? 1);
    }
    k.state = name; return s;
  },
  /** Call once per frame with the time since the last frame, in seconds. */
  update(dt) {
    for (const tw of tweens) {
      tw.time += dt; const k = Math.min(1, tw.time / tw.seconds), e = k * k * (3 - 2 * k);
      kiln.move(tw.root, tw.name, tw.from + (tw.to - tw.from) * e);
      if (k >= 1) tweens.delete(tw);
    }
    for (const s of spins.values()) { const j = s.root.userData.kiln?.joints[s.name]; if (j) kiln.move(s.root, s.name, j.t + (s.speed * dt) / (2 * Math.PI)); }
    for (const m of mixers) m.update(dt);
  },
};
export default kiln;
