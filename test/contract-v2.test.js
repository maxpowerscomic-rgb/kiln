// Contract version 2 (src/contract.js, contract.schema.json, src/contract-schema.js, docs/contract.md). Everything is built
// in memory; nothing is written to out/.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { ROOT, ASSETS, assetSource } from './golden-lib.js';
import { tempDir, writeAsset } from './helpers.js';
import { buildAsset } from '../src/build.js';
import { check } from '../src/check.js';
import { makeContract, orderContract, V1_KEYS, V2_KEYS, V2_NESTED, collisionOf, LICENCE_OUTPUT } from '../src/contract.js';
import { validateContract, loadSchema, SCHEMA_FILE, V1_NOTE } from '../src/contract-schema.js';
import { rigSpec, makeRig, checkRig, rigContract } from '../src/rig.js';
import { readClips } from '../src/clips.js';

const tmp = tempDir('kiln-contract2-');
after(tmp.done);
const contractOf = async (file, ctx = {}) => { const b = await buildAsset(file, { timeline: false }); return { built: b, contract: makeContract(b, check(b), { file, ...ctx }) }; };
const fromSource = (src, name) => contractOf(writeAsset(tmp.dir, src, name));
/** The contract with everything version 2 added taken out: what version 1 wrote. */
function withoutV2(c) {
  const v1 = Object.fromEntries(Object.entries(c).filter(([k]) => !V2_KEYS.includes(k)));
  for (const [k, fields] of Object.entries(V2_NESTED)) {
    if (Array.isArray(v1[k])) v1[k] = v1[k].map((e) => Object.fromEntries(Object.entries(e).filter(([f]) => !fields.includes(f))));
    else if (v1[k]) v1[k] = Object.fromEntries(Object.entries(v1[k]).filter(([f]) => !fields.includes(f)));
  }
  return v1;
}

// Optional cross-check: ajv is installed as a dependency of @modelcontextprotocol/sdk, which Kiln declares. Not required.
let ajv = null;
try { const req = createRequire(path.join(ROOT, 'node_modules', '@modelcontextprotocol', 'sdk', 'package.json')); const Ajv = req('ajv/dist/2020').default; ajv = new Ajv({ strict: false, allErrors: true }).compile(JSON.parse(fs.readFileSync(SCHEMA_FILE, 'utf8'))); } catch { /* not there: the cross-check is skipped */ }
const agree = (doc) => { if (!ajv) return; assert.equal(ajv(doc), validateContract(doc).problems.length === 0, `ajv and src/contract-schema.js disagree: ${JSON.stringify(ajv.errors?.slice(0, 2))} / ${validateContract(doc).problems.slice(0, 2)}`); };

const goldens = {};
for (const a of ASSETS) {
  test(`${a}: valid against the schema, and additive: without the version 2 fields it is exactly the contract commit 6159b3c wrote`, async () => {
    const { contract } = await contractOf(assetSource(a));
    goldens[a] = contract;
    assert.deepEqual(validateContract(contract).problems, []); agree(contract);
    const base = JSON.parse(fs.readFileSync(path.join(ROOT, 'test', 'fixtures', 'contract-v1', a + '.json'), 'utf8'));
    assert.deepEqual(withoutV2(JSON.parse(JSON.stringify(contract))), base);
    assert.deepEqual(Object.keys(contract).slice(0, Object.keys(base).length), Object.keys(base), 'version 1 keys first, in their order');
  });
}

