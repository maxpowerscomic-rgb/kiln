/**
 * The local-model adapter: a model served by LM Studio, llama.cpp, Ollama or any OpenAI-style server on this machine,
 * through server/local.js's localChat (no new network client). Text in, text out: no tools and no pictures, so it can
 * serve the brief and lesson-mining roles. (The builder has its own local route, chosen by a local builderModel:
 * server/local.js runLocalBuilder, which builds and looks for it.)
 */
import { localChat, isLocal } from '../local.js';
import { registerAdapter } from './index.js';

export const localAdapter = registerAdapter({
  name: 'local', provider: 'local', capabilities: { vision: false, tools: false, streaming: true }, version: () => null,
  async run({ role, prompt, system, model }) {
    if (!isLocal(model)) throw new Error(`the local adapter needs a local model id (local:<name>|<base url>|<model>) for ${role}; set agents.${role}.model`);
    const { text, usage } = await localChat(model, [{ role: 'system', content: system }, { role: 'user', content: prompt }]);
    return { text, usage: { local: usage?.total_tokens || 0 }, cost: 0, model, provider: 'local', version: null };
  },
});
