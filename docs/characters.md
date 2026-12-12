# Characters: the rig-ready body kit

`parts.humanoid(params)` builds a body out of separate rigid segments that already know their bones. A character made
with it exports skinned with the full humanoid skeleton (22 bones) by `kiln build <id> --rig`, with no
`assets/<id>.rig.json` and no `meta.rig`. Source: `src/humanoid.js`. Examples: `assets/kit_human.kiln.js` (about
1.75 m) and `assets/kit_gob.kiln.js` (about 1.1 m, big head, short legs, long arms, a club).

The kit is not in `CHEATSHEET.md` yet, so Kiln's builder agent does not know about it. Adding it there is the owner's
decision (the cheat sheet is the builder's prompt).

## A character in ten lines

```js
// assets/hero.kiln.js
export const meta = { name: 'hero', budget: 3000 };
export const options = { skin: { on: 'head', choices: ['skin', 'skin_tan', 'skin_dark'] } };
export default ({ parts, part, cyl }, o) => {
  const body = parts.humanoid({ height: 1.8, bulk: 1.1, swatch: { skin: o.skin, top: 'crimson', bottom: 'navy' } });
  const sword = cyl(0.02, 0.9, { seg: 8 }).rot(90, 0, 0).at(...body.joints.grip_r);   // along +Z through the fist
  return [...body.parts, part('sword', sword, { swatch: 'steel', bone: 'hand_r' })];
};
```

`node bin/kiln.js build hero` builds the plain model as always (unskinned; every part still carries `bone` in its
extras). `node bin/kiln.js build hero --rig` writes `out/hero.rig.glb`, `.rig.contract.json` and `.rig.report.json`.
Returning the whole object (`return parts.humanoid({...})`) also works: the build reads its `.parts`.

## Parameters

All optional. Shares are fractions of `height`; `lengths` gives the same keys in metres and wins.

| Parameter | Default | Meaning |
|---|---|---|
| `height` | 1.75 | metres, ground to the top of the head |
| `headRatio` | 0.135 | head height (chin to crown) / height. Big cartoon heads 0.25 to 0.3 |
| `neck` | 0.04 | neck length (top of the chest to the chin) |
| `arm`, `forearm`, `hand` | 0.18, 0.15, 0.1 | upper arm (shoulder joint to elbow), forearm (elbow to wrist), hand |
| `thigh`, `shin`, `ankle`, `foot` | 0.245, 0.24, 0.045, 0.15 | hip to knee, knee to ankle, ankle height, heel to toe |
| `lengths` | none | `{ head, neck, arm, forearm, hand, thigh, shin, ankle, foot, shoulders, hips }` in metres |
| `shoulders`, `hips` | 0.21, 0.11 | distance between the shoulder joints, between the hip joints |
| `bulk` | 1 | thickness of limbs and torso (0.8 slim, 1.3 heavy; 0.4 to 2.5) |
| `armAngle` | 40 | A-pose: degrees out from straight down (20 to 70 accepted; 30 to 50 is the rule) |
| `sleeves` | `'short'` | `'short'` forearms bare, `'long'` forearms in the top's colour, `'none'` bare arms |
| `ears` | `'round'` | `'round'`, `'pointy'` (long, out and up) or `'none'` |
| `face` | true | eyes (part `eyes`) and a nose |
| `swatch` | see below | colour groups `skin`, `top`, `bottom`, `feet`, `eyes`, or a single region |
| `seg` | 12 | sides of the round pieces (8 is cheaper and blockier) |

Swatch regions and their groups: `head`, `ears`, `neck`, `hands`, `forearms` (skin); `chest`, `abdomen`,
`shoulders`, `upper_arms` (top); `pelvis`, `thighs`, `shins` (bottom); `feet`, `toes` (feet); `eyes`. Defaults:
skin `skin`, top `teal`, bottom `navy`, feet `leather_dark`, eyes `black`. A region named in `swatch` wins over its
group: `swatch: { skin: 'green', feet: 'green' }` gives bare green feet.

Out-of-range values are refused with the reason (a head over 45% of the height, legs and head that leave no torso).
A default character is about 2 850 triangles.

## Parts and bones

| Part | Bone | Part | Bone |
|---|---|---|---|
| `pelvis` | `hips` | `shoulder_left` | `shoulder_l` |
| `abdomen` | `spine` | `upper_arm_left` | `upper_arm_l` |
| `chest` | `chest` | `forearm_left` | `forearm_l` |
| `neck` | `neck` | `hand_left` (mitten with a thumb) | `hand_l` |
| `head` (skull, jaw, nose, ears) | `head` | `thigh_left` | `upper_leg_l` |
| `eyes` | `head` | `shin_left` | `lower_leg_l` |
| | | `foot_left` (heel, ball, flat sole) | `foot_l` |
| | | `toe_left` | `toe_l` |

The `_right` parts follow the `_r` bones. `root` sits at the origin and moves no part. Parents are the humanoid
ones (`src/rig.js` `HUMANOID`): root, hips, spine, chest, neck, head; chest to shoulder, upper arm, forearm, hand;
hips to upper leg, lower leg, foot, toe. Each part follows exactly one bone at weight 1; bones rest unrotated.

Bone positions (the joint pivots): hips a little above the hip joints, spine at the waist, chest at the lower ribs,
neck at the top of the chest, head just above the chin, shoulder at the inner end of the collarbone, upper arm at the
shoulder joint, forearm at the elbow, hand at the wrist, upper leg at the hip joint, lower leg at the knee, foot at
the ankle, toe on the ball of the foot (the line the toes bend on).

Every segment ends in a ball centred on its joint, and the child's ball is a little larger than the parent's: turning
a bone about its pivot leaves the joint closed (90 degrees at the elbow and knee is tested).

## Rest pose

The cheat sheet's rule: A-pose, facing +Z, soles on y = 0, origin on the ground between the feet, the character's
left on +X, part names `_left` / `_right`, bone names `_l` / `_r`. The rig report checks all of it.

## Accessories and anchors

- A part of your own follows a bone with `bone`: `part('club', shape, { bone: 'hand_r' })`, `part('hat', shape, { bone: 'head' })`.
- Place it with the named points in `body.joints` (below). `grip_l` / `grip_r` is inside the closed fist; `head_top` is the crown.
- The kit adds three anchors: `hand_left` and `hand_right` (at the grips) and `head_top`. In the skinned model they
  hang under `hand_l`, `hand_r` and `head`, so a game's `kiln.anchor(model, 'hand_right').add(sword)` follows the hand.

## What the kit returns

`parts.humanoid(params)` returns `{ parts, rig, bones, joints, axes, lengths, segments, partBone }`:

- `bones`: `{ bone: [x, y, z] }` rest position of each bone.
- `joints`: named points: `hip_l`, `knee_l`, `ankle_l`, `heel_l`, `ball_l`, `toe_tip_l`, `clavicle_l`, `shoulder_l`,
  `elbow_l`, `wrist_l`, `grip_l`, `hand_tip_l` (and `_r`); `pelvis`, `waist`, `chest`, `neck`, `head`, `chin`,
  `head_top`, `face`.
- `axes`: bend axes; a positive turn of the child bone about one bends the natural way: `knee_l` (shin back),
  `elbow_l` (forearm forward), `hip_l` (thigh forward), `ankle_l` (toe down), `toe_l` (toe up), `spine` (lean forward).
- `lengths`: metres: `height`, `head`, `neck`, `torso`, `upper_arm`, `forearm`, `hand`, `thigh`, `shin`, `ankle`,
  `foot`, `toe`, `shoulder_width`, `hip_width`, and `arm_angle` in degrees.
- `segments`: `[{ part, bone, from, to, r: [r0, r1] }]`, the capsule each segment is built around.
- `rig`: the declaration the build reads (below). `rig.body` holds `joints`, `axes` and `lengths`, and is copied into
  the rig contract (`out/<id>.rig.contract.json`, `rig.body`), so a game or an IK solver can find the hip, knee,
  ankle and toe without the source.

## How the build finds the rig

The kit puts its declaration on the pelvis part spec (`spec.rig`, the same shape as `meta.rig`). `rigSpec` in
`src/rig.js` reads it, then merges `meta.rig` (or the sidecar `assets/<id>.rig.json`, which replaces `meta.rig`) over
it: bones by name and field by field (`bones: { head: { at: [...] } }` moves only the head), anchors and clips by name,
other fields replaced. `rig: false` in `meta` or the sidecar switches the rig off. So clips for a kit character go in
`meta.rig.clips` or the sidecar, as for any rig (see the cheat sheet's "Clips").

## Checking a character

- Numbers, no browser: `node --test test/humanoid.test.js` builds both kit characters with `--rig` into a temp folder
  and checks the 22 bones and their parents, weights, the rest-pose checks, hands clear of the thighs, and a 90 degree
  bend at each elbow and knee (only the forearm and hand, or shin, foot and toe, move; a ball around the joint stays
  inside both segments).
- Pictures without a browser: `node bin/kiln.js motion kit_human --pose="forearm_l.x=-90,lower_leg_l.x=90"`.
- Pictures in Three.js (needs disk space and a browser): `node bin/kiln.js build kit_human --rig`, then
  `npm run rig-check -- out/kit_human.rig.glb`. The rig check turns the forearm and lower leg too where a rig has them,
  and its posed picture bends both elbows and knees.

## Clips: the procedural set (stage 4b)

`parts.humanoid({ ..., clips: true })` adds eight clips to the rig, written by `src/clipgen.js` from the kit's own
numbers (bone positions, bend axes, lengths), so they fit any proportions: `idle`, `walk`, `run`, `jump`, `hit`,
`death`, `attack`, `wave`. `clips: { only: ['walk', 'idle'], walkSpeed: 1.1, runSpeed: 2.5, held: true }` picks some,
sets speeds (the stride is fitted within limits), and with `held` (something in the right hand) waves with the left.
They are baked to keys in the ordinary clip format, one key per frame, so the model and contract need nothing new.
Clips in `meta.rig.clips` or the sidecar replace them by name.

- **Legs: two-bone IK with foot planting.** Foot targets are planned in the character's space; a planted foot moves
  back at exactly the clip's root speed, so with the root motion applied it stands still. Thigh and shin are solved
  from hip, knee and ankle with the knee pointing along the pelvis' forward (the kit's knee axis). A planted foot is
  flat; at lift-off it rolls on the ball of the foot (the toe bone stays flat on the ground). A target out of reach
  lowers the hips; the solver never straightens a leg past 98.5% of its length.
- **Clip fields (additive; optional on any clip):** `contacts` `{ foot_l: [[t0, t1]] }` when each foot is planted;
  `rootMotion` `"in-place"` or `{ mode: "extracted", velocity: [x, y, z], speed, perCycle }` (walk and run: the game
  moves the model at that speed; the clip stays in place); `events` `{ footstep_l: [t], land: [t], hit: [t] }`;
  `kind` (sets the motion checks' limits). They go into the model (`extras.kilnClip`) and the rig contract's clips.

| Clip | Length | Loops | Contacts / root | Events |
|---|---|---|---|---|
| idle | 4 s | yes | both feet all the time; in place | |
| walk | 1.0 s (human), 0.61 s (goblin) | yes | alternate feet; extracted (human 1.3 m/s, goblin 0.8) | footstep_l, footstep_r |
| run | 0.7 s (human) | yes | alternate, with a flight phase; extracted (human 3.0 m/s) | footstep_l, footstep_r |
| jump | 1.4 s | no | before take-off and after landing; in place | takeoff, land |
| hit | 0.8 s | no | both feet; in place | hit |
| death | 2.2 s | no | both feet; in place; ends lying on its back | land |
| attack | 1.3 s | no | right foot; the left steps in and back; overhead one-handed chop with the right hand, held follow-through | hit, footstep_l |
| wave | 2 s | yes | both feet; in place | |

### Gait (walk and run)

Each stance has a heel rocker (the foot lands toe up), a flat, planted middle (the contact interval) and a toe rocker
(the heel lifts, the foot pivots on the ball, the toe stays flat). The swinging foot follows a curve that leaves and
lands at the ground's speed. The stance leg is nearly straight at mid-stance (hips at about 97% of leg length on the
1.75 m human) and the hips drop at double support. Upper arms hang about 10 degrees out and swing opposite to the legs
with a soft elbow; the chest turns against the hips. Default speeds scale with the square root of leg length: the human
walks at 1.3 m/s and runs at 3.0 m/s (with a flight phase), the goblin 0.8 and 1.8. Fast cycles (under 0.8 s) are
baked at 60 frames a second. `gait: { bounce, sway, width, arms }` multiplies the bob, the side-to-side sway, the stance
width and the arm swing; `kit_gob` uses `{ bounce: 1.8, sway: 2.2, width: 1.35, arms: 1.3 }`.

## Borrowed clips (stage 4c)

`clips: { borrow: 'kaykit' }` (or `{ borrow: { from: 'kaykit', only: ['walk', 'run'] } }`, or `meta.rig.borrow`, or
`kiln build <id> --rig --borrow` for one build) adds `kk_<kind>` clips, retargeted at build time by `src/retarget.js`
from the owner's KayKit Adventurers pack (`KILN_KAYKIT_DIR`, else `~/KayKit-Character-Pack-Adventures-1.0`;
CC0, see `third_party/manifest.json`). Nothing from the pack is stored in the repository: the clips exist only in the
build output. A missing pack is a warning and the build carries on without them.

