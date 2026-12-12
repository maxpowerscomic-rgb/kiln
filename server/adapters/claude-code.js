/**
 * The Claude Code adapter: today's path, unchanged. server/agent.js's runClaude spawns `claude -p ...` exactly as before
 * (test/agents.test.js compares every role's argv and environment with a recording made before this adapter existed);
 * this file names that path in the registry, and reads the CLI's version once per process.
 */
import { spawnSync } from 'node:child_process';
import { registerAdapter } from './index.js';

let version;
/** `claude --version`, once per process. Never in tests (node --test, or KILN_NO_VERSION_PROBE=1): null there. */
export function claudeVersion() {
  if (version !== undefined) return version;
  if (process.env.NODE_TEST_CONTEXT || process.env.KILN_NO_VERSION_PROBE === '1') return (version = null);
  try { const r = spawnSync('claude', ['--version'], { encoding: 'utf8', timeout: 5000 }); version = r.status === 0 ? r.stdout.trim().split('\n')[0].slice(0, 60) || null : null; } catch { version = null; }
  return version;
}
let impl = null;
/** server/agent.js hands over its runClaude when it loads: the adapter's run is that function, untouched. */
export const bindClaudeCode = (runClaude) => { impl = runClaude; };
export const claudeCode = registerAdapter({
  name: 'claude-code', provider: 'claude-code', capabilities: { vision: true, tools: true, streaming: true }, version: claudeVersion,
  async run({ job, ...opts }) { if (!impl) throw new Error('claude-code adapter: server/agent.js not loaded'); const t = await impl(job, opts); const r = job.runs?.at(-1); return { text: t, usage: r || {}, cost: r?.costUsd ?? null, model: opts.model, provider: 'claude-code', version: claudeVersion() }; },
});
