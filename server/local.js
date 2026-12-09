/**
 * Local AI providers. Any server that speaks the OpenAI chat format works:
 * LM Studio (port 1234), Ollama (11434), llama.cpp or anything listed in
 * kiln.config.json under "localServers": ["http://host:port/v1", ...].
 *
 * A local builder needs no tool-calling. The protocol is a plain conversation:
 *   Kiln  -> the request plus the modelling reference
 *   model -> the whole asset file in one ```js block
 *   Kiln  -> builds it; replies with the errors, or the build report and the render
 *            (as a picture if the model can see, as a written description in assisted
 *            mode, otherwise the numbers only)
 *   model -> the whole corrected file, or the single word DONE
 * Local tokens are counted but cost nothing.
 */
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, DIR } from './library.js';

const DEFAULT_SERVERS = ['http://localhost:1234/v1', 'http://localhost:11434/v1', 'http://localhost:8080/v1'];
const servers = () => { try { return [...new Set([...(JSON.parse(fs.readFileSync(path.join(ROOT, 'kiln.config.json'), 'utf8')).localServers || []), ...DEFAULT_SERVERS])]; } catch { return DEFAULT_SERVERS; } };
const VISION_HINT = /vision|llava|-vl|vlm|pixtral|minicpm|gemma-3|qwen2\.5vl|moondream|internvl/i;
const SKIP = /embed|rerank|whisper|tts/i;
export const isLocal = (id) => String(id || '').startsWith('local:');
export const parseLocal = (id) => { const [, base, ...m] = id.split('|'); return { base, model: m.join('|') }; };

/** Every usable chat model on every reachable local server: [{ id, name, base, model, vision }]. */
export async function detectLocal() {
  const out = [];
  await Promise.all(servers().map(async (base) => {
    try {
      const r = await fetch(base + '/models', { signal: AbortSignal.timeout(1200) }); if (!r.ok) return;
      let vis = {}; try { const v = await fetch(base.replace(/\/v1$/, '/api/v0/models'), { signal: AbortSignal.timeout(1200) }); if (v.ok) for (const m of (await v.json()).data || []) vis[m.id] = m.type === 'vlm'; } catch { /* not LM Studio */ }
      const host = new URL(base).port === '1234' ? 'LM Studio' : new URL(base).port === '11434' ? 'Ollama' : new URL(base).host;
      for (const m of (await r.json()).data || []) if (!SKIP.test(m.id)) out.push({ id: `local:|${base}|${m.id}`, name: `${m.id} (${host}, local)`, base, model: m.id, vision: vis[m.id] ?? VISION_HINT.test(m.id) });
    } catch { /* server not running */ }
  }));
  return out;
}

