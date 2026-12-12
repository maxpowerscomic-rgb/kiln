# Kiln modelling cheat sheet

Everything a modelling agent needs to write an asset. It is given to the agent in its prompt so it does not have to read the source.

An asset file is a program: Kiln runs it with the user's permissions when it builds it. Write only modelling code (shapes, parts, maths). Never read or write files, start processes or use the network from an asset. Building a `.kiln.js` from someone else is running their code.

## File shape

```js
// assets/<id>.kiln.js
export const meta = { name: '<id>', budget: 600, origin: 'base' };   // origin: 'base' (stands on y=0) or 'grip' (held: origin at the hand)
export default ({ box, cyl, cone, sphere, capsule, torus, lathe, extrude, slab, sweep, arc, hull, union, part, fx, anchor, parts }, options) => [
  part('name', shape, { swatch: 'wood' }),
  fx('fire', { at: [0, 0.5, 0], size: 0.2 }),
];
```

A base-origin asset off y = 0 fails the build unless declared: `meta.ground: { offset: 0.05, why: 'wheels ride on rails' }` (metres, negative is sunk).

Units are metres. +Y is up. The model faces +Z. Angles are degrees. `meta.style = 'voxel'` with `meta.voxel = 0.02` rebuilds everything from cubes. `meta.style = 'toon'` renders it cel-shaded with ink outlines (see the style guide).

## Shapes

- `box(w, h, d, { round })`, `cyl(r, h, { r2, seg, round })`, `cone(r, h, { seg })`: stand on y = 0, centred on X/Z.
- `sphere(r, { seg })`, `capsule(r, h)`, `torus(R, r, { seg, tube })`: centred on the origin.
- `lathe([[radius, y], ...], { seg, round, closed })`: spin a side profile around Y. An open profile closes to the axis. `closed: true` for rings that do not touch the axis.
- `extrude([[x, z], ...], h, { round, scaleTop, twist })`: push a floor-plan outline up.
- `slab([[x, y], ...], depth, { round, bevel })`: a front-view outline given thickness along Z, centred. Use for blades, signs, planks.
- `sweep(path, { profile, sides, scale: (t) => n or [u, v], twist })`: a cross-section along `[[x,y,z], ...]`. `profile` is a radius or a 2D polygon. Scale 0 at an end makes a point.
- `arc(cx, cy, r, a0, a1, n)`: points of an arc in the XY plane, for sweep paths.
- `hull(a, b, ...)`, `union(a, b, ...)`.
- `blob([items], { smooth, detail })`: soft shapes that MELT into each other with smooth joins, for anything organic (bushes, rocks, creatures, a trunk flaring into roots, a nose into a face). Items, positions in metres: `{ ball: [x, y, z, r] }`, `{ egg: [x, y, z, rx, ry, rz] }`, `{ pill: [[x1,y1,z1], [x2,y2,z2], r1, r2] }` (tapered capsule), `{ box: [x, y, z, w, h, d, round] }`; add `cut: true` to carve softly. `smooth` is how far the melt reaches (0.05 to 0.2 m); `detail` is the edge length (default size / 28). Use one blob per organic mass instead of many overlapping spheres: overlaps draw outlines inside the shape and band unevenly. Any item can carry its own `smooth` (fingers about 0.008 so they stay apart, shoulders and hips 0.04 to 0.06). The grid sizes itself to the thinnest item, and the result is reduced to `tris` triangles (default 2000), so fine fingers cost nothing extra.
- **A character's or creature's skin is ONE blob** (static creatures, statues, anything not rigged; a character that must be rigged and animated uses `parts.humanoid`, see Characters). Torso, neck, head, arms, hands with fingers, legs and feet all go in the same `blob`, so every joint melts into the next like a real body. Separate parts are only for other materials or genuinely separate things: eyes, teeth, mouth, clothing, belts, armour, hair, held props. Never build skin from separate lathe, sweep, cylinder and box parts: each one gets its own seam and outline, and limbs look screwed on. Space fingers at least 2.4 times their radius apart, centre to centre.
- **Hands and feet are never plain boxes.** A cartoon hand, inside the body's blob: an `egg` palm, 3 or 4 `pill` fingers spread and slightly curled, and a shorter `pill` thumb set lower on the inner side, `smooth` about a third of a finger's radius. Make fingers about 0.35 to 0.45 of the hand's length and thick enough to read (radius at least 2% of the character's height). A foot is a blob too: an `egg` sole with a rounded toe end, plus 2 or 3 `ball` toes or claws for bare creature feet.
- `parts.*`: ready-made pieces, all options optional. Shapes: `parts.gem({ r, cut: 'brilliant'|'octahedron'|'emerald'|'cabochon'|'lens' })`, `crystalCluster({ r, h, n })`, `hoopBand({ r, h, thick, seg })`, `stud({ r, style })`, `rivetRing({ r, n, size, face: 'out'|'up' })`, `shieldBoss({ r, style: 'dome'|'spike' })`, `chainLink`, `chain({ n, len })`, `plank({ w, h, t, top })`, `plankRow({ n, w, h, t, gap })`, `wrap({ r, len })` (grip binding), `handle({ r, len, ribs })`, `pommel({ r, style: 'ball'|'disc'|'point'|'cap' })`, `crossguard({ w, h, d, curl })`, `blade({ len, w, t, style: 'straight'|'leaf'|'falchion', section: 'flat'|'diamond', fuller })`, `ropeCoil({ r, thick, turns })`. Part lists: `parts.bottle({ name, at, r, h, style, liquid })`, `parts.candle({ name, at, r, h, lit })`. `parts.look('wood'|'iron'|'steel'|'gold'|'leather'|'gem'|...)` returns ready part options. Exact origins are in the doc comments of `src/parts.js`.

Round things use `seg: 8` to `12`. Hard facets: `smooth: 20`. Rounded forms: `smooth: 60` or more.

## Shape methods (each returns a new shape)

`.at(x,y,z)` `.rot(x,y,z)` `.scale(s | x,y,z)` `.mirror('x')` `.sym('x')` (shape plus mirror) `.sit()` (rest on y=0)
`.add(...)` `.cut(...)` `.keep(other)` `.hull(...)` `.array(n, dx,dy,dz)` `.radial(n)` (copies around Y; offset first)
`.refine(n)` `.soften(n)` `.bend(deg)` `.taper(top)` `.twist(deg)` `.bulge(amount)` `.warp((x,y,z) => [x,y,z])` (refine before bending)
`.bevel(r)` (rounds hard edges to about r metres; costs triangles, hero props only) `.breakup({ amount, facets, depth, budget })` (breaks up big flat rock faces)
`.bounds()` → `{min, max}`, `.size()`, `.tris`

## part(name, shape, options)

