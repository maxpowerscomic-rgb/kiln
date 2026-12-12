/**
 * `kiln bench compare A B`: two sets of result rows, compared like with like.
 *  - one tier per side (a side that mixes tiers is refused unless --tier=<name> picks one);
 *  - rows are paired by case id, and every number is computed over the cases present on BOTH sides; the cases left out on
 *    each side are counted and printed; rows with no case (normal use that matched nothing) are counted on their own line
 *    and never averaged in;
 *  - a null is "no score" / "not measured", never zero; a class with no paired cases shows "-" everywhere.
 */
import fs from 'node:fs';
import { readResults } from './results.js';

const mean = (a) => (a.length ? +(a.reduce((s, v) => s + v, 0) / a.length).toFixed(2) : null);
const num = (r, k) => (Number.isFinite(r[k]) ? r[k] : null);
const nonNull = (rows, k) => rows.map((r) => num(r, k)).filter((v) => v !== null);
const sumOrNull = (v) => (v.length ? +v.reduce((s, x) => s + x, 0).toFixed(4) : null);

/** The measures of one group of rows. An empty group has null everywhere (not 0). */
export function measures(rows) {
  const valid = rows.filter((r) => r.buildValid !== null && r.buildValid !== undefined), defects = {};
  const checked = rows.filter((r) => r.buildValid !== null && r.buildValid !== undefined && Array.isArray(r.missing));      // required items are only known for rows that were built and checked
  for (const r of rows) for (const [k, n] of Object.entries(r.defects || {})) defects[k] = (defects[k] || 0) + n;
  const first = nonNull(rows, 'firstDraftScore'), fin = nonNull(rows, 'finalScore');
  return {
    cases: rows.length,
    buildValid: valid.length ? +(valid.filter((r) => r.buildValid).length / valid.length).toFixed(3) : null, buildChecked: valid.length,
    firstDraft: mean(first), firstScored: first.length, final: mean(fin), finalScored: fin.length,
    defectTotal: rows.length && valid.length ? Object.values(defects).reduce((s, n) => s + n, 0) : null, topDefects: Object.entries(defects).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([c, n]) => `${c}:${n}`),
    missing: checked.length ? checked.reduce((s, r) => s + r.missing.filter((m) => !/^build:|^seam:/.test(m)).length, 0) : null,
    seconds: mean(nonNull(rows, 'seconds')), tokens: sumOrNull(nonNull(rows, 'tokens')), costUsd: sumOrNull(nonNull(rows, 'costUsd')),
  };
}
const NUMERIC = ['buildValid', 'firstDraft', 'final', 'defectTotal', 'missing', 'seconds', 'tokens', 'costUsd'];
const delta = (a, b) => NUMERIC.reduce((o, k) => ({ ...o, [k]: a[k] === null || b[k] === null || a[k] === undefined || b[k] === undefined ? null : +(b[k] - a[k]).toFixed(3) }), {});
const describe = (rows) => ({ rows: rows.length, commits: [...new Set(rows.map((r) => r.kilnCommit).filter(Boolean))], lessonSets: [...new Set(rows.map((r) => r.lessonSet).filter(Boolean))], tiers: [...new Set(rows.map((r) => r.tier))], models: [...new Set(rows.flatMap((r) => [r.builderModel, r.criticModel]).filter(Boolean))] });

/** The owner's picks (bench/ratings.jsonl) as a tally per side, found by matching each rating's sheets to the rows' `sheet` paths. */
export function tallyRatings(A, B, ratings) {
  const sheets = (rows) => new Set(rows.filter((r) => r.sheet).map((r) => r.case + '|' + r.sheet));
  const sa = sheets(A), sb = sheets(B), t = { A: 0, B: 0, same: 0 };
  for (const r of ratings) {
    const side = (sheet) => (sa.has(r.case + '|' + sheet) ? 'A' : sb.has(r.case + '|' + sheet) ? 'B' : null);
    const l = side(r.leftSheet), rt = side(r.rightSheet);
    if (!l || !rt || l === rt) continue;                       // a rating of two other result sets
    if (r.pick === 'same') t.same++; else t[side(r.pick === 'left' ? r.leftSheet : r.rightSheet)]++;
  }
  return t;
}
/** Fill `humanRating` (in memory) where a rating exists for the row's case and sheet: "preferred", "not preferred" or "same". Otherwise it stays null. */
export function applyRatings(rows, ratings) {
  for (const row of rows) {
    if (!row.sheet || !row.case) continue;
    const mine = ratings.filter((r) => r.case === row.case && (r.leftSheet === row.sheet || r.rightSheet === row.sheet)).at(-1);
    if (mine) row.humanRating = mine.pick === 'same' ? 'same' : (mine.pick === 'left' ? mine.leftSheet : mine.rightSheet) === row.sheet ? 'preferred' : 'not preferred';
  }
  return rows;
}

