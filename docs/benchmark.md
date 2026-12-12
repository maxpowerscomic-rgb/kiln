# Benchmark

The benchmark measures Kiln the same way every time, so a change (a prompt, a model, a lesson set, a code change) can be judged by numbers instead of by feel. Spec A4 asks for it; `docs/level-up-plan.md` stage 2 describes the build.

**No outside baseline.** The owner decided not to buy or connect Meshy or Tripo. There is no import slot for their output, and nothing here compares against them. Kiln is compared with itself, across commits, models, prompts and lesson sets.

## Cases

`bench/cases/<id>.json`, 20 files, at least one per class: `prop`, `weapon_tool`, `vehicle`, `foliage`, `building_kit`, `humanoid`, `creature`, `surface_decal`, `breakable`, `rigged_character`. A case holds:

| Field | Meaning |
|---|---|
| `id`, `class` | name and one of the ten classes |
| `prompt` | a complete request, as the owner would type it |
| `references` | reference images or links (may be empty) |
| `style`, `budget`, `scaleClass` | the style preset, the triangle budget, the scale class (null for surfaces) |
| `required` | only what the request itself asks for: `parts`, `options`, `joints`, `anchors`, `states` (a name is allowed only if the prompt literally contains it, case-insensitive, `_` equals a space; the validator checks) and counts `minOptions`, `minJoints`, `minAnchors`, `minStates`. A generated asset is held to this alone |
| `handExpect` | the hand asset's own names (same five lists), checked by the hand tier only. Held to a new asset they would just measure whether it picked the same names |
| `rig` | for characters `{ bones: "humanoid22" or "any", clips: [...] }`, else null |
| `hand` | the existing hand-written asset (`id`), `surface:<id>` or `decals:<id>` that stands for the case in the free tier, or null |
| `baseline` | the first matching create job in `jobs/log.jsonl`: `{ source, assetId, scores, costUsd, seconds }`, or null |
| `breakable`, `note` | optional |

`jobs/log.jsonl` keeps only the first 120 characters of a prompt, so a baseline is matched on those 120 characters. Five cases have a baseline today (the chest, the basketball net, the short sword, the rally car, the willow); the rest have none, and none is invented. `kiln bench cases` lists them. `test/bench-cases.test.js` checks that every file is valid and every class is covered.

The hand assets build in Node without a texture bake where one exists. Four baked assets (`rr_gate_arch`, `rr_ev_bison`, `tb_buddy`, `original_rally_raid`) are built and checked but their GLB export is skipped ("skipped: needs bake"), so they have no draw-call or material count. `rigged_human` points at `kit_human`; if the asset is missing the runner reports `skipped: asset not found` and carries on.

## Tiers and what they cost

| Tier | Command | Cost | What it does |
|---|---|---|---|
| hand (default) | `kiln bench` or `npm run bench` | free, about a minute for 20 cases (45 to 65 s measured under load) | builds each hand asset into a temp folder (no `out/`, no sheet, no timeline) and scores it with validators only |
| review | `kiln bench --tier=review --confirm-paid [--repeat=2]` | about $0.16 to $0.35 a reviewer pass | the hand tier, plus reviewer passes on the same assets |
| generation | `kiln bench --tier=generation --confirm-paid` | about $1.30 on average, up to $3, a create job | a create job per case; first-draft and final scores are recorded apart |
| normal use | `kiln bench collect` | free | reads what jobs already recorded |

**Two keys for the paid tiers.** `--confirm-paid` on the command line and `KILN_BENCH_PAID=1` in the environment. Without both, the command prints the number of cases and the estimated cost, says nothing was called, and exits non-zero. The runner is not even created. The estimate uses the plan's figures. These tiers have been tested only on recorded fixtures (`test/fixtures/bench/runner/`); no live run has been made.

