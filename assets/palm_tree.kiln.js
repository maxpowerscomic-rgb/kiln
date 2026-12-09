/*
SUCCESS CHECKLIST
1. Reads as a palm at a glance: one tall slender curved bare trunk, a radiating crown of long arching fronds from one point.
2. Trunk leans/curves gently and shows chunky stacked ring segments (exaggerated leaf-scar rings).
3. Fronds arch up then droop, with toothed edges suggesting pinnate leaflets; 9 fronds spread evenly in top view.
4. Dead-frond skirt (brown, hanging down) and coconut cluster under the crown.
5. Every part grad 'flat', 4-5 colours: brown trunk, green fronds, dark green crown, tan dead fronds, dark brown nuts.
6. Nothing floats: fronds and skirt start inside the crown, crown sits on trunk top, flare blends into trunk at ground.
7. Under budget 3500, no ERROR lines.

PARTS PLAN (stylized: real 15 m scaled to ~7.7 m, trunk and fronds exaggerated)
- root_flare: lathe, r 0.55 at ground to 0.29 at 0.5 m.
- trunk: sweep along curve leaning +X 1.1 m over 7 m height; radius 0.3 base -> 0.2 top (real 0.22/0.11, thickened), 12 sawtooth ring segments.
- crown: squashed sphere r 0.42 at trunk top.
- fronds x9: sweep, length 3.6 m (ratio 0.47 of height vs real 0.29, exaggerated), width 0.76 m max, short petiole, toothed edges.
- skirt x6: shorter tan dead fronds hanging steeply down around the trunk top, length 1.7 m.
- coconuts x4: spheres r 0.17 under the crown.
*/
export const meta = { name: 'palm_tree', budget: 3600, origin: 'base', style: 'toon' };

const H = 7.0, LEAN = 1.1;
const trunkPt = (t) => [LEAN * Math.pow(t, 1.8), 0.03 + (H - 0.03) * t, 0];
const TOP = trunkPt(1);

export default ({ sweep, lathe, sphere, part }) => {
  const out = [];
  const flat = { grad: 'flat' };

  out.push(part('root_flare', lathe([[0.55, 0], [0.42, 0.1], [0.32, 0.3], [0.29, 0.5], [0, 0.5]], { seg: 16 }),
    { swatch: 'bark', ...flat, smooth: 60 }));

  const N = 37;
  const tpath = Array.from({ length: N }, (_, i) => trunkPt(i / (N - 1)));
  out.push(part('trunk', sweep(tpath, {
    profile: 0.3, sides: 12,
    scale: (t) => {
      const i = Math.round(t * (N - 1));
      const taper = 1 - 0.33 * t;
      return taper * (0.86 + 0.16 * ((i % 3) / 2));
    },
  }), { swatch: 'bark', ...flat, smooth: 60 }));

  out.push(part('crown', sphere(0.42, { seg: 16 }).scale(1, 0.8, 1).at(TOP[0], TOP[1] + 0.05, TOP[2]),
    { swatch: 'forest', ...flat, smooth: 60 }));

  // one frond: arching sweep in world space, flat V-section, toothed edge via alternating width
  const frond = (a, L, y0, lift, droop, M, toothed) => {
    const ca = Math.cos(a * Math.PI / 180), sa = Math.sin(a * Math.PI / 180);
    const path = Array.from({ length: M }, (_, i) => {
      const s = i / (M - 1);
      const r = 0.15 + L * s;
      const y = L * (lift * s - droop * s * s);
      return [TOP[0] + ca * r, TOP[1] + y0 + y, TOP[2] + sa * r];
    });
    return sweep(path, {
      profile: [[-0.08, -0.38], [0, 0], [-0.08, 0.38], [-0.04, 0]],
      scale: (t) => {
        const i = Math.round(t * (M - 1));
        if (t < 0.12) return [1, 0.15];
        const body = Math.pow(Math.sin(Math.PI * Math.min(1, (t - 0.12) / 0.88 * 0.95 + 0.05)), 0.6);
        const tooth = toothed && i % 2 === 0 ? 0.72 : 1;
        return [1, body * tooth];
      },
    });
  };

  for (let k = 0; k < 9; k++) {
    const a = k * 40 + (k % 2) * 8;
    const lift = k % 3 === 0 ? 0.55 : k % 3 === 1 ? 0.4 : 0.3;
    out.push(part(`frond_${k}`, frond(a, 3.6, 0.1, lift, lift + 0.35, 21, true),
      { swatch: 'leaf', ...flat, smooth: 50 }));
  }

  // dead frond skirt hanging under the live crown
  for (let k = 0; k < 6; k++) {
    out.push(part(`dead_frond_${k}`, frond(k * 60 + 20, 1.7, -0.1, -0.2, 0.75, 11, false).scale(1, 1, 1),
      { swatch: 'wood_light', ...flat, smooth: 50 }));
  }

  // coconut cluster
  const nuts = [50, 110, 230, 290].map((a) => [0.42 * Math.cos(a * Math.PI / 180), 0.42 * Math.sin(a * Math.PI / 180)]);
  nuts.forEach(([dx, dz], k) => {
    out.push(part(`coconut_${k}`, sphere(0.21, { seg: 12 }).scale(1, 1.1, 1)
      .at(TOP[0] + dx, TOP[1] - 0.28 - (k % 2) * 0.08, TOP[2] + dz),
      { swatch: 'wood_dark', ...flat, smooth: 60 }));
  });
  return out;
};
