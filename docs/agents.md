# Agents: which model serves each role

Every model call in a job goes through one interface (`server/adapters/`), so each role can be served by a different provider without the job loop knowing which. The roles are:

| Role | What it does | Needs |
|---|---|---|
| `builder` | writes and edits the asset, runs `kiln build` | tools |
| `critic` | reviews renders (also look, repair) | tools, vision |
| `judge` | the side-by-side comparison | tools, vision |
| `brief` | writes the brief before the build | nothing |
| `research` | web research, classify | tools |
| `lesson-mining` | the `--word` step of `kiln lessons mine` | nothing |

## Default: nothing changes

With no `agents` key in `kiln.config.json`, every role uses **claude-code**: the `claude -p ...` command line, its arguments, its environment and every prompt and system text are exactly what they were before the adapter. `test/agents.test.js` proves this against a recording made before the change (`test/fixtures/agents/spawn-baseline.json`, a fake `claude` on PATH, nothing paid).

## The interface

```js
adapter = {
  name, provider,                                  // 'claude-code', 'local', ...
  capabilities: { vision, tools, streaming },
  version() -> string | null,
  run({ role, prompt, system, model, effort, tools, minutes, env, onPartial, job })
    -> { text, usage, cost, model, provider, version },
}
```

Adapters register themselves (`registerAdapter`) when imported. `adapterFor(role, config)` picks one per role and refuses an unknown name, or an adapter missing a capability the role needs (the local adapter has no tools and no vision, so it cannot be the builder, critic, judge or research).

## What is recorded

Every run in `job.runs` carries `provider`, `model` and `version`. The job's row in `jobs/log.jsonl` and every evidence event (schema 5) carry `agents`: per role, the provider, model and version of the job's last run for it. `version` is what `claude --version` reports, asked once per process and cached; it is never asked in tests (null there), and null for local models.

## Pointing a role at a local model (BYOK / local route)

A text-only role (`brief`, `lesson-mining`) can use any OpenAI-style server on your machine (LM Studio, llama.cpp, Ollama) through the existing `server/local.js` path:

```json
"agents": { "brief": { "adapter": "local", "model": "local:lmstudio|http://127.0.0.1:1234/v1|qwen2.5-14b" } }
```

The model id is `local:<label>|<base url>|<model name>`. The same system text and prompt are sent as a system and a user message. Cost is 0; tokens count as `local`.

The **builder** has its own local route already, unchanged: set `builderModel` to a local model id and `server/local.js` `runLocalBuilder` builds and looks for it (with the Claude rescue). The local vision critic is likewise unchanged (`reviewOnce` with a local `criticModel`).

## Adding a provider

One file, `server/adapters/<name>.js`:

```js
import { registerAdapter } from './index.js';
export const mine = registerAdapter({
  name: 'mine', provider: 'mine', capabilities: { vision: false, tools: false, streaming: false },
  version: () => null,
  async run({ role, prompt, system, model }) { /* call the provider */ return { text, usage: { input, output }, cost, model, provider: 'mine', version: null }; },
});
```

Import it once in `server/agent.js` next to the other adapters, point a role at it (`"agents": { "brief": "mine" }`), and add a test with a stub `run` (see the "new provider is one file" test in `test/agents.test.js`). No hosted provider or network client ships with Kiln; this page only describes the route.
