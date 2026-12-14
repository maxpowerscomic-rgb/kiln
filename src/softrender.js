/**
 * A small software renderer for skinned Kiln models: no browser, no GPU. Orthographic views, a z-buffer, flat
 * Lambert shading from one light fixed to the camera plus ambient, colours from the material (palette atlas at each
 * vertex's UV), a ground line at y = 0 and, if asked, the skeleton drawn over the model. Used by `kiln motion --quick`
 * for quick motion sheets and posed frames, while the browser renderer is unavailable or too heavy.
 *
 *   const m = await loadRig('out/kit_human.rig.glb');
 *   const png = quickSheet(m, { clip: 'walk', views: ['front', 'side', '3/4'], frames: 10, checks });   // a PNG Buffer
 *   const one = poseSheet(m, { forearm_l: [-90, 0, 0] });                                                // front, side, 3/4
 */
import * as THREE from 'three';
import { PNG } from 'pngjs';
import { restPose, clipPose, turnPose, worldOf, skin, jointPositions } from './rigsample.js';

/** Camera bases: right, up, toward the viewer. Character faces +Z; its left (+X) is on the right in the front view. */
const VIEWS = {
  profile: [[0,0,1],[0,1,0],[-1,0,0]],
  plan: [[0,0,1],[1,0,0],[0,1,0]],
  front: [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
  back: [[-1, 0, 0], [0, 1, 0], [0, 0, -1]],
  side: [[0, 0, -1], [0, 1, 0], [1, 0, 0]],                      // from the character's left: it faces screen left
  '3/4': [[Math.SQRT1_2, 0, -Math.SQRT1_2], [0, 1, 0], [Math.SQRT1_2, 0, Math.SQRT1_2]],
};
export const VIEW_NAMES = Object.keys(VIEWS);
const BG = [34, 36, 42], GROUND = [120, 124, 132], BONE = [255, 214, 64], LIGHT = new THREE.Vector3(-0.45, 0.65, 0.6).normalize();

/** An RGB canvas with helpers (exported for tests and other sheets). */
export function canvas(w, h, bg = BG) {
  const data = Buffer.alloc(w * h * 4);
  for (let i = 0; i < w * h; i++) data.set([bg[0], bg[1], bg[2], 255], i * 4);
  const set = (x, y, c) => { x |= 0; y |= 0; if (x < 0 || y < 0 || x >= w || y >= h) return; const k = (y * w + x) * 4; data[k] = c[0]; data[k + 1] = c[1]; data[k + 2] = c[2]; };
  const rect = (x, y, rw, rh, c) => { for (let j = 0; j < rh; j++) for (let i = 0; i < rw; i++) set(x + i, y + j, c); };
  const line = (x0, y0, x1, y1, c) => { const n = Math.max(1, Math.ceil(Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0)))); for (let i = 0; i <= n; i++) set(x0 + ((x1 - x0) * i) / n, y0 + ((y1 - y0) * i) / n, c); };
  return { w, h, data, set, rect, line, text: (x, y, s, c, sc = 1) => drawText({ set }, x, y, s, c, sc) };
}

/**
 * Draw one frame into canvas `cv` at cell (ox, oy, cw, ch). pose: from rigsample. o: { view, ppm (pixels per metre),
 * cx (world x or z at the cell's centre, default 0), ground (pixels from the cell top to y = 0), skeleton, ss (supersampling) }.
 * Returns { joints: [[sx, sy]] } screen positions of the joints in canvas pixels.
 */
