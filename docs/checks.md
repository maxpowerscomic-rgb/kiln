# Measured checks, defect codes and gates

Every `kiln build` runs a set of measured checks over the built asset before anything else looks at it (spec C3, H3). Each finding is a **defect**: a code from `lessons/taxonomy.json`, the part, a severity, a sentence with the numbers, and the numbers themselves. The checks cost no API money and add a few tens of milliseconds to a build.

What changes for an existing build: nothing that already existed. `check()` in `src/check.js` returns the same `errors` and `warnings`, word for word (`test/check-baseline.test.js` pins them for the five golden assets). The report (`out/<id>.report.json`) gains two fields, `defects` and `checks`, and the build prints one extra line per new finding:

```
  defect parts_not_touching knob: knob stands 21.5 mm off body, its nearest part; sink it 2 to 5 mm in
```

A finding that `check.js` already prints, as a warning or an error, gets a defect entry too (with `warning` or `error` set to that text, and the numbers where a check measured them), but no second printed line.

The checks can never fail a build by a fault of their own. A check that throws, or a finding that does not fit the defect format, becomes an entry under `checks.skipped` with the reason, and one printed line (`checks skipped: thickness (failed: ...)`). The build then goes on as it would without that check.

## What changes for a job

At the default gates, the builder sees `defect` lines with numbers in the output of its own `kiln build`. That is tool output, not prompt text: no prompt, prompt function or prompt argument changed, and the prompt-freeze test still holds. The server's build before each review runs the same checks, and the review event records them. A defect gated `fail` becomes an error, so the build exits 1 and goes through the existing path: a build with errors goes straight back to the builder, with those lines, without spending a review. `"gates": { "checks": "off" }` in `kiln.config.json` restores the old output exactly. A test builds two golden assets that way and compares the printed output byte for byte with the output of commit 537ae07.

## Gates

Defaults live in code (`LIMITS` in `src/gates.js`). To change them, add a `gates` object to `kiln.config.json` (or a file named by `KILN_CONFIG`):

```json
{ "gates": { "default": "warn", "thin_part": "fail", "scale": "off", "limits": { "touch_mm": 2, "boldThinShare": 0.0833 } } }
```

- Keys are a defect **code** (`thin_part`) or a **check** name (`thickness`); the code wins, with one exception: the `contract` check's own gate wins over its code, so `"export_invalid": "warn"` (to quiet mesh findings) never lets an invalid contract through. Set `"contract"` itself to relax that check. Values: `off` (not reported), `warn` (listed and printed; the build passes), `fail` (also an error; the build exits 1).
- Values are read case-blind (`"FAIL"` is `fail`). Any other value (`"error"`, `"strict"`) is treated as `warn`, so a typo never hides a defect. The build prints one line about it, for example `gates gates."thin_part" is "error", not off, warn or fail; treated as warn`, and the report lists it under `checks.config`.
- Two checks have their own defaults: `non_manifold` is `off` unless asked for, and `contract` is `fail`, because the games that read the contract need it valid (see the table).
- `"checks": "off"` switches every measured check off.
- `"default"` sets the gate for anything not named (normally `warn`).
- `limits` overrides any threshold below.

## The checks

