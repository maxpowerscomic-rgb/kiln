# Kiln

Kiln makes 3D game models from code. There is no Blender and no 3D generator: a model is a short JavaScript file, and Kiln builds it into a textured `.glb`.

- You describe what you want, with pictures if you have them. An agent models it in code.
- A second agent reviews renders of the result against a style guide and sends it back for fixes.
- Every result is saved as a numbered version you can step back through, replay line by line, and export.

![A race car built from code](docs/img/stiletto.png)
![An oak with leaves on cut-out cards, at three levels of detail](docs/img/oak-cards.png)
![Grass, reeds and flowers on cards](docs/img/grass-cards.png)

## Try it

Needs Node (tested with 26) and Google Chrome (textures are baked and pictures rendered in headless Chrome). Developed on macOS; not tested elsewhere.

```bash
npm install
node bin/kiln.js build stiletto      # writes out/stiletto.glb and out/stiletto.sheet.png
npm run view                         # the app, at http://localhost:5191
```

Building models needs no account. Creating models from a prompt runs [Claude Code](https://code.claude.com) on your computer under your own login, and uses your own credits.

## Where to look when reviewing it

| Part | What it is |
|---|---|
| `CHEATSHEET.md` | The modelling language, as the agents are given it. Start here |
| `assets/` | Example models: `stiletto` (vehicle kit), `kit_oak_cards` (foliage), `goblin` (character), `_surfs` (every material) |
| `src/dsl.js`, `detail.js`, `vehicle.js`, `cards.js`, `rockkit.js` | The shapes and kits |
| `src/surfs.js`, `src/render/bake.js` | Unwrapping and texture baking |
| `src/lod.js`, `src/fracture.js` | Levels of detail; breakable models |
| `server/agent.js` | The builder and reviewer agents and their prompts |
| `surface/` | Tiling textures from code |

Known weak spots: prompt-to-model jobs score well below hand-written assets; option variants re-bake the whole texture; large rock faces look flat; there is no skeleton or skinning; no tests.

Related documents:

- `styles/`: the style guides. Every new request picks one; the modeller and the reviewer both follow it. `STYLE.md` explains how.
- `CHEATSHEET.md`: the compact modelling reference the agents are given.
- `ROADMAP.md`: how Kiln compares with Blender and what comes next.
- `SURFACES.md`: texture sets and decal sheets made from code: the recipe format, the review and how a game uses them.

## The app

Start it with `npm run view`. It runs at http://localhost:5191.

### Home screen

- **Prompt box:** type what you want and press Create.
- **Style:** asked for on every request. Add the item to an existing batch (it reuses that batch's style), start a new batch, or pick or describe a style for this item only. An item's style can be changed in its panel and applies from its next change or review.
- **Add image:** pick files, drag them onto the card, or paste them.
- **Find references:** searches Wikimedia Commons, which is free and needs no key. Click a picture to add it.
- **Mark up:** click any reference to draw numbered boxes or freehand circles on it and say what each mark means.
- **Reviews:** how many times the reviewer scores the result and sends it back (0 to 3).
- **Builder and Reviewer:** which Claude model does each job. Opus 5.5 builds and Fable 5.2 reviews by default.
- **Critic oversight:** you approve each review's fixes before the builder acts on them.

### Item view

- **Compare:** Side by side, Overlay or Ours only, when the item has a reference model.
- **Wireframe, Turntable, Effects:** view toggles.
- **Replay build:** steps through the item's code line by line, showing the model after each line. Click a line to jump to it.
- **Export time-lapse:** records the replay, with the code, as a video file.
- **Ask for changes:** the box under the model. Describe an edit and press "Make next version".
- **Notes:** click any part of the model to pin a note on it. "Send notes" turns every open note into the next version.
- **Versions:** saved automatically. Step back and forth with the arrows, drafts included. "Make this the current version" restores an old one by saving it again as the newest, so nothing is lost.
- **Effects:** sliders for each effect's size, intensity, speed, randomness and particle count, plus a colour picker. They preview live; Save makes the next version.
- **Break:** makes the item breakable (material and number of pieces), then every click on the model is a hit: Tap, Hit or Smash. Shatter breaks all of it, Repair mends it. Add `?physics=built-in` to the address to see the fallback physics instead of Rapier.
- **Usage:** tokens and cost at API prices for the item, across all its requests.
- **Panels:** drag the seam of either side panel to resize it; the button on the seam hides and shows it. Every section of the right panel folds.
- **Export:** download the `.glb` model or the `.kiln.js` code, for the current version or any older one.

### Library

- Folders, rename, move and delete are in the "⋯" menu on each row.
- Delete moves the item and its versions to `.trash/` inside Kiln, where it can be recovered by hand.

## How a request runs

Each request is a job, run by Claude Code headless on your computer under your login:

1. For a new item, the **reviewer model writes a success brief** first: a checklist, the size and budget, a parts plan and pitfalls. It knows the whole Kiln vocabulary, so the plan only uses what exists. The brief shows in the item panel.
2. The **builder** follows the brief, writes or edits `assets/<id>.kiln.js`, builds it and looks at the contact sheet in the same step. Its result is saved as a draft (0.1).
3. The **reviewer** sees only the renders, your request, your references, the brief and the style guide. It scores the result out of 100, lists fixes, and says whether they are real problems or only polish.
4. The builder revises only for real problems, as a light pass. The last revision is then compared side by side with the draft, and the better one is kept.
5. The result is saved as the next whole-number version (1, then 2 for your first change, and so on).

**Critic oversight** (the toggle on the home screen): the job pauses after each review and shows you the score and the fixes. You tick the fixes you agree with, add your own instruction if you like, and approve; or accept the draft as it is.

**While a job runs** the card under the model shows a progress bar with a time estimate, a checklist of the stages and the builder's own plan, the live log, and the tokens used so far. Stopping a job saves what was built so far as a version.

**Versions save themselves.** Drafts are numbered after the last whole version (0.1, 0.2, then 1.1). Changing effect sliders and restoring an old version also save a version. A change you make to the code by hand is saved as a version when the next job starts.

**Token economy.** These keep a request cheap without lowering the bar:

- The agents run with a slim system prompt and at most four tools.
- `CHEATSHEET.md` and the chosen style form a system prompt identical for every role in that style, so it is cached once and re-read cheaply by later sessions; cache writes use the cheaper 5-minute lifetime.
- The app keeps one browser running for every render, so a build takes about 1.6 s.
- The kiln command itself refuses more than `maxBuilds` build or look commands per builder run.
- The reviewer's pictures are rendered for it; it only reads them and answers.
- A build with errors goes straight back to the builder without spending a review.
- Edits run at a lower effort level than new items.

Settings live in `kiln.config.json`. The model pickers and the oversight toggle on the home screen write to it.

| Key | Default | Meaning |
|---|---|---|
| `builderModel` | `claude-opus-5-5` | model that models |
| `criticModel` | `claude-fable-5-2` | model that reviews |
| `builderEffort` | `high` | effort for new items and revisions |
| `editEffort` | `medium` | effort for edits |
| `oversight` | `false` | pause after each review for your approval |
| `passScore` | `90` | score at which reviewing stops |
| `maxBuilds` | `6` | build or look commands allowed per builder run |
| `openverseToken` | none | adds Openverse to the reference search |

Every job's time, stage durations, build count, tokens (new, re-read, written) and cost at API prices is appended to `jobs/log.jsonl`. The cost is what the tokens would cost through the paid API; on a Claude subscription it counts toward your usage limits instead.

## Commands

| Command | What it does |
|---|---|
| `node bin/kiln.js build <asset>` | builds `out/<asset>.glb`, the build replay, a report and a contact sheet (with the reference row and a match score if there is a reference) |
| `node bin/kiln.js build all` | builds every asset whose filename doesn't start with `_` |
| `... build <asset> --views="3/4,front,side@0.8x4" --cell=320` | picks the views and the size of each image |
| `node bin/kiln.js look <asset>` | re-renders the sheet from the last build |
| `node bin/kiln.js compare a.glb b.glb --out=x.png` | renders any GLBs side by side at the same scale |
| `node bin/kiln.js inspect file.glb` | shows the size, triangle count, parts and animations of any GLB |
| `node bin/kiln.js profile file.glb --slices=60` | shows the width at each height, for copying a reference's proportions |
| `node bin/kiln.js snapshot <asset> --note="why"` | saves the current source and model as a new version |
| `node bin/kiln.js versions <asset>` | lists saved versions |
| `node bin/kiln.js restore <asset> <n>` | makes version n current again, saved as a new version |
| `node bin/kiln.js notes <asset> [--clear]` | prints the notes pinned in the app |
| `node bin/kiln.js palette` | writes `out/palette.png` showing every swatch by name |
| `node bin/kiln.js break <asset> [on\|off] --material=wood --pieces=16` | makes an item breakable (or not): the build cuts it into pieces a game can knock apart |
| `node bin/kiln.js surface <id>` | bakes a tiling texture set from `surfaces/<id>.surface.kiln.js`: colour, normal, roughness, height, occlusion, per variant and size, with a contract, a review and a contact sheet |
| `node bin/kiln.js surface-look <id>` | renders a surface's sheet again from its last bake |
| `node bin/kiln.js decals <id>` | builds a decal atlas from `surfaces/<id>.decals.kiln.js`, with a contract of named rects |
| `node bin/kiln.js surface-export <id\|all> <folder> --size=512` | copies a set or decal sheet, its contract and `kiln-surface.js` into a game |

**Views:** `3/4`, `front`, `side`, `top`, `back`, `low`, `wire`, `silhouette`, `parts`, `close`, and for breakable items `cracks` and `pieces`. `view@f` aims at fraction *f* of the height with 3× zoom; `view@fxz` sets zoom *z*.

**MCP server:** `mcp/server.js` exposes the same commands as tools for any MCP client on this computer and keeps the renderer warm. See `mcp/README.md` for how to register it.

## Asset files

```js
// assets/torch.kiln.js
export const meta = { name: 'torch', budget: 400, origin: 'grip' };
export default ({ cyl, lathe, part, fx }) => [
  part('handle', cyl(0.03, 0.5, { seg: 8 }), { swatch: 'wood', detail: 'woodgrain' }),
  part('cup', lathe([[0.03, 0.46], [0.07, 0.52], [0.06, 0.6]], { seg: 8 }), { swatch: 'iron', finish: 'metal' }),
  fx('fire', { at: [0, 0.6, 0], size: 0.2 }),
];
```

**Conventions:**

- Units are metres, +Y is up, and the model faces +Z. Angles are in degrees.
- Box, cylinder, cone, lathe, extrude and slab shapes stand on y = 0. Sphere, torus and capsule shapes are centred on the origin.
- `meta.origin` is `'base'` (stands on y = 0, centred) or `'grip'` (a held prop whose origin is where the hand holds it).
- `meta.ref` is a reference GLB to compare against. `meta.style = 'voxel'` with `meta.voxel = <cube size>` rebuilds the whole asset from cubes.
- An asset can import another and change it: see `assets/staff_ember.kiln.js`.

**Constructors:**

| Constructor | What it makes |
|---|---|
| `box(w, h, d, { round })` | a box, with rounded edges if `round` is set |
| `cyl(r, h, { r2, seg, round })` | a cylinder; `r2` sets a different top radius |
| `cone(r, h)`, `sphere(r)`, `capsule(r, h)`, `torus(R, r)` | the basic solids |
| `lathe([[r, y]...], { seg, round, closed })` | a shape spun around the Y axis from a side profile |
| `extrude([[x, z]...], h, { round, scaleTop, twist })` | a floor-plan outline pushed upward |
| `slab([[x, y]...], d, { round, bevel })` | a front-view outline given thickness, for blades, signs and planks |
| `sweep(path, { profile, sides, scale(t), twist })` | a cross-section swept along a path, for horns, claws, handles and rope |
| `arc(cx, cy, r, a0, a1, n)` | the points of an arc, to use as a sweep path |
| `hull(...)`, `union(...)` | the convex hull of shapes; several shapes merged |
| `parts.*` | reusable pieces (gem, hoop band, rivets and more): see `src/parts.js` |

**Shape methods:**

- **Placement:** `.at(x, y, z)`, `.rot(x, y, z)`, `.scale()`, `.mirror('x')`, `.sym('x')` (the shape plus its mirror image), `.sit()`
- **Booleans:** `.add()`, `.cut()`, `.keep()`, `.hull()`
- **Repetition:** `.array(n, dx, dy, dz)`, `.radial(n)`
- **Deformation:** `.refine(n)`, `.soften()`, `.bend(deg)`, `.taper(s)`, `.twist(deg)`, `.bulge(a)`, `.warp(fn)`. Refine before bending so there are enough vertices.
- **Queries:** `.bounds()`, `.size()`, `.tris`

**Part options:** `part(name, shape, { ... })`

| Option | Meaning |
|---|---|
| `swatch` | palette colour name; run `kiln palette` to see them |
| `grad` | `'part'` (default), `'asset'`, `'flat'`, or `[from, to]` to use part of the swatch's gradient |
| `gradAxis` | direction the gradient runs: `'y'` (default), `'x'`, `'z'`, a vector, or `'radial'` |
| `paint` | extra colours on the same mesh: `{ swatch, band: [h0, h1] }` for a height band, or `{ swatch, where: (f) => ... }` per triangle |
| `detail`, `detailSize` | a surface pattern: `woodgrain`, `planks`, `bark`, `stone`, `brushed`, `hammered`, `weave`, `leather`, `scales` |
| `finish` | how the surface reacts to light: `standard`, `matte`, `satin`, `glossy`, `metal`, `polished`, `chrome`, `pearl`, `gem`, `glass`, `glow`, `ember` |
| `smooth` | crease angle; edges sharper than this stay hard |
| `under` | how much faces pointing straight down darken (the dark underside line) |
| `voxel` | cube size in metres; rebuilds this part from cubes |

**Effects:** `fx(type, { at, size, color, rate, intensity, random, count })` with type `fire`, `smolder`, `sparkle`, `glow` or `smoke`.

- The GLB stores each effect's position and settings.
- The moving effect is drawn by `src/fx/runtime.js`, one file a Three.js game can copy: `attachFx(gltf.scene)` then `fx.update(dt)` each frame.
- Reflective finishes need an environment in the scene. `src/fx/env.js` provides the one the app uses.

## Surfaces: textures from code

Kiln also makes tiling texture sets and decal sheets, the same way it makes models: a short code file, a build, a contract, a review and a contact sheet. `SURFACES.md` has the whole format.

```js
// surfaces/sand.surface.kiln.js
export const meta = { name: 'sand', tile: 6, sizes: [1024, 512], variants: 3, seed: 21, rotate: false };
export const palette = { crest: '#fed89c', light: '#f9bf7a', base: '#f2a262', trough: '#e08a68', shadow: '#c97886' };
export default ({ noise, ripples, ramp }) => {
  const rip = ripples({ count: 16, dir: [1, 0], asym: 0.8 }).cache();
  return { layers: [{ color: ramp(rip.steps(4, 0.75), ['trough', 'base', 'light', 'crest']), height: rip.sub(0.5).mul(0.03), rough: 0.9 }],
           shade: { cavity: 'shadow', crest: 'crest', amount: 0.3 } };
};
```

- **Recipes** are layers of seeded operators: noise, cells, cracks, strata, ripples, pebbles and leaves, weave, scratches, warps, masks and blends, coloured from a named palette. Each operator repeats exactly once per tile, so every set tiles with no seam by construction.
- **A bake** (`kiln surface <id>`) writes colour, normal, roughness, height, occlusion and a packed `orh` map per variant and size, as WebP and PNG, to `out/surfaces/<id>/`. The contract gives the tile size in metres, the palette, the variants with their mean colours, and usage code. It runs in Node with no GPU.
- **The review** scores the seam at the tile edge, how visible the repeat is from above and at a grazing angle, pixel noise, contrast, normal strength and palette fit against a reference picture.
- **The sheet** shows the set on a sphere, on a plane, and tiled 6 x 6 at a chase-camera angle with plain tiling beside stochastic tiling, all in low golden light.
- **In a game**, `runtime/kiln-surface.js` adds stochastic hex tiling (no visible repeat), distance fade and a detail mode that keeps the game's own colours, to any MeshStandardMaterial.
- **Decal sheets** (`kiln decals <id>`) pack scratches, dirt smears, mud splats, skid marks, cracks, stains and SVG logos into one atlas with named rects.
- **Not built:** baking wear onto a model's own texture. `ROADMAP.md` says what blocks it.

## Breakable items

Any item can be built breakable: `export const breakable = { material: 'ceramic', pieces: 14 }` in its code, the Break button in the app, or `kiln break <asset>`. Settings chosen in the app or on the command line live in `assets/<id>.break.json` and override the code.

- **Build** (`src/fracture.js`): every part is cut into solid pieces with a real inside face, and every crack between two pieces is recorded with its place, size and strength. The material decides the pattern: shards for ceramic and glass, chunks for stone, splinters along the grain for wood, a few panels for metal. Pieces and cracks travel in the same `.glb`, as a second scene the intact model never shows.
- **In a game** (`runtime/kiln-break.js`, copied by `kiln export`): `kilnBreak.hit(model, { point, direction, force })` opens the cracks the hit is strong enough for. Pieces round the hit fly off; whatever is left with nothing under it falls as one chunk and breaks again where it lands. Each crack puffs dust where it opens. `shatter`, `repair`, and `burst` (break a copy at any place, for games that draw props as instances) are in the file's header.
- **Physics:** pass your Rapier world (`kilnBreak.setup({ scene, rapier: RAPIER, world })`) and the pieces are bodies in it. Without one, built-in light bodies land on the ground only.
- **Try it:** the Break button on any item, or the smallest complete example at `http://localhost:5191/break/?id=vase` (`viewer/break/break.js`).

## How colour works

All assets share one 512×512 atlas in `src/palette.js`: a grid of vertical gradients, light at the top and dark at the bottom. A part's UVs land inside its swatch according to height, so shading comes from the texture and plain parts share one material. Parts with a `detail` or a non-standard `finish` get their own material. Add new swatches at the end of the list so existing assets keep their slots.

## Match tests

A match test is a KayKit asset rebuilt in Kiln and scored against the original: outline overlap from the front, side and top, plus triangle economy.

| Asset | Ours | KayKit | Match score |
|---|---|---|---|
| `barrel` | 340 tris | 240 | 95 / 100 |
| `staff` | 778 tris | 440 | see `build staff` |