test('the dk_ kit pieces and the kit characters (plain, and with the rig block) are valid', async () => {
  for (const a of ['dk_corner', 'dk_floor', 'dk_pillar', 'dk_torch', 'dk_wall', 'dk_wall_door', 'kit_human', 'kit_gob']) {
    const { built, contract } = await contractOf(assetSource(a));
    assert.deepEqual(validateContract(contract).problems, [], a); agree(contract);
    if (!a.startsWith('kit_')) continue;
    const spec = rigSpec(built), rig = makeRig(built, spec || {}), rc = checkRig(built, rig), cl = readClips(spec?.clips, rig);
    const rigged = makeContract(built, check(built), { file: assetSource(a), rigged: true, rigAnchors: Object.fromEntries(rig.anchors.map((x) => [x.name, x.bone])), rig: rigContract(rig, { checks: rc.notes, problems: rc.errors }, { model: a + '.rig.glb' }, cl.clips) });
    assert.deepEqual(validateContract(rigged).problems, [], a + ' rigged'); agree(rigged);
    assert.deepEqual(Object.keys(rigged).slice(0, V1_KEYS.filter((k) => k in rigged).length), V1_KEYS.filter((k) => k in rigged), 'rig sits with the version 1 keys, before version 2');
    assert.equal(rigged.collision.shape, 'capsule'); assert.equal(rigged.collision.intent, 'character');
    assert.ok(rigged.rig.clips.length > 0 && rigged.rig.clips.every((c) => typeof c.loop === 'boolean'), 'clips with loop');
    assert.ok(['in-place', 'root'].includes(rigged.rig.rootMotion.policy));
    assert.ok(rigged.anchors.every((x) => x.attach.bone), 'every anchor names the bone it rides');
  }
});

test('a contract with a field removed fails validation, with the path of the field', async () => {
  const c = goldens.barrel || (await contractOf(assetSource('barrel'))).contract;
  const drop = (pathKeys) => { const d = JSON.parse(JSON.stringify(c)); let o = d; for (const k of pathKeys.slice(0, -1)) o = o[k]; delete o[pathKeys.at(-1)]; return d; };
  for (const [keys, expect] of [
    [['asset'], '/asset: missing'], [['parts'], '/parts: missing'], [['size', 'height'], '/size/height: missing'], [['parts', 0, 'triangles'], '/parts/0/triangles: missing'],
    [['collision', 'intent'], '/collision/intent: missing'], [['licence', 'output'], '/licence/output: missing'], [['asset', 'sourceHash'], '/asset/sourceHash: missing'],
    [['materials', 0, 'alphaMode'], '/materials/0/alphaMode: missing'], [['usage'], '/usage: missing'], [['conventions', 'forward'], '/conventions/forward: missing'],
  ]) {
    const bad = drop(keys), { problems } = validateContract(bad);
    assert.ok(problems.includes(expect), `${keys.join('.')}: ${problems}`);
    if (ajv) assert.equal(ajv(bad), false, `ajv also refuses ${keys.join('.')}`);
  }
  for (const [mut, expect] of [[(d) => { d.triangles = -1; }, '/triangles: below 0'], [(d) => { d.contractVersion = 3; }, '/contractVersion: should be 2'], [(d) => { d.collision.shape = 'blob'; }, /\/collision\/shape: should be one of/],
    [(d) => { d.extra = 1; }, '/extra: not a field of the contract'], [(d) => { d.bounds.min = [0, 0]; }, '/bounds/min: needs at least 3 items'], [(d) => { d.licence.output = 'MIT'; }, /\/licence\/output: should be/]]) {
    const d = JSON.parse(JSON.stringify(c)); mut(d); const { problems } = validateContract(d);
    assert.ok(problems.some((p) => (typeof expect === 'string' ? p === expect : expect.test(p))), `${expect}: ${problems}`); agree(d);
  }
});


test('the schema file uses only keywords the validator knows; an unknown one is refused when loading', () => {
  assert.ok(loadSchema());
  const f = path.join(tmp.dir, 'bad.schema.json'); fs.writeFileSync(f, JSON.stringify({ type: 'object', properties: { a: { type: 'string', format: 'email' } } }));
  assert.throws(() => loadSchema(f), /keyword "format"/);
});

