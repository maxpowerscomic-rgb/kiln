/**
 * Third-party manifest validator (third_party/manifest.json; schema in manifest.schema.json). Hand-written checks, no dependency.
 * validateManifest(manifest, { today }) -> array of problem strings (empty = valid).
 */
export const KINDS = ['clip', 'model', 'texture', 'weights', 'dataset', 'code', 'audio'];
const REQUIRED = ['id', 'name', 'kind', 'sourceUrl', 'licenceId', 'licenceTextReadAt', 'dateChecked', 'checkedBy', 'outputMaySell', 'filesInRepo', 'usedFor'];
const OPTIONAL = ['notes'];

/** True for YYYY-MM-DD that is a real calendar date. */
export function realDate(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(s + 'T00:00:00Z');
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

export function validateRow(row, today) {
  const p = [], at = `row "${row?.id ?? '?'}"`;
  if (!row || typeof row !== 'object' || Array.isArray(row)) return [`${at}: not an object`];
  for (const k of REQUIRED) if (!(k in row)) p.push(`${at}: missing field ${k}`);
  for (const k of Object.keys(row)) if (!REQUIRED.includes(k) && !OPTIONAL.includes(k)) p.push(`${at}: unknown field ${k}`);
  const text = (k) => { if (k in row && !(typeof row[k] === 'string' && row[k].trim())) p.push(`${at}: ${k} must be a non-empty string`); };
  for (const k of ['id', 'name', 'sourceUrl', 'checkedBy', 'usedFor']) text(k);
  if ('kind' in row && !KINDS.includes(row.kind)) p.push(`${at}: kind must be one of ${KINDS.join(', ')}`);
  text('licenceId');
  if ('dateChecked' in row) {
    if (!realDate(row.dateChecked)) p.push(`${at}: dateChecked must be a real date as YYYY-MM-DD`);
    else if (row.dateChecked > today) p.push(`${at}: dateChecked ${row.dateChecked} is in the future`);
  }
  if ('outputMaySell' in row && ![true, false, 'unknown'].includes(row.outputMaySell)) p.push(`${at}: outputMaySell must be true, false or "unknown"`);
  if ('licenceTextReadAt' in row) {
    const t = row.licenceTextReadAt, unknown = row.licenceId === 'unknown';
    if (t === null) { if (!unknown) p.push(`${at}: a known licence needs licenceTextReadAt (where the text was read)`); }
    else if (!(typeof t === 'string' && t.trim())) p.push(`${at}: licenceTextReadAt must be a path or URL, or null when the licence is unknown`);
  }
  if ('filesInRepo' in row) {
    if (!Array.isArray(row.filesInRepo)) p.push(`${at}: filesInRepo must be an array`);
    else for (const f of row.filesInRepo) {
      if (typeof f !== 'string' || !f || f.startsWith('/') || f.startsWith('~') || /^[a-z]+:/i.test(f) || f.split(/[\\/]/).includes('..')) p.push(`${at}: filesInRepo path "${f}" must be repo-relative with no ..`);
    }
  }
  if ('notes' in row && typeof row.notes !== 'string') p.push(`${at}: notes must be a string`);
  return p;
}

export function validateManifest(m, { today = new Date().toISOString().slice(0, 10) } = {}) {
  if (!m || typeof m !== 'object' || m.manifestVersion !== 1 || !Array.isArray(m.rows)) return ['manifest must be { manifestVersion: 1, rows: [...] }'];
  const problems = [], seen = new Set();
  for (const r of m.rows) {
    if (r && typeof r.id === 'string') { if (seen.has(r.id)) problems.push(`duplicate id "${r.id}"`); seen.add(r.id); }
    problems.push(...validateRow(r, today));
  }
  return problems;
}
