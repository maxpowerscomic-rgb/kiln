# Security: what a Kiln build can do

## An asset file is a program

A `.kiln.js` file is an ES module. Kiln imports it and calls its default export to get the parts. Nothing limits that code: it runs in Node with the permissions of the user who started the build, so it can read, change or delete any file that user can, start processes and use the network.

That holds for every way a build starts: `node bin/kiln.js build`, the app, the job runner and the MCP tools `kiln_build`, `kiln_motion`, `kiln_write_asset` and `kiln_restore`. The same goes for surface and decal recipes (`*.surface.kiln.js`, `*.decals.kiln.js`).

So building a `.kiln.js` file from someone else is running their code. Read it before you build it, or build it on a machine or account you do not mind it touching. Kiln has no sandbox.

## What the MCP server lets a caller name

The path rules in `mcp/paths.js` limit which files a tool call can make the server read, render or write. They do not limit the asset code (see above).

- An asset name is letters, digits, `_` and `-`, 1 to 64 characters: no `/`, `\`, `.`, or empty name.
- Every per-asset file the server reads or writes (`assets/`, `out/`, `notes/`, `versions/<asset>/`) and every file it writes in `out/` must resolve inside the kiln folder after following symlinks. A symlink that leads out is refused before anything is read, built or written.
- A GLB named in `kiln_compare`, `kiln_inspect` or `kiln_profile`, and an asset's reference model, must resolve inside the workspace (the folder that holds the kiln folder), symlinks included.
- No MCP tool calls a paid API.

`test/mcp-paths.test.js` checks these rules, both directly and through the real tools over stdio against a temp folder (`KILN_MCP_ROOT`).

Limits: the checks run just before each read or write, so a process that swaps a file for a symlink in between could still race them. They guard against a careless or confused caller on this machine, not against another local user.

## Requirement: no hosted build API until builds run in isolation

Kiln must not offer a hosted or public build API (a server that builds asset files sent by other people) until every build runs in isolation: a separate process with no access to the host's files beyond its own input and output, no network, and limits on memory and time (for example a container or a VM per build). Without that, a hosted API would run any visitor's code on the server with the server's permissions. This requirement blocks any such API; there is none today.
