/**
 * Kiln parts library: reusable parametric pieces that KayKit-style fantasy props keep needing.
 * build.js wires this in as `k.parts`, so an asset writes:
 *
 *   export default ({ lathe, part, parts: p }) => [
 *     part('body', lathe([...], { seg: 8 }), p.look('wood')),
 *     part('hoop', p.hoopBand({ r: 0.096, h: 0.03 }).at(0, 0.15, 0), p.look('iron')),
 *     ...p.candle({ name: 'candle', at: [0.2, 0, 0] }),   // pieces that carry their own colours return part specs
 *   ];
 *
 * Conventions (same as src/dsl.js): metres, +Y up, degrees, front faces +Z.
 *   - A piece returns a Shape unless its doc says "Returns part specs" (an array made with k.part,
 *     every name starting with the `name` option). Spread those into the asset's part list.
 *   - Most pieces stand on y = 0 centred on X/Z like box/cyl/lathe. The ones that are centred on the
 *     origin (gem, wrap, handle, chainLink) or hang below it (pommel) say so in their doc comment.
 *   - Round pieces take `seg` (sides) and put a corner at +X exactly like cyl/lathe, so a piece and a
 *     body built with the same `seg` line up facet for facet.
 *   - Triangle counts in the comments are for the defaults.
 *
 * Index: look · gem · crystalCluster · hoopBand · stud · rivetRing · plank · plankRow · wrap · handle ·
 *        pommel · crossguard · blade · shieldBoss · chainLink · chain · ropeCoil · bottle · candle ·
 *        humanoid (a rig-ready body kit: src/humanoid.js, docs/characters.md)
 */
import { makeHumanoid } from './humanoid.js';