test('identity: version 2; the source hash covers imported modules and sidecars; the commit is its own field; a version only when this source was saved', async () => {
  const { createHash } = await import('node:crypto');
  const dir = path.join(tmp.dir, 'ident'); fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, '_lib.js'), `export const W = 1;\n`);
  const file = path.join(dir, 'id_unit.kiln.js');
  fs.writeFileSync(file, `import { W } from './_lib.js';\nexport const meta = { name: 'id_unit', budget: 1000, placeholder: true };\nexport default ({ box, part }) => [part('a', box(W, 1, 1))];`);
  const one = (await contractOf(file)).contract;
  assert.deepEqual([one.contractVersion, one.kiln, one.asset.id, one.asset.version, one.asset.sources], [2, 1, 'id_unit', null, ['id_unit.kiln.js', '_lib.js']]);
  assert.match(one.asset.sourceHash, /^[0-9a-f]{64}$/);
  assert.equal(one.asset.kilnVersion, null, 'Kiln has no version number yet (package.json has none)');
  assert.match(one.asset.kilnCommit, /^([0-9a-f]{7,}(\+dirty)?|unknown)$/);
  fs.writeFileSync(path.join(dir, '_lib.js'), `export const W = 1; // edited\n`);
  const two = (await contractOf(file)).contract;
  assert.notEqual(two.asset.sourceHash, one.asset.sourceHash, 'editing an imported module changes the hash');
  fs.writeFileSync(file.replace('.kiln.js', '.tweaks.json'), '{"fx":[]}');
  const three = (await contractOf(file)).contract;
  assert.notEqual(three.asset.sourceHash, two.asset.sourceHash); assert.deepEqual(three.asset.sources, ['id_unit.kiln.js', '_lib.js', 'id_unit.tweaks.json']);
  // a saved version counts only when it was saved from exactly this source (src/versions.js's own hash)
  const vroot = path.join(tmp.dir, 'vroot'), vdir = path.join(vroot, 'versions', 'id_unit', 'v001'); fs.mkdirSync(vdir, { recursive: true });
  const rd = (f) => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : ''), side = (x) => file.replace('.kiln.js', x);
  const h = createHash('sha1').update(rd(file) + '\0' + rd(side('.tweaks.json')) + ['.options.json', '.break.json', '.rig.json'].map((x) => rd(side(x)) && '\0' + rd(side(x))).join('')).digest('hex').slice(0, 12);
  fs.writeFileSync(path.join(vdir, 'meta.json'), JSON.stringify({ n: 1, hash: h }));
  const old = process.env.KILN_VERSIONS_ROOT; process.env.KILN_VERSIONS_ROOT = vroot;
  try {
    const saved = (await contractOf(file)).contract.asset;
    assert.deepEqual([saved.version, saved.versionNote], ['1', undefined]);
    fs.appendFileSync(file, '\n// changed after saving\n');
    const after = (await contractOf(file)).contract.asset;
    assert.deepEqual([after.version, after.versionNote], [null, 'unsaved changes since version 1']);
    assert.deepEqual(validateContract((await contractOf(file)).contract).problems, []);
  } finally { if (old === undefined) delete process.env.KILN_VERSIONS_ROOT; else process.env.KILN_VERSIONS_ROOT = old; }
});

test('collision: declared when meta.collision says so, else a box; a person-class or rigged asset gets a capsule', async () => {
  const box = (await fromSource(`export const meta = { name: 'col_box', budget: 1000, placeholder: true };\nexport default ({ box, part }) => [part('a', box(2, 1, 1))];`)).contract.collision;
  assert.deepEqual(box, { shape: 'box', size: [2, 1, 1], centre: [0, 0.5, 0], intent: 'static', source: 'derived', note: box.note }); assert.match(box.note, /^derived/);
  const person = (await fromSource(`export const meta = { name: 'col_person', budget: 1000, placeholder: true, scaleClass: 'person' };\nexport default ({ box, part }) => [part('a', box(0.6, 1.8, 0.4))];`)).contract.collision;
  assert.deepEqual([person.shape, person.size, person.intent, person.source], ['capsule', { radius: 0.3, height: 1.8 }, 'character', 'derived']);
  const declared = (await fromSource(`export const meta = { name: 'col_decl', budget: 1000, placeholder: true, collision: { shape: 'sphere', size: 0.5, intent: 'trigger' } };\nexport default ({ box, part }) => [part('a', box(1, 1, 1))];`)).contract;
  assert.deepEqual([declared.collision.shape, declared.collision.size, declared.collision.intent, declared.collision.source], ['sphere', 0.5, 'trigger', 'declared']);
  assert.deepEqual(validateContract(declared).problems, []);
});