| Option | Values |
|---|---|
| `swatch` | wood_light, wood, wood_dark, wood_red, iron, steel, iron_dark, gold, brass, copper, stone_light, stone, stone_dark, slate, skin_light, skin, skin_tan, skin_dark, red, crimson, orange, yellow, green, forest, teal, blue, navy, purple, violet, pink, white, black, leather, leather_dark, cream, grey, leaf, leaf_dark, moss, bark, sand, dirt, water, glow_cyan, glow_violet, glow_gold, glow_green, bone, rope, hay, gem_lime, gem_ruby, gem_sapphire, gem_amethyst |
| `grad` | `'part'` (light top to dark bottom, default), `'asset'`, `'flat'`, or `[from, to]` in 0..1 to use part of the gradient |
| `gradAxis` | `'y'` (default), `'x'`, `'z'`, `[x,y,z]`, `'radial'` |
| `paint` | `[{ swatch, band: [h0, h1] }]` height bands (0 bottom, 1 top), or `{ swatch, where: (f) => bool }` per triangle with `f = {x,y,z,nx,ny,nz,h}`, or projected from a side with crisp edges (stripes, emblems, numbers): `{ swatch, project: 'front'\|'back'\|'left'\|'right'\|'side'\|'top', shapes: [{ rect: [cx, cy, w, h] }, { circle: [cx, cy, r, sides] }, { stripe: [cy, h] }, { poly: [[x, y], ...] }] }`, metres as seen from that side. Later rules win |
| `bevel` | metres: rounds the part's hard edges (same as `.bevel(r)`) |
| `detail`, `detailSize` | woodgrain, planks, bark, stone, brushed, hammered, weave, leather, scales; metres per repeat (default 0.25). Not with `paint`. Grain and plank lines always run along the part's height (Y) and cannot be rotated; for horizontal grain, use separate plank parts instead. |
| `finish` | standard, matte, satin, glossy, metal, polished, chrome, pearl, gem, glass, glow, ember |
| `smooth` | crease angle in degrees (default 35) |
| `under` | 0..1 darkening of downward faces (default 0.8) |
| `voxel` | cube size in metres for this part |
| `material` | how the part breaks in a breakable item: ceramic, glass, stone, wood, metal, soft, fixed (see Breakable items) |

Each swatch is a vertical gradient, light at the top. Part names must be unique. Unknown options are ignored and reported as warnings; never invent one.

## Options: the knobs an asset exposes

```js
export const options = {
  bumper: { label: 'Front bumper', on: 'front_bumper', choices: ['classic', 'sport', 'offroad'], default: 'classic' },
  wheel_size: { label: 'Wheel size', on: ['wheel_left', 'wheel_right'], min: 0.36, max: 0.5, step: 0.01, default: 0.43 },
};
export default ({ box, part }, o) => [ part('front_bumper', o.bumper === 'sport' ? sportShape : classicShape, { swatch: 'black' }) ];
```

