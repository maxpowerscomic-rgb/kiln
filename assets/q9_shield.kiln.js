// Stage 9 G test subject (src/quality.js): a round shield on palette colours, with its device painted by projection
// from the front (paint: 'projected': a band, a ring and a star split into the shield's own triangles) or left plain.
export const meta = { name: 'q9_shield', budget: 3000, origin: 'base' };
export const options = { paint: { label: 'Device', on: ['shield'], choices: ['plain', 'projected'] } };

export default ({ lathe, part }, o) => {
  const face = lathe([[0, -0.03], [0.42, -0.02], [0.45, 0.02], [0.4, 0.05], [0, 0.07]], { seg: 24 }).rot(90, 0, 0).at(0, 0.5, 0).sit();
  const star = Array.from({ length: 10 }, (_, i) => { const a = Math.PI / 2 + (i * Math.PI) / 5, r = i % 2 ? 0.07 : 0.17; return [Math.cos(a) * r, 0.5 + Math.sin(a) * r]; });
  const paint = o.paint === 'projected' ? [
    { swatch: 'navy', project: 'front', shapes: [{ stripe: [0.5, 0.12] }] },
    { swatch: 'cream', project: 'front', shapes: [{ circle: [0, 0.5, 0.2, 28] }] },
    { swatch: 'crimson', project: 'front', shapes: [{ poly: star }] },
  ] : null;
  return [part('shield', face, { swatch: 'teal', grad: [0.1, 0.8], smooth: 40, paint })];
};
