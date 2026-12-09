# Low-poly kit

Clean, faceted low-poly props with gradient colours, in the manner of a KayKit pack.

## In brief
Faceted low-poly props from a few bold shapes. Round things have 8 to 12 sides; nothing thin or spindly.
Hard facets on angular parts (smooth: 20 to 30), smooth shading on rounded ones (smooth: 46 or more).
One swatch per material, two to four colours per prop. Metal trim sits slightly proud of what it wraps.
Small prop 150 to 500 triangles, weapon 300 to 900.

## Where the numbers come from

Read this before modelling or judging an asset. Every number was measured from the KayKit GLBs in
`../duelcast/public/assets/` (`kiln inspect`, `profile`, `compare`, plus a per-edge normal check) or comes from
the two match tests (`assets/barrel.kiln.js`, `assets/staff.kiln.js`). `~` means read off a render by eye.

**The look:** chunky and faceted. A few big primitives with large single-face chamfers, no small detail,
no textures. Each colour is a gradient, light at the top of the part and darker at the bottom, and faces that
point down are darker still. One material for everything.

## 1. Scale: pick a family and stay in it

| Family | Evidence | Use for |
|---|---|---|
| Kit / miniature (`kh_*`) | barrel 0.20 x 0.21 m, crate 0.21 m cube, tent 0.52 m, wall piece 2.0 x 1.1 m, tower 2.19 m | world props, buildings |
| Character (`char_*`, `prop_*`, `sk_*`) | skeleton 2.17 m, wizard 2.72 m with hat, staff 2.15 m, sword 1.50 m, shield 0.83 m, wand 0.97 m | anything held or worn |

Origins: kit props stand on y = 0, centred (`origin: 'base'`). Held props put the origin at the hand
(`origin: 'grip'`): staff spans y = -0.90..1.25, sword -0.33..1.17. Shields are centred on the origin.

## 2. Proportions: thicker than real life

| Thing | Measured | Rule |
|---|---|---|
| Barrel | 0.95 as wide as tall | storage props are near-cubic, never slender |
| Crate frame | 0.035-0.042 m wide on a 0.21 m side (17-20%); panel recessed 0.021 m (10%) | frames and recesses are 10-20% of the face |
| Weapon rack | every post, rail and base is 0.04 m on a 0.24 m prop (17%) | one member thickness per prop |
| Tent legs | 0.047 m on a 0.52 m tent (9%) | thinnest structural member: 9% of the prop's width |
| Staff shaft | 0.092 m diameter on 2.15 m (4.3%) | thinnest thing in the set; nothing below 4% of length |
| Staff grip / collar / orb | 1.8x / 2.4x / 5.8x the shaft diameter | each step in a stack is 1.3x or more; the hero feature 5x+ |
| Sword blade | 0.29 wide on ~0.75 long (39%), 0.052 thick (18% of width) | blades 20-40% as wide as long, 18-25% as thick as wide |
| Crossguard | 0.57 wide (2x blade width), 0.22 deep (4x blade thickness) | fittings overhang what they hold by 1.5-2x |
| Round shield | rim 0.09 deep on 0.83 diameter (11%); boss ~40% of the diameter | discs are 10% or more thick |
| Barrel hoop | 0.03 tall (14% of barrel height), proud of the wood by 0.005 (5% of radius) | bands: 12-15% of height, step out 4-6% of radius |

Smallest feature KayKit keeps is about 2-3% of the prop's longest dimension (hoop step 2.4%, staff tip 4%).
Anything smaller is left out.

## 3. Sides on round things

- **8 sides** is the default: barrel, staff shaft, collar and cap, wand and both grips all measure 8.
- **6 sides** for small secondary pieces (barrel bung, staff tip gem, handles under 0.04 m radius).
- **10-12 sides** only for a hero disc seen face-on: target ~10, staff orb 12, shield rim 16-20.
- Buildings follow their plan (the tower is a hexagon; its trim rings are 12 and 24).
- 16+ sides on a kit-scale prop is a defect. The one dense round form measured is the shield's boss, a smooth
  dome at the focal point; `sphere()` at its default 16 segments is too dense anywhere else.
