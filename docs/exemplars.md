# Exemplars: the index and retrieval (spec C1)

An exemplar is a compact description of an accepted asset, so a builder can be shown what a good asset of its family looks like. It is made only from what a build and its contract already know. **Never the source code, never a prompt, never a reference image, never a path.** This part builds the index and the retrieval function. It does not touch any prompt: whoever wires it into the builder does that later, from `retrieve()` and `formatExemplar()`.

## What is in an exemplar

id, project, family and subtype, style (`standard` is written `low-poly`, as Kiln treats it), scale class, size and proportions (w : h : d with h = 1), each part's name, swatch or `surf:<type>`, finish, triangles, share of the height and centre as fractions of the bounds, what rides on what; options (key, choices or range, parts changed); joints (part, type, range); anchors (name, place as fractions); states; breakable settings; rig summary (bones, clips); triangles against budget; the `parts.*` helpers its source calls (names only); the kit it belongs to; and known pitfalls: the defect codes that reviews or checks recorded against it, read from the evidence store through `defectsOf` (read only).

## Family and subtype without a model

`exemplars/families.json`: ordered keyword lists for the ten classes of `bench/cases` plus `other`. The words of the asset's id (split on `_` and case changes), library title and the first 80 characters of its prompt are matched; the first family with a matching keyword wins, and the keyword is the subtype. A keyword of 4 or more letters also matches a word that starts with it (`pickupA` matches `pickup`); a shorter one must match a whole word (`car` is not `carpet`). `rigged_character` is assigned from the build (it has a rig), never from words. Edit the file to teach it a word; `test/exemplars.test.js` checks it on real ids.

## Projects (a hard rule)

`exemplars/projects.json` maps id prefixes to projects (longest prefix wins): `kit_` and `dk_` are Kiln's own demo assets; add a prefix for each of your projects. Exact ids under `"ids"` win over prefixes. An exact id also overrides the project an older index recorded, so no rebuild is needed. Anything else is `unassigned`, which is private to `unassigned`.

`retrieve()` returns only exemplars of the asking job's project, of the projects listed in `open` (`kiln`), and of projects or asset ids listed in **`shareable`**. `shareable` ships empty. The owner decides what goes in it: a project name (`"mygame"`) opens every asset of that project to every job; an asset id (`"mygame_oak"`) opens only that asset. A job that names no project is `unassigned`: it sees only unassigned and open exemplars, never everything.

## What counts as accepted

An asset is indexed when it builds without errors and: it has no job in `jobs/log.jsonl` (`basis: hand`), or it has a saved whole-number version (`basis: version`), or its last job finished with a score (`basis: score`, with the final score). A failed job, a job with no score, a rejected or abandoned outcome in the evidence store, or draft versions alone do not count. Nothing else is judged. Retrieval prefers hand-written assets, then higher scores.

## Commands

| Command | What it does |
|---|---|
| `kiln exemplars build` | builds every candidate asset in memory (nothing exported, nothing in `out/`; a baked part is described by its surface type, no bake is needed) and writes `exemplars/index.json` |
| `kiln exemplars find --family=<f> --style=<s> --project=<p> [--subtype=<w>] [--n=2]` | prints the best exemplars in the text form |
| `kiln exemplars list` | one line per exemplar |

`--index=<file>` points any of them at another index. The index is **generated and git-ignored** (`exemplars/index.json`): it derives from the assets and from local jobs and evidence, which differ between machines. On 2026-12-10 it indexed 190 of 193 assets in 287 KB (compact JSON, about 1.5 KB each). The three skipped have build errors (`kit_cottage`, `mo_kit`, `rr_ruin`).

## Retrieval and the text form

`retrieve({ family, subtype, style, project, n })`: only the family asked for, only exemplars the project may see, ranked by subtype match (+20), style match (+10), basis (hand +12, version +6, score +2) and score (+score/10), minus a little for known pitfalls; at most `n` (default 2, at most 10).

`formatExemplar(e)`: at most 120 words and 900 characters. Part plan and proportions first, then options, joints, anchors, states, breakable and rig, the `parts.*` pieces and kit it uses, then known pitfalls. Over the cap, the part list is cut first (the biggest parts stay) and then the other lists. It holds no absolute path and no prompt text (`usage` snippets in a contract are never read).
