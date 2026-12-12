// Benchmark cases (bench/cases/*.json, bench/cases.js): every file is valid, all ten classes of spec A4 are covered,
// and the helpers that match a prompt to the log behave. No builds here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { loadCases, stylePresets, validateCase, validateSet, baselineFor, caseForPrompt, CLASSES, CASES_DIR, ROOT, promptHash } from '../bench/cases.js';

const cases = loadCases(), files = fs.readdirSync(CASES_DIR).filter((f) => f.endsWith('.json')).sort();
const log = fs.readFileSync(path.join(ROOT, 'test', 'fixtures', 'bench', 'log.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
const good = () => structuredClone(cases.find((c) => c.id === 'prop_treasure_chest'));

test('bench cases: there are 20, every one is valid, ids match file names, all ten classes are covered', () => {
  assert.equal(cases.length, 20);
  assert.deepEqual(validateSet(cases, files), []);
  assert.deepEqual(CLASSES, ['prop', 'weapon_tool', 'vehicle', 'foliage', 'building_kit', 'humanoid', 'creature', 'surface_decal', 'breakable', 'rigged_character']);
  for (const k of CLASSES) assert.ok(cases.filter((c) => c.class === k).length >= 1, k);
  assert.equal(new Set(cases.map((c) => promptHash(c.prompt))).size, 20, 'no two cases ask for the same thing');
});

test('bench cases: hand assets exist (or are named as skipped), and the rigged cases carry a rig requirement', () => {
  for (const c of cases) {
    if (!c.hand) continue;
    const f = c.hand.startsWith('surface:') ? `surfaces/${c.hand.slice(8)}.surface.kiln.js` : c.hand.startsWith('decals:') ? `surfaces/${c.hand.slice(7)}.decals.kiln.js` : `assets/${c.hand}.kiln.js`;
    // kit_human is added by another lane; every other hand asset is in the repository
    assert.ok(fs.existsSync(path.join(ROOT, f)) || c.hand === 'kit_human', `${c.id}: ${f}`);
  }
  for (const c of cases.filter((x) => x.class === 'rigged_character')) assert.ok(c.rig && c.rig.bones && Array.isArray(c.rig.clips), c.id);
  assert.ok(cases.find((c) => c.id === 'rigged_human').note.includes('skipped: asset not found'));
});

test('bench cases: the validator refuses a case with a missing class, a wrong class or the wrong shape', () => {
  assert.deepEqual(validateCase(good()), []);
  const noClass = good(); delete noClass.class;
  assert.ok(validateCase(noClass).some((p) => /missing field class/.test(p)));
  const wrong = good(); wrong.class = 'furniture';
  assert.ok(validateCase(wrong).some((p) => /class must be one of/.test(p)));
  for (const [k, v, re] of [['budget', -5, /budget/], ['scaleClass', 'huge', /scaleClass/], ['references', 'a.png', /references/], ['requiredParts', [1], /requiredParts/], ['rig', { bones: 'spine', clips: [] }, /rig must be/], ['hand', 'a/b', /hand must be/], ['baseline', { scores: [] }, /baseline/], ['id', 'Has Space', /id must be/], ['prompt', 'cube', /prompt/]]) {
    const c = good(); c[k] = v; assert.ok(validateCase(c).some((p) => re.test(p)), k);
  }
  const extra = good(); extra.colour = 'red'; assert.ok(validateCase(extra).some((p) => /unknown field/.test(p)));
  const rigless = cases.find((c) => c.class === 'rigged_character'); const r = structuredClone(rigless); r.rig = null;
  assert.ok(validateCase(r).some((p) => /needs a rig requirement/.test(p)));
});

test('bench cases: a set that lacks a class, repeats an id or has a stray file name is refused', () => {
  const lacking = cases.filter((c) => c.class !== 'creature');
  assert.deepEqual(validateSet(lacking).filter((p) => /no case for class/.test(p)), ['no case for class creature']);
  assert.ok(validateSet([...cases, cases[0]]).some((p) => /duplicate case id/.test(p)));
  assert.ok(validateSet(cases, files.map((f, i) => (i === 0 ? 'wrong.json' : f))).some((p) => /file wrong\.json holds case/.test(p)));
});

test('bench cases: baselines match on the first 120 characters of a create job\'s prompt (the log keeps no more)', () => {
  const b = baselineFor('A short sword in the house style: steel blade with a central groove, a brass crossguard, a leather-wrapped grip with wood grain showing at the ends, and a ruby pommel gem that glows faintly.', log);
  assert.deepEqual([b.assetId, b.scores, b.source], ['short_sword_b', [68], 'jobs/log.jsonl']);
  assert.equal(b.matchedOn, 'first 120 characters of the prompt');
  assert.equal(baselineFor('a weeping willow tree', log).scores.length, 4);
  assert.equal(baselineFor('a weeping willow tree  ', log).assetId, 'willow_tree', 'whitespace does not matter');
  assert.equal(baselineFor('a small oak tree', log), null);
  assert.equal(baselineFor('The sedan', log), null, 'review rows are not baselines');
  assert.equal(caseForPrompt('a weeping willow tree', cases), 'foliage_willow'); assert.equal(caseForPrompt('', cases), null);
  // a baseline written into a case file names the log as its source
  for (const c of cases.filter((x) => x.baseline)) assert.equal(c.baseline.source, 'jobs/log.jsonl');
  assert.ok(cases.filter((c) => c.baseline).length >= 4);
});

test('bench cases: every style is a preset a create job accepts (server/library.js chooseStyle takes { preset } from styles/)', () => {
  assert.deepEqual(stylePresets(), fs.readdirSync(path.join(ROOT, 'styles')).filter((f) => f.endsWith('.md')).map((f) => f.slice(0, -3)).sort());
  for (const c of cases) assert.ok(stylePresets().includes(c.style), `${c.id}: ${c.style}`);
  const c = good(); c.style = 'cartoon';
  assert.ok(validateCase(c).some((p) => /style must be a style preset/.test(p)));
  const lib = fs.readFileSync(path.join(ROOT, 'server', 'library.js'), 'utf8');
  assert.ok(lib.includes("if (s?.preset && listStyles().some((x) => x.id === s.preset)) return { preset: s.preset };"), 'chooseStyle still takes { preset }');
});
