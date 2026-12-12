// Stage 9 G test subject (src/quality.js): a sandstone stack and a boulder from the rock kits, with large flat faces
// left as they are (faces: 'flat') or broken up (faces: 'broken': shallow secondary facets and low noise, inside the budget).
export const meta = { name: 'q9_rock', budget: 9000, origin: 'base' };
export const options = { faces: { label: 'Large faces', on: ['stack', 'boulder'], choices: ['flat', 'broken'] } };

export default ({ rocks, rock, part }, o) => {
  const breakup = o.faces === 'broken' ? { budget: 3500 } : undefined;
  const { rock: stack } = rocks.strata({ size: [1.6, 2.4, 1.3], beds: 6, detail: 'game', seed: 3, breakup });
  return [
    part('stack', stack.at(-0.45, 0, 0), { swatch: 'stone', grad: [0.1, 0.9], smooth: 25 }),
    part('boulder', rock([0.9, 0.6, 0.8], { seed: 5, facets: 14, breakup: breakup && { budget: 1500 } }).at(0.8, 0, 0.2), { swatch: 'stone_dark', grad: [0.1, 0.9], smooth: 25 }),
  ];
};
