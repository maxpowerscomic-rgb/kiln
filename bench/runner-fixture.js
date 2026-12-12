/**
 * A runner that replays recorded results instead of calling anything. <dir>/<case id>.json holds
 *   { "review": { score, models: { critic }, tokens, costUsd, seconds } | [ ...one per repeat ],
 *     "generate": { status, assetId, scores: [first, ..., last], builds, tokens, costUsd, seconds, models: { builder, critic }, ... } }
 * Used by the tests and by anyone who wants to try the paid tiers' bookkeeping for free.
 */
import fs from 'node:fs';
import path from 'node:path';

export function fixtureRunner(dir) {
  const used = new Map(), calls = [];
  const load = (id) => { const f = path.join(dir, id + '.json'); if (!fs.existsSync(f)) throw new Error(`no recorded result for case ${id} in ${dir}`); return JSON.parse(fs.readFileSync(f, 'utf8')); };
  return {
    calls,
    async review(caseDef) {
      calls.push(['review', caseDef.id]);
      const r = load(caseDef.id).review; if (r === undefined) throw new Error(`no recorded review for ${caseDef.id}`);
      if (!Array.isArray(r)) return r;
      const i = used.get(caseDef.id) ?? 0; used.set(caseDef.id, i + 1);
      return r[Math.min(i, r.length - 1)];
    },
    async generate(caseDef) {
      calls.push(['generate', caseDef.id]);
      const g = load(caseDef.id).generate; if (g === undefined) throw new Error(`no recorded job for ${caseDef.id}`);
      return g;
    },
  };
}