export function drawFrame(cv, m, pose, { view = 'front', ppm, ground, ox = 0, oy = 0, cw, ch, skeleton = false, ss = 2, cx = 0, mode = "shaded", phase = 0, rigid = false }) {   // cx: the screen-right offset (metres) at the cell's centre
  const [R, U, F] = VIEWS[view].map((v) => new THREE.Vector3(...v)), W = worldOf(m, pose), P = rigid ? m.meshes.map(me=>me.pos) : skin(m, W);
  const w = cw * ss, h = ch * ss, s = ppm * ss, g = ground * ss, col = new Float32Array(w * h * 3), z = new Float32Array(w * h).fill(-Infinity);
  for (let i = 0; i < w * h; i++) col.set([BG[0], BG[1], BG[2]], i * 3);
  const proj = (x, y, zz) => [w / 2 + s * (x * R.x + y * R.y + zz * R.z - cx), g - s * (x * U.x + y * U.y + zz * U.z), x * F.x + y * F.y + zz * F.z];
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), n = new THREE.Vector3();
  m.meshes.forEach((me, mi) => {
    const pos = P[mi], idx = me.idx, sp = new Float32Array((pos.length / 3) * 3);
    for (let v = 0; v < pos.length / 3; v++) sp.set(proj(pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]), v * 3);
    for (let t = 0; t < idx.length; t += 3) {
      const i0 = idx[t], i1 = idx[t + 1], i2 = idx[t + 2];
      a.fromArray(pos, i0 * 3); b.fromArray(pos, i1 * 3); c.fromArray(pos, i2 * 3);
      n.subVectors(b, a).cross(c.clone().sub(a)); const len = n.length(); if (len < 1e-12) continue; n.divideScalar(len);
      const facing = n.dot(F); if (facing <= 0) continue;                                   // closed meshes: skip faces turned away
      const lam = Math.max(0, n.x * (LIGHT.x * R.x + LIGHT.y * U.x + LIGHT.z * F.x) + n.y * (LIGHT.x * R.y + LIGHT.y * U.y + LIGHT.z * F.y) + n.z * (LIGHT.x * R.z + LIGHT.y * U.z + LIGHT.z * F.z));
      const shade = 0.35 + 0.75 * lam;
      const X0 = sp[i0 * 3], Y0 = sp[i0 * 3 + 1], Z0 = sp[i0 * 3 + 2], X1 = sp[i1 * 3], Y1 = sp[i1 * 3 + 1], Z1 = sp[i1 * 3 + 2], X2 = sp[i2 * 3], Y2 = sp[i2 * 3 + 1], Z2 = sp[i2 * 3 + 2];
      const area = (X1 - X0) * (Y2 - Y0) - (X2 - X0) * (Y1 - Y0); if (Math.abs(area) < 1e-9) continue;
      const minX = Math.max(0, Math.floor(Math.min(X0, X1, X2))), maxX = Math.min(w - 1, Math.ceil(Math.max(X0, X1, X2))), minY = Math.max(0, Math.floor(Math.min(Y0, Y1, Y2))), maxY = Math.min(h - 1, Math.ceil(Math.max(Y0, Y1, Y2)));
      const C = me.colors;
      for (let y = minY; y <= maxY; y++) for (let x = minX; x <= maxX; x++) {
        const px = x + 0.5, py = y + 0.5;
        const w0 = ((X1 - px) * (Y2 - py) - (X2 - px) * (Y1 - py)) / area, w1 = ((X2 - px) * (Y0 - py) - (X0 - px) * (Y2 - py)) / area, w2 = 1 - w0 - w1;
        if (w0 < -1e-6 || w1 < -1e-6 || w2 < -1e-6) continue;
        const d = w0 * Z0 + w1 * Z1 + w2 * Z2, k = y * w + x; if (d <= z[k]) continue;
        z[k] = d;
        if (mode === 'silhouette' || mode === 'reflection') {
          let value = 239;
          if (mode === 'reflection') {
            const normals = me.normals;
            const dot = i => normals[i*3]*U.x + normals[i*3+1]*U.y + normals[i*3+2]*U.z;
            const ny = normals ? w0*dot(i0)+w1*dot(i1)+w2*dot(i2) : n.dot(U);
            value = 109 + 101*Math.cos(22*ny+phase);
          }
          col[k*3] = col[k*3+1] = col[k*3+2] = value;
          continue;
        }
        if(mode==='studio'){
          // Approximate a photographic sweep with two strip lights reflected
          // around the interpolated normal. Operate in camera coordinates.
          const ns=me.normals;
          const axis=j=>ns?w0*ns[3*i0+j]+w1*ns[3*i1+j]+w2*ns[3*i2+j]:n.getComponent(j);
          const nx=axis(0),ny=axis(1),nz=axis(2),length=Math.hypot(nx,ny,nz)||1;
          const dot=v=>(nx*v.x+ny*v.y+nz*v.z)/length;
          const X=dot(R),Y=dot(U),Z=Math.max(0,Math.min(1,dot(F)));
          const rx=2*Z*X+.68*(px/w-.5),ry=2*Z*Y+.95*(.5-py/h),rz=2*Z*Z-1;
          const rough=Math.max(.04,Math.min(1,me.rough??.52)),metal=Math.max(0,Math.min(1,me.metal??0));
          const strip=(x,y,width,height)=>Math.exp(-(((rx-x)/(width+rough*.4))**2+((ry-y)/(height+rough*.25))**2));
          const key=strip(-.24,.29,.065,.78),fill=strip(.45,.54,.52,.09);
          const panel=(key*2.8+fill*1.6)*(1-rough*.84)*Math.max(0,Math.min(1,rz+.5));
          const env=.09+.26*(ry+1)+.32*Math.tanh(ry/(.08+rough*.44))+panel;
          const diffuse=.31+.14*Y+.68*Math.max(0,X*LIGHT.x+Y*LIGHT.y+Z*LIGHT.z);
          const fresnel=(1-Z)**5*(1-rough*.65);
          for(let q=0;q<3;q++){
            const base=(w0*C[i0*3+q]+w1*C[i1*3+q]+w2*C[i2*3+q])**2.2;
            const spec=.045*(1-metal)+base*metal;
            const light=base*diffuse*(1-metal)+env*(spec+(1-spec)*fresnel);
            const mapped=light>.8?1-.2*Math.exp(-5*(light-.8)):Math.max(0,light);
            col[k*3+q]=255*mapped**(1/2.2);
          }
          continue;
        }
        for (let q = 0; q < 3; q++) col[k * 3 + q] = Math.min(255, 255 * shade * (w0 * C[i0 * 3 + q] + w1 * C[i1 * 3 + q] + w2 * C[i2 * 3 + q]));
      }
    }
  });
  // down-sample into the canvas
  for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) {
    const acc = [0, 0, 0];
    for (let j = 0; j < ss; j++) for (let i = 0; i < ss; i++) { const k = ((y * ss + j) * w + x * ss + i) * 3; acc[0] += col[k]; acc[1] += col[k + 1]; acc[2] += col[k + 2]; }
    cv.set(ox + x, oy + y, acc.map((v) => v / (ss * ss)));
  }
  cv.line(ox, oy + ground, ox + cw - 1, oy + ground, GROUND);
  const J = jointPositions(W).map(([x, y, zz]) => { const [sx, sy] = proj(x, y, zz); return [ox + sx / ss, oy + sy / ss]; });
  if (skeleton) m.joints.forEach((j, i) => { if (j.parent >= 0 && m.joints[j.parent].parent >= 0) cv.line(...J[j.parent], ...J[i], BONE); });
  return { joints: J };
}

