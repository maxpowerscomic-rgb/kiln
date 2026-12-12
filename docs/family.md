# Comparing exports, families, test bakes

## What moved: `kiln diff old.glb new.glb`
Every named part that moved, resized, reshaped, appeared or vanished, at each detail level, in millimetres (MCP `kiln_diff`). Copy the old GLB aside before rebuilding. `--json` for the numbers.

## One body for a family: `kiln family <name> [asset ...] [--rig]`
Give members `meta.family: '<name>'`, or list them (MCP `kiln_family`).

**Part identity.** Every mesh in an export gets a hash of its geometry, material and textures, and contract data (joint, bone, finish, break piece). Where the part sits, its name, and its number in a list are left out: those belong to the member. A part two or more members use goes once into `<name>.family.glb`. Detail levels and break pieces are parts too. Files, in `out/family/<name>/`:
- `<name>.family.glb`: the shared parts with their contract data.
- `<id>.diff.glb`: hierarchy, placement, skeleton, clips, anchors, bonds and the member's own parts; each shared part is an empty node naming a hash.
- `<name>.family.json`: per member, shared parts by hash, own parts, and byte sizes. The hashes are here and in the GLBs, not in each asset's contract file.

**Rigged** (`--rig`, files named `<name>.rig.*`): vertices are matched by bone name and bind position, so skeletons that list bones in another order still share, and members keep their own clips. The bones a part uses must sit in the same place. **Breakable:** piece counts are shared out by the first breakable member's size, so identical parts break into identical pieces; a member may therefore break into a slightly different number of pieces than its ordinary export.

**In a game:** `runtime/kiln-family.js`:
```js
const crew = familyLoader(THREE, new GLTFLoader(), './family/crew/crew.family.json');
const medic = await kiln.load(crew, 'medic');      // or (await crew.load('medic')).scene
```
Parts of assets with baked surfaces rarely match, since each asset has its own texture; the report says when nothing was saved.

## Test bake: `kiln patch <asset> <part> [--view=front]`
Bakes one named part at the asset's final texture size and writes a close-up, with the time taken and a rough estimate for the whole asset (MCP `kiln_patch_bake`). Baked surfaces (`surf`) use the real bake shader on that part only, so shading from neighbouring parts is missing. Other assets bake occlusion, edges and dirt. It picks a whole part: make the rim its own part to test it alone.

## Repaints
Dirt and edge maps depend on shape, texture layout and size, not colour, so a repaint reuses them, for `meta.wear` and for baked surfaces (`surf`). On a 2048 px test a surface repaint took 0.6 s instead of 2.2 s, with the same bytes as a full bake. The newest 12 surface sets are kept (up to 33 MB each) in `out/.wear`; `KILN_WEAR_CACHE=0` turns it off.