A runner is `{ prepare(tier), review(caseDef, ctx), generate(caseDef, ctx) }`. `bench/runner-fixture.js` replays recorded results. `bench/runner-agent.js` is the real one (`agentRunner({ agent, oversight, folder, timeoutMs })`; it loads `server/agent.js` only inside its functions). Its header says which line of `agent.js` each field comes from, and `test/bench-runner.test.js` runs it against a stub with the real shapes and reads `server/agent.js` as text, so a change to the job object, `view()` or the decision shapes fails a test instead of wasting a paid run. Rules it follows:
- It finds its job by the `jobId` that `startJob` / `reviewItem` return, in a fresh `listJobs()` each time (the returned view is a copy that does not update), so an older finished job of the same asset is never mistaken for the new one.
- **Critic oversight.** If `kiln.config.json` has Critic oversight on, a job stops after each review and waits for a human, so the generation tier refuses to start anything: "Turn Critic oversight off for a benchmark run, or pass --oversight=accept-draft|approve-all". With the flag it answers each wait through `decide()`: `accept-draft` takes the draft as it is, `approve-all` approves every fix the reviewer listed. The policy is recorded in each row (`oversightPolicy`). The owner's config file is never changed.
- A job that fails, a job that cannot start (for example no style) and a job that runs past the time limit (45 minutes, then it is cancelled) each give a row with `status`, `error` and null scores, and the run goes on with the next case.
- A case's `style` must be a preset in `styles/` (a create job refuses anything else); the case validator checks it. Items are created with `{ preset }`.
- **A generation run changes the library.** Each create job adds an item to `library.json`, writes `assets/<id>.kiln.js`, `versions/<id>/`, `out/<id>.*`, and rows in `jobs/log.jsonl` and `jobs/reviews.jsonl`. The created id is in the row (`assetId`, with `jobId`). `--folder=<name>` puts the items in one library folder. A review writes `out/<id>.critic.json` and the same two rows. After a job ends, the asset it made is scored with the free validators too.

**Hand tier scoring** (validators only): build ok, error and warning counts, triangles against budget, material and draw-call counts from the GLB, required parts, options, joints, anchors, states, breakable and rig (bones, clips) present or missing by name, contract written and parseable, build seconds. `defects` stays `{}` until a later stage adds a `defects` array to the build report (`[{ code, part, severity }]`); then it counts them by code. Surfaces are baked once at 64 px with no files (seam ratio checked); the decal sheet is built from a copy of its recipe in a temp folder.

**Review tier: which cases are reviewed.** `reviewItem` takes the request from the library item, so a hand asset that is not a library item, or has no prompt there, would be scored against `A game asset called "<id>"`. Those cases are skipped (`status: "skipped"`, `error: "not a library item with this request; the reviewer would score it against the wrong prompt"`), cost nothing, and the cost estimate printed first says how many. Today 12 of the 20 are skipped. A review-tier run writes `out/<id>.critic.json`, a row in `jobs/log.jsonl` and evidence rows in `jobs/reviews.jsonl`, like any "Score it now".

**Review tier on a hand asset** has no draft and revision: the score it gets is recorded as `firstDraftScore`, `finalScore` is null, and every reviewer score goes in `reviewScores`.

## Results

`bench/results/<YYYY-MM-DD>-<commit>-<lesson set>.jsonl` (a tier other than hand adds `-<tier>`; an existing file is never overwritten). One line per case; `--out=<dir>` overrides the folder. Fields, null where unknown:

`schema, time, tier, case, class, assetId, kilnCommit, lessonSet, promptHash, promptSummary, referenceHashes, style, builderModel, builderVersion, criticModel, criticVersion, firstDraftScore, finalScore, reviewScores, humanRating, resultClass, buildValid, errors, warnings, defects, missing, skipped, triangles, budget, drawCalls, materials, seconds, buildSeconds, tokens, costUsd, builds, reviews, revisions, outcome, sheet, source, status, error, jobId, oversightPolicy, sideBySide, holdingBack`

