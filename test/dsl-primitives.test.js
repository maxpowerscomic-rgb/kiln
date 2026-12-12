// DSL primitives and transforms (src/dsl.js): every constructor's size, resting height and triangle count, and what
// .at .rot .scale .mirror .sit do to bounds. The kit is used directly (no build needed), then one asset written
// from a string proves the same numbers survive buildAsset. Nothing is written outside a temp folder.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { loadKit } from '../src/dsl.js';
import { tempDir, buildAll, shapeBounds, boundsOf, nearAll } from './helpers.js';

const tmp = tempDir('kiln-prim-');
after(tmp.done);
const k = await loadKit();
const { box, cyl, cone, sphere, capsule, torus, lathe, extrude, slab, sweep, arc, hull, union } = k;
const vol = (s) => s.m.volume();
const close = (a, b, eps = 1e-3) => assert.ok(Math.abs(a - b) <= eps, `expected ${b}, got ${a}`);
const sizeIs = (s, want, eps = 1e-3) => assert.ok(nearAll(shapeBounds(s).size, want, eps), `size ${shapeBounds(s).size} is not ${want}`);

test('primitives that stand on y = 0: box, cyl, cone, lathe, extrude, slab', () => {
  const stands = {
    box: [box(1, 2, 3), [1, 2, 3]],
    cyl: [cyl(0.5, 1), [1, 1, 1]],
    cone: [cone(0.5, 1), [1, 1, 1]],
    lathe: [lathe([[0.3, 0], [0.5, 0.5], [0.2, 1]]), [1, 1, 1]],
    extrude: [extrude([[-1, -0.5], [1, -0.5], [1, 0.5], [-1, 0.5]], 2), [2, 2, 1]],
    slab: [slab([[-1, 0], [1, 0], [0, 2]], 0.4), [2, 2, 0.4]],
  };
  for (const [name, [s, size]] of Object.entries(stands)) {
    const b = shapeBounds(s);
    assert.equal(b.min[1], 0, `${name} rests on y = 0`);
    sizeIs(s, size);
    // centred on x and z (the slab is centred in z by its thickness, extrude and box by their plan)
    close((b.min[0] + b.max[0]) / 2, 0); close((b.min[2] + b.max[2]) / 2, 0);
  }
  // a revolved profile is a solid of revolution: widest radius 0.5, so a 16-segment polygon of it is a little under pi r2 h-ish; just check it is a real solid
  assert.ok(vol(stands.lathe[0]) > 0.3 && vol(stands.lathe[0]) < 0.6);
});

test('primitives that are centred on the origin: sphere, capsule, torus', () => {
  for (const [name, s, size] of [['sphere', sphere(0.5), [1, 1, 1]], ['capsule', capsule(0.2, 1), [0.4, 1, 0.4]], ['torus', torus(0.5, 0.1), [1.2, 0.2, 1.2]]]) {
    const b = shapeBounds(s);
    sizeIs(s, size);
    for (let i = 0; i < 3; i++) close(b.min[i], -b.max[i], 1e-3);            // symmetric about the origin
  }
});

test('exact volumes and sane triangle counts', () => {
  assert.equal(vol(box(1, 2, 3)), 6);
  assert.equal(box(1, 2, 3).tris, 12);
  assert.equal(vol(extrude([[-1, -0.5], [1, -0.5], [1, 0.5], [-1, 0.5]], 2)), 4);
  assert.equal(extrude([[-1, -0.5], [1, -0.5], [1, 0.5], [-1, 0.5]], 2).tris, 12);
  close(vol(slab([[-1, 0], [1, 0], [0, 2]], 0.4)), 0.8);
  // round shapes: a polygon inside the true circle, and more triangles with more segments
  const full = Math.PI * 0.25;
  assert.ok(vol(cyl(0.5, 1)) < full && vol(cyl(0.5, 1)) > full * 0.9, 'cyl volume is a bit under the true cylinder');
  assert.ok(cyl(0.5, 1, { seg: 32 }).tris > cyl(0.5, 1, { seg: 8 }).tris);
  assert.equal(cyl(0.5, 1).tris, 60);                                           // 16 segments: 32 side + 2 x 14 cap
  assert.ok(vol(cone(0.5, 1)) < full / 3 + 1e-9 && vol(cone(0.5, 1)) > full / 3 * 0.9);
  assert.ok(vol(sphere(0.5)) < (4 / 3) * Math.PI * 0.125 && vol(sphere(0.5)) > (4 / 3) * Math.PI * 0.125 * 0.9);
  assert.ok(sphere(0.5, { seg: 32 }).tris > sphere(0.5, { seg: 8 }).tris);
  for (const [name, s] of Object.entries({ cyl: cyl(0.5, 1), cone: cone(0.5, 1), sphere: sphere(0.5), capsule: capsule(0.2, 1), torus: torus(0.5, 0.1), lathe: lathe([[0.3, 0], [0.5, 0.5], [0.2, 1]]) })) {
    assert.ok(s.tris >= 20 && s.tris <= 600, `${name} has a sane triangle count (${s.tris})`);
    assert.equal(s.m.status(), 'NoError', name);
    assert.ok(vol(s) > 0, `${name} is a positive solid`);
  }
  // rounding adds triangles and keeps the size
  const rounded = box(1, 1, 1, { round: 0.1 });
  assert.ok(rounded.tris > 12); sizeIs(rounded, [1, 1, 1]); assert.equal(shapeBounds(rounded).min[1], 0);
});

