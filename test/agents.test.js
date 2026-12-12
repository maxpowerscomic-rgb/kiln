// The agent adapter (server/adapters/, stage 9 H1). Nothing here calls Claude or any API: a fake `claude` on PATH records
// what would be spawned, and a stub server on 127.0.0.1 stands in for a local model.
import { test, after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ROLE_CASES, probeJob, fakeClaude, summarise, stubLocal, sha } from './agents-lib.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kiln-agents-')), cfgFile = path.join(tmp, 'kiln.config.json');
fs.writeFileSync(cfgFile, '{}'); process.env.KILN_CONFIG = cfgFile;   // before server/agent.js loads: its config is this file
const BASE = JSON.parse(fs.readFileSync(path.join(ROOT, 'test', 'fixtures', 'agents', 'spawn-baseline.json'), 'utf8'));
let A, R, fc;
before(async () => { A = await import('../server/agent.js'); R = await import('../server/adapters/index.js'); fc = fakeClaude(); });
after(() => { fc?.done(); fs.rmSync(tmp, { recursive: true, force: true }); });
const setConfig = (c) => fs.writeFileSync(cfgFile, JSON.stringify(c));

test('by default every role spawns exactly what it did before the adapter: same argv (prompt and system included) and environment', async () => {
  setConfig({});
  const n0 = fc.read().length;
  for (const [name, o] of ROLE_CASES) await A.__test.runClaude(probeJob(), { prompt: `PROMPT for ${name}`, ...o });
  const calls = fc.read().slice(n0);
  assert.equal(calls.length, ROLE_CASES.length);
  ROLE_CASES.forEach(([name], i) => assert.deepEqual(summarise(calls[i]), BASE[name], `${name}: byte-identical to the recording made before the adapter`));
});

test('the local model gets exactly the request it got before', async () => {
  const { localChat } = await import('../server/local.js'), loc = await stubLocal();
  try { await localChat(`local:probe|${loc.url}/v1|probe-model`, [{ role: 'system', content: 'SYS' }, { role: 'user', content: 'USER' }]); } finally { await loc.close(); }
  assert.equal(sha(JSON.stringify(loc.bodies[0])), BASE['local-chat'].bodySha);
});

test('the registry: every role defaults to claude-code; unknown adapters and missing capabilities are refused', () => {
  assert.deepEqual(R.agentsInUse({}), Object.fromEntries(R.ROLES.map((r) => [r, 'claude-code'])));
  assert.deepEqual(R.ROLES, ['builder', 'critic', 'judge', 'brief', 'research', 'lesson-mining']);
  assert.equal(R.adapterFor('builder', {}).adapter.provider, 'claude-code');
  assert.throws(() => R.adapterFor('brief', { agents: { brief: 'openai' } }), /no adapter "openai"/);
  assert.throws(() => R.adapterFor('critic', { agents: { critic: 'local' } }), /local adapter has no tools or vision, which the critic needs/);
  assert.throws(() => R.adapterFor('builder', { agents: { builder: 'local' } }), /has no tools/);
  assert.equal(R.adapterFor('brief', { agents: { brief: { adapter: 'local', model: 'local:x|http://127.0.0.1:1/v1|m' } } }).model, 'local:x|http://127.0.0.1:1/v1|m');
  assert.equal(R.roleOf('critic', 'judge'), 'judge'); assert.equal(R.roleOf('critic', 'review'), 'critic');
  assert.throws(() => R.registerAdapter({ name: 'half' }), /missing provider, run, capabilities/);
});

test('every run records model, provider and version; the CLI version is not probed in tests', async () => {
  setConfig({});
  const job = probeJob(); await A.__test.runClaude(job, { prompt: 'p', ...ROLE_CASES[0][1] });
  assert.deepEqual([job.runs[0].provider, job.runs[0].model, job.runs[0].version], ['claude-code', 'claude-opus-5-5', null]);
  const { claudeVersion } = await import('../server/adapters/claude-code.js'); assert.equal(claudeVersion(), null);
  const { logExtras } = await import('../server/job-log.js');
  assert.deepEqual(logExtras(job, 'abc').agents, { builder: { provider: 'claude-code', model: 'claude-opus-5-5', version: null } });
});

test('a role pointed at a local model goes through localChat, not claude; the run says provider local', async () => {
  const loc = await stubLocal(), n0 = fc.read().length;
  setConfig({ agents: { brief: { adapter: 'local', model: `local:probe|${loc.url}/v1|probe-model` } } });
  try {
    const job = probeJob(), text = await A.__test.runClaude(job, { prompt: 'Write the brief', who: 'brief', key: 'brief', model: 'claude-fable-5-2', effort: 'low', minutes: 3, tools: [] });
    assert.equal(text, '{"score": 50}'); assert.equal(fc.read().length, n0, 'claude was not spawned');
    assert.equal(loc.bodies[0].messages[1].content, 'Write the brief'); assert.match(loc.bodies[0].messages[0].content, /Kiln is a code-first 3D asset workshop/, 'the same system text');
    assert.deepEqual([job.runs[0].provider, job.runs[0].model, job.runs[0].key], ['local', `local:probe|${loc.url}/v1|probe-model`, 'brief']);
  } finally { await loc.close(); setConfig({}); }
});

test('a new provider is one file: an adapter with the interface, registered, and a role pointed at it', async () => {
  const seen = [];
  R.registerAdapter({ name: 'stubco', provider: 'stubco', capabilities: { vision: true, tools: true, streaming: false }, version: () => 'stub-1',
    run: async (o) => { seen.push(o); return { text: 'judged', usage: { input: 3, output: 4 }, cost: 0.01, model: 'stub-model', provider: 'stubco', version: 'stub-1' }; } });
  setConfig({ agents: { judge: 'stubco' } });
  try {
    const job = probeJob(), n0 = fc.read().length;
    assert.equal(await A.__test.runClaude(job, { prompt: 'Which is better?', who: 'critic', key: 'judge', model: 'claude-fable-5-2', effort: 'medium', minutes: 5, tools: ['Read'] }), 'judged');
    assert.equal(fc.read().length, n0);
    assert.deepEqual([seen[0].role, seen[0].prompt, seen[0].tools], ['judge', 'Which is better?', ['Read']]);
    assert.deepEqual([job.runs[0].provider, job.runs[0].version, job.runs[0].costUsd, job.cost], ['stubco', 'stub-1', 0.01, 0.01]);
    // the critic is still claude-code: only the role named moves
    await A.__test.runClaude(job, { prompt: 'Review', ...ROLE_CASES[2][1] }); assert.equal(job.runs[1].provider, 'claude-code');
  } finally { setConfig({}); }
});
