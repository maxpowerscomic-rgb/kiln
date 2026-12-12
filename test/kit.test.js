// Kits (src/kit.js, kits/*.kit.json): the kit file is validated, every rule is caught on a member built from a string that breaks it
// (and a clean kit passes), and the real dungeon kit passes with all six members.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { validateKit, loadKit, listKits, checkKit, checkJoints, kitTable, KITS_DIR } from '../src/kit.js';
import { tempDir, ROOT } from './helpers.js';

const tmp = tempDir('kiln-kit-');
after(tmp.done);

// ---- a tiny kit and members that satisfy it; each wrong member below changes one thing -------------------------------------------
const KIT = () => ({
  id: 'tiny', title: 'Tiny kit', style: 'low-poly', detail: 'game', scaleClass: 'prop', grid: 2,
  measurements: { wallHeight: 3, wallThickness: 0.5, floorThickness: 0.2 }, maxTriangles: 100,
  palette: ['stone', 'stone_dark', 'wood'],
  vocabulary: { naming: 'snake_case', sides: ['_left', '_right'], stems: ['slab', 'body', 'cap', 'plank'] },
  origin: 'base-centre',
  connectors: { pattern: '^(snap_(n|e|s|w)|mount(_[a-z0-9_]+)?)$', onGrid: 'snap_' },
  roles: {
    floor: { grid: ['x', 'z'], height: 'floorThickness', connectors: ['snap_n', 'snap_e'] },
    wall: { grid: ['x'], height: 'wallHeight', thickness: 'wallThickness', joint: true, connectors: ['snap_w', 'snap_e'] },
    corner: { thickness: 'wallThickness', joint: true, connectors: ['snap_e'] },
  },
  members: [{ asset: 'k_floor', role: 'floor' }, { asset: 'k_wall', role: 'wall' }, { asset: 'k_corner', role: 'corner' }],
});
const SRC = {
  k_floor: (o = {}) => `export const meta = { name: 'k_floor', budget: 200, scaleClass: 'prop'${o.meta || ''} };
export default ({ box, part, anchor }) => [part('slab', box(${o.w ?? 2}, 0.2, 2).at(0, ${o.y ?? 0}, 0), { swatch: '${o.swatch ?? 'stone'}' }), ${o.extraPart || ''}
  anchor('snap_n', [0, 0.2, -1]), ${o.noE ? '' : `anchor('snap_e', [${o.eX ?? 1}, 0.2, 0]),`} ${o.extraAnchor || ''}];`,
  k_wall: (o = {}) => `export const meta = { name: 'k_wall', budget: 300, scaleClass: 'prop'${o.meta || ''} };
export default ({ box, sphere, part, anchor }) => [part('${o.part ?? 'body'}', box(${o.w ?? 2}, ${o.h ?? 3}, 0.5).at(0, ${o.y ?? 0}, 0), { swatch: 'stone' }), ${o.extraPart ? o.extraPart + ',' : ''}
  anchor('snap_w', [-1, 0, 0]), anchor('snap_e', [${o.eX ?? 1}, ${o.eY ?? 0}, 0])];`,
  k_corner: (o = {}) => `export const meta = { name: 'k_corner', budget: 300, scaleClass: 'prop' };
export default ({ box, part, anchor }) => [part('body', box(1.25, ${o.h ?? 3}, 0.5).at(0.375, 0, 0), { swatch: 'stone' }), anchor('snap_e', [1, ${o.eY ?? 0}, 0])];`,
};
/** Write the three members into a fresh folder, with `over[name]` replacing a member's source; returns the folder. */
let n = 0;
function assets(over = {}, opts = {}) {
  const dir = path.join(tmp.dir, 'a' + ++n); fs.mkdirSync(dir);
  for (const k of Object.keys(SRC)) fs.writeFileSync(path.join(dir, k + '.kiln.js'), over[k] ?? SRC[k](opts[k]));
  return dir;
}
const run = async (over, opts, kit = KIT()) => checkKit(kit, { assetsDir: assets(over, opts) });
const checks = (res) => res.defects.map((d) => d.check);
const only = async (over, opts, check, code, kit) => {
  const res = await run(over, opts, kit);
  assert.ok(checks(res).includes(check), `${check} expected, got ${JSON.stringify(res.defects.map((d) => [d.check, d.evidence]))}`);
  assert.ok(res.defects.some((d) => d.check === check && d.code === code), `code ${code} for ${check}`);
  assert.equal(res.ok, false);
  return res;
};