/** Pixels per metre and ground row that fit the model (rest pose plus the clip's frames) in a cell. */
function fit(m, poses, cw, ch, views) {
  let lo = 0, hi = 0.01, wide = 0.01;
  for (const p of poses) for (const pos of skin(m, worldOf(m, p))) for (let i = 0; i < pos.length; i += 3) {
    lo = Math.min(lo, pos[i + 1]); hi = Math.max(hi, pos[i + 1]);
    for (const v of views) { const [R] = VIEWS[v]; wide = Math.max(wide, Math.abs(pos[i] * R[0] + pos[i + 1] * R[1] + pos[i + 2] * R[2])); }
  }
  const ppm = Math.min((ch - 26) / (hi - lo), (cw - 8) / (2 * wide));
  return { ppm, ground: Math.round(8 + hi * ppm) };
}

/**
 * A quick motion sheet: `frames` + 1 even times through the clip across, one row per view, the same scale and ground
 * line in every cell, the time in ms under each frame, bars under a planted foot (clip contacts), and one line per
 * check at the top ({ name, pass, text } from src/motioncheck.js). Returns a PNG Buffer.
 */
export function quickSheet(m, { clip, views = ['front', 'side', '3/4'], frames, cw = 160, ch = 220, checks = [], skeleton = false, title } = {}) {
  const c = m.clips[clip]; if (!c) throw new Error(`no clip "${clip}" (clips: ${Object.keys(m.clips).join(', ') || 'none'})`);
  const D = c.duration, n = frames || Math.max(8, Math.min(12, Math.round(D / 0.12)));
  // even times, plus a frame at every event (hit, land, footsteps) so the moment itself is on the sheet
  const marks = Object.entries(c.extras?.events || {}).flatMap(([name, ts]) => [].concat(ts).map((t) => ({ t: +t, name })));
  const cols = Array.from({ length: n + 1 }, (_, i) => ({ t: (D * i) / n, name: '' }));
  for (const e of marks) { const near = cols.find((q) => Math.abs(q.t - e.t) < D / n / 4); if (near) { near.t = e.t; near.name = near.name ? near.name + ' ' + e.name : e.name; } else cols.push({ ...e }); }
  cols.sort((a, b) => a.t - b.t);
  const times = cols.map((q) => q.t);
  const poses = times.map((t) => clipPose(m, clip, t)), { ppm, ground } = fit(m, [restPose(m), ...poses], cw, ch, views);
  const head = 18 + 8 * Math.max(1, checks.length), cv = canvas(cw * times.length, head + ch * views.length);
  const contacts = c.extras?.contacts || {}, feet = Object.keys(contacts);
  cv.text(4, 4, title || `${m.name} ${clip}: ${Math.round(D * 1000)} MS${c.loop ? ', LOOPS' : ', ONCE'}${c.extras?.rootMotion?.speed ? `, ROOT ${c.extras.rootMotion.speed} M/S` : ''}`, [235, 235, 235]);
  checks.forEach((k, i) => cv.text(4, 14 + i * 8, `${k.pass ? 'PASS' : 'FAIL'} ${k.text}`, k.pass ? [120, 220, 130] : [255, 110, 100]));
  views.forEach((view, r) => times.forEach((t, i) => {
    const ox = i * cw, oy = head + r * ch, { joints } = drawFrame(cv, m, poses[i], { view, ppm, ground, ox, oy, cw, ch, skeleton });
    feet.forEach((f, fi) => {
      if (!(contacts[f] || []).some(([a, b]) => t >= a - 1e-6 && t <= b + 1e-6)) return;
      const j = m.index.get(f); if (j === undefined) return;
      const x = joints[j][0]; cv.rect(Math.round(x - 7), oy + ground + 2, 14, 3, fi % 2 ? [90, 170, 255] : [255, 160, 60]);
    });
    if (r === views.length - 1 || r === 0) cv.text(ox + 4, oy + ch - 9, `${Math.round(t * 1000)}`, [190, 190, 190]);
    if (cols[i].name && r === 0) { cv.text(ox + 4, oy + 12, cols[i].name, [255, 214, 64]); cv.line(ox + 1, oy, ox + 1, oy + ch * views.length - 1, [120, 100, 30]); }
    if (i === 0) cv.text(ox + 4, oy + 3, view.toUpperCase(), [160, 160, 170]);
    cv.line(ox, oy, ox, oy + ch - 1, [52, 54, 62]);
  }));
  return encode(cv);
}

