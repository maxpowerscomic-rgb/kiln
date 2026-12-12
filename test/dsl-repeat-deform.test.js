// DSL repetition and deformation (src/dsl.js): .sym .array .radial .refine .refineTo .soften .bend .taper .twist .bulge .warp.
// Counts, bounds and symmetry of the shapes that come back; the kit is used directly.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { loadKit } from '../src/dsl.js';
import { tempDir, buildAll, shapeBounds, boundsOf } from './helpers.js';

const tmp = tempDir('kiln-deform-');
after(tmp.done);
const { box, sphere } = await loadKit();
const vol = (s) => s.m.volume();
const close = (a, b, eps = 1e-3) => assert.ok(Math.abs(a - b) <= eps, `expected ${b}, got ${a}`);
const closeAll = (a, b, eps = 1e-3) => a.forEach((v, i) => close(v, b[i], eps));
const tall = box(1, 2, 1).refine(3);                    // refined once, so there are vertices to bend

test('sym: the shape plus its mirror image across the plane', () => {
  const half = box(1, 1, 1).at(2, 0, 0), both = half.sym('x');
  assert.deepEqual(shapeBounds(both).min, [-2.5, 0, -0.5]); assert.deepEqual(shapeBounds(both).max, [2.5, 1, 0.5]);
  assert.equal(vol(both), 2 * vol(half)); assert.equal(both.tris, 2 * half.tris);
  // symmetric: the bounds are mirror images, and mirroring the result gives the same volume and bounds
  const b = shapeBounds(both), m = shapeBounds(both.mirror('x'));
  assert.deepEqual(b.min, m.min); assert.deepEqual(b.max, m.max);
  // z and y planes work the same way
  const sz = shapeBounds(box(1, 1, 1).at(0, 0, 2).sym('z')); assert.deepEqual([sz.min[2], sz.max[2]], [-2.5, 2.5]);
  const sy = shapeBounds(box(1, 1, 1).at(0, 2, 0).sym('y')); assert.deepEqual([sy.min[1], sy.max[1]], [-3, 3]);      // the box spans y 2..3, and its image -3..-2
  // a shape that straddles the plane overlaps itself: the union is not double counted
  close(vol(box(2, 1, 1).at(0.5, 0, 0).sym('x')), 3, 1e-6);          // x -0.5..1.5 and -1.5..0.5 -> -1.5..1.5
});

test('array: n copies stepping by [dx, dy, dz], the first stays put', () => {
  const a = box(1, 1, 1).array(3, 2, 0, 0);
  assert.deepEqual(shapeBounds(a).min, [-0.5, 0, -0.5]); assert.deepEqual(shapeBounds(a).max, [4.5, 1, 0.5]);
  assert.equal(vol(a), 3); assert.equal(a.tris, 36);
  const up = shapeBounds(box(1, 1, 1).array(4, 0, 1.5, 0)); assert.deepEqual([up.min[1], up.max[1]], [0, 5.5]);
  const diag = shapeBounds(box(1, 1, 1).array(2, 1, 1, 1)); assert.deepEqual(diag.max, [1.5, 2, 1.5]);
  // steps smaller than the size overlap and merge into one solid
  const merged = box(1, 1, 1).array(3, 0.5, 0, 0);
  close(vol(merged), 2, 1e-6); assert.equal(merged.m.status(), 'NoError');
  assert.equal(vol(box(1, 1, 1).array(1, 5, 0, 0)), 1);
});

test('radial: n copies turned evenly about the Y axis, with a start angle', () => {
  const post = box(0.2, 1, 0.2).at(1, 0, 0);
  const r = post.radial(4);
  const b = shapeBounds(r);
  assert.deepEqual(b.min, [-1.1, 0, -1.1]); assert.deepEqual(b.max, [1.1, 1, 1.1]);
  close(vol(r), 4 * vol(post), 1e-6); assert.equal(r.tris, 4 * post.tris);
  // four-fold symmetry: the quarter turn leaves the bounds alone
  closeAll(shapeBounds(r.rot(0, 90, 0)).max, b.max);
  // a start angle of 45 puts the posts on the diagonals: the x extent shrinks to 1 * cos 45 + the post's half-diagonal
  const d = shapeBounds(post.radial(4, 45));
  assert.ok(d.max[0] < b.max[0] - 0.1, `diagonal posts reach ${d.max[0]}`);
  // three copies are not symmetric in x: one post sits at +x, the other two at -0.5
  const three = shapeBounds(post.radial(3));
  assert.ok(three.max[0] > 1 && three.min[0] > -0.7 && three.min[0] < -0.5);
  assert.equal(vol(post.radial(1)), vol(post));
});

test('refine, refineTo and soften: more triangles, same outline (soften rounds the corners)', () => {
  const b = box(1, 2, 1);
  assert.equal(b.refine(1).tris, 12); assert.equal(b.refine(2).tris, 48); assert.equal(b.refine(3).tris, 108);   // n x n per triangle
  assert.deepEqual(shapeBounds(b.refine(3)), shapeBounds(b)); close(vol(b.refine(3)), vol(b), 1e-9);
  assert.ok(b.refineTo(0.25).tris > 300, 'edges split down to about the length asked for');
  assert.ok(b.refineTo(0.25).tris > b.refineTo(0.5).tris);
  // soften: the corners round off, so the volume falls and the size stays within the box; and it is a valid solid
  const s = box(1, 1, 1).soften(2, 60);
  assert.equal(s.tris, 48); assert.ok(vol(s) < 1 && vol(s) > 0.7, `soft volume ${vol(s)}`); assert.equal(s.m.status(), 'NoError');
  assert.ok(shapeBounds(s).size.every((v) => v <= 1 + 1e-6));
  // symmetric about the box centre: the rounded corners are the same all round
  const sb = shapeBounds(s); closeAll([sb.min[0], sb.min[2]], [-sb.max[0], -sb.max[2]], 1e-3);
  // The threshold is the angle (degrees) above which an edge stays sharp. A cube's edges are 90 degrees, so 30 and 60 treat
  // them alike. CURRENT BEHAVIOUR WORTH KNOWING (not changed here): with sharp above 90 no edge counts as sharp, and
  // manifold's smoothOut then swells the cube past its own size (bounds about 1.56 wide, volume about 1.9) instead of
  // rounding it. If that is ever made to stay inside the box, change these two lines.
  close(vol(box(1, 1, 1).soften(2, 30)), vol(s), 1e-9);
  const swelled = box(1, 1, 1).soften(2, 100);
  assert.ok(shapeBounds(swelled).size[0] > 1.5 && vol(swelled) > 1.5);
});

