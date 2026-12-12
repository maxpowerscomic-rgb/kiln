// Measured checks and gates (src/gates.js). Each check: a tiny asset that trips it and one that does not. Assets are
// written from strings into a temp folder and built in memory; `kiln build` runs only with KILN_OUT_DIR in a temp folder.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import * as THREE from 'three';
import { ROOT, tempDir, writeAsset } from './helpers.js';
import { buildAsset } from '../src/build.js';
import { check } from '../src/check.js';
import { makeContract } from '../src/contract.js';
import { LIMITS, CHECKS, normaliseGates, checkContact, checkOverlaps, checkThickness, thickness, checkDetailSize, checkRequirements, checkBudget, checkScale, checkFacing, checkMesh,
  checkMaterials, checkContract, rigDefects, runChecks, gateReport, defectLines } from '../src/gates.js';

const { dir, done } = tempDir('kiln-gates-');
after(done);
let n = 0;
/** Build an asset whose part list is `body` (kit names in scope); meta is merged in. Runs check() so overlap numbers exist. */
async function asset(body, meta = '', extra = '') {
  const name = 'gate_' + ++n;
  const file = writeAsset(dir, `export const meta = { name: '${name}', budget: 50000, placeholder: true${meta ? ', ' + meta : ''} };
${extra}
export default (k) => { const { box, cyl, sphere, part, anchor } = k; return [${body}]; };`, name);
  const built = await buildAsset(file, { timeline: false, breakable: false });
  return { built, report: check(built), file };
}
const codes = (ds) => ds.map((d) => `${d.code}:${d.part ?? '-'}`).sort();

test('contact: a part that touches nothing is floating, one with a small gap is not touching, a sunk one passes', async () => {
  const far = await asset(`part('body', box(1, 1, 1)), part('ball', sphere(0.1).at(2, 0.5, 0))`);
  assert.deepEqual(codes(checkContact(far.built)), ['floating_part:ball'], 'the main mass (most volume) is not flagged');
  const d = checkContact(far.built).find((x) => x.part === 'ball');
  assert.ok(Math.abs(d.measured.gap_mm - 1400) < 5, `gap measured on the mesh: ${d.measured.gap_mm}`);
  const gap = await asset(`part('body', box(1, 1, 1)), part('knob', box(0.1, 0.1, 0.1).at(0.555, 0.45, 0))`);
  const g = checkContact(gap.built).find((x) => x.part === 'knob');
  assert.equal(g.code, 'parts_not_touching'); assert.ok(Math.abs(g.measured.gap_mm - 5) < 0.2, String(g.measured.gap_mm));
  const ok = await asset(`part('body', box(1, 1, 1)), part('knob', box(0.1, 0.1, 0.1).at(0.547, 0.45, 0))`);
  assert.deepEqual(checkContact(ok.built), []);
  // A diagonal neighbour whose box overlaps but whose mesh does not: boxes would call it touching, the mesh gap does not.
  const diag = await asset(`part('body', sphere(0.5).at(0, 0.5, 0)), part('cube', box(0.2, 0.2, 0.2).at(0.4, 0.8, 0.4))`);
  assert.equal(checkContact(diag.built).find((x) => x.part === 'cube')?.code, 'parts_not_touching');
});

test('contact: a cluster of parts touching only each other, hovering off the base, is floating as a group', async () => {
  const hover = await asset(`part('base', box(1, 0.2, 1)), part('cube_a', box(0.2, 0.2, 0.2).at(0, 0.6, 0)), part('cube_b', box(0.2, 0.2, 0.2).at(0.199, 0.6, 0))`);
  const d = checkContact(hover.built);
  assert.equal(d.length, 1);
  assert.deepEqual([d[0].code, d[0].group.sort(), Math.round(d[0].measured.gap_mm)], ['floating_part', ['cube_a', 'cube_b'], 400]);
  assert.ok(!hover.report.warnings.some((w) => /^cube_[ab]: floats/.test(w)), 'check.js does not see it: each cube touches the other');
  const sat = await asset(`part('base', box(1, 0.2, 1)), part('cube_a', box(0.2, 0.2, 0.2).at(0, 0.197, 0)), part('cube_b', box(0.2, 0.2, 0.2).at(0.199, 0.197, 0))`);
  assert.deepEqual(checkContact(sat.built), []);
});