/**
 * Two clips one above the other at the same scale: rows `views` of clip A (top) then of clip B, frames at the same
 * shares of each clip's length, the numeric checks of both at the top (A then B). A PNG Buffer.
 */
export function compareSheet(m, a, b, { views = ['front', 'side'], frames = 10, cw = 150, ch = 210, checksA = [], checksB = [], title } = {}) {
  for (const c of [a, b]) if (!m.clips[c]) throw new Error(`no clip "${c}"`);
  const fr = Array.from({ length: frames + 1 }, (_, i) => i / frames), poses = [a, b].map((c) => fr.map((u) => clipPose(m, c, u * m.clips[c].duration)));
  const { ppm, ground } = fit(m, [restPose(m), ...poses[0], ...poses[1]], cw, ch, views);
  const lines = [...checksA.map((k) => ({ ...k, who: a })), ...checksB.map((k) => ({ ...k, who: b }))], head = 18 + 8 * lines.length;
  const cv = canvas(cw * fr.length, head + ch * views.length * 2 + 6);
  cv.text(4, 4, title || `${m.name}: ${a} (top, ${Math.round(m.clips[a].duration * 1000)} MS) AGAINST ${b} (bottom, ${Math.round(m.clips[b].duration * 1000)} MS); FRAMES AT EVEN SHARES OF EACH`, [235, 235, 235]);
  lines.forEach((k, i) => cv.text(4, 14 + i * 8, `${k.pass ? 'PASS' : 'FAIL'} ${k.who}: ${k.text}`, k.pass ? [120, 220, 130] : [255, 110, 100]));
  [a, b].forEach((c, ci) => views.forEach((view, r) => fr.forEach((u, i) => {
    const ox = i * cw, oy = head + (ci * views.length + r) * ch + (ci ? 6 : 0);
    drawFrame(cv, m, poses[ci][i], { view, ppm, ground, ox, oy, cw, ch });
    if (i === 0) cv.text(ox + 4, oy + 3, `${c} ${view}`.toUpperCase(), ci ? [255, 200, 120] : [160, 200, 255]);
    if (r === views.length - 1) cv.text(ox + 4, oy + ch - 9, `${Math.round(u * m.clips[c].duration * 1000)}`, [190, 190, 190]);
    cv.line(ox, oy, ox, oy + ch - 1, [52, 54, 62]);
  })));
  cv.rect(0, head + views.length * ch, cv.w, 6, [90, 90, 100]);
  return encode(cv);
}

