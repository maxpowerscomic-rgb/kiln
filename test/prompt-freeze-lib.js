// What the prompt-freeze test hashes: the standing prompt files, and the prompt-producing source text in
// server/agent.js (plus the two other places a prompt is written: LOCAL_SYSTEM in server/local.js and `kiln ask`
// in bin/kiln.js). Source text is cut out between stable markers, so code around a prompt can change without
// tripping the test, but any change to a prompt's wording, or to the code that assembles it, does.
import crypto from 'node:crypto';

export const COMMIT = '9d3623e';
export const PROMPT_FILES = ['CHEATSHEET.md', 'STYLE.md', 'LOCAL-PRIMER.md', 'LOCAL-AI.md'];   // plus every file in styles/

/** Top-level declarations in server/agent.js that produce prompt text (whole declaration, up to the next top-level statement). */
export const AGENT_DECLS = ['ROLE', 'SHARED', 'systemFor', 'styleDigest', 'localSystem', 'LOCAL_RULES', 'BOLD', 'reviewLessons', 'REVIEW_LESSONS', 'RULES', 'CLAUDE_RULES',
  'refText', 'briefText', 'researchText', 'rng', 'compactResearch', 'request', 'createPrompt', 'editPrompt', 'revisePrompt', 'fixBuildPrompt', 'followupText', 'criticPrompt', 'briefPrompt', 'judgePrompt'];

const sha = (t) => crypto.createHash('sha256').update(t).digest('hex');
const STARTS = /^(?:export\s+)?(?:const|let|function|async\s+function|import|\/\/|\/\*\*)\b|^\/\/|^\/\*\*/;

/** A whole top-level declaration: from `const NAME` / `function NAME` at column 0 to the line before the next top-level statement. */
export function declaration(src, name) {
  const lines = src.split('\n'), re = new RegExp(`^(?:export\\s+)?(?:const|let|function|async\\s+function)\\s+${name}\\b`);
  const i = lines.findIndex((l) => re.test(l));
  if (i < 0) throw new Error(`no top-level declaration "${name}"`);
  let j = i + 1; while (j < lines.length && !STARTS.test(lines[j])) j++;
  return lines.slice(i, j).join('\n').trimEnd();
}

