/**
 * The modelling agents. A job is one request ("make a short sword", "thicken the
 * guard", "apply my notes"). It runs Claude Code headless in this folder under your
 * login, in this order:
 *
 *   brief  ->  builder (draft 0.1)  ->  [ reviewer  ->  (you approve, in oversight mode)  ->  builder revises ] x rounds
 *         ->  side-by-side judgement of draft against revision  ->  version 1
 *
 * The brief: before anything is modelled, the reviewer model reads the request and
 * what Kiln can do, and writes what success looks like (a checklist, sizes, a parts
 * plan, pitfalls). The builder works to it and the reviewer later scores against it.
 *
 * The reviewer is a separate agent that sees only the renders, the references, the
 * request and the style guide: never the builder's own account of its work.
 *
 * Token economy (each of these was measured or reasoned from the first real jobs):
 *  - a slim system prompt and a short tool list: about 6k fixed tokens per step instead of 38k
 *  - the cheat sheet and style guide are in the prompt, so the agent does not read source files
 *  - builds are capped by the kiln command itself (KILN_BUILD_LIMIT), not just by asking
 *  - the reviewer gets its pictures pre-rendered and only reads them: two or three steps
 *  - broken builds go straight back to the builder without spending a review on them
 *  - the cheat sheet and style guide sit in the system prompt, byte-identical for every
 *    role, so they are written to the cache once and re-read cheaply by later sessions
 *  - cache writes use the 5-minute lifetime (1.25x input price) instead of 1 hour (2x)
 *  - the builder builds and looks at the render in one step
 *  - the last revision is judged side by side against the draft, not by a second noisy score
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto'; // efficiency 2026-12-04: render cache keys
import { ROOT, DIR, uniqueId, setMeta, readNotes, writeNotes, listRefs, chooseStyle, styleOf } from './library.js';
import { saveRefs } from './refs.js';
import { snapshot, listVersions, restore as restoreVersion } from '../src/versions.js';
import { isLocal, detectLocal, runLocalBuilder, localChat, LOCAL_SYSTEM } from './local.js';
import { recordEvidence } from './evidence-hook.js'; // evidence store (docs/evidence.md): records reviews, never changes a prompt, never fails a job
import { builderLessons, beginLessons, endLessons } from './lesson-prompt.js'; // stage 6: the builder's lesson text comes from the selected lesson set
import { logExtras } from './job-log.js';
import { adapterFor, roleOf } from './adapters/index.js'; // stage 9 (H1): one interface per role; claude-code by default (docs/agents.md)
import { claudeCode, bindClaudeCode, claudeVersion } from './adapters/claude-code.js';
import './adapters/local.js';
import { firstDraftExtras, briefExtras, takeBrief, candidatesFor, firstDraftLoop, partsOn, firstDraftSpec } from './first-drafts.js'; // stage 7: exemplars, structured briefs, candidates; each off by default, and then the prompts are unchanged // stage 3: kilnCommit and per-stage cost on new jobs/log.jsonl rows

export const MODELS = [['claude-opus-5-5', 'Opus 5.5'], ['claude-fable-5-2', 'Fable 5.2'], ['claude-sonnet-5-5', 'Sonnet 5.5'], ['claude-haiku-5-5', 'Haiku 5.5']];
export const EFFORTS = [['auto', 'Auto (high for new items, medium for edits)'], ['low', 'Low'], ['medium', 'Medium'], ['high', 'High'], ['xhigh', 'Extra high']];
const DEFAULTS = { builderModel: 'claude-opus-5-5', criticModel: 'claude-fable-5-2', builderEffort: 'auto', criticEffort: 'medium', oversight: false, assisted: true, lookModel: 'claude-haiku-5-5', passScore: 90, plateauPoints: 2, maxBuilds: 6, trace: false, brief: true, research: true };
const CONFIG_FILE = process.env.KILN_CONFIG ? path.resolve(process.env.KILN_CONFIG) : path.join(ROOT, 'kiln.config.json');   // KILN_CONFIG: another file (tests), as src/gates.js and src/lessons.js read it
export const getConfig = () => { try { return { ...DEFAULTS, ...JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8')) }; } catch { return { ...DEFAULTS }; } };
export function setConfig(patch) {
  const ok = {}; for (const k of ['builderModel', 'criticModel', 'oversight', 'builderEffort', 'criticEffort', 'maxBuilds', 'passScore', 'plateauPoints', /* efficiency 2026-12-04 */ 'trace', 'assisted', 'localServers', 'brief', 'research']) if (patch[k] !== undefined) ok[k] = patch[k];
  for (const k of ['builderModel', 'criticModel']) if (ok[k] && !isLocal(ok[k]) && !MODELS.some((m) => m[0] === ok[k])) delete ok[k];
  if (ok.builderEffort && !EFFORTS.some((e) => e[0] === ok.builderEffort)) delete ok.builderEffort;
  let cur = {}; try { cur = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8')); } catch { /* none yet */ }
  delete cur.editEffort;
  fs.writeFileSync(CONFIG_FILE, JSON.stringify({ ...cur, ...ok }, null, 2)); return getConfig();
}

