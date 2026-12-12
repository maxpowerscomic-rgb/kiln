/**
 * parts.humanoid(params): a rig-ready body kit. A character built from it is a set of separate rigid segments, each
 * following one bone of the full humanoid set (src/rig.js HUMANOID, 22 bones), so `kiln build <id> --rig` needs no
 * sidecar and no meta.rig. A default character is about ten lines:
 *
 *   export const meta = { name: 'kit_human', budget: 3000 };
 *   export default ({ parts }) => parts.humanoid({ height: 1.75, swatch: { top: 'teal' } });
 *
 * or, with things of your own:
 *
 *   export default ({ parts, part, cyl }) => {
 *     const body = parts.humanoid({ height: 1.1, headRatio: 0.27 });
 *     return [...body.parts, part('hat', cyl(0.1, 0.12).at(...body.joints.head_top), { swatch: 'red', bone: 'head' })];
 *   };
 *
 * Returns { parts, rig, bones, joints, axes, lengths, segments, partBone }:
 *   parts    : part specs and anchors to spread into the asset (or return the whole object: build reads `.parts`).
 *              The pelvis spec carries `rig` (the same shape as meta.rig); src/rig.js rigSpec reads it, and meta.rig
 *              or assets/<id>.rig.json are merged over it (bones by name, clips and anchors by name).
 *   rig      : that rig declaration: { bones: { name: { at } }, default: 'hips', anchors, rootMotion, body, clips? }, where
 *              body is { kit, joints, axes, lengths, segments } (below); `kiln build --rig` copies it into the contract's rig block.
 *   bones    : { bone: [x, y, z] } rest position of every bone (its pivot).
 *   joints   : named points: hip_l, knee_l, ankle_l, heel_l, ball_l, toe_tip_l, clavicle_l, shoulder_l, elbow_l,
 *              wrist_l, grip_l, hand_tip_l (and _r), pelvis, waist, chest, neck, head, chin, head_top, face.
 *   axes     : bend axes, unit vectors in the asset's space. Turning the child bone by a POSITIVE angle about it bends
 *              the joint the natural way: knee_l (shin back), elbow_l (forearm forward), hip_l (thigh forward),
 *              ankle_l (toe down), toe_l (toe up), spine (lean forward); _r too.
 *   lengths  : metres: height, head, neck, torso, upper_arm, forearm, hand, thigh, shin, ankle, foot, toe,
 *              shoulder_width (between shoulder joints), hip_width (between hip joints), arm_angle (degrees).
 *   segments : [{ part, bone, from, to, r: [r0, r1] }] the capsule each segment is built around (for smooth skinning).
 *   partBone : { part: bone }.
 *
 * Rest pose (the cheat sheet's rule): A-pose (arms `armAngle` degrees out from straight down), facing +Z, soles on
 * y = 0, origin between the feet, the character's left on +X, part names `_left` / `_right`, bones `_l` / `_r`.
 * Every segment ends in a ball centred on its joint, and the child's ball is a little larger than the parent's, so a
 * bend of 90 degrees at elbow or knee (or any turn about the joint) opens no hole.
 */
import { humanoidClips } from './clipgen.js';

