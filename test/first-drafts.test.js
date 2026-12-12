// Better first drafts (server/first-drafts.js): exemplars, structured briefs, candidates. Fixtures and stubs only;
// no builder or reviewer runs. The prompt-freeze test proves the prompts are unchanged when every part is off.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { partsOn, firstDraftExtras, jobProject, briefExtras, takeBrief, parseStructuredBrief, candidatePlan, weightOf, firstDraftRecord, firstDraftSpec, candidatesFor, MAX_CANDIDATES, pitfallsFor, firstDraftLoop, requiredFor } from '../server/first-drafts.js';
import { logExtras } from '../server/job-log.js';
import { evaluate } from '../src/lessons.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FX = path.join(ROOT, 'test', 'fixtures', 'first-drafts');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kiln-first-'));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));
const projects = { prefixes: { rr_: 'gamea', mo_: 'gameb', kit_: 'kiln' }, default: 'unassigned', open: ['kiln'], shareable: [] };
const ex = (id, project, family = 'vehicle', o = {}) => ({ id, project, family, subtype: 'car', style: 'low-poly', size: [4, 1.4, 2], proportions: [2.86, 1, 1.43], triangles: 2000, budget: 3000,
  parts: [{ name: 'body', material: 'red', finish: null, share: 0.8, at: [0.5, 0.4, 0.5], tris: 900 }], options: [], joints: [], anchors: [], states: [], breakable: null, rig: null, kitPieces: [], kit: null, pitfalls: [], accepted: { basis: 'hand' }, ...o });
const index = { exemplars: [ex('rr_coupe', 'gamea'), ex('rr_van', 'gamea'), ex('mo_truck', 'gameb'), ex('kit_cart', 'kiln'), ex('rr_oak', 'gamea', 'foliage'), ex('sedan', 'unassigned')] };

test('parts are off by default; candidates above 4 are refused', () => {
  assert.deepEqual(partsOn({}, {}), { exemplars: false, briefs: null, candidates: null });
  assert.deepEqual(partsOn({}, { exemplars: true, briefs: 'structured', candidates: 3 }), { exemplars: true, briefs: 'structured', candidates: 3 });
  assert.deepEqual(partsOn({ exemplars: false }, { exemplars: true }), { exemplars: false, briefs: null, candidates: null }, 'a job may switch a part off');
  assert.throws(() => partsOn({}, { candidates: MAX_CANDIDATES + 1 }), /more than 4/); assert.throws(() => firstDraftSpec({ candidates: 9 }), /more than 4/);
  assert.equal(firstDraftRecord({}, {}), null, 'nothing recorded when every part is off');
});