const jobs = new Map();
let emit = () => {};
export const onJobEvent = (fn) => (emit = fn);
let emitThink = () => {};
export const onThinkEvent = (fn) => (emitThink = fn);
/** A short live title for the thinking, like Claude Code's: the opening of the newest paragraph, as an -ing phrase. */
function thinkTitle(text) {
  const paras = text.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
  let p = paras.at(-1) || ''; if (p.length < 25) p = paras.at(-2) || '';         // wait for a few words before showing a new title
  let t = (p.match(/^\*\*(.+?)\*\*/)?.[1] || p.split(/(?<=[.;:!?])\s|,\s(?:then|and|so)\s/)[0]).replace(/^(I'm|I am|I'll|I will|Now I'm|Now I am|Let me|I need to|I want to)\s+/i, '').trim();
  if (!t) return '';
  t = t[0].toUpperCase() + t.slice(1);
  if (t.length > 64) t = t.slice(0, 64).replace(/\s+\S*$/, '');
  return t.replace(/[.;:,]+$/, '');
}
function pushThink(job, who, chunk, force) {
  const k = (job.think ||= { text: '', title: '', who, t: 0 });
  if (chunk) { if (k.who !== who) { k.text += `\n\n[${who}]\n`; k.who = who; } k.text = (k.text + chunk).slice(-6000); const t = thinkTitle(k.text); if (t) k.title = t; }
  const now = Date.now(); if (!force && now - k.t < 200) return; k.t = now;
  emitThink({ jobId: job.jobId, id: job.id, title: k.title, text: k.text, who: k.who });
}
export const listJobs = () => [...jobs.values()].map(view);
/**
 * F-626: the reference choice made at a review, per asset id while its job runs: { mode: 'stick' | 'balanced' | 'own', off: [files] }.
 * 'balanced' with every picture on is today's behaviour (refText unchanged). Cleared when the job ends.
 */
const refChoice = new Map();
export function setRefChoice(id, d) {
  const mode = ['stick', 'balanced', 'own'].includes(d?.refMode) ? d.refMode : 'balanced', known = new Set(listRefs(id).map((r) => r.file));
  const off = [...new Set((Array.isArray(d?.refsOff) ? d.refsOff : []).map(String).filter((f) => known.has(f)))];
  if (mode === 'balanced' && !off.length) refChoice.delete(id); else refChoice.set(id, { mode, off });
  return { mode, off };
}
const view = ({ proc, resolveDecision, ...j }) => ({ ...j, progress: progress(j) });

function log(job, text, kind = 'info') {
  job.log.push({ t: Date.now(), kind, text: String(text).slice(0, 700) });
  if (job.log.length > 400) job.log.splice(0, job.log.length - 400);
  emit(view(job));
}

// ------------------------------------------------------------------ stages, progress, estimates
const TYPICAL = { render: 3, research: 90, brief: 15, model: 120, edit: 90, review: 15, revise: 90, judge: 15, save: 3 };          // seconds, before any history exists
/**
 * F-622: how long a stage took in your own past jobs, as { expect, hist }: expect is the median, hist the sorted past
 * durations (at most 40, newest jobs), which the app uses to re-estimate a stage that runs past its estimate. Same stage,
 * and the same builder model when at least 3 of its jobs exist. The request's size did not predict a stage's length
 * (prompt length vs model time r = 0.13 over 12 jobs, 2026-12-10), so it is not used.
 */
export function stageHistory(key, { model = null, rows = null } = {}) {
  try {
    rows ||= fs.readFileSync(path.join(ROOT, 'jobs', 'log.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    const of = (rs) => rs.flatMap((r) => (r.stages || []).filter((s) => s.key.replace(/\d+$/, '') === key && s.seconds > 3).map((s) => s.seconds)).slice(-40).sort((a, b) => a - b);
    let xs = model ? of(rows.filter((r) => r.models?.builder === model || (key === 'review' || key === 'judge' ? r.models?.critic === model : false))) : [];
    if (xs.length < 3) xs = of(rows);
    if (xs.length >= 3) return { expect: xs[Math.floor(xs.length / 2)], hist: xs };
  } catch { /* no history */ }
  return { expect: TYPICAL[key], hist: [] };
}
const expected = (key, model) => stageHistory(key, { model }).expect;
function makeStages(job) {
  const st = [...(job.useResearch ? [{ key: 'research', label: 'Look up real examples and blueprints' }] : []), ...(job.useBrief ? [{ key: 'brief', label: 'Define what success looks like' }] : []), { key: job.kind === 'create' ? 'model' : 'edit', label: job.kind === 'create' ? 'Model the first draft' : 'Make the change' }];
  for (let r = 1; job.critic && r <= job.rounds; r++) { st.push({ key: 'review' + r, label: `Review ${r}` }); st.push({ key: 'revise' + r, label: `Revise after review ${r}`, maybe: true }); }
  if (job.critic && job.rounds) st.push({ key: 'judge', label: 'Compare the revision with the draft', maybe: true });
  st.push({ key: 'save', label: 'Save the version' });
  const modelFor = (k) => (/^(review|judge)/.test(k) ? job.models?.critic : job.models?.builder);
  return st.map((s) => ({ ...s, state: 'pending', ...stageHistory(s.key.replace(/\d+$/, ''), { model: modelFor(s.key) }) }));
}
function stage(job, key, state) {
  const s = job.stages.find((x) => x.key === key); if (!s) return;
  if (state === 'active') { s.started = Date.now(); job.label = s.label; job.status = key.replace(/\d+$/, ''); }
  if (state === 'done' || state === 'skipped') s.ended = Date.now();
  s.state = state; emit(view(job));
}
/**
 * Seconds left in an active stage. Inside its estimate: the estimate minus the time spent. Past it, from the past jobs
 * whose same stage ran at least this long (the median of those, minus the time spent), or half the time spent when none
 * did: never a small fixed number. The app has the same rule (viewer/main.js stageLeft).
 */
export function stageLeft(s, el) {
  if (el < s.expect) return Math.max(s.expect * 0.08, s.expect - el);
  const longer = (s.hist || []).filter((x) => x > el);
  return Math.max(30, longer.length ? longer[Math.floor(longer.length / 2)] - el : el * 0.5);
}
function progress(job) {
  if (!job.stages) return null;
  let done = 0, total = 0, left = 0;
  for (const s of job.stages) {
    if (s.state === 'skipped') continue;
    const w = s.expect * (s.maybe && s.state === 'pending' ? 0.6 : 1);                 // a revision may not be needed
    total += w;
    if (s.state === 'done') done += w;
    else if (s.state === 'active') { const el = (Date.now() - s.started) / 1000, f = Math.min(0.95, el / s.expect); done += w * f; left += stageLeft(s, el); }
    else left += w;
  }
  return { fraction: job.ended ? 1 : Math.min(0.99, done / (total || 1)), secondsLeft: job.ended ? 0 : Math.round(left), waiting: job.status === 'awaiting' };
}

// ------------------------------------------------------------------ running Claude Code
const ROLE = {
  builder: 'You are the modeller inside Kiln. You write and revise one asset file, build it, look at the render, and fix what is wrong. Work efficiently: think, write the whole file in one go, build and look in the same step, fix. Use Bash only for `node bin/kiln.js ...`. Plain language, no markdown, in what you say.',
  critic: 'You are a detail-focused art reviewer for Kiln. You judge renders against a request, its success brief and the style guide above, and reply with JSON only. You know exactly what the Kiln vocabulary above can and cannot do, so you only ask for changes it can make. You never edit files.',
  research: 'You are the researcher for Kiln. You find how real examples of an object are built: blueprints, technical drawings and spec sheets for made things; botanical, anatomical or field-guide structure for natural things. You average several examples into one generic, unbranded reference. Be efficient: a few searches, then answer with JSON only.',
  brief: 'You are the art director for Kiln. Before anything is modelled, you turn a request into a short brief that tells the modeller what success looks like and how to get there with the Kiln vocabulary above. You never write the asset file yourself.',
};
const doc = (f) => { try { return fs.readFileSync(path.join(ROOT, f), 'utf8'); } catch { return ''; } };
/** Identical for every role and every job in the same style, so it is cached once and re-read cheaply. Keep anything else job-specific out of it. */
const SHARED = (id) => `Kiln is a code-first 3D asset workshop. Its full modelling reference and the style chosen for this asset follow.\n\n--- Kiln cheat sheet ---\n${doc('CHEATSHEET.md')}\n\n--- Style guide for this asset ---\n${styleOf(id).text}`;
const systemFor = (who, id) => `${SHARED(id)}\n\n--- Your role ---\n${ROLE[who]}`;
function runClaude(job, { prompt, who, model, effort, minutes = 15, tools, env = {}, key = who, system = systemFor(who, job.id), onPartial = null }) {
  // stage 9 (H1): the role's adapter. claude-code (the default for every role) is the code below, unchanged; another adapter takes the call here.
  const route = adapterFor(roleOf(who, key), getConfig());
  if (route.adapter.name !== 'claude-code') return runViaAdapter(job, route, { role: roleOf(who, key), prompt, who, key, model: route.model || model, effort, tools, minutes, env, system, onPartial });
  return new Promise((resolve, reject) => {
    const t0 = Date.now(), trace = getConfig().trace ? fs.createWriteStream((fs.mkdirSync(path.join(ROOT, 'jobs', 'traces'), { recursive: true }), path.join(ROOT, 'jobs', 'traces', `${job.jobId}-${(job.runs ||= []).length}-${key}.jsonl`))) : null;
    (job.runs ||= []);
    trace?.write(JSON.stringify({ t: Date.now(), type: 'kiln_prompt', who, key, model, effort, chars: prompt.length, prompt, system }) + '\n');
    const args = ['-p', prompt, '--system-prompt', system, '--tools', tools.join(','), ...(tools.length ? ['--allowedTools', ...tools.map((t) => (t === 'Bash' ? 'Bash(node bin/kiln.js:*)' : t))] : []),
      '--output-format', 'stream-json', '--verbose', '--permission-mode', 'acceptEdits', '--strict-mcp-config', '--no-session-persistence', '--model', model];
    if (effort) args.push('--effort', effort);
    // Stream as it is written: readable thinking summaries for the collapsible "thinking" line, and the reply when a caller wants it.
    args.push('--include-partial-messages', '--thinking-display', 'summarized');
    let partial = '';
    // 5-minute cache writes cost 1.25x input instead of 2x for the 1-hour default; no gap inside a job comes close to 5 minutes.
    const proc = spawn('claude', args, { cwd: ROOT, env: { ...process.env, FORCE_PROMPT_CACHING_5M: '1', ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    job.proc = proc;
    let buf = '', result = null, err = '';
    const timer = setTimeout(() => { log(job, `The ${who} ran past ${minutes} minutes; stopping it`, 'error'); job.timedOut = key; /* efficiency 2026-12-04 */ proc.kill('SIGTERM'); }, minutes * 60000);
    proc.stdout.on('data', (d) => {
      buf += d; let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i); buf = buf.slice(i + 1); if (!line.trim()) continue;
        trace?.write(`{"t":${Date.now()},"ev":${line}}\n`);
        let ev; try { ev = JSON.parse(line); } catch { continue; }
        if (ev.type === 'stream_event') {
          const e = ev.event || {}, d = e.delta || {};
          if (e.type === 'content_block_start' && e.content_block?.type === 'thinking' && job.think?.text) pushThink(job, who, '\n\n');
          else if (d.type === 'thinking_delta' && d.thinking) pushThink(job, who, d.thinking);
          else if (e.type === 'content_block_stop' && job.think) pushThink(job, who, '', true);
          else if (onPartial && d.type === 'text_delta') { partial += d.text; onPartial(partial); }
          continue;                                                       // only finished messages go to the log
        }
        if (ev.type === 'assistant') for (const c of ev.message?.content || []) {
          if (c.type === 'text' && c.text.trim()) {
            // The builder's own plan: "STEP 1: ..." lines become checklist items, "DONE 1" ticks one off.
            let shown = [];
            for (const l of c.text.split('\n')) {
              const s = l.match(/^\s*STEP\s+(\d+)\s*[:.]\s*(.+)$/i), d = l.match(/^\s*DONE\s+(\d+)\s*$/i);
              if (s && who === 'builder') { const n = +s[1]; if (!job.plan.some((p) => p.n === n)) job.plan.push({ n, text: s[2].trim().slice(0, 90), done: false }); }
              else if (d && who === 'builder') { for (const p of job.plan) if (p.n <= +d[1]) p.done = true; }
              else shown.push(l);
            }
            if (shown.join('').trim() && who === 'builder') log(job, shown.join('\n').trim(), who);
          }
          if (c.type === 'tool_use') {
            const inp = c.input || {}, f = inp.file_path ? path.basename(inp.file_path) : '', cmd = inp.command || '';
            const what = c.name === 'Bash' ? (/kiln\.js build/.test(cmd) ? 'Building and rendering' : /kiln\.js look/.test(cmd) ? 'Rendering more views' : /kiln\.js ask/.test(cmd) ? 'Asking the reviewer for help: ' + (cmd.match(/ask\s+\S+\s+["'](.{0,110})/)?.[1] || '') : /kiln\.js/.test(cmd) ? 'Running kiln ' + (cmd.match(/kiln\.js\s+(\w+)/)?.[1] || '') : 'Tried a command outside Kiln (not allowed)')
              : c.name === 'Read' ? (/\.(png|jpe?g|webp)$/i.test(f) ? `Looking at ${f}` : `Reading ${f}`) : c.name === 'Write' ? `Writing ${f}` : c.name === 'Edit' ? `Editing ${f}` : c.name;
            if (c.name === 'Bash' && /kiln\.js build/.test(cmd)) job.builds++;
            if (c.name === 'Edit' && who === 'builder' && /\.kiln\.js$/.test(f)) job.lastEdit = { t: Date.now(), text: String(inp.new_string || '').slice(0, 1500) };   // F-620: the app outlines the parts an edit names
            log(job, what, 'tool');
          }
        }
        if (ev.type === 'result') {
          result = ev; const u = ev.usage || {};
          job.usage.input += u.input_tokens || 0; job.usage.cacheWrite += u.cache_creation_input_tokens || 0; job.usage.cacheRead += u.cache_read_input_tokens || 0; job.usage.output += u.output_tokens || 0;
          job.cost += ev.total_cost_usd || 0; job.steps += ev.num_turns || 0;
          job.runs.push({ key, who, model, provider: 'claude-code', version: claudeVersion(), effort: effort || null, seconds: Math.round((Date.now() - t0) / 1000), turns: ev.num_turns || 0, promptChars: prompt.length, input: u.input_tokens || 0, cacheWrite: u.cache_creation_input_tokens || 0, cacheRead: u.cache_read_input_tokens || 0, output: u.output_tokens || 0, costUsd: +(ev.total_cost_usd || 0).toFixed(4) });
        }
      }
    });
    proc.stderr.on('data', (d) => (err += d));
    proc.on('error', (e) => { clearTimeout(timer); reject(new Error('Could not start Claude Code: ' + e.message)); });
    proc.on('close', (code) => {
      clearTimeout(timer); job.proc = null; trace?.end();
      if (job.cancelled) return reject(new Error('cancelled'));
      if (!result || result.is_error) return reject(new Error((result?.result || err || `Claude Code exited with code ${code}`).slice(0, 500)));
      resolve(result.result || '');
    });
  });
}
/** A role served by another adapter (docs/agents.md): its text, with the run recorded as runClaude records its own. */
async function runViaAdapter(job, route, o) {
  const t0 = Date.now(), r = await route.adapter.run({ ...o, job });
  (job.runs ||= []).push({ key: o.key, who: o.who, model: r.model ?? o.model, provider: r.provider ?? route.adapter.provider, version: r.version ?? null, effort: o.effort || null, seconds: Math.round((Date.now() - t0) / 1000), turns: 1, promptChars: o.prompt.length, input: r.usage?.input || 0, cacheWrite: 0, cacheRead: 0, output: r.usage?.output || 0, local: r.usage?.local || 0, costUsd: +(r.cost || 0).toFixed(4) });
  job.cost += r.cost || 0; job.usage.local += r.usage?.local || 0;
  return r.text;
}
/** A builder run, plus the cost of any questions it put to the reviewer (bin/kiln.js ask records them). */
async function runClaudeWithAsks(job, opts) {
  const f = path.join(DIR.out, `.job-${job.jobId}.asks`), before = fs.existsSync(f) ? fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).length : 0;
  try { return await runClaude(job, opts); } finally {
    const rows = fs.existsSync(f) ? fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).slice(before).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean) : [];
    for (const r of rows) {
      const u = r.usage || {}; job.cost += r.costUsd || 0; (job.asks ||= []).push({ question: r.question, answer: r.answer });
      job.usage.input += u.input_tokens || 0; job.usage.cacheWrite += u.cache_creation_input_tokens || 0; job.usage.cacheRead += u.cache_read_input_tokens || 0; job.usage.output += u.output_tokens || 0;
      log(job, `Reviewer's answer: ${r.answer}`, 'critic');
    }
  }
}
function kiln(args) {
  return new Promise((resolve) => {
    const p = spawn(process.execPath, [path.join(ROOT, 'bin/kiln.js'), ...args], { cwd: ROOT });
    let out = ''; p.stdout.on('data', (d) => (out += d)); p.stderr.on('data', (d) => (out += d));
    p.on('close', (code) => resolve({ ok: code === 0, out }));
  });
}

// ------------------------------------------------------------------ prompts
// A local model gets its own system prompt: the cheat sheet, a style digest and the local primer
// (lessons and shape recipes for models that struggle to picture objects). Small context windows
// cannot hold the full style guide. It is byte-identical across calls, so local servers that keep
// a prompt cache (LM Studio, llama.cpp) reuse it.
const styleDigest = (id) => `--- Style for this asset, in brief ---\n${styleOf(id).brief}`;
export const localSystem = (id) => `${LOCAL_SYSTEM}\n\n--- Kiln cheat sheet ---\n${doc('CHEATSHEET.md')}\n\n${styleDigest(id)}\n\n${doc('LOCAL-PRIMER.md')}`;
const LOCAL_RULES = (job) => `
Rules:
- Reply with the complete file assets/${job.id}.kiln.js in one \`\`\`js block and no other text. Never send a fragment.
- Use only the functions, option names, swatches, finishes and details in the cheat sheet. Every part needs a unique name.
- Set meta.name to '${job.id}' and a sensible meta.budget, and stay inside it.
- Also export \`options\` with 2 or 3 simple choices (a colour, a size), as shown in the cheat sheet, and use them in the code.
- Prefer simple shapes that build first time over clever ones.
- Every part touches the part it belongs to (sink it 2 to 5 mm); nothing floats or hides fully inside another part. Part thickness follows the style.`; // review-lessons 2026-12-04
// review-lessons 2026-12-04: builder-only checklist distilled from the stored reviews (audit/review-lessons.md).
// It is sent to the builder only; the reviewer's prompt, STYLE.md and CHEATSHEET.md are unchanged so scores stay comparable.
const BOLD = new Set(['low-poly', 'toon', 'voxel']);   // styles whose rule is 'thick parts, few details'; any other style sets its own
const reviewLessons = (id) => builderLessons(id, { style: styleOf(id).preset, config: getConfig() });   // stage 6: from the lesson store (src/lessons.js); set v1 is REVIEW_LESSONS below, byte for byte
const REVIEW_LESSONS = `
Self-check before you finish (the reviewer marked these down most often on first drafts):
- Main mass first: in the side and front views, does the overall outline match the reference/research (rise, height, width, where it is widest)? Fix the big shape before any detail.
- Thickness: no part thinner than about 1/12 of the asset's largest size unless the request says thin. Blades at least 18% as thick as wide, trunks, poles, rims, fingers, plates and soil discs chunky. When unsure, make it 25% thicker.
- Contact: every part touches or sinks 2 to 5 mm into the part it belongs to. Nothing floats, stands off, sits coplanar with another face (z-fight), or hides fully inside another part. Check the side view for gaps.
- Integration: corners, fenders, haunches and hoods of one body are cut from or kept out of ONE shared blob (.cut / .keep), not separate pods bolted on.
- Recesses are cut, not painted: holes, slots, scoops, keyholes and panels are a real cut with a darker insert set back, never a dark shape on the surface.
- Trim stands 5 to 12 mm proud with an undercut so a dark seam line shows; a lid overhangs its base; caps wrap the corners they sit on.
- No plain primitive for a visible part: every large box or tube gets one step, flare, taper, crease, frame or sleeve so its outline is not a bare slab.
- Readable at full-asset distance: grooves, keyholes, streaks and serrations at least 2% of the asset size and few and bold; drop details that would only read in a close-up.
- Value and accents: each material has a light-to-dark grad (not one flat tone), the accent colour is used only on the focal/accent parts and differs from neighbouring trim, metals are mid-grey not near-black, gems are deep coloured with a faint emissive (a quarter strength or less), never washed-out pink.
- Variety: repeated organic pieces (lumps, strands, fronds) vary in size 0.7x to 1.3x and are placed unevenly; the outline is not a perfect ring.
- Visibility: anything the request names (seats, dash, cargo, inner layer) must be visible in at least one standard view; use glass finish or openings to show interiors.
- Numbers: overall size within 5% of the brief's SIZE, triangles inside budget with no dense segments on flat faces and no sliver triangles.
Look at your last render against each line and fix any that fail before handing in.`;
const RULES = (job, cfg) => (isLocal(cfg.builderModel) && !job.rescue ? LOCAL_RULES(job) : CLAUDE_RULES(job, cfg));
const CLAUDE_RULES = (job, cfg) => `
Rules:
- Everything you need is in the cheat sheet and style guide in your instructions. Do not read src/ or README.md.${fs.existsSync(path.join(ROOT, 'src/parts.js')) ? ' (src/parts.js lists the ready-made pieces if you want one.)' : ''}
- You may create or edit ONLY assets/${job.id}.kiln.js.
- First, write your plan as one message of 4 to 6 lines, each in the form "STEP 1: <a few words>". When you finish a step, put a line "DONE 1" (with its number) in your next message.
- Build and look in ONE step: in the same reply, call Bash with \`node bin/kiln.js build ${job.id} --views="3/4,front,side,back" --cell=300\` (add \`open\` to the views if anything has a hinge or slide: it shows the model fully opened, from above) and Read out/${job.id}.sheet.png. Never spend a separate step just to open the picture. Add close-ups to the same build command when a detail matters, for example \`--views="3/4,front,3/4@0.8x3"\`.
- Build and look commands are limited and the tool refuses more. Get it right in few builds: decide all the fixes from one look, then apply them together. If you are unhappy with something and have builds left, fix it now instead of only mentioning it.
- If you are unsure how to build ONE specific thing (a shape you cannot picture in these primitives, which way a hinge turns, a part that still looks wrong after one fix), ask before guessing: \`node bin/kiln.js ask ${job.id} "<part>: <one specific question>"\`. A senior reviewer looks at your current build and tells you how to do it. Build first so there is something to look at. You get 2 questions per job, and they do not count as builds. Asking early is cheaper than rebuilding a part three times.
- The build must finish with no ERROR lines and inside meta.budget.
- Every asset ships with options and, where it applies, moving parts (see "Options" and "Moving parts" in the cheat sheet). Export 2 to 6 \`options\`, each naming the part it changes and each choice looking clearly different; follow the brief's OPTIONS line if there is one. Give every part that would move in a game its own part with a \`joint\` (the brief's MOVES line), and add an \`anchor\` wherever a game would attach something. Export \`states\` when the brief's STATES line lists any (see "States" in the cheat sheet). On an edit, keep the options, joints and anchors that exist and keep them working.
- Before you finish, re-read the request and check that every named part, material, finish and effect is in the file and visible in your last render.
${reviewLessons(job.id)}
- Finish with two to four plain sentences: what you made or changed, and anything you are not happy with.`; // review-lessons 2026-12-04: self-check added above

export function refText(id, marks) {
  const choice = refChoice.get(id), off = new Set(choice?.off || []);   // F-626: what the user chose at the last review (nothing chosen: as before)
  const refs = listRefs(id).filter((r) => !off.has(r.file));
  if (choice?.mode === 'own' && listRefs(id).length) return 'There are no reference images to use: at the last review the user chose "Use your own judgement", so the pictures are not shown any more. Work from the written request, the brief and the review. A reviewer must not lower the score because the result departs from a reference picture.';
  if (!refs.length) return 'There are no reference images.';
  let t = `Reference images (Read each one once, before modelling):\n${refs.map((r) => '- ' + path.relative(ROOT, r.path)).join('\n')}`;
  marks = marks?.filter((m) => !off.has(m.file) && ![...off].some((f) => f.replace(/\.\w+$/, '') === m.file));
  if (marks?.length) t += `\nThe user marked up some references. Files ending in "_marked" show numbered marks drawn on the image:\n${marks.map((m) => `- ${m.file} mark ${m.n}: ${m.label || '(no label: pay attention to this area)'}`).join('\n')}`;
  if (choice?.mode === 'stick') t += '\nThe user chose "Stick to the references": the pictures are the target. The modeller corrects every visible difference from them (proportions, silhouette, details); a reviewer counts each visible difference as a fix.';
  return t;
}
const briefText = (job) => (job.brief ? `The success brief, agreed before modelling (follow it; the result will be judged against it):\n${job.brief}\n` : '') + researchText(job);
const researchText = (job) => (job.research ? `Researched reference from real examples (match these proportions, landmarks and anatomy, exaggerated only as the style asks; never copy one branded design):\n${job.research}\n` : '');

// ------------------------------------------------------------------ research: blueprints and specs (made things) or structure (natural things), cached per type
function lastJSONObj(t) {
  const end = t.lastIndexOf('}');
  for (let i = t.lastIndexOf('{'); i >= 0; i = i ? t.lastIndexOf('{', i - 1) : -1) { try { return JSON.parse(t.slice(i, end + 1)); } catch { /* try an earlier brace */ } }
  return null;
}
const rng = (v) => (Array.isArray(v) ? (v[0] === v[1] ? `${v[0]}` : `${v[0]} to ${v[1]}`) : String(v));
function compactResearch(r) {
  const L = [];
  if (r.examples?.length) L.push(`Averaged from: ${r.examples.join(', ')}.`);
  if (r.dims_m) L.push(`Sizes in metres: ${Object.entries(r.dims_m).map(([k, v]) => `${k} ${rng(v)}`).join('; ')}.`);
  if (r.ratios && Object.keys(r.ratios).length) L.push(`Ratios: ${Object.entries(r.ratios).map(([k, v]) => `${k} ${rng(v)}`).join('; ')}.`);
  if (r.landmarks?.length) L.push(`Landmarks: ${r.landmarks.map((x) => `${x.name} at ${x.at}`).join('; ')}.`);
  if (r.anatomy?.length) L.push(`Anatomy: ${r.anatomy.map((x) => `${x.part} (${x.what}${x.joins ? '; ' + (Array.isArray(x.joins) ? x.joins.join(', ') : x.joins) : ''})`).join('; ')}.`);
  if (r.constants?.length) L.push(`Every example has: ${r.constants.join('; ')}.`);
  if (r.varies?.length) L.push(`Examples differ in: ${r.varies.map((v) => `${v.part} ${v.aspect}: ${v.styles?.length ? v.styles.join(' | ') : rng(v.range)}`).join('; ')}.`);
  if (r.signature) L.push(`Reads as one because: ${r.signature}`);
  return L.join('\n').slice(0, 2600);
}
async function research(job, cfg) {
  const cls = lastJSONObj(await runClaude(job, { who: 'research', key: 'classify', model: cfg.lookModel || DEFAULTS.lookModel, effort: 'low', minutes: 2, tools: [],
    prompt: `Request: "${job.prompt.slice(0, 400)}". Reply with ONLY {"family": "<general noun, singular, lowercase: car, tree, chair, sword>", "subtype": "<specific kind, lowercase: sedan, weeping willow, armchair, short sword; same as family if none>", "made": <true for manufactured or built things with designs and drawings (vehicles, furniture, weapons, tools, buildings, machines); false for plants, animals, people, rocks, terrain and fantasy creatures>}` }));
  if (!cls?.family) throw new Error('could not tell what kind of object this is');
  const LIB = path.join(ROOT, 'patterns'); fs.mkdirSync(LIB, { recursive: true });
  const file = path.join(LIB, cls.family.replace(/[^a-z0-9]+/g, '_') + '.json'), sub = cls.subtype || cls.family;
  const lib = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : { family: cls.family, subtypes: {} };
  const hit = lib.subtypes?.[sub]?.reference;
  if (hit) { log(job, `Reference library hit: ${cls.family} / ${sub} (researched ${hit.researched})`); return compactResearch(hit); }
  log(job, `Researching ${cls.made ? 'blueprints and specs' : 'the structure'} of a ${sub}`);
  const how = cls.made
    ? 'It is a made object. Pick 2 or 3 common, representative real models from different makers. For each, find the spec-sheet dimensions (manufacturer or encyclopedia pages) and an orthographic blueprint or technical drawing (side, front and top views: blueprint collections, patent drawings or manufacturer drawings). From the drawings, read where the key landmarks sit as fractions of the overall length, height or width (for a car: front and rear axles, base and top of the windscreen, A, B and C pillars, beltline, roof start and end, bumper height; for anything else, its equivalents), and how the visible panels and parts divide and join (seams, hinges, what stands proud or is inset). Skip service manuals and assembly instructions: internals that cannot be seen do not matter.'
    : 'It is a natural or organic thing, so there are no blueprints. Use botanical, anatomical or field-guide sources for its structure: how it grows or is built, the main masses and their proportions, how many of each part, how parts branch or attach, and what gives the silhouette its character.';
  const r = lastJSONObj(await runClaude(job, { who: 'research', key: 'research', model: isLocal(cfg.criticModel) ? DEFAULTS.criticModel : cfg.criticModel, effort: 'medium', minutes: 10, tools: ['WebSearch', 'WebFetch'],
    prompt: `Research "${sub}" (${cls.family}) so a 3D modeller can build a generic, unbranded one with the right anatomy, for: "${job.prompt.slice(0, 400)}".
${how}
Average across the examples; never base it on one design. Use at most 8 searches and 5 page reads.
Reply with ONLY this JSON:
{"examples": ["<name>", ...], "sources": ["<url>", ...], "dims_m": {"<measure>": [min, max], ...}, "ratios": {"<ratio>": [min, max], ...},
 "landmarks": [{"name": "<landmark>", "at": "<position as fractions, e.g. 0.62 of length from the rear, 0.58 of height>"}],
 "anatomy": [{"part": "<part>", "what": "<shape, size and position in one line>", "joins": "<how it meets its neighbours: proud, inset, flush, blends, seam, hinge>"}],
 "constants": ["<every example has this>", ...], "varies": [{"part": "<part>", "aspect": "<what differs>", "styles": ["<name>", ...], "range": [min, max] or null}],
 "signature": "<one sentence: what makes it read as a ${sub} at a glance>"}` }));
  if (!r?.dims_m && !r?.anatomy) throw new Error('the research came back without usable numbers');
  r.researched = new Date().toISOString().slice(0, 10); r.made = !!cls.made;
  const fresh = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : lib;
  fresh.subtypes = { ...fresh.subtypes, [sub]: { ...(fresh.subtypes?.[sub] || {}), reference: r } };
  fs.writeFileSync(file, JSON.stringify(fresh, null, 2));
  log(job, `Saved to the reference library: ${Object.keys(r.dims_m || {}).length} sizes, ${r.landmarks?.length || 0} landmarks, ${r.anatomy?.length || 0} parts, ${r.sources?.length || 0} sources`);
  return compactResearch(r);
}
const request = (job) => (job.kind === 'create' ? job.prompt : `${job.prompt || 'Apply the notes.'}${job.notes?.length ? '\nNotes pinned on parts:\n' + job.notes.map((n) => `- on "${n.part}": ${n.text}`).join('\n') : ''}`);

const createPrompt = (job, cfg) => `Make a new asset with id "${job.id}" (file assets/${job.id}.kiln.js) for this request:
"""
${job.prompt}
"""
${refText(job.id, job.marks)}
${briefText(job)}
Start the file with a short comment plan: parts, sizes in metres, swatches, finishes, effects, triangle budget. Judge your render honestly against the request: silhouette first, then proportions, then colour and detail. Follow the style guide chosen for this asset; where the request itself says something about style, the request wins.
${RULES(job, cfg)}`;

const editPrompt = (job, cfg) => `Edit the existing asset "${job.id}". Its current source (assets/${job.id}.kiln.js) is:
\`\`\`js
${doc(`assets/${job.id}.kiln.js`)}
\`\`\`
The user's instruction:
"""
${request(job)}
"""
${refText(job.id, job.marks)}

Change what was asked and leave everything else as it was: same proportions, part names and colours unless the instruction says otherwise.
${RULES(job, cfg)}`;

const revisePrompt = (job, cfg, fixes, note) => `A reviewer looked at the asset "${job.id}", made for this request:
"""
${request(job)}
"""
Its current source (assets/${job.id}.kiln.js) is:
\`\`\`js
${doc(`assets/${job.id}.kiln.js`)}
\`\`\`
${refText(job.id, job.marks)}
${briefText(job)}
Make these changes, most important first. Patch the file with Edit; when a fix asks for a part's shape to be rebuilt, rewrite that part's code completely rather than nudging numbers. You have at most 4 builds. If a change is already true in the source, or cannot be done with the cheat sheet's vocabulary, skip it and say exactly why in your summary (the next reviewer reads it): do not experiment or invent options.
${fixes.map((f, i) => `${i + 1}. ${f}`).join('\n')}
${note ? `\nThe user adds: ${note}` : ''}
${RULES(job, cfg)}`;

const fixBuildPrompt = (job, cfg, errors) => `The asset "${job.id}" (assets/${job.id}.kiln.js) does not build cleanly:
${errors}
Fix exactly that and nothing else, then build once to confirm.
${RULES(job, cfg)}`;

/** The reviewer's memory: what the last review said held it back, how often each item has failed, and what the user declined. */
function followupText(job) {
  const prev = job.reviews?.[job.reviews.length - 1], tries = job.tries || {}, out = [];
  if (job.declined?.length) out.push(`The user declined these fixes; do not ask for them again: ${job.declined.join(' | ')}`);
  if (prev && job.summary) out.push(`The modeller's own note on its last revision (what it changed, and what it skipped and why):\n${String(job.summary).replace(/\s+/g, ' ').slice(0, 1200)}`);
  if (prev?.holding_back?.length) {
    out.push(`The previous review (score ${prev.score}) said these held it back from 100, and the modeller was asked to fix them:\n${prev.holding_back.map((h) => `- ${h.what}${tries[h.what] ? ` (already not fixed ${tries[h.what]} time${tries[h.what] > 1 ? 's' : ''})` : ''} [${h.points} points]: ${prev.fixes[h.fix] || ''}`).join('\n')}
Check each one in the renders and report it under "followup" as fixed, partly or not_fixed. When it is not fixed, say why, and put a more detailed fix (exact functions, sizes and positions, step by step) at the top of "fixes". When an item was already not fixed before, also diagnose the gap: "unclear_fix" (the instruction was ambiguous or wrong; rewrite it step by step), "model_limit" (the instruction was clear and buildable, but the modeller did not manage it), or "kiln_feature" (Kiln's vocabulary cannot express it; name the feature that would be needed), and describe the discrepancy exactly.`);
  }
  return out.length ? '\n' + out.join('\n') + '\n' : '';
}
/** After a review: count failures, log diagnoses as blockers, and compare the points the last review promised with what was won. */
function afterReview(job, review) {
  const prev = job.reviews?.[job.reviews.length - 1]; job.tries ||= {};
  for (const f of review.followup || []) {
    if (f.status !== 'fixed') job.tries[f.what] = (job.tries[f.what] || 0) + 1;
    log(job, `Follow-up on "${f.what}": ${f.status.replace('_', ' ')}${f.why ? '. ' + f.why : ''}`, 'critic');
    if (f.diagnosis) {
      log(job, `Blocker (${f.diagnosis.replace('_', ' ')}) on "${f.what}": ${f.discrepancy || ''}`, 'error');
      fs.mkdirSync(path.join(ROOT, 'jobs'), { recursive: true });
      fs.appendFileSync(path.join(ROOT, 'jobs', 'blockers.jsonl'), JSON.stringify({ time: new Date().toISOString(), id: job.id, what: f.what, diagnosis: f.diagnosis, discrepancy: f.discrepancy || '', why: f.why || '' }) + '\n');
    }
  }
  if (prev?.holding_back?.length) {
    const st = Object.fromEntries((review.followup || []).map((f) => [f.what, f.status]));
    const promised = prev.holding_back.reduce((a, h) => a + (st[h.what] === 'fixed' ? h.points : st[h.what] === 'partly' ? h.points / 2 : 0), 0), won = review.score - prev.score;
    log(job, `Points: the last review expected about +${Math.round(promised)} from what got fixed; the score moved ${won >= 0 ? '+' : ''}${won}${Math.abs(won) < 4 ? ' (within the reviewer\'s usual noise of about 3)' : ''}`, 'critic');
    fs.appendFileSync(path.join(ROOT, 'jobs', 'calibration.jsonl'), JSON.stringify({ time: new Date().toISOString(), id: job.id, from: prev.score, to: review.score, promised: Math.round(promised), won }) + '\n');
  }
}
const criticPrompt = (job, cfg, sheets, report) => `Review the asset "${job.id}". Judge only what you can see in the renders. The request was:
"""
${request(job)}
"""
${refText(job.id, job.marks)}
${briefText(job)}
Renders to Read, both in this same step (each is a strip of labelled views):
${sheets.map((s) => '- ' + path.relative(ROOT, s)).join('\n')}
What the parts already are (do not ask for something that is already true):
${report.partList.map((p) => `- ${p.name}: swatch ${p.swatch}${p.finish !== 'standard' ? ', finish ' + p.finish : ''}${p.detail ? ', detail ' + p.detail : ''}, ${p.tris} triangles`).join('\n')}
Options the asset exposes: ${report.optionList?.length ? report.optionList.map((o) => `${o.key} on ${o.on.join(', ') || '?'} (${o.choices ? o.choices.join(' | ') : o.min + ' to ' + o.max})`).join('; ') : 'NONE'}. Moving parts: ${report.partList.filter((p) => p.joint).map((p) => `${p.name} (${p.joint})`).join(', ') || 'none'}. An asset with no options is a fix ("options: add 3 to 5, each on a named part"), and so is a part that plainly should move in a game (door, lid, wheel, lever) but has no joint. Do not lower the score for the look of non-default choices you cannot see.
The modeller can: bake a material with wear and dirt onto a part (surf), stamp flat artwork, numbers, words and cut panel lines onto parts (draw), and use the detail and vehicle kits in the cheat sheet; ask for these by name when a model is plain. The modeller cannot: use image files, draw artwork beyond polygons, lines, circles, rectangles and one typeface, or melt a lofted body smoothly into another part. Do not ask for those.
Build report: ${report.tris} triangles (budget ${report.budget}), size ${report.size.join(' x ')} m, ${report.errors.length} errors, ${report.warnings.length} warnings${report.warnings.length ? ': ' + report.warnings.slice(0, 4).join('; ') : ''}.

First list to yourself every item in the brief's checklist (or, with no brief, every specific thing the request asked for (each named part, material, colour, finish and effect) and check each one is visibly there in the renders. A requested feature that is missing or cannot be seen is always the first fix.
If there is an "open" view, it shows every door, lid and drawer fully open: judge the inside too. A container (chest, box, crate, drawer, cupboard, pot, vehicle cabin) must be hollow, with walls of visible thickness and its lid or door hollow or thin, not a solid block; a solid or filled-in inside is a defect.
Then check that every part reads as the thing it is, whether or not the request named it. A plain box, ball or cylinder standing in for something with recognisable structure is a visible defect, not polish: hands as cubes or mittens with no fingers, feet as blocks, a face with no features, a wheel with no tyre and hub. For characters and creatures, hands need a palm, fingers and a thumb (3 or 4 chunky fingers is right for a cartoon), and feet need a shaped foot or toes. Skin that should be continuous must melt together: an arm that looks stuck onto the shoulder, a hand that looks screwed into the wrist, or a visible seam or outline where one body part meets the next is a defect. The fix is to build the whole skin as one blob. Name these as fixes and set "revise" to true.

Now judge the craft, as a stranger deciding whether to pay for this in an asset pack, not as its maker ticking off a list. Meeting the brief is the minimum, not the goal. Grade EVERY part from 1 to 5 on its own shape: 5 = a professional artist would be happy with it; 4 = good; 3 = acceptable but plain or slightly off; 2 = awkward, crude or hard to read (odd proportions, jagged or broken-looking shapes, stray dark gaps, pieces that do not look like the thing); 1 = wrong or a placeholder. Look hardest at the part the eye goes to first (the focal part) and at the close-ups. A part at 3 or below is a fix that says how to rebuild its shape, not only where to move it.
What a 100 looks like: the hero piece of a paid asset pack in this style, shipped by a professional studio. Its silhouette reads instantly from every angle. Its proportions match the researched reference, exaggerated on purpose by the style, never by accident. Every part is shaped with intent: nothing stiff, blocky, generic or placeholder unless the style asks for it, and the focal part has had the most care. Parts meet cleanly: nothing floats, pokes through, clips or flickers. Colour and finish are harmonious and follow the style guide. The request and the brief are fully met, and its options, moving parts and states all look right.
Score out of 100 for how close it is to that 100, weighing silhouette and proportions 25, craft of the parts 25, appeal and the focal part 15, match to the request and references 15, colour and finish 15, technical soundness 5 (triangles within about ${Math.round(report.budget)}, no errors). Do not round up for effort or for following the brief.
${followupText(job)}
Then write:
- "weak": every part you graded 3 or lower, each with one sentence on why.
- "holding_back": the 1 to 5 biggest things standing between this and a 100, largest first, each with the points you expect it to win back when done properly. Prefer the big moves (silhouette, proportions, rebuilding a part's shape) over polish. When an item from the previous review still holds it back, reuse its exact name.
- "fixes": at most 10 instructions for the modeller, most important first, the holding-back items first. Each may be up to 150 words: say what is wrong, what it should look like instead, and how to build that with the Kiln vocabulary (functions, sizes in metres, positions). Only ask for what can be done in code.
Reply with ONLY this JSON, nothing else. Inside strings use single quotes, never double quotes, so it stays valid JSON:
{"parts": {"<part name>": <1 to 5>, ...}, "focal": "<name of the focal part>", "score": <number>, "revise": <true if anything holding it back is worth more than 2 points>, "summary": "<one sentence, 30 words at most>", "weak": [{"part": "<part>", "why": "<one sentence>"}], "holding_back": [{"what": "<short name>", "points": <number>, "fix": <0-based index of its fix in "fixes">}], "fixes": ["<part name>: <instruction, up to 150 words>", ...], "followup": [{"what": "<previous holding-back item>", "status": "fixed" | "partly" | "not_fixed", "why": "<what you see now, and why it is or is not right>", "diagnosis": null | "unclear_fix" | "model_limit" | "kiln_feature", "discrepancy": "<only with a diagnosis: exactly where the gap is>"}]}

`;

// review-lessons 2026-12-04: the PITFALLS line below now also asks for the main-silhouette risk and the minimum thickness of the thinnest part.
const briefPrompt = (job) => `Write the brief for this request:
"""
${job.prompt}
"""
${refText(job.id, job.marks)}
${researchText(job)}
Write plain text, 240 words at most, in exactly these five parts:
SUCCESS: 4 to 7 checklist items a reviewer can verify from renders (every part, material, colour, finish and effect the request names, plus the one or two things that make it read as this object). For a character or creature, one item is always its hands and feet (palm, fingers and thumb; shaped feet), and say how many fingers suit it, and one is always that the whole skin is a single blob with every joint melted in.
SIZE: the scale class (from the cheat sheet), the overall size in metres it will be built at (a stand-in size for landmark and backdrop objects, never kilometres), and the triangle budget.
PLAN: the parts, one line each, with the Kiln shape and swatch or surf to use (only functions and names that exist in the cheat sheet; use parts.* pieces where one fits).
OPTIONS: 2 to 5 adjustable options, each as "<key> on <part>: <choice | choice | choice>" or "<key> on <part>: <min> to <max>". Base them on how real examples of this object differ from each other (shape of one part, a size, a colour, an add-on), never on things every example shares. Then MOVES: the parts that should move in a game, each as hinge, spin or slide (or "none"). Then STATES: 2 to 5 named states it would have in a game, each with what changes (lights, what is open, what spins, damage), or "none" for a thing with no states.
PITFALLS: 2 to 4 specific mistakes to avoid for this object (for example parts buried inside each other, trim not standing proud, thin parts, effects nobody asked for, features the vocabulary cannot do and how to approximate them). Always include the one or two that most threaten its main silhouette (for example a wedge that ends up flat, a weeping crown that becomes a mushroom cap, fenders bolted on as pods instead of cut from the body), with the minimum thickness of its thinnest important part in metres.
No other text.`;

const judgePrompt = (job, cfg, a, b) => `Two versions of the asset "${job.id}". A is the draft before revision; B is after. The request was:
"""
${request(job)}
"""
${briefText(job)}
Read both pictures in this same step:
- A: ${path.relative(ROOT, a)}
- B: ${path.relative(ROOT, b)}
Which better meets the request and the brief? Prefer B only if it is visibly better, not merely different. Score the better one out of 100 for how close it is to a 100: the hero piece of a paid asset pack in this style, with an instantly readable silhouette, proportions true to the researched reference, every part shaped with intent, parts that meet cleanly, harmonious colour, and the request fully met. Use the same scale as the reviews before it, so the scores can be compared.
Also say what changed from A to B: 3 to 6 short lines, each "fixed", "improved" or "worse" with what it is about (for example "fixed: the wheels now touch the ground", "worse: the cabin lost its taper"). Always include anything that got worse.
Reply with ONLY this JSON: {"better": "A" or "B", "score": <number>, "summary": "<one sentence, 25 words at most>", "changes": [{"kind": "fixed" | "improved" | "worse", "what": "<15 words or fewer>"}, ...], "fixes": ["<part>: <change, 22 words or fewer>", ...]} (at most 5 fixes, for the better one).`;

/** Whatever can be read from a review that is still being written: score, summary, finished and unfinished fixes. */
function partialReview(t) {
  const str = (re) => { const m = t.match(re); return m ? m[1].replace(/\\"/g, '"').replace(/\\n/g, ' ') : null; };
  const score = (t.match(/"score"\s*:\s*(\d+)/) || [])[1], fixes = [];
  const fx = t.indexOf('"fixes"');
  if (fx >= 0) { const rest = t.slice(t.indexOf('[', fx) + 1); for (const m of rest.matchAll(/"((?:[^"\\]|\\.)*)("?)/g)) fixes.push({ text: m[1].replace(/\\"/g, '"'), done: !!m[2] }); }
  return { score: score ? +score : null, summary: str(/"summary"\s*:\s*"((?:[^"\\]|\\.)*)/), fixes: fixes.filter((f) => f.text) };
}
const throttled = (job) => { const now = Date.now(); if (now - (job.lastEmit || 0) > 120) { job.lastEmit = now; emit(view(job)); } };

/** The reviewer's JSON. Survives a reply that repeats itself or wraps the JSON in text: tries every top-level object, last first. */
function parseReview(text) {
  const objs = []; let depth = 0, start = -1, inStr = false, esc = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inStr) { if (esc) esc = false; else if (c === '\\') esc = true; else if (c === '"') inStr = false; continue; }
    if (c === '"') inStr = true; else if (c === '{') { if (!depth++) start = i; } else if (c === '}' && depth) { if (!--depth) objs.push(text.slice(start, i + 1)); }
  }
  for (const o of objs.reverse()) {
    try {
      const j = JSON.parse(o); if (j.score === undefined) continue;
      const grades = j.parts && typeof j.parts === 'object' ? Object.fromEntries(Object.entries(j.parts).map(([k, v]) => [k, Math.max(1, Math.min(5, Math.round(+v) || 3))])) : null;
      const fixes = (j.fixes || []).map(String).slice(0, 10);
      const holding = (j.holding_back || []).filter((h) => h && h.what).slice(0, 5).map((h) => ({ what: String(h.what), points: Math.max(0, Math.round(+h.points || 0)), fix: Number.isInteger(+h.fix) && +h.fix >= 0 && +h.fix < fixes.length ? +h.fix : null }));
      const changes = Array.isArray(j.changes) ? j.changes.filter((c) => c && (c.what || typeof c === 'string')).slice(0, 6).map((c) => (typeof c === 'string' ? { kind: /^worse/i.test(c) ? 'worse' : /^fixed/i.test(c) ? 'fixed' : 'improved', what: c.replace(/^(fixed|improved|worse)\s*:\s*/i, '') } : { kind: ['fixed', 'improved', 'worse'].includes(c.kind) ? c.kind : 'improved', what: String(c.what) })) : null;   // F-621: the judge's draft-to-revision comparison
      return { score: Math.round(+j.score || 0), revise: j.revise !== false, better: j.better, summary: String(j.summary || ''), fixes, ...(changes?.length && { changes }),
        ...(grades && { parts: grades, focal: j.focal || null }), weak: (j.weak || []).filter((w) => w && w.part).map((w) => ({ part: String(w.part), why: String(w.why || '') })),
        holding_back: holding, followup: (j.followup || []).filter((f) => f && f.what).map((f) => ({ what: String(f.what), status: ['fixed', 'partly', 'not_fixed'].includes(f.status) ? f.status : 'not_fixed', why: String(f.why || ''), diagnosis: ['unclear_fix', 'model_limit', 'kiln_feature'].includes(f.diagnosis) ? f.diagnosis : null, discrepancy: String(f.discrepancy || '') })) };
    } catch { /* try the next */ }
  }
  return null;
}