| Check | Code(s) | What it measures | Default limit |
|---|---|---|---|
| `contact` | `floating_part`, `parts_not_touching` | Parts whose meshes touch (manifold `minGap`, not bounding boxes) form groups. The group with the most volume is the main mass. Every other group is measured against it, whether a single part or a cluster of parts touching only each other (two cubes stuck together, hovering off the base): a gap of more than 10% of the asset's size is `floating_part`, a nearer one `parts_not_touching`. The defect names the group's parts. | touching = gap up to 1 mm (`touch_mm`); `floatSearchShare` 0.1 |
| `overlap` | `z_fighting`, `buried_part` | Shared coplanar area between two parts, in cm2, and the share of a part's volume inside another (the numbers `check.js` already computes). | as `check.js`: 3% of the smaller part's surface; 97% inside (`buriedShare`) |
| `thickness` | `thin_part` | A part's thickness (below). Bold styles (low-poly, toon, voxel, and no style) check structural solids: a part made of separate solids (rivets, rungs, a pair of lamps) is judged solid by solid, and only solids at least 25% of the asset's size count. Other styles check every part. Thin by design and skipped: a glass finish or `material: 'glass'`; cut-out cards; parts listed in `meta.thin: [...]`; parts named as panes, windows, flags, sails, cloth, leaves, fronds, reeds, nets, wires, cables, ropes or lines. The style is the one Kiln uses for the asset: `meta.style`, else its batch's or its own preset in `library.json` (only read). A style written in words counts as not bold; no style at all counts as low-poly, as Kiln treats it. A part over 6 000 triangles (`splitMaxTris`) is judged whole, because splitting a scattered part such as a 1 200-shingle roof costs seconds. | bold: 1/100 of the asset's largest size (`boldThinShare`); others: 2 mm (`thin_mm`) |
| `detail_size` | `detail_too_small` | A part's largest size in pixels at contact-sheet distance (the whole asset in a 260 px cell). | under 1 px: minor; under 2% of the asset (`readableShare`): polish |
| `requirements` | `missing_named_part`, `options_missing_or_weak`, `joint_missing`, `anchor_missing`, `state_missing_or_wrong` | Names a brief or benchmark case requires: `checkRequirements(built, { parts, options, joints, anchors, states })`. Runs only when requirements are given (`runChecks(built, { required })`). | each missing name |
| `budget`, `ceiling` | `budget_exceeded` | Triangles against `meta.budget` and the detail tier's ceiling (already `check.js` errors, now coded). | `meta.budget`; 12 000 / 80 000 / 400 000 |
| `scale` | `scale_wrong` | The asset's largest size against its `meta.scaleClass` range, from the cheat sheet's table (kept as data in `LIMITS.scale`). No class: not checked. | handheld 0.05 to 1 m, person 0.3 to 2.5, prop 0.3 to 3, vehicle 2 to 15, building 4 to 40, landmark 30 to 60, backdrop 20 to 50 |
| `facing` | `export_invalid` | Only where the asset says which way it faces: parts named `*_left` / `*_right` should sit on +X / -X when it faces +Z. If most are the other way round, it faces -Z. Otherwise not checked, never guessed. | more than half on the wrong side |
| `origin` | `export_invalid` | `check.js`'s base-height and off-centre warnings, coded. | as `check.js` |
| `mesh` | `export_invalid` | Per part: inside-out (negative signed volume), triangles whose winding disagrees with their normals, palette UVs outside 0..1. | volume above 0; 2% flipped (`flippedShare`); 0 UVs outside |
| `non_manifold` | `export_invalid` | Edges shared by more than two triangles, with vertices welded by position (zero-area slivers are left out). **Off by default.** Kiln parts come from manifold solids, so on a built part this finds two solids of one part touching along a seam, or coincident welded vertices, not a broken export. It fired on 52 parts of good assets (driver's suit, kit_cottage's roof and shutters, kit_oak's wood, mo_marksman's scope, mo_soldier's stubble). Counting it reliably would mean following the solids' own topology through creasing and merging, which the exported geometry no longer carries. Turn it on with `"non_manifold": "warn"` for imported or hand-made meshes. | 0 |
| `degenerate` | `export_invalid` | `check.js`'s sliver-triangle warnings, coded. | as `check.js` |
| `materials`, `draw_calls`, `texture` | `export_invalid` | Material count (as `src/export.js` makes them), draw calls (one mesh per part), baked texture size, against the detail tier. | game 8 / 40 / 1024 px; high 16 / 120 / 2048; hyper 32 / 400 / 4096 |
| `contract` | `export_invalid` | The contract about to be written, checked against `contract.schema.json` (`src/contract-schema.js`); the build validates the exact object it then writes, and `--rig` builds go through the same gate. **Default `fail`.** | every field |
| `collision` | `export_invalid` | `meta.collision` declares a shape the contract does not know: a build warning too; the contract uses a box | known shapes |
| `rig` | `rig_joint_wrong`, `skinning_collapse` | `rigDefects(rigReport)` turns an existing `.rig.report.json`'s rig errors and warnings into defects (`src/rig.js` is unchanged). | each rig message |
| `check.js` | several | Every other `check.js` message with a matching code: invalid solids, unknown options and rides (`build_error`), state and option warnings, joint pivots. | as `check.js` |

`animation_foot_slide` and `animation_clipping` come from the motion checks (stage 4b) in the same defect shape.

**Thickness, and why this measure.** A part's thickness is the smaller of:
- (a) its smallest side along its own principal axes, and
- (b) 6 x volume / surface area.

(a) is exact for flat plates and straight rods at any angle. A thin rod laid diagonally has a large axis-aligned box but a thin principal-axis box. (b) is exact for cubes and spheres, and never below the true thickness of a box, rod or ball, so chunky parts are never called thin. (b) also catches curved thin shells that (a) misses, within a factor of 3. Ray-casting would be more exact on curved parts, but it is too slow to run in every build.

**Why 1/100 and not 1/12.** `REVIEW_LESSONS` asks first drafts for parts no thinner than 1/12 of the asset's size. As a check, that flagged 152 of the 187 existing assets (81%), so it describes a goal, not a defect. At 1/100 of the asset's size, about 2.6 px in a contact-sheet cell, a part reads as a line. Set `limits.boldThinShare` to `0.0833` to check the 1/12 rule.

**Speed.** The pairwise checks (`contact`, `overlap`) are skipped above 20 000 triangles, as `check.js` already does for overlaps. The report then lists them under `checks.skipped`, and the build prints `checks skipped: ...`. `report.checks.ms` holds each check's time.

| Golden asset | Triangles | Parts | Check time (ms) |
|---|---|---|---|
| barrel | 340 | 4 | about 3 |
| goblin | 3 552 | 7 | about 18 |
| wedge | 26 060 | 34 | about 57 (pairwise skipped) |
| rr_rock_spire | 8 304 | 2 | about 18 |
| tb_buddy | 8 416 | 24 | about 48 |

Across the assets the median is about 5 ms, and the slowest under 200 ms (`docs/defect-census.md`). The contact check first asks only "is anything within 1 mm?", which is cheap and skipped for pairs already in one group. It measures the gap to the main mass, widening its search in steps, only for the groups apart from it. `test/gates.test.js` times the checks on about 3 000 triangles in 25 parts: warm, interleaved with `check()` on the same asset, fastest of 15 each. The 25 spheres sit 0.5 mm apart, so every contact query runs. On the build machine the checks took 1.6 to 1.8 ms, 0.10 to 0.11 of `check()`'s time. The test fails above 0.2, which a 2x slowdown breaks while a loaded machine slows both alike, or above 150 ms.

## Defect codes

`lessons/taxonomy.json` (version 1) holds the spec's B2 list: for each code a title, a `kind` (`objective`, `style`, `taste`, `process`), whether a check measures it, its default severity, and the checks that emit it. `src/defects.js` validates instances (`validateDefect`, `normaliseDefect`).

An unknown code is never accepted and never dropped: it is appended to `lessons/quarantine.jsonl` (`KILN_LESSONS_DIR` moves it) for a person to review.

The B2 list has no code for a wrong origin or facing. Those findings use `export_invalid` (with check `origin` or `facing`) until the owner adds a code in a new taxonomy version.

A defect: `{ code, part, severity, evidence, suggestion, scope, confidence, fixedLater, check, measured, limit, source }`.
- `severity` is blocker, major, minor or polish.
- `measured` and `limit` carry units in their key names (`gap_mm`, `thickness_mm`, `shared_cm2`).
- `source` is `check`, `review_text`, `rig` or `motion`.
- `fixedLater` stays `null` until a later review shows whether the fix worked.
- In a report, each defect also has its `gate`, and `warning` when it is a `check.js` message.

## Review text to codes

`mapReviewText(text)` in `src/defects.js` is a keyword and pattern mapper (`MAPPER_VERSION` 1) over what the reviewer wrote. The reviewer's prompt is not changed. It gives coded defects with `source: 'review_text'` and a confidence of 0.4 to 0.7. Text it cannot map gets no code.

It reads only text that is a problem by construction: the fixes, the holding-back items, and follow-ups not marked fixed (with their diagnoses). It never reads the summary, the part grades or the weak-part reasons, which also carry praise. Within that text it works clause by clause:
- a clause that only praises ("the outline reads well", "the anchor is fine", "states look right") is skipped;
- words that turn a rule round cancel it ("not thin enough" and "thicker than needed" are not `thin_part`; "no missing parts" is not `missing_named_part`);
- "not a thin plate" still is `thin_part`.

Review events in the evidence store (`docs/evidence.md`, schema 2) now carry `defects`: the build's checks at review time, plus that text mapped to codes. Events written before this have none. `defectsOf(event)` maps their stored text when they are read, so the backfilled reviews count without rewriting the file. Counts made with different mapper versions are not comparable.

## Counting

```
node bin/kiln.js defects count [--by=code,style,model,critic,asset,family,source,kind] [--since=2026-12-01] [--top=20]
```

This reads `jobs/reviews.jsonl` without changing it, and prints, per group:
- `instances`: every coded defect;
- `assets`: the number of distinct assets;
- `weighted`: instances times their confidence (measured defects count 1, text-mapped ones 0.4 to 0.7);
- `from text`: how many of the instances were mapped from the reviewer's words rather than measured.

A backfilled `blocker` row that repeats a diagnosis already in a stored review's follow-up (same asset, item and diagnosis) is counted once.
- `model` is the builder model, and `critic` the reviewer.
- A backfilled review has no models of its own. It takes them from the same asset's job that ended at, or up to an hour after, the review.
- Backfilled events carry no style, so `--by=style` shows them as unknown.

## Census

`node scripts/defect-census.js` builds every asset in memory, with nothing written to `out/`, runs the checks with the default gates (`--gates='{"non_manifold":"warn"}'` to try others), and writes `docs/defect-census.md`: which assets trip which check, with counts by code. It fixes nothing.

`test/check-baseline.test.js` builds the five golden assets again (goblin takes about 12 s), even though the golden test builds them too. `node --test` runs each test file in its own process, so sharing that build would need a cache on disk, or a change to the golden summary's shape that the golden comparison would reject. The two tests run in parallel, so the suite's time grows less than that.
