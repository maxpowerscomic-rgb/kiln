/**
 * Keyframe clips for rigged characters (animation Phases 2 and 5, smallest version).
 *
 * A clip is bone turns at times, written in degrees about the asset's own axes (bones rest unrotated, so
 * { z: -90 } means "turn 90 degrees clockwise seen from the front, from the rest pose"). Clips live beside the rig,
 * in meta.rig.clips or the "clips" block of assets/<id>.rig.json:
 *
 *   "clips": {
 *     "wave": {
 *       "duration": 1.6, "loop": true,                 // seconds; a looping clip ends where it starts
 *       "tracks": {
 *         "upper_arm_r": [[0, { "z": 0 }], [0.35, { "z": -95 }, "easeOut"], [1.25, { "z": -95 }], [1.6, { "z": 0 }]],
 *         "hand_r":      [[0.35, { "z": 0 }], [0.55, { "z": 25 }], [0.75, { "z": -20 }], [0.95, { "z": 25 }]],
 *         "spine.pos":   [[0, { "y": 0 }], [0.8, { "y": -0.006 }], [1.6, { "y": 0 }]]
 *       },
 *       "phases": { "raise": [0, 0.35], "wave": [0.35, 1.25], "lower": [1.25, 1.6] },   // optional, for the motion sheet
 *       "trail": "hand_r"                               // optional: the bone the motion sheet traces
 *     }
 *   }
 *
 * Keys are [time, { x, y, z }, ease]. A missing axis is 0 (rest). The ease shapes the way INTO that key from the one
 * before (linear, step, easeIn, easeOut, easeInOut, easeOutBack, easeInBack); the default is the clip's "ease", else
 * easeInOut. Before the first key the bone holds the first key; after the last key it holds the last, except that a
 * looping clip whose last key is before `duration` goes back to its first key at `duration`.
 *
 * "<bone>" (or "<bone>.rot") is a turn in degrees, Euler order "XYZ" unless the clip says "order", with the same
 * meaning as THREE.Euler: the matrix is Rx * Ry * Rz, so about the parent's fixed axes the z turn happens first, then
 * y, then x. With one axis per key (the usual case) the order does not matter. "<bone>.pos" is a move
 * in metres from the bone's rest position (a breathing bob). With rootMotion "in-place" the root bone never moves, so
 * a track on root is skipped with a warning; so is a track on a bone this rig does not have, which lets one clip be
 * shared by characters with different bones.
 *
 * Clips are baked at a fixed rate (default 30 frames a second, the clip's "fps") into glTF animations with LINEAR
 * sampling: one channel per track, aimed at the bone node's rotation (quaternions) or translation.
 */
import * as THREE from 'three';

const back = 1.70158;
export const EASE = {
  linear: (u) => u,
  step: (u) => (u >= 1 ? 1 : 0),
  easeIn: (u) => u * u * u,
  easeOut: (u) => 1 - (1 - u) ** 3,
  easeInOut: (u) => (u < 0.5 ? 4 * u * u * u : 1 - (-2 * u + 2) ** 3 / 2),
  easeOutBack: (u) => 1 + (back + 1) * (u - 1) ** 3 + back * (u - 1) ** 2,         // passes the key a little and settles back
  easeInBack: (u) => (back + 1) * u ** 3 - back * u * u,                          // pulls back a little before it goes
  sine: (u) => (1 - Math.cos(Math.PI * u)) / 2,                                   // the gentlest in-and-out, for breathing
};
const ORDERS = ['XYZ', 'XZY', 'YXZ', 'YZX', 'ZXY', 'ZYX'];
const AXES = ['x', 'y', 'z'];

/**
 * Read the clips block against a rig (from makeRig). Returns { clips, warnings, errors }, each clip ready to bake:
 * { name, duration, loop, fps, order, tracks: [{ bone, path: 'rotation'|'translation', keys: [{ t, v: [x,y,z], ease }] }],
 *   bones, phases, trail }.
 */
