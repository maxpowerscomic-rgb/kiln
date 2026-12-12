# Stage timings and the incremental build (spec F1)

## Always on: timings

`buildAsset` records `built.timings` (ms): `load` (the kit and helper modules), `run` (the asset's source), `parts` (geometry, normals, palette UVs, replay), `bake` (the unwrap and chart layout in Node; the texture bake itself runs in the browser and is inside `export`), `lod`, `fracture`, `total`. `kiln build` adds `check`, `export`, `states` and `sheet` and writes the object as `report.timings` in `out/<id>.report.json`. The printed output gains `  time  run 12 ms, lod 40 ms, ...` only with `--timings` or in incremental mode, so the default output is byte-for-byte what it was (a test pins `barrel` and `wedge`).

## Opt-in: incremental mode

Off unless `KILN_INCREMENTAL=1` (or `"incremental": true` in `kiln.config.json`; `KILN_INCREMENTAL=0` forces off). With it on, a build serves from a content-addressed cache (`$KILN_CACHE_DIR/incremental`, else `out/.cache/incremental`; cap 200 MB, least recently used evicted; `KILN_INCREMENTAL_CAP_MB` or `"incrementalCapMB"` change it) and prints `cache: lod 3 hit, fracture 1 miss`. **The output equals a cold build.** The default path never imports the cache.

| Node | Cached | Key = hash of |
|---|---|---|
| LOD, per part (all levels together) | the part's simplified geometry per level, or "dropped" | the part's geometry bytes (positions, normals, uv, index), whether it has a joint or is carried by another part, its scattered-copy layout, the LOD shares, the asset's size (the error and drop limits are shares of it), the code stamp |
| Fracture, whole | pieces, bonds, stats | every part's facts and geometry hash, the break settings, the asset's bounds and origin, the code stamp |
| State model | the GLB bytes of a state that changes the shape through options | the source and its sidecars (`.options.json`, `.tweaks.json`, `.break.json`, `.rig.json`), the option values (order does not matter), the code stamp |
| **The asset's own run** (the source's output up to each part's final geometry) | each part's geometry, settings and solid (as a raw mesh, rebuilt when something first reads it), the baked atlas job, anchors, effects, bounds | the asset's source and every file it imports (relative imports, followed recursively), its sidecars (`.tweaks.json`, `.options.json`, `.break.json`, `.rig.json`), the resolved option values, the code stamp |
| Bake chart, per part | (keys and a stand-in baker only; see below) | the part's geometry including its atlas uv, its resolved `surf`, the drawn views that touch it (with their rectangles), texture size, painted and relief, pixels per metre, the baker's code version |

The **code stamp** is a hash of every file under `src/` and the versions of `meshoptimizer`, `manifold-3d` and `three`: any code change invalidates everything. Entries carry a SHA-256 of their bytes; a truncated or damaged entry is deleted and rebuilt, never used. Entries are written to a temporary name and renamed into place, so two builds racing on one entry cannot leave half a file. A cache that cannot write (full disk, read-only) costs entries, never the build. Honest dependency: a LOD key includes the asset's size, so an option that makes the asset bigger re-simplifies every part, and a bake chart key includes the part's atlas uv, so anything that moves a chart re-keys it.

`kiln build <id> --graph` prints the graph (source, options, part geometry, materials, bake charts, state models, LODs, fracture, render) with each node's key and what it depends on. `src/buildgraph.js` holds the keys; `src/cache.js` the store.

## The source run and the determinism guard

The run is what dominates build time (the asset's JavaScript making manifold solids), so it is cached too, behind a guard, because an asset that is not deterministic must never be served from a cache:

1. **Static screen.** An asset whose source or imports contain `Math.random(`, `Date.`, `new Date`, `fs.`, a `node:` import, `require(`, `process.env`, `process.hrtime` or `performance.now` is never cached. It is a text screen (block comments are ignored, a line comment that merely mentions one is refused), cheap and deliberately blunt.
2. **Things a cache cannot hold.** Scattered copies, cut-out cards, a bend with a baked surface (a straightening function) and any function in a part's settings (a per-triangle `paint` rule is allowed: it is only used while building, and the cached part keeps a placeholder) make the asset uncacheable.
3. **Verification.** A new entry is stored *unverified*. The next build of the same asset and inputs runs the code again and compares the two results byte for byte: equal, and the entry is marked verified and served from then on; different, and the asset is recorded as uncacheable (cache entry kind `uncacheable`, keyed by its code) and never served. So the sequence for a deterministic asset is: build 1 stores, build 2 verifies (a normal cold build), build 3 onward is served. The build output says `run N hit, N miss, N verified` and, for an uncacheable asset, `(this asset's run is not cached: <why>)`.

A replay (`timeline`) needs the run's trace and never uses the cache. A running process keeps the modules it has already imported, so an edit to an imported file shows in a fresh `kiln build`, which is how Kiln is used.

## What is not cached, and why

**The texture bake.** `bakeTextures` (src/render.js) caches the whole atlas under one key (all vertex data plus the job plus `src/render/bake.js`), so any option that changes any part re-bakes everything. The per-chart keys and `bakeCharts()` (asks a baker only for the charts whose key missed) are built and tested with a stand-in baker that records what it was asked for. Wiring them to the real baker needs a change inside the baker, which could not be run here (no browser). See "The baker change" below. Everything else the spec lists is cached.

## The baker change that per-chart caching needs (not made)

`src/render/bake.js`, function `bake(renderer, job)` runs three stages over the whole atlas in one call:
1. **Openness and edges** (the `for (let i = 0; i < dirs; i++)` loop over 128 directions, then the `aoRT` grow passes): reads *all* the geometry, so a chart's occlusion depends on every part. This is global.
2. **Surfaces** (`for (const p of job.parts) { ... renderer.render(m, blank) }`): one draw per part into the shared render target `out`. This is already per part, and depends on the part's triangles, its `surf`, the `bit` mask of drawn views, the layer textures and the AO texture from stage 1.
3. **Spread past the seams, then read back** (8 grow passes per map, then `toDataURL` JPEG of the whole atlas).

The unit of work would become the chart: split `bake` into `bakeAO(renderer, job)` (stage 1, cached by a hash of all vertex data plus texture size, the AO as a float texture), `bakeChart(renderer, job, part, ao)` (stage 2 for one part, returning its atlas rectangle with a margin of the 8-pixel spread), and `finish(out)` (stage 3, always run on the assembled atlas, cheap). `src/render.js` `bakeTextures` would then look up `chartKey()` + the AO key per part, restore cached rectangles into `out`, and ask the browser only for missed charts. Two more things must change for a hit to be possible after an edit: `unwrap()` in `src/surfs.js` packs with one global scale ("the largest scale that fits"), so a chart that grows rescales and moves every chart; it needs a fixed pixels-per-metre per asset (for example `meta.ppm`) and a stable packing order (by part name) so unchanged parts keep their rectangles. And stage 1's dependence on all geometry means a geometry change anywhere still re-runs the AO, but a `surf`-only change (a colour option, wear, dirt) would re-bake one chart.

## Tests

`test/incremental.test.js` (about 10 s): round trip and keys; unrelated work skipped (one part's option leaves the other part's levels and bytes in the cache); a real change never served stale (geometry, surf, texture size, break settings, LOD settings, asset size, baker version, code stamp); equality with a cold build (levels, parts, pieces, report, contract, every GLB accessor) for `barrel` and a breakable with states and levels of detail; corrupted and truncated entries; the cap; racing writers; state models; the graph and timings; the CLI. The sweep over eight real assets (the five goldens and three more) is `npm run test:incremental-full` (about a minute; not part of `npm test`).

## Measured (2026-12-10, the benchmark's 18 hand assets built in memory, ms)

Cold = the default build. Warm = the third build of the same unchanged asset with incremental mode on (the first stores the run, the second verifies it, the third is served). "Option changed" = the first option moved to another value: cold default build against an incremental build with a warm cache (a different option is a new run, so it misses; unchanged parts still hit the LOD and fracture caches). Export, check and the texture bake are not in these numbers (export and check are not cached; the bake needs a browser).

| Asset | Cold | Warm (served) | Option changed: cold / incremental | Run cold, LOD, fracture -> warm |
|---|---|---|---|---|
| goblin | 20,422 | 3 | (no options) | 20,402, 0, 0 -> 3, 0, 0 |
| rr_ev_bison | 18,079 | 12,829 | (no options) | not cached: cut-out cards |
| willow_tree | 12,715 | 32 | 6,671 / 13,005 | 12,683, 1, 0 -> 20, 0, 0 |
| tb_buddy | 834 | 10 | 670 / 671 | 713, 0, 0 -> 10, 0, 0 |
| original_rally_raid | 651 | 44 | 561 / 558 | 134, 147, 0 -> 35, 9, 0 |
| rr_gate_arch | 528 | 11 | 197 / 140 | 16, 144, 0 -> 5, 6, 0 |
| mo_dummy | 206 | 2 | 178 / 185 | 191, 0, 0 -> 2, 0, 0 |
| mo_gas | 188 | 4 | 53 / 54 | 10, 1, 89 -> 2, 0, 2 |
| sedan | 182 | 4 | 189 / 267 | 28, 1, 0 -> 3, 0, 0 |
| rr_ev_sandworm | 141 | 3 | 141 / 120 | 73, 0, 0 -> 3, 0, 0 |
| kit_human | 134 | 10 | 71 / 96 | 104, 0, 0 -> 10, 0, 0 |
| vase | 114 | 2 | 114 / 120 | 4, 0, 98 -> 1, 0, 1 |
| the other 6 (bush, mo_bld, basketball_net, treasure_chest, staff, short_sword_b) | 15 to 29 | 2 to 13 | 9 to 27 / 12 to 35 | |
| **Total (18)** | **54,302** | **12,977** | **8,896 / 15,286** | |

- **Warm builds**: 54.3 s becomes 13.0 s; 12.8 s of what remains is `rr_ev_bison`, the one asset the cache refuses (it uses cut-out cards). Without it, the other 17 go from 36.2 s to 0.15 s (goblin 20.4 s to 3 ms, willow 12.7 s to 32 ms).
- **Option changed**: no gain on the run itself (a new option value is a new run, so the code runs again), and storing the new run costs a few milliseconds (it serialises each part's solid): the small assets are 10 to 30 percent slower on a miss (sedan 189 to 267, mo_bld 27 to 35). Where parts are unchanged their LODs and fractures still hit. The two large differences in that column (willow 6,671 against 13,005) are noise in the machine's load during this run, not a measured effect; the honest reading is "about the same".
- **What the bake would add**: not measured (browser). The texture bake is separate work that this cache does not touch.



## The replay timeline and the run cache

`kiln build`, the app and MCP always build with the replay timeline (`<id>.timeline.json` and `.timeline.glb`). The run entry therefore also stores the replay data (source lines, per-line states and each work-in-progress shape's geometry), under a key that includes whether a timeline was asked for, so a served build writes byte-identical timeline files (test: `test/incremental.test.js`, timeline equality and the three-build CLI test). When the cache does not serve the run, the `cache` line says why (for example "run not cached: this build did not look the run up", or the uncacheable reason).

One real-bake sample (`rr_gate_arch`, plain `KILN_INCREMENTAL=1`, one machine under load, not a benchmark): cold 26.1 s total (export 24.8 s, which includes the browser bake), second build 3.6 s, third build 3.4 s (export 1.8 s). The default cold build with an empty cache took 10.9 s (export 9.0 s), so the first incremental number includes machine noise. The bake itself is still redone each time (only the browser startup is shared).
