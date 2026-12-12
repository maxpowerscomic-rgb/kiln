# Lessons: the governed learning loop

Kiln learns from its reviews, but never silently. A **lesson** is one rule for the builder ("no part thinner than…"), backed by evidence, with a scope, a state and an audit trail. A **lesson set** is a fixed list of lessons that a builder prompt carries. Nothing changes the builder's prompt until a person approves it. Nothing here touches the reviewer's rubric, the critic or judge prompts, `CHEATSHEET.md` or the style guides, so scores stay comparable (spec B4).

## Where it lives

- `lessons/lessons.jsonl`: one lesson per line, every field of spec B3, plus `direction`, `reviewBy`, `audit` and `measuredEffect`.
  - **Append-only.** A state change appends the lesson again with its audit trail extended. The last line for an id is its current state; `lessonHistory(id)` returns them all.
- `lessons/sets/v<n>.json`: a set. Its `lessons` (ids, in order) sit inside its `frame` text (`before` lines, the body lessons, `after` lines, then the tail lessons), joined by newlines. It **pins** each lesson's wording, scope and position as they were when the set was made, so selecting a set renders exactly its own text, whatever has happened to the lessons since.
  - **Sets are never rewritten.** Approving a lesson with wording writes the next set with it added (before the tail); retiring, demoting or rejecting one in the latest set writes the next set without it. When `kiln.config.json` names no set, the latest is used.
- `lessons/v1-frozen.txt`: `REVIEW_LESSONS`, byte for byte (the freeze test checks both the text and its hash). If the store or the selected set cannot be read, the builder gets this text, cut for the style exactly as before, and the job log carries a loud `lessonsWarning`. A bad line in `lessons.jsonl` is skipped and reported, never thrown. **Never an empty checklist, never a failed job.**
- `lessons/taxonomy.json`: the defect codes (`docs/checks.md`).
- `src/lessons.js` holds the store, lifecycle, selection, contradiction check, mining, evaluation and report. `server/lesson-prompt.js` gives the builder its text. `server/lessons-api.js` serves the app panel.

## Set v1, and the switch-over

Set **v1** is the builder checklist that was `REVIEW_LESSONS` in `server/agent.js`, split into 12 lessons plus one tail lesson, with the same wording and order:
- the Thickness and Readable lessons are scoped to the bold styles (low-poly, toon, voxel);
- the tail sentence ("Part thickness and the size and amount of detail follow the style guide.") is scoped to every other style.

That is exactly what `reviewLessons(id)` used to do. v1's alias is `static-2026-12-04`, the name jobs recorded before this stage.

`reviewLessons(id)` in `server/agent.js` now asks the store, through `builderLessons()`. That one line is the only prompt-path change, and the prompt-freeze test treats it as a named exception:
- the original line is kept in `test/fixtures/lessons/reviewLessons-9d3623e.txt`, and it still hashes to the frozen value;
- the new code is frozen in `test/fixtures/prompt-freeze-stage6.json`;
- the text it produces is proven byte-identical to the original's for low-poly, toon, voxel, racer-royale and no preset.

**With set v1 and nothing else selected (the default), every builder prompt is byte for byte what it was.** `REVIEW_LESSONS` stays in the file as the frozen reference.

## Lifecycle

