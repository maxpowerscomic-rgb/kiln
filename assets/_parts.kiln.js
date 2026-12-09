// Catalogue of src/parts.js: every piece (and its main variants) on a stepped display stand, so the
// front, top and 3/4 views each show the whole library without rows hiding one another.
// Each piece is built at its default size, then scaled as a whole to fit its cell, so the
// proportions are the real defaults. Part names are the piece names (the `parts` view labels them).
// The back row shows three props assembled from the pieces (each scaled to fit, like the rest).
//
//   node bin/kiln.js build _parts --views="3/4,front,top" --cell=700
//   PARTS_ONLY=gem,blade node bin/kiln.js build _parts --views="3/4,front,parts"   (a close look at a few)
//
// Not a real asset; any "floats apart" warnings are expected.
export const meta = { name: '_parts', budget: 9000 };

export default ({ part, lathe, cyl, box, parts: p }) => {
  const only = (process.env.PARTS_ONLY || '').split(',').filter(Boolean);
  const L = p.look;

  // ---- three props assembled from the pieces (adventurer scale: a 1.3 m sword) ----
  const hl = 0.28;                                   // handle length; the sword's origin is the hand
  const sword = [
    part('ex_sword_blade', p.blade({ len: 0.85 }).at(0, hl / 2 + 0.07, 0), L('steel')),
    part('ex_sword_guard', p.crossguard({ w: 0.44, curl: 0.04 }).at(0, hl / 2 - 0.005, 0), L('gold', { smooth: 30 })),
    part('ex_sword_handle', p.handle({ len: hl }), L('leather')),
    part('ex_sword_pommel', p.pommel({ r: 0.052 }).at(0, -hl / 2 + 0.01, 0), L('gold')),
  ];
  const R = 0.0957, seg = 8;                                               // the KayKit barrel's numbers; no rivets, as on the original
  const barrel = [
    part('ex_barrel_body', lathe([[0.0715, 0], [R, 0.036], [R, 0.178], [0.082, 0.2117], [0.069, 0.2117], [0.063, 0.191], [0, 0.191]], { seg }), L('wood')),
    part('ex_barrel_hoops', p.hoopBand({ r: R, h: 0.03, seg }).at(0, 0.031, 0).add(p.hoopBand({ r: R, h: 0.03, seg }).at(0, 0.152, 0)), L('iron')),
  ];
  const up = (s) => s.rot(90, 0, 0).at(0, 0.42, 0);                         // lay-flat pieces turned to face +Z
  const shield = [
    part('ex_shield_boards', up(p.plankRow({ n: 6, w: 0.13, h: 0.78, t: 0.04 }).at(0, -0.39, 0).rot(-90, 0, 0).keep(cyl(0.38, 0.2, { seg: 12 }).at(0, -0.1, 0))), L('board', { paint: [{ swatch: 'wood', where: (f) => Math.floor(f.x / 0.13 + 100) % 2 === 0 }] })),
    part('ex_shield_rim', up(p.hoopBand({ r: 0.38, h: 0.07, thick: 0.035, seg: 12, bevel: 0.3, inset: 0.03 }).at(0, -0.035, 0)), L('iron')),
    part('ex_shield_boss', up(p.shieldBoss({ r: 0.15 }).add(p.rivetRing({ r: 0.27, n: 6, size: 0.022, seg: 6, face: 'up', start: 30 })).at(0, 0.018, 0)), L('iron')),
  ];

  // ---- the catalogue: rows of [label, piece, part options] ----
  // A piece is a Shape, or part specs for the pieces and examples that carry their own colours.
  const all = [
    { fit: 0.25, items: [ // metal fittings
      ['stud_dome', p.stud(), L('iron')],
      ['stud_round', p.stud({ style: 'round' }), L('gold')],
      ['stud_pyramid', p.stud({ style: 'pyramid', seg: 4 }), L('iron')],
      ['stud_nail', p.stud({ style: 'nail' }), L('iron')],
      ['rivetRing', p.rivetRing(), L('iron')],
      ['rivetRing_up', p.rivetRing({ face: 'up', n: 6, seg: 6, size: 0.014, style: 'round' }), L('gold')],
      ['hoopBand', p.hoopBand(), L('iron')],
      ['shieldBoss', p.shieldBoss(), L('iron')],
      ['shieldBoss_spike', p.shieldBoss({ style: 'spike' }), L('steel', { smooth: 46 })],
    ] },
    { fit: 0.25, items: [ // gems, chain, rope
      ['gem_brilliant', p.gem(), L('gem')],
      ['gem_octahedron', p.gem({ cut: 'octahedron' }), L('gem', { swatch: 'gem_lime' })],
      ['gem_emerald', p.gem({ cut: 'emerald' }), L('gem', { swatch: 'gem_sapphire' })],
      ['gem_cabochon', p.gem({ cut: 'cabochon' }), L('gem', { swatch: 'gem_amethyst', smooth: 70 })],
      ['gem_lens', p.gem({ cut: 'lens' }).rot(90, 0, 0), L('gem', { swatch: 'gem_lime', smooth: 70 })],
      ['crystalCluster', p.crystalCluster(), L('crystal')],
      ['chainLink', p.chainLink(), L('iron')],
      ['chain', p.chain(), L('iron')],
      ['ropeCoil', p.ropeCoil({ tail: 0.16 }), L('rope')],
    ] },
    { fit: 0.25, items: [ // wood and hilts
      ['plank', p.plank({ chip: 0.012 }), L('board')],
      ['plank_point', p.plank({ top: 'point' }), L('board', { swatch: 'wood_light' })],
      ['plankRow', p.plankRow({ jitter: 0.03 }), L('board', { paint: [{ swatch: 'wood', where: (f) => Math.floor(f.x / 0.1 + 100) % 2 === 0 }] })],
      ['wrap', p.wrap(), L('cloth')],
      ['handle', p.handle(), L('leather')],
      ['pommel_ball', p.pommel(), L('gold')],
      ['pommel_disc', p.pommel({ style: 'disc' }), L('iron')],
      ['pommel_point', p.pommel({ style: 'point' }), L('iron')],
      ['pommel_cap', p.pommel({ style: 'cap' }), L('iron')],
    ] },
    { fit: 0.25, items: [ // blades, bottles, candle
      ['crossguard', p.crossguard(), L('gold', { smooth: 30 })],
      ['crossguard_curl', p.crossguard({ curl: 0.06 }), L('iron', { smooth: 30 })],
      ['blade', p.blade(), L('steel')],
      ['blade_leaf', p.blade({ style: 'leaf', len: 0.6 }), L('steel')],
      ['blade_falchion', p.blade({ style: 'falchion', w: 0.26 }), L('steel')],
      ['blade_diamond', p.blade({ section: 'diamond' }), L('steel')],
      ['bottle', p.bottle({ name: 'bottle' })],
      ['bottle_flask', p.bottle({ name: 'bottle_flask', style: 'flask', liquid: 'green', fill: 0.4 })],
      ['bottle_tall', p.bottle({ name: 'bottle_tall', style: 'tall', r: 0.04, liquid: 'purple', fill: 0.7 })],
      ['candle', p.candle({ name: 'candle' })],
    ] },
    { fit: 0.62, items: [['ex_sword', sword], ['ex_barrel', barrel], ['ex_shield', shield]] },
  ];
  let rows = all;
  if (only.length) {                                 // a close look: just the named pieces, reflowed into a small block
    const pick = all.flatMap((r) => r.items).filter(([name]) => only.some((o) => name.startsWith(o))), cols = Math.ceil(Math.sqrt(pick.length));
    rows = []; for (let i = 0; i < pick.length; i += cols) rows.push({ fit: 0.25, items: pick.slice(i, i + cols) });
  }

  const out = [], GAP = 0.07, depth = rows.reduce((d, row) => d + row.fit + GAP, 0);
  let y = 0.02;                                      // each row sits one step up and one step back
  rows.forEach((row, r) => {
    const pitch = row.fit + GAP, width = row.items.length * pitch, z = depth / 2 - pitch / 2 - (y - 0.02);
    out.push(part('shelf_' + r, box(Math.max(width, 0.6), 0.02, pitch).at(0, y - 0.02, z), { swatch: 'slate', grad: 'flat', smooth: 20 }));
    row.items.forEach(([name, piece, opts], c) => {
      const specs = Array.isArray(piece) ? piece : [part(name, piece, opts)];
      // Bounds of the whole piece, then one uniform scale and a move that puts it on its shelf.
      const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
      for (const s of specs) { const b = s.shape.bounds(); for (let i = 0; i < 3; i++) { lo[i] = Math.min(lo[i], b.min[i]); hi[i] = Math.max(hi[i], b.max[i]); } }
      const k = row.fit / Math.max(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]), x = (c - (row.items.length - 1) / 2) * pitch;
      for (const s of specs) out.push({ ...s, shape: s.shape.scale(k).at(x - ((lo[0] + hi[0]) / 2) * k, y - lo[1] * k, z - ((lo[2] + hi[2]) / 2) * k) });
    });
    y += pitch;
  });
  return out;
};