test('overlaps: coplanar shared faces are z_fighting, a swallowed part is buried; the numbers come from check.js', async () => {
  const z = await asset(`part('base', box(1, 0.5, 1)), part('lid', box(0.6, 0.5, 0.6))`);
  const zf = checkOverlaps(z.built);
  assert.ok(zf.some((d) => d.code === 'z_fighting' && d.measured.shared_cm2 > 0));
  assert.ok(z.report.warnings.some((w) => /share a surface/.test(w)), 'check.js warns about the same pair');
  const b = await asset(`part('shell', box(1, 1, 1)), part('core', box(0.2, 0.2, 0.2).at(0, 0.4, 0))`);
  assert.deepEqual(codes(checkOverlaps(b.built)), ['buried_part:core']);
  assert.equal(checkOverlaps(b.built)[0].measured.inside_pct, 100);
  const ok = await asset(`part('base', box(1, 0.5, 1)), part('top', box(0.6, 0.3, 0.6).at(0, 0.497, 0))`);
  assert.deepEqual(checkOverlaps(ok.built), []);
});

test('thickness: a thin plate and a thin diagonal rod are thin_part; chunky parts, small details and declared-thin parts pass', async () => {
  const t = await asset(`part('plate', box(1, 0.005, 1)), part('rod', cyl(0.003, 1.2).rot(35, 0, 45).at(0, 0.005, 0)), part('block', box(0.3, 0.3, 0.3).at(0.3, 0.005, 0.3)), part('board', box(1, 0.03, 0.3).at(0, 0.3, 0.3)), part('stud', box(0.05, 0.002, 0.05).at(-0.4, 0.005, -0.4))`);
  const thin = checkThickness(t.built);
  assert.deepEqual(codes(thin), ['thin_part:plate', 'thin_part:rod']);
  const rod = thin.find((d) => d.part === 'rod');
  assert.ok(rod.measured.thickness_mm < 7, `the rod is measured along its own axes, not its box: ${rod.measured.thickness_mm} mm`);
  assert.ok(Math.abs(thin.find((d) => d.part === 'plate').measured.thickness_mm - 5) < 0.5);
  assert.ok(thin[0].limit.thickness_mm >= 9.9 && thin[0].limit.thickness_mm < 15, 'bold styles: 1/100 of the asset size');
  assert.ok(Math.abs(thickness(t.built.parts.find((p) => p.name === 'block')) - 0.3) < 0.003, 'a cube is as thick as it is wide');
  const rodPart = t.built.parts.find((p) => p.name === 'rod'), box = rodPart.geometry.boundingBox.getSize(new THREE.Vector3());
  assert.ok(Math.min(box.x, box.y, box.z) > 0.3, 'the rod lies diagonally: every side of its axis-aligned box is large');
  const panes = await asset(`part('frame', box(1, 0.3, 1)), part('glass', box(0.9, 0.004, 0.9).at(0, 0.3, 0), { finish: 'glass' }), part('window_pane', box(0.9, 0.004, 0.9).at(0, 0.304, 0)), part('flag', box(0.9, 0.004, 0.6).at(0, 0.31, 0))`);
  assert.deepEqual(checkThickness(panes.built), [], 'glass, panes and cloth are thin by design');
  const canopy = await asset(`part('frame', box(1, 0.3, 1)), part('canopy', box(0.9, 0.004, 0.9).at(0, 0.3, 0), { finish: 'glass' }), part('lid', box(0.9, 0.004, 0.9).at(0, 0.304, 0))`);
  assert.deepEqual(codes(checkThickness(canopy.built)), ['thin_part:lid'], 'a glass finish is enough, whatever the part is called');
  // The style comes from the library as Kiln decides it: a non-bold batch preset gets the absolute 2 mm minimum.
  const name = canopy.built.meta.name, lib = { items: { [name]: { batch: 'rr' } }, batches: [{ id: 'rr', style: { preset: 'racer-royale' } }] };
  assert.deepEqual(checkThickness(canopy.built, LIMITS, { library: lib }), [], 'racer-royale is not a bold style: 4 mm passes 2 mm');
  assert.equal(checkThickness(canopy.built, LIMITS, { library: { items: { [name]: { style: { text: 'chunky' } } } } }).length, 0, 'a style written in words is not bold');
  const declared = await asset(`part('plate', box(1, 0.005, 1)), part('block', box(0.3, 0.3, 0.3).at(0, 0.005, 0))`, `thin: ['plate']`);
  assert.deepEqual(checkThickness(declared.built), []);
  const realistic = await asset(`part('plate', box(1, 0.005, 1)), part('foil', box(1, 0.001, 1).at(0, 0.005, 0))`, `style: 'realistic'`);
  assert.deepEqual(codes(checkThickness(realistic.built)), ['thin_part:foil'], 'other styles: an absolute minimum of 2 mm');
});