- Parts that share an axis use the same side count and rotation, so their corners line up.

## 4. Edges and bevels

- **Boxy wooden props have no edge bevels.** Crate, rack and tent: every edge is a hard 46-104 degree corner.
  Their softness comes from thickness and recesses. Recess walls slope (the crate's by 18 degrees) to catch light.
- **Round props use big single-face chamfers, never fillets:** barrel ends chamfer in 25% of the radius over 17%
  of the height; the hoop's top bevel is 37% of its height; the staff collar's chamfer is half its radius.
- So a bevel is absent, or 15-40% of the feature it sits on. Micro-bevels under 5% cost triangles and are invisible.
- In Kiln: chamfer inside the `lathe` profile; `slab({ bevel })` for blades and planks (one flat face).
  `box({ round })` and `soften()` are almost always wrong for this style.

## 5. Hard and smooth shading

| Asset | Hard edges (angle between the two faces) | Smooth edges |
|---|---|---|
| crate, rack, tent | all (46-104) | none |
| barrel | 128 (45-93) | 84 (10-45) |
| wand | 59 (44-74) | 111 (3-47) |
| target | 52 (71-107) | 30 (34-38) |
| staff | 199 (21-125) | 269 (4-45) |

- KayKit's rule is **smooth up to 45 degrees, hard above.** The 45 degree corners of an 8-sided cylinder are
  smooth-shaded (facets blend softly) while every rim, cap and chamfer over 45 stays hard.
- In Kiln: `smooth: 46` on round and turned parts. Rebuilding the barrel at 46 instead of 20 moved it visibly
  closer to the original. `smooth: 20-25` gives a harder faceted read; use it only if the whole asset does.
- Flat parts with 45 degree chamfers (blades, planks, crossguards): `smooth: 30`, or the chamfer blurs.
- Cut gems `smooth: 15` (every facet flat); orbs and cabochons `smooth: 70`. `k.parts.look(kind)` encodes all of this.

## 6. Colour

- **Colours per prop:** 2 for simple props (crate, rack, tent, wand), 3 for most (barrel, target, sword, shield),
  4 for a hero prop (staff: wood, teal, iron, gem), 4-5 for a building. More than 4 on a prop is a defect.
- **One saturated accent at most,** on the focal point (gem, liquid, flag, target rings). The rest is wood,
  metal, stone, leather or cloth.
- **Two tones of one material** before a new colour: the crate's frame is darker than its panels (brightness
  0.36-0.41 against 0.44-0.51); the barrel's lid is lighter than its sides.
- **Gentle gradients.** Within one colour on a small prop, KayKit's brightness changes by only 0.03-0.15 (barrel
  wood 0.31-0.42, iron 0.54-0.67). Big ranges are for big surfaces (tent roof 0.44-0.74, tower stone 0.27-0.64).
  In Kiln use part of the swatch:

  | Material | Swatch | `grad` | From |
  |---|---|---|---|
  | wood | `wood_red` | `[0, 0.8]` | barrel body |
  | iron fittings | `iron` | `[0, 0.3]` bands, `[0.05, 0.45]` collars and caps | barrel hoop, staff collar |
  | cloth or leather grip | `teal`, `leather` | `[0.35, 0.95]` | staff grip |
  | gem | `gem_*` | full range, `under: 0` | staff orb |

  The iron swatch runs from light grey to near black; all of it on one fitting looks dirty.
- **The dark underside line.** Faces pointing down take the dark end of their swatch (`under: 0.8`, the default).
  It only shows where the geometry has a hard down-facing face: give bands, rims, lids and guards an undercut
  at least 2% of the prop's height (the hoop's is 0.005 m on a 0.21 m barrel). In the `low` view it must read as
  a dark line under every band. Up-facing bevels are the highlight; do not paint a lighter colour on them.
- Set `gradAxis` on parts that lie flat. No `finish` on the base style (KayKit is matte): gems, glass, glow only.

## 7. Triangle budgets (whole asset)

