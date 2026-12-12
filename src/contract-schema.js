/**
 * Validates an asset contract against contract.schema.json. No dependency: this is a small interpreter of the JSON
 * Schema keywords the schema file uses (type, properties, required, additionalProperties, items, enum, const, minimum,
 * minItems, maxItems, pattern, anyOf, $ref to $defs). A keyword it does not know is refused when the schema is loaded,
 * so the file can never ask for something this code silently skips. The schema file is the only source of the rules.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const SCHEMA_FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'contract.schema.json');
/** Version 1 (no contractVersion), generated from the version 2 schema by taking the version 2 additions out. */
export const V1_SCHEMA_FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'contract.v1.schema.json');
const KNOWN = new Set(['$schema', '$id', '$defs', '$ref', 'title', 'description', 'type', 'properties', 'required', 'additionalProperties', 'items', 'enum', 'const', 'minimum', 'minItems', 'maxItems', 'pattern', 'anyOf']);
export const V1_NOTE = 'version 1: rebuild to get version 2';

const cached = new Map();
export function loadSchema(file = SCHEMA_FILE) {
  if (cached.has(file)) return cached.get(file);
  const schema = JSON.parse(fs.readFileSync(file, 'utf8'));
  const walk = (s, at) => {
    if (!s || typeof s !== 'object' || Array.isArray(s)) return;
    for (const k of Object.keys(s)) if (!KNOWN.has(k)) throw new Error(`contract.schema.json: keyword "${k}" at ${at || '/'} is not one src/contract-schema.js knows`);
    for (const v of Object.values(s.properties || {})) walk(v, at + '/properties');
    for (const v of Object.values(s.$defs || {})) walk(v, at + '/$defs');
    for (const v of s.anyOf || []) walk(v, at + '/anyOf');
    if (s.items) walk(s.items, at + '/items');
    if (typeof s.additionalProperties === 'object') walk(s.additionalProperties, at + '/additionalProperties');
  };
  walk(schema, '');
  cached.set(file, schema);
  return schema;
}

const typeOf = (v) => (v === null ? 'null' : Array.isArray(v) ? 'array' : Number.isInteger(v) ? 'integer' : typeof v);
const fits = (v, t) => typeOf(v) === t || (t === 'number' && typeof v === 'number' && Number.isFinite(v));

function check(v, s, at, root, out) {
  if (s.$ref) { const name = s.$ref.replace(/^#\/\$defs\//, ''); const d = root.$defs?.[name]; if (!d) { out.push(`${at}: unknown $ref ${s.$ref}`); return; } return check(v, d, at, root, out); }
  if (s.anyOf) { if (!s.anyOf.some((x) => { const o = []; check(v, x, at, root, o); return !o.length; })) out.push(`${at || '/'}: does not match any allowed form`); return; }
  if (s.type) { const ts = [].concat(s.type); if (!ts.some((t) => fits(v, t))) { out.push(`${at || '/'}: should be ${ts.join(' or ')}, is ${typeOf(v)}`); return; } }
  if ('const' in s && JSON.stringify(v) !== JSON.stringify(s.const)) out.push(`${at || '/'}: should be ${JSON.stringify(s.const)}`);
  if (s.enum && !s.enum.some((e) => JSON.stringify(e) === JSON.stringify(v))) out.push(`${at || '/'}: should be one of ${s.enum.join(', ')}`);
  if (typeof v === 'number' && s.minimum !== undefined && v < s.minimum) out.push(`${at}: below ${s.minimum}`);
  if (typeof v === 'string' && s.pattern && !new RegExp(s.pattern).test(v)) out.push(`${at}: does not match ${s.pattern}`);
  if (Array.isArray(v)) {
    if (s.minItems !== undefined && v.length < s.minItems) out.push(`${at}: needs at least ${s.minItems} items`);
    if (s.maxItems !== undefined && v.length > s.maxItems) out.push(`${at}: at most ${s.maxItems} items`);
    if (s.items) v.forEach((x, i) => check(x, s.items, `${at}/${i}`, root, out));
  }
  if (v && typeof v === 'object' && !Array.isArray(v)) {
    // A key whose value is undefined is not written to the JSON file, so it is judged as absent.
    for (const k of s.required || []) if (v[k] === undefined) out.push(`${at}/${k}: missing`);
    for (const [k, x] of Object.entries(v)) {
      if (x === undefined) continue;
      if (s.properties && k in s.properties) check(x, s.properties[k], `${at}/${k}`, root, out);
      else if (s.additionalProperties === false) out.push(`${at}/${k}: not a field of the contract`);
      else if (typeof s.additionalProperties === 'object') check(x, s.additionalProperties, `${at}/${k}`, root, out);
    }
  }
}

/**
 * Check a contract: { version, valid, problems, notes }. problems start with the JSON path of the bad field.
 * A contract without contractVersion is version 1: it is checked against the version 1 schema (its 17 fields), so a
 * version 1 contract with a field removed is still invalid, and a valid one carries the note "version 1: rebuild to get
 * version 2", not a problem.
 */
export function validateContract(c, { schemaFile } = {}) {
  const v1 = !!c && typeof c === 'object' && !Array.isArray(c) && c.kiln === 1 && !('contractVersion' in c);
  const file = schemaFile || (v1 ? V1_SCHEMA_FILE : SCHEMA_FILE), out = [], schema = loadSchema(file);
  check(c, schema, '', schema, out);
  return { version: v1 ? 1 : c?.contractVersion ?? null, valid: !out.length, problems: out, notes: v1 ? [V1_NOTE] : [] };
}
