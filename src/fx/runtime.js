/**
 * Kiln effects runtime (Three.js). Copy this one file into a game to play the
 * effects stored in a Kiln GLB:
 *
 *   import { attachFx } from './runtime.js';
 *   const fx = attachFx(gltf.scene);        // finds nodes with userData.kilnFx
 *   // each frame:  fx.update(deltaSeconds);
 *   // when done:   fx.dispose();
 *
 * Every effect is a stateless shader driven by one time uniform: no per-frame
 * JavaScript per particle, one draw call per layer.
 *   fire    : layered flame, embers
 *   smolder : low pulsing flame, sparse embers, thin smoke
 *   sparkle : twinkling points in a sphere
 *   glow    : soft pulsing halo
 *   smoke   : rising soft puffs
 */
import * as THREE from 'three';

const NOISE = `
float h21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(h21(i), h21(i + vec2(1,0)), f.x), mix(h21(i + vec2(0,1)), h21(i + vec2(1,1)), f.x), f.y); }
float fbm(vec2 p){ float a = 0.5, s = 0.0; for (int i = 0; i < 4; i++) { s += a * vn(p); p *= 2.03; a *= 0.5; } return s; }`;

// A camera-facing quad whose bottom centre sits on the anchor.
const BILLBOARD_VS = `
uniform float uSize, uAspect; varying vec2 vUv;
void main(){ vUv = uv;
  vec4 mv = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
  float s = length(modelMatrix[0].xyz);
  mv.xy += vec2((position.x) * uSize * uAspect, position.y * uSize) * s;
  gl_Position = projectionMatrix * mv; }`;

function flame({ size, color, rate, intensity = 1, height = 1.6 }) {
  const geo = new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0);
  const mat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    uniforms: { uTime: { value: 0 }, uSize: { value: size * height }, uAspect: { value: 0.62 }, uTint: { value: new THREE.Color(color || '#ff8a2a') }, uGain: { value: intensity }, uRate: { value: rate }, uWobble: { value: 1 } },
    vertexShader: BILLBOARD_VS,
    fragmentShader: `${NOISE}
      uniform float uTime, uGain, uRate, uWobble; uniform vec3 uTint; varying vec2 vUv;
      void main(){
        vec2 p = vec2(vUv.x - 0.5, vUv.y);
        float t = uTime * uRate;
        float n = fbm(vec2(p.x * 3.2, p.y * 2.4 - t * 1.9)) ;
        float n2 = fbm(vec2(p.x * 6.5 + 4.0, p.y * 4.0 - t * 3.1));
        float wob = (n - 0.5) * 0.28 * (0.3 + p.y) * uWobble;
        float w = mix(0.36, 0.0, pow(clamp(p.y, 0.0, 1.0), 0.85));          // teardrop: wide base, pointed tip
        float d = abs(p.x + wob) / max(w, 1e-3);
        float body = smoothstep(1.0, 0.25, d) * smoothstep(0.0, 0.07, p.y) * (0.55 + 0.75 * n2);
        body *= smoothstep(1.02, 0.55, p.y + (n - 0.5) * 0.35);
        float core = smoothstep(0.75, 0.0, d) * smoothstep(0.75, 0.05, p.y);
        vec3 col = mix(uTint * vec3(1.0, 0.32, 0.08), uTint, smoothstep(0.1, 0.7, body));
        col = mix(col, vec3(1.0, 0.95, 0.75), core * 0.85);
        float a = clamp(body, 0.0, 1.0) * uGain;
        if (!(a > 0.003)) discard;
        gl_FragColor = vec4(col * a, a);
      }`,
  });
  const m = new THREE.Mesh(geo, mat); m.frustumCulled = false; m.renderOrder = 10; return m;
}

