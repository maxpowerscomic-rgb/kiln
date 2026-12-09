# Kiln surfaces

Kiln makes textures the way it makes models: from a short code file. A surface recipe describes a material as layers of seeded operators (noise, cells, cracks, strata, ripples, pebbles, weave, scratches, warps, masks, blends) coloured from a named palette. Kiln bakes it to a matched set of tiling maps, writes a contract, reviews it, and renders a contact sheet.

- Everything tiles with no seam by construction. Every operator repeats exactly once per tile.
- The same recipe and seed give the same pixels every time, at any size.
- No GPU, no image service and no new dependency. The maps are drawn in Node. WebP goes through `sharp`, which Kiln already has through `@gltf-transform/functions`. The `cwebp` command is the fallback, and without either Kiln writes PNG only.

## Files

| Where | What |
|---|---|
| `surfaces/<id>.surface.kiln.js` | a surface recipe |
| `surfaces/<id>.decals.kiln.js` | a decal or trim sheet |
| `surface/` | the engine: `ops.js` (operators), `bake.js`, `review.js`, `decals.js`, `render.js`, `preview.html`, `cli.js` |
| `runtime/kiln-surface.js` | the one file a Three.js game copies: stochastic tiling, distance fade, detail mode |
| `out/surfaces/<id>/` | maps, contract, report, review and contact sheet |

Recipes live in `surfaces/`, not `assets/`, so `build all` and the app's library never mistake them for models.

## Commands

| Command | What it does |
|---|---|
| `node bin/kiln.js surface <id>` | bakes every variant at every size and writes the maps, `<id>.contract.json`, `<id>.report.json`, `<id>.review.json` and `<id>.sheet.png` |
| `... surface <id> --sizes=512 --variants=1` | a quick look while working on a recipe (about 4 times faster than the full bake) |
| `node bin/kiln.js surface all` | bakes every recipe in `surfaces/` whose name doesn't start with `_` |
| `node bin/kiln.js surface-look <id>` | renders the sheet again from the last bake |
| `node bin/kiln.js surface-export <id\|all> <folder> --size=512` | copies the game set (colour, normal and orh WebP per variant), the contract and `kiln-surface.js` into a game |
| `node bin/kiln.js decals <id>` | builds a decal atlas, its contract of named rects and its sheet |

A 1024 set with three variants takes about 15 to 60 seconds, depending on how busy the Mac is.

## A recipe

```js
// surfaces/rr_hardpan.surface.kiln.js
export const meta = { name: 'rr_hardpan', about: 'Cracked desert hardpan', tile: 5, sizes: [1024, 512], variants: 3, seed: 37, bump: 1.4, roughness: 0.9,
  ref: { image: '/path/to/look-sheet.webp', region: [0.02, 0.86, 0.98, 1.0] } };
export const palette = { dust: '#fdebd6', light: '#f8dcc0', base: '#f0c9a6', edge: '#e5b394', crack: '#c48682', shadow: '#b47884', grit: '#d6a98e' };
export default ({ noise, cracks, pebbles, ramp }) => {
  const crack = cracks({ scale: 3, width: 0.0042, gaps: 0.06, levels: 2 });
  const lines = crack.cache(), near = lines.blur(0.008).cache();
  const soft = noise({ scale: 2, octaves: 3 }).norm().cache();
  return {
    layers: [
      { name: 'clay', color: ramp(soft.steps(3, 0.8), ['edge', 'base', 'light']).vary(crack.id, { value: 0.05 }), height: soft.mul(0.002), rough: 0.9 },
      { name: 'curled lips', mask: near.mul(2.2).clamp(), color: 'dust', height: 0.004, opacity: 0.6 },
      { name: 'cracks', mask: lines, color: 'crack', height: -0.012, rough: 0.95 },
    ],
    shade: { cavity: 'shadow', crest: 'dust', amount: 0.35, radius: 0.005 },
  };
};
```

### meta

