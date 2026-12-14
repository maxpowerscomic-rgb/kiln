/**
 * Vehicle pieces, reached as k.vehicle.*: a lofted body, a cabin with real window openings, wheels, and the fittings that make a car look
 * engineered. Cars face +Z; +X is the car's left. Everything is in metres.
 */
export function makeVehicle(k) {
  const { box, cyl, lathe, sweep, slab, union, loft, Shape, Manifold, torus } = k;
  const S = [1, -1], join = (a) => new Shape(Manifold.compose(a.map((s) => s.m)));

  /**
   * One slice of a body. y heights: top (centre line), deck (outer edge of the bonnet or boot), belt (the shoulder crease), sill, floor.
   * x half-widths: deckX, beltX, waistX (door skin, between belt and sill), sillX.
   */
  const slice = (at, { top, deck = top - 0.03, belt = deck - 0.1, sill = 0.28, floor = sill - 0.06, beltX, deckX = beltX * 0.8, waistX = beltX - 0.03, sillX = waistX - 0.02, hard = false }) => ({ at, hard, points: [[0, top], [deckX, deck, 1], [beltX, belt, 1], [waistX, (belt + sill) / 2], [sillX, sill, 1], [sillX * 0.9, floor, 1], [0, floor]] });
  const body = (rows, o = {}) => loft(rows.map(([at, r]) => slice(at, r)), { sym: true, steps: 4, seg: 3, ...o });

  /**
   * A blade: a long flowing form with a crisp ridge, for fenders, pods, fins, noses and fairings. rows: [z, { x, y, w, up, down, lean, round }]
   * x, y: where its widest line runs. w: half-width. up / down: how far it rises above and hangs below that line. lean: ridge pushed sideways. full: 0 to 1 squares the shoulders, so a fender covers the whole tyre.
   */
  const blade = (rows, { soft = false, steps = 4, seg = 2, belt = true } = {}) => loft(rows.map(([at, { x = 0, y, w, up = w, down = up, lean = 0, hard = false, full = 0 }]) => { const sx = w * (0.74 + 0.18 * full), sy = up * (0.62 + 0.26 * full); return { at, hard, points: [[x + lean, y + up, soft ? 0 : 1], [x + sx, y + sy, full > 0.5 ? 1 : 0], [x + w, y, belt ? 1 : 0], [x + w * 0.8, y - down * 0.62], [x, y - down], [x - w * 0.8, y - down * 0.62], [x - w, y, belt ? 1 : 0], [x - sx, y + sy, full > 0.5 ? 1 : 0]].reverse() }; }), { steps, seg });

  /** Wheel-arch cutters and matching flares for wheels: [{ x, y, z, r, w }] (left side; mirrored). gap: air round the tyre. */
  const arches = (wheels, { gap = 0.04, lip = 0.06, proud = 0.05, inner = 0.12, flat = 0, edge = null, band = 9 } = {}) => {
    const tube = (r, a, b, seg = 28) => cyl(r, b - a, { seg }).rot(0, 0, -90).at(a, 0, 0), cut = [], flare = [], bolts = [];
    for (const w of wheels) { const R = w.r + gap, x0 = w.x - w.w / 2 - inner, x1 = w.x + w.w / 2 + 0.5, e = edge ?? w.x + w.w / 2; const c = tube(R, x0, x1).at(0, w.y, w.z).add(box(x1 - x0, R, R * 2).at((x0 + x1) / 2, w.y - R, w.z)); const f = tube(R + lip, Math.max(w.x - w.w / 2 + 0.04, e + proud - band), e + proud).at(0, w.y, w.z).cut(tube(R, 0, 4).at(0, w.y, w.z), box(4, 4, 4).at(w.x, w.y - 4 - R * (0.28 + flat), w.z)); for (const s of S) { cut.push(s > 0 ? c : c.mirror('x')); flare.push(s > 0 ? f : f.mirror('x')); for (let i = 0; i < 7; i++) { const a = ((i / 6) * 150 + 15) * (Math.PI / 180); bolts.push(cyl(0.012, 0.012, { seg: 6 }).rot(0, 0, -90 * s).at(s * (e + proud - 0.002), w.y + Math.sin(a) * (R + lip * 0.52), w.z + Math.cos(a) * (R + lip * 0.52))); } } }
    return { cut: union(...cut), flares: union(...flare), bolts: join(bolts) };
  };


  /**
   * shell: a one-piece body. One continuous lofted skin, fender crowns rising over each wheel, a valley between crown and centre line, wheel arches already cut,
   * and dark liners (wheel tubs) so the arches cannot be seen through. wheels: [{ x, y, z, r, w }] (as for arches). rows: tail to nose, [z, { mid, crown, halfW, ... }]:
   * mid: centre-line height. valley: height of the dip between centre line and crown (default mid). crown: height of the fender crown. crownX: its half-width (default halfW - 0.12).
   * halfW: widest half-width. shoulder: height at halfW (default crown - 0.06). sill, sillX (default halfW - 0.1), floor (default sill - 0.06). Over a wheel keep shoulder above the tyre top so it is covered.
   * opts: { gap, lip, proud, inner, band } as for arches; creases: { shoulder, crown } (true = hard line along the whole length; the sill is always crisp); steps, seg for the loft; hard: [z, ...] stations with a crease across.
   * Returns { skin, liners, solid, arches }: skin = solid with the arches cut; liners = dark tubs to make a part from (rides inside the skin); solid = skin before cutting; arches = the v.arches result (flares, bolts).
   */
  const shell = (wheels, rows, { gap = 0.045, lip = 0.024, proud = 0.03, inner = 0.12, band = 0.06, creases = {}, steps = 4, seg = 3, hard = [], coverage = 0, liner = 0.03 } = {}) => {
    const sec = ([at, r]) => { const hw = r.halfW, cx = r.crownX ?? hw - 0.12, sh = r.shoulder ?? r.crown - 0.06, sill = r.sill ?? 0.25, sx = r.sillX ?? hw - 0.1, fl = r.floor ?? sill - 0.06, mid = r.mid;
      return { at, hard: hard.includes(at), points: [[0, mid], [cx * 0.55, r.valley ?? mid], [cx, r.crown, creases.crown ? 1 : 0], [(cx + hw) / 2, r.crown + (sh - r.crown) * 0.4], [hw, sh, creases.shoulder ? 1 : 0], [hw * 0.985, (sh + sill) / 2], [sx, sill, 1], [sx * 0.9, fl, 1], [0, fl]] }; };
    // Optional longitudinal rail just inside each tyre. Broadens a narrow
    // crown before the arch cut, leaving the centre valley unchanged.
    const sections = rows.map(sec);
    if (coverage) {
      if (!(coverage > 0 && Number.isFinite(coverage))) throw Error('shell: invalid coverage');
      for (const section of sections) {
        const [vx,vy] = section.points[1], [cx,cy] = section.points[2];
        const wheel = wheels.reduce((a,b)=>Math.abs(a.z-section.at)<Math.abs(b.z-section.at)?a:b);
        const x = Math.max(vx+.1*(cx-vx),Math.min(cx-.1*(cx-vx),wheel.x-wheel.w/2-inner-.015));
        const f = Math.max(0,1-Math.abs(section.at-wheel.z)/(wheel.r+gap+.28));
        const baseline = vy+(cy-vy)*(x-vx)/(cx-vx);
        const roof = wheel.y+Math.sqrt(Math.max(0,(wheel.r+gap)**2-(section.at-wheel.z)**2));
        section.points.splice(2,0,[x,Math.max(baseline, Math.min(cy,roof+coverage)*Math.min(1,4*f))]);
      }
    }
    const solid = loft(sections, { sym: true, steps, seg }), ar = arches(wheels, { gap, lip, proud, inner, band }), skin = solid.cut(ar.cut);
    const wide = arches(wheels, { gap: gap + liner, lip, proud, inner: inner + liner, band }).cut, liners = wide.cut(ar.cut).keep(solid);
    return { skin, liners, solid, arches: ar };
  };

  /** A wheel at the origin, axle along X, outer face toward +X. rim: 'five', 'mesh', 'disc', 'beadlock', 'steel', 'turbine'. tread: 'slick', 'road', 'block', 'mud'. */
  function wheel({ r = 0.45, w = 0.34, rim = 'five', tread = 'road', rimR = r * 0.66, dish = 0.08, seg = 26 } = {}) {
    const turn = (s) => s.rot(0, 0, -90), h = w / 2, sh = Math.min(0.05, r * 0.09), ty = turn(lathe([[rimR, -h * 0.86], [rimR + 0.012, -h], [r - sh * 1.6, -h], [r - sh * 0.3, -h + sh * 0.9], [r, -h + sh * 1.8], [r, h - sh * 1.8], [r - sh * 0.3, h - sh * 0.9], [r - sh * 1.6, h], [rimR + 0.012, h], [rimR, h * 0.86]], { seg, closed: true })); const knobs = [];
    const n = { slick: 0, road: 0, block: 18, mud: 13 }[tread], H = tread === 'mud' ? 0.045 : 0.022;
    for (let i = 0; i < n; i++) for (const s of S) knobs.push(box(H + 0.02, w * (tread === 'mud' ? 0.46 : 0.34), (2 * Math.PI * r) / n * (tread === 'mud' ? 0.42 : 0.55)).rot(0, 0, 0).at(0, -w * 0.17, 0).rot(s * (tread === 'mud' ? 16 : 8), 0, 0).at(r - 0.01 + H / 2 - 0.005, s * h * (tread === 'mud' ? 0.54 : 0.58), 0).rot(0, (360 * (i + (s > 0 ? 0 : 0.5))) / n, 0));
    const tyre = knobs.length ? join([ty, turn(join(knobs))]) : ty;
    const barrel = lathe([[rimR * 0.9, -h * 0.8], [rimR + 0.004, -h * 0.84], [rimR + 0.004, h * 0.9], [rimR * 0.97, h + 0.008], [rimR * 0.88, h - 0.005], [rimR * 0.86, h - dish]], { seg, closed: true }), face = h - dish, out = [barrel], R = rimR * 0.9;
    const spoke = (n2, wi, wo, th, bend = 0) => { for (let i = 0; i < n2; i++) out.push(slab([[-wi / 2, 0.03], [wi / 2, 0.03], [wo / 2 + bend, R], [-wo / 2 + bend, R]], th, { bevel: th * 0.25 }).rot(90, 0, 0).at(0, face - th / 2 + 0.005, 0).rot(0, (360 * i) / n2, 0)); };
    if (rim === 'five') spoke(5, 0.075, 0.05 + r * 0.06, 0.05); else if (rim === 'mesh') { spoke(10, 0.03, 0.022, 0.035, 0.05); spoke(10, 0.03, 0.022, 0.035, -0.05); } else if (rim === 'turbine') spoke(9, 0.05, 0.085, 0.02, 0.07); else { const d = lathe([[0, face], [R * 0.45, face + 0.005], [R * 0.62, face - 0.035], [R, face - 0.005], [R, face - 0.03], [0, face - 0.05]], { seg: 24 }); out.push(rim === 'disc' ? lathe([[0, h - 0.015], [R * 0.6, h - 0.02], [R, h - 0.055], [R, h - 0.08], [0, h - 0.08]], { seg }) : d.cut(...Array.from({ length: 8 }, (_, i) => cyl(R * 0.1, 1, { seg: 10 }).at(R * 0.74, -0.3, 0).rot(0, i * 45, 0)))); }
    if (rim === 'beadlock') { out.push(lathe([[rimR * 0.9, h - 0.005], [rimR * 1.03, h - 0.005], [rimR * 1.03, h + 0.02], [rimR * 0.9, h + 0.02]], { seg, closed: true })); for (let i = 0; i < 16; i++) out.push(cyl(0.011, 0.014, { seg: 6 }).at(rimR * 0.965, h + 0.018, 0).rot(0, i * 22.5, 0)); }
    const hub = rim === 'disc' ? h - 0.02 : face; out.push(cyl(rimR * 0.2, 0.045, { seg: 14, r2: rimR * 0.15 }).at(0, hub - 0.005, 0)); for (let i = 0; i < 5; i++) out.push(cyl(0.011, 0.018, { seg: 6 }).at(rimR * 0.31, hub, 0).rot(0, i * 72 + 36, 0));
    return { tyre, rim: turn(join(out)), brake: turn(cyl(rimR * 0.74, 0.025, { seg: 22 }).at(0, face - 0.09, 0)), caliper: turn(box(rimR * 0.34, 0.07, rimR * 0.62, { round: 0.01, seg: 1 }).at(rimR * 0.58, face - 0.115, 0)) };
  }
  /** All four wheels as finished parts with the standard names and joints. set: [{ x, y, z, r, w, rim, tread }] front then rear. */
  function wheels(set, { rim = { surf: 'metal' }, tyre = { surf: { type: 'rubber', dirt: 0.7 } }, caliper = '#c9291f' } = {}) {
    const out = [], calipers = []; set.forEach((q, i) => { const g = wheel(q), end = i ? 'rear' : 'front'; for (const s of S) { const n = `wheel_${end}_${s > 0 ? 'left' : 'right'}`, at = (x) => (s > 0 ? x : x.mirror('x')).at(s * q.x, q.y, q.z), joint = { type: 'spin', pivot: [s * q.x, q.y, q.z], axis: [1, 0, 0] }; out.push(k.part(n, at(g.tyre), { ...tyre, joint, smooth: 38 }), k.part(n + '_rim', at(g.rim), { ...rim, rides: n, smooth: 32 })); if (!['disc', 'steel', 'beadlock'].includes(q.rim)) { out.push(k.part(n + '_disc', at(g.brake), { surf: { type: 'metal', wear: 0, dirt: 0.3 }, rides: n })); calipers.push(at(g.caliper)); } } });
    if (calipers.length) out.push(k.part('calipers', join(calipers), { surf: { type: 'paint', color: caliper } })); return out;
  }

  /**
   * A cabin: painted frame over a dark glass core, with the window openings cut through. rows: [z, { w, y, h, ... }] slices from back to front,
   * each { roof: height, roofX: half-width at the roof, baseX: half-width at the base, base: height }. side / front / back: window outlines ([z, y] and [x, y]).
   */
  function cabin(rows, { side = [], front = [], back = [], skin = 0.035, top = [] } = {}) {
    const sec = (g) => rows.map(([at, r]) => ({ at: at, points: [[0, r.roof - g], [r.roofX * 0.72 - g, r.roof - 0.012 - g, 1], [r.roofX - g, r.roof - 0.06 - g], [r.baseX - g, r.base, 1], [0, r.base]] })), out = loft(sec(0), { sym: true, steps: 4, seg: 3 }), a = rows[0][0], b = rows.at(-1)[0], L = Math.abs(b - a), glass = loft(sec(skin).map((s) => ({ ...s, at: s.at - Math.sign(s.at - (a + b) / 2) * skin * 0.9 * (Math.abs(s.at - (a + b) / 2) / (L / 2)) })), { sym: true, steps: 4, seg: 3 });
    const mid = (a + b) / 2, cuts = [...side.map((p) => slab(p.map(([z, y]) => [-z, y]), 6).rot(0, 90, 0)), ...front.map((p) => slab(p, L * 0.5 + 1).at(0, 0, mid + L * 0.25 + 0.5)), ...back.map((p) => slab(p, L * 0.5 + 1).at(0, 0, mid - L * 0.25 - 0.5)), ...top.map((p) => k.extrude(p, 6))];
    const cy = (rows[0][1].base + Math.max(...rows.map((r) => r[1].roof))) / 2; return { frame: out.cut(glass.scale(0.998, 1, 0.998), ...cuts), glass: glass.at(0, -cy, -mid).scale(0.988).at(0, cy, mid) };
  }

  // ---- fittings
  const tubeRun = (pts, r = 0.025, sides = 8) => sweep(pts, { profile: r, sides });
  const both = (f) => union(f, f.mirror('x'));
  /** A rounded lamp with a deep bezel, facing +Z: { bezel, lens }. shape 'round' (r) or 'slot' (w, h). */
  const lamp = ({ r = 0.09, w = 0, h = 0.06, depth = 0.08 } = {}) => (w ? { bezel: box(w + 0.04, h + 0.04, depth, { round: 0.015, seg: 1 }).cut(box(w, h, depth).at(0, 0.02, 0.025)), lens: box(w, h, 0.03, { round: 0.008, seg: 1 }).at(0, 0.02, -0.005) } : { bezel: lathe([[r * 1.0, 0], [r * 1.22, 0], [r * 1.22, depth * 0.8], [r * 1.12, depth], [r * 1.0, depth * 0.75]], { seg: 20, closed: true }).rot(90, 0, 0).at(0, 0, -depth / 2), lens: lathe([[0, 0], [r * 1.03, 0], [r * 1.03, depth * 0.3], [r * 0.6, depth * 0.5], [0, depth * 0.58]], { seg: 18 }).rot(90, 0, 0).at(0, 0, -depth / 2) });
  /** Grille bars in a w x h opening, facing +Z, centred on the origin. */
  const grille = (w, h, { bars = 5, up = 2, t = 0.014 } = {}) => join([...Array.from({ length: bars }, (_, i) => box(w, t, 0.03).at(0, -h / 2 + (h * (i + 0.5)) / bars - t / 2, 0)), ...Array.from({ length: up }, (_, i) => box(t, h, 0.026).at(-w / 2 + (w * (i + 1)) / (up + 1), -h / 2, 0))]);
  /** A wing: a curved blade w wide with end plates and two brackets down to y = 0. */
  const wing = (w, { chord = 0.3, height = 0.35, plate = 0.2, posts = w * 0.27, tilt = 8 } = {}) => union(slab([[-chord / 2, 0], [-chord * 0.3, 0.03], [chord * 0.1, 0.035], [chord / 2, 0.012], [chord * 0.1, 0.008]], w).rot(0, -90, 0).rot(tilt, 0, 0).at(0, height, 0), ...S.flatMap((s) => [slab([[-chord * 0.62, -plate * 0.55], [chord * 0.55, -plate * 0.4], [chord * 0.6, plate * 0.35], [-chord * 0.62, plate * 0.5]], 0.018, { bevel: 0.004 }).rot(0, -90, 0).at(s * w / 2, height, 0), slab([[-chord * 0.35, 0], [chord * 0.2, 0], [chord * 0.12, height + 0.01], [-chord * 0.12, height + 0.01]], 0.022).rot(0, -90, 0).at(s * posts, 0, 0)]));
  const exhaust = (r = 0.05, l = 0.3) => lathe([[r * 0.82, 0], [r, 0], [r, l - 0.02], [r * 1.12, l], [r * 0.95, l + 0.008], [r * 0.82, l - 0.02]], { seg: 16, closed: true }).add(torus(r * 1.02, r * 0.14, { seg: 16, tube: 6 }).at(0, l * 0.35, 0)).rot(-90, 0, 0);
  const mirrorArm = () => union(tubeRun([[0, 0, 0], [0.09, 0.05, 0.01]], 0.012, 6), box(0.15, 0.095, 0.07, { round: 0.025, seg: 2 }).at(0.15, 0.02, 0));
  const louvres = (w, n, { gap = 0.055, d = 0.035 } = {}) => join(Array.from({ length: n }, (_, i) => box(w, 0.012, d, { round: 0.004, seg: 1 }).rot(-24, 0, 0).at(0, 0.006, (i - (n - 1) / 2) * gap)));
  /** A coil-over shock from a to b: { rod, coil }. */
  const shock = (a, b, r = 0.045) => { const at = (t) => a.map((q, i) => q + (b[i] - q) * t); return { rod: tubeRun([a, b], r * 0.42, 8), coil: join(Array.from({ length: 7 }, (_, i) => tubeRun([at(0.22 + i * 0.095), at(0.22 + i * 0.095 + 0.045)], r, 10))) }; };
  /** Double wishbones, hub carriers, axles and shocks for a wheel set, both sides. ix: half-width of the chassis where the arms start. lift: how high the shock tops sit above the hub. */
  const suspension = (set, { ix = 0.36, lift = 0.4, r = 0.02, shocks = true } = {}) => { const arms = [], coils = []; for (const w of set) { const hx = w.x - w.w / 2 + 0.03, q = w.r * 0.3; for (const y of [-q, q]) arms.push(...[-0.2, 0.2].map((d) => tubeRun([[ix, w.y + y * 0.7, w.z + d], [hx, w.y + y, w.z]], r, 7))); arms.push(tubeRun([[ix, w.y, w.z], [hx + 0.05, w.y, w.z]], r * 1.5, 8), box(0.06, q * 2.3, 0.1, { round: 0.012, seg: 1 }).at(hx, w.y - q * 1.15, w.z)); if (shocks) { const c = shock([hx - 0.08, w.y - q * 0.7, w.z + 0.08], [ix + 0.02, w.y + lift, w.z + 0.08], r * 2.2); arms.push(c.rod); coils.push(c.coil); } } const two = (l) => join([...l, ...l.map((q) => q.mirror('x'))]); return { arms: two(arms), coils: coils.length ? two(coils) : null }; };
  /** A jet turbine pointing back along -Z, its mouth at z = 0: { core, ribs, petals, pipes, glow }. Scale by r (about 0.2) and l (about 1.1). */
  const turbine = ({ r = 0.2, l = 1.1 } = {}) => { const T = (s) => s.rot(-90, 0, 0), p = (a, b) => [a * r, b * l]; return { core: T(lathe([p(0.6, 0), p(0.95, 0.02), p(1, 0.11), p(0.8, 0.16), p(0.8, 0.45), p(1, 0.53), p(1.05, 0.7), p(0.85, 0.94), p(0.75, 0.92), p(0.85, 0.78), p(0.6, 0.65), p(0, 0.65)], { seg: 26 })), ribs: T(join(Array.from({ length: 6 }, (_, i) => torus(r * 0.86, r * 0.08, { seg: 22, tube: 6 }).at(0, l * (0.19 + i * 0.046), 0)))), petals: T(join(Array.from({ length: 12 }, (_, i) => slab([[-r * 0.23, l * 0.74], [r * 0.23, l * 0.74], [r * 0.18, l * 1.02], [-r * 0.18, l * 1.02]], r * 0.07).at(0, 0, r * 1.02).rot(0, i * 30, 0)))), pipes: both(union(tubeRun([[r * 0.8, r * 0.2, -l * 0.08], [r * 1.35, r * 0.1, -l * 0.22], [r * 1.35, r * 0.1, -l * 0.44], [r * 0.8, r * 0.15, -l * 0.56]], r * 0.09), tubeRun([[r * 0.5, r * 0.75, -l * 0.1], [r * 0.75, r * 1.1, -l * 0.26], [r * 0.5, r * 0.8, -l * 0.55]], r * 0.065))), glow: T(cyl(r * 0.7, 0.02, { seg: 18 }).at(0, l * 0.79, 0)) }; };
  /** A race seat with side bolsters, its base at the origin, and a steering wheel facing it. */
  const seat = ({ w = 0.42, h = 0.6 } = {}) => union(slab([[-w / 2, 0], [w / 2, 0], [w * 0.42, h * 0.75], [w * 0.22, h], [-w * 0.22, h], [-w * 0.42, h * 0.75]], 0.08, { bevel: 0.025 }).rot(-16, 0, 0), box(w * 0.92, 0.09, 0.42, { round: 0.035 }).at(0, 0, 0.2), ...S.map((s) => box(0.06, 0.3, 0.16, { round: 0.025, seg: 1 }).rot(-16, 0, 0).at(s * w * 0.48, 0.1, 0)));
  const steering = (r = 0.14) => union(torus(r, 0.016, { seg: 20, tube: 6 }).rot(65, 0, 0), box(r * 1.9, 0.02, 0.03).rot(65, 0, 0), tubeRun([[0, 0, 0], [0, -0.12, 0.26]], 0.018, 6));
  /** The seven anchors every RacerRoyale car needs. */
  const anchors = ({ seat: a, front, top, rear, exhaust: e, lamp: l }) => [k.anchor('driver_seat', a), k.anchor('gadget_front', front), k.anchor('gadget_top', top), k.anchor('gadget_rear', rear, { rot: [0, 180, 0] }), k.anchor('exhaust', e, { rot: [0, 180, 0] }), k.anchor('headlight_left', l), k.anchor('headlight_right', [-l[0], l[1], l[2]])];
  return { shell, shock, suspension, turbine, seat, steering, anchors, slice, body, blade, arches, wheel, wheels, cabin, tube: tubeRun, both, lamp, grille, wing, exhaust, mirror: mirrorArm, louvres, join };
}
