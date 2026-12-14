#!/usr/bin/env node
/**
 * kiln build <asset|all> [--no-sheet]   build GLB + report (+ contact sheet, with reference row if meta.ref)
 *   (build --rig: the skinned model only, as <name>.rig.glb + .rig.contract.json + .rig.report.json; the plain files are untouched)
 * kiln look <asset> [--views a,b,c]    contact sheet of the last build
 * kiln motion <asset> [clip] [--no-build] [--frames=12]  rebuild <name>.rig.glb, then one motion sheet per keyframe clip: <name>.<clip>.motion.png
 *   (motion --quick: no browser: src/softrender.js draws <name>.<clip>.quick.png; --pose="forearm_l.x=-90,..." --quick draws
 *    one posed frame, <name>.pose.quick.png. Both modes print the numeric motion checks of src/motioncheck.js.)
 *   (build/look --lods: add one row per level of detail, meta.lods, under the full model)
 * kiln compare <a.glb> <b.glb> ...     side-by-side sheet of any GLBs
 * kiln inspect <file.glb>              size / triangles / parts of any GLB
 * kiln profile <file.glb> [--slices=40] [--part=name]  width of a model at each height
 * kiln snapshot <asset> [--note="why"] [--force]  save the current source + model as a new version (refused when the build has errors, unless --force)
 * kiln versions <asset>                list saved versions
 * kiln restore <asset> <n>             make version n current again (saved as a new version)
 * kiln notes <asset> [--clear]         notes you left in the viewer
 * kiln palette                         write out/palette.png with swatch names
 * kiln contract <asset>                 print the asset's contract (size, parts, joints, anchors, options, usage; version 2: docs/contract.md)
 * kiln set <asset> key=value ...        choose option values (saved beside the asset) and rebuild
 * kiln variants <asset> [--n=6] [--seed=1]  build random combinations of the asset's options
 * kiln choices <asset> <option>         build one model per choice of an option (others unchanged)
 * kiln placeholder <name> --size=WxHxD  a stand-in box with the same contract, to be replaced by the real model
 * kiln export <asset> <folder>          copy the model, contract, source and runtime into a game project
 * kiln break <asset> [on|off] [--material=wood] [--pieces=16]  make an item breakable: cut into pieces a game can knock apart
 * kiln ask <asset> "<part>: <question>"  a senior reviewer looks at the current build and says how to do that one thing
 * kiln surface <id|all> [--sizes=1024,512] [--variants=3]  bake a tiling texture set from surfaces/<id>.surface.kiln.js (maps, contract, review, sheet)
 * kiln surface-look <id>                re-render a surface's contact sheet from its last bake
 * kiln surface-export <id|all> <folder> [--size=512]  copy a surface or decal sheet, its contract and kiln-surface.js into a game
 * kiln decals <id|all>                  build a decal atlas from surfaces/<id>.decals.kiln.js (named rects in its contract)
 * kiln evidence list [--asset=<id>] [--job=<id>] | delete --asset=<id>|--job=<id> | export <file>  the review evidence store, jobs/reviews.jsonl (docs/evidence.md)
 * kiln lessons list | mine | approve|reject|retire|probation <id> --by=<name> | evaluate <A> <B> <results...> | report  the lesson store (docs/lessons.md)
 * kiln defects count [--by=code,style,model,asset] [--since=<date>] [--top=N]  defects in the evidence store, by code and scope (docs/checks.md)
 * kiln bench [run|collect|compare|spread|rate|cases]  the benchmark: free hand tier by default; review and generation tiers cost money and need --confirm-paid and KILN_BENCH_PAID=1 (docs/benchmark.md)
 * kiln build <asset> --timings | --graph   stage times (report.timings is always written); the dependency graph with each node's key; KILN_INCREMENTAL=1 turns on the caches (docs/incremental.md)
 * kiln engine-check <asset|all> [--engine=three|three-node|godot]  load the built GLB and contract the way a game does and verify what the contract promises (docs/engine-check.md); exit 0 ok, 1 a check failed, 3 engine not installed
 * kiln kit list | check <id>             a kit's rules (kits/<id>.kit.json): every member built and checked for grid, measurements, origin, names, palette, connectors
 * kiln exemplars build | find --family=<f> --style=<s> --project=<p> [--n=2] | list  the exemplar index (exemplars/index.json, generated) and compact source-free examples of accepted assets, never across a project boundary the owner has not opened (docs/exemplars.md)
 * kiln capabilities <phrase> | extension init|check|install file.json | session [--asset=file.kiln.js] [--extensions=dir]
 * kiln verify <asset> [--mode=draft|review|final] [--changed=path,path] [--tests=all]
 * kiln lookup <phrase> [--asset=id]  up to five local matches
 * kiln study <asset> [review.json] [--out=sheet.png]  fast geometry and motion review
 * kiln draft brief.json --out=fresh-directory   compile editable asset or scene recipes and GLBs
 * kiln pack input.glb --out=output.glb [--share] [--web]  Meshopt GLB or Brotli transport (.glb.br)
 * kiln pose-audit <rig.glb> <clip> [--settings=file.json]  sampled joint jumps, contacts, slack and edge stretch
 * kiln variant <asset> <donor> --parts=a,b [--options=file.json] [--budget=N] [--out=new.glb]  preview or write a scoped edit
 * kiln scene list | resolve <id> | build <id> [--glb] [--quick] [--out=<folder>]  assemble scenes/<id>.scene.json by connectors: instances with transforms, one merged GLB, a quick picture
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// KILN_OUT_DIR sends build output somewhere else (the smoke tests use a temp folder); unset, it is out/ as always.
const OUT = process.env.KILN_OUT_DIR ? path.resolve(process.env.KILN_OUT_DIR) : path.join(ROOT, 'out');
const [cmd, ...rest] = process.argv.slice(2);
const flags = Object.fromEntries(rest.filter((a) => a.startsWith('--')).map((a) => { const [k, v] = a.slice(2).split('='); return [k, v ?? true]; }));
const args = rest.filter((a) => !a.startsWith('--'));

const assetFile = (n) => {
  const cands = [n, path.join(ROOT, 'assets', n), path.join(ROOT, 'assets', n + '.kiln.js')];
  const f = cands.find((c) => fs.existsSync(c) && fs.statSync(c).isFile());
  if (!f) throw new Error(`No asset "${n}" (looked in assets/)`);
  return f;
};
const allAssets = () => fs.readdirSync(path.join(ROOT, 'assets')).filter((f) => f.endsWith('.kiln.js') && !f.startsWith('_')).map((f) => path.join(ROOT, 'assets', f));

async function build(file, { sheet = true, review = false } = {}) {
  const { buildAsset } = await import('../src/build.js');
  const { exportGLB, exportTimeline } = await import('../src/export.js');
  const { check } = await import('../src/check.js');
  const { makeContract } = await import('../src/contract.js');
  const t0 = Date.now();
  const built = await buildAsset(file, review ? {timeline:false} : {});
  const stage = (await import('../src/buildgraph.js')).stageTimer(built.timings);      // stage times: report.timings (always); printed with --timings or in incremental mode
  const name = built.meta.name, stg = review ? null : (await import('../src/promote.js')).staging(OUT, name), glb = review ? null : path.join(stg.dir, name + '.glb');
  if (!review) await stage('export', () => exportGLB(built, glb));
  if (!review) await exportTimeline(built, path.join(stg.dir, name));
  const report = { ...(await stage('check', async () => check(built))), glb, ref: built.meta.ref || null, refImages: built.meta.refImages || [], ms: Date.now() - t0 };
  // Contract v2 (docs/contract.md): --contract-rig adds the rig block to the plain build's contract (the skinned model is still kiln build --rig).
  const cctx = { file, ...(flags['contract-rig'] && await rigBlockFor(built)) };
  const contract = makeContract(built, report, cctx);   // one contract per build: the gate validates this object and the file below writes it
  // promises the last build's contract made: say when this one no longer keeps them (nothing is changed to hide it)
  try { const { brokenPromises } = await import('../src/lock.js'); (report.warnings ||= []).push(...brokenPromises(JSON.parse(fs.readFileSync(path.join(OUT, name + '.contract.json'), 'utf8')), contract)); } catch (e) { if (e.code !== 'ENOENT') (report.warnings ||= []).push(`could not compare with the last contract: ${e.message}`); }
  // stage 7: a structured brief's required names (library.json, the item's briefStructured.required) become build checks: missing ones are defects here
  const required = (await import('../server/first-drafts.js')).requiredFor(name);   // only while briefs: "structured" is on; validated and capped
  await stage('check', async () => (await import('../src/gates.js')).gateReport(built, report, { contract, required }));   // measured checks and gates (docs/checks.md): report.defects; fail-gated ones (an invalid contract among them) become errors
  report.lods = (built.lods || []).map((L) => ({ level: L.level, share: L.share, tris: L.tris, scene: 'kiln_lod' + L.level, dropped: L.dropped }));
  report.options = built.options.values;
  if (review) {
    stage.finish();
    report.cache = built.runCache?.state;
    if(built.runCache?.reason) report.cache += ' '+built.runCache.reason.slice(0,80);
    report.checks.skipped = [...(report.checks.skipped||[]),{check:'export and watch'}];
    return report;
  }
  // A state that changes the shape (through options) is its own model file beside the main one.
  // (incremental mode reuses a state model whose source and option values are the same as in an earlier build: src/buildgraph.js stateModel)
  await stage('states', async () => { const { stateModel } = await import('../src/buildgraph.js'), inc = (await import('../src/cache.js')).incrementalCache(); for (const [sn, s] of Object.entries(built.states || {})) if (s.options) { const values = { ...built.options.values, ...s.options }, out = path.join(stg.dir, `${name}.state-${sn}.glb`); await stateModel(file, values, out, async () => { const b2 = await buildAsset(file, { timeline: false, options: values }); await exportGLB(b2, out); }, inc); } });
  report.timings = stage.timings;
  { const inc = (await import('../src/cache.js')).incrementalCache(); if (flags.timings || inc) Object.defineProperty(report, 'timingLines', { value: [(await import('../src/buildgraph.js')).timingLine(stage.finish()), ...(inc ? [`  cache ${inc.summary()}${!built.runCache ? '  (run not cached: this build did not look the run up)' : built.runCache.state === 'uncacheable' ? `  (this asset's run is not cached: ${built.runCache.reason})` : ''}`] : [])], enumerable: false, configurable: true }); }
  if (built.baked) { report.textureBake = (await import('../src/render.js')).bakeTextures.last; if (flags.timings) console.log(`texture bake: ${report.textureBake.ms} ms of the export time (${report.textureBake.resultReused ? 'finished textures reused' : report.textureBake.wearReused ? 'dirt and edge maps reused' : 'nothing reused'})`); }
  stage.finish();
  fs.writeFileSync(path.join(stg.dir, name + '.contract.json'), JSON.stringify(contract, null, 2));
  // only a build without errors replaces the good files in out/
  if (flags.strict) strictErrors(report);
  await watch(stg, report, name, file, built.parts);
  if (sheet) {       // the preview is part of the set: if it cannot be drawn, nothing in out/ is replaced
    const { renderSheet, matchScore } = await import('../src/render.js'), hasRef = built.meta.ref && fs.existsSync(built.meta.ref), rows = [{ label: name, glb, stats: report }];
    if (hasRef) rows.push({ label: 'reference: ' + path.basename(built.meta.ref), glb: built.meta.ref });
    if (flags.lods) rows.push(...lodRows(name, glb, report));
    await stage('sheet', () => renderSheet(rows, path.join(stg.dir, name + '.sheet.png'), { views: flags.views?.split(","), cell: flags.cell ? +flags.cell : undefined }));
    if (hasRef) report.match = await matchScore(glb, built.meta.ref);
    stage.finish();
  }
  promote(stg, report, name, (f) => f.startsWith(name + '.state-') && f.endsWith('.glb'));
  return report;
}

/** --strict: every measured defect counts as a failure, not only the gated ones. */
function strictErrors(report) { for (const d of report.defects || []) if (d.gate !== 'fail') report.errors.push(`strict: ${d.code} ${d.part || '-'}: ${d.evidence}`); }
/** Compare the new file with the last good one, part by part (src/watch.js). Violations are errors, so nothing is replaced. */
async function watch(stg, report, base, file, parts) {
  const after = path.join(stg.dir, base + '.glb'); if (!fs.existsSync(after)) return;
  const { watchExport, watchLines } = await import('../src/watch.js'), { readLocks } = await import('../src/lock.js');
  let last = null; try { last = JSON.parse(fs.readFileSync(path.join(OUT, base + '.report.json'), 'utf8')); } catch { /* first build */ }
  if (flags.only === true) throw new Error('--only names the parts that may change: --only=hat,visor, or --only=none');
  const only = flags.only === undefined ? null : String(flags.only).split(',').map((x) => x.trim()).filter((x) => x && x !== 'none');
  report.watch = await watchExport({ before: path.join(OUT, base + '.glb'), after, only, locks: readLocks(file), last, parts, accept: !!flags['accept-changes'] });
  report.errors.push(...report.watch.violations.map((v) => `watch: ${v}`)); report.watchLines = watchLines(report.watch);
}
/** The last step of a build: model, contract, report and sheet go to out/ together, or (with errors) to out/failed/. */
function promote(stg, report, base, stale) {
  const ok = !report.errors.length, to = ok ? OUT : path.join(OUT, 'failed');
  report.glb = path.join(to, base + '.glb'); if (fs.existsSync(path.join(stg.dir, base + '.sheet.png'))) report.sheet = path.join(to, base + '.sheet.png');
  if (!ok) report.warnings.push(`this build FAILED: out/ still holds the last good files (if any); this attempt is in ${path.relative(ROOT, to)}/`);
  fs.writeFileSync(path.join(stg.dir, base + '.report.json'), JSON.stringify(report, null, 2));
  stg.settle(ok, stale);
}

