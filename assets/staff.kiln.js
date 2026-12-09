// Match test 2: KayKit adventurer wizard staff (2.15 m, 440 tris). Origin at the grip, like the original.
export const meta = { name: 'staff', ref: '../../duelcast/public/assets/prop_staff.glb', budget: 800, origin: 'grip' };

export default ({ lathe, cyl, sweep, arc, part }) => {
  const smooth = 25;

  const shaft = cyl(0.046, 1.27, { seg: 8 }).at(0, -0.70, 0);

  // Leather grip: an hourglass wrap centred on the hand.
  const wrap = lathe([[0.040, -0.165], [0.078, -0.165], [0.083, -0.125], [0.055, 0.0], [0.075, 0.12], [0.071, 0.16], [0.040, 0.16]], { seg: 8, closed: true });

  // Metal collar under the head, necking into the gem.
  const collar = lathe([[0.046, 0.50], [0.100, 0.54], [0.109, 0.565], [0.109, 0.625], [0.056, 0.66], [0.038, 0.74]], { seg: 8 });

  // The gem: a 12-sided lens, thick in the middle, with a raised ring on each face.
  const R = 0.265, cy = 0.986;
  // Face profile [radius, depth] from the centre out to the rim: recessed centre, raised ring, domed slope.
  const face = [[0.088, 0.112], [0.100, 0.152], [0.130, 0.152], [0.137, 0.138], [0.205, 0.124], [R, 0.08]];
  const gemProfile = [[0, -0.112], ...face.map(([r, z]) => [r, -z]), ...face.slice().reverse().map(([r, z]) => [r, z]), [0, 0.112]];
  const gem = lathe(gemProfile, { seg: 12 }).rot(90, 0, 0).rot(0, 0, 15).at(0, cy, 0);

  // Metal claw: a diamond-section crescent cradling the gem from the upper right, round the bottom, to the lower left.
  const claw = sweep(arc(0.045, cy - 0.03, R + 0.005, 58, -146, 14), {
    profile: [[0.05, 0], [0.03, 0.05], [-0.04, 0.05], [-0.04, -0.05], [0.03, -0.05]],   // u: outward, v: front/back
    scale: (t) => { const k = Math.pow(Math.sin(Math.PI * Math.min(1, t * 1.15)), 0.5); return [0.4 + 0.6 * k, 0.15 + 0.85 * k]; },
  });

  const cap = lathe([[0.046, -0.66], [0.088, -0.688], [0.091, -0.72], [0.091, -0.79], [0.075, -0.81]], { seg: 8 });
  const tip = lathe([[0.072, -0.81], [0, -0.90]], { seg: 6 }).add(lathe([[0.072, -0.81], [0.05, -0.78], [0, -0.78]], { seg: 6 }));

  return [
    part('shaft', shaft, { swatch: 'wood_red', smooth, grad: [0.1, 0.6] }),
    part('grip', wrap, { swatch: 'teal', smooth, grad: [0.35, 0.95] }),
    part('collar', collar, { swatch: 'iron', smooth, grad: [0.05, 0.45] }),
    part('gem', gem, { swatch: 'gem_lime', smooth: 70, under: 0 }),
    part('claw', claw, { swatch: 'iron', smooth: 30, grad: [0.05, 0.5] }),
    part('cap', cap, { swatch: 'iron', smooth, grad: [0.05, 0.45] }),
    part('tip', tip, { swatch: 'gem_lime', smooth, grad: [0.45, 0.95] }),
  ];
};
