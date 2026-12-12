# Third-party manifest

`manifest.json` lists everything in or used by Kiln that somebody else made: clips, models, textures, weights, datasets, code and audio. It records where each came from, which licence applies, where the licence text was read, when, by whom, and whether output made with it may be sold. It is a record for the owner to decide from. It is not legal advice and it grants nothing. `LICENSE.md` has the open questions.

`test/manifest.test.js` runs the validator (`src/manifest.js`) over the file in `npm test`. `manifest.schema.json` describes the same shape for other tools.

## Fields (all required unless marked)

| Field | Meaning |
|---|---|
| `id` | unique short id |
| `name` | what it is, with version |
| `kind` | `clip`, `model`, `texture`, `weights`, `dataset`, `code` or `audio` |
| `sourceUrl` | where it came from; `"not recorded"` if the repo does not say |
| `licenceId` | an SPDX id such as `MIT` or `CC0-1.0`, or the literal `"unknown"` |
| `licenceTextReadAt` | local path or URL where the licence text was read; `null` only when `licenceId` is `"unknown"` |
| `dateChecked` | `YYYY-MM-DD`, a real date, not in the future |
| `checkedBy` | who checked, and when |
| `outputMaySell` | `true`, `false` or `"unknown"`: may output made with it be sold |
| `filesInRepo` | repo-relative paths that came from it (no `..`, not absolute); may be empty |
| `usedFor` | what Kiln uses it for |
| `notes` | optional |

## Adding a row

1. Read the licence text itself (do not rely on a summary) and note where you read it.
2. Add a row to `manifest.json` with every field above. If the terms are not known, use `"unknown"`, never a guess.
3. Run `npm test`. The validator refuses a row with no licence, no check date, a duplicate id or a path outside the repo.
4. Do not copy third-party files into the repository until the row exists.

## Outside auto-riggers (stage 4e)

An adapter for an outside auto-rigger must add rows for its code, its weights and its training data (kinds `code`, `weights`, `dataset`) before anything is installed or downloaded, with `outputMaySell` filled in from the licence text.
