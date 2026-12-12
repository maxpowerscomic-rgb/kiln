// MCP path rules (finding 9). Every input here must be refused before anything is read, built or written.
// Part 1 calls the rules in mcp/paths.js directly; part 2 calls the real tools through the MCP SDK over stdio,
// with KILN_MCP_ROOT pointing the server at a temp kiln folder. Nothing here touches assets/, out/, notes/ or
// versions/ of the real kiln folder; every symlink is made in the temp folder. No input reaches a build.
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { makePaths } from '../mcp/paths.js';

const KILN = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// tmp/ws is the workspace, tmp/ws/kiln the kiln folder, tmp/outside is beyond both.
let tmp, ws, root, outside, P;
const SECRET = 'outside the kiln folder: must never be read or overwritten\n';
const write = (f, s = '') => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, s); return f; };
const link = (target, at) => { fs.mkdirSync(path.dirname(at), { recursive: true }); fs.symlinkSync(target, at); return at; };

before(() => {
  tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'kiln-mcp-paths-')));
  ws = path.join(tmp, 'ws'); root = path.join(ws, 'kiln'); outside = path.join(tmp, 'outside');
  for (const d of ['assets', 'out', 'notes', 'versions']) fs.mkdirSync(path.join(root, d), { recursive: true });
  write(path.join(outside, 'secret.kiln.js'), SECRET);
  write(path.join(outside, 'secret.json'), '[{"text":"outside"}]');
  write(path.join(outside, 'model.glb'), 'glTF');
  write(path.join(outside, 'v001', 'source.kiln.js'), SECRET);
  write(path.join(outside, 'v001', 'meta.json'), '{"n":1}');
  write(path.join(ws, 'other', 'model.glb'), 'glTF');            // inside the workspace, outside the kiln folder: allowed for GLBs
  write(path.join(root, 'out', 'ok.glb'), 'glTF');
  write(path.join(root, 'assets', 'ok.kiln.js'), 'export const meta = { name: "ok" };\n');
  // The traps, all inside the temp kiln folder:
  link(path.join(outside, 'secret.kiln.js'), path.join(root, 'assets', 'evil.kiln.js'));           // asset source leads out
  link(path.join(outside, 'secret.json'), path.join(root, 'notes', 'evilnotes.json'));             // notes lead out
  write(path.join(root, 'assets', 'evilnotes.kiln.js'), 'export const meta = { name: "evilnotes" };\n');
  link(outside, path.join(root, 'versions', 'evilver'));                                           // whole version folder leads out
  write(path.join(root, 'assets', 'evilver.kiln.js'), 'export const meta = { name: "evilver" };\n');
  write(path.join(root, 'versions', 'evilsrc', 'v001', 'meta.json'), '{"n":1}');
  link(path.join(outside, 'v001', 'source.kiln.js'), path.join(root, 'versions', 'evilsrc', 'v001', 'source.kiln.js'));
  write(path.join(root, 'assets', 'evilsrc.kiln.js'), 'export const meta = { name: "evilsrc" };\n');
  link(path.join(outside, 'model.glb'), path.join(root, 'out', 'evilout.glb'));                    // built model leads out
  write(path.join(root, 'assets', 'evilout.kiln.js'), 'export const meta = { name: "evilout" };\n');
  link(path.join(outside, 'not-yet.kiln.js'), path.join(root, 'assets', 'dangling.kiln.js'));     // dangling: a write would land outside
  link(path.join(outside, 'model.glb'), path.join(ws, 'other', 'link-out.glb'));                   // GLB symlink in the workspace leading out
  link(path.join(outside, 'model.glb'), path.join(root, 'out', 'link-out.glb'));
  link(path.join(outside, 'model.glb'), path.join(root, 'out', 'compare.png'));                    // a fixed output file leads out
  // Build reports the server trusts too much if it is careless: a name that climbs out, a GLB outside the kiln folder.
  write(path.join(root, 'assets', 'badname.kiln.js'), 'export const meta = { name: "badname" };\n');
  write(path.join(root, 'out', 'badname.report.json'), JSON.stringify({ name: '../../escape', glb: path.join(root, 'out', 'ok.glb'), errors: [], tris: 1, budget: 1, parts: 1, size: [1, 1, 1] }));
  write(path.join(root, 'assets', 'badglb.kiln.js'), 'export const meta = { name: "badglb" };\n');
  write(path.join(root, 'out', 'badglb.report.json'), JSON.stringify({ name: 'badglb', glb: path.join(outside, 'model.glb'), errors: [], tris: 1, budget: 1, parts: 1, size: [1, 1, 1] }));
  P = makePaths(root);
});
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const unchanged = () => {
  assert.equal(fs.readFileSync(path.join(outside, 'secret.kiln.js'), 'utf8'), SECRET);
  assert.equal(fs.readFileSync(path.join(outside, 'v001', 'source.kiln.js'), 'utf8'), SECRET);
  assert.ok(fs.existsSync(path.join(outside, 'secret.json')));
  assert.ok(!fs.existsSync(path.join(outside, 'not-yet.kiln.js')));
};

