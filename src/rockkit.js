/**
 * Rock kit: k.rocks.strata (a spire, mesa or boulder stack made of rock beds) and k.rocks.cliff (a tiling canyon wall).
 * Crisp by construction: every bed is a faceted prism, and whole-body facets cut across several beds so the stack
 * reads as one eroded mass. Seeded: same seed, same rock. Every builder takes breakup: true | { amount, facets, depth,
 * budget } (off by default) to break up large flat faces (Shape.breakup, src/quality.js).
 */
import { noise3, random } from './detail.js';

export function makeRocks(k) {
  const { Shape, Manifold, box, extrude, union, slab } = k;
  const LVL = { game: { sides: 9, facets: 6, talus: 5, refine: 1, step: 1 / 40 }, high: { sides: 14, facets: 12, talus: 10, refine: 3, step: 1 / 70 } };

  // breakup (src/quality.js): opt-in, true or { amount, facets, depth, budget }; large flat faces get shallow facets and low noise
  const brk = (shape, b, seed) => (b ? shape.breakup({ seed, ...(typeof b === 'object' ? b : {}) }) : shape);
  // keep the side where n . p <= off (n need not be unit)
  const trim = (m, n, off) => m.trimByPlane([-n[0], -n[1], -n[2]], -off);

  /**
   * strata({ size: [w, h, d], beds: 7 | [{ h, hard }], profile, lean, tilt, joints, talus, facets, seed, detail })
   *   size: outer box. beds: how many (thickness and hardness are varied for you) or a list of { h (share of height), hard }.
   *   profile: (u) => width share at height share u (default a straight column; e.g. a waist and a cap for a hoodoo).
   *   lean: [x, z] metres the top is shifted. tilt: degrees the bedding dips toward +x. recess: how far soft beds sit in (0.12).
   *   joints: vertical cracks cutting through several beds. talus: fallen blocks round the foot. detail: 'game' | 'high'.
   * Returns { rock, talus } shapes (talus may be null), standing on y = 0 and centred on x / z.
   */
  function strata({ size = [2, 3, 1.8], beds = 7, profile = () => 1, lean = [0, 0], tilt = 0, recess = 0.12, joints = 3, talus, facets, seed = 1, detail = 'high', breakup } = {}) {
    const L = LVL[detail] || LVL.high, r = random(seed), [W, H, D] = size;
    const N = L.sides, base = Array.from({ length: N }, () => 0.86 + r() * 0.2);   // one outline shared by every bed: one body
    let list = Array.isArray(beds) ? beds : Array.from({ length: beds }, (_, i) => ({ h: 0.6 + r() * 0.9, hard: i % 2 === 0 ? r() > 0.15 : r() > 0.8 }));
    const tot = list.reduce((s, b) => s + b.h, 0); let y = 0;
    const solids = [];
    list.forEach((b, i) => {
      const h = (b.h / tot) * H, u0 = y / H, u1 = (y + h) / H, s0 = profile(u0) * (b.hard ? 1 : 1 - recess), s1 = profile(u1) * (b.hard ? 0.97 : 1 - recess);
      const j = 1 + (r() - 0.5) * 0.06, off = [lean[0] * u0, lean[1] * u0], rot = (r() - 0.5) * 0.12;
      const pts = base.map((q, n) => { const a = (n / N) * Math.PI * 2 + rot, f = q * j * (1 + (r() - 0.5) * 0.12); return [Math.cos(a) * W * 0.5 * f, Math.sin(a) * D * 0.5 * f]; });
      const sTop = s0 > 0 ? s1 / s0 : 1;
      let m = extrude(pts.map(([x, z]) => [x * s0, z * s0]), h + H * 0.012, { scaleTop: sTop }).at(off[0], y, off[1]);
      // the top of each hard bed is a crisp chamfered ledge
      if (b.hard) m = new Shape(trim(m.m, [0, 1, 0], y + h + H * 0.012));
      solids.push(m.m); y += h;
    });
    let m = Manifold.union(solids);
    // whole-body facets, close to vertical, cutting across beds
    const nf = facets ?? L.facets, bb = m.boundingBox(), c = [(bb.min[0] + bb.max[0]) / 2, 0, (bb.min[2] + bb.max[2]) / 2];
    for (let i = 0; i < nf; i++) {
      const a = (i / nf) * Math.PI * 2 + r() * 0.5, ny = -0.15 + r() * 0.6, n = [Math.cos(a), ny, Math.sin(a)];
      const ext = Math.abs(n[0]) * W * 0.5 + Math.abs(n[2]) * D * 0.5, yc = H * (0.2 + r() * 0.6);
      m = trim(m, n, n[0] * c[0] + n[2] * c[2] + n[1] * yc + ext * (0.7 + r() * 0.2));
    }
    let rock = new Shape(m);
    if (L.refine > 1) rock = rock.refine(L.refine);
    if (tilt) { const t = Math.tan((tilt * Math.PI) / 180); rock = rock.warp((x, y, z) => [x, y + x * t, z]); }
    // gentle erosion of the planes, then joints
    const amp = Math.min(W, D) * 0.03;
    rock = rock.warp((...v) => { v[0] += amp * (noise3(v[0] / (W * 0.3), v[1] / (H * 0.2), v[2] / (D * 0.3), seed) - 0.5) * 2; v[2] += amp * (noise3(v[0] / (W * 0.3) + 7, v[1] / (H * 0.2), v[2] / (D * 0.3), seed) - 0.5) * 2; const f = amp * 0.35 * (noise3(v[0] / (W * 0.08), v[1] / (H * 0.05), v[2] / (D * 0.08), seed + 3) - 0.5) * 2; v[0] += f; v[2] -= f; return v; });
    const cuts = [];
    for (let i = 0; i < joints; i++) {
      const a = r() * Math.PI * 2, h0 = H * r() * 0.5, hh = H * (0.25 + r() * 0.35), dep = Math.min(W, D) * (0.18 + r() * 0.1);
      const px = Math.cos(a) * W * 0.5, pz = Math.sin(a) * D * 0.5;
      cuts.push(box(Math.min(W, D) * 0.035, hh, dep * 2).rot(0, 0, (r() - 0.5) * 16).rot(0, (-a * 180) / Math.PI + 90, 0).at(px, h0, pz));
    }
    if (cuts.length) rock = rock.cut(...cuts);
    rock = new Shape(rock.m.trimByPlane([0, 1, 0], 0));
    // talus: chiselled blocks round the foot, inside the footprint
    const nt = talus ?? L.talus, blocks = [];
    for (let i = 0; i < nt; i++) {
      const a = (i / nt) * Math.PI * 2 + r() * 0.5, s = Math.min(W, D) * (0.1 + r() * 0.16);
      const rr = 0.5 * profile(0) * (0.92 + r() * 0.08) - s * 0.1;
      blocks.push(k.rock([s * 1.3, s * 0.75, s], { seed: seed * 31 + i, facets: detail === 'game' ? 10 : 14, depth: 0.35 }).rot(0, r() * 360, 0).at(Math.cos(a) * W * rr, 0, Math.sin(a) * D * rr));
    }
    return { rock: brk(rock, breakup, seed), talus: blocks.length ? union(...blocks) : null };
  }

  /**
   * cliff({ width, height, depth, beds, buttresses, alcoves, setback, talus, joints, step, seed, detail })
   *   A canyon wall section facing +z, x from -width/2 to +width/2, standing on y = 0, back face at z = -depth.
   *   Tiles along x: every bed's front line repeats exactly with period `width`, the erosion noise wraps round in x
   *   and fades to nothing sideways at the ends, and the ends are flat cuts at x = +-width/2, so copies placed
   *   `width` apart meet with no step. Broken top notches, alcoves, joints and talus blocks keep away from the ends.
   *   dip: how far bed interfaces wave up and down along the wall, as a share of height (0.035): beds thicken and thin, none runs level.
   *   undulate: how far each bed's front line swings in and out on its own (0.025 of height). thin: 0..1 how unequal bed thicknesses are (0.5).
   *   step: metres between points along the front (default width / 40 game, / 70 high): the main triangle knob.
   * Returns { wall, talus } (talus: a debris slope plus fallen blocks along the foot, also tiling).
   */
  function cliff({ width = 40, height = 30, depth, beds = 9, buttresses = 3, alcoves = 2, setback = 0.12, talus = 0.18, joints = 6, step, seed = 1, detail = 'high', dip = 0.035, undulate = 0.025, thin = 0.5, breakup } = {}) {
    const L = LVL[detail] || LVL.high, r = random(seed), W = width, H = height, Dp = depth ?? Math.max(6, H * 0.3);
    const st = step || W * (detail === 'game' ? 1 / 40 : 1 / 55), N = Math.max(8, Math.round(W / st)), xs = Array.from({ length: N + 1 }, (_, i) => -W / 2 + (i / N) * W);
    const per = (x) => (2 * Math.PI * (x + W / 2)) / W;   // phase that wraps once per tile
    const waves = [1, 2, 3, 5, 7].map((f) => ({ f, a: (H * 0.03) / f ** 0.7 * (0.5 + r()), p: r() * 6.283 }));
    const bx = Array.from({ length: buttresses }, (_, i) => (i + 0.5) / buttresses + (r() - 0.5) * 0.15);   // tile shares
    const ax = Array.from({ length: alcoves }, () => 0.15 + r() * 0.7);
    const dPer = (x, c) => { let d = Math.abs((x + W / 2) / W - c); return Math.min(d, 1 - d) * W; };   // periodic distance
    const front = (x) => { let z = 0; for (const w of waves) z += w.a * Math.sin(w.f * per(x) + w.p); for (const c of bx) z += Math.max(0, 1 - dPer(x, c) / (W * 0.07)) * H * 0.09; for (const c of ax) z -= Math.max(0, 1 - dPer(x, c) / (W * 0.05)) ** 0.7 * H * 0.08; return z; };
    const list = Array.from({ length: beds }, (_, i) => ({ h: 0.5 + r() * (0.6 + 2.2 * thin * r()), hard: i % 2 === 1 ? r() > 0.15 : r() > 0.85 }));
    const tot = list.reduce((s, b) => s + b.h, 0); const solids = [];
    const dA = H * dip, dp = [r() * 6.283, r() * 6.283, r() * 6.283];
    // the interface under every bed, as a height that waves along the wall (periodic in x): beds thicken and thin, none runs level
    const dipAt = (x, yv) => (dA > 0 ? Math.min(1, yv / (H * 0.1)) * dA * (Math.sin(per(x) + dp[0] + (yv / H) * 5.0) + 0.7 * Math.sin(2 * per(x) + dp[1] - (yv / H) * 7.0) + 0.4 * Math.sin(3 * per(x) + dp[2] + (yv / H) * 11.0)) : 0);
    const M = Math.max(24, Math.round(W / Math.max(st * 2.5, H * 0.045))), px = Array.from({ length: M + 1 }, (_, i) => -W / 2 + (i / M) * W);   // the dip is smooth: a coarser profile is enough
    const yb = [0]; list.forEach((b) => yb.push(yb[yb.length - 1] + (b.h / tot) * H));
    const rj = random(seed + 777), jag = xs.map(() => (rj() - 0.5));   // crisp facet breaks per front point (own random stream: the beds do not depend on `step`)
    list.forEach((b, i) => {
      const u = yb[i] / H, bedJag = H * (b.hard ? 0.012 : 0.02), proud = b.hard ? H * (0.018 + 0.03 * r()) : -H * (0.015 + 0.03 * r());
      const ph = r() * 6.283, bw = H * 0.02, f1 = 1 + Math.floor(r() * 2), f2 = 3 + Math.floor(r() * 3), p1 = r() * 6.283, p2 = r() * 6.283, bA = H * undulate * (0.4 + r());
      const pts = xs.map((x, n) => [x, front(x) + proud - u * H * setback + (n === 0 || n === N ? 0 : jag[(n + i * 3) % N]) * bedJag * 2 + bw * Math.sin(3 * per(x) + ph) + bA * (Math.sin(f1 * per(x) + p1) + 0.6 * Math.sin(f2 * per(x) + p2))]);
      pts[N] = [W / 2, pts[0][1]];
      const outline = [...pts, [W / 2, -Dp], [-W / 2, -Dp]].reverse();
      let plan = extrude(outline, H * 1.8).at(0, -H * 0.3, 0);
      if (plan.m.isEmpty()) plan = extrude([...pts, [W / 2, -Dp], [-W / 2, -Dp]], H * 1.8).at(0, -H * 0.3, 0);
      const lo = px.map((x) => [x, yb[i] + dipAt(x, yb[i])]), hi = px.map((x) => [x, yb[i + 1] + dipAt(x, yb[i + 1]) + H * 0.004]).reverse();
      solids.push(plan.keep(slab([...lo, ...hi], 4 * (Dp + H))).m);
    });
    let wall = new Shape(Manifold.union(solids));
    if (L.refine > 1) wall = wall.refineTo(Math.max(st * 1.6, H * 0.03));
    // erosion: noise that wraps in x and stops moving x near the ends, so the end faces stay flat and match
    const R = W / (2 * Math.PI);
    wall = wall.warp((...v) => {
      const a = per(v[0]), cx = Math.cos(a) * R, sx = Math.sin(a) * R, sc = H * 0.18, amp = H * 0.012;
      const n1 = noise3(cx / sc, v[1] / (sc * 0.6) + sx / sc, v[2] / sc, seed) - 0.5, n2 = noise3(cx / sc + 9, v[1] / (sc * 0.6) + sx / sc, v[2] / sc, seed + 1) - 0.5;
      const endFade = Math.min(1, (W / 2 - Math.abs(v[0])) / (st * 1.5));
      if (v[2] > -Dp * 0.6) v[2] += n1 * amp * 2;
      v[0] += n2 * amp * 2 * Math.max(0, endFade);
      return v;
    });
    // broken top edge, vertical joints, and keep a clean back and floor
    const cuts = [];
    for (let i = 0; i < Math.round(W / (H * 0.35)); i++) { const x = (r() - 0.5) * (W - H * 0.5), w = H * (0.03 + r() * 0.08), d = H * (0.04 + r() * 0.1); cuts.push(k.hull(...[-Dp * 1.5, Dp * 1.5].flatMap((z) => [[x - w, H + 1, z], [x + w * (0.6 + r() * 0.8), H + 1, z], [x + (r() - 0.5) * w, H - d, z]]))); }
    // stepped skyline: the top beds break back from the face in blocks
    for (let i = 0; i < Math.round(W / (H * 0.25)); i++) { const x = (r() - 0.5) * (W - H * 0.4), w = H * (0.1 + r() * 0.25), d = H * (0.05 + r() * 0.1), back = H * (0.05 + r() * 0.12); cuts.push(box(w, d * 2, Dp).at(x, H - d, front(x) - H * setback - back + Dp / 2)); }
    for (let i = 0; i < joints; i++) { const x = (r() - 0.5) * (W - H * 0.3), hh = H * (0.25 + r() * 0.4), y0 = H * r() * 0.5; cuts.push(box(H * 0.012, hh, H * 0.12).rot(0, (r() - 0.5) * 30, 0).at(x, y0, front(x) + H * 0.04 - (y0 / H) * H * setback)); }
    wall = wall.cut(...cuts);
    wall = new Shape(wall.m.trimByPlane([0, 1, 0], 0).trimByPlane([1, 0, 0], -W / 2).trimByPlane([-1, 0, 0], -W / 2));
    // talus: a debris slope with a tiling front, plus fallen blocks away from the ends
    let tal = null;
    if (talus > 0) {
      const tH = H * talus, tz = (x) => front(x) + tH * 1.3 + H * 0.03 * Math.sin(2 * per(x) + 1.3);
      const pts = xs.map((x) => [x, tz(x)]); pts[N] = [W / 2, pts[0][1]];
      // the slope: one convex wedge per front segment (back top against the wall, toe out on the ground), unioned
      const wedges = [];
      for (let i = 0; i < N; i++) {
        const x0 = xs[i], x1 = xs[i + 1], f0 = i === 0 ? tz(xs[N]) : tz(x0), f1 = tz(x1), b0 = front(x0) - H * 0.06, b1 = front(x1) - H * 0.06;
        wedges.push(k.hull([x0, 0, f0], [x1, 0, f1], [x0, 0, b0 - H * 0.05], [x1, 0, b1 - H * 0.05], [x0, tH * (0.85 + 0.3 * Math.sin(5 * per(x0))), b0], [x1, tH * (0.85 + 0.3 * Math.sin(5 * per(x1))), b1]).m);
      }
      const slope = new Shape(Manifold.union(wedges));
      const blocks = []; const nb = Math.round(W / (H * 0.12)) * (detail === 'game' ? 1 : 2);
      for (let i = 0; i < nb; i++) { const x = (r() - 0.5) * (W - H * 0.4), s = H * (0.02 + r() * 0.05), z = front(x) + tH * (0.6 + r() * 0.8); blocks.push(k.rock([s * 1.4, s * 0.8, s * 1.1], { seed: seed * 17 + i, facets: detail === 'game' ? 9 : 13, depth: 0.35 }).rot(0, r() * 360, 0).at(x, 0, z)); }
      tal = union(slope, ...blocks);
      tal = new Shape(tal.m.trimByPlane([1, 0, 0], -W / 2).trimByPlane([-1, 0, 0], -W / 2).trimByPlane([0, 1, 0], 0));
    }
    return { wall: brk(wall, breakup, seed), talus: tal, front };
  }


  /**
   * hoodoo({ height, width, lean: [x, z], lobes, cap, waist, seed, tris, facets, detail }) -> a lumpy eroded column: a foot, a pinched waist, one or two bulges and an overhanging caprock, built as a blob of
   * eggs (so every joint melts), then cut with chiselled planes so the faces stay crisp and the overhang undercut. Standing on y = 0, centred on x / z. Returns a Shape.
   *   waist: how thin the pinch is (0.35..0.7 of width), cap: how far the cap overhangs (1.0..1.5 of width), lobes: extra bulges (2).
   */
  function hoodoo({ height = 6, width = 2, lean = [0, 0], lobes = 2, cap = 1.3, waist = 0.5, seed = 1, tris = 1800, facets = 7, detail, breakup } = {}) {
    const r = random(seed), W = width, H = height, items = [];
    const at = (u) => [lean[0] * u * u + (r() - 0.5) * W * 0.12, lean[1] * u * u + (r() - 0.5) * W * 0.12];
    // foot: a broad flared base
    let [x, z] = at(0); items.push({ egg: [x, H * 0.06, z, W * 0.62, H * 0.07, W * 0.55] });
    [[0.16, 0.5], [0.3, waist * 0.95]].forEach(([u, w], i) => { [x, z] = at(u); items.push({ egg: [x, H * u, z, W * (0.5 * (1 - 0.35 * i) + 0.14 * (r() - 0.3)) * Math.max(w * 1.1, 0.4), H * 0.1, W * 0.45 * Math.max(w * 1.05, 0.4)] }); });
    for (let i = 0; i < lobes; i++) { const u = 0.4 + (0.3 * (i + 0.5)) / lobes; [x, z] = at(u); const w = waist + (1 - waist) * (0.35 + 0.5 * r()); items.push({ egg: [x, H * u, z, W * 0.5 * w, H * (0.07 + 0.04 * r()), W * 0.46 * w] }); }
    // caprock: wide, flat, overhanging, with a small crown
    [x, z] = at(0.8); items.push({ egg: [x, H * 0.8, z, W * 0.5 * cap, H * 0.075, W * 0.46 * cap] });
    [x, z] = at(0.9); items.push({ egg: [x + W * 0.1, H * 0.89, z - W * 0.05, W * 0.3 * cap, H * 0.05, W * 0.26 * cap] });
    [x, z] = at(0.96); items.push({ egg: [x, H * 0.95, z, W * 0.13, H * 0.045, W * 0.12] });
    const sm = W * 0.2;
    let m = k.blob(items, { smooth: sm, detail: detail || W / 16, tris });
    // chiselled planes through the surface, kept steep enough that the cap overhang stays
    const bb = m.bounds(), cx = (bb.min[0] + bb.max[0]) / 2, cz = (bb.min[2] + bb.max[2]) / 2;
    let mm = m.m;
    for (let i = 0; i < facets; i++) {
      const a = (i / facets) * Math.PI * 2 + r() * 0.5, ny = -0.3 + r() * 0.5, n = [Math.cos(a), ny, Math.sin(a)], yc = H * (0.1 + r() * 0.85), uc = yc / H;
      const reach = W * (0.5 * (uc > 0.74 && uc < 0.88 ? cap : uc > 0.25 && uc < 0.45 ? waist : 0.62)) * (0.98 + r() * 0.25);
      mm = trim(mm, n, n[0] * cx + n[2] * cz + n[1] * yc + reach);
    }
    m = new Shape(mm).warp((px, py, pz) => { const f = Math.min(1, py / (H * 0.1)), g = W * 0.03; return [px + g * f * (noise3(px / (W * 0.25), py / (H * 0.08), pz / (W * 0.25), seed) - 0.5) * 2, py, pz + g * f * (noise3(px / (W * 0.25) + 5, py / (H * 0.08), pz / (W * 0.25), seed + 1) - 0.5) * 2]; });
    return brk(new Shape(m.m.trimByPlane([0, 1, 0], 0)), breakup, seed);
  }

  return { strata, cliff, hoodoo };
}
