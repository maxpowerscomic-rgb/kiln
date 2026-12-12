/**
 * The benchmark runner. Three tiers (docs/benchmark.md):
 *   hand        free: build each case's hand-written asset and score it with validators only.
 *   review      paid: the hand tier plus reviewer passes (runner.review).
 *   generation  paid: a create job per case (runner.generate), first-draft and final scores kept apart.
 * The paid tiers talk to a runner object { review(caseDef, ctx), generate(caseDef, ctx) }: runner-agent.js is the
 * real one, runner-fixture.js replays recorded results. This file never imports server/agent.js.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ROOT, promptHash, sha256 } from './cases.js';
import { blankRow, kilnCommit, DEFAULT_LESSONS } from './results.js';

process.env.KILN_CACHE_DIR ||= path.join(ROOT, 'test', '.cache');       // the bake and atlas cache, as test/golden-lib.js does; never out/
const r4 = (v) => +(+v).toFixed(4);

/** Drawn primitives in the default scene (one draw call each at level 0), and materials in the file. */
async function glbStats(file) {
  const { NodeIO } = await import('@gltf-transform/core'), { ALL_EXTENSIONS } = await import('@gltf-transform/extensions');
  const doc = await new NodeIO().registerExtensions(ALL_EXTENSIONS).read(file), root = doc.getRoot(), scene = root.getDefaultScene() || root.listScenes()[0];
  let calls = 0; scene.traverse((n) => { const m = n.getMesh(); if (m) calls += m.listPrimitives().length; });
  return { drawCalls: calls, materials: root.listMaterials().length };
}

const names = (x) => (Array.isArray(x) ? x.map((c) => c?.name) : x && typeof x === 'object' ? Object.keys(x) : []);

/** The five name lists a case asks for: its `required`, plus `handExpect` in the hand tier. */
export function namesWanted(caseDef, scope = 'hand') {
  const out = {};
  for (const k of ['parts', 'options', 'joints', 'anchors', 'states']) out[k] = [...new Set([...(caseDef.required?.[k] || []), ...(scope === 'hand' ? caseDef.handExpect?.[k] || [] : [])])];
  return out;
}
/**
 * What a case asks for that the build does not have, by name: ['part:lid', 'option:metal', ..., 'count:joints<4', 'breakable', 'rig', ...].
 * scope 'request': only caseDef.required, which the prompt itself asks for (used for a generated asset).
 * scope 'hand' (default): also caseDef.handExpect, the hand asset's own names (used by the hand tier).
 */
export async function missingFor(caseDef, built, contract, scope = 'hand') {
  const miss = [], has = (list, key) => new Set(list.map((x) => x[key]));
  const sets = { parts: has(contract.parts, 'name'), options: has(contract.options, 'key'), joints: has(contract.joints, 'part'), anchors: has(contract.anchors, 'name'), states: has(contract.states, 'state') };
  const wanted = namesWanted(caseDef, scope), want = (k) => wanted[k];
  for (const [k, kind] of [['parts', 'part'], ['options', 'option'], ['joints', 'joint'], ['anchors', 'anchor'], ['states', 'state']]) for (const n of want(k)) if (!sets[k].has(n)) miss.push(`${kind}:${n}`);
  for (const [k, count] of [['options', contract.options.length], ['joints', contract.joints.length], ['anchors', contract.anchors.length], ['states', contract.states.length]]) {
    const min = caseDef.required?.['min' + k[0].toUpperCase() + k.slice(1)] || 0;
    if (count < min) miss.push(`count:${k}<${min}`);
  }
  if (caseDef.breakable && !built.breakable) miss.push('breakable');
  if (caseDef.rig) {
    const { rigSpec, makeRig, checkRig, HUMANOID } = await import('../src/rig.js'), spec = rigSpec(built);
    if (!spec) miss.push('rig');
    else {
      const rig = makeRig(built, spec), chk = checkRig(built, rig);
      for (const e of chk.errors) miss.push('rig:' + e.slice(0, 80));
      if (caseDef.rig.bones === 'humanoid22') for (const [b] of HUMANOID) if (!rig.bones.some((x) => x.name === b)) miss.push('rig:bone:' + b);
      const have = new Set(names(spec.clips).map((n) => String(n).toLowerCase()));
      for (const c of caseDef.rig.clips) if (!have.has(c.toLowerCase())) miss.push('rig:clip:' + c);
    }
  }
  return miss;
}

