# Agent benchmark quick start

Use Node 22.12+ and a clean clone. Keep trial outputs separate from approved assets. The four commands below use local computation and no model API.

```sh
npm ci --ignore-scripts --no-audit --no-fund
node --test test/relations.test.js test/semantic.test.js test/streams.test.js test/weather.test.js
node bin/kiln.js draft examples/briefs/garden.json --out=out/garden-pass1
node bin/kiln.js pack out/garden-pass1/gallery.glb --share --out=out/gallery.optimized.glb
```

The draft command takes structured JSON. An agent translates intent into a brief. Choose walkway, facade, vehicle, humanoid or custom. Use design, palette, extra and named overrides. The scene example creates five placements. Keep the generated source for hand edits or refine the brief in a fresh directory. The static GLB is for previews. The live GLB preserves full-detail named nodes and clips. Load it in Three.js and call drivers(scene) from runtime/kiln-motion.js, then update(dt,{light:1}) to open the walkway. The game supplies the input. Collision must be integrated by the game.

The pack command keeps its source and refuses existing destinations. It keeps the original bytes if encoding increases size. Use GLTFLoader.setMeshoptDecoder for compressed outputs. Optional --share matches rigid leaf meshes in Kiln exports with up to 0.00001 m of local position difference. Avoid it for consumers that require identity node scales or private mesh buffers. Use --web with a .glb.br destination for HTTP Brotli delivery. Compare transfer sizes separately from GLB sizes.

## Small edit and motion tests

```sh
node bin/kiln.js variant examples/relations/bell-tower.kiln.js examples/relations/bell-tower.kiln.js --parts=flag --options=examples/relations/gold.json
node bin/kiln.js build examples/relations/bell-tower.kiln.js --no-sheet
node bin/kiln.js pose-audit path/to/character.rig.glb wave
```

The pose example needs a rig and clip of your choice. A variant without --out is a dry run. It preserves unselected geometry and refuses shared atlases and fracture. A rig can specify weightRamps on smooth skinning by part with from, to, axis, start and end in rest metres. bendPlanes maps clip names to lists of parent, child and degrees. Both rotation tracks must exist and the direct child must have fixed translation.

The relationship, weather, event, motion, finish and space modules are optional runtime tools. See examples/relations and the four test files for usage. A front cap needs a facing view. Use the solid from other directions. Panel damage operates in local rectangular coordinates. A snapshot needs matching instance and grid conventions. The weather sheet uses a pinned grid and approximate material behavior.

## Optional paired trials

With the matching archived study recipes available in a separate checkout, run from Kiln:

```sh
node scripts/replay-parcel.js /path/to/recipes/parcel.kiln.js.txt
node scripts/compare-spawn.js /path/to/recipes
```

Only run trusted recipes. They execute JavaScript. The comparison script rebuilds four Kiln subjects and reports historical Instrukt bytes separately. Report the commit, source, changes, triangle counts by level, bytes, elapsed time, runtime context, failures, visual review and missing inputs. Keep all comparisons on disposable copies. No publishing or room reset is needed.