export function readClips(block, rig) {
  const warnings = [], errors = [], clips = [];
  if (block === undefined || block === null) return { clips, warnings, errors };
  const entries = Array.isArray(block) ? block.map((c) => [c?.name, c]) : typeof block === 'object' ? Object.entries(block) : null;
  if (!entries) { errors.push('clips: must be an object of named clips'); return { clips, warnings, errors }; }
  const bones = new Set(rig.bones.map((b) => b.name)), inPlace = rig.rootMotion !== 'root';
  for (const [name, c] of entries) {
    const where = `clip "${name}"`;
    if (!name || !/^[A-Za-z][A-Za-z0-9_-]*$/.test(name)) { errors.push(`clips: a clip needs a name of letters, digits, _ and - (got "${name}")`); continue; }
    if (!c || typeof c !== 'object') { errors.push(`${where}: must be an object`); continue; }
    const duration = +c.duration;
    if (!(duration > 0)) { errors.push(`${where}: "duration" must be a number of seconds above 0`); continue; }
    const loop = c.loop !== false, fps = c.fps === undefined ? 30 : +c.fps, order = c.order || 'XYZ', ease0 = c.ease || 'easeInOut';
    if (!(fps >= 1 && fps <= 240)) { errors.push(`${where}: "fps" must be between 1 and 240`); continue; }
    if (!ORDERS.includes(order)) { errors.push(`${where}: "order" must be one of ${ORDERS.join(', ')}`); continue; }
    if (!EASE[ease0]) { errors.push(`${where}: unknown ease "${ease0}" (${Object.keys(EASE).join(', ')})`); continue; }
    const tracks = [];
    for (const [key, keys0] of Object.entries(c.tracks || {})) {
      const m = /^([a-z][a-z0-9_]*)(?:\.(rot|pos))?$/.exec(key);
      if (!m) { errors.push(`${where}: track "${key}" must be "<bone>", "<bone>.rot" or "<bone>.pos"`); continue; }
      const [, bone, kind = 'rot'] = m, path = kind === 'pos' ? 'translation' : 'rotation';
      if (!bones.has(bone)) { warnings.push(`${where}: this rig has no bone "${bone}"; its track is skipped`); continue; }
      if (bone === 'root' && inPlace) { warnings.push(`${where}: rootMotion is in-place, so the root bone never moves; its track is skipped (move hips or spine instead)`); continue; }
      if (!Array.isArray(keys0) || !keys0.length) { errors.push(`${where}: track "${key}" needs a list of keys [time, { x, y, z }, ease]`); continue; }
      const keys = []; let bad = false;
      for (const k of keys0) {
        const [t, v, ease] = Array.isArray(k) ? k : [];
        const vec = Array.isArray(v) ? v.map(Number) : v && typeof v === 'object' ? AXES.map((a) => +(v[a] ?? 0)) : typeof v === 'number' ? null : null;
        if (!Number.isFinite(+t) || !vec || vec.length !== 3 || vec.some((x) => !Number.isFinite(x))) { errors.push(`${where}: track "${key}" has a bad key ${JSON.stringify(k)}; a key is [time, { x, y, z }, ease]`); bad = true; break; }
        if (v && typeof v === 'object' && !Array.isArray(v)) { const extra = Object.keys(v).filter((a) => !AXES.includes(a)); if (extra.length) warnings.push(`${where}: track "${key}" key at ${t} s has ${extra.join(', ')}; only x, y and z are read`); }
        if (+t < 0 || +t > duration + 1e-9) { errors.push(`${where}: track "${key}" has a key at ${t} s, outside 0 to ${duration} s`); bad = true; break; }
        if (keys.length && +t <= keys.at(-1).t) { errors.push(`${where}: track "${key}" keys must go forward in time (${t} s after ${keys.at(-1).t} s)`); bad = true; break; }
        if (ease !== undefined && !EASE[ease]) { errors.push(`${where}: track "${key}" unknown ease "${ease}" (${Object.keys(EASE).join(', ')})`); bad = true; break; }
        keys.push({ t: +t, v: vec, ease: ease || ease0 });
      }
      if (bad) continue;
      if (loop) {
        const first = keys[0], last = keys.at(-1);
        if (last.t < duration - 1e-9) keys.push({ t: duration, v: first.v.slice(), ease: ease0 });        // close the loop
        else if (last.v.some((x, i) => Math.abs(x - first.v[i]) > 1e-6)) warnings.push(`${where}: track "${key}" ends at ${JSON.stringify(last.v)} but starts at ${JSON.stringify(first.v)}; the loop will jump`);
      }
      tracks.push({ bone, path, keys });
    }
    if (!tracks.length) warnings.push(`${where}: no track applies to this rig; the clip is empty`);
    const phases = c.phases && typeof c.phases === 'object' ? Object.entries(c.phases).map(([n, [t0, t1]]) => ({ name: n, t0: +t0, t1: +t1 })).filter((p) => p.t1 > p.t0) : [];
    const trail = c.trail && bones.has(c.trail) ? c.trail : null;
    if (c.trail && !trail) warnings.push(`${where}: trail bone "${c.trail}" is not in this rig`);
    const extra = readExtras(c, where, duration, bones, errors, warnings);
    clips.push({ name, duration, loop, fps, order, tracks, bones: [...new Set(tracks.map((t) => t.bone))], phases, trail, ...extra });
  }
  const seen = new Set(); for (const c of clips) { if (seen.has(c.name)) errors.push(`clips: two clips are named "${c.name}"`); seen.add(c.name); }
  return { clips, warnings, errors };
}

