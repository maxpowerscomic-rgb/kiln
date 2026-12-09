// treasure_chest: cartoony cel-shaded wooden chest, metal bands, gold lock.
// Plan (metres): base 0.8 x 0.38 x 0.55, four 0.04 walls and a 0.04 floor around an open space (wood, grad [0,0.8]);
// barrel lid 0.83 wide, 0.58 deep, 0.27 tall arch of 8 segments, hollow shell 0.035 thick (wood_dark), hinged at the back top edge;
// base_bands: two straps 0.1 wide plus a rim frame round the top edge, 0.02 proud, open in the middle (iron [0.05,0.45]);
// lid_bands: arch straps 0.02 proud following the shell, same hinge; lock: plate + padlock, round keyhole over tapered slot (gold);
// treasure: low coin mound filling about half the inside. Toon style, no finishes, no effects. Budget 900 triangles.
export const meta = { name: 'treasure_chest', budget: 900, origin: 'base', style: 'toon', scaleClass: 'prop' };

export const options = {
  lid_shape: { label: 'Lid shape', on: 'lid', choices: ['arched', 'flat', 'peaked'], default: 'arched' },
  band_count: { label: 'Band count', on: ['base_bands', 'lid_bands'], min: 2, max: 3, step: 1, default: 2 },
  metal: { label: 'Band metal', on: ['base_bands', 'lid_bands'], choices: ['iron', 'brass', 'copper'], default: 'iron' },
  lock_style: { label: 'Lock', on: 'lock', choices: ['padlock', 'plate', 'none'], default: 'padlock' },
  width: { label: 'Width', on: 'base', min: 0.6, max: 1.0, step: 0.05, default: 0.8 },
};

