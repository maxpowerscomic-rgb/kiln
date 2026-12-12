# Texture features (opt-in)

Three features, each off unless an asset asks. A default build is byte-for-byte what it was (checked on `barrel`, `goblin`, `wedge` GLBs and the goldens). Code: `src/uv2.js`, `src/wear.js`, `src/normalmap.js`, `src/texmaps.js` (wiring); test: `test/textures.test.js`.

## Unique UVs: `meta.uv2`

```js
export const meta = { name: 'crate', uv2: true };     // or uv2: { size: 2048, padding: 8 }, or unwrap: 'unique'
```

Adds a second UV set, `TEXCOORD_1` (three.js `uv1`), where every triangle has its own patch of one square texture (`size`, default 1024; padding default `size / 256` texels). `TEXCOORD_0` (palette or baked UVs) is unchanged. Laid out by xatlas (npm `xatlasjs` 0.2.0, MIT, its Node WASM build), all parts in one atlas, deterministic. Seams add vertices (goblin 2,825 to 3,609); triangles do not change. Cost: 0.1 to 0.6 s. Cut-out cards are left out; merged nodes (`meta.merge`) and breakable pieces do not carry it.

A game uses it for its own lightmap, decals or painted texture: in three.js set `material.lightMap` / `aoMap` and `map.channel = 1` (r152+). The contract's `textures.uv2` gives `size`, `padding` and `texelsPerMetre`.

## Baked wear and shading: `meta.wear`

```js
export const meta = { name: 'crate', wear: true };    // or wear: { ao: 1, edges: 0.5, dirt: 0.5, size: 1024, samples: 24, radius, width }
```

Turns on `uv2` and bakes, in Node from the asset's own triangles: ambient occlusion (24 cosine-weighted rays per texel at half size, max 512, against a BVH; reach `radius`, default a quarter of the largest side), convex edges (distance to edges sharper than 35 degrees; band `width`, default 1.2% of the largest side) and crevice dirt (concave edges and occluded spots). Written as texture `kiln_wear` (R occlusion, G edge mask, B dirt mask), set as each palette material's `occlusionTexture` with `texCoord: 1`, plus a faint grey `emissiveTexture` (texCoord 1, factor `edges x 0.18`) so convex edges read lighter in any viewer. Base colour and `TEXCOORD_0` are untouched; baked (`surf`) and card materials keep their own occlusion. Toon assets keep the AO (`src/fx/toon.js` passes `aoMap` on).

Occlusion in glTF darkens only ambient and environment light, so it shows most in games lit by environment or hemisphere light. Cost at 1024: 4 to 6 s and 0.5 to 1.4 MB per asset (two PNGs) (barrel 5 s, `mo_crateA` 7 s, `kit_human` 2,858 triangles 9.5 s whole build). Use `size: 512` for small props.

### Preview it first: `kiln wear`

`node bin/kiln.js wear <asset> [--edges=0.6 --dirt=0.4 --ao=1] [--views=3/4,front] [--cell=240]` (MCP: `kiln_wear_preview`) writes only `out/<asset>.wear-preview.png`: rows for clean, light, medium and heavy, the code's own settings (`as set`) and yours. No browser, GLB or full-size bake. It uses the bake's own edge and dirt masks at 512 px with 8 rays, for both `meta.wear` and a part's `surf: { wear, dirt }`. It is approximate: fine edges look wider than at full size, and grain, scratches, roughness and metal are not shown. Cut-out cards are not drawn. Pick values here, put them in the code, then build once.

## Normal maps for `detail` patterns: `meta.normals` or part `detailNormal`

```js
export const meta = { normals: true };                // every detail part; or normals: { strength: 0.8 }
part('lid', shape, { swatch: 'wood', detail: 'planks', detailNormal: true })   // one part; or detailNormal: { strength: 1.5 }
```

Each pattern in `src/details.js` is read as a height (dark is a groove, crack, gap or dent) and turned into a 256 px tangent-space normal map on the colour's own UVs (repeat across, clamp along). Strength is the glTF `normalScale` (default 1). No tangents are written; three.js derives them per pixel, which suits these UVs. About 80 kB per pattern. Strongest on `stone`, `hammered`, `scales`; mild on `woodgrain`.
