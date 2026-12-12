# The asset contract

Every `kiln build` writes `out/<id>.contract.json` beside the model: everything a game, or a coding agent, needs to use the asset without opening it. `kiln build <id> --rig` writes `out/<id>.rig.contract.json` for the skinned model. `kiln export` copies the contract with the model.

This page describes **version 2**. `contract.schema.json` (JSON Schema, draft 2020-12) defines it completely, and `src/contract-schema.js` checks it.

## Migrating from version 1

**Nothing to change.** Version 2 is additive:
- every version 1 field keeps its name, type, meaning and place;
- the new top-level fields come after all of version 1's;
- a few version 1 entries gain fields (listed below). Each keeps every field it had.

A game written for version 1 reads a version 2 contract unchanged. `test/contract-v2.test.js` proves this for the five golden assets: take the version 2 fields out, and what is left is exactly what commit 6159b3c wrote.

**How to tell the version.** A version 2 contract has `"contractVersion": 2`. A contract without `contractVersion` is version 1: `kiln: 1` is in both and stays 1. The validator checks a version 1 contract against `contract.v1.schema.json`, its own 17 fields, so a version 1 contract with a field removed is invalid too. A valid one is reported as `{ version: 1, valid: true, notes: ["version 1: rebuild to get version 2"] }`, not as corrupt. Rebuild the asset to get version 2.

**What is new:**
- top level: `contractVersion`, `asset`, `lods`, `materials`, `collision`, `surfaces`, `decals`, `provenance`, `licence`;
- inside version 1 entries: `effects[]` gain `size`, `color`, `rate`, and `intensity`, `random`, `count` when set; `states[]` gain `transitions`; `anchors[]` gain `attach`; `breakable` gains `nodes` and `pieceList`.

`lods`, `surfaces`, `decals`, `breakable` and `rig` appear only when they apply.

**Validation runs in every build.** A contract that fails the schema is a build error, through the contract gate of `docs/checks.md` (default `fail`). Each problem names the path of the bad field, for example `defect export_invalid -: contract /asset/sourceHash: missing`. `kiln build --rig` goes through the same gate.

**A new field needs the schema too.** The schema sets `additionalProperties: false`, and the contract gate fails a build by default, so a field added to the contract must be added to `contract.schema.json` in the same change, or every build fails. The contract gate's own setting (`"contract": "warn"` or `"off"`) is the only way to relax it; a per-code `"export_invalid": "warn"` does not (`docs/checks.md`).

## Version 1 fields

