/**
 * Forms: a way to describe an asset that a small model can fill in without doing
 * any 3D arithmetic. A form is a list of parts; each part names a simple shape, its
 * size, and how it attaches to a part placed before it ("on top of body", "wraps
 * body at 30%", "on the front of body"). Kiln works out every coordinate.
 *
 *   { name: 'lid', shape: 'half_cylinder', size: [0.4, 0.14], attach: { to: 'body', where: 'top' }, swatch: 'wood_dark' }
 *
 * Also here: the touch report (what each part touches, what is buried or floating,
 * said in words) and checks (pass/fail tests written from the success brief).
 * A form compiles to an ordinary Kiln asset, so everything else (renders, versions,
 * export) works unchanged.
 */
import { SWATCHES, swatchColor } from './palette.js';
import { FINISHES } from './finishes.js';
import { DETAILS } from './details.js';

export const SHAPES = {
  box: 'size [width, height, depth]',
  rounded_box: 'size [width, height, depth]; corners rounded',
  cylinder: 'size [radius, height]; stands upright (add "axis": "x" or "z" to lay it down)',
  sphere: 'size [radius]',
  dome: 'size [radius]; the top half of a sphere',
  cone: 'size [radius, height]',
  half_cylinder: 'size [radius, length]; a lying half-tube with its flat side down, running left to right (a curved chest lid)',
  ring: 'size [radius, height, thickness]; a hollow band',
  bottle: 'size [radius, height]; a round-bellied bottle with a neck',
};
export const WHERE = {
  ground: 'the first part: stands on the ground at the centre',
  top: 'sits on top of the target',
  bottom: 'hangs under the target',
  front: 'on the front face of the target (at: 0 bottom .. 1 top, default 0.5)',
  back: 'on the back face', left: 'on the left face', right: 'on the right face',
  wrap: 'a band around the target at height "at"; size is [height, thickness], Kiln sizes it to fit',
  corners: 'four copies on the four vertical corners of the target, at height "at"',
  center: 'centred on the target',
};
const SWATCH_NAMES = new Set(SWATCHES.map((s) => s[0]));
const num = (v, d) => (Number.isFinite(+v) ? +v : d);

/** Check one part's fields before building. Returns a list of plain-language problems. */
export function validatePart(p, placed) {
  const errs = [];
  if (!p || typeof p !== 'object') return ['the reply is not a part object'];
  if (!/^[a-z][a-z0-9_]{0,30}$/.test(p.name || '')) errs.push(`name "${p.name}" must be lowercase letters, digits or _`);
  if (!SHAPES[p.shape]) errs.push(`shape "${p.shape}" does not exist; use one of: ${Object.keys(SHAPES).join(', ')}`);
  const size = Array.isArray(p.size) ? p.size : [p.size];
  if (!size.length || size.some((v) => !(+v > 0) || +v > 5)) errs.push('size must be a list of positive numbers in metres (each under 5)');
  if (!SWATCH_NAMES.has(p.swatch)) errs.push(`swatch "${p.swatch}" does not exist; pick from the swatch list`);
  if (p.finish && !FINISHES[p.finish]) errs.push(`finish "${p.finish}" does not exist`);
  if (p.detail && !DETAILS[p.detail]) errs.push(`detail "${p.detail}" does not exist`);
  const a = p.attach || { where: 'ground' };
  if (!WHERE[a.where]) errs.push(`attach.where "${a.where}" does not exist; use one of: ${Object.keys(WHERE).join(', ')}`);
  if (a.where !== 'ground' && !placed.some((q) => q.name === a.to)) errs.push(`attach.to "${a.to}" is not a part placed yet; placed parts: ${placed.map((q) => q.name).join(', ') || 'none'}`);
  return errs;
}