// ------------------------------------------------------------------ the job
/** spec: { kind: 'create' | 'edit', id?, title?, prompt, refs?, marks?, folder?, critic?, rounds?, useNotes? } */
export async function startJob(spec) {
  const cfg = getConfig();
  const chosen = spec.kind === 'create' ? chooseStyle(spec.style) : null;   // throws when no style was chosen
  const id = spec.kind === 'create' ? uniqueId(spec.title || spec.prompt) : spec.id;
  if ([...jobs.values()].some((j) => j.id === id && !j.ended)) throw new Error('That item already has a job running');
  const job = { jobId: Math.random().toString(36).slice(2, 10), id, kind: spec.kind, prompt: (spec.prompt || '').trim(), marks: spec.marks || [], critic: spec.critic !== false, rounds: Math.max(0, Math.min(3, spec.rounds ?? 2)),
    oversight: !!cfg.oversight, models: { builder: cfg.builderModel, critic: cfg.criticModel }, status: 'starting', label: 'Starting', log: [], plan: [], started: Date.now(), ended: null, builds: 0, steps: 0, cost: 0,
    usage: { input: 0, cacheWrite: 0, cacheRead: 0, output: 0, local: 0 }, handoffs: [], reviews: [], awaiting: null, error: null };
  if (!job.critic) job.rounds = 0;
  Object.assign(job, firstDraftSpec(spec)); job.firstDraftOn = partsOn(job, cfg);   // stage 7: which first-draft parts this job uses (config or spec); more than 4 candidates is refused
  beginLessons(id, job.jobId, spec.lessons || null);   // the lessons this job's builder prompts carry are kept under its id; kiln bench --lessons <set> picks the set (an unknown name is refused)
  job.useBrief = spec.kind === 'create' && cfg.brief !== false;
  job.useResearch = spec.kind === 'create' && cfg.research !== false;
  if (spec.kind !== 'create') { const it = (await import('./library.js')).loadLib().items[id]; job.brief = it?.brief || null; job.research = it?.research || null; }    // edits keep the original brief and reference
  job.stages = makeStages(job);
  if (spec.kind === 'create') setMeta(id, { title: (spec.title || '').trim() || titleFrom(id), folder: spec.folder || null, prompt: job.prompt, created: new Date().toISOString(), ...chosen });
  if (spec.useNotes) job.notes = readNotes(id).filter((n) => !n.done);
  // Keep what was there before an edit, so the previous state is always one step back.
  if (spec.kind === 'edit') { try { snapshot(id, { note: 'Changed by hand', by: 'you' }); } catch { /* not built yet */ } }
  jobs.set(job.jobId, job);
  run(job, spec, cfg).catch(() => {});
  return view(job);
}
const titleFrom = (id) => { const t = id.replace(/_\d+$/, '').replace(/_/g, ' '); return t ? t[0].toUpperCase() + t.slice(1) : 'New item'; };
const what = (job) => (job.kind === 'create' ? `Created: ${job.prompt}` : job.prompt || `Applied ${job.notes?.length || 0} note${job.notes?.length === 1 ? '' : 's'}`).slice(0, 220);