/**
 * The additive clip fields (stage 4b), all optional:
 *   contacts   { foot_l: [[t0, t1], ...], foot_r: [...] }  when each foot is planted (flat on the ground, not sliding)
 *   rootMotion "in-place" (the clip stays put; default) or { mode: "extracted", velocity: [x, y, z] m/s, speed,
 *              perCycle (metres per loop), note }: the game moves the model at that velocity while the clip plays
 *   events     { footstep_l: [t], footstep_r: [t], hit: [t], land: [t], ... }  named times
 *   kind       what the clip is (idle, walk, run, jump, hit, death, attack, wave): sets the motion checks' limits
 */
function readExtras(c, where, duration, bones, errors, warnings) {
  const out = {}, inside = (t) => Number.isFinite(+t) && +t >= -1e-9 && +t <= duration + 1e-9;
  if (c.contacts !== undefined) {
    if (!c.contacts || typeof c.contacts !== 'object' || Array.isArray(c.contacts)) errors.push(`${where}: "contacts" is { bone: [[from, to], ...] }`);
    else {
      out.contacts = {};
      for (const [b, list] of Object.entries(c.contacts)) {
        if (!bones.has(b)) { warnings.push(`${where}: contacts name "${b}", which is not a bone of this rig; skipped`); continue; }
        if (!Array.isArray(list) || list.some((iv) => !Array.isArray(iv) || iv.length !== 2 || !inside(iv[0]) || !inside(iv[1]) || +iv[1] < +iv[0])) { errors.push(`${where}: contacts.${b} must be a list of [from, to] times inside 0 to ${duration} s`); continue; }
        out.contacts[b] = list.map(([a, z]) => [+a, +z]);
      }
    }
  }
  if (c.events !== undefined) {
    if (!c.events || typeof c.events !== 'object' || Array.isArray(c.events)) errors.push(`${where}: "events" is { name: [times] }`);
    else {
      out.events = {};
      for (const [n, ts] of Object.entries(c.events)) {
        if (!/^[a-z][a-z0-9_]*$/.test(n)) { errors.push(`${where}: event name "${n}" must be lower case letters, digits and _`); continue; }
        const list = [].concat(ts); if (list.some((t) => !inside(t))) { errors.push(`${where}: event "${n}" has a time outside 0 to ${duration} s`); continue; }
        out.events[n] = list.map(Number);
      }
    }
  }
  if (c.rootMotion !== undefined) {
    const r = c.rootMotion;
    if (r === 'in-place') out.rootMotion = 'in-place';
    else if (r && typeof r === 'object' && r.mode === 'extracted' && Array.isArray(r.velocity) && r.velocity.length === 3 && r.velocity.every((x) => Number.isFinite(+x))) out.rootMotion = { ...r, velocity: r.velocity.map(Number) };
    else errors.push(`${where}: "rootMotion" is "in-place" or { mode: "extracted", velocity: [x, y, z] }`);
  }
  if (c.kind !== undefined) { if (typeof c.kind === 'string' && /^[a-z][a-z0-9_-]*$/.test(c.kind)) out.kind = c.kind; else errors.push(`${where}: "kind" must be a lower-case word`); }
  return out;
}

/** The value of a track at time t: [x, y, z] (degrees or metres), eased between keys. */
export function sampleTrack(keys, t) {
  if (t <= keys[0].t) return keys[0].v.slice();
  for (let i = 1; i < keys.length; i++) {
    const a = keys[i - 1], b = keys[i];
    if (t <= b.t) { const u = EASE[b.ease]((t - a.t) / (b.t - a.t)); return a.v.map((x, k) => x + (b.v[k] - x) * u); }
  }
  return keys.at(-1).v.slice();
}

