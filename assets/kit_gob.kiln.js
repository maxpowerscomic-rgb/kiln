// Short goblin-like character from the rig-ready body kit (parts.humanoid; see docs/characters.md): about 1.1 m,
// big head, short legs, long arms, pointy ears, bare feet. A-pose, faces +Z, left on +X. `kiln build kit_gob --rig`.
export const meta = { name: 'kit_gob', budget: 3200, origin: 'base' };

export const options = {
  skin: { label: 'Skin', on: ['head', 'hand_left', 'hand_right', 'foot_left', 'foot_right'], choices: ['green', 'moss', 'forest'] },
  height: { label: 'Height', on: ['thigh_left', 'thigh_right', 'shin_left', 'shin_right'], min: 0.95, max: 1.25, step: 0.05, default: 1.1 },
  club: { label: 'Club in the right hand', on: 'hand_right', choices: ['club', 'none'] },
  ears: { label: 'Ears', on: 'head', choices: ['pointy', 'round'] },
};

export default ({ parts, part, cyl, hull, sphere }, o) => {
  const body = parts.humanoid({
    height: o.height, headRatio: 0.28, neck: 0.03, thigh: 0.15, shin: 0.14, arm: 0.21, forearm: 0.19, hand: 0.12,
    foot: 0.19, shoulders: 0.26, hips: 0.13, bulk: 1.45, armAngle: 35, ears: o.ears, clips: { held: o.club === 'club', gait: { bounce: 1.8, sway: 2.2, width: 1.35, arms: 1.3 } },
    swatch: { skin: o.skin, top: 'leather', bottom: 'leather_dark', feet: o.skin, eyes: 'yellow' },
  });
  // a knobbly club held up and forward in the right fist; it follows hand_r
  const club = cyl(0.022, 0.42, { seg: 8 }).add(hull(sphere(0.045, { seg: 8 }).at(0, 0.34, 0), sphere(0.06, { seg: 8 }).at(0, 0.43, 0.01))).at(0, -0.08, 0).rot(45, 0, 0).at(...body.joints.grip_r);
  return [...body.parts, o.club === 'club' && part('club', club, { swatch: 'wood', grad: [0, 0.8], smooth: 46, bone: 'hand_r' })];
};