test('provenance: hashes and ids only; prompt text only with contract.includePrompt: true', async () => {
  // A kiln folder of its own: a library entry with a prompt and a brief, and an evidence store with one review.
  const root = path.join(tmp.dir, 'prov_root'); fs.mkdirSync(path.join(root, 'jobs'), { recursive: true });
  const prompt = 'A small red crate with brass corners for the dock level';
  fs.writeFileSync(path.join(root, 'library.json'), JSON.stringify({ items: { prov_unit: { prompt, brief: 'SUCCESS: a crate', batch: 'b1' } }, batches: [{ id: 'b1', style: { preset: 'toon' } }] }));
  fs.writeFileSync(path.join(root, 'jobs', 'reviews.jsonl'), JSON.stringify({ type: 'review', assetId: 'prov_unit', jobId: 'j123', builderModel: 'claude-opus-5-5', criticModel: 'claude-fable-5-2', lessonSet: 'static-2026-12-04' }) + '\n');
  const { built } = await fromSource(`export const meta = { name: 'prov_unit', budget: 1000, placeholder: true };\nexport default ({ box, part }) => [part('a', box(1, 1, 1))];`, 'prov_unit');
  const jobs = process.env.KILN_JOBS_DIR; delete process.env.KILN_JOBS_DIR;
  try {
    const plain = makeContract(built, check(built), { root, config: {} }), off = makeContract(built, check(built), { root, config: { contract: { includePrompt: false } } });
    const sha = (t) => (import('node:crypto')).then((c) => c.createHash('sha256').update(t).digest('hex'));
    assert.deepEqual({ ...plain.provenance, note: undefined }, { brief: await sha('SUCCESS: a crate'), style: { preset: 'toon' }, lessonSet: 'static-2026-12-04', models: { builder: 'claude-opus-5-5', critic: 'claude-fable-5-2' }, job: 'j123', promptHash: await sha(prompt), note: undefined });
    for (const c of [plain, off]) assert.ok(!JSON.stringify(c).includes(prompt.slice(0, 20)), 'no prompt text by default, nor with includePrompt: false');
    assert.equal(makeContract(built, check(built), { root, config: { contract: { includePrompt: true } } }).provenance.prompt, prompt);
    assert.deepEqual(validateContract(plain).problems, []);
    const none = makeContract(built, check(built), { root: path.join(tmp.dir, 'empty_root'), config: {} }).provenance;
    assert.deepEqual([none.brief, none.style, none.models, none.job, none.promptHash], [null, null, null, null, null], 'unknown is null');
  } finally { if (jobs !== undefined) process.env.KILN_JOBS_DIR = jobs; }
});

test('licence: no licence is chosen or implied; third-party rows only when the build drew on them and they exist in the manifest', async () => {
  const { built } = await fromSource(`export const meta = { name: 'lic_unit', budget: 1000, placeholder: true };\nexport default ({ box, part }) => [part('a', box(1, 1, 1))];`);
  const c = makeContract(built, check(built), { thirdParty: ['kaykit-adventurers-1.0', 'not-a-row'] });
  assert.deepEqual([c.licence.output, c.licence.thirdParty], [LICENCE_OUTPUT, ['kaykit-adventurers-1.0']]);
  assert.equal(LICENCE_OUTPUT, 'none set for this asset (Kiln\'s own Apache-2.0 licence does not decide it; see LICENSE)');
  assert.deepEqual(makeContract(built, check(built)).licence.thirdParty, []);
});

