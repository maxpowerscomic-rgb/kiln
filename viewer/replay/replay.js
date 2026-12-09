/**
 * Build replay as a video. window.seek(t) draws second t, so bin/replay.js can capture it frame by frame.
 *   /replay/index.html?id=<item>[&upto=<version n>]
 * Runs the first version line by line, then each later version, with the turntable on throughout,
 * and ends on the finished model with its variants underneath.
 */
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { studioEnvironment } from '../../src/fx/env.js';
import { applyToon, wantsToon } from '../../src/fx/toon.js';

const W = 1280, H = 720, q = new URLSearchParams(location.search), id = q.get('id');
const $ = (x) => document.getElementById(x);
const cl = (v) => Math.min(1, Math.max(0, v)), seg = (t, a, b) => cl((t - a) / (b - a)), ez = (k) => k * k * (3 - 2 * k), eo = (k) => 1 - Math.pow(1 - k, 3), mix = (a, b, k) => a + (b - a) * k;
const show = (el, o, tf = '') => { el.style.opacity = o; el.style.visibility = o < 0.004 ? 'hidden' : 'visible'; el.style.transform = tf; };
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');

const renderer = new THREE.WebGLRenderer({ canvas: $('c'), antialias: true, alpha: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(Math.max(1.5, devicePixelRatio)); renderer.setSize(W, H, false);
renderer.outputColorSpace = THREE.SRGBColorSpace; renderer.toneMapping = THREE.NeutralToneMapping; renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
const scene = new THREE.Scene(); scene.environment = studioEnvironment(renderer); scene.environmentIntensity = 0.5;
scene.add(new THREE.HemisphereLight(0xe8f0ff, 0x6a6258, 1.0));
const key = new THREE.DirectionalLight(0xfff1dc, 2.5); key.castShadow = true; key.shadow.mapSize.set(4096, 4096); key.shadow.bias = -0.0004; key.shadow.normalBias = 0.01;
const fill = new THREE.DirectionalLight(0xbfd4ff, 0.7);
const floor = new THREE.Mesh(new THREE.CircleGeometry(1, 64), new THREE.ShadowMaterial({ opacity: 0.32 })); floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true;
scene.add(key, key.target, fill, floor);
const camera = new THREE.PerspectiveCamera(26, W / H, 0.01, 500), loader = new GLTFLoader();

async function model(url) {
  const g = (await loader.loadAsync(url + '?t=' + Date.now())).scene; if (wantsToon(g)) applyToon(g);
  const parts = {}; g.traverse((o) => { if (o.isMesh && !o.userData.kilnOutline) { o.castShadow = o.receiveShadow = true; parts[o.name] = o; } });
  g.userData.parts = parts; g.visible = false; scene.add(g); return g;
}
const st = await (await fetch('/api/state')).json(), a = st.items.find((x) => x.id === id);
if (!a) throw new Error('No item ' + id);
const upto = +q.get('upto') || Infinity, vers = a.versions.filter((v) => v.n <= upto), vb = (n) => `/kiln-version/${id}/v${String(n).padStart(3, '0')}/`;
const vname = (v) => (v.draft ? `draft ${v.label}` : `v${v.label}`);
// models: every version, plus the first version's work-in-progress shapes
const M = []; for (const v of vers) M.push(await model(vb(v.n) + 'model.glb'));
if (!M.length) M.push(await model(a.glb));
const TL = vers.length ? await (await fetch(vb(vers[0].n) + 'timeline.json')).json().catch(() => null) : await (await fetch(a.timeline)).json().catch(() => null);
let clay = null;
if (TL?.hasShapes) { clay = (await loader.loadAsync((vers.length ? vb(vers[0].n) + 'timeline.glb' : a.timeline.replace('.json', '.glb')) + '?t=' + Date.now())).scene; clay.traverse((o) => { if (o.isMesh) { o.castShadow = o.receiveShadow = true; o.visible = false; } }); M[0].add(clay); }
const last = M.at(-1); last.visible = true; last.updateMatrixWorld(true);
const box = new THREE.Box3().setFromObject(last), C = box.getCenter(new THREE.Vector3()), R = box.getSize(new THREE.Vector3()).length() / 2 || 1; last.visible = false;
floor.scale.setScalar(R * 4); key.position.set(-0.6, 1.0, 0.8).multiplyScalar(R * 6); fill.position.set(1, 0.4, -0.6).multiplyScalar(R * 6);
Object.assign(key.shadow.camera, { left: -R * 2, right: R * 2, top: R * 2, bottom: -R * 2, far: R * 20 }); key.shadow.camera.updateProjectionMatrix();

// variants for the end card (built beforehand by `kiln variants`)
let vars = []; try { const idx = await (await fetch(`/kiln-out/variants/${id}/v.json`)).json(); vars = idx.list.slice(0, 5); } catch { /* no options, no variants */ }
const optLabel = Object.fromEntries((a.contract?.options || []).map((o) => [o.key, o.label]));
const D0 = (R / Math.sin(THREE.MathUtils.degToRad(13))) * 1.02;
function cam(az, el, dist, right = 0, up = 0) { const t = new THREE.Vector3(C.x - Math.cos(az) * right, C.y - up, C.z + Math.sin(az) * right); camera.position.set(t.x + Math.sin(az) * Math.cos(el) * dist, t.y + Math.sin(el) * dist, t.z + Math.cos(az) * Math.cos(el) * dist); camera.lookAt(t); }
const thumbs = [], VM = [];
if (vars.length) {
  renderer.setSize(380, 268, false); camera.aspect = 380 / 268; camera.updateProjectionMatrix(); scene.background = new THREE.Color(0xc9ced6); floor.visible = false;
  for (const v of vars) { const m = await model(v.glb); m.visible = true; cam(0.62, 0.3, D0 * 0.86); renderer.render(scene, camera); thumbs.push(renderer.domElement.toDataURL('image/png')); m.visible = false; VM.push(m); }
  scene.background = null; floor.visible = true; renderer.setSize(W, H, false); camera.aspect = W / H; camera.updateProjectionMatrix();
  const vText = (v) => Object.entries(v.values).map(([k, x]) => (typeof x === 'number' ? `${optLabel[k] || k} ${+x.toFixed(2)}` : String(x).replace(/_/g, ' '))).slice(0, 5).join(' · ');
  window.vText = vText;
  $('vars').innerHTML = vars.map((v, i) => `<div class="vc" id="vc${i}"><img src="${thumbs[i]}">${Object.entries(v.values).map(([k, x]) => esc(typeof x === 'number' ? `${optLabel[k] || k} ${+x.toFixed(2)}` : String(x).replace(/_/g, ' '))).slice(0, 4).join(' · ')}</div>`).join('');
  $('vt').textContent = `${vars.length} variants from its options · same code, no extra AI`;
}
$('title').textContent = a.title; $('prompt').textContent = a.prompt ? `“${a.prompt}”` : ''; $('file').textContent = id + '.kiln.js';
$('lines').innerHTML = Array.from({ length: 24 }, () => '<div></div>').join('');

// ------------------------------------------------------------------ timing
const n0 = TL?.states.length || 0, T_BUILD = n0 ? Math.min(14, Math.max(6, n0 * 0.28)) : 0, T_VER = 1.9, T0 = 0.8;
const tVers = T0 + T_BUILD + 1.0, tEnd = tVers + Math.max(0, M.length - 1) * T_VER, HOLD = 3, T_VAR = 2, tVar = tEnd + 1.1 + HOLD, tBack = tVar + vars.length * T_VAR, DUR = tBack + (vars.length ? 1.6 : 0.4);
function setStep(i) {
  const done = i < 0 || i >= n0, s = done ? null : TL.states[i];
  for (const [n, o] of Object.entries(M[0].userData.parts)) o.visible = done || s.parts.includes(n);
  M[0].traverse((o) => { if (o.userData.kilnOutline) o.visible = true; });
  clay?.traverse((o) => { if (o.isMesh) o.visible = !done && s.wip.includes(+o.name.slice(1)); });
  return s?.line ?? null;
}
function seek(t) {
  M.forEach((m) => (m.visible = false));
  const az = 0.7 + t * 0.42;                                     // the turntable never stops
  const end = ez(seg(t, tEnd, tEnd + 1.1)), codeOn = n0 ? Math.min(seg(t, 0.2, 0.9), 1 - seg(t, tVers - 0.5, tVers + 0.1)) : 0, side = ez(codeOn);
  let k = 0, line = null, verText = '', noteText = '';
  if (t < tVers) {
    const kk = seg(t, T0, T0 + T_BUILD), i = !n0 || kk >= 1 ? -1 : Math.floor(kk * n0); line = setStep(i);
    M[0].visible = true; M[0].scale.setScalar(eo(seg(t, 0.1, 0.8)) * (1 + 0.04 * Math.sin(seg(t, T0 + T_BUILD, T0 + T_BUILD + 0.5) * Math.PI)));
    verText = vers.length ? vname(vers[0]) : 'build'; noteText = i >= 0 ? `step ${i + 1} of ${n0} · line ${line ?? ''}` : (vers[0]?.note || 'built');
    $('stats').innerHTML = i >= 0 ? (TL.states[i].parts.length ? `<b>${TL.states[i].parts.length}</b> parts finished` : `<b>${TL.states[i].wip.length}</b> shapes in progress`) : '';
  } else {
    k = Math.min(M.length - 1, 1 + Math.floor((t - tVers) / T_VER)); if (M.length === 1) k = 0;
    const local = M.length > 1 ? (t - tVers) - (k - 1) * T_VER : 9;
    setStep(-1); M[k].visible = true; M[k].scale.setScalar(t < tEnd ? 1 + 0.035 * Math.sin(seg(local, 0, 0.35) * Math.PI) : 1);
    const v = vers[k]; verText = v ? vname(v) : ''; noteText = (v?.note || '').replace(/\s+/g, ' ').slice(0, 110);
    if (t >= tEnd) { verText = 'Finished'; noteText = `${vers.length > 1 ? vers.length + ' versions · ' : ''}${a.report?.tris ?? ''} triangles · ${a.report?.parts ?? ''} named parts`; }
    $('stats').innerHTML = '';
  }
  // the end: the finished model holds, then each variant takes its place for two seconds, then the finished model returns
  let vi = -1;
  if (vars.length && t >= tVar && t < tBack) {
    vi = Math.min(vars.length - 1, Math.floor((t - tVar) / T_VAR)); const local = (t - tVar) - vi * T_VAR;
    M.forEach((m) => (m.visible = false)); VM[vi].visible = true; VM[vi].scale.setScalar(1 + 0.04 * Math.sin(seg(local, 0, 0.35) * Math.PI));
    verText = `Variant ${vi + 1} of ${vars.length}`; noteText = window.vText(vars[vi]);
  } else if (t >= tBack && vars.length) { M.at(-1).scale.setScalar(1 + 0.04 * Math.sin(seg(t, tBack, tBack + 0.35) * Math.PI)); }
  VM.forEach((m, i) => { if (i !== vi) m.visible = false; });
  renderer.setScissorTest(false); renderer.setViewport(0, 0, W, H); renderer.clear();
  if (t < tEnd) {
    // two views of the same model from opposite sides, so the whole build can be seen as it turns
    const left = mix(40, 480, side), top = 84, hgt = 520, wid = (W - 40 - left - 16) / 2;
    renderer.setScissorTest(true); camera.aspect = wid / hgt; camera.updateProjectionMatrix();
    const hf = Math.atan(Math.tan(THREE.MathUtils.degToRad(13)) * camera.aspect), dist = (R / Math.sin(Math.min(hf, THREE.MathUtils.degToRad(13)))) * 1.08;
    for (let i = 0; i < 2; i++) {
      const x = left + i * (wid + 16); renderer.setViewport(x, H - top - hgt, wid, hgt); renderer.setScissor(x, H - top - hgt, wid, hgt);
      cam(az + i * Math.PI, 0.3, dist); renderer.render(scene, camera);
      const lab = $('view' + i); lab.style.left = x + 'px'; lab.style.width = wid + 'px'; lab.style.top = top + hgt - 4 + 'px';
    }
    renderer.setScissorTest(false);
  } else {
    camera.aspect = W / H; camera.updateProjectionMatrix();
    cam(az, 0.3, D0 * mix(1.2, vars.length ? 1.95 : 1.2, end), 0, vars.length ? R * 0.62 * end : 0); renderer.render(scene, camera);
  }
  show($('view0'), t < tEnd ? 1 : 0); show($('view1'), t < tEnd ? 1 : 0);
  show($('code'), codeOn, `translateX(${mix(-24, 0, eo(seg(t, 0.2, 0.9)))}px)`); show($('stats'), codeOn);
  if (n0 && codeOn > 0) { const first = Math.max(0, Math.min(TL.source.length - 24, (line ?? TL.source.length) - 12)); [...$('lines').children].forEach((d, r) => { const n = first + r; d.textContent = `${String(n + 1).padStart(3)}  ${TL.source[n] ?? ''}`; d.className = line != null && n + 1 === line ? 'on' : ''; }); }
  $('ver').textContent = verText; $('note').textContent = noteText; $('fill').style.width = cl(t / DUR) * 100 + '%';
  const vo = vars.length ? seg(t, tEnd + 0.9, tEnd + 1.5) : 0; show($('vt'), vo);
  [...$('vars').children].forEach((c, i) => { const o = seg(t, tEnd + 1.0 + i * 0.16, tEnd + 1.6 + i * 0.16); c.style.opacity = o * (vi >= 0 && vi !== i ? 0.55 : 1); c.style.transform = `translateY(${mix(18, 0, eo(o)) - (vi === i ? 8 : 0)}px)`; c.style.borderColor = vi === i ? '#f0a04b' : '#343840'; });
  show($('vars'), vars.length ? 1 : 0);
  show($('bar'), 1);
}
window.DUR = DUR; window.MARK = tEnd; window.seek = seek; seek(0); window.ready = true;
if (!q.has('capture')) { const hold = q.get('t'), t0 = performance.now(); if (hold) seek(+hold); else (function loop() { seek(((performance.now() - t0) / 1000) % DUR); requestAnimationFrame(loop); })(); }