/** The surface recipe baked once at a small size: no files, no browser. */
async function handSurface(id, row) {
  const { loadRecipe, bakeVariant } = await import('../surface/bake.js'), file = path.join(ROOT, 'surfaces', `${id}.surface.kiln.js`);
  if (!fs.existsSync(file)) { row.skipped = 'asset not found'; row.resultClass = 'skipped'; return row; }
  const t0 = Date.now(), N = 64;
  try {
    const m = bakeVariant(await loadRecipe(file), 0, N);
    // seam: the step across the tile edge against the steps inside the tile, on colour and height (1 = an ordinary line)
    const ratio = (a, c) => { let inner = 0, wrap = 0, ni = 0, nw = 0; for (let y = 0; y < N; y++) for (let ch = 0; ch < c; ch++) { for (let x = 0; x < N - 1; x++) { inner += Math.abs(a[(y * N + x + 1) * c + ch] - a[(y * N + x) * c + ch]); ni++; } wrap += Math.abs(a[y * N * c + ch] - a[(y * N + N - 1) * c + ch]); nw++; } return wrap / nw / Math.max(1e-9, inner / ni); };
    const seam = Math.max(ratio(m.color, 3), ratio(m.height, 1));
    row.buildValid = seam < 3; row.errors = row.buildValid ? 0 : 1; row.warnings = 0;
    row.missing = row.buildValid ? [] : [`seam:${seam.toFixed(1)}`];
    row.resultClass = row.buildValid ? 'ok' : 'build_failed';
  } catch (e) { row.buildValid = false; row.errors = 1; row.resultClass = 'build_failed'; row.missing = ['build:' + e.message.slice(0, 80)]; }
  row.buildSeconds = row.seconds = r4((Date.now() - t0) / 1000);
  return row;
}
/** The decal sheet built from a copy of its recipe in a temp folder (it writes its atlas beside the recipe's out/). */
async function handDecals(id, row, tmp) {
  const src = path.join(ROOT, 'surfaces', `${id}.decals.kiln.js`);
  if (!fs.existsSync(src)) { row.skipped = 'asset not found'; row.resultClass = 'skipped'; return row; }
  const dir = path.join(tmp, 'surfaces'); fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, path.basename(src)); fs.copyFileSync(src, file);
  const t0 = Date.now();
  try {
    const { buildDecals } = await import('../surface/decals.js'), rep = await buildDecals(file, { 'no-sheet': true });
    row.buildValid = rep.rects > 0; row.errors = 0; row.warnings = rep.warnings.length; row.resultClass = 'ok';
    row.missing = [];
  } catch (e) { row.buildValid = false; row.errors = 1; row.resultClass = 'build_failed'; row.missing = ['build:' + e.message.slice(0, 80)]; }
  row.buildSeconds = row.seconds = r4((Date.now() - t0) / 1000);
  return row;
}

