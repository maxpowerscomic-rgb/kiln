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

API 1 packages describe parts with named parameters. Copy the louvres example for repeated rows and the cabinet for mounting and individual overrides. Mounting aligns points by translation. These sessions preview data-only assemblies. Use the regular build and export workflow for final checks, rigs and animation.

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

## Agent workflow

Search with `kiln_capabilities`. An exact lowercase package ID includes parameter limits, choices, anchor names and a content hash. The CLI uses the same lookup. The MCP tool `kiln_draft` holds one data-only draft per stdio connection. Pass the following objects as successive tool arguments or pipe them into `node bin/kiln.js session` as JSON lines.

```jsonl
{"op":"open","brief":{"kind":"custom","id":"rack","components":[{"name":"center","use":"housing"}]}}
{"op":"edit","revision":1,"edits":[{"component":"center","params":{"finish":"red"}},{"add":{"use":"housing","params":{"finish":"cream"},"placements":[{"name":"left","at":[-1.2,0,0]},{"name":"right","at":[1.2,0,0],"params":{"finish":"navy"}}]}}]}
{"op":"inspect"}
{"op":"preview","mode":"studio"}
{"op":"source"}
{"op":"close"}
```

- Use up to 256 edits in one request and 128 components in the final assembly. A placement inherits defaults and can supply its own name, location, mount and parameters. The expanded brief preserves independent edits.
- Set `mount` to null to detach. Use `{"remove":"left"}` to delete a component. Clear dependent overrides in the same transaction. Put `only` at the request level to constrain the final part diff. A failed edit keeps the last accepted draft.
- Include the last returned revision to reject stale edits. Preview and inspect leave the revision alone. Inspect reports components, anchors and package hashes. Source returns standalone code, the brief and a package lock. Pass the brief and lock back to open for checked replay. Packages stay pinned once loaded until a new open.
- Use image only when needed. The MCP tool returns previews inline and never installs packages or writes project assets. Request source before closing or disconnecting. The CLI also supports save.
- In a trusted native CLI session, inspect returns option definitions. The asset function runs again on a changed option. Kiln hashes raw meshes and smoothing settings to reuse crease processing for unchanged geometry. Cards, voxels and copies skip this optimization. Compare meshReuses with parts. Native sessions use options instead of component edits.

## Shape arguments

JSON packages and custom brief extras share ten constructors. All lengths use metres. Supply size as an array and at as an XYZ triple. Package point coordinates accept the same parameter expressions as dimensions.

| Shape | Size | Points |
| --- | --- | --- |
| box | width, height, depth | none |
| sphere | radius | none |
| cyl, cone, capsule | radius, height | none |
| torus | major radius, tube radius | none |
| extrude | height | XZ polygon |
| slab | depth | XY polygon |
| lathe | empty array | radius and height pairs |
| sweep | tube radius | XYZ path |

Profiles and paths accept up to 128 points. For example, `{"name":"knob","shape":"lathe","size":[],"points":[[0.02,0],[0.03,0.025],[0.025,0.03]],"at":[0,0,0],"swatch":"steel"}` creates a turned knob. Use native assets for arbitrary code, booleans and custom cross sections.
