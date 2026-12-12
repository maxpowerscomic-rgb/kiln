// Stage 9 G test subject (src/quality.js): a crate with a recessed panel cut into each side and a raised lid band
// added on top; edges: 'sharp' leaves the hard boolean edges, 'bevel' rounds them to about 2 cm (part option bevel).
export const meta = { name: 'q9_crate', budget: 6000, origin: 'base' };
export const options = { edges: { label: 'Edges', on: ['crate'], choices: ['sharp', 'bevel'] } };

export default ({ box, part }, o) => {
  let crate = box(0.6, 0.6, 0.6);
  for (const [x, z, ry] of [[0, 0.3, 0], [0, -0.3, 0], [0.3, 0, 90], [-0.3, 0, 90]]) crate = crate.cut(box(0.44, 0.44, 0.06).at(0, 0.08, 0).rot(0, ry, 0).at(x, 0, z));
  crate = crate.add(box(0.64, 0.06, 0.64).at(0, 0.56, 0));
  return [part('crate', crate, { swatch: 'wood_red', grad: [0, 0.8], smooth: 30, ...(o.edges === 'bevel' && { bevel: 0.02 }) })];
};