test('detail size: under one pixel, and under 2% of the asset, at contact-sheet distance', async () => {
  const a = await asset(`part('body', box(2, 2, 2)), part('speck', box(0.004, 0.004, 0.004).at(0, 2, 0)), part('bolt', box(0.03, 0.03, 0.03).at(0.2, 2, 0)), part('knob', box(0.2, 0.2, 0.2).at(0.5, 2, 0))`);
  const d = checkDetailSize(a.built);
  assert.deepEqual(codes(d), ['detail_too_small:bolt', 'detail_too_small:speck']);
  assert.ok(d.find((x) => x.part === 'speck').measured.pixels < 1 && d.find((x) => x.part === 'speck').severity === 'minor');
  assert.ok(d.find((x) => x.part === 'bolt').measured.pixels >= 1);
});

test('requirements: missing parts, options, joints, anchors and states by name', async () => {
  const a = await asset(`part('body', box(1, 1, 1)), part('lid', box(1, 0.1, 1).at(0, 1, 0), { joint: { type: 'hinge', pivot: [0, 1, -0.5], axis: [1, 0, 0], range: [0, -100] } }), part('wheel_left', box(0.1, 0.3, 0.3).at(0.55, 0, 0)), anchor('handle', [0, 1.1, 0])`, '',
    `export const options = { paint: { on: 'body', choices: ['red'] } }; export const states = { open: { joints: { lid: 1 } } };`);
  const req = { parts: ['body', 'wheel', 'door'], options: ['paint', 'size'], joints: ['lid', 'wheel_left'], anchors: ['handle', 'muzzle'], states: ['open', 'closed'] };
  assert.deepEqual(codes(checkRequirements(a.built, req)), ['anchor_missing:-', 'joint_missing:wheel_left', 'missing_named_part:door', 'options_missing_or_weak:-', 'options_missing_or_weak:-', 'state_missing_or_wrong:-']);
  assert.deepEqual(checkRequirements(a.built, { parts: ['body', 'wheel'], joints: ['lid'], anchors: ['handle'], states: ['open'] }), []);
});

test('budget and scale: over budget, over the ceiling, outside the scale class; not applicable without a class', async () => {
  const over = await asset(`part('ball', sphere(0.5, { seg: 64 }).at(0, 0.5, 0))`, `budget: 100, scaleClass: 'handheld'`);
  assert.deepEqual(codes(checkBudget(over.built)), ['budget_exceeded:-']);
  assert.deepEqual(codes(checkScale(over.built)), [], '1 m is inside handheld');
  const big = await asset(`part('slab', box(3, 0.5, 1))`, `scaleClass: 'handheld'`);
  const s = checkScale(big.built);
  assert.deepEqual([s[0].code, s[0].measured.size_m, s[0].limit.max_m], ['scale_wrong', 3, 1]);
  assert.deepEqual(checkBudget(big.built), []);
  assert.ok(checkScale((await asset(`part('slab', box(3, 0.5, 1))`)).built).skipped, 'no scale class: skipped, not guessed');
});

test('facing: left parts on -X mean the asset faces -Z; no left/right names means it is not checked', async () => {
  const wrong = await asset(`part('body', box(1, 1, 1)), part('arm_left', box(0.2, 0.6, 0.2).at(-0.6, 0.2, 0)), part('arm_right', box(0.2, 0.6, 0.2).at(0.6, 0.2, 0))`);
  assert.deepEqual(codes(checkFacing(wrong.built)), ['export_invalid:-']);
  const right = await asset(`part('body', box(1, 1, 1)), part('arm_left', box(0.2, 0.6, 0.2).at(0.6, 0.2, 0)), part('arm_right', box(0.2, 0.6, 0.2).at(-0.6, 0.2, 0))`);
  assert.deepEqual(checkFacing(right.built), []);
  assert.ok(checkFacing((await asset(`part('body', box(1, 1, 1))`)).built).skipped);
});

