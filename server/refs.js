/**
 * Reference images: search (free, key-less sources) and storage per item.
 *
 * Source: Wikimedia Commons (free, no key). Openverse is added when kiln.config.json has an
 * "openverseToken". Google Images has no free API; to add it, write another provider here.
 * Only the search words leave this machine. Nothing about you or your project is sent.
 */
import fs from 'node:fs';
import path from 'node:path';
import { DIR, ROOT } from './library.js';

const UA = { 'user-agent': 'KilnReferenceFinder/0.1 (local 3D modelling tool)' };
const OPENVERSE_TOKEN = (() => { try { return JSON.parse(fs.readFileSync(path.join(ROOT, 'kiln.config.json'), 'utf8')).openverseToken || null; } catch { return null; } })();
const get = async (url, extra = {}) => { const r = await fetch(url, { headers: { ...UA, ...extra }, signal: AbortSignal.timeout(12000) }); if (!r.ok) throw new Error(`${new URL(url).host} answered ${r.status}`); return r.json(); };

async function openverse(q) {
  const j = await get(`https://api.openverse.org/v1/images/?q=${encodeURIComponent(q)}&page_size=24&mature=false`, { authorization: 'Bearer ' + OPENVERSE_TOKEN });
  return (j.results || []).map((r) => ({ thumb: r.thumbnail || r.url, url: r.url, title: r.title || '', source: 'Openverse · ' + (r.source || ''), license: (r.license || '').toUpperCase() + (r.license_version ? ' ' + r.license_version : ''), page: r.foreign_landing_url, by: r.creator || '' }));
}
async function commons(q) {
  const j = await get(`https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(q + ' filetype:bitmap')}&gsrnamespace=6&gsrlimit=24&prop=imageinfo&iiprop=url|extmetadata&iiurlwidth=640&format=json`);
  return Object.values(j.query?.pages || {}).filter((p) => p.imageinfo?.[0]?.thumburl).map((p) => {
    const i = p.imageinfo[0], m = i.extmetadata || {};
    return { thumb: i.thumburl, url: i.thumburl, title: (p.title || '').replace(/^File:|\.\w+$/g, ''), source: 'Wikimedia Commons', license: m.LicenseShortName?.value || '', page: i.descriptionurl, by: (m.Artist?.value || '').replace(/<[^>]+>/g, '').slice(0, 60) };
  });
}

const offered = new Set();
/** Fetch a search result's image so the app can show and mark it up. Only URLs a search just returned are allowed. */
export async function fetchOffered(url) {
  if (!offered.has(url)) throw new Error('not a search result');
  const res = await fetch(url, { headers: UA, signal: AbortSignal.timeout(20000) });
  const type = (res.headers.get('content-type') || '').split(';')[0];
  if (!res.ok || !EXT[type]) throw new Error(`could not fetch image (${res.status})`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > 12e6) throw new Error('image is too large');
  return { type, buf };
}

export async function search(q) {
  // Wikimedia Commons needs no key. Openverse now refuses anonymous requests, so it is only
  // used when kiln.config.json has an "openverseToken".
  const out = await Promise.allSettled([commons(q), ...(OPENVERSE_TOKEN ? [openverse(q)] : [])]);
  const lists = out.map((o) => (o.status === 'fulfilled' ? o.value : []));
  const merged = []; for (let i = 0; i < Math.max(...lists.map((l) => l.length), 0); i++) for (const l of lists) if (l[i]) merged.push(l[i]);   // interleave
  for (const r of merged) { offered.add(r.thumb); offered.add(r.url); }
  return { results: merged, errors: out.filter((o) => o.status === 'rejected').map((o) => String(o.reason.message || o.reason)) };
}

var EXT = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp', 'image/gif': '.gif' };
const safe = (s) => String(s || 'ref').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40) || 'ref';

/** Save references for an item. Each is { dataUrl, name } (an upload or paste) or { url, title, ... } (picked from search). */
export async function saveRefs(id, refs = []) {
  const dir = path.join(DIR.refs, id); fs.mkdirSync(dir, { recursive: true });
  const saved = [], credits = [];
  for (const r of refs) {
    try {
      let buf, type, name = safe(r.name || r.title);
      if (r.dataUrl) { const m = /^data:(image\/[a-z+]+);base64,(.+)$/i.exec(r.dataUrl); if (!m) continue; type = m[1]; buf = Buffer.from(m[2], 'base64'); if (r.credit) credits.push({ file: null, ...r.credit }); }
      else if (/^https?:\/\//.test(r.url || '')) {
        const res = await fetch(r.url, { headers: UA, signal: AbortSignal.timeout(20000) });
        type = (res.headers.get('content-type') || '').split(';')[0];
        if (!res.ok || !EXT[type]) throw new Error(`could not fetch reference (${res.status} ${type})`);
        buf = Buffer.from(await res.arrayBuffer());
        credits.push({ file: null, title: r.title, source: r.source, license: r.license, by: r.by, page: r.page });
      } else continue;
      if (buf.length > 12e6 || !EXT[type]) continue;
      let file = name + EXT[type], n = 2; while (fs.existsSync(path.join(dir, file))) file = `${name}_${n++}${EXT[type]}`;
      fs.writeFileSync(path.join(dir, file), buf);
      if (!r.dataUrl || r.credit) credits.at(-1).file = file;
      saved.push(path.join(dir, file));
    } catch (e) { saved.push({ error: e.message }); }
  }
  if (credits.length) {
    const f = path.join(dir, 'credits.json'), old = fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : [];
    fs.writeFileSync(f, JSON.stringify([...old, ...credits], null, 2));
  }
  return saved;
}

/**
 * F-624: remove one reference picture from an item. It moves to .trash/refs-<id>-<time>/ (recoverable by hand, like a
 * deleted item) with its credit line, so the builder and the reviewer, which read refs/<id>/, never see it again.
 */
export function removeRef(id, file) {
  const dir = path.join(DIR.refs, id), name = path.basename(String(file || ''));
  if (!name || name !== file || !/\.(png|jpe?g|webp|gif)$/i.test(name) || !fs.existsSync(path.join(dir, name))) throw new Error('No such reference picture');
  const dest = path.join(DIR.trash, `refs-${id}-${new Date().toISOString().replace(/[:.]/g, '-')}`);
  fs.mkdirSync(dest, { recursive: true }); fs.renameSync(path.join(dir, name), path.join(dest, name));
  const cf = path.join(dir, 'credits.json');
  if (fs.existsSync(cf)) {
    const all = JSON.parse(fs.readFileSync(cf, 'utf8')), gone = all.filter((c) => c.file === name);
    if (gone.length) { fs.writeFileSync(path.join(dest, 'credits.json'), JSON.stringify(gone, null, 2)); fs.writeFileSync(cf, JSON.stringify(all.filter((c) => c.file !== name), null, 2)); }
  }
  return dest;
}
