// Weeping willow, building class, 12 m tall, ~12 m spread, trunk 0.9 m.
// Parts:
//  trunk          one blob: leaning trunk pill (r 0.5 -> 0.42), 4 shallow root pills (flare ~1.7 m),
//                 4 scaffold limbs forking at 2.4 m and arching to elbows at ~7.8 m buried in the crown. bark.
//  crown          one blob of 7 eggs: flattish dome, top at 12 m, edge ~5.6 m out. leaf (option).
//  curtains       12-18 tapered 6-sided sweeps hanging from the crown edge, bowing out to ~5.9 m at
//                 ~0.48 of height then pulled in at the hem. leaf_dark, rides crown.
//  inner_curtains 5 shorter sweeps near the trunk. moss.
// Matte, no finishes, no effects. Budget 3000 triangles.
export const meta = { name: 'willow_tree', budget: 3000, origin: 'base', scaleClass: 'building' };

export const options = {
  curtain_length: { label: 'Curtain length', on: ['curtains', 'inner_curtains'], min: 4, max: 8, step: 0.5, default: 7.5 },
  foliage: { label: 'Foliage', on: ['crown', 'curtains', 'inner_curtains'], choices: ['leaf', 'moss', 'yellow'], default: 'leaf' },
  lean: { label: 'Trunk lean', on: 'trunk', min: 0, max: 12, step: 1, default: 5 },
  density: { label: 'Curtain density', on: 'curtains', choices: ['sparse', 'full', 'heavy'], default: 'full' },
};

export const states = {
  summer: {},
  autumn: { options: { foliage: 'yellow' } },
  bare: { hide: ['crown', 'curtains', 'inner_curtains'] },
};

// deterministic pseudo-random 0..1
const rnd = (i, k = 0) => {
  const s = Math.sin(i * 127.1 + k * 311.7) * 43758.5453;
  return s - Math.floor(s);
};
const D = Math.PI / 180;