test('exemplars: same family and project only (plus open projects), never across a project boundary; recorded; missing index carries on', () => {
  const cfg = { exemplars: true }, log = [];
  const rr = { id: 'rr_sedan', kind: 'create', prompt: 'a family sedan car' };
  const out = firstDraftExtras('PROMPT', rr, cfg, { index, projects, log: (t) => log.push(t) });
  assert.ok(out.startsWith('PROMPT\n\nExemplars: accepted Kiln assets of the same kind (vehicle).'), 'after everything the prompt had');
  assert.equal(rr.exemplarIds.length, 2); assert.ok(rr.exemplarIds.every((id) => id.startsWith('rr_') || id.startsWith('kit_')), rr.exemplarIds.join());
  assert.ok(!out.includes('mo_truck') && !out.includes('rr_oak'), 'no other project, no other family');
  const edit = { id: 'rr_sedan', kind: 'edit', prompt: 'a sedan car' };
  assert.equal(firstDraftExtras('EDIT', edit, cfg, { index, projects }), 'EDIT', 'edits get no exemplars, even with the index there'); assert.equal(edit.exemplarIds, undefined);
  const loose = { id: 'family_sedan', kind: 'create', prompt: 'a sedan car' };
  firstDraftExtras('P', loose, cfg, { index, projects, library: { items: {} } });
  assert.deepEqual(loose.exemplarIds, ['kit_cart'], 'an unassigned job sees only open (kiln) exemplars, not the unassigned "sedan" (it may be any game\'s)');
  // an app job (no prefix) finds its project through its batch or folder
  const p2 = { ...projects, batches: { rr_batch: 'gamea' }, folders: { 'Game B': 'gameb' } };
  const app = { id: 'family_sedan', kind: 'create', prompt: 'a sedan car' };
  firstDraftExtras('P', app, cfg, { index, projects: p2, library: { items: { family_sedan: { batch: 'rr_batch' } } } });
  assert.ok(app.exemplarIds.includes('rr_coupe') && !app.exemplarIds.includes('sedan'));
  assert.equal(jobProject({ id: 'x' }, { projects: p2, library: { items: { x: { folder: 'Game B' } } } }), 'gameb', 'a folder mapping');
  assert.equal(jobProject({ id: 'mo_tank' }, { projects }), 'gameb');
  // no index: the prompt is unchanged and the job says why
  const missing = { id: 'rr_sedan', kind: 'create', prompt: 'a sedan car' }, said = [];
  assert.equal(firstDraftExtras('P', missing, cfg, { projects, log: (t) => said.push(t), indexFile: path.join(tmp, 'no-index.json') }), 'P');
  assert.ok(said.some((t) => /no index/.test(t)));
  const own = { id: 'rr_sedan', kind: 'create', prompt: 'a sedan car', log: [] };
  firstDraftExtras('P', own, cfg, { projects, indexFile: path.join(tmp, 'no-index.json') });
  assert.ok(own.log.some((l) => /no index/.test(l.text)), 'without a log option the message goes to the job\'s own log');
  // recorded in the job log line
  const job = { id: 'rr_sedan', jobId: 'jx', kind: 'create', prompt: 'a sedan car', exemplarIds: rr.exemplarIds, firstDraftOn: partsOn({}, cfg), runs: [], cost: 0 };
  assert.deepEqual(logExtras(job, 'abc').firstDraft, { exemplars: rr.exemplarIds, briefs: null, structured: null, candidates: null });
});

test('structured briefs: today\'s shape still works as text; the new shape is parsed, validated, and its required names reach the checks', () => {
  const cfg = { briefs: 'structured' }, today = fs.readFileSync(path.join(FX, 'brief-today.txt'), 'utf8'), struct = fs.readFileSync(path.join(FX, 'brief-structured.txt'), 'utf8');
  const prompt = briefExtras('BRIEF PROMPT', { id: 'wooden_crate', prompt: 'a wooden crate' }, cfg, { familyPitfalls: ['floating part (4)'] });
  assert.ok(prompt.startsWith('BRIEF PROMPT\nThen add one last line: BRIEF_JSON:') && /Known pitfalls for this kind of object \(from past reviews\): floating part \(4\)\./.test(prompt));
  const log = [], j1 = { id: 'wooden_crate' };
  assert.equal(takeBrief(today, j1, cfg, (t) => log.push(t)), today.trim()); assert.equal(j1.briefStructured, undefined); assert.match(log[0], /without a BRIEF_JSON line/);
  const j2 = { id: 'wooden_crate' }, log2 = [], kept = takeBrief(struct, j2, cfg, (t) => log2.push(t));
  assert.ok(!kept.includes('BRIEF_JSON'), 'the JSON line is taken out of the brief the builder reads');
  assert.deepEqual(j2.briefStructured.required, { parts: ['body', 'slats', 'caps', 'lid'], options: ['wood'], joints: ['lid'], anchors: ['top'], states: ['closed', 'open'] });
  assert.equal(j2.briefStructured.minThickness_m, 0.04); assert.equal(j2.briefStructured.scaleClass, 'prop');
  assert.match(log2[0], /unknown mood, budgetNote/);
  // a field of the wrong type never reaches the checks
  const bad = parseStructuredBrief({ parts: 'body, lid', joints: ['lid', 7], anchors: ['top'], budget: -3, states: ['open', 'a b/../c'], options: Array.from({ length: 41 }, (_, i) => 'o' + i) });
  assert.deepEqual(bad.required, { parts: [], options: [], joints: [], anchors: ['top'], states: [] }); assert.deepEqual(bad.dropped.sort(), ['budget', 'joints', 'options', 'parts', 'states'], 'wrong types, non-names and more than 40 names are dropped');
  const huge = { id: 'h' }, hlog = [];
  takeBrief('x\nBRIEF_JSON: ' + JSON.stringify({ parts: ['a'], pitfalls: Array.from({ length: 40 }, (_, i) => 'p' + i), silhouette: { landmarks: Array.from({ length: 40 }, () => 'x'.repeat(60)) } }), huge, cfg, (t) => hlog.push(t));
  assert.ok(JSON.stringify(huge.briefStructured).length <= 4000 && huge.briefStructured.required.parts[0] === 'a');
  assert.ok(bad.missing.includes('silhouette'));
});

