/* Wedge 27 • Sunskipper. Original endurance roadster on the Racer Royale Wedge chassis.
   Retains the existing contact patch, cockpit, suspension, damage and paint interfaces.
   Gilt twin booms, forward outriggers, exposed projector pairs, rudder fins and turbine. */
export const meta = { name: 'wedge27', detail: 'high', budget: 30500, texture: 2048, painted: 0.07, scaleClass: 'vehicle', uv2: true, wear: { ao: 0.7, edges: 0.25, dirt: 0.08 }, normals: true };
const C = { white: '#e9e7e1', red: '#e02924', blue: '#1f5cc4', purple: '#6a35a8', green: '#2f8a44', yellow: '#e6b422', orange: '#e2701f', teal: '#1d9a94', black: '#1d1e22', navy: '#1c2a5c', gold: '#c99a35' };
export const options = {
  paint: { label: 'Paint', on: ['body_shell', 'engine_cover', 'side_panel_left', 'side_panel_right','fenders','pontoons','rudders'], choices: ['white', 'red', 'blue', 'purple', 'green', 'yellow', 'orange', 'teal'], default: 'white' },
  accent: { label: 'Accent', on: ['canards', 'turbine_ring', 'mirrors', 'rudder_caps'], choices: ['red', 'white', 'black', 'navy', 'gold', 'teal', 'yellow'], default: 'red' },
  roof: { label: 'Roof', on: ['canopy_rim'], choices: ['dome', 'open'], default: 'dome' },
};
// Paint and accent surfaces bake neutral (white) with tint: true; the game paints them (it rebuilds with KILN_TINT=#000000 to find where the paint shows).
// A choice other than the default is baked in, so it can be previewed.
const ENV = typeof process !== 'undefined' && process.env && process.env.KILN_TINT;
const W = ['wheel_front_left', 'wheel_front_right', 'wheel_rear_left', 'wheel_rear_right'], spin = (v) => Object.fromEntries(W.map((w) => [w, v]));
export const states = { off: { glow: { headlights: 0, taillights: 0.25 } }, on: { glow: { headlights: 1.6, taillights: 0.8 } }, driving: { glow: { headlights: 1.6, taillights: 0.8 }, spin: spin(2) }, braking: { glow: { headlights: 1.6, taillights: 3 }, spin: spin(0.4) } };

