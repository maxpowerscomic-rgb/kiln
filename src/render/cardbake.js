/**
 * Draws the pictures for cut-out cards (see src/cards.js). Runs in the headless render page.
 * Each card's fine source is drawn flat-on, from the front, into its own region of one atlas, with the same surface shader
 * as the main bake (src/render/bake.js), depth sorted, antialiased, with coverage as alpha. Colour is then spread a few pixels
 * past every cut-out edge so nothing dark or white shows round it. Returns { color, alpha, normal, orm } as data URLs.
 */
import * as THREE from 'three';
import { NOISE, SURF } from './bake.js';

// Two extra pattern kinds that only cards use: 22 a veined leaf, 23 a grass blade. q = (along 0..1, across -1..1, leaf id).
const LEAF = /* glsl */ `
S leaf22(vec3 q){ S s; float u=q.x,a=q.y,id=q.z,au=abs(a); s.m=0.0; s.r=uRough;
  float tone=fbm(vec3(u*3.2,a*2.6,id*23.0)), fine=vn(vec3(u*38.0,a*30.0,id*11.0));
  float ph=u*6.5-au*0.85+id*0.7, f=abs(fract(ph)-0.5)*2.0;
  float vein=smoothstep(0.2,0.0,f)*smoothstep(1.0,0.35,au)*smoothstep(0.08,0.2,u)*smoothstep(1.02,0.82,u);
  float mid=smoothstep(0.085,0.012,au)*smoothstep(1.0,0.8,u)*smoothstep(0.0,0.05,u);
  float t=clamp(0.52+0.55*(tone-0.5)+0.55*(id-0.5)+0.22*(0.5-u),0.0,1.0);
  vec3 c=mix(uC2,uC1,t); c*=0.93+0.14*fine; c*=1.0-0.2*smoothstep(0.72,1.0,au);
  c=mix(c,c*vec3(1.3,1.34,0.95)+vec3(0.012,0.016,0.0),clamp(vein*0.5+mid*0.8,0.0,1.0));
  c=mix(c,c*vec3(1.3,1.1,0.55),step(0.9,fract(id*7.31))*uVary*0.6);
  s.c=c; s.h=-(0.95*mid+0.55*vein)+0.35*(fine-0.5)+0.12*(tone-0.5); s.r+=0.12*(0.5-tone); return s; }
S blade23(vec3 q){ S s; float u=q.x,a=q.y,id=q.z,au=abs(a); s.m=0.0; s.r=uRough;
  float tone=fbm(vec3(u*4.0,a*2.0,id*19.0));
  vec3 c=mix(uC2,uC1,clamp(smoothstep(0.0,0.9,u)*0.85+0.3*(tone-0.5)+0.35*(id-0.5),0.0,1.0));
  float mid=smoothstep(0.22,0.0,au); c*=1.0-0.18*mid; c=mix(c,c*vec3(1.25,1.22,0.8),smoothstep(0.7,1.0,u)*0.35);
  s.c=c; s.h=-0.55*mid; return s; }
`;
const FRAG = SURF
  .replace('vec4 m=texture(tAO,gl_FragCoord.xy/uTex); float ao=m.r,edge=m.g;', 'float ao=mix(uAoLo,1.0,smoothstep(uZ0,uZ1,vP.z)),edge=0.0;')
  .replace('S surf(vec3 q,vec3 fnr){', LEAF + 'S surf(vec3 q,vec3 fnr){ if(uKind==22) return leaf22(q); if(uKind==23) return blade23(q);')
  .replace('uniform sampler2D tAO; uniform vec2 uTex;', 'uniform float uAoLo,uZ0,uZ1;');
if (!FRAG.includes('uAoLo,uZ0,uZ1') || !FRAG.includes('float ao=mix(uAoLo') || !FRAG.includes('return leaf22(q)')) throw new Error('cardbake: the surface shader changed; update src/render/cardbake.js');