`kilnCommit` is `git rev-parse --short HEAD`, with `+dirty` added when tracked files under `src/ bin/ server/ bench/ mcp/ surface/ runtime/` have uncommitted changes, so two code states never share a result file name. `lessonSet` defaults to `static-2026-12-04`; `--lessons=<set>` labels a run. `resultClass` is `ok`, `missing_required`, `check_errors`, `build_failed`, `job_failed` or `skipped`. `outcome` is `accepted`, `rejected`, `needs_cleanup` or null. `humanRating` is a slot, filled by `kiln bench rate` records, not by the runner.

## Commands

- `kiln bench compare <A> <B> [--json] [--tier=<name>]`: two result files or folders, like with like. Rows are paired by case id and every number is over the cases present on both sides; it prints how many were paired and which were left out on each side. A side that mixes tiers is refused (unless `--tier` picks one). Rows with no case (normal use that matched nothing) are counted on a separate line and never averaged in. By class and overall: build-valid rate, first-draft and final score, defects, missing required items, seconds, tokens, cost, and a delta column (B minus A). A null is "-" (no score, not measured, or nothing on that side), never zero. If `bench/ratings.jsonl` exists, the owner's picks are tallied per side and `humanRating` is filled in memory for rated rows (it is otherwise null). Works across commits.
- `kiln bench collect [--since=<date>] [--out=<dir>]`: rows with `tier: "normal-use"`, `create` and `edit` jobs only (not "Score it now", not jobs the benchmark itself started), from `jobs/reviews.jsonl` (through `readReviews`) and `jobs/log.jsonl`: first and last score per job, builds, cost, seconds, models, lesson set, matched to a case by prompt prefix, else `case: null` (grouped as "unclassified" in a compare). Log rows whose job also has evidence are not counted twice. The final score is the side-by-side judge's score when there is one, so log and store rows agree. `kilnCommit` is the row's own or null; `lessonSet` is the event's or null, except that a log row from a Claude builder dated on or after 2026-12-04 gets `static-2026-12-04` with `lessonSetInferred: true`; `missing` is null (nobody measured it). Read only. The store adds to the log where it can: per-round scores of a job that has evidence, its side-by-side result (`sideBySide`), the number of "holding back" items in the last review (`holdingBack`), its outcome event, and, for a log job, the backfilled review of the same asset written within three hours after it. Backfilled outcome events are the log rows again and are not read as jobs. `sheet` is the saved version's contact sheet (`versions/<asset>/v<NNN>/sheet.png`) when the job's version label is known and the file exists, so two jobs can be rated side by side with no new render.
- `kiln bench spread <results>` or `--from-log`: the reviewer's noise: per case the range (max minus min) and the sample standard deviation of repeated reviews, and the means. `<results>` must be review-tier rows made with `--repeat` (anything else is refused). `--from-log` is free: runs of `review` rows on one asset with no create or edit of it between them and each within 60 minutes of the last. Edits made outside jobs are invisible to the log, so it is an upper estimate. From the log on 2026-12-10 (reviews paired only within 60 minutes): five assets, mean range 3.2 points, mean sd 1.8, widest 5 (the chest 77 and 72, the sedan 63, 66, 68, 66); `wedge` 57, 56, 60. A gain smaller than that is not evidence.
- `kiln bench rate <A> <B> [--out=<file>] [--seed=n]`: for each case in both sets with a contact sheet recorded, lays the two sheets side by side in one PNG (left and right shuffled by the seed, no names on it: the 170 px label column of each sheet, which holds the asset name, is painted over, and sheets made by `--sheets` carry the neutral label "model"), you answer `l`, `r`, `s` or `q`, and `{ time, case, left, right, pick, seed, ... }` is appended to `bench/ratings.jsonl`. Which set was on the left is stored but not shown before the pick. The hand tier records no sheet by default (the disk is nearly full); `kiln bench --sheets` calls the existing sheet renderer after each build and stores the path (not run so far). A pair already rated is not asked again; a missing `bench/ratings.jsonl` is fine.

## Reading a result

Report first-draft quality apart from the final one; the aim is a better first draft. Compare like with like: hand-tier numbers (validators on hand-written assets) and normal-use numbers (reviewer scores on generated assets) measure different things, and `compare` shows the tier of each side. Quote a benchmark number with its date, commit, tier and case count.
