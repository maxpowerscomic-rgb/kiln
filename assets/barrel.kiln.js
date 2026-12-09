// Match test 1: KayKit hexagon-kit barrel (0.20 m wide, 0.21 m tall, 240 tris).
export const meta = { name: 'barrel', ref: '../../duelcast/public/assets/kh_barrel.glb', budget: 400 };

export default ({ lathe, cyl, part }) => {
  const seg = 8, smooth = 20, turn = 0;       // octagonal, hard facets, a corner facing front
  const H = 0.2117, R = 0.0957;

  // Body: chamfered ends, straight middle, a deep sunken lid with a raised inner ring.
  const body = lathe([
    [0.0715, 0], [R, 0.036], [R, 0.178], [0.082, H], [0.069, H],      // outer wall up to the rim
    [0.063, 0.191], [0.051, 0.191],                                    // steep inner wall down to a groove
    [0.047, 0.196], [0, 0.196],                                        // raised lid boss
  ], { seg }).rot(0, turn, 0);

  // Iron hoops: a flat face, a lit top bevel and a hard underside that reads as a dark line.
  const hoop = (y0, y1) => lathe([[0.090, y0], [0.093, y0], [0.1005, y0 + 0.005], [0.1005, y1 - 0.011], [0.092, y1], [0.088, y1]], { seg, closed: true }).rot(0, turn, 0);

  const bung = cyl(0.012, 0.012, { seg: 6 }).at(0.006, 0.194, 0.004);

  return [
    part('body', body, { swatch: 'wood_red', smooth, grad: [0, 0.8] }),
    part('hoop_top', hoop(0.152, 0.182), { swatch: 'iron', smooth, grad: [0, 0.3] }),
    part('hoop_bottom', hoop(0.031, 0.061), { swatch: 'iron', smooth, grad: [0, 0.3] }),
    part('bung', bung, { swatch: 'wood_light', smooth }),
  ];
};
