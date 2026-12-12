// Worked example: a building. Walls are solids with baked stone and plaster; the roof, beams, boards and door are real pieces.
export const meta = { name: 'kit_cottage', detail: 'hyper', budget: 100000 };
export const options = { roof: { on: 'roof', choices: ['slate', 'clay', 'mossy'], default: 'clay' }, door: { on: 'door', choices: ['green', 'red', 'blue'], default: 'green' } };
export const states = { closed: {}, open: { joints: { door: 1 } }, night: { glow: { glass: 1.4 } } };
export default (k, o) => {
  const { box, slab, cyl, union, part, anchor, draw } = k, W = 5.2, D = 4, H = 2.5, PITCH = 48, rise = (D / 2 + 0.35) * Math.tan((PITCH * Math.PI) / 180), eave = 0.35;
  const win = [[-1.6, 0.95, 0.85, 1.05], [1.65, 0.95, 0.85, 1.05]], door = [0.1, 0.18, 1.0, 1.95], holes = [...win, door].map(([x, y, w, h]) => box(w, h, 1).at(x, y, D / 2));
  // walls: a stone foot and a plastered upper, one shell with the gables
  const gable = slab([[-D / 2, 0], [D / 2, 0], [D / 2, H], [0, H + (D / 2) * Math.tan((PITCH * Math.PI) / 180)], [-D / 2, H]], W).rot(0, 90, 0), hollow = slab([[-D / 2 + 0.22, 0.1], [D / 2 - 0.22, 0.1], [D / 2 - 0.22, H], [0, H + D / 2], [-D / 2 + 0.22, H]], W - 0.44).rot(0, 90, 0);
  const side = box(1, 1.1, 0.8).at(W / 2, 1.0, 0), walls = gable.cut(hollow, side, ...holes), foot = box(W + 0.16, 0.75, D + 0.16).cut(box(W - 0.2, 2, D - 0.2), ...holes);
  // timber frame, standing proud of the plaster
  const b = (w, h, x, y, z, r = 0) => box(w, h, 0.12, { round: 0.015, seg: 1 }).rot(0, 0, r).at(x, y, z), F = D / 2 + 0.03, beams = [];
  for (const z of [F, -F]) { beams.push(b(W + 0.1, 0.17, 0, H - 0.2, z), b(W + 0.1, 0.14, 0, 0.72, z)); for (const x of [-W / 2 + 0.07, -0.65, 0.85, W / 2 - 0.07]) beams.push(b(0.16, H - 0.7, x, 0.72, z)); }
  for (const z of [-F]) for (const [x, r] of [[-1.6, 35], [1.7, -35]]) beams.push(b(0.13, 1.85, x - Math.sign(r) * -0.5, 0.8, z, r));
  for (const s of [1, -1]) { const g = [box(0.12, 0.17, D).at(0, H - 0.2, 0), box(0.12, 1.75, 0.15).at(0, H, 0), box(0.12, 0.14, D * 0.5).at(0, H + 0.95, 0)]; for (const q of [1, -1]) g.push(box(0.12, 1.5, 0.12).rot(q * 38, 0, 0).at(0, H - 0.1, q * 1.15)); beams.push(union(...g).at(s * (W / 2 + 0.03), 0, 0)); }
  // roof: boards under real tiles, a ridge, and a chimney of real bricks
  const L = rise / Math.sin((PITCH * Math.PI) / 180), tile = o.roof === 'slate' ? [0.24, 0.34, 0.012] : [0.2, 0.3, 0.018], half = (s) => k.shingles(W + 0.7, L + 0.02, { tile, round: o.roof !== 'slate', jitter: 0.6, seed: 3 + s }).rot(-(90 - PITCH), 0, 0).at(0, H - eave * Math.tan((PITCH * Math.PI) / 180) + 0.1, D / 2 + eave);
  const deck = (s) => box(W + 0.62, L, 0.07).rot(-(90 - PITCH), 0, 0).at(0, H - eave * Math.tan((PITCH * Math.PI) / 180) + 0.03, D / 2 + eave - 0.02).rot(0, s, 0), top = H + (D / 2) * Math.tan((PITCH * Math.PI) / 180);
  const ridge = union(...Array.from({ length: 15 }, (_, i) => cyl(0.12, 0.44, { seg: 12, r2: 0.105 }).rot(0, 0, 90).at(W / 2 + 0.36 - i * 0.38, top + 0.12, 0)));
  const wall = (s) => k.bricks(0.8, 2.2, { seed: s, brick: [0.2, 0.065, 0.1] }), cx = 1.75, cy = top - 1.35, cz = -0.75;
  const stack = union(wall(1).at(0, 0, 0.4), wall(2).rot(0, 180, 0).at(0, 0, -0.4), wall(3).rot(0, 90, 0).at(0.4, 0, 0), wall(4).rot(0, -90, 0).at(-0.4, 0, 0)).at(cx, cy, cz);
  const w1 = win.map(([x, y, w, h]) => { const q = k.window(w, h, { panes: [2, 3] }); return [q.frame.at(x, y, D / 2 - 0.02), q.glass.at(x, y, D / 2 - 0.03)]; }), w2 = k.window(0.8, 1.1, { panes: [2, 3] }), frames = union(...w1.map((q) => q[0]), w2.frame.rot(0, 90, 0).at(W / 2 - 0.02, 1.0, 0));
  const shut = win.flatMap(([x, y, w, h]) => [-1, 1].map((s) => k.boards(0.4, h, { board: 0.13, thick: 0.03, seed: s + 5 }).add(box(0.38, 0.07, 0.025).at(0, 0.15, 0.025), box(0.38, 0.07, 0.025).at(0, h - 0.22, 0.025)).at(x + s * (w / 2 + 0.22), y, D / 2 + 0.05)));
  const dx = door[0] - door[2] / 2, leafD = k.boards(0.96, 1.92, { board: 0.16, thick: 0.05, seed: 9 }).add(box(0.9, 0.12, 0.03).at(0, 0.25, 0.035), box(0.9, 0.12, 0.03).at(0, 1.5, 0.035)).at(door[0], door[1], D / 2 - 0.06);
  const iron = union(...[0.28, 1.53].map((y) => box(0.7, 0.05, 0.015).at(dx + 0.38, door[1] + y, D / 2 - 0.0)), k.torus(0.05, 0.009, { seg: 16 }).rot(90, 0, 0).at(dx + 0.85, door[1] + 0.95, D / 2 - 0.005));
  const grass = k.scatter(box(W + 1.1, 0.02, D + 1.1).cut(box(W + 0.1, 1, D + 0.1).at(0, -0.5, 0), box(1.5, 1, 1).at(0.1, -0.5, D / 2 + 0.5)), [1, 2, 3].map((s) => k.tuft({ blades: 9, height: 0.26, seed: s })), { n: 120, where: (f) => f.ny > 0.9, upright: 1, seed: 4 });
  const ivy = k.scatter(gable.keep(box(1.5, 2.2, 1.2).at(-W / 2 + 0.4, 0.2, D / 2)), [k.leaf({ shape: 'maple', length: 0.13, width: 0.13 }).rot(70, 0, 0)], { n: 520, where: (f) => (f.nz > 0.9 || f.nx < -0.9) && k.noise(f.x * 1.6, f.y * 1.1, f.z * 1.6, 3) > 0.36 + f.y * 0.08, size: [0.7, 1.3], lean: 0.5 });
  const roofSurf = { clay: { type: 'plain', color: '#a8502f', color2: '#5f2a1a', size: 0.25, rough: 0.85, depth: 0.002, top: 0.12 }, slate: { type: 'stone', color: '#59636f', color2: '#39414b', size: 0.3, depth: 0.003 }, mossy: { type: 'plain', color: '#8a4a30', color2: '#4c2618', size: 0.25, rough: 0.9, depth: 0.002, top: 0.75 } }[o.roof], paintC = { green: '#3f6a4a', red: '#8f2d27', blue: '#33587f' }[o.door];
  return [
    part('walls', walls, { surf: { type: 'plaster', dirt: 0.5 } }), part('foot', foot, { surf: { type: 'blocks', size: 0.42, top: 0.35 } }), part('beams', union(...beams), { surf: { type: 'wood', color: '#5d4029', color2: '#2f1e12', wear: 0.6 } }),
    part('deck', deck(0).add(deck(180)), { surf: { type: 'planks', axis: 'x' } }), part('roof', new k.Shape(k.Manifold.compose([half(0).m, half(1).rot(0, 180, 0).m])), { surf: roofSurf }), part('ridge', ridge, { surf: { ...roofSurf, top: 0.4 } }),
    part('chimney', stack.add(box(0.74, 2.25, 0.74).at(cx, cy, cz)), { surf: { type: 'plain', color: '#9a4d38', color2: '#5e2c20', rough: 0.95, size: 0.12, depth: 0.003, dirt: 0.6 } }), part('cap', box(1.0, 0.1, 1.0, { round: 0.02 }).at(cx, cy + 2.22, cz).add(cyl(0.15, 0.4, { r2: 0.12, seg: 14 }).at(cx - 0.18, cy + 2.3, cz), cyl(0.15, 0.4, { r2: 0.12, seg: 14 }).at(cx + 0.2, cy + 2.3, cz)), { surf: 'concrete' }),
    part('frames', frames, { surf: { type: 'paint', color: '#ece4d0', under: '#9a7a52', underMetal: 0, wear: 0.6 } }), part('glass', union(...w1.map((q) => q[1]), w2.glass.rot(0, 90, 0).at(W / 2 - 0.03, 1.0, 0)), { swatch: 'glow_gold', finish: { emissive: 0.35, roughness: 0.15 } }),
    part('shutters', union(...shut), { surf: { type: 'paint', color: paintC, under: '#a5835a', underMetal: 0, wear: 0.75 } }), part('door', leafD, { surf: { type: 'paint', color: paintC, under: '#a5835a', underMetal: 0, wear: 0.6 }, joint: { type: 'hinge', pivot: [dx, 1, D / 2 - 0.06], axis: [0, 1, 0], range: [0, -95] } }), part('ironwork', iron, { surf: 'iron', rides: 'door' }),
    part('step', k.stairs(1.4, 1, { rise: 0.17, run: 0.45 }).at(0.1, 0, D / 2 + 0.5), { surf: { type: 'stone', top: 0.2 } }), part('grass', grass, { surf: { type: 'leaf', color: '#7fa342', color2: '#3c5e22' } }), part('ivy', ivy, { surf: { type: 'leaf', color: '#4c7f2f', color2: '#254a1b' } }),
    anchor('door', [0.1, 0.2, D / 2 + 0.6]), anchor('chimney_smoke', [cx, cy + 2.75, cz]),
  ];
};