/** The end index (exclusive) of a string, template or bracketed expression starting at src[i]. Nested templates and `${}` are followed. */
export function scanExpr(src, i) {
  const open = src[i];
  if (open === "'" || open === '"') { let k = i + 1; while (src[k] !== open) k += src[k] === '\\' ? 2 : 1; return k + 1; }
  if (open === '`') {
    let k = i + 1;
    while (src[k] !== '`') { if (src[k] === '\\') k += 2; else if (src[k] === '$' && src[k + 1] === '{') k = scanExpr(src, k + 1); else k++; }
    return k + 1;
  }
  const close = { '(': ')', '[': ']', '{': '}' }[open];
  if (!close) throw new Error('scanExpr starts on a quote or bracket');
  let k = i + 1;
  while (src[k] !== close) {
    const c = src[k];
    if ("'\"`([{".includes(c)) k = scanExpr(src, k);
    else if (c === '/' && src[k + 1] === '/') k = src.indexOf('\n', k);
    else if (c === '/' && /[(,=:[!&|?{};]\s*$/.test(src.slice(Math.max(0, k - 8), k))) { k++; while (src[k] !== '/') k += src[k] === '\\' ? 2 : src[k] === '[' ? src.indexOf(']', k) - k + 1 : 1; k++; }   // a regex literal
    else k++;
    if (k <= 0 || k > src.length) throw new Error('unbalanced expression');
  }
  return k + 1;
}

/** [start, end) of each comma-separated item directly inside the bracket at src[i] (strings, nesting and regexes followed). */
export function topItems(src, i) {
  const close = { '(': ')', '[': ']', '{': '}' }[src[i]], out = [];
  let k = i + 1, start = k;
  while (src[k] !== close) {
    const c = src[k];
    if ("'\"`([{".includes(c)) k = scanExpr(src, k);
    else if (c === '/' && src[k + 1] === '/') k = src.indexOf('\n', k);
    else if (c === '/' && /[(,=:[!&|?{};]\s*$/.test(src.slice(Math.max(0, k - 8), k))) k = skipRegex(src, k);
    else if (c === ',') { out.push([start, k]); start = ++k; continue; }
    else k++;
    if (k <= 0 || k > src.length) throw new Error('unbalanced expression');
  }
  if (src.slice(start, k).trim()) out.push([start, k]);
  return out;
}
const skipRegex = (src, k) => { k++; while (src[k] !== '/') k += src[k] === '\\' ? 2 : src[k] === '[' ? src.indexOf(']', k) - k + 1 : 1; return k + 1; };

/** The prompt functions that write model input: a call to one of these is where prompt text is handed over. */
export const PROMPT_CALLS = ['runClaude', 'runClaudeWithAsks', 'runLocalBuilder', 'localChat', 'builder', 'claudeBuilder', 'claudeBuilderRun'];   // the last three: the job loop's wrappers that hand the builder its prompt
const CALL_RE = new RegExp(`(?<!function\\s)(?<!\\.)\\b(${PROMPT_CALLS.join('|')})\\(`, 'g');
const SPAWN_RE = /\bspawn(?:Sync)?\(\s*'claude'/g;

/** Per file: how many calls to each prompt function (definitions not counted), and how many direct `claude` launches. */
export function callCounts(files) {
  const out = {};
  for (const [f, src] of Object.entries(files)) {
    const c = {};
    for (const m of src.matchAll(CALL_RE)) c[m[1]] = (c[m[1]] || 0) + 1;
    const sp = [...src.matchAll(SPAWN_RE)].length; if (sp) c['spawn claude'] = sp;
    if (Object.keys(c).length) out[f] = c;
  }
  return out;
}

/** The prompt-carrying arguments of every call: the prompt, system and task values (localChat: its messages), else all arguments. */
export function callSegments(files) {
  const seg = {};
  for (const [f, src] of Object.entries(files)) {
    const nth = {};
    for (const m of src.matchAll(CALL_RE)) {
      const name = m[1], open = m.index + m[0].length - 1, args = topItems(src, open).map(([a, b]) => src.slice(a, b).trim());
      let parts = [];
      if (name === 'localChat') parts = [args[1] ?? ''];
      else for (const a of args) if (a.startsWith('{')) {
        const obj = a, items = topItems(obj, 0).map(([x, y]) => obj.slice(x, y).trim());
        parts.push(...items.filter((it) => /^(prompt|system|task)\b\s*(:|$)/.test(it)));
      }
      if (!parts.length) parts = args;
      seg[`${f}#call-${name}-${(nth[name] = (nth[name] || 0) + 1)}`] = parts.join('\n');
    }
  }
  return seg;
}

/** Every literal or expression that follows a marker, in order: `prompt: \`...\`` and the like inside larger functions. */
export function afterMarker(src, marker) {
  const out = []; let at = src.indexOf(marker);
  while (at >= 0) { const s = at + marker.length - 1; out.push(src.slice(at, scanExpr(src, s))); at = src.indexOf(marker, s + 1); }
  return out;
}

/** name -> text of every prompt segment in the three source files (plus library, which picks the style text). */
export function promptSegments({ agent, local, cli, library }) {
  const seg = {};
  for (const n of AGENT_DECLS) seg[`server/agent.js#${n}`] = declaration(agent, n);
  seg['server/agent.js#doc'] = declaration(agent, 'doc');                                   // reads the files that enter the system prompt
  { const at = agent.indexOf('function runClaude('); seg['server/agent.js#runClaude-params'] = agent.slice(at, scanExpr(agent, at + 'function runClaude'.length)); }   // the default system prompt
  if (library !== undefined) seg['server/library.js#styleOf'] = declaration(library, 'styleOf');   // which style text the prompt gets
  seg['server/local.js#runLocalBuilder'] = declaration(local, 'runLocalBuilder');           // the local builder's turn texts
  // Prompts written inline in research(), run() (the assisted "look") and reviewOnce() (local reviewer, JSON repair).
  afterMarker(agent, 'prompt: `').forEach((t, i) => (seg[`server/agent.js#inline-prompt-${i + 1}`] = t));
  afterMarker(agent, 'content: `').forEach((t, i) => (seg[`server/agent.js#inline-system-${i + 1}`] = t));
  { const at = agent.indexOf('const how = cls.made'); seg['server/agent.js#research-how'] = at < 0 ? '' : agent.slice(at, agent.indexOf(';\n', at) + 1); }   // made / natural research instructions
  afterMarker(agent, 'criticPrompt(job, cfg, [], report).replace(').forEach((t, i) => (seg[`server/agent.js#local-review-rewrite-${i + 1}`] = t));
  afterMarker(local, "export const LOCAL_SYSTEM = '").forEach((t, i) => (seg[`server/local.js#LOCAL_SYSTEM-${i + 1}`] = t));
  afterMarker(cli, 'const system = `').forEach((t, i) => (seg[`bin/kiln.js#ask-system-${i + 1}`] = t));
  afterMarker(cli, 'const prompt = `').forEach((t, i) => (seg[`bin/kiln.js#ask-prompt-${i + 1}`] = t));
  return seg;
}

/** name -> sha256 for the prompt files and the prompt segments. read(path) returns a file's text, or null if it does not exist. */
export function promptHashes(read, styleFiles, codeFiles) {
  const h = {};
  for (const f of [...PROMPT_FILES, ...styleFiles.map((s) => 'styles/' + s)]) { const t = read(f); h[f] = t === null ? null : sha(t); }
  for (const [k, v] of Object.entries(promptSegments({ agent: read('server/agent.js'), local: read('server/local.js'), cli: read('bin/kiln.js'), library: read('server/library.js') }))) h[k] = sha(v);
  if (codeFiles) for (const [k, v] of Object.entries(callSegments(Object.fromEntries(codeFiles.map((f) => [f, read(f)]))))) h[k] = sha(v);
  return h;
}
