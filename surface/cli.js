/**
 * The surface commands, called from bin/kiln.js:
 *   kiln surface <id|all> [--sizes=1024,512] [--variants=3] [--no-sheet] [--ref=<image>]
 *   kiln surface-look <id>                re-render the contact sheet from the last bake
 *   kiln surface-export <id|all> <folder> [--size=512] [--variants=n]   copy a phone-size set, contracts and kiln-surface.js into a game
 *   kiln decals <id> [--sizes=1024,512] [--no-sheet]
 * Recipes live in surfaces/ (<id>.surface.kiln.js, <id>.decals.kiln.js); results in out/surfaces/<id>/.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const SURF = path.join(ROOT, 'surfaces');
export const OUTS = path.join(ROOT, 'out', 'surfaces');
const kb = (n) => `${(n / 1024).toFixed(0)} KB`;

export function recipeFile(n, kind = 'surface') {
  const cands = [n, path.join(SURF, n), path.join(SURF, `${n}.${kind}.kiln.js`)];
  const f = cands.find((c) => fs.existsSync(c) && fs.statSync(c).isFile());
  if (!f) throw new Error(`No ${kind} "${n}" (looked in surfaces/ for ${n}.${kind}.kiln.js)`);
  return f;
}
const allOf = (kind) => fs.readdirSync(SURF).filter((f) => f.endsWith(`.${kind}.kiln.js`) && !f.startsWith('_')).map((f) => path.join(SURF, f));
const fileName = (id, v, map, size, ext) => `${id}-v${v}-${map}-${size}.${ext}`;

/** Bakes a surface recipe: every variant, every size, every map, the contract, the review and the sheet. */
export async function buildSurface(file, flags = {}) {
  const { loadRecipe, bakeVariant, resize, toBytes, means, writePNG, writeWebP, CHANNELS, QUALITY } = await import('./bake.js');
  const { reviewSurface, reviewLines } = await import('./review.js');
  const t0 = Date.now(), recipe = await loadRecipe(file), meta = recipe.meta;
  if (flags.sizes) meta.sizes = String(flags.sizes).split(',').map(Number).sort((a, b) => b - a);
  if (flags.variants) meta.variants = Math.max(1, Math.min(8, +flags.variants));
  const id = meta.name, dir = path.join(OUTS, id), N = meta.sizes[0];
  fs.mkdirSync(dir, { recursive: true });
  for (const f of fs.readdirSync(dir)) if (/-v\d+-/.test(f)) fs.rmSync(path.join(dir, f));     // a smaller bake must not leave old variants looking current
  const variants = [], warnings = [], bytes = Object.fromEntries(meta.sizes.map((s) => [s, 0]));
  let review = null, first = null;
  for (let v = 1; v <= meta.variants; v++) {
    const tb = Date.now(), maps = bakeVariant(recipe, v - 1, N), ms = Date.now() - tb;
    if (v === 1) first = maps;
    const files = {};
    for (const size of meta.sizes) {
      const m = size === N ? maps : resize(maps, size), b = toBytes(m);
      for (const map of Object.keys(CHANNELS)) {
        const ch = CHANNELS[map];
        if (size === N) await writePNG(path.join(dir, fileName(id, v, map, size, 'png')), b[map], size, ch);
        const w = await writeWebP(path.join(dir, fileName(id, v, map, size, 'webp')), b[map], size, ch, QUALITY[map]);
        if (!w) warnings.push('WebP could not be written (no sharp and no cwebp): PNG only');
        if (w) { const sz = fs.statSync(w).size; if (['color', 'normal', 'orh'].includes(map)) bytes[size] += sz; files[`${map}-${size}`] = sz; }
      }
    }
    variants.push({ n: v, seed: meta.seed * 1000 + v - 1, mean: means(maps), height: maps.heightRange.map((x) => +x.toFixed(4)), coverage: maps.coverage, bakeMs: ms, bytes: files });
  }
  if (!flags['no-review']) {
    const ref = flags.ref ? { image: path.resolve(String(flags.ref)), region: null } : meta.ref ? { image: path.resolve(path.dirname(recipe.abs), meta.ref.image || meta.ref), region: meta.ref.region || null } : null;
    review = await reviewSurface(first, { ref, tile: meta.tile });
    fs.writeFileSync(path.join(dir, id + '.review.json'), JSON.stringify(review, null, 2));
  }
  const contract = surfaceContract(recipe, variants, review);
  fs.writeFileSync(path.join(dir, id + '.contract.json'), JSON.stringify(contract, null, 2));
  const report = { name: id, type: 'surface', ms: Date.now() - t0, sizes: meta.sizes, variants: variants.length, bytesPerVariant: Object.fromEntries(Object.entries(bytes).map(([s, b]) => [s, Math.round(b / variants.length)])), note: 'bytes are colour + normal + orh WebP, the three maps a game loads', warnings: [...new Set(warnings)], review: review ? { score: review.score, lines: reviewLines(review) } : null };
  fs.writeFileSync(path.join(dir, id + '.report.json'), JSON.stringify(report, null, 2));
  if (!flags['no-sheet']) report.sheet = await surfaceSheet(id);
  return report;
}