test('structured brief requirements become defects with names in the builder\'s own build output', () => {
  const dir = path.join(tmp, 'req'), out = path.join(dir, 'out'); fs.mkdirSync(out, { recursive: true });
  const file = path.join(dir, 'req_crate.kiln.js');
  fs.writeFileSync(file, `export const meta = { name: 'req_crate', budget: 2000, placeholder: true };\nexport default ({ box, part }) => [part('body', box(1, 0.6, 0.6)), part('lid', box(1, 0.1, 0.6).at(0, 0.6, 0))];`);
  const lib = path.join(dir, 'library.json'); fs.writeFileSync(lib, JSON.stringify({ items: { req_crate: { briefStructured: { required: { parts: ['body', 'lid', 'caps'], options: [], joints: ['lid'], anchors: [], states: [] } } } } }));
  const run = (env) => spawnSync(process.execPath, [path.join(ROOT, 'bin', 'kiln.js'), 'build', file, '--no-sheet'], { encoding: 'utf8', env: { ...process.env, KILN_OUT_DIR: out, ...env } });
  const on = path.join(dir, 'on.json'), off = path.join(dir, 'off.json'); fs.writeFileSync(on, JSON.stringify({ briefs: 'structured' })); fs.writeFileSync(off, JSON.stringify({}));
  const r = run({ KILN_LIBRARY: lib, KILN_CONFIG: on });
  assert.match(r.stdout, /defect missing_named_part caps: no part named "caps"/); assert.match(r.stdout, /defect joint_missing lid: lid has no joint/);
  const plain = run({ KILN_LIBRARY: path.join(dir, 'none.json'), KILN_CONFIG: on });
  assert.doesNotMatch(plain.stdout, /missing_named_part|joint_missing/, 'no structured brief: no requirement checks');
  const switchedOff = run({ KILN_LIBRARY: lib, KILN_CONFIG: off });
  assert.doesNotMatch(switchedOff.stdout, /missing_named_part|joint_missing/, 'the stored brief does not outlive its switch');
  assert.equal(requiredFor('req_crate', { config: {}, library: JSON.parse(fs.readFileSync(lib, 'utf8')) }), null);
});

test('candidates: the fewest severity-weighted defects wins; the reviewer breaks a tie; a broken build is out; none clean is an error', async () => {
  const d = (severity, n = 1) => Array.from({ length: n }, () => ({ code: 'thin_part', severity, confidence: 1 }));
  assert.equal(weightOf({ errors: [], defects: [...d('blocker'), ...d('polish', 2)] }), 10); assert.equal(weightOf({ errors: ['x'], defects: [] }), Infinity);
  const run = async (reports, scores = null) => {
    let i = 0, src = '';
    const plan = candidatePlan(reports.length, { readReport: () => reports[i], readSource: () => `src ${i}`, writeSource: (t) => { src = t; }, review: scores ? async () => scores[+src.split(' ')[1]] : null });
    for (i = 0; i < reports.length; i++) { if (reports[i] === 'fail') plan.failed(i, new Error('no build'), 0.1); else plan.add(i, 0.2); }
    const r = await plan.finish(); return { ...r, src };
  };
  // one blocker (8) against three polish (3): severity decides, not the count
  const a = await run([{ errors: [], defects: d('blocker') }, { errors: [], defects: d('polish', 3) }, 'fail']);
  assert.deepEqual([a.chosen, a.src, a.reviewed], [1, 'src 1', false]);
  assert.deepEqual(a.list.map((c) => [c.i, c.weight, c.cost]), [[0, 8, 0.2], [1, 3, 0.2], [2, Infinity, 0.1]]);
  const tie = await run([{ errors: [], defects: d('minor') }, { errors: [], defects: d('polish', 2) }], [61, 74]);
  assert.deepEqual([tie.chosen, tie.reviewed, tie.src], [1, true, 'src 1'], 'within the margin, the reviewer\'s higher score wins');
  await assert.rejects(run(['fail', 'fail']), /none of the 2 candidates built cleanly/);
  assert.equal(candidatesFor({ kind: 'create', id: 'x' }, {}, { dir: { assets: tmp, out: tmp } }), null, 'off by default');
  assert.equal(candidatesFor({ kind: 'edit', id: 'x' }, { candidates: 3 }, { dir: { assets: tmp, out: tmp } }), null, 'only for new items');
  assert.equal(candidatesFor({ kind: 'create', id: 'x' }, { candidates: 3 }, { dir: { assets: tmp, out: tmp } }).n, 3);
  const job = { id: 'c', kind: 'create', prompt: 'a crate', candidate: 1, firstDraftOn: partsOn({}, { candidates: 3 }) };
  assert.match(firstDraftExtras('P', job, { candidates: 3 }), /^P\n\nThis is candidate 2 of 3: one quick first draft with ONE build\./);
});

