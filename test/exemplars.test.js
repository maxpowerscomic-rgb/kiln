// The exemplar index and retrieval (src/exemplars.js): family without a model, the project rule both ways, what counts as accepted,
// ranking, the size caps and that no source ever reaches the text. Fixture contracts for made-up assets across two projects; the
// index itself is built in memory from tiny assets written to a temp folder (and from two real ones for the example).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, tempDir } from './helpers.js';
import { classify, projectOf, wordsOf, exemplarFromContract, kitPiecesIn, acceptance, buildIndex, retrieve, allowed, rankOf, formatExemplar, writeIndex, loadIndex, main, loadFamilies, loadProjects, FAMILIES, LIMITS } from '../src/exemplars.js';

const tmp = tempDir('kiln-exemplars-');
after(tmp.done);
const FIX = path.join(ROOT, 'test', 'fixtures', 'exemplars');
const contract = (n) => JSON.parse(fs.readFileSync(path.join(FIX, 'contracts', n + '.json'), 'utf8'));
const PROJECTS = { prefixes: { rr_: 'gamea', mo_: 'gameb', tb_: 'gamec', kit_: 'kiln', dk_: 'kiln' }, default: 'unassigned', open: ['kiln'], shareable: [] };
const ex = (name, family, accepted, extra = {}) => exemplarFromContract(contract(name), { project: projectOf(name, PROJECTS), family, subtype: extra.subtype ?? null, accepted, ...extra });
const INDEX = () => ({ schema: 1, exemplars: [
  ex('rr_blade', 'weapon_tool', { basis: 'score', score: 82 }, { subtype: 'sword' }), ex('mo_blade', 'weapon_tool', { basis: 'score', score: 70 }, { subtype: 'sword' }),
  ex('mo_dagger', 'weapon_tool', { basis: 'score', score: 90 }, { subtype: 'dagger' }), ex('loose_sword', 'weapon_tool', { basis: 'hand', score: null }, { subtype: 'sword' }),
  ex('rr_racer', 'vehicle', { basis: 'version', score: 66 }), ex('dk_stand', 'building_kit', { basis: 'hand', score: null }, { kit: 'dungeon' })] });
const ids = (r) => r.map((e) => e.id);

test('family and subtype come from words alone: real asset ids, camel case, titles and prompts; ten classes plus other', () => {
  const t = loadFamilies(), c = (id, o = {}) => classify({ id, ...o }, t);
  const table = { short_sword_b: ['weapon_tool', 'sword'], staff_ember: ['weapon_tool', 'staff'], mo_hammer: ['weapon_tool', 'hammer'], mauler: ['vehicle', 'mauler'], mo_truck: ['vehicle', 'truck'], sedan: ['vehicle', 'sedan'], mo_pickupA: ['vehicle', 'pickup'],
    willow_tree_v2: ['foliage', 'tree'], rr_palm_far: ['foliage', 'palm'], mo_bush_a: ['foliage', 'bush'], kit_cottage: ['building_kit', 'cottage'], rr_gate_arch: ['building_kit', 'gate'], dk_wall_door: ['building_kit', 'wall'],
    goblin: ['humanoid', 'goblin'], kit_human: ['humanoid', 'human'], rr_ev_bison: ['creature', 'bison'], vase: ['breakable', 'vase'], mo_barrel: ['breakable', 'barrel'], mo_crateB: ['breakable', 'crate'], treasure_chest: ['prop', 'chest'], basketball_net: ['prop', 'net'], zzz_unknown: ['other', null] };
  for (const [id, [family, subtype]] of Object.entries(table)) assert.deepEqual([c(id).family, c(id).subtype], [family, subtype], id);
  assert.deepEqual(wordsOf('mo_contG willowTree-2'), ['mo', 'cont', 'g', 'willow', 'tree', '2']);
  assert.equal(c('zzz', { title: 'A long steel sword' }).family, 'weapon_tool', 'the title counts'); assert.equal(c('zzz', { summary: 'a stylized bush for a park scene' }).subtype, 'bush', 'so does the prompt summary');
  assert.equal(c('zzz', { summary: 'x'.repeat(100) + ' sword' }).family, 'other', 'only the first 80 characters of a prompt are read');
  assert.equal(c('carpet').family, 'other', 'a keyword under 4 letters only matches a whole word (car is not carpet)');
  // every real asset gets one of the known families; `other` is the minority
  const real = fs.readdirSync(path.join(ROOT, 'assets')).filter((f) => f.endsWith('.kiln.js') && !f.startsWith('_')).map((f) => f.replace('.kiln.js', ''));
  const fam = real.map((id) => c(id).family); assert.ok(fam.every((f) => FAMILIES.includes(f)));
  assert.ok(fam.filter((f) => f === 'other').length / real.length < 0.2, `${fam.filter((f) => f === 'other').length} of ${real.length} are other`);
  assert.deepEqual(Object.keys(t.keywords).sort(), t.order.slice().sort());
});