/** The contract's rig block for a plain build (--contract-rig): bones, clips and anchors as kiln build --rig would give them. */
async function rigBlockFor(built) {
  const { rigSpec, makeRig, checkRig, rigContract } = await import('../src/rig.js'), { readClips } = await import('../src/clips.js');
  const spec = rigSpec(built), rig = makeRig(built, spec || {}), rc = checkRig(built, rig), cl = readClips(spec?.clips, rig);
  return { rigged: true, rigAnchors: Object.fromEntries(rig.anchors.map((a) => [a.name, a.bone])),
    rig: rigContract(rig, { checks: rc.notes, problems: [...rc.errors, ...cl.errors], note: 'from the plain build; the skinned model is written by kiln build --rig' }, { model: `${built.meta.name}.rig.glb` }, cl.clips) };
}

/**
 * --rig: the skinned model only, as extra files beside the plain build (which is not touched):
 * <name>.rig.glb, <name>.rig.contract.json (with a rig block), <name>.rig.report.json, <name>.rig.sheet.png.
 */
async function buildRig(file, { sheet = true } = {}) {
  const { buildAsset } = await import('../src/build.js');
  const { exportGLB } = await import('../src/export.js');
  const { check } = await import('../src/check.js');
  const { makeContract } = await import('../src/contract.js');
  const { rigSpec, makeRig, checkRig, validateSkinnedGLB, rigContract, tree } = await import('../src/rig.js');
  const t0 = Date.now();
  const built = await buildAsset(file, { timeline: false, breakable: false });
  const name = built.meta.name, stg = (await import('../src/promote.js')).staging(OUT, name + '.rig'), glb = path.join(stg.dir, name + '.rig.glb'), spec = rigSpec(built);
  if (spec && flags.skinning) spec.skinning = flags.skinning;   // --skinning=smooth|rigid for this build (src/skin.js)
  const rig = makeRig(built, spec || {}), rc = checkRig(built, rig);
  if (!spec) rc.warnings.unshift(`rig: ${name} declares no rig (meta.rig or assets/${name}.rig.json); bones come from its joints only`);
  // borrowed clips (meta.rig.borrow or parts.humanoid({ clips: { borrow } })): retargeted now, from the source's local copy
  if (spec && (flags.borrow || flags.compare) && !spec.borrow && spec.body) spec.borrow = { from: typeof flags.borrow === 'string' ? flags.borrow : 'kaykit' };   // --borrow / --compare on a body kit
  if (spec?.borrow) { const { borrowClips } = await import('../src/retarget.js'), b = await borrowClips(rig, spec.borrow); spec.clips = { ...(spec.clips || {}), ...b.clips }; rc.warnings.push(...b.warnings); if (Object.keys(b.used).length) rc.notes.push(`borrowed: ${Object.entries(b.used).map(([k, u]) => `kk_${k} <- ${u.clip}`).join(', ')}`); }
  const { readClips, bakeClips } = await import('../src/clips.js'), cl = readClips(spec?.clips, rig);
  const base = check(built), report = { ...base, errors: [...base.errors, ...rc.errors, ...cl.errors], warnings: [...base.warnings, ...rc.warnings, ...cl.warnings], glb, ms: 0 };
  report.defects = (await import('../src/gates.js')).rigDefects(report);   // rig messages as rig_joint_wrong / skinning_collapse defects (docs/checks.md)
  if (!rc.errors.length && !cl.errors.length) {
    await exportGLB(built, glb, { rig, clips: bakeClips(cl.clips, rig) });
    const v = await validateSkinnedGLB(glb);
    report.errors.push(...v.problems.map((p) => 'rig: ' + p));
    if (rig.skinning === 'smooth') {   // deformation numbers for a smooth skin (src/skincheck.js): volume, twist, tear, drift
      const { loadRig } = await import('../src/rigsample.js'), { skinChecks } = await import('../src/skincheck.js'), sc = skinChecks(await loadRig(glb), { body: rig.body });
      for (const c of sc.checks) (c.pass ? rc.notes : report.warnings).push(c.pass ? c.text : 'rig: ' + c.text);
      report.skin = { joints: sc.joints, twist: sc.twist, drift: sc.drift, defects: sc.defects, influences: rig.influences };
    }
    report.rig = { bones: rig.bones.length, skins: v.skins.length, joints: v.skins[0]?.joints.length || 0, skinnedPrimitives: v.skinnedPrimitives, vertices: v.vertices, oneBonePerVertex: v.oneBonePerVertex, weightsSumToOne: !v.problems.some((p) => /weights sum/.test(p)), restMatchesMesh: !v.problems.some((p) => /rest pose/.test(p)), noCycles: !rc.errors.some((e) => /loop/.test(e)) && !v.problems.some((p) => /loop/.test(p)), checks: rc.notes, tree: tree(rig), partBone: rig.partBone, anchors: Object.fromEntries(rig.anchors.map((a) => [a.name, a.bone])), clips: cl.clips.map((c) => ({ name: c.name, duration: c.duration, loop: c.loop, bones: c.bones })), animations: v.animations };
    const borrowed = spec?.borrow && rc.notes.some((x) => /^borrowed:/.test(x)) && (spec.borrow.from || 'kaykit') === 'kaykit';   // clips retargeted from the KayKit pack (third_party/manifest.json)
    const contract = makeContract(built, report, { file, rigged: true, rigAnchors: Object.fromEntries(rig.anchors.map((a) => [a.name, a.bone])), thirdParty: borrowed ? ['kaykit-adventurers-1.0'] : [] });
    contract.files = { ...contract.files, model: `${name}.rig.glb`, ...(spec && fs.existsSync(built.file.replace(/\.kiln\.js$/, '.rig.json')) && { rig: `${name}.rig.json` }) };
    contract.joints = contract.joints.map((j) => ({ ...j, bone: rig.bones.find((b) => b.joint?.part === j.part)?.name, clip: undefined }));
    contract.parts = contract.parts.map((p) => { const { joint, ...rest } = p; return { ...rest, bone: rig.partBone[p.name] }; });
    contract.anchors = contract.anchors.map((a) => ({ ...a, bone: rig.anchors.find((x) => x.name === a.name)?.bone }));
    contract.rig = rigContract(rig, { weightsSumToOne: report.rig.weightsSumToOne, oneBonePerVertex: v.oneBonePerVertex, restMatchesMesh: report.rig.restMatchesMesh, noCycles: report.rig.noCycles, checks: rc.notes, problems: [...rc.errors, ...v.problems] }, { model: `${name}.rig.glb` }, cl.clips);
    const n = id(name);
    contract.usage.threejs = [
      `import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';`,
      `import { kiln } from './kiln-runtime.js';`,
      `const ${n} = await kiln.load(new GLTFLoader(), './assets/${name}.rig.glb');   // skinned: ${rig.bones.length} bones, each part follows one bone`,
      `scene.add(${n});`,
      `kiln.bone(${n}, '${rig.bones.find((b) => b.name === 'head') ? 'head' : rig.bones.at(-1).name}').rotation.z = 0.2;   // turn a bone: its parts and everything riding them follow`,
      ...(cl.clips.length
        ? [`kiln.play(${n}, '${(cl.clips.find((c) => c.loop) || cl.clips[0]).name}');   // a clip (${cl.clips.map((c) => c.name).join(', ')}); kiln.update(dt) each frame. Or: new THREE.AnimationMixer(${n}).clipAction(THREE.AnimationClip.findByName(${n}.animations, '${cl.clips[0].name}')).play()`]
        : [`const mixer = new THREE.AnimationMixer(${n});   // clips target "<bone>.quaternion"; mixer.update(dt) each frame`]),
      ...(rig.anchors[0] ? [`kiln.anchor(${n}, '${rig.anchors[0].name}').add(heldThing);   // anchors hang under their bone (${rig.anchors[0].bone})`] : []),
    ].join('\n');
    const { orderContract } = await import('../src/contract.js'), final = orderContract(contract);
    const cg = (await import('../src/gates.js')).contractGate(final);   // the same contract gate as a plain build (contract.schema.json, default fail)
    report.errors.push(...cg.errors); report.defects.push(...cg.defects);
    fs.writeFileSync(path.join(stg.dir, name + '.rig.contract.json'), JSON.stringify(final, null, 2));
  }
  report.ms = Date.now() - t0;
  if (flags.strict) { (await import('../src/gates.js')).gateReport(built, report, {}); strictErrors(report); }
  await watch(stg, report, name + '.rig', file, built.parts);
  if (sheet && !report.errors.length) await (await import('../src/render.js')).renderSheet([{ label: name + ' (rig)', glb, stats: report }], path.join(stg.dir, name + '.rig.sheet.png'), { views: flags.views?.split(','), cell: flags.cell ? +flags.cell : undefined });
  promote(stg, report, name + '.rig');
  return report;
}
const id = (n) => n.replace(/[^a-zA-Z0-9]+(.)?/g, (_, c) => (c ? c.toUpperCase() : '')).replace(/^(\d)/, '_$1');

