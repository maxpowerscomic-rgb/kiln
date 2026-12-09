/**
 * Voxel look: rebuild a closed mesh out of cubes of a given size.
 * Cubes sit on a world-aligned grid, so neighbouring parts line up. Only faces
 * that touch empty space are emitted. Each vertex also carries the height of its
 * cube's centre (attribute `cy`) so a whole cube takes one flat colour.
 */
import * as THREE from 'three';

const MAX_CELLS = 128;

export function voxelize(geometry, size) {
  const pos = geometry.attributes.position, idx = geometry.index.array;
  geometry.computeBoundingBox();
  const bb = geometry.boundingBox;
  const span = Math.max(bb.max.x - bb.min.x, bb.max.y - bb.min.y, bb.max.z - bb.min.z);
  if (span / size > MAX_CELLS) size = span / MAX_CELLS;                 // keep the grid sane
  const i0 = Math.floor(bb.min.x / size), j0 = Math.floor(bb.min.y / size), k0 = Math.floor(bb.min.z / size);
  const nx = Math.ceil(bb.max.x / size) - i0, ny = Math.ceil(bb.max.y / size) - j0, nz = Math.ceil(bb.max.z / size) - k0;
  const filled = new Uint8Array(nx * ny * nz), at = (i, j, k) => (i * ny + j) * nz + k;

  // Bucket triangles by the grid columns (x, z) their bounding boxes cover.
  const cols = Array.from({ length: nx * nz }, () => []);
  const T = [];
  for (let t = 0; t < idx.length; t += 3) {
    const a = idx[t], b = idx[t + 1], c = idx[t + 2];
    const tri = [pos.getX(a), pos.getY(a), pos.getZ(a), pos.getX(b), pos.getY(b), pos.getZ(b), pos.getX(c), pos.getY(c), pos.getZ(c)];
    T.push(tri);
    const xa = Math.min(tri[0], tri[3], tri[6]), xb = Math.max(tri[0], tri[3], tri[6]), za = Math.min(tri[2], tri[5], tri[8]), zb = Math.max(tri[2], tri[5], tri[8]);
    for (let i = Math.max(0, Math.floor(xa / size) - i0); i <= Math.min(nx - 1, Math.floor(xb / size) - i0); i++)
      for (let k = Math.max(0, Math.floor(za / size) - k0); k <= Math.min(nz - 1, Math.floor(zb / size) - k0); k++) cols[i * nz + k].push(T.length - 1);
  }
  // For each column, shoot a ray up through its centre; cells between an entry and an exit are solid.
  const JX = 0.0137 * size, JZ = 0.0071 * size;                         // nudge off shared edges
  for (let i = 0; i < nx; i++) for (let k = 0; k < nz; k++) {
    const px = (i0 + i + 0.5) * size + JX, pz = (k0 + k + 0.5) * size + JZ, hits = [];
    for (const ti of cols[i * nz + k]) {
      const [ax, ay, az, bx, by, bz, cx, cy, cz] = T[ti];
      const d = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz); if (Math.abs(d) < 1e-14) continue;
      const u = ((bz - cz) * (px - cx) + (cx - bx) * (pz - cz)) / d, v = ((cz - az) * (px - cx) + (ax - cx) * (pz - cz)) / d, w = 1 - u - v;
      if (u < 0 || v < 0 || w < 0) continue;
      hits.push(u * ay + v * by + w * cy);
    }
    hits.sort((a, b) => a - b);
    for (let h = 0; h + 1 < hits.length; h += 2) {
      for (let j = Math.max(0, Math.round(hits[h] / size - 0.5) - j0); j < ny; j++) {
        const yc = (j0 + j + 0.5) * size; if (yc > hits[h + 1]) break;
        if (yc >= hits[h]) filled[at(i, j, k)] = 1;
      }
    }
  }
  // Emit the faces that border empty space.
  const P = [], N = [], CY = [];
  const F = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
  const quad = (o, n) => {
    // two axes perpendicular to n, ordered so the quad winds counter-clockwise from outside
    const u = n[0] ? [0, 1, 0] : n[1] ? [0, 0, 1] : [1, 0, 0], v = [n[1] * u[2] - n[2] * u[1], n[2] * u[0] - n[0] * u[2], n[0] * u[1] - n[1] * u[0]];
    const c = [o[0] + n[0] * size / 2, o[1] + n[1] * size / 2, o[2] + n[2] * size / 2], h = size / 2;
    const corner = (su, sv) => [c[0] + (u[0] * su + v[0] * sv) * h, c[1] + (u[1] * su + v[1] * sv) * h, c[2] + (u[2] * su + v[2] * sv) * h];
    const q = [corner(-1, -1), corner(1, -1), corner(1, 1), corner(-1, 1)];
    for (const m of [0, 1, 2, 0, 2, 3]) { P.push(...q[m]); N.push(...n); CY.push(o[1]); }
  };
  for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) for (let k = 0; k < nz; k++) {
    if (!filled[at(i, j, k)]) continue;
    const o = [(i0 + i + 0.5) * size, (j0 + j + 0.5) * size, (k0 + k + 0.5) * size];
    for (const n of F) {
      const a = i + n[0], b = j + n[1], c = k + n[2];
      if (a < 0 || b < 0 || c < 0 || a >= nx || b >= ny || c >= nz || !filled[at(a, b, c)]) quad(o, n);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3));
  g.setAttribute('cy', new THREE.Float32BufferAttribute(CY, 1));
  return g;
}
