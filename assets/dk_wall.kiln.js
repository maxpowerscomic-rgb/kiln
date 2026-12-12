// Dungeon kit, straight wall: 2 m long (x), 3 m tall, 0.5 m through at the plinth and cap, base-centre; its inside face is +Z.
// Plinth, body with two string courses and raised blocks, cap course. Connectors: snap_w / snap_e at the ends, snap_s at the base
// centre (to stand on a floor tile's edge), mount_torch on the inside face at 1.8 m.
export const meta = { name: 'dk_wall', budget: 500, origin: 'base', scaleClass: 'prop' };
export const options = {
  tone: { label: 'Stone tone', on: ['plinth', 'body', 'cap'], choices: ['mid', 'light', 'dark'], default: 'mid' },
  moss: { label: 'Moss on the plinth', on: 'plinth', choices: ['none', 'band'], default: 'none' },
  blocks: { label: 'Raised blocks', on: 'blocks', choices: ['few', 'many', 'none'], default: 'few' },
};
const TONE = { light: ['stone_light', 'stone'], mid: ['stone', 'stone_dark'], dark: ['stone_dark', 'slate'] };
export default ({ box, part, anchor }, o) => {
  const [body, edge] = TONE[o.tone];
  const parts = [
    part('plinth', box(2, 0.4, 0.5), { swatch: edge, ...(o.moss === 'band' && { paint: [{ swatch: 'moss', band: [0, 0.45] }] }) }),
    part('body', box(1.9, 2.4, 0.4).at(0, 0.4, 0), { swatch: body }),
    part('band', box(2, 0.1, 0.44).at(0, 1.1, 0).add(box(2, 0.1, 0.44).at(0, 1.9, 0)), { swatch: 'stone_light', grad: 'flat' }),   // string courses
    part('cap', box(2, 0.2, 0.5).at(0, 2.8, 0), { swatch: edge }),
  ];
  const at = o.blocks === 'many' ? [-0.7, -0.25, 0.7, 0.25] : o.blocks === 'few' ? [-0.7, 0.7] : [];
  if (at.length) parts.push(part('blocks', at.map((x, i) => box(0.42, 0.26, 0.06, { round: 0.01 }).at(x, 0.55 + (i % 2) * 0.4 + (i > 1 ? 0.8 : 0), 0.2)).reduce((a, b) => a.add(b)), { swatch: body, grad: 'flat' }));
  return [...parts,
    anchor('snap_w', [-1, 0, 0], { rot: [0, -90, 0] }), anchor('snap_e', [1, 0, 0], { rot: [0, 90, 0] }), anchor('snap_s', [0, 0, 0], { rot: [0, 0, 0] }),
    anchor('mount_torch', [0, 1.8, 0.2], { rot: [0, 0, 0] })];
};