/** Build one model per set of option values into out/variants/<name>/, with an index and one sheet of them all. */
async function buildSet(file, sets, tag) {
  const { buildAsset } = await import('../src/build.js');
  const { exportGLB } = await import('../src/export.js');
  const name = path.basename(file).replace('.kiln.js', ''), dir = path.join(OUT, 'variants', name);
  fs.mkdirSync(dir, { recursive: true });
  for (const f of fs.readdirSync(dir)) if (f.startsWith(tag + '-')) fs.rmSync(path.join(dir, f));
  const list = [];
  for (const [i, set] of sets.entries()) {
    const built = await buildAsset(file, { timeline: false, options: set.values });
    const glb = path.join(dir, `${tag}-${i + 1}.glb`);
    await exportGLB(built, glb);
    list.push({ n: i + 1, label: set.label, values: built.options.values, glb: `/kiln-out/variants/${name}/${tag}-${i + 1}.glb`, tris: built.parts.reduce((s, p) => s + p.tris, 0) });
  }
  const index = { name, tag, made: Date.now(), list };
  fs.writeFileSync(path.join(dir, tag + '.json'), JSON.stringify(index, null, 2));
  if (!flags['no-sheet']) {
    const { renderSheet } = await import('../src/render.js');
    index.sheet = await renderSheet(list.map((v) => ({ label: v.label, glb: path.join(dir, `${tag}-${v.n}.glb`) })), path.join(dir, tag + '.sheet.png'), { views: ['3/4', 'front'], cell: 240 });
  }
  return index;
}
const rng = (seed) => () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
async function optionDefs(file) {
  const { buildAsset } = await import('../src/build.js');
  const b = await buildAsset(file, { timeline: false }); return b.options;
}
/** --lods: one extra sheet row per level of detail, same camera scale as level 0. */
function lodRows(name, glb, report) {
  return (report.lods || []).map((L) => ({ label: `${name} LOD${L.level}`, glb, lod: L.level, stats: { tris: L.tris + ` (${Math.round((100 * L.tris) / Math.max(1, report.tris))}%)`, size: report.size.map(Number) } }));
}
function print(r) {
  const ok = r.errors.length ? 'FAIL' : 'ok';
  console.log(`${ok}  ${r.name}: ${r.tris} tris (budget ${r.budget}), ${r.parts} parts, size ${r.size.join(' x ')} m`);
  for (const p of r.partList) console.log(`      ${p.name.padEnd(16)} ${String(p.tris).padStart(5)} tris  ${p.swatch}${p.finish !== 'standard' ? '  [' + p.finish + ']' : ''}${p.detail ? '  ~' + p.detail : ''}${p.voxel ? '  voxel ' + p.voxel : ''}`);
  if (r.lods?.length) console.log(`      levels: LOD0 ${r.tris} tris${r.lods.map((L) => `, LOD${L.level} ${L.tris} (${Math.round((100 * L.tris) / Math.max(1, r.tris))}%${L.dropped.length ? `, drops ${L.dropped.length} small part${L.dropped.length > 1 ? 's' : ''}` : ''})`).join('')}`);
  for (const e of r.effects || []) console.log(`      fx ${e.type} at ${e.at.join(', ')} size ${e.size}`);
  if (r.breakable) console.log(`      breakable (${r.breakable.material}): ${r.breakable.pieces} pieces, ${r.breakable.bonds} cracks, ${r.breakable.tris} tris in pieces`);
  if (r.rig) {
    console.log(`      rig: ${r.rig.skins} skin, ${r.rig.joints} joints, ${r.rig.skinnedPrimitives} skinned meshes, ${r.rig.vertices} vertices (one bone each: ${r.rig.oneBonePerVertex}, weights sum to 1: ${r.rig.weightsSumToOne}, rest pose matches mesh: ${r.rig.restMatchesMesh}, no loops: ${r.rig.noCycles})`);
    for (const l of r.rig.tree) console.log('        ' + l);
    console.log(`      anchors: ${Object.entries(r.rig.anchors).map(([a, b]) => a + ' -> ' + b).join(', ') || 'none'}`);
    for (const c of r.rig.checks) console.log('      ok    ' + c);
    for (const c of r.rig.clips || []) console.log(`      clip  ${c.name}: ${c.duration} s${c.loop ? ', loops' : ''}, bones ${c.bones.join(', ')}`);
  }
  if (r.match) console.log(`  match ${r.match.score}/100 vs reference  (silhouette overlap: ${Object.entries(r.match.views).map(([k, v]) => k + ' ' + v + '%').join(', ')}; triangles ${r.match.triRatio}x)`);
  for (const e of r.errors) console.log('  ERROR ' + e);
  for (const w of r.warnings) console.log('  warn  ' + w);
  for (const l of r.timingLines || []) console.log(l);   // stage times and cache hits: only with --timings or in incremental mode
  for (const l of r.printLines || []) console.log(l);   // the measured checks' lines (defectLines in src/gates.js); none when checks are off
  console.log(`  glb   ${r.glb}`);
  if (r.sheet) console.log(`  sheet ${r.sheet}`);
  for (const l of r.watchLines || []) console.log('  ' + l);
}

