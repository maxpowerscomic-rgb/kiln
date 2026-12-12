# Quality features (opt-in)

Four features that raise the look or the cost of a model. Each is off unless an asset asks for it, so every existing
asset builds exactly as before (checked: every tracked asset's triangles, GLB bytes and contract are the same with and
without this code). The code is in `src/quality.js`; the test assets are `assets/q9_rock`, `q9_crate` and `q9_shield`,
each with an option that switches its feature on, and `test/quality.test.js` measures each one.

## 1. Rock faces that do not look flat: `breakup`

Large flat faces on rocks and cliffs read as cardboard (`colour_value_flat`, `part_not_readable`). `breakup` cuts a few
shallow secondary facets into the upward and sideways faces, refines the mesh to a triangle budget and adds two octaves
of low noise. The base stays flat so the rock still sits on the ground.

```js
rocks.strata({ ..., breakup: true })             // also rocks.cliff, rocks.hoodoo
rock([1, 0.7, 0.9], { seed: 5, breakup: { budget: 1500 } })
chisel(shape, { n: 14, breakup: true })
shape.breakup({ amount: 0.018, facets: 8, depth: 0.05, budget: 4000, seed: 1 })   // any Shape
```

`amount` is the noise height as a share of the rock's size, `facets` and `depth` the secondary cuts, `budget` the
triangles it may use. Measured on `q9_rock` (`faces: flat` against `broken`): the share of the surface in flat regions
falls from 21% to 9% on the stack (what is left is its base) and from 81% to 0% on the boulder; triangles go from 664
to 5,054 (budget 9,000).

## 2. Bevels after booleans: `bevel`

A `.cut()` or `.add()` leaves knife edges that catch no light and read as a placeholder (`placeholder_primitive`,
`trim_not_proud`). `bevel: r` on a part (or `shape.bevel(r)`) rounds every edge sharper than 25 degrees to about `r`
metres: the mesh is refined near those edges, smoothed there only, and simplified again, so flat areas stay flat and
the outline does not move.

```js
part('crate', crate, { swatch: 'wood_red', bevel: 0.02 })
shape.bevel(0.015, { sharp: 25, iters: 4 })
```

Measured on `q9_crate` (four cut panels and a lid band): the share of sharp edges falls from 52% to 2%; the bounding
box moves less than 4 mm and the volume less than 3%; triangles go from 92 to about 5,200. It costs triangles: use it on
hero props, not on scatter. `shape.bevel(r, { simplify })` sets how far flat areas are simplified back (tolerance
`simplify * r`, default 0.05); at 0.1 the long triangles left behind streaked the shading of flat faces beside a bevel.

## 3. Painted detail by projection: `paint` with `project`

A palette part could only be painted by height bands or by whole triangles (`where`), so a stripe or an emblem came
out jagged, or was cut into the mesh when it should only be paint (`recess_painted_not_cut`). A paint rule with
`project` is seen from one side: the part's triangles that face that side are split along each shape's outline, and
those inside it take the swatch.

```js
paint: [
  { swatch: 'navy', project: 'front', shapes: [{ stripe: [0.5, 0.12] }] },               // [centre y, height]
  { swatch: 'cream', project: 'front', shapes: [{ circle: [0, 0.5, 0.2, 28] }] },        // [cx, cy, r, sides]
  { swatch: 'crimson', project: 'front', shapes: [{ poly: [[x, y], ...] }], facing: 0.2 },
]
```

Views: `front` (+Z), `back`, `left`, `right`, `side` (left and right), `top`. Shapes: `rect: [cx, cy, w, h]`,
`circle`, `stripe`, `poly`; coordinates are metres as seen from that side (x to the right, y up). `facing` is how
squarely a face must look toward the viewer to take the paint (0.2 by default). Later rules win, as before.

Measured on `q9_shield`: the painted star covers 0.0350 m² against its exact 0.0350 m², and the disc under it 0.1248
m² against 0.1246 m², so the edges follow the outlines; triangles go from 144 to 934, and the build check reports 10
sliver triangles where outlines cross the lathe's seams (a warning, not an error).

## 4. Fewer draw calls and fewer triangles: `meta.merge` and `meta.simplify`

`meta.merge: 'material'` exports plain static parts that share a material as one node with one primitive. A part with
a joint, a part that rides another or is ridden, a part any state names, cut-out cards and baked parts keep their own
node. Each merged primitive carries a `_PART` vertex attribute (the index into its parts list) and its node's
`extras.kilnMerged` gives `{ attribute: '_PART', parts, ranges }`, where `ranges[i]` is part i's `[first index, index
count]`. The contract adds `merged: { mode, attribute, nodes: [{ node, material, parts }] }` (additive, in
`contract.schema.json`; see `docs/contract.md`). Levels of detail keep one node per part.

`meta.simplify: N` brings the default scene down to about N triangles with meshoptimizer, every part by the same share
(parts with a joint keep a tighter error cap; no part is dropped). The contract records `simplified: { asked, before,
after }`.

```js
export const meta = { name: 'mo_tank', budget: 5000, merge: 'material', simplify: 2500 };
```

Measured on hand assets (default scene; triangles are unchanged by merging):

| asset | parts | draw calls, merged | simplify to half |
|---|---|---|---|
| mo_truck | 37 | 37 to 3 | 4,864 to 2,394 |
| mo_tank | 31 | 31 to 2 | 4,464 to 2,254 |
| mech_titan | 108 | 108 to 2 | 11,380 to 5,742 |
| sedan | 27 (10 with joints) | 27 to 16 | 5,852 to 2,930 |
| tb_buddy | 24 (baked surfaces) | 24 to 24 | 8,416 to 4,206 |

Finding a part in a merged model: look up the part in `contract.merged.nodes`; if it is not there it has its own node
by its name. Otherwise take that node's `extras.kilnMerged`, find the part's index `i` in `parts`, and either draw
`ranges[i]` of the index buffer (a geometry group in three.js) or test `_PART == i` per vertex in a shader.
`test/quality.test.js` does this for every part of `mo_tank`.

With `runtime/kiln-runtime.js`, `kiln.part(root, name)` resolves a merged part: on first request the part becomes a
child mesh of its merged node that shares its buffers and draws only its range, and the merged node stops drawing that
range (geometry groups). So hiding, moving or recolouring it touches that part alone, and parts never asked for stay in
one draw call. `kiln engine-check` checks that every contract part is found this way, with its triangles and bounds
(`assets/q9_yard`). The viewer still shows a merged node as one part.

Simplify keeps the silhouette: meshoptimizer's error cap is 3% of the model's largest size (6% on a second pass if the
target is not reached; a part with a joint 0.3 times that). On `mo_tank` at half the triangles the outline holds; road
wheels turn visibly polygonal.
