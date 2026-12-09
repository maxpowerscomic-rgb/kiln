#!/usr/bin/env node
/**
 * Guided local mode (experiment). A local model builds an asset one part at a time
 * by filling in a form; Kiln places every part, describes the result in words (the
 * touch report), and checks it against the success brief after each part.
 *
 *   brief (Claude)  ->  for each planned part: local model fills the form
 *                        -> Kiln places it, reports, checks -> retry with the problems
 *                        -> after 2 failed tries, a cheap model gives one hint
 *                   ->  accuracy result  ->  beauty review (Claude)  ->  local model applies fixes
 *                   ->  final score (Claude)
 *
 * Usage: node bin/guided.js <id> "<request>" [--local=<lmstudio model>] [--no-beauty]
 * Everything is logged to experiments/guided/<id>.jsonl, with a summary in <id>.summary.json.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadKit } from '../src/dsl.js';
import { placeForm, touchReport, runChecks, validatePart, formGuide } from '../src/forms.js';
import { localChat } from '../server/local.js';
import { setMeta } from '../server/library.js';
import { snapshot } from '../src/versions.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const [id, request] = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const flags = Object.fromEntries(process.argv.slice(2).filter((a) => a.startsWith('--')).map((a) => { const [k, v] = a.slice(2).split('='); return [k, v ?? true]; }));
const LOCAL = 'local:|http://localhost:1234/v1|' + (flags.local || 'qwen/qwen3-4b');
const MODELS = { brief: 'claude-opus-5-5', hint: 'claude-haiku-5-5', review: 'claude-opus-5-5' };
if (!id || !request) { console.log('usage: node bin/guided.js <id> "<request>"'); process.exit(1); }

const LOGDIR = path.join(ROOT, 'experiments', 'guided'); fs.mkdirSync(LOGDIR, { recursive: true });
const logFile = path.join(LOGDIR, id + '.jsonl'); fs.writeFileSync(logFile, '');
const T0 = Date.now();
const S = { claudeUsd: 0, claudeTokens: 0, claudeSeconds: 0, localTokens: 0, localSeconds: 0, localCalls: 0, claudeCalls: {}, failures: {}, buildSeconds: 0 };
const log = (rec) => { fs.appendFileSync(logFile, JSON.stringify({ t: +((Date.now() - T0) / 1000).toFixed(1), ...rec }) + '\n'); if (rec.print !== false) console.log(`[${((Date.now() - T0) / 1000).toFixed(0)}s] ${rec.type}${rec.part ? ' ' + rec.part : ''}${rec.msg ? ': ' + rec.msg : ''}`); };
const tag = (kind) => (S.failures[kind] = (S.failures[kind] || 0) + 1);

// ------------------------------------------------------------------ Claude, for the brief, hints and reviews
const doc = (f) => { try { return fs.readFileSync(path.join(ROOT, f), 'utf8'); } catch { return ''; } };
const SHARED = `Kiln is a code-first 3D asset workshop. Its full modelling reference and house style follow.\n\n--- Kiln cheat sheet ---\n${doc('CHEATSHEET.md')}\n\n--- Style guide ---\n${doc('styles/low-poly.md')}`;
function claude(who, prompt, { model, tools = [], effort = 'low' }) {
  return new Promise((resolve) => {
    const t = Date.now();
    const args = ['-p', prompt, '--system-prompt', `${SHARED}\n\n--- Your role ---\nYou help a small local model build assets in Kiln's guided mode. Be brief: every word costs.`, '--tools', tools.join(','), ...(tools.length ? ['--allowedTools', ...tools] : []),
      '--output-format', 'json', '--permission-mode', 'acceptEdits', '--strict-mcp-config', '--no-session-persistence', '--model', model, '--effort', effort];
    const p = spawn('claude', args, { cwd: ROOT, env: { ...process.env, FORCE_PROMPT_CACHING_5M: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = ''; p.stdout.on('data', (d) => (out += d)); p.stderr.on('data', () => {});
    p.on('close', () => {
      let j = {}; try { j = JSON.parse(out); } catch { /* failed */ }
      const u = j.usage || {}, tokens = (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.output_tokens || 0), secs = (Date.now() - t) / 1000;
      S.claudeUsd += j.total_cost_usd || 0; S.claudeTokens += tokens; S.claudeSeconds += secs; S.claudeCalls[who] = (S.claudeCalls[who] || 0) + 1;
      log({ type: 'claude', who, model, seconds: +secs.toFixed(1), usd: +(j.total_cost_usd || 0).toFixed(4), tokens, usage: u, reply: String(j.result || '').slice(0, 1500), print: false });
      resolve(String(j.result || ''));
    });
  });
}
const lastJSON = (text) => {
  const objs = []; let d = 0, st = -1, inS = false, esc = false;
  for (let i = 0; i < text.length; i++) { const c = text[i]; if (inS) { if (esc) esc = false; else if (c === '\\') esc = true; else if (c === '"') inS = false; continue; } if (c === '"') inS = true; else if (c === '{') { if (!d++) st = i; } else if (c === '}' && d) { if (!--d) objs.push(text.slice(st, i + 1)); } }
  for (const o of objs.reverse()) { try { return JSON.parse(o); } catch { /* next */ } } return null;
};