/** A shape standing on y = 0, centred on X/Z, before placement. */
function baseShape(k, p) {
  const s = (Array.isArray(p.size) ? p.size : [p.size]).map(Number), seg = 10;
  let sh;
  switch (p.shape) {
    case 'box': sh = k.box(s[0], s[1] ?? s[0], s[2] ?? s[0]); break;
    case 'rounded_box': sh = k.box(s[0], s[1] ?? s[0], s[2] ?? s[0], { round: Math.min(s[0], s[1] ?? s[0], s[2] ?? s[0]) * 0.12, seg: 2 }); break;
    case 'cylinder': sh = k.cyl(s[0], s[1] ?? s[0] * 2, { seg }); if (p.axis === 'x') sh = sh.rot(0, 0, 90); if (p.axis === 'z') sh = sh.rot(90, 0, 0); break;
    case 'sphere': sh = k.sphere(s[0], { seg: 12 }); break;
    case 'dome': sh = k.sphere(s[0], { seg: 12 }).keep(k.box(s[0] * 2.2, s[0] * 1.1, s[0] * 2.2)); break;
    case 'cone': sh = k.cone(s[0], s[1] ?? s[0] * 2, { seg }); break;
    case 'half_cylinder': { const r = s[0], len = s[1] ?? r * 3; sh = k.cyl(r, len, { seg: 12 }).rot(0, 0, 90).at(len / 2, 0, 0).keep(k.box(len * 1.02, r * 1.05, r * 2.2)); break; }
    case 'ring': { const r = s[0], h = s[1] ?? r * 0.3, t = Math.min(s[2] ?? r * 0.15, r * 0.9); sh = k.lathe([[r - t, 0], [r, 0], [r, h], [r - t, h]], { closed: true, seg: 12 }); break; }
    case 'bottle': { const r = s[0], h = s[1] ?? r * 2.6; sh = k.lathe([[r * 0.85, 0], [r, h * 0.12], [r, h * 0.5], [r * 0.42, h * 0.78], [r * 0.32, h * 0.8], [r * 0.32, h]], { seg: 12 }); break; }
  }
  return sh.sit();
}
const box3 = (sh) => { const b = sh.bounds(); return { min: b.min, max: b.max, size: b.max.map((v, i) => v - b.min[i]), c: b.max.map((v, i) => (v + b.min[i]) / 2) }; };
const ROUND = new Set(['cylinder', 'sphere', 'dome', 'cone', 'ring', 'bottle']);

/**
 * Turn a form into placed shapes. Returns [{ spec, shape, name, bounds }] in order.
 * Parts with where = 'corners' expand into name_1 .. name_4.
 */
export function placeForm(k, parts) {
  const out = [];
  for (const p of parts) {
    const a = p.attach || { where: 'ground' }, t = out.find((q) => q.name === a.to);
    const at = Math.min(1, Math.max(0, num(a.at, 0.5))), shift = (Array.isArray(p.shift) ? p.shift : [0, 0, 0]).map((v) => num(v, 0));
    const place = (sh, name) => { out.push({ spec: p, name, shape: sh.at(...shift), bounds: box3(sh.at(...shift)) }); };
    if (a.where === 'wrap' && t) {
      // Kiln sizes the band to the target: 1 cm proud by default.
      const s = (Array.isArray(p.size) ? p.size : [p.size]).map(Number), h = s[0] || t.bounds.size[1] * 0.12, th = s[1] || 0.01, B = t.bounds;
      const y = B.min[1] + at * B.size[1] - h / 2;
      let sh;
      if (ROUND.has(t.spec.shape) && (t.spec.axis || 'y') === 'y') { const r = Math.max(B.size[0], B.size[2]) / 2 + th; sh = k.lathe([[r - th * 2, 0], [r, 0], [r, h], [r - th * 2, h]], { closed: true, seg: 12 }); }
      else sh = k.box(B.size[0] + th * 2, h, B.size[2] + th * 2);
      place(sh.at(B.c[0], y, B.c[2]), p.name);
      continue;
    }
    const sh = baseShape(k, p), s = box3(sh).size;
    if (!t) { place(sh, p.name); continue; }
    const B = t.bounds, ySide = B.min[1] + at * B.size[1] - s[1] / 2;
    switch (a.where) {
      case 'top': place(sh.at(B.c[0], B.max[1], B.c[2]), p.name); break;
      case 'bottom': place(sh.at(B.c[0], B.min[1] - s[1], B.c[2]), p.name); break;
      case 'front': place(sh.at(B.c[0], ySide, B.max[2] + s[2] / 2 - 0.002), p.name); break;
      case 'back': place(sh.at(B.c[0], ySide, B.min[2] - s[2] / 2 + 0.002), p.name); break;
      case 'left': place(sh.at(B.min[0] - s[0] / 2 + 0.002, ySide, B.c[2]), p.name); break;
      case 'right': place(sh.at(B.max[0] + s[0] / 2 - 0.002, ySide, B.c[2]), p.name); break;
      case 'center': place(sh.at(B.c[0], B.c[1] - s[1] / 2, B.c[2]), p.name); break;
      case 'corners': { let i = 1; for (const x of [B.min[0], B.max[0]]) for (const z of [B.min[2], B.max[2]]) place(sh.at(x, ySide, z), `${p.name}_${i++}`); break; }
      default: place(sh, p.name);
    }
  }
  return out;
}

