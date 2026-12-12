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
  // every exported level of the newly locked parts, as built now
  if (done.length) {
    const full = await buildAsset(file, { timeline: false, breakable: false, locks: !relock });
    for (const n of done) { const p = full.parts.find((x) => x.name === n); old.parts[n].levels = { 0: packGeo(p.geometry) }; for (const L of full.lods) old.parts[n].levels[L.level] = L.parts.has(n) ? packGeo(L.parts.get(n)) : null; }
  }
  writeLocks(file, old); return { locked: done, already: kept };
}
export function unlockParts(file, names) {
  const j = readLocks(file); if (!j) return [];
  const want = names.includes('all') ? Object.keys(j.parts) : names, bad = want.filter((n) => !Object.hasOwn(j.parts, n));
  if (bad.length) throw new Error(`not locked: ${bad.join(', ')}. Locked: ${Object.keys(j.parts).join(', ')}`);
  for (const n of want) delete j.parts[n]; writeLocks(file, j); return want;
}

const TYPES = { Float32Array, Uint32Array, Uint16Array, Uint8Array, Int16Array, Int8Array };
const packGeo = (g) => ({ attr: Object.fromEntries(Object.entries(g.attributes).map(([k, a]) => [k, { t: a.array.constructor.name, s: a.itemSize, n: a.normalized, d: b64(a.array) }])), index: g.index ? { t: g.index.array.constructor.name, d: b64(g.index.array) } : null });
/** Rebuild a stored geometry. Texture coordinates come from the same vertex of the current part (the texture's layout moves when other parts change). */
function unpackGeo(P, now, THREE) {
  const g = new THREE.BufferGeometry();
  for (const [k, a] of Object.entries(P.attr)) g.setAttribute(k, new THREE.BufferAttribute(un64(a.d, TYPES[a.t]), a.s, a.n));
  if (P.index) g.setIndex(new THREE.BufferAttribute(un64(P.index.d, TYPES[P.index.t]), 1));
  const at = (G, v) => [G.attributes.position, G.attributes.normal].map((a) => (a ? [0, 1, 2].map((c) => a.array[v * 3 + c].toFixed(5)).join() : '')).join('|');
  const where = new Map(); for (let v = 0; v < now.attributes.position.count; v++) if (!where.has(at(now, v))) where.set(at(now, v), v);
  for (const k of ['uv', 'uv1']) { const src = now.attributes[k], dst = g.attributes[k]; if (!src || !dst) continue;
    for (let v = 0; v < dst.count; v++) { const w = where.get(at(g, v)); if (w !== undefined) for (let c = 0; c < dst.itemSize; c++) dst.array[v * dst.itemSize + c] = src.array[w * src.itemSize + c]; } }
  g.computeBoundingBox(); return g;
}
const count = (g) => (g.index ? g.index.count : g.attributes.position.count) / 3;

/**
 * Put every locked part back exactly, at every level, after simplifying and level building. Nothing is changed to make room:
 * whatever cannot be kept, or no longer fits, is listed in the returned conflicts, with numbers.
 */
export function pinLevels(built, locks, THREE) {
  const conflicts = [], levels = new Set([0, ...built.lods.map((L) => L.level)]), pinned = {};
  for (const [name, L] of Object.entries(locks.parts)) {
    const p = built.parts.find((x) => x.name === name); if (!p) continue;
    if (!L.levels) { conflicts.push(`locked part "${name}" was locked before detail levels were stored, so its levels are not guaranteed (kiln lock ${built.meta.name} ${name} --update)`); continue; }
    const g0 = unpackGeo(L.levels[0], p.geometry, THREE);
    for (const L2 of built.lods) {
      if (!(L2.level in L.levels)) { conflicts.push(`detail level ${L2.level} has no locked copy of "${name}" (the level was added after locking): this level is not pinned`); continue; }
      const had = L2.parts.get(name); L2.tris -= had ? count(had) : 0;
      if (L.levels[L2.level]) { const g = unpackGeo(L.levels[L2.level], p.geometry, THREE); L2.parts.set(name, g); L2.tris += count(g); L2.dropped = L2.dropped.filter((n) => n !== name); }
      else { L2.parts.delete(name); if (!L2.dropped.includes(name)) L2.dropped.push(name); }
    }
    for (const n of Object.keys(L.levels).map(Number)) if (!levels.has(n)) conflicts.push(`locked detail level ${n} of "${name}" is no longer exported (meta.lods or meta.detail changed)`);
    p.geometry = g0; p.tris = count(g0); pinned[name] = p.tris;
  }
  return { conflicts, pinned };
}

/** Triangle budgets per level (meta.budget, times the level's share), only for assets with locked parts. */
export function budgetConflicts(built, pin) {
  const b = built.meta.budget; if (!b) return [];
  const rows = [{ level: 0, share: 1, tris: built.parts.reduce((s, p) => s + p.tris, 0) }, ...built.lods], out = [];
  for (const r of rows) {
    const max = Math.round(b * r.share); if (r.tris <= max) continue;
    const locked = Object.keys(pin.pinned).reduce((s, n) => { const g = r.level === 0 ? built.parts.find((p) => p.name === n)?.geometry : r.parts.get(n); return s + (g ? count(g) : 0); }, 0);
    out.push(`detail level ${r.level} is ${r.tris - max} triangles short of fitting its budget: ${r.tris} used, ${max} allowed, ${locked} of them in locked parts. Nothing locked was changed: raise meta.budget, remove ${r.tris - max} triangles from unlocked parts, or unlock a part`);
  }
  return out;
}

/** Names the previous contract listed that the new one does not. */
export function brokenPromises(was, now) {
  const names = (x) => (Array.isArray(x) ? x.map((e) => (typeof e === 'string' ? e : e?.name)) : Object.keys(x || {})).filter(Boolean), out = [];
  for (const k of ['parts', 'anchors', 'joints', 'options', 'states']) { const have = new Set(names(now[k])), gone = names(was[k]).filter((n) => !have.has(n)); if (gone.length) out.push(`the last contract promised ${gone.length} ${k} that this build no longer has: ${gone.join(', ')}`); }
  return out;
}