test('bend, taper, twist, bulge and warp change the shape, not the number of triangles', () => {
  const T = tall.tris;
  // bend: the Y extent curves into an arc toward +x (negative toward -x); the base stays on y = 0
  const bent = tall.bend(90), nb = tall.bend(-90);
  const bb = shapeBounds(bent), nbb = shapeBounds(nb);
  assert.equal(bent.tris, T);
  assert.equal(bb.min[1], 0);
  assert.ok(bb.max[0] > 1.2 && bb.max[0] < 1.3, `bent reaches x ${bb.max[0]}`);
  assert.ok(bb.max[1] < 2 - 0.2, 'the arc is shorter in height than the straight bar');
  closeAll([nbb.min[0], nbb.max[0]], [-bb.max[0], 0.5]);                     // the mirror image
  assert.equal(tall.bend(0), tall);
  // taper: 1 at the base, `top` at the top; one number scales x and z, a pair scales them separately
  const t = tall.taper(0.5), tb = shapeBounds(t);
  assert.equal(t.tris, T); assert.deepEqual(tb.size, [1, 2, 1], 'the base keeps the full width');
  close(vol(t), (2 * (1 + 0.5 + 0.25)) / 3, 0.01);        // a square frustum: h (a2 + ab + b2) / 3
  const tx = shapeBounds(tall.taper([0.5, 1])); assert.deepEqual(tx.size, [1, 2, 1]);
  assert.ok(vol(tall.taper([0.5, 1])) > vol(t), 'only x narrows, so more is left than when both narrow');
  assert.ok(vol(tall.taper(2)) > vol(tall), 'a top larger than 1 flares');
  // twist: the square plan turns, so a turned square's corners reach further than its sides; height is untouched
  const w = tall.twist(45), wb = shapeBounds(w);
  assert.equal(w.tris, T); assert.deepEqual([wb.min[1], wb.max[1]], [0, 2]);
  assert.ok(wb.max[0] > 0.69 && wb.max[0] < 0.72, `twisted square reaches ${wb.max[0]}`);
  closeAll([wb.min[0], wb.min[2]], [-wb.max[0], -wb.max[2]]);                // symmetric about the axis
  // bulge: widest in the middle by the amount asked, ends keep their width
  const g = tall.bulge(0.2), gb = shapeBounds(g);
  assert.equal(g.tris, T); close(gb.max[0], 0.5 * (1 + 0.2 * Math.sin(Math.PI / 3)));       // refine(3) has rings at y = 2/3 and 4/3, not at the middle assert.deepEqual([gb.min[1], gb.max[1]], [0, 2]);
  assert.ok(vol(g) > vol(tall));
  closeAll([gb.min[0], gb.min[2]], [-gb.max[0], -gb.max[2]]);
  // warp: any function of a point; returning nothing leaves a point where it was
  const wide = tall.warp((x, y, z) => [x * 2, y, z]);
  assert.deepEqual(shapeBounds(wide).size, [2, 2, 1]); assert.equal(wide.tris, T); close(vol(wide), 2 * vol(tall), 1e-6);
  assert.deepEqual(shapeBounds(tall.warp(() => null)), shapeBounds(tall));
  const lifted = shapeBounds(tall.warp((x, y, z) => [x, y + 3, z])); assert.deepEqual([lifted.min[1], lifted.max[1]], [3, 5]);
  // an unrefined box has no vertices in the middle: bend moves only its corners
  assert.ok(vol(box(1, 2, 1).bend(90)) !== vol(tall.bend(90)));
});

test('deformation through a build: the part keeps a valid solid and the contract bounds follow the bend', async () => {
  const { built, contract, report } = await buildAll(tmp.dir, `
export const meta = { name: 'deform_asset', budget: 8000, placeholder: true };
export default ({ box, sphere, part }) => [
  part('arch', box(0.4, 2, 0.4).refine(6).bend(60).at(0, 0, 0)),
  part('bulb', sphere(0.5).refine(2).bulge(0.3).at(3, 0.5, 0)),
  part('post', box(0.2, 1, 0.2).at(1, 0, 0).radial(3)),
  part('pair', box(0.3, 0.3, 0.3).at(1, 0, 3).sym('x')),
];`);
  for (const p of built.parts) { assert.equal(p.status, 'NoError', p.name); assert.ok(p.volume > 0, p.name); }
  assert.deepEqual(report.errors, []);
  const arch = contract.parts.find((p) => p.name === 'arch');
  assert.ok(arch.max[0] > 0.9, 'the bar leans out to +x'); assert.equal(arch.min[1], 0);
  const pair = boundsOf(built.parts.find((p) => p.name === 'pair'));
  assert.deepEqual([pair.min[0], pair.max[0]], [-1.15, 1.15]);
  assert.equal(built.parts.find((p) => p.name === 'post').tris, 3 * 12);
});
