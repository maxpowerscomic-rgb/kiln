// Stage 9 G test subject (src/quality.js): meta.merge: 'material'. Fence posts, rails and crates share two materials and
// merge into two nodes; the gate (a joint) and the lamp (named by a state) keep their own nodes. A game still finds every
// part by name (runtime/kiln-runtime.js kiln.part splits a merged part out on request).
export const meta = { name: 'q9_yard', budget: 3000, origin: 'base', merge: 'material' };
export const states = { night: { glow: { lamp: 2 } }, day: { glow: { lamp: 0 } }, open: { joints: { gate: 1 } } };

export default ({ box, cyl, sphere, part }) => [
  ...[-1.2, -0.4, 0.4, 1.2].map((x, i) => part('post_' + i, box(0.1, 1, 0.1).at(x, 0, -1), { swatch: 'wood' })),
  part('rail_low', box(2.5, 0.08, 0.05).at(0, 0.31, -1), { swatch: 'wood' }),
  part('rail_high', box(2.5, 0.08, 0.05).at(0, 0.76, -1), { swatch: 'wood' }),
  part('crate_a', box(0.5, 0.5, 0.5).at(-0.8, 0, 0.2), { swatch: 'wood_red' }),
  part('crate_b', box(0.4, 0.4, 0.4).at(-0.2, 0, 0.4), { swatch: 'wood_red' }),
  part('gate', box(0.8, 0.7, 0.05).at(0.9, 0.1, 0.8), { swatch: 'wood', joint: { type: 'hinge', pivot: [0.5, 0.45, 0.8], axis: [0, 1, 0], range: [0, 90] } }),
  part('lamp_post', cyl(0.04, 1.4).at(1.3, 0, 0.2), { swatch: 'iron' }),
  part('lamp', sphere(0.12).at(1.3, 1.45, 0.2), { swatch: 'yellow', finish: 'glow' }),
];