| Type | KayKit measured | Kiln `meta.budget` |
|---|---|---|
| Set dressing: rack 42, flag 48, tent 86 | 40-100 | 150 |
| Small prop: crate 132, wand 150, target 156, barrel 240 | 130-250 | 400 |
| Hero hand prop: book 292, staff 440, sword 457, shield 500 | 300-500 | 800 |
| Modular structure: fence 284, wall 504 | 300-500 | 800 |
| Building: tower 2,138 | ~2,000 | 3,000 |
| Character: wizard body 4,509 (5,683 with props), skeleton 5,288 | 4,500-5,500 | 6,000 |

Kiln's solids are closed, so it runs 1.4-1.8x KayKit (barrel 340 against 240, staff 778 against 440); the budget
allows for that, and over 2x the KayKit figure is a defect. Costs: a 6-point closed `lathe` ring at 8 sides is 96,
each extra profile point 16, a fused rivet 12-18, a chain link 64. Spend on the silhouette and the focal point.

## 8. Silhouette

- Nameable from the `silhouette` view alone at thumbnail size.
- **Big, medium, small:** one dominant mass, one or two secondary, one accent. Staff: orb; grip and collar; cap.
- **Steps, not lines:** a band, rim, grip or collar must move the outline by 2% or more of the prop's size.
- **One asymmetry or break** on a hero prop: the staff's one-sided claw, the wand's kink, the notches in the
  skeleton's blade and shield rim. Kit props (crate, barrel, rack) stay symmetric.
- Tapers and flares, not straight tubes: grips pinch to 1.2x the shaft and flare to 1.75x.

## 9. Avoid

- Realistic thinness: blades under 15% as thick as wide, legs under 9% of the prop, discs under 10%.
- Smooth blobs: default spheres, rounded boxes, 16+ sided cylinders, `soften()` on props.
- Small detail: nails, wood grain, stitching, rivets under 3% of the prop or more than 8 of them. KayKit's
  barrel and crate carry none; rivets belong on hero props (shield, chest).
- More than 4 colours, more than one saturated accent, the full iron gradient.
- Parts that float, are paper-thin, or only touch: sink every joint at least 2 mm into its neighbour.
- Mismatched side counts or rotations on one axis. Micro-bevels. Any bevel on a boxy wooden prop.

## 10. Start from the parts library

`k.parts` (`src/parts.js`; catalogue: `node bin/kiln.js build _parts`) holds these numbers as defaults, with
`look(kind)` for the colour recipes. Change a piece's numbers before writing a new profile.

## 11. Critic checklist (100 points)

Score from the sheet (`3/4,front,side,top,low,wire,silhouette`) and the build report. Under 70 goes back to the
modeller with the failed lines quoted. A reference match score is reported alongside; it does not replace this.

| # | Check | Points |
|---|---|---|
| 1 | **Silhouette.** Nameable from the silhouette view; big, medium and small masses; every band, rim and grip steps the outline by 2%+ | 20 |
| 2 | **Chunkiness.** Nothing thinner than section 2 allows (9% legs, 15% blade thickness, 10% discs, 4% shafts); stacks step 1.3x+; right scale family, size within 15% of a comparable KayKit asset | 15 |
| 3 | **Sides and edges.** 8 sides by default (6 small, 10-12 hero disc); shared-axis parts aligned; bevels absent or 15-40% of their feature; no fillets or rounded boxes | 10 |
| 4 | **Shading.** `smooth` 46 on round parts, 30 on chamfered flat parts, 15 on cut gems; rims and caps hard; no smear across a 60+ degree edge | 10 |
| 5 | **Colour count.** 2-4 colours; one saturated accent at most, on the focal point; two tones of a material used before a new colour | 10 |
| 6 | **Gradient and underside.** Sub-range gradients as in section 6; every part light above and darker below; a dark line under every band and rim in the `low` view | 10 |
| 7 | **Triangle economy.** Inside the Kiln budget for its type; no part over 40% of the total unless it is the focal point; no dense patches on flat areas in the wire view | 10 |
| 8 | **Detail discipline.** No feature under 2-3% of the prop; 8 rivets or fewer, each 3%+; nothing from the Avoid list | 5 |
| 9 | **Game-ready.** No ERROR lines; origin right for its kind (base or grip); nothing floating, paper-thin or inside-out; faces +Z | 10 |
