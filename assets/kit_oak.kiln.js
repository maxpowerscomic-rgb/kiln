// Worked example: a broadleaf tree. The numbers at each detail level are in LEVEL.
const DETAIL = 'hyper';
const LEVEL = { game: { limbs: 110, foliage: 170, leaves: 4, len: 0.95, size: 0.6, sides: 5 }, high: { limbs: 380, foliage: 900, leaves: 5, len: 0.5, size: 0.28, sides: 7 }, hyper: { limbs: 900, foliage: 2300, leaves: 5, len: 0.36, size: 0.17, sides: 9 } }[DETAIL];
export const meta = { name: 'kit_oak', detail: DETAIL, budget: { game: 12000, high: 80000, hyper: 400000 }[DETAIL] };
export const options = { season: { on: 'leaves', choices: ['summer', 'autumn'], default: 'summer' }, shape: { on: ['wood', 'leaves'], choices: ['wide', 'round', 'tall'], default: 'wide' } };
export default (k, o) => {
  const t = k.tree({ height: 8, crown: o.shape, spread: 4.1, from: 0.24, trunk: 0.42, limbs: LEVEL.limbs, foliage: LEVEL.foliage, sides: LEVEL.sides, gnarl: 0.5, roots: 7, seed: 12, spray: { shape: 'oak', leaves: LEVEL.leaves, length: LEVEL.len, size: LEVEL.size } });
  return [
    k.part('wood', t.wood, { surf: { type: 'bark', top: 0.25, topColor: '#6d8a3c' }, smooth: 60 }),
    k.part('leaves', t.leaves, { surf: o.season === 'autumn' ? { type: 'leaf', color: '#d9862b', color2: '#8c2f1a' } : 'leaf' }),
  ];
};