test('kit file: the dungeon kit is valid; a kit missing fields or with bad values is not', () => {
  assert.deepEqual(validateKit(loadKit('dungeon')), []);
  assert.deepEqual(validateKit(KIT()), []);
  assert.ok(listKits().includes('dungeon'));
  const bad = (mut, re) => { const k = KIT(); mut(k); assert.ok(validateKit(k).some((p) => re.test(p)), `${re}: ${validateKit(k)}`); };
  bad((k) => delete k.grid, /missing field grid/); bad((k) => (k.style = 'cartoon'), /style must be a preset/); bad((k) => (k.detail = 'ultra'), /detail must be/);
  bad((k) => (k.grid = -2), /grid must be/); bad((k) => (k.origin = 'middle'), /origin must be/); bad((k) => (k.palette = []), /palette is a list/);
  bad((k) => (k.members[0].role = 'tower'), /role "tower" has no entry/); bad((k) => (k.members = []), /has members/); bad((k) => k.members.push(k.members[0]), /twice/);
  bad((k) => (k.connectors.pattern = '('), /regular expression/); bad((k) => delete k.connectors.onGrid, /onGrid/); bad((k) => (k.vocabulary.naming = 'camel'), /vocabulary is/);
  bad((k) => (k.roles.wall.height = 'wallTallness'), /measurement "wallTallness"/); bad((k) => (k.id = 'Tiny Kit'), /id must be/);
  assert.throws(() => loadKit('nope'), /no kit "nope"/);
});

test('checkKit: a clean kit passes, and nothing is written to out/', async () => {
  const outBefore = fs.existsSync(path.join(ROOT, 'out')) ? fs.readdirSync(path.join(ROOT, 'out')).length : 0;
  const res = await run();
  assert.deepEqual(res.defects, [], JSON.stringify(res.defects.map((d) => d.evidence))); assert.equal(res.ok, true);
  assert.deepEqual(res.members.map((m) => [m.asset, m.role, m.facts.triangles]), [['k_floor', 'floor', 12], ['k_wall', 'wall', 12], ['k_corner', 'corner', 12]]);
  assert.match(kitTable(res), /every rule holds/);
  assert.equal(fs.existsSync(path.join(ROOT, 'out')) ? fs.readdirSync(path.join(ROOT, 'out')).length : 0, outBefore);
});

test('checkKit: each rule catches a member that breaks it (defects in the stage 3 shape, existing codes only)', async () => {
  await only({ k_floor: SRC.k_floor({ w: 1.8 }) }, {}, 'kit_grid', 'scale_wrong');                                        // size not a multiple of the grid
  await only({ k_wall: SRC.k_wall({ h: 2.5 }) }, {}, 'kit_measurement', 'scale_wrong');                                    // a wall that is not wallHeight tall
  await only({ k_wall: SRC.k_wall({ y: 0.5 }) }, {}, 'kit_origin', 'scale_wrong');                                         // base not on y = 0
  await only({ k_wall: SRC.k_wall({ part: 'banana' }) }, {}, 'kit_vocabulary', 'missing_named_part');                      // a part name outside the vocabulary
  await only({ k_floor: SRC.k_floor({ swatch: 'red' }) }, {}, 'kit_palette', 'material_finish_wrong');                     // a swatch outside the palette
  await only({ k_floor: SRC.k_floor({ meta: ", style: 'toon'" }) }, {}, 'kit_style', 'material_finish_wrong');             // a different style
  await only({ k_floor: SRC.k_floor({ meta: ", detail: 'high'" }) }, {}, 'kit_detail', 'material_finish_wrong');           // a different detail tier
  await only({ k_floor: SRC.k_floor({ noE: true }) }, {}, 'kit_connector', 'anchor_missing');                              // a missing connector
  await only({ k_floor: SRC.k_floor({ eX: 0.9 }) }, {}, 'kit_connector_grid', 'anchor_missing');                           // a connector off the grid lines
  await only({ k_floor: SRC.k_floor({ extraAnchor: "anchor('snapx', [0, 0, 0])" }) }, {}, 'kit_connector_name', 'anchor_missing');   // a connector named outside the rule
  // two members whose connectors cannot meet: a corner of another height than the wall (the corner role has no height of its own here)
  await only({ k_corner: SRC.k_corner({ h: 2.5 }) }, {}, 'kit_joint', 'scale_wrong');
  await only({ k_corner: SRC.k_corner({ eY: 0.2 }) }, {}, 'kit_joint', 'anchor_missing');                                // connectors at different heights
  await only({ k_wall: SRC.k_wall({ extraPart: "part('cap', sphere(0.5, { seg: 64 }).at(0, 3, 0), { swatch: 'stone' })" }) }, {}, 'kit_budget', 'budget_exceeded');   // over the kit's triangle cap
  await only({ k_wall: 'export default () => { throw new Error("boom"); };' }, {}, 'kit_build', 'export_invalid');
  const noFile = assets(); fs.rmSync(path.join(noFile, 'k_wall.kiln.js'));
  assert.ok(checks(await checkKit(KIT(), { assetsDir: noFile })).includes('kit_build'));
  // every defect has the stage 3 fields and a known code; the member is in its scope
  const res = await run({ k_wall: SRC.k_wall({ h: 2.5 }) });
  for (const d of res.defects) { assert.ok(d.code && d.severity && d.evidence && d.check && d.source === 'check'); assert.deepEqual(Object.keys(d.scope).sort(), ['member', 'role']); }
});