| Kind | KayKit clip (Knight.glb) |
|---|---|
| idle | Idle |
| walk | Walking_A |
| run | Running_A |
| jump | Jump_Full_Short |
| hit | Hit_A |
| death | Death_A |
| attack | 1H_Melee_Attack_Chop |
| interact | Interact |

The retarget maps the bones, corrects each bone's rest pose (the source's turn away from its own rest is applied to a
kit bone first turned onto the source's rest direction, so a T-pose source and the A-pose kit mean the same thing),
scales the hips' travel by the ratio of hip heights, brings the arms in by a fixed turn when the source holds them
wider at ease (KayKit's bulky characters: about 50 degrees, measured on its Idle), then plants the feet with the 4b
solver (contacts found where a foot is low and slow on the kit's proportions, the legs solved again, the hips lowered
where needed, swinging feet lifted clear of the ground) and turns hands out of the body where they sink in.
`kiln motion <id> --compare` builds with the borrowed set and writes `<id>.compare.<kind>.quick.png`: the procedural
clip on top, the borrowed one below, same scale, both sets of checks.

## Looking at motion without a browser

`node bin/kiln.js motion <id> --quick` (`src/softrender.js`, a CPU renderer: no browser, no GPU) writes
`<id>.<clip>.quick.png` per clip: frames at even times across, plus a marked frame at every event (hit, land, footsteps), front, side and 3/4 rows at one scale with the ground
line, the time in ms under each frame, coloured bars under a planted foot, and one PASS / FAIL line per motion check.
`--pose="forearm_l.x=-90,lower_leg_l.x=90"` draws one posed frame from three views with the skeleton
(`<id>.pose.quick.png`). The browser sheets (`kiln motion <id>`) are unchanged and now print the same checks.

## Motion checks

`src/motioncheck.js`, on the CPU, for every clip (thresholds in `LIMITS` there): foot slide while planted (root motion
added back), soles and toes under the ground, any part well under it, a planted foot floating, knee or elbow bending
backwards (signed angle about the kit's bend axis), head travel and tilt by clip kind, the loop seam (pose, and the
turn per frame across the seam), a pop (a bone that jumps in one frame more than in the frames beside it, or a single
frame off the path; limits by clip kind, an attack's dead stop on the hit allowed), and clipping between segment capsules (hands and forearms into torso and thighs, feet
and shins into each other). A failure is a defect `{ code, check, part, severity, measured, limit, unit, clip, time }`
with `code` `animation_foot_slide` (slide, ground, floating) or `animation_clipping` (the rest). The knee, elbow and
clipping checks need a body kit (`rig.body`); other rigs get the rest.

## Smooth skinning (stage 4d)

Opt-in: `skinning: 'smooth'` in `meta.rig` or the sidecar, `parts.humanoid({ skinning: 'smooth' })`, or
`kiln build <id> --rig --skinning=smooth` for one build. Rigid (one bone per part, weight 1) stays the default, and a rigid
export is byte for byte what it was before (tested against hashes recorded at commit 6159b3c). Weights come from the
model's own structure (`src/skin.js`), with no outside tool:

- Each vertex belongs to one bone: a kit part's own bone, or on a single skin the bone whose segment is nearest on the
  vertex's side of the body.
- Across a joint it hands over to the bone on the other side of the joint plane. The plane is a smoothstep along the
  bone, about as wide as the limb is thick, never wider than 35% of the bone. A kit part hands over only to its child,
  so its own joint ball stays whole and turns like a rigid ball: the elbow stays round.
- On a single skin, a vertex alongside its bone also blends with the bone's parent and siblings, where a joint branches
  (the crotch).
- At most four influences, small ones dropped, normalised to 1; never a bone on the other side of the body or more
  than two joints from the vertex's strongest bone. The rig report checks all of this.

Per part: `part(name, shape, { skin: 'rigid' | 'soft' | 'smooth' | { pin: 'bone' } })`, or `meta.rig.skinParts
{ part: mode }`, which wins. `rigid` keeps the part on its bone (armour plates, eyes, props, hats), `soft` blends 2.5
times wider (belly, cloth), `{ pin: 'hand_r' }` puts it on a named bone. A part given `bone:` without `skin` stays rigid
(accessories); a part with neither is smooth. The kit marks its segments `smooth` and its eyes `rigid`.

**Deformation checks** (`src/skincheck.js`, run by every smooth `--rig` build, thresholds in `SKIN_LIMITS`). Each
joint is turned to set angles: elbow and knee 45, 90 and 120; shoulder and hip 45 and 90, forward and out; spine and
neck 30 bend and 45 twist. The checks:

| Check | Measures | Limit |
|---|---|---|
| volume | the volume the limb's surface near the joint encloses, seen from the joint, bent / rest | at least 88% (30 deg), 85% (45), 70% (90), 55% (120); at most 125% |
| twist | the smallest cross-section of the forearm and the upper arm twisted 60 deg / rest | 70% |
| tear | the longest stretch of an edge along the joint's own limb | 2x |
| contact | the longest stretch of an edge joining two limbs the mesh fuses (ends on bones more than one joint apart) | 2x |
| drift | a rigid or pinned part off its bone in a pose that bends its neighbours | 1 mm |

Failures are `skinning_collapse` defects with the check, joint, angle, measured value and limit.

Two documented limits:
- **Stubby joints.** A bending limb thicker than 40% of its length is "stubby", for example the goblin's knee (8.5 cm
  thick on a 16 cm shin). Linear blend skinning, which glTF and three.js play, cannot keep its volume past 45 degrees:
  every blend tried left it at 60% or less at 90 degrees. Its deeper bends are measured and reported, not judged.
- **Contact.** A mesh that melts a hand or an arm into the body tears there whatever the weights. The fix is to model
  the limbs apart in the rest pose.

See them side by side: `kiln motion <id> --pose="forearm_l.x=-90" --skins` draws the same pose rigid above smooth.

Results (stage 4d):
- `kit_human` and `kit_gob` pass every check smooth, and every 4b motion check still passes.
- The single-skin `gob_skin` passes drift, and volume at the elbow, shoulder, spine and neck. It fails the knee at 45
  degrees (83% against 85%), forearm twist (59%), tear at the hip and shoulder (up to 6.5x) and contact at the spine
  twist (9.6x).

## Limits

Rigid by default; smooth skinning above uses linear blending only (no dual quaternions, no twist bones, as glTF players
expect). No fingers, no face rig. One `parts.humanoid` per asset (a second one's skeleton would merge over the first).
