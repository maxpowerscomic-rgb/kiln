// kit_oak with its foliage as cut-out cards: each spray is modelled finely (real oak leaf outlines, veins, a twig) and drawn once into the
// card texture set; the tree carries flat quads that show that picture. Same wood, same crown as kit_oak.
const DETAIL = 'high';
const LEVEL = { limbs: 150, foliage: 1650, sides: 5 };
export const meta = { name: 'kit_oak_cards', detail: DETAIL, budget: 30000, texture: 2048 };
export const options = { season: { on: 'leaves', choices: ['summer', 'autumn'], default: 'summer' }, shape: { on: ['wood', 'leaves'], choices: ['wide', 'round', 'tall'], default: 'wide' } };
export default (k, o) => {
  const leaf = o.season === 'autumn' ? { type: 'leaf', color: '#d9862b', color2: '#8c2f1a' } : { type: 'leaf', color: '#5f9a34', color2: '#2f5f1e' };
  const t = k.tree({ height: 8, crown: o.shape, spread: 4.1, from: 0.24, trunk: 0.42, limbs: LEVEL.limbs, foliage: LEVEL.foliage, sides: LEVEL.sides, gnarl: 0.5, roots: 5, twig: 0.007, seed: 12,
    spray: { length: 0.5 }, cards: { surf: leaf, leaves: 7, length: 0.5, size: 0.27, variants: 6, bend: 0.3, inner: 0.2, puff: 0.5 } });
  const wood = new k.Shape(t.wood.m.simplify(0.035), t.wood.rest);          // merge near-flat triangles: the crown hides the fine twig detail
  return [
    k.part('wood', wood, { surf: { type: 'bark', top: 0.25, topColor: '#6d8a3c' }, smooth: 60 }),
    k.part('leaves', t.leaves),
  ];
};
