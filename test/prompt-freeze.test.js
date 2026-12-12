// No standing prompt text may change during the level-up (docs/level-up-plan.md, rule 10): scores must stay comparable
// across commits. The hashes in test/fixtures/prompt-freeze.json were recorded at commit 9d3623e; they may be re-recorded
// only in stage 6, with a test proving the new prompt path produces byte-identical text.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import crypto from 'node:crypto';
import { promptHashes, promptSegments, callCounts, callSegments, declaration, COMMIT, AGENT_DECLS } from './prompt-freeze-lib.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FIXTURE = JSON.parse(fs.readFileSync(path.join(ROOT, 'test', 'fixtures', 'prompt-freeze.json'), 'utf8'));
const read = (f) => { try { return fs.readFileSync(path.join(ROOT, f), 'utf8'); } catch { return null; } };

test('the fixture names the baseline commit and covers every prompt source', () => {
  assert.equal(FIXTURE.commit, COMMIT);
  assert.match(FIXTURE._comment, /9d3623e/);
  for (const n of AGENT_DECLS) assert.ok(FIXTURE.hashes[`server/agent.js#${n}`], `${n} is frozen`);
  for (const k of ['CHEATSHEET.md', 'STYLE.md', 'LOCAL-PRIMER.md', 'server/agent.js#REVIEW_LESSONS', 'server/agent.js#criticPrompt', 'server/agent.js#doc', 'server/agent.js#runClaude-params',
    'server/library.js#styleOf', 'server/local.js#runLocalBuilder', 'server/agent.js#call-runClaude-5', 'server/agent.js#call-builder-2', 'server/agent.js#call-runLocalBuilder-1']) assert.ok(FIXTURE.hashes[k], k);
});


// Stage 6, the one named exception (docs/lessons.md): the builder's lesson text now comes from the lesson store, so the
// source of reviewLessons changed. Its frozen hash is not re-recorded: the test below proves the original text still
// hashes to it, freezes the new code in test/fixtures/prompt-freeze-stage6.json, and proves the prompt text it produces
// is byte-identical to the original's for every style. Every other prompt segment is still checked against the baseline.
export const STAGE6 = { 'server/agent.js#reviewLessons': 'test/fixtures/lessons/reviewLessons-9d3623e.txt',
  // stage 7 (docs/first-drafts.md): the first builder prompt and the brief prompt pass through firstDraftExtras and briefExtras, which return them unchanged when off
  'server/agent.js#call-builder-1': 'test/fixtures/lessons/call-builder-1-9d3623e.txt', 'server/agent.js#call-runClaude-5': 'test/fixtures/lessons/call-runClaude-5-9d3623e.txt',
  'server/agent.js#call-claudeBuilder-2': 'test/fixtures/lessons/call-claudeBuilder-2-9d3623e.txt' };   // the local builder's rescue applies the same first-draft extras (identity when off)
const STAGE6_FIXTURE = JSON.parse(fs.readFileSync(path.join(ROOT, 'test', 'fixtures', 'prompt-freeze-stage6.json'), 'utf8'));

// Named, dated, owner-approved exceptions (test/fixtures/prompt-freeze-stage6.json "exceptions"): the file may differ from
// the baseline only by being exactly the recorded new text. 2026-12-10: CHEATSHEET.md, new features added to the sheet.
export const EXCEPTIONS = STAGE6_FIXTURE.exceptions || {};
const OWNER_PROMPT_CHANGES = ['server/agent.js#judgePrompt', 'server/agent.js#refText'];


test('owner-approved exceptions: named, dated, only the listed ones; each is exactly the recorded text', () => {
  // 2026-12-10, owner requests F-621 (judge comparison blurb) and F-626 (reference choice at review): named one by one here
  assert.deepEqual(Object.keys(EXCEPTIONS).sort(), ['CHEATSHEET.md', ...OWNER_PROMPT_CHANGES].sort());
  for (const k of OWNER_PROMPT_CHANGES) { assert.equal(EXCEPTIONS[k].date, '2026-12-10'); assert.match(EXCEPTIONS[k].note, /owner-approved/); assert.notEqual(EXCEPTIONS[k].hash, FIXTURE.hashes[k]); }
  const e = EXCEPTIONS['CHEATSHEET.md'];
  assert.equal(e.date, '2026-12-10'); assert.match(e.note, /owner-approved/);
  assert.equal(crypto.createHash('sha256').update(read('CHEATSHEET.md')).digest('hex'), e.hash);
  assert.notEqual(e.hash, FIXTURE.hashes['CHEATSHEET.md'], 'the original baseline hash is kept as it was');
});

