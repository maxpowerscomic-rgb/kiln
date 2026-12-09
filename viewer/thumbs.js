/**
 * Small pictures of models, drawn off-screen in the browser: the variant grid and the
 * per-part choices. `focus` names the parts to zoom in on (a bumper, the wheels).
 */
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { studioEnvironment } from '../src/fx/env.js';
import { applyToon, wantsToon } from '../src/fx/toon.js';

let R = null;
function setup(w, h) {
  if (R) { R.renderer.setSize(w, h, false); R.camera.aspect = w / h; return R; }
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(2); renderer.setSize(w, h, false); renderer.outputColorSpace = THREE.SRGBColorSpace; renderer.toneMapping = THREE.NeutralToneMapping;
  const scene = new THREE.Scene(); scene.environment = studioEnvironment(renderer); scene.environmentIntensity = 0.5;
  scene.add(new THREE.HemisphereLight(0xe8f0ff, 0x6a6258, 1.0));
  const key = new THREE.DirectionalLight(0xfff1dc, 2.4); key.position.set(-3, 5, 4); scene.add(key);
  const fill = new THREE.DirectionalLight(0xbfd4ff, 0.7); fill.position.set(4, 2, -3); scene.add(fill);
  const camera = new THREE.PerspectiveCamera(28, w / h, 0.01, 500), holder = new THREE.Group(); scene.add(holder);
  return (R = { renderer, scene, camera, holder, loader: new GLTFLoader() });
}

/** Returns a PNG data URL of the model at `url`. focus: part names to frame; az: view angle in radians (0 = from the front). */
export async function thumb(url, { w = 220, h = 160, focus = null, az = 0.65, el = 0.32 } = {}) {
  const r = setup(w, h), gltf = await r.loader.loadAsync(url + (url.includes('?') ? '&' : '?') + 't=' + Date.now()), m = gltf.scene;
  if (wantsToon(m)) applyToon(m);
  r.holder.clear(); r.holder.add(m); m.updateMatrixWorld(true);
  const want = focus && new Set([].concat(focus)), box = new THREE.Box3();
  m.traverse((o) => { if (o.isMesh && !o.userData.kilnOutline && (!want || want.has(o.name))) box.expandByObject(o); });
  if (box.isEmpty()) box.setFromObject(m);
  const c = box.getCenter(new THREE.Vector3()), rad = box.getSize(new THREE.Vector3()).length() / 2 || 1;
  const d = (rad * (want ? 1.25 : 1.05)) / Math.sin(THREE.MathUtils.degToRad(r.camera.fov / 2));
  r.camera.position.set(c.x + Math.sin(az) * Math.cos(el) * d, c.y + Math.sin(el) * d, c.z + Math.cos(az) * Math.cos(el) * d);
  r.camera.near = d / 100; r.camera.far = d * 10; r.camera.lookAt(c); r.camera.updateProjectionMatrix();
  r.renderer.render(r.scene, r.camera);
  const out = r.renderer.domElement.toDataURL('image/png');
  m.traverse((o) => { if (o.isMesh) { o.geometry.dispose(); } });
  return out;
}
/** The direction a part is best seen from: front parts from the front, rear from the back, side parts from their side. */
export function viewFor(contract, names) {
  const ps = (contract?.parts || []).filter((p) => names.includes(p.name)); if (!ps.length) return 0.65;
  const b = contract.bounds, cx = ps.reduce((s, p) => s + (p.min[0] + p.max[0]) / 2, 0) / ps.length, cz = ps.reduce((s, p) => s + (p.min[2] + p.max[2]) / 2, 0) / ps.length;
  const fz = cz / (Math.max(Math.abs(b.min[2]), Math.abs(b.max[2])) || 1);
  if (fz > 0.5) return 0.45; if (fz < -0.5) return Math.PI - 0.45;
  return cx < -0.1 ? -1.1 : 1.1;
}