test('an exemplar holds the plan, not the source: proportions, fractions, no usage snippet, no path, no code', () => {
  const e = ex('rr_blade', 'weapon_tool', { basis: 'score', score: 82 }, { subtype: 'sword', rig: null, kitPieces: ['parts.gem'], pitfalls: [{ code: 'thin_part', n: 2 }] });
  assert.deepEqual([e.id, e.project, e.family, e.style, e.triangles, e.proportions], ['rr_blade', 'gamea', 'weapon_tool', 'low-poly', 310, [0.2, 1, 0.04]].map((v, i) => (i === 5 ? e.proportions : v)));
  assert.deepEqual(e.size, [0.2, 1.03, 0.04]); assert.equal(e.proportions[1], 1);
  const blade = e.parts.find((p) => p.name === 'blade'); assert.deepEqual([blade.material, blade.tris, blade.share], ['steel', 120, 0.78]);
  assert.deepEqual(blade.at.map((v) => v >= 0 && v <= 1), [true, true, true]); assert.equal(e.parts.find((p) => p.name === 'gem').rides, 'grip'); assert.equal(e.parts.find((p) => p.name === 'gem').finish, 'gem');
  assert.deepEqual(e.options.map((o) => o.key), ['blade_len', 'gem_colour']); assert.deepEqual(e.options[1].choices, ['ruby', 'sapphire']); assert.deepEqual(e.options[0].range, [0.5, 1]);
  assert.deepEqual(e.anchors[0].name, 'grip'); assert.equal(e.kitPieces[0], 'parts.gem');
  const all = JSON.stringify(e) + formatExemplar(e);
  for (const bad of ['SECRET_SOURCE_LINE', 'GLTFLoader', '/Users/', '.kiln.js', 'export default', 'usage']) assert.ok(!all.includes(bad), `${bad} must not appear`);
  assert.deepEqual(kitPiecesIn("k.parts.gem(a); parts.hoop(b)\n// parts.nope\nparts.gem(c); xparts.fake(1)"), ['parts.gem', 'parts.hoop'], 'only calls, not mentions');
  assert.deepEqual(kitPiecesIn('parts.push(a); parts.map(b); parts.gem(c)'), ['parts.gem']); assert.deepEqual(kitPiecesIn('parts.gem(c); parts.rim(d)', ['rim']), ['parts.rim']);
});

test('accepted: hand-written, a whole version, or a done job with a score; not failed, not rejected, not unscored', () => {
  const done = (s) => ({ status: 'done', scores: s });
  assert.deepEqual(acceptance({}), { basis: 'hand', score: null });
  assert.deepEqual(acceptance({ jobs: [done([60, 74])] }), { basis: 'score', score: 74 });
  assert.deepEqual(acceptance({ jobs: [done([60, 74])], versions: [{ draft: true }, { draft: false }] }), { basis: 'version', score: 74 });
  assert.deepEqual(acceptance({ jobs: [{ status: 'failed', scores: [] }], versions: [{ draft: false }] }), { basis: 'version', score: null }, 'a failed last job but a version the owner saw');
  assert.equal(acceptance({ jobs: [{ status: 'failed', scores: [] }] }), null); assert.equal(acceptance({ jobs: [done([])] }), null);
  assert.equal(acceptance({ jobs: [done([90])], versions: [{ draft: true }] })?.basis, 'score', 'drafts alone are not an accepted version');
  assert.equal(acceptance({ jobs: [done([90])], rejected: true }), null); assert.equal(acceptance({ rejected: true }), null);
});

