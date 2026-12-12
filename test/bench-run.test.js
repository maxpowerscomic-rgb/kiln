// The benchmark runner (bench/run.js, bench/cli.js): a real two-case hand-tier run, a missing hand asset reported as skipped,
// the paid-tier guard (a spy runner is never called without both keys), and both paid tiers end to end on recorded fixtures.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadCases, validateCase, ROOT } from '../bench/cases.js';
import { runTier, runHandCase } from '../bench/run.js';
import { main, estimate } from '../bench/cli.js';
import { fixtureRunner } from '../bench/runner-fixture.js';
import { readResults, validateRow, resultsFile, FIELDS, blankRow, kilnCommit } from '../bench/results.js';
import { spawnSync } from 'node:child_process';
import { closeRenderer } from './golden-lib.js';

after(closeRenderer);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kiln-bench-test-'));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));
const all = loadCases(), byId = (...ids) => all.filter((c) => ids.includes(c.id));
const FIX = path.join(ROOT, 'test', 'fixtures', 'bench', 'runner');
const quiet = () => { const lines = []; return { lines, log: (s) => lines.push(s) }; };
const spy = () => { const calls = []; return { calls, review: async (...a) => { calls.push(['review', ...a]); return { score: 1 }; }, generate: async (...a) => { calls.push(['generate', ...a]); return { scores: [1] }; } }; };


test('bench hand tier: a missing hand asset is "skipped: asset not found", not a crash; a case with no hand asset too', async () => {
  const empty = path.join(tmp, 'no-assets'); fs.mkdirSync(empty);
  const rows = await runTier({ tier: 'hand', cases: byId('rigged_human'), assetsDir: empty });
  assert.equal(rows[0].skipped, 'asset not found'); assert.equal(rows[0].resultClass, 'skipped'); assert.equal(rows[0].buildValid, null); assert.equal(rows[0].triangles, null);
  const noHand = { ...structuredClone(byId('prop_treasure_chest')[0]), hand: null };
  assert.equal((await runHandCase(noHand, { tmp })).skipped, 'no hand asset for this case');
  const broken = path.join(empty, 'broken.kiln.js'); fs.writeFileSync(broken, 'export default () => { throw new Error("boom"); };');
  const r = await runHandCase({ ...noHand, hand: 'broken' }, { tmp, assetsDir: empty });
  assert.deepEqual([r.buildValid, r.resultClass], [false, 'build_failed']); assert.match(r.missing[0], /build:.*boom/);
});

const FIGURE = `
export const meta = { name: 'bench_figure', budget: 5000, placeholder: true, rig: {
  bones: { hips: { at: [0, 0.4, 0] }, upper_leg_l: { at: [0.1, 0.4, 0], parts: ['leg_left'], mirror: true } }, default: 'hips',
  clips: { idle: { duration: 1, tracks: { hips: [[0, { y: 0 }], [0.5, { y: 5 }], [1, { y: 0 }]] } } } } };
export default ({ box, part, anchor }) => [
  part('torso', box(0.4, 0.4, 0.2).at(0, 0.4, 0)),
  part('head', box(0.3, 0.3, 0.3).at(0, 0.8, 0), { joint: { type: 'hinge', pivot: [0, 0.8, 0], axis: [0, 0, 1], range: [-10, 10] } }),
  part('leg_left', box(0.12, 0.4, 0.12).at(0.1, 0, 0)), part('leg_right', box(0.12, 0.4, 0.12).at(-0.1, 0, 0)),
  anchor('crown', [0, 1.2, 0]),
];`;


test('bench required items come from the request, hand expectations from the hand asset: a generated asset is held to the first only', async () => {
  const dir = path.join(tmp, 'req-assets'); fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, 'made.kiln.js'), `export const meta = { name: 'made', budget: 5000, placeholder: true };\nexport default ({ box, part }) => [part('shell', box(1, 1, 1)), part('crossguard', box(0.2, 0.1, 0.3).at(0, 1, 0))];`);
  const c = { ...structuredClone(byId('weapon_short_sword')[0]), hand: 'made', required: { parts: ['crossguard'], options: [], joints: [], anchors: [], states: [], minOptions: 1, minJoints: 0, minAnchors: 0, minStates: 0 }, handExpect: { parts: ['blade_front'], options: [], joints: [], anchors: ['grip'], states: [] } };
  assert.deepEqual((await runHandCase(c, { tmp, assetsDir: dir })).missing.sort(), ['anchor:grip', 'count:options<1', 'part:blade_front'], 'the hand tier checks required and handExpect');
  assert.deepEqual((await runHandCase(c, { tmp, assetsDir: dir, scope: 'request' })).missing, ['count:options<1'], 'a generated asset only has to meet the request: its own part names are its business');
  // through the generation tier: the made asset is scored by the request alone
  const runner = { async generate() { return { status: 'done', assetId: 'made', scores: [60], models: {}, builds: 2, tokens: 1, costUsd: 0.1, seconds: 3 }; } };
  const [row] = await runTier({ tier: 'generation', cases: [c], runner, assetsDir: dir, commit: 'x' });
  assert.deepEqual([row.missing, row.resultClass, row.triangles > 0], [['count:options<1'], 'missing_required', true]);
  // validator: a required name must be in the prompt (case-insensitive, _ is a space); counts need no words
  const bad = structuredClone(byId('weapon_short_sword')[0]); bad.required.parts = ['pommel_gem', 'dragon_scale'];
  assert.deepEqual(validateCase(bad).filter((p) => /does not contain/.test(p)).length, 1);
  assert.ok(validateCase(bad).some((p) => /"dragon_scale", which the prompt does not contain/.test(p)));
  const ok = structuredClone(byId('weapon_short_sword')[0]); ok.required.minOptions = 2; assert.deepEqual(validateCase(ok), []);
  for (const k of ['required', 'handExpect']) assert.ok(byId('prop_treasure_chest')[0][k], k);
});