describe('path rules (mcp/paths.js)', () => {
  test('asset names: slash, backslash, dots, empty and other non-names are refused', () => {
    for (const bad of ['a/b', 'a\\b', '', '.', '..', '../evil', '..\\evil', 'a.b', 'evil.kiln.js', '/etc/passwd', 'C:\\x', ' a', 'a ', 'a\0b', 'x'.repeat(65), null, undefined, 3, ['a']])
      assert.throws(() => P.assetName(bad), /Invalid asset name/, JSON.stringify(bad));
    for (const ok of ['barrel', 'tb_buddy', 'rr-rock_2', 'A', 'x'.repeat(64)]) assert.equal(P.assetName(ok), ok);
  });

  test('assetPath never leaves assets/', () => {
    assert.equal(P.assetPath('barrel'), path.join(root, 'assets', 'barrel.kiln.js'));
    assert.throws(() => P.assetPath('../out/x'), /Invalid asset name/);
  });

  test('a symlink that leads out of the kiln folder is refused for every per-asset file', () => {
    for (const [name, re] of [['evil', /evil\.kiln\.js leads outside/], ['evilnotes', /evilnotes\.json leads outside/], ['evilver', /versions.evilver leads outside/],
      ['evilsrc', /source\.kiln\.js leads outside/], ['evilout', /evilout\.glb leads outside/], ['dangling', /dangling\.kiln\.js leads outside/]]) {
      assert.throws(() => P.guardAsset(name), re, name);
      assert.throws(() => P.existingAsset(name), re, name);
    }
    assert.equal(P.guardAsset('ok'), 'ok');
    assert.equal(P.existingAsset('ok'), path.join(root, 'assets', 'ok.kiln.js'));
    assert.throws(() => P.existingAsset('missing'), /No asset "missing"/);
  });

  test('a kiln folder whose assets/ is itself a symlink out is refused', () => {
    const r2 = path.join(ws, 'kiln2'); fs.mkdirSync(r2);
    link(outside, path.join(r2, 'assets'));
    const P2 = makePaths(r2);
    assert.throws(() => P2.guardAsset('secret'), /leads outside/);
    assert.throws(() => P2.contained(path.join(r2, 'assets', 'new.kiln.js')), /leads outside/);   // a file not written yet
  });

  test('kilnFile: .., absolute paths outside and symlinks out are refused', () => {
    assert.equal(P.kilnFile('out/ok.glb'), path.join(root, 'out', 'ok.glb'));
    assert.equal(P.kilnFile(path.join(root, 'out', 'ok.glb')), path.join(root, 'out', 'ok.glb'));
    assert.throws(() => P.kilnFile('../other/model.glb'), /outside the kiln folder/);
    assert.throws(() => P.kilnFile('out/../../other/model.glb'), /outside the kiln folder/);
    assert.throws(() => P.kilnFile(path.join(outside, 'model.glb')), /outside the kiln folder/);
    assert.throws(() => P.kilnFile('out/link-out.glb'), /leads outside/);
    assert.throws(() => P.contained(path.join(root, 'out', 'compare.png')), /leads outside/);
  });

  test('GLB paths: inside the workspace only, symlinks included', () => {
    assert.equal(P.glbPath('out/ok.glb'), path.join(root, 'out', 'ok.glb'));
    assert.equal(P.glbPath(path.join(ws, 'other', 'model.glb')), path.join(ws, 'other', 'model.glb'));
    assert.equal(P.glbPath('../other/model.glb'), path.join(ws, 'other', 'model.glb'));           // .. that stays in the workspace is fine
    assert.throws(() => P.glbPath(path.join(outside, 'model.glb')), /must be under/);
    assert.throws(() => P.glbPath('../../outside/model.glb'), /must be under/);
    assert.throws(() => P.glbPath('out/../../../outside/model.glb'), /must be under/);
    assert.throws(() => P.glbPath(path.join(ws, 'other', 'link-out.glb')), /must be under/);
    assert.throws(() => P.glbPath('out/link-out.glb'), /must be under/);
    assert.throws(() => P.glbPath('/etc/hosts'), /must be under/);
    assert.throws(() => P.glbPath('assets/ok.kiln.js'), /Not a \.glb/);
    assert.throws(() => P.glbPath('out/missing.glb'), /No such file/);
    assert.throws(() => P.glbPath(''), /Missing GLB path/);
  });

  test('reference GLB from a build report: outside the workspace is not shown', () => {
    assert.deepEqual(P.referenceOf({}), { ref: null });
    assert.equal(P.referenceOf({ ref: path.join(ws, 'other', 'model.glb') }).ref, path.join(ws, 'other', 'model.glb'));
    for (const ref of [path.join(outside, 'model.glb'), path.join(ws, 'other', 'link-out.glb')]) {
      const r = P.referenceOf({ ref });
      assert.equal(r.ref, null, ref);
      assert.match(r.warning, /outside .* not shown/);
    }
    assert.match(P.referenceOf({ ref: path.join(outside, 'none.glb') }).warning, /not found/);
  });
});

