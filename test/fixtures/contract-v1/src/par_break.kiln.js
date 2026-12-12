// Parity fixture (test/contract-v2.test.js): a breakable with its pieces.
export const meta = { name: 'par_break', budget: 8000 };
export const breakable = { material: 'wood', pieces: 6, seed: 3 };
export default ({ box, part }) => [part('crate', box(0.6, 0.6, 0.6), { swatch: 'wood' }), part('band', box(0.62, 0.08, 0.62).at(0, 0.3, 0), { swatch: 'iron' })];