test('bench guard edges: --confirm-paid=false is not the flag, and a mistyped command or tier is an error, not a quiet hand-tier run', async () => {
  const run = async (args, flags, deps = {}) => { const o = quiet(), s = spy(), code = await main(args, flags, { runner: s, log: o.log, env: { KILN_BENCH_PAID: '1' }, library: { loadLib: () => ({ items: {} }) }, ...deps }); process.exitCode = 0; return { code, o, s }; };
  for (const v of ['false', '0', 'no', '']) { const r = await run(['run'], { tier: 'generation', 'confirm-paid': v, cases: 'prop_treasure_chest', out: path.join(tmp, 'edge') }); assert.equal(r.code, 1, `--confirm-paid=${v}`); assert.equal(r.s.calls.length, 0); }
  for (const v of [true, 'true']) { const r = await run(['run'], { tier: 'generation', 'confirm-paid': v, cases: 'prop_treasure_chest', out: path.join(tmp, 'edge-ok') }); assert.equal(r.code, 0, `--confirm-paid${v === true ? '' : '=true'}`); assert.equal(r.s.calls.length, 1); }
  // `--tier review` (a space) leaves the flag bare and "review" as an argument
  for (const [args, flags, re] of [[['review'], { tier: true }, /unknown command "review"/], [[], { tier: true }, /--tier needs a value/], [['run', 'review'], {}, /takes no arguments/], [['rn'], {}, /unknown command "rn"/], [['run'], { tier: 'fast' }, /--tier is hand, review or generation/]]) {
    const r = await run(args, flags); assert.equal(r.code, 1); assert.match(r.o.lines.join(' '), re); assert.equal(r.s.calls.length, 0);
    assert.ok(!r.o.lines.some((l) => /cases in .* s ->/.test(l)), 'nothing was run');
  }
  // the review estimate says how many cases would be skipped (and does not charge for them) before anything starts
  const one = { loadLib: () => ({ items: { treasure_chest: { prompt: 'a chest' } } }) }, r = await run(['run'], { tier: 'review' }, { library: one, env: {} });
  assert.equal(r.code, 1); assert.match(r.o.lines[0], /^19 of the cases would be skipped \(not a library item with this request; the reviewer would score it against the wrong prompt\): /);
  assert.match(r.o.lines[1], /1 reviewer pass\(es\) over 1 case\(s\)/); assert.equal(r.s.calls.length, 0);
});