// ------------------------------------------------------------------ the local model
const SYSTEM = `You are a modeller in Kiln, a 3D workshop. You cannot see, so Kiln describes every part you place in words and tells you exactly what is wrong. You build one part at a time by filling in a form; Kiln does all the positioning maths.

${formGuide()}

${doc('LOCAL-PRIMER.md').split('Recipes')[0].trim()}`;
async function local(stage, part, user) {
  const t = Date.now();
  let r;
  try { r = await localChat(LOCAL, [{ role: 'system', content: SYSTEM }, { role: 'user', content: user }], undefined, { maxTokens: 6000 }); }
  catch (e) { log({ type: 'local_error', stage, part, msg: e.message }); tag('server_error'); return { text: '', think: '', json: null }; }
  const secs = (Date.now() - t) / 1000; S.localSeconds += secs; S.localCalls++; S.localTokens += r.usage.total_tokens || 0;
  const json = lastJSON(r.text);
  log({ type: 'local', stage, part, seconds: +secs.toFixed(1), tokens: r.usage.total_tokens, promptTokens: r.usage.prompt_tokens, thinkChars: r.think.length, say: json?.say, think: r.think.slice(0, 2500), reply: r.text.slice(0, 1500), msg: json?.say || (json ? '' : 'no JSON in reply'), print: true });
  if (!json) tag('format: no valid JSON');
  return { ...r, json };
}

// ------------------------------------------------------------------ run
const k = await loadKit();
log({ type: 'start', msg: request });

// 1. The brief, with machine-checkable success tests.
const briefText = await claude('brief', `A small local model will build this in Kiln's guided mode, one part at a time, choosing from simple shapes (${['box', 'rounded_box', 'cylinder', 'sphere', 'dome', 'cone', 'half_cylinder', 'ring', 'bottle'].join(', ')}) attached to each other (top, bottom, front, back, left, right, wrap = a band around, corners = four copies on the corners, center).
Request: "${request}"
Reply with ONLY this JSON:
{"size": [width, height, depth in metres],
 "parts": [{"name": "<lowercase name>", "role": "<what it is, which shape, about what size, attached where, colour>"}, ...],
 "checks": [<tests>],
 "notes": "<one or two sentences on what makes it read as this object>"}
Parts: 3 to 7, in build order, the first one stands on the ground. A part that repeats on the four corners is ONE entry (it becomes name_1..name_4).
Tests, using the part names (only these forms): {"has": "lid"}, {"on_top": "lid", "of": "body"}, {"on_face": "lock", "face": "front", "of": "body"}, {"darker": "lid", "than": "body"}, {"count": "cap", "n": 4}, {"finish": "bottle", "is": "glass"}, {"wraps": "band", "of": "body"}, {"size": [w, h, d]}. Write one test for every feature the request names, plus the overall size.`, { model: MODELS.brief, effort: 'low' });
const brief = lastJSON(briefText);
if (!brief?.parts?.length) { log({ type: 'fail', msg: 'brief was not usable: ' + briefText.slice(0, 300) }); process.exit(1); }
log({ type: 'brief', msg: brief.parts.map((p) => p.name).join(', '), brief });