async function run(job, spec, cfg) {
  const env = { KILN_JOB: job.jobId, KILN_BUILD_LIMIT: String(cfg.maxBuilds) }, envFor = (key) => ({ ...env, KILN_BUILD_LIMIT: String(job.candidate != null && key === 'model' ? 1 : key === 'revise' || key === 'fix' ? Math.min(4, cfg.maxBuilds) : cfg.maxBuilds) });   // a first-draft candidate gets one build
  // efficiency 2026-12-04: a builder stopped at its time limit no longer fails the whole job. If its asset file exists, the job carries on
  // from that source (finalBuild rebuilds it, and sends a broken build back for one fix), so it always reaches at least one review.
  // The Mauler edit of 2026-12-04 lost 1,069 s and 4 builds this way, with 0 reviews.
  const claudeBuilder = async (prompt, key, model = cfg.builderModel) => {
    job.timedOut = null;
    try { return await claudeBuilderRun(prompt, key, model); } catch (e) {
      if (job.cancelled || !job.timedOut || !fs.existsSync(path.join(DIR.assets, job.id + '.kiln.js'))) throw e;
      log(job, 'Carrying on from the last source the modeller wrote, so this still gets reviewed', 'error'); job.handoffs.push('timeout-resume'); job.timedOut = null;
      return '(The modeller was stopped at its time limit; this is its last written source.)';
    }
  };
  const claudeBuilderRun = (prompt, key, model = cfg.builderModel) => { fs.rmSync(path.join(DIR.out, `.job-${job.jobId}.count`), { force: true }); return runClaudeWithAsks(job, { prompt, who: 'builder', model, effort: cfg.builderEffort && cfg.builderEffort !== 'auto' ? cfg.builderEffort : key === 'model' ? (job.candidate != null ? 'low' : 'high') : 'medium', tools: ['Read', 'Write', 'Edit', 'Bash'], env: envFor(key), key }); };
  const local = isLocal(cfg.builderModel) ? (await detectLocal()).find((m) => m.id === cfg.builderModel) : null;
  if (isLocal(cfg.builderModel) && !local) throw new Error('The local builder model is not available. Is its server running with the model loaded?');
  const sheetBuild = async () => { const r = await kiln(['build', job.id, '--views=3/4,front,side,back', '--cell=300']); let report = null; try { report = JSON.parse(fs.readFileSync(path.join(DIR.out, job.id + '.report.json'), 'utf8')); } catch { /* failed */ } return { ...r, report }; };
  // Assisted mode: a small Claude model looks at the render for a local model that cannot see.
  const describe = cfg.assisted && local && !local.vision ? async (sheet) => { job.handoffs.push('look'); return (await runClaude(job, { who: 'critic', key: 'look', model: cfg.lookModel, minutes: 3, tools: ['Read'], prompt: `Read ${path.relative(ROOT, sheet)} (a strip of labelled views of a 3D model). The request was: "${request(job).slice(0, 600)}". In 70 words or fewer, say what is wrong or missing compared with the request, most important first, naming parts. If it looks right, reply exactly: Looks right.` })).trim().slice(0, 600); } : null;
  const builder = async (prompt, key) => {
    if (!local) return claudeBuilder(prompt, key);
    try {
      const r = await runLocalBuilder(job, { modelId: cfg.builderModel, task: prompt, system: localSystem(job.id), maxBuilds: cfg.maxBuilds, vision: local.vision, hooks: { log: (t, k) => log(job, t, k), build: sheetBuild, describe, count: (u) => { job.usage.local += u.total_tokens || 0; emit(view(job)); } } });
      if (r.failures >= 2 && cfg.assisted && !(await sheetBuild()).ok) throw new Error('the local model did not reach a clean build');
      return r.summary;
    } catch (e) {
      if (!cfg.assisted || job.cancelled) throw e;
      // Rescue: the Claude builder takes over this stage.
      log(job, `The local model could not finish this stage (${e.message}); handing it to ${DEFAULTS.builderModel}`, 'error'); job.handoffs.push('rescue'); job.rescue = true;
      try { return await claudeBuilder(key === 'model' ? firstDraftExtras(createPrompt(job, cfg), job, cfg) : key === 'edit' ? editPrompt(job, cfg) : prompt.replace(LOCAL_RULES(job), CLAUDE_RULES(job, cfg)), key, DEFAULTS.builderModel); } finally { job.rescue = false; }
    }
  };
  try {
    if (spec.refs?.length) { log(job, `Saving ${spec.refs.length} reference image${spec.refs.length > 1 ? 's' : ''}`); for (const x of await saveRefs(job.id, spec.refs)) if (x.error) log(job, 'A reference could not be saved: ' + x.error, 'error'); }
    if (job.useResearch) {
      stage(job, 'research', 'active');
      try { job.research = await research(job, cfg); setMeta(job.id, { research: job.research }); fs.writeFileSync(path.join(DIR.out, job.id + '.research.txt'), job.research); log(job, 'Reference: ' + job.research, 'critic'); }
      catch (e) { if (job.cancelled) throw e; log(job, 'The research could not be done (' + e.message.slice(0, 120) + '); going on without it', 'error'); }
      stage(job, 'research', 'done');
    }
    if (job.useBrief) {
      stage(job, 'brief', 'active');
      try {
        const bm = isLocal(cfg.criticModel) ? DEFAULTS.criticModel : cfg.criticModel;
        job.brief = takeBrief(await runClaude(job, { prompt: briefExtras(briefPrompt(job), job, cfg), who: 'brief', model: bm, effort: 'low', minutes: 3, tools: listRefs(job.id).length ? ['Read'] : [], key: 'brief' }), job, cfg, (t) => log(job, t, 'error'));   // off: trimmed to 1600 characters, as before
        setMeta(job.id, { brief: job.brief, ...(job.briefStructured && { briefStructured: job.briefStructured }) }); fs.writeFileSync(path.join(DIR.out, job.id + '.brief.txt'), job.brief);
        log(job, 'Brief: ' + job.brief, 'critic');
      } catch (e) { if (job.cancelled) throw e; log(job, 'The brief could not be written (' + e.message.slice(0, 120) + '); modelling from the request alone', 'error'); }
      stage(job, 'brief', 'done');
    }
    const first = job.kind === 'create' ? 'model' : 'edit';
    stage(job, first, 'active');
    // stage 7: with candidates on, the first draft is built N times (cheaply) and the one with the fewest severity-weighted defects is kept;
    // off, this loop runs once and does exactly what it always did.
    const plan = candidatesFor(job, cfg, { dir: DIR, review: async (c) => {   // a tie-break: build that candidate, review it, record the review as one of that candidate, count its cost
      const c0 = job.cost; job.reviewingCandidate = c.i;
      try { await finalBuild(job, cfg, null); const r = await reviewOnce(job, cfg); if (r) recordEvidence(job, r); return { score: r?.score ?? null, cost: job.cost - c0 }; } finally { job.reviewingCandidate = null; }
    } });
    job.candidateResult = await firstDraftLoop({ job, plan, dir: DIR, log: (t) => log(job, t),
      draft: () => builder(firstDraftExtras(job.kind === 'create' ? createPrompt(job, cfg) : editPrompt(job, cfg), job, cfg), first),
      build: (fix) => finalBuild(job, cfg, fix ? builder : null) });
    stage(job, first, 'done');
    if (job.rounds > 0) { const v = snapshot(job.id, { note: `Draft: ${what(job)}`, by: 'kiln', draft: true }); if (v) log(job, `Draft ${v.label} saved`); }

    for (let round = 1; round <= job.rounds; round++) {
      stage(job, 'review' + round, 'active');
      const review = await reviewOnce(job, cfg);
      stage(job, 'review' + round, 'done');
      if (!review) { log(job, 'The reviewer did not return a usable score; skipping review', 'error'); skipRest(job, round, true); break; }
      afterReview(job, review);
      review.round = round; job.reviews.push(review); saveReview(job, review, true);
      log(job, `Reviewer score: ${review.score}/100. ${review.summary}`, 'score');
      let fixes = review.fixes, note = '';
      // efficiency 2026-12-04: stop when a later round fails to beat the previous review by plateauPoints (default 2; 0 turns it off).
      // Never before the second review, so an asset that asks for 2 reviews still gets 2. The judge then compares the current state
      // with the draft before the last revision side by side and keeps the better one, as Kiln already does after the last round.
      const prevScore = job.reviews.filter((r) => !r.final).at(-2)?.score;
      if (round >= 2 && cfg.plateauPoints > 0 && prevScore !== undefined && review.score < prevScore + cfg.plateauPoints && review.score < cfg.passScore) {
        log(job, `The last revision moved the score ${prevScore} -> ${review.score} (less than ${cfg.plateauPoints} points), so no further revision is spent; the better of the two is kept`);
        skipRest(job, round, false); job.revisedLast = true; job.plateau = true; break;
      }
      if (job.oversight && fixes.length) {
        job.status = 'awaiting'; job.label = 'Waiting for your decision'; job.awaiting = { round, review }; job.pausedAt = Date.now(); emit(view(job));
        const d = await new Promise((resolve) => (job.resolveDecision = resolve));
        job.awaiting = null; job.resolveDecision = null;
        recordEvidence(job, review, { type: 'oversight', decision: d });
        for (const s of job.stages) if (s.started && !s.ended) s.started += Date.now() - job.pausedAt;
        if (d.action === 'accept') { log(job, 'You accepted the draft as it is'); skipRest(job, round, false); break; }
        fixes = d.fixes?.length ? d.fixes : []; note = d.note || '';
        if (d.refMode || d.refsOff?.length) { job.refChoice = setRefChoice(job.id, d); if (job.refChoice.mode !== 'balanced' || job.refChoice.off.length) log(job, `References: ${({ stick: 'stick to the references', balanced: 'balanced', own: 'use your own judgement (the pictures are not shown again)' })[job.refChoice.mode]}${job.refChoice.off.length ? `; switched off: ${job.refChoice.off.join(', ')}` : ''}`); }
        job.declined = [...(job.declined || []), ...review.fixes.filter((f) => !fixes.includes(f))];
        log(job, `You approved ${fixes.length} fix${fixes.length === 1 ? '' : 'es'}${note ? ' and added a note' : ''}`);
        if (!fixes.length && !note) { skipRest(job, round, false); break; }
      } else if (review.score >= cfg.passScore || !fixes.length || !review.revise) { log(job, review.score >= cfg.passScore ? 'It passed review' : !fixes.length ? 'Nothing to fix' : 'The reviewer found only polish, so no revision is spent on it'); skipRest(job, round, false); break; }
      stage(job, 'revise' + round, 'active');
      job.plan = [];
      job.summary = await builder(revisePrompt(job, cfg, fixes, note), 'revise');
      await finalBuild(job, cfg, builder);
      stage(job, 'revise' + round, 'done');
      saveReview(job, review, false);                       // the result after this revision has not been scored (yet)
      job.revisedLast = round === job.rounds;
      if (round < job.rounds) { const v = snapshot(job.id, { note: `Draft after review ${round}`, by: 'kiln', draft: true }); if (v) log(job, `Draft ${v.label} saved`); }
    }

    // The number you are shown should describe what you are shown. Instead of a second absolute score
    // (the same renders scored 70 to 74 on repeat), the reviewer compares draft and revision side by side.
    if (job.revisedLast) {
      stage(job, 'judge', 'active');
      const draft = listVersions(job.id).filter((v) => v.draft).at(job.plateau ? -2 : -1); // efficiency 2026-12-04: on a plateau stop the newest draft is the current state
      const draftSheet = draft && path.join(draft.dir, 'sheet.png');
      if (draftSheet && fs.existsSync(draftSheet) && !isLocal(cfg.criticModel)) {
        const fin = parseReview(await runClaude(job, { prompt: judgePrompt(job, cfg, draftSheet, path.join(DIR.out, job.id + '.sheet.png')), who: 'critic', model: cfg.criticModel, effort: cfg.criticEffort, minutes: 5, tools: ['Read'], key: 'judge' }).catch(() => ''));
        if (fin) {
          fin.round = job.reviews.length + 1; fin.final = true; job.reviews.push(fin);
          if (fin.changes?.length) log(job, `What changed between draft and revision:\n${fin.changes.map((c) => `${c.kind}: ${c.what}`).join('\n')}`, 'critic');
          if (fin.better === 'A') {
            log(job, `The draft looks better than the revision, so the draft is kept (${fin.score}/100). ${fin.summary}`, 'score');
            restoreVersion(job.id, draft.n); await finalBuild(job, cfg, null); job.keptDraft = true;
          } else log(job, `The revision is better: ${fin.score}/100. ${fin.summary}`, 'score');
          saveReview(job, fin, true);
        }
      } else {
        const fin = await reviewOnce(job, cfg).catch(() => null);
        if (fin) { fin.round = job.reviews.length + 1; fin.final = true; job.reviews.push(fin); saveReview(job, fin, true); log(job, `Final score: ${fin.score}/100. ${fin.summary}`, 'score'); }
      }
      stage(job, 'judge', 'done');
    } else { const sc = job.stages.find((x) => x.key === 'judge'); if (sc) sc.state = 'skipped'; }

    stage(job, 'save', 'active');
    const v = snapshot(job.id, { note: what(job), by: 'kiln', extra: { ...usageMeta(job), score: job.reviews.at(-1)?.score } });
    if (v) { job.version = v.label; log(job, `Saved as version ${v.label}`); }
    if (job.notes?.length) { const done = new Set(job.notes.map((n) => n.id)); writeNotes(job.id, readNotes(job.id).map((n) => (done.has(n.id) ? { ...n, done: true, doneIn: v?.label } : n))); }
    stage(job, 'save', 'done'); job.status = 'done'; job.label = 'Done';
  } catch (e) {
    const stopped = e.message === 'cancelled';
    job.error = stopped ? null : e.message; job.status = stopped ? 'stopped' : 'failed'; job.label = stopped ? 'Stopped' : 'Failed';
    for (const s of job.stages) if (s.state === 'active' || s.state === 'pending') s.state = 'skipped';
    if (!stopped) log(job, e.message, 'error');
    // A stopped or failed job may have left a usable result: keep it as a version, exactly as a finished job would.
    try {
      if (fs.existsSync(path.join(DIR.assets, job.id + '.kiln.js')) && (await cachedBuild(job.id)).ok) { // efficiency 2026-12-04
        const v = snapshot(job.id, { note: `${what(job)} (stopped early)`, by: 'kiln', extra: usageMeta(job) });
        if (v) { job.version = v.label; log(job, `What was done so far is saved as version ${v.label}`); }
      }
    } catch { /* leave it */ }
  } finally {
    refChoice.delete(job.id);
    job.ended = Date.now(); job.proc = null;
    fs.rmSync(path.join(DIR.out, `.job-${job.jobId}.count`), { force: true });
    fs.mkdirSync(path.join(ROOT, 'jobs'), { recursive: true });
    fs.appendFileSync(path.join(ROOT, 'jobs', 'log.jsonl'), JSON.stringify({ time: new Date().toISOString(), id: job.id, kind: job.kind, status: job.status, seconds: Math.round((job.ended - job.started) / 1000), builds: job.builds, steps: job.steps, ...usageMeta(job), models: job.models, scores: job.reviews.map((r) => r.score), version: job.version, runs: job.runs || [], handoffs: job.handoffs,
      stages: job.stages.filter((s) => s.started && s.ended).map((s) => ({ key: s.key, seconds: Math.round((s.ended - s.started) / 1000) })), prompt: job.prompt.slice(0, 120), ...logExtras(job) }) + '\n');
    recordEvidence(job, null, { type: 'outcome' });
    endLessons(job.jobId);
    emit(view(job));
  }
}
const usageMeta = (job) => ({ tokens: job.usage.input + job.usage.cacheWrite + job.usage.cacheRead + job.usage.output, usage: { ...job.usage }, costUsd: +job.cost.toFixed(4) });
const skipRest = (job, round, includeThis) => { for (const s of job.stages) { const m = s.key.match(/^(review|revise)(\d+)$/); if (m && s.state === 'pending' && (+m[2] > round || (+m[2] === round && (m[1] === 'revise' || includeThis)))) s.state = 'skipped'; } emit(view(job)); };
const saveReview = (job, review, rescored) => { fs.writeFileSync(path.join(DIR.out, job.id + '.critic.json'), JSON.stringify({ ...review, time: new Date().toISOString(), rescored }, null, 2)); if (rescored) recordEvidence(job, review); };

