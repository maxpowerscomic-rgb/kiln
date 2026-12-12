/**
 * A content-addressed cache for the incremental build (docs/incremental.md): entries are named by the hash of every input that can
 * change them, hold their own checksum, and are size-capped with least-recently-used eviction. Opt-in: nothing here runs unless
 * KILN_INCREMENTAL=1 or kiln.config.json has "incremental": true (the default build path never touches it).
 *
 *   const cache = createCache({ dir, capBytes, stamp });
 *   cache.put('lod', key, bytes); cache.get('lod', key) -> Buffer | null   (a missing, truncated or corrupt entry is null, and is removed)
 *
 * Writes go to a temporary name and are renamed into place, so two builds racing on one entry never leave a half-written file.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const DEFAULT_CAP = 200 * 1024 * 1024;
const MAGIC = 'KC1\n', RANK = { hit: 0, miss: 1 };
/** JSON with object keys in sorted order, so equal values hash equally whatever order they were built in. */
const stable = (v) => JSON.stringify(v, (k, x) => (x && typeof x === 'object' && !Array.isArray(x) && !ArrayBuffer.isView(x) ? Object.fromEntries(Object.keys(x).sort().map((q) => [q, x[q]])) : x));
export const sha = (...parts) => { const h = crypto.createHash('sha256'); for (const p of parts) h.update(typeof p === 'string' || Buffer.isBuffer(p) || ArrayBuffer.isView(p) ? (ArrayBuffer.isView(p) && !Buffer.isBuffer(p) ? Buffer.from(p.buffer, p.byteOffset, p.byteLength) : p) : stable(p) ?? 'undefined').update('\0'); return h.digest('hex'); };

/** Whether incremental mode is on: the environment, or "incremental": true in kiln.config.json (read only; the owner's file is never written). */
export function incrementalOn(env = process.env) {
  if (env.KILN_INCREMENTAL === '1' || env.KILN_INCREMENTAL === 'true') return true;
  if (env.KILN_INCREMENTAL === '0') return false;
  try { return JSON.parse(fs.readFileSync(env.KILN_CONFIG || path.join(ROOT, 'kiln.config.json'), 'utf8')).incremental === true; } catch { return false; }
}
export const defaultDir = (env = process.env) => path.join(env.KILN_CACHE_DIR ? path.resolve(env.KILN_CACHE_DIR) : path.join(ROOT, 'out', '.cache'), 'incremental');
export function capFromConfig(env = process.env) {
  if (env.KILN_INCREMENTAL_CAP_MB) return Math.max(1, +env.KILN_INCREMENTAL_CAP_MB) * 1024 * 1024;
  try { const c = JSON.parse(fs.readFileSync(env.KILN_CONFIG || path.join(ROOT, 'kiln.config.json'), 'utf8')).incrementalCapMB; if (c > 0) return c * 1024 * 1024; } catch { /* default */ }
  return DEFAULT_CAP;
}

/** Hash of the code that makes cached things: every file under src/ (names and bytes) and the versions of the libraries that simplify and cut. Any change invalidates every entry. */
let stampCache;
export function codeStamp() {
  if (stampCache) return stampCache;
  const h = crypto.createHash('sha256'), walk = (d) => { for (const f of fs.readdirSync(d).sort()) { const p = path.join(d, f), s = fs.statSync(p); if (s.isDirectory()) walk(p); else if (/\.(js|html)$/.test(f)) h.update(path.relative(ROOT, p)).update(fs.readFileSync(p)); } };
  walk(path.join(ROOT, 'src'));
  for (const pkg of ['meshoptimizer', 'manifold-3d', 'three']) { try { h.update(JSON.parse(fs.readFileSync(path.join(ROOT, 'node_modules', pkg, 'package.json'), 'utf8')).version); } catch { /* not installed */ } }
  return (stampCache = h.digest('hex').slice(0, 16));
}