describe('MCP tools over stdio (temp kiln folder via KILN_MCP_ROOT)', () => {
  let client;
  before(async () => {
    const transport = new StdioClientTransport({
      command: process.execPath, args: [path.join(KILN, 'mcp', 'server.js')], stderr: 'ignore',
      env: { ...process.env, KILN_MCP_ROOT: root, KILN_CACHE_DIR: path.join(tmp, 'cache'), KILN_NO_WARM_RENDERER: '1', KILN_MCP_IDLE_MS: '0' },
    });
    client = new Client({ name: 'kiln-path-test', version: '0.0.0' });
    await client.connect(transport);
  });
  after(async () => { await client?.close(); });

  const call = async (name, args) => {
    const res = await client.callTool({ name, arguments: args }, undefined, { timeout: 30_000 });
    return { res, text: res.content.filter((b) => b.type === 'text').map((b) => b.text).join('\n') };
  };
  const refused = async (name, args, re) => {
    const { res, text } = await call(name, args);
    assert.equal(res.isError, true, `${name} ${JSON.stringify(args)} was not refused: ${text}`);
    assert.match(text, re, `${name} ${JSON.stringify(args)}`);
    assert.ok(!text.includes(SECRET.trim()), `${name} leaked the outside file`);
    assert.ok(!res.content.some((b) => b.type === 'image'), `${name} rendered something`);
  };

  test('tools that run asset code say so in their descriptions', async () => {
    const { tools } = await client.listTools();
    for (const t of ['kiln_build', 'kiln_write_asset', 'kiln_restore'])
      assert.match(tools.find((x) => x.name === t).description, /is a program.*running their code/, t);
  });

  test('bad asset names are refused by every asset tool', async () => {
    const tools = { kiln_build: {}, kiln_look: {}, kiln_read_asset: {}, kiln_notes: { clear: true }, kiln_snapshot: {}, kiln_versions: {}, kiln_restore: { version: 1 }, kiln_write_asset: { source: 'export default () => []' } };
    for (const [tool, extra] of Object.entries(tools))
      for (const asset of ['../evil', 'a/b', 'a\\b', '', '.', '..', path.join(outside, 'secret')])
        await refused(tool, { asset, ...extra }, /Invalid asset name/);
    assert.ok(!fs.existsSync(path.join(root, 'evil.kiln.js')) && !fs.existsSync(path.join(ws, 'evil.kiln.js')));
    unchanged();
  });

  test('asset files that lead out through a symlink are refused before any read, build or write', async () => {
    await refused('kiln_read_asset', { asset: 'evil' }, /leads outside/);
    await refused('kiln_build', { asset: 'evil' }, /leads outside/);
    await refused('kiln_look', { asset: 'evil' }, /leads outside/);
    await refused('kiln_write_asset', { asset: 'evil', source: 'export default () => []' }, /leads outside/);
    await refused('kiln_write_asset', { asset: 'dangling', source: 'export default () => []' }, /leads outside/);
    await refused('kiln_snapshot', { asset: 'evil' }, /leads outside/);
    await refused('kiln_restore', { asset: 'evil', version: 1 }, /leads outside/);
    await refused('kiln_notes', { asset: 'evilnotes', clear: true }, /leads outside/);
    await refused('kiln_versions', { asset: 'evilver' }, /leads outside/);
    await refused('kiln_restore', { asset: 'evilsrc', version: 1 }, /leads outside/);
    await refused('kiln_look', { asset: 'evilout' }, /leads outside/);
    await refused('kiln_look', { asset: 'badname' }, /Invalid asset name "\.\.\/\.\.\/escape"/);   // a sheet named by the report's name
    await refused('kiln_look', { asset: 'badglb' }, /outside the kiln folder/);                    // a report's GLB outside the kiln folder
    assert.ok(!fs.existsSync(path.join(ws, 'escape.sheet.png')) && !fs.existsSync(path.join(tmp, 'escape.sheet.png')));
    assert.ok(fs.lstatSync(path.join(root, 'assets', 'evil.kiln.js')).isSymbolicLink());     // the link itself was not replaced either
    assert.ok(fs.lstatSync(path.join(root, 'notes', 'evilnotes.json')).isSymbolicLink());
    assert.deepEqual(fs.readdirSync(path.join(root, 'assets')).filter((f) => f.endsWith('.tmp')), []);
    unchanged();
  });

  test('kiln_list_assets reads nothing for an asset whose files lead out', async () => {
    const { res, text } = await call('kiln_list_assets', {});
    assert.ok(!res.isError, text);
    const list = JSON.parse(text).assets, byName = Object.fromEntries(list.map((a) => [a.name, a]));
    for (const n of ['evil', 'evilnotes', 'evilver', 'evilsrc', 'evilout', 'dangling']) assert.match(byName[n].refused, /leads outside/, n);
    assert.equal(byName.ok.refused, undefined);
    assert.equal(byName.evilnotes.notes, undefined);
  });

  test('GLB tools: outside paths, .. traversal and symlinks out are refused', async () => {
    for (const glb of [path.join(outside, 'model.glb'), '../../outside/model.glb', 'out/../../../outside/model.glb', path.join(ws, 'other', 'link-out.glb'), 'out/link-out.glb', '/etc/hosts']) {
      await refused('kiln_inspect', { glb }, /must be under/);
      await refused('kiln_profile', { glb }, /must be under/);
      await refused('kiln_compare', { glbs: ['out/ok.glb', glb] }, /must be under/);
    }
    await refused('kiln_inspect', { glb: 'assets/ok.kiln.js' }, /Not a \.glb/);
  });

  test('the version tools never touch the real versions/ when pointed at another folder', async () => {
    await refused('kiln_versions', { asset: 'ok' }, /not available when KILN_MCP_ROOT/);
    await refused('kiln_snapshot', { asset: 'ok' }, /not available when KILN_MCP_ROOT/);
    await refused('kiln_restore', { asset: 'ok', version: 1 }, /not available when KILN_MCP_ROOT/);
  });
});