test('sweep follows its path, arc gives points on a circle, hull and union combine shapes', () => {
  const s = sweep([[0, 0, 0], [0, 1, 0], [0, 2, 0]], { profile: 0.1, sides: 8 });
  const b = shapeBounds(s);
  close(b.min[1], 0, 1e-2); close(b.max[1], 2, 1e-2); close(b.size[0], 0.2, 1e-2);
  assert.ok(vol(s) > 0 && s.m.status() === 'NoError');
  assert.equal(s.tris, 48);                                                      // 3 rings of 8 = 2 x 16 side + 2 x 8 cap
  // a scale that shrinks along the path narrows it (a horn or claw)
  const horn = sweep([[0, 0, 0], [0, 1, 0], [0, 2, 0]], { profile: 0.1, scale: (t) => 1 - 0.9 * t });
  assert.ok(horn.m.status() === 'NoError' && vol(horn) < vol(s) * 0.7);
  // a scale of 0 at an end closes the sweep to a point (a fan to one vertex, no cap): valid, manifold, with the volume of the cone it is
  // (this used to throw "Non-finite vertex": cap(0) added its centre vertex before cap(n - 1) measured the last ring)
  const P3 = [[0, 0, 0], [0, 1, 0], [0, 2, 0]];
  for (const [name, scale, want] of [['end', (t) => 1 - t, 32], ['start', (t) => t, 32], ['both ends', (t) => Math.sin(Math.PI * t), 16]]) {
    const point = sweep(P3, { profile: 0.1, scale });
    assert.equal(point.m.status(), 'NoError', name); assert.equal(point.tris, want, `${name}: a fan of 8 triangles per side, no cap`);
    const pb = shapeBounds(point); close(pb.min[1], 0, 1e-3); close(pb.max[1], 2, 1e-3); close(pb.size[0], 0.2, 1e-2);
    assert.ok(vol(point) > 0.015 && vol(point) < 0.02, `${name} volume ${vol(point)}`);
  }
  assert.ok(vol(sweep(P3, { profile: 0.1, scale: (t) => 1 - t })) < vol(s) / 2, 'a point at the end holds far less than a blunt bar');
  // a longer path with a tapering function: still a valid solid, narrower at the tip
  const claw = sweep([[0, 0, 0], [0, 0.5, 0], [0, 1, 0], [0, 1.5, 0], [0, 2, 0]], { profile: 0.1, scale: (t) => 1 - t });
  assert.equal(claw.m.status(), 'NoError'); assert.ok(vol(claw) > 0.01 && vol(claw) < 0.025);
  // arc: n + 1 points, all at the radius from the centre, from the first angle to the last
  const pts = arc(1, 2, 3, 0, 90, 4);
  assert.equal(pts.length, 5);
  for (const [x, y] of pts) close(Math.hypot(x - 1, y - 2), 3, 1e-9);
  assert.deepEqual(pts[0].map((v) => +v.toFixed(6)), [4, 2, 0]);
  assert.deepEqual(pts[4].map((v) => +v.toFixed(6)), [1, 5, 0]);
  // hull spans both inputs and fills the gap between them, so it holds more than the two bodies together
  const a = box(1, 1, 1), c = sphere(0.5).at(2, 0.5, 0), h = hull(a, c);
  const hb = shapeBounds(h);
  assert.deepEqual([hb.min[0], hb.max[0]], [-0.5, 2.5]);
  assert.ok(vol(h) > vol(a) + vol(c));
  // union of two apart boxes keeps both, volume adds, bounds span both; arrays are flattened
  const u = union(box(1, 1, 1), box(1, 1, 1).at(3, 0, 0));
  assert.equal(vol(u), 2); assert.deepEqual(shapeBounds(u).size, [4, 1, 1]);
  assert.equal(vol(union([box(1, 1, 1), box(1, 1, 1).at(3, 0, 0)])), 2);
});

