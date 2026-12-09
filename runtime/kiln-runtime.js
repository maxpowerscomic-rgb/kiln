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
 *
 * Every Kiln model is in metres, +Y up, facing +Z, and stands on y = 0 at its origin.
 */
import * as THREE from 'three';

const Q = new THREE.Quaternion(), V = new THREE.Vector3();
const tweens = new Set(), spins = new Map();

export const kiln = {
  /** Load a Kiln GLB. Returns its root object; parts, joints and anchors are found by name. */
  async load(loader, url) {
    const gltf = await loader.loadAsync(url), root = gltf.scene;
    root.userData.kiln = { joints: {}, anchors: {}, parts: {}, states: {}, state: null };
    // A breakable item carries its pieces in a second scene; kiln-break.js breaks it (kilnBreak.hit(root, { point, force })).
    const pieces = (gltf.scenes || []).find((s) => { let has = false; if (s !== root) s.traverse((o) => { if (o.userData?.kilnPiece) has = true; }); return has; });
    if (pieces) root.userData.kiln.pieces = pieces;
    // Lighter levels of detail (meta.lods): scene "kiln_lod<N>" per level; lods[N-1] is level N. Its nodes are named "<part>__lod<N>".
    root.userData.kiln.lods = (gltf.scenes || []).filter((s) => /^kiln_lod\d+$/.test(s.name)).sort((a, b) => +a.name.slice(8) - +b.name.slice(8));
    root.traverse((o) => {
      const k = root.userData.kiln;
      if (o.userData?.kilnStates) k.states = o.userData.kilnStates;
      if (o.userData?.kilnJoint) k.joints[o.name] = { node: o, ...o.userData.kilnJoint, t: 0 };
      if (o.userData?.kilnAnchor) k.anchors[o.userData.kilnAnchor] = o;
      if (o.isMesh) { k.parts[o.name] = o; o.castShadow = o.receiveShadow = true; }
    });
    return root;
  },
  part: (root, name) => root.userData.kiln?.parts[name] || root.getObjectByName(name) || null,
  anchor: (root, name) => root.userData.kiln?.anchors[name] || root.getObjectByName('anchor_' + name) || null,
  joints: (root) => Object.keys(root.userData.kiln?.joints || {}),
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
  },
};
export default kiln;
