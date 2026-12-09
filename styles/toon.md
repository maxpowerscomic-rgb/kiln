# Cartoon with ink outlines

Flat bands of light, dark outlines, rounded exaggerated shapes.

## In brief
Set meta.style = 'toon' and grad: 'flat' on every part. Soft, rounded, exaggerated shapes; 6 to 15 main parts; three to five saturated colours. Round parts 14 to 20 sides, smooth 50 to 70. Small prop 300 to 1,000 triangles.

## Setup

Set `meta.style = 'toon'`. Kiln renders the asset with flat bands of light (three tones) and a dark ink outline; the GLB carries the same flag so a game can apply it with `src/fx/toon.js`.

## Shape language
- **Exaggerate the character.** Push whatever makes the object recognisable by 15 to 30% past reality: bigger wheels, rounder roofs, chunkier bumpers, a slightly oversized cabin. The silhouette must read in one glance.
- **Soft and bulbous, not sharp.** Round main forms with `round` on boxes (about 8 to 15% of the smallest side) and smooth curved profiles (lathe or rounded slab). Few hard corners.
- **A creature's whole skin is one blob** (torso, head, limbs, hands, feet), so joints melt into each other; only clothing, eyes, teeth and props are separate parts.
- **Organic forms are one blob.** Foliage, rocks, creatures, trunks and roots: build each soft mass as a single `blob()` so it reads as one shape with one outline. Separate parts only where the object really has separate pieces.
- **Few, big forms.** Build from 6 to 15 main parts. Detail that is under about 3% of the object's size disappears under the outline; leave it out or make it bigger.
- **Hands and faces carry the character.** Never simplify a hand to a cube or a mitten: build chunky fingers (3 or 4 for a cartoon creature) and a thumb, sized up until they read. Give faces eyes, a nose or snout and a mouth.
- **Simple proportions.** Short overhangs, compact length, slightly taller than real.

## Colour
- **Flat colour per part:** use `grad: 'flat'` on every part. Shading comes from the cel bands, not from the swatch gradient.
- **Saturated, limited palette:** one strong main colour, one or two accents, plus neutrals (black for tyres and trim, white or cream for highlights). Three to five colours in total.
- **Separate materials by colour, not by texture.** Avoid surface `detail` patterns; they fight the flat look.
- **Glass and lights:** windows in a dark blue-grey (`navy` or `slate`), lights in `glow_gold` or `white` with `finish: 'glow'`.

## Edges and outlines
- The outline is automatic. Parts that touch read as separate shapes, so give each meaningful piece its own part (body, cabin, each wheel, bumper).
- Do not stack many thin layers on one surface; the outlines turn them into noise.

## Smoothness and budget
- Round parts: 14 to 20 sides (outlines make low side counts look jagged). `smooth` 50 to 70 on curved parts.
- Budget: small prop 300 to 1,000 triangles; vehicle or furniture 1,500 to 4,000.

## Checklist (for the self-review)
1. The silhouette reads as the object from the front, side and 3/4 views.
2. The defining features are exaggerated, not realistic.
3. Every part uses `grad: 'flat'`; three to five colours.
4. No detail smaller than about 3% of the object.
5. Parts sit on, wrap or blend into each other; nothing floats and nothing is buried.
6. Inside the triangle budget, no ERROR lines.
