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
