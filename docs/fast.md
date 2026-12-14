# Fast agent checks

Run node bin/kiln.js verify luna --mode=draft for a shape sheet, verify luna for cached checks, or verify luna --mode=final for export. Add --changed=src/batch.js for focused tests or --tests=all before release. Read out/luna.verify.json for details. Use lookup <term> for examples.

@fairProfile smooth industrial housing → assets/luna.kiln.js
@batch repeated fittings and overrides → test/batch.test.js
@vehicle wheel clearance → examples/orbit08/drive.json
@draw paint and decals → assets/orbit08.kiln.js

For silhouette rows in study JSON, set align.<view>.mask to a registered black background / white subject PNG at cell resolution. Supply origin, ppm and optional marks as in examples/orbit08/review.json. Scores are intersection over union excluding the header. No color or lighting comparison. Draft verification accepts --study=path.json.
