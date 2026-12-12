/** A timed test bake of one part at the final texture resolution, with an estimate for the whole asset (docs/textures.md). */
import * as THREE from 'three';
import { PNG } from 'pngjs';
import { canvas, encode } from './softrender.js';

export async function patchBake(file, partName, { view = '3/4' } = {}) {
  const { buildAsset } = await import('./build.js'), built = await buildAsset(file, { timeline: false, breakable: false, draft: true });
  const names = built.parts.map((p) => p.name), p = built.parts.find((x) => x.name === partName);
  if (!p) throw new Error(`pick a part: ${names.join(', ')}`);
  let color, uvName, seconds, estimate, size, how;
  if (p.surf && built.baked) {      // baked surface: the real bake shader, on this part's triangles only, at the asset's own texture size
    const { bakeTextures } = await import('./render.js'), job = built.baked.job, one = job.parts[built.parts.filter((x) => x.surf).indexOf(p)];
    // a tag no real build uses, so a cached result can never pass for a timing
    const t = performance.now(), r = await bakeTextures({ ...job, parts: [one], testRun: Date.now() }, built.baked.data);
    seconds = (performance.now() - t) / 1000; size = job.size;
    const all = job.parts.reduce((n, x) => n + x.count, 0), img = await decodeJpeg(r.color);
    color = img; uvName = 'uv'; estimate = [seconds, seconds * Math.max(1, all / one.count)]; how = 'real surface bake of this part';
  } else {
    const U2 = await import('./uv2.js'); await U2.applyUV2(built, U2.uv2Settings(built.meta) || U2.uv2Settings({ uv2: true }));
    const { bakeWear, wearSettings } = await import('./wear.js'), set = wearSettings(built.meta) || wearSettings({ wear: true });
    const t = performance.now(), w = bakeWear(built, set, { only: partName });
    seconds = (performance.now() - t) / 1000; size = built.uv2.size; uvName = 'uv1';
    const area = (x) => x.tris, all = built.parts.reduce((n, x) => n + area(x), 0);
    estimate = [seconds, seconds * Math.max(1, all / area(p))]; color = PNG.sync.read(w.png); how = 'real wear bake (occlusion, edges, dirt) of this part';
  }
  return { png: draw(p, color, uvName, view, built), seconds: +seconds.toFixed(2), estimateSeconds: estimate.map((s) => +s.toFixed(1)), size, how, part: partName };
}
async function decodeJpeg(buf) {
  const { getPage } = await import('./render.js'), page = await getPage();
  const r = await page.evaluate(async (u) => { const i = new Image(); i.src = u; await i.decode(); const c = document.createElement('canvas'); c.width = i.width; c.height = i.height; c.getContext('2d').drawImage(i, 0, 0); return c.toDataURL('image/png'); }, 'data:image/jpeg;base64,' + buf.toString('base64'));
  return PNG.sync.read(Buffer.from(r.split(',')[1], 'base64'));
}
/** The part alone, textured with the baked map, at one screen pixel per texel (capped at 900 px). */
function draw(p, map, uvName, view, built) {
  const F = new THREE.Vector3(...({ '3/4': [1, 0.55, 1], front: [0, 0, 1], side: [1, 0, 0], back: [0, 0, -1], top: [0, 1, 0.001] }[view] || [1, 0.55, 1])).normalize(), R = new THREE.Vector3(0, 1, 0).cross(F).normalize(), U = F.clone().cross(R);
  const g = p.geometry, P = g.attributes.position.array, UV = g.attributes[uvName].array, N = g.attributes.normal.array, I = g.index.array, q = new THREE.Vector3(), c = g.boundingBox.getCenter(new THREE.Vector3());
  let r = 1e-5; for (let i = 0; i < P.length; i += 3) { q.fromArray(P, i).sub(c); r = Math.max(r, Math.abs(q.dot(R)), Math.abs(q.dot(U))); }
  let area = 0, tex = 0; const a = new THREE.Vector3(), b = new THREE.Vector3(), d = new THREE.Vector3();
  for (let t = 0; t < I.length; t += 3) { const [i, j, k] = [I[t], I[t + 1], I[t + 2]]; a.fromArray(P, i * 3); b.fromArray(P, j * 3); d.fromArray(P, k * 3); area += b.sub(a).cross(d.sub(a)).length() / 2; tex += Math.abs((UV[j * 2] - UV[i * 2]) * (UV[k * 2 + 1] - UV[i * 2 + 1]) - (UV[k * 2] - UV[i * 2]) * (UV[j * 2 + 1] - UV[i * 2 + 1])) / 2 * map.width * map.height; }
  const perMetre = Math.sqrt(tex / Math.max(area, 1e-9)), n = Math.round(Math.max(240, Math.min(900, 2 * r * perMetre * 1.08))), s = (n * 0.47) / r, z = new Float32Array(n * n).fill(-Infinity), cv = canvas(n, n);
  for (let t = 0; t < I.length; t += 3) {
    const v = [I[t], I[t + 1], I[t + 2]], X = v.map((i) => { q.fromArray(P, i * 3).sub(c); return [n / 2 + s * q.dot(R), n / 2 - s * q.dot(U), q.dot(F)]; });
    const A = (X[1][0] - X[0][0]) * (X[2][1] - X[0][1]) - (X[2][0] - X[0][0]) * (X[1][1] - X[0][1]); if (A >= -1e-9) continue;
    for (let y = Math.max(0, Math.floor(Math.min(X[0][1], X[1][1], X[2][1]))); y <= Math.min(n - 1, Math.ceil(Math.max(X[0][1], X[1][1], X[2][1]))); y++) for (let x = Math.max(0, Math.floor(Math.min(X[0][0], X[1][0], X[2][0]))); x <= Math.min(n - 1, Math.ceil(Math.max(X[0][0], X[1][0], X[2][0]))); x++) {
      const w0 = ((X[1][0] - x - 0.5) * (X[2][1] - y - 0.5) - (X[2][0] - x - 0.5) * (X[1][1] - y - 0.5)) / A, w1 = ((X[2][0] - x - 0.5) * (X[0][1] - y - 0.5) - (X[0][0] - x - 0.5) * (X[2][1] - y - 0.5)) / A, w2 = 1 - w0 - w1;
      if (w0 < 0 || w1 < 0 || w2 < 0) continue; const depth = w0 * X[0][2] + w1 * X[1][2] + w2 * X[2][2], k = y * n + x; if (depth <= z[k]) continue; z[k] = depth;
      const f = (arr, size, j) => arr[v[0] * size + j] * w0 + arr[v[1] * size + j] * w1 + arr[v[2] * size + j] * w2, mx = Math.min(map.width - 1, Math.max(0, Math.floor(f(UV, 2, 0) * map.width))), my = Math.min(map.height - 1, Math.max(0, Math.floor(f(UV, 2, 1) * map.height))), m = (my * map.width + mx) * 4;
      q.set(f(N, 3, 0), f(N, 3, 1), f(N, 3, 2)).normalize(); const lit = 0.55 + 0.55 * Math.max(0, q.dot(F));
      let col = [map.data[m], map.data[m + 1], map.data[m + 2]]; if (uvName === 'uv1') { const occ = col[0] / 255, edge = col[1] / 255; col = [0, 0, 0].map(() => 180 * occ + 75 * edge); }
      cv.set(x, y, col.map((o) => Math.min(255, o * lit)));
    }
  }
  cv.text(6, 6, p.name.toUpperCase(), [235, 235, 240]);
  return encode(cv, Infinity);
}
export const patchText = (r) => `${r.part}: ${r.how} at ${r.size} px took ${r.seconds} s. Estimate for the whole asset: ${r.estimateSeconds[0]} to ${r.estimateSeconds[1]} s (from triangle share, so rough).`;
