/**
 * The export watcher (docs/watch.md): before a build replaces the last good model, the two FILES are compared part by
 * part at every detail level. What changed is listed with numbers. A change to a locked part, or to anything outside
 * the parts named with --only, is a violation: the build fails and the last good set stays.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { compareExports, changeLine } from './exportdiff.js';

const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
/** only: names allowed to change (null: nothing was promised). locks: the parsed lock file, or null. last: the last good report. */
export async function watchExport({ before, after, only = null, locks = null, last = null, accept = false, tolerance, parts = [] }) {
  const lockIds = Object.fromEntries(Object.entries(locks?.parts || {}).map(([n, L]) => [n, sha(JSON.stringify([L.digest, L.mesh, L.look, L.levels]))]));
  // each part's own paint settings, so a tint from a neighbour on a shared texture can be told from a real recolour
  const looks = Object.fromEntries(parts.map((p) => [p.name, sha(JSON.stringify([p.surf, p.swatch, p.grad, p.paint, p.detail, p.finish], (k, v) => (typeof v === 'function' ? String(v) : v))).slice(0, 16)]));
  const out = { looks, baseline: null, exported: sha(fs.readFileSync(after)), locks: lockIds, only, changes: [], violations: [], notes: [], unchanged: 0 };
  if (!fs.existsSync(before)) { if (only) out.notes.push('there is no earlier good export to compare with, so --only could not be checked'); return out; }
  out.baseline = sha(fs.readFileSync(before)); if (out.baseline === out.exported) { out.identical = true; return out; }
  const r = await compareExports(before, after, tolerance, { colour: true }), allowed = new Set(only || []);
  out.changes = r.changes; out.unchanged = r.unchanged; out.notes.push(...r.notes);
  // a lock vouches for the last export only if that export was made with the same locked copy
  const held = new Set(Object.keys(lockIds).filter((n) => last?.watch?.locks?.[n] === lockIds[n]));
  for (const c of r.changes) {
    const why = held.has(c.part) ? 'locked' : only && !allowed.has(c.part) ? 'outside --only' : null; if (!why) continue;
    const own = last?.watch?.looks?.[c.part];
    if (c.shadingOnly && (!own || own === looks[c.part])) { out.notes.push(`${changeLine(c)} (${why}; its own paint settings are unchanged: a tint from neighbours on the shared texture, not failed)`); continue; }
    out.violations.push(`${why}: ${changeLine(c)}`);
  }
  if (only) { const known = new Set(r.names); const typo = only.filter((n) => !known.has(n)); if (typo.length) out.notes.push(`--only names nothing in either export: ${typo.join(', ')}`); }
  if (accept && out.violations.length) { out.notes.push(...out.violations.map((v) => `accepted: ${v}`)); out.accepted = out.violations; out.violations = []; }
  return out;
}
export function watchLines(w) {
  if (!w) return []; if (w.identical) return ['watch: identical to the last good export, byte for byte'];
  if (!w.baseline) return w.notes.map((n) => `watch: ${n}`);
  const names = new Set(w.changes.map((c) => c.part)), head = w.changes.length ? `watch: ${names.size} changed since the last good export (${w.changes.length} rows over all levels), ${w.unchanged} rows unchanged` : `watch: nothing moved or changed colour since the last good export (${w.unchanged} rows compared)`;
  return [head, ...w.changes.slice(0, 40).map((c) => '  ' + changeLine(c)), ...(w.changes.length > 40 ? [`  ... ${w.changes.length - 40} more in the report (watch.changes)`] : []), ...w.notes.map((n) => `  note: ${n}`)];
}