// efficiency 2026-12-04: render cache. A server-side build or close-up render is skipped when the exact same input was rendered last
// time by the server and nothing has touched the outputs since (output mtimes are checked, so any build by the modeller invalidates it).
// Hits: "Score it now" on an unchanged asset (the wedge re-reviews spent 22 to 50 s rendering), the rebuild after a failed or stopped job,
// and a repeated close-up render of the same GLB. The key includes the source (or GLB) bytes, the render arguments and the renderer code.
const srcStamp = () => { let t = 0; const walk = (d) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, f.name); if (f.isDirectory()) walk(p); else t = Math.max(t, fs.statSync(p).mtimeMs); } }; try { walk(path.join(ROOT, 'src')); t = Math.max(t, fs.statSync(path.join(ROOT, 'bin/kiln.js')).mtimeMs); } catch { return Math.random(); } return t; };
const mtimes = (files) => files.map((f) => { try { return fs.statSync(f).mtimeMs; } catch { return null; } });
async function cachedKiln(args, input, outputs) {
  const stampFile = path.join(DIR.out, '.cache-' + crypto.createHash('sha1').update(outputs[0]).digest('hex').slice(0, 12) + '.json');
  let key = null; try { key = crypto.createHash('sha1').update(fs.readFileSync(input)).update(JSON.stringify(args)).update(String(srcStamp())).digest('hex'); } catch { /* no input: no cache */ }
  if (key && process.env.KILN_NO_CACHE !== '1') { try { const st = JSON.parse(fs.readFileSync(stampFile, 'utf8')); if (st.key === key && JSON.stringify(st.mtimes) === JSON.stringify(mtimes(outputs)) && !st.mtimes.includes(null)) return { ok: true, out: '(cached render: unchanged input)', cached: true }; } catch { /* miss */ } }
  const r = await kiln(args);
  if (r.ok && key) fs.writeFileSync(stampFile, JSON.stringify({ key, mtimes: mtimes(outputs) })); else fs.rmSync(stampFile, { force: true });
  return r;
}
const BUILD_ARGS = (id) => ['build', id, '--views=3/4,front,side,back', '--cell=300'];
const cachedBuild = (id) => cachedKiln(BUILD_ARGS(id), path.join(DIR.assets, id + '.kiln.js'), ['sheet.png', 'glb', 'report.json', 'contract.json'].map((x) => path.join(DIR.out, id + '.' + x)));