export function makeHumanoid(k) {
  const { sphere, hull, box, part, anchor } = k;

  const RATIOS = { headRatio: 0.135, neck: 0.04, arm: 0.18, forearm: 0.15, hand: 0.1, thigh: 0.245, shin: 0.24, ankle: 0.045, foot: 0.15, shoulders: 0.21, hips: 0.11 };
  // Swatch regions: a named region wins, else its group (skin, top, bottom, feet), else the default.
  const REGIONS = { head: 'skin', ears: 'skin', neck: 'skin', hands: 'skin', chest: 'top', abdomen: 'top', shoulders: 'top', upper_arms: 'top', forearms: 'skin', pelvis: 'bottom', thighs: 'bottom', shins: 'bottom', feet: 'feet', toes: 'feet', eyes: 'eyes' };
  const GROUPS = { skin: 'skin', top: 'teal', bottom: 'navy', feet: 'leather_dark', eyes: 'black' };

  /**
   * humanoid(params). All optional.
   *   height     : metres, ground to the top of the head (default 1.75)
   *   headRatio  : head height (chin to crown) as a share of height (default 0.135; a big cartoon head 0.25 to 0.3)
   *   neck, arm, forearm, hand, thigh, shin, foot : lengths as shares of height (defaults 0.04, 0.18, 0.15, 0.1,
   *                0.245, 0.24, 0.15). `arm` is the upper arm, shoulder joint to elbow.
   *   ankle      : ankle joint height as a share of height (default 0.045)
   *   lengths    : the same keys in METRES, winning over the shares: { thigh: 0.42, head: 0.3, ... }
   *   shoulders  : distance between the shoulder joints, share of height (default 0.21)
   *   hips       : distance between the hip joints, share of height (default 0.11)
   *   bulk       : thickness of limbs and torso, 1 = average (default 1; 0.8 slim, 1.4 heavy)
   *   armAngle   : A-pose, degrees out from straight down (default 40; 30 to 50 is the rule)
   *   sleeves    : 'short' (default: forearms skin), 'long' (forearms take the top's swatch), 'none' (bare arms)
   *   ears       : 'round' (default), 'pointy' (long, out and up), 'none'
   *   face       : true (default) adds two eyes (part "eyes") and a nose on the head
   *   swatch     : { skin, top, bottom, feet, eyes } groups, or any region: head, ears, neck, hands, chest, abdomen,
   *                shoulders, upper_arms, forearms, pelvis, thighs, shins, feet, toes, eyes
   *   seg        : sides of the round pieces (default 12; 8 is cheaper and blockier)
   *   skinning   : 'rigid' (default: each segment on one bone) or 'smooth' (segments blend at the joints; src/skin.js)
   *   clips      : true adds the procedural clip set (idle, walk, run, jump, hit, death, attack, wave; src/clipgen.js) to the
   *                rig, or { only: ['walk', ...], walkSpeed, runSpeed, held, gait: { bounce, sway, width, arms },
   *                borrow: 'kaykit' | { from: 'kaykit', only: ['walk', ...] } }. borrow adds kk_<kind> clips retargeted at build time
   *                from a local KayKit pack (src/retarget.js). Clips in meta.rig or the sidecar replace them by name.
   * Triangles: about 2 400 at the defaults.
   */
  return function humanoid(params = {}) {
    const p = { height: 1.75, bulk: 1, armAngle: 40, sleeves: 'short', ears: 'round', face: true, seg: 12, ...RATIOS, ...params };
    const H = +p.height, b = +p.bulk, th = +p.armAngle, seg = p.seg, L0 = p.lengths || {};
    const bad = (m) => { throw new Error(`parts.humanoid: ${m}`); };
    if (!(H > 0.2 && H < 6)) bad(`height ${p.height} must be between 0.2 and 6 metres`);
    if (!(b >= 0.4 && b <= 2.5)) bad(`bulk ${p.bulk} must be between 0.4 and 2.5`);
    if (!(th >= 20 && th <= 70)) bad(`armAngle ${p.armAngle} must be between 20 and 70 degrees (the rest pose is an A-pose, about 30 to 50)`);
    if (!['short', 'long', 'none'].includes(p.sleeves)) bad(`sleeves is 'short', 'long' or 'none', not "${p.sleeves}"`);
    if (!['round', 'pointy', 'none'].includes(p.ears)) bad(`ears is 'round', 'pointy' or 'none', not "${p.ears}"`);
    const len = (key, ratio) => { const v = L0[key] !== undefined ? +L0[key] : +ratio * H; if (!(v > 0)) bad(`${key} length must be above 0`); return v; };
    const hh = len('head', p.headRatio), neckL = len('neck', p.neck), ua = len('arm', p.arm), fa = len('forearm', p.forearm), hl = len('hand', p.hand);
    const thigh = len('thigh', p.thigh), shin = len('shin', p.shin), ankleY = len('ankle', p.ankle), foot = len('foot', p.foot);
    const sh = len('shoulders', p.shoulders) / 2, hx = len('hips', p.hips) / 2;
    if (hh > 0.45 * H) bad(`the head (${hh.toFixed(3)} m) is more than 45% of the height`);
    const hipY = ankleY + shin + thigh, neckY = H - hh - neckL, T = neckY - hipY;
    if (T < 0.12 * H) bad(`legs, neck and head leave ${T.toFixed(3)} m for the torso; shorten them or raise the height`);

    // ---- radii (thickness scales with height and bulk) -----------------------------------------------------------
    const R = (share) => share * H * b;
    const r = { thigh: R(0.043), knee: R(0.028), calf: R(0.034), ankle: R(0.019), ua: R(0.026), elbow: R(0.019), fa: R(0.022), wrist: R(0.0145), neck: R(0.03) };
    const waistW = R(0.08), waistD = R(0.058), chestW = Math.max(R(0.085), sh * 0.82), chestD = R(0.066);
    const swatchOf = (region) => (p.swatch && p.swatch[region]) || (p.swatch && p.swatch[REGIONS[region]]) || GROUPS[REGIONS[region]];
    const look = (region) => ({ swatch: swatchOf(region), grad: [0.12, 0.82], smooth: 60, under: 0.5 });
    const ball = (rr, at, s = seg) => sphere(rr, { seg: s }).at(...at);
    const egg = (rx, ry, rz, at, s = seg) => sphere(1, { seg: s }).scale(rx, ry, rz).at(...at);
    const ground = (s) => s.keep(box(40, 40, 40));                       // cut flat at y = 0 (soles and toes)

    // ---- bone pivots (left side; right is the mirror) ------------------------------------------------------------
    const kneeY = ankleY + shin, headY = H - 0.85 * hh, shY = neckY - 0.08 * T;
    const s0 = Math.sin((th * Math.PI) / 180), c0 = Math.cos((th * Math.PI) / 180), dir = [s0, -c0, 0];    // the left arm points down and out
    const along = (from, d) => [from[0] + dir[0] * d, from[1] + dir[1] * d, from[2]];
    const shoulder = [sh, shY, 0], elbow = along(shoulder, ua), wrist = along(elbow, fa);
    const rBall = Math.max(R(0.012), foot * 0.09), ballZ = foot * 0.5;
    const at = {
      root: [0, 0, 0], hips: [0, hipY + 0.1 * T, 0], spine: [0, hipY + 0.3 * T, 0], chest: [0, hipY + 0.58 * T, 0], neck: [0, neckY, 0], head: [0, headY, 0],
      shoulder_l: [sh * 0.22, shY, 0], upper_arm_l: shoulder, forearm_l: elbow, hand_l: wrist,
      upper_leg_l: [hx, hipY, 0], lower_leg_l: [hx, kneeY, 0], foot_l: [hx, ankleY, 0], toe_l: [hx, rBall, ballZ],
    };
    for (const n of Object.keys(at)) if (n.endsWith('_l')) at[n.replace(/_l$/, '_r')] = [-at[n][0], at[n][1], at[n][2]];
    const r5 = (v) => +v.toFixed(5), pt = (v) => v.map(r5);
    for (const n of Object.keys(at)) at[n] = pt(at[n]);

    // ---- segments, left side built in place --------------------------------------------------------------------
    const segments = [];
    const seg2 = (partName, bone, from, to, r0, r1) => segments.push({ part: partName, bone, from: pt(from), to: pt(to), r: [r5(r0), r5(r1)] });
    const mid = (a, c, t) => a.map((v, i) => v + (c[i] - v) * t);
    // legs: thigh (ball at the hip inside the pelvis, ball at the knee), shin (a slightly larger knee ball, calf, ankle)
    const hip = at.upper_leg_l, knee = at.lower_leg_l, ankle = at.foot_l;
    const thighL = hull(ball(r.thigh, hip), egg(r.thigh * 0.95, thigh * 0.25, r.thigh * 0.95, mid(hip, knee, 0.3)), ball(r.knee, knee));
    const shinL = hull(ball(r.knee * 1.06, knee), egg(r.calf, shin * 0.2, r.calf, [hx, kneeY - shin * 0.3, -r.calf * 0.15]), ball(r.ankle, ankle));
    seg2('thigh_left', 'upper_leg_l', hip, knee, r.thigh, r.knee); seg2('shin_left', 'lower_leg_l', knee, ankle, r.knee * 1.06, r.ankle);
    // foot: ankle ball, heel and the ball of the foot, flat sole; the toe piece starts on the ball line (its pivot axis)
    const fw = Math.max(foot * 0.34, r.ankle * 2.2), heelZ = -foot * 0.22, sink = 0.004 * H;
    const footL = ground(hull(ball(r.ankle * 1.08, ankle), egg(fw * 0.32, ankleY * 0.55, foot * 0.12, [hx, ankleY * 0.55 - sink, heelZ]),
      ball(rBall, [hx - fw * 0.28, rBall - sink, ballZ]), ball(rBall * 0.9, [hx + fw * 0.3, rBall * 0.9 - sink, ballZ - foot * 0.04])));
    const toeL = ground(hull(ball(rBall * 1.05, [hx - fw * 0.28, rBall - sink, ballZ]), ball(rBall * 0.95, [hx + fw * 0.3, rBall * 0.9 - sink, ballZ - foot * 0.04]),
      egg(fw * 0.4, rBall * 0.75, foot * 0.06, [hx - fw * 0.05, rBall * 0.75 - sink, foot * 0.72], 8)));
    seg2('foot_left', 'foot_l', ankle, [hx, rBall, ballZ], r.ankle * 1.08, rBall); seg2('toe_left', 'toe_l', [hx, rBall, ballZ], [hx, rBall * 0.75, foot * 0.75], rBall * 1.05, rBall * 0.75);
    // arms: shoulder piece (clavicle to a deltoid ball), upper arm, forearm, mitten hand with a thumb
    const delt = r.ua * 1.15;
    const shoulderL = hull(ball(r.neck * 0.55, [sh * 0.22, shY, 0]), ball(delt, [sh, shY + delt * 0.12, 0]));
    const upperArmL = hull(ball(r.ua, shoulder), egg(r.ua * 0.95, ua * 0.25, r.ua * 0.95, along(shoulder, ua * 0.35)), ball(r.elbow, elbow));
    const forearmL = hull(ball(r.elbow * 1.06, elbow), egg(r.fa, fa * 0.22, r.fa, along(elbow, fa * 0.28)), ball(r.wrist, wrist));
    seg2('shoulder_left', 'shoulder_l', at.shoulder_l, shoulder, r.neck * 0.55, delt); seg2('upper_arm_left', 'upper_arm_l', shoulder, elbow, r.ua, r.elbow); seg2('forearm_left', 'forearm_l', elbow, wrist, r.elbow * 1.06, r.wrist);
    // the hand is drawn hanging straight down from the wrist (palm toward -X, thumb toward +Z), then turned into the arm's line
    // a mitten: a broad, short palm and a rounded end where the fingers close, and a thumb that stands out forward
    const hw = Math.max(hl * 0.56, r.wrist * 2.6), ht = Math.max(hl * 0.27, r.wrist * 1.4);
    const handLocal = hull(ball(r.wrist * 1.05, [0, 0, 0]), egg(ht * 0.5, hl * 0.16, hw * 0.5, [0, -hl * 0.36, 0]), egg(ht * 0.46, hl * 0.15, hw * 0.44, [0, -hl * 0.66, 0]))
      .add(hull(ball(hl * 0.11, [-ht * 0.15, -hl * 0.2, hw * 0.42], 8), ball(hl * 0.085, [-ht * 0.5, -hl * 0.46, hw * 0.78], 8)));
    const handL = handLocal.rot(0, 0, th).at(...wrist);
    const inHand = (x, y, z) => [wrist[0] + x * c0 - y * s0, wrist[1] + x * s0 + y * c0, wrist[2] + z];     // the same turn for points
    seg2('hand_left', 'hand_l', wrist, inHand(0, -hl * 0.72, 0), r.wrist * 1.05, hw * 0.42);
    // torso: pelvis (with the hip balls the thighs turn in), abdomen, chest (with the neck socket)
    const pelvis = hull(ball(r.thigh * 1.12, [hx, hipY, 0]), ball(r.thigh * 1.12, [-hx, hipY, 0]), egg(Math.max(waistW * 1.05, hx + r.thigh * 0.7), T * 0.12, waistD, at.hips), egg(waistW, T * 0.05, waistD * 0.95, at.spine));
    const abdomen = hull(egg(waistW * 1.03, T * 0.07, waistD, at.spine), egg(chestW * 0.9, T * 0.07, chestD * 0.95, at.chest));
    const chest = hull(egg(chestW * 0.93, T * 0.08, chestD, at.chest), egg(chestW, T * 0.1, chestD * 0.9, [0, shY - 0.05 * T, 0]), ball(r.neck * 1.15, at.neck));
    const neck = hull(ball(r.neck, at.neck), ball(r.neck * 0.88, at.head));
    seg2('pelvis', 'hips', [0, hipY, 0], at.spine, (waistW + waistD) / 2, (waistW + waistD) / 2); seg2('abdomen', 'spine', at.spine, at.chest, (waistW + waistD) / 2, (chestW + chestD) / 2); seg2('chest', 'chest', at.chest, [0, shY - 0.05 * T, 0], (chestW + chestD) / 2, (chestW + chestD) / 2); seg2('neck', 'neck', at.neck, at.head, r.neck, r.neck * 0.88);
    // head: skull and jaw (the jaw holds the head's pivot), a nose, ears; eyes are their own part
    const hs = Math.max(seg, 16), skullC = [0, H - 0.44 * hh, 0], jawC = [0, H - 0.74 * hh, 0.07 * hh];
    let head = hull(egg(0.37 * hh, 0.44 * hh, 0.42 * hh, skullC, hs), egg(0.3 * hh, 0.26 * hh, 0.3 * hh, jawC, hs));
    const faceZ = 0.42 * hh;
    if (p.face) head = head.add(hull(ball(0.05 * hh, [0, H - 0.5 * hh, faceZ * 0.95], 8), ball(0.04 * hh, [0, H - 0.6 * hh, faceZ * 1.05], 8)));
    if (p.ears === 'round') head = head.add(egg(0.05 * hh, 0.11 * hh, 0.07 * hh, [0.36 * hh, H - 0.5 * hh, -0.02 * hh], 8).sym('x'));
    if (p.ears === 'pointy') head = head.add(hull(egg(0.04 * hh, 0.1 * hh, 0.07 * hh, [0.33 * hh, H - 0.48 * hh, -0.02 * hh], 8), ball(0.015 * hh, [0.85 * hh, H - 0.28 * hh, -0.08 * hh], 8)).sym('x'));
    seg2('head', 'head', at.head, [0, H, 0], 0.3 * hh, 0.37 * hh);

    // ---- parts: left, right (mirror) and centre ----------------------------------------------------------------
    const mx = (s) => s.mirror('x');
    const sides = [['shoulder', shoulderL, 'shoulders', 'shoulder'], ['upper_arm', upperArmL, 'upper_arms', 'upper_arm'], ['forearm', forearmL, p.sleeves === 'long' ? 'upper_arms' : 'forearms', 'forearm'],
      ['hand', handL, 'hands', 'hand'], ['thigh', thighL, 'thighs', 'upper_leg'], ['shin', shinL, 'shins', 'lower_leg'], ['foot', footL, 'feet', 'foot'], ['toe', toeL, 'toes', 'toe']];
    const armRegion = (region) => (p.sleeves === 'none' && region === 'upper_arms' ? 'forearms' : region);
    const specs = [];
    const add = (name, shape, region, bone) => { specs.push(part(name, shape, { ...look(region), bone, skin: 'smooth' })); return specs.at(-1); };   // skin: blended at the joints when the rig asks for smooth skinning
    const pelvisSpec = add('pelvis', pelvis, 'pelvis', 'hips');
    add('abdomen', abdomen, 'abdomen', 'spine');
    add('chest', chest, 'chest', 'chest');
    add('neck', neck, 'neck', 'neck');
    add('head', head, 'head', 'head');
    if (p.face) specs.push(part('eyes', ball(0.05 * hh, [0.14 * hh, H - 0.42 * hh, 0.36 * hh], 8).sym('x'), { swatch: swatchOf('eyes'), grad: [0.2, 0.9], smooth: 46, under: 0.3, bone: 'head', skin: 'rigid' }));
    for (const [n, s, region, bone] of sides) { add(n + '_left', s, armRegion(region), bone + '_l'); add(n + '_right', mx(s), armRegion(region), bone + '_r'); }
    for (const sg of [...segments]) if (sg.bone.endsWith('_l')) segments.push({ part: sg.part.replace(/_left$/, '_right'), bone: sg.bone.replace(/_l$/, '_r'), from: [-sg.from[0], sg.from[1], sg.from[2]], to: [-sg.to[0], sg.to[1], sg.to[2]], r: sg.r });

    // ---- named points, bend axes, anchors ------------------------------------------------------------------------
    const joints = { pelvis: at.hips, waist: at.spine, chest: at.chest, neck: at.neck, head: at.head, chin: pt([0, H - hh, 0.1 * hh]), head_top: pt([0, H, 0]), face: pt([0, H - 0.5 * hh, faceZ]) };
    const left = { hip: hip, knee, ankle, heel: [hx, 0, heelZ - foot * 0.1], ball: at.toe_l, toe_tip: [hx, 0, foot * 0.76], clavicle: at.shoulder_l, shoulder, elbow, wrist, grip: inHand(-ht * 0.2, -hl * 0.4, 0), hand_tip: inHand(0, -hl * 0.81, 0) };
    for (const [n, v] of Object.entries(left)) { joints[n + '_l'] = pt(v); joints[n + '_r'] = pt([-v[0], v[1], v[2]]); }
    const axes = { spine: [1, 0, 0] };
    for (const [s, x] of [['l', 1], ['r', -1]]) Object.assign(axes, { [`hip_${s}`]: [-1, 0, 0], [`knee_${s}`]: [1, 0, 0], [`ankle_${s}`]: [1, 0, 0], [`toe_${s}`]: [-1, 0, 0], [`elbow_${s}`]: [-c0, -x * s0, 0].map(r5) });
    specs.push(anchor('hand_left', joints.grip_l), anchor('hand_right', joints.grip_r), anchor('head_top', joints.head_top));

    const lengths = Object.fromEntries(Object.entries({ height: H, head: hh, neck: neckL, torso: T, upper_arm: ua, forearm: fa, hand: hl, thigh, shin, ankle: ankleY, foot, toe: foot * 0.25, shoulder_width: sh * 2, hip_width: hx * 2 }).map(([n, v]) => [n, r5(v)]));
    lengths.arm_angle = th;
    // The skeleton rides on the pelvis spec, where rigSpec() in src/rig.js finds it; `body` goes into the rig contract.
    const rig = { bones: Object.fromEntries(Object.entries(at).map(([n, v]) => [n, { at: v }])), default: 'hips', anchors: { hand_left: 'hand_l', hand_right: 'hand_r', head_top: 'head' }, rootMotion: 'in-place', body: { kit: 'kiln-humanoid-kit-1', joints, axes, lengths, segments }, ...(p.skinning && { skinning: p.skinning }) };
    if (p.clips) {
      const co = p.clips === true ? {} : p.clips, { borrow, ...gen } = co;
      if (!(Array.isArray(co.only) && co.only.length === 0)) rig.clips = humanoidClips(rig, gen);
      // borrowed clips (src/retarget.js) are read at build time from the source named here: kk_<kind> beside the procedural ones
      if (borrow) rig.borrow = typeof borrow === 'string' ? { from: borrow } : borrow;
    }
    pelvisSpec.rig = rig;
    const partBone = Object.fromEntries(specs.filter((s) => s.bone).map((s) => [s.name, s.bone]));
    return { parts: specs, rig, bones: at, joints, axes, lengths, segments, partBone };
  };
}
