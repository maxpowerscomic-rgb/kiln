/**
 * The Kiln studio environment: a soft sky-to-ground gradient with three softboxes.
 * Reflective finishes (chrome, polished, pearl, gem) mirror this. Used by the viewer
 * and the contact sheets so both show the same thing; a game can use it too:
 *   scene.environment = studioEnvironment(renderer);
 */
import * as THREE from 'three';

export function studioEnvironment(renderer) {
  const scene = new THREE.Scene();
  const geo = new THREE.SphereGeometry(50, 32, 16), col = [], p = geo.attributes.position;
  const top = new THREE.Color('#dce8f7'), mid = new THREE.Color('#f3ece2'), low = new THREE.Color('#7a736c'), c = new THREE.Color();
  for (let i = 0; i < p.count; i++) {
    const t = p.getY(i) / 50;                                   // -1 ground .. 1 zenith
    if (t >= 0) c.lerpColors(mid, top, Math.pow(t, 0.6)); else c.lerpColors(mid, low, Math.min(1, -t * 3));
    col.push(c.r, c.g, c.b);
  }
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  scene.add(new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide })));
  const box = (x, y, z, w, h, k) => { const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: new THREE.Color(k, k, k * 0.97), side: THREE.DoubleSide })); m.position.set(x, y, z); m.lookAt(0, 0, 0); scene.add(m); };
  box(-14, 16, 12, 14, 9, 6); box(16, 8, -8, 9, 12, 3.2); box(0, 22, -2, 10, 10, 2.4);
  const pmrem = new THREE.PMREMGenerator(renderer), tex = pmrem.fromScene(scene, 0.03).texture;
  pmrem.dispose(); geo.dispose();
  return tex;
}
