// Dungeon kit, wall with a door: the same 2 m x 3 m wall as dk_wall with a 1.2 m x 2.0 m doorway, a wooden frame and a hinged
// plank door (hinge on the left edge, turns about +y; clip "open:door", state "open"). Same connectors as dk_wall.
export const meta = { name: 'dk_wall_door', budget: 600, origin: 'base', scaleClass: 'prop' };
export const options = {
  tone: { label: 'Stone tone', on: ['body', 'plinth', 'cap'], choices: ['mid', 'light', 'dark'], default: 'mid' },
  wood: { label: 'Door wood', on: ['door', 'frame'], choices: ['oak', 'dark', 'pale'], default: 'oak' },
};
export const states = { closed: {}, open: { label: 'Open', joints: { door: 1 } } };
const TONE = { light: ['stone_light', 'stone'], mid: ['stone', 'stone_dark'], dark: ['stone_dark', 'slate'] };
const WOOD = { oak: ['wood', 'wood_dark'], dark: ['wood_dark', 'wood'], pale: ['wood_light', 'wood'] };
export default ({ box, part, anchor }, o) => {
  const [body, edge] = TONE[o.tone], [plank, frame] = WOOD[o.wood];
  return [
    part('plinth', box(0.4, 0.4, 0.5).at(-0.8, 0, 0).add(box(0.4, 0.4, 0.5).at(0.8, 0, 0)), { swatch: edge }),
    part('threshold', box(1.2, 0.08, 0.5).at(0, 0, 0), { swatch: 'stone_dark' }),
    part('body', box(1.9, 2.4, 0.4).at(0, 0.4, 0).cut(box(1.2, 1.9, 0.6).at(0, 0.3, 0)), { swatch: body }),                  // the wall with the doorway cut out of it
    part('band', box(2, 0.1, 0.44).at(0, 1.1, 0).cut(box(1.22, 0.3, 0.6).at(0, 1.0, 0)).add(box(2, 0.1, 0.44).at(0, 2.45, 0)), { swatch: 'stone_light', grad: 'flat' }),
    part('cap', box(2, 0.2, 0.5).at(0, 2.8, 0), { swatch: edge }),
    part('frame', box(0.123, 2.1, 0.46).at(-0.6585, 0.06, 0).add(box(0.123, 2.1, 0.46).at(0.6585, 0.06, 0)).add(box(1.2, 0.14, 0.46).at(0, 2.06, 0)), { swatch: frame }),
    part('door', box(1.206, 2.0, 0.1).at(0, 0.08, 0), { swatch: plank, joint: { type: 'hinge', pivot: [-0.6, 0, 0], axis: [0, 1, 0], range: [0, 100] } }),
    part('hinge', box(0.06, 0.2, 0.14).at(-0.58, 0.4, 0).add(box(0.06, 0.2, 0.14).at(-0.58, 1.5, 0)), { swatch: 'iron_dark', grad: 'flat', rides: 'door' }),
    part('handle', box(0.1, 0.1, 0.2).at(0.4, 0.95, 0), { swatch: 'brass', grad: 'flat', rides: 'door' }),
    anchor('snap_w', [-1, 0, 0], { rot: [0, -90, 0] }), anchor('snap_e', [1, 0, 0], { rot: [0, 90, 0] }), anchor('snap_s', [0, 0, 0], { rot: [0, 0, 0] }),
  ];
};
