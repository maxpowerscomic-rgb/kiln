# Kiln roadmap: closing the gap to Blender

Written 2026-12-01. This is a plan, not a claim. Kiln today makes stylised game props well. It does not match Blender, and some of Blender it should never try to match.

## What "the best modelling tool for agents" means

Blender is built around a person's hands and eyes: viewport navigation, selecting vertices with a mouse, sculpting with a pen. An agent has neither. What an agent has is the ability to write and revise code quickly, read numbers exactly, and look at many still images.

Kiln's bet is that an agent-first tool wins by being strong at three things:

1. **Everything is code that can be diffed, replayed and versioned.** Nothing is hidden state. This is already true.
2. **The agent can always see and measure what it made.** Contact sheets, close-ups, match scores and checks are built, and need to go further.
3. **A second agent judges the work against a written standard.** The critic round and style guide are now built.

The goal is not Blender's feature list. It is Blender-quality output for the kinds of assets games need.

## Where Kiln stands against Blender

| Area | Blender | Kiln today | Gap |
|---|---|---|---|
| Hard-surface modelling | Mesh editing, modifiers, booleans, bevels on any edge | Primitives, lathe, extrude, slab, sweep, hull, booleans, rounding at creation time | Bevels after booleans; lofting between shapes; arrays along curves |
| Organic modelling | Sculpting, subdivision surfaces, metaballs, remeshing | `soften` (smooth and subdivide) only | Large. Needs blob (signed-distance) modelling and subdivision control |
| Surface colour | UV unwrapping, texture painting, image textures | Shared gradient palette, colour bands, nine procedural surface details | Painted detail (runes, stripes, decals); real UV unwrapping |
| Materials | Full node graph, physically based | Twelve finishes: chrome, pearl, glass, glow and others | Bump detail (normal maps); roughness variation; layered materials |
| Styles | Anything | Gradient-toon, voxel, smooth with physical finishes, flat low-poly | Outlines and cel shading; realistic textured surfaces |
| Rigging | Armatures, automatic weights, weight painting, constraints | None yet | Slice 2: KayKit-compatible skeleton with rigid parts per bone |
| Animation | Keyframes, curves, non-linear mixing, shape keys | None yet | Slice 3: keyframe vocabulary and motion-review sheets |
| Effects | Particles, hair, smoke, fluid and cloth simulation | Five light shader effects (fire, smoulder, sparkle, glow, smoke) | Trails, magic circles, dissolve; no simulation, by design |
| Rendering | Cycles (film quality), Eevee | Real-time studio renders for judging | A high-quality still renderer for marketing shots |
| Optimisation | Decimate, level-of-detail tools, baking | Triangle budgets and checks only | Simplify to budget; automatic low-detail versions; baking |
| Scene assembly | Full scenes, instancing, collections | One asset per file; assets can import each other | Kits and scenes built from many assets |
| File formats | Dozens | GLB out; GLB in as a reference only | Importing a GLB as editable geometry; FBX and USD out if a target engine needs them |

## The order to close it

Each step is chosen because it raises the quality ceiling of what comes out, not because Blender has it.

1. **Characters: skeleton, rigid skinning, KayKit clips** (plan slice 2).
   - This is the riskiest unproven part and the one games need most.
2. **Animation authoring** (plan slice 3).
   - A keyframe vocabulary, contact sheets across time, foot planting.
3. **Organic forms through blob modelling.**
   - Shapes defined as smooth-blended blobs, meshed and simplified to a budget.
   - This is what creatures, faces, rocks, trees and cloth folds need. It replaces sculpting for an agent.
4. **Bevels and edge control after booleans.**
   - Today a boolean cut leaves a knife-sharp edge. Professional hard-surface work softens every edge.
5. **Painted detail and bump detail.**
   - Decals and stencils (runes, stripes, emblems) placed by projection.
   - Normal-map versions of the procedural details, so wood grain and hammered metal catch light and are not only printed on.
   - Real UV unwrapping (the xatlas library) for assets that need a unique texture.
6. **The realistic style.**
   - Texture sets per material: colour, roughness and bump together.
   - Baking high-detail shapes down onto low-triangle models.
   - This is the largest step and depends on steps 3 to 5.
