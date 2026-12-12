// Parity fixture (test/contract-v2.test.js): a small rigged figure, built with --rig.
export const meta = { name: 'par_rig', budget: 5000, rig: {
  bones: { hips: { at: [0, 0.4, 0] }, upper_leg_l: { at: [0.1, 0.4, 0], parts: ['leg_left'], mirror: true }, foot_l: { at: [0.1, 0.1, 0], parts: ['foot_left'], mirror: true } },
  default: 'hips' } };
export default ({ box, part, anchor }) => [
  part('torso', box(0.4, 0.4, 0.2).at(0, 0.4, 0)),
  part('head', box(0.3, 0.3, 0.3).at(0, 0.8, 0), { joint: { type: 'hinge', pivot: [0, 0.8, 0], axis: [0, 0, 1], range: [-10, 10] } }),
  part('arm_left', box(0.1, 0.3, 0.1).at(0.25, 0.45, 0), { joint: { type: 'hinge', pivot: [0.25, 0.75, 0], axis: [0, 0, 1], range: [-30, 30] } }),
  part('arm_right', box(0.1, 0.3, 0.1).at(-0.25, 0.45, 0), { joint: { type: 'hinge', pivot: [-0.25, 0.75, 0], axis: [0, 0, 1], range: [-30, 30] } }),
  part('leg_left', box(0.12, 0.3, 0.12).at(0.1, 0.1, 0)), part('leg_right', box(0.12, 0.3, 0.12).at(-0.1, 0.1, 0)),
  part('foot_left', box(0.14, 0.1, 0.25).at(0.1, 0, 0.05)), part('foot_right', box(0.14, 0.1, 0.25).at(-0.1, 0, 0.05)),
  anchor('hand_left', [0.25, 0.37, 0.06]), anchor('crown', [0, 1.2, 0]),
];