test('states, anchors, materials, breakable and lods carry their version 2 fields', async () => {
  const { contract: c } = await fromSource(`export const meta = { name: 'v2_unit', budget: 20000, detail: 'high', transitions: { closed: ['open'], open: ['closed', 'lit'] } };
export const states = { closed: {}, open: { joints: { lid: 1 } }, lit: { glow: { lamp: 1 } } };
export const breakable = { material: 'wood', pieces: 6 };
export default ({ box, sphere, part, anchor }) => [
  part('body', box(1, 1, 1), { swatch: 'wood' }),
  part('lid', box(1, 0.2, 1).at(0, 1, 0), { swatch: 'wood', joint: { type: 'hinge', pivot: [0, 1, -0.5], axis: [1, 0, 0], range: [0, -100] } }),
  part('lamp', sphere(0.1, { seg: 24 }).at(0.6, 0.5, 0), { swatch: 'yellow', finish: 'glow' }),
  anchor('handle', [0, 1.25, 0], { rot: [0, 90, 0], use: 'grip', accepts: ['hand_right'] }),
];`);
  assert.deepEqual(validateContract(c).problems, []); agree(c);
  assert.deepEqual(c.states.map((s) => [s.state, s.transitions]), [['closed', ['open']], ['open', ['closed', 'lit']], ['lit', ['closed', 'open']]], 'declared where given, any other state where not');
  assert.deepEqual(c.anchors[0].attach, { bone: null, facing: [1, 0, 0], use: 'grip', accepts: ['hand_right'], note: c.anchors[0].attach.note });
  assert.deepEqual(c.materials.map((m) => [m.name, m.parts, m.palette]), [['kiln_standard', ['body', 'lid'], true], ['kiln_glow', ['lamp'], true]]);
  assert.equal(c.breakable.pieceList.length, c.breakable.pieces); assert.equal(c.breakable.nodes.scene, 'kiln_pieces');
  assert.ok(c.breakable.pieceList.every((p) => p.node === 'piece_' + p.i && typeof p.material === 'string'));
  assert.deepEqual(c.lods.levels.map((l) => [l.level, l.scene]), [[1, 'kiln_lod1'], [2, 'kiln_lod2']]); assert.match(c.lods.note, /no switch distances/);
  assert.deepEqual(Object.keys(c).filter((k) => V2_KEYS.includes(k)), ['contractVersion', 'asset', 'lods', 'materials', 'collision', 'provenance', 'licence']);
  assert.deepEqual(Object.keys(orderContract({ licence: 1, kiln: 1, rig: 1, asset: 1 })), ['kiln', 'rig', 'asset', 'licence']);
  assert.equal(collisionOf({ bounds: { getSize: (v) => v.set(1, 2, 1), getCenter: (v) => v.set(0, 1, 0) }, meta: {} }, { rigged: true }).shape, 'capsule');
});

test('kiln build: --contract-rig adds the rig block; a contract that breaks the schema fails the build with the field\'s path', async () => {
  const { spawnSync } = await import('node:child_process');
  const out = path.join(tmp.dir, 'cli'); fs.mkdirSync(out, { recursive: true });
  const kiln = (...a) => spawnSync(process.execPath, [path.join(ROOT, 'bin', 'kiln.js'), 'build', ...a, '--no-sheet'], { encoding: 'utf8', env: { ...process.env, KILN_OUT_DIR: out } });
  const rigged = kiln('kit_gob', '--contract-rig');
  assert.equal(rigged.status, 0, rigged.stdout + rigged.stderr);
  const c = JSON.parse(fs.readFileSync(path.join(out, 'kit_gob.contract.json'), 'utf8'));
  assert.ok(c.rig && c.rig.bones.length > 10 && c.collision.shape === 'capsule'); assert.deepEqual(validateContract(c).problems, []);
  const bad = writeAsset(tmp.dir, `export const meta = { name: 'bad_contract', budget: 1000, placeholder: true, collision: { shape: 'box', size: 'big' } };\nexport default ({ box, part }) => [part('a', box(1, 1, 1))];`, 'bad_contract');
  const fail = kiln(bad);
  assert.equal(fail.status, 1); assert.match(fail.stdout, /ERROR defect export_invalid -: contract \/collision\/size: does not match any allowed form/);
  // the --rig build goes through the same gate
  const rigSrc = fs.readFileSync(path.join(ROOT, 'test', 'fixtures', 'contract-v1', 'src', 'par_rig.kiln.js'), 'utf8').replace("name: 'par_rig', budget: 5000,", "name: 'bad_rig', budget: 5000, collision: { shape: 'box', size: 'big' },");
  const badRig = writeAsset(tmp.dir, rigSrc, 'bad_rig'), rf = kiln(badRig, '--rig');
  assert.equal(rf.status, 1, rf.stdout); assert.match(rf.stdout, /ERROR defect export_invalid -: contract \/collision\/size: does not match any allowed form/);
});

test('cross-check: ajv (installed with the MCP SDK) agrees with src/contract-schema.js on the documents above', (t) => {
  if (!ajv) { t.skip('ajv is not installed; the cross-check did not run'); return; }
  assert.equal(typeof ajv, 'function');
});