7. **Optimisation.**
   - Simplify to a triangle budget, automatic low-detail versions, merging parts to cut draw calls.
8. **Kits and scenes.**
   - Building sets of matching pieces (a dungeon kit, a village kit) with shared measurements, and assembling scenes from them.
9. **A high-quality still renderer.**
   - Path-traced beauty shots for store pages and trailers.

## What Kiln should not copy from Blender

- **Sculpting with a brush.** An agent cannot do it well. Blob modelling reaches the same shapes through code.
- **Physics simulation** (cloth, fluid, smoke). It is slow, hard to judge from stills, and games fake it with shaders anyway.
- **The video editor and compositor.** Other tools do this.
- **A general node-graph interface.** Code is the agent's node graph.

## What already goes beyond Blender for an agent

- A full build history that replays line by line, and exports as a time-lapse.
- Every version kept, with the instruction that produced it.
- A match score against a reference on every build.
- A critic that reviews each result against a written style guide.
- Notes pinned to parts, and marked-up reference pictures, as direct input to the next version.

## The honest limits

- **Taste.** The tool makes iteration fast and judged. It does not supply an art director's eye. Your notes and the critic are how taste enters.
- **Photorealism.** It needs steps 3 to 6 and is far away. Stylised and "somewhat realistic" are reachable; film-quality realism is not a near-term goal.
- **Cost and time.** Each request runs one or more agents for several minutes on your Claude usage. The job log (`jobs/log.jsonl`) records the time, token count and cost of every request, so this is measured.

## Surfaces and model texturing (added 2026-12-03)

**Built:** surface recipes, tiling texture sets, decal sheets, a tiling reviewer, contact sheets and a game runtime. See `SURFACES.md`. Step 6 above ("texture sets per material: colour, roughness and bump together") now exists for tiling materials.

**Not built: baking wear, dirt and occlusion onto a Kiln model.** The model pipeline cannot take it without a rewrite. What blocks it:

1. **No unique UVs.** `src/build.js` points every triangle's UVs into a palette swatch: `swatchUV(swatch, t)` with u fixed at 0.5 and v along the gradient. Every part shares the same thin strip of the atlas, so a texel stands for thousands of places on the model. Parts with a `detail` get wrapping UVs that repeat around the part. A baked texture needs one texel per place.
2. **No unwrapper.** Unique UVs need a chart-and-pack unwrap (xatlas is the usual one, as WebAssembly). Kiln has none, and nothing in `node_modules` provides one.
3. **Export writes one UV set and shared materials.** `src/export.js` writes only `TEXCOORD_0` (the palette UVs) and shares one material per finish across all parts and assets. A baked texture needs a second UV set (`TEXCOORD_1`), and one material per model that carries its own colour, occlusion and roughness textures. That changes how every model is exported, which is a change to existing model features.
4. **No ray casting for occlusion.** Baking occlusion needs rays against the model from each texel. Kiln has no BVH (`three-mesh-bvh` is not installed). The other route is rendering texel positions in the headless Chrome, which also needs (1) first.
5. **Breakable pieces and state models** are exported from the same parts and would each need the bake, or a rule for sharing it.

**Proposed order, when wanted:**

1. Add xatlas (WebAssembly) as an optional step: `kiln bake <asset>` unwraps a copy of the built parts into `TEXCOORD_1`. The palette UVs stay untouched, so nothing existing changes.
2. Bake in the headless renderer: draw the model in UV space and write world position and normal per texel, then occlusion by rendering hemisphere depth or ray casting with three-mesh-bvh.
3. Compose wear from those maps with the surface operators: edge wear from curvature, dirt from occlusion and height (more toward the bottom), scratches from the decal makers. Write `out/<id>.worn.glb` beside the normal model, with the baked textures on a second material.
4. Contract: the worn model's file, texture sizes, and a switch a game can blend (clean to dirty).

**What a game can do now without it:**

- Put the decal sheets (scratches, dirt smears, mud splats) on models with `DecalGeometry`.
- Use a triplanar dirt and wear pass in the car shader: a surface set's colour, normal and orh read by world position, masked by height above the wheels and by facing. It costs about 6 texture reads, needs no UVs and works on every Kiln model as it is.
