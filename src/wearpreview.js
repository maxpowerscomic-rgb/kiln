/**
 * A cheap look at wear before the real bake: no browser, no GLB, nothing but one PNG. Masks come from the same code as
 * the bake (src/wear.js) at 512 px with few rays; the picture is a small software render. See docs/textures.md.
 */
import * as THREE from 'three';
import { PNG } from 'pngjs';
import { atlasPixels, swatchColor } from './palette.js';
import { canvas, encode } from './softrender.js';

const VIEWS = { '3/4': [1, 0.55, 1], front: [0, 0, 1], side: [1, 0, 0], back: [0, 0, -1], top: [0, 1, 0.001] };
const LEVELS = { clean: 0, light: 0.3, medium: 0.6, heavy: 1 };
const rgb = (h) => { const n = parseInt(String(h).replace('#', ''), 16); return [n >> 16 & 255, n >> 8 & 255, n & 255]; };
const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t), clamp = (v) => Math.max(0, Math.min(1, v));

/** o: { edges, dirt, ao (0..1: adds a "yours" row), views, cell }. Returns { png, ms, rows, notes }. */
export async function wearPreview(file, o = {}) {
  const t0 = performance.now(), { buildAsset } = await import('./build.js');
  for (const k of ['edges', 'dirt', 'ao']) if (o[k] !== undefined && !(typeof o[k] === 'number' && o[k] >= 0 && o[k] <= 1)) throw new Error(`${k} is a number from 0 to 1`);
  const views = o.views?.length ? o.views : ['3/4', 'front', 'back'], bad = views.find((v) => !VIEWS[v]); if (bad) throw new Error(`no preview view "${bad}". Views: ${Object.keys(VIEWS).join(', ')}`);
  const cell = Math.round(Math.max(120, Math.min(480, o.cell || 240)));
  const built = await buildAsset(file, { timeline: false, breakable: false, draft: true });
  const cards = built.parts.filter((p) => p.card).length;
  // the bake's own geometry pass, small; meshes are cloned by applyUV2, and this build is thrown away
  await (await import('./uv2.js')).applyUV2(built, { size: 512, padding: 2 });
  const { bakeWear, wearSettings } = await import('./wear.js'), own = wearSettings(built.meta);
  const w = bakeWear(built, { ...(own || { radius: null, width: null }), ao: 1, dirt: 0, edges: 1, samples: 8 }), mask = PNG.sync.read(w.png), S = mask.width;
  const at = { atlas: atlasPixels() }, parts = built.parts.filter((p) => p.geometry.attributes.uv1);
  const rows = Object.entries(LEVELS).map(([label, v]) => ({ label, edges: v, dirt: v, ao: v ? 1 : 0 }));
  const surfs = parts.filter((p) => p.surf);
  if (own || surfs.length) rows.push({ label: 'as set', edges: own?.edges ?? 0, dirt: own?.dirt ?? 0, ao: own?.ao ?? 0, asSet: true });
  if (['edges', 'dirt', 'ao'].some((k) => o[k] !== undefined)) rows.push({ label: 'yours', edges: o.edges ?? own?.edges ?? 0.5, dirt: o.dirt ?? own?.dirt ?? 0.5, ao: o.ao ?? own?.ao ?? 1 });
  const head = 14, cv = canvas(cell * views.length, (cell + head) * rows.length), c0 = built.bounds.getCenter(new THREE.Vector3());
  const axes = (name) => { const F = new THREE.Vector3(...VIEWS[name]).normalize(), R = new THREE.Vector3(0, 1, 0).cross(F).normalize(); return { F, R, U: F.clone().cross(R) }; };
  let rad = 1e-4; { const q = new THREE.Vector3(), b = built.bounds; for (const v of views) { const { R, U } = axes(v); for (let i = 0; i < 8; i++) { q.set(i & 1 ? b.max.x : b.min.x, i & 2 ? b.max.y : b.min.y, i & 4 ? b.max.z : b.min.z).sub(c0); rad = Math.max(rad, Math.abs(q.dot(R)), Math.abs(q.dot(U))); } } }   // one scale for every view
  views.forEach((name, vi) => {
    const { F, R, U } = axes(name), L = F.clone().multiplyScalar(0.6).addScaledVector(U, 0.65).addScaledVector(R, -0.45).normalize();
    const ss = 2, n = cell * ss, s = (n * 0.47) / rad, z = new Float32Array(n * n).fill(-Infinity), hit = new Array(n * n);
    for (const p of parts) {
      const g = p.geometry, P = g.attributes.position.array, N = g.attributes.normal.array, U1 = g.attributes.uv1.array, UV = g.attributes.uv?.array, I = g.index.array, q = new THREE.Vector3();
      for (let t = 0; t < I.length; t += 3) {
        const v = [I[t], I[t + 1], I[t + 2]], X = v.map((i) => { q.fromArray(P, i * 3).sub(c0); return [n / 2 + s * q.dot(R), n / 2 - s * q.dot(U), q.dot(F)]; });
        const A = (X[1][0] - X[0][0]) * (X[2][1] - X[0][1]) - (X[2][0] - X[0][0]) * (X[1][1] - X[0][1]); if (A >= -1e-9) continue;      // away from the viewer
        const x0 = Math.max(0, Math.floor(Math.min(X[0][0], X[1][0], X[2][0]))), x1 = Math.min(n - 1, Math.ceil(Math.max(X[0][0], X[1][0], X[2][0]))), y0 = Math.max(0, Math.floor(Math.min(X[0][1], X[1][1], X[2][1]))), y1 = Math.min(n - 1, Math.ceil(Math.max(X[0][1], X[1][1], X[2][1])));
        for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
          const a = ((X[1][0] - x - 0.5) * (X[2][1] - y - 0.5) - (X[2][0] - x - 0.5) * (X[1][1] - y - 0.5)) / A, b = ((X[2][0] - x - 0.5) * (X[0][1] - y - 0.5) - (X[0][0] - x - 0.5) * (X[2][1] - y - 0.5)) / A, c = 1 - a - b;
          if (a < 0 || b < 0 || c < 0) continue; const d = a * X[0][2] + b * X[1][2] + c * X[2][2], k = y * n + x; if (d <= z[k]) continue; z[k] = d;
          const f = (arr, w, j) => arr[v[0] * w + j] * a + arr[v[1] * w + j] * b + arr[v[2] * w + j] * c;
          const mx = Math.min(S - 1, Math.floor(clamp(f(U1, 2, 0)) * S)), my = Math.min(S - 1, Math.floor(clamp(f(U1, 2, 1)) * S)), mi = (my * S + mx) * 4;
          const nn = new THREE.Vector3(f(N, 3, 0), f(N, 3, 1), f(N, 3, 2)).normalize(); let col;
          if (p.surf) col = rgb(p.surf.color); else if (p.detail) col = rgb(swatchHex(p.swatch, f(UV, 2, 1)));
          else { const { W, H, px } = at.atlas, i = (Math.min(H - 1, Math.floor(f(UV, 2, 1) * H)) * W + Math.min(W - 1, Math.floor(f(UV, 2, 0) * W))) * 4; col = [px[i], px[i + 1], px[i + 2]]; }
          hit[k] = { p, col, up: nn.y, lit: 0.45 + 0.65 * Math.max(0, nn.dot(L)), open: mask.data[mi] / 255, edge: mask.data[mi + 1] / 255, dirt: mask.data[mi + 2] / 255 };
        }
      }
    }
    rows.forEach((r, ri) => {
      const shade = (h) => {
        let c = h.col; const sf = h.p.surf, e = r.asSet && sf ? sf.wear : r.edges, d = r.asSet && sf ? sf.dirt : r.dirt;
        if (sf) { c = mix(c, rgb(sf.under), clamp(h.edge * e * 1.6)); c = mix(c, rgb(sf.dirtColor), clamp(h.dirt * d)); if (r.asSet && sf.top) c = mix(c, rgb(sf.topColor), clamp((h.up - 0.5) * 2) * clamp(sf.top)); }
        else c = mix(c, [255, 255, 255], h.edge * e * 0.45);
        const occ = (1 - r.ao * (1 - h.open)) * (sf ? 1 : 1 - 0.85 * d * h.dirt); return c.map((v) => Math.min(255, v * h.lit * (0.35 + 0.65 * occ)));
      };
      for (let y = 0; y < cell; y++) for (let x = 0; x < cell; x++) {
        const acc = [0, 0, 0]; for (let j = 0; j < ss; j++) for (let i = 0; i < ss; i++) { const h = hit[(y * ss + j) * n + x * ss + i], c = h ? shade(h) : [34, 36, 42]; for (let k = 0; k < 3; k++) acc[k] += c[k] / 4; }
        cv.set(vi * cell + x, ri * (cell + head) + head + y, acc);
      }
      cv.text(vi * cell + 4, ri * (cell + head) + 4, (vi ? name : `${r.label}${r.asSet || r.label === 'clean' ? '' : ` e${r.edges} d${r.dirt}`}  ${name}`).toUpperCase(), [230, 230, 235]);
    });
  });
  const notes = ['An approximation: colours, wear and dirt are right in place and amount; grain, scratches, roughness and metal only show after a real build.'];
  if (cards) notes.push(`${cards} cut-out card part${cards > 1 ? 's are' : ' is'} not drawn.`);
  return { png: encode(cv, Infinity), ms: Math.round(performance.now() - t0), rows: rows.map((r) => r.label), notes };
}
const swatchHex = (n, t) => { const c = swatchColor(n, t); return typeof c === 'string' ? c : '#' + (Array.isArray(c) ? c.slice(0, 3).map((v) => Math.round(v).toString(16).padStart(2, '0')).join('') : c.getHexString()); };