/** One posed frame (rest, or bones turned: { bone: [x, y, z] degrees }) from several views, skeleton drawn. A PNG Buffer. */
export function poseSheet(m, turns = {}, { views = ['front', 'side', '3/4'], cw = 220, ch = 300, title, skeleton = true } = {}) {
  const pose = turnPose(m, turns), { ppm, ground } = fit(m, [restPose(m), pose], cw, ch, views), cv = canvas(cw * views.length, 16 + ch);
  cv.text(4, 4, title || `${m.name}: ${Object.entries(turns).map(([b, v]) => `${b} ${v.join(' ')}`).join(', ') || 'REST'}`, [235, 235, 235]);
  views.forEach((view, i) => { drawFrame(cv, m, pose, { view, ppm, ground, ox: i * cw, oy: 16, cw, ch, skeleton }); cv.text(i * cw + 4, 19, view.toUpperCase(), [160, 160, 170]); });
  return encode(cv);
}

/** The same pose on several models (e.g. rigid and smooth skinning), one row each, same scale. A PNG Buffer. */
export function poseCompare(rows, turns = {}, { views = ['front', 'side', '3/4'], cw = 220, ch = 280 } = {}) {
  const poses = rows.map(([m]) => turnPose(m, turns)), fits = rows.map(([m], i) => fit(m, [restPose(m), poses[i]], cw, ch, views)), ppm = Math.min(...fits.map((f) => f.ppm)), ground = Math.max(...fits.map((f) => f.ground));
  const cv = canvas(cw * views.length, 16 + ch * rows.length);
  cv.text(4, 4, `${rows[0][0].name}: ${Object.entries(turns).map(([b, v]) => `${b} ${v.join(' ')}`).join(', ') || 'REST'}`, [235, 235, 235]);
  rows.forEach(([m, label], r) => views.forEach((view, i) => { drawFrame(cv, m, poses[r], { view, ppm, ground, ox: i * cw, oy: 16 + r * ch, cw, ch }); cv.text(i * cw + 4, 19 + r * ch, `${label} ${view}`.toUpperCase(), [160, 200, 255]); }));
  return encode(cv);
}