| Field | Type | Meaning | Example |
|---|---|---|---|
| `kiln` | `1` | Version 1 marker; always 1 | `1` |
| `name` | string | Asset id, the file name without `.kiln.js` | `"barrel"` |
| `placeholder` | boolean | A stand-in box, to be replaced | `false` |
| `style` | string | `meta.style`, or `standard` | `"toon"` |
| `conventions` | object | `units` metres, `up` +Y, `forward` +Z, and `origin` (base centre or grip) | `{ "units": "metres", "up": "+Y", "forward": "+Z", "origin": "centre of the base, resting on y = 0" }` |
| `size` | object | `width`, `height`, `depth` in metres | `{ "width": 0.2, "height": 0.21, "depth": 0.2 }` |
| `bounds` | object | `min`, `max` corners, metres | `{ "min": [-0.1, 0, -0.1], "max": [0.1, 0.21, 0.1] }` |
| `triangles` | integer | Triangles in the default model | `340` |
| `files` | object | `model` and `source` file names; `rig` sidecar in a rig contract | `{ "model": "barrel.glb", "source": "barrel.kiln.js" }` |
| `parts[]` | object | `name`, `swatch`, `finish`, `triangles`, `min`, `max`; `rides`, `joint` when set; `bone` in a rig contract | `{ "name": "lid", "swatch": "wood", "finish": "standard", "triangles": 12, "min": […], "max": […] }` |
| `groups[]` | object | A part and the parts riding on it: `root`, `parts` | `{ "root": "lid", "parts": ["lid", "knob"] }` |
| `joints[]` | object | `part`, `type` (hinge, spin, slide), `pivot`, `axis`, `range` (degrees or metres), `clip` (the GLB's joint clip) | `{ "part": "lid", "type": "hinge", "pivot": [0, 1, -0.5], "axis": [1, 0, 0], "range": [0, 90], "clip": "open:lid" }` |
| `anchors[]` | object | `name`, `node` (`anchor_<name>` in the GLB), `at`, `rot` (degrees, XYZ) | `{ "name": "top", "node": "anchor_top", "at": [0, 1.2, 0], "rot": [0, 90, 0] }` |
| `options[]` | object | `key`, `label`, `on` (parts), `choices` or `min`/`max`/`step`, `value` (as built) | `{ "key": "tint", "on": ["body"], "choices": ["red", "blue"], "value": "red" }` |
| `breakable` | object | `material`, `asked`, `pieces`, `cracks`, `triangles`, `runtime` (`kiln-break.js`), `materials`, `force` (guide) | see `kiln break` |
| `states[]` | object | `state`, `label`, and what changes: `joints` (0..1), `spin` (turns a second), `glow` (0..3), `hide`, `options` with its own `model` file | `{ "state": "open", "label": "open", "joints": { "lid": 1 } }` |
| `effects[]` | object | `type`, `at`, `on` (nearest part) | `{ "type": "fire", "at": [0, 1.4, 0], "on": "knob" }` |
| `usage` | object | `threejs`: a ready snippet using `kiln-runtime.js` | |
| `rig` | object | In a rig contract: the skinned model's rig (below) | |

## Version 2 fields

| Field | Type | Meaning | Example |
|---|---|---|---|
| `contractVersion` | `2` | The contract's version | `2` |
| `asset.id` | string | The asset id | `"barrel"` |
| `asset.version` | string or null | The saved whole version this build is: given only when that version's stored hash (`src/versions.js`) equals this source's. Otherwise null. | `"3"` |
| `asset.versionNote` | string | Only when the source changed after the newest saved version | `"unsaved changes since version 3"` |
| `asset.sourceHash` | sha256 hex or null | Hash of everything that decides the build: the source, every module it imports inside the kiln folder (for example `assets/_mo_lib.js`), and every sidecar (`.tweaks.json`, `.options.json`, `.break.json`, `.rig.json`) | `"8ebe…"` |
| `asset.sources` | string[] | The files hashed, relative to the source's folder | `["mo_ash.kiln.js", "_mo_lib.js"]` |
| `asset.kilnVersion` | string or null | Kiln's version number: `package.json`'s `version` once the owner gives Kiln one; null until then | `null` |
| `asset.kilnCommit` | string | The commit the build was made with, `+dirty` when code or inputs had uncommitted changes (`src/commit.js`, the same rule as the bench) | `"133cee6+dirty"` |
| `lods` | object | Only with levels of detail: `levels[]` of `level`, `triangles`, `share`, `scene` (`kiln_lod<N>`), `dropped` parts; a `note`. The build records no switch distances: `share` is each level's cost, so pick distances per game. | `{ "levels": [{ "level": 1, "triangles": 3400, "share": 0.4, "scene": "kiln_lod1", "dropped": [] }] }` |
| `materials[]` | object | Each GLB material: `name` (as in the GLB), `parts`, `finish`, `texture` (palette, detail, baked, cards), `palette` (the shared palette texture), `alphaMode`, and `transmission`/`emissive` when set | `{ "name": "kiln_glow", "parts": ["lamp"], "finish": "glow", "texture": "palette", "palette": true, "alphaMode": "OPAQUE", "emissive": 1.6 }` |
| `collision` | object | A proxy: `shape` (box, capsule, cylinder, sphere, convex), `size` (`[w, h, d]` for a box, `{ radius, height }` for a capsule, a radius for a sphere), `centre`, `intent` (static, dynamic, character, trigger), `source` (derived or declared), `note` | `{ "shape": "box", "size": [1, 1, 1], "centre": [0, 0.5, 0], "intent": "static", "source": "derived" }` |
| `surfaces` | object | Only for baked assets or ones naming surface sets: `baked[]` (part, surface type, colour), `texture` px, `declared` (`meta.surfaces`) | |
| `decals` | object | Only with drawn artwork or named decal sheets: `drawn` (layers drawn into the baked texture), `declared` (`meta.decals`) | |
| `provenance` | object | `brief`, `style`, `lessonSet`, `models`, `job`, `promptHash`, and `prompt` only when allowed (below) | |
| `licence` | object | `output`: always "none set for this asset (Kiln's own Apache-2.0 licence does not decide it; see LICENSE)"; `thirdParty`: ids of `third_party/manifest.json` rows the build drew on (for example `kaykit-adventurers-1.0` when retargeted KayKit clips are in the model) | |
| `effects[].size`, `.color`, `.rate`, `.intensity`, `.random`, `.count` | | The effect's settings, as the asset gives them | `{ "size": 0.3, "color": "#ff8800", "rate": 1 }` |
| `states[].transitions` | string[] | The states that may follow this one. Any state may follow any other, unless the asset declares otherwise with `meta.transitions = { <state>: [<next>, …] }`. Kiln never invents a restriction. | `["closed", "lit"]` |
| `anchors[].attach` | object | `bone` (the bone it rides in a rigged model, else null), `facing` (the anchor's +Z in the asset's space), and `use` and `accepts` when the anchor declares them: `anchor('handle', at, { use: 'grip', accepts: ['hand_right'] })`. Nothing else changes for existing anchors. | `{ "bone": "hand_r", "facing": [1, 0, 0], "use": "grip" }` |
| `breakable.nodes` | object | Where the pieces are: scene `kiln_pieces`, holder `kiln_piece_set`, nodes `piece_<i>` with `extras.kilnPiece` | |
| `breakable.pieceList[]` | object | Each piece: `i`, `node`, `material`, `part` | `{ "i": 0, "node": "piece_0", "material": "ceramic", "part": "body" }` |

### Collision: the derivation rule

`meta.collision = { shape, size, centre, intent }` declares a proxy (`source: "declared"`). A shape other than box, capsule, cylinder, sphere or convex is a build warning (and an `export_invalid` defect at warn), and the contract uses a box. Otherwise the proxy is derived (`source: "derived"`), and the contract says so in its `note`:
- a rigged character gets a **capsule**. That is decided from the same facts in the plain build and the `--rig` build (`meta.rig`, a `.rig.json` sidecar or a body kit, as `src/rig.js` `rigSpec` reads them), so both contracts of one character agree. A `person`-class asset also gets a capsule: radius half the larger of width and depth, the full height, centred on the bounds, intent `character`;
- anything else gets a **box** the size of the bounds, centred on them, intent `static`.

### Provenance and privacy

Provenance holds ids and sha256 hashes only, read from `library.json` and the evidence store (`jobs/reviews.jsonl`) without changing them:
- `brief`: the brief's hash;
- `style`: the preset, or the hash of a style written in words;
- `lessonSet`, `models` and `job`: from the asset's latest review or job;
- `promptHash`: the request's hash.

Each is null when Kiln does not know it.

The request's text is included as `provenance.prompt` **only** when `kiln.config.json` has `"contract": { "includePrompt": true }`. The default is false, because the contract is copied into game projects.

### Rig block

In `<id>.rig.contract.json`, and in the plain build's contract with `kiln build <id> --contract-rig`. It is the same block, from `rigContract()` in `src/rig.js`:
- `convention`, `skinning` (rigid or smooth), `restPose`, `model`;
- `bones[]` with `name`, `parent`, `rest` (translation, rotation, scale), `at` and `parts`;
- `hierarchy`;
- `clips[]` with `name`, `duration`, `loop`, `fps`, `frames`, `bones`, `channels`, and, when set, `phases`, foot `contacts`, `rootMotion` and `events`;
- `anchors[]` with their bones;
- `body`: a body kit's named points, bend axes and lengths;
- `rootMotion`: `policy` in-place or root, with a `note`;
- `validation`.

### Merged and simplified

Only when the asset asks (see `docs/quality.md`):
- `merged` (`meta.merge: 'material'`): `{ mode: 'material', attribute: '_PART', nodes: [{ node, material, parts }], note }`. Each listed node holds several static parts in one primitive; vertex attribute `_PART` is the index into `parts`, and the node's `extras.kilnMerged.ranges[i]` is part i's `[first index, index count]`. Parts not listed keep their own node, and `parts[]` above still lists every part with its triangles and bounds.
- `simplified` (`meta.simplify: N`): `{ asked, before, after }` triangles of the default scene.

## The acceptance test

`test/contract-integration.test.js` gives a game (`test/contract-consumer.js`) only the contract and the GLB, and the game uses contract fields alone, through `runtime/kiln-runtime.js` and `runtime/kiln-break.js`. For a prop, a vehicle, a breakable and a rigged character it:
- stands the asset on the ground facing +Z;
- switches states (glow, hide, joints, spin);
- moves a joint to the end of its range;
- attaches a prop at an anchor;
- plays a clip;
- breaks the breakable.

The test then checks the scene graph. It runs in Node with three's `GLTFLoader.parse`; textures are stripped first, because Node cannot decode images. `scripts/contract-check-browser.js` runs the same game code in a real browser page. It is not part of the test suite; run it by hand.
