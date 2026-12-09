/**
 * The smallest complete use of a breakable Kiln item in a Three.js game. It is also the test page for the break runtime:
 *
 *   http://localhost:5191/break/?id=vase        click or tap the item to hit it
 *   &physics=built-in                           Kiln's own light bodies instead of Rapier
 *   &scale=3                                    the item three times as big (pieces, weights and strengths scale with it)
 *
 * Everything a game needs is in the lines marked [1] to [5].
 */
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { kiln } from '../../runtime/kiln-runtime.js';
import { kilnBreak } from '../../runtime/kiln-break.js';
import { applyToon, wantsToon, inkPiece } from '../../src/fx/toon.js';

const q = new URLSearchParams(location.search), id = q.get('id') || 'vase', say = (t) => (document.getElementById('say').textContent = t);
const canvas = document.getElementById('c'), renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(2, devicePixelRatio)); renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
const scene = new THREE.Scene(); scene.background = new THREE.Color(0x2a2e34);
const camera = new THREE.PerspectiveCamera(32, 1, 0.01, 500), controls = new OrbitControls(camera, canvas); controls.enableDamping = true;
scene.add(new THREE.HemisphereLight(0xe8f0ff, 0x6a6258, 1.3));
const sun = new THREE.DirectionalLight(0xfff1dc, 2.4); sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048); scene.add(sun, sun.target);
const floor = new THREE.Mesh(new THREE.PlaneGeometry(400, 400), new THREE.MeshStandardMaterial({ color: 0x3a4048, roughness: 1 })); floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true; scene.add(floor);

// [1] load the item. kiln.load keeps hold of its pieces. (With your own GLTFLoader: kilnBreak.adopt(gltf.scene, gltf).)
const item = await kiln.load(new GLTFLoader(), `/kiln-out/${id}.glb`);
item.scale.setScalar(+q.get('scale') || 1);
if (wantsToon(item)) applyToon(item);
scene.add(item);

const box = new THREE.Box3().setFromObject(item), size = box.getSize(new THREE.Vector3()).length(), mid = box.getCenter(new THREE.Vector3());
camera.position.set(mid.x + size * 1.5, mid.y + size * 0.9, mid.z + size * 1.9); controls.target.copy(mid); camera.near = size / 200; camera.far = size * 60; camera.updateProjectionMatrix();
sun.position.set(-size * 2, size * 4, size * 3); sun.target.position.copy(mid); Object.assign(sun.shadow.camera, { left: -size * 3, right: size * 3, top: size * 3, bottom: -size * 3, far: size * 20 }); sun.shadow.camera.updateProjectionMatrix();

// [2] physics. With Rapier the pieces are bodies in your world and collide with everything in it; without it they land on the ground only.
let world = null;
if (q.get('physics') !== 'built-in') try {
  const RAPIER = (await import('kiln-rapier')).default;
  if (RAPIER?.init) {
    await RAPIER.init();
    world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
    world.createCollider(RAPIER.ColliderDesc.cuboid(200, 0.5, 200).setTranslation(0, -0.5, 0).setFriction(0.9));      // the ground
    kilnBreak.setup({ scene, rapier: RAPIER, world, linger: 30 });
  }
} catch { /* Rapier is not installed */ }
if (!world) kilnBreak.setup({ scene, ground: () => 0, linger: 30 });
kilnBreak.setup({ decorate: inkPiece });            // toon items: broken pieces keep their ink outline
kilnBreak.setup({ onBreak: (e) => say(`${e.pieces} piece${e.pieces === 1 ? '' : 's'} came off, ${e.cracks} crack${e.cracks === 1 ? '' : 's'} opened, ${Math.round(e.left * 100)}% still standing · ${e.material} · physics: ${kilnBreak.physics}`) });
say(kilnBreak.breakable(item) ? `${id}: click it to hit it · physics: ${kilnBreak.physics}` : `${id} was not built breakable (kiln break ${id})`);

// [3] a hit: where, which way, how hard
let force = 1.5, down = null;
const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
canvas.addEventListener('pointerdown', (e) => (down = [e.clientX, e.clientY]));
canvas.addEventListener('pointerup', (e) => {
  if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 5) return;
  const r = canvas.getBoundingClientRect(); ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1); ray.setFromCamera(ndc, camera);
  const at = kilnBreak.pick(item, ray); if (!at) return;
  const res = kilnBreak.hit(item, { point: at.point, direction: ray.ray.direction, force });
  if (res && !res.cracks && !res.pieces) say('too gentle: nothing gave');
});
for (const b of document.querySelectorAll('[data-f]')) b.onclick = () => { force = +b.dataset.f; document.querySelectorAll('[data-f]').forEach((x) => x.classList.toggle('on', x === b)); };
document.getElementById('all').onclick = () => kilnBreak.shatter(item);
document.getElementById('fix').onclick = () => { kilnBreak.repair(item); say('repaired'); };
// [4] games that draw the intact item themselves (instanced props) break a copy at a place of their choosing
let copies = 0;
document.getElementById('copy').onclick = () => {
  const a = copies++ * 1.3 + 0.6, d = size * 1.1, m = new THREE.Matrix4().compose(new THREE.Vector3(Math.cos(a) * d, 0, Math.sin(a) * d), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), a), item.scale);
  kilnBreak.burst(item, m, { force: 1.5 });
};

function resize() { const w = innerWidth, h = innerHeight; renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix(); }
addEventListener('resize', resize); resize();
const clock = new THREE.Clock(); let acc = 0;
renderer.setAnimationLoop(() => {
  const dt = Math.min(0.05, clock.getDelta());
  if (world) { acc += dt; while (acc >= 1 / 60) { world.step(); acc -= 1 / 60; } }
  kiln.update(dt);
  kilnBreak.update(dt);               // [5] every frame, after the physics step
  controls.update(); renderer.render(scene, camera);
});
Object.assign(window, { kilnBreak, item, scene });      // for poking at it from the console