test('stage 6: reviewLessons changed on purpose; its original is the frozen one, and the text it gives is byte-identical for every style', async () => {
  const sha = (t) => crypto.createHash('sha256').update(t).digest('hex'), src = read('server/agent.js');
  for (const [key, file] of Object.entries(STAGE6)) {
    const original = read(file);
    assert.equal(sha(original), FIXTURE.hashes[key], `${file} is the frozen original of ${key}`);
    const name = key.split('#')[1], now = name.startsWith('call-') ? callSegments({ 'server/agent.js': src })[key] : declaration(src, name);
    assert.equal(sha(now), STAGE6_FIXTURE.hashes[key], `${key}: the new code is frozen too`);
  }
  for (const [key, h] of Object.entries(STAGE6_FIXTURE.hashes)) if (!key.startsWith('server/agent.js#')) {
    const [f, name] = key.split('#'), text = name ? declaration(read(f), name) : read(f);
    assert.equal(sha(text), h, `${key} changed: the lesson path is prompt text; re-record only with a byte-identical proof`);
  }
  // lessons/v1-frozen.txt (the fallback when the store cannot be read) is REVIEW_LESSONS, byte for byte
  const rl = declaration(src, 'REVIEW_LESSONS'); assert.equal(read('lessons/v1-frozen.txt'), rl.slice(rl.indexOf('`') + 1, rl.lastIndexOf('`')));
  // The original function, evaluated from the frozen text, against the lesson store's v1, for every kind of style.
  const old = new Function('styleOf', `${declaration(src, 'BOLD')}\n${declaration(src, 'REVIEW_LESSONS')}\n${read(STAGE6['server/agent.js#reviewLessons'])}\nreturn reviewLessons;`);
  const { builderLessons } = await import('../server/lesson-prompt.js');
  for (const preset of ['low-poly', 'toon', 'voxel', 'racer-royale', null]) assert.equal(builderLessons('freeze_probe', { style: preset, config: {}, now: new Date('2026-12-10') }), old(() => ({ preset }))('freeze_probe'), `style ${preset}`);
});

test('stage 7: with every first-draft part off, the first builder prompt and the brief prompt are exactly what they were', async () => {
  const fd = await import('../server/first-drafts.js'), texts = ['Make a new asset with id "x"\nRules:\n- a', '', 'Write the brief for this request:\nA crate\n'];
  const jobs = [{ id: 'crate', kind: 'create', prompt: 'a crate' }, { id: 'crate', kind: 'edit', prompt: 'thicker' }];
  for (const cfg of [{}, { exemplars: false, briefs: 'text', candidates: 1 }, { candidates: 0 }]) for (const job of jobs) for (const t of texts) {
    assert.equal(fd.firstDraftExtras(t, job, cfg), t); assert.equal(fd.briefExtras(t, job, cfg), t);
    assert.equal(fd.takeBrief('  ' + t + 'x'.repeat(2000) + '  ', job, cfg), (t + 'x'.repeat(2000)).trim().slice(0, 1600), 'the brief kept exactly as before');
  }
  assert.equal(fd.firstDraftExtras('p', { id: 'crate', kind: 'edit', prompt: 'x' }, { exemplars: true }), 'p', 'an edit job never gets exemplars');
});

test('no new place hands text to a model: prompt call sites in server/ and bin/ are counted', () => {
  const files = Object.fromEntries(['server', 'bin'].flatMap((d) => fs.readdirSync(path.join(ROOT, d)).filter((f) => f.endsWith('.js')).map((f) => [`${d}/${f}`, read(`${d}/${f}`)])));
  assert.deepEqual(callCounts(files), FIXTURE.callCounts,
    'the number of calls that pass prompt text to a model (runClaude, runClaudeWithAsks, runLocalBuilder, localChat, the builder wrappers, spawn claude) changed. ' +
    'A new call site must be added to test/fixtures/prompt-freeze.json (only in stage 6, with a byte-identical proof), or the change must not add one.');
});

test('the fixture matches the baseline commit itself (skipped without git history)', (t) => {
  const git = (...a) => execFileSync('git', ['-C', ROOT, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  try { git('cat-file', '-e', COMMIT + '^{commit}'); } catch { t.skip(`commit ${COMMIT} is not in this checkout`); return; }
  const base = (f) => { try { return git('show', `${COMMIT}:${f}`); } catch { return null; } };
  assert.deepEqual(git('ls-tree', '--name-only', COMMIT, 'styles/').trim().split('\n').map((f) => f.replace('styles/', '')).sort(), FIXTURE.styles);
  assert.deepEqual(git('ls-tree', '--name-only', COMMIT, 'server/', 'bin/').trim().split('\n').filter((f) => f.endsWith('.js')), FIXTURE.codeFiles);
  assert.deepEqual(callCounts(Object.fromEntries(FIXTURE.codeFiles.map((f) => [f, base(f)]))), FIXTURE.callCounts);
  assert.deepEqual(promptHashes(base, FIXTURE.styles, FIXTURE.codeFiles), FIXTURE.hashes);
});

test('the extractor really finds the prompt text (one word changed in a copy is caught)', () => {
  const agent = read('server/agent.js'), local = read('server/local.js'), cli = read('bin/kiln.js');
  const before = promptSegments({ agent, local, cli });
  for (const [from, to, key] of [['Main mass first', 'Main shape first', 'server/agent.js#REVIEW_LESSONS'], ['Score out of 100 for how close', 'Score out of 100 for how near', 'server/agent.js#criticPrompt'],
    ['Average across the examples', 'Average over the examples', 'server/agent.js#inline-prompt-2']]) {
    assert.ok(agent.includes(from), from);
    const after = promptSegments({ agent: agent.replace(from, to), local, cli });
    assert.notEqual(after[key], before[key], `${key} changes when "${from}" does`);
  }
});