/** Hand tier for one case: a result row. `tmp` is a folder the caller removes. Never writes to out/. */
export async function runHandCase(caseDef, { tmp, assetsDir = path.join(ROOT, 'assets'), log = () => {}, sheets = null, scope = 'hand' } = {}) {
  const row = { ...blankRow(), time: new Date().toISOString(), tier: 'hand', case: caseDef.id, class: caseDef.class, style: caseDef.style, promptHash: promptHash(caseDef.prompt), promptSummary: caseDef.prompt.trim().slice(0, 80), referenceHashes: caseDef.references.map((x) => sha256(x)), budget: caseDef.budget ?? null, assetId: null, source: 'hand' };
  const hand = caseDef.hand;
  if (!hand) { row.skipped = 'no hand asset for this case'; row.resultClass = 'skipped'; return row; }
  if (hand.startsWith('surface:')) { row.assetId = hand.slice(8); return handSurface(row.assetId, row); }
  if (hand.startsWith('decals:')) { row.assetId = hand.slice(7); return handDecals(row.assetId, row, tmp); }
  row.assetId = hand;
  const file = path.join(assetsDir, hand + '.kiln.js');
  if (!fs.existsSync(file)) { row.skipped = 'asset not found'; row.resultClass = 'skipped'; return row; }
  const t0 = Date.now();
  let built, report, contract;
  try {
    const { buildAsset } = await import('../src/build.js'), { check } = await import('../src/check.js'), { makeContract } = await import('../src/contract.js');
    built = await buildAsset(file, { timeline: false });
    report = check(built);
    // the stage 3 checks (src/gates.js): they fill report.defects. `required` goes in so the defects carry the same findings, but the
    // `missing` column has ONE source, missingFor() below (it also does counts, rig and breakable), so defects of check "requirements"
    // are kept out of the defect counts and out of the error count: a missing required item is counted once.
    const { gateReport } = await import('../src/gates.js');
    gateReport(built, report, { makeContract, required: namesWanted(caseDef, scope) });
    contract = JSON.parse(JSON.stringify(makeContract(built, report)));
  } catch (e) {
    row.buildValid = false; row.errors = 1; row.resultClass = 'build_failed'; row.missing = ['build:' + String(e.message).slice(0, 100)];
    row.buildSeconds = row.seconds = r4((Date.now() - t0) / 1000); return row;
  }
  row.triangles = report.tris; row.budget = report.budget ?? caseDef.budget ?? null;
  row.errors = report.errors.length; row.warnings = report.warnings.length; row.buildValid = report.errors.length === 0;
  const requirementDefect = (d) => d.check === 'requirements';
  report.errors = report.errors.filter((e) => !/^defect (missing_named_part|options_missing_or_weak|joint_missing|anchor_missing|state_missing_or_wrong) /.test(e));
  row.errors = report.errors.length; row.buildValid = report.errors.length === 0;
  if (Array.isArray(report.defects)) for (const d of report.defects) if (!requirementDefect(d)) row.defects[d.code] = (row.defects[d.code] || 0) + 1;
  row.defectTotal = Object.values(row.defects).reduce((a, b) => a + b, 0);
  row.missing = await missingFor(caseDef, built, contract, scope);
  // GLB: a baked asset needs a browser for its textures, so only counts from the contract are recorded for it
  if (built.baked || built.cardAtlas) row.skipped = 'glb export skipped: needs bake';
  else {
    try {
      const { exportGLB } = await import('../src/export.js'), glb = path.join(tmp, hand + '.glb');
      await exportGLB(built, glb); Object.assign(row, await glbStats(glb));
      // --sheets: the existing sheet renderer (src/render.js renderSheet) on the model just built; the path goes in the row
      if (sheets) {
        const out = path.join(sheets.dir, `${caseDef.id}.png`), render = sheets.render || (await import('../src/render.js')).renderSheet;
        await render([{ label: 'model', glb, stats: { tris: report.tris, size: report.size } }], out);
        row.sheet = path.relative(ROOT, out);
      }
      fs.rmSync(glb, { force: true });
    } catch (e) { row.buildValid = false; row.errors += 1; row.missing.push('export:' + String(e.message).slice(0, 80)); }
  }
  row.resultClass = !row.buildValid ? 'check_errors' : row.missing.length ? 'missing_required' : 'ok';
  row.buildSeconds = row.seconds = r4((Date.now() - t0) / 1000);
  log(`${caseDef.id}: ${row.resultClass}`);
  return row;
}

/**
 * Run cases through a tier. runner: { review(caseDef, ctx), generate(caseDef, ctx) } for the paid tiers.
 * Returns result rows. options: { tier, cases, runner, repeat, lessonSet, commit, log }.
 */
