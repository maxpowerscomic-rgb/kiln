/*
Cartoon 4-door sedan with options and moving parts. Faces +Z, stands on y = 0, metres.

SUCCESS CHECKLIST
1. Side view reads as three boxes: long low hood, raised tapered cabin, short flat trunk.
2. Four big chunky wheels sit in arches cut into the body.
3. Front shows grille, two glowing headlights, fog lamps; rear shows red taillights and plate.
4. Glass is dark navy with a body-coloured roof and B-pillar.
5. Every part grad 'flat'; body colour / navy / black / steel / lamp glows.
6. Four doors, hood and trunk open on hinges; each wheel spins. Seats and an engine show when they open.
7. Under budget, no ERROR lines.

OPTIONS (each names the parts it changes)
paint, front_bumper (classic | sport | offroad), headlights (square | round), rims (disc | spoke | deep),
wheel_size (tyre radius), spoiler (none | lip | wing)
*/
export const meta = { name: 'sedan', budget: 6200, origin: 'base', style: 'toon' };

const WHEELS = ['wheel_front_left', 'wheel_front_right', 'wheel_rear_left', 'wheel_rear_right'];
const PAINTED = ['body_shell', 'roof', 'b_pillar', 'pillars', 'front_bumper', 'rear_bumper', 'door_front_left', 'door_front_right', 'door_rear_left', 'door_rear_right', 'hood', 'trunk_lid'];
export const options = {
  paint: { label: 'Paint', on: PAINTED, choices: ['red', 'teal', 'yellow', 'blue', 'cream', 'purple'], default: 'red' },
  front_bumper: { label: 'Front bumper', on: 'front_bumper', choices: ['classic', 'sport', 'offroad'], default: 'classic' },
  headlights: { label: 'Headlights', on: 'headlights', choices: ['square', 'round'], default: 'square' },
  rims: { label: 'Rims', on: WHEELS, choices: ['disc', 'spoke', 'deep'], default: 'disc' },
  wheel_size: { label: 'Wheel size', on: WHEELS, min: 0.36, max: 0.5, step: 0.01, default: 0.43 },
  spoiler: { label: 'Spoiler', on: 'trunk_lid', choices: ['none', 'lip', 'wing'], default: 'none' },
  damage: { label: 'Damage', on: ['body_shell', 'front_bumper', 'hood'], choices: ['none', 'wrecked'], default: 'none' },
  doors: { label: 'Door style', on: ['door_front_left', 'door_front_right', 'door_rear_left', 'door_rear_right'], choices: ['regular', 'suicide', 'scissor'], default: 'regular' },
};

const W4 = { wheel_front_left: 2.2, wheel_front_right: 2.2, wheel_rear_left: 2.2, wheel_rear_right: 2.2 };
export const states = {
  off: { glow: { headlights: 0, fog_lamps: 0, taillights: 0.25 } },
  on: { glow: { headlights: 1.2, fog_lamps: 1, taillights: 0.7 } },
  driving: { glow: { headlights: 1.2, fog_lamps: 1, taillights: 0.7 }, spin: W4 },
  braking: { glow: { headlights: 1.2, fog_lamps: 1, taillights: 3 }, spin: Object.fromEntries(Object.keys(W4).map((k) => [k, 0.5])) },
  doors_open: { label: 'doors open', glow: { headlights: 0, fog_lamps: 0, taillights: 0.25 }, joints: { door_front_left: 1, door_front_right: 1, door_rear_left: 1, door_rear_right: 1 } },
  wrecked: { options: { damage: 'wrecked' }, glow: { headlights: 0, fog_lamps: 0, taillights: 0.25 }, joints: { hood: 0.32, trunk_lid: 0.12, door_front_left: 0.18 } },
};