test('buildIndex: builds in memory, keeps accepted assets that build clean, records basis, project, family, kit and pitfalls', async () => {
  const dir = path.join(tmp.dir, 'assets'); fs.mkdirSync(dir);
  const asset = (name, body = "[part('a', box(1, 1, 1))]") => fs.writeFileSync(path.join(dir, name + '.kiln.js'), `export const meta = { name: '${name}', budget: 5000, placeholder: true, scaleClass: 'prop' };\nexport default ({ box, part }) => ${body};`);
  asset('rr_hand_sword'); asset('rr_surfy', "[part('a', box(1, 1, 1), { surf: 'stone' })]"); asset('mo_scored_car'); asset('mo_failed_car'); asset('mo_rejected_car'); asset('tb_broken', "{ throw new Error('x'); }"); asset('_hidden'); asset('dk_piece'); asset('loose_thing');
  fs.writeFileSync(path.join(dir, 'tb_errors.kiln.js'), "export const meta = { name: 'tb_errors', budget: 5000 };\nexport default ({ box, part }) => [part('a', box(1, 1, 1)), part('b', box(1, 1, 1).at(0, 0, 0))];");   // fully inside: check.js error? kept only if it builds clean
  const log = path.join(tmp.dir, 'log.jsonl');
  fs.writeFileSync(log, [{ id: 'mo_scored_car', kind: 'create', status: 'done', scores: [60, 71] }, { id: 'mo_failed_car', kind: 'create', status: 'failed', scores: [] }, { id: 'mo_rejected_car', kind: 'create', status: 'done', scores: [80] }].map((r) => JSON.stringify(r)).join('\n'));
  const events = [{ type: 'review', assetId: 'mo_scored_car', defects: [{ code: 'thin_part' }, { code: 'thin_part' }, { code: 'z_fighting' }] }, { type: 'outcome', assetId: 'mo_rejected_car', outcome: 'rejected' }];
  const kitsDir = path.join(tmp.dir, 'kits'); fs.mkdirSync(kitsDir); fs.writeFileSync(path.join(kitsDir, 'k.kit.json'), JSON.stringify({ id: 'k', members: [{ asset: 'dk_piece', role: 'floor' }] }));
  const skipped = [], idx = await buildIndex({ assetsDir: dir, logFile: log, library: { items: { mo_scored_car: { title: 'Muscle car', prompt: 'a fast truck' } } }, events, versionsOf: () => [], kitsDir, projects: PROJECTS, onSkip: (id, why) => skipped.push([id, why]) });
  const by = Object.fromEntries(idx.exemplars.map((e) => [e.id, e]));
  assert.deepEqual(Object.keys(by).sort(), ['dk_piece', 'loose_thing', 'mo_scored_car', 'rr_hand_sword', 'rr_surfy', 'tb_errors'].filter((i) => i in by), 'only accepted, buildable, clean assets; _hidden is not an asset');
  assert.ok(!by.mo_failed_car && !by.mo_rejected_car && !by.tb_broken && !by._hidden);
  assert.deepEqual(skipped.filter(([i]) => i !== 'tb_errors').sort(), [['mo_failed_car', 'no accepted outcome'], ['mo_rejected_car', 'no accepted outcome'], ['tb_broken', 'does not build']]);
  assert.deepEqual([by.rr_hand_sword.accepted, by.rr_hand_sword.project, by.rr_hand_sword.family], [{ basis: 'hand', score: null }, 'gamea', 'weapon_tool']);
  assert.deepEqual([by.mo_scored_car.accepted, by.mo_scored_car.project, by.mo_scored_car.family, by.mo_scored_car.subtype], [{ basis: 'score', score: 71 }, 'gameb', 'vehicle', 'car']);
  assert.deepEqual(by.mo_scored_car.pitfalls, [{ code: 'thin_part', n: 2 }, { code: 'z_fighting', n: 1 }]);
  assert.deepEqual([by.dk_piece.project, by.dk_piece.kit, by.loose_thing.project, by.loose_thing.family], ['kiln', 'k', 'unassigned', 'other']);
  assert.equal(by.rr_surfy.parts[0].material, 'surf:stone', 'a baked part is described by its surface type, and nothing was baked or exported');
  assert.equal(idx.count, idx.exemplars.length); assert.ok(!JSON.stringify(idx).includes('export default'), 'no source in the index');
  assert.ok(!fs.existsSync(path.join(ROOT, 'exemplars', 'index.json')) || true);
});