| Key | Default | Meaning |
|---|---|---|
| `name` | file name | the id |
| `about` | | one line for the sheet and the contract |
| `tile` | 4 | metres one copy of the texture covers on a side |
| `sizes` | `[1024, 512]` | powers of two; the first is drawn, the rest are filtered down from it with wrap-around, so they stay seamless and match |
| `variants` | 2 | different seeds, same character |
| `seed` | 1 | change it for a different layout |
| `bump` | 1 | multiplies the slopes in the normal map (stylised surfaces like 1.2 to 1.8) |
| `ao` | 1 | strength of the occlusion baked from the height |
| `roughness` | 0.8 | roughness under all layers |
| `rotate` | true | whether stochastic tiling may turn the texture. Set it to false for anything with a direction: ripples, strata, wear along a road |
| `fade` | `[tile x 8, tile x 28]` | metres where a game's distance fade starts and ends (written to the contract) |
| `ref` | | `{ image, region: [x0, y0, x1, y1] }` as fractions: the reviewer checks the colours against this part of a picture |

### palette

Named colours: `{ light: '#f3c99a', shadow: '#b47884' }`. Layers, ramps and shading use the names. Shadows should be a colour, not grey or black.

### Layers

Layers stack from the first to the last. Each one is painted where its mask is.

| Key | Meaning |
|---|---|
| `name` | for the report |
| `mask` | a field 0..1 or a number (default 1) |
| `opacity` | 0..1 times the mask |
| `color` | a palette name, `#hex`, or a paint (`ramp`, `.mix`, `.shade`, `.vary`) |
| `height` | metres (a field or a number). Real sizes keep the normal map honest: a crack is `-0.01`, a pebble `0.004` |
| `mode` | how the height combines: `add` (default), `max` (sits on top: pebbles, leaves), `min`, `set` (replaces: water) |
| `rough` | roughness 0..1 (a field or a number) |

`shade: { cavity, crest, amount, crestAmount, radius }` paints light and shade from the shape itself: hollows take the `cavity` colour and ridges the `crest` colour. This is what makes a stylised texture read at a distance. `radius` is a fraction of the tile.

### Operators

All take `seed` (optional: each call already gets its own) and return fields, mostly 0..1. Sizes and widths are fractions of the tile. Counts and scales are whole numbers per tile, which is what keeps them seamless.

| Operator | Makes | Main options |
|---|---|---|
| `noise` | soft fractal noise | `scale`, `octaves`, `gain`, `aspect: [x, y]` (stretch for streaks), `kind: 'smooth' \| 'ridged' \| 'billow' \| 'value'` |
| `cells` | stones, plates, scales | `scale`, `jitter`, `out: 'f1' \| 'f2' \| 'edge' \| 'id' \| 'dome' \| 'plate'`, `gap`, `bevel`, `aspect`. The same cells read other ways: `c.id`, `c.edge`, `c.dome`, ... |
| `cracks` | wandering crack networks with gaps and finer branches | `scale`, `width`, `warp`, `gaps`, `levels`. `crack.id` is a value per plate and `crack.inside` the distance into it |
| `strata` | bands of uneven thickness | `count`, `warp`, `sharp`, `tilt`. `s.edges(width)` gives the lines and `s.ledge()` the position inside each band |
| `ripples` | wind ripples, gentle one side and steep the other | `count`, `dir: [x, y]` (whole numbers), `asym`, `warp`, `breakup` |
| `pebbles` | scattered stones or leaves as height | `count`, `size: [min, max]`, `round`, `squash`, `shape: 'stone' \| 'leaf'`, `angle`, `where` (a field). `p.mask` is the coverage and `p.id` a value per stone |
| `scratches` | thin bent strokes | `count`, `length`, `width`, `angle`, `spread`, `curve`, `where` |
| `weave` | over-and-under threads | `count`, `gap`, `twill`. `w.across` is where the across-thread is on top |
| `warp(field, { amount, scale })` | moves where a field is read | or `warp(field, [dx, dy])` with two fields |
| `blend(a, b, t)`, `mask(field, a, b)` | mix two fields; a soft threshold | |
| `ramp(field, stops)` | colours along a field | `['shadow', 'mid', 'light']`, or `[[0, 'shadow'], [0.7, 'mid'], [1, 'light']]` |

