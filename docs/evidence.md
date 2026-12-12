# Review evidence store

Every review Kiln's reviewer writes is kept as one line in `jobs/reviews.jsonl`. Before this store, `out/<id>.critic.json` held only the latest review of each item, so each new review overwrote the last. The store is the raw material for later work: defect codes (stage 3 of `docs/level-up-plan.md`) and lessons (stage 6). It changes nothing a job does: no prompt gains any text, and `out/<id>.critic.json` is still written as before, because the app reads it.

The store is local. Nothing in Kiln uploads it.

## How it is written

- **Append only.** A line is never changed in place. The only rewrite is a deletion you ask for (below).
- **From the job loop.** `server/agent.js` calls `recordEvidence` (`server/evidence-hook.js`) in three places:
  - beside `saveReview`, for every reviewer score: each review round, the side-by-side judgement of draft against revision, a final score, and "Score it now";
  - after you decide on a review in oversight mode;
  - once when a job ends, with its outcome.
- **It can never fail a job.** If the line cannot be written, the error goes to the server's console and the job carries on.
- **Validated.** `validateEvent` in `src/evidence.js` checks each event before it is written. An event with a missing or wrongly typed field, an unknown field, or anything that breaks the privacy rules is refused.
- **Sanitised, not dropped.** Before validation the hook cleans the free text it takes from a job and a review (request summary, review summary, focal part, fixes, weak parts, holding-back items, follow-ups, build messages): paths inside the kiln folder become relative, any other absolute path becomes `<path>`, image data and secret-shaped strings are cut out, and text over 2,000 characters is shortened. If an event is still refused after that, the hook stores a **short form** instead of nothing: ids, type, time, job start, round, final, score(s), side-by-side and job status, with every other field `null` and `refused` listing why.
- **Cancelled jobs.** Stopping a job that waits for your oversight decision answers it with "accept" internally; no oversight event is recorded for that, because you made no decision.
- **Location.** `jobs/reviews.jsonl`. Set `KILN_JOBS_DIR` to use another folder; the tests do this so they never touch `jobs/`.

## Event fields (schema 1)

Every event has every field. A value the job does not know is `null`, never a guess.

| Field | Meaning |
|---|---|
| `schema` | Schema version, `1`. Later stages add fields and raise it. |
| `eventId` | Stable id: a hash of job, asset, type, round and time (or, when backfilled, of the source row). |
| `type` | `review`, `judge` (side-by-side), `oversight` (your decision on a review), `outcome` (end of a job), `blocker` and `calibration` (backfilled rows of the old logs). |
| `time` | When it happened (ISO time). |
| `backfilled` | `true` for events made from older files by the backfill script. |
| `source` | For backfilled events: the file it came from, relative to the kiln folder. |
| `refersTo` | For an oversight event: the `eventId` of the review it answers. |
| `jobId`, `assetId`, `jobKind` | The job, the item, and `create`, `edit` or `review`. |
| `jobStarted` | When the job began (ISO time). The backfill uses it to avoid duplicates (below). |
| `family`, `subtype` | Object family and kind. `null` for now (the research step does not keep them on the job). |
| `stylePreset`, `styleHash`, `batchId`, `kitId` | Style preset; a hash of a style written in words; the batch. Kits do not exist yet, so `kitId` is `null`. |
| `promptHash`, `promptSummary` | sha256 of the full request, and its first 80 characters on one line. |
| `refHashes` | sha256 of each reference image. Never the image or its path. |
| `builderModel`, `builderEffort`, `criticModel`, `criticEffort` | Models and effort levels the job used. On a review, `criticModel` and `criticEffort` come from that review's own run, so an assisted handoff (a local reviewer that cannot see, replaced by the default Claude reviewer) records the Claude model. A local reviewer that sees the pictures itself records no run: `criticModel` is then the configured local model and `criticEffort` is `null`. |
| `builderVersion`, `criticVersion` | `null`: Claude Code does not report a model version beyond its id. |
| `briefHash`, `researchHash` | sha256 of the brief and of the research summary. |
| `lessonSet` | The builder's review checklist in use: `static-2026-12-04` (`REVIEW_LESSONS`). `null` when the checklist was not sent: a local builder gets `LOCAL_RULES`, which has none, unless the Claude builder rescued a stage (`rescue` in the job's handoffs); also `null` for "Score it now", which has no builder, and for backfilled events. For the Claude builder, styles other than low-poly, toon and voxel get the set without its "Thickness" and "Readable at full-asset distance" lines and with one line pointing to the style guide instead; which applies follows from `stylePreset`. |
| `round`, `final`, `version` | Review round; whether it is the last score of the job; the saved version label (on outcome events). |
| `score`, `scores`, `subscores` | Score out of 100; on outcome events, every score in the job; subscores are `null` (the reviewer does not give them). |
| `parts`, `focal`, `summary` | Part grades 1 to 5, the focal part, the reviewer's one-sentence summary. |
| `weak`, `holdingBack`, `fixes` | As the reviewer wrote them. |
| `followup` | For each item the previous review held back: `status` (fixed, partly, not_fixed), `why`, `diagnosis` and `discrepancy`. |
| `calibration` | Points the previous review promised against the points won (what `jobs/calibration.jsonl` records). |
| `buildErrors`, `buildWarnings`, `triangles`, `budget` | From the build report. Paths inside the kiln folder are made relative; any other absolute path becomes `<path>`. |
| `oversight`, `oversightNote` | Per fix: `approved`, `declined`, `added` (your own fix) or `accepted_as_is`, with a hash of the fix text; whether you added a note (not its text). |
| `sideBySide` | `draft` or `revision`: which won the side-by-side judgement. |
| `jobStatus`, `outcome` | How the job ended (`done`, `failed`, `stopped`, `cancelled`), on outcome events. It is `null` on review events, including "Score it now" (that job has not ended when its review is recorded, and it writes no outcome event; its end is in `jobs/log.jsonl`). `outcome` (accepted, rejected, abandoned, exported, manually repaired) is `null` until Kiln records what you did with the result. |
| `seconds`, `tokens`, `costUsd` | For a review: its own reviewer run plus any JSON repair of it; `null` when no run was recorded (a local reviewer). For an outcome: the whole job. |
| `refused` | Only on a short-form event: the reasons the full event was refused. Otherwise `null`. |