export async function runTier({ tier = 'hand', cases, runner = null, repeat = 1, lessonSet = DEFAULT_LESSONS, commit = kilnCommit(), log = () => {}, assetsDir, sheets = null } = {}) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kiln-bench-'));
  const rows = [];
  try {
    if (tier !== 'hand') await runner.prepare?.(tier);          // a runner may refuse before anything is started (oversight on)
    for (const c of cases) {
      let row;
      if (tier === 'hand' || tier === 'review') row = await runHandCase(c, { tmp, log, assetsDir, sheets });
      if (tier === 'review') {
        row.tier = 'review';
        if (row.skipped && /asset not found|no hand/.test(row.skipped)) { rows.push(Object.assign(row, { kilnCommit: commit, lessonSet })); continue; }
        const scores = [];
        for (let i = 0; i < repeat; i++) {
          const r = await runner.review(c, { n: i + 1, assetId: row.assetId }).catch((e) => ({ status: 'failed', error: String(e.message).slice(0, 300) }));
          if (r.status === 'skipped') { row.status = 'skipped'; row.error = r.error ?? null; break; }          // e.g. not a library item: never reviewed, never charged
          if (Number.isFinite(r.score)) scores.push(r.score);
          if (r.status && r.status !== 'done') { row.status = r.status; row.error = r.error ?? null; } else if (row.status === null) row.status = r.status ?? null;
          row.criticModel = r.models?.critic ?? row.criticModel; row.criticVersion = r.criticVersion ?? row.criticVersion;
          row.tokens = (row.tokens ?? 0) + (r.tokens ?? 0); row.costUsd = r4((row.costUsd ?? 0) + (r.costUsd ?? 0));
          row.seconds = r4((row.seconds ?? 0) + (r.seconds ?? 0));
          for (const [k, n] of Object.entries(r.defects || {})) row.defects[k] = (row.defects[k] || 0) + n;
          if (r.stillRunning) break;                  // a cancelled review that has not stopped: do not start another on top of it
        }
        // a hand-written asset has no draft and revision: the score it gets is its first (and only) view
        row.reviewScores = scores; row.firstDraftScore = scores[0] ?? null; row.finalScore = null; row.reviews = scores.length; row.builds = 0; row.revisions = 0;
      } else if (tier === 'generation') {
        const j = await runner.generate(c, { assetId: null, lessonSet }).catch((e) => ({ status: 'failed', error: String(e.message).slice(0, 300), scores: [] }));   // one failed case never stops the run
        row = { ...blankRow(), time: new Date().toISOString(), tier: 'generation', case: c.id, class: c.class, style: c.style, promptHash: promptHash(c.prompt), promptSummary: c.prompt.trim().slice(0, 80), referenceHashes: c.references.map((x) => sha256(x)), budget: j.budget ?? c.budget ?? null, source: 'generation' };
        const s = (j.scores || []).filter(Number.isFinite);
        Object.assign(row, { assetId: j.assetId ?? null, jobId: j.jobId ?? null, status: j.status ?? null, error: j.error ?? null, oversightPolicy: j.oversightPolicy ?? null,
          builderModel: j.models?.builder ?? null, criticModel: j.models?.critic ?? null,
          firstDraftScore: s[0] ?? null, finalScore: s.length ? s.at(-1) : null, reviewScores: s, builds: j.builds ?? null, reviews: j.reviews ?? s.length, revisions: j.revisions ?? Math.max(0, s.length - 1),
          tokens: j.tokens ?? null, costUsd: j.costUsd ?? null, seconds: j.seconds ?? null, buildValid: j.buildValid ?? null, triangles: j.triangles ?? null,
          drawCalls: j.drawCalls ?? null, materials: j.materials ?? null, errors: j.errors ?? null, warnings: j.warnings ?? null, defects: { ...(j.defects || {}) }, sheet: j.sheet ?? null,
          outcome: j.outcome ?? null, resultClass: j.status === 'done' || j.status === undefined ? (j.resultClass ?? 'ok') : j.status === 'timeout' ? 'timeout' : 'job_failed' });
        // the asset the job made is a hand-written-style file now: score it with the free validators where the job gave no numbers
        if (row.resultClass === 'ok' && j.assetId && row.buildValid === null) {
          const h = await runHandCase({ ...c, hand: j.assetId }, { tmp, assetsDir, scope: 'request' });
          for (const k of ['buildValid', 'errors', 'warnings', 'triangles', 'budget', 'drawCalls', 'materials', 'missing', 'defects', 'defectTotal']) row[k] = h[k];
          if (h.buildValid === false) row.resultClass = 'check_errors'; else if (h.missing?.length) row.resultClass = 'missing_required';
          if (h.skipped) row.skipped = h.skipped;
        }
      }
      rows.push(Object.assign(row, { kilnCommit: commit, lessonSet }));
    }
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  return rows;
}

/** Plain-text summary of a set of rows (used by the CLI after a run). */
export function summaryTable(rows) {
  const w = (s, n) => String(s).padEnd(n), n = (v) => (v === null || v === undefined ? '-' : v);
  const lines = [w('case', 26) + w('result', 18) + w('tris/budget', 14) + w('draws', 7) + w('mats', 6) + w('err/warn', 10) + w('missing', 8) + 'sec'];
  for (const r of rows) lines.push(w(r.case, 26) + w(r.skipped && r.resultClass === 'skipped' ? 'skipped' : r.resultClass, 18) + w(r.triangles === null ? '-' : `${r.triangles}/${n(r.budget)}`, 14) + w(n(r.drawCalls), 7) + w(n(r.materials), 6) + w(r.errors === null ? '-' : `${r.errors}/${r.warnings}`, 10) + w(r.missing === null ? '-' : r.missing.length, 8) + n(r.seconds));
  return lines.join('\n');
}
