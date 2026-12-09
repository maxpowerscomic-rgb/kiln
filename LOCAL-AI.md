# Using a local AI with Kiln

Kiln can use a model running on your own machine as the builder, so a request costs nothing. This page is for two readers: you, setting it up, and the local model itself, which is given the second half of this page's rules in every request.

## Connecting a local model

Kiln looks for any server that speaks the OpenAI chat format:

| Server | Address Kiln checks |
|---|---|
| LM Studio | `http://localhost:1234/v1` |
| Ollama | `http://localhost:11434/v1` |
| llama.cpp server | `http://localhost:8080/v1` |
| Anything else | add it to `kiln.config.json` as `"localServers": ["http://host:port/v1"]` |

1. Start the server and load a chat model.
2. Open Kiln's home screen. Local models appear in the Builder and Reviewer pickers with "(local)" after their names.
3. Pick one as the Builder and create an item as usual.

No key is needed and nothing leaves your machine when both pickers are local.

## What to expect

- **Model size matters a lot.** Writing a correct asset file is a coding task with spatial reasoning. Models under about 7 billion parameters rarely produce a file that builds. A coding model of 14 to 32 billion parameters is a realistic minimum for simple props.
- **Vision helps.** A model that can see is sent the render after each build. A model that cannot see works from the build report alone (triangle count, size, warnings), unless assisted mode is on.
- **Quality will be below Claude Opus** on anything complicated. Simple, blocky props are the best fit.
- **Speed depends on your hardware.** A job makes up to six model calls of a few thousand tokens each.

## Assisted mode

Assisted mode lets a local builder hand off only what it cannot do. It is a switch on the home screen, used when the Builder is local.

| Hand-off | When it happens | Who does it |
|---|---|---|
| Looking | the local model has no vision | a small Claude model describes the render in a few sentences |
| Reviewing | you asked for reviews | the Reviewer you picked (Claude or local) scores the result |
| Rescue | the local model fails to produce a clean build twice in one stage | the Claude builder fixes the file |

Each hand-off is logged on the job card with its token cost, so you can see exactly what was not free.

With assisted mode off and a local Reviewer, a job uses no Claude tokens at all.

## The protocol (for the local model)

Kiln talks to a local builder in plain conversation. No tool-calling is used.

1. **Kiln sends** the request, the rules, the modelling cheat sheet (`CHEATSHEET.md`) and the house style guide (`STYLE.md`).
2. **You reply** with the complete asset file inside one fenced `js` code block, and no other text.
3. **Kiln builds it** and replies with one of:
   - the build errors, or
   - the build report (triangles, size, warnings), with the render as a picture if you can see, or a written description of it in assisted mode.
4. **You reply** with the complete corrected file in one `js` block, or the single word `DONE` if it matches the request.
5. This repeats for at most six builds.

Rules that matter most:

- Always send the whole file, never a fragment or a diff.
- Use only the functions and option names in the cheat sheet. Unknown swatch, finish or detail names stop the build.
- Units are metres. +Y is up. Box, cylinder, cone, lathe, extrude and slab shapes stand on y = 0; sphere, torus and capsule shapes are centred on the origin.
- Every part needs a unique name.
- Keep triangles inside `meta.budget`.

A minimal valid file:

```js
export const meta = { name: 'crate', budget: 300 };
export default ({ box, part }) => [
  part('body', box(0.4, 0.4, 0.4), { swatch: 'wood', detail: 'planks', smooth: 20 }),
  part('lid', box(0.44, 0.05, 0.44).at(0, 0.4, 0), { swatch: 'wood_dark', smooth: 20 }),
];
```

## What a local AI can do in Kiln

Everything a builder can do: create items from a request, apply edits and pinned notes, revise after a review, and use every shape, finish, surface detail and effect in the cheat sheet. It cannot yet be the "looker" in assisted mode; that role is Claude's.

## Other ways in

- **MCP server:** `mcp/server.js` exposes build, look, compare and version tools to any MCP client, including local agent frameworks. See `mcp/README.md`.
- **Command line:** `node bin/kiln.js build <id>` is the same tool the agents use. See `README.md`.
