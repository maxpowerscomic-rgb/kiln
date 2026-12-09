#!/usr/bin/env node
/**
 * The abstractor pipeline (experiment).
 *
 *   classify the request  ->  pattern library lookup  ->  (miss) researcher: real-world
 *   proportions from several examples, averaged, with how the parts join  ->  sample one
 *   variant from the ranges (seeded)  ->  abstractor: worksheet + code, build and look in
 *   one step, self-review against its own checklist, fix  ->  independent score (audit)
 *
 * Usage: node bin/create.js <id> "<request>" [--style=toon] [--seed=N]
 * Logs: experiments/create/<id>.jsonl and <id>.summary.json
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { setMeta } from '../server/library.js';
import { snapshot } from '../src/versions.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const [id, request] = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const flags = Object.fromEntries(process.argv.slice(2).filter((a) => a.startsWith('--')).map((a) => { const [k, v] = a.slice(2).split('='); return [k, v ?? true]; }));
const STYLE = flags.style || 'toon', SEED = +(flags.seed || Date.now() % 100000);
const M = { classify: 'claude-haiku-5-5', research: 'claude-sonnet-5-5', abstractor: 'claude-opus-5-5', score: 'claude-opus-5-5' };
const THINKING_CAP = 6000, BUILD_LIMIT = 4;
if (!id || !request) { console.log('usage: node bin/create.js <id> "<request>" [--style=toon]'); process.exit(1); }

const LOGDIR = path.join(ROOT, 'experiments', 'create'); fs.mkdirSync(LOGDIR, { recursive: true });
const logFile = path.join(LOGDIR, id + '.jsonl'); fs.writeFileSync(logFile, '');
const T0 = Date.now(), stages = [];
const log = (rec) => { fs.appendFileSync(logFile, JSON.stringify({ t: +((Date.now() - T0) / 1000).toFixed(1), ...rec }) + '\n'); if (rec.msg) console.log(`[${((Date.now() - T0) / 1000).toFixed(0)}s] ${rec.type}: ${rec.msg}`); };
const doc = (f) => { try { return fs.readFileSync(path.join(ROOT, f), 'utf8'); } catch { return ''; } };
const lastJSON = (text) => {
  const objs = []; let d = 0, st = -1, inS = false, esc = false;
  for (let i = 0; i < text.length; i++) { const c = text[i]; if (inS) { if (esc) esc = false; else if (c === '\\') esc = true; else if (c === '"') inS = false; continue; } if (c === '"') inS = true; else if (c === '{') { if (!d++) st = i; } else if (c === '}' && d) { if (!--d) objs.push(text.slice(st, i + 1)); } }
  for (const o of objs.reverse()) { try { return JSON.parse(o); } catch { /* next */ } } return null;
};