test('measurement: bench rows carry the parts a job had on, and evaluate compares jobs with a part off against on', () => {
  const row = (c, on, score) => ({ case: c, firstDraftParts: on ? { exemplars: ['rr_coupe'], briefs: null, candidates: null } : null, firstDraftScore: score, revisions: 1, costUsd: 1, defects: {}, buildValid: true });
  const rows = ['a', 'b', 'c'].flatMap((c) => [row(c, false, 60), row(c, true, 70)]);
  const key = (r) => (r.firstDraftParts?.exemplars?.length ? 'on' : 'off');
  const r = evaluate(rows, 'off', 'on', { key, norm: (x) => x, spread: { points: 4, source: 'test' } });
  assert.deepEqual([r.pairs, r.scoreGain, r.beyondSpread], [3, 10, true]);
  assert.ok(pitfallsFor({ id: 'rr_sedan', prompt: 'a car' }, { events: [] }).length === 0);
});

test('the candidate loop: every draft starts with no earlier draft on disk; a throwing run is dropped; the winner is restored; none clean falls back to the fix path', async () => {
  const dirs = { assets: path.join(tmp, 'ca'), out: path.join(tmp, 'co') }; fs.mkdirSync(dirs.assets, { recursive: true }); fs.mkdirSync(dirs.out, { recursive: true });
  const src = path.join(dirs.assets, 'crate.kiln.js'), rep = path.join(dirs.out, 'crate.report.json');
  const run = async (behaviour) => {
    const seen = [], builds = [], job = { id: 'crate', jobId: 'jc', kind: 'create', cost: 0, firstDraftOn: partsOn({}, { candidates: behaviour.length }) };
    const plan = candidatesFor(job, {}, { dir: dirs });
    const draft = async () => { const i = job.candidate; seen.push(fs.existsSync(src)); job.cost += 0.1; if (behaviour[i] === 'throw') throw new Error('builder stopped'); fs.writeFileSync(src, `draft ${i}`); return `summary ${i}`; };
    const build = async (fix) => { builds.push(fix); if (fix) return; const i = job.candidate, b = behaviour[i]; fs.writeFileSync(rep, JSON.stringify(b === 'broken' ? { errors: ['x'], defects: [] } : { errors: [], defects: Array.from({ length: b }, () => ({ severity: 'minor', confidence: 1 })) })); if (b === 'broken') throw new Error('broken build'); };
    const r = await firstDraftLoop({ job, plan, dir: dirs, draft, build });
    return { r, seen, builds, final: fs.readFileSync(src, 'utf8'), asideGone: !fs.existsSync(path.join(dirs.out, '.candidates', 'jc')) };
  };
  const a = await run([3, 'throw', 1]);
  assert.deepEqual(a.seen, [false, false, false], 'no candidate saw an earlier draft');
  assert.deepEqual([a.r.chosen, a.final, a.asideGone], [2, 'draft 2', true], 'the winner is put back and the aside folder removed');
  assert.ok(a.r.list.some((c) => c.i === 1 && c.weight === Infinity && /builder stopped/.test(c.error)), 'the throwing candidate is dropped, not the job');
  assert.equal(a.builds.at(-1), true, 'the winner gets the normal final build (with its one fix)');
  const b = await run(['broken', 'broken']);
  assert.deepEqual([b.r.fallback, b.final, b.builds.at(-1)], [true, 'draft 0', true], 'none clean: the best broken draft goes back to the builder');
  // no candidates: exactly the old single path
  const job = { id: 'crate', kind: 'create' }, calls = [];
  assert.equal(await firstDraftLoop({ job, plan: null, dir: dirs, draft: async () => { calls.push('draft'); return 'one'; }, build: async (fix) => calls.push('build ' + fix) }), null);
  assert.deepEqual([calls, job.summary], [['draft', 'build true'], 'one']);
});