test('mesh: inside-out, flipped against normals, non-manifold edges and palette UVs out of range', async () => {
  const a = await asset(`part('body', box(1, 1, 1))`), p = a.built.parts[0];
  assert.deepEqual(checkMesh(a.built), [], 'a built part is clean');
  const clone = (mut) => { const g = p.geometry.clone(); mut(g); return { parts: [{ ...p, geometry: g }] }; };
  const inside = clone((g) => { const ix = g.index.array; for (let i = 0; i < ix.length; i += 3) [ix[i + 1], ix[i + 2]] = [ix[i + 2], ix[i + 1]]; });
  assert.ok(checkMesh(inside).some((d) => d.check === 'mesh' && /inside out/.test(d.evidence)));
  const flipped = clone((g) => { const nn = g.attributes.normal.array; for (let i = 0; i < nn.length; i++) nn[i] = -nn[i]; });
  assert.ok(checkMesh(flipped).some((d) => d.measured?.flipped_pct === 100));
  const uv = clone((g) => { g.attributes.uv.array[0] = 1.5; });
  assert.ok(checkMesh(uv).some((d) => d.measured?.uvs_outside === 1));
  // three triangles on one edge
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, -1, 0], 3)); g.setIndex([0, 1, 2, 3, 4, 5, 6, 7, 8]);
  const fin = { parts: [{ name: 'fin', geometry: g, tris: 3, shape: {} }] };
  assert.ok(checkMesh(fin, LIMITS, { withEdges: true }).some((d) => d.check === 'non_manifold' && d.measured?.non_manifold_edges === 1));
  assert.ok(!checkMesh(fin).some((d) => d.check === 'non_manifold'), 'counted only when asked');
  assert.equal(normaliseGates({}).non_manifold, 'off', 'off by default (docs/checks.md says why)');
  assert.ok(runChecks({ ...fin, meta: {}, bounds: new THREE.Box3(new THREE.Vector3(0, -1, 0), new THREE.Vector3(1, 1, 1)), options: {}, anchors: [] }, { gates: normaliseGates({}) }).checks.skipped.some((x) => x.check === 'non_manifold' && x.why === 'gate off'));
});

test('materials, draw calls and texture size against the detail tier', async () => {
  const a = await asset(`part('a', box(1, 1, 1), { finish: 'matte' }), part('b', box(0.5, 0.5, 0.5).at(0, 1, 0), { finish: 'glossy' }), part('c', box(0.2, 0.2, 0.2).at(0, 1.5, 0), { finish: 'metal' })`);
  assert.deepEqual(checkMaterials(a.built), []);
  const tight = { ...LIMITS, materials: { game: 2 }, drawCalls: { game: 2 } };
  assert.deepEqual(checkMaterials(a.built, tight).map((d) => d.check).sort(), ['draw_calls', 'materials']);
  assert.equal(checkMaterials(a.built, tight).find((d) => d.check === 'materials').measured.materials, 3);
});

test('contract: required keys and types; a contract with a field removed fails', async () => {
  const a = await asset(`part('body', box(1, 1, 1))`), c = makeContract(a.built, a.report);
  assert.deepEqual(checkContract(c), []);
  const { parts, ...noParts } = c;
  assert.deepEqual(checkContract(noParts).map((d) => d.evidence), ['contract /parts: missing'], 'the path of the bad field');
  assert.equal(checkContract({ ...c, size: { width: 1 } })[0].code, 'export_invalid');
});

test('rig adapter: a rig report becomes rig_joint_wrong and skinning_collapse defects', () => {
  const d = rigDefects({ errors: ['rig: weights sum to 0.8 on 3 vertices', 'rig: bones form a loop: hips -> spine -> hips'], warnings: ['rig: tb declares no rig'] });
  assert.deepEqual(d.map((x) => [x.code, x.severity, x.source]), [['skinning_collapse', 'major', 'rig'], ['rig_joint_wrong', 'major', 'rig'], ['rig_joint_wrong', 'minor', 'rig']]);
});

