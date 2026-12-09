# Kiln MCP server

A local stdio MCP server that gives any MCP client on this computer typed tools for Kiln:

- Contact sheets come back as PNG images in the tool result, so the agent sees the model without reading a file.
- The headless renderer (Chrome) is launched on the first render and stays warm, so a build-and-look takes about 1 s instead of the several seconds a CLI build spends launching Chrome.
- Geometry builds still run in a child process (`node bin/kiln.js build <asset> --no-sheet`), so the WASM kernel's memory is released after every build.

## Register it

```
claude mcp add kiln -- node /path/to/kiln/mcp/server.js
```

Any other MCP client: command `node`, argument `/path/to/kiln/mcp/server.js`, stdio transport. `npm run mcp` in the kiln folder starts the same server.

## Tools

| Tool | What it does |
|---|---|
| `kiln_build` | Builds an asset and returns the text report (triangles, parts, errors, match score) plus the contact sheet image, with the reference model as a second row if the asset has one. |
| `kiln_look` | Re-renders the sheet of the last build without rebuilding, for other views or a close-up. |
| `kiln_compare` | Renders a list of GLB files as rows of one sheet at the same scale and returns the image. |
| `kiln_inspect` | Returns size, bounds, triangle count, parts, materials and animations of a GLB as JSON. |
| `kiln_profile` | Returns the width of a GLB at each height slice, optionally for one part. |
| `kiln_palette` | Returns the swatch names and the labelled swatch chart image. |
| `kiln_list_assets` | Lists every asset with its last build's numbers, reference, match score, version count and note count. |
| `kiln_read_asset` | Returns the source of `assets/<name>.kiln.js`. |
| `kiln_write_asset` | Writes the full source of an asset, then builds it and returns the report and sheet: edit and look in one call. |
| `kiln_notes` | Reads the notes left on parts in the live viewer; `clear: true` deletes them after returning them. |
| `kiln_snapshot` | Saves the current source and model as a new version with a note. |
| `kiln_versions` | Lists an asset's saved versions. |
| `kiln_restore` | Makes a saved version current again, rebuilds, saves it as the newest version and returns the report and sheet. |

**Sheet options** (`kiln_build`, `kiln_look`, `kiln_compare`, `kiln_write_asset`, `kiln_restore`):

- `views`: a comma-separated string such as `"3/4,front,side@0.8x4"`. Names are `3/4`, `front`, `side`, `top`, `back`, `low`, `wire`, `silhouette`, `parts` and `close`. `view@f` aims at fraction *f* of the height with 3× zoom; `view@fxz` uses zoom *z*.
- `cell`: the pixel size of each image, 64 to 1024.
- The default is `"3/4,front,side,top"` at cell 300 (a 1370×630 sheet for an asset with a reference), which keeps the image small in tokens. Images are returned at full size, never downscaled.

## Rules it enforces

- Asset names may contain letters, digits, `_` and `-` only.
- All file access stays inside the kiln folder. The exception is GLB paths for `kiln_compare`, `kiln_inspect` and `kiln_profile`, and an asset's reference model, which may be anywhere under `/path/to`. Relative GLB paths resolve against the kiln folder, so `out/barrel.glb` works.
- Tool calls run one at a time.
- stdout carries MCP messages only; logs go to stderr.

## Things to know

- `kiln_build` and `kiln_look` write `out/<asset>.sheet.png` and `kiln_compare` writes `out/compare.png`, the same files the CLI writes, so the last sheet rendered by either is the one on disk.
- `kiln_write_asset` and `kiln_restore` replace the asset's source. Call `kiln_snapshot` first if the current source is worth keeping.
- Asset sources are JavaScript and are executed by the build, exactly as with the CLI.
- Chrome is closed when the client disconnects, after 10 minutes without a render (the next render relaunches it), and it is relaunched every 100 renders to release GPU memory. If Chrome dies, the next render relaunches it.
- Environment variables: `KILN_MCP_IDLE_MS` (0 keeps Chrome open for the whole session), `KILN_MCP_RECYCLE_AFTER`, `KILN_MCP_BUILD_TIMEOUT_MS` (default 120000).

## Test

```
node mcp/test-client.mjs
```

It starts the server over stdio, lists the tools, builds `barrel` twice and prints the timings and the content blocks, then calls `kiln_inspect` and `kiln_list_assets`.
