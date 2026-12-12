# Kits and scene assembly

A kit is a set of assets built to one set of rules, so they fit together: same grid, same heights, same palette, connectors in the same places. A scene places them, mostly by attaching one connector to another instead of by typing coordinates. This is spec F2. Nothing here changes how a single asset builds.

## A kit file

`kits/<id>.kit.json`:

| Field | Meaning |
|---|---|
| `id`, `title` | name |
| `style`, `detail`, `scaleClass` | the style preset in `styles/`, the detail tier (`game`, `high`, `hyper`) and the scale class every member must have |
| `grid` | module size in metres (the demo kit uses 2) |
| `measurements` | named sizes every member must respect: `wallHeight`, `wallThickness`, `floorThickness`, `doorWidth`, `doorHeight` |
| `maxTriangles` | optional: a triangle cap per member |
| `palette` | the swatch names members may use (parts with a baked `surf` are not checked against it) |
| `vocabulary` | `naming: "snake_case"`, `sides: ["_left", "_right"]`, `stems`: the words a part name may be made of |
| `origin` | `base-centre` (lowest point on y = 0, footprint inside the grid cell around the origin, centre within a quarter cell of it) or `base-corner` (lowest corner at 0, 0, 0) |
| `connectors` | `pattern` (the naming rule), `onGrid` (the prefix of connectors that sit on grid lines: `snap_`) and a note |
| `roles` | per role: which axes must be a grid multiple, which measurement the height and thickness must equal, which connectors it must have, whether its joints must meet other members' (`joint`), the door measurements |
| `members` | `{ asset, role }` with role one of the keys of `roles` |

Connector convention: an anchor faces along its own +Z (set with `rot`, degrees). `snap_n` faces -Z, `snap_e` +X, `snap_s` +Z, `snap_w` -X. `snap_*` connectors sit on grid lines (x and z multiples of `grid / 2`) at height 0 or one of the measurements. `mount_*` connectors sit on a surface and may be anywhere on it.

## `kiln kit check <id>` and `kiln kit list`

`checkKit` builds every member in memory (default options, no export, nothing in `out/`) and checks each rule. Every broken rule is a defect in the stage 3 shape (`src/defects.js`), with an existing code, the rule in `check`, and the member in `scope`:

| Rule | `check` | code |
|---|---|---|
| a member does not build, or its file is missing | `kit_build` | `export_invalid` |
| style, detail tier or scale class differ from the kit's | `kit_style`, `kit_detail`, `kit_scale_class` | `material_finish_wrong`, `scale_wrong` |
| origin not on the rule | `kit_origin` | `scale_wrong` |
| size along a grid axis not a multiple of the grid | `kit_grid` | `scale_wrong` |
| height, thickness or door size not the kit's measurement | `kit_measurement` | `scale_wrong` |
| door without a part named `door` or without a hinge | `kit_door` | `missing_named_part`, `joint_missing` |
| part name not snake_case, outside the vocabulary, or a wrong side suffix | `kit_vocabulary` | `missing_named_part` |
| swatch outside the palette | `kit_palette` | `material_finish_wrong` |
| a required connector missing | `kit_connector` | `anchor_missing` |
| a connector named outside the rule, or a `snap_` connector off the grid lines | `kit_connector_name`, `kit_connector_grid` | `anchor_missing` |
| two members' connectors cannot meet: different heights or thickness, or no connector pair at the same height | `kit_joint` | `scale_wrong`, `anchor_missing` |
| over `maxTriangles`, or a role's members more than 4 times apart in triangles | `kit_budget` | `budget_exceeded` |

The command prints a table per member and exits 1 when any rule is broken.

## Scenes

`scenes/<id>.scene.json`: `kit` (optional), `rules`, `placements`.

- `{ id, asset, at: [x, y, z], rot, options, state }`: by position, `rot` in degrees about Y.
- `{ id, asset, attach: { to: <placement id>, anchor: 'snap_e', mine: 'snap_w' } }`: the new piece is moved and turned so its connector `mine` meets the other's `anchor` at the same point, facing the opposite way. An attached piece takes no `rot`.
- `repeat: { count, step: [dx, dy, dz] }`: copies named `id_0`, `id_1`, ... each moved by `step * i` in the world; an attach may name a copy.
- `rules.snap`: `true` (x and z rounded to half the kit grid) or a step in metres; `rules.noOverlap`: `true` or `{ tolerance }`, a warning for every pair whose bounds intersect by more than the tolerance (0.05 m) on all three axes.

`resolveScene` gives every instance its world matrix, bounds, triangle count and contract path (`<asset>.contract.json`). The maths: `M(new) = W(other's anchor) * turn(180 degrees) * A(mine)^-1`, where `A` is an anchor's position and `rot`.

| Command | What it does |
|---|---|
| `kiln scene list` | the scenes |
| `kiln scene resolve <id>` | prints the resolved scene as JSON |
| `kiln scene build <id> [--out=<folder>]` | writes `<out>/<id>.scene.json`: instances with position, turn, matrix, bounds, asset contract reference, options and state, total triangles, bounds, warnings |
| `... --glb` | also `<out>/<id>.glb`: every instance a node, every distinct asset (and option set) one mesh with its parts as primitives, so N instances share their meshes. A hinged part is baked in at its rest pose. An asset that needs a texture bake is refused with a message unless its `.glb` already exists in the out folder |
| `... --quick` | also `<out>/<id>.quick.png`: front, back, side, 3/4 and top of the assembled scene, drawn in Node by `src/scenepreview.js` on the software renderer of `src/softrender.js` (no browser), under 400 KB |

Output goes to `--out`, else `KILN_OUT_DIR`, else `out/`.

## The demo: `dungeon`

Six new assets (prefix `dk_`, low-poly, 2 m grid, under 600 triangles each): `dk_floor` (tile with a raised rim and flagstones), `dk_wall` (plinth, body, two string courses, raised blocks, cap), `dk_wall_door` (the same wall with a doorway, a wooden frame and a hinged plank door: joint `door`, state `open`), `dk_corner` (an L with two 1 m arms), `dk_pillar` and `dk_torch` (a bracket, cup and flame, with a fire effect and a `mount` anchor). Wall height 3 m, thickness 0.5 m, floor 0.2 m. Each has 2 or 3 options (stone tone, moss, blocks, shaft, door wood, flame, bracket metal).

`scenes/dungeon_room.scene.json` is a 3 x 3 tile room (6 x 6 m): nine floor tiles from three `repeat` rows, four corners, eight walls and a door wall chained by `attach` from the first corner, two pillars and two torches hung on wall `mount_torch` connectors. 25 instances, 3,936 triangles, no overlap warnings. The ring of attached walls closes back on the first corner to a millimetre (a test checks it).

Not covered: the kit rules look at default options only; a scene's `state` is recorded, not applied to the merged GLB (the door is drawn closed); village and vehicle kits are not written (the machinery is the same: a kit file, members, a scene).