test('transforms: .at moves, .rot turns (degrees), .scale grows, .mirror flips, .sit rests and centres', () => {
  const b = box(1, 2, 1);
  assert.deepEqual(shapeBounds(b.at(1, 2, 3)).min, [0.5, 2, 2.5]);
  assert.deepEqual(shapeBounds(b.move(1, 2, 3)).min, [0.5, 2, 2.5]);
  assert.deepEqual(shapeBounds(b).min, [-0.5, 0, -0.5], 'a transform returns a new shape and leaves the old one alone');
  // rot z 90: the 2 m height lies along x, turning about the origin
  const r = shapeBounds(b.rot(0, 0, 90));
  assert.deepEqual(r.size, [2, 1, 1]); close(r.min[0], -2); close(r.max[0], 0);
  assert.deepEqual(shapeBounds(b.rot(0, 90, 0)).size, [1, 2, 1], 'a turn about the vertical axis of a square plan keeps the size');
  assert.deepEqual(shapeBounds(box(2, 1, 1).rot(0, 90, 0)).size, [1, 1, 2]);
  // scale: one number is uniform, three are per axis; volume follows
  const s3 = shapeBounds(b.scale(2)); assert.deepEqual(s3.size, [2, 4, 2]); assert.equal(vol(b.scale(2)), 8 * vol(b));
  assert.deepEqual(shapeBounds(b.scale(1, 0.5, 3)).size, [1, 1, 3]);
  // mirror in x flips the sign of x; y and z stay
  const m = shapeBounds(b.at(2, 1, 0).mirror('x'));
  assert.deepEqual([m.min[0], m.max[0], m.min[1], m.max[1]], [-2.5, -1.5, 1, 3]);
  assert.deepEqual(shapeBounds(b.at(0, 0, 2).mirror('z')).min, [-0.5, 0, -2.5].map((v, i) => (i === 2 ? -2.5 : v)));
  assert.equal(vol(b.at(2, 1, 0).mirror('x')), vol(b), 'a mirrored solid is still an outside-out solid');
  assert.equal(b.at(2, 1, 0).mirror('x').m.status(), 'NoError');
  // sit: rest on y = 0, centre on x and z whatever happened before
  const sat = shapeBounds(sphere(0.5).at(3, 3, 3).rot(10, 20, 30).sit());
  close(sat.min[1], 0); close((sat.min[0] + sat.max[0]) / 2, 0); close((sat.min[2] + sat.max[2]) / 2, 0);
  assert.equal(b.size().length, 3);
  assert.deepEqual(b.size(), [1, 2, 1]);
});

test('built from a string: every primitive becomes a part that rests where the DSL says', async () => {
  const { built, contract, info } = await buildAll(tmp.dir, `
export const meta = { name: 'prim_all', budget: 5000, placeholder: true };
export default ({ box, cyl, cone, sphere, capsule, torus, lathe, extrude, slab, part }) => [
  part('box', box(1, 2, 3)), part('cyl', cyl(0.5, 1).at(2, 0, 0)), part('cone', cone(0.5, 1).at(4, 0, 0)), part('sphere', sphere(0.5).at(6, 0.5, 0)),
  part('capsule', capsule(0.2, 1).at(8, 0.5, 0)), part('torus', torus(0.5, 0.1).at(10, 0.1, 0)),
  part('lathe', lathe([[0.3, 0], [0.5, 0.5], [0.2, 1]]).at(12, 0, 0)), part('extrude', extrude([[-1, -0.5], [1, -0.5], [1, 0.5], [-1, 0.5]], 2).at(15, 0, 0)),
  part('slab', slab([[-1, 0], [1, 0], [0, 2]], 0.4).at(18, 0, 0)),
];`);
  const by = Object.fromEntries(built.parts.map((p) => [p.name, boundsOf(p)]));
  assert.deepEqual(by.box.size, [1, 2, 3]);
  for (const n of ['box', 'cyl', 'cone', 'lathe', 'extrude', 'slab']) assert.equal(by[n].min[1], 0, `${n} stands on y = 0`);
  for (const n of ['sphere', 'capsule']) assert.equal(by[n].min[1], 0, `${n} was lifted by its radius or half height to stand on y = 0`);
  assert.deepEqual(by.cyl.size, [1, 1, 1]); assert.deepEqual(by.extrude.size, [2, 2, 1]);
  // the contract and the GLB agree with the build: triangle sum, one node per part
  assert.equal(contract.triangles, built.parts.reduce((s, p) => s + p.tris, 0));
  assert.equal(info.tris, contract.triangles);
  assert.deepEqual(info.parts.map((p) => p.name).sort(), built.parts.map((p) => p.name).sort());
  assert.deepEqual(contract.parts.find((p) => p.name === 'slab').max.slice(1), [2, 0.2]);
});