test('parity with commit 6159b3c beyond the goldens: effects, a state with its own model, a breakable with pieces, a rigged character', async () => {
  const { spawnSync } = await import('node:child_process');
  const dir = path.join(tmp.dir, 'parity'), out = path.join(dir, 'out'); fs.mkdirSync(out, { recursive: true });
  const fx = path.join(ROOT, 'test', 'fixtures', 'contract-v1');
  for (const f of fs.readdirSync(path.join(fx, 'src'))) fs.copyFileSync(path.join(fx, 'src', f), path.join(dir, f));
  const kiln = (...a) => spawnSync(process.execPath, [path.join(ROOT, 'bin', 'kiln.js'), 'build', ...a, '--no-sheet'], { encoding: 'utf8', env: { ...process.env, KILN_OUT_DIR: out } });
  for (const [src, flag, json] of [['par_fx_states', null, 'par_fx_states.contract.json'], ['par_break', null, 'par_break.contract.json'], ['par_rig', '--rig', 'par_rig.rig.contract.json']]) {
    const r = kiln(path.join(dir, src + '.kiln.js'), ...(flag ? [flag] : [])); assert.equal(r.status, 0, r.stdout + r.stderr);
    const now = JSON.parse(fs.readFileSync(path.join(out, json), 'utf8')), base = JSON.parse(fs.readFileSync(path.join(fx, json), 'utf8'));
    assert.deepEqual(validateContract(now).problems, [], json);
    assert.deepEqual(withoutV2(now), base, `${json}: version 1's fields, unchanged`);
    if (now.effects.length) { const e = JSON.parse(JSON.stringify(now)); delete e.effects[0].on; assert.ok(validateContract(e).problems.includes('/effects/0/on: missing'), 'effects[].on is required'); }
    assert.deepEqual(Object.keys(now).slice(0, Object.keys(base).length), Object.keys(base), `${json}: in their order`);
  }
  const st = JSON.parse(fs.readFileSync(path.join(fx, 'par_fx_states.contract.json'), 'utf8'));
  assert.ok(st.effects.length === 2 && st.states.some((s) => s.model), 'the fixture really has effects and a state model');
  assert.ok(JSON.parse(fs.readFileSync(path.join(fx, 'par_break.contract.json'), 'utf8')).breakable.pieces > 1);
});

test('the contract gate: its own gate wins over export_invalid; --rig builds go through it; an unknown collision shape is a warning and a defect', async () => {
  const { gateReport, contractGate, normaliseGates } = await import('../src/gates.js');
  const { built, contract } = await fromSource(`export const meta = { name: 'gate_c', budget: 1000, placeholder: true, collision: { shape: 'blob' } };\nexport default ({ box, part }) => [part('a', box(1, 1, 1))];`);
  const bad = { ...contract }; delete bad.licence;
  // quieting mesh findings with export_invalid: warn does not let an invalid contract through
  assert.equal(contractGate(bad, normaliseGates({ export_invalid: 'warn' })).errors.length, 1);
  assert.equal(contractGate(bad, normaliseGates({ export_invalid: 'warn', contract: 'warn' })).errors.length, 0, 'relaxing it on purpose: "contract": "warn"');
  const rep = gateReport(built, { ...check(built), errors: [], warnings: [] }, { gates: normaliseGates({}), contract: bad });
  assert.ok(rep.errors.some((e) => /contract \/licence: missing/.test(e)), 'the object handed to the gate is the one validated');
  assert.ok(rep.warnings.some((w) => /meta\.collision: shape "blob" is not/.test(w)), 'a warning');
  const d = rep.defects.find((x) => x.check === 'collision'); assert.ok(d && d.code === 'export_invalid');
  assert.ok(!rep.printLines.some((l) => /defect export_invalid -: meta\.collision/.test(l)), 'printed once, as the warning');
  assert.equal(contract.collision.shape, 'box');
  // plain and rig contracts of one character agree on the collision proxy (same facts: the asset's rig)
  const { contract: plain } = await contractOf(assetSource('kit_gob'));
  assert.equal(plain.collision.shape, 'capsule', 'kit_gob declares a rig, so its plain contract has the capsule its rig contract has');
});