/** Degrees about the asset's axes -> quaternion [x, y, z, w], in the given Euler order. */
export function degToQuat(v, order = 'XYZ') {
  return new THREE.Quaternion().setFromEuler(new THREE.Euler(...v.map((d) => (d * Math.PI) / 180), order)).toArray();
}

/**
 * Bake a clip at its frame rate: { name, duration, loop, tracks: [{ bone, path, times: Float32Array, values: Float32Array }] }.
 * Rotations become quaternions (kept on one side, so LINEAR slerp never takes the long way round); moves are added to
 * the bone's rest translation (restOf(bone) -> [x, y, z], its position in its parent).
 */
export function bakeClip(clip, restOf) {
  const n = Math.max(1, Math.round(clip.duration * clip.fps)), times = new Float32Array(n + 1);
  for (let i = 0; i <= n; i++) times[i] = (clip.duration * i) / n;
  times[n] = clip.duration;
  const tracks = clip.tracks.map((tr) => {
    const rot = tr.path === 'rotation', size = rot ? 4 : 3, values = new Float32Array((n + 1) * size), rest = rot ? null : restOf(tr.bone);
    let prev = null;
    for (let i = 0; i <= n; i++) {
      const v = sampleTrack(tr.keys, times[i]);
      if (rot) {
        const q = degToQuat(v, clip.order);
        if (prev && q[0] * prev[0] + q[1] * prev[1] + q[2] * prev[2] + q[3] * prev[3] < 0) for (let k = 0; k < 4; k++) q[k] = -q[k];
        values.set(q, i * 4); prev = q;
      } else values.set(v.map((x, k) => rest[k] + x), i * 3);
    }
    return { bone: tr.bone, path: tr.path, times, values };
  });
  return { name: clip.name, duration: clip.duration, loop: clip.loop, fps: clip.fps, phases: clip.phases, trail: clip.trail, tracks, ...extrasOf(clip) };
}

/** Every clip of a rig, baked, with the bones' rest translations taken from the rig. */
export function bakeClips(clips, rig) {
  const at = new Map(rig.bones.map((b) => [b.name, b])), restOf = (name) => { const b = at.get(name), p = b.parent ? at.get(b.parent).at : [0, 0, 0]; return b.at.map((v, i) => v - p[i]); };
  return clips.map(c => {
    const baked = bakeClip(c, restOf);
    for (const correction of rig.bendPlanes?.[c.name] || []) bendPlane(baked,rig,correction);
    return baked;
  });
}

/** The additive fields a clip carries into the model and the contract, only those it has. */
export const extrasOf = (c) => ({ ...(c.contacts && { contacts: c.contacts }), ...(c.rootMotion && { rootMotion: c.rootMotion }), ...(c.events && { events: c.events }), ...(c.kind && { kind: c.kind }) });

/** The contract's rig.clips entries. */
export const clipContract = (clips) => clips.map((c) => ({
  name: c.name, duration: c.duration, loop: c.loop, fps: c.fps, frames: Math.max(1, Math.round(c.duration * c.fps)) + 1,
  bones: c.bones, channels: c.tracks.map((t) => `${t.bone}.${t.path === 'rotation' ? 'quaternion' : 'position'}`),
  ...(c.phases.length && { phases: c.phases }),
  ...extrasOf(c),
}));

// Constant local roll around the segment. Inverse child rotation keeps the
// descendant transforms invariant, including between sampled keys under SLERP.
export function bendPlane(clip,rig,{parent,child,degrees}){
  const upper=rig.bones.find(b=>b.name===parent), lower=rig.bones.find(b=>b.name===child);
  const track=name=>clip.tracks.find(t=>t.bone===name&&t.path==='rotation');
  const a=track(parent), b=track(child);
  if(!upper || lower?.parent!==parent || !Number.isFinite(degrees) || !a || !b ||
    clip.tracks.some(t=>t.bone===child&&t.path==='translation')) throw Error('Invalid bend plane for '+clip.name);
  const axis=new THREE.Vector3(...lower.at).sub(new THREE.Vector3(...upper.at));
  if(axis.lengthSq()<1e-12)throw Error('Zero length bend axis');
  const roll=new THREE.Quaternion().setFromAxisAngle(axis.normalize(),degrees*Math.PI/180);
  const inverse=roll.clone().invert();
  for(const [t,first] of [[a,true],[b,false]])for(let i=0;i<t.values.length;i+=4){
    const q=new THREE.Quaternion().fromArray(t.values,i);
    (first?q.multiply(roll):q.premultiply(inverse)).normalize().toArray(t.values,i);
  }
  return clip;
}