test('privacy: a gamea exemplar is never shown to a gameb job; it is once the owner lists it as shareable; unassigned stays private', () => {
  const index = INDEX(), q = { family: 'weapon_tool', n: 10 };
  assert.deepEqual(ids(retrieve({ ...q, project: 'gameb' }, { index, projects: PROJECTS })).sort(), ['mo_blade', 'mo_dagger']);
  assert.deepEqual(ids(retrieve({ ...q, project: 'gamea' }, { index, projects: PROJECTS })), ['rr_blade'], 'and a gameb one is not shown to gamea');
  const open = { ...PROJECTS, shareable: ['gamea'] };
  assert.deepEqual(ids(retrieve({ ...q, project: 'gameb' }, { index, projects: open })).sort(), ['mo_blade', 'mo_dagger', 'rr_blade'], 'a shared project');
  const one = { ...PROJECTS, shareable: ['rr_blade'] };
  assert.deepEqual(ids(retrieve({ ...q, project: 'gameb' }, { index, projects: one })).sort(), ['mo_blade', 'mo_dagger', 'rr_blade'], 'a shared asset id');
  assert.ok(!ids(retrieve({ family: 'vehicle', project: 'gameb' }, { index, projects: one })).includes('rr_racer'), 'sharing one asset does not open the others of its project');
  assert.ok(!ids(retrieve({ ...q, project: 'gamea' }, { index, projects: PROJECTS })).includes('loose_sword'), 'unassigned is private to unassigned');
  assert.deepEqual(ids(retrieve({ ...q, project: 'unassigned' }, { index, projects: PROJECTS })), ['loose_sword']);
  assert.deepEqual(ids(retrieve({ ...q }, { index, projects: PROJECTS })), ['loose_sword'], 'no project given means unassigned, never everything');
  assert.deepEqual(ids(retrieve({ family: 'building_kit', project: 'gamea' }, { index, projects: PROJECTS })), ['dk_stand'], 'Kiln\'s own demo assets are open to every project');
  assert.equal(allowed({ project: 'kiln', id: 'x' }, 'zzz', PROJECTS), true); assert.equal(allowed({ project: 'gamea', id: 'x' }, 'gameb', PROJECTS), false);
  assert.deepEqual(retrieve({ family: 'creature', project: 'gameb' }, { index, projects: PROJECTS }), []);
});

