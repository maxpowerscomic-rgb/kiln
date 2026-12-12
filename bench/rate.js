/**
 * `kiln bench rate A B`: the human rating. For each case in both result sets with a contact sheet recorded, the two sheets are
 * laid side by side in one PNG with no names on it, left and right chosen by a seed, and the answer (l, r, s, q) is appended to
 * bench/ratings.jsonl with the un-blinding (which result file was on the left). The prompt function is injectable for tests.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PNG } from 'pngjs';
import { ROOT } from './cases.js';
import { readResults } from './results.js';

export const RATINGS = path.join(ROOT, 'bench', 'ratings.jsonl');
/** Ratings already stored; a missing file is no ratings. */
export const readRatings = (file = RATINGS) => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
/** A small seeded generator (mulberry32). */
export const seeded = (seed) => { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };

/** The label column of a Kiln contact sheet (src/render/sheet.html: LW = 170 px) holds the asset's name and its stats; it is painted over so a rating is blind. */
export const LABEL_WIDTH = 170, SHEET_BACKGROUND = [29, 32, 36];
function coverLabels(png, width) {
  const w = Math.min(width, png.width);
  for (let y = 0; y < png.height; y++) for (let x = 0; x < w; x++) { const o = (y * png.width + x) * 4; png.data[o] = SHEET_BACKGROUND[0]; png.data[o + 1] = SHEET_BACKGROUND[1]; png.data[o + 2] = SHEET_BACKGROUND[2]; png.data[o + 3] = 255; }
  return png;
}
/** Two PNG buffers side by side, scaled (nearest neighbour) to the same height, with a gap. The label column of each is painted over. Returns a PNG buffer. */
export function sideBySide(left, right, gap = 12, { labelWidth = LABEL_WIDTH } = {}) {
  const L = coverLabels(PNG.sync.read(left), labelWidth), R = coverLabels(PNG.sync.read(right), labelWidth), h = Math.max(L.height, R.height);
  const wide = (p) => Math.max(1, Math.round((p.width * h) / p.height));
  const lw = wide(L), rw = wide(R), out = new PNG({ width: lw + gap + rw, height: h });
  out.data.fill(255);
  const blit = (p, w, x0) => { for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const sx = Math.min(p.width - 1, Math.floor((x * p.width) / w)), sy = Math.min(p.height - 1, Math.floor((y * p.height) / h)), s = (sy * p.width + sx) * 4, d = (y * out.width + x0 + x) * 4; for (let k = 0; k < 4; k++) out.data[d + k] = p.data[s + k]; } };
  blit(L, lw, 0); blit(R, rw, lw + gap);
  return PNG.sync.write(out);
}

const sheetPath = (r, base) => (r.sheet ? (path.isAbsolute(r.sheet) ? r.sheet : path.resolve(base, r.sheet)) : null);

/**
 * Rate every case present in both sets with a sheet in each. ask(imagePath, caseId, n, total) -> 'l' | 'r' | 's' | 'q'.
 * Returns the ratings written. The image is a temp file with a neutral name.
 */
export async function rate(a, b, { ask, out = RATINGS, seed = Date.now() % 1e9, base = ROOT, only = null, labelWidth = LABEL_WIDTH } = {}) {
  const rated = new Set(readRatings(out).map((r) => [r.case, ...[r.leftSheet, r.rightSheet].sort()].join('|')));
  const A = new Map(readResults(a).filter((r) => r.case).map((r) => [r.case, r])), B = new Map(readResults(b).filter((r) => r.case).map((r) => [r.case, r]));
  const pairs = [...A.keys()].filter((c) => B.has(c) && (!only || only.includes(c))).map((c) => ({ c, sa: sheetPath(A.get(c), base), sb: sheetPath(B.get(c), base) })).filter((p) => p.sa && p.sb && fs.existsSync(p.sa) && fs.existsSync(p.sb)).filter((p) => !rated.has([p.c, ...[path.relative(base, p.sa), path.relative(base, p.sb)].sort()].join('|')));
  const rnd = seeded(seed), tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kiln-rate-')), done = [];
  try {
    for (const [i, p] of pairs.entries()) {
      const aLeft = rnd() < 0.5, left = aLeft ? p.sa : p.sb, right = aLeft ? p.sb : p.sa, img = path.join(tmp, `pair-${i + 1}.png`);
      fs.writeFileSync(img, sideBySide(fs.readFileSync(left), fs.readFileSync(right), 12, { labelWidth }));
      let ans;
      do { ans = String(await ask(img, p.c, i + 1, pairs.length)).trim().toLowerCase()[0]; } while (!['l', 'r', 's', 'q'].includes(ans));
      if (ans === 'q') break;
      const pick = ans === 'l' ? 'left' : ans === 'r' ? 'right' : 'same', winner = pick === 'same' ? 'same' : (pick === 'left') === aLeft ? 'A' : 'B';
      const rec = { time: new Date().toISOString(), case: p.c, left: aLeft ? 'A' : 'B', right: aLeft ? 'B' : 'A', leftSheet: path.relative(base, left), rightSheet: path.relative(base, right), pick, winner, seed };
      fs.mkdirSync(path.dirname(out), { recursive: true }); fs.appendFileSync(out, JSON.stringify(rec) + '\n'); done.push(rec);
    }
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  return { ratings: done, pairs: pairs.length };
}
