/**
 * Locked parts: a part an agent wants to keep exactly the same while the rest of the asset changes.
 * assets/<id>.lock.json holds each locked part's solid (the mesh itself, not a fingerprint) and its look. Every later
 * build uses that copy whatever the code now says, and puts the part back if the code dropped it. See docs/locks.md.
 */
import fs from 'node:fs';
import crypto from 'node:crypto';

export const lockFile = (abs) => abs.replace(/\.kiln\.js$/, '.lock.json');
const b64 = (a) => Buffer.from(a.buffer, a.byteOffset, a.byteLength).toString('base64');
const un64 = (s, T) => { const b = Buffer.from(s, 'base64'); return new T(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)); };

/** null when there is no lock file; a broken file is an error, never silently "nothing is locked". */
export function readLocks(abs) {
  const f = lockFile(abs); if (!fs.existsSync(f)) return null;
  let j; try { j = JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { throw new Error(`${f} cannot be read (${e.message}); locked parts would drift, so nothing was built`); }
  if (j.version !== 1 || !j.parts || typeof j.parts !== 'object') throw new Error(`${f} is not a version 1 lock file`);
  return Object.keys(j.parts).length ? j : null;
}
export function writeLocks(abs, j) {
  const f = lockFile(abs); if (!Object.keys(j.parts).length) { fs.rmSync(f, { force: true }); return; }
  fs.writeFileSync(f + '.tmp', JSON.stringify(j, null, 1)); fs.renameSync(f + '.tmp', f);
}

const hasFn = (v) => typeof v === 'function' || (v && typeof v === 'object' && Object.values(v).some(hasFn));
const lookOf = ({ shape, ...look }) => look;
const digest = (spec) => { const m = spec.shape.m.getMesh(); return crypto.createHash('sha256').update(b64(m.vertProperties)).update(b64(m.triVerts)).update(JSON.stringify(lookOf(spec))).digest('hex'); };

/** Why a part cannot be locked, or null. A lock that could not reproduce the part exactly is refused. */
export function cannotLock(spec) {
  if (spec.shape.cardset) return 'it is made of cut-out cards';
  if (spec.shape.copies) return 'it is a scattered set of copies';
  if (spec.shape.rest) return 'its grain follows a bend that only the code knows';
  if (hasFn(lookOf(spec))) return 'its paint uses a function (where: ...); use band or project rules to lock it';
  return null;
}
/** box: the asset's bounds now, so a gradient that spans the whole asset (grad: 'asset') does not move when the asset grows. */
export function freeze(spec, box) {
  const m = spec.shape.m.getMesh();
  return { digest: digest(spec), lockedAt: new Date().toISOString(), box, look: lookOf(spec),
    mesh: { numProp: m.numProp, vert: b64(m.vertProperties), tri: b64(m.triVerts), mergeFrom: b64(m.mergeFromVert || new Uint32Array()), mergeTo: b64(m.mergeToVert || new Uint32Array()) } };
}
function thaw(L, k) {
  const m = new k.Mesh({ numProp: L.mesh.numProp, vertProperties: un64(L.mesh.vert, Float32Array), triVerts: un64(L.mesh.tri, Uint32Array), mergeFromVert: un64(L.mesh.mergeFrom, Uint32Array), mergeToVert: un64(L.mesh.mergeTo, Uint32Array) });
  const solid = new k.Manifold(m); solid.getMesh = () => m;      // the stored mesh itself: the library would reorder its vertices
  return { ...structuredClone(L.look), shape: new k.Shape(solid), lockBox: L.box };
}
/** Swap locked parts in. Returns { specs, report: [{ name, state: 'same' | 'changed' | 'missing' }] }. */
export function applyLocks(specs, locks, k) {
  const seen = new Map(), out = specs.map((s) => {
    const L = !s.fx && !s.anchor && !s.drawn && Object.hasOwn(locks.parts, s.name) ? locks.parts[s.name] : null; if (!L) return s;
    seen.set(s.name, digest(s) === L.digest ? 'same' : 'changed'); return thaw(L, k);
  });
  for (const [n, L] of Object.entries(locks.parts)) if (!seen.has(n)) { seen.set(n, 'missing'); out.push(thaw(L, k)); }
  return { specs: out, report: [...seen].map(([name, state]) => ({ name, state })) };
}

/** Lock parts by name ('all' for every part). All or nothing. relock: take the code's current version of a locked part. */
export async function lockParts(file, names, { relock = false } = {}) {
  const { buildAsset } = await import('./build.js'), old = readLocks(file) || { version: 1, parts: {} };
  const built = await buildAsset(file, { timeline: false, breakable: false, draft: true, locks: !relock });
  const want = names.includes('all') ? built.parts.map((p) => p.name) : names;
  const missing = want.filter((n) => !built.specs.some((s) => s.name === n));
  if (missing.length) throw new Error(`no part named ${missing.join(', ')}. Parts: ${built.parts.map((p) => p.name).join(', ')}`);
  const box = [built.bounds.min.toArray(), built.bounds.max.toArray()], done = [], kept = [], no = [];
  for (const n of want) {
    if (old.parts[n] && !relock) { kept.push(n); continue; }
    const s = built.specs.find((x) => x.name === n), why = cannotLock(s); if (why) { no.push(`${n}: ${why}`); continue; }
    old.parts[n] = freeze(s, box); done.push(n);
  }
  if (no.length) throw new Error(`nothing was locked, because these cannot be:\n  ${no.join('\n  ')}`);
  writeLocks(file, old); return { locked: done, already: kept };
}
export function unlockParts(file, names) {
  const j = readLocks(file); if (!j) return [];
  const want = names.includes('all') ? Object.keys(j.parts) : names, bad = want.filter((n) => !Object.hasOwn(j.parts, n));
  if (bad.length) throw new Error(`not locked: ${bad.join(', ')}. Locked: ${Object.keys(j.parts).join(', ')}`);
  for (const n of want) delete j.parts[n]; writeLocks(file, j); return want;
}