/** "forearm_l.x=-90,lower_leg_l.x=90" -> { forearm_l: [-90, 0, 0], lower_leg_l: [90, 0, 0] } */
export function parsePose(s) {
  const out = {};
  for (const part of String(s || '').split(',').map((x) => x.trim()).filter(Boolean)) {
    const m = /^([a-z][a-z0-9_]*)\.([xyz])=(-?\d+(?:\.\d+)?)$/.exec(part);
    if (!m) throw new Error(`--pose: "${part}" is not bone.axis=degrees (e.g. forearm_l.x=-90)`);
    (out[m[1]] ||= [0, 0, 0])['xyz'.indexOf(m[2])] = +m[3];
  }
  return out;
}

/** PNG bytes. A sheet that comes out over `limit` (busy textures compress badly) is written again with fewer colour levels. */
export function encode(cv, limit = 400 * 1024) {
  let out;
  for (const step of [1, 6, 12, 24]) {
    const data = step === 1 ? cv.data : Buffer.from(cv.data.map((v, i) => (i % 4 === 3 ? v : Math.min(255, Math.round(v / step) * step))));
    const png = new PNG({ width: cv.w, height: cv.h }); png.data = data; out = PNG.sync.write(png, { colorType: 2 });
    if (out.length <= limit) break;
  }
  return out;
}

// ---- a 3x5 pixel font (upper case, digits, a little punctuation) ------------------------------------------------
const GLYPHS = {
  0: '###|#.#|#.#|#.#|###', 1: '.#.|##.|.#.|.#.|###', 2: '###|..#|###|#..|###', 3: '###|..#|###|..#|###', 4: '#.#|#.#|###|..#|..#', 5: '###|#..|###|..#|###', 6: '###|#..|###|#.#|###', 7: '###|..#|..#|.#.|.#.', 8: '###|#.#|###|#.#|###', 9: '###|#.#|###|..#|###',
  A: '.#.|#.#|###|#.#|#.#', B: '##.|#.#|##.|#.#|##.', C: '.##|#..|#..|#..|.##', D: '##.|#.#|#.#|#.#|##.', E: '###|#..|##.|#..|###', F: '###|#..|##.|#..|#..', G: '.##|#..|#.#|#.#|.##', H: '#.#|#.#|###|#.#|#.#', I: '###|.#.|.#.|.#.|###', J: '..#|..#|..#|#.#|.#.', K: '#.#|#.#|##.|#.#|#.#', L: '#..|#..|#..|#..|###', M: '#.#|###|###|#.#|#.#',
  N: '##.|#.#|#.#|#.#|#.#', O: '.#.|#.#|#.#|#.#|.#.', P: '##.|#.#|##.|#..|#..', Q: '.#.|#.#|#.#|##.|.##', R: '##.|#.#|##.|#.#|#.#', S: '.##|#..|.#.|..#|##.', T: '###|.#.|.#.|.#.|.#.', U: '#.#|#.#|#.#|#.#|###', V: '#.#|#.#|#.#|#.#|.#.', W: '#.#|#.#|###|###|#.#', X: '#.#|#.#|.#.|#.#|#.#', Y: '#.#|#.#|.#.|.#.|.#.', Z: '###|..#|.#.|#..|###',
  '.': '...|...|...|...|.#.', ',': '...|...|...|.#.|#..', ':': '...|.#.|...|.#.|...', '-': '...|...|###|...|...', _: '...|...|...|...|###', '/': '..#|..#|.#.|#..|#..', '(': '.#.|#..|#..|#..|.#.', ')': '.#.|..#|..#|..#|.#.', '%': '#.#|..#|.#.|#..|#.#', '=': '...|###|...|###|...', '+': '...|.#.|###|.#.|...', '<': '..#|.#.|#..|.#.|..#', '>': '#..|.#.|..#|.#.|#..', ' ': '...|...|...|...|...',
};
function drawText(cv, x, y, s, c, sc = 1) {
  let cx = x;
  for (const ch of String(s).toUpperCase()) {
    const g = GLYPHS[ch] || GLYPHS[' '];
    g.split('|').forEach((row, j) => [...row].forEach((p, i) => { if (p === '#') for (let a = 0; a < sc; a++) for (let b = 0; b < sc; b++) cv.set(cx + i * sc + a, y + j * sc + b, c); }));
    cx += 4 * sc;
  }
}