test('a tie-break is the two best only, and its review cost counts for each candidate', async () => {
  const d = (n) => Array.from({ length: n }, () => ({ severity: 'polish', confidence: 1 }));
  const reports = [{ errors: [], defects: d(2) }, { errors: [], defects: d(2) }, { errors: [], defects: d(2) }]; let i = 0; const reviewed = [];
  const plan = candidatePlan(3, { readReport: () => reports[i], readSource: () => `s${i}`, writeSource: () => {}, review: async (c) => { reviewed.push(c.i); return { score: 60 + c.i, cost: 0.3 }; } });
  for (i = 0; i < 3; i++) plan.add(i, 0.1);
  const r = await plan.finish();
  assert.deepEqual(reviewed, [0, 1], 'one tie-break: the two best'); assert.equal(r.chosen, 1);
  assert.deepEqual(r.list.map((c) => +c.cost.toFixed(2)), [0.4, 0.4, 0.1]);
});

test('structured briefs: pitfalls and checks are short phrases, as the prompt asks (no "wrong type" warning)', () => {
  const p = parseStructuredBrief({ parts: ['body'], pitfalls: ['wedge ends up flat', 'fenders as pods'], checks: 'no floating parts', minThickness_m: 0.02 });
  assert.deepEqual(p.dropped, []); assert.deepEqual(p.fields.pitfalls, ['wedge ends up flat', 'fenders as pods']); assert.deepEqual(p.fields.checks, ['no floating parts']);
  assert.deepEqual(parseStructuredBrief({ checks: [{ name: 'tyres touch ground' }] }).fields.checks, ['tyres touch ground']);
  assert.deepEqual(parseStructuredBrief({ pitfalls: [7] }).dropped, ['pitfalls']);
});

test('projects: exact ids in projects.json win over prefixes, and prefixes still work', async () => {
  const { projectOf, allowed } = await import('../src/exemplars.js');
  const P = { prefixes: { rr_: 'gamea', mo_: 'gameb' }, ids: { wedge: 'gamea' }, default: 'unassigned', open: ['kiln'], shareable: [] };
  assert.equal(projectOf('wedge', P), 'gamea'); assert.equal(projectOf('wedge_x', P), 'unassigned'); assert.equal(projectOf('mo_mech', P), 'gameb');
  assert.equal(jobProject({ id: 'wedge' }, { projects: P, library: {} }), 'gamea');
  assert.ok(allowed({ id: 'wedge', project: 'unassigned' }, 'gamea', P), 'an index built before the id was assigned still counts it as gamea');
  assert.ok(!allowed({ id: 'wedge', project: 'unassigned' }, 'unassigned', P));
});

test('F-625: an item\'s group follows the exemplars\' rule, and a group chosen in the app wins (for jobs too)', async () => {
  const { itemProject } = await import('../server/library.js');
  const P = { prefixes: { rr_: 'gamea', tb_: 'gamec' }, ids: { wedge: 'gamea' }, folders: { Mechs: 'gameb' }, default: 'unassigned' };
  const lib = { items: { tb_x: { project: 'unassigned' }, loose: { folder: 'Mechs' } } };
  assert.equal(itemProject('wedge', lib, P), 'gamea'); assert.equal(itemProject('rr_rock', lib, P), 'gamea');
  assert.equal(itemProject('tb_x', lib, P), 'unassigned'); assert.equal(itemProject('loose', lib, P), 'gameb'); assert.equal(itemProject('zz', lib, P), 'unassigned');
  assert.equal(jobProject({ id: 'tb_x' }, { projects: P, library: lib }), 'unassigned');
});