export async function localChat(modelId, messages, signal, opts) { const { base, model } = parseLocal(modelId); return chat(base, model, messages, signal, opts); }
async function chat(base, model, messages, signal, opts = {}) {
  // Streamed, so a slow local model never trips a response timeout; usage comes in the last chunk.
  const r = await fetch(base + '/chat/completions', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model, messages, temperature: 0.3, max_tokens: opts.maxTokens || 4500, stream: true, stream_options: { include_usage: true } }), signal });
  if (!r.ok) {
    const t = (await r.text()).slice(0, 300);
    if (/context length|context window|too long|n_ctx/i.test(t)) throw new Error(`The local model's context window is too small for the request (Kiln needs about 8,000 tokens). Reload the model with a context length of 8192 or more; in LM Studio that is the "Context Length" setting when loading the model.`);
    throw new Error(`The local model server answered ${r.status}: ${t}`);
  }
  let text = '', think = '', usage = {}, buf = '';
  const dec = new TextDecoder();
  for await (const chunk of r.body) {
    buf += dec.decode(chunk, { stream: true }); let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      if (!line.startsWith('data:') || line.includes('[DONE]')) continue;
      try { const j = JSON.parse(line.slice(5)), d = j.choices?.[0]?.delta || {}; text += d.content || ''; think += d.reasoning_content || d.reasoning || ''; if (j.usage) usage = j.usage; } catch { /* partial */ }
    }
  }
  if (!usage.total_tokens) usage = { total_tokens: Math.round((JSON.stringify(messages).length + text.length) / 4), estimated: true };
  const inline = [...text.matchAll(/<think>([\s\S]*?)<\/think>/g)].map((m) => m[1]).join('\n');
  return { text: text.replace(/<think>[\s\S]*?<\/think>/g, '').trim(), think: (think + inline).trim(), usage };
}
const codeOf = (t) => { const m = [...t.matchAll(/```(?:js|javascript)?\s*\n([\s\S]*?)```/g)].map((x) => x[1]).sort((a, b) => b.length - a.length)[0]; return m && /export default/.test(m) ? m : /export default/.test(t) && !/```/.test(t) ? t : null; };

export const LOCAL_SYSTEM = 'You are the modeller inside Kiln, a code-first 3D asset workshop. You write one JavaScript asset file using only the vocabulary in the cheat sheet you are given. You always reply with the complete file inside a single ```js code block and no other text, unless told you may reply DONE.';

/**
 * Run a local model as the builder for one stage.
 *   task     : the full instruction text (request, rules, cheat sheet, style guide)
 *   hooks    : { log(text, kind), build() -> { ok, out, report }, describe(sheetPath) -> text | null, count(usage) }
 *   describe is only given in assisted mode; it asks a small Claude model what the render looks like.
 * Returns { summary, failures } where failures counts builds that never came out clean.
 */
export async function runLocalBuilder(job, { modelId, task, system = LOCAL_SYSTEM, maxBuilds = 6, vision = false, hooks, signal }) {
  const { base, model } = parseLocal(modelId), file = path.join(DIR.assets, job.id + '.kiln.js'), sheet = path.join(DIR.out, job.id + '.sheet.png');
  const head = [{ role: 'system', content: system }, { role: 'user', content: task + '\n\nReply now with the complete file in one ```js block.' }];
  let turns = [], clean = 0, failures = 0, last = '';
  for (let i = 0; i < maxBuilds; i++) {
    hooks.log(i ? 'Asking the local model for a corrected file' : 'Asking the local model for the first draft', 'tool');
    const { text, usage } = await chat(base, model, [...head, ...turns.slice(-4)], signal);
    hooks.count(usage);
    if (/^\s*DONE\b/i.test(text) && clean) break;
    const code = codeOf(text);
    if (!code) { failures++; turns.push({ role: 'assistant', content: text.slice(0, 2000) }, { role: 'user', content: 'That reply had no complete file. Reply with the complete asset file in one ```js block and nothing else.' }); continue; }
    fs.writeFileSync(file, code.trim() + '\n'); last = code;
    hooks.log('Building and rendering', 'tool'); job.builds++;
    const b = await hooks.build();
    turns.push({ role: 'assistant', content: '```js\n' + code.trim() + '\n```' });
    if (!b.ok) { failures++; clean = 0; turns.push({ role: 'user', content: `The build failed:\n${b.out.split('\n').filter((l) => /ERROR|Error|kiln:|at .*kiln\.js/.test(l)).slice(0, 8).join('\n')}\nFix it and reply with the complete corrected file in one \`\`\`js block.` }); continue; }
    clean++;
    const r = b.report, facts = `It built: ${r.tris} triangles (budget ${r.budget}), size ${r.size.join(' x ')} m.${r.warnings.length ? ' Warnings: ' + r.warnings.slice(0, 4).join('; ') + '.' : ''}`;
    const ask = ' If it now matches the request, reply with the single word DONE. Otherwise reply with the complete corrected file in one ```js block.';
    if (vision) turns.push({ role: 'user', content: [{ type: 'text', text: facts + ' Here is the render (a strip of labelled views). Compare it with the request: silhouette first, then proportions, then colour.' + ask }, { type: 'image_url', image_url: { url: 'data:image/png;base64,' + fs.readFileSync(sheet).toString('base64') } }] });
    else {
      const seen = hooks.describe ? await hooks.describe(sheet) : null;
      if (!seen && clean >= 1 && !r.warnings.length && r.tris <= r.budget) break;        // blind and nothing measurable to fix: stop here
      turns.push({ role: 'user', content: facts + (seen ? ` A reviewer who can see the render says: ${seen}` : ' You cannot see the render, so fix only what the numbers and warnings show.') + ask });
    }
  }
  if (!last) throw new Error('The local model never returned a usable asset file');
  return { summary: `Built by the local model ${model} in ${job.builds} build${job.builds === 1 ? '' : 's'}.`, failures };
}
