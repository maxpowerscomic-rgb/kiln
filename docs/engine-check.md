# Engine import checks

`node bin/kiln.js engine-check <asset|all> [--engine=three|three-node|godot]` builds the asset into a temp folder (the plain model, and the skinned one when the asset has a rig), loads it the way a game would and checks what the contract promises. It prints a pass/fail table and exits 0 (all pass), 1 (a check failed), 2 (usage or an unknown engine) or 3 (the engine is not installed). MCP: `kiln_engine_check` (asset names only, through `mcp/paths.js`).

The game is `src/contract-consumer.js` (moved from `test/contract-consumer.js`, which re-exports it): it uses contract fields alone, through `runtime/kiln-runtime.js`, `runtime/kiln-break.js` and, in the browser, `src/fx/runtime.js`. The checks are in `src/enginecheck-core.js`.

## Engines

| Engine | What runs | Notes |
|---|---|---|
| `three` (default) | a headless Chrome page (`src/browser.js`) with `GLTFLoader` | textures load, so image loading and colour space are checked; effects runtime attached |
| `three-node` | the same checks in Node, textures stripped | no browser; assets that need a texture bake are listed as skipped; used by `npm test` |
| `godot` | `godot --headless --path <temp project> --import` | needs `godot` on the PATH; lines starting `ERROR`/`Failed to` or a missing `.import` file fail. Without Godot: prints "Godot is not installed ... install it or skip" and exits 3. Only detection and that message are tested |
| Unity, Unreal | not supported | no installed engine to test against; `--engine=unity` is a usage error (exit 2) |

## What is checked

Scale and origin (world size and bounds equal the contract's; a base-origin model rests on y = 0); conventions (metres, +Y, +Z) and anchor facing; every contract material is present, and in browser mode its images loaded with sRGB colour for base colour; each joint moved to its limit turns about the contract's axis through its pivot (slides move along it); each state applied (hide, glow, joints, option model loads); anchors at the contract's positions; each keyframe clip plays (bones move, no NaN, a root that is declared in place does not travel, foot contacts within 3% of height + 1 cm of the foot's lowest point); levels of detail (each scene loads, triangles equal the contract's, none heavier than the one before, dropped parts really absent); breakable (pieces scene and materials, `setup`, `hit` releases pieces, `repair` restores); effects (nodes, types, positions; `attachFx` in the browser).

Not checked, by design: the switch at runtime distances. The contract records no distances and the runtime has none, so that line is reported as skipped.

A state that gives two parts of one material different glow works since 2026-12-10: the runtime gives each such part its own copy of the material on the first state switch (contract `materials[].stateSplit` names them). Browser run on `wedge`, `sedan`, `mo_alarm`, `mo_gate`: 72 passed, 0 failed, 1 skipped. A merged model (`meta.merge: 'material'`) adds a check that `kiln.part` finds every contract part.

## Running it

```
node bin/kiln.js engine-check wedge tb_buddy kit_human          # browser mode
node bin/kiln.js engine-check all --engine=three-node           # Node sweep
node bin/kiln.js engine-check --engine=godot                    # exit 3 if Godot is missing
```