export function makeParts(k) {
  const { lathe, slab, sweep, hull, union, box, cyl, part, Shape, trace } = k;

  // ---- plumbing ----------------------------------------------------------------------------
  /** Deterministic random numbers in 0..1 from an integer seed (same seed, same asset). */
  const rng = (seed) => { let a = (seed | 0) + 0x6d2b79f5; return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };
  const lineOf = () => {
    if (!trace.file) return null;
    for (const l of new Error().stack.split('\n')) { if (!l.includes(trace.file)) continue; const m = l.match(/:(\d+):\d+\)?\s*$/); if (m) return +m[1]; }
    return null;
  };
  /** Wrap a piece so the build replay shows it as one step instead of every constructor inside it. */
  const piece = (name, fn) => (opts = {}) => {
    if (!trace || !trace.on) return fn(opts);
    trace.depth++;
    let r; try { r = fn(opts); } finally { trace.depth--; }
    if (trace.depth === 0 && r instanceof Shape) trace.steps.push({ op: 'parts.' + name, shape: r, inputs: [], line: lineOf() });
    return r;
  };
  const need = (v, list, what) => { if (!list.includes(v)) throw new Error(`parts: unknown ${what} "${v}". Known: ${list.join(', ')}`); };

  // ---- colour presets ----------------------------------------------------------------------
  /**
   * look(kind, overrides) -> options object for k.part. The house colour recipes from the match
   * tests, so nobody re-derives gradient ranges per asset: part('hoop', shape, look('iron')).
   *   kind      : 'wood' | 'woodLight' | 'woodDark' | 'board' | 'iron' | 'steel' | 'gold' | 'leather' |
   *               'cloth' | 'gem' | 'crystal' | 'rope' | 'wax' | 'stone' | 'bone'
   *   overrides : any k.part option; wins over the preset (e.g. { swatch: 'gem_sapphire' })
   * Crease angles follow KayKit, which smooths edges up to 45 degrees: turned and round parts get
   * smooth: 46 (the facets of an 8-sided body blend, rims stay hard); flat bevelled parts ('board',
   * 'steel', 'stone') get smooth: 30 so their 45 degree chamfers stay crisp. Pass { smooth: 30 } when
   * you put a round-part look on a slab piece (crossguard, plank).
   * Metals use only the light third of their swatch (grad [0, 0.3..0.45]) and rely on hard
   * down-facing faces for the dark line; woods run most of the swatch; gems switch `under` off.
   */
  const LOOKS = {
    wood:      { swatch: 'wood_red',   grad: [0, 0.8],     smooth: 46 },
    woodLight: { swatch: 'wood_light', grad: [0, 0.7],     smooth: 46 },
    woodDark:  { swatch: 'wood_dark',  grad: [0, 0.8],     smooth: 46 },
    board:     { swatch: 'wood_red',   grad: [0, 0.8],     smooth: 30 },
    iron:      { swatch: 'iron',       grad: [0, 0.3],     smooth: 46 },
    steel:     { swatch: 'steel',      grad: [0, 0.7],     smooth: 30 },
    gold:      { swatch: 'gold',       grad: [0, 0.7],     smooth: 46 },
    leather:   { swatch: 'leather',    grad: [0.1, 0.85],  smooth: 46 },
    cloth:     { swatch: 'teal',       grad: [0.35, 0.95], smooth: 46 },
    gem:       { swatch: 'gem_ruby',   smooth: 15, under: 0 },
    crystal:   { swatch: 'gem_amethyst', grad: [0, 0.75],  smooth: 15, under: 0.3 },
    rope:      { swatch: 'rope',       grad: [0, 0.9],     smooth: 65 },
    wax:       { swatch: 'cream',      grad: [0, 0.8],     smooth: 46 },
    stone:     { swatch: 'stone',      grad: [0, 0.9],     smooth: 30 },
    bone:      { swatch: 'bone',       grad: [0, 0.9],     smooth: 46 },
  };
  function look(kind = 'wood', overrides = {}) {
    need(kind, Object.keys(LOOKS), 'look');
    return { ...LOOKS[kind], ...overrides };
  }

  // ---- gems and crystals -------------------------------------------------------------------
  /**
   * gem({ r, cut, sides, h, table }) -> Shape. A faceted gemstone.
   *   r     : girdle radius, metres (default 0.1). 'emerald' is 2r wide (X) and 1.4r deep (Z).
   *   cut   : 'brilliant' (default; round, flat table on top, point below)
   *           'octahedron' (double pyramid, the classic low-poly crystal / staff tip)
   *           'emerald'  (rectangular step cut with clipped corners)
   *           'cabochon' (smooth dome on a flat back, for setting into a surface)
   *           'lens'     (the KayKit staff orb: a fat disc with a raised ring on each face)
   *   sides : facets around the axis (defaults: brilliant 8, octahedron 4, cabochon 8, lens 12)
   *   h     : total height along Y, metres (defaults: brilliant 1.3r, octahedron 2.4r, emerald 1.1r,
   *           cabochon 0.7r, lens 1.15r)
   *   table : top flat as a fraction of r for brilliant/emerald (default 0.55)
   * Origin: centre of the girdle (widest ring), table/axis along +Y. Exception: 'cabochon' sits with
   * its flat back on y = 0. 'lens' faces +-Y; .rot(90, 0, 0) to face it forward.
   * Colour: look('gem') (hard facets, no dark underside); use smooth: 70 for cabochon and lens.
   * Triangles: brilliant 32, octahedron 8, emerald 44, cabochon 48, lens 288.
   */
  function gem({ r = 0.1, cut = 'brilliant', sides, h, table = 0.55 } = {}) {
    need(cut, ['brilliant', 'octahedron', 'emerald', 'cabochon', 'lens'], 'gem cut');
    if (cut === 'brilliant') { const H = h ?? r * 1.3; return lathe([[0, -H * 0.68], [r, 0], [r * table, H * 0.32]], { seg: sides ?? 8 }); }
    if (cut === 'octahedron') { const H = h ?? r * 2.4; return lathe([[0, -H / 2], [r, 0], [0, H / 2]], { seg: sides ?? 4 }); }
    if (cut === 'cabochon') { const H = h ?? r * 0.7; return lathe([[r, 0], [r * 0.9, H * 0.45], [r * 0.55, H * 0.88], [0, H]], { seg: sides ?? 8 }); }
    if (cut === 'emerald') {
      const H = h ?? r * 1.1, x = r, z = r * 0.7, c = r * 0.28;
      const o = [[-x + c, -z], [x - c, -z], [x, -z + c], [x, z - c], [x - c, z], [-x + c, z], [-x, z - c], [-x, -z + c]];
      const ring = (k, y) => o.map(([px, pz]) => [px * k, y, pz * k]);          // convex, so one hull gives clean facets
      return hull(...ring(table, H * 0.3), ...ring(1, 0), ...ring(0.3, -H * 0.7));
    }
    // lens: profile copied from the staff match test, [radius, half-depth] as fractions of r
    const s = (h ?? r * 1.15) / (1.148 * r);
    const face = [[0.332, 0.423], [0.377, 0.574], [0.49, 0.574], [0.517, 0.521], [0.774, 0.468], [1, 0.302]].map(([a, b]) => [a * r, b * r * s]);
    return lathe([[0, -face[0][1]], ...face.map(([a, b]) => [a, -b]), ...face.slice().reverse(), [0, face[0][1]]], { seg: sides ?? 12 });
  }

  /**
   * crystalCluster({ r, h, n, sides, seed, lean }) -> Shape. One tall shard ringed by shorter ones
   * that lean outward, fused into a single solid with a flat base.
   *   r     : radius of the footprint, metres (default 0.12)
   *   h     : height of the tallest shard, metres (default 0.3)
   *   n     : number of shards including the tall one (default 5)
   *   sides : sides per shard (default 6; 4 or 5 for a chunkier look)
   *   seed  : integer; changes heights, widths and leans (default 1)
   *   lean  : outward tilt of the outer shards in degrees (default 24)
   * Origin: stands on y = 0, tall shard near the centre.
   * Colour: look('crystal'); add finish: 'glow' for magic crystals.
   * Triangles: about 27 per shard (134 at the defaults).
   */
  function crystalCluster({ r = 0.12, h = 0.3, n = 5, sides = 6, seed = 1, lean = 24 } = {}) {
    const R = rng(seed);
    const shard = (rs, hs) => lathe([[rs * 0.8, -hs * 0.4], [rs, hs * 0.7], [0, hs]], { seg: sides });
    const out = [shard(r * 0.42, h).rot(0, R() * 60, 0).rot(0, 0, -4).rot(0, R() * 360, 0)];
    const a0 = R() * 360;
    for (let i = 1; i < n; i++) {
      const a = a0 + ((i - 1) / Math.max(1, n - 1)) * 360 + (R() - 0.5) * 30, ar = (a * Math.PI) / 180;
      const hs = h * (0.38 + 0.34 * R()), rs = r * (0.24 + 0.1 * R()), d = r * (0.48 + 0.14 * R());
      out.push(shard(rs, hs).rot(0, R() * 60, 0).rot(0, 0, -(lean * (0.7 + 0.6 * R()))).rot(0, a, 0).at(Math.cos(ar) * d, 0, -Math.sin(ar) * d));
    }
    return union(out).keep(box(r * 6, h * 3, r * 6));
  }

  // ---- metal fittings ----------------------------------------------------------------------
  /**
   * hoopBand({ r, h, thick, seg, r2, bevel, inset }) -> Shape. The barrel's iron hoop: a flat outer
   * face, a wide lit bevel on top and a short hard chamfer underneath that renders as the dark line.
   *   r     : radius of the body it wraps at the hoop's bottom edge, metres (default 0.1)
   *   h     : height of the band, metres (default 0.03; KayKit barrel: 14% of the barrel's height)
   *   thick : how far it stands proud of the body, metres (default 0.005; about 5% of r)
   *   seg   : sides; match the body (default 8)
   *   r2    : body radius at the hoop's top edge, for tapered bodies (default r)
   *   bevel : top bevel height as a fraction of h (default 0.37)
   *   inset : how far the band sinks into the body so there is no gap, metres (default 0.006)
   * Origin: bottom edge on y = 0, centred on the Y axis. Move it up with .at(0, y, 0).
   * Colour: look('iron').   Triangles: 96 at seg 8.
   */
  function hoopBand({ r = 0.1, h = 0.03, thick = 0.005, seg = 8, r2 = r, bevel = 0.37, inset = 0.006 } = {}) {
    const top = h * Math.min(0.8, Math.max(0, bevel)), under = Math.min(h * 0.17, thick);
    const rr = (y) => r + (r2 - r) * (y / h);
    return lathe([
      [rr(0) - inset, 0], [rr(0) + thick * 0.3, 0], [rr(under) + thick, under],
      [rr(h - top) + thick, h - top], [rr(h) - thick * 0.2, h], [rr(h) - inset, h],
    ], { seg, closed: true });
  }

  /**
   * stud({ r, h, seg, style, shank }) -> Shape. A single rivet, stud or nail head.
   *   r     : head radius, metres (default 0.012)
   *   h     : head height, metres (default 0.6r; 'pyramid' 0.9r)
   *   seg   : sides (default 6; use 4 for tiny rivets)
   *   style : 'dome' (default; flat-topped button with a bevel), 'low' (plain bevelled disc, the
   *           cheapest), 'round' (two-step dome), 'pyramid' (pointed, a spike stud),
   *           'nail' (dome head plus a pointed shank below)
   *   shank : nail shank length, metres (default 4r; 'nail' only)
   * Origin: underside of the head on y = 0, head pointing +Y ('nail': the shank runs down into -Y).
   * Triangles at seg 6: dome 36, low 24, round 36, pyramid 12, nail 60. Bury the base in the parent and
   * `.add()` it so the hidden bottom faces disappear.
   */
  function stud({ r = 0.012, h, seg = 6, style = 'dome', shank } = {}) {
    need(style, ['dome', 'low', 'round', 'pyramid', 'nail'], 'stud style');
    const H = h ?? r * (style === 'pyramid' ? 0.9 : 0.6);
    if (style === 'pyramid') return lathe([[r, 0], [0, H]], { seg });
    if (style === 'low') return lathe([[r, 0], [r * 0.6, H]], { seg });
    if (style === 'round') return lathe([[r, 0], [r * 0.82, H * 0.55], [r * 0.42, H * 0.92], [0, H]], { seg });
    if (style === 'nail') { const L = shank ?? r * 4, rs = r * 0.32; return lathe([[0, -L], [rs, -L + rs * 2.5], [rs, 0], [r, 0], [r, H * 0.4], [r * 0.55, H]], { seg }); }
    return lathe([[r, 0], [r, H * 0.4], [r * 0.55, H]], { seg });
  }

  /**
   * rivetRing({ r, n, size, h, seg, style, face, start, sink }) -> Shape. n studs spaced evenly
   * around the Y axis, for hoops, shield rims, chest lids and helmet bands.
   *   r     : radius of the surface the rivets sit on, metres (default 0.1). On a faceted body the
   *           facet centres are at bodyRadius * cos(180 / seg), the corners at bodyRadius.
   *   n     : how many (default 8)
   *   size  : rivet head radius, metres (default 0.01; about 10% of r reads well)
   *   h     : head height, metres (default 0.6 * size)
   *   seg   : sides per rivet (default 4: a square head, 16 triangles each)
   *   style : any stud style except 'nail' (default 'low')
   *   face  : 'out' (default; heads point away from the axis, for a hoop or barrel wall) or
   *           'up' (heads point +Y, for a lid or a shield face lying flat)
   *   start : angle of the first rivet in degrees, 0 = +X (default 0). Use 180 / n to sit between corners.
   *   sink  : how far each base is buried in the surface, metres (default 0.25 * h)
   * Origin: ring centre. 'out': rivets lie in the y = 0 plane. 'up': bases on y = 0.
   * Triangles: n * 16 at the defaults (n * 12 once fused onto a parent with .add()).
   */
  function rivetRing({ r = 0.1, n = 8, size = 0.01, h, seg = 4, style = 'low', face = 'out', start = 0, sink } = {}) {
    need(face, ['out', 'up'], 'rivetRing face');
    const H = h ?? size * 0.6, s = sink ?? H * 0.25;
    const one = stud({ r: size, h: H + s, seg, style: style === 'nail' ? 'dome' : style }).rot(0, 180 / seg, 0);
    return (face === 'up' ? one.at(r, -s, 0) : one.rot(0, 0, -90).at(r - s, 0, 0)).radial(n, start);
  }

  /**
   * shieldBoss({ r, h, seg, style, flange }) -> Shape. The metal centre of a round shield, a
   * chest-lid medallion or a big door stud: a flat flange with a dome (or spike) rising from it.
   *   r      : flange radius, metres (default 0.12; KayKit shield: boss is about 40% of shield radius)
   *   h      : total height, metres (default 0.55r; spike 1.1r)
   *   seg    : sides (default 8)
   *   style  : 'dome' (default) or 'spike'
   *   flange : width of the flat rim as a fraction of r (default 0.25)
   * Origin: back of the flange on y = 0, dome pointing +Y. .rot(90, 0, 0) to face it forward (+Z).
   * Colour: look('iron') or look('steel', { smooth: 46 }).
   * Triangles: dome 96, spike 80 at seg 8.
   */
  function shieldBoss({ r = 0.12, h, seg = 8, style = 'dome', flange = 0.25 } = {}) {
    need(style, ['dome', 'spike'], 'shieldBoss style');
    const H = h ?? r * (style === 'spike' ? 1.1 : 0.55), ft = Math.min(H * 0.2, r * 0.12), rd = r * (1 - flange), d = H - ft;
    const rim = [[r, 0], [r, ft * 0.55], [r * 0.95, ft], [rd, ft]];
    return lathe(style === 'spike'
      ? [...rim, [rd * 0.6, ft + d * 0.42], [0, H]]
      : [...rim, [rd * 0.88, ft + d * 0.5], [rd * 0.52, ft + d * 0.9], [0, H]], { seg });
  }

  /**
   * chainLink({ len, w, thick, seg }) -> Shape. One chain link: a stretched ring of square bar
   * with flat sides and flat ends.
   *   len   : outer length of the link along Y, metres (default 0.08)
   *   w     : outer width along X, metres (default 0.62 * len)
   *   thick : bar thickness, metres (default 0.2 * w)
   *   seg   : segments around the loop (default 8; keep it a multiple of 4 so the ends are flat)
   * Origin: centre of the link; the loop lies in the XY plane (you look through it along Z).
   * Triangles: 64 at seg 8.
   */
  function chainLink({ len = 0.08, w, thick, seg = 8 } = {}) {
    const W = w ?? len * 0.62, t = thick ?? W * 0.2, c = Math.cos(Math.PI / seg);
    return lathe([[(W / 2 - t) / c, -t / 2], [W / 2 / c, -t / 2], [W / 2 / c, t / 2], [(W / 2 - t) / c, t / 2]], { seg, closed: true })
      .rot(0, 180 / seg, 0).scale(1, 1, len / W).rot(90, 0, 0);
  }

  /**
   * chain({ n, len, w, thick, seg }) -> Shape. n interlocked links in a straight taut run, every
   * other link turned 90 degrees.
   *   n     : number of links (default 5)
   *   len, w, thick, seg : one link, as chainLink (defaults 0.08, 0.62 len, 0.2 w, 8)
   * Origin: bottom of the first link on y = 0, the chain runs up +Y. Total length is
   * about len + (n - 1) * (len - 2 * thick * len / w - 0.1 * thick). To hang it from a point, .rot(180, 0, 0).
   * Colour: look('iron').   Triangles: 64 per link.
   */
  function chain({ n = 5, len = 0.08, w, thick, seg = 8 } = {}) {
    const W = w ?? len * 0.62, t = thick ?? W * 0.2, pitch = len - 2 * t * (len / W) - t * 0.1;   // a hair of slack so links never share a face
    const one = chainLink({ len, w: W, thick: t, seg });
    return union(Array.from({ length: n }, (_, i) => (i % 2 ? one.rot(0, 90, 0) : one).at(0, len / 2 + i * pitch, 0)));
  }

  // ---- wood ----------------------------------------------------------------------------------
  const plankOutline = (w, h, top, chip) => {
    const x = w / 2, c = Math.min(w * 0.28, h * 0.4);
    const right = chip > 0 ? [[x, h * 0.52], [x - chip, h * 0.52 + chip * 0.7], [x, h * 0.52 + chip * 2]] : [];
    const cap = { flat: [[x, h], [-x, h]], point: [[x, h - x], [0, h], [-x, h - x]], angle: [[x, h], [-x, h - w * 0.4]], round: [[x, h - c], [x - c, h], [-x + c, h], [-x, h - c]] }[top];
    return [[-x, 0], [x, 0], ...right, ...cap];
  };
  /**
   * plank({ w, h, t, top, bevel, chip }) -> Shape. A chunky board with chamfered edges.
   *   w     : width along X, metres (default 0.1)
   *   h     : length along Y, metres (default 0.5)
   *   t     : thickness along Z, metres (default 0.03; KayKit boards are 20-30% as thick as wide)
   *   top   : end shape: 'flat' (default), 'point' (fence picket), 'angle' (sawn slant), 'round' (clipped corners)
   *   bevel : edge chamfer, metres (default the smaller of 0.3t and 0.1w)
   *   chip  : depth of a notch bitten out of the right edge, metres (default 0 = none)
   * Origin: stands on y = 0, centred on X/Z, broad face toward +Z. Rotate it for beams and shelves.
   * Colour: look('board').   Triangles: flat 28, point 36, round 44; a chip adds 24.
   */
  function plank({ w = 0.1, h = 0.5, t = 0.03, top = 'flat', bevel, chip = 0 } = {}) {
    need(top, ['flat', 'point', 'angle', 'round'], 'plank top');
    return slab(plankOutline(w, h, top, chip), t, { bevel: bevel ?? Math.min(t * 0.3, w * 0.1) });
  }

  /**
   * plankRow({ n, w, h, t, gap, jitter, seed, top, bevel }) -> Shape. n planks side by side: crate
   * sides, doors, fences, table tops, floors. The chamfered edges meet in V grooves.
   *   n      : number of planks (default 4)
   *   w      : width of each plank, metres (default 0.1)
   *   h      : plank length along Y, metres (default 0.5)
   *   t      : thickness, metres (default 0.03)
   *   gap    : space between planks, metres (default 0 = touching; 0.3w for an open fence)
   *   jitter : random extra length per plank, 0..jitter metres (default 0; 0.04h looks hand-built)
   *   seed   : integer for the jitter (default 1)
   *   top, bevel : as plank
   * Origin: stands on y = 0, the row is centred on X and runs along X, faces +Z.
   * Total width is n * w + (n - 1) * gap.   Triangles: about 28 per plank.
   * Colour: look('board'); alternate tones with
   *   paint: [{ swatch: 'wood_dark', where: (f) => Math.floor(f.x / w + 100) % 2 === 0 }]
   */
  function plankRow({ n = 4, w = 0.1, h = 0.5, t = 0.03, gap = 0, jitter = 0, seed = 1, top = 'flat', bevel } = {}) {
    const R = rng(seed), pitch = w + gap;
    return union(Array.from({ length: n }, (_, i) => plank({ w, h: h + R() * jitter, t, top, bevel }).at((i - (n - 1) / 2) * pitch, 0, 0)));
  }

  // ---- grips ---------------------------------------------------------------------------------
  /**
   * wrap({ r, len, flare, waist, seg }) -> Shape. The KayKit staff/wand grip: an hourglass sleeve of
   * leather or cloth, wide at both ends and pinched where the hand closes.
   *   r     : radius of the shaft it wraps, metres (default 0.046)
   *   len   : length along Y, metres (default 0.32; about 7x r)
   *   flare : end radius as a multiple of r (default 1.75)
   *   waist : narrowest radius as a multiple of r (default 1.2)
   *   seg   : sides; match the shaft (default 8)
   * Origin: centred on the origin (the hand), running len/2 above and below. It is a sleeve with a
   * hole slightly smaller than the shaft, so it overlaps a shaft of radius r.
   * Colour: look('cloth') or look('leather').   Triangles: 112 at seg 8.
   */
  function wrap({ r = 0.046, len = 0.32, flare = 1.75, waist = 1.2, seg = 8 } = {}) {
    const a = len / 2, R0 = r * flare, R1 = R0 * 0.92, lip = len * 0.125;
    return lathe([[r * 0.87, -a], [R0 * 0.94, -a], [R0, -a + lip], [r * waist, 0], [R1, a - lip], [R1 * 0.95, a], [r * 0.87, a]], { seg, closed: true });
  }

  /**
   * handle({ r, len, seg, ribs, swell }) -> Shape. A sword, dagger, axe or tool grip: a slightly
   * swollen bar with raised ribs like a cord binding.
   *   r     : grip radius, metres (default 0.035; KayKit grips are 12-15% of their length)
   *   len   : length along Y, metres (default 0.28)
   *   seg   : sides (default 6)
   *   ribs  : number of raised ribs (default 3; 0 = a plain swollen bar)
   *   swell : how much fatter the middle is than the ends, fraction of r (default 0.12)
   * Origin: centred on the origin (the hand), running len/2 above and below.
   * Colour: look('leather').   Triangles: 84 at the defaults, 36 with ribs: 0.
   */
  function handle({ r = 0.035, len = 0.28, seg = 6, ribs = 3, swell = 0.12 } = {}) {
    const a = len / 2, f = (y) => 1 + swell * Math.cos((y / a) * Math.PI * 0.5);
    if (!ribs) return lathe([[r * 0.92, -a], [r * (1 + swell), 0], [r * 0.92, a]], { seg });
    const pts = [];
    for (let i = 0; i <= ribs * 2; i++) { const y = -a + (len * i) / (ribs * 2); pts.push([r * (i % 2 ? 1.1 : 0.88) * f(y), y]); }
    return lathe(pts, { seg });
  }

  /**
   * pommel({ r, style, seg }) -> Shape. The counterweight on the end of a handle.
   *   r     : radius, metres (default 0.05; about 1.4x the handle radius)
   *   style : 'ball' (default; faceted knob), 'disc' (wheel pommel facing +-Z), 'point' (spike),
   *           'cap' (flat ferrule like the staff's foot)
   *   seg   : sides (default 6; 'disc' uses 8)
   * Origin: joint at y = 0, the pommel hangs below it into -Y. Place it at the handle's bottom:
   * pommel().at(0, -len / 2, 0). Heights: ball 1.75r, disc 1.8r, point 2.1r, cap 1.6r.
   * Colour: look('iron') or look('gold').   Triangles: ball 48, disc 64, point 36, cap 60.
   */
  function pommel({ r = 0.05, style = 'ball', seg } = {}) {
    need(style, ['ball', 'disc', 'point', 'cap'], 'pommel style');
    if (style === 'disc') { const th = r * 0.7; return lathe([[r * 0.72, 0], [r, th * 0.3], [r, th * 0.7], [r * 0.72, th]], { seg: seg ?? 8 }).rot(0, 22.5, 0).at(0, -th / 2, 0).rot(90, 0, 0).at(0, -r * 0.9, 0); }
    const s = seg ?? 6;
    if (style === 'point') return lathe([[r * 0.6, 0], [r, -r * 0.55], [r * 0.7, -r * 1.2], [0, -r * 2.1]], { seg: s });
    if (style === 'cap') return lathe([[r * 0.55, 0], [r * 0.96, -r * 0.3], [r, -r * 0.6], [r, -r * 1.35], [r * 0.8, -r * 1.6]], { seg: s });
    return lathe([[r * 0.55, 0], [r, -r * 0.5], [r, -r * 1.2], [r * 0.5, -r * 1.75]], { seg: s });
  }

  // ---- blades --------------------------------------------------------------------------------
  /**
   * crossguard({ w, h, d, curl, block }) -> Shape. A sword's crossguard (quillons): a bar that is
   * thickest in the middle and thins toward the tips, optionally curling toward the blade.
   *   w     : tip-to-tip width along X, metres (default 0.5; KayKit: about 2x the blade width)
   *   h     : height of the centre along Y, metres (default 0.08)
   *   d     : depth along Z, metres (default 0.1; about 2x the blade thickness)
   *   curl  : how far the tips rise above level, metres (default 0 = straight; negative droops
   *           toward the hand)
   *   block : true adds a deeper square collar in the middle where the blade seats (default true)
   * Origin: stands on y = 0 centred on X/Z; the handle ends at y = 0 and the blade starts at y = h.
   * Colour: look('iron', { smooth: 30 }) or look('gold', { smooth: 30 }).
   * Triangles: 140 (172 curled; 60 with block: false).
   */
  function crossguard({ w = 0.5, h = 0.08, d = 0.1, curl = 0, block = true } = {}) {
    const xs = curl ? [0.5, 0.34, 0.15] : [0.5, 0.15];
    const cy = (f) => (f <= 0.15 ? h / 2 : h / 2 + curl * Math.pow((f - 0.15) / 0.35, 1.6));
    const th = (f) => (f <= 0.15 ? h / 2 : (h / 2) * (1 - 1.3 * (f - 0.15)));
    const half = xs.map((f) => [f * w, cy(f), th(f)]);
    const bottom = [...half.map(([x, c, t]) => [-x, c - t]), ...half.slice().reverse().map(([x, c, t]) => [x, c - t])];
    const topE = [...half.map(([x, c, t]) => [x, c + t]), ...half.slice().reverse().map(([x, c, t]) => [-x, c + t])];
    let g = slab([...bottom, ...topE], d, { bevel: Math.min(d * 0.28, h * 0.28) });
    if (block) g = g.add(slab([[-w * 0.13, 0], [w * 0.13, 0], [w * 0.13, h], [-w * 0.13, h]], d * 1.35, { bevel: Math.min(d * 0.2, h * 0.25) }));
    return g;
  }

  /**
   * blade({ len, w, t, style, section, tip, fuller, bevel }) -> Shape. A sword or knife blade.
   *   len     : length along Y, metres (default 0.9)
   *   w       : width along X at the widest point, metres (default 0.2; KayKit blades are wide,
   *             20-25% of their length)
   *   t       : thickness along Z, metres (default 0.045; about 22% of w)
   *   style   : 'straight' (default; double-edged, pointed), 'leaf' (waisted, swells, then tapers),
   *             'falchion' (single edge on +X, clipped point; the skeleton's cleaver)
   *   section : 'flat' (default; flat faces with a 45 degree edge bevel, takes a fuller) or
   *             'diamond' (central ridge sloping to sharp edges, no fuller)
   *   tip     : length of the pointed end, metres (default 0.9w; 'straight' only)
   *   fuller  : groove down each face: true (default), false, or its width as a fraction of w
   *   bevel   : edge chamfer for the flat section, metres (default 0.42t)
   * Origin: base on y = 0 (where it meets the crossguard), centred on X/Z, flat faces toward +-Z,
   * point up. Sink the base a few mm into the guard.
   * Colour: look('steel').   Triangles: flat + fuller 108 (leaf 140), flat only 36, diamond 24-32.
   */
  function blade({ len = 0.9, w = 0.2, t = 0.045, style = 'straight', section = 'flat', tip, fuller = true, bevel } = {}) {
    need(style, ['straight', 'leaf', 'falchion'], 'blade style');
    need(section, ['flat', 'diamond'], 'blade section');
    const T = Math.min(tip ?? w * 0.9, len * 0.6);
    const S = {
      straight: { o: [[-w / 2, 0], [w / 2, 0], [w * 0.44, len - T], [0, len], [-w * 0.44, len - T]], rx: 0, y1: len - T * 0.85 },
      leaf:     { o: [[-w * 0.36, 0], [w * 0.36, 0], [w * 0.3, len * 0.2], [w / 2, len * 0.58], [w * 0.34, len * 0.82], [0, len], [-w * 0.34, len * 0.82], [-w / 2, len * 0.58], [-w * 0.3, len * 0.2]], rx: 0, y1: len * 0.84 },
      falchion: { o: [[-w * 0.4, 0], [w * 0.4, 0], [w * 0.52, len * 0.42], [w * 0.6, len * 0.76], [w * 0.3, len], [-w * 0.4, len * 0.7]], rx: -w * 0.12, y1: len * 0.66 },
    }[style];
    if (section === 'diamond') {
      const e = t * 0.06, pts = [];
      for (const [x, y] of S.o) pts.push([x, y, e], [x, y, -e]);
      for (const z of [t / 2, -t / 2]) pts.push([S.rx, 0, z], [S.rx, S.y1, z]);
      return hull(...pts);
    }
    let b = slab(S.o, t, { bevel: bevel ?? t * 0.42 });
    if (fuller) {
      const fw = w * (typeof fuller === 'number' ? fuller : 0.22), dep = Math.min(t * 0.2, fw * 0.3), y0 = len * 0.06, y1 = S.y1 - fw, x = S.rx;
      const o = [[x, y0], [x + fw / 2, y0 + fw / 2], [x + fw / 2, y1 - fw / 2], [x, y1], [x - fw / 2, y1 - fw / 2], [x - fw / 2, y0 + fw / 2]];
      const groove = slab(o, dep * 2, { bevel: dep * 0.999 });
      b = b.cut(groove.at(0, 0, t / 2), groove.at(0, 0, -t / 2));
    }
    return b;
  }

  // ---- rope ----------------------------------------------------------------------------------
  /**
   * ropeCoil({ r, thick, turns, seg, sides, tail }) -> Shape. Rope wound in a stack of loops (a coil
   * on the ground, or the binding round a post or a handle), swept along a helix.
   *   r     : radius of the coil to the rope's centre line, metres (default 0.12)
   *   thick : rope diameter, metres (default 0.04; keep it fat, at least 25% of r)
   *   turns : number of loops (default 3; fractions allowed)
   *   seg   : segments per loop (default 8)
   *   sides : sides of the rope's cross-section (default 6)
   *   tail  : length of a loose end that leaves the top loop and drops to the ground, metres (default 0)
   * Origin: rests on y = 0, coil axis on Y. Height is about (turns + 1) * thick.
   * Colour: look('rope').   Triangles: turns * seg * sides * 2 plus 12 for the ends (300 at the defaults).
   */
  function ropeCoil({ r = 0.12, thick = 0.04, turns = 3, seg = 8, sides = 6, tail = 0 } = {}) {
    const n = Math.max(2, Math.round(turns * seg)), pitch = thick * 0.96, path = [];
    for (let i = 0; i <= n; i++) { const a = (i / seg) * Math.PI * 2; path.push([Math.cos(a) * r, thick / 2 + (pitch * i) / seg, Math.sin(a) * r]); }
    if (tail > 0) {
      // leave along the tangent, swing outward and settle on the ground
      const a = (n / seg) * Math.PI * 2, [x, y, z] = path[n], tx = -Math.sin(a), tz = Math.cos(a), ox = Math.cos(a), oz = Math.sin(a);
      for (const [f, o, d] of [[0.35, 0.12, 0.35], [0.7, 0.42, 0.85], [1, 0.6, 1]]) path.push([x + (tx * f + ox * o) * tail, y + (thick / 2 - y) * d, z + (tz * f + oz * o) * tail]);
    }
    return sweep(path, { profile: thick / 2, sides });
  }

  // ---- props that carry their own colours ------------------------------------------------------
  /**
   * bottle({ name, at, r, h, style, seg, glass, liquid, fill, cork, finish }) -> part specs
   * [name, name_cork]. A potion or drink bottle; the liquid is a colour band on the glass mesh.
   *   name   : part-name prefix (default 'bottle')
   *   at     : [x, y, z] position of the base centre, metres (default [0, 0, 0])
   *   r      : widest radius, metres (default 0.06)
   *   h      : total height including the cork, metres (default 0.2)
   *   style  : 'round' (default; pot-bellied potion), 'flask' (cone with a flat base),
   *            'tall' (wine bottle; give it a smaller r, about 0.2h)
   *   seg    : sides (default 8)
   *   glass  : swatch for the empty part of the bottle (default 'water')
   *   liquid : swatch for the contents (default 'red')
   *   fill   : how full, 0..1 of the glass height (default 0.5; 0 = empty, no band)
   *   cork   : false leaves the cork out (default true; swatch 'wood_light')
   *   finish : finish for the glass (default 'glossy')
   * Origin: stands on y = 0, centred. Returns part specs: spread them into the asset.
   * Triangles: about 165 (glass 128 plus 16-32 where the liquid line cuts it, cork 20).
   */
  function bottle({ name = 'bottle', at = [0, 0, 0], r = 0.06, h = 0.2, style = 'round', seg = 8, glass = 'water', liquid = 'red', fill = 0.5, cork = true, finish = 'glossy' } = {}) {
    need(style, ['round', 'flask', 'tall'], 'bottle style');
    const P = {
      round: [[0.62, 0], [1, 0.2], [1, 0.34], [0.4, 0.58], [0.38, 0.8], [0.54, 0.82], [0.54, 0.89], [0.38, 0.91]],
      flask: [[0.9, 0], [1, 0.05], [1, 0.12], [0.38, 0.58], [0.36, 0.8], [0.52, 0.82], [0.52, 0.89], [0.36, 0.91]],
      tall:  [[0.9, 0], [1, 0.04], [1, 0.5], [0.42, 0.68], [0.38, 0.82], [0.56, 0.84], [0.56, 0.9], [0.38, 0.92]],
    }[style];
    const body = lathe(P.map(([a, b]) => [a * r, b * h]), { seg }).at(...at);
    const neck = P.at(-1)[0] * r, top = P.at(-1)[1] * h;
    const out = [part(name, body, { swatch: glass, finish, smooth: 46, grad: [0, 0.7], paint: fill > 0 ? [{ swatch: liquid, band: [0, Math.min(0.98, fill)] }] : null })];
    if (cork) out.push(part(name + '_cork', cyl(neck * 0.82, h - top + h * 0.04, { r2: neck * 0.98, seg: 6 }).at(at[0], at[1] + top - h * 0.04, at[2]), { swatch: 'wood_light', smooth: 46, grad: [0, 0.7] }));
    return out;
  }

  /**
   * candle({ name, at, r, h, seg, drips, seed, lit, wax }) -> part specs [name, name_wick, name_flame].
   * A fat candle with a melted rim, wax drips down the side and a glowing flame.
   *   name  : part-name prefix (default 'candle')
   *   at    : [x, y, z] position of the base centre, metres (default [0, 0, 0])
   *   r     : radius, metres (default 0.03)
   *   h     : height of the wax, metres (default 0.14; KayKit candles are stubby, 4-6x r)
   *   seg   : sides (default 8)
   *   drips : number of wax drips (default 3)
   *   seed  : integer; moves the drips (default 1)
   *   lit   : false leaves the flame out (default true). The flame is 1.6r tall and starts 0.3r
   *           above the wax; add fx('fire', { at: [x, h + r, z], size: 3 * r }) for a live flame.
   *   wax   : swatch for the wax (default 'cream')
   * Origin: stands on y = 0, centred. Returns part specs: spread them into the asset.
   * Triangles: about 215 (wax 178 with three drips, wick 12, flame 24).
   */
  function candle({ name = 'candle', at = [0, 0, 0], r = 0.03, h = 0.14, seg = 8, drips = 3, seed = 1, lit = true, wax = 'cream' } = {}) {
    const R = rng(seed), pool = h - r * 0.28;
    let body = lathe([[r * 0.94, 0], [r, h * 0.05], [r, h - r * 0.45], [r * 0.84, h], [r * 0.56, h], [r * 0.42, pool], [0, pool]], { seg });
    const a0 = R() * 360;
    for (let i = 0; i < drips; i++) {
      const len = h * (0.2 + 0.45 * R()), dr = r * (0.17 + 0.07 * R()), a = a0 + (i * 360) / drips + (R() - 0.5) * 70;
      body = body.add(lathe([[0, 0], [dr, dr * 0.9], [dr * 0.8, len * 0.7], [0, len]], { seg: 5 }).at(r * 0.88, h - r * 0.3 - len, 0).rot(0, a, 0));
    }
    const out = [
      part(name, body.at(...at), { swatch: wax, smooth: 46, grad: [0, 0.75] }),
      part(name + '_wick', cyl(r * 0.09, r * 0.6, { seg: 4 }).at(at[0], at[1] + pool - r * 0.05, at[2]), { swatch: 'black', grad: 'flat', smooth: 20 }),
    ];
    if (lit) { const fr = r * 0.45, fh = r * 1.6; out.push(part(name + '_flame', lathe([[0, 0], [fr, fh * 0.3], [fr * 0.6, fh * 0.64], [0, fh]], { seg: 6 }).at(at[0], at[1] + pool + r * 0.3, at[2]), { swatch: 'glow_gold', finish: 'glow', smooth: 60, under: 0 })); }
    return out;
  }

  const api = { gem, crystalCluster, hoopBand, stud, rivetRing, shieldBoss, chainLink, chain, plank, plankRow, wrap, handle, pommel, crossguard, blade, ropeCoil, bottle, candle };
  for (const n of Object.keys(api)) api[n] = piece(n, api[n]);
  return { look, ...api, humanoid: makeHumanoid(k) };
}