**Field methods:** `.add .sub .mul .max .min .screen .mix(b, t) .invert .abs .pow .clamp .remap(lo, hi) .range(a, b) .threshold(a, b) .band(a, b, soft) .steps(n, soft) .warp({...}) .repeat(n) .shift(du, dv) .cache() .blur(r) .norm()`

- `.steps(n, soft)` gives painterly flat steps. It is the main difference between stylised and photographic.
- `.norm()` stretches a field to fill 0..1, so a threshold means the same whatever the noise does.
- `.cache()` draws a field once per bake. Use it on any field read by two layers: it halves the bake time.

**Paint methods:** `.mix(other, t)`, `.shade(field, amount)` (lighter and darker), `.vary(field, { value, warmth, sat })` (a different tone per stone or plate).

## What a bake writes

Per variant and size, in `out/surfaces/<id>/`: `<id>-v<n>-<map>-<size>.webp`, and the largest size also as PNG.

| Map | Contents |
|---|---|
| `color` | base colour (sRGB) with the light and shade painted in |
| `normal` | tangent space, OpenGL (+Y green), so it works as a Three.js `normalMap` as is |
| `roughness` | linear |
| `height` | 0..1 across the variant's height range in metres (in the contract) |
| `ao` | occlusion worked out from the height |
| `orh` | R occlusion, G roughness, B height: the one image a game loads for all three (`aoMap` reads R and `roughnessMap` reads G; never use it as a metalness map) |

**The contract** (`<id>.contract.json`) holds the tile size in metres, the palette, each variant's seed, mean colour, mean roughness and occlusion, and height range, the file patterns, the tiling advice (rotate, fade), the review numbers and ready usage code.

**The sheet** (`<id>.sheet.png`) shows:

- the set on a sphere and on a 2 x 2 tile plane at 45 degrees;
- the six maps and the palette;
- 6 x 6 tiles at a grazing angle from the chase-camera height, with plain tiling beside Kiln's stochastic tiling;
- a wide field from 14 m up, plain beside stochastic;
- the variants and the review.

The light is a low golden sun, a lilac sky and a warm bounce.

## The review

Each check scores up to its weight, out of 100 in all:

| Check | Weight | Measures |
|---|---|---|
| seams | 15 | the jump across the tile edge against every line inside the tile (1 = an ordinary line) |
| repeat | 15 | strength of shapes half a tile or larger, in lightness (L*) units. These are what line up into a grid when tiled |
| repeat at a grazing angle | 15 | the same with one axis squeezed five times, as a chase camera sees the ground |
| structure | 15 | share of the detail that is pixel-level noise (uniform noise reads as cheap) |
| contrast | 15 | lightness spread p5 to p95: under 10 is flat, over 45 busy |
| normal | 10 | mean tilt: nearly flat does nothing, very steep looks crunchy |
| palette | 15 | distance from the reference picture's colours (only with `meta.ref`) |

The numbers find problems; your eye on the sheet decides. A surface with big deliberate shapes (leaf drifts, rock bands) scores low on repeat and needs stochastic tiling on large areas. The sheet shows whether that is enough.

## Using a set in a game

```js
import { loadKilnSurface, applyKilnSurface } from './kiln-surface.js';
const sand = await loadKilnSurface('/textures/kiln/rr_sand.contract.json');   // smallest exported size, variant 1
const mat = new THREE.MeshStandardMaterial();
applyKilnSurface(mat, sand, { mapping: 'world', fade: [48, 168] });
```

