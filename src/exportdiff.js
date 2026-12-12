/** Compare two exported GLBs: which named parts moved, changed, appeared or vanished, at every detail level (docs/locks.md). */
import { NodeIO, getBounds } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';
import crypto from 'node:crypto';
import { PNG } from 'pngjs';

const turn = (W, n) => { const r = [0, 1, 2].map((k) => W[k] * n[0] + W[4 + k] * n[1] + W[8 + k] * n[2]), l = Math.hypot(...r) || 1; return r.map((x) => x / l); };
const apart = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
/** Pair up the triangles of two parts within tol: same order first, else by place. null when some triangle has no partner. */
function pairCorners(A, B, tol) {
  if (A.length !== B.length) return null;
  if (A.every((c, i) => apart(c.p, B[i].p) <= tol)) return A.map((c, i) => [c, B[i]]);
  const cell = Math.max(tol, 1e-7) * 2, mid = (C, t) => [0, 1, 2].map((k) => (C[t].p[k] + C[t + 1].p[k] + C[t + 2].p[k]) / 3), grid = new Map(), out = [], used = new Set();
  for (let t = 0; t < B.length; t += 3) { const k = mid(B, t).map((x) => Math.floor(x / cell)).join(); if (!grid.has(k)) grid.set(k, []); grid.get(k).push(t); }
  let flipped = false;
  for (let t = 0; t < A.length; t += 3) {
    const g = mid(A, t).map((x) => Math.floor(x / cell)); let hit = null, back = null;
    for (let x = -1; x <= 1 && !hit; x++) for (let y = -1; y <= 1 && !hit; y++) for (let z = -1; z <= 1 && !hit; z++) for (const u of grid.get([g[0] + x, g[1] + y, g[2] + z].join()) || []) {
      if (used.has(u)) continue;
      for (let r = 0; r < 3 && !hit; r++) { const f = [0, 1, 2].map((k) => u + ((k + r) % 3)), b = [0, 1, 2].map((k) => u + ((r - k + 3) % 3)); if (f.every((i, k) => apart(A[t + k].p, B[i].p) <= tol)) hit = [u, f]; else if (!back && b.every((i, k) => apart(A[t + k].p, B[i].p) <= tol)) back = [u, b]; }
      if (hit) break;
    }
    if (!hit && back) { hit = back; flipped = true; } if (!hit) return null;
    used.add(hit[0]); hit[1].forEach((i, k) => out.push([A[t + k], B[i]]));
  }
  out.flipped = flipped; return out;
}
/** Anchors, bones, joints and effects: where they are and what the contract data on them says. */
function fixedPoints(doc) {
  const out = new Map();
  for (const n of doc.getRoot().listNodes()) {
    const x = n.getExtras(), lod = x.kilnLod || 0, kind = x.kilnAnchor ? 'anchor' : x.kilnBone ? 'bone' : x.kilnFx ? 'effect' : x.kilnJoint ? 'joint' : null; if (!kind) continue;
    const { rest, ...data } = x.kilnJoint || {}; out.set(`${lod}|${kind} ${(x.kilnAnchor || x.kilnBone || x.kilnPart || n.getName()).replace(/__lod\d+$/, '')}`, { W: n.getWorldMatrix(), data: JSON.stringify([data, x.kilnFx || null]) });
  }
  return out;
}
const finishOf = (m) => (m ? JSON.stringify([m.getMetallicFactor(), m.getRoughnessFactor(), m.getEmissiveFactor(), m.getAlphaMode(), m.listExtensions().map((e) => e.extensionName).sort()]) : '');
/** Colour lookups for one file: base colour at a UV, 0 to 255, the material's own factor included. */
function painter(jpeg) {
  const images = new Map();
  const image = async (t) => { const k = t.getImage(); if (!images.has(t)) images.set(t, { hash: crypto.createHash('sha1').update(k).digest('hex'), px: null }); return images.get(t); };
  const pixels = async (t) => { const i = await image(t); if (!i.px) i.px = /png/.test(t.getMimeType()) ? PNG.sync.read(Buffer.from(t.getImage())) : await jpeg(Buffer.from(t.getImage())); return i.px; };
  return { hash: async (m) => (m?.getBaseColorTexture() ? (await image(m.getBaseColorTexture())).hash : '') + JSON.stringify(m?.getBaseColorFactor() || []),
    load: async (m) => { const t = m?.getBaseColorTexture(), f = m?.getBaseColorFactor() || [1, 1, 1, 1], px = t ? await pixels(t) : null, wrap = (x) => x - Math.floor(x); return (u) => { if (!px || !u) return f.slice(0, 3).map((x) => x * 255); const i = (Math.min(px.height - 1, Math.floor(wrap(u[1]) * px.height)) * px.width + Math.min(px.width - 1, Math.floor(wrap(u[0]) * px.width))) * 4; return [0, 1, 2].map((k) => px.data[i + k] * f[k]); }; } };
}
/** Paint of two parts, triangle by triangle: { mean, max (0 to 255), from, to, share } or null when it cannot have changed. */
async function colourChange(pairs, A, B, pa, pb) {
  const ma = new Set(A.map((c) => c.m)), mb = new Set(B.map((c) => c.m)); let same = !!pairs;
  for (const [x, y] of pairs || []) { if (x.t && y.t ? Math.hypot(x.t[0] - y.t[0], x.t[1] - y.t[1]) > 1e-6 : x.t !== y.t) { same = false; break; } }
  if (same) { const h = async (p, set) => (await Promise.all([...set].map((m) => p.hash(m)))).sort().join(); if ((await h(pa, ma)) === (await h(pb, mb))) return null; }
  const fa = new Map(), fb = new Map(); for (const m of ma) fa.set(m, await pa.load(m)); for (const m of mb) fb.set(m, await pb.load(m));
  // three points inside each triangle, so an edge texel never decides
  const at = (C, t, f) => [[0.6, 0.2, 0.2], [0.2, 0.6, 0.2], [0.2, 0.2, 0.6]].map((w) => f.get(C[t].m)(C[t].t && [0, 1].map((k) => C[t].t[k] * w[0] + C[t + 1].t[k] * w[1] + C[t + 2].t[k] * w[2])));
  const avg = (L) => [0, 1, 2].map((k) => Math.round(L.reduce((s, c) => s + c[k], 0) / (L.length || 1))), X = [], Y = [];
  if (pairs) { const P = pairs.map((q) => q[0]), Q = pairs.map((q) => q[1]); for (let t = 0; t < P.length; t += 3) { X.push(...at(P, t, fa)); Y.push(...at(Q, t, fb)); } }
  else { for (let t = 0; t < A.length; t += 3) X.push(...at(A, t, fa)); for (let t = 0; t < B.length; t += 3) Y.push(...at(B, t, fb)); }
  const from = avg(X), to = avg(Y); if (!pairs) { const d = Math.max(...from.map((v, k) => Math.abs(v - to[k]))); return d >= 1 ? { mean: d, max: d, from, to, share: null } : null; }
  let sum = 0, max = 0, big = 0; X.forEach((x, i) => { const d = Math.max(...x.map((v, k) => Math.abs(v - Y[i][k]))); sum += d; max = Math.max(max, d); if (d > 16) big++; });
  return max > 0 ? { mean: +(sum / X.length).toFixed(2), max: Math.round(max), from, to, share: +((100 * big) / X.length).toFixed(1) } : null;
}
const weightsApart = (a, b) => (a || b ? Math.max(...[...new Set([...Object.keys(a || {}), ...Object.keys(b || {})])].map((k) => Math.abs((a?.[k] || 0) - (b?.[k] || 0)))) : 0);
/** Clips by name: length and every key of every track (positions within tol metres, turns within 0.0005). */
async function clipChanges(a, b, tol) {
  const read = async (f) => { const doc = await new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder }).read(f); return new Map(doc.getRoot().listAnimations().map((x) => [x.getName(), new Map(x.listChannels().map((c) => [`${c.getTargetNode()?.getName()}.${c.getTargetPath()}`, { t: c.getSampler().getInput().getArray(), v: c.getSampler().getOutput().getArray(), m: c.getSampler().getInterpolation() }]))])); };
  const A = await read(a), B = await read(b), out = [];
  for (const n of new Set([...A.keys(), ...B.keys()])) {
    const p = A.get(n), q = B.get(n); if (!p || !q) { out.push({ clip: n, change: p ? 'removed' : 'added' }); continue; }
    const tracks = [...new Set([...p.keys(), ...q.keys()])].filter((k) => { const x = p.get(k), y = q.get(k); if (!x || !y || x.m !== y.m || x.t.length !== y.t.length || x.v.length !== y.v.length) return true; const lim = /translation$/.test(k) ? tol : 0.0005; return x.t.some((v, i) => Math.abs(v - y.t[i]) > 1e-4) || x.v.some((v, i) => Math.abs(v - y.v[i]) > lim); });
    if (tracks.length) out.push({ clip: n, change: 'changed', tracks });
  }
  return out;
}
/** Map(level -> Map(part -> { min, max, centre, tris, points })) in world space. */
export async function partsByLevel(file, extra = {}) {
  await MeshoptDecoder.ready;
  const doc = await new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder }).read(file), levels = new Map(); extra.doc = doc; extra.points = fixedPoints(doc);
  for (const scene of doc.getRoot().listScenes()) {
    const m = /^kiln_lod(\d+)$/.exec(scene.getName()), level = m ? +m[1] : scene === (doc.getRoot().getDefaultScene() || doc.getRoot().listScenes()[0]) ? 0 : null; if (level === null) continue;
    const parts = new Map(); levels.set(level, parts);
    scene.traverse((n) => {
      const mesh = n.getMesh(); if (!mesh) return;
      const own = (n.getExtras().kilnPart || n.getName()).replace(/__lod\d+$/, ''), W = n.getWorldMatrix(), merged = n.getExtras().kilnMerged;
      const entry = (name) => { let e = parts.get(name); if (!e) parts.set(name, (e = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity], tris: 0, corners: [] })); return e; };
      for (const prim of mesh.listPrimitives()) {
        // a merged node holds several named parts: _PART says whose each vertex is
        const P = prim.getAttribute('POSITION'), ids = merged ? prim.getAttribute(merged.attribute) : null, name = (i) => (ids ? merged.parts[ids.getScalar(i)] : own), v = [0, 0, 0];
        const index = prim.getIndices(), count = index ? index.getCount() : P.getCount();
        const N = prim.getAttribute('NORMAL'), T0 = prim.getAttribute('TEXCOORD_0'), mat = prim.getMaterial(), J = prim.getAttribute('JOINTS_0'), G = prim.getAttribute('WEIGHTS_0'), bones = n.getSkin()?.listJoints().map((j) => j.getName()), seen = new Map();
        const vertex = (i) => { let c = seen.get(i); if (c) return c; P.getElement(i, v); c = { p: [0, 1, 2].map((k) => W[k] * v[0] + W[4 + k] * v[1] + W[8 + k] * v[2] + W[12 + k]), n: N ? turn(W, N.getElement(i, [])) : null, t: T0 ? T0.getElement(i, []) : null, m: mat, w: null };
          if (J && G && bones) { const j = J.getElement(i, []), g = G.getElement(i, []); c.w = {}; j.forEach((x, k) => { if (g[k] > 0) c.w[bones[x]] = (c.w[bones[x]] || 0) + g[k]; }); } seen.set(i, c); return c; };
        for (let t = 0; t < count; t += 3) {
          const ids3 = [0, 1, 2].map((k) => (index ? index.getScalar(t + k) : t + k)), e = entry(name(ids3[0])); e.tris += 1;
          for (const i of ids3) { const c = vertex(i); e.corners.push(c); for (let k = 0; k < 3; k++) { e.min[k] = Math.min(e.min[k], c.p[k]); e.max[k] = Math.max(e.max[k], c.p[k]); } }
        }
      }
    });
    for (const e of parts.values()) e.centre = e.min.map((v, k) => (v + e.max[k]) / 2);
  }
  return levels;
}
const mm = (x) => Math.round(x * 1e6) / 1e3;      // metres -> millimetres, three decimals
/** One change as one line, with its numbers. */
export function changeLine(c) {
  const col = c.colour ? `, colour rgb(${c.colour.from}) -> rgb(${c.colour.to}), average shift ${c.colour.mean} of 255, largest ${c.colour.max}${c.colour.share !== null ? `, ${c.colour.share}% of it by more than 16` : ''}` : '';
  return `LOD${c.level} ${c.part}: ${c.change}${c.movedMm !== undefined ? `, centre ${c.movedMm} mm (x ${c.moveMm[0]}, y ${c.moveMm[1]}, z ${c.moveMm[2]}), size ${c.sizeMm.join(' / ')} mm${c.normalDeg ? `, normals up to ${c.normalDeg} degrees` : ''}, triangles ${c.tris[0]} -> ${c.tris[1]}` : ''}${col}`;
}
export async function compareExports(a, b, tolerance = 0.00001, { colour = false } = {}) {
  const xa = {}, xb = {}, A = await partsByLevel(a, xa), B = await partsByLevel(b, xb), rows = [], names = new Set(), notes = []; let unchanged = 0;
  let opened = null; const jpeg = async (buf) => { opened ||= await import('./render.js'); const p = await opened.getPage(), u = await p.evaluate(async (s) => { const i = new Image(); i.src = s; await i.decode(); const c = document.createElement('canvas'); c.width = i.width; c.height = i.height; c.getContext('2d').drawImage(i, 0, 0); return c.toDataURL('image/png'); }, 'data:image/jpeg;base64,' + buf.toString('base64')); return PNG.sync.read(Buffer.from(u.split(',')[1], 'base64')); };
  const pa = painter(jpeg), pb = painter(jpeg);
  for (const level of [...new Set([...A.keys(), ...B.keys()])].sort((x, y) => x - y)) {
    for (const M of [A, B]) for (const n of M.get(level)?.keys() || []) names.add(n);
    if (!A.has(level) || !B.has(level)) { rows.push({ level, part: '*', change: A.has(level) ? 'level removed' : 'level added' }); continue; }
    for (const name of new Set([...A.get(level).keys(), ...B.get(level).keys()])) {
      const p = A.get(level).get(name), q = B.get(level).get(name);
      if (!p || !q) { rows.push({ level, part: name, change: p ? 'removed' : 'added' }); continue; }
      const move = q.centre.map((v, k) => v - p.centre[k]), size = q.max.map((v, k) => (v - q.min[k]) - (p.max[k] - p.min[k]));
      const moved = Math.hypot(...move) > tolerance, resized = Math.max(...size.map(Math.abs)) > tolerance, pairs = pairCorners(p.corners, q.corners, tolerance), shape = !pairs && !(moved && pairCorners(p.corners.map((c) => ({ ...c, p: c.p.map((x, k) => x + move[k]) })), q.corners, Math.max(tolerance, 1e-6)));
      const turned = pairs?.flipped, shaded = pairs && !turned && pairs.some(([x, y]) => x.n && y.n && apart(x.n, y.n) > 0.01), reskinned = pairs && pairs.some(([x, y]) => weightsApart(x.w, y.w) > 0.005);
      const refinished = [...new Set(p.corners.map((c) => finishOf(c.m)))].sort().join() !== [...new Set(q.corners.map((c) => finishOf(c.m)))].sort().join();
      let paint = null; if (colour) { try { paint = await colourChange(pairs || pairCorners(p.corners.map((c) => ({ ...c, p: c.p.map((x, k) => x + move[k]) })), q.corners, Math.max(tolerance, 1e-6)), p.corners, q.corners, pa, pb); } catch (e) { const n = `colours were not compared: ${String(e.message).split('\n')[0]}`; if (!notes.includes(n)) notes.push(n); } }
      const baked = /kiln_baked/.test([...new Set(q.corners.map((c) => c.m?.getBaseColorTexture()?.getName() || ''))].join()), shadow = paint && baked && paint.mean < 24;     // a shared baked texture: neighbours' shading and jpeg grain
      if (paint && baked && paint.mean < 3 && paint.max < 48) paint = null;
      const body = moved || resized || shape || turned || shaded || reskinned || refinished;
      const normalDeg = shaded ? +Math.max(...pairs.map(([x, y]) => (x.n && y.n ? (2 * Math.asin(Math.min(1, apart(x.n, y.n) / 2)) * 180) / Math.PI : 0))).toFixed(2) : 0;
      if (!body && !paint) unchanged++;
      if (body || paint) rows.push({ level, part: name, change: moved ? 'moved' : resized ? 'resized' : shape ? 'reshaped' : turned ? 'triangles reversed' : reskinned ? 'bone weights changed' : shaded ? 'normals changed' : refinished ? 'finish changed' : 'recoloured', alsoReshaped: shape, ...(normalDeg && { normalDeg }), ...(paint && { colour: paint }), ...(!body && shadow && { shadingOnly: true }), movedMm: mm(Math.hypot(...move)), moveMm: move.map(mm), sizeMm: size.map(mm), tris: [p.tris, q.tris] });
    }
  }
  for (const k of new Set([...xa.points.keys(), ...xb.points.keys()])) {
    const p = xa.points.get(k), q = xb.points.get(k), [lod, part] = k.split('|'), level = +lod; names.add(part);
    if (!p || !q) { if (A.has(level) && B.has(level)) rows.push({ level, part, change: p ? 'removed' : 'added' }); continue; }
    const d = [12, 13, 14].map((i) => q.W[i] - p.W[i]), far = Math.hypot(...d), turn = Math.max(...[0, 1, 2, 4, 5, 6, 8, 9, 10].map((i) => Math.abs(q.W[i] - p.W[i])));
    if (far > tolerance || turn > 1e-4 || p.data !== q.data) rows.push({ level, part, change: far > tolerance ? `moved ${mm(far)} mm (x ${mm(d[0])}, y ${mm(d[1])}, z ${mm(d[2])})` : turn > 1e-4 ? 'turned' : 'settings changed' }); else unchanged++;
  }
  for (const c of await clipChanges(a, b, tolerance)) { names.add(`clip ${c.clip}`); rows.push({ level: 0, part: `clip ${c.clip}`, change: c.change + (c.tracks ? ` (${c.tracks.slice(0, 6).join(', ')}${c.tracks.length > 6 ? ', ...' : ''})` : '') }); }
  return { a, b, names: [...names], notes, unchanged, levels: [...new Set([...A.keys(), ...B.keys()])].sort((x, y) => x - y), changes: rows };
}
export function diffText(r) {
  const head = `compared levels ${r.levels.join(', ')}: ${r.changes.length ? r.changes.length + ' differences' : 'no part differs'}`;
  return [head, ...r.changes.map((c) => '  ' + changeLine(c)), ...(r.notes || []).map((n) => '  note: ' + n)].join('\n');
}
