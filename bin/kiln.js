#!/usr/bin/env node
/**
 * kiln build <asset|all> [--no-sheet]   build GLB + report (+ contact sheet, with reference row if meta.ref)
 * kiln look <asset> [--views a,b,c]    contact sheet of the last build
 *   (build/look --lods: add one row per level of detail, meta.lods, under the full model)
 * kiln compare <a.glb> <b.glb> ...     side-by-side sheet of any GLBs
 * kiln inspect <file.glb>              size / triangles / parts of any GLB
 * kiln profile <file.glb> [--slices=40] [--part=name]  width of a model at each height
 * kiln snapshot <asset> [--note="why"]  save the current source + model as a new version
 * kiln versions <asset>                list saved versions
 * kiln restore <asset> <n>             make version n current again (saved as a new version)
 * kiln notes <asset> [--clear]         notes you left in the viewer
 * kiln palette                         write out/palette.png with swatch names
 * kiln contract <asset>                 print the asset's contract (size, parts, joints, anchors, options, usage)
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
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'out');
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

async function build(file, { sheet = true } = {}) {
  const { buildAsset } = await import('../src/build.js');
  const { exportGLB, exportTimeline } = await import('../src/export.js');
  const { check } = await import('../src/check.js');
  const { makeContract } = await import('../src/contract.js');
  const t0 = Date.now();
  const built = await buildAsset(file);
  const name = built.meta.name, glb = path.join(OUT, name + '.glb');
  await exportGLB(built, glb);
  await exportTimeline(built, path.join(OUT, name));
  const report = { ...check(built), glb, ref: built.meta.ref || null, refImages: built.meta.refImages || [], ms: Date.now() - t0 };
  report.lods = (built.lods || []).map((L) => ({ level: L.level, share: L.share, tris: L.tris, scene: 'kiln_lod' + L.level, dropped: L.dropped }));
  report.options = built.options.values;
  // A state that changes the shape (through options) is its own model file beside the main one.
  for (const f of fs.readdirSync(OUT)) if (f.startsWith(name + '.state-') && f.endsWith('.glb')) fs.rmSync(path.join(OUT, f));
  for (const [sn, s] of Object.entries(built.states || {})) if (s.options) { const b2 = await buildAsset(file, { timeline: false, options: { ...built.options.values, ...s.options } }); await exportGLB(b2, path.join(OUT, `${name}.state-${sn}.glb`)); }
  fs.writeFileSync(path.join(OUT, name + '.contract.json'), JSON.stringify(makeContract(built, report), null, 2));
  fs.writeFileSync(path.join(OUT, name + '.report.json'), JSON.stringify(report, null, 2));
  if (sheet) {
    fs.rmSync(path.join(OUT, name + '.sheet.png'), { force: true });   // a failed render must never leave the last picture looking current
    const { renderSheet } = await import('../src/render.js');
    const rows = [{ label: name, glb, stats: report }];
    if (built.meta.ref && fs.existsSync(built.meta.ref)) rows.push({ label: 'reference: ' + path.basename(built.meta.ref), glb: built.meta.ref });
    if (flags.lods) rows.push(...lodRows(name, glb, report));
    report.sheet = await renderSheet(rows, path.join(OUT, name + '.sheet.png'), { views: flags.views?.split(","), cell: flags.cell ? +flags.cell : undefined });
    if (built.meta.ref && fs.existsSync(built.meta.ref)) {
      const { matchScore } = await import('../src/render.js');
      report.match = await matchScore(glb, built.meta.ref);
    }
    fs.writeFileSync(path.join(OUT, name + '.report.json'), JSON.stringify(report, null, 2));
  }
  return report;
}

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
  if (r.match) console.log(`  match ${r.match.score}/100 vs reference  (silhouette overlap: ${Object.entries(r.match.views).map(([k, v]) => k + ' ' + v + '%').join(', ')}; triangles ${r.match.triRatio}x)`);
  for (const e of r.errors) console.log('  ERROR ' + e);
  for (const w of r.warnings) console.log('  warn  ' + w);
  console.log(`  glb   ${r.glb}`);
  if (r.sheet) console.log(`  sheet ${r.sheet}`);
}

try {
  // Inside a modelling job the number of build/look commands is capped, so an agent cannot polish forever.
  if (process.env.KILN_JOB && (cmd === 'build' || cmd === 'look')) {
    const f = path.join(OUT, `.job-${process.env.KILN_JOB}.count`), limit = +process.env.KILN_BUILD_LIMIT || 8;
    const n = (fs.existsSync(f) ? +fs.readFileSync(f, 'utf8') : 0) + 1; fs.mkdirSync(OUT, { recursive: true }); fs.writeFileSync(f, String(n));
    if (n > limit) { console.log(`Build limit reached (${limit}). Do not build or look again. Write your final summary now.`); process.exit(2); }
    if (n === limit) console.log(`Note: this is your last build or look (${limit} of ${limit}).`);
    else console.log(`(build or look ${n} of ${limit})`);
  }
  if (cmd === 'build') {
    const files = args[0] === 'all' || !args.length ? allAssets() : args.map(assetFile);
    let failed = false;
    for (const f of files) { const r = await build(f, { sheet: !flags['no-sheet'] }); print(r); failed ||= r.errors.length > 0; }
    process.exitCode = failed ? 1 : 0;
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
    console.log(JSON.stringify(await inspectGLB(path.resolve(args[0])), null, 2));
  } else if (cmd === 'profile') {
    const { profileGLB } = await import('../src/inspect.js');
    console.log(await profileGLB(path.resolve(args[0]), +(flags.slices || 40), flags.part || null));
  } else if (cmd === 'snapshot') {
    const { snapshot } = await import('../src/versions.js');
    const v = snapshot(path.basename(assetFile(args[0])).replace('.kiln.js', ''), { note: flags.note === true ? '' : flags.note || '' });
    console.log(v ? `saved v${v.label}` : 'no change since the last version');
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
    let breaks = false; try { breaks = !!JSON.parse(fs.readFileSync(path.join(OUT, name + '.contract.json'), 'utf8')).breakable; } catch { /* no contract */ }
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
  } else if (cmd === 'palette') {
    const { renderPalette } = await import('../src/render.js');
    console.log(await renderPalette(path.join(OUT, 'palette.png')));
  } else {
    console.log(fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(2, 24).map((l) => l.replace(/^ \* ?/, '')).join('\n'));
  }
} catch (e) {
  console.error('kiln: ' + (e.stack || e.message));
  process.exitCode = 1;
} finally {
  // Only close a browser if this run rendered something; importing playwright alone costs ~0.5 s.
  // A launched browser is killed with the process instead of a ~1 s orderly close.
  if (globalThis.__kilnRender) await Promise.race([globalThis.__kilnRender.closeBrowser(), new Promise((r) => setTimeout(r, 300))]);
  if (globalThis.__kilnSurfaceRender) await Promise.race([globalThis.__kilnSurfaceRender.closeSurfaceBrowser(), new Promise((r) => setTimeout(r, 300))]);
  process.exit(process.exitCode ?? 0);
}