| Option | Meaning |
|---|---|
| `mapping` | `'world'`: planar on world X/Z at the contract's tile size, with no UVs needed; slopes tilt the normal correctly. `'uv'` uses the mesh's UVs (`repeat` tiles per UV unit) |
| `mode` | `'replace'`: the set's colour is the colour. `'detail'`: the colour divided by its mean multiplies the material's own colour (vertex colours, tints), so a game keeps its colour key and borrows the shading, normal, roughness and occlusion |
| `stochastic` | hex tiling (after Mikkelsen 2022): each hexagon reads the texture at its own offset, turned a quarter turn if `rotate` allows, and neighbours blend by height. No repeat shows |
| `fade` | `[start, end]` metres: eases to the mean colour, roughness and occlusion and a flat normal, so far ground neither shimmers nor shows a pattern; past `end` no texture is read at all |
| `strength` | `{ color, roughness, ao, normal }` |

**Cost per ground pixel:** 9 texture reads with stochastic tiling (3 maps x 3) and about 60 ALU; 3 reads with it off; none past the fade. It needs WebGL 2 (`textureGrad`), which Three.js requires anyway. The calls chain with other `onBeforeCompile` patches.

**Plain Three.js** works too: `map = color` (sRGB), `normalMap = normal`, `roughnessMap = aoMap = orh`, `repeat = metres / tile`.

## Decal and trim sheets

```js
// surfaces/rr_decals.decals.kiln.js
export const meta = { name: 'rr_decals', sizes: [1024, 512], seed: 5 };
export const palette = { rubber: '#3a3036', dirt: '#dcaa7e', ... };
export default ({ scratches, smear, splat, skid, crack, stain, logo }) => [
  scratches('car_scratch_long', { px: [384, 160], metres: [0.8, 0.33], count: 16, angle: -5, spread: 10 }),
  skid('skid_strip', { px: [96, 384], metres: [0.3, 1.2], tile: true }),
  logo('rrl_badge', { px: [192, 192], metres: [0.3, 0.3], svg: '<svg ...>' }),
];
```

| Maker | Draws |
|---|---|
| `scratches` | paint scratches: fine strokes, bare paint in the groove and a raised burr |
| `smear` | dirt or mud thick at the bottom, thinning upward in streaks |
| `splat` | a mud blob with thrown droplets, glossy while wet |
| `skid` | a tyre mark along v. `tile: true` repeats along its length; `fade: 'start' \| 'end' \| 'both'` |
| `crack` | a branching crack with a sunken halo |
| `stain` | an irregular pool, darker at the rim (`rough` low for oil) |
| `logo` | any original SVG, drawn by sharp |

- `px` is the decal's size in pixels at the largest atlas size. `metres` is its size in the world.
- Decals are packed tallest first with padding.
- The colour map keeps straight alpha. Colour is bled outward under clear pixels, so mipmaps never fringe dark.
- The contract lists every rect by name with `px`, Three.js `uv` (`[u0, v0, u1, v1]`, bottom-left first), `metres`, `kind` and `repeat`.
- The sheet shows the atlas with its rects named, the maps, the decals on a glossy white car body and skid strips on a road.

## Tips for the look

- Make big shapes first and a few crisp accents. Never use fine noise as the main detail: the review counts it.
- `steps()` on tone fields, and `shade` with coloured cavities, give the painted look.
- Use real sizes for height (metres) and a `bump` of 1.2 to 1.8 for a stylised read at a low sun.
- For surfaces with a direction, set `rotate: false`, and lay them along the direction in the game.
- Work at `--sizes=512 --variants=1`, then bake the full set once.

## Limits

- Model texturing (baking wear, dirt and occlusion onto a Kiln model) is not built. `ROADMAP.md` says what blocks it.
- KTX2 or Basis compressed textures are not written; `basisu` and `toktx` are not installed. WebP is small to download, but it decodes to full-size RGBA on the GPU.
- The viewer app has no surfaces page yet. The contact sheet is the preview.