/** Compile a form into the part list an asset returns. */
export function buildForm(k, form) {
  return placeForm(k, form.parts).map((q) => k.part(q.name, q.shape, { swatch: q.spec.swatch, ...(q.spec.finish && { finish: q.spec.finish }), ...(q.spec.detail && { detail: q.spec.detail }), smooth: ROUND.has(q.spec.shape) || q.spec.shape === 'half_cylinder' || q.spec.shape === 'rounded_box' ? 50 : 25 }))
    .concat((form.effects || []).map((e) => k.fx(e.type, { at: e.at, size: e.size })));
}

// ------------------------------------------------------------------ the touch report
const lum = (sw) => { const [r, g, b] = swatchColor(sw, 0.5); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const gapBetween = (A, B) => Math.max(0, ...[0, 1, 2].map((i) => Math.max(A.min[i] - B.max[i], B.min[i] - A.max[i])));
const f2 = (v) => (+v).toFixed(2), pct = (v) => Math.round(v * 100) + '%';

/**
 * Describe placed parts the way hands would feel them. Returns { lines, problems } in plain language.
 * focus: names of the parts just added (they get the detailed description).
 */
export function touchReport(placed, focus = null) {
  const lines = [], problems = [];
  const all = placed.reduce((b, q) => ({ min: b.min.map((v, i) => Math.min(v, q.bounds.min[i])), max: b.max.map((v, i) => Math.max(v, q.bounds.max[i])) }), { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] });
  const size = all.max.map((v, i) => v - all.min[i]);
  lines.push(`Whole object so far: ${f2(size[0])} wide, ${f2(size[1])} tall, ${f2(size[2])} deep (metres).`);
  for (const q of placed) {
    if (focus && !focus.includes(q.name)) continue;
    const vol = q.shape.m.volume() || 1e-9, desc = [];
    let touches = [], inside = [];
    for (const o of placed) {
      if (o === q) continue;
      const g = gapBetween(q.bounds, o.bounds);
      if (g > 0.004) continue;
      const iv = q.shape.m.intersect(o.shape.m).volume() / vol;
      if (iv > 0.02) inside.push([o.name, iv]); else touches.push(o.name);
      if (q.spec.attach?.to === o.name && q.spec.attach.where === 'top' && Math.abs(q.bounds.min[1] - o.bounds.max[1]) < 0.003) desc.push(`sits on top of ${o.name}`);
    }
    const s = q.bounds.size;
    desc.unshift(`${q.name} (${q.spec.shape}, ${q.spec.swatch}): ${f2(s[0])} x ${f2(s[1])} x ${f2(s[2])} m, from height ${f2(q.bounds.min[1])} to ${f2(q.bounds.max[1])}`);
    if (touches.length) desc.push(`touches ${touches.join(', ')}`);
    for (const [n, v] of inside) desc.push(`${pct(v)} of it is inside ${n}`);
    const wraps = q.spec.attach?.where === 'wrap';
    if (!wraps) for (const [n, v] of inside) if (v > 0.45) problems.push(`${q.name} is ${pct(v)} buried inside ${n}, so it will hardly be visible. Attach it to a face of ${n} instead of the centre, or make it bigger.`);
    if (placed.length > 1 && !touches.length && !inside.length) {
      const near = placed.filter((o) => o !== q).map((o) => [o.name, gapBetween(q.bounds, o.bounds)]).sort((a, b) => a[1] - b[1])[0];
      problems.push(`${q.name} floats in the air: it is ${f2(near[1])} m away from the nearest part (${near[0]}). Attach it to a part.`);
    }
    // Only a part far bigger than everything else is suspicious; an overhanging lid is legitimately the widest.
    if (placed.length > 1 && q !== placed[0] && !wraps) {
      const rest = placed.filter((o) => o !== q).reduce((m, o) => Math.max(m, ...o.bounds.size), 0);
      if (Math.max(...s) > rest * 1.6) problems.push(`${q.name} is ${f2(Math.max(...s) / rest)} times the size of everything else; check its size.`);
    }
    lines.push(desc.join('; ') + '.');
  }
  return { lines, problems, size };
}

// ------------------------------------------------------------------ checks written from the brief
/**
 * check types (all names are part names; "like" matches names that start with it):
 *   { has: 'lid' }                          a part exists
 *   { on_top: 'lid', of: 'body' }           sits on top of
 *   { on_face: 'lock', face: 'front', of: 'body' }
 *   { darker: 'lid', than: 'body' }         a visibly darker swatch
 *   { count: 'cap', n: 4 }                  at least n parts whose names start with this
 *   { finish: 'bottle', is: 'glass' }
 *   { wraps: 'band', of: 'body' }
 *   { size: [w, h, d], tolerance: 0.4 }     overall size within 40%
 */
