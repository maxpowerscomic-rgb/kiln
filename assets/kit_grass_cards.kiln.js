// A 2 m patch of ground covered in cut-out cards: grass tufts (crossed quads), reeds (three crossed quads, drawn from the side), daisies (drawn from above).
// Everything green is a card; the ground is one plain slab.
export const meta = { name: 'kit_grass_cards', detail: 'high', budget: 3000, texture: 1024, cardTexture: 1024 };
export default (k) => {
  const { box, cyl, sphere, card, fineTuft, scatter, part, rough } = k;
  const ground = box(2, 0.06, 2, { round: 0.02, seg: 2 });
  const grass = [1, 2, 3].map((i) => k.tuft({ cards: { cross: 2, shade: 0.5, surf: { type: 'leaf', color: '#86b240', color2: '#2f5a1a' } }, blades: 16, height: 0.22 + 0.04 * i, seed: i }));
  // reeds modelled in the YZ plane (seen from +X): a stem, a dark seed head
  const reed = (h, lean) => [{ shape: cyl(0.006, h, { seg: 5 }).rot(lean, 0, 0), surf: { type: 'leaf', color: '#8aa84a', color2: '#4a6a28' } }, { shape: cyl(0.02, 0.13, { seg: 8 }).at(0, h * 0.82, 0).rot(lean, 0, 0), surf: { type: 'leather', color: '#5a3a22', color2: '#2e1c10' } }];
  const reeds = [0, 1].map((i) => card([...fineTuft({ blades: 5, height: 0.55 + 0.1 * i, width: 0.02, spread: 0.12, seed: 20 + i, surf: { type: 'leaf', color: '#9ab652', color2: '#4a6a28' } }), ...reed(0.7 + 0.12 * i, 3 - 4 * i)], { cross: 3, shade: 0.35, view: 'side' }));
  // daisies modelled as seen from above: white petals round a yellow eye, in the XZ plane
  const petals = Array.from({ length: 9 }, (_, i) => sphere(0.01, { seg: 8 }).scale(2.4, 0.3, 0.8).at(0.026, 0, 0).rot(0, (i * 40), 0));
  const daisy = card([{ shape: k.union(...petals), surf: { type: 'plastic', color: '#f1eee4', rough: 0.6, wear: 0 } }, { shape: sphere(0.011, { seg: 8 }).scale(1, 0.6, 1).at(0, 0.004, 0), surf: { type: 'plastic', color: '#e8b820', rough: 0.6, wear: 0 } }], { view: 'top', bend: 0.2 });
  const fp = Array.from({ length: 8 }, (_, i) => sphere(0.01, { seg: 8 }).scale(2.6, 0.8, 0.3).at(0.028, 0, 0).rot(0, 0, i * 45).at(0, 0.2, 0));
  const flower = (col) => card([{ shape: cyl(0.0035, 0.2, { seg: 4 }), surf: { type: 'leaf', color: '#6f9a3a', color2: '#355a1c' } }, { shape: k.union(...fp), surf: { type: 'plastic', color: col, rough: 0.6, wear: 0 } }, { shape: sphere(0.012, { seg: 8 }).scale(1, 1, 0.5).at(0, 0.2, 0.004), surf: { type: 'plastic', color: '#e8b820', rough: 0.6, wear: 0 } }], { cross: 2 });
  const L = ground.at(0, 0, 0);
  const spots = (items, n, seed, o = {}) => scatter(L, items, { n, seed, size: [0.8, 1.25], where: (f) => f.ny > 0.9 && f.y > 0.04 && Math.abs(f.x) < 0.95 && Math.abs(f.z) < 0.95, puffAmount: 0.7, face: false, ...o });
  return [
    part('ground', rough(ground, { amount: 0.004, size: 0.15, seed: 2 }), { surf: { type: 'dirt', color: '#5a4630', color2: '#3a2c1c', wear: 0 }, smooth: 60 }),
    part('grass', spots(grass, 420, 4)),
    part('reeds', spots(reeds, 26, 8, { size: [0.9, 1.3] })),
    part('daisies', spots([flower('#f1eee4'), flower('#d85a7a'), flower('#e8c030'), daisy], 28, 12, { size: [0.9, 1.3] })),
  ];
};