// 2. Part by part.
const form = { parts: [] };
const planText = brief.parts.map((p, i) => `${i + 1}. ${p.name}: ${p.role}`).join('\n');
const involving = (c, names) => Object.entries(c).some(([kk, v]) => typeof v === 'string' && names.some((n) => n === v || n.startsWith(v + '_') || v === n.replace(/_\d+$/, '')));
function evaluate(parts, newName) {
  const placed = placeForm(k, parts);
  const added = placed.filter((q) => q.spec.name === newName).map((q) => q.name);
  const report = touchReport(placed, added), checks = runChecks(placed, brief.checks.filter((c) => !c.size));
  const failed = checks.filter((c) => !c.ok && involving(c.check, added) && Object.values(c.check).every((v) => typeof v !== 'string' || ['front', 'back', 'left', 'right', 'glass'].includes(v) || placed.some((q) => q.name === v || q.name.startsWith(v + '_')) || v === c.check.is));
  return { placed, report, problems: [...report.problems.filter((p) => added.some((n) => p.startsWith(n))), ...failed.map((c) => c.why)] };
}
for (const [i, plan] of brief.parts.entries()) {
  let best = null, hint = '', last = null, lastProblems = [];
  for (let attempt = 1; attempt <= 3; attempt++) {
    const state = form.parts.length ? touchReport(placeForm(k, form.parts)).lines.join('\n') : 'Nothing placed yet.';
    const user = `Request: ${request}
What success looks like: ${brief.notes}
Plan (build in this order):
${planText}

Placed so far, as Kiln built them:
${state}
Form so far: ${JSON.stringify(form.parts)}

Now add part ${i + 1}: "${plan.name}" (${plan.role}). Use exactly the name "${plan.name}".${last ? `\n\nYour last try was: ${JSON.stringify(last)}\nKiln found these problems:\n- ${lastProblems.join('\n- ')}\nFix them.` : ''}${hint ? `\nA helper's hint: ${hint}` : ''}`;
    if (attempt === 3 && lastProblems.length) {   // stuck: one hint from a cheap model before the last try
      hint = (await claude('hint', `A small model is placing the part "${plan.name}" (${plan.role}) for: "${request}". Its attempt: ${JSON.stringify(last)}. Kiln's problems: ${lastProblems.join('; ')}. Form so far: ${JSON.stringify(form.parts)}. In ONE sentence of at most 30 words, tell it exactly which field values to use. Valid "where" values: ground, top, bottom, front, back, left, right, wrap, corners, center.`, { model: MODELS.hint })).trim().slice(0, 300);
      log({ type: 'hint', part: plan.name, msg: hint });
    }
    // Thinking helps the first try; on retries it spirals, so retries answer directly.
    const r = await local('part', plan.name, user + (attempt > 1 ? '\n/no_think' : ''));
    let p = r.json?.part || (r.json?.name ? r.json : null);
    if (!p) { last = r.text.slice(0, 300); lastProblems = ['your reply was not one JSON object with a "part" field']; continue; }
    p.name = plan.name;
    const errs = validatePart(p, form.parts);
    for (const e of errs) tag('vocab: ' + e.split(' ')[0].replace(/"/g, '') + ' ' + (e.includes('shape') ? 'shape' : e.includes('swatch') ? 'swatch' : e.includes('attach') ? 'attach' : e.includes('size') ? 'size' : 'other'));
    if (errs.length) { last = p; lastProblems = errs; log({ type: 'invalid', part: plan.name, msg: errs.join(' | ') }); }
    else {
      const ev = evaluate([...form.parts, p], p.name);
      log({ type: 'touch', part: plan.name, msg: ev.problems.length ? ev.problems.length + ' problem(s)' : 'clean', report: ev.report.lines, problems: ev.problems, print: true });
      for (const pr of ev.problems) tag(/buried/.test(pr) ? 'placement: buried' : /floats/.test(pr) ? 'placement: floating' : /as big as/.test(pr) ? 'scale: part too big' : /darker/.test(pr) ? 'check: colour' : /top of/.test(pr) ? 'check: on top' : /face/.test(pr) ? 'check: on face' : /needs \d/.test(pr) ? 'check: count' : /finish/.test(pr) ? 'check: finish' : 'check: other');
      if (!best || ev.problems.length < best.n) best = { p, n: ev.problems.length };
      if (!ev.problems.length) break;
      last = p; lastProblems = ev.problems;
    }
  }
  if (best) { form.parts.push(best.p); log({ type: 'placed', part: plan.name, msg: best.n ? `kept with ${best.n} unresolved problem(s)` : 'ok' }); if (best.n) tag('unresolved after 3 tries'); }
  else { log({ type: 'skipped', part: plan.name, msg: 'no valid part after 3 tries' }); tag('part never produced'); }
}

// 3. Accuracy.
const placedAll = placeForm(k, form.parts);
const acc = runChecks(placedAll, brief.checks), accPass = acc.filter((c) => c.ok).length;
log({ type: 'accuracy', msg: `${accPass} of ${acc.length} checks pass`, checks: acc.map((c) => ({ ...c.check, ok: c.ok, why: c.why })) });

// 4. Write it as a normal Kiln asset and build it.
const writeAsset = () => fs.writeFileSync(path.join(ROOT, 'assets', id + '.kiln.js'), `// Built by ${flags.local || 'qwen/qwen3-4b'} in guided local mode, from: ${request}\nimport { buildForm } from '../src/forms.js';\nexport const meta = { name: '${id}', budget: 1200 };\nexport const form = ${JSON.stringify(form, null, 2)};\nexport default (k) => buildForm(k, form);\n`);
const build = () => new Promise((res) => { const t = Date.now(); const p = spawn(process.execPath, [path.join(ROOT, 'bin/kiln.js'), 'build', id, '--views=3/4,front,side,back', '--cell=300'], { cwd: ROOT }); let o = ''; p.stdout.on('data', (d) => (o += d)); p.stderr.on('data', (d) => (o += d)); p.on('close', (c) => { S.buildSeconds += (Date.now() - t) / 1000; res({ ok: c === 0, out: o }); }); });
writeAsset();
let b = await build(); log({ type: 'build', msg: b.ok ? 'ok' : 'FAILED', out: b.out.slice(-600) });
setMeta(id, { title: id.replace(/_/g, ' '), prompt: request, brief: JSON.stringify(brief, null, 1) });
const review = async (label) => {
  const r = lastJSON(await claude(label, `Read out/${id}.sheet.png (labelled views of a 3D asset). Request: "${request}". Brief: ${brief.notes} Parts: ${brief.parts.map((p) => p.name + ' = ' + p.role).join('; ')}.
Score it out of 100 (silhouette and proportions 30, match to the request 25, edges and shading 15, colour and finish 15, detail 10, technical 5). Reply with ONLY JSON: {"score": n, "summary": "<20 words>", "fixes": ["<part>: <change in terms of shape, size, where, at, swatch or finish, 20 words max>", ...at most 4]}`, { model: MODELS.review, tools: ['Read'], effort: 'medium' }));
  log({ type: label, msg: r ? `${r.score}/100: ${r.summary}` : 'no usable review', review: r });
  return r;
};
const draftReview = await review('accuracy_review');
snapshot(id, { note: `Guided local draft (${accPass}/${acc.length} checks)`, by: 'kiln', draft: true });

// 5. Beauty pass: the local model applies the reviewer's fixes as form edits.
let finalReview = draftReview;
if (!flags['no-beauty'] && draftReview?.fixes?.length) {
  let lastErr = '';
  for (let attempt = 1; attempt <= 2; attempt++) {
    const r = await local('beauty', null, (attempt > 1 ? '/no_think\n' : '') + `Request: ${request}
The asset is built. A reviewer who can see it says: ${draftReview.summary}
Fixes to make:
- ${draftReview.fixes.join('\n- ')}

Current form: ${JSON.stringify(form.parts)}
What Kiln sees now:
${touchReport(placeForm(k, form.parts)).lines.join('\n')}
${lastErr ? `\nYour last edit failed: ${lastErr}\n` : ''}
Reply with ONLY one JSON object: {"say": "<one sentence>", "changes": [{"name": "<existing part>", "<field>": <new value>, ...}], "add": [<new parts, same form as before>], "remove": ["<part name>"]}. Change only what the fixes ask for.`);
    const j = r.json; if (!j) { lastErr = 'no JSON'; continue; }
    const next = JSON.parse(JSON.stringify(form.parts)).filter((p) => !(j.remove || []).includes(p.name));
    for (const c of j.changes || []) { const p = next.find((q) => q.name === c.name); if (p) Object.assign(p, c); else tag('beauty: changed a part that does not exist'); }
    for (const a of j.add || []) next.push(a);
    const errs = next.flatMap((p, i) => validatePart(p, next.slice(0, i)).map((e) => `${p.name}: ${e}`));
    if (errs.length) { lastErr = errs.slice(0, 3).join('; '); tag('beauty: invalid edit'); log({ type: 'invalid', msg: lastErr }); continue; }
    const after = runChecks(placeForm(k, next), brief.checks).filter((c) => c.ok).length;
    if (after < accPass) { lastErr = `that edit broke ${accPass - after} accuracy check(s)`; tag('beauty: broke accuracy'); log({ type: 'invalid', msg: lastErr }); continue; }
    form.parts = next; log({ type: 'beauty_applied', msg: j.say || '', changes: j });
    writeAsset(); b = await build(); log({ type: 'build', msg: b.ok ? 'ok' : 'FAILED' });
    finalReview = await review('final_review');
    break;
  }
}
const finalAcc = runChecks(placeForm(k, form.parts), brief.checks);
snapshot(id, { note: `Guided local: ${finalAcc.filter((c) => c.ok).length}/${finalAcc.length} checks, score ${finalReview?.score ?? '?'}`, by: 'kiln', extra: { costUsd: +S.claudeUsd.toFixed(4) } });

const summary = { id, request, localModel: flags.local || 'qwen/qwen3-4b', seconds: Math.round((Date.now() - T0) / 1000), accuracyFirst: `${accPass}/${acc.length}`, accuracyFinal: `${finalAcc.filter((c) => c.ok).length}/${finalAcc.length}`, scoreDraft: draftReview?.score ?? null, scoreFinal: finalReview?.score ?? null,
  claudeUsd: +S.claudeUsd.toFixed(4), claudeTokens: S.claudeTokens, claudeSeconds: Math.round(S.claudeSeconds), claudeCalls: S.claudeCalls, localCalls: S.localCalls, localTokens: S.localTokens, localSeconds: Math.round(S.localSeconds), buildSeconds: Math.round(S.buildSeconds), failures: S.failures, parts: form.parts.length };
fs.writeFileSync(path.join(LOGDIR, id + '.summary.json'), JSON.stringify(summary, null, 2));
log({ type: 'done', msg: JSON.stringify(summary) });
process.exit(0);
