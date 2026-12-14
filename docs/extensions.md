# Reusable parts and fast edits

Start with [the cabinet brief](../examples/extensions/cabinet.json) and its [housing](../extensions/housing.json) and [louvres](../extensions/louvres.json). Run these commands from the repository root.

```sh
node bin/kiln.js capabilities 'enclosure with vents' --limit=2
node bin/kiln.js draft examples/extensions/cabinet.json --out=out/draft
node -e 'const brief=require("./examples/extensions/cabinet.json");for(const r of [{op:"open",brief,image:true},{op:"edit",component:"unit",params:{finish:"red"},only:["unit_case"]},{op:"save"}]) console.log(JSON.stringify(r))' | node bin/kiln.js session --out=out/demo
```

Send one JSON object per line. Keep the process open across edits to reuse geometry. The first request draws an image. The second changes the housing finish and rejects changes outside the named part. Send `{"op":"preview"}` for another image. Save into a fresh destination. Keep the brief and matching package versions for parametric edits. The generated Kiln source can build independently. Treat executable source as trusted code only.

## Author a package

Use `node bin/kiln.js extension init my-part.json`, edit the JSON, then run `node bin/kiln.js extension check my-part.json` and `node bin/kiln.js extension install my-part.json`. Use `--extensions=dir` to replace the default extensions directory. Include dependencies there too. Validation covers sample inputs. Exercise extreme parameter values separately.

API 1 packages describe primitive parts with named parameters. Copy the louvres example for repeated rows and the cabinet for mounting and individual overrides. Mounting aligns points by translation. These sessions preview primitive drafts. Use the regular build and export workflow for final checks, rigs and animation.

See [development principles](development.md) for when to promote a recipe.

## Native geometry sessions

Launch with one trusted local asset. The CLI executes its JavaScript. Keep the input stream private. The JSON messages cannot choose a different module.

```sh
printf '%s\n' '{"op":"open"}' \
  '{"op":"edit","options":{"enamel":"jade"},"only":["housing"]}' \
  '{"op":"preview","mode":"studio"}' \
  '{"op":"save"}' | node bin/kiln.js session --asset=assets/luna.kiln.js --out=out/luna-review
```

This uses Kiln's native geometry-only draft builder, including custom procedural shapes, boolean operations and assemblies. Open returns effective option values. An edit runs the asset again if values change. Preview and unchanged options reuse the current build. Reopen after changing source. Failed requests preserve the last accepted draft. Use only to constrain changes to named geometry and basic material fields. This check excludes other metadata, baked maps, rigs and clips. Saving writes a new options preset for the original asset. It does not overwrite the asset or any previous preset.

## Studio comparison

Pass mode studio on a preview or use a study with matched views. For example, run from the repo root.

```sh
node --input-type=module -e "import {study} from './src/study.js'; await study('assets/luna.kiln.js',{rows:[{label:'baseline'},{mode:'studio'}],views:['front','profile'],width:350,height:300},'luna-compare.png')"
```

Studio uses area-weighted normals on unindexed draft triangles, material roughness and metal response, simulated strip lights and 2× supersampling per axis. Keep framing fixed when comparing materials because the highlights depend on the camera. This CPU preview approximates reflections. It omits baked textures, transmission, cast shadows and scene reflections. Exported materials and geometry are unchanged.
