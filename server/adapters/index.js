/**
 * The agent adapter registry (spec H1). Every model call in the job loop goes through one interface, so a role can be
 * served by Claude Code (the default, and the only one wired for every role), a local model (server/local.js), or a
 * future provider, without the job loop knowing which.
 *
 *   adapter = { name, provider, capabilities: { vision, tools, streaming }, version() -> string|null,
 *               run({ role, prompt, system, model, effort, tools, minutes, env, onPartial, job }) -> { text, usage, cost, model, provider, version } }
 *
 * kiln.config.json may name an adapter per role: "agents": { "brief": "local" } or { "brief": { "adapter": "local", "model": "local:lm|http://127.0.0.1:1234/v1|qwen" } }.
 * With no "agents" key every role uses claude-code, exactly as before. See docs/agents.md.
 */
export const ROLES = ['builder', 'critic', 'judge', 'brief', 'research', 'lesson-mining'];
export const DEFAULT_ADAPTER = 'claude-code';
/** What each role needs from an adapter: the builder edits files and runs kiln, the reviewer and judge read pictures, research searches the web. */
export const ROLE_NEEDS = { builder: ['tools'], critic: ['tools', 'vision'], judge: ['tools', 'vision'], research: ['tools'], brief: [], 'lesson-mining': [] };
const registry = new Map();

/** Add an adapter (one file per provider, registered when it is imported). Its shape is checked. */
export function registerAdapter(a) {
  const bad = ['name', 'provider'].filter((k) => typeof a?.[k] !== 'string' || !a[k]);
  if (typeof a?.run !== 'function') bad.push('run');
  if (!a?.capabilities || typeof a.capabilities !== 'object') bad.push('capabilities');
  if (bad.length) throw new Error(`adapter ${a?.name || '?'}: missing ${bad.join(', ')}`);
  registry.set(a.name, a); return a;
}
export const adapterNames = () => [...registry.keys()];
/** The role a runClaude call serves: the judge is the critic model judging side by side. */
export const roleOf = (who, key) => (key === 'judge' ? 'judge' : who);
/** The adapter and model override a role is configured to use: { adapter, model }. Unknown names and missing capabilities are refused. */
export function adapterFor(role, config = {}) {
  const entry = config.agents?.[role] ?? DEFAULT_ADAPTER, name = typeof entry === 'string' ? entry : entry?.adapter;
  const a = registry.get(name);
  if (!a) throw new Error(`agents.${role}: no adapter "${name}" (adapters: ${adapterNames().join(', ')})`);
  const missing = (ROLE_NEEDS[role] || []).filter((c) => !a.capabilities[c]);
  if (missing.length) throw new Error(`agents.${role}: the ${name} adapter has no ${missing.join(' or ')}, which the ${role} needs`);
  return { adapter: a, model: typeof entry === 'object' ? entry.model ?? null : null };
}
/** Which adapter each role uses, for the docs and the job log. */
export const agentsInUse = (config = {}) => Object.fromEntries(ROLES.map((r) => [r, (() => { const e = config.agents?.[r] ?? DEFAULT_ADAPTER; return typeof e === 'string' ? e : e.adapter; })()]));
/** Per role, the provider, model and version of the last run a job made for it: { builder: { provider, model, version }, ... }, or null. */
export function agentsOf(runs = []) {
  const out = {};
  for (const r of runs) out[roleOf(r.who, r.key)] = { provider: r.provider ?? 'claude-code', model: r.model ?? null, version: r.version ?? null };
  return Object.keys(out).length ? out : null;
}