export function createCache({ dir = defaultDir(), capBytes = capFromConfig(), stamp = codeStamp() } = {}) {
  const stats = {}, bump = (kind, what) => { const o = (stats[kind] ||= { hit: 0, miss: 0, corrupt: 0 }); o[what] = (o[what] || 0) + 1; };
  const fileOf = (kind, key) => path.join(dir, kind, key + '.bin');
  const list = () => { const out = []; if (!fs.existsSync(dir)) return out; for (const k of fs.readdirSync(dir)) { const d = path.join(dir, k); if (!fs.statSync(d).isDirectory()) continue; for (const f of fs.readdirSync(d)) { if (f.endsWith('.tmp')) continue; const p = path.join(d, f), s = fs.statSync(p); out.push({ p, size: s.size, t: s.mtimeMs }); } } return out; };
  return {
    dir, capBytes, stamp, stats,
    /** Count something besides a plain hit or miss (a verification, an uncacheable asset) under a kind. */
    note: bump,
    /** The key for an entry: the hash of the code stamp, the kind and every input given. */
    key: (kind, ...inputs) => sha(stamp, kind, ...inputs),
    get(kind, key) {
      const f = fileOf(kind, key);
      let raw; try { raw = fs.readFileSync(f); } catch { bump(kind, 'miss'); return null; }
      const nl = MAGIC.length + 64;
      const ok = raw.length >= nl + 1 && raw.subarray(0, MAGIC.length).toString() === MAGIC && raw[nl] === 10 && raw.subarray(MAGIC.length, nl).toString() === crypto.createHash('sha256').update(raw.subarray(nl + 1)).digest('hex');
      if (!ok) { try { fs.rmSync(f, { force: true }); } catch { /* gone already */ } bump(kind, 'corrupt'); bump(kind, 'miss'); return null; }
      try { const now = new Date(); fs.utimesSync(f, now, now); } catch { /* read-only is fine */ }     // least recently used = oldest mtime
      bump(kind, 'hit');
      return raw.subarray(nl + 1);
    },
    put(kind, key, bytes) {
      const f = fileOf(kind, key), buf = Buffer.from(bytes.buffer ? Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength) : bytes);
      try {
        fs.mkdirSync(path.dirname(f), { recursive: true });
        const tmp = `${f}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
        fs.writeFileSync(tmp, Buffer.concat([Buffer.from(MAGIC + crypto.createHash('sha256').update(buf).digest('hex') + '\n'), buf]));
        fs.renameSync(tmp, f);                                   // the entry appears whole or not at all
      } catch (e) { return false; }                                // a full or read-only disk costs a cache entry, never the build
      this.evict(f);
      return true;
    },
    /** Delete the least recently used entries until the cache is within its cap (never the entry just written). */
    evict(keep = null) {
      let all = list(), total = all.reduce((s, e) => s + e.size, 0), n = 0;
      if (total <= capBytes) return 0;
      for (const e of all.sort((a, b) => a.t - b.t)) { if (total <= capBytes) break; if (e.p === keep) continue; try { fs.rmSync(e.p, { force: true }); total -= e.size; n++; } catch { /* in use elsewhere */ } }
      return n;
    },
    size: () => list().reduce((s, e) => s + e.size, 0),
    entries: () => list().length,
    /** "lod 3 hit, fracture 1 miss, bake 12 hit 2 miss" */
    summary() { return Object.entries(stats).filter(([k]) => !['runok', 'uncacheable'].includes(k)).map(([k, v]) => `${k} ${Object.entries(v).filter(([, n]) => n).sort(([a], [b]) => (RANK[a] ?? 2) - (RANK[b] ?? 2) || a.localeCompare(b)).map(([w, n]) => `${n} ${w}`).join(' ')}`).join(', ') || 'no cache use'; },
  };
}

let shared;
/** The process-wide cache when incremental mode is on, else null. */
export function incrementalCache() {
  if (!incrementalOn()) return null;
  return (shared ||= createCache());
}
export const resetShared = () => { shared = undefined; };
