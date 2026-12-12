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

## Asset files are programs

A `.kiln.js` file is JavaScript. `kiln_build`, `kiln_write_asset` and `kiln_restore` build an asset, and building runs its code on this Mac with your permissions: it can read or write any file you can. Building an asset file from someone else is running their code. The rules below limit what a tool call can name; they do not limit the asset code. See `../docs/security.md`.

## Rules it enforces

- Asset names may contain letters, digits, `_` and `-` only (1 to 64 characters): no `/`, `\`, `.` or empty name.
- All file access stays inside the kiln folder, after following symlinks: a symlink in `assets/`, `out/`, `notes/` or `versions/` that leads out is refused before anything is read, built or written. The exception is GLB paths for `kiln_compare`, `kiln_inspect` and `kiln_profile`, and an asset's reference model, which may be anywhere under `the folder that contains the kiln folder` (symlinks must lead there too). Relative GLB paths resolve against the kiln folder, so `out/barrel.glb` works.
- Tool calls run one at a time.
- stdout carries MCP messages only; logs go to stderr.
- No tool calls a paid API.

The rules live in `mcp/paths.js`; `test/mcp-paths.test.js` tests them (part of `npm test`).

## What each tool reads and writes

Paths are relative to the kiln folder. "Workspace" is `the folder that contains the kiln folder`. This is what the server itself touches; while a tool runs asset code, that code can also read or write anything you can.

| Tool | Reads | Writes | Runs asset code |
|---|---|---|---|
| `kiln_build` | `assets/<a>.kiln.js` (and its `.tweaks/.options/.break.json`), the reference GLB (workspace) | `out/<a>.glb`, `.report.json`, `.contract.json`, `.timeline.*`, `.state-*.glb` (by the build), `out/<a>.sheet.png` | yes |
| `kiln_look` | `out/<a>.report.json`, `out/<a>.glb`, the reference GLB | `out/<a>.sheet.png` | no |
| `kiln_compare` | the GLBs given (workspace) | `out/compare.png` | no |
| `kiln_inspect` | the GLB given (workspace) | nothing | no |
| `kiln_profile` | the GLB given (workspace) | nothing | no |
| `kiln_palette` | the palette module | `out/palette.png` | no |
| `kiln_list_assets` | the `assets/` listing, `out/*.report.json`, `notes/*.json`, `versions/*/v*/meta.json` | nothing | no |
| `kiln_read_asset` | `assets/<a>.kiln.js` | nothing | no |
| `kiln_write_asset` | nothing | `assets/<a>.kiln.js` (via a temp file in `assets/`), then everything `kiln_build` writes | yes |
| `kiln_notes` | `notes/<a>.json` | deletes `notes/<a>.json` when `clear` is true | no |
| `kiln_snapshot` | `assets/<a>.*`, `out/<a>.*` | `versions/<a>/vNNN/` (new folder, or `meta.json` of the last draft) | no |
| `kiln_versions` | `versions/<a>/v*/meta.json` | nothing | no |
| `kiln_restore` | `versions/<a>/vNNN/` | `assets/<a>.kiln.js` and its `.tweaks/.options/.break.json` (replaced or removed), then everything `kiln_build` and `kiln_snapshot` write | yes |

Every render (`kiln_build`, `kiln_look`, `kiln_compare`, `kiln_palette`, `kiln_write_asset`, `kiln_restore`) also uses the headless Chrome and its texture cache (`out/` or `KILN_CACHE_DIR`).

## Things to know

- `kiln_build` and `kiln_look` write `out/<asset>.sheet.png` and `kiln_compare` writes `out/compare.png`, the same files the CLI writes, so the last sheet rendered by either is the one on disk.
- `kiln_write_asset` and `kiln_restore` replace the asset's source. Call `kiln_snapshot` first if the current source is worth keeping.
- Chrome is closed when the client disconnects, after 10 minutes without a render (the next render relaunches it), and it is relaunched every 100 renders to release GPU memory. If Chrome dies, the next render relaunches it.
- Environment variables: `KILN_MCP_IDLE_MS` (0 keeps Chrome open for the whole session), `KILN_MCP_RECYCLE_AFTER`, `KILN_MCP_BUILD_TIMEOUT_MS` (default 120000). For tests only: `KILN_MCP_ROOT` points the server at another folder laid out like the kiln folder (builds then write to its `out/`, and the version tools refuse to run because `src/versions.js` always uses this folder's `versions/`). Unset, nothing changes.

## Test

```
node mcp/test-client.mjs
```

`npm test` runs the path tests (`test/mcp-paths.test.js`) against a temp folder. `mcp/test-client.mjs` is a separate smoke test: it starts the server over stdio, lists the tools, builds `barrel` twice and prints the timings and the content blocks, then calls `kiln_inspect` and `kiln_list_assets`.