export function runChecks(placed, checks) {
  const by = (n) => placed.find((q) => q.name === n) || placed.find((q) => q.name.startsWith(n + '_'));
  const res = [];
  for (const c of checks || []) {
    let ok = false, why = '';
    try {
      if (c.has) { ok = !!by(c.has); why = ok ? '' : `there is no part called ${c.has}`; }
      else if (c.on_top) { const a = by(c.on_top), b = by(c.of); ok = !!(a && b && Math.abs(a.bounds.min[1] - b.bounds.max[1]) < Math.max(0.01, b.bounds.size[1] * 0.08) && gapBetween(a.bounds, b.bounds) < 0.004); why = ok ? '' : !a || !b ? `${c.on_top} or ${c.of} is missing` : `${c.on_top} does not sit on top of ${c.of} (attach it with where: "top")`; }
      else if (c.on_face) {
        const a = by(c.on_face), b = by(c.of), ax = { front: [2, 1], back: [2, -1], left: [0, -1], right: [0, 1] }[c.face] || [2, 1];
        ok = !!(a && b && (ax[1] > 0 ? a.bounds.max[ax[0]] > b.bounds.max[ax[0]] - 0.002 : a.bounds.min[ax[0]] < b.bounds.min[ax[0]] + 0.002) && gapBetween(a.bounds, b.bounds) < 0.004);
        why = ok ? '' : !a || !b ? `${c.on_face} or ${c.of} is missing` : `${c.on_face} is not on the ${c.face} face of ${c.of} (attach it with where: "${c.face}")`;
      }
      else if (c.darker) { const a = by(c.darker), b = by(c.than); ok = !!(a && b && lum(a.spec.swatch) < lum(b.spec.swatch) * 0.85); why = ok ? '' : !a || !b ? `${c.darker} or ${c.than} is missing` : `${c.darker} (${a.spec.swatch}) is not clearly darker than ${c.than} (${b.spec.swatch}); pick a darker swatch such as wood_dark or iron_dark`; }
      else if (c.count) { const n = placed.filter((q) => q.name === c.count || q.name.startsWith(c.count)).length; ok = n >= c.n; why = ok ? '' : `needs ${c.n} parts named ${c.count}..., found ${n} (where: "corners" makes four)`; }
      else if (c.finish) { const a = by(c.finish); ok = !!(a && a.spec.finish === c.is); why = ok ? '' : `${c.finish} should have finish "${c.is}"`; }
      else if (c.wraps) { const a = by(c.wraps); ok = !!(a && a.spec.attach?.where === 'wrap' && a.spec.attach?.to === c.of); why = ok ? '' : `${c.wraps} should wrap ${c.of} (where: "wrap")`; }
      else if (c.size) { const all = touchReport(placed).size, tol = c.tolerance ?? 0.4; ok = c.size.every((v, i) => !v || Math.abs(all[i] - v) <= v * tol); why = ok ? '' : `the whole object is ${all.map(f2).join(' x ')} m but should be about ${c.size.join(' x ')} m`; }
      else continue;
    } catch (e) { why = e.message; }
    res.push({ check: c, ok, why });
  }
  return res;
}

/** The form vocabulary, for a local model's system message. Fixed text: cache friendly. */
export function formGuide() {
  return `--- How to describe a part ---
Reply with ONLY one JSON object, no other text:
{"say": "<one short sentence: what you are doing and why>", "part": {"name": "<lowercase_name>", "shape": "<shape>", "size": [<numbers in metres>], "attach": {"to": "<a part already placed>", "where": "<where>", "at": <0..1, optional>}, "swatch": "<swatch>", "finish": "<optional>", "detail": "<optional>", "shift": [<optional x, y, z nudge in metres>]}}
The first part uses "attach": {"where": "ground"}. Kiln works out every position for you: never compute coordinates.

Shapes:
${Object.entries(SHAPES).map(([k, v]) => `- ${k}: ${v}`).join('\n')}

Where:
${Object.entries(WHERE).map(([k, v]) => `- ${k}: ${v}`).join('\n')}
Front is the side facing the viewer. "at" is a height fraction on the target: 0 its bottom, 1 its top.

Swatches (colours): ${SWATCHES.map((s) => s[0]).join(', ')}
Darker versions: wood_dark, iron_dark, stone_dark, leaf_dark, leather_dark.
Finishes (optional): ${Object.keys(FINISHES).join(', ')}
Details (optional surface pattern): ${Object.keys(DETAILS).join(', ')}

Sizes are in metres. A crate is about 0.4, a chest 0.4 wide, a potion 0.16 tall, a barrel 0.8 tall, a sword 0.9 long.`;
}