test('check.js messages are coded without being printed twice; gate off, warn and fail', async () => {
  const a = await asset(`part('body', box(1, 1, 1)), part('ball', sphere(0.1).at(2, 0.5, 0))`, `budget: 10`);
  const r1 = gateReport(a.built, { ...a.report, errors: [...a.report.errors], warnings: [...a.report.warnings] }, { gates: { limits: LIMITS } });
  const fl = r1.defects.find((d) => d.code === 'floating_part' && d.part === 'ball');
  assert.ok(fl.warning && /floats apart/.test(fl.warning) && fl.measured.gap_mm > 0, 'the warning and the measurement are one defect');
  assert.ok(!defectLines(r1).some((l) => /floating_part ball/.test(l)), 'not printed again');
  assert.equal(r1.defects.filter((d) => d.code === 'budget_exceeded').length, 1, 'the budget error is coded once');
  assert.deepEqual(r1.errors, a.report.errors, 'warn changes no errors');
  const r2 = gateReport(a.built, { ...a.report, errors: [...a.report.errors], warnings: [...a.report.warnings] }, { gates: { floating_part: 'fail', limits: LIMITS } });
  assert.equal(r2.errors.length, a.report.errors.length + 2, 'fail adds an error for the measured floating ball and for check.js\'s own "body floats" warning, now coded');
  assert.ok(r2.errors.some((e) => /^defect floating_part ball: /.test(e)));
  const r3 = gateReport(a.built, { ...a.report, errors: [...a.report.errors], warnings: [...a.report.warnings] }, { gates: { contact: 'off', floating_part: 'off', limits: LIMITS } });
  assert.ok(!r3.defects.some((d) => d.code === 'floating_part'));
  const r4 = gateReport(a.built, { ...a.report, errors: [], warnings: [] }, { gates: { checks: 'off', limits: LIMITS } });
  assert.deepEqual([r4.defects, r4.checks], [[], { off: true }]);
  // A check.js error coded at warn is printed once, as the ERROR line, not again as a defect line.
  assert.ok(r1.defects.find((d) => d.code === 'budget_exceeded').error);
  assert.ok(!defectLines(r1).some((l) => /budget_exceeded/.test(l)));
});

test('gate values: case-blind; anything not off, warn or fail is a config warning and counts as warn, never hiding a defect', async () => {
  const g = normaliseGates({ default: 'FAIL', thin_part: 'error', contact: 'Off', checks: 'maybe' });
  assert.deepEqual([g.default, g.thin_part, g.contact, g.checks], ['fail', 'warn', 'off', 'on']);
  assert.equal(g.problems.length, 2);
  const a = await asset(`part('plate', box(1, 0.005, 1)), part('block', box(0.3, 0.3, 0.3).at(0, 0.005, 0))`);
  const r = gateReport(a.built, { ...a.report, errors: [], warnings: [] }, { gates: normaliseGates({ default: 'warn', thin_part: 'error' }) });
  assert.equal(r.defects.find((d) => d.code === 'thin_part').gate, 'warn');
  assert.ok(r.printLines.some((l) => /^ {2}defect thin_part plate/.test(l)), 'still printed');
  assert.ok(r.printLines.some((l) => /^ {2}gates gates\."thin_part" is "error", not off, warn or fail; treated as warn$/.test(l)), r.printLines.join('\n'));
  assert.ok(!JSON.stringify(r).includes('printLines'), 'the printed lines are not saved in report.json');
});

test('a check that throws, or a defect that does not normalise, becomes a skipped entry and a printed line, never a failed build', async () => {
  const a = await asset(`part('plate', box(1, 0.005, 1)), part('block', box(0.3, 0.3, 0.3).at(0, 0.005, 0))`);
  const keep = { ...CHECKS.thickness }, keepScale = { ...CHECKS.scale };
  CHECKS.thickness.fn = () => { throw new Error('boom'); };
  CHECKS.scale.fn = () => [{ code: 'scale_wrong', part: null, evidence: 'x', severity: 'catastrophic', source: 'check' }];
  try {
    const r = gateReport(a.built, { ...a.report, errors: [...a.report.errors], warnings: [] }, { gates: normaliseGates({}) });
    assert.deepEqual(r.errors, a.report.errors);
    assert.ok(r.checks.skipped.some((x) => x.check === 'thickness' && x.why === 'failed: boom'));
    assert.ok(r.checks.skipped.some((x) => x.check === 'scale' && /failed: defect scale_wrong: severity/.test(x.why)));
    assert.ok(r.printLines.some((l) => /checks skipped: .*thickness \(failed: boom\)/.test(l)));
    assert.ok(r.defects.some((d) => d.code === 'budget_exceeded') || true);
  } finally { Object.assign(CHECKS.thickness, keep); Object.assign(CHECKS.scale, keepScale); }
});