export default (k, o) => {
  const { box, slab, cyl, cone, sphere, lathe, torus, extrude, union, part, draw, vehicle: v } = k;
  const F = { x: 0.87, y: 0.45, z: 1.42, r: 0.45, w: 0.34, rim: 'five', tread: 'road', dish: 0.06 }, R = { x: 0.86, y: 0.47, z: -1.5, r: 0.47, w: 0.4, rim: 'five', tread: 'road', dish: 0.07 };
  const paintC = ENV || (o.paint === 'white' ? '#ffffff' : C[o.paint]), accentC = ENV || C[o.accent];
  const RED = C.red, ACC = C[o.accent], ACCT = ENV || ACC, WHITE = '#f4f2ec', INK = '#17181d';
  const DUST = '#8a6a48';
  const paint = { type: 'paint', color: paintC, tint: true, wear: 0.1, dirt: 0.2, dirtColor: DUST };
  const accent = { type: 'paint', color: accentC, tint: true, wear: 0.1, dirt: 0.1, dirtColor: DUST };
  const trim = { type: 'plastic', color: '#24262c', rough: 0.4, wear: 0, dirt: 0.18, dirtColor: DUST };
  const satin = { type: 'plastic', color: '#1b1d22', rough: 0.38, wear: 0, dirt: 0.15, dirtColor: DUST };
  const black = { type: 'plastic', color: '#121317', rough: 0.75, wear: 0, dirt: 0.18, dirtColor: '#5a4632' };
  const iron = { type: 'iron', color: '#6a6f78', wear: 0.3, dirt: 0.1 };
  const steel = { type: 'metal', color: '#b9bfc6', rough: 0.28, dirt: 0.1 };
  const redSurf = { type: 'paint', color: RED, wear: 0.1, dirt: 0.2, dirtColor: DUST };

  // one skin, tail to nose. Crowns rise over the wheels, the bonnet valley runs between them, the waist pinches in between.
  const sh = v.shell([F, R], [
    [-2.3, { mid: 0.66, crown: 0.7, crownX: 0.4, halfW: 0.6, shoulder: 0.66, sill: 0.4 }],
    [-2.05, { mid: 0.78, valley: 0.76, crown: 0.92, crownX: 0.62, halfW: 0.82, shoulder: 0.84, sill: 0.3 }],
    [-1.8, { mid: 0.84, valley: 0.9, crown: 1.08, crownX: 0.92, halfW: 1.09, shoulder: 1.03, sill: 0.25 }],
    [-1.5, { mid: 0.86, valley: 1.0, crown: 1.12, crownX: 0.92, halfW: 1.09, shoulder: 1.06, sill: 0.24 }],
    [-1.2, { mid: 0.88, valley: 0.98, crown: 1.1, crownX: 0.92, halfW: 1.09, shoulder: 1.04, sill: 0.22 }],
    [-0.98, { mid: 0.9, valley: 0.9, crown: 1.04, crownX: 0.9, halfW: 1.08, shoulder: 0.98, sill: 0.2 }],
    [-0.45, { mid: 0.88, valley: 0.78, crown: 0.86, crownX: 0.7, halfW: 0.95, shoulder: 0.78, sill: 0.17 }],
    [0.25, { mid: 0.8, valley: 0.74, crown: 0.76, crownX: 0.66, halfW: 0.9, shoulder: 0.7, sill: 0.17 }],
    [0.85, { mid: 0.72, valley: 0.7, crown: 0.9, crownX: 0.8, halfW: 1.02, shoulder: 0.88, sill: 0.17 }],
    [1.1, { mid: 0.68, valley: 0.78, crown: 1.03, crownX: 0.88, halfW: 1.06, shoulder: 0.98, sill: 0.18 }],
    [1.42, { mid: 0.65, valley: 0.8, crown: 1.05, crownX: 0.88, halfW: 1.06, shoulder: 1.0, sill: 0.18 }],
    [1.75, { mid: 0.58, valley: 0.74, crown: 1.0, crownX: 0.86, halfW: 1.05, shoulder: 0.96, sill: 0.19 }],
    [1.98, { mid: 0.5, valley: 0.56, crown: 0.8, crownX: 0.72, halfW: 0.96, shoulder: 0.72, sill: 0.2 }],
    [2.3, { mid: 0.4, valley: 0.38, crown: 0.5, crownX: 0.5, halfW: 0.62, shoulder: 0.44, sill: 0.23 }],
    [2.62, { mid: 0.37, valley: 0.35, crown: 0.39, crownX: 0.25, halfW: 0.34, shoulder: 0.35, sill: 0.25 }],
    [3.12, { mid: 0.309, valley: 0.30, crown: 0.304, crownX: 0.049, halfW: 0.055, shoulder: 0.27, sill: 0.255 }],
  ], { inner: 0.02, steps: 2, creases: { shoulder: true, crown: true } });
  // a cheap square rod from a to b
  const rod = (a, b, r) => k.hull(box(r * 2, r * 2, r * 2).at(a[0], a[1] - r, a[2]), box(r * 2, r * 2, r * 2).at(b[0], b[1] - r, b[2]));
  // a copy of the skin pulled in or out: panels, recesses and liners made from these follow the body exactly
  const S = (x, y = 1, z = 1) => sh.solid.scale(x, y, z);
  // a side-view outline [z, y] pushed across the car, from x0 to x1
  const prismX = (pts, x0 = 0.62, x1 = 1.28) => slab(pts.map(([z, y]) => [-z, y]), x1 - x0).rot(0, 90, 0).at((x0 + x1) / 2, 0, 0);
  const rect = (z0, z1, y0, y1) => [[z0, y0], [z1, y0], [z1, y1], [z0, y1]];
  const skin = (pts, out, inn, x0, x1) => S(out).keep(prismX(pts, x0, x1)).cut(S(inn));

  // ---- openings ----
  const pit = sphere(1, { seg: 18 }).scale(0.44, 0.5, 0.74).at(0, 0.95, -0.2);
  const bay = box(0.82, 0.6, 0.59).at(0, 0.7, -1.325);
  const tailNotch = box(0.5, 0.2, 0.3).at(0, 0.62, -2.28), fascia = box(0.94, 0.17, 0.1).at(0, 0.425, -2.31);
  const doorHole = [[0.115, 0.325], [0.868, 0.325], [0.868, 0.71], [0.5, 0.68], [0.115, 0.64]];
  const doorPts = [[0.127, 0.337], [0.856, 0.337], [0.856, 0.697], [0.5, 0.668], [0.127, 0.628]];
  const ventHole = [[-0.66, 0.42], [-0.05, 0.4], [0.05, 0.62], [-0.52, 0.64]];
  const intake = [[1.99, 0.275], [2.2, 0.28], [2.11, 0.37], [1.99, 0.375]];
  const sideCut = v.both(union(prismX(doorHole).cut(S(0.9)), prismX(ventHole).cut(S(0.92)), prismX(intake, 0.56, 1.25).cut(S(0.9))));
  // windows in the deck over the shocks, front and rear
  const wins = v.both(union(box(0.17, 0.7, 0.28).at(0.55, 0.52, 1.38), box(0.17, 0.7, 0.28).at(0.55, 0.62, -1.82)));
  // panel gaps: [x0, z0, x1, z1] in plan, mirrored. Cut 15 mm into the deck, then inked dark
  const seams = [[0.45, 0.74, 0.37, 2.04], [0, 2.04, 0.37, 2.04], [0, 0.74, 0.45, 0.74]];
  const seam = ([x0, z0, x1, z1]) => box(0.013, 1.0, Math.hypot(x1 - x0, z1 - z0) + 0.012).rot(0, (Math.atan2(x1 - x0, z1 - z0) * 180) / Math.PI, 0).at((x0 + x1) / 2, 0.3, (z0 + z1) / 2);
  const layer = S(1, 1.04, 1).cut(S(1, 0.982, 1));
  const gaps = v.both(union(...seams.map(seam))).keep(layer);
  const body = sh.skin.cut(pit, bay, tailNotch, fascia, sideCut, wins, gaps);

  // ---- accent: blade panels over the four crowns, and a proud bolted lip round each arch ----
  const plan = (pts) => extrude(pts, 0.7).at(0, 0.9, 0);
  const capF = plan([[0.62, 1.06], [0.9, 0.86], [1.25, 1.0], [1.25, 1.68], [0.84, 2.18], [0.72, 1.74], [0.6, 1.36]]);
  const capR = plan([[0.62, -1.06], [1.0, -0.84], [1.25, -1.0], [1.25, -1.82], [0.84, -2.2], [0.68, -1.9], [0.6, -1.42]]);
  const caps = S(1.022, 1.025).keep(v.both(union(capF, capR))).cut(sh.arches.cut, wins);
  const fenders = union(caps, sh.arches.flares);

  // ---- hinged side panels behind each front wheel, with hinge blocks, latch and a tube frame behind ----
  const louvres = [0.2, 0.26, 0.32].map((z) => prismX([[z, 0.39], [z + 0.025, 0.39], [z + 0.07, 0.57], [z + 0.045, 0.57]]));
  const doorL = skin(doorPts, 1.007, 0.955).cut(...louvres);   // no .bevel(): it cost 8 000 triangles a panel
  const pad = (z0, z1, y0, y1) => S(1.018).keep(prismX(rect(z0, z1, y0, y1))).cut(S(0.995));
  const hardL = v.join([pad(0.775, 0.845, 0.37, 0.415), pad(0.775, 0.845, 0.6, 0.645), pad(0.14, 0.215, 0.56, 0.595)]);
  const frameL = union(
    v.tube([[0.8, 0.36, 0.14], [0.87, 0.5, 0.5], [0.915, 0.67, 0.85]], 0.02, 4),
    v.tube([[0.81, 0.64, 0.14], [0.87, 0.5, 0.5], [0.915, 0.35, 0.85]], 0.02, 4),
    cyl(0.05, 0.17, { seg: 8 }).at(0.83, 0.4, 0.32), box(0.07, 0.09, 0.13).at(0.87, 0.52, 0.66));
  // dark strip behind the panel gap
  const channel = union(rod([0.805, 0.345, 0.135], [0.87, 0.345, 0.5], 0.018), rod([0.87, 0.345, 0.5], [0.915, 0.345, 0.85], 0.018),
    rod([0.805, 0.635, 0.135], [0.87, 0.68, 0.5], 0.018), rod([0.87, 0.68, 0.5], [0.915, 0.695, 0.85], 0.018),
    rod([0.915, 0.345, 0.85], [0.915, 0.695, 0.85], 0.018), rod([0.805, 0.345, 0.135], [0.805, 0.635, 0.135], 0.018));

  // ---- side vent: one recess along the waist, five slats set back in it ----
  const vents = union(
    skin(ventHole, 0.935, 0.9),
    ...[0, 1, 2].map((i) => { const y = 0.44 + i * 0.058; return skin(rect(-0.62 + i * 0.03, 0.01, y, y + 0.026), 0.988, 0.925); }));

  // ---- engine cover and what is under it ----
  const slots = v.both(union(...[-1.16, -1.27].map((z) => box(0.13, 0.6, 0.044).at(0.29, 0.6, z)), box(0.075, 0.6, 0.12).at(0.13, 0.6, -1.43)));
  const cover = S(1, 1.008).keep(box(0.795, 0.8, 0.565).at(0, 0.65, -1.325)).cut(S(1, 0.955), slots);
  const coverPad = (x, z, w, d) => S(1, 1.024).keep(box(w, 0.6, d).at(x, 0.6, z)).cut(S(1, 0.99));
  const coverHard = v.join([coverPad(0.31, -1.08, 0.07, 0.05), coverPad(-0.31, -1.08, 0.07, 0.05), coverPad(0, -1.575, 0.09, 0.045)]);
  const bayFrame = union(box(0.84, 0.17, 0.61).at(0, 0.66, -1.325).cut(box(0.78, 0.2, 0.55).at(0, 0.7, -1.325)), rod([-0.4, 0.81, -1.5], [0.4, 0.81, -1.5], 0.016));
  const head = v.join([box(0.12, 0.07, 0.4).at(0.2, 0.715, -1.31), ...[0, 1, 2].map((i) => box(0.15, 0.022, 0.045).at(0.2, 0.775, -1.43 + i * 0.12))]);
  const block = v.join([box(0.24, 0.07, 0.46).at(0, 0.7, -1.31), v.both(v.join([head, ...[-1.18, -1.31].map((z) => rod([0.2, 0.8, z], [0.02, 0.815, z], 0.02))])),
    cyl(0.07, 0.04, { seg: 10 }).rot(90, 0, 0).at(0, 0.77, -1.09)]);

  // ---- cockpit ----
  const dome = sphere(1, { seg: 22 }).scale(0.46, 0.43, 0.8).at(0, 0.83, -0.2).cut(sphere(1, { seg: 22 }).scale(0.445, 0.415, 0.785).at(0, 0.83, -0.2), box(3, 1, 3).rot(3.5, 0, 0).at(0, -0.13, 0));
  const bolts = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => { const a = (i + 0.5) * Math.PI / 4, z = 0.815 * Math.sin(a); return cyl(0.014, 0.022, { seg: 5 }).at(0.47 * Math.cos(a), 0.875 - 0.061 * z, z - 0.2); });
  const rim = union(torus(1, 0.037, { seg: 28, tube: 5 }).scale(0.47, 0.8, 0.815).rot(3.5, 0, 0).at(0, 0.87, -0.2), v.tube([[-0.4, 0.88, -0.6], [-0.27, 1.12, -0.6], [0, 1.22, -0.6], [0.27, 1.12, -0.6], [0.4, 0.88, -0.6]], 0.018, 5), v.join(bolts));
  const seat = union(
    k.hull(box(0.36, 0.04, 0.4).at(0, 0.47, -0.34), box(0.3, 0.04, 0.36).at(0, 0.57, -0.34)),
    k.hull(box(0.34, 0.04, 0.1).at(0, 0.54, -0.55), box(0.38, 0.04, 0.1).at(0, 0.8, -0.62), box(0.24, 0.04, 0.08).at(0, 0.94, -0.66)),
    v.both(union(k.hull(box(0.07, 0.04, 0.36).at(0.19, 0.5, -0.34), box(0.05, 0.03, 0.28).at(0.2, 0.66, -0.38)), k.hull(box(0.06, 0.04, 0.1).at(0.17, 0.64, -0.53), box(0.05, 0.04, 0.09).at(0.17, 0.87, -0.6)))),
    k.hull(box(0.18, 0.04, 0.09).at(0, 0.95, -0.66), box(0.13, 0.03, 0.07).at(0, 1.08, -0.68)));
  const harness = union(
    v.both(union(rod([0.075, 0.6, -0.505], [0.075, 0.8, -0.562], 0.018), rod([0.075, 0.8, -0.562], [0.075, 0.95, -0.615], 0.018))),
    box(0.34, 0.025, 0.045).at(0, 0.605, -0.4), box(0.06, 0.035, 0.06).at(0, 0.606, -0.4));
  const tub = sphere(1, { seg: 10 }).scale(0.446, 0.506, 0.746).at(0, 0.95, -0.2).cut(sphere(1, { seg: 10 }).scale(0.42, 0.48, 0.72).at(0, 0.95, -0.2), box(2, 1, 2).at(0, 0.76, -0.2));
  const gauge = (x) => union(torus(0.045, 0.01, { seg: 8, tube: 4 }), cyl(0.038, 0.008, { seg: 8 }).at(0, -0.008, 0)).rot(-30, 0, 0).at(x, 0.775, 0.3);
  const dash = union(tub, box(0.66, 0.11, 0.18, { round: 0.03 }).at(0, 0.66, 0.34), torus(0.12, 0.018, { seg: 14, tube: 5 }).rot(64, 0, 0).at(0, 0.82, 0.1), rod([-0.11, 0.82, 0.1], [0.11, 0.82, 0.1], 0.012), rod([0, 0.82, 0.1], [0, 0.72, 0.32], 0.017), v.both(gauge(0.17)));

  // ---- turbine on the tail deck: bell intake, waisted casing, flanges, hollow nozzle with 12 petals ----
  const T = (s) => s.rot(-90, 0, 0).at(0, 1.1, -1.2);
  const casing = lathe([[0, 0.1], [0.165, 0.1], [0.172, 0.02], [0.19, 0], [0.21, 0.022], [0.2, 0.065], [0.162, 0.11], [0.14, 0.2], [0.132, 0.33], [0.15, 0.45], [0.188, 0.465], [0.188, 0.5], [0.16, 0.51], [0.164, 0.64], [0.19, 0.65], [0.19, 0.685], [0.162, 0.695], [0.145, 0.77], [0.118, 0.77], [0.122, 0.68], [0, 0.68]], { seg: 16 });
  const petal = k.hull(box(0.088, 0.012, 0.016).at(0, 0.735, 0.158), box(0.064, 0.012, 0.01).at(0, 0.862, 0.132)).radial(12);
  const core = T(union(casing, petal, cone(0.035, 0.09, { seg: 8 }).at(0, 0.7, 0)));
  const cradle = (z) => union(slab([[-0.25, 0.85], [0.25, 0.85], [0.23, 0.9], [0.11, 0.985], [-0.11, 0.985], [-0.23, 0.9]], 0.05).at(0, 0, z), v.both(cyl(0.017, 0.025, { seg: 6 }).at(0.2, 0.912, z)));
  const ribPts = [[0.12, 0.2]];
  for (let i = 0; i < 4; i++) { const y = 0.21 + i * 0.058; ribPts.push([0.157, y], [0.157, y + 0.026], [0.13, y + 0.04]); }
  ribPts.push([0.12, 0.44]);
  const fan = T(union(box(0.12, 0.01, 0.065).rot(34, 0, 0).at(0.098, 0.062, 0).radial(8), lathe([[0.055, 0.1], [0.038, 0.045], [0, 0.005]], { seg: 10 })));
  const ribs = union(T(lathe(ribPts, { seg: 16, closed: true })), fan);
  const ring = T(lathe([[0.155, 0.525], [0.176, 0.533], [0.176, 0.617], [0.155, 0.625]], { seg: 22, closed: true }));
  const hot = T(lathe([[0, 0.678], [0.116, 0.683], [0.1, 0.7], [0.05, 0.722], [0, 0.728]], { seg: 14 }));
  const tip = lathe([[0.038, 0], [0.056, 0], [0.052, 0.2], [0.038, 0.2]], { seg: 10, closed: true }).rot(-90, 0, 0).at(0.34, 0.39, -2.19);
  const collarY = (p) => cyl(0.034, 0.035, { seg: 8 }).at(p[0], p[1] - 0.012, p[2]), collarX = (p) => cyl(0.034, 0.035, { seg: 8 }).rot(0, 0, 90).at(p[0] + 0.018, p[1], p[2]);
  const runs = [[[0.27, 0.89, -1.14], [0.31, 1.03, -1.17], [0.24, 1.13, -1.3], [0.13, 1.13, -1.4]], [[0.26, 0.88, -1.72], [0.31, 1.04, -1.68], [0.24, 1.16, -1.56], [0.12, 1.16, -1.47]]];
  const pipes = v.both(union(...runs.map((p) => union(v.tube(p, 0.022, 5), collarY(p[0]), collarX(p[p.length - 1]))), tip));

  // ---- nose, floor, rear ----
  const floor = extrude([[-0.95, 1.95], [-0.88, 2.28], [-0.5, 2.6], [-0.2, 2.86], [0, 3.03], [0.2, 2.86], [0.5, 2.6], [0.88, 2.28], [0.95, 1.95]], 0.026, { round: 0.006 }).at(0, 0.2, 0);
  const towEye = torus(0.036, 0.011, { seg: 10, tube: 4 }).rot(90, 0, 0).at(0.34, 0.19, 2.85);
  const noseLip = union(
    extrude([[-0.9, 2.16], [-0.94, 2.33], [-0.5, 2.7], [-0.2, 2.97], [0, 3.16], [0.2, 2.97], [0.5, 2.7], [0.94, 2.33], [0.9, 2.16], [0.82, 2.24], [0.5, 2.51], [0.2, 2.77], [0, 2.94], [-0.2, 2.77], [-0.5, 2.51], [-0.82, 2.24]], 0.032).at(0, 0.173, 0),
    v.both(union(slab([[-2.36, 0.185], [-2.16, 0.185], [-2.16, 0.29], [-2.23, 0.29]], 0.022, { bevel: 0.004 }).rot(0, 90, 0).at(0.915, 0, 0), towEye, cyl(0.017, 0.016, { seg: 6 }).at(0.62, 0.2, 2.5))));
  const housing = slab([[-0.48, 0.45], [0.48, 0.45], [0.49, 0.578], [-0.49, 0.578]], 0.05, { bevel: 0.008 }).at(0, 0, -2.262);
  const splitter = union(floor,
    v.both(slab([[-0.9, 0.135], [0.84, 0.135], [0.78, 0.2], [-0.86, 0.2]], 0.09, { bevel: 0.008 }).rot(0, -90, 0).at(0.8, 0, 0)),
    box(1.0, 0.026, 0.42).rot(10, 0, 0).at(0, 0.332, -2.19), ...[-0.36, -0.12, 0.12, 0.36].map((x) => slab([[-0.22, 0.25], [0.12, 0.31], [0.1, 0.37], [-0.2, 0.4]], 0.018).rot(0, -90, 0).at(x, 0, -2.18)),
    box(0.95, 0.08, 0.02).at(0, 0.39, -2.25), housing);
  const tails = slab([[-0.43, 0.487], [0.43, 0.487], [0.45, 0.542], [-0.45, 0.542]], 0.03, { bevel: 0.008 }).at(0, 0, -2.293);
  // the light bar: a deep band wrapped round the dagger nose, standing in a proud satin bezel
  // y is pulled in a hair so neither band shares the nose's top face
  const pilot = S(1.065, 0.985, 1.016).keep(box(1.7, 0.074, 0.66).at(0, 0.261, 2.5)).cut(S(0.96, 1, 0.99));
  const mouth = union(S(1.035, 0.968, 1.009).keep(box(1.8, 0.118, 0.72).at(0, 0.236, 2.5)).cut(S(0.92, 1, 0.98)),
    v.both(skin([[1.97, 0.26], [2.22, 0.265], [2.13, 0.385], [1.97, 0.39]], 0.915, 0.875, 0.55, 1.25)));
  const canard = v.both(union(
    extrude([[0.5, 2.4], [0.66, 2.35], [0.91, 2.08], [0.91, 1.97], [0.7, 2.07]], 0.028).at(0, 0.418, 0),
    slab([[-2.15, 0.395], [-1.94, 0.395], [-1.94, 0.505], [-2.0, 0.505]], 0.018, { bevel: 0.004 }).rot(0, 90, 0).at(0.912, 0, 0)));
  const mirror = v.both(union(v.tube([[0.48, 0.66, 0.56], [0.58, 0.8, 0.55], [0.66, 0.835, 0.52]], 0.016, 5), k.hull(box(0.18, 0.095, 0.025).at(0.7, 0.79, 0.52), box(0.1, 0.05, 0.02).at(0.69, 0.81, 0.6))));
  const glassM = v.both(box(0.15, 0.07, 0.012).at(0.7, 0.802, 0.505));

  // Each outer boom tapers back into the arch. The lamp pods are separate removable shells.
  const boom = v.blade([
    [1.53,{x:.851,y:.979,w:.068,up:.066,down:.046}],
    [1.84,{x:.836,y:.817,w:.165,up:.146,down:.117}],
    [2.10,{x:.798,y:.607,w:.226,up:.188,down:.25}],
    [2.43,{x:.749,y:.481,w:.214,up:.165,down:.215}],
    [2.68,{x:.695,y:.403,w:.123,up:.08,down:.10}],
    [2.84,{x:.648,y:.356,w:.012,up:.014,down:.021}]
  ],{steps:2,seg:2,soft:true});
  const pontoons=v.both(boom.cut(v.arches([F,R],{gap:.052,inner:.03}).cut));
  const eye=(g,x,y,z)=>g.rot(64,0,0).at(x,y,z);
  const lenses=fn=>v.both(v.join([[.714,.645,2.43,.089],[.878,.60,2.378,.058]].map(([x,y,z,r])=>eye(fn(r),x,y,z))));
  const bezels=lenses(r=>cyl(r*1.2,.085,{seg:16}).at(0,-.055,0));
  const crowns=lenses(r=>torus(r,.012,{seg:16,tube:5}).at(0,.031,0));
  const lamps=v.join([pilot,lenses(r=>sphere(1,{seg:12}).scale(r*.94,.042,r*.94).at(0,.026,0))]);
  // Split stabilizers with a brass leading edge, set into the rear shoulders.
  const fin=(pts,thick,x)=>slab(pts.map(([z,y])=>[-z,y]),thick,{bevel:.006}).rot(0,90,0).at(x,0,0);
  const rudders=v.both(fin([[-2.32,.77],[-2.37,1.39],[-2.21,1.425],[-1.88,1.32],[-1.28,1.045],[-.74,.86],[-1.66,.815]],.083,.795));
  const rudderCaps=v.both(fin([[-2.38,1.28],[-2.39,1.414],[-2.21,1.45],[-1.89,1.338],[-1.32,1.069],[-1.89,1.235]],.099,.795));
  const hoops=v.both(v.tube([[.79,1.012,-1.11],[.79,1.174,-1.54],[.79,1.338,-1.9],[.79,1.455,-2.21],[.79,1.425,-2.38]],.015,6));
  const tailPods=v.both(v.blade([
    [-2.35,{x:.73,y:.69,w:.164,up:.165,down:.15,hard:true}],
    [-2.14,{x:.746,y:.724,w:.202,up:.231,down:.204}],
    [-1.91,{x:.782,y:.84,w:.193,up:.21,down:.18}],
    [-1.63,{x:.82,y:.974,w:.096,up:.127,down:.03}]
  ],{steps:2,seg:2,soft:true}).cut(v.arches([F,R],{gap:.052,inner:.03}).cut));
  const rings=v.both(torus(.112,.021,{seg:18,tube:5}).rot(90,0,0).at(.73,.69,-2.365));
  const tailLens=v.both(cyl(.097,.034,{seg:18}).rot(-90,0,0).at(.73,.69,-2.348));
  const gills=v.both(v.join([0,1,2].map(i=>box(.11,.052,.044).rot(18,0,0).at(.812,.935+i*.034,1.85-i*.093))));
  const gilt={type:'metal',color:'#e1ac4a',rough:.22,wear:.025};
  // ---- suspension: double wishbones and an axle at each wheel, a shock standing in each deck window ----
  const arms = v.both(v.join([F, R].flatMap((w) => {
    const x = w.x - w.w / 2 + 0.02;
    return [...[-0.18, 0.18].flatMap((d) => [rod([0.48, w.y + 0.13, w.z + d], [x, w.y + 0.09, w.z], 0.018), rod([0.46, w.y - 0.17, w.z + d], [x, w.y - 0.13, w.z], 0.022)]),
      rod([0.46, w.y, w.z], [x, w.y, w.z], 0.034), box(0.05, 0.28, 0.07).at(x, w.y - 0.16, w.z)];
  })));
  const L = 0.31, coil = [[0, 0], [0.025, 0], [0.025, 0.03]];
  for (let i = 0; i < 4; i++) { const y = 0.05 + i * 0.056; coil.push([0.052, y], [0.052, y + 0.022], [0.028, y + 0.038]); }
  coil.push([0.025, L], [0, L]);
  const spring = (x, y, z, a) => lathe(coil, { seg: 6 }).rot(0, 0, a).at(x, y, z);
  const springs = v.both(union(spring(0.66, 0.55, 1.38, 36), spring(0.65, 0.65, -1.82, 33)));
  const eyes = v.both(union(rod([0.67, 0.54, 1.38], [0.47, 0.81, 1.38], 0.014), rod([0.66, 0.64, -1.82], [0.47, 0.93, -1.82], 0.014)));
  const winTub = (y) => box(0.19, 0.22, 0.3).at(0.55, y, 0).cut(box(0.155, 0.25, 0.265).at(0.55, y + 0.02, 0));
  const wellTubs = v.both(union(winTub(0.5).at(0, 0, 1.38), winTub(0.6).at(0, 0, -1.82)));
  const wells = union(sh.liners.keep(S(0.982, 0.982, 0.996)).cut(bay, wins), wellTubs, v.both(channel));

  // ---- wheels: our own rims (proud chrome lip, recessed spokes, lugs), big discs and calipers on the kit's tyres ----
  const tyres = v.wheels([F, R]).filter((p) => !/_(rim|disc)$|^calipers$/.test(p.name));
  const rimR = (w) => w.r * 0.668;
  const rimShape = (w) => {
    const r = rimR(w), h = w.w / 2;
    const lip = lathe([[r - 0.025, -h + 0.04], [r + 0.002, -h + 0.04], [r + 0.004, h - 0.012], [r - 0.008, h + 0.008], [r - 0.03, h + 0.008], [r - 0.045, h - 0.04]], { seg: 20, closed: true });
    const spoke = k.hull(box(0.01, 0.026, 0.05).at(0.055, h - 0.083, 0), box(0.01, 0.022, 0.078).at(r - 0.03, h - 0.065, 0)).radial(5);
    const hub = lathe([[0, h - 0.125], [0.088, h - 0.125], [0.088, h - 0.068], [0.048, h - 0.052], [0.035, h - 0.022], [0, h - 0.018]], { seg: 10 });
    const lugs = cyl(0.012, 0.024, { seg: 5 }).at(0.065, h - 0.07, 0).radial(5);
    return union(lip, spoke, hub, lugs).rot(0, 0, -90).at(w.x, w.y, w.z);
  };
  const discShape = (w) => { const h = w.w / 2, r = rimR(w) * 0.77; return union(cyl(r, 0.026, { seg: 16 }).at(0, h - 0.145, 0), cyl(0.07, 0.05, { seg: 8 }).at(0, h - 0.165, 0)).rot(0, 0, -90).at(w.x, w.y, w.z); };
  const caliper = (w) => k.hull(box(0.064, 0.074, 0.1), box(0.048, 0.054, 0.125).at(0, 0.01, 0)).at(0, -0.037, 0).rot(45, 0, 0).at(w.x + w.w / 2 - 0.127, w.y + 0.128, w.z + 0.128);
  const wheelParts = W.flatMap((name) => {
    const w = name.includes('front') ? F : R, side = (s) => (name.endsWith('right') ? s.mirror('x') : s);
    return [
      part(name + '_rim', side(rimShape(w)), { surf: { type: 'metal', color: '#c79450', rough: 0.08, metal: 1, dirt: 0.2 }, rides: name, smooth: 35 }),
      part(name + '_disc', side(discShape(w)), { surf: { type: 'metal', color: '#5d6068', rough: 0.42, dirt: 0.2 }, rides: name }),
    ];
  });
  const calipers = v.both(union(caliper(F), caliper(R)));
  const rimArt = [F, R].flatMap((w) => [
    { circle: [w.z, w.y, rimR(w) + 0.012], color: '#f2f4f7' },
    { circle: [w.z, w.y, rimR(w) - 0.044], color: '#969da9' },
    ...[0, 1, 2, 3, 4].map((i) => ({ circle: [w.z + 0.065 * Math.sin(i * Math.PI * 0.4), w.y - 0.065 * Math.cos(i * Math.PI * 0.4), 0.015], color: '#e8ebee' })),
    { circle: [w.z, w.y, 0.034], color: RED }]);
  const wall = (w) => [[18, 62], [118, 162], [198, 342]].map(([a0, a1]) => ({ line: Array.from({ length: 13 }, (_, i) => { const t = (a0 + (a1 - a0) * i / 12) * Math.PI / 180; return [w.z + w.r * 0.84 * Math.cos(t), w.y + w.r * 0.84 * Math.sin(t)]; }), color: RED, width: 0.017 }));

  // ---- livery ----
  const mud = [];
  for (const [z0, y0] of [[F.z - 0.58, 0.22], [R.z - 0.6, 0.3]]) for (let i = 0; i < 22; i++) { const a = (i * 0.618) % 1, b = (i * 0.383) % 1; mud.push({ circle: [z0 - a * a * 0.32, y0 + b * b * 0.22, 0.007 + 0.015 * (1 - a) * (1 - b * 0.5)], color: DUST }); }
  const sill = [[-0.95, 0.12], [0.9, 0.12]];
  for (let i = 0; i <= 20; i++) sill.push([0.9 - i * 0.0925, 0.195 + 0.03 * ((i * 0.618) % 1)]);
  const flank = ['body_shell', 'side_panel_left', 'side_panel_right'];
  // the red fender blocks: one swept outline per end, from the arch front up to the crown
  const blockF = [[2.2, 0.15], [2.27, 0.5], [2.16, 0.74], [1.85, 1.05], [1.4, 1.25], [1.02, 1.2], [0.89, 0.8], [0.9, 0.5], [0.97, 0.15]];
  const blockR = [[-0.86, 0.15], [-0.84, 0.55], [-0.74, 0.9], [-1.0, 1.2], [-1.5, 1.3], [-1.98, 1.2], [-2.3, 0.8], [-2.22, 0.45], [-2.05, 0.15]];
  const topF = [[0.6, 1.36], [0.64, 1.03], [0.9, 0.84], [1.3, 0.98], [1.3, 1.85], [0.86, 2.24], [0.72, 1.74]];
  const topR = [[0.6, -1.42], [0.66, -1.03], [1.0, -0.82], [1.3, -0.98], [1.3, -1.85], [0.84, -2.24], [0.68, -1.9]];
  const mir = (p) => p.map(([x, z]) => [-x, z]).reverse();
  const topBlocks = (color) => [topF, topR, mir(topF), mir(topR)].map((poly) => ({ poly, color }));
  const loop = (pts, extra) => ({ line: [...pts, pts[0]], ...extra });
  const hatch = [[-0.404, -1.034], [0.404, -1.034], [0.404, -1.619], [-0.404, -1.619]];

  return [
    part('pontoons',v.join([pontoons,tailPods]),{surf:paint,smooth:58}),
    part('lamp_bezels',bezels,{surf:satin,smooth:42}),
    part('lamp_rims',v.join([crowns,rings]),{surf:gilt,smooth:44}),
    part('rudders',rudders,{surf:paint,smooth:32}),
    part('rudder_caps',rudderCaps,{surf:accent}),
    part('fin_trim',hoops,{surf:gilt,smooth:45}),
    part('gills',gills,{surf:satin}),
    part('body_shell', body, { surf: paint, smooth: 32 }),
    part('engine_cover', cover, { surf: paint, smooth: 32, joint: { type: 'hinge', pivot: [0, 0.89, -1.045], axis: [1, 0, 0], range: [0, 3] } }),
    part('engine_cover_hardware', coverHard, { surf: steel, rides: 'engine_cover' }),
    part('side_panel_left', doorL, { surf: paint, smooth: 32, joint: { type: 'hinge', pivot: [0.985, 0.5, 0.853], axis: [0, 1, 0], range: [0, -65] } }),
    part('side_panel_right', doorL.mirror('x'), { surf: paint, smooth: 32, joint: { type: 'hinge', pivot: [-0.985, 0.5, 0.853], axis: [0, 1, 0], range: [0, 65] } }),
    part('side_hardware_left', hardL, { surf: steel, rides: 'side_panel_left' }),
    part('side_hardware_right', hardL.mirror('x'), { surf: steel, rides: 'side_panel_right' }),
    part('side_frames', v.both(frameL), { surf: iron }),
    part('engine_bay', bayFrame, { surf: { type: 'metal', color: '#8d939b', rough: 0.45, dirt: 0.15 } }),
    part('engine_block', block, { surf: { type: 'metal', color: '#c0c4ca', rough: 0.35, dirt: 0.4 } }),
    part('fenders', fenders, { surf: paint, smooth: 38 }),
    part('arch_bolts', sh.arches.bolts, { surf: steel }),
    part('wheel_wells', wells, { surf: black }),
    part('headlights', lamps, { swatch: 'glow_gold', finish: 'glow' }),
    part('mouth', mouth, { surf: satin }),
    part('splitter', splitter, { surf: trim }),
    part('nose_lip', noseLip, { surf: { type: 'paint', color: RED, wear: 0.25, dirt: 0.4, dirtColor: DUST } }),
    part('canards', canard, { surf: accent }),
    o.roof === 'dome' && part('canopy_glass', dome, { swatch: 'teal', finish: { metallic: 0.08, roughness: 0.08, transmission: 0.78, ior: 1.15, thickness: 0.01 }, smooth: 80 }),
    part('canopy_rim', rim, { surf: { type: 'metal', color: '#d5d9de', rough: 0.06, metal: 1, wear: 0 }, smooth: 60 }),
    part('seat', seat, { surf: { type: 'leather', color: '#33353c' } }),
    part('harness', harness, { surf: { type: 'fabric', color: RED, wear: 0 } }),
    part('dash', dash, { surf: { type: 'plastic', color: '#2a2c33', wear: 0 }, smooth: 40 }),
    part('turbine', union(core, cradle(-1.42), cradle(-1.76)), { surf: steel, smooth: 35 }),
    part('turbine_ribs', ribs, { surf: iron, smooth: 30 }),
    part('turbine_ring', ring, { surf: accent }),
    part('turbine_pipes', pipes, { surf: { type: 'metal', color: '#c9874a', rough: 0.25, dirt: 0.085 } }),
    part('turbine_glow', hot, { swatch: 'orange', finish: 'ember' }),
    part('taillights', v.join([tails,tailLens]), { swatch: 'red', finish: 'glow' }),
    part('side_vents', v.both(vents), { surf: satin }),
    part('mirrors', mirror, { surf: accent }),
    part('mirror_glass', glassM, { surf: { type: 'plain', color: '#141b26', rough: 0.05, wear: 0 } }),
    part('suspension', v.join([arms, eyes]),{ surf: { type: 'metal', color: '#a4a9b0', rough: 0.32, dirt: 0.4 } }),
    part('coilovers', springs, { surf: redSurf }),
    ...tyres,
    ...wheelParts,
    part('calipers', calipers, { surf: redSurf }),

    // Jet stream livery. Separate accent mask so the garage retains control of the fins.
    draw('top', [
      ...[-1,1].flatMap(s=>[
        {poly:[[.015,3.18],[.32,2.36],[.447,1.04],[.41,.8],[.28,1.93],[.021,2.80]].map(([x,z])=>[s*x,z]),color:RED},
        {line:[[s*.015,3.04],[s*.23,2.28],[s*.33,1.09]],color:'#ecae38',width:.026},
        {line:[[s*.75,.76],[s*.82,1.55],[s*.78,2.21],[s*.644,2.79]],color:RED,width:.07},
        {line:[[s*.695,.97],[s*.74,1.55],[s*.71,2.17]],color:'#e4ac45',width:.018}
      ]),
      {circle:[0,1.42,.312],color:INK},{circle:[0,1.42,.281],color:RED},
      {text:'27',at:[0,1.42],size:.315,color:WHITE,italic:true,turn:180},
      {text:'SOL',at:[0,1.012],size:.135,color:INK,turn:180},
      loop(hatch,{color:INK,width:.013})
    ],{on:['body_shell','engine_cover','fenders','pontoons'],wrap:true}),
    draw('side',[
      {poly:[[-2.4,.68],[-1.88,.75],[-.25,.31],[.78,.36],[1.99,.82],[.82,.24],[-.33,.206]],color:RED},
      {line:[[-2.38,.638],[-.33,.175],[.8,.205],[1.85,.66]],width:.026,color:'#d99933'},
      {circle:[.53,.51,.175],color:INK},{circle:[.53,.51,.159],color:RED},
      {text:'27',at:[.53,.51],size:.181,color:WHITE,italic:true},
      {text:'SOLSTICE',at:[-.32,.334],size:.084,color:INK,italic:true},
      {text:'27',at:[-2.15,1.08],size:.21,color:INK,italic:true}
    ],{on:['body_shell','side_panel_left','side_panel_right','rudders','pontoons','fenders']}),
    draw('side',[...wall(F),...wall(R),...rimArt],{on:W}),
    ...v.anchors({ seat: [0, 0.41, -0.22], front: [0, 0.5, 2.0], top: [0, 1.34, 0.08], rear: [0, 0.72, -2.22], exhaust: [0, 1.1, -2.07], lamp: [0.3, 0.3, 2.65] }),
  ];
};