test('bench generation tier on fixtures: first-draft and final scores are recorded apart, with builds, reviews, revisions, tokens and cost', async () => {
  const out = path.join(tmp, 'gen'), s = fixtureRunner(FIX);
  assert.equal(await main(['run'], { tier: 'generation', cases: 'prop_treasure_chest,weapon_short_sword,vehicle_sedan', 'confirm-paid': true, out, lessons: 'test-set' }, { runner: s, env: { KILN_BENCH_PAID: '1' }, log: () => {} }), 0);
  assert.deepEqual(s.calls.map((c) => c[0]), ['generate', 'generate', 'generate']);
  const rows = readResults(out), at = (id) => rows.find((r) => r.case === id), [chest, sword, sedan] = ['prop_treasure_chest', 'weapon_short_sword', 'vehicle_sedan'].map(at);
  assert.ok(fs.readdirSync(out)[0].includes('-test-set-generation'));
  assert.deepEqual([chest.firstDraftScore, chest.finalScore], [78, 70], 'a revision that made it worse shows as a lower final score, not as the first draft');
  assert.deepEqual([chest.builds, chest.reviews, chest.revisions, chest.tokens, chest.costUsd, chest.seconds], [12, 2, 1, 570169, 1.2202, 298]);
  assert.deepEqual([chest.builderModel, chest.criticModel, chest.outcome, chest.resultClass, chest.lessonSet, chest.triangles, chest.budget], ['claude-opus-5-5', 'claude-fable-5-2', 'needs_cleanup', 'ok', 'test-set', 840, 900]);
  assert.deepEqual([sword.firstDraftScore, sword.finalScore, sword.reviews, sword.revisions], [68, 68, 1, 0]);
  assert.deepEqual([sedan.firstDraftScore, sedan.finalScore, sedan.resultClass, sedan.buildValid, sedan.reviews], [null, null, 'job_failed', false, 0], 'a failed job has no score, which is null and not 0');
  for (const r of rows) assert.deepEqual(validateRow(r), []);
  // a case with no recorded result is a failed row with the reason, not a silent skip and not a stop of the run
  const out3 = path.join(tmp, 'gen2');
  assert.equal(await main(['run'], { tier: 'generation', cases: 'foliage_bush', 'confirm-paid': true, out: out3 }, { runner: s, env: { KILN_BENCH_PAID: '1' }, log: () => {} }), 0);
  const [bush] = readResults(out3); assert.deepEqual([bush.resultClass, bush.status, bush.finalScore], ['job_failed', 'failed', null]); assert.match(bush.error, /no recorded result for case foliage_bush/);
});

test('bench results: the file name is date-commit-lesson set, and an existing file is never overwritten', () => {
  const dir = path.join(tmp, 'names'); fs.mkdirSync(dir);
  const f1 = resultsFile({ dir, commit: 'abc1234', date: '2026-12-10' }); assert.equal(path.basename(f1), '2026-12-10-abc1234-static-2026-12-04.jsonl');
  fs.writeFileSync(f1, ''); assert.equal(path.basename(resultsFile({ dir, commit: 'abc1234', date: '2026-12-10' })), '2026-12-10-abc1234-static-2026-12-04-2.jsonl');
  assert.equal(path.basename(resultsFile({ dir, tier: 'review', commit: 'abc1234', date: '2026-12-10' })), '2026-12-10-abc1234-static-2026-12-04-review.jsonl');
  assert.ok(validateRow({ ...blankRow(), tier: 'nope' }).includes('tier'));
});

test('bench hand tier --sheets: the sheet renderer is called on the model just built and its path is stored (renderer stubbed)', async () => {
  const calls = [], dir = path.join(tmp, 'sheets');
  const render = async (rows, out, o) => { calls.push([rows.map((r) => [r.label, r.stats.tris, fs.existsSync(r.glb)]), out]); fs.mkdirSync(path.dirname(out), { recursive: true }); fs.writeFileSync(out, 'png'); return out; };
  const rows = await runTier({ tier: 'hand', cases: byId('prop_treasure_chest', 'rigged_buddy'), sheets: { dir, render }, commit: 'x' });
  assert.deepEqual(calls.map((c) => c[0]), [[['model', 836, true]]], 'the sheet gets a neutral label (never the asset id), and the GLB existed when the renderer ran; the baked buddy has none, so no sheet');
  const chest = rows.find((r) => r.case === 'prop_treasure_chest');
  assert.equal(path.resolve(ROOT, chest.sheet), path.join(dir, 'prop_treasure_chest.png')); assert.ok(fs.existsSync(path.resolve(ROOT, chest.sheet)));
  assert.equal(rows.find((r) => r.case === 'rigged_buddy').sheet, null);
  assert.equal((await runTier({ tier: 'hand', cases: byId('prop_treasure_chest'), commit: 'x' }))[0].sheet, null, 'no sheet unless asked: the disk is nearly full');
});

