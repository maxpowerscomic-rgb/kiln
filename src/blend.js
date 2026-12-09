/**
 * Blended joins on crisp forms: k.blend([a, b, ...], { radius, detail }).
 *
 * The shapes are unioned exactly as they are, then a fillet is added only where they meet: a signed distance field of
 * each shape is sampled in a box around each pair's intersection, the fields are melted together with the same
 * smooth minimum that `blob` uses (radius = how far the melt reaches), and the level set of that is meshed with
 * Manifold.levelSet. That surface is pulled in by about half a grid step, so away from the seam it hides inside the
 * crisp originals and only the fillet stands out. Every face, edge and crease farther than about `radius` from the
 * seam is the original geometry, untouched.
 *   radius: metres the fillet reaches (default 5% of the smaller shape). detail: grid step in metres (default radius / 5).
 *   tris: optional cap on the fillet's triangles (default 4000 per join).
 * Cost: one level set per touching pair, about (region / detail)^3 samples, capped at 1.5 million.
 */
export function makeBlend(k) {
  const { Shape, Manifold } = k;

  // ---- a mesh's signed distance, with a bucket grid so each sample only looks at nearby triangles ----
  function sdfOf(shape, reach) {
    const mesh = shape.m.getMesh(), np = mesh.numProp, P = mesh.vertProperties, T = mesh.triVerts, nt = T.length / 3;
    const tri = new Float64Array(nt * 9);
    for (let t = 0; t < nt; t++) for (let c = 0; c < 3; c++) { const v = T[t * 3 + c]; tri[t * 9 + c * 3] = P[v * np]; tri[t * 9 + c * 3 + 1] = P[v * np + 1]; tri[t * 9 + c * 3 + 2] = P[v * np + 2]; }
    const b = shape.bounds(), lo = b.min.map((v) => v - reach), cell = Math.max(reach, 1e-3);
    const dim = b.max.map((v, i) => Math.max(1, Math.ceil((v + reach - lo[i]) / cell)));
    const grid = new Map(), key = (i, j, l) => (i * dim[1] + j) * dim[2] + l;
    // 2D buckets in (y, z) for the inside test (a ray along +x)
    const rowCell = cell, rows = new Map(), rkey = (j, l) => j * 1e6 + l;
    for (let t = 0; t < nt; t++) {
      const o = t * 9, mn = [0, 1, 2].map((a) => Math.min(tri[o + a], tri[o + 3 + a], tri[o + 6 + a])), mx = [0, 1, 2].map((a) => Math.max(tri[o + a], tri[o + 3 + a], tri[o + 6 + a]));
      const i0 = mn.map((v, a) => Math.max(0, Math.floor((v - reach - lo[a]) / cell))), i1 = mx.map((v, a) => Math.min(dim[a] - 1, Math.floor((v + reach - lo[a]) / cell)));
      for (let i = i0[0]; i <= i1[0]; i++) for (let j = i0[1]; j <= i1[1]; j++) for (let l = i0[2]; l <= i1[2]; l++) { const kk = key(i, j, l); let a = grid.get(kk); if (!a) grid.set(kk, (a = [])); a.push(t); }
      for (let j = Math.floor(mn[1] / rowCell); j <= Math.floor(mx[1] / rowCell); j++) for (let l = Math.floor(mn[2] / rowCell); l <= Math.floor(mx[2] / rowCell); l++) { const kk = rkey(j, l); let a = rows.get(kk); if (!a) rows.set(kk, (a = [])); a.push(t); }
    }
    // closest distance from p to triangle t (Ericson)
    const dist2 = (px, py, pz, o) => {
      const ax = tri[o], ay = tri[o + 1], az = tri[o + 2], bx = tri[o + 3], by = tri[o + 4], bz = tri[o + 5], cx = tri[o + 6], cy = tri[o + 7], cz = tri[o + 8];
      const abx = bx - ax, aby = by - ay, abz = bz - az, acx = cx - ax, acy = cy - ay, acz = cz - az, apx = px - ax, apy = py - ay, apz = pz - az;
      const d1 = abx * apx + aby * apy + abz * apz, d2 = acx * apx + acy * apy + acz * apz;
      let qx, qy, qz;
      if (d1 <= 0 && d2 <= 0) { qx = ax; qy = ay; qz = az; } else {
        const bpx = px - bx, bpy = py - by, bpz = pz - bz, d3 = abx * bpx + aby * bpy + abz * bpz, d4 = acx * bpx + acy * bpy + acz * bpz;
        if (d3 >= 0 && d4 <= d3) { qx = bx; qy = by; qz = bz; } else {
          const vc = d1 * d4 - d3 * d2;
          if (vc <= 0 && d1 >= 0 && d3 <= 0) { const v = d1 / (d1 - d3); qx = ax + abx * v; qy = ay + aby * v; qz = az + abz * v; } else {
            const cpx = px - cx, cpy = py - cy, cpz = pz - cz, d5 = abx * cpx + aby * cpy + abz * cpz, d6 = acx * cpx + acy * cpy + acz * cpz;
            if (d6 >= 0 && d5 <= d6) { qx = cx; qy = cy; qz = cz; } else {
              const vb = d5 * d2 - d1 * d6;
              if (vb <= 0 && d2 >= 0 && d6 <= 0) { const w = d2 / (d2 - d6); qx = ax + acx * w; qy = ay + acy * w; qz = az + acz * w; } else {
                const va = d3 * d6 - d5 * d4;
                if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) { const w = (d4 - d3) / (d4 - d3 + (d5 - d6)); qx = bx + (cx - bx) * w; qy = by + (cy - by) * w; qz = bz + (cz - bz) * w; } else {
                  const den = 1 / (va + vb + vc), v = vb * den, w = vc * den; qx = ax + abx * v + acx * w; qy = ay + aby * v + acy * w; qz = az + abz * v + acz * w;
                }
              }
            }
          }
        }
      }
      return (px - qx) ** 2 + (py - qy) ** 2 + (pz - qz) ** 2;
    };
    // inside: count crossings of a ray along +x (Moller-Trumbore restricted to the x direction)
    const inside = (px, py, pz) => {
      const list = rows.get(rkey(Math.floor(py / rowCell), Math.floor(pz / rowCell))); if (!list) return false;
      let n = 0;
      for (const t of list) {
        const o = t * 9, ay = tri[o + 1] - py, az = tri[o + 2] - pz, by = tri[o + 4] - py, bz = tri[o + 5] - pz, cy = tri[o + 7] - py, cz = tri[o + 8] - pz;
        const w0 = by * cz - bz * cy, w1 = cy * az - cz * ay, w2 = ay * bz - az * by;   // barycentric in the (y, z) plane
        if ((w0 < 0 || w1 < 0 || w2 < 0) && (w0 > 0 || w1 > 0 || w2 > 0)) continue;
        const s = w0 + w1 + w2; if (s === 0) continue;
        const x = (w0 * tri[o] + w1 * tri[o + 3] + w2 * tri[o + 6]) / s; if (x > px) n++;
      }
      return n % 2 === 1;
    };
    return (px, py, pz) => {
      const i = Math.floor((px - lo[0]) / cell), j = Math.floor((py - lo[1]) / cell), l = Math.floor((pz - lo[2]) / cell);
      let d = reach * reach;
      if (i >= 0 && j >= 0 && l >= 0 && i < dim[0] && j < dim[1] && l < dim[2]) { const list = grid.get(key(i, j, l)); if (list) for (const t of list) { const q = dist2(px, py, pz, t * 9); if (q < d) d = q; } }
      d = Math.sqrt(d); return inside(px, py, pz) ? -d : d;
    };
  }

  const smin = (a, b, r) => { const h = Math.max(r - Math.abs(a - b), 0) / r; return Math.min(a, b) - h * h * r * 0.25; };

  function blend(shapes, { radius = 0, detail = 0, tris = 4000 } = {}) {
    shapes = shapes.flat().filter(Boolean);
    if (shapes.length < 2) return shapes[0];
    const smallest = Math.min(...shapes.map((s) => Math.min(...s.size())));
    const r = radius || smallest * 0.05, step = detail || r / 5, reach = r * 2.5;
    const fields = shapes.map((s) => sdfOf(s, reach));
    const fillets = [];
    for (let a = 0; a < shapes.length; a++) for (let b = a + 1; b < shapes.length; b++) {
      const meet = shapes[a].m.intersect(shapes[b].m); if (meet.isEmpty()) continue;
      const bb = meet.boundingBox(), lo = bb.min.map((v) => v - r * 1.6), hi = bb.max.map((v) => v + r * 1.6);
      const vol = (hi[0] - lo[0]) * (hi[1] - lo[1]) * (hi[2] - lo[2]), edge = Math.max(step, Math.cbrt(vol / 1.5e6));
      const fa = fields[a], fb = fields[b];
      // positive inside; pulled in by 0.6 of a step so the mesher's facets stay under the crisp originals
      let m = Manifold.levelSet((p) => -smin(fa(p[0], p[1], p[2]), fb(p[0], p[1], p[2]), r), { min: lo, max: hi }, edge, edge * 0.6);
      if (m.isEmpty()) continue;
      m = m.simplify(edge * 0.1);
      fillets.push(k.reduceTris ? k.reduceTris(m, tris) : m);
    }
    return new Shape(Manifold.union([...shapes.map((s) => s.m), ...fillets]));
  }
  return { blend };
}