export function surfaceContract(recipe, variants, review) {
  const m = recipe.meta, id = m.name, pat = (map) => `${id}-v{variant}-${map}-{size}.webp`;
  return {
    kiln: 1, type: 'surface', name: id, about: m.about || '', source: `surfaces/${path.basename(recipe.abs)}`,
    tile: { metres: m.tile, note: 'one copy of the texture covers this many metres on a side' },
    sizes: m.sizes, seed: m.seed, palette: recipe.palette,
    maps: {
      color: { colorSpace: 'srgb', note: 'base colour, light and shade painted in (coloured cavities, lit crests)' },
      normal: { colorSpace: 'linear', convention: 'OpenGL (+Y green), tangent space, v up the image: Three.js normalMap as is', bump: m.bump },
      roughness: { colorSpace: 'linear' },
      height: { colorSpace: 'linear', note: '0..1 between the variant\'s height range in metres (variants[].height)' },
      ao: { colorSpace: 'linear', note: 'ambient occlusion from the height' },
      orh: { colorSpace: 'linear', r: 'ao', g: 'roughness', b: 'height', note: 'one image for games: aoMap reads R, roughnessMap reads G. Not a metalness map.' },
    },
    files: Object.fromEntries(['color', 'normal', 'roughness', 'height', 'ao', 'orh'].map((k) => [k, pat(k)])),
    masters: `${id}-v{variant}-{map}-${m.sizes[0]}.png`,
    variants: variants.map((v) => ({ n: v.n, seed: v.seed, mean: v.mean, height: v.height })),
    mean: variants[0].mean,
    tiling: { seamless: true, rotate: m.rotate !== false, fade: m.fade || [Math.round(m.tile * 8), Math.round(m.tile * 28)], runtime: 'kiln-surface.js', note: 'rotate is off for surfaces with a direction (ripples, strata, tyre wear)' },
    review: review ? { score: review.score, ...Object.fromEntries(Object.entries(review.checks).map(([k, c]) => [k, c.value])) } : null,
    usage: {
      threejs: [
        `import { loadKilnSurface, applyKilnSurface } from './kiln-surface.js';`,
        `const ${camel(id)} = await loadKilnSurface('./${id}.contract.json');   // smallest exported size, variant 1`,
        `const ground = new THREE.MeshStandardMaterial();`,
        `applyKilnSurface(ground, ${camel(id)}, { mapping: 'world', fade: [${(m.fade || [m.tile * 8, m.tile * 28]).map(Math.round).join(', ')}] });   // world X/Z, ${m.tile} m per tile, stochastic, fades to the mean far away`,
        `// keep your own colours and borrow the detail:  applyKilnSurface(mat, ${camel(id)}, { mode: 'detail' })`,
        `// plain Three.js: map = color (sRGB), normalMap = normal, roughnessMap = aoMap = orh, texture.repeat = metres / ${m.tile}`,
      ].join('\n'),
    },
  };
}
const camel = (n) => n.replace(/[^a-zA-Z0-9]+(.)?/g, (_, c) => (c ? c.toUpperCase() : '')).replace(/^(\d)/, '_$1');

/** Renders out/surfaces/<id>/<id>.sheet.png from the files of the last bake. */
export async function surfaceSheet(id) {
  const dir = path.join(OUTS, id), contract = JSON.parse(fs.readFileSync(path.join(dir, id + '.contract.json'), 'utf8'));
  const { renderSurfaceSheet, fileUrl } = await import('./render.js');
  const N = contract.sizes[0], f = (v, map) => fileUrl(path.join(dir, fileName(id, v, map, N, 'png')));
  let review = null; try { review = JSON.parse(fs.readFileSync(path.join(dir, id + '.review.json'), 'utf8')); } catch { /* not reviewed */ }
  const { reviewLines } = await import('./review.js');
  const report = (() => { try { return JSON.parse(fs.readFileSync(path.join(dir, id + '.report.json'), 'utf8')); } catch { return {}; } })();
  const payload = {
    title: id, subtitle: `${contract.about}  ·  ${contract.tile.metres} m tile  ·  sizes ${contract.sizes.join(', ')}  ·  ${contract.variants.length} variants  ·  game set (colour+normal+orh WebP) ${Object.entries(report.bytesPerVariant || {}).map(([s, b]) => `${s}: ${kb(b)}`).join(', ')} per variant`,
    contract, palette: contract.palette, score: review?.score ?? null,
    maps: Object.fromEntries(['color', 'normal', 'roughness', 'height', 'ao', 'orh'].map((m) => [m, f(1, m)])),
    variants: contract.variants.map((v) => f(v.n, 'color')),
    lines: review ? reviewLines(review) : [],
  };
  return renderSurfaceSheet(payload, path.join(dir, id + '.sheet.png'));
}