/** The server's own build after an agent finishes. A broken build goes back to the builder once, without spending a review. */
async function finalBuild(job, cfg, builder) {
  if (!fs.existsSync(path.join(DIR.assets, job.id + '.kiln.js'))) throw new Error('The modeller finished without writing the asset file');
  let r = await cachedBuild(job.id); // efficiency 2026-12-04
  if (!r.ok && builder) {
    const errs = r.out.split('\n').filter((l) => /ERROR|kiln:|Error/.test(l)).slice(0, 6).join('\n');
    log(job, 'The build has errors; sending it back to the modeller', 'error');
    await builder(fixBuildPrompt(job, cfg, errs), 'fix');
    r = await kiln(['build', job.id, '--views=3/4,front,side,back', '--cell=300']);
  }
  if (!r.ok) throw new Error('The final build failed:\n' + r.out.split('\n').filter((l) => /ERROR|kiln:/.test(l)).slice(0, 4).join('\n'));
}

/** One review: the server renders the pictures, the reviewer only reads them and answers in JSON. */
async function reviewOnce(job, cfg) {
  const close = path.join(DIR.out, job.id + '.review.png');
  const report = JSON.parse(fs.readFileSync(path.join(DIR.out, job.id + '.report.json'), 'utf8'));
  // Close-ups go where the detail is: the three parts with the most triangles for their size (a lock, a face, a wheel), not fixed crops.
  let focus = []; try {
    const con = JSON.parse(fs.readFileSync(path.join(DIR.out, job.id + '.contract.json'), 'utf8')), diag = (p) => Math.hypot(...p.max.map((v, i) => v - p.min[i])) || 1e-6, whole = Math.hypot(con.size.width, con.size.height, con.size.depth);
    focus = con.parts.filter((p) => diag(p) < whole * 0.6 && p.triangles >= 12).sort((a, b) => b.triangles / diag(b) - a.triangles / diag(a)).slice(0, 3).map((p) => p.name);
  } catch { /* no contract: fall back to fixed crops */ }
  await cachedKiln(['compare', path.join(DIR.out, job.id + '.glb'), '--views=' + // efficiency 2026-12-04: same GLB, same views -> reuse
     (focus.length ? focus.map((n) => '3/4#' + n).join(',') + ',front@0.5x2' : '3/4@0.78x2.6,front@0.5x2.2,3/4@0.22x2.6') + (report.partList.some((p) => p.joint && p.joint !== 'spin') ? ',open' : '') + ',low,wire', '--cell=340', '--out=' + close], path.join(DIR.out, job.id + '.glb'), [close]);
  const sheets = [path.join(DIR.out, job.id + '.sheet.png'), ...(fs.existsSync(close) ? [close] : [])];
  let model = cfg.criticModel;
  if (isLocal(model)) {
    const lm = (await detectLocal()).find((m) => m.id === model);
    if (lm?.vision) {
      // A local model that can see reviews for free: the pictures go in the message itself.
      const { text, usage } = await localChat(model, [{ role: 'system', content: `You are a detail-focused art reviewer for Kiln, a 3D asset workshop. You reply with JSON only.\n\n${styleDigest(job.id)}` }, { role: 'user', content: [{ type: 'text', text: criticPrompt(job, cfg, [], report).replace(/Renders to Read[\s\S]*?\n(?=Build report)/, 'The renders are attached.\n') }, ...sheets.map((f) => ({ type: 'image_url', image_url: { url: 'data:image/png;base64,' + fs.readFileSync(f).toString('base64') } }))] }]);
      job.usage.local += usage.total_tokens || 0; return parseReview(text);
    }
    if (!cfg.assisted) { log(job, 'The local reviewer cannot see pictures, and assisted mode is off, so this review is skipped', 'error'); return null; }
    job.handoffs.push('review'); model = DEFAULTS.criticModel;
  }
  // Streaming the notes was tried: the reviewer's text arrives in one burst at the end, so it showed nothing useful.
  const text = await runClaude(job, { prompt: criticPrompt(job, cfg, sheets, report), who: 'critic', model, effort: cfg.criticEffort, minutes: 6, tools: ['Read'], key: 'review' });
  const got = parseReview(text); if (got) return got;
  // Long reviews occasionally come back as broken JSON (a stray quote inside a fix). Keep the raw reply, and have a small model repair it rather than lose the round.
  fs.writeFileSync(path.join(DIR.out, job.id + '.review-raw.txt'), text);
  log(job, 'The review came back as broken JSON; repairing it', 'error');
  const fixed = await runClaude(job, { who: 'critic', key: 'repair', model: cfg.lookModel || DEFAULTS.lookModel, effort: 'low', minutes: 2, tools: [],
    prompt: `The text below was meant to be one JSON object but is not valid JSON (for example a double quote inside a string, a trailing comma, or text around it). Reply with ONLY the same content as valid JSON: keep every field and every word, change only what is needed to make it parse (use single quotes inside strings).\n\n${text.slice(0, 30000)}` });
  return parseReview(fixed);
}

