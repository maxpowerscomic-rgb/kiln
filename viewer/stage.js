/**
 * The 3D stage: shows an item (and its reference), plays its effects, replays its
 * build line by line, and records that replay as a video.
 */
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { attachFx } from '../src/fx/runtime.js';
import { studioEnvironment } from '../src/fx/env.js';
import { applyToon, wantsToon, inkPiece } from '../src/fx/toon.js';
import { kilnBreak } from '../runtime/kiln-break.js';

export function createStage(canvas) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(Math.min(2, devicePixelRatio));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x2a2e34);
  scene.environment = studioEnvironment(renderer); scene.environmentIntensity = 0.5;
  const camera = new THREE.PerspectiveCamera(30, 1, 0.01, 200);
  const controls = new OrbitControls(camera, canvas); controls.enableDamping = true;

  // Same studio as the contact sheets, so what you see here matches what the agents see.
  scene.add(new THREE.HemisphereLight(0xe8f0ff, 0x6a6258, 1.0));
  const key = new THREE.DirectionalLight(0xfff1dc, 2.4); key.castShadow = true; key.shadow.mapSize.set(2048, 2048); key.shadow.bias = -0.0004; key.shadow.normalBias = 0.01;
  const fill = new THREE.DirectionalLight(0xbfd4ff, 0.7);
  const floor = new THREE.Mesh(new THREE.CircleGeometry(1, 64), new THREE.ShadowMaterial({ opacity: 0.3 }));
  floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true;
  scene.add(key, key.target, fill, floor);
  let grid = null;

  const loader = new GLTFLoader(), stageGroup = new THREE.Group(); scene.add(stageGroup);
  const S = { ours: null, ref: null, clay: null, fx: null, mode: 'side', wire: false, fxOn: true, hover: null, picked: null, timeline: null, step: -1, token: 0 };
  const isFxLayer = (o) => o.userData.kilnFxLayer || o.userData.kilnOutline;
  const partMeshes = () => { const m = []; S.ours?.traverse((o) => o.isMesh && !isFxLayer(o) && o.userData.kilnPieceOf === undefined && m.push(o)); return m; };
  const realBox = (m) => { const b = new THREE.Box3(); m.updateMatrixWorld(true); m.traverse((o) => { if (o.isMesh && !isFxLayer(o) && !(S.clay && isUnder(o, S.clay))) b.expandByObject(o); }); return b; };

  /** Only the parts that change are touched, so nothing flashes while the same parts stay named; a reloaded model gets the outline again. */
  function followParts(names) {
    const want = new Set([].concat(names || [])); S.followNames = [...want]; S.followLines ||= new Map();
    for (const [m, l] of S.followLines) if (!want.has(m.name) || !m.parent) { m.remove(l); l.geometry.dispose(); S.followLines.delete(m); }
    for (const m of partMeshes()) if (want.has(m.name) && !S.followLines.has(m) && m.geometry) {
      const l = new THREE.LineSegments(new THREE.EdgesGeometry(m.geometry, 35), followMat); l.raycast = () => {}; l.userData.kilnFollow = true; l.renderOrder = 2;
      m.add(l); S.followLines.set(m, l);
    }
  }
  async function load({ glb, ref, timeline, keepView = false }) {
    const token = ++S.token, bust = (u) => u + (u.includes('?') ? '&' : '?') + 't=' + Date.now();
    const get = (u) => (u ? loader.loadAsync(u).then((g) => g.scene).catch(() => null) : null), whole = (u) => (u ? loader.loadAsync(u).catch(() => null) : null);
    const [oursG, refM, tl] = await Promise.all([whole(glb && bust(glb)), get(ref), timeline ? fetch(bust(timeline)).then((r) => (r.ok ? r.json() : null)).catch(() => null) : null]);
    if (token !== S.token) return;
    const ours = oursG?.scene || null;
    if (S.ours) kilnBreak.repair(S.ours);            // sweep up the last model's pieces
    S.fx?.dispose(); stageGroup.clear();
    Object.assign(S, { ours, ref: refM, clay: null, timeline: tl, step: -1, hover: null, picked: null });
    for (const m of [ours, refM]) if (m) { if (wantsToon(m)) applyToon(m); m.traverse((o) => { if (o.isMesh && !o.userData.kilnOutline) { o.castShadow = o.receiveShadow = true; o.userData.base = o.material; } }); stageGroup.add(m); }
    if (refM) refM.userData.isRef = true;
    if (tl?.hasShapes && ours) {
      S.clay = await get(bust(timeline.replace('.json', '.glb')));
      if (token !== S.token) return;
      if (S.clay) { S.clay.traverse((o) => { if (o.isMesh) { o.castShadow = o.receiveShadow = true; o.visible = false; } }); ours.add(S.clay); }
    }
    S.fx = ours ? attachFx(ours) : null; S.fx?.setVisible(S.fxOn);
    for (const l of S.followLines?.values() || []) l.geometry.dispose(); S.followLines = new Map(); if (S.followNames?.length) followParts(S.followNames);
    S.canBreak = !!(ours && kilnBreak.adopt(ours, oursG));            // a breakable item carries its pieces in the same file
    // movable parts: remember each joint, and carry over how far it was open
    const was = S.joints || {}; S.joints = {}; S.state = null; S.stateFrom = null;
    ours?.traverse((o) => { if (o.userData?.kilnJoint) S.joints[o.name] = { node: o, ...o.userData.kilnJoint, t: 0 }; });
    layout(!keepView);
    for (const [n, j] of Object.entries(was)) if (S.joints[n] && j.t && j.type !== 'spin') setJoint(n, j.t);
  }

  function layout(frame) {
    const { ours, ref } = S, mode = S.solo ? 'ours' : S.mode;
    const place = (m, x) => { m.position.set(0, 0, 0); const b = realBox(m), c = b.getCenter(new THREE.Vector3()); m.position.set(x - c.x, -b.min.y, -c.z); return b; };
    const width = (m) => (m ? (m.position.set(0, 0, 0), realBox(m).getSize(new THREE.Vector3()).x) : 0);
    const w = Math.max(width(ours), width(ref)), gap = w * 0.6 + 0.02, side = mode === 'side' && ref;
    if (ours) place(ours, side ? -(w / 2 + gap / 2) : 0);
    if (ref) { ref.visible = mode !== 'ours'; place(ref, side ? w / 2 + gap / 2 : 0); if (ours && mode === 'overlay') ref.position.copy(ours.position); }
    applyMaterials();
    const all = new THREE.Box3(); for (const m of [ours, ref]) if (m && m.visible) all.union(realBox(m));
    if (all.isEmpty()) all.set(new THREE.Vector3(-0.5, 0, -0.5), new THREE.Vector3(0.5, 1, 0.5));
    const r = all.getSize(new THREE.Vector3()).length() / 2 || 1;
    S.radius = r; S.center = all.getCenter(new THREE.Vector3());
    floor.scale.setScalar(r * 3);
    key.position.set(-0.6, 1.0, 0.8).multiplyScalar(r * 6); const sc = key.shadow.camera; sc.left = sc.bottom = -r * 2; sc.right = sc.top = r * 2; sc.far = r * 20; sc.updateProjectionMatrix();
    fill.position.set(1, 0.4, -0.6).multiplyScalar(r * 6);
    if (grid) scene.remove(grid);
    grid = new THREE.GridHelper(r * 6, 24, 0x3a4048, 0x30353c); grid.position.y = -0.0005; scene.add(grid);
    if (frame) frameView();
  }
  function frameView(az = 0.6, margin = 1.02) {
    const r = S.radius, c = S.center, vh = THREE.MathUtils.degToRad(camera.fov / 2), hh = Math.atan(Math.tan(vh) * camera.aspect);
    // leave room for whatever covers the bottom of the stage, so the whole model fits in the part you can see
    const ch = canvas.parentElement.clientHeight || 1, free = S.recording ? 1 : 1 - Math.min(0.6, (S.inset || 0) / ch);
    const dist = (r / Math.sin(Math.min(vh, hh))) * margin / free;
    controls.target.copy(c);
    camera.position.copy(c).add(new THREE.Vector3(Math.sin(az) * 0.92, 0.38, Math.cos(az) * 0.92).multiplyScalar(dist));
    camera.near = dist / 200; camera.far = dist * 20; camera.updateProjectionMatrix(); camera.lookAt(c);
  }

  const ghost = new THREE.MeshBasicMaterial({ color: 0xf0a04b, transparent: true, opacity: 0.28, depthWrite: false });
  const followMat = new THREE.LineBasicMaterial({ color: 0x2fa8ff, transparent: true, opacity: 0.85, depthWrite: false });
  const ghostWire = new THREE.MeshBasicMaterial({ color: 0xffc27a, wireframe: true, transparent: true, opacity: 0.35 });
  function applyMaterials() {
    for (const m of [S.ours, S.ref]) if (m) m.traverse((o) => {
      if (!o.isMesh || isFxLayer(o) || !o.userData.base || o.userData.kilnHidden) return;
      o.material = o.userData.base;
      if (m.userData.isRef && S.mode === 'overlay') { o.material = S.wire ? ghostWire : ghost; o.castShadow = false; return; }
      o.castShadow = true;
      if (S.wire) { o.material = o.userData.base.clone(); o.material.wireframe = true; }
      if (S.hover?.has?.(o) || o === S.picked) { o.material = o.userData.base.clone(); o.material.emissive = new THREE.Color(0xf0a04b); o.material.emissiveIntensity = 0.35; o.material.emissiveMap = null; }
    });
  }

  // ---------------------------------------------------------------- build replay
  /** Show the model as it stood after replay step i (-1 or past the end = finished model). */
  function setStep(i) {
    const tl = S.timeline; if (!tl || !S.ours) return;
    const done = i < 0 || i >= tl.states.length, st = done ? null : tl.states[i];
    S.step = done ? -1 : i;
    for (const m of partMeshes()) if (!S.clay || !isUnder(m, S.clay)) m.visible = done || st.parts.includes(m.name);
    S.clay?.traverse((o) => { if (o.isMesh) o.visible = !done && st.wip.includes(+o.name.slice(1)); });
    S.fx?.setVisible(S.fxOn && (done || st.fx > 0));
  }
  const isUnder = (o, root) => { for (let p = o.parent; p; p = p.parent) if (p === root) return true; return false; };

  /**
   * Record the replay as a video. Draws the 3D view plus the code (current line lit) onto a
   * 1280x720 canvas and captures that. Returns a Blob when the replay has played through.
   */
  async function record({ title, onProgress }) {
    const tl = S.timeline; if (!tl) throw new Error('This item has no build replay yet');
    const W = 1280, H = 720, cv = document.createElement('canvas'); cv.width = W; cv.height = H;
    const ctx = cv.getContext('2d');
    const mime = ['video/mp4;codecs=avc1', 'video/webm;codecs=vp9', 'video/webm'].find((m) => MediaRecorder.isTypeSupported(m));
    const rec = new MediaRecorder(cv.captureStream(30), { mimeType: mime, videoBitsPerSecond: 8e6 }), chunks = [];
    rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    const steps = tl.states.length, per = Math.max(350, Math.min(900, 9000 / Math.max(1, steps))), tail = 3200;
    const total = steps * per + tail, wasSpin = controls.autoRotate; controls.autoRotate = false;
    const t0 = performance.now(), az0 = 0.6;
    const before = { w: canvas.width, h: canvas.height, aspect: camera.aspect, ratio: renderer.getPixelRatio() };
    renderer.setPixelRatio(1); renderer.setSize(W, H, false); camera.aspect = W / H; camera.setViewOffset(W, H, -230, 0, W, H); camera.updateProjectionMatrix();
    S.recording = (now) => {
      const t = Math.max(0, now - t0), i = Math.min(steps, Math.floor(t / per));
      if ((i < steps ? i : -1) !== S.step) setStep(i);
      frameView(az0 + (t / total) * Math.PI * 1.2, 1.7);
      renderer.render(scene, camera);
      ctx.drawImage(canvas, 0, 0, W, H);
      // code panel
      const line = i < steps ? tl.states[i].line : null, rows = 24, lh = 22, first = Math.max(0, Math.min(tl.source.length - rows, (line || tl.source.length) - Math.floor(rows / 2)));
      ctx.fillStyle = 'rgba(18,20,23,0.88)'; ctx.fillRect(24, 84, 470, rows * lh + 24);
      ctx.font = '13px ui-monospace, Menlo, monospace'; ctx.textBaseline = 'middle';
      for (let r = 0; r < rows && first + r < tl.source.length; r++) {
        const n = first + r + 1, y = 84 + 12 + r * lh + lh / 2, on = n === line;
        if (on) { ctx.fillStyle = 'rgba(240,160,75,0.28)'; ctx.fillRect(24, y - lh / 2, 470, lh); }
        ctx.fillStyle = on ? '#ffd9a8' : '#59616b'; ctx.fillText(String(n).padStart(3), 34, y);
        ctx.fillStyle = on ? '#ffffff' : '#aeb6bf'; ctx.fillText(tl.source[first + r].replace(/\t/g, '  ').slice(0, 54), 70, y);
      }
      ctx.font = '600 26px -apple-system, Helvetica, sans-serif'; ctx.fillStyle = '#fff'; ctx.fillText(title, 24, 44);
      ctx.font = '14px -apple-system, Helvetica, sans-serif'; ctx.fillStyle = '#f0a04b';
      ctx.fillText(i < steps ? `step ${i + 1} of ${steps}` : 'finished', 24, 70);
      ctx.fillStyle = '#8d96a0'; ctx.textAlign = 'right'; ctx.fillText('made in Kiln', W - 24, H - 24); ctx.textAlign = 'left';
      onProgress?.(Math.min(1, t / total));
      return t >= total;
    };
    rec.start();
    await new Promise((resolve) => (S.recordDone = resolve));
    S.recording = null; rec.stop(); controls.autoRotate = wasSpin;
    camera.clearViewOffset(); camera.aspect = before.aspect; renderer.setPixelRatio(before.ratio); S.recording = null; resize(); frameView();
    await new Promise((r) => (rec.onstop = r));
    setStep(-1);
    return { blob: new Blob(chunks, { type: mime }), ext: mime.startsWith('video/mp4') ? 'mp4' : 'webm' };
  }

  // ---------------------------------------------------------------- movable parts
  const jq = new THREE.Quaternion(), jv = new THREE.Vector3();
  function setJoint(name, t) {
    const j = S.joints?.[name]; if (!j) return;
    j.t = t; const amount = j.type === 'spin' ? 360 * t : j.range[0] + (j.range[1] - j.range[0]) * t;
    if (j.type === 'slide') j.node.position.set(...(j.rest || j.pivot)).addScaledVector(jv.set(...j.axis), amount);
    else j.node.quaternion.copy(jq.setFromAxisAngle(jv.set(...j.axis), (amount * Math.PI) / 180));
  }
  /** Show a named state: joints ease there, spin parts turn, glowing parts brighten or go dark, hidden parts hide. null clears it. */
  function setState(s) {
    S.state = s || null; S.stateT = 0;
    S.stateFrom = Object.fromEntries(Object.entries(S.joints || {}).map(([n, j]) => [n, j.t]));
    for (const m of partMeshes()) {
      if (S.clay && isUnder(m, S.clay)) continue;                  // the replay's work-in-progress shapes stay hidden
      m.visible = !(s?.hide || []).includes(m.name);
      const mat = m.userData.base; if (!mat?.emissive) continue;
      mat.userData.glow0 ??= mat.emissiveIntensity ?? 1; mat.emissiveIntensity = mat.userData.glow0 * (s ? s.glow?.[m.name] ?? 1 : 1);
    }
    applyMaterials();
  }
  function playState(dt) {
    if (!S.state && !S.stateFrom) return;
    S.stateT = Math.min(1, (S.stateT || 0) + dt / 0.45); const k = S.stateT * S.stateT * (3 - 2 * S.stateT);
    for (const [n, j] of Object.entries(S.joints || {})) {
      if (j.type === 'spin') { const sp = S.state?.spin?.[n] || 0; if (sp) setJoint(n, j.t + dt * sp); }
      else if (S.stateT <= 1 && S.stateFrom) setJoint(n, (S.stateFrom[n] || 0) + ((S.state?.joints?.[n] ?? 0) - (S.stateFrom[n] || 0)) * k);
    }
    if (S.stateT >= 1 && !S.state) S.stateFrom = null;
  }
  /** While on, every hinge and slide opens and closes in turn and every spin part turns. */
  function playJoints(dt) {
    if (!S.demo) return;
    S.demoT = (S.demoT || 0) + dt;
    const moving = Object.entries(S.joints).filter(([, j]) => j.type !== 'spin');
    moving.forEach(([n], i) => { const ph = ((S.demoT / 2.4 - i * 0.18) % 2 + 2) % 2, k = ph < 1 ? ph : 2 - ph, c = Math.min(1, Math.max(0, k * 1.6 - 0.3)); setJoint(n, c * c * (3 - 2 * c)); });
    for (const [n, j] of Object.entries(S.joints)) if (j.type === 'spin') setJoint(n, j.t + dt * 0.7);
  }

  // ---------------------------------------------------------------- breaking
  // Pieces fly with Rapier when it is installed beside Kiln (the physics the mech game uses), else with Kiln's own light bodies.
  const phys = { world: null, acc: 0 };
  kilnBreak.setup({ scene, decorate: inkPiece, linger: Infinity, maxBodies: 160 });      // in the app the rubble stays until Repair
  const wantBuiltIn = new URLSearchParams(location.search).get('physics') === 'built-in';       // add ?physics=built-in to the address to see the fallback
  if (!wantBuiltIn) import('kiln-rapier').then(async (m) => {
    const R = m.default?.init ? m.default : m; if (!R?.init) return;
    await R.init();
    const world = new R.World({ x: 0, y: -9.81, z: 0 });
    world.createCollider(R.ColliderDesc.cuboid(300, 0.5, 300).setTranslation(0, -0.5, 0).setFriction(0.9));       // the studio floor
    phys.world = world; kilnBreak.setup({ rapier: R, world });
  }).catch(() => { /* not installed: the built-in bodies are used */ });
  function stepBreak(dt) {
    if (phys.world) { phys.acc = Math.min(phys.acc + dt, 0.1); while (phys.acc >= 1 / 60) { phys.world.step(); phys.acc -= 1 / 60; } }
    kilnBreak.update(dt);
  }

  // ---------------------------------------------------------------- picking
  const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
  function pick(clientX, clientY) {
    if (!S.ours) return null;
    const rect = canvas.getBoundingClientRect();
    ndc.set(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    const hit = ray.intersectObjects(partMeshes().filter((m) => m.visible && (!S.clay || !isUnder(m, S.clay))), false)[0];
    if (!hit) return null;
    return { part: hit.object.name, mesh: hit.object, point: S.ours.worldToLocal(hit.point.clone()).toArray().map((v) => +v.toFixed(4)), camera: camera.position.toArray().map((v) => +v.toFixed(3)) };
  }

  // Whatever covers the bottom of the stage (the job card, the edit box) pushes the picture up, so the model stays in view.
  function applyInset() { const r = canvas.parentElement.getBoundingClientRect(); if (!r.width || S.recording) return; const px = Math.min(S.inset || 0, r.height * 0.6); if (px > 4) camera.setViewOffset(r.width, r.height, 0, px / 2, r.width, r.height); else camera.clearViewOffset(); camera.updateProjectionMatrix(); }
  function resize() { const r = canvas.parentElement.getBoundingClientRect(); if (!r.width) return; renderer.setSize(r.width, r.height, false); camera.aspect = r.width / r.height; camera.updateProjectionMatrix(); applyInset(); }
  new ResizeObserver(resize).observe(canvas.parentElement);
  // Name tags pinned above each model in the scene, so they stay on the right model as the view turns.
  const tagEls = ['ours', 'ref'].map((k) => { const d = document.createElement('div'); d.className = 'tag3d'; d.hidden = true; canvas.parentElement.appendChild(d); return [k, d]; });
  S.tags = {};
  const tmpBox = new THREE.Box3(), tmpV = new THREE.Vector3();
  function placeTags() {
    const rect = canvas.getBoundingClientRect(), host = canvas.parentElement.getBoundingClientRect();
    for (const [k, el] of tagEls) {
      const m = S[k], text = S.tags[k];
      if (!m || !m.visible || !text || S.mode !== 'side' || S.solo) { el.hidden = true; continue; }
      tmpBox.setFromObject(m); tmpBox.getCenter(tmpV); tmpV.y = tmpBox.max.y + S.radius * 0.06;
      tmpV.project(camera);
      if (tmpV.z > 1) { el.hidden = true; continue; }
      el.hidden = false; if (el.textContent !== text) el.textContent = text;
      el.style.left = `${rect.left - host.left + (tmpV.x * 0.5 + 0.5) * rect.width}px`; el.style.top = `${rect.top - host.top + (-tmpV.y * 0.5 + 0.5) * rect.height}px`;
    }
  }
  const clock = new THREE.Clock();
  renderer.setAnimationLoop((now) => {
    const dt = Math.min(0.1, clock.getDelta());
    S.fx?.update(dt); playJoints(dt); if (!S.demo) playState(dt); stepBreak(dt);
    if (S.recording) { if (S.recording(now)) { const d = S.recordDone; S.recordDone = null; d?.(); } return; }
    controls.update(); renderer.render(scene, camera); placeTags();
  });

  return {
    load, pick,
    /** Labels that follow each model: { ours: 'this version', ref: 'v1' }. */
    setTags(tags) { S.tags = tags || {}; },
    setState, setJoint, get jointNames() { return Object.keys(S.joints || {}); }, jointValue: (n) => S.joints?.[n]?.t || 0,
    /** Open and close every movable part in a loop (true), or put them all back (false). */
    demoJoints(on) { S.demo = !!on; S.demoT = 0; if (!on) for (const n of Object.keys(S.joints || {})) setJoint(n, 0); },
    get demoOn() { return !!S.demo; },
    /** Breakable items: hit the model under the pointer, break all of it, or mend it. */
    get canBreak() { return !!S.canBreak; }, get physics() { return kilnBreak.physics; },
    get left() { return S.ours && S.canBreak ? kilnBreak.left(S.ours) : 1; }, get rubble() { return kilnBreak.bodies; },
    breakAt(clientX, clientY, force = 1) {
      if (!S.ours || !S.canBreak) return null;
      const rect = canvas.getBoundingClientRect(); ndc.set(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1); ray.setFromCamera(ndc, camera);
      const h = kilnBreak.pick(S.ours, ray); if (!h) return null;
      return kilnBreak.hit(S.ours, { point: h.point, direction: ray.ray.direction, force });
    },
    shatter(force = 1.5) { return S.ours && S.canBreak ? kilnBreak.shatter(S.ours, { force }) : null; },
    /** The model on the stage (for tools and tests). */
    get model() { return S.ours; },
    repair() { if (S.ours) kilnBreak.repair(S.ours); applyMaterials(); },
    setMode(m) { S.mode = m; layout(true); },
    setWire(v) { S.wire = v; applyMaterials(); },
    setSpin(v) { controls.autoRotate = v; },
    setFx(v) { S.fxOn = v; S.fx?.setVisible(v && S.step < 0); },
    resetView() { layout(true); },
    /** Light up one part, or several (an array of names). */
    /** F-620: a faint outline (edge lines, cool blue, unlike the orange hover glow) on the parts the builder is working on. */
    follow: followParts,
    highlight(names) { const want = new Set([].concat(names || [])); S.hover = want.size ? new Set(partMeshes().filter((m) => want.has(m.name))) : null; applyMaterials(); },
    partNames() { return partMeshes().map((m) => m.name); },
    select(mesh) { S.picked = mesh; applyMaterials(); },
    get hasRef() { return !!S.ref; }, get hasFx() { return !!(S.fx && S.fx.count); }, get timeline() { return S.timeline; }, get step() { return S.step; },
    setStep, record,
    setInset(px) { if (Math.abs((S.inset || 0) - px) < 6) return; S.inset = px; applyInset(); },
    /** Preview changed settings on effect number i (the order they appear in the asset). */
    tweakFx(i, settings) {
      if (!S.ours) return; const nodes = []; S.ours.traverse((o) => o.userData?.kilnFx && nodes.push(o));
      const n = nodes[i]; if (!n) return;
      n.userData.kilnFxBase ||= { ...n.userData.kilnFx }; n.userData.kilnFx = { ...n.userData.kilnFxBase, ...settings };
      S.fx?.dispose(); S.fx = attachFx(S.ours); S.fx.setVisible(S.fxOn);
    },
    /** Replay shows our model alone (no reference), so the build is the only thing on stage. */
    setSolo(v) { S.solo = v; layout(true); },
    thumbnail() { renderer.render(scene, camera); const t = document.createElement('canvas'); t.width = 240; t.height = 180; const k = Math.max(240 / canvas.width, 180 / canvas.height); t.getContext('2d').drawImage(canvas, (240 - canvas.width * k) / 2, (180 - canvas.height * k) / 2, canvas.width * k, canvas.height * k); return t.toDataURL('image/jpeg', 0.7); },
  };
}