// Points that rise, drift and fade on a loop; position is a pure function of time.
function particles({ rng = Math.random, count, size, spread, rise, life, pointSize, color, blending = THREE.AdditiveBlending, soft = 0, grow = 0, rate = 1, twinkle = 0 }) {
  const seed = new Float32Array(count * 4); for (let i = 0; i < seed.length; i++) seed[i] = rng();
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
  geo.setAttribute('aSeed', new THREE.BufferAttribute(seed, 4));
  const mat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending,
    uniforms: { uTime: { value: 0 }, uSize: { value: size }, uSpread: { value: spread }, uRise: { value: rise }, uLife: { value: life }, uPx: { value: pointSize }, uColor: { value: new THREE.Color(color) }, uSoft: { value: soft }, uGrow: { value: grow }, uRate: { value: rate }, uTwinkle: { value: twinkle }, uScale: { value: 600 }, uWobble: { value: 1 } },
    vertexShader: `
      attribute vec4 aSeed; uniform float uTime, uSize, uSpread, uRise, uLife, uPx, uGrow, uRate, uTwinkle, uScale, uWobble; varying float vA;
      void main(){
        float t = fract(uTime * uRate / uLife * (1.0 + (aSeed.w - 0.5) * 0.8 * uWobble) + aSeed.x);
        float ang = aSeed.y * 6.2832, rad = sqrt(aSeed.z) * uSpread * uSize;
        vec3 p = vec3(cos(ang) * rad, 0.0, sin(ang) * rad);
        p.y += t * uRise * uSize;
        p.x += sin(t * 7.0 + aSeed.x * 20.0) * 0.12 * uSize * t * uWobble;
        p.z += cos(t * 5.0 + aSeed.y * 20.0) * 0.12 * uSize * t * uWobble;
        if (uTwinkle > 0.5) { // static cloud that blinks
          vec3 dir = normalize(vec3(cos(ang) * sqrt(1.0 - pow(aSeed.z * 2.0 - 1.0, 2.0)), aSeed.z * 2.0 - 1.0, sin(ang) * sqrt(1.0 - pow(aSeed.z * 2.0 - 1.0, 2.0))));
          p = dir * uSize * uSpread * (0.55 + 0.45 * aSeed.w);
          vA = pow(max(0.0, sin(uTime * uRate * (2.0 + aSeed.x * 3.0) + aSeed.y * 40.0)), 6.0);
        } else vA = smoothstep(0.0, 0.12, t) * (1.0 - smoothstep(0.55, 1.0, t));
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_PointSize = uPx * uSize * (1.0 + uGrow * t) * uScale / max(0.001, -mv.z);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `
      uniform vec3 uColor; uniform float uSoft; varying float vA;
      void main(){ float d = length(gl_PointCoord - 0.5) * 2.0; float a = mix(smoothstep(1.0, 0.2, d), smoothstep(1.0, 0.0, d) * 0.3, uSoft) * vA;
        if (!(a > 0.003)) discard; gl_FragColor = vec4(uColor * mix(1.0, a, 1.0 - uSoft), a); }`,
  });
  if (blending === THREE.NormalBlending) mat.fragmentShader = mat.fragmentShader.replace('uColor * mix(1.0, a, 1.0 - uSoft)', 'uColor');
  const pts = new THREE.Points(geo, mat); pts.frustumCulled = false; pts.renderOrder = 11; return pts;
}

function halo({ size, color, rate }) {
  const mat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: { uTime: { value: 0 }, uSize: { value: size * 2.2 }, uAspect: { value: 1 }, uTint: { value: new THREE.Color(color || '#ffd27a') }, uRate: { value: rate } },
    vertexShader: BILLBOARD_VS.replace('position.y * uSize', '(position.y) * uSize'),
    fragmentShader: `uniform float uTime, uRate; uniform vec3 uTint; varying vec2 vUv;
      void main(){ float d = length(vUv - 0.5) * 2.0; float pulse = 0.75 + 0.25 * sin(uTime * uRate * 2.3) * sin(uTime * uRate * 1.1 + 1.0);
        float a = pow(max(0.0, 1.0 - d), 2.2) * pulse; if (!(a > 0.003)) discard; gl_FragColor = vec4(uTint * a, a); }`,
  });
  const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), mat); m.frustumCulled = false; m.renderOrder = 9; return m;
}

const BUILD = {
  fire: (o) => [flame(o), flame({ ...o, size: o.size * 0.62, rate: o.rate * 1.35, intensity: 0.8 }), halo({ ...o, size: o.size * 0.9 }),
    particles({ rng: o.rng, count: o.count || 22, size: o.size, spread: 0.25, rise: 2.4, life: 1.6, pointSize: 0.06, color: o.color || '#ffb347', rate: o.rate })],
  smolder: (o) => [flame({ ...o, height: 0.7, intensity: 0.55, rate: o.rate * 0.6 }), halo({ ...o, size: o.size * 0.8, color: o.color || '#ff6a1f', rate: o.rate * 0.7 }),
    particles({ rng: o.rng, count: o.count || 9, size: o.size, spread: 0.35, rise: 1.8, life: 2.6, pointSize: 0.045, color: o.color || '#ff9a3c', rate: o.rate }),
    particles({ rng: o.rng, count: 7, size: o.size, spread: 0.2, rise: 2.6, life: 4.5, pointSize: 0.55, color: '#5a5550', blending: THREE.NormalBlending, soft: 1, grow: 1.6, rate: o.rate })],
  sparkle: (o) => [particles({ rng: o.rng, count: o.count || 16, size: o.size, spread: 1, rise: 0, life: 1, pointSize: 0.09, color: o.color || '#fff6c8', twinkle: 1, rate: o.rate })],
  glow: (o) => [halo(o)],
  smoke: (o) => [particles({ rng: o.rng, count: o.count || 12, size: o.size, spread: 0.25, rise: 3.0, life: 4.0, pointSize: 0.6, color: o.color || '#6a6660', blending: THREE.NormalBlending, soft: 1, grow: 1.8, rate: o.rate })],
};

/** Find every effect anchor under `root` and start its effect. */
export function attachFx(root, { seed } = {}) {
  const layers = [];
  root.traverse((o) => {
    const s = o.userData && o.userData.kilnFx; if (!s || !BUILD[s.type]) return;
    let state = s.seed ?? seed;
    if (state !== undefined) for (const c of (s.on ?? o.name.replace(/__lod\d+$/, '')) + '/' + s.type) state = Math.imul(state ^ c.charCodeAt(0), 16777619);
    const rng = state === undefined ? Math.random : () => ((state = (Math.imul(state,1664525)+1013904223) >>> 0) / 4294967296);
    const made = BUILD[s.type]({ size: 0.2, rate: 1, ...s, rng }), k = s.intensity ?? 1, rnd = s.random ?? 1;
    for (const l of made) {
      const u = l.material.uniforms;
      // intensity: brighter / denser. random: how far particles wander and how unevenly they move.
      if (u.uGain) u.uGain.value *= k; if (u.uTint) u.uTint.value.multiplyScalar(k); if (u.uColor && l.material.blending === THREE.AdditiveBlending) u.uColor.value.multiplyScalar(k);
      if (u.uSpread) u.uSpread.value *= 0.4 + 0.6 * rnd; if (u.uWobble) u.uWobble.value = rnd;
      l.userData.kilnFxLayer = true; o.add(l); layers.push(l);
    }
  });
  let time = 0;
  return {
    count: layers.length,
    update(dt) { time += dt; for (const l of layers) l.material.uniforms.uTime.value = time; },
    setTime(t) { time = t; for (const l of layers) l.material.uniforms.uTime.value = t; },
    setVisible(v) { for (const l of layers) l.visible = v; },
    dispose() { for (const l of layers) { l.parent?.remove(l); l.geometry.dispose(); l.material.dispose(); } layers.length = 0; },
  };
}