test('bench commit: "+dirty" when tracked code files have uncommitted changes, so two code states never share a result file', () => {
  const repo = path.join(tmp, 'repo'); fs.mkdirSync(path.join(repo, 'src'), { recursive: true }); fs.mkdirSync(path.join(repo, 'docs'));
  const git = (...a) => spawnSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...a], { cwd: repo });
  git('init', '-q'); fs.writeFileSync(path.join(repo, 'src', 'a.js'), '1'); fs.writeFileSync(path.join(repo, 'docs', 'd.md'), '1'); git('add', '.'); git('commit', '-q', '-m', 'one');
  assert.match(kilnCommit(repo), /^[0-9a-f]{7,}$/);
  fs.writeFileSync(path.join(repo, 'docs', 'd.md'), '2'); assert.match(kilnCommit(repo), /^[0-9a-f]{7,}$/, 'a change outside the code folders does not count');
  fs.writeFileSync(path.join(repo, 'src', 'notes.txt'), 'x'); assert.match(kilnCommit(repo), /^[0-9a-f]{7,}$/, 'an untracked file that is not code does not count');
  fs.mkdirSync(path.join(repo, 'src', 'deep')); fs.writeFileSync(path.join(repo, 'src', 'deep', 'new.js'), 'x'); assert.match(kilnCommit(repo), /^[0-9a-f]{7,}\+dirty$/, 'a new .js file under a code folder does');
  fs.rmSync(path.join(repo, 'src', 'deep'), { recursive: true });
  assert.match(kilnCommit(repo), /^[0-9a-f]{7,}$/);
  fs.mkdirSync(path.join(repo, 'assets')); fs.writeFileSync(path.join(repo, 'assets', 'x.kiln.js'), '1'); git('add', '.'); git('commit', '-q', '-m', 'two');
  fs.writeFileSync(path.join(repo, 'assets', 'x.kiln.js'), '2'); assert.match(kilnCommit(repo), /^[0-9a-f]{7,}\+dirty$/, 'a changed asset source counts');
  git('checkout', '-q', 'assets/x.kiln.js'); fs.writeFileSync(path.join(repo, 'CHEATSHEET.md'), 'a'); git('add', '.'); git('commit', '-q', '-m', 'three'); fs.writeFileSync(path.join(repo, 'CHEATSHEET.md'), 'b');
  assert.match(kilnCommit(repo), /^[0-9a-f]{7,}\+dirty$/, "so does the cheat sheet, which is the builder's prompt");
  git('checkout', '-q', 'CHEATSHEET.md'); assert.match(kilnCommit(repo), /^[0-9a-f]{7,}$/);
  fs.writeFileSync(path.join(repo, 'src', 'a.js'), '2'); assert.match(kilnCommit(repo), /^[0-9a-f]{7,}\+dirty$/);
  assert.equal(kilnCommit(path.join(tmp)), 'unknown');
  const dirty = resultsFile({ dir: tmp, commit: 'abc1234+dirty', date: '2026-12-10' }), clean = resultsFile({ dir: tmp, commit: 'abc1234', date: '2026-12-10' });
  assert.notEqual(dirty, clean); assert.match(path.basename(dirty), /abc1234\+dirty/);
});

test('bench hand tier: the stage 3 checks fill `defects` (a floating part is counted by code, a sound asset has none), and a missing required item is counted once', async () => {
  const dir = path.join(tmp, 'defect-assets'); fs.mkdirSync(dir);
  const make = (name, extra) => fs.writeFileSync(path.join(dir, name + '.kiln.js'), `export const meta = { name: '${name}', budget: 5000, scaleClass: 'prop' };
export const options = { tone: { on: 'base', choices: ['red', 'blue'] }, size: { on: 'base', min: 1, max: 2, default: 1 } };
export default ({ box, part }) => [part('base', box(1, 0.5, 1)), part('lid', box(1, 0.1, 1).at(0, 0.5, 0)), ${extra}];`);
  make('sound_thing', "part('knob', box(0.1, 0.1, 0.1).at(0, 0.6, 0))");
  make('floaty_thing', "part('balloon', box(0.2, 0.2, 0.2).at(0, 2, 0))");
  const c = { ...structuredClone(byId('prop_treasure_chest')[0]), required: { parts: ['rudder'], options: [], joints: [], anchors: [], states: [], minOptions: 0, minJoints: 0, minAnchors: 0, minStates: 0 }, handExpect: { parts: [], options: [], joints: [], anchors: [], states: [] } };
  const sound = await runHandCase({ ...c, hand: 'sound_thing' }, { tmp, assetsDir: dir }), floaty = await runHandCase({ ...c, hand: 'floaty_thing' }, { tmp, assetsDir: dir });
  assert.deepEqual(sound.defects, {}, JSON.stringify(sound.defects)); assert.equal(sound.defectTotal, 0);
  assert.equal(floaty.defects.floating_part, 1, JSON.stringify(floaty.defects)); assert.equal(floaty.defectTotal, Object.values(floaty.defects).reduce((a, b) => a + b, 0));
  // "rudder" is asked for and absent: one entry in `missing`, and no missing_named_part in the defect counts
  for (const r of [sound, floaty]) { assert.deepEqual(r.missing, ['part:rudder']); assert.equal(r.defects.missing_named_part, undefined); }
  assert.equal(sound.buildValid, true, 'a missing required item does not also fail the build through the gate');
  // compare shows the numbers and the top codes
  const { compareRows } = await import('../bench/compare.js');
  const cmp = compareRows([{ ...sound }], [{ ...floaty }]);
  assert.deepEqual([cmp.overall.A.defectTotal, cmp.overall.B.defectTotal, cmp.overall.B.topDefects[0]], [0, floaty.defectTotal, 'floating_part:1']);
});
