// DSL booleans (src/dsl.js): .add (union), .cut (subtract), .keep (intersect), .hull. Volumes come from the
// manifold itself, so the checks are exact sums and differences, not looser pictures of them.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { loadKit } from '../src/dsl.js';
import { tempDir, buildAll, shapeBounds, boundsOf } from './helpers.js';

const tmp = tempDir('kiln-bool-');
after(tmp.done);
const { box, sphere, cyl } = await loadKit();
const vol = (s) => s.m.volume();
const close = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps, `expected ${b}, got ${a}`);

// Two 2 m cubes on y = 0 that overlap in a 1 x 2 x 2 slab: A covers x -1..1, B covers x 0..2.
const A = box(2, 2, 2), B = box(2, 2, 2).at(1, 0, 0);

test('add: the union holds both, overlap counted once', () => {
  const u = A.add(B);
  close(vol(u), 8 + 8 - 4);
  assert.deepEqual(shapeBounds(u).min, [-1, 0, -1]); assert.deepEqual(shapeBounds(u).max, [2, 2, 1]);
  assert.equal(u.m.status(), 'NoError');
  // several at once, and add is not changing its inputs
  const three = A.add(B, box(2, 2, 2).at(2, 0, 0));
  close(vol(three), 8 * 3 - 4 * 2);
  close(vol(A), 8);
  // apart: volumes add up and the bounds span the gap
  const apart = A.add(box(1, 1, 1).at(5, 0, 0));
  close(vol(apart), 9); assert.deepEqual(shapeBounds(apart).size, [6.5, 2, 2]);
});

test('cut: takes the overlap away, only that', () => {
  const c = A.cut(B);
  close(vol(c), 8 - 4);                                   // volume falls by exactly the overlap
  const b = shapeBounds(c); assert.deepEqual([b.min[0], b.max[0]], [-1, 0]);
  // a cutter inside the body leaves a hole: volume drops by the cutter's volume, bounds stay
  const holed = A.cut(box(1, 1, 1).at(0, 0.5, 0));
  close(vol(holed), 8 - 1); assert.deepEqual(shapeBounds(holed).size, [2, 2, 2]);
  // a cutter that misses changes nothing
  close(vol(A.cut(box(1, 1, 1).at(9, 0, 0))), 8);
  // several cutters are one subtraction (the overlap of the cutters is not taken twice)
  close(vol(A.cut(box(1, 1, 1).at(0, 0, 0), box(1, 1, 1).at(0, 0.5, 0))), 8 - 1.5);
  assert.equal(holed.m.status(), 'NoError');
  // a real cylinder bore: the part keeps its outline, loses roughly the bore's volume
  const bored = box(2, 1, 2).cut(cyl(0.3, 1));
  assert.ok(vol(bored) < 4 - 0.25 && vol(bored) > 4 - 0.30, `bore removed ${(4 - vol(bored)).toFixed(3)}`);
  assert.ok(bored.tris > box(2, 1, 2).tris);
});

test('keep: the intersection, and nothing at all when the shapes do not touch', () => {
  const k = A.keep(B);
  close(vol(k), 4);                                       // exactly the overlap
  const b = shapeBounds(k); assert.deepEqual([b.min[0], b.max[0]], [0, 1]);
  assert.deepEqual([b.min[1], b.max[1]], [0, 2]);
  // inclusion-exclusion holds: |A| + |B| = |A add B| + |A keep B|
  close(vol(A) + vol(B), vol(A.add(B)) + vol(k));
  // a body kept inside a bigger one stays itself
  close(vol(sphere(0.5).at(0, 1, 0).keep(box(4, 4, 4))), vol(sphere(0.5)));
  const none = A.keep(box(1, 1, 1).at(10, 0, 0));
  assert.ok(none.m.isEmpty()); assert.equal(none.tris, 0);
});

test('hull: convex, contains both inputs, fills the gap', () => {
  const ball = sphere(0.5).at(3, 1, 0);
  const h = A.hull(ball);
  const hb = shapeBounds(h);
  assert.deepEqual([hb.min[0], hb.max[0]], [-1, 3.5]);
  assert.deepEqual([hb.min[1], hb.max[1]], [0, 2]);
  // contains both: the union of the hull and each input is the hull again
  close(vol(h.add(A)), vol(h), 1e-6); close(vol(h.add(ball)), vol(h), 1e-6);
  assert.ok(vol(h) > vol(A) + vol(ball), 'the hull fills the gap between them');
  // convex: hulling a hull does nothing, and a concave shape gains volume
  close(vol(h.hull(h)), vol(h), 1e-6);
  const ell = box(2, 1, 1).add(box(1, 2, 1));
  assert.ok(vol(ell.hull()) > vol(ell) + 1e-6, 'an L shape grows when hulled');
  // a point on a line inside the shape changes nothing: a hull of a convex solid is itself
  close(vol(A.hull()), 8);
});

test('booleans through a build: the part volume, contract bounds and triangle count follow', async () => {
  const { built, contract } = await buildAll(tmp.dir, `
export const meta = { name: 'bool_asset', budget: 5000, placeholder: true };
export default ({ box, cyl, part }) => [
  part('notched', box(2, 2, 2).cut(box(1, 1, 2).at(0.5, 1, 0))),
  part('stub', box(1, 1, 1).at(4, 0, 0).add(box(1, 1, 1).at(4.5, 0, 0))),
];`);
  const notched = built.parts.find((p) => p.name === 'notched');
  assert.ok(Math.abs(notched.volume - (8 - 2)) < 1e-6, `volume ${notched.volume}`);
  assert.equal(notched.status, 'NoError');
  assert.deepEqual(boundsOf(notched).size, [2, 2, 2]);
  const stub = contract.parts.find((p) => p.name === 'stub');
  assert.deepEqual([stub.min[0], stub.max[0]], [3.5, 5]);
  assert.ok(notched.tris > 12, 'a notched cube has more than the 12 triangles of a plain one');
});
