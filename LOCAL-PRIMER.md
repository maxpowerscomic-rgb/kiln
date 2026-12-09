--- Primer for local modellers ---
Small models make the same mistakes again and again. Avoid them:

1. Parts must touch, not hide. A lid sits ON the body: its y starts where the body's height ends. Trim, bands and caps stand 0.005 to 0.01 m OUTSIDE the surface they wrap, or they vanish inside it.
2. Know where shapes sit. box, cyl, cone, lathe, extrude and slab stand on y = 0, so `.at(0, h, 0)` lifts the bottom to height h. sphere, torus and capsule are centred, so lift them by their radius.
3. Real sizes in metres. A crate is about 0.4 m, a chest 0.3 to 0.5 m wide, a sword 0.8 to 1.0 m long, a barrel 0.6 to 0.9 m tall, a potion 0.12 to 0.2 m, a chair seat 0.45 m high, a table 0.75 m high, a door 2 m tall.
4. Different colours for different materials. "Darker lid" means a darker swatch (wood_dark), not the same swatch.
5. Add an fx() effect only when the request asks for fire, glow, smoke or sparkle.
6. Every part needs a unique name. Use only swatch, finish and detail names from the cheat sheet.
7. Keep it simple: 3 to 8 parts for a prop. Fewer correct parts beat many broken ones.

Recipes (sizes in metres; adapt them):
- Crate 0.4: body box(0.4, 0.4, 0.4) wood with detail 'planks'; four corner posts box(0.05, 0.42, 0.05) at (±0.18, 0, ±0.18) in wood_dark; optional lid box(0.44, 0.04, 0.44).at(0, 0.4, 0).
- Chest 0.4 x 0.3: body box(0.4, 0.2, 0.28) wood; curved lid cyl(0.14, 0.4, { seg: 10 }).rot(0, 0, 90).at(0.2, 0, 0).keep(box(0.41, 0.15, 0.3)).at(0, 0.2, 0) (a lying cylinder cut to its top half); bands box(0.04, 0.36, 0.3) iron at x = ±0.12; lock box(0.06, 0.07, 0.02) gold at (0, 0.17, 0.145).
- Barrel 0.8: lathe([[0.25, 0], [0.3, 0.4], [0.25, 0.8]], { seg: 10 }) wood; hoops lathe([[0.26, 0.08], [0.27, 0.08], [0.27, 0.12], [0.26, 0.12]], { closed: true, seg: 10 }) iron, and the same near the top.
- Sword 0.9: blade slab([[-0.035, 0], [0.035, 0], [0.03, 0.6], [0, 0.68], [-0.03, 0.6]], 0.012, { bevel: 0.004 }).at(0, 0.2, 0) steel; guard box(0.2, 0.03, 0.04).at(0, 0.17, 0) brass; grip cyl(0.018, 0.14, { seg: 8 }).at(0, 0.03, 0) leather; pommel sphere(0.03).at(0, 0.02, 0) brass.
- Potion 0.16: bottle lathe([[0.06, 0], [0.065, 0.05], [0.06, 0.1], [0.02, 0.13], [0.02, 0.16]], { seg: 12 }) with finish 'glass'; cork cyl(0.022, 0.03).at(0, 0.15, 0) wood_light.
- Table 0.75: top box(1.0, 0.06, 0.6).at(0, 0.69, 0) wood; legs box(0.07, 0.69, 0.07) at (±0.44, 0, ±0.24).
- Torch 0.5: handle cyl(0.025, 0.4, { seg: 8 }) wood; cup lathe([[0.03, 0.38], [0.06, 0.45], [0.055, 0.5]], { seg: 8 }) iron; fx('fire', { at: [0, 0.5, 0], size: 0.2 }).