export default ({ box, cyl, torus, lathe, slab, sweep, union, part, anchor }, o) => {
  const W = o.width ?? 0.8;
  const D = 0.55;
  const Hb = 0.38;
  const wall = 0.04;                // base wall and floor thickness
  const shell = 0.035;              // lid wood thickness
  const Lz = D / 2 + 0.015;         // lid half-depth (slight overhang)
  const LW = W + 0.03;              // lid width
  const lip = 0.05;
  const ry = 0.22;
  const bw = 0.1;                   // band width
  const pr = 0.02;                  // band proud
  const shape = o.lid_shape ?? 'arched';
  const count = Math.round(o.band_count ?? 2);
  const metal = o.metal ?? 'iron';

  // side profile of the lid in (z, y); slab x maps to -z after rot(0,90,0). y0 = bottom line.
  const profile = (hz, h, l, y0 = 0) => {
    if (shape === 'flat') { const t = l + 0.04 + (h - ry); return [[-hz, y0], [hz, y0], [hz, t], [-hz, t]]; }
    if (shape === 'peaked') return [[-hz, y0], [hz, y0], [hz, l], [0, l + h], [-hz, l]];
    const pts = [[-hz, y0], [hz, y0]];
    for (let i = 0; i <= 8; i++) {
      const a = (i / 8) * Math.PI;
      pts.push([hz * Math.cos(a), l + h * Math.sin(a)]);
    }
    return pts;
  };

  // hollow inside of the lid, open at the bottom
  const lidCavity = slab(profile(Lz - shell, ry - shell, lip, -0.03), LW - 2 * shell).rot(0, 90, 0).at(0, Hb, 0);
  const lidShape = slab(profile(Lz, ry, lip), LW).rot(0, 90, 0).at(0, Hb, 0).cut(lidCavity);

  const xs = count >= 3 ? [-W * 0.33, 0, W * 0.33] : [-W * 0.3, W * 0.3];
  // bands are cut by a cavity 4 mm larger, so their inner faces end inside the wood, never level with it
  const eps = 0.004;
  const lidBandCut = slab(profile(Lz - shell + eps, ry - shell + eps, lip, -0.03), LW - 2 * shell + 2 * eps)
    .rot(0, 90, 0).at(0, Hb, 0);
  const lidBand = slab(profile(Lz + pr, ry + pr, lip, eps), bw).rot(0, 90, 0);
  const lidBands = union(...xs.map((x) => lidBand.at(x, Hb, 0))).cut(lidBandCut);

  // base: four walls and a floor
  const cavity = box(W - 2 * wall, Hb, D - 2 * wall).at(0, wall, 0);
  const base = box(W, Hb, D).cut(cavity);

  const bandCut = box(W - 2 * wall + 2 * eps, Hb, D - 2 * wall + 2 * eps).at(0, wall - eps, 0);
  const strap = box(bw, Hb - 2 * eps, D + 2 * pr).at(0, eps, 0);
  const rim = box(W + 2 * pr, 0.06, D + 2 * pr).at(0, Hb - 0.06 - eps, 0);
  const baseBands = union(rim, ...xs.map((x) => strap.at(x, 0, 0))).cut(bandCut);

  // coin mound: sits on the floor, about half the inside depth
  const mh = (Hb - wall) * 0.5;
  const sx = (W - 2 * wall - 0.02) / 0.68;
  const sz = (D - 2 * wall - 0.02) / 0.68;
  const coin = cyl(0.045, 0.014, { seg: 8 });
  const treasure = union(
    lathe([[0.34, 0], [0.32, mh * 0.35], [0.22, mh * 0.75], [0.1, mh * 0.97], [0, mh]], { seg: 8 })
      .scale(sx, 1, sz).at(0, wall - 0.005, 0),
    coin.rot(20, 0, 10).at(0.1, wall + mh - 0.03, 0.04),
    coin.rot(-15, 0, -20).at(-0.12, wall + mh - 0.05, -0.05),
    coin.rot(10, 0, 25).at(W * 0.3, wall + mh * 0.45, 0.06),
    coin.rot(-25, 0, 5).at(-W * 0.28, wall + mh * 0.5, 0.08),
  );

  const fz = D / 2 + pr; // front face of the bands
  // keyhole cutter: round hole over a short tapered slot, centred on z = 0, through 0.06
  const keyhole = union(
    cyl(0.018, 0.06, { seg: 8 }).at(0, -0.03, 0).rot(90, 0, 0),
    slab([[-0.007, 0.005], [0.007, 0.005], [0.013, -0.045], [-0.013, -0.045]], 0.06),
  );
  let lock = null;
  if (o.lock_style !== 'none') {
    if (o.lock_style === 'plate') {
      const plate = box(0.24, 0.24, 0.05).at(0, Hb - 0.18, fz + 0.02)
        .cut(keyhole.at(0, Hb - 0.08, fz + 0.045));
      const hasp = box(0.1, 0.1, 0.05).at(0, Hb - 0.02, fz + 0.03);
      lock = union(plate, hasp);
    } else {
      const plate = box(0.2, 0.2, 0.04).at(0, Hb - 0.15, fz + 0.015);
      const zc = fz + 0.075;            // padlock centre line (z)
      const bTop = Hb - 0.19;           // top of the padlock body
      const bh = 0.13, bwid = 0.15, bd = 0.08;
      // body: chunky block with chamfered bottom corners
      const body = slab([[-0.055, 0], [0.055, 0], [bwid / 2, 0.03], [bwid / 2, bh], [-bwid / 2, bh], [-bwid / 2, 0.03]], bd)
        .at(0, bTop - bh, zc);
      // shackle: clean U, legs sunk into the body top
      const a = 0.045, legTop = bTop + 0.035;
      const path = [[-a, bTop - 0.025, zc], [-a, legTop, zc]];
      for (let i = 1; i < 8; i++) {
        const t = Math.PI - (i / 8) * Math.PI;
        path.push([a * Math.cos(t), legTop + a * Math.sin(t), zc]);
      }
      path.push([a, legTop, zc], [a, bTop - 0.025, zc]);
      const shackle = sweep(path, { profile: 0.013, sides: 6 });
      // hasp staple out of the plate, ending inside the shackle so the U shows in front
      const tab = box(0.03, 0.03, zc - fz - 0.025).at(0, legTop + a - 0.015, fz + 0.03);
      // small round keyhole plate on the body front
      const front = zc + bd / 2;
      const esc = cyl(0.035, 0.012, { seg: 8 }).rot(90, 0, 0).at(0, bTop - bh * 0.5, front - 0.005)
        .cut(keyhole.scale(0.55).at(0, bTop - bh * 0.5 + 0.008, front));
      lock = union(plate, tab, shackle, body, esc);
    }
  }

  const pivot = [0, Hb, -Lz - pr];
  const hinge = { type: 'hinge', pivot, axis: [1, 0, 0], range: [0, -100] };

  const out = [
    part('base', base, { swatch: 'wood', grad: [0, 0.8], smooth: 30 }),
    part('lid', lidShape, { swatch: 'wood_dark', grad: [0.1, 0.9], smooth: 46, joint: hinge }),
    part('base_bands', baseBands, { swatch: metal, grad: [0.05, 0.45], smooth: 30 }),
    part('lid_bands', lidBands, { swatch: metal, grad: [0.05, 0.45], smooth: 46, rides: 'lid' }),
    part('treasure', treasure, { swatch: 'gold', grad: [0.1, 0.8], smooth: 46 }),
    anchor('loot', [0, wall + mh, 0]),
    anchor('lock', [0, Hb - 0.2, fz + 0.1]),
  ];
  if (lock) out.push(part('lock', lock, { swatch: 'gold', grad: [0.05, 0.7], smooth: 30 }));
  return out;
};