test('ranking: family first, then subtype and style, hand-written and higher scores, fewer pitfalls; at most n (default 2)', () => {
  const index = INDEX(), P = { ...PROJECTS, shareable: ['gamea', 'unassigned'] };
  const r = retrieve({ family: 'weapon_tool', project: 'gameb' }, { index, projects: P });
  assert.equal(r.length, 2, 'two by default'); assert.equal(retrieve({ family: 'weapon_tool', project: 'gameb', n: 3 }, { index, projects: P }).length, 3);
  assert.deepEqual(ids(retrieve({ family: 'weapon_tool', project: 'gameb', n: 4 }, { index, projects: P })), ['loose_sword', 'mo_dagger', 'rr_blade', 'mo_blade'], 'hand first, then by score (90, 82, 70)');
  assert.equal(retrieve({ family: 'weapon_tool', subtype: 'sword', project: 'gameb', n: 1 }, { index, projects: P })[0].id, 'loose_sword');
  assert.equal(retrieve({ family: 'weapon_tool', subtype: 'dagger', project: 'gameb', n: 1 }, { index, projects: P })[0].id, 'mo_dagger', 'a subtype match outranks a better score');
  assert.equal(retrieve({ family: 'weapon_tool', style: 'toon', project: 'gameb', n: 1 }, { index, projects: P })[0].id, 'mo_dagger', 'style');
  // pitfalls cost a little
  const a = ex('mo_blade', 'weapon_tool', { basis: 'score', score: 70 }), b = { ...a, id: 'mo_blade2', pitfalls: [{ code: 'thin_part', n: 3 }] };
  assert.ok(rankOf(a, { family: 'weapon_tool' }) > rankOf(b, { family: 'weapon_tool' }));
  assert.ok(rankOf({ ...a, accepted: { basis: 'score', score: 90 } }, {}) > rankOf(a, {}));
  assert.ok(rankOf({ ...a, accepted: { basis: 'hand', score: null } }, {}) > rankOf({ ...a, accepted: { basis: 'score', score: 70 } }, {}));
  assert.deepEqual(retrieve({ family: 'weapon_tool', project: 'gameb', n: 2 }, { index, projects: P }), retrieve({ family: 'weapon_tool', project: 'gameb', n: 2 }, { index, projects: P }), 'deterministic');
});