States: `candidate` (mined, never used), `probation` (used only when asked for, and tagged), `active` (in the set's prompt text), `retired`, `rejected`. Allowed moves:

| From | To |
|---|---|
| candidate | probation, active, rejected |
| probation | active, retired, rejected |
| active | probation, retired |
| retired | probation |
| rejected | candidate |

`kiln lessons approve|probation|retire|reject <id> --by=<name> [--reason=...]` are the only way to move a lesson. Each move appends to its audit trail (time, who, from, to, why).
- **A global lesson needs the owner,** both to make it active and to take it out of use (retire or demote): `--by=owner`. The owner may name other approvers later with `"lessons": { "approvers": ["owner", "<name>"] }` in `kiln.config.json`. `--by` is a name the person types: Kiln is a local tool with no accounts, so it records who said they decided, not who proved it.
- Family and style lessons need a named person, with their evidence visible in `kiln lessons report`.
- A lesson to activate needs wording or a check.
- Activating, or approving an active lesson again, gives it a `reviewBy` date six months ahead.
- **A review date never changes a prompt on its own** (no silent learning). From 30 days before `reviewBy`, `kiln lessons report`, the app panel and each job's `jobs/log.jsonl` row (`lessonsDue`) list the lesson as due, then as overdue. It stays in use until someone runs `kiln lessons approve <id>` (renewing the date) or `retire`. v1's lessons are due on 2027-06-10.
- **The owner's choice:** `"lessons": { "expire": "probation" }` in `kiln.config.json` makes an overdue active lesson count as probation instead, so it leaves the prompt until approved again. It is off by default.

**Direction.** For codes with a direction (`thin_part`, `detail_too_small`, `proportion_wrong`, `colour_value_flat`, `scale_wrong`), mining reads it from the reviewers' words ("too thin, thicken it" is `more`). A lesson for such a code cannot be approved without one: `kiln lessons approve <id> --by=<name> --direction=more|less`.

**Contradictions.** A lesson may say which way it pushes: `direction` `more` or `less` (thicker or thinner, bigger or smaller). Activating is refused when an active lesson:
- shares a defect code with it,
- pushes the other way,
- and has a scope that overlaps.

Overlap means the same family, subtype, model or tool version (or no limit), and styles that can meet. Narrow one lesson's scope, or retire one, first. v1's Thickness lesson is `more` for the bold styles, so a "thinner" toon lesson is refused while it is active.

**The default set is the latest set.** Unless `kiln.config.json` names a set (`"lessons": { "set": "v1" }`), every builder prompt uses the newest set file. So `approve` and `retire`, which write a new set, change every builder prompt from that command on. That is the point of the approval: a person decided it. Pin a set in the config to stop that, and to try a new set on purpose first (`kiln bench --lessons v2`).

**Rollback.** Retiring a lesson writes a new set without it, so it leaves the default prompt at once. Selecting an older set (`"lessons": { "set": "v1" }`, or `kiln bench --lessons v1`) gives that set's pinned text again, byte for byte, even with the lesson retired.

## Selection

`selectLessons(job)`, which `builderLessons(id)` calls for each builder prompt:
1. The current set's text (`lessons.set` in `kiln.config.json`, default `v1`) goes exactly where `REVIEW_LESSONS` was. It is stable from job to job, which keeps the prompt cache warm.
2. Only with `"lessons": { "probation": true }` (default off) are probation lessons in the job's scope appended after it. They are ranked by scope match, severity, measured benefit and recency, and capped at 12 lessons and 400 tokens. Tokens are estimated as characters / 4.

   **The cap is for these job-specific picks only.** The stable set text is outside it: v1 is 13 lessons (12 for a bold style, 11 for any other), about 586 tokens, and is kept whole for byte-identity.
3. What was used is recorded, per job (kept under the job's id from start to log, then forgotten). Evidence events (schema 3) and `jobs/log.jsonl` rows carry `lessonSet` and `lessonIds`; null when no builder prompt was written (a local builder, "Score it now", a job that stopped first). `kiln bench --lessons <set>` runs its generation jobs with that set (`spec.lessons` on `startJob`). Only the name of an existing set or alias is accepted; anything else refuses the job.

## Mining

`kiln lessons mine [--dry-run] [--verbose]` makes candidates from the evidence store, deterministically:
- It groups defects (`defectsOf`, so the backfilled reviews count) by code and scope: global, style when known (an event's own, else the asset's current style in `library.json`), and family (an event's own; new events record it; else the exemplar classifier's, from the asset id; `other` counts as unknown).
- It counts distinct assets and jobs, and weights by severity (blocker 4, major 2, minor 1, polish 0.5) times confidence.
- **Thresholds:**
  - 3 distinct assets for a style or family lesson;
  - 5 across at least 2 families for a global one;
  - 1 for a deterministic build or export failure (`build_error`, `export_invalid`).
- Declined fixes (oversight events) and `reviewer_error` diagnoses count against a candidate.
- `brief_wrong`, `research_wrong`, `kiln_feature_gap` and `reviewer_unclear` are not builder lessons, and are left out.
- `user_taste_preference` is never global.
- **A check before prompt text:** when a measured check covers the code (`docs/checks.md`), the candidate proposes that check and has no prompt wording.
- Candidates get templated wording. `--word` would ask a model to word them (paid). It refuses without `--confirm-paid` and `KILN_LESSONS_PAID=1`, and is not built yet.
- Mining writes only candidates, and never changes a lesson past candidate.

## Evaluation

`kiln lessons evaluate <set A> <set B> <bench results...>` compares the two sets on **pairs**: cases run with both sets (a case run with only one is left out). Below 3 pairs it says "not enough pairs" and concludes nothing. Over the pairs it compares first-draft defect rate by code, first-draft score, revisions to pass, cost, new or higher defects with B, and decline rate. It says whether the score difference is beyond the reviewer's own spread, as measured by stage 2 (`bench/spread.js` on `jobs/log.jsonl`, an upper estimate; the command prints the figure and its source; `--spread=N` overrides; 5, the plan's estimate, only when nothing is measured), or whether B prevents a deterministic build failure that A has. **Only then may a probation lesson be approved, and approval stays manual.** Without a budget, lessons stay on probation and are judged from the jobs the owner runs anyway, each tagged with the set it used.

## Report

`kiln lessons report [--json]`, and the read-only "Lessons" section in the app's item panel (`GET /api/lessons`). The panel has not been tried in a browser. They show:
- the most frequent defect codes by style and by family;
- first-draft defects per first review, by month;
- candidates awaiting approval;
- probation and active lessons with scope, evidence and measured effect;
- lessons due for review or overdue (still in use);
- retired and rejected lessons, with why, who and when;
- the lesson set each job used;
- mean first-draft score and cost by set.

## Pitfalls (spec B7) and where each is handled

| Pitfall | Handled by |
|---|---|
| Reviewer noise | Thresholds on distinct assets, not instances; evaluation must beat the reviewer's spread |
| Goodharting | Measured checks preferred over prompt text; benchmark and human rating outrank review text |
| Feedback poisoning, one user's taste | Approval gate; global needs the owner; `user_taste_preference` never global |
| Overfitting | Every lesson has a scope; global needs 5 assets across 2 families |
| Prompt bloat | Probation picks capped at 12 lessons and 400 tokens; off by default; retire |
| Cache invalidation | Versioned sets; the set text stays fixed where it was; picks go after it |
| Stale advice | `reviewBy` dates: due and overdue lessons are listed in the report, the app and each job's log row; dropping them is the owner's opt-in |
| Contradictions | The direction-and-scope check refuses to activate both |
| Attribution error | Brief, research, tool-gap and reviewer-unclear codes never become builder lessons |
| Selection bias | Outcome events and `jobs/log.jsonl` rows record unreviewed and stopped jobs too; the report's effect by set uses them |
| Taste against defect | `user_taste_preference` is its own code, kept to a scope |
| Privacy | Everything is local; lessons hold ids and hashes of evidence events; export only on request (`kiln evidence export`) |
| Self-confirming loop | Measured checks, the benchmark and human rating are independent of the reviewer |
