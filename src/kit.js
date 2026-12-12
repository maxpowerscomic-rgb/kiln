/**
 * Kits (spec F2): a set of assets built to one set of rules so they fit together. kits/<id>.kit.json holds the rules; checkKit
 * builds every member in memory (no export, nothing in out/) and reports each broken rule as a defect in the stage 3 shape
 * (src/defects.js). See docs/kits.md.
 *
 *   kiln kit list
 *   kiln kit check <id>        a table per member, exit 1 when any rule is broken
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { normaliseDefect } from './defects.js';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const KITS_DIR = path.join(ROOT, 'kits');
export const stylePresets = () => fs.readdirSync(path.join(ROOT, 'styles')).filter((f) => f.endsWith('.md')).map((f) => f.slice(0, -3));
export const DETAILS = ['game', 'high', 'hyper'];
export const ORIGINS = ['base-centre', 'base-corner'];
const TOL = { size: 0.03, grid: 0.02, origin: 0.01 };

/** Problems with a kit file (empty = valid). */
export function validateKit(kit) {
  const p = [], at = `kit "${kit?.id ?? '?'}"`;
  if (!kit || typeof kit !== 'object') return [`${at}: not an object`];
  const req = ['id', 'title', 'style', 'detail', 'scaleClass', 'grid', 'measurements', 'palette', 'vocabulary', 'origin', 'connectors', 'members'];
  for (const k of req) if (!(k in kit)) p.push(`${at}: missing field ${k}`);
  if (typeof kit.id === 'string' && !/^[a-z0-9_]+$/.test(kit.id)) p.push(`${at}: id must be lower-case words with underscores`);
  if ('style' in kit && !stylePresets().includes(kit.style)) p.push(`${at}: style must be a preset in styles/ (${stylePresets().join(', ')})`);
  if ('detail' in kit && !DETAILS.includes(kit.detail)) p.push(`${at}: detail must be one of ${DETAILS.join(', ')}`);
  if ('grid' in kit && !(Number.isFinite(kit.grid) && kit.grid > 0)) p.push(`${at}: grid must be a positive number of metres`);
  if ('measurements' in kit && !(kit.measurements && Object.values(kit.measurements).every(Number.isFinite))) p.push(`${at}: measurements are named numbers in metres`);
  if ('palette' in kit && !(Array.isArray(kit.palette) && kit.palette.length && kit.palette.every((s) => typeof s === 'string'))) p.push(`${at}: palette is a list of swatch names`);
  if ('vocabulary' in kit && !(kit.vocabulary && Array.isArray(kit.vocabulary.stems) && kit.vocabulary.naming === 'snake_case')) p.push(`${at}: vocabulary is { naming: "snake_case", sides: [...], stems: [...] }`);
  if ('origin' in kit && !ORIGINS.includes(kit.origin)) p.push(`${at}: origin must be one of ${ORIGINS.join(', ')}`);
  const c = kit.connectors;
  if ('connectors' in kit) { try { new RegExp(c.pattern); } catch { p.push(`${at}: connectors.pattern must be a regular expression`); } if (!c?.onGrid) p.push(`${at}: connectors.onGrid names the connectors that sit on grid lines (a prefix such as "snap_")`); }
  if (Array.isArray(kit.members)) {
    const ids = new Set();
    for (const m of kit.members) {
      if (!m?.asset || !m?.role) p.push(`${at}: every member has an asset and a role`);
      else { if (ids.has(m.asset)) p.push(`${at}: member ${m.asset} twice`); ids.add(m.asset); if (kit.roles && !kit.roles[m.role]) p.push(`${at}: role "${m.role}" has no entry in roles`); }
    }
    if (!kit.members.length) p.push(`${at}: a kit has members`);
  } else if ('members' in kit) p.push(`${at}: members is a list`);
  for (const [role, r] of Object.entries(kit.roles || {})) for (const k of ['height', 'thickness', 'width']) if (r[k] !== undefined && !(r[k] in (kit.measurements || {}))) p.push(`${at}: role ${role} names measurement "${r[k]}", which the kit does not have`);
  return p;
}

