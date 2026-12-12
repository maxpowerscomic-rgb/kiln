# The export watcher

Every `kiln build` and `kiln build --rig` compares the new GLB file with the last good one before replacing it. It reads the two files, not the source, so it sees what a game would see.

**Compared, per named part and detail level (inside merged meshes too):** position, size and shape (0.01 mm), triangle direction, normals, bone weights, colour (the painted or baked texture sampled at three points in every triangle), metal, roughness and glow. Also anchors, joints, bones, effects and animation clips. Every difference is printed with its numbers and kept in `<id>.report.json` under `watch`, with the SHA-256 of both files.

**What fails a build** (the last good set stays, the attempt goes to `out/failed/`):
- a change to anything not named in `--only=part,part`. `--only=none` allows nothing. Use `"anchor grip"`, `"clip walk"` for those.
- a change to a locked part, once one good export was made with that lock. `kiln lock ... --update` is a deliberate change and is listed, not failed.

Without `--only` there is no stated request to check against, so changes are listed and only locked parts can fail. `--accept-changes` lets the listed violations through and records them.

**Not covered.** The first build has nothing to compare with. Only the last good export in `out/` is the baseline; delete it and the history is gone. Normal and roughness texture images are not compared, only material values and base colour. State models (`.state-*.glb`), break pieces, the replay, `variants` and `family` output are not watched.

**Baked models** share one JPEG texture, so repainting one part can tint its neighbours slightly, mostly along the edges of small pieces. An average shift under 3 of 255 with no spot over 48 is treated as grain. Above that it is always printed with its numbers. It fails when the part's own paint settings changed, or when the average shift is 24 or more; otherwise it is a note. Comparing two baked textures needs Chrome; without it the report says colours were not compared.
