// Dungeon kit, corner: an L with two arms from the corner point, one along +x and one along +z, 3 m tall, in a 2 m cell. Same plinth,
// body, string courses and cap as dk_wall (the arms end 1 m out, where a wall's end meets them). Connectors: snap_e (end of the +x arm,
// facing +x) and snap_s (end of the +z arm, facing +z). Origin is the corner point (the arms hang to one side of it, so origin: 'grip').
export const meta = { name: 'dk_corner', budget: 500, origin: 'grip', scaleClass: 'prop' };
export const options = {
  tone: { label: 'Stone tone', on: ['plinth', 'body', 'cap'], choices: ['mid', 'light', 'dark'], default: 'mid' },
  moss: { label: 'Moss on the plinth', on: 'plinth', choices: ['none', 'band'], default: 'none' },
};
const TONE = { light: ['stone_light', 'stone'], mid: ['stone', 'stone_dark'], dark: ['stone_dark', 'slate'] };
export default ({ box, part, anchor, union }, o) => {
  const [body, edge] = TONE[o.tone];
  // an L: one arm along +x and one along +z, each t thick, reaching from `start` behind the corner point to `end` in front of it
  const L = (t, h, y, start, end) => { const len = end - start, mid = (start + end) / 2; return union(box(len, h, t).at(mid, y, 0), box(t, h, len).at(0, y, mid)); };
  return [
    part('plinth', L(0.5, 0.4, 0, -0.25, 1), { swatch: edge, ...(o.moss === 'band' && { paint: [{ swatch: 'moss', band: [0, 0.45] }] }) }),
    part('body', L(0.4, 2.4, 0.4, -0.2, 0.95), { swatch: body }),
    part('band', union(L(0.44, 0.1, 1.1, -0.22, 1), L(0.44, 0.1, 1.9, -0.22, 1)), { swatch: 'stone_light', grad: 'flat' }),
    part('cap', L(0.5, 0.2, 2.8, -0.25, 1), { swatch: edge }),
    anchor('snap_e', [1, 0, 0], { rot: [0, 90, 0] }), anchor('snap_s', [0, 0, 1], { rot: [0, 0, 0] }),
  ];
};