export default ({ box, blob, sweep, part, anchor }, o) => {
  const L = Number(o.curtain_length) || 7.5;
  const lean = Math.tan((Number(o.lean) || 0) * D);

  // ---- trunk, roots and limbs: one blob
  const forkY = 2.4;
  const fx0 = lean * forkY; // fork shifts with the lean (+X)
  const items = [
    { pill: [[0, 0, 0], [fx0, forkY + 0.3, 0], 0.55, 0.45] },
  ];
  [15, 105, 195, 285].forEach((a, i) => {
    const c = Math.cos(a * D), s = Math.sin(a * D);
    const len = 1.7 + 0.2 * rnd(i, 1);
    items.push({ pill: [[c * 0.25, 0.7, s * 0.25], [c * len, 0.05, s * len], 0.42, 0.2], smooth: 0.15 });
  });
  [30, 125, 210, 300].forEach((a, i) => {
    const c = Math.cos(a * D), s = Math.sin(a * D);
    const ey = 7.6 + 0.5 * rnd(i, 2);
    const er = 3.2 + 0.4 * rnd(i, 3);
    const mid = [fx0 * 0.6 + c * 1.5, 5.0 + 0.3 * rnd(i, 4), s * 1.5];
    items.push({ pill: [[fx0 + c * 0.15, forkY, s * 0.15], mid, 0.45, 0.38] });
    items.push({ pill: [mid, [c * er, ey, s * er], 0.38, 0.3] });
    items.push({ pill: [[c * er, ey, s * er], [c * (er + 0.9), ey + 0.2, s * (er + 0.9)], 0.3, 0.22] });
  });
  const trunk = blob(items, { smooth: 0.3, tris: 340 }).cut(box(20, 2, 20).at(0, -2, 0));

  // ---- crown: flattish dome of eggs
  const crownItems = [{ egg: [0.3, 10.3, -0.2, 3.0, 1.7, 3.0] }];
  for (let i = 0; i < 6; i++) {
    const a = (i * 60 + 10 + 18 * (rnd(i, 11) - 0.5)) * D;
    const rr = 2.3 + 0.6 * rnd(i, 12);
    crownItems.push({ egg: [Math.cos(a) * rr, 9.0 + 1.1 * rnd(i, 5), Math.sin(a) * rr,
      2.0 + 0.6 * rnd(i, 13), 1.5 + 0.5 * rnd(i, 14), 2.0 + 0.6 * rnd(i, 15)] });
  }
  // ragged lower edge: small lobes hanging under the rim
  for (let i = 0; i < 7; i++) {
    const a = (i * 51 + 35) * D;
    const rr = 3.6 + 0.5 * rnd(i, 16);
    crownItems.push({ egg: [Math.cos(a) * rr, 8.2 + 0.6 * rnd(i, 17), Math.sin(a) * rr, 1.1, 1.0 + 0.4 * rnd(i, 18), 1.1] });
  }
  // lumpy overhanging edge, wider and lower, hiding the strand tops
  for (let i = 0; i < 6; i++) {
    const a = (i * 60 + 5 + 20 * (rnd(i, 25) - 0.5)) * D;
    const rr = 4.1 + 0.5 * rnd(i, 26);
    crownItems.push({ egg: [Math.cos(a) * rr, 9.0 + 0.5 * rnd(i, 27), Math.sin(a) * rr,
      1.6 + 0.4 * rnd(i, 28), 1.1 + 0.4 * rnd(i, 29), 1.6 + 0.4 * rnd(i, 30)], smooth: 0.3 });
  }
  const crown = blob(crownItems, { smooth: 0.6, tris: 560 });

  // ---- curtains: tapered strands from the crown edge
  const n = { sparse: 12, full: 16, heavy: 18 }[o.density];
  const strand = (a, r0, top, len, rad, bow, peakT, hemIn, steps = 6) => {
    const pts = [];
    for (let k = 0; k <= steps; k++) {
      const t = k / steps;
      const r = t < peakT
        ? r0 + bow * Math.sin((Math.PI / 2) * (t / peakT))
        : r0 + bow - hemIn * ((t - peakT) / (1 - peakT)) ** 2;
      const aa = a + 0.06 * Math.sin(t * 3 + a * 5);
      pts.push([Math.cos(aa) * r, top - len * t, Math.sin(aa) * r]);
    }
    return sweep(pts, {
      profile: rad, sides: 6,
      scale: (t) => {
        const k = t < 0.1 ? 0.3 + 0.7 * (t / 0.1)
          : t < 0.35 ? 1 : Math.max(0.03, Math.pow(Math.max(0, 1 - (t - 0.35) / 0.65), 0.55));
        return [1.6 * k, 0.6 * k];
      },
    });
  };

  let curtains = null;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * 2 * Math.PI + (rnd(i, 6) - 0.5) * 0.25;
    const len = (L + 2) * (0.8 + 0.15 * rnd(i, 7));
    const s = strand(a, 3.3, 9.9 + 0.4 * rnd(i, 8), len + 0.3, 0.3 + 0.06 * rnd(i, 19), 2.7, 0.42, 1.5);
    curtains = curtains ? curtains.add(s) : s;
  }
  // second, inner ring on the dome, offset between the outer strands
  const n2 = { sparse: 2, full: 2, heavy: 2 }[o.density];
  for (let i = 0; i < n2; i++) {
    const a = ((i + 0.5) / n2) * 2 * Math.PI + (rnd(i, 20) - 0.5) * 0.3;
    const len = (L + 2.2) * (0.8 + 0.2 * rnd(i, 21));
    const s = strand(a, 2.6, 10.6 + 0.3 * rnd(i, 22), len, 0.3 + 0.06 * rnd(i, 23), 3.3, 0.45, 1.3, 5);
    curtains = curtains.add(s);
  }

  let inner = null;
  for (let i = 0; i < 4; i++) {
    const a = ((i / 4) * 360 + 70) * D;
    const len = L * (0.5 + 0.12 * rnd(i, 10));
    const s = strand(a, 2.3, 7.6, len, 0.42, 0.8, 0.5, 0.4, 4);
    inner = inner ? inner.add(s) : s;
  }

  const look = {
    leaf: ['leaf', 'leaf_dark', 'forest'],
    moss: ['moss', 'forest', 'leaf_dark'],
    yellow: ['yellow', 'hay', 'orange'],
  }[o.foliage];

  return [
    part('trunk', trunk, { swatch: 'bark', grad: [0, 0.8], smooth: 60 }),
    part('crown', crown, { swatch: look[0], grad: [0.1, 1], smooth: 60 }),
    part('curtains', curtains, { swatch: look[1], grad: 'asset', smooth: 60, rides: 'crown' }),
    part('inner_curtains', inner, { swatch: look[2], grad: [0, 0.8], smooth: 60, rides: 'crown' }),
    anchor('trunk_base', [0, 0, 0]),
    anchor('canopy_top', [0, 12, 0]),
  ];
};
