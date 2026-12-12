/**
 * A hose or cable held by two bones (part option `span`, --rig only). Each end ring follows its own bone rigidly; what is
 * between blends by distance ALONG the hose (over its surface), so a curve, a loop or an elbow is never taken for an end.
 *   span: ['chest', 'hand_r']                                                        // each end goes to the nearer bone
 *   span: [{ bone: 'chest', at: [0, 1.2, 0.1] }, { bone: 'hand_r', at: [0.4, 0.9, 0] }]   // sockets named exactly
 */
const bad = (p, why) => new Error(`Part "${p.name}": span ${why}`);
export const spanBones = (span) => span.map((s) => (typeof s === 'string' ? s : s?.bone));

function farFrom(adj, seeds, n) {            // Dijkstra over the welded surface
  const d = new Float64Array(n).fill(Infinity), heap = [];
  const push = (v, k) => { heap.push([k, v]); let i = heap.length - 1; while (i) { const u = (i - 1) >> 1; if (heap[u][0] <= heap[i][0]) break; [heap[u], heap[i]] = [heap[i], heap[u]]; i = u; } };
  const pop = () => { const top = heap[0], last = heap.pop(); if (heap.length) { heap[0] = last; let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (r < heap.length && heap[r][0] < heap[m][0]) m = r; if (m === i) break; [heap[m], heap[i]] = [heap[i], heap[m]]; i = m; } } return top; };
  for (const s of seeds) { d[s] = 0; push(s, 0); }
  while (heap.length) { const [k, v] = pop(); if (k > d[v]) continue; for (const [u, w] of adj[v]) if (k + w < d[u]) push(u, (d[u] = k + w)); }
  return d;
}
/** Per vertex, the share of the second bone (0 at the first end, 1 at the other). boneAt: Map(bone -> rest position). */
export function spanWeights(p, boneAt) {
  const names = spanBones(p.span), P = p.geometry.attributes.position.array, I = p.geometry.index.array, weld = new Map(), id = new Int32Array(P.length / 3), X = [];
  for (const n of names) if (!boneAt.has(n)) throw bad(p, `names no bone "${n}". Bones: ${[...boneAt.keys()].join(', ')}`);
  for (let v = 0; v < id.length; v++) { const k = [0, 1, 2].map((c) => Math.round(P[v * 3 + c] * 1e6)).join(); let w = weld.get(k); if (w === undefined) { weld.set(k, (w = X.length)); X.push([P[v * 3], P[v * 3 + 1], P[v * 3 + 2]]); } id[v] = w; }
  const n = X.length, adj = X.map(() => []), dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]); let area = 0;
  for (let t = 0; t < I.length; t += 3) {
    const q = [id[I[t]], id[I[t + 1]], id[I[t + 2]]], e = q.map((v, k) => dist(X[v], X[q[(k + 1) % 3]])), s = (e[0] + e[1] + e[2]) / 2;
    area += Math.sqrt(Math.max(0, s * (s - e[0]) * (s - e[1]) * (s - e[2]))); for (let k = 0; k < 3; k++) { adj[q[k]].push([q[(k + 1) % 3], e[k]]); adj[q[(k + 1) % 3]].push([q[k], e[k]]); }
  }
  const last = (d) => { let b = 0; for (let v = 0; v < n; v++) if (d[v] > d[b]) b = v; return b; };
  const first = farFrom(adj, [0], n); if (first.some((v) => v === Infinity)) throw bad(p, 'needs one connected piece; this part is several');
  let a = last(first), dA = farFrom(adj, [a], n), b = last(dA); const L = dA[b], r = Math.min(L / 5, Math.max((2 * Math.abs(p.volume || 0)) / area, area / (2 * Math.PI * L)));
  const given = p.span.map((s) => (typeof s === 'object' ? s.at : null)); let seeds;
  const near = (at) => { let m = 0; for (let v = 0; v < n; v++) if (dist(X[v], at) < dist(X[m], at)) m = v; return m; };
  if (given.every(Boolean)) {
    [a, b] = given.map(near); given.forEach((at, k) => { const gap = dist(X[k ? b : a], at); if (gap > 3 * r + 0.001) throw bad(p, `socket for ${names[k]} is ${(gap * 1000).toFixed(1)} mm from the hose`); });
  } else {
    if (given.some(Boolean)) throw bad(p, 'gives a socket (at) for one end only; give both or neither');
    const A = boneAt.get(names[0]), B = boneAt.get(names[1]); if (dist(X[a], A) + dist(X[b], B) > dist(X[b], A) + dist(X[a], B)) [a, b] = [b, a];
  }
  // each end ring: everything within a ring's reach of the end, measured along the surface
  seeds = [a, b].map((s) => { const d = farFrom(adj, [s], n), out = []; for (let v = 0; v < n; v++) if (d[v] <= r * 3.3) out.push(v); return out; });
  const [U, V] = seeds.map((s) => farFrom(adj, s, n)); if (seeds[0].some((v) => V[v] === 0)) throw bad(p, 'is too short for its thickness: its two ends overlap');
  if (n === seeds[0].length + seeds[1].length) p.spanStiff = true;        // no vertices between the ends: it stretches flat
  return { bones: names, w: Float32Array.from(id, (v) => U[v] / (U[v] + V[v])), rings: seeds.map((s) => s.length) };
}
