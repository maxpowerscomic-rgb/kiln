// Exercises every constructor once. Not a real asset.
export const meta = { name: '_smoke', budget: 20000 };
export default ({ box, cyl, cone, sphere, capsule, lathe, extrude, slab, torus, part }) => [
  part('box', box(0.3, 0.2, 0.3, { round: 0.04 }).at(-0.6, 0, 0), { swatch: 'wood' }),
  part('cyl', cyl(0.15, 0.3, { round: 0.03 }).at(-0.2, 0, 0), { swatch: 'iron' }),
  part('cone', cone(0.15, 0.3).at(0.2, 0, 0), { swatch: 'red' }),
  part('sphere', sphere(0.12).at(0.6, 0.12, 0), { swatch: 'blue' }),
  part('capsule', capsule(0.06, 0.3).at(-0.6, 0.15, 0.5), { swatch: 'skin' }),
  part('lathe', lathe([[0.12, 0], [0.15, 0.1], [0.08, 0.25], [0.1, 0.3]], { round: 0.02 }).at(-0.2, 0, 0.5), { swatch: 'gold' }),
  part('extrude', extrude([[-0.1, -0.1], [0.1, -0.1], [0.12, 0.05], [0, 0.14], [-0.12, 0.05]], 0.2, { round: 0.02 }).at(0.2, 0, 0.5), { swatch: 'green' }),
  part('slab', slab([[-0.04, 0], [0.04, 0], [0.04, 0.3], [0, 0.38], [-0.04, 0.3]], 0.03, { bevel: 0.012 }).at(0.6, 0, 0.5), { swatch: 'steel' }),
  part('torus', torus(0.12, 0.03).at(0, 0.03, -0.5), { swatch: 'purple' }),
  part('bent', cyl(0.03, 0.4, { seg: 8 }).refine(6).bend(60).at(0.5, 0, -0.5), { swatch: 'teal' }),
];