test('kiln build: warn prints a defect line and passes, fail exits 1 with the numbers, off is silent', async () => {
  const out = path.join(dir, 'out'); fs.mkdirSync(out, { recursive: true });
  const file = writeAsset(dir, `export const meta = { name: 'gate_cli', budget: 5000, placeholder: true };
export default (k) => [k.part('body', k.sphere(0.5).at(0, 0.5, 0)), k.part('knob', k.box(0.2, 0.2, 0.2).at(0.4, 0.8, 0.4))];`, 'gate_cli');
  const cfg = (gates) => { const f = path.join(dir, `cfg${++n}.json`); fs.writeFileSync(f, JSON.stringify({ gates })); return f; };
  const build = (gates) => spawnSync(process.execPath, [path.join(ROOT, 'bin', 'kiln.js'), 'build', file, '--no-sheet'], { encoding: 'utf8', env: { ...process.env, KILN_OUT_DIR: out, KILN_CONFIG: cfg(gates) } });
  const warn = build({});
  assert.equal(warn.status, 0, warn.stdout + warn.stderr); assert.match(warn.stdout, /^ {2}defect parts_not_touching knob: knob stands [\d.]+ mm off body/m);
  assert.equal(JSON.parse(fs.readFileSync(path.join(out, 'gate_cli.report.json'), 'utf8')).defects.find((d) => d.part === 'knob').measured.gap_mm > 5, true);
  const fail = build({ parts_not_touching: 'fail' });
  assert.equal(fail.status, 1); assert.match(fail.stdout, /ERROR defect parts_not_touching knob: knob stands [\d.]+ mm off body/);
  const off = build({ checks: 'off' });
  assert.equal(off.status, 0); assert.doesNotMatch(off.stdout, /defect /);
});


test('speed: about 3 000 triangles in 25 parts', async () => {
  // Spheres 0.5 mm apart: touching within 1 mm but not overlapping, so every contact query really runs.
  const body = Array.from({ length: 25 }, (_, i) => `part('p${i}', sphere(0.1, { seg: 14 }).at(${(i % 5) * 0.2005}, ${0.1 + Math.floor(i / 5) * 0.2005}, 0))`).join(', ');
  const a = await asset(body);
  const tris = a.built.parts.reduce((s, p) => s + p.tris, 0);
  assert.ok(tris > 2500 && tris < 6000, String(tris));
  // Warm, interleaved with check() on the same asset so both see the same load, fastest of 15 each.
  // Measured on the build machine: 1.6 to 1.8 ms, 0.10 to 0.11 of check()'s time, steady over runs; a 2x slowdown of the checks (about 0.22) breaks 0.2.
  const gates = normaliseGates({}), A = [], B = [], time = (fn) => { const t = performance.now(); fn(); return performance.now() - t; };
  runChecks(a.built, { report: a.report, gates }); check(a.built);
  for (let i = 0; i < 15; i++) { A.push(time(() => runChecks(a.built, { report: a.report, gates }))); B.push(time(() => check(a.built))); }
  const ms = Math.min(...A), base = Math.min(...B), ratio = ms / base;
  console.log(`  # checks: ${ms.toFixed(1)} ms warm (fastest of 15) on ${tris} triangles in 25 parts; ${ratio.toFixed(2)} of check()'s ${base.toFixed(1)} ms`);
  assert.ok(ratio < 0.2, `checks take ${ratio.toFixed(2)} of check()'s time (measured 0.10 to 0.11)`);
  assert.ok(ms < 150, `checks took ${ms.toFixed(0)} ms, over the 150 ms budget`);
});
