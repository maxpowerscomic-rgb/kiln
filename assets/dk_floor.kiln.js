// Dungeon kit, floor tile: 2 x 2 m, 0.2 m thick, base-centre. Flagstones in a raised rim, grout showing between them.
// Connectors on the tile's edges at floor height (y = 0.2): snap_n / snap_e / snap_s / snap_w, each facing outward.
export const meta = { name: 'dk_floor', budget: 400, origin: 'base', scaleClass: 'prop' };
export const options = {
  tone: { label: 'Stone tone', on: ['trim', 'flags'], choices: ['mid', 'light', 'dark'], default: 'mid' },
  moss: { label: 'Moss on the flagstones', on: 'flags', choices: ['none', 'patches'], default: 'none' },
};
const TONE = { light: ['stone_light', 'stone'], mid: ['stone', 'stone_dark'], dark: ['stone_dark', 'slate'] };
export default ({ box, part, anchor }, o) => {
  const [flag, trim] = TONE[o.tone];
  const rim = box(2, 0.2, 2).cut(box(1.84, 0.3, 1.84).at(0, -0.05, 0));                    // the raised frame round the tile
  const flags = [-0.46, 0.46].flatMap((x) => [-0.46, 0.46].map((z) => box(0.86, 0.17, 0.86).at(x, 0.0, z)));
  const parts = [
    part('slab', box(1.86, 0.1, 1.86).at(0, 0.003, 0), { swatch: 'stone_dark' }),            // the grout bed under the flagstones
    part('trim', rim, { swatch: trim }),
    part('flags', flags[0].add(...flags.slice(1)), { swatch: flag, ...(o.moss === 'patches' && { paint: [{ swatch: 'moss', where: (f) => f.ny > 0.9 && f.x * f.z > 0 && f.x < 0 }] }) }),
  ];
  return [...parts,
    anchor('snap_n', [0, 0.2, -1], { rot: [0, 180, 0] }), anchor('snap_e', [1, 0.2, 0], { rot: [0, 90, 0] }),
    anchor('snap_s', [0, 0.2, 1], { rot: [0, 0, 0] }), anchor('snap_w', [-1, 0.2, 0], { rot: [0, -90, 0] })];
};