// Stage 4a: the skinned build (kiln_build with rig) and kiln_motion follow the same rules. Cases only; the server is a
// second one on the same temp kiln folder. The one call that builds stops before any render (the figure has no clips).
describe('rig and motion tools (temp kiln folder via KILN_MCP_ROOT)', () => {
  let client;
  const FIG = `export const meta = { name: 'rigfig', budget: 500, rig: { bones: { hips: { at: [0, 0.4, 0] } }, default: 'hips' } };
export default ({ box, part }) => [part('torso', box(0.3, 0.4, 0.2)), part('head', box(0.2, 0.2, 0.2).at(0, 0.4, 0), { joint: { type: 'hinge', pivot: [0, 0.4, 0], axis: [0, 0, 1], range: [-10, 10] } })];`;
  before(async () => {
    write(path.join(root, 'assets', 'rigfig.kiln.js'), FIG);
    write(path.join(root, 'assets', 'evilrig.kiln.js'), FIG.replace("'rigfig'", "'evilrig'"));
    write(path.join(root, 'assets', 'rigfloat.kiln.js'), FIG.replace("'rigfig'", "'rigfloat'").replace('box(0.3, 0.4, 0.2))', 'box(0.3, 0.4, 0.2).at(0, 0.2, 0))').replace('.at(0, 0.4, 0)', '.at(0, 0.6, 0)'));   // off the ground: a rig error
    link(path.join(outside, 'model.glb'), path.join(root, 'out', 'evilrig.rig.glb'));                  // the skinned model leads out
    write(path.join(root, 'assets', 'evilmotion.kiln.js'), FIG.replace("'rigfig'", "'evilmotion'"));
    link(path.join(outside, 'model.glb'), path.join(root, 'out', 'evilmotion.wave.motion.png'));      // a motion sheet leads out
    const transport = new StdioClientTransport({
      command: process.execPath, args: [path.join(KILN, 'mcp', 'server.js')], stderr: 'ignore',
      env: { ...process.env, KILN_MCP_ROOT: root, KILN_CACHE_DIR: path.join(tmp, 'cache'), KILN_NO_WARM_RENDERER: '1', KILN_MCP_IDLE_MS: '0' },
    });
    client = new Client({ name: 'kiln-path-test-rig', version: '0.0.0' });
    await client.connect(transport);
  });
  after(async () => { await client?.close(); });
  const call = async (name, args) => {
    const res = await client.callTool({ name, arguments: args }, undefined, { timeout: 60_000 });
    return { res, text: res.content.filter((b) => b.type === 'text').map((b) => b.text).join('\n') };
  };
  const refused = async (name, args, re) => {
    const { res, text } = await call(name, args);
    assert.equal(res.isError, true, `${name} ${JSON.stringify(args)} was not refused: ${text}`);
    assert.match(text, re, `${name} ${JSON.stringify(args)}`);
    assert.ok(!res.content.some((b) => b.type === 'image'), `${name} rendered something`);
  };

  test('path rules: a skinned model file that leads out is refused like any per-asset file', () => {
    assert.throws(() => P.guardAsset('evilrig'), /evilrig\.rig\.glb leads outside/);
  });

  test('kiln_motion runs asset code and says so; kiln_build offers rig', async () => {
    const { tools } = await client.listTools(), t = (n) => tools.find((x) => x.name === n);
    assert.match(t('kiln_motion').description, /is a program.*running their code/);
    assert.ok(t('kiln_build').inputSchema.properties.rig, 'kiln_build has a rig option');
  });

  test('kiln_motion and kiln_build with rig: bad names, bad clip names and links out are refused before any build', async () => {
    for (const asset of ['../evil', 'a/b', '', '..', path.join(outside, 'secret')]) {
      await refused('kiln_motion', { asset }, /Invalid asset name/);
      await refused('kiln_build', { asset, rig: true }, /Invalid asset name/);
    }
    for (const clip of ['../x', 'a/b', 'a.b', '', '1abc', 'x'.repeat(65)]) await refused('kiln_motion', { asset: 'rigfig', clip }, /Invalid clip name|too_big|Too big|64/);
    await refused('kiln_build', { asset: 'evilrig', rig: true }, /leads outside/);
    await refused('kiln_motion', { asset: 'evilrig' }, /leads outside/);
    await refused('kiln_motion', { asset: 'evilmotion', clip: 'wave' }, /evilmotion\.wave\.motion\.png leads outside/);
    assert.ok(!fs.existsSync(path.join(root, 'out', 'evilmotion.rig.glb')), 'refused before the build');
    assert.equal(fs.readFileSync(path.join(outside, 'model.glb'), 'utf8'), 'glTF');
    unchanged();
  });

  test('kiln_motion builds the skinned model in the temp folder and stops when there is no clip to draw', async () => {
    await refused('kiln_motion', { asset: 'rigfig' }, /has no keyframe clips/);
    assert.ok(fs.existsSync(path.join(root, 'out', 'rigfig.rig.glb')), 'the rig build wrote into the temp kiln folder');
    assert.ok(!fs.existsSync(path.join(KILN, 'out', 'rigfig.rig.glb')), 'and not into the real out/');
    assert.deepEqual(fs.readdirSync(path.join(root, 'out')).filter((f) => f.endsWith('.motion.png') && f.startsWith('rigfig')), []);
    // a rig build with errors stops both tools with the report, and nothing is drawn
    await refused('kiln_motion', { asset: 'rigfloat' }, /lowest point is y = 0\.200[\s\S]*no motion sheet: the rig build failed/);
    await refused('kiln_build', { asset: 'rigfloat', rig: true }, /lowest point is y = 0\.200[\s\S]*no sheet: the rig build failed/);
  });
});
