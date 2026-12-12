# Locked parts

```
node bin/kiln.js lock car body wheel_l     # keep these exactly as they are now ("all" for every part)
node bin/kiln.js lock car                  # list what is locked
node bin/kiln.js lock car body --update    # take the code's current version of body, and lock that
node bin/kiln.js unlock car body           # let the code decide again
```

MCP: `kiln_lock` with `action` `lock`, `unlock` or `update`.

A lock stores the part itself (its mesh, position, colours, surface settings and joint) in `assets/<id>.lock.json`. Every later build, including other options and the rigged build, uses that copy whatever the code says. If the code changes the part, the locked copy is used and the build warns. If the code drops it, the part is put back and the build warns. Commit the file with the asset.

**What stays the same:** triangles, positions, normals and palette colours, including a gradient that spans the whole asset. **What can still differ:** in an asset with baked surfaces, all parts share one texture, so a locked part's place and sharpness in it can change when other parts change; and shading from neighbours (occlusion, dirt) follows the neighbours. `meta.simplify` and lighter levels also run on locked parts.

**Cannot be locked** (refused with the reason, and nothing is locked): cut-out cards, scattered copies, bent parts whose grain follows the bend, and parts painted with a `where:` function.

Restoring an old version does not change locks: the locked copies still win. Unlock first to get the old parts back. The build replay shows the code's own shapes, not the locked copies.

**Detail levels.** A lock keeps the part's exported geometry at every level, including past `meta.simplify`. If locked parts no longer fit a level's budget, the build fails with the number of triangles short and changes nothing. A level added after locking is reported as not pinned. Locks made before this need `--update`.

A rebuild also warns when a part, anchor, joint, option or state listed in the last contract is gone.