/** One headless Claude Code session, logged turn by turn. */
function claude(stage, { prompt, system, model, effort = 'medium', tools = [], allowed = tools, env = {}, minutes = 15 }) {
  return new Promise((resolve) => {
    const t = Date.now();
    const args = ['-p', prompt, '--system-prompt', system, '--tools', tools.join(','), ...(allowed.length ? ['--allowedTools', ...allowed] : []), '--output-format', 'stream-json', '--verbose', '--permission-mode', 'acceptEdits', '--strict-mcp-config', '--no-session-persistence', '--model', model, '--effort', effort];
    const p = spawn('claude', args, { cwd: ROOT, env: { ...process.env, FORCE_PROMPT_CACHING_5M: '1', ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    let buf = '', result = null, turns = 0, tools_used = [], thinkChars = 0;
    const timer = setTimeout(() => p.kill('SIGTERM'), minutes * 60000);
    p.stdout.on('data', (d) => {
      buf += d; let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i); buf = buf.slice(i + 1); if (!line.trim()) continue;
        let ev; try { ev = JSON.parse(line); } catch { continue; }
        if (ev.type === 'assistant') { turns++; for (const c of ev.message?.content || []) { if (c.type === 'thinking') thinkChars += (c.thinking || '').length; if (c.type === 'tool_use') { const w = c.name === 'Bash' ? (c.input.command || '').replace(/^node bin\/kiln\.js /, 'kiln ').slice(0, 70) : c.name === 'Read' ? 'Read ' + path.basename(c.input.file_path || '') : c.name === 'WebSearch' ? 'search: ' + (c.input.query || '').slice(0, 60) : c.name === 'WebFetch' ? 'fetch: ' + (c.input.url || '').slice(0, 60) : c.name; tools_used.push(w); log({ type: 'tool', stage, msg: w }); } if (c.type === 'text' && c.text.trim()) log({ type: 'say', stage, text: c.text.slice(0, 1200) }); } }
        if (ev.type === 'result') result = ev;
      }
    });
    p.on('close', () => {
      clearTimeout(timer);
      const u = result?.usage || {}, secs = (Date.now() - t) / 1000;
      const rec = { stage, model, effort, seconds: +secs.toFixed(1), turns: result?.num_turns ?? turns, usd: +(result?.total_cost_usd || 0).toFixed(4), input: u.input_tokens || 0, cacheWrite: u.cache_creation_input_tokens || 0, cacheRead: u.cache_read_input_tokens || 0, output: u.output_tokens || 0, thinkChars, tools: tools_used.length, error: result?.is_error ? String(result.result).slice(0, 300) : null };
      stages.push(rec); log({ type: 'stage', ...rec, msg: `${stage} done in ${rec.seconds}s, $${rec.usd}, ${rec.output} written, ${rec.turns} turns` });
      resolve(String(result?.result || ''));
    });
  });
}

// ------------------------------------------------------------------ 1. classify
log({ type: 'start', msg: `${request} (style ${STYLE}, seed ${SEED})` });
const cls = lastJSON(await claude('classify', { model: M.classify, effort: 'low', system: 'You classify 3D asset requests. Reply with JSON only.', prompt: `Request: "${request}". Reply with ONLY {"family": "<general category noun, singular, lowercase, e.g. car, plant, chair, sword>", "subtype": "<specific kind, lowercase, e.g. sedan, fern, armchair, short sword; same as family if none>", "complex": <true for vehicles, buildings, creatures and machines>}` })) || { family: 'object', subtype: 'object', complex: true };
log({ type: 'classified', msg: `${cls.family} / ${cls.subtype}` });

// ------------------------------------------------------------------ 2. pattern library
const LIB = path.join(ROOT, 'patterns'); fs.mkdirSync(LIB, { recursive: true });
const libFile = path.join(LIB, cls.family.replace(/[^a-z0-9]+/g, '_') + '.json');
const lib = fs.existsSync(libFile) ? JSON.parse(fs.readFileSync(libFile, 'utf8')) : { family: cls.family, subtypes: {} };
let pattern = lib.subtypes[cls.subtype];
if (pattern) log({ type: 'library', msg: `hit: ${cls.family}/${cls.subtype} (researched ${pattern.researched})` });
else {
  log({ type: 'library', msg: `miss: researching ${cls.family}/${cls.subtype}` });
  const text = await claude('research', { model: M.research, effort: 'medium', tools: ['WebSearch', 'WebFetch'], minutes: 20,
    system: 'You are a product-design researcher for a 3D asset workshop. You gather real-world proportions from several real examples and describe how an object is built from parts. Be efficient: a few searches, then answer.',
    prompt: `Research the typical "${cls.subtype}" (${cls.family}) so a modeller can build a generic, unbranded one.
1. Pick 6 to 10 real examples from different makers, eras and sub-styles, including one or two unusual ones. Do not design around any one brand.
2. Find their real dimensions from reliable sources (manufacturer specifications or encyclopedia pages). Use at most 12 searches and 8 page reads.
3. Give each measurement as a range across the examples, and the important proportions as ratios.
4. Break the object into its main visible parts, and say how each one meets its neighbours, using only these joins: stuck_on (sits on the surface), inset (set into a recess), flush (level with the surface), blend (merges smoothly), wraps (goes around), through (passes through), seam (a groove between).
5. List optional features that vary between examples, with how common each is (0 to 1).
6. Compare the examples part by part. Under "constants", list what every example shares (the things that must be there for it to read as this object: "four wheels", "three-box side profile"). Under "varies", list where the examples differ, one entry per part and aspect: the slope, the edge treatment, the taper, the count, the outline. Give each either the distinct styles you saw (2 to 4 short names, with which example shows each) or a measured range. These become the adjustable options of the model, so only list differences you actually saw.
7. Look specifically at how the moving parts work, because the same part can move in different ways (a car door can be front-hinged, rear-hinged, scissor, butterfly, gullwing or sliding). For each moving part, list the mechanisms you found under "varies" with "kind": "mechanism", and for each one say where the hinge or track is, which way it turns or slides, and roughly how far.
Reply with ONLY this JSON:
{"scale_class": "<one of handheld, person, prop, vehicle, building, landmark, backdrop>", "examples": ["<name>", ...], "sources": ["<url>", ...],
 "dims_m": {"<measure>": [min, max], ...},
 "ratios": {"<ratio name>": [min, max], ...},
 "parts": [{"name": "<part>", "what": "<shape and position in one line>", "joins": [{"to": "<part>", "how": "<join>"}]}],
 "options": [{"name": "<feature>", "p": <0..1>, "what": "<one line>"}],
 "constants": ["<shared by every example>", ...],
 "varies": [{"part": "<part>", "kind": "<shape | size | count | colour | add_on | mechanism>", "aspect": "<what differs, e.g. bumper shape, roof slope, how the door opens>", "styles": [{"name": "<short name>", "what": "<one line; for a mechanism: hinge or track position, direction, how far>", "seen_on": "<example>", "share": <0..1, how common>}], "range": [min, max] or null}],
 "signature": "<one sentence: what makes it read as a ${cls.subtype} at a glance>"}` });
  pattern = lastJSON(text);
  if (!pattern?.dims_m) { log({ type: 'fail', msg: 'research returned no usable pattern: ' + text.slice(0, 300) }); process.exit(1); }
  pattern.researched = new Date().toISOString().slice(0, 10);
  // Re-read before writing: another run may have saved a sibling type of the same family meanwhile.
  const fresh = fs.existsSync(libFile) ? JSON.parse(fs.readFileSync(libFile, 'utf8')) : lib;
  fresh.subtypes = { ...fresh.subtypes, [cls.subtype]: pattern }; fs.writeFileSync(libFile, JSON.stringify(fresh, null, 2));
  log({ type: 'library', msg: `saved ${path.relative(ROOT, libFile)}: ${Object.keys(pattern.dims_m).length} measurements, ${pattern.parts.length} parts, ${pattern.constants?.length || 0} constants, ${pattern.varies?.length || 0} variations, ${pattern.sources?.length || 0} sources` });
}

// ------------------------------------------------------------------ 3. sample one variant (no tokens)
let s = SEED; const rnd = () => ((s = (s * 1664525 + 1013904223) % 4294967296) / 4294967296);
const pick = ([a, b]) => +(a + (b - a) * rnd()).toFixed(3);
const variant = { dims_m: Object.fromEntries(Object.entries(pattern.dims_m).map(([k, v]) => [k, Array.isArray(v) ? pick(v) : v])), ratios: Object.fromEntries(Object.entries(pattern.ratios || {}).map(([k, v]) => [k, Array.isArray(v) ? pick(v) : v])), options: (pattern.options || []).filter((o) => rnd() < o.p).map((o) => o.name) };
log({ type: 'variant', msg: `seed ${SEED}: ${Object.entries(variant.dims_m).slice(0, 4).map(([k, v]) => `${k} ${v}`).join(', ')}; options: ${variant.options.join(', ') || 'none'}`, variant });

// ------------------------------------------------------------------ 4. the abstractor
const SYSTEM = `Kiln is a code-first 3D asset workshop. Its full modelling reference and the chosen style follow.\n\n--- Kiln cheat sheet ---\n${doc('CHEATSHEET.md')}\n\n--- Style: ${STYLE} ---\n${doc(`styles/${STYLE}.md`)}\n\n--- Your role ---\nYou are the abstractor and modeller. You understand the object, translate it into primitives and code, check your own work against a checklist you write before building, and fix what is wrong. Work efficiently. Use Bash only for \`node bin/kiln.js ...\`. Plain language, no markdown.`;
const abstractorPrompt = `Make the asset "${id}" (file assets/${id}.kiln.js) for: "${request}".

Researched reference for a ${cls.subtype}, from ${pattern.examples?.join(', ') || 'several examples'} (real-world sizes; this build's chosen variant):
Sizes in metres: ${JSON.stringify(variant.dims_m)}
Ratios: ${JSON.stringify(variant.ratios)}
Optional features chosen for this variant: ${variant.options.join(', ') || 'none'}
Parts and how they join: ${pattern.parts.map((p) => `${p.name} (${p.what}; ${(p.joins || []).map((j) => `${j.how} ${j.to}`).join(', ')})`).join('; ')}
What makes it read as one: ${pattern.signature}
Same on every example (must all be present; put them in your checklist): ${(pattern.constants || []).join('; ') || 'not recorded'}
Where real examples differ (turn the 3 to 6 most visible into \`export const options\`, each naming the part it changes, with these styles as its choices or this range as its slider; the default is the most common one; a mechanism option changes the part's joint: its pivot, axis and range): ${(pattern.varies || []).map((v) => `${v.part} ${v.aspect}: ${v.styles?.length ? v.styles.map((s2) => `${s2.name} (${s2.what})`).join(' | ') : JSON.stringify(v.range)}`).join('; ') || 'not recorded; choose sensible options yourself'}
Scale class: ${pattern.scale_class || 'decide it from the cheat sheet'}. Set meta.scaleClass to it. For landmark or backdrop, keep the proportions but build the whole thing at the stand-in size from the cheat sheet, and set meta.realSize.

Worksheet, in order (block out first, then detail: big mistakes are cheap to fix before detail exists):
1. At the top of the file, write a comment with: your SUCCESS CHECKLIST (5 to 8 items you can verify from renders, from the request, the signature and the style checklist), then the PARTS PLAN with each part's size in metres worked out from the sizes and ratios above, exaggerated per the style. Leave out any detail smaller than the style allows.
2. BLOCKOUT: write the file with only the 3 to 6 big forms that set the silhouette and proportions. Set meta = { name: '${id}', budget: <from the style>, style: '${STYLE}' }. Build curved forms from side profiles (slab or lathe), rounded shapes or blobs, not plain boxes.
3. Build and look in ONE step: in the same reply, run \`node bin/kiln.js build ${id} --views="3/4,front,side,top" --cell=300\` and Read out/${id}.sheet.png. Fix proportions now if they are off.
4. DETAIL: add every remaining part in ONE Write of the whole file (never a series of small edits), then build and look again in one step.
5. Compare with your checklist, list the visible flaws, and fix them all in ONE edit, then a final build and look. At most ${BUILD_LIMIT} builds in total.
6. Finish with: the checklist items that pass, the ones that do not, and one sentence on the result.`;
const absText = await claude('abstractor', { model: M.abstractor, effort: 'medium', tools: ['Read', 'Write', 'Edit', 'Bash'], allowed: ['Read', 'Write', 'Edit', 'Bash(node bin/kiln.js:*)'], system: SYSTEM, prompt: abstractorPrompt, env: { MAX_THINKING_TOKENS: String(THINKING_CAP), KILN_JOB: 'create_' + id, KILN_BUILD_LIMIT: String(BUILD_LIMIT) }, minutes: 15 });
fs.rmSync(path.join(ROOT, 'out', `.job-create_${id}.count`), { force: true });
log({ type: 'abstractor_summary', msg: absText.replace(/\s+/g, ' ').slice(0, 400) });

// ------------------------------------------------------------------ 5. final build, independent score
const build = await new Promise((res) => { const p = spawn(process.execPath, [path.join(ROOT, 'bin/kiln.js'), 'build', id, '--views=3/4,front,side,back,top', '--cell=300'], { cwd: ROOT }); let o = ''; p.stdout.on('data', (d) => (o += d)); p.stderr.on('data', (d) => (o += d)); p.on('close', (c) => res({ ok: c === 0, out: o })); });
log({ type: 'build', msg: build.ok ? build.out.split('\n')[0] : 'FAILED ' + build.out.slice(-300) });
let score = null;
if (build.ok) {
  score = lastJSON(await claude('score', { model: M.score, effort: 'medium', tools: ['Read'], allowed: ['Read'], system: `You are an independent art reviewer for a 3D asset workshop. Style guide:\n${doc(`styles/${STYLE}.md`)}\nReply with JSON only.`,
    prompt: `Read out/${id}.sheet.png (labelled views of a 3D asset). Request: "${request}" in a cartoony cel-shaded style. Score it out of 100: reads as the requested object 30, proportions and silhouette 25, style (cel-shaded cartoon) 20, construction (parts join cleanly, nothing floating or buried) 15, technical 10. Reply with ONLY {"score": n, "summary": "<20 words>", "fixes": ["<part>: <change>", ...at most 4]}` }));
  log({ type: 'score', msg: score ? `${score.score}/100: ${score.summary}` : 'no usable score', score });
  setMeta(id, { title: id.replace(/_/g, ' '), prompt: request });
  snapshot(id, { note: `Abstractor pipeline, ${STYLE} style, seed ${SEED}`, by: 'kiln', extra: { costUsd: +stages.reduce((a, x) => a + x.usd, 0).toFixed(4), score: score?.score } });
  fs.writeFileSync(path.join(ROOT, 'out', id + '.critic.json'), JSON.stringify({ ...(score || {}), rescored: true, time: new Date().toISOString() }, null, 2));
}
const sum = (k) => stages.reduce((a, x) => a + (x[k] || 0), 0);
const summary = { id, request, style: STYLE, seed: SEED, seconds: Math.round((Date.now() - T0) / 1000), usd: +sum('usd').toFixed(4), tokens: { input: sum('input'), cacheWrite: sum('cacheWrite'), cacheRead: sum('cacheRead'), output: sum('output') }, stages, score: score?.score ?? null, builtOk: build.ok, buildLine: build.out.split('\n')[0] };
fs.writeFileSync(path.join(LOGDIR, id + '.summary.json'), JSON.stringify(summary, null, 2));
log({ type: 'done', msg: `$${summary.usd} in ${summary.seconds}s, score ${summary.score}` });