const VERT = /* glsl */ `
in vec3 aRest; uniform vec4 uRect; uniform vec4 uB; uniform vec2 uZ; uniform float uS;
out vec3 vP,vN,vQ,vU,vV;
void main(){ vP=position; vN=normal; vQ=aRest; vU=vec3(1.0,0.0,0.0); vV=vec3(0.0,1.0,0.0);
  vec2 t=(position.xy-uB.xy)/(uB.zw-uB.xy); vec2 px=uRect.xy+t*uRect.zw;
  gl_Position=vec4(px/uS*2.0-1.0, 0.99-1.98*(position.z-uZ.x)/(uZ.y-uZ.x), 1.0); }`;
const COLOR = (hex) => new THREE.Color(hex);

export async function bakeCards(renderer, job) {
  const t0 = performance.now(), buf = new Float32Array(await (await fetch(job.bin)).arrayBuffer()), S = job.size, n = job.verts;
  const at = (o, c) => buf.subarray(o * n, o * n + c * n), P = at(0, 3), N = at(3, 3), R = at(6, 3);
  const prev = { target: renderer.getRenderTarget(), auto: renderer.autoClear, tm: renderer.toneMapping, sh: renderer.shadowMap.enabled }; renderer.autoClear = false; renderer.toneMapping = THREE.NoToneMapping; renderer.shadowMap.enabled = false;
  const rt = new THREE.WebGLRenderTarget(S, S, { count: 3, samples: 4, depthBuffer: true, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
  renderer.setClearColor(0x000000, 0); renderer.setRenderTarget(rt); renderer.clear();
  const none = new THREE.DataTexture(new Uint8Array(4), 1, 1); none.needsUpdate = true; const six = (f) => [0, 1, 2, 3, 4, 5].map(f);
  const scene = new THREE.Scene(), blank = new THREE.Camera(), keep = [];
  for (const c of job.cards) {
    const [x0, x1, y0, y1, z0, z1] = c.b, rc = c.rect;
    for (const pi of c.parts) {
      const p = job.parts[pi], s = p.surf, U = (v) => ({ value: v }), g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(P.slice(p.start * 3, (p.start + p.count) * 3), 3)); g.setAttribute('normal', new THREE.BufferAttribute(N.slice(p.start * 3, (p.start + p.count) * 3), 3)); g.setAttribute('aRest', new THREE.BufferAttribute(R.slice(p.start * 3, (p.start + p.count) * 3), 3));
      const mat = new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, side: THREE.DoubleSide, depthTest: true, depthWrite: true, vertexShader: VERT, fragmentShader: FRAG, uniforms: {
        uRect: U(new THREE.Vector4(rc[0], S - rc[1] - rc[3], rc[2], rc[3])), uB: U(new THREE.Vector4(x0, y0, x1, y1)), uZ: U(new THREE.Vector2(z0, z1)), uS: U(S), uAoLo: U(0.6), uZ0: U(z0), uZ1: U(z0 + (z1 - z0) * 0.92),
        uKind: U(s.kind), uBit: U(0), uC1: U(COLOR(s.color)), uC2: U(COLOR(s.color2)), uUnder: U(COLOR(s.under)), uDirtC: U(COLOR(s.dirtColor)), uTopC: U(COLOR(s.topColor)), uSize: U(s.size), uDepth: U(s.depth), uRough: U(s.rough), uMetal: U(s.metal), uUnderMetal: U(s.underMetal), uWear: U(0), uDirt: U(s.dirt), uTop: U(0), uSeed: U(s.seed), uVary: U(s.vary), uTint: U(0),
        uEps: U(Math.min(s.depth * 0.5, 0.004) + 0.5 / c.ppm), uPainted: U(job.painted), uRelief: U(job.relief), uY0: U(y0), uY1: U(y1), uAxis: U({ y: 0, x: 1, z: 2 }[s.axis] ?? 0), uLayers: U(0),
        tDraw: U(six(() => none)), tDrawH: U(six(() => none)), uDrawN: U(six(() => new THREE.Vector3())), uDrawU: U(six(() => new THREE.Vector3())), uDrawV: U(six(() => new THREE.Vector3())), uDrawR: U(six(() => new THREE.Vector4(0, 0, 1, 1))), uDrawOn: U(six(() => 0)), uDrawD: U(six(() => new THREE.Vector3())) } });
      const m = new THREE.Mesh(g, mat); m.frustumCulled = false; scene.add(m); keep.push(g, mat);
    }
  }
  renderer.render(scene, blank);

  // read back, un-premultiply the antialiased edge, spread colour past it
  const raw = [0, 1, 2].map((i) => { const b = new Uint8Array(S * S * 4); renderer.readRenderTargetPixels(rt, 0, 0, S, S, b, undefined, i); return b; });
  const A = new Uint8Array(S * S), valid = new Uint8Array(S * S);
  for (let i = 0; i < S * S; i++) { const a = raw[0][i * 4 + 3]; A[i] = a; valid[i] = a >= 6 ? 1 : 0; }
  for (const b of raw) for (let i = 0; i < S * S; i++) { const a = raw[0][i * 4 + 3]; if (a > 0 && a < 255) { const k = 255 / a; b[i * 4] = Math.min(255, b[i * 4] * k); b[i * 4 + 1] = Math.min(255, b[i * 4 + 1] * k); b[i * 4 + 2] = Math.min(255, b[i * 4 + 2] * k); } }
  let cur = valid; const fills = [[128, 128, 128], [128, 128, 255], [255, 200, 0]];
  for (let pass = 0; pass < 12; pass++) {
    const nxt = cur.slice(); let any = false;
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      const i = y * S + x; if (cur[i]) continue;
      let r0 = 0, g0 = 0, b0 = 0, r1 = 0, g1 = 0, b1 = 0, r2 = 0, g2 = 0, b2 = 0, k = 0;
      for (let dy = -1; dy <= 1; dy++) { const yy = y + dy; if (yy < 0 || yy >= S) continue; for (let dx = -1; dx <= 1; dx++) { const xx = x + dx; if (xx < 0 || xx >= S) continue; const j = yy * S + xx; if (!cur[j]) continue; const o = j * 4; r0 += raw[0][o]; g0 += raw[0][o + 1]; b0 += raw[0][o + 2]; r1 += raw[1][o]; g1 += raw[1][o + 1]; b1 += raw[1][o + 2]; r2 += raw[2][o]; g2 += raw[2][o + 1]; b2 += raw[2][o + 2]; k++; } }
      if (k) { const o = i * 4; raw[0][o] = r0 / k; raw[0][o + 1] = g0 / k; raw[0][o + 2] = b0 / k; raw[1][o] = r1 / k; raw[1][o + 1] = g1 / k; raw[1][o + 2] = b1 / k; raw[2][o] = r2 / k; raw[2][o + 1] = g2 / k; raw[2][o + 2] = b2 / k; nxt[i] = 1; any = true; }
    }
    cur = nxt; if (!any) break;
  }
  const cv = document.createElement('canvas'); cv.width = cv.height = S; const cx = cv.getContext('2d'), res = {};
  const emit = (name, fn, type, q) => { const img = cx.createImageData(S, S); for (let y = 0; y < S; y++) { const src = (S - 1 - y) * S; for (let x = 0; x < S; x++) { const i = src + x, o = (y * S + x) * 4; fn(img.data, o, i); img.data[o + 3] = 255; } } cx.putImageData(img, 0, 0); res[name] = cv.toDataURL(type, q); };
  ['color', 'normal', 'orm'].forEach((name, m) => emit(name, (d, o, i) => { if (cur[i]) { d[o] = raw[m][i * 4]; d[o + 1] = raw[m][i * 4 + 1]; d[o + 2] = raw[m][i * 4 + 2]; } else { d[o] = fills[m][0]; d[o + 1] = fills[m][1]; d[o + 2] = fills[m][2]; } }, name === 'color' ? 'image/png' : 'image/jpeg', name === 'normal' ? 0.96 : 0.92));
  emit('alpha', (d, o, i) => { d[o] = d[o + 1] = d[o + 2] = A[i]; }, 'image/png');
  keep.forEach((o) => o.dispose()); rt.dispose(); renderer.setRenderTarget(prev.target); renderer.autoClear = prev.auto; renderer.toneMapping = prev.tm; renderer.shadowMap.enabled = prev.sh;
  console.log('cards: ' + job.cards.length + ' cards, ' + Math.round(performance.now() - t0) + ' ms');
  return res;
}
