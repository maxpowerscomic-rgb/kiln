// Single-skin test subject for smooth skinning (stage 4d): a copy of assets/goblin.kiln.js (left untouched, its golden
// must not move) with a rig. The green skin is ONE blob mesh with no bone of its own, so smooth skinning weights it
// to every bone from its proportions; eyes, mouth and teeth are pinned to the head, the belt and flap to the hips, the
// loincloth is soft. Bones are placed on the blob's own items (the shape code below adds -0.2 to every z).
// `kiln build gob_skin --rig` writes the smooth model; `kiln motion gob_skin --pose=... --quick` shows it bending.
// Goblin, character family, stands on y=0 facing +Z. About 1.45 tall, ~1.3 wide across the ears, 0.6 deep.
// All green skin (pot-bellied hunched torso, neck, big head, drooping nose, long ears, arms, hands with
// 3 fingers + thumb, short bowed legs, feet with toes) is ONE blob so every joint melts together.
// Separate parts: eyes (seg 6 spheres), toothy grin (dark curved slab + bone fangs),
// loincloth skirt + front flap, belt (hoopBand).
// Swatches: green skin, yellow eyes, leather loincloth, leather_dark belt + mouth, bone teeth. Matte.
// Budget 4000 triangles.
const z = (v) => +(v - 0.2).toFixed(3);   // the parts below are moved back by 0.2 in z
export const meta = {
  name: 'gob_skin', budget: 4000, origin: 'base',
  rig: {
    skinning: 'smooth', default: 'hips',
    bones: {
      hips: { at: [0, 0.42, z(0.03)] }, spine: { at: [0, 0.55, z(0.04)] }, chest: { at: [0, 0.68, z(0.08)] }, neck: { at: [0, 0.78, z(0.12)] }, head: { at: [0, 0.9, z(0.19)] },
      shoulder_l: { at: [0.07, 0.75, z(0.11)], mirror: true }, upper_arm_l: { at: [0.15, 0.75, z(0.12)], mirror: true }, forearm_l: { at: [0.29, 0.6, z(0.2)], mirror: true }, hand_l: { at: [0.325, 0.45, z(0.235)], mirror: true },
      upper_leg_l: { at: [0.14, 0.44, z(0.02)], mirror: true }, lower_leg_l: { at: [0.155, 0.27, z(0.02)], mirror: true }, foot_l: { at: [0.17, 0.11, z(0.02)], mirror: true }, toe_l: { at: [0.18, 0.04, z(0.13)], mirror: true },
    },
    skinParts: { eyes: { pin: 'head' }, mouth: { pin: 'head' }, teeth: { pin: 'head' }, belt: { pin: 'hips' }, flap: { pin: 'hips' }, loincloth: 'soft' },
  },
};