## Privacy rules

The validator refuses an event that breaks any of these:

- **No file contents.** No asset source, no full prompts, briefs or research text: only hashes and the 80-character request summary. A field named like `prompt`, `brief`, `research`, `contents` or `env` is refused anywhere in an event, and no string may be longer than 4,000 characters.
- **No environment values or secrets.** Strings shaped like API keys or private keys, and the value of any environment variable whose name holds KEY, TOKEN, SECRET, PASSWORD, CREDENTIAL, AUTH, COOKIE or SESSION, are refused.
- **No paths outside the kiln folder.** Absolute paths (`/…/…`, `~/…`, `C:\…`) are refused; paths are stored relative to the kiln folder.
- **Reference images by hash only.** Image data (`data:image/…` or long base64 runs) is refused, and `refHashes` must hold sha256 hashes.

Reference images and requests are your data, not training data. The store keeps hashes and short summaries of them so reviews can be grouped, nothing more.

## Commands

| Command | What it does |
|---|---|
| `node bin/kiln.js evidence list [--asset=<id>] [--job=<id>]` | lists the stored events: time, type, item, job, score |
| `node bin/kiln.js evidence delete --asset=<id>` (or `--job=<id>`) | deletes every event of that item or job |
| `node bin/kiln.js evidence export <file> [--asset=<id>] [--job=<id>]` | writes the events to a file you name, as JSON lines. Nothing else ever exports. |
| `npm run evidence:backfill` | one-time backfill from the older files (below) |

An unknown subcommand, or a delete that names nothing, exits with code 1.

## Deleting evidence

`kiln evidence delete --asset=<id>` writes a new `jobs/reviews.jsonl` without the matching lines (to a temporary file, then renamed over the old one, so a crash leaves either the old file or the new one). Every other line is kept byte for byte. It then appends a tombstone line holding only the time, what you asked to delete and how many lines went, none of their content. The backfill script reads the tombstones and does not bring deleted evidence back.

Deleting from the store does not touch `out/<id>.critic.json`, `jobs/log.jsonl`, `jobs/blockers.jsonl` or `jobs/calibration.jsonl`. To remove an item completely, delete or trash it in the app as well. Avoid deleting while a job on the same item is running: a line it writes at the same moment is carried over, but this is not a lock.

## Backfill

`scripts/backfill-evidence.js` (`npm run evidence:backfill`) turns what Kiln already kept into events, each marked `"backfilled": true`:

- each `out/*.critic.json` becomes a `review` event, or a `judge` event when it is a side-by-side result;
- each row of `jobs/log.jsonl` becomes an `outcome` event with the job's scores, models, efforts, time, tokens and cost (the log keeps only the first 120 characters of a request, so `promptHash` is `null`);
- each row of `jobs/blockers.jsonl` becomes a `blocker` event (one follow-up with its diagnosis);
- each row of `jobs/calibration.jsonl` becomes a `calibration` event.

The source files are only read. Running it a second time adds nothing: events already in the store are skipped by `eventId`.

Once the hook is live, a live job writes the same review to the store and to the old files, under different ids. So the backfill skips every source row whose time is at or after the start (`jobStarted`) of the earliest job with live events: every row a live job writes comes after that job started, and a job that was running before the hook was loaded cannot exist, because the hook is loaded only when the server restarts, which ends every job. A live job that recorded no event (for example a "Score it now" that failed) is skipped as well; its row stays in `jobs/log.jsonl`. `--root=<folder>` reads another copy of a kiln folder, `--dir=<folder>` writes somewhere other than `<root>/jobs`, and `--dry-run` only prints the counts.