/** For tests only (test/agents.test.js records what runClaude would spawn, with a fake claude on PATH): not part of the app's API. */
export const __test = { runClaude, runClaudeWithAsks };
bindClaudeCode(runClaude);   // the claude-code adapter's run is runClaude itself (used by callers outside the job loop)

/** Oversight mode: the user's answer to a review. action: 'revise' (with the fixes they kept and an optional note) or 'accept'. */
export function decide(jobId, decision) { const j = jobs.get(jobId); if (j?.resolveDecision) j.resolveDecision(decision); }
export function cancelJob(jobId) { const j = jobs.get(jobId); if (j && !j.ended) { j.cancelled = true; j.proc?.kill('SIGTERM'); if (j.resolveDecision) j.resolveDecision({ action: 'accept' }); } }

/** Score an item as it stands now, outside any job (the "Score it now" button). Runs as a small job so it gets a progress bar and live notes. */
export async function reviewItem(id) {
  if ([...jobs.values()].some((j) => j.id === id && !j.ended)) throw new Error('That item already has a job running');
  const cfg = getConfig(), lib = (await import('./library.js')).loadLib();
  const job = { jobId: 'r' + Math.random().toString(36).slice(2, 8), id, kind: 'review', prompt: lib.items[id]?.prompt || `A game asset called "${lib.items[id]?.title || id}"`, brief: lib.items[id]?.brief || null, research: lib.items[id]?.research || null, marks: [], log: [], plan: [], builds: 0, steps: 0, cost: 0,
    usage: { input: 0, cacheWrite: 0, cacheRead: 0, output: 0, local: 0 }, handoffs: [], reviews: [], started: Date.now(), ended: null, rounds: 0, models: { builder: cfg.builderModel, critic: cfg.criticModel }, status: 'starting', label: 'Scoring' };
  job.stages = [{ key: 'render', label: 'Render the views' }, { key: 'review', label: 'Look at the renders and write the notes' }].map((x) => ({ ...x, state: 'pending', expect: expected(x.key) || 10 }));
  jobs.set(job.jobId, job);
  (async () => {
    try {
      stage(job, 'render', 'active');
      const r = await cachedBuild(id); // efficiency 2026-12-04
      if (!r.ok) throw new Error('It does not build, so it cannot be scored');
      stage(job, 'render', 'done'); stage(job, 'review', 'active');
      const review = await reviewOnce(job, cfg);
      if (!review) throw new Error('The reviewer did not return a usable score');
      job.reviews.push(review); saveReview(job, review, true);
      log(job, `Score: ${review.score}/100. ${review.summary}`, 'score');
      stage(job, 'review', 'done'); job.status = 'done'; job.label = 'Scored';
    } catch (e) { job.error = e.message; job.status = 'failed'; job.label = 'Scoring failed'; log(job, e.message, 'error'); for (const x of job.stages) if (x.state !== 'done') x.state = 'skipped'; }
    finally {
      job.ended = Date.now();
      fs.mkdirSync(path.join(ROOT, 'jobs'), { recursive: true });
      fs.appendFileSync(path.join(ROOT, 'jobs', 'log.jsonl'), JSON.stringify({ time: new Date().toISOString(), id, kind: 'review', status: job.status, seconds: Math.round((job.ended - job.started) / 1000), builds: 0, steps: job.steps, ...usageMeta(job), models: { critic: cfg.criticModel }, scores: job.reviews.map((x) => x.score), runs: job.runs || [], stages: job.stages.filter((x) => x.started && x.ended).map((x) => ({ key: x.key, seconds: Math.round((x.ended - x.started) / 1000) })), ...logExtras(job) }) + '\n');
      emit(view(job));
    }
  })();
  return view(job);
}