export function compareRows(A0, B0, { tier = null, ratings = [] } = {}) {
  let A = A0, B = B0;
  if (tier) { A = A.filter((r) => r.tier === tier); B = B.filter((r) => r.tier === tier); }
  for (const [name, rows] of [['A', A], ['B', B]]) { const t = [...new Set(rows.map((r) => r.tier))]; if (t.length > 1) throw new Error(`${name} mixes tiers (${t.join(', ')}); a comparison of unlike things means nothing. Pick one with --tier=<name>.`); }
  const withCase = (rows) => rows.filter((r) => r.case), caseIds = (rows) => new Set(withCase(rows).map((r) => r.case));
  const ca = caseIds(A), cb = caseIds(B), paired = [...ca].filter((c) => cb.has(c)).sort();
  const pick = (rows, ids) => rows.filter((r) => r.case && ids.has(r.case)), P = new Set(paired), pa = pick(A, P), pb = pick(B, P);
  const classOf = new Map([...pa, ...pb].map((r) => [r.case, r.class ?? 'unclassified']));
  const classes = [...new Set([...classOf.values(), ...[...A, ...B].filter((r) => r.case).map((r) => r.class ?? 'unclassified')])].sort();
  const row = (a, b) => { const ma = measures(a), mb = measures(b); return { A: ma, B: mb, delta: delta(ma, mb) }; };
  return {
    A: describe(A), B: describe(B),
    paired: { cases: paired.length, onlyA: [...ca].filter((c) => !cb.has(c)).sort(), onlyB: [...cb].filter((c) => !ca.has(c)).sort(), unmatchedRowsA: A.filter((r) => !r.case).length, unmatchedRowsB: B.filter((r) => !r.case).length },
    overall: row(pa, pb),
    byClass: Object.fromEntries(classes.map((c) => [c, row(pa.filter((r) => (r.class ?? 'unclassified') === c), pb.filter((r) => (r.class ?? 'unclassified') === c))])),
    ...(ratings.length && { ratings: tallyRatings(A, B, ratings) }),
  };
}
export function compareFiles(a, b, { tier = null, ratings = null } = {}) {
  const rs = ratings && fs.existsSync(ratings) ? fs.readFileSync(ratings, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
  const A = readResults(a), B = readResults(b);
  applyRatings(A, rs); applyRatings(B, rs);
  return compareRows(A, B, { tier, ratings: rs });
}

const cell = (v, d = 1) => (v === null || v === undefined ? '-' : typeof v === 'number' ? (Number.isInteger(v) ? String(v) : v.toFixed(d)) : String(v));
const sign = (v, d = 1) => (v === null || v === undefined ? '-' : (v > 0 ? '+' : '') + (Number.isInteger(v) ? v : v.toFixed(d)));
export function compareText(c) {
  const head = (n, x) => `${n}: ${x.rows} rows, commit ${x.commits.join('/') || 'unknown'}, lessons ${x.lessonSets.join('/') || '-'}, tier ${x.tiers.join('/') || '-'}${x.models.length ? ', models ' + x.models.join('/') : ''}`;
  const cols = [['class', 18], ['cases A/B', 10], ['valid A', 8], ['valid B', 8], ['first A', 8], ['first B', 8], ['d first', 8], ['final A', 8], ['final B', 8], ['d final', 8], ['defects A/B', 12], ['missing A/B', 12], ['sec A/B', 12], ['cost A/B', 14]];
  const pad = (v, n) => String(v).padEnd(n), pair = (a, b) => `${cell(a)}/${cell(b)}`;
  const line = (name, r) => [name, `${r.A.cases}/${r.B.cases}`, cell(r.A.buildValid, 2), cell(r.B.buildValid, 2), cell(r.A.firstDraft), cell(r.B.firstDraft), sign(r.delta.firstDraft), cell(r.A.final), cell(r.B.final), sign(r.delta.final), pair(r.A.defectTotal, r.B.defectTotal), pair(r.A.missing, r.B.missing), pair(r.A.seconds, r.B.seconds), `${cell(r.A.costUsd, 2)}/${cell(r.B.costUsd, 2)}`].map((v, i) => pad(v, cols[i][1])).join('');
  const p = c.paired, out = [head('A', c.A), head('B', c.B), '', `Paired by case id: ${p.cases} cases on both sides; every number below is over those. Left out: ${p.onlyA.length} only in A${p.onlyA.length ? ' (' + p.onlyA.join(', ') + ')' : ''}, ${p.onlyB.length} only in B${p.onlyB.length ? ' (' + p.onlyB.join(', ') + ')' : ''}.`,
    `Not matched to a case (not averaged in): A ${p.unmatchedRowsA} rows, B ${p.unmatchedRowsB} rows.`, '', cols.map(([n, w]) => pad(n, w)).join('')];
  for (const [k, r] of Object.entries(c.byClass)) out.push(line(k, r));
  out.push(line('ALL (paired)', c.overall));
  const o = c.overall;
  out.push('', `Delta B - A over the paired cases: first draft ${sign(o.delta.firstDraft)}, final ${sign(o.delta.final)}, defects ${sign(o.delta.defectTotal)}, missing ${sign(o.delta.missing)}, seconds ${sign(o.delta.seconds)}, tokens ${sign(o.delta.tokens)}, cost ${sign(o.delta.costUsd, 2)}`);
  out.push(`Scored rows (first draft / final): A ${o.A.firstScored}/${o.A.finalScored}, B ${o.B.firstScored}/${o.B.finalScored}. A "-" is no score or not measured, not zero.`);
  if (o.A.topDefects.length || o.B.topDefects.length) out.push(`Top defects: A ${o.A.topDefects.join(', ') || 'none'}; B ${o.B.topDefects.join(', ') || 'none'}`);
  if (c.ratings) out.push(`Owner's picks (bench/ratings.jsonl): A preferred ${c.ratings.A}, B preferred ${c.ratings.B}, same ${c.ratings.same}.`);
  return out.join('\n');
}
