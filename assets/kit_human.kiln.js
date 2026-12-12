// Normal humanoid from the rig-ready body kit (parts.humanoid; see docs/characters.md). About 1.75 m, A-pose,
// faces +Z, soles on y = 0, left on +X. Every segment follows one of the 22 humanoid bones: `kiln build kit_human --rig`.
// clips: true gives it the procedural set (idle, walk, run, jump, hit, death, attack, wave; src/clipgen.js).
export const meta = { name: 'kit_human', budget: 3000, origin: 'base' };

export const options = {
  skin: { label: 'Skin tone', on: ['head', 'neck', 'hand_left', 'hand_right'], choices: ['skin', 'skin_light', 'skin_tan', 'skin_dark'] },
  build: { label: 'Build', on: ['chest', 'abdomen', 'pelvis'], choices: ['average', 'slim', 'heavy'] },
  height: { label: 'Height', on: ['thigh_left', 'thigh_right', 'shin_left', 'shin_right'], min: 1.55, max: 1.95, step: 0.05, default: 1.75 },
  hat: { label: 'Hat', on: 'head', choices: ['none', 'cap'] },
};

export default ({ parts, part, lathe, box }, o) => {
  const body = parts.humanoid({ height: o.height, bulk: { slim: 0.85, average: 1, heavy: 1.3 }[o.build], swatch: { skin: o.skin, top: 'teal', bottom: 'navy' }, clips: true });
  const hh = body.lengths.head, [x, y, z] = body.joints.head_top;
  const cap = lathe([[0.4 * hh, 0], [0.39 * hh, 0.1 * hh], [0.3 * hh, 0.22 * hh], [0, 0.27 * hh]], { seg: 12 }).add(box(0.62 * hh, 0.03 * hh, 0.34 * hh).at(0, 0.01 * hh, 0.32 * hh)).at(x, y - 0.2 * hh, z);
  return [...body.parts, o.hat === 'cap' && part('hat', cap, { swatch: 'red', grad: [0.1, 0.8], smooth: 50, bone: 'head' })];
};