export function loadKit(id, dir = KITS_DIR) {
  const file = id.endsWith('.json') ? path.resolve(id) : path.join(dir, `${id}.kit.json`);
  if (!fs.existsSync(file)) throw new Error(`no kit "${id}" (kits: ${listKits(dir).join(', ') || 'none'})`);
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}
export const listKits = (dir = KITS_DIR) => (fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.kit.json')).map((f) => f.replace(/\.kit\.json$/, '')).sort() : []);

const r3 = (v) => +(+v).toFixed(3);
const near = (a, b, tol) => Math.abs(a - b) <= tol;
const onLine = (v, step, tol) => near(v, Math.round(v / step) * step, tol);

/** What a built asset looks like to the kit rules. */
export function factsOf(built) {
  const b = built.bounds, size = [b.max.x - b.min.x, b.max.y - b.min.y, b.max.z - b.min.z];
  return {
    min: [b.min.x, b.min.y, b.min.z], max: [b.max.x, b.max.y, b.max.z], size, centre: [(b.min.x + b.max.x) / 2, (b.min.z + b.max.z) / 2],
    triangles: built.parts.reduce((s, p) => s + p.tris, 0), anchors: (built.anchors || []).map((a) => ({ name: a.name, at: a.at, rot: a.rot })),
    parts: built.parts.map((p) => ({ name: p.name, swatch: p.swatch, surf: !!p.surf, paint: (p.paint || []).map((x) => x.swatch), size: (() => { const q = p.geometry.boundingBox; return [q.max.x - q.min.x, q.max.y - q.min.y, q.max.z - q.min.z]; })(), joint: p.joint?.type || null })),
    style: built.meta.style ?? 'low-poly', detail: built.meta.detail ?? 'game', scaleClass: built.meta.scaleClass ?? null,
  };
}

/** The rule checks for one member's facts. Returns defect specs { code, check, evidence, measured, limit }. */
export function checkMember(kit, member, f) {
  const out = [], role = kit.roles?.[member.role] || {}, M = kit.measurements, g = kit.grid, add = (code, check, evidence, measured = null, limit = null) => out.push({ code, check, evidence, measured, limit });
  // style and tiers
  if (f.style !== kit.style) add('material_finish_wrong', 'kit_style', `style is "${f.style}", the kit's is "${kit.style}"`, { style: f.style }, { style: kit.style });
  if (f.detail !== kit.detail) add('material_finish_wrong', 'kit_detail', `detail tier is "${f.detail}", the kit's is "${kit.detail}"`, { detail: f.detail }, { detail: kit.detail });
  if (f.scaleClass !== kit.scaleClass) add('scale_wrong', 'kit_scale_class', `scaleClass is "${f.scaleClass}", the kit's is "${kit.scaleClass}"`, { scaleClass: String(f.scaleClass) }, { scaleClass: kit.scaleClass });
  // origin
  if (kit.origin === 'base-centre') {
    const half = g / 2 + TOL.origin;
    if (!near(f.min[1], 0, TOL.origin)) add('scale_wrong', 'kit_origin', `lowest point is y = ${r3(f.min[1])}, the base-centre rule puts it on y = 0`, { min_y_m: r3(f.min[1]) }, { min_y_m: 0 });
    else if (Math.max(...[f.min[0], f.max[0], f.min[2], f.max[2]].map(Math.abs)) > half) add('scale_wrong', 'kit_origin', `the footprint leaves the ${g} m cell around the origin (x ${r3(f.min[0])}..${r3(f.max[0])}, z ${r3(f.min[2])}..${r3(f.max[2])})`, { reach_m: r3(Math.max(...[f.min[0], f.max[0], f.min[2], f.max[2]].map(Math.abs))) }, { reach_m: g / 2 });
    else if (Math.max(...f.centre.map(Math.abs)) > g / 4 + TOL.origin) add('scale_wrong', 'kit_origin', `the footprint's centre is ${f.centre.map(r3).join(', ')} m from the origin (x, z); base-centre allows ${g / 4} m on each axis`, { centre_m: r3(Math.max(...f.centre.map(Math.abs))) }, { centre_m: g / 4 });
  } else if (![f.min[0], f.min[1], f.min[2]].every((v) => near(v, 0, TOL.origin))) add('scale_wrong', 'kit_origin', `the base-corner rule puts the lowest corner at (0, 0, 0); it is at (${f.min.map(r3).join(', ')})`, { corner: f.min.map(r3).join(',') }, { corner: '0,0,0' });
  // measurements and grid
  for (const [axis, i] of [['x', 0], ['z', 2]]) if ((role.grid || []).includes(axis) && !near(f.size[i], Math.round(f.size[i] / g) * g, TOL.grid)) add('scale_wrong', 'kit_grid', `${axis} size ${r3(f.size[i])} m is not a multiple of the ${g} m grid`, { size_m: r3(f.size[i]) }, { grid_m: g });
  if (role.height && !near(f.size[1], M[role.height], TOL.size)) add('scale_wrong', 'kit_measurement', `${member.role} is ${r3(f.size[1])} m tall; ${role.height} is ${M[role.height]} m`, { height_m: r3(f.size[1]) }, { [role.height + '_m']: M[role.height] });
  if (role.thickness) {
    const t = member.role === 'corner' ? 2 * Math.max(-f.min[0], -f.min[2]) : f.size[2];
    if (!near(t, M[role.thickness], TOL.size)) add('scale_wrong', 'kit_measurement', `${member.role} is ${r3(t)} m through; ${role.thickness} is ${M[role.thickness]} m`, { thickness_m: r3(t) }, { [role.thickness + '_m']: M[role.thickness] });
  }
  if (role.doorWidth) {
    const d = f.parts.find((p) => p.name === 'door');
    if (!d) add('missing_named_part', 'kit_door', 'a door member needs a part named "door"');
    else {
      if (!near(d.size[0], M[role.doorWidth], 0.02) || !near(d.size[1], M[role.doorHeight], 0.02)) add('scale_wrong', 'kit_measurement', `the door is ${r3(d.size[0])} x ${r3(d.size[1])} m; the kit says ${M[role.doorWidth]} x ${M[role.doorHeight]} m`, { width_m: r3(d.size[0]), height_m: r3(d.size[1]) }, { width_m: M[role.doorWidth], height_m: M[role.doorHeight] });
      if (d.joint !== 'hinge') add('joint_missing', 'kit_door', 'the door part has no hinge joint');
    }
  }
  // vocabulary and palette
  const V = kit.vocabulary, stems = new Set(V.stems), sides = new Set((V.sides || []).map((s) => s.replace(/^_/, '')));
  for (const p of f.parts) {
    if (!/^[a-z0-9]+(_[a-z0-9]+)*$/.test(p.name)) add('missing_named_part', 'kit_vocabulary', `part "${p.name}" is not snake_case`);
    else {
      const bad = p.name.split('_').filter((t) => !/^\d+$/.test(t) && !stems.has(t) && !sides.has(t));
      if (bad.length) add('missing_named_part', 'kit_vocabulary', `part "${p.name}" uses "${bad.join('", "')}", which is not in the kit's vocabulary`);
      if (/(left|right)$/.test(p.name) && !(V.sides || []).some((s) => p.name.endsWith(s))) add('missing_named_part', 'kit_vocabulary', `part "${p.name}": sides are written ${(V.sides || []).join(' / ')}`);
    }
    if (!p.surf) for (const s of [p.swatch, ...p.paint]) if (!kit.palette.includes(s)) add('material_finish_wrong', 'kit_palette', `part "${p.name}" uses swatch "${s}", which is not in the kit's palette`, { swatch: s }, null);
  }
  // connectors
  const C = kit.connectors, pat = new RegExp(C.pattern), want = role.connectors || [], have = new Set(f.anchors.map((a) => a.name));
  for (const n of want) if (!have.has(n)) add('anchor_missing', 'kit_connector', `${member.role} needs a connector "${n}" (it has: ${[...have].join(', ') || 'none'})`);
  for (const a of f.anchors) {
    if (!pat.test(a.name)) add('anchor_missing', 'kit_connector_name', `anchor "${a.name}" does not follow the connector naming rule ${C.pattern}`);
    if (a.name.startsWith(C.onGrid)) {
      const ys = [0, ...Object.values(M)];
      if (![a.at[0], a.at[2]].every((v) => onLine(v, g / 2, TOL.grid))) add('anchor_missing', 'kit_connector_grid', `connector ${a.name} is at x ${r3(a.at[0])}, z ${r3(a.at[2])}: not on a ${g / 2} m grid line`, { x_m: r3(a.at[0]), z_m: r3(a.at[2]) }, { step_m: g / 2 });
      else if (!ys.some((v) => near(a.at[1], v, TOL.grid))) add('anchor_missing', 'kit_connector_grid', `connector ${a.name} is at height ${r3(a.at[1])}, which is neither 0 nor one of the kit's measurements`, { y_m: r3(a.at[1]) }, null);
    }
  }
  // budget
  if (kit.maxTriangles && f.triangles > kit.maxTriangles) add('budget_exceeded', 'kit_budget', `${f.triangles} triangles is over the kit's ${kit.maxTriangles} per member`, { triangles: f.triangles }, { triangles: kit.maxTriangles });
  return out;
}

/** Rules between members: connectors that must meet, and budgets within one role. */
export function checkJoints(kit, facts) {
  const out = [], jointed = kit.members.filter((m) => kit.roles?.[m.role]?.joint);
  for (let i = 0; i < jointed.length; i++) for (let j = i + 1; j < jointed.length; j++) {
    const a = jointed[i], b = jointed[j], fa = facts.get(a.asset), fb = facts.get(b.asset);
    if (!fa || !fb) continue;
    const ta = a.role === 'corner' ? 2 * Math.max(-fa.min[0], -fa.min[2]) : fa.size[2], tb = b.role === 'corner' ? 2 * Math.max(-fb.min[0], -fb.min[2]) : fb.size[2];
    if (!near(fa.size[1], fb.size[1], TOL.size)) out.push({ asset: b.asset, code: 'scale_wrong', check: 'kit_joint', evidence: `${a.asset} is ${r3(fa.size[1])} m tall and ${b.asset} ${r3(fb.size[1])} m: their connectors cannot meet flush`, measured: { a_m: r3(fa.size[1]), b_m: r3(fb.size[1]) }, limit: { tolerance_m: TOL.size } });
    if (!near(ta, tb, TOL.size)) out.push({ asset: b.asset, code: 'scale_wrong', check: 'kit_joint', evidence: `${a.asset} is ${r3(ta)} m through and ${b.asset} ${r3(tb)} m: the joint would show a step`, measured: { a_m: r3(ta), b_m: r3(tb) }, limit: { tolerance_m: TOL.size } });
    const ya = fa.anchors.filter((x) => x.name.startsWith(kit.connectors.onGrid)).map((x) => r3(x.at[1])), yb = fb.anchors.filter((x) => x.name.startsWith(kit.connectors.onGrid)).map((x) => r3(x.at[1]));
    if (ya.length && yb.length && !ya.some((y) => yb.includes(y))) out.push({ asset: b.asset, code: 'anchor_missing', check: 'kit_joint', evidence: `${a.asset} connects at height ${[...new Set(ya)].join('/')} and ${b.asset} at ${[...new Set(yb)].join('/')}: no connector pair is at the same height`, measured: { a_m: ya[0], b_m: yb[0] }, limit: null });
  }
  for (const role of new Set(kit.members.map((m) => m.role))) {
    const same = kit.members.filter((m) => m.role === role).map((m) => [m.asset, facts.get(m.asset)?.triangles]).filter(([, t]) => t);
    if (same.length > 1) { const hi = same.reduce((a, b) => (b[1] > a[1] ? b : a)), lo = same.reduce((a, b) => (b[1] < a[1] ? b : a)); if (hi[1] > 4 * lo[1]) out.push({ asset: hi[0], code: 'budget_exceeded', check: 'kit_budget', evidence: `${hi[0]} has ${hi[1]} triangles and ${lo[0]} ${lo[1]} for the same role (${role}): more than 4 times apart`, measured: { triangles: hi[1] }, limit: { triangles: lo[1] * 4 } }); }
  }
  return out;
}

/**
 * Build every member (in memory, default options, no export) and apply the rules. options: { assetsDir, build } where
 * build(file) -> built (tests inject one). Returns { kit, members: [{ asset, role, facts, defects }], defects, ok }.
 */
export async function checkKit(kit, { assetsDir = path.join(ROOT, 'assets'), build = null } = {}) {
  const problems = validateKit(kit);
  if (problems.length) throw new Error(problems.join('; '));
  const builder = build || (async (file) => (await import('./build.js')).buildAsset(file, { timeline: false, breakable: false }));
  const facts = new Map(), members = [];
  for (const m of kit.members) {
    const rec = { asset: m.asset, role: m.role, facts: null, defects: [] }, file = path.join(assetsDir, m.asset + '.kiln.js');
    const push = (spec) => { const d = normaliseDefect({ part: null, source: 'check', scope: { member: m.asset, role: m.role }, ...spec }); if (d) rec.defects.push(d); };
    members.push(rec);
    if (!fs.existsSync(file)) { push({ code: 'export_invalid', check: 'kit_build', evidence: `member ${m.asset}: no file ${path.relative(ROOT, file)}` }); continue; }
    let built;
    try { built = await builder(file); } catch (e) { push({ code: 'export_invalid', check: 'kit_build', evidence: `member ${m.asset} does not build: ${String(e.message).slice(0, 160)}` }); continue; }
    const { check } = await import('./check.js'), report = check(built);
    for (const e of report.errors) push({ code: 'export_invalid', check: 'kit_build', evidence: `${m.asset}: ${e}`.slice(0, 200) });
    rec.facts = factsOf(built); facts.set(m.asset, rec.facts);
    for (const spec of checkMember(kit, m, rec.facts)) push(spec);
  }
  for (const spec of checkJoints(kit, facts)) { const rec = members.find((r) => r.asset === spec.asset), role = rec.role; const d = normaliseDefect({ part: null, source: 'check', scope: { member: spec.asset, role }, code: spec.code, check: spec.check, evidence: spec.evidence, measured: spec.measured, limit: spec.limit }); if (d) rec.defects.push(d); }
  const defects = members.flatMap((m) => m.defects);
  return { kit: kit.id, members, defects, ok: defects.length === 0 };
}

/** The table `kiln kit check` prints. */
export function kitTable(res) {
  const pad = (v, n) => String(v).padEnd(n), lines = [`kit ${res.kit}: ${res.members.length} members`, pad('member', 16) + pad('role', 9) + pad('tris', 7) + pad('size (m)', 22) + 'rules'];
  for (const m of res.members) lines.push(pad(m.asset, 16) + pad(m.role, 9) + pad(m.facts?.triangles ?? '-', 7) + pad(m.facts ? m.facts.size.map(r3).join(' x ') : '-', 22) + (m.defects.length ? `${m.defects.length} broken` : 'ok'));
  for (const m of res.members) for (const d of m.defects) lines.push(`  ${m.asset}: ${d.code} [${d.check}] ${d.evidence}`);
  lines.push(res.ok ? 'every rule holds' : `${res.defects.length} rule${res.defects.length === 1 ? '' : 's'} broken`);
  return lines.join('\n');
}

export async function main(args, flags = {}) {
  const [sub, id] = args;
  if (sub === 'list' || !sub) { for (const k of listKits()) { const kit = loadKit(k); console.log(`${k.padEnd(14)} ${kit.title}  (${kit.members.length} members, ${kit.grid} m grid, style ${kit.style})`); } return; }
  if (sub === 'check') {
    if (!id) throw new Error('usage: kiln kit check <id>');
    const res = await checkKit(loadKit(id));
    console.log(flags.json ? JSON.stringify(res, (k, v) => (k === 'facts' ? undefined : v), 2) : kitTable(res));
    if (!res.ok) process.exitCode = 1;
    return;
  }
  throw new Error('usage: kiln kit list | kiln kit check <id>');
}