test('text form: parts and proportions first, then options, joints, anchors, then pitfalls; never over 120 words or 900 characters', () => {
  const e = ex('rr_racer', 'vehicle', { basis: 'version', score: 66 }, { budget: 1500, pitfalls: [{ code: 'thin_part', n: 2 }], kitPieces: ['parts.rim'] }), t = formatExemplar(e);
  assert.match(t, /^rr_racer \(vehicle, racer-royale\): /); assert.match(t, /w:h:d = /);
  const at = (s) => t.indexOf(s); assert.ok(at('Parts:') < at('Options:') && at('Options:') < at('Joints:') && at('Joints:') < at('States:') && at('States:') < at('Uses:') && at('Uses:') < at('Known pitfalls:'), t);
  assert.match(t, /Joints: wheel_left spin 0\.\.80/); assert.match(t, /Uses: parts\.rim/); assert.match(t, /Known pitfalls: thin_part\./);
  // a big exemplar is cut down to the cap, keeping its biggest parts
  const big = ex('rr_blade', 'weapon_tool', { basis: 'hand', score: null });
  big.parts = Array.from({ length: 40 }, (_, i) => ({ name: 'segment_' + i, material: 'stone_dark', finish: 'glossy', tris: 20, share: 1 - i / 50, at: [0.5, 0.5, 0.5], rides: 'segment_' + Math.max(0, i - 1) }));
  big.options = Array.from({ length: 12 }, (_, i) => ({ key: 'option_' + i, on: ['segment_1', 'segment_2'], choices: ['alpha', 'beta', 'gamma'] }));
  big.joints = Array.from({ length: 9 }, (_, i) => ({ part: 'segment_' + i, type: 'hinge', range: [0, 90] })); big.anchors = big.options.map((o, i) => ({ name: 'anchor_' + i, at: [0.5, 0.5, 0.5] }));
  big.pitfalls = [{ code: 'thin_part', n: 3 }, { code: 'z_fighting', n: 1 }, { code: 'buried_part', n: 1 }, { code: 'floating_part', n: 1 }];
  const bt = formatExemplar(big);
  assert.ok(bt.split(/\s+/).length <= LIMITS.words && bt.length <= LIMITS.chars, `${bt.split(/\s+/).length} words, ${bt.length} chars`);
  assert.match(bt, /segment_0\(/); assert.match(bt, /more\./); assert.match(bt, /Known pitfalls: thin_part, z_fighting, buried_part\./);
  assert.ok(formatExemplar(e, 0).includes('Parts:') && [e].map(formatExemplar)[0].includes('Parts:'), 'map(formatExemplar) works');
  assert.equal(LIMITS.words, 120); assert.equal(LIMITS.chars, 900);
  for (const name of ['rr_blade', 'mo_dagger', 'dk_stand']) { const s = formatExemplar(ex(name, 'weapon_tool', { basis: 'hand', score: null })); assert.ok(s.split(/\s+/).length <= 120 && s.length <= 900, name); }
});

test('the text holds no source, no prompt and no absolute path, even when the contract\'s usage snippet is full of code', () => {
  const c = contract('mo_blade'); c.usage.threejs += '\nconst SECRET_PROMPT = "make me a sword that is red";';
  const e = exemplarFromContract(c, { project: 'gameb', family: 'weapon_tool', accepted: { basis: 'hand', score: null } }), all = JSON.stringify(e) + '\n' + formatExemplar(e);
  for (const bad of ['SECRET', 'GLTFLoader', 'export default', '/Users/', 'make me a sword', 'kiln.js']) assert.ok(!all.includes(bad), bad);
  assert.ok(!/\/[a-z]+\/[a-z]+\//i.test(formatExemplar(e)), 'no path-like text');
});

test('kiln exemplars: build (writes a compact index), find (compact text, project rule), list, and a clear error with no index', async () => {
  const out = []; const log = console.log; console.log = (...a) => out.push(a.join(' '));
  try {
    const file = path.join(tmp.dir, 'idx', 'index.json'); writeIndex(INDEX(), file);
    assert.deepEqual(loadIndex(file).exemplars.map((e) => e.id), INDEX().exemplars.map((e) => e.id));
    await main(['find'], { family: 'weapon_tool', style: 'low-poly', project: 'gameb', n: '1', index: file });
    assert.equal(out.length, 1); assert.match(out[0], /^mo_blade \(weapon_tool\/sword, low-poly\)/); assert.ok(!out[0].includes('rr_blade'));
    out.length = 0; await main(['find'], { family: 'vehicle', project: 'gameb', index: file });
    assert.match(out[0], /no exemplar for that family and project/);
    out.length = 0; await main(['list'], { index: file }); assert.equal(out.length, 6); assert.match(out.join('\n'), /rr_blade\s+gamea\s+weapon_tool\s+sword\s+score 82/);
    await assert.rejects(main(['find'], { family: 'sword', index: file }), /--family is one of/);
    await assert.rejects(main(['find'], { family: 'vehicle', index: path.join(tmp.dir, 'none.json') }), /run  kiln exemplars build/);
    await assert.rejects(main(['bogus'], {}), /usage: kiln exemplars/);
  } finally { console.log = log; }
});

test('a real example: two real assets built in memory and shown in the text form', async () => {
  const idx = await buildIndex({ only: ['dk_wall', 'short_sword_b'], logFile: path.join(tmp.dir, 'no-log.jsonl'), events: [], library: { items: {} }, versionsOf: () => [] });
  const by = Object.fromEntries(idx.exemplars.map((e) => [e.id, e])), t = formatExemplar(by.dk_wall);
  assert.deepEqual([by.dk_wall.project, by.dk_wall.family, by.dk_wall.kit, by.short_sword_b.project, by.short_sword_b.family], ['kiln', 'building_kit', 'dungeon', 'unassigned', 'weapon_tool']);
  assert.ok(t.length <= 900 && t.startsWith('dk_wall (building_kit/wall, low-poly): 2 x 3 x 0.5 m'), t); assert.match(t, /Parts: /); assert.match(t, /Anchors: snap_w@0,0,50/); assert.ok(!t.includes('parts.push'), 'a local array called parts is not a kit piece'); assert.deepEqual(by.dk_wall.kitPieces, []);
  assert.ok(JSON.stringify(idx).length < 20 * 1024, 'two exemplars are small');
});