try {
  // Inside a modelling job the number of build/look commands is capped, so an agent cannot polish forever.
  if (process.env.KILN_JOB && (cmd === 'build' || cmd === 'verify' || cmd === 'look')) {
    const f = path.join(OUT, `.job-${process.env.KILN_JOB}.count`), limit = +process.env.KILN_BUILD_LIMIT || 8;
    const n = (fs.existsSync(f) ? +fs.readFileSync(f, 'utf8') : 0) + 1; fs.mkdirSync(OUT, { recursive: true }); fs.writeFileSync(f, String(n));
    if (n > limit) { console.log(`Build limit reached (${limit}). Do not build or look again. Write your final summary now.`); process.exit(2); }
    if (n === limit) console.log(`Note: this is your last build or look (${limit} of ${limit}).`);
    else console.log(`(build or look ${n} of ${limit})`);
  }
  const extensionDir=flags.extensions===undefined?undefined:path.resolve(flags.extensions);
  if (cmd === 'capabilities') {
    console.log(JSON.stringify((await import('../src/capabilities.js')).capabilities(args.join(' '),extensionDir,Number(flags.limit??5))));
  } else if(cmd==='extension'){
    console.log(JSON.stringify((await import('../src/capabilities.js')).packageCommand(args[0],args[1],extensionDir)));
  } else if(cmd==='session'){
    await (await import('../src/session.js')).session(extensionDir,flags.out||OUT,flags.asset);
  } else if (cmd === 'lookup') {
    console.log((await import('../src/verify.js')).lookup(ROOT,args.join(' '),flags.asset?assetFile(flags.asset):null));
  } else if (cmd === 'verify') {
    if(args.length!==1) throw Error('verify requires one asset');
    await (await import('../src/verify.js')).verify({root:ROOT,out:OUT,file:assetFile(args[0]),flags,build,strict:strictErrors});
  } else if (cmd === 'study') {
    const {study} = await import('../src/study.js');
    const file = assetFile(args[0]), config = args[1] ? JSON.parse(fs.readFileSync(args[1],'utf8')) : {};
    fs.mkdirSync(OUT,{recursive:true});
    const out = flags.out || path.join(OUT,path.basename(file,'.kiln.js')+'.study.png');
    console.log(JSON.stringify(await study(file,config,out),null,2));
  } else if (cmd === 'draft') {
    if (typeof flags.out !== 'string') throw Error('draft requires --out=fresh-directory');
    const {draft} = await import('../src/semantic.js');
    console.log(JSON.stringify(await draft(JSON.parse(fs.readFileSync(args[0],'utf8')),flags.out,extensionDir),null,2));
  } else if (cmd === 'pack') {
    const {packGLB,shareMeshes,transport} = await import('../src/pack.js');
    if (typeof flags.out !== 'string' || !flags.out.endsWith(flags.web?'.glb.br':'.glb')) throw Error('Use --out=file.glb or --web --out=file.glb.br');
    const raw=fs.readFileSync(args[0]);
    if (raw.toString('ascii',0,4)!=='glTF') throw Error('Expected a GLB');
    const {bytes,shared,maxLocalError}=flags.share ? await shareMeshes(raw) : {bytes:raw,shared:0,maxLocalError:0};
    const original=flags.web ? transport(raw) : raw;
    const candidate=flags.web ? transport(bytes) : await packGLB(bytes);
    const output=candidate.length<original.length ? candidate : original;
    fs.writeFileSync(flags.out,output,{flag:'wx'});
    console.log(JSON.stringify({source:raw.length,bytes:output.length,shared:output===original?0:shared,maxLocalError:output===original?0:maxLocalError,decoder:flags.web?'br':output===original?'none':'EXT_meshopt_compression'}));
  } else if (cmd === 'pose-audit') {
    const {loadRig} = await import('../src/rigsample.js');
    const {auditPose} = await import('../src/pose-audit.js');
    const settings = flags.settings ? JSON.parse(fs.readFileSync(flags.settings, 'utf8')) : {};
    console.log(JSON.stringify(auditPose(await loadRig(args[0]), args[1], settings), null, 2));
  } else if (cmd === 'variant') {
    const {buildAsset} = await import('../src/build.js');
    const {scopedVariant} = await import('../src/scoped.js');
    if (!args[1] || typeof flags.parts !== 'string') throw Error('variant needs base, donor and --parts=a,b');
    const options = flags.options ? JSON.parse(fs.readFileSync(flags.options,'utf8')) : null;
    const base = await buildAsset(assetFile(args[0]), {timeline:false});
    const donor = await buildAsset(assetFile(args[1]), {timeline:false, options});
    const {asset, delta, bytes, full, renamed} = scopedVariant(base,donor,flags.parts.split(','),flags.budget===undefined ? undefined : Number(flags.budget));
    const report = (await import('../src/check.js')).check(asset);
    const costs=asset.parts.map(p=>({name:p.name,levels:[p.tris,...asset.lods.map(l=>(l.parts.get(p.name)?.index.count||0)/3)]})).sort((a,b)=>b.levels[0]-a.levels[0]);
    if (report.errors.length) throw Error(report.errors.join('\n'));
    if (flags.out) {
      if (typeof flags.out !== 'string' || !flags.out.endsWith('.glb')) throw Error('Use --out=new.glb');
      const dir = fs.mkdtempSync(path.join(path.dirname(path.resolve(flags.out)),'.variant-'));
      try {
        const glb = path.join(dir,'result.glb');
        const animated=flags.rig || (await import('../src/rig.js')).rigSpec(base);
        if(animated){
          const audit=await (await import('../src/character-edit.js')).animatedSwap(base,asset,delta,glb,dir,Number(flags.steps??12));
          console.log(JSON.stringify(audit));
          if(flags['max-stretch-mm']!==undefined){
            const limit=Number(flags['max-stretch-mm']);
            if(!audit.after||!Number.isFinite(limit)||limit<0)throw Error('Need clips and a nonnegative stretch limit');
            if(audit.after.metres*1000>limit)throw Error('Swap rejected: '+audit.after.part+' stretched '+(audit.after.metres*1000).toFixed(2)+' mm > '+limit+' mm');
          }
        }else await (await import('../src/export.js')).exportGLB(asset,glb);
        if(fs.existsSync(glb+'.png')){
          if(fs.existsSync(flags.out))throw Error('Output already exists');
          fs.copyFileSync(glb+'.png',flags.out+'.png',fs.constants.COPYFILE_EXCL);
        }
        fs.copyFileSync(glb,flags.out,fs.constants.COPYFILE_EXCL);
      } finally { fs.rmSync(dir,{recursive:true,force:true}); }
    }
    console.log(JSON.stringify({renamed,costs:flags.costs?costs:costs.slice(0,3),parts:delta.map(p=>p.name),bytes,full,lods:asset.lods.map(l=>l.tris),warnings:report.warnings,output:flags.out||null}));
  } else if (cmd === 'build') {
    const files = args[0] === 'all' || !args.length ? allAssets() : args.map(assetFile);
    let failed = false;
    if (flags.graph) {      // --graph: the dependency graph (what each node's key hashes, and what it depends on); builds in memory, writes nothing
      const { buildAsset } = await import('../src/build.js'), { buildGraph, graphText } = await import('../src/buildgraph.js');
      for (const f of files) { const built = await buildAsset(f, { timeline: false }); console.log(`graph ${built.meta.name}\n${graphText(buildGraph(built))}`); }
    } else {
      for (const f of files) { const r = await (flags.rig ? buildRig : build)(f, { sheet: !flags['no-sheet'] }); print(r); failed ||= r.errors.length > 0; }
      process.exitCode = failed ? 1 : 0;
    }
  } else if (cmd === 'lock' || cmd === 'unlock') {      // kiln lock <asset> [part ... | all] [--update]: keep parts exactly as they are now (docs/locks.md)
    const f = assetFile(args[0]), { lockParts, unlockParts, readLocks } = await import('../src/lock.js'), names = args.slice(1).flatMap((a) => a.split(',')).filter(Boolean);
    if (!names.length && cmd === 'unlock') throw new Error('name the parts to unlock, or all');
    if (names.length) { if (cmd === 'lock') { const r = await lockParts(f, names, { relock: !!flags.update }); if (r.locked.length) console.log(`Locked: ${r.locked.join(', ')}`); if (r.already.length) console.log(`Already locked, left as they were (--update takes the code's version): ${r.already.join(', ')}`); } else console.log(`Unlocked: ${unlockParts(f, names).join(', ')}`); }
    console.log(`Locked parts of ${args[0]}: ${Object.keys(readLocks(f)?.parts || {}).join(', ') || 'none'}`);
  } else if (cmd === 'diff') {      // kiln diff old.glb new.glb: which named parts moved or changed, and by how much, at every detail level
    if (args.length !== 2) throw new Error('kiln diff <old.glb> <new.glb>');
    const { compareExports, diffText } = await import('../src/exportdiff.js'), r = await compareExports(args[0], args[1], flags.tolerance === undefined ? undefined : +flags.tolerance / 1000, { colour: true });      // --tolerance=mm (default 0.01)
    console.log(flags.json ? JSON.stringify(r, null, 2) : diffText(r));
  } else if (cmd === 'patch') {      // kiln patch <asset> <part> [--view=front]: bake one part at final size, timed, with an estimate for the whole asset
    const { patchBake, patchText } = await import('../src/patchbake.js'), f = assetFile(args[0]), r = await patchBake(f, args[1], { view: typeof flags.view === 'string' ? flags.view : undefined });
    const out = path.join(OUT, path.basename(f).replace(/\.kiln\.js$/, '') + '.patch-' + r.part + '.png'); fs.mkdirSync(OUT, { recursive: true }); fs.writeFileSync(out, r.png); console.log(`${out}\n${patchText(r)}`);
  } else if (cmd === 'family') {      // kiln family <name> [asset ...]: one shared body plus each member's differences
    const { buildFamily, familyText } = await import('../src/family.js'), name = args[0]; if (!/^[\w-]+$/.test(name || '')) throw new Error('kiln family <name> [asset ...] [--rig]');
    let files = args.slice(1).map(assetFile); if (!files.length) files = allAssets().filter((f) => new RegExp(`family:\\s*['"]${name}['"]`).test(fs.readFileSync(f, 'utf8')));
    const dir = path.join(OUT, 'family', name); fs.mkdirSync(dir, { recursive: true }); console.log(familyText(await buildFamily(name, files, dir, { rig: !!flags.rig })) + `\n${dir}`);
  } else if (cmd === 'plan') {      // kiln plan <asset>: can the budget be met at each detail level, before building
    const { budgetPlan, planText } = await import('../src/plan.js'); console.log(planText(await budgetPlan(assetFile(args[0]))));
  } else if (cmd === 'wear') {      // kiln wear <asset> [--edges=0.6 --dirt=0.4 --ao=1] [--views=3/4,front] [--cell=240]: a quick picture of wear, no bake
    const { wearPreview } = await import('../src/wearpreview.js'), f = assetFile(args[0]), num = (k) => (flags[k] === undefined ? undefined : flags[k] === true || flags[k] === '' ? NaN : +flags[k]);
    const r = await wearPreview(f, { edges: num('edges'), dirt: num('dirt'), ao: num('ao'), views: typeof flags.views === 'string' ? flags.views.split(',') : undefined, cell: +flags.cell || undefined });
    const out = path.join(OUT, path.basename(f).replace(/\.kiln\.js$/, '') + '.wear-preview.png'); fs.mkdirSync(OUT, { recursive: true }); fs.writeFileSync(out, r.png);
    console.log(`${out}\nrows: ${r.rows.join(', ')}; ${(r.ms / 1000).toFixed(1)} s, nothing baked\n${r.notes.join('\n')}`);
  } else if (cmd === 'motion') motion: {
    // One motion sheet per keyframe clip: rebuild the skinned model (<name>.rig.*, no contact sheet) unless --no-build,
    // then play each clip with THREE.AnimationMixer in headless Chrome and write <name>.<clip>.motion.png beside it.
    const f = assetFile(args[0] || ''), name = path.basename(f).replace('.kiln.js', ''), glb = path.join(OUT, name + '.rig.glb');
    if (!flags['no-build']) { const r = await buildRig(f, { sheet: false }); print(r); if (r.errors.length) { process.exitCode = 1; throw new Error('the rig build failed; no motion sheet'); } }
    if (!fs.existsSync(glb)) throw new Error(`no ${glb}; run kiln build ${name} --rig first`);
    const { loadRig } = await import('../src/rigsample.js'), { checkClip } = await import('../src/motioncheck.js'), model = await loadRig(glb);
    let body = null; try { body = JSON.parse(fs.readFileSync(path.join(OUT, name + '.rig.contract.json'), 'utf8')).rig?.body || null; } catch { /* no contract: no body checks */ }
    const numbers = (clip) => { const r = checkClip(model, clip, { body }); for (const k of r.checks) if (!k.pass) console.log(`  warn  ${clip}: ${k.text}`); return r; };
    if (flags.pose !== undefined) {
      // one posed frame from front, side and 3/4 (software renderer), for looking at joints
      const { poseSheet, parsePose } = await import('../src/softrender.js'), file = path.join(OUT, name + '.pose.quick.png');
      const raw = process.argv.find((a) => a.startsWith('--pose='))?.slice(7) || '';   // the value holds '=' signs, so read it whole
      if (flags.skins) {
        // rigid above smooth (or the other way round): the same pose on both skinnings, one model built here and removed
        const { buildAsset } = await import('../src/build.js'), { exportGLB } = await import('../src/export.js'), { rigSpec, makeRig } = await import('../src/rig.js'), { poseCompare } = await import('../src/softrender.js');
        const built = await buildAsset(f, { timeline: false, breakable: false }), spec = { ...(rigSpec(built) || {}) }, mine = model.skinning || 'rigid', other = mine === 'smooth' ? 'rigid' : 'smooth';
        spec.skinning = other; const alt = path.join(OUT, `${name}.rig-${other}.glb`);
        try { await exportGLB(built, alt, { rig: makeRig(built, spec) }); fs.writeFileSync(file, poseCompare([[model, mine], [await loadRig(alt), other]], parsePose(raw))); } finally { fs.rmSync(alt, { force: true }); }
      } else fs.writeFileSync(file, poseSheet(model, parsePose(raw)));
      console.log(`ok    pose ${raw || 'rest'}\n      sheet ${file}`);
      break motion;
    }
    const { inspectGLB } = await import('../src/inspect.js'), { motionSheets, motionProblems } = await import('../src/motion.js');
    const have = (await inspectGLB(glb)).clips.filter((c) => c.loop !== undefined).map((c) => c.name);
    const want = args[1] ? [args[1]] : have;
    if (!want.length) throw new Error(`${name} has no keyframe clips (add "clips" to assets/${name}.rig.json or meta.rig)`);
    if (flags.compare) {
      // procedural against borrowed, one sheet per clip kind that has both (kk_<kind>; interact is set against wave)
      const { compareSheet } = await import('../src/softrender.js'), out = [];
      for (const kk of want.filter((c) => c.startsWith('kk_'))) {
        const kind = kk.slice(3), mine = kind === 'interact' ? 'wave' : kind; if (!have.includes(mine)) continue;
        const A = numbers(mine), B = numbers(kk), file = path.join(OUT, `${name}.compare.${kind}.quick.png`);
        fs.writeFileSync(file, compareSheet(model, mine, kk, { checksA: A.checks, checksB: B.checks }));
        console.log(`${A.pass && B.pass ? 'ok   ' : 'CHECK'} ${mine} ${A.defects.length} failed / ${kk} ${B.defects.length} failed\n      sheet ${file}`);
        out.push({ kind, procedural: A, borrowed: B, file });
      }
      if (!out.length) throw new Error(`${name} has no borrowed clips to compare (kiln motion ${name} --compare builds with --borrow; is the KayKit pack there?)`);
      fs.writeFileSync(path.join(OUT, name + '.compare.json'), JSON.stringify(out, null, 2));
      break motion;
    }
    if (flags.quick) {
      // no browser: the software renderer, one sheet per clip, with the numeric checks drawn on it
      const { quickSheet } = await import('../src/softrender.js'), out = [];
      let failed = false;
      for (const clip of want) {
        const r = numbers(clip), file = path.join(OUT, `${name}.${clip}.quick.png`); failed ||= !r.pass;
        fs.writeFileSync(file, quickSheet(model, { clip, checks: r.checks, ...(flags.frames && { frames: +flags.frames }), skeleton: !!flags.skeleton }));
        console.log(`${r.pass ? 'ok   ' : 'CHECK'} ${clip}: ${r.duration} s${r.loop ? ', loops' : ''}; ${r.checks.length} checks, ${r.defects.length} failed\n      sheet ${file}`);
        out.push({ ...r, file });
      }
      fs.writeFileSync(path.join(OUT, name + '.motion.json'), JSON.stringify(out, null, 2));
      process.exitCode = failed ? 1 : 0;
      break motion;
    }
    const res = await motionSheets(glb, want, OUT, name, { ...(flags.frames && { frames: +flags.frames }), ...(flags.tile && { tile: +flags.tile }), ...(flags.trail && { trail: flags.trail }) });
    let bad = false;
    for (const r of res) {
      if (!r.error) { const n = numbers(r.clip); Object.assign(r, { checks: n.checks, defects: n.defects }); bad ||= !n.pass; }
      const probs = motionProblems(r); bad ||= probs.length > 0;
      if (!r.error) console.log(`${probs.length ? 'CHECK' : 'ok   '} ${r.clip}: ${r.duration} s${r.loop ? ', loops' : ''}; trail ${r.trail} peak ${r.trailPeakSpeed} m/s at ${Math.round(r.trailPeakAt * 1000)} ms; closest arm to head ${r.minArmToHead === null ? 'n/a' : (r.minArmToHead * 100).toFixed(1) + ' cm'}; lowest point ${(r.lowest * 100).toFixed(1)} cm; last vs first frame ${r.loopCheck.lastVsFirstDeg} deg; mixer run-on ${r.loopCheck.runOnVsQuarterDeg ?? 'n/a'} deg\n      sheet ${r.file}`);
      for (const p of probs) console.log('  warn  ' + p);
    }
    fs.writeFileSync(path.join(OUT, name + '.motion.json'), JSON.stringify(res, null, 2));
    process.exitCode = bad ? 1 : 0;
  } else if (cmd === 'look') {
    const name = path.basename(assetFile(args[0])).replace('.kiln.js', '');
    const rep = JSON.parse(fs.readFileSync(path.join(OUT, name + '.report.json'), 'utf8'));
    const { renderSheet } = await import('../src/render.js');
    const rows = [{ label: name, glb: rep.glb, stats: rep }];
    if (rep.ref) rows.push({ label: 'reference: ' + path.basename(rep.ref), glb: rep.ref });
    if (flags.lods) rows.push(...lodRows(name, rep.glb, rep));
    console.log(await renderSheet(rows, path.join(OUT, name + '.sheet.png'), { views: flags.views?.split(","), cell: flags.cell ? +flags.cell : undefined }));
  } else if (cmd === 'compare') {
    const { renderSheet } = await import('../src/render.js');
    const out = flags.out || path.join(OUT, 'compare.png');
    console.log(await renderSheet(args.map((g) => ({ label: path.basename(g), glb: path.resolve(g) })), out, { views: flags.views?.split(","), cell: flags.cell ? +flags.cell : undefined }));
  } else if (cmd === 'inspect') {
    const { inspectGLB } = await import('../src/inspect.js');
    const info = await inspectGLB(path.resolve(args[0]));
    if (info.trisDefaultScene === info.tris) delete info.trisDefaultScene;          // shown beside `tris` only when the file holds more than the default scene draws (levels of detail, breakable pieces)
    console.log(JSON.stringify(info, null, 2));
  } else if (cmd === 'profile') {
    const { profileGLB } = await import('../src/inspect.js');
    console.log(await profileGLB(path.resolve(args[0]), +(flags.slices || 40), flags.part || null));
  } else if (cmd === 'snapshot') {
    const { snapshotChecked } = await import('../src/versions.js');   // refuses a source whose build has errors, unless --force
    const res = await snapshotChecked(path.basename(assetFile(args[0])).replace('.kiln.js', ''), { note: flags.note === true ? '' : flags.note || '' }, { force: !!flags.force }), v = res.version;
    if (res.refused) { console.log(`not saved: the current build has errors (fix them, or save anyway with --force):\n${res.errors.map((e) => '  ' + e).join('\n')}`); process.exitCode = 1; }
    else console.log(v ? `saved v${v.label}` : 'no change since the last version');
  } else if (cmd === 'versions') {
    const { listVersions } = await import('../src/versions.js');
    for (const v of listVersions(args[0])) console.log(`${(v.draft ? 'draft ' : 'v') + v.label}  (${v.n})  ${v.time}  ${v.tris ?? '?'} tris  ${v.note || ''}`);
  } else if (cmd === 'restore') {
    const { restore } = await import('../src/versions.js');
    restore(args[0], +args[1]);
    print(await build(assetFile(args[0]), { sheet: false }));
    const { snapshot } = await import('../src/versions.js');
    const v = snapshot(args[0], { note: `Restored v${args[1]}` });
    console.log(v ? `saved v${v.label}` : 'already current');
  } else if (cmd === 'notes') {
    const f = path.join(ROOT, 'notes', args[0] + '.json');
    if (!fs.existsSync(f)) console.log('No notes.');
    else if (flags.clear) { fs.rmSync(f); console.log('Cleared.'); }
    else for (const n of JSON.parse(fs.readFileSync(f, 'utf8'))) console.log(`[${n.time}] ${n.part}: ${n.text}`);
  } else if (cmd === 'contract') {
    const f = assetFile(args[0]), name = path.basename(f).replace('.kiln.js', '');
    if (!fs.existsSync(path.join(OUT, name + '.contract.json'))) await build(f, { sheet: false });
    console.log(fs.readFileSync(path.join(OUT, name + '.contract.json'), 'utf8'));
  } else if (cmd === 'set') {
    const f = assetFile(args[0]), { optionsFile, resolveOptions } = await import('../src/build.js');
    const { defs, values } = await optionDefs(f);
    const want = Object.fromEntries(args.slice(1).map((a) => { const [k, v] = a.split('='); if (!(k in defs)) throw new Error(`"${k}" is not an option of this asset. Options: ${Object.keys(defs).join(', ') || 'none'}`); return [k, defs[k].choices ? v : +v]; }));
    fs.writeFileSync(optionsFile(f), JSON.stringify(resolveOptions(defs, values, want), null, 2));
    print(await build(f, { sheet: !flags['no-sheet'] }));
  } else if (cmd === 'variants') {
    const f = assetFile(args[0]), { defs } = await optionDefs(f), keys = Object.keys(defs);
    if (!keys.length) throw new Error('This asset has no options. Add `export const options = {...}` to its source first (see the cheat sheet).');
    const rand = rng(+(flags.seed || Date.now() % 100000)), n = Math.max(1, Math.min(12, +(flags.n || 6))), seen = new Set(), sets = [];
    for (let tries = 0; sets.length < n && tries < n * 30; tries++) {
      const values = Object.fromEntries(keys.map((k) => { const d = defs[k]; if (d.choices) return [k, d.choices[Math.floor(rand() * d.choices.length)]]; const step = d.step ?? (d.max - d.min) / 20; return [k, +(d.min + Math.round((rand() * (d.max - d.min)) / step) * step).toFixed(4)]; }));
      const key = JSON.stringify(values); if (seen.has(key)) continue; seen.add(key);
      sets.push({ values, label: 'variant ' + (sets.length + 1) });
    }
    const idx = await buildSet(f, sets, 'v');
    for (const v of idx.list) console.log(`variant ${v.n}: ${Object.entries(v.values).map(([k, x]) => `${k}=${x}`).join('  ')}  (${v.tris} tris)`);
    if (idx.sheet) console.log('sheet ' + idx.sheet);
    console.log(`To keep one:  kiln set ${idx.name} key=value ...`);
  } else if (cmd === 'choices') {
    const f = assetFile(args[0]), { defs, values } = await optionDefs(f), d = defs[args[1]];
    if (!d) throw new Error(`"${args[1]}" is not an option of this asset. Options: ${Object.keys(defs).join(', ') || 'none'}`);
    const picks = d.choices || [d.min, +((d.min + d.max) / 2).toFixed(4), d.max];
    const idx = await buildSet(f, picks.map((c) => ({ values: { ...values, [args[1]]: c }, label: `${args[1]}: ${c}` })), 'opt-' + args[1]);
    for (const v of idx.list) console.log(`${v.label}  (${v.tris} tris)`);
    if (idx.sheet) console.log('sheet ' + idx.sheet);
  } else if (cmd === 'placeholder') {
    const name = args[0], f = path.join(ROOT, 'assets', name + '.kiln.js');
    if (!name || !/^[a-z0-9_]+$/.test(name)) throw new Error('Give the placeholder a name in lower case, digits and underscores');
    if (fs.existsSync(f) && !/placeholder: true/.test(fs.readFileSync(f, 'utf8'))) throw new Error(`"${name}" already has a real model; a placeholder would overwrite it`);
    const [w, h, d] = String(flags.size || '1x1x1').split('x').map(Number);
    if (![w, h, d].every((v) => v > 0)) throw new Error('--size=WIDTHxHEIGHTxDEPTH in metres, for example --size=1.9x1.6x4.6');
    const rr = +(Math.min(w, h, d) * 0.12).toFixed(3);
    fs.writeFileSync(f, `// Placeholder for "${name}": a stand-in with the final size and origin. The real model replaces this file and keeps the same name.\nexport const meta = { name: '${name}', budget: 200, origin: 'base', placeholder: true };\nexport default ({ box, part }) => [\n  part('body', box(${w}, ${h}, ${d}, { round: ${rr} }), { swatch: '${flags.swatch || 'slate'}', grad: 'flat' }),\n];\n`);
    print(await build(f, { sheet: false }));
  } else if (cmd === 'break') {
    // Settings live beside the asset in <id>.break.json and override `export const breakable` in its code.
    const f = assetFile(args[0]), { breakFile, BREAK_MATERIALS } = await import('../src/fracture.js'), side = breakFile(f), kinds = BREAK_MATERIALS.filter((m) => m !== 'fixed');
    let cur = {}; try { cur = JSON.parse(fs.readFileSync(side, 'utf8')); } catch { /* none yet */ }
    if (args[1] && !['on', 'off'].includes(args[1])) throw new Error('kiln break <asset> [on|off] [--material=' + kinds.join('|') + '] [--pieces=N] [--seed=N] [--toughness=N] [--inside=<swatch>]');
    const next = { ...cur, on: args[1] !== 'off' };
    if (flags.material !== undefined) { if (!kinds.includes(flags.material)) throw new Error(`--material is one of: ${kinds.join(', ')}`); next.material = flags.material; }
    for (const k of ['pieces', 'seed', 'toughness']) if (flags[k] !== undefined) { if (!(+flags[k] > 0)) throw new Error(`--${k} needs a number above 0`); next[k] = +flags[k]; }
    if (flags.inside !== undefined) next.inside = String(flags.inside);
    fs.writeFileSync(side, JSON.stringify(next, null, 2));
    print(await build(f, { sheet: !!flags.sheet }));
  } else if (cmd === 'export') {
    const f = assetFile(args[0]), name = path.basename(f).replace('.kiln.js', ''), to = path.resolve(args[1] || '.');
    if (!fs.existsSync(path.join(OUT, name + '.glb'))) await build(f, { sheet: false });
    fs.mkdirSync(to, { recursive: true });
    for (const f of fs.readdirSync(OUT)) if (f.startsWith(name + '.state-') && f.endsWith('.glb')) fs.copyFileSync(path.join(OUT, f), path.join(to, f));
    for (const [src, dst] of [[path.join(OUT, name + '.glb'), name + '.glb'], [path.join(OUT, name + '.contract.json'), name + '.contract.json'], [f, name + '.kiln.js'], [path.join(ROOT, 'runtime', 'kiln-runtime.js'), 'kiln-runtime.js']]) fs.copyFileSync(src, path.join(to, dst));
    const contract = JSON.parse(fs.readFileSync(path.join(OUT, name + '.contract.json'), 'utf8'));
    const breaks = !!contract.breakable;
    if (contract.relations) {
      for (const file of ['kiln-relations.js', 'kiln-panels.js', 'kiln-weather.js', 'kiln-events.js', 'kiln-space.js', 'kiln-motion.js', 'kiln-finish.js']) {
        fs.copyFileSync(path.join(ROOT, 'runtime', file), path.join(to, file));
      }
    }
    if (contract.effects?.length) fs.copyFileSync(path.join(ROOT,'src','fx','runtime.js'),path.join(to,'kiln-fx.js'));
    if (breaks) fs.copyFileSync(path.join(ROOT, 'runtime', 'kiln-break.js'), path.join(to, 'kiln-break.js'));
    console.log(`Copied ${name}.glb, ${name}.contract.json, ${name}.kiln.js${breaks ? ', kiln-runtime.js and kiln-break.js' : ' and kiln-runtime.js'} to ${to}`);
  } else if (cmd === 'ask') {
    // The builder asks for help with ONE thing; a reviewer model looks at the current build and answers with concrete instructions.
    const f = assetFile(args[0]), name = path.basename(f).replace('.kiln.js', ''), question = args.slice(1).join(' ').trim();
    if (!question) throw new Error('Ask one specific question: kiln ask <asset> "<part>: <what you cannot work out>"');
    const job = process.env.KILN_JOB, countFile = job && path.join(OUT, `.job-${job}.asks`), asked = countFile && fs.existsSync(countFile) ? fs.readFileSync(countFile, 'utf8').trim().split('\n').filter(Boolean).length : 0;
    if (job && asked >= 2) { console.log('You have used both of your questions for this job. Decide for yourself and carry on.'); process.exit(0); }
    let cfg = {}; try { cfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'kiln.config.json'), 'utf8')); } catch { /* defaults */ }
    const model = /^claude/.test(cfg.criticModel || '') ? cfg.criticModel : 'claude-opus-5-5';
    // pictures: the last sheet, plus a close-up of the part the question names
    const pics = [], sheet = path.join(OUT, name + '.sheet.png'); if (fs.existsSync(sheet)) pics.push(sheet);
    let partNames = []; try { partNames = JSON.parse(fs.readFileSync(path.join(OUT, name + '.report.json'), 'utf8')).partList.map((p) => p.name); } catch { /* not built yet */ }
    const named = partNames.filter((n) => new RegExp(`\\b${n.replace(/_/g, '[_ ]')}\\b`, 'i').test(question)).slice(0, 2);
    if (named.length && fs.existsSync(path.join(OUT, name + '.glb'))) { const { renderSheet } = await import('../src/render.js'); const close = path.join(OUT, name + '.ask.png'); await renderSheet([{ label: name, glb: path.join(OUT, name + '.glb') }], close, { views: [...named.map((n) => '3/4#' + n), ...named.map((n) => 'front#' + n)], cell: 340 }); pics.push(close); }
    const read = (x) => { try { return fs.readFileSync(path.join(ROOT, x), 'utf8'); } catch { return ''; } };
    const system = `Kiln is a code-first 3D asset workshop. Its modelling reference follows.\n\n${read('CHEATSHEET.md')}\n\n--- Your role ---\nYou are a senior modeller helping a colleague who is stuck on ONE thing. Look at what they have built, then tell them exactly how to do that one thing in Kiln: which shapes, sizes in metres, positions, and the key lines of code. Only use functions and options from the reference. Answer only what was asked, in 130 words or fewer, plain text.`;
    const prompt = `Asset "${name}". Your colleague asks:\n"${question}"\n\n${pics.length ? `Look at the current build first (Read each): ${pics.map((x) => path.relative(ROOT, x)).join(', ')}\n\n` : ''}Their current source:\n\`\`\`js\n${fs.readFileSync(f, 'utf8').slice(0, 14000)}\n\`\`\``;
    const { spawnSync } = await import('node:child_process');
    const r = spawnSync('claude', ['-p', prompt, '--system-prompt', system, '--tools', 'Read', '--allowedTools', 'Read', '--output-format', 'json', '--permission-mode', 'acceptEdits', '--strict-mcp-config', '--no-session-persistence', '--model', model, '--effort', 'medium'], { cwd: ROOT, encoding: 'utf8', timeout: 240000, env: { ...process.env, FORCE_PROMPT_CACHING_5M: '1', KILN_JOB: '' }, maxBuffer: 1e8 });
    let out = null; try { out = JSON.parse(r.stdout); } catch { /* not JSON */ }
    if (!out?.result) { console.log('The reviewer could not answer just now. Decide for yourself and carry on.'); process.exit(0); }
    if (countFile) fs.appendFileSync(countFile, JSON.stringify({ question: question.slice(0, 300), answer: out.result.slice(0, 1200), costUsd: out.total_cost_usd || 0, usage: out.usage || {} }) + '\n');
    console.log('Reviewer:\n' + out.result.trim());
  } else if (['surface', 'surface-look', 'surface-export', 'decals'].includes(cmd)) {
    // Tiling texture sets and decal sheets: see SURFACES.md and surface/.
    await (await import('../surface/cli.js')).main(cmd, args, flags);
  } else if (cmd === 'evidence') {
    await (await import('../src/evidence.js')).cli(args, flags);
  } else if (cmd === 'lessons') {
    await (await import('../src/lessons.js')).cli(args, flags);
  } else if (cmd === 'defects') {
    await (await import('../src/defects.js')).cli(args, flags);
  } else if (cmd === 'exemplars') {
    await (await import('../src/exemplars.js')).main(args, flags);
  } else if (cmd === 'engine-check') {
    await (await import('../src/enginecheck.js')).main(args, flags);
  } else if (cmd === 'kit') {
    await (await import('../src/kit.js')).main(args, flags);
  } else if (cmd === 'scene') {
    await (await import('../src/scene.js')).main(args, flags);
  } else if (cmd === 'bench') {
    await (await import('../bench/cli.js')).main(args, flags);
  } else if (cmd === 'palette') {
    const { renderPalette } = await import('../src/render.js');
    console.log(await renderPalette(path.join(OUT, 'palette.png')));
  } else {
    console.log(fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(2, 24).map((l) => l.replace(/^ \* ?/, '')).join('\n'));
  }
} catch (e) {
  console.error('kiln: ' + (e.code === 'KILN_NO_BROWSER' ? e.message : e.stack || e.message));   // the browser message is the whole story; a stack would bury the fix
  process.exitCode = 1;
} finally {
  // Only close a browser if this run rendered something; importing playwright alone costs ~0.5 s.
  // A launched browser is killed with the process instead of a ~1 s orderly close.
  if (globalThis.__kilnRender) await Promise.race([globalThis.__kilnRender.closeBrowser(), new Promise((r) => setTimeout(r, 300))]);
  if (globalThis.__kilnSurfaceRender) await Promise.race([globalThis.__kilnSurfaceRender.closeSurfaceBrowser(), new Promise((r) => setTimeout(r, 300))]);
  process.exit(process.exitCode ?? 0);
}
