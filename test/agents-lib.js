// What a role's agent call hands to Claude Code and to a local model, recorded without running either: a fake `claude`
// on PATH that writes down its arguments and environment and answers like the real CLI's stream-json, and a stub
// OpenAI-style server on 127.0.0.1 for localChat. Used by test/agents.test.js; nothing here calls any API.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';

export const sha = (t) => crypto.createHash('sha256').update(t).digest('hex');
/** The role calls to record: what each call site in server/agent.js passes to runClaude (prompt text stands in). */
export const ROLE_CASES = [
  ['builder', { who: 'builder', key: 'model', model: 'claude-opus-5-5', effort: 'high', tools: ['Read', 'Write', 'Edit', 'Bash'], env: { KILN_JOB: 'jprobe', KILN_BUILD_LIMIT: '6' } }],
  ['builder-revise', { who: 'builder', key: 'revise', model: 'claude-opus-5-5', effort: 'medium', tools: ['Read', 'Write', 'Edit', 'Bash'], env: { KILN_JOB: 'jprobe', KILN_BUILD_LIMIT: '4' } }],
  ['critic', { who: 'critic', key: 'review', model: 'claude-fable-5-2', effort: 'medium', minutes: 6, tools: ['Read'] }],
  ['judge', { who: 'critic', key: 'judge', model: 'claude-fable-5-2', effort: 'medium', minutes: 5, tools: ['Read'] }],
  ['look', { who: 'critic', key: 'look', model: 'claude-haiku-5-5', minutes: 3, tools: ['Read'] }],
  ['repair', { who: 'critic', key: 'repair', model: 'claude-haiku-5-5', effort: 'low', minutes: 2, tools: [] }],
  ['brief', { who: 'brief', key: 'brief', model: 'claude-fable-5-2', effort: 'low', minutes: 3, tools: ['Read'] }],
  ['classify', { who: 'research', key: 'classify', model: 'claude-haiku-5-5', effort: 'low', minutes: 2, tools: [] }],
  ['research', { who: 'research', key: 'research', model: 'claude-fable-5-2', effort: 'medium', minutes: 10, tools: ['WebSearch', 'WebFetch'] }],
];
export const probeJob = () => ({ jobId: 'jprobe', id: 'agent_probe', kind: 'create', prompt: 'probe', log: [], plan: [], runs: [], usage: { input: 0, cacheWrite: 0, cacheRead: 0, output: 0, local: 0 }, cost: 0, steps: 0, builds: 0, handoffs: [] });

/** A temp folder holding a fake `claude`, put first on PATH. Returns { dir, read() -> [{ argv, env }], done() }. */
export function fakeClaude() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kiln-fake-claude-')), log = path.join(dir, 'calls.jsonl');
  fs.writeFileSync(path.join(dir, 'claude'), `#!/usr/bin/env node
require('fs').appendFileSync(${JSON.stringify(log)}, JSON.stringify({ argv: process.argv.slice(2), env: process.env }) + '\\n');
process.stdout.write(JSON.stringify({ type: 'result', result: 'ok', usage: { input_tokens: 1, output_tokens: 1 }, total_cost_usd: 0, num_turns: 1 }) + '\\n');
`, { mode: 0o755 });
  const oldPath = process.env.PATH; process.env.PATH = dir + path.delimiter + oldPath;
  return { dir, read: () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []), done: () => { process.env.PATH = oldPath; fs.rmSync(dir, { recursive: true, force: true }); } };
}
/** The environment a call adds or changes, against this process's own. */
export const envAdded = (env) => Object.fromEntries(Object.entries(env).filter(([k, v]) => process.env[k] !== v && k !== 'PATH' && !/^_|^SHLVL$|^PWD$|^OLDPWD$/.test(k)).sort());
/** A record of one spawn: the argv's hash and the argv with the long texts (prompt, system) replaced by their hashes. */
export function summarise({ argv, env }) {
  const shown = argv.map((a, i) => (['-p', '--system-prompt'].includes(argv[i - 1]) ? `<sha256 ${sha(a).slice(0, 16)}>` : a));
  return { argvSha: sha(JSON.stringify(argv)), argv: shown, env: envAdded(env) };
}
/** A stub local model server: records each request body, answers one streamed chunk. Returns { url, bodies, close() }. */
export async function stubLocal() {
  const bodies = [];
  const server = http.createServer((req, res) => { let b = ''; req.on('data', (d) => (b += d)); req.on('end', () => { bodies.push(JSON.parse(b)); res.writeHead(200, { 'content-type': 'text/event-stream' }); res.end('data: ' + JSON.stringify({ choices: [{ delta: { content: '{"score": 50}' } }], usage: { total_tokens: 10 } }) + '\n\ndata: [DONE]\n\n'); }); });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${server.address().port}`, bodies, close: () => new Promise((r) => server.close(r)) };
}