test('checkJoints: triangle budgets more than four times apart for one role are reported', () => {
  const kit = { ...KIT(), members: [{ asset: 'a', role: 'wall' }, { asset: 'b', role: 'wall' }], roles: { wall: { joint: false } } };
  const f = (t) => ({ triangles: t, size: [2, 3, 0.5], min: [-1, 0, -0.25], anchors: [] });
  assert.deepEqual(checkJoints(kit, new Map([['a', f(100)], ['b', f(380)]])), []);
  const out = checkJoints(kit, new Map([['a', f(100)], ['b', f(500)]]));
  assert.deepEqual(out.map((d) => [d.check, d.code, d.asset]), [['kit_budget', 'budget_exceeded', 'b']]);
});

test('kiln kit check: a table per member, exit 0 when every rule holds, exit 1 when one is broken', () => {
  const run = (args) => spawnSync(process.execPath, [path.join(ROOT, 'bin', 'kiln.js'), ...args], { cwd: ROOT, encoding: 'utf8' });
  const ok = run(['kit', 'check', 'dungeon']);
  assert.equal(ok.status, 0, ok.stdout + ok.stderr); assert.match(ok.stdout, /dk_wall_door\s+door\s+\d+/); assert.match(ok.stdout, /every rule holds/);
  const wrong = loadKit('dungeon'); wrong.measurements.wallHeight = 2.5; const f = path.join(tmp.dir, 'wrong.kit.json'); fs.writeFileSync(f, JSON.stringify(wrong));
  const bad = run(['kit', 'check', f]);
  assert.equal(bad.status, 1); assert.match(bad.stdout, /kit_measurement/); assert.match(bad.stdout, /rules? broken/);
  assert.match(run(['kit', 'list']).stdout, /dungeon\s+Dungeon kit/);
});

test('the dungeon kit: all six members pass every rule, build clean, stay small and pass the stage 3 gates (no fail)', async () => {
  const kit = loadKit('dungeon'), res = await checkKit(kit);
  assert.deepEqual(res.defects.map((d) => `${d.scope.member}: ${d.check}`), []); assert.equal(res.ok, true);
  assert.deepEqual(res.members.map((m) => m.asset), ['dk_floor', 'dk_wall', 'dk_wall_door', 'dk_corner', 'dk_pillar', 'dk_torch']);
  const { buildAsset } = await import('../src/build.js'), { check } = await import('../src/check.js'), { gateReport } = await import('../src/gates.js'), { makeContract } = await import('../src/contract.js');
  for (const m of kit.members) {
    const built = await buildAsset(path.join(ROOT, 'assets', m.asset + '.kiln.js'), { timeline: false, breakable: false }), rep = gateReport(built, check(built), { makeContract });
    assert.deepEqual(rep.errors, [], m.asset); assert.ok(rep.tris <= 600, `${m.asset} has ${rep.tris} triangles`);
    assert.deepEqual(rep.defects.filter((d) => d.gate === 'fail'), [], m.asset);
    assert.ok(Object.keys(built.options.defs).length >= 2 || m.asset === 'dk_pillar', `${m.asset} has options`);
    assert.ok(built.parts.length >= 3, `${m.asset} has real depth: ${built.parts.length} parts`);
  }
  // the door has its joint and the open state; the torch its fire and the anchor it mounts by
  const door = await buildAsset(path.join(ROOT, 'assets', 'dk_wall_door.kiln.js'), { timeline: false }), torch = await buildAsset(path.join(ROOT, 'assets', 'dk_torch.kiln.js'), { timeline: false });
  assert.ok(door.parts.find((p) => p.name === 'door').joint.type === 'hinge' && door.states.open.joints.door === 1);
  assert.deepEqual([torch.effects.map((e) => e.type), torch.anchors.map((a) => a.name)], [['fire'], ['mount']]);
});
