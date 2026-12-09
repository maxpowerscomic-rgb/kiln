// short_sword_b: house-style short sword, character scale, origin at the hand (grip centre).
// Parts: blade (hull of edge outline + inset full-thickness flat: 0.22 w x 0.64 l x 0.055 t (25%), chamfers,
//   sloped-wall fuller cut on both faces), crossguard (slab 0.47 w, drooping tips) + flat-bottomed collar (hard undercut),
//   grip core (8-sided lathe, bare light wood, flared ends with wide grain), leather wrap (lathe, 3 ridged bands),
//   pommel neck (lathe), pommel bezel (torus facing +Z) + flat-bottomed tail cap (hard undercut), ruby gem (deep red, glow).
// Colours: steel, gold, leather, light wood, ruby. FX: faint red glow at the gem.
export const meta = { name: 'short_sword_b', budget: 800, origin: 'grip' };

export default ({ box, cyl, cone, sphere, capsule, torus, lathe, extrude, slab, sweep, arc, hull, union, part, fx, parts }) => {
  const o = 0.125; // lift so grip centre sits on y = 0

  // Blade halves: thin edge outline hulled with an inset full-thickness flat
  const T = 0.055;
  const outline = [[-0.11, 0.06], [0.11, 0.06], [0.11, 0.48], [0, 0.70], [-0.11, 0.48]];
  const flatPts = [[-0.065, 0.06], [0.065, 0.06], [0.065, 0.46], [0, 0.62], [-0.065, 0.46]];

  // Fuller: wide at the surface, narrow at the bottom -> sloped walls
  const fuller = (s) => hull(
    slab([[-0.038, 0.14], [0.038, 0.14], [0.038, 0.49], [0, 0.57], [-0.038, 0.49]], 0.008).at(0, 0, s * (T / 2 + 0.002)),
    slab([[-0.014, 0.16], [0.014, 0.16], [0.014, 0.49], [0, 0.54], [-0.014, 0.49]], 0.004).at(0, 0, s * (T / 2 - 0.013)),
  );
  const halfBack = hull(
    slab(outline, 0.010).at(0, 0, -0.001),
    slab(flatPts, T / 2 + 0.002).at(0, 0, -T / 4 + 0.001),
  ).cut(fuller(-1));
  const halfFront = halfBack.mirror('z');

  // Gold crossguard: drooping tips, plus a flat-bottomed collar giving a hard undercut
  const guard = slab([
    [-0.235, -0.02], [-0.215, -0.058], [-0.07, -0.03], [0.07, -0.03], [0.215, -0.058], [0.235, -0.02],
    [0.22, 0.05], [0.07, 0.085], [-0.07, 0.085], [-0.22, 0.05],
  ], 0.13, { bevel: 0.02 });
  const collar = box(0.16, 0.03, 0.15).at(0, -0.055, 0);

  // Grip core: bare wood, thick, flared toward guard and pommel
  const core = lathe([[0.05, -0.248], [0.059, -0.228], [0.047, -0.19], [0.047, -0.09], [0.059, -0.058], [0.05, -0.04]], { seg: 8 });

  // Leather wrap: three ridged bands
  const wp = [];
  const y0 = -0.19, bh = 0.1 / 3;
  for (let i = 0; i < 3; i++) {
    const y = y0 + i * bh;
    wp.push([0.051, y], [0.061, y + bh * 0.5]);
  }
  wp.push([0.051, y0 + 3 * bh], [0.042, y0 + 3 * bh], [0.042, y0]);
  const wrap = lathe(wp, { seg: 8, closed: true });

  // Pommel neck, ring bezel, tail cap and gem
  const gy = -0.365;
  const neck = lathe([[0.04, -0.29], [0.06, -0.272], [0.066, -0.238], [0.042, -0.226]], { seg: 8 });
  const bezel = torus(0.065, 0.023, { seg: 10, tube: 6 }).rot(90, 0, 0).at(0, gy, 0);
  const cap = lathe([[0.036, -0.475], [0.042, -0.46], [0.03, -0.435], [0.0, -0.435]], { seg: 8 });
  const gem = sphere(0.055, { seg: 8 }).scale(1, 1, 0.85).at(0, gy, 0);

  // Hard down-facing faces take the darker brass tone so a dark line reads under guard and ring
  const dark = [{ swatch: 'leather_dark', where: (f) => f.ny < -0.6 }];

  return [
    ...[['blade_front', halfFront], ['blade_back', halfBack]].map(([n, s]) => part(n, s.at(0, o, 0), {
      swatch: 'steel', grad: [0.05, 0.55], smooth: 12,
      paint: [{ swatch: 'iron', where: (f) => Math.abs(f.nz) < 0.95 && Math.abs(f.z) > 0.01 && Math.abs(f.x) < 0.04 && f.y < 0.58 + o && f.y > 0.12 + o }] })),
    part('crossguard', guard.at(0, o, 0), { swatch: 'gold', grad: [0.05, 0.55], smooth: 30, under: 1, paint: dark }),
    part('guard_collar', collar.at(0, o, 0), { swatch: 'gold', grad: [0.05, 0.5], smooth: 30, under: 1, paint: dark }),
    part('grip_core', core.at(0, o, 0), { swatch: 'wood_light', grad: [0.3, 1], detail: 'woodgrain', detailSize: 0.1, smooth: 46 }),
    part('grip_wrap', wrap.at(0, o, 0), { swatch: 'leather', grad: [0.3, 0.8], smooth: 46 }),
    part('pommel_neck', neck.at(0, o, 0), { swatch: 'gold', grad: [0.05, 0.45], smooth: 46, under: 1 }),
    part('pommel_bezel', bezel.at(0, o, 0), { swatch: 'gold', grad: [0.05, 0.5], smooth: 46, under: 1, paint: dark }),
    part('pommel_cap', cap.at(0, o, 0), { swatch: 'gold', grad: [0.05, 0.5], smooth: 46, under: 1, paint: dark }),
    part('pommel_gem', gem.at(0, o, 0), { swatch: 'crimson', grad: [0, 0.5], finish: 'glow', under: 0, smooth: 15 }),
    fx('glow', { at: [0, gy + o, 0.04], size: 0.14, color: '#a0000f', intensity: 0.45 }),
  ];
};