- The chosen values arrive as the second argument (`o.bumper`, `o.wheel_size`). `on` names the part or parts the option changes, so the app can show the option on that part.
- Give every asset 2 to 6 options: the places where real examples of the object differ (one part's shape, a size, the main colour, an add-on). Each choice must look clearly different. Never make an option of something every example shares.
- Variants are free: `node bin/kiln.js variants <id> --n=6` builds random combinations, `choices <id> <option>` builds one model per choice, `set <id> key=value` keeps a choice. No AI is involved.

## Moving parts and attachment points

- `joint` on a part makes it movable in games: `part('lid', shape, { swatch: 'wood', joint: { type: 'hinge', pivot: [0, 0.6, -0.5], axis: [1, 0, 0], range: [0, -100] } })`.
  - `hinge`: turns about `axis` through `pivot`, `range` in degrees (doors, lids, levers, jaws). `spin`: turns freely (wheels, fans, propellers). `slide`: moves along `axis`, `range` in metres (drawers, pistons).
  - Each thing that moves on its own is its own part (four wheels are four parts, not one `.sym()`). Put the pivot on the real hinge line. Check the direction: the turn follows the right-hand rule about `axis`.
  - A part that opens should reveal something: cut a hollow behind it (`.cut(box)`) and put a simple interior there.
  - Containers are hollow. A chest, box, crate, drawer, pot or cabin is walls around a space: cut the inside out and leave walls 3 to 8% of the width thick. Its lid or door is a shell too (an arched lid is hollow underneath), never a solid block. Contents sit low inside and must not fill the space.
  - Parts fixed to another part say so with `rides`: `part('lid_bands', shape, { swatch: 'iron', rides: 'lid' })`. They then move with it and form one group in the model, so one clip opens the lid and its bands. Never copy the other part's `joint` onto them. A rider can have its own `joint` too (a latch that turns on a lid that opens).
  - The view `open` renders everything fully opened from above; include it when you build so you can see the inside.
  - The model file carries a ready clip per moving part (`open:<part>`, `spin:<part>`, `slide:<part>`) that any engine can play.
- `anchor('hand_right', [x, y, z], { rot: [0, 90, 0] })` in the returned list marks a named point for games: where a hand grips, a muzzle fires, a rider sits, a light shines.
- Every build writes `out/<id>.contract.json`: size, axes, parts with bounds, joints, anchors, options and ready usage code. `node bin/kiln.js contract <id>` prints it; `export <id> <folder>` copies the model, the contract, the source and `kiln-runtime.js` into a game.

## Characters: rest pose and rig (rigid parts)

**Rest pose rule, for every character and creature:** A-pose (arms hanging down and out, about 30 to 50 degrees from straight down, never a T-pose or arms at the sides), facing +Z, origin on the ground between the feet (the soles touch y = 0), and left and right named from the character's own point of view: its left hand is on +X. Name sides `_left` / `_right` in part names (`arm_left`, `shoe_right`).

**Body kit, for any character that must be rigged and animated:** `const body = parts.humanoid({ height: 1.75, headRatio: 0.135, bulk: 1, armAngle: 40, sleeves: 'short'|'long'|'none', ears: 'round'|'pointy'|'none', face: true, swatch: { skin, top, bottom, feet, eyes }, seg: 12, clips: true, skinning: 'smooth' })`, all optional (also `neck arm forearm hand thigh shin foot shoulders hips` as shares of height). It brings its own 22-bone humanoid rig (no `meta.rig`); return `[...body.parts, ...]`. `clips: true` adds idle, walk, run, jump, hit, death, attack, wave fitted to its proportions (`{ only: ['walk'], held: true }`). Accessories follow a bone and sit at named points: `part('sword', blade.at(...body.joints.grip_r), { swatch: 'steel', bone: 'hand_r' })` (`grip_l`, `head_top`, ...); anchors `hand_left`, `hand_right`, `head_top` come with it. `skinning: 'smooth'` bends elbows and knees softly (default rigid). Build with `kiln build <id> --rig`; look at the motion with `kiln motion <id> --quick` (no browser). Cartoon heads: `headRatio` 0.25 to 0.3.

A character built from separate rigid pieces can be exported skinned: one bone per moving piece, each part following exactly one bone at weight 1 (it turns, it never bends).

- Bones use the humanoid names `root, hips, spine, chest, neck, head, shoulder_l, upper_arm_l, forearm_l, hand_l, upper_leg_l, lower_leg_l, foot_l, toe_l` (and `_r`). Leave out any the character has no part for; children hang from the nearest bone that exists. Bones rest unrotated, so a clip turns a bone about the asset's own axes.
- Most of it is derived: a part with a `joint` becomes a bone on its pivot, named from the part (`head` -> head, `arm_left` -> upper_arm_l, `leg_right` -> upper_leg_r, `shoe_left` -> foot_l). Parts that `rides` it follow it. A part can name its bone with `bone: 'hand_l'`; parts nothing claims follow the default bone (else `root`).
- Declare the rest in `meta.rig` (or `assets/<id>.rig.json` beside the asset, which wins):
  ```js
  export const meta = { name: 'buddy', rig: {
    bones: { hips: { at: [0, 0.28, 0] }, spine: { at: [0, 0.34, 0] },
      hand_l: { at: [0.345, 0.325, 0.055], parts: ['hand_left'], mirror: true },   // mirror: also hand_r at -x, hand_right
      foot_l: { at: [0.155, 0.13, 0.02], parts: ['shoe_left', 'sole_left'], mirror: true } },
    default: 'spine', anchors: { neck: 'spine' }, rootMotion: 'in-place' } };
  ```
  `at` is where the bone turns (shoulder, wrist, ankle, the base of the neck). `part: 'arm_left'` puts a bone on that part's joint pivot instead. A bone outside the humanoid set needs `parent`.
- `node bin/kiln.js build <id> --rig` writes `out/<id>.rig.glb` (one skin, the bones, every part a skinned mesh), `<id>.rig.contract.json` (with a `rig` block: bones, hierarchy, rest transforms, `skinning: 'rigid'`, clips, each anchor's bone, root motion) and `<id>.rig.report.json`. The plain `out/<id>.glb` is not touched. The report checks: weights sum to 1, one bone per vertex, no loops, rest pose matches the mesh, on the ground, origin between the feet, left on +X, arms in an A-pose.
- `npm run rig-check -- out/<id>.rig.glb` loads it in Three.js with a skeleton drawn over it, turns each bone and says which parts moved.

## Clips: keyframe animation for rigged characters

Clips sit beside the rig, in `meta.rig.clips` or the `"clips"` block of `assets/<id>.rig.json`. A clip is bone turns at times, in degrees about the asset's own axes from the rest pose (bones rest unrotated). Example: `tb_buddy`'s wave (its real tracks, plus a `spine.pos` line to show a move):

```json
"wave": {
  "duration": 2.0, "loop": true, "trail": "hand_r",
  "phases": { "raise": [0, 0.35], "wave": [0.35, 1.35], "lower": [1.35, 1.7], "rest": [1.7, 2.0] },
  "tracks": {
    "upper_arm_r": [[0, { "z": 0 }], [0.3, { "x": 22, "z": -97 }], [0.42, { "x": 22, "z": -88 }, "easeOut"],
                    [0.6, { "x": 22, "z": -76 }], [0.85, { "x": 22, "z": -90 }], [1.1, { "x": 22, "z": -76 }],
                    [1.35, { "x": 22, "z": -88 }], [1.7, { "z": 0 }]],
    "hand_r":      [[0.3, { "z": 0 }], [0.475, { "z": 35 }], [0.725, { "z": -30 }], [0.975, { "z": 35 }], [1.225, { "z": -30 }], [1.45, { "z": 0 }]],
    "head":        [[0, { "z": 0 }], [0.4, { "x": 4, "z": -7 }], [1.35, { "x": 4, "z": -7 }], [1.75, { "z": 0 }]],
    "spine.pos":   [[0, { "y": 0 }], [1.0, { "y": 0.006 }]]
  }
}
```

- A key is `[seconds, { x, y, z }, ease]`; a missing axis is 0 (rest). The ease shapes the way **into** that key: `linear`, `step`, `easeIn`, `easeOut`, `easeInOut` (the default; a clip can set `"ease"`), `sine` (breathing), `easeOutBack` (passes and settles), `easeInBack`.
- `"<bone>"` turns (degrees, Euler order `XYZ` like `THREE.Euler`; a clip can set `"order"`). With one axis per key the order does not matter. Signs follow the right-hand rule: `z` positive turns counter-clockwise seen from the front, so `upper_arm_l` z+ and `upper_arm_r` z- raise the arms out to the side; `x` positive tips the top of a bone forward (+Z) and a hanging limb backward; `foot_*` x+ points the toe down.
- `"<bone>.pos"` moves a bone in metres from its rest position (`spine.pos` y for breathing, `hips.pos` y for a hop). With `rootMotion: "in-place"` a track on `root` is skipped: the game moves the model.
- `loop` (default true): if the last key is before `duration`, the clip goes back to its first key at `duration`, so it loops without a jump. A track for a bone the rig does not have is skipped with a warning, so one clip can serve characters with different bones.
- `phases` (named time spans) and `trail` (a bone) only feed the motion sheet.
- Baked at 30 frames a second (`"fps"`) into glTF animations with LINEAR sampling, one channel per bone, in `out/<id>.rig.glb` only (the plain build never has them). The contract's `rig.clips` lists name, duration, loop and bones; `kiln inspect` lists each clip with its duration.
- `node bin/kiln.js motion <id> [clip]` (or `npm run motion -- <id>`) rebuilds the rig model and writes `out/<id>.<clip>.motion.png` for each clip: frames at even times from the front, side and 3/4 with times in ms, phase bars, a motion trail and speed strip, and checks (closest arm to head, lowest point, last frame against first, the mixer run past the end). Look at it. Big heads and short arms: keep a raised hand out to the side and a little forward (`x` on the upper arm), and check the arm-to-head line stays green.
- In a game: `kiln.play(model, 'wave')` and `kiln.update(dt)` each frame (cross-fades from the clip before), or `new THREE.AnimationMixer(model).clipAction(THREE.AnimationClip.findByName(model.animations, 'wave')).play()`.

## States: named presets a game can switch between

```js
export const states = {
  off:     { glow: { headlights: 0, taillights: 0.2 } },
  on:      { glow: { headlights: 1, taillights: 0.6 } },
  driving: { glow: { headlights: 1, taillights: 0.6 }, spin: { wheel_front_left: 3, wheel_front_right: 3 } },
  open:    { joints: { lid: 1 } },
  wrecked: { options: { damage: 'wrecked' }, glow: { headlights: 0 } },
};
```

- `joints` { part: 0 to 1 } how far a moving part is open. `spin` { part: turns per second }. `glow` { part: 0 to 3 } brightness of a part with the glow finish (0 is off). `hide` [parts]. `options` { key: value } a different shape, built as its own model file.
- Give an asset 2 to 5 states when it would have them in a game (a lamp: off, on; a chest: closed, open, looted; a vehicle: off, on, driving, braking, wrecked; a door: closed, open, locked). A vase or a rock has none: leave `states` out.
- A game switches with `kiln.state(model, 'braking')`.

## Breakable items

```js
export const breakable = { material: 'ceramic', pieces: 14 };   // or just: export const breakable = true;
```

- Only add `breakable` when the request asks for something that breaks. The build then cuts every part into solid pieces and records the cracks between them; a game breaks the item where it is hit, with dust at each crack and physics on the pieces.
- `material` is how it breaks: `ceramic` and `glass` into shards, `stone` into chunks, `wood` into splinters along the grain, `metal` into a few big panels, `soft` not at all (cloth, rope and leaves come away whole). `pieces` is roughly how many for the whole item (4 to 40).
- One part can differ: `part('pane', shape, { swatch: 'water', finish: 'glass', material: 'glass' })`. `material: 'fixed'` is a part that never breaks or moves (a plinth, a post set in the ground). A part with no `material` is judged by its swatch (wood, iron, stone, leaf, rope), else takes the item's.
- Model it the way it should break. Hollow things are hollow: a vase with a real wall breaks into shards, a solid one into lumps. Planks that should come apart as planks are separate parts.
- Look at the result with the views `cracks` (the pieces in place, one colour each) and `pieces` (pulled apart): `--views="3/4,cracks,pieces"`.

## fx(type, { at, size, color, rate, intensity, random, count })

Types: `fire`, `smolder`, `sparkle`, `glow`, `smoke`. `at` is `[x, y, z]`. `size` is in metres.

## Commands

- `node bin/kiln.js build <id> --views="3/4,front,side,back,top" --cell=300` builds and renders `out/<id>.sheet.png`. Read that image.
- Views: `3/4 front side top back low wire silhouette parts`, and for breakable items `cracks pieces`. `view@f` aims at fraction f of the height with 3× zoom, `view@fxz` with zoom z: `--views="3/4@0.8x3,front@0.2x4"`.
- `node bin/kiln.js look <id> --views=...` re-renders without rebuilding.
- The build also prints measured checks as `defect <code> <part>: ...` lines with numbers. Fix them like warnings; one that says ERROR fails the build.
- The build prints errors and warnings. ERROR lines must be fixed. Fix "share a surface" warnings too: two parts with faces in the same plane flicker in every renderer. A part that sits on another must stand 2 to 5 mm proud of it or be sunk into it, never exactly level; inside a hollow part, cut riders (bands, trim) with the same hollow so nothing pokes through the wall.

## Scale classes

Every asset belongs to one scale class (set `meta.scaleClass`). Real-world sizes decide an object's proportions; the class decides how big it is actually built, so a planet and a sports car can share a scene.

| Class | Built at | Examples |
|---|---|---|
| `handheld` | real size, 0.05 to 1 m | cup, sword, potion, tool |
| `person` | real size, 0.3 to 2.5 m | characters, creatures, animals |
| `prop` | real size, 0.3 to 3 m | furniture, crates, barrels, plants |
| `vehicle` | real size, 2 to 15 m | cars, carts, boats, small aircraft |
| `building` | real size, 4 to 40 m | houses, barns, towers |
| `landmark` | stand-in, 30 to 60 m | castles, stadiums, giant ships and space stations |
| `backdrop` | stand-in, 20 to 50 m | planets, moons, mountains, skylines; meant to be placed far away |

For `landmark` and `backdrop`, keep the researched proportions but scale the whole object down to the stand-in size, and record the real size in `meta.realSize` (metres). Never model at astronomical or kilometre scale.

## Kits

When a request names a kit (`kits/<id>.kit.json`), use its `grid`, `measurements` (wall height and thickness, floor, door size), `palette` and naming exactly. Connectors are anchors: `snap_n|e|s|w` on grid lines at height 0 or a measurement, facing out along their own +Z (`snap_n` faces -Z, `snap_e` +X); `mount_*` anywhere on a surface. `kiln kit check <id>` checks the members.

## Triangle budgets

Small prop 150 to 500. Weapon 300 to 900. Large prop or building piece up to 2000. Set `meta.budget` and stay inside it.

Only when asked for fewer draw calls or triangles: `meta.merge: 'material'` exports static parts that share a material as one node (moving and state parts keep their own; games still find every part by name); `meta.simplify: N` brings the model down to about N triangles, every part by the same share.

## High detail: baked surfaces, drawn detail and the kits

Use these when the style guide or the request asks for high detail. They replace `swatch`, `grad`, `paint` and `detail` on the parts that use them; glowing and glass parts keep `swatch` and `finish`.

**Turn it on in meta:** `detail: 'game' | 'high' | 'hyper'` (triangle ceilings 12 000 / 80 000 / 400 000; texture 1024 / 2048 / 4096), `texture: 2048` to override, `painted: 0..1` (0 realistic, 1 flat hand-painted colour), `relief: 0..2` (strength of baked bumps). Budgets at `high`: prop 3 000 to 10 000, vehicle 18 000 to 26 000, building 30 000 to 60 000. `hyper` is for showpieces, never for a phone game.

**`surf` on a part** bakes a real material onto it, with worn edges and dirt in the crevices worked out from the shape:
`part('door', shape, { surf: 'planks' })` or `{ surf: { type: 'paint', color: '#8c1f2b', wear: 0.2, dirt: 0.4 } }`
- types: plain, plastic, ceramic, bone, paint, metal, iron, gold, bronze, rust, rubber, wood, planks, bark, leaf, stone, rock, marble, brick, blocks, plaster, concrete, tiles, fabric, leather, scales, skin, fur, dirt, sand, snow
- keys: `color`, `color2` (second tone), `size` (metres per feature), `depth` (relief, metres), `rough`, `metal` (0..1), `wear` (0..1 bare edges), `under` (colour under the wear), `dirt` (0..1), `dirtColor`, `top` (0..1 layer on upward faces: snow, moss, dust), `topColor`, `axis` (grain direction), `seed`, `vary`, `tint: true` (a game may recolour it)
- Keep `wear` at 0.1 to 0.2 on clean paint and 0 on black plastic and glass-like parts; more looks diseased. Put the same `surf` on parts that should match.

**`draw(view, shapes, { on, range, wrap })`** stamps flat artwork or grooves onto baked parts. Return it in the list beside the parts.
- view: `'top'` (coordinates [x, z]), `'side'` (both sides, [z, y]), `'left'`, `'right'`, `'front'`, `'back'` ([x, y]). At most 6 views per asset; `'side'` counts as two.
- shapes: `{ poly: [[a, b], ...], color }`, `{ line: [[a, b], ...], color, width }`, `{ rect: [cx, cy, w, h, round] }`, `{ circle: [cx, cy, r], outline }`, `{ text: '27', at: [a, b], size, color, italic, turn }`. Give `groove: 0.006` (metres) instead of or with `color` for a cut line (panel gaps, hatches); `raise` for a raised one.
- `on: ['part', ...]` limits it to those parts (always set it). `range: [from, to]` metres along the view direction keeps it off parts behind. `wrap: true` carries colour over the top of a curved form (use it for colour blocks on fenders).
- Artwork under a wheel arch or other cut-out is lost: place numbers and words on solid surface. Later shapes cover earlier ones.

**Second UV set, wear and relief (opt-in, meta):** `uv2: true | { size, padding }` gives every surface its own patch on a second UV set (TEXCOORD_1) for lightmaps and painting; the palette look is unchanged. `wear: true | { ao, edges, dirt, size }` bakes occlusion, lighter convex edges and crevice dirt on that set: use it on hero props and buildings, `size: 512` for small props. `normals: true | { strength }` (or part `detailNormal: true | { strength }`) adds relief to `detail` patterns: best on stone, hammered and scales.

**Detail kit** (all on `k`): `loft(sections, { sym, steps, seg })` one smooth skin through cross-sections `[{ at, points: [[across, up, 1 = hard crease], ...] }]`, same point count in each; `scatter(on, items, { n, gap, size, where, upright, sink })`; `place(items, at)`; `rough(shape, { amount, size })`; `chisel(shape, { n, depth })`; `rock(size, { seed, facets })`; `tree({ height, crown, spread, foliage, seed })` gives `{ wood, leaves }`; `leaf`, `spray`, `tuft({ blades, height })`; `bricks(w, h, { open })`, `shingles(w, h)`, `boards(w, h, { dir })`, `window(w, h, { panes, arch })` gives `{ frame, glass }`; `stairs(w, n)`; `greebles(w, h, { n })`.

**Cut-out cards** (small thin things as pictures on quads; alpha cut-out `MASK`, double sided, own texture set, solid parts untouched): `card(source, { surf, cross, bend, shade, view })` bakes a fine source flat-on (modelled along +Y, facing +Z; `view: 'side'|'top'` otherwise) and returns a shape for `place`/`scatter`/`part`; source = shape(s), `{ shape, surf }`, `fineSpray({ leaves, length, size, shape: 'oak'|'maple'|'broad'|..., surf, seed })` (veined leaves on a twig) `fineTuft({ blades, height, surf })` or `fineLock({ strands, length, width, spread, curl, ragged, surf })` (a shaggy tapered lock of hair or fur, ragged tip). `cross: 2|3` crossed quads, `bend: 0..1` cupped (4 tris), `shade` darkens toward the base.
- `place`/`scatter` options for cards: `puff: [x,y,z]` (shading normals bend away from that centre, else from each card's up/surface normal), `puffAmount` 0..1, `face` (turn fronts outward, degrees of jitter), `inner` 0..1 (darker toward the centre); `hang` 0..1 (all items, not only cards) turns each item from its surface normal toward straight down: hair, beards, vines, icicles.
- `tree({ cards: true | { surf, variants, leaves, length, size, bend, shape } })` builds foliage from spray cards; `tuft({ cards: true | { surf, cross, shade } })` is one card. meta: `cardTexture` (default 2048), `cardRes` (max px/m, 1600), `cardCutoff` (0.5). `out/<name>.cards.png` shows the atlas on magenta. Lower levels keep fewer, larger cards. See `assets/kit_oak_cards.kiln.js`.

**Rock kit and blends.** Reached as `k.rocks.strata`, `k.rocks.cliff` and `k.blend` (registered 2026-12-08; older assets that import them directly still work).
- `rocks.strata({ size: [w, h, d], beds: 7 | [{ h, hard }], profile: (u) => width share, lean: [x, z], tilt, recess: 0.12, joints: 3, talus, facets, seed, detail: 'game'|'high' })` gives `{ rock, talus }`: one rock of beds (hard ledges proud, soft beds recessed) with facets cut across beds, joints, fallen blocks inside the footprint. Spires, mesas, boulder stacks. See `assets/rr_rock_spire.kiln.js`.
- `rocks.cliff({ width: 40, height: 30, depth, beds: 9, buttresses: 3, alcoves: 2, setback: 0.12, talus: 0.18, joints: 6, step, seed, detail })` gives `{ wall, talus }`: a canyon wall facing +z, x from -width/2 to +width/2. Copies placed `width` apart meet with no step (front lines repeat, erosion wraps, flat end cuts). `step` (metres between front points, default width/55 high, width/40 game) sets the triangle cost: about 28 000 at 40 x 30 m. See `assets/rr_canyon_wall.kiln.js`.
- `blend([a, b, ...], { radius, detail, tris })`: union with a fillet of `radius` metres only where shapes meet; everything farther away stays the original crisp geometry. `detail` is the grid step (default radius / 5); about 1 s and 1 000 to 3 000 triangles per join. See `assets/_blend_test.kiln.js`.
- `breakup: true | { amount, facets, depth, budget }` on `rocks.strata`, `rocks.cliff`, `rocks.hoodoo`, `rock()` and `chisel()` breaks up large flat faces (costs triangles).
- Give rock parts `surf: { type: 'rock', top: 0.85, topColor: '#ecc58c', dirt: 0.6 }` for sand on ledges and dark cracks.
- Rock surface keys (env2): `bands` (colour bands per `size`, default 2.2), `wander` (how far the bands meander, default 1.6), `tileX: P` / `tileZ: P` (the pattern repeats exactly every P metres along X / Z, so copies placed P apart continue the texture: use P = the section length). Use them on rock `surf` of anything that tiles.
- `cliff` also takes `dip` (0.035: how far bed interfaces wave along the wall, as a share of height: beds thicken and thin), `undulate` (0.025: each bed's own in/out swing), `thin` (0.5: how unequal bed thicknesses are) and returns `front(x)` too. Bed layout no longer depends on `step`, so the same seed at a coarser step (corners, end pieces) joins the straight section at its flat ends with no step. Pieces cut from it: corners = two copies, one turned about the apex, each trimmed on the bisector plane (`assets/rr_canyon_corner_out.kiln.js`), an end = `.keep(slab(envelope))` (`rr_canyon_end`), an arch = two back to back cliffs with `.cut(slab(opening))` (`rr_rock_arch`).
- `fine: metres` on a rock `surf` adds a second, fine layer: streaky horizontal erosion ridges and a faint chip pattern at that scale (0.4 to 0.8 for walls, 0.3 to 0.4 for props), bakes into relief and colour; use it with `depth` 0.2 to 0.5 so the normals read at 30 to 70 m. `tileX` / `tileZ` apply to it too.
- `rocks.hoodoo({ width, height, lean: [x, z], waist, cap, seed, tris, facets })` returns a Shape: a lumpy eroded column with a flared foot, pinched waist, bulges and an overhanging caprock (blob of eggs, then chiselled planes). Place with `.at(x, 0, z)`. See `assets/rr_rock_hoodoos.kiln.js`. Keep `tris` at 900 or more for thin stems.
- Snow and ice (no transmission): snow = `surf: { type: 'snow', color: '#f3f7fb', color2: '#bfd2ea', dirt: 0.35, dirtColor: '#8fa8d0' }` on chiselled balls or hulls (blue creeps into the crevices); ice = `surf: { type: 'plain', color: '#a6dcf4', color2: '#3f8fc8', rough: 0.07, dirt: 0.7, dirtColor: '#0f4a88' }` plus an inline finish `{ metallic: 0, roughness: 0.1, clearcoat: 1, clearcoatRoughness: 0.03 }` and `smooth: 15`: opaque, glossy, deep blue in cracks. `gem` finish with a gem swatch also reads as ice or crystal; a finish object may set `emissive` (0.9 makes self-lit facets that still shade).
- Cards: `scatter` on a carrier, one `part` per call (never `union` scatter results, that merges the cards into a solid blob); card sources are lists of shapes (fineTuft returns a mesh source, not shapes). `hang` turns items from the surface normal toward down.
- Shape notes learned the hard way: `box`, `cyl`, `cone`, `lathe` STAND on y = 0 (their base is at the origin, not their centre), so `.at(x, y, z)` puts the base at y. `sweep` profiles are [up, across] (first number is vertical). A `slab` outline is [x, y] with the thickness along Z. A hull of boxes of two sizes is a quick tapered beam or rod. `refineTo(len)` keeps triangle counts under control where `refine(n)` multiplies them by n squared.

**Vehicle kit** (`k.vehicle`, written `v` below). Cars face +Z; decide the wheels first and build round them.
- `v.body(rows)`: the main body from slices `[z, { top, deck, belt, sill, floor, beltX, deckX, waistX, sillX }]`, tail to nose. `deck` may be higher than `top` to raise the edges above the centre line.
- `v.blade(rows, { soft, steps })`: a flowing form with a ridge, for fenders, pods, fins and fairings. rows `[z, { x, y, w, up, down, lean, full, hard }]`: centre line at x, y; half-width w; rise and drop; `full: 1` squares the shoulders so a fender covers its tyre. Start and end with a tiny section to make points.
- `v.arches([F, R], { gap, lip })` gives `{ cut, flares, bolts }`: cut `cut` from whatever covers the wheels. `v.wheels([F, R], { rim })` returns finished wheel parts with the standard names and joints; wheel `{ x, y, z, r, w, rim: 'five'|'mesh'|'disc'|'beadlock'|'steel'|'turbine', tread: 'slick'|'road'|'block'|'mud', dish }`.
- `v.shell(wheels, rows, { gap, lip, proud, inner, creases, hard, liner })`: a one-piece body for fenders that swell out of a single skin. `wheels` is `[F, R]` (as for `v.arches`); rows tail to nose, `[z, { mid, valley, crown, crownX, halfW, shoulder, sill, sillX, floor }]`: `mid` centre-line height, `valley` dip between centre line and crown (default `mid`), `crown` / `crownX` fender crown height and half-width, `halfW` / `shoulder` outer edge, `sill` / `sillX` the rocker. Over a wheel keep `shoulder` above the tyre top and `halfW` at least the tyre's outer face, so the arch is a bite out of a fender, not a gap. Nose and tail: end on tiny sections.
- It returns `{ skin, liners, solid, arches }`: `skin` is the lofted body with arches cut, `liners` the dark wheel tubs (make them their own part, plastic black; they overlap inside the skin), `solid` the uncut skin, `arches` the `v.arches` result (use `arches.flares`, `arches.bolts`). `creases: { shoulder: true, crown: true }` makes those lines hard along the whole length; `hard: [z]` makes a crease across at a station.
- `v.cabin(rows, { side, front, back })` gives `{ frame, glass }` with real window openings; rows `[z, { roof, roofX, baseX, base }]`.
- Fittings: `v.suspension([F, R], { ix, lift })` gives `{ arms, coils }`; `v.shock(a, b)`; `v.turbine({ r, l })` gives `{ core, ribs, petals, pipes, glow }`; `v.seat()`, `v.steering()`, `v.lamp({ r })` gives `{ bezel, lens }`, `v.grille(w, h)`, `v.wing(w, { height, chord })`, `v.exhaust(r, l)`, `v.mirror()`, `v.louvres(w, n)`, `v.tube(points, r)`, `v.both(shape)` (shape plus mirror), `v.join([...])` (many small pieces as one), `v.anchors({ seat, front, top, rear, exhaust, lamp })`.
- A car needs all three sizes of detail: body and fenders; cabin, wing, lamps, pipes; then suspension, bolts, vents, grooves and artwork. Give each car its own outline: change where the mass sits, not only the colour.

```js
// assets/<id>.kiln.js: a complete high-detail car (about 17 000 triangles)
export const meta = { name: '<id>', detail: 'high', budget: 22000, texture: 2048, painted: 0.2, scaleClass: 'vehicle' };
const C = { red: '#c8241f', blue: '#1c58c4', white: '#ece9e2' };
export const options = { paint: { label: 'Paint', on: ['body_shell', 'fenders', 'roof'], choices: ['red', 'blue', 'white'], default: 'red' } };
export default (k, o) => {
  const { box, slab, union, part, draw, vehicle: v } = k, paint = C[o.paint];
  // wheels first: everything else is placed around them. x: half track, y: centre height (= r), z: along the car
  const F = { x: 0.9, y: 0.45, z: 1.4, r: 0.45, w: 0.32, rim: 'five', tread: 'road' }, R = { ...F, z: -1.4, r: 0.5, y: 0.5, w: 0.42 };
  // body: slices from tail (-z) to nose (+z). top/deck/belt/sill are heights, beltX/deckX half-widths
  const hull = v.body([[-2.3, { top: 0.85, belt: 0.72, beltX: 0.5, sill: 0.45 }], [-1.2, { top: 0.95, belt: 0.74, beltX: 0.7, sill: 0.25 }], [0.2, { top: 0.88, belt: 0.64, beltX: 0.8, sill: 0.2 }], [1.4, { top: 0.78, belt: 0.55, beltX: 0.5, sill: 0.24 }], [2.4, { top: 0.5, belt: 0.42, beltX: 0.38, sill: 0.28 }]]);
  // fenders: blades that arc over each wheel. full: 1 squares the shoulders so the tyre is covered
  const fender = (w, z0, z1) => v.blade([[z1, { x: w.x - 0.08, y: w.y, w: 0.04, up: 0.05, down: 0.05 }], [w.z + 0.25, { x: w.x, y: w.y + 0.16, w: w.w * 0.72, up: w.r * 0.95, down: 0.3, full: 1 }], [w.z - 0.25, { x: w.x, y: w.y + 0.16, w: w.w * 0.72, up: w.r * 0.9, down: 0.3, full: 1 }], [z0, { x: w.x - 0.08, y: w.y + 0.05, w: 0.04, up: 0.08, down: 0.08 }]]);
  const ar = v.arches([F, R], { gap: 0.05 }), fenders = v.both(union(fender(F, 0.1, 2.4), fender(R, -2.5, -0.1))).cut(ar.cut);
  const cab = v.cabin([[-1.7, { roof: 0.95, roofX: 0.35, baseX: 0.45, base: 0.8 }], [-0.6, { roof: 1.28, roofX: 0.5, baseX: 0.66, base: 0.78 }], [-0.1, { roof: 1.25, roofX: 0.5, baseX: 0.65, base: 0.78 }], [0.5, { roof: 0.9, roofX: 0.44, baseX: 0.56, base: 0.78 }]], { side: [[[0.2, 0.95], [-0.2, 1.2], [-1.0, 1.12], [-1.2, 0.95]]], front: [[[-0.48, 0.93], [0.48, 0.93], [0.4, 1.18], [-0.4, 1.18]]] });
  const lamps = v.both(slab([[0.14, 0.44], [0.36, 0.47], [0.36, 0.52], [0.15, 0.49]], 0.3).at(0, 0, 2.2)), sus = v.suspension([F, R], { ix: 0.4, lift: 0.25 });
  return [
    part('body_shell', hull.cut(lamps), { surf: { type: 'paint', color: paint, wear: 0.12, dirt: 0.4 }, smooth: 32 }), part('fenders', fenders, { surf: { type: 'paint', color: paint, wear: 0.12, dirt: 0.4 }, smooth: 32 }),
    part('roof', cab.frame, { surf: { type: 'paint', color: paint }, smooth: 32 }), part('windows', cab.glass, { surf: { type: 'plain', color: '#10151c', rough: 0.07, wear: 0 }, smooth: 50 }),
    part('headlights', lamps, { swatch: 'glow_gold', finish: 'glow' }), part('suspension', union(sus.arms, sus.coils), { surf: 'iron' }), part('exhausts', v.both(v.exhaust(0.06, 0.3).at(0.25, 0.4, -2.2)), { surf: 'metal' }),
    ...v.wheels([F, R]),   // tyres, rims, brakes, with the standard names and spin joints
    draw('top', [{ poly: [[-0.15, 2.5], [0.15, 2.5], [0.15, -2.4], [-0.15, -2.4]], color: '#f1ece0' }], { on: ['body_shell', 'roof'] }),   // [x, z]
    draw('side', [{ text: '27', at: [-0.55, 0.48], size: 0.24, color: '#f1ece0', italic: true }, { line: [[0.6, 0.9], [0.6, 0.3]], groove: 0.006, width: 0.009 }], { on: ['fenders', 'body_shell'], wrap: true }),   // [z, y]
    ...v.anchors({ seat: [0.3, 0.4, -0.5], front: [0, 0.9, 1.6], top: [0, 1.3, -0.5], rear: [0, 0.9, -2.2], exhaust: [0, 0.4, -2.5], lamp: [0.25, 0.48, 2.35] }),
  ];
};
```

## Surfaces (tiling textures) and decal sheets

These are separate from models. Recipes live in `surfaces/`, not `assets/`. `SURFACES.md` has the full format.

```js
// surfaces/<id>.surface.kiln.js
export const meta = { name: '<id>', tile: 4, sizes: [1024, 512], variants: 3, seed: 1, bump: 1.4, roughness: 0.85, rotate: true };
export const palette = { light: '#f9d2ae', base: '#f3bc9a', shadow: '#a8627c' };
export default ({ noise, cells, cracks, strata, ripples, pebbles, scratches, weave, warp, blend, mask, ramp }) => ({
  layers: [ { name, mask, opacity, color, height /* metres */, mode: 'add'|'max'|'min'|'set', rough }, ... ],
  shade: { cavity: 'shadow', crest: 'light', amount: 0.4, radius: 0.008 },
});
```

- Operators return fields (0..1). Their numbers are fractions of the tile, and counts and scales are whole numbers per tile.
  - `noise({ scale, octaves, aspect, kind })`
  - `cells({ scale, jitter, out })`, plus `.id`, `.edge`, `.dome` and `.plate` on the same cells
  - `cracks({ scale, width, gaps, levels })`, plus `.id` and `.inside`
  - `strata({ count, warp, sharp })`, plus `.edges()` and `.ledge()`
  - `ripples({ count, dir, asym })`
  - `pebbles({ count, size, round, shape: 'stone'|'leaf', where })`, plus `.mask` and `.id`
  - `scratches({ count, length, width, angle, spread })`
  - `weave({ count })`
- Field methods: `.add .sub .mul .max .min .mix .invert .pow .clamp .remap .range .threshold .band .steps(n, soft) .warp .repeat .blur .norm .cache`. `.cache()` any field that two layers read.
- Colour: a palette name, `#hex`, or `ramp(field, ['shadow', 'base', 'light'])`, with `.mix`, `.shade` and `.vary`.
- Stylised, not photographic: big shapes, `steps()` on tone, coloured cavities through `shade`, no fine noise as the main detail. Heights are in real metres.
- `node bin/kiln.js surface <id> --sizes=512 --variants=1` for a quick look. Read `out/surfaces/<id>/<id>.sheet.png`. Fix seams and repeats before anything else.
- Decal sheets (`surfaces/<id>.decals.kiln.js`): `(d) => [ d.scratches(name, { px, metres, ... }), d.smear, d.splat, d.skid({ tile, fade }), d.crack, d.stain, d.logo({ svg }) ]`, built with `node bin/kiln.js decals <id>`.

## Keep parts the same: locks

- `node bin/kiln.js lock <id> <part> ...` (or `all`) when a part is right; `lock <id>` lists locks. Later builds use that exact part, at every detail level, whatever the code says, and put it back if the code drops it. A build warning "is locked" means your edit to it had no effect.
- To change it on purpose: edit, then `lock <id> <part> --update`, or `unlock <id> <part>`.
- If locked parts do not fit a level's budget the build FAILS with "N triangles short" and changes nothing. You decide: raise `meta.budget`, take N triangles out of unlocked parts, or unlock.
- Cannot be locked (refused with the reason): cards, scattered copies, some bent parts, `paint` with `where:`. On baked assets shape and material stay fixed, but the shared texture may be laid out anew.
- A rebuild also warns when a part, anchor, joint, option or state the last contract listed is gone. Restore it, or tell the user.

## Wear: preview, test one part, then bake

1. `wear <id> --edges=0.6 --dirt=0.4 --ao=1 [--views=3/4,front]`: clean, light, medium, heavy and your values in `out/<id>.wear-preview.png`, about 2 s, no bake. No grain, scratches or shine.
2. `patch <id> <part> [--view=front]`: that part baked at final size (real chips), `out/<id>.patch-<part>.png`, with the time it took and a rough estimate for the whole asset. Make a rim its own part to test it alone.
3. Set the values (`meta.wear`, or a part's `surf: { wear, dirt }`) and build once.

Repaints are cheap: dirt and edge maps are kept while shape and layout stay the same, so changing only colours redraws colour alone, for `meta.wear` and `surf` alike.

## Compare exports: what moved

`diff old.glb new.glb [--json]` names every part that moved, resized, reshaped, appeared or vanished, in mm, at every detail level. Copy the old GLB aside before you rebuild. Run it before saying "nothing else changed". `compare a.glb b.glb` puts models side by side in a picture.

## Families: one body, many members

For a crew or any set that shares a type or style: build the common parts from one helper module so they are identical, give each member `meta.family: '<name>'`, then `family <name> [id ...]`. Each distinct part that two or more members use ships once in `out/family/<name>/<name>.family.glb`; each member's `<id>.diff.glb` holds only its own parts, skeleton, clips and placement. Detail levels and break pieces are shared too. `--rig` does the skinned models. A part matches when shape, colours, material and contract data (joint, bone) match; where it sits does not matter, except that skinned parts must also have their bones in the same place. Parts of assets with baked surfaces rarely match, because each asset has its own texture. Games load members with `runtime/kiln-family.js`.

## Detail levels, collision and other meta fields

- `meta.lods: [0.4, 0.12]` exports lighter levels at those triangle shares (high and hyper detail get levels by default; `false` for none). `build <id> --lods` shows them on the sheet.
- `meta.collision = { shape: 'box'|'capsule'|'cylinder'|'sphere'|'convex', size, centre, intent: 'static'|'dynamic'|'character'|'trigger' }` declares the proxy; without it one is derived.
- `build <id> --contract-rig` adds the rig block to the plain model's contract. `--timings` prints stage times, `--graph` the dependency graph, and `KILN_INCREMENTAL=1` before a build reuses unchanged work.
- Rigged characters: `build <id> --rig --skinning=smooth` bends one-piece skins smoothly (or `skinning: 'smooth'` in the rig); `--borrow` adds clips from a local KayKit pack if the user has one. Look with `motion <id> [clip] --quick`, `motion <id> --pose=...`, `--compare`. Details: `docs/characters.md`.

## Safe output, dry run, hoses, diff

- Model, contract, report and sheet are replaced together, plain and `--rig` alike, and only when every step passed, the preview included. Otherwise out/ keeps the last good set, and a build with errors goes to `out/failed/`. Flipped or inside-out geometry, simplifying that sets parts adrift, and assets under 1 mm across are errors. `--strict` makes every measured defect an error. With `--no-sheet` an older sheet stays: run `look`.
- **The watcher:** every build (plain and `--rig`) compares the new file with the last good one, part by part at every detail level: position, shape, normals, colour, finish, bone weights, anchors, joints, clips. It prints each change with numbers (`watch:` lines). When the user asked for a change to certain parts, ALWAYS build with `--only=hat,visor` (MCP: `only`): any other change fails the build and the last good model stays. Locked parts are held even without it. Tell the user what a violation says; use `--accept-changes` only if they agree. Limits: the first build has nothing to compare; break pieces, state models, families, and normal or roughness images are not watched; on baked assets small shading shifts from neighbours are notes, not failures. Cost: a second or so, more on big or baked models. `docs/watch.md`.
- `plan <id>`: a dry run with the real simplifier, locks and fracture. Exact triangles per level, dropped or adrift parts, break pieces, and errors the build would give. Writes nothing and bakes nothing; costs the geometry part of a build.
- Hose or cable (`--rig` only): `part('hose', sweep(path, { profile: 0.02 }), { span: ['chest', 'hand_r'] })`. Each end ring stays rigid on its bone and the middle blends along the hose, so bends are safe. For exact ends use `span: [{ bone: 'chest', at: [x, y, z] }, { bone: 'hand_r', at: [...] }]`. The hose must be one connected piece, longer than it is thick, with rings along its length. It stretches: no sag, no collision. `--skinning=smooth` does not change it.
- `diff old.glb new.glb [--tolerance=mm]` (default 0.01) compares parts inside merged meshes: position, shape, triangle direction, normals, bone weights, and clips. Differences within the tolerance are ignored. Colour, texture and contract data are not compared.
- `build <id> --timings` shows how much of the export was texture baking and what was reused.

## What to expect: limits of each feature

Read a feature's row before you use it or promise it to the user. **Money:** every `kiln` command in this sheet runs on the user's machine for free, except `ask` and the paid `bench` tiers. Prompt jobs in the app (create, edit, review) run Claude on the user's plan or API: about $1.30 and 9 minutes to create, $2.20 to edit (one cost $12), $0.16 to $0.35 per review, at API prices on the author's assets. Times below are from one Mac; treat them as rough. Nothing here has been tried on Linux or Windows.

| Feature | Does not cover | Fails or misleads when | Costs |
|---|---|---|---|
| Build | Judging looks. | No Chrome, and the build needs a sheet or baked textures. Errors (over budget, two parts with one name, bad option) fail it. It can pass and still look wrong. | About 2 s for a small asset, 10 to 30 s for a complex or baked one. |
| Contact sheet, `look`, `compare` | Animation, sound, in-game lighting. | Detail is too small to see at the cell size. `look` shows the LAST build, not your latest code. | Seconds; reading the image uses your context. |
| Shapes and `detail` | Free-form sculpting; photo-real likeness. | A boolean leaves nothing or loose slivers; thin or coplanar faces flicker. | Triangles and time rise with `seg`, `refine` and copies. |
| Measured checks (`defect` lines) | Looks, style, taste. | Pairwise checks are skipped above 20,000 triangles (says `checks skipped`); `facing` is only checked with left/right part names. A clean report is not a review. | Milliseconds. |
| Match score, `profile`, `inspect` | Colour, detail, materials. | The outline matches but the model does not look like the reference. | Seconds. |
| Options, states, joints, anchors | Game logic: your game moves and switches them. | An option or anchor name is changed: games using it break (the build warns about names gone since the last contract). | A state that changes shape is one extra GLB each. |
| Rig (rigid) | Smooth bending, fingers, faces. `--rig` files have no detail levels, break pieces or `open:` joint clips. | Joints or positions you declare are wrong: limbs turn about the wrong point. Parts gap or overlap at bends. | One extra build and file. |
| Smooth skinning | Volume kept at sharp bends. | Bends past 45 degrees pinch; thin limbs collapse. | Extra build time for checks. |
| Clips and `motion` | Whether movement feels good. | Unusual proportions; borrowed clips on bodies without knees or elbows (feet sink, arms stick out). Stills hide bad timing. Borrowing needs a local KayKit pack. | Seconds per clip sheet. |
| Breakable | Real physics without Rapier; fracture by impact shape. | A part cannot be made solid (stays whole, with a warning); voxel parts are never cut. Changing a part changes its pieces. | More triangles and a bigger GLB; extra build seconds. |
| Detail levels | Hand-made low models; rig exports; switch distances. | Small parts vanish, outlines shift, budgets per level are missed. Look with `--lods`. | A bigger GLB (each level is stored). |
| Locks | Cards, scattered copies, some bent parts, `paint` with `where:`; neighbours' shading; the replay; texture layout on baked assets. | Locked parts exceed a level's budget (build fails, says how many triangles). A level is added after locking (not pinned). A version is restored (locks still apply). A damaged lock file stops the build. | `lock` builds twice; a `.lock.json` holding mesh data to commit. |
| Wear preview | Grain, scratches, shine, metal, cards. | Fine edges look wider than the final. | About 2 s; no bake. |
| `patch` test bake | A region smaller than a part; neighbours' shading. | The whole-asset time estimate is far off (it scales by triangles). | A few seconds; needs Chrome for `surf`. |
| `meta.wear` / `uv2` | Colour change: it darkens and lifts edges. | The game lights with no ambient or environment light: occlusion barely shows. Cut-out cards. | 4 to 10 s and 0.5 to 1.4 MB per asset. |
| Surface bake and repaints | Repaint reuse keeps only dirt and edge maps; colour, normals, roughness redraw. | Shape, layout or size changed (full bake again). No Chrome or GPU. | Seconds to tens of seconds; kept maps up to 33 MB each, 12 kept in `out/.wear`. |
| `diff` | Colour, textures, materials, contract data. | Parts were renamed (shows removed plus added). Old GLB not saved first. | Seconds. |
| Families | Contract files do not carry the hashes; cannot ship one member without the shared bundle. | Saves nothing or ADDS bytes: small sets, baked surfaces, differently built rigged bodies. Borrowed clips are refused. Break piece counts can differ from a normal export. Loader tested in three.js only, not a shipped game. | Builds every member again; extra files in `out/family`. |
| Versions, `restore` | Locks and the app's notes. | Restoring removes later tweak or option files that version did not have. | Disk per version. |
| Contract and `engine-check` | Looks; exact collision; Unity and Unreal. | A clean check means it loads as promised, not that it looks good. Godot must be installed for Godot. | About 5 s or more. |
| Surfaces and decals | Photo-real textures; baking wear onto a model from them. | Seams or repeats are visible from far off: check the sheet. | Seconds per set. |
| Kits and scenes | Physics, lighting, gameplay. | A member breaks a kit rule that the kit file does not state (nothing notices). | Builds each member. |
| Exemplars, lessons, defects, evidence | Proof of quality. | On a fresh copy they are nearly empty. Lessons stay unused until the user approves them. | Free locally. |
| `bench` | Human judgement. | Reviewer scores swing by several points on the same model. | Free tier: minutes. Full paid run: about $30 to $60. |
| `ask` | Writing the code for you. | The reviewer cannot see more than the last build. | A paid model call: only when the user said so. |
| `KILN_INCREMENTAL` | Assets that are not deterministic; cut-out cards. | Any Kiln code change empties it. | Up to 200 MB of disk. |
| `export`, `placeholder` | Wiring the model into your game's code. | Old files in the game folder keep the same names and are replaced. | Seconds. |
| Licence | Borrowed packs, reference models and pictures keep their own licences. | You assume Kiln's Apache 2.0 licence settles who owns what you make with it. | Free. |

## Every command

All start with `node bin/kiln.js`. An MCP client has the ones marked * as `kiln_<name>` tools (`wear` is `kiln_wear_preview`, `patch` is `kiln_patch_bake`, `engine-check` is `kiln_engine_check`; `kiln_lock` also unlocks), plus `kiln_list_assets`, `kiln_read_asset` and `kiln_write_asset`.

| For | Commands |
|---|---|
| Build and look | `build* <id\|all> [--no-sheet] [--rig]`, `look*`, `motion* <id> [clip]`, `palette*` |
| Measure | `inspect* <glb>`, `profile* <glb> [--slices=40] [--part=name]`, `compare* <glb> <glb>`, `diff* <old> <new>`, `contract <id>` |
| Keep and go back | `lock*`, `unlock`, `snapshot* <id> --note="why"`, `versions* <id>`, `restore* <id> <n>`, `notes* <id>` (what the user pinned in the app) |
| Wear | `wear*`, `patch*` |
| Options | `set <id> key=value`, `variants <id> [--n=6]`, `choices <id> <option>` |
| Sets | `family* <name> [id ...] [--rig]`, `kit list\|check <kit>`, `scene list\|resolve\|build <id> [--glb] [--quick]` (assembles `scenes/<id>.scene.json` by connectors) |
| Breakable | `break <id> on\|off --material=wood --pieces=16` |
| Into a game | `engine-check* <id> [--engine=three\|three-node\|godot]` (loads it as a game would and checks the contract's promises; run it before handing over), `export <id> <folder>` (model, contract, source, runtime), `placeholder <name> --size=WxHxD` (a stand-in box with a contract) |
| Textures | `surface <id>`, `surface-look <id>`, `surface-export <id\|all> <folder> [--size=512]`, `decals <id>` |
| Examples and quality records | `exemplars find --family=<f> --style=<s>`, `defects count`, `lessons list\|report`, `evidence list`, `bench` (free tier) |

`ask <id> "<part>: <question>"` and the paid `bench` tiers spend the user's money or plan usage: only when the user said so. Approving or retiring lessons is the user's decision, not yours.
