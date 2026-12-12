// Dungeon kit, pillar: 0.8 m base, 3 m tall, base-centre. Foot, shaft with two iron-grey bands, capital. Stands on a floor tile.
export const meta = { name: 'dk_pillar', budget: 400, origin: 'base', scaleClass: 'prop' };
export const options = {
  tone: { label: 'Stone tone', on: ['foot', 'shaft', 'capital'], choices: ['mid', 'light', 'dark'], default: 'mid' },
  shaft: { label: 'Shaft', on: 'shaft', choices: ['round', 'square'], default: 'round' },
};
const TONE = { light: ['stone_light', 'stone'], mid: ['stone', 'stone_dark'], dark: ['stone_dark', 'slate'] };
export default ({ box, cyl, part }, o) => {
  const [shaft, edge] = TONE[o.tone];
  return [
    part('foot', box(0.8, 0.2, 0.8).at(0, 0, 0).add(box(0.66, 0.15, 0.66).at(0, 0.2, 0)), { swatch: edge }),
    part('shaft', o.shaft === 'round' ? cyl(0.26, 2.45, { seg: 8 }).at(0, 0.35, 0) : box(0.5, 2.45, 0.5).at(0, 0.35, 0), { swatch: shaft }),
    part('band', cyl(0.3, 0.1, { seg: 8 }).at(0, 1.1, 0).add(cyl(0.3, 0.1, { seg: 8 }).at(0, 2.2, 0)), { swatch: 'iron_dark', grad: 'flat' }),
    part('capital', box(0.62, 0.15, 0.62).at(0, 2.8, 0).add(box(0.8, 0.05, 0.8).at(0, 2.95, 0)).add(box(0.7, 0.1, 0.7).at(0, 2.85, 0)), { swatch: edge }),
  ];
};
