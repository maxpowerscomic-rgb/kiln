// Parity fixture (test/contract-v2.test.js): effects, joints, anchors, options and states, one state with its own model.
export const meta = { name: 'par_fx_states', budget: 5000 };
export const options = { size: { on: 'lid', choices: ['small', 'big'] } };
export const states = { open: { joints: { lid: 1 } }, lit: { glow: { lamp: 2 } }, big: { options: { size: 'big' } } };
export default ({ box, part, anchor, fx }, o) => [
  part('body', box(1, 0.8, 0.8), { swatch: 'wood' }),
  part('lid', box(o.size === 'big' ? 1.1 : 1, 0.15, 0.8).at(0, 0.8, 0), { swatch: 'wood', joint: { type: 'hinge', pivot: [0, 0.8, -0.4], axis: [1, 0, 0], range: [0, -100] } }),
  part('lamp', box(0.1, 0.1, 0.1).at(0.55, 0.3, 0), { swatch: 'yellow', finish: 'glow' }),
  anchor('top', [0, 0.97, 0], { rot: [0, 90, 0] }),
  fx('fire', { at: [0, 1.1, 0], size: 0.25, color: '#ff8800', rate: 1.5 }), fx('smoke', { at: [0.3, 1.2, 0] }),
];