export default ({ cyl, cone, blob, sphere, slab, union, part: partRaw, parts }) => {
  const curve = (x, y, z) => [x, y, z - 2.6 * x * x]; // wrap face features around the head

  // mirror helper: right-side items plus their left copies
  const mx = (it) => {
    const o = { ...it };
    for (const k of ['ball', 'egg', 'box']) if (it[k]) { o[k] = [...it[k]]; o[k][0] = -o[k][0]; }
    if (it.pill) o.pill = [[-it.pill[0][0], it.pill[0][1], it.pill[0][2]], [-it.pill[1][0], it.pill[1][1], it.pill[1][2]], it.pill[2], it.pill[3]];
    return o;
  };
  const both = (items) => items.flatMap((it) => [it, mx(it)]);

  const body = blob([
    // torso: squat pot belly, hunched forward (upper masses step toward +Z)
    { egg: [0, 0.50, 0.03, 0.26, 0.17, 0.225] },
    { egg: [0, 0.66, 0.07, 0.215, 0.14, 0.18] },
    { egg: [0, 0.75, 0.11, 0.17, 0.08, 0.14] },
    // neck into the big head (head sunk into the shoulders, pushed forward)
    { pill: [[0, 0.76, 0.12], [0, 0.90, 0.19], 0.13, 0.15] },
    { egg: [0, 1.03, 0.22, 0.30, 0.32, 0.27] },
    { egg: [0, 0.90, 0.285, 0.23, 0.12, 0.20] }, // jaw / cheeks
    // drooping nose
    { pill: [[0, 1.08, 0.44], [0, 1.00, 0.62], 0.065, 0.018], smooth: 0.025 },
    ...both([
      // ears: long, pointed, out sideways and a little up
      { pill: [[0.20, 1.14, 0.22], [0.42, 1.22, 0.20], 0.065, 0.042], smooth: 0.03 },
      { pill: [[0.42, 1.22, 0.20], [0.65, 1.38, 0.13], 0.042, 0.012], smooth: 0.02 },
      // arms: shoulder to wrist, slightly forward
      { pill: [[0.15, 0.75, 0.12], [0.29, 0.60, 0.20], 0.075, 0.065], smooth: 0.05 },
      { pill: [[0.29, 0.60, 0.20], [0.325, 0.45, 0.235], 0.065, 0.055], smooth: 0.03 },
      // hand: egg palm hanging, 3 chunky fingers splayed and curling inward, thumb low on the inner side
      { egg: [0.33, 0.37, 0.24, 0.055, 0.08, 0.075], smooth: 0.03 },
      { pill: [[0.335, 0.33, 0.20], [0.312, 0.25, 0.168], 0.031, 0.027], smooth: 0.008 },
      { pill: [[0.34, 0.32, 0.24], [0.315, 0.24, 0.243], 0.031, 0.027], smooth: 0.008 },
      { pill: [[0.335, 0.33, 0.28], [0.312, 0.25, 0.318], 0.031, 0.027], smooth: 0.008 },
      { pill: [[0.295, 0.35, 0.295], [0.262, 0.30, 0.335], 0.029, 0.025], smooth: 0.008 },
      // legs: short, thick, set wide and slightly bowed
      { pill: [[0.14, 0.44, 0.02], [0.17, 0.11, 0.02], 0.095, 0.075], smooth: 0.05 },
      // foot: egg sole pointing +Z with heel, three ball toes at the front
      { egg: [0.18, 0.05, 0.06, 0.085, 0.05, 0.12], smooth: 0.04 },
      { ball: [0.12, 0.04, 0.165, 0.038], smooth: 0.012 },
      { ball: [0.18, 0.04, 0.185, 0.04], smooth: 0.012 },
      { ball: [0.24, 0.04, 0.165, 0.038], smooth: 0.012 },
    ]),
  ], { smooth: 0.04, tris: 3300 });

  const eyes = sphere(0.06, { seg: 6 }).at(0.125, 1.17, 0.43).sym('x');

  // grin: wide dark crescent under the nose, curved to follow the face
  const mouth = slab([[-0.18, 0.045], [-0.09, 0.005], [0, -0.005], [0.09, 0.005], [0.18, 0.045], [0.11, -0.045], [0, -0.07], [-0.11, -0.045]], 0.08)
    .warp(curve).at(0, 0.93, 0.47);
  const tooth = (x, y, up) => cone(0.024, 0.055, { seg: 4 }).rot(up ? 0 : 180, 45, 0).warp(curve).at(x, y, 0.505 - 2.6 * x * x);
  const teeth = union(
    tooth(-0.105, 0.94, false), tooth(-0.04, 0.93, false), tooth(0.04, 0.93, false), tooth(0.105, 0.94, false),
    tooth(-0.075, 0.875, true), tooth(0.075, 0.875, true),
  );

  // loincloth skirt and front flap (sunk 0.01 into the skirt)
  const skirt = cyl(0.25, 0.17, { r2: 0.215, seg: 8 }).scale(1, 1, 0.88).at(0, 0.27, 0.05);
  const flap = slab([[-0.11, 0.0], [0.11, 0.0], [0.09, -0.16], [0, -0.2], [-0.09, -0.16]], 0.05)
    .rot(-10, 0, 0).at(0, 0.42, 0.255);

  // belt: 0.07 tall, 0.02 proud of the belly
  const belt = parts.hoopBand({ r: 0.225, h: 0.07, thick: 0.04, seg: 8 })
    .scale(1, 1, 0.85).at(0, 0.385, 0.01);

  const part = (name, shape, opts) => partRaw(name, shape.at(0, 0, -0.2), opts); // centre the pivot in Z
  return [
    part('body', body, { swatch: 'green', grad: [0.15, 0.85], smooth: 60 }),
    part('eyes', eyes, { swatch: 'yellow', grad: [0.2, 0.9], smooth: 46 }),
    part('mouth', mouth, { swatch: 'leather_dark', grad: [0, 0.3], smooth: 30 }),
    part('teeth', teeth, { swatch: 'bone', grad: [0.4, 1], smooth: 15, under: 0.3 }),
    part('loincloth', skirt, { swatch: 'leather', grad: [0.35, 0.95], smooth: 46 }),
    part('flap', flap, { swatch: 'leather', grad: [0.35, 0.95], smooth: 30 }),
    part('belt', belt, { swatch: 'leather_dark', grad: [0.2, 0.7], smooth: 46 }),
  ];
};