/** Copies a surface (or decal sheet) into a game folder: chosen size, colour + normal + orh, the contract and the runtime. */
export function exportSurface(id, to, flags = {}) {
  const dir = path.join(OUTS, id), contract = JSON.parse(fs.readFileSync(path.join(dir, id + '.contract.json'), 'utf8'));
  fs.mkdirSync(to, { recursive: true });
  const copied = [];
  const cp = (name) => { fs.copyFileSync(path.join(dir, name), path.join(to, name)); copied.push(name); };
  if (contract.type === 'decals') {
    const size = +(flags.size || Math.min(...contract.sizes));
    for (const map of ['color', 'normal', 'orh']) cp(contract.files[map].replace('{size}', size));
    contract.exported = { sizes: [size], files: contract.files };
  } else {
    const size = +(flags.size || Math.min(...contract.sizes)), nv = Math.min(contract.variants.length, +(flags.variants || contract.variants.length));
    if (!contract.sizes.includes(size)) throw new Error(`${id} has no size ${size} (baked: ${contract.sizes.join(', ')})`);
    for (let v = 1; v <= nv; v++) for (const map of ['color', 'normal', 'orh']) cp(fileName(id, v, map, size, 'webp'));
    contract.variants = contract.variants.slice(0, nv);
    contract.exported = { sizes: [size], maps: ['color', 'normal', 'orh'], files: { color: `${id}-v{variant}-color-{size}.webp`, normal: `${id}-v{variant}-normal-{size}.webp`, orh: `${id}-v{variant}-orh-{size}.webp` } };
  }
  fs.writeFileSync(path.join(to, id + '.contract.json'), JSON.stringify(contract, null, 2)); copied.push(id + '.contract.json');
  fs.copyFileSync(path.join(ROOT, 'runtime', 'kiln-surface.js'), path.join(to, 'kiln-surface.js'));
  const bytes = copied.reduce((a, n) => a + fs.statSync(path.join(to, n)).size, 0);
  return { copied, bytes };
}

export async function main(cmd, args, flags) {
  if (cmd === 'surface') {
    const files = !args.length || args[0] === 'all' ? allOf('surface') : args.map((a) => recipeFile(a, 'surface'));
    for (const f of files) {
      const r = await buildSurface(f, flags);
      console.log(`ok  ${r.name}: ${r.variants} variants at ${r.sizes.join(', ')} px in ${(r.ms / 1000).toFixed(1)} s; game set per variant ${Object.entries(r.bytesPerVariant).map(([s, b]) => `${s}px ${kb(b)}`).join(', ')}`);
      if (r.review) { console.log(`  review ${r.review.score}/100`); for (const l of r.review.lines) console.log('    ' + l); }
      for (const w of r.warnings) console.log('  warn  ' + w);
      console.log(`  out   ${path.join(OUTS, r.name)}`);
      if (r.sheet) console.log(`  sheet ${r.sheet}`);
    }
  } else if (cmd === 'surface-look') {
    const id = path.basename(recipeFile(args[0], 'surface')).replace('.surface.kiln.js', '');
    console.log(await surfaceSheet(id));
  } else if (cmd === 'surface-export') {
    const to = path.resolve(args[1] || '.'), ids = args[0] === 'all' ? fs.readdirSync(OUTS).filter((d) => fs.existsSync(path.join(OUTS, d, d + '.contract.json'))) : [args[0]];
    let total = 0;
    for (const id of ids) { const r = exportSurface(id, to, flags); total += r.bytes; console.log(`${id}: ${r.copied.length} files, ${kb(r.bytes)}`); }
    console.log(`Copied to ${to} (${kb(total)} with contracts) and kiln-surface.js`);
  } else if (cmd === 'decals') {
    const { buildDecals } = await import('./decals.js');
    const files = !args.length || args[0] === 'all' ? allOf('decals') : args.map((a) => recipeFile(a, 'decals'));
    for (const f of files) {
      const r = await buildDecals(f, flags);
      console.log(`ok  ${r.name}: ${r.rects} decals in a ${r.sizes.join(', ')} px atlas in ${(r.ms / 1000).toFixed(1)} s; ${Object.entries(r.bytes).map(([s, b]) => `${s}px ${kb(b)}`).join(', ')}`);
      for (const w of r.warnings) console.log('  warn  ' + w);
      console.log(`  out   ${path.join(OUTS, r.name)}`);
      if (r.sheet) console.log(`  sheet ${r.sheet}`);
    }
  }
}
