# Better first drafts: exemplars, structured briefs, candidates

Three parts (spec C1, C2, C4), each **off by default**. With all three off, every prompt is byte for byte what it was: `test/prompt-freeze.test.js` proves it, and freezes the code that would change it (`server/first-drafts.js`).

Turn a part on for every job in `kiln.config.json`, or for one job in its spec (`/api/job` body or `startJob`):

```json
{ "exemplars": true, "briefs": "structured", "candidates": 3 }
```

## Exemplars (`"exemplars": true`)

A new item's first builder prompt ends with one or two accepted Kiln assets of the same family, in the text form of `docs/exemplars.md`: part plan, proportions, options, joints, anchors, states, known pitfalls. Never source code.
- The family comes from the request's words (`classify`, as the index does).
- The project comes from the library item's batch or folder when `exemplars/projects.json` maps them (`"batches": { "<batch id>": "<project>" }`, `"folders": { "<folder>": "<project>" }`), else from the id prefix. App jobs get ids with no prefix, so map their batches or folders.
- **A job never sees another project's assets**, except Kiln's own open ones and what the owner lists in `shareable`. A job whose project is unknown (`unassigned`) sees **only** the open ones, never another unassigned asset, which could belong to any game.
- The block goes at the very end of the prompt, after everything it had. The cached system block (cheat sheet and style) is untouched.
- Edits, revisions and fixes get no exemplars.
- Without `exemplars/index.json` (`kiln exemplars build`), the job carries on without them and its log says so.
- The ids shown are recorded in `jobs/log.jsonl` (`firstDraft.exemplars`) and on evidence events (schema 4).

**Cost:** about 120 words per exemplar, so at most about 400 extra input tokens on the first builder turn.

## Structured briefs (`"briefs": "structured"`)

The brief prompt, word for word as before, gains a request for a last line, `BRIEF_JSON: {...}`, with:
- silhouette landmarks and proportions;
- the required part names;
- minimum thickness;
- options, joints, anchors and states;
- rig and clip needs;
- budget, scale class, origin and facing;
- pitfalls;
- the checks that apply.

The prompt also carries the family's most frequent defect codes from the evidence store.

The JSON line is taken out of the brief the builder reads (which stays at most 1600 characters, as before) and validated (`parseStructuredBrief`). Unknown or missing fields are tolerated and logged. A field of the wrong type is dropped and never reaches the checks.

The result is saved on the library item (`briefStructured`, at most 4000 characters; lists of at most 40 part-style names). While `briefs: "structured"` is on, every `kiln build` of that item, the builder's own included, runs `checkRequirements` with its required names. Switch it off and the stored brief is ignored. A missing part, option, joint, anchor or state is a `defect` line with the name, at the default `warn` gate.

**Cost:** about 150 more output tokens on the brief step.

## Candidates (`"candidates": 2` to `4`; more is refused)

A new item's first draft is built N times, each a cheap draft, **independently**: before each one the previous draft is moved aside to `out/.candidates/<job>/`, so no candidate reads or edits another. The winner is put back and the folder removed (nothing goes to `versions/` unless it is chosen).
- builder effort `low`, one build;
- a different part-plan hint per candidate.

The one kept has the fewest **severity-weighted** stage 3 defects (blocker 8, major 4, minor 2, polish 1, times confidence). A candidate whose build fails, or whose builder run stops with an error, is out; the job is not. If none builds cleanly, the best broken one goes back to the builder for its one fix, as a single draft always did. When the best two are within 1 point, the reviewer scores those two (one tie-break, at most two reviews). Those reviews count in each candidate's cost and are stored in the evidence store as reviews of that candidate (`firstDraft.reviewOfCandidate`). The log line lists every candidate's defect weight and cost, and `firstDraft.candidates` in the job log keeps them (`job.candidateResult`).

**Cost:** N builder runs at low effort instead of one at high effort, plus a review per tied candidate. Compare cost per accepted asset against the defect change before keeping it on.

**Not built:** the owner picking from the N contact sheets in oversight mode. It needs an app view; the pick is automatic for now.

## How to tell whether a part helps

Every job's `jobs/log.jsonl` row (and its evidence events) records which parts were on. `kiln bench collect` copies that into each normal-use result row (`firstDraftParts`). Then:

```
node bin/kiln.js bench collect
node bin/kiln.js lessons evaluate --part=exemplars off on bench/results/<file>.jsonl
```

This compares jobs with the part off against jobs with it on:
- only on cases run both ways, and "not enough pairs" below 3;
- first-draft score, revisions, cost, defects by code and decline rate;
- whether the difference beats the reviewer's measured spread.

No benchmark run is needed: the owner's own jobs build the evidence over time.