export default ({ box: baseBox, cyl, slab, union, part, anchor }, o) => {
  const box = (w, h, d, opts) => baseBox(w, h, d, opts).at(0, -h / 2, 0);   // boxes here are placed by their centre
  const F = { grad: 'flat' }, body_c = { swatch: o.paint, ...F, smooth: 50 };
  const side = (pts, depth, round) => slab(pts, depth, { round }).rot(0, -90, 0);   // a side-view outline, extruded across the car
  const axF = 1.35, axR = -1.4, R = o.wheel_size, wy = R;

  // ---- solid body and glass, before anything is cut out of them
  let body0 = side([
    [-2.3, 0.36], [-2.26, 0.9], [-1.6, 0.99], [-1.3, 0.98], [1.2, 0.96], [2.15, 0.84],
    [2.32, 0.6], [2.28, 0.3], [2.05, 0.2], [-2.1, 0.2], [-2.3, 0.3],
  ], 1.9, 0.2);
  const wrecked = o.damage === 'wrecked';
  // a crash: the nose is pushed back and down, and two corners are caved in
  if (wrecked) body0 = body0.warp((x, y, z) => (z > 1.25 ? [x * (1 - 0.06 * (z - 1.25)), y - 0.1 * (z - 1.25) * (y > 0.5 ? 1 : 0.3), 1.25 + (z - 1.25) * 0.8] : [x, y, z]))
    .cut(box(0.6, 0.5, 0.5).rot(18, 38, 12).at(0.9, 0.72, 2.02), box(0.5, 0.4, 0.4).rot(-10, -30, 8).at(-0.98, 0.55, 1.95));
  // flared wheel arches: a half ring standing 5 cm proud of each side, part of the body so doors keep their slice
  const flare = (z) => cyl(R + 0.15, 0.1, { seg: 22 }).at(0, -0.05, 0).rot(0, 0, 90).at(0.955, wy, z).sym('x')
    .cut(cyl(R + 0.07, 2.4, { seg: 18 }).at(0, -1.2, 0).rot(0, 0, 90).at(0, wy, z), box(2.4, 1, 1.4).at(0, wy - 0.5, z));
  body0 = union(body0, flare(axF), flare(axR));
  const glass0 = side([[-1.5, 0.9], [-0.92, 1.6], [0.3, 1.62], [1.25, 0.9]], 1.64, 0.1);
  const arch = (z) => cyl(R + 0.07, 2.2, { seg: 18 }).at(0, -1.1, 0).rot(0, 0, 90).at(0, wy, z);
  const cabin = box(1.44, 1.22, 2.3).at(0, 0.93, -0.05);                 // hollow for the seats
  const bay = box(1.5, 0.5, 0.82).at(0, 0.82, 1.68);                     // hollow under the hood
  const boot = box(1.5, 0.5, 0.6).at(0, 0.82, -1.86);                    // hollow under the trunk lid

  // ---- openings: each lid or door is the slice of body (and glass) inside its box
  const doorBox = (sx, z0, z1) => box(0.3, 1.28, z1 - z0).at(sx * 0.87, 0.94, (z0 + z1) / 2);
  const hoodBox = box(1.56, 0.4, 0.9).at(0, 1.02, 1.68), trunkBox = box(1.56, 0.4, 0.66).at(0, 1.04, -1.87);
  const DOORS = [['door_front_left', 1, -0.17, 1.1], ['door_front_right', -1, -0.17, 1.1], ['door_rear_left', 1, -1.18, -0.33], ['door_rear_right', -1, -1.18, -0.33]];
  const holes = [...DOORS.map(([, sx, z0, z1]) => doorBox(sx, z0, z1)), hoodBox, trunkBox];

  const body = body0.cut(arch(axF), arch(axR), cabin, bay, boot, ...holes);
  const glassInside = side([[-1.3, 0.8], [-0.84, 1.5], [0.22, 1.52], [1.06, 0.8]], 1.44, 0);          // leaves a thin shell of glass all round
  const glass = glass0.cut(glassInside, ...holes);
  const roof = side([[-0.98, 1.52], [-0.86, 1.68], [0.27, 1.7], [0.4, 1.52]], 1.68, 0.06);
  const bpillar = box(0.1, 0.66, 0.1, { round: 0.03 }).at(0.805, 1.27, -0.25).sym('x');            // 3 cm proud of the glass
  const strut = (za, ya, zb, yb, w) => { const len = Math.hypot(za - zb, ya - yb), ang = Math.atan2(ya - yb, za - zb) * 180 / Math.PI;
    return box(0.1, w, len + 0.06, { round: 0.03 }).rot(-ang, 0, 0).at(0.8, (ya + yb) / 2, (za + zb) / 2).sym('x'); };
  const pillars = union(
    strut(1.25, 0.92, 0.3, 1.6, 0.09),                       // A-pillars along the windscreen edges
    strut(-1.5, 0.92, -0.92, 1.6, 0.2),                      // C-pillars, thicker, beside the rear window
    box(0.1, 0.08, 1.26, { round: 0.03 }).at(0.8, 1.585, -0.31).sym('x'),          // roof rails over the side windows
  );

  const doorParts = DOORS.map(([name, sx, z0, z1]) => {
    const front = name.includes('front');
    let d = union(body0, glass0).keep(doorBox(sx, z0 + 0.012, z1 - 0.012)).cut(arch(axR));
    d = d.add(box(0.06, 0.05, 0.2, { round: 0.02 }).at(sx * 0.955, 0.845, z0 + 0.14));                  // handle
    if (front) d = d.add(box(0.24, 0.14, 0.16, { round: 0.05 }).at(sx * 0.98, 1.05, 0.98));           // mirror
    // glass above the beltline is painted navy; the hinge is at the door's front edge
    return part(name, d, { ...body_c, paint: [{ swatch: 'navy', where: (f) => f.y > 0.985 && Math.abs(f.x) < 0.9 }],
      // how the door opens is an option: regular (hinged at the front), suicide (rear doors hinged at the back), scissor (swings up)
      joint: o.doors === 'scissor' ? { type: 'hinge', pivot: [sx * 0.93, 0.42, z1], axis: [1, 0, 0], range: [0, 62] }
        : o.doors === 'suicide' && !front ? { type: 'hinge', pivot: [sx * 0.93, 0.6, z0], axis: [0, 1, 0], range: [0, sx * 62] }
        : { type: 'hinge', pivot: [sx * 0.93, 0.6, z1], axis: [0, 1, 0], range: [0, sx * -62] } });
  });

  let hood = body0.keep(box(1.54, 0.4, 0.876).at(0, 1.02, 1.68));
  if (!wrecked) hood = hood.add(box(0.6, 0.06, 0.7, { round: 0.03 }).at(0, 0.95, 1.66));               // power bulge
  let trunk = body0.keep(box(1.54, 0.4, 0.636).at(0, 1.04, -1.87));
  if (o.spoiler === 'lip') trunk = trunk.add(box(1.5, 0.07, 0.16, { round: 0.03 }).at(0, 1.0, -2.14));
  if (o.spoiler === 'wing') trunk = trunk.add(box(0.07, 0.16, 0.14, { round: 0.02 }).at(0.55, 1.05, -2.02).sym('x'), box(1.7, 0.06, 0.3, { round: 0.03 }).rot(-8, 0, 0).at(0, 1.15, -2.06));

  // ---- wheels: tyre, rim and hub in one part each so every wheel spins on its own
  const wheel = (name, sx, z) => {
    const out = sx * 0.97, lay = (s) => s.rot(0, 0, 90);                                    // lay a cylinder along X
    let w = lay(cyl(R, 0.3, { seg: 18 }).at(0, -0.15, 0)).at(sx * 0.82, wy, z);
    const rimR = R * 0.68, rimDepth = o.rims === 'deep' ? -0.05 : 0.02;
    let rim = lay(cyl(rimR, 0.06, { seg: 16 }).at(0, -0.03, 0)).at(out + sx * (rimDepth - 0.03), wy, z);
    if (o.rims === 'deep') w = w.cut(lay(cyl(rimR, 0.1, { seg: 16 }).at(0, -0.05, 0)).at(out, wy, z));
    if (o.rims === 'spoke') {                                                                // a ring and five bars over a dark pocket
      w = w.cut(lay(cyl(rimR, 0.14, { seg: 18 }).at(0, -0.07, 0)).at(out, wy, z));
      rim = lay(cyl(rimR, 0.05, { seg: 18 }).at(0, -0.025, 0)).at(out - sx * 0.035, wy, z).cut(lay(cyl(rimR * 0.8, 0.2, { seg: 18 }).at(0, -0.1, 0)).at(out, wy, z));
      for (let i = 0; i < 5; i++) rim = rim.add(box(0.04, rimR * 0.9, 0.07).at(0, -rimR * 0.45, 0).rot((i * 72), 0, 0).at(out - sx * 0.035, wy, z));
    }
    w = w.add(rim, lay(cyl(R * 0.2, 0.1, { seg: 10 }).at(0, -0.05, 0)).at(out + sx * rimDepth, wy, z));
    const rad = (f) => Math.hypot(f.y - wy, f.z - z);
    return part(name, w, { swatch: 'black', ...F, smooth: 50, joint: { type: 'spin', pivot: [sx * 0.82, wy, z], axis: [1, 0, 0] },
      paint: [{ swatch: 'steel', where: (f) => rad(f) < rimR + 0.004 && Math.abs(f.x) > 0.9 }, { swatch: 'iron_dark', where: (f) => rad(f) < R * 0.21 && Math.abs(f.x) > 0.9 }] });
  };

  // ---- front bumper styles
  let bumperF = box(1.96, 0.3, 0.45, { round: 0.12 }).at(0, 0.29, 2.13).add(box(1.9, 0.05, 0.46, { round: 0.02 }).at(0, 0.165, 2.12));
  if (o.front_bumper === 'sport') bumperF = box(2.02, 0.26, 0.5, { round: 0.08 }).at(0, 0.3, 2.13)
    .cut(box(0.42, 0.12, 0.3).at(0.62, 0.32, 2.36).sym('x'))
    .add(box(2.08, 0.05, 0.62, { round: 0.02 }).at(0, 0.17, 2.16));
  if (o.front_bumper === 'offroad') bumperF = box(2.0, 0.34, 0.5, { round: 0.06 }).at(0, 0.36, 2.13)
    .add(cyl(0.035, 0.5, { seg: 8 }).at(0.42, 0.36, 2.37).sym('x'), cyl(0.035, 0.92, { seg: 8 }).at(0, -0.46, 0).rot(0, 0, 90).at(0, 0.84, 2.37), cyl(0.035, 0.92, { seg: 8 }).at(0, -0.46, 0).rot(0, 0, 90).at(0, 0.6, 2.37));
  if (wrecked) bumperF = bumperF.rot(0, 0, 8).rot(0, 6, 0).at(0.04, -0.03, -0.16);
  const bumperR = box(1.96, 0.3, 0.45, { round: 0.12 }).at(0, 0.29, -2.13).add(box(1.9, 0.05, 0.46, { round: 0.02 }).at(0, 0.165, -2.12));
  const lip = { ...body_c, paint: [{ swatch: 'black', where: (f) => f.y < 0.2 }] };

  const heads = o.headlights === 'round'
    ? cyl(0.11, 0.2, { seg: 14 }).rot(90, 0, 0).at(0.64, 0.75, 2.08).sym('x')
    : box(0.44, 0.15, 0.24, { round: 0.05 }).rot(0, 12, 0).at(0.62, 0.755, 2.16).sym('x');
  const seats = union(
    box(0.5, 0.16, 0.5, { round: 0.05 }).at(0.37, 0.5, 0.25).sym('x'), box(0.5, 0.62, 0.14, { round: 0.05 }).rot(-12, 0, 0).at(0.37, 0.84, -0.02).sym('x'),
    box(0.26, 0.16, 0.12, { round: 0.05 }).at(0.37, 1.24, -0.1).sym('x'),                                   // headrests
    box(1.3, 0.16, 0.5, { round: 0.05 }).at(0, 0.5, -0.72), box(1.3, 0.62, 0.14, { round: 0.05 }).rot(-12, 0, 0).at(0, 0.84, -1.0),
    box(0.26, 0.14, 0.12, { round: 0.05 }).at(0.42, 1.22, -1.08).sym('x'),
  );
  const floor = box(1.44, 0.06, 2.3).at(0, 0.34, -0.05);

  const crush = (sh) => (wrecked ? sh.at(0, -0.06, -0.22) : sh);                // lamps and grille go back with the crushed nose
  return [
    part('body_shell', body, body_c),
    part('greenhouse', glass, { swatch: 'navy', finish: 'glossy', ...F, smooth: 50 }),
    part('roof', roof, body_c),
    part('b_pillar', bpillar, { swatch: o.paint, ...F }),
    part('pillars', pillars, { swatch: o.paint, ...F }),
    part('sills', box(0.06, 0.09, 1.5, { round: 0.03 }).at(0.965, 0.255, -0.03).sym('x'), { swatch: 'iron_dark', ...F }),   // dark band under the doors
    ...doorParts,
    part('hood', hood, { ...body_c, joint: { type: 'hinge', pivot: [0, 0.97, 1.24], axis: [1, 0, 0], range: [0, -52] } }),
    part('trunk_lid', trunk, { ...body_c, joint: { type: 'hinge', pivot: [0, 0.99, -1.55], axis: [1, 0, 0], range: [0, 58] } }),
    wheel('wheel_front_left', 1, axF), wheel('wheel_front_right', -1, axF), wheel('wheel_rear_left', 1, axR), wheel('wheel_rear_right', -1, axR),
    part('seats', seats, { swatch: 'cream', ...F, smooth: 50 }),
    part('floor', floor, { swatch: 'iron_dark', ...F }),
    part('engine', union(box(0.9, 0.26, 0.55, { round: 0.06 }).at(0, 0.6, 1.68), cyl(0.07, 0.5, { seg: 10 }).at(0, -0.25, 0).rot(0, 0, 90).at(0, 0.74, 1.68)), { swatch: 'iron', finish: 'metal', ...F }),
    part('front_bumper', bumperF, o.front_bumper === 'offroad' ? { swatch: 'black', ...F, smooth: 50 } : lip),     // off-road keeps a black steel bar
    part('rear_bumper', bumperR, lip),
    part('grille', crush(box(0.82, 0.22, 0.2, { round: 0.05 }).at(0, 0.62, 2.22)), { swatch: 'iron_dark', ...F }),
    part('headlights', crush(heads), { swatch: 'glow_gold', finish: 'glow', ...F }),
    part('fog_lamps', cyl(0.065, 0.12, { seg: 14 }).rot(90, 0, 0).at(0.7, 0.3, 2.25).sym('x').at(0, 0, wrecked ? -0.16 : 0), { swatch: 'white', finish: 'glow', ...F }),
    part('taillights', box(0.5, 0.15, 0.2, { round: 0.04 }).at(0.6, 0.835, -2.22).sym('x'), { swatch: 'crimson', finish: 'glow', ...F }),
    part('plate', box(0.5, 0.16, 0.06, { round: 0.02 }).at(0, 0.58, -2.31), { swatch: 'cream', ...F }),
    part('exhaust', cyl(0.055, 0.34, { seg: 12 }).at(0, -0.17, 0).rot(90, 0, 0).at(0.55, 0.16, -2.32).cut(cyl(0.035, 0.1, { seg: 12 }).at(0, -0.05, 0).rot(90, 0, 0).at(0.55, 0.16, -2.49)), { swatch: 'steel', finish: 'metal', ...F }),
    anchor('driver_seat', [0.37, 0.6, 0.2]), anchor('passenger_seat', [-0.37, 0.6, 0.2]),
    anchor('headlight_left', [0.62, 0.755, 2.3]), anchor('headlight_right', [-0.62, 0.755, 2.3]),
    anchor('exhaust_tip', [0.55, 0.16, -2.5], { rot: [0, 180, 0] }), anchor('roof_top', [0, 1.71, -0.3]),
  ];
};
