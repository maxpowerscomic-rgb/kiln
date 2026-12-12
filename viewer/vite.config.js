/**
 * The Kiln app server (Vite dev server + API). It watches assets/ and src/,
 * rebuilds on save, runs modelling jobs, and serves the library, versions,
 * references and downloads.
 */
import { defineConfig } from 'vite';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { ROOT, DIR, state, rename, move, setProject, folderOp, trash, validId, readNotes, writeNotes, loadLib, setMeta, chooseStyle } from '../server/library.js';
import { search, saveRefs, fetchOffered, removeRef } from '../server/refs.js';
import { detectLocal } from '../server/local.js';
import { startJob, cancelJob, listJobs, onJobEvent, onThinkEvent, getConfig, setConfig, decide, reviewItem, MODELS, EFFORTS } from '../server/agent.js';
import { listVersions, restore, snapshot, tweaksFile } from '../src/versions.js';
import { lessonsPanelData } from '../server/lessons-api.js';

const FS_ALLOW = path.resolve(ROOT, '..');          // reference models may live anywhere in the games folder
const TYPES = { '.glb': 'model/gltf-binary', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.js': 'text/javascript', '.mp4': 'video/mp4' };

// Rapier is optional. When it is installed beside Kiln, the app's break preview uses it (so does the mech game); otherwise a stub loads and Kiln's own light bodies are used.
const RAPIER = (() => { try { const main = createRequire(import.meta.url).resolve('@dimforge/rapier3d-compat'), esm = path.join(path.dirname(main), 'rapier.mjs'); return fs.existsSync(esm) ? esm : main; } catch { return path.join(ROOT, 'viewer/no-rapier.js'); } })();

const replayJobs = new Set();
function kilnCli(args) {
  return new Promise((resolve) => {
    const p = spawn(process.execPath, [path.join(ROOT, 'bin/kiln.js'), ...args], { cwd: ROOT });
    let log = ''; p.stdout.on('data', (d) => (log += d)); p.stderr.on('data', (d) => (log += d));
    p.on('close', (code) => resolve({ ok: code === 0, log }));
  });
}
const body = (req) => new Promise((resolve) => { let b = ''; req.on('data', (d) => (b += d)); req.on('end', () => { try { resolve(JSON.parse(b || '{}')); } catch { resolve({}); } }); });

function kiln() {
  return {
    name: 'kiln',
    configureServer(server) {
      // One warm Chrome for every build the app and its agents run (see src/render.js).
      (async () => {
        try {
          const { chromium } = await import('playwright-core');
          const { browserLaunchOptions } = await import('../src/browser.js');
          const srv = await chromium.launchServer(await browserLaunchOptions(chromium));
          fs.mkdirSync(DIR.out, { recursive: true }); fs.writeFileSync(path.join(DIR.out, '.renderer.json'), JSON.stringify({ ws: srv.wsEndpoint(), pid: process.pid }));
          const stop = () => { try { fs.rmSync(path.join(DIR.out, '.renderer.json'), { force: true }); } catch { /* gone */ } srv.close().catch(() => {}); };
          server.httpServer?.once('close', stop); process.once('exit', stop);
        } catch (e) { console.warn('[kiln] warm renderer not started:', e.message); }
      })();
      const push = (event, data) => server.ws.send({ type: 'custom', event, data });
      const pushState = () => push('kiln:state', state(listJobs()));
      const active = () => new Set(listJobs().filter((j) => !j.ended).map((j) => j.id));
      let lastStage = {};
      onThinkEvent((t) => push('kiln:think', t));
      onJobEvent((job) => {
        push('kiln:job', job);
        // Refresh the library and the 3D view whenever a job moves on a stage or builds.
        const mark = job.status + ':' + job.builds + ':' + (job.version || '') + ':' + job.reviews.length;
        if (lastStage[job.jobId] !== mark) { lastStage[job.jobId] = mark; setTimeout(() => { pushState(); push('kiln:built', { name: job.id, ok: true, log: '', fromJob: true }); }, job.ended ? 300 : 3200); }
      });

      // Rebuild on save. Jobs build for themselves, so a save made by a running job only refreshes the view.
      const queue = new Map();
      const rebuild = (name) => {
        if (active().has(name)) return;                 // a running job builds for itself; a second build would race it
        clearTimeout(queue.get(name));
        queue.set(name, setTimeout(async () => {
          push('kiln:building', { name });
          const r = await kilnCli(['build', name, '--no-sheet']);
          push('kiln:built', { name, ...r }); pushState();
        }, 150));
      };
      const dependents = (name) => fs.readdirSync(DIR.assets).filter((f) => f.endsWith('.kiln.js') && fs.readFileSync(path.join(DIR.assets, f), 'utf8').includes(`./${name}.kiln.js`)).map((f) => f.replace('.kiln.js', ''));
      server.watcher.add([DIR.assets, path.join(ROOT, 'src')]);
      const onFile = (f) => {
        if (f.startsWith(DIR.assets) && f.endsWith('.kiln.js')) { const n = path.basename(f).replace('.kiln.js', ''); rebuild(n); dependents(n).forEach(rebuild); }
        else if (f.startsWith(path.join(ROOT, 'src')) && !f.includes('/render/') && !f.includes('/fx/')) state().items.forEach((a) => rebuild(a.id));
      };
      server.watcher.on('change', onFile); server.watcher.on('add', onFile);

      server.middlewares.use(async (req, res, next) => {
        const u = new URL(req.url, 'http://x'), q = u.searchParams;
        const json = (o, code = 200) => { res.statusCode = code; res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(o)); };
        const file = (f, name) => {
          if (!fs.existsSync(f)) { res.statusCode = 404; return res.end('not found'); }
          res.setHeader('content-type', TYPES[path.extname(f).toLowerCase()] || 'application/octet-stream'); res.setHeader('cache-control', 'no-store');
          if (name) res.setHeader('content-disposition', `attachment; filename="${name.replace(/[^\w .()-]+/g, '_')}"`);
          res.end(fs.readFileSync(f));
        };
        const inside = (base, f) => { const r = path.resolve(f); return r.startsWith(base + path.sep) ? r : null; };
        try {
          const p = u.pathname;
          if (p === '/api/lessons') return json(lessonsPanelData());   // read-only lessons panel (docs/lessons.md)
          if (p === '/api/state') return json({ ...state(listJobs()), jobs: listJobs(), config: getConfig(), models: [...MODELS, ...(await detectLocal()).map((m) => [m.id, m.name, m.vision ? 'sees' : 'blind'])], efforts: EFFORTS });
          if (p.startsWith('/kiln-replay/')) { const rid = path.basename(p, '.mp4'); return validId(rid) ? file(path.join(DIR.out, 'replays', rid + '.mp4')) : json({ error: 'bad id' }, 400); }
          if (p.startsWith('/kiln-out/variants/')) { const [, , , vid, vf] = p.split('/'); return validId(vid) && /^[\w.-]+\.(glb|json|png)$/.test(vf || '') ? file(path.join(DIR.out, 'variants', vid, vf)) : json({ error: 'bad path' }, 400); }
          if (p.startsWith('/kiln-out/')) return file(path.join(DIR.out, path.basename(p)));
          if (p.startsWith('/kiln-fx/')) return file(path.join(ROOT, 'src/fx', path.basename(p)));
          if (p.startsWith('/kiln-fs/')) { const f = inside(FS_ALLOW, decodeURIComponent(p.slice('/kiln-fs'.length))); return f ? file(f) : json({ error: 'outside the games folder' }, 403); }
          if (p.startsWith('/kiln-ref/')) { const f = inside(DIR.refs, path.join(DIR.refs, decodeURIComponent(p.slice('/kiln-ref/'.length)))); return f ? file(f) : json({ error: 'bad path' }, 403); }
          if (p.startsWith('/kiln-version/')) { const f = inside(DIR.versions, path.join(DIR.versions, decodeURIComponent(p.slice('/kiln-version/'.length)))); return f ? file(f) : json({ error: 'bad path' }, 403); }

          if (p === '/api/download') {      // ?id=&kind=glb|code&n=<version>
            const id = q.get('id'); if (!validId(id)) return json({ error: 'bad id' }, 400);
            const title = loadLib().items[id]?.title || id, n = +q.get('n') || 0, v = n ? listVersions(id).find((x) => x.n === n) : null;
            const suffix = v ? ` v${v.label}` : '';
            if (q.get('kind') === 'code') return file(v ? path.join(v.dir, 'source.kiln.js') : path.join(DIR.assets, id + '.kiln.js'), `${title}${suffix}.kiln.js`);
            return file(v ? path.join(v.dir, 'model.glb') : path.join(DIR.out, id + '.glb'), `${title}${suffix}.glb`);
          }
          if (p === '/api/search') return json(await search(q.get('q') || ''));
          if (p === '/api/pick') { const { type, buf } = await fetchOffered(q.get('url')); res.setHeader('content-type', type); return res.end(buf); }
          if (p === '/api/source') { const id = q.get('id'); return validId(id) ? file(path.join(DIR.assets, id + '.kiln.js')) : json({ error: 'bad id' }, 400); }

          if (req.method === 'POST') {
            const b = await body(req), id = b.id;
            if (id !== undefined && !validId(id)) return json({ error: 'bad id' }, 400);
            if (p === '/api/item/rename') { rename(id, b.title); pushState(); return json({ ok: true }); }
            if (p === '/api/item/project') { setProject(id, b.project ?? null); pushState(); return json({ ok: true }); }   // F-625 { id, project | null (back to the rule) }
            if (p === '/api/item/move') { move(id, b.folder); pushState(); return json({ ok: true }); }
            if (p === '/api/item/style') { setMeta(id, { batch: null, style: null, ...chooseStyle(b.style) }); pushState(); return json({ ok: true }); }
            if (p === '/api/item/delete') { const dest = trash(id); pushState(); return json({ ok: true, movedTo: dest }); }
            if (p === '/api/folder') { folderOp(b.op, b.name, b.to); pushState(); return json({ ok: true }); }
            if (p === '/api/job') { const job = await startJob(b); pushState(); return json(job); }
            if (p === '/api/job/cancel') { cancelJob(b.jobId); return json({ ok: true }); }
            if (p === '/api/job/decision') { decide(b.jobId, { action: b.action, fixes: b.fixes, note: b.note, refMode: b.refMode, refsOff: b.refsOff }); return json({ ok: true }); }
            if (p === '/api/config') return json(setConfig(b));
            if (p === '/api/review') { const job = await reviewItem(id); return json(job); }
            if (p === '/api/tweaks') {          // { id, fx: { "<index>": { size, intensity, rate, random, count, color } }, note }
              fs.writeFileSync(tweaksFile(id), JSON.stringify({ fx: b.fx || {} }, null, 2));
              const r = await kilnCli(['build', id, '--no-sheet']);
              const v = r.ok ? snapshot(id, { note: b.note || 'Adjusted the effects', by: 'you' }) : null;
              push('kiln:built', { name: id, ...r }); pushState(); return json({ ok: r.ok, version: v?.label });
            }
            if (p === '/api/options') {         // { id, values: { key: value }, save?: true, note? }  choose option values and rebuild
              const r = await kilnCli(['set', id, ...Object.entries(b.values || {}).map(([k, v]) => `${k}=${v}`), '--no-sheet']);
              const v = r.ok && b.save ? snapshot(id, { note: b.note || 'Changed options', by: 'you' }) : null;
              push('kiln:built', { name: id, ...r }); pushState(); return json({ ok: r.ok, log: r.log, version: v?.label });
            }
            if (p === '/api/breakable') {       // { id, on, material?, pieces? }  make an item breakable (or not) and rebuild; settings live in assets/<id>.break.json
              const args = ['break', id, b.on === false ? 'off' : 'on'];
              if (b.on !== false) { if (b.material) args.push('--material=' + String(b.material).replace(/[^a-z]/g, '')); if (b.pieces) args.push('--pieces=' + Math.max(1, Math.min(60, Math.round(+b.pieces) || 12))); }
              const r = await kilnCli(args);
              push('kiln:built', { name: id, ...r }); pushState(); return json({ ok: r.ok, log: r.log });
            }
            if (p === '/api/variants' || p === '/api/choices') {   // builds a set of models to choose from; returns their index
              const tag = p === '/api/variants' ? 'v' : 'opt-' + String(b.option || '').replace(/[^\w]/g, '');
              const r = await kilnCli(p === '/api/variants' ? ['variants', id, '--n=' + (b.n || 6), '--seed=' + (b.seed || Math.floor(Math.random() * 1e5)), '--no-sheet'] : ['choices', id, String(b.option), '--no-sheet']);
              let index = null; try { index = JSON.parse(fs.readFileSync(path.join(DIR.out, 'variants', id, tag + '.json'), 'utf8')); } catch { /* build failed */ }
              return json({ ok: r.ok && !!index, log: r.log, ...(index || {}) });
            }
            if (p === '/api/replay-video') {    // { id, upto? }  render the build replay as an MP4 in the background; progress arrives as 'kiln:replayvideo'
              if (replayJobs.has(id)) return json({ ok: true, already: true });
              replayJobs.add(id);
              (async () => {
                const prog = path.join(DIR.out, `.replay-${id}.progress`); fs.rmSync(prog, { force: true });
                // the end card shows variants, so make sure a set exists
                if (state().items.find((a) => a.id === id)?.contract?.options?.length) await kilnCli(['variants', id, '--n=5', '--no-sheet']);
                const tick = setInterval(() => { try { push('kiln:replayvideo', { id, progress: +fs.readFileSync(prog, 'utf8') }); } catch { /* not started */ } }, 1500);
                const ok = await new Promise((resolve) => { const pr = spawn(process.execPath, [path.join(ROOT, 'bin/trailer.js'), '--replay=' + id, '--progress=' + prog, ...(b.upto ? ['--upto=' + +b.upto] : [])], { cwd: ROOT, stdio: 'ignore' }); pr.on('close', (c) => resolve(c === 0)); pr.on('error', () => resolve(false)); });
                clearInterval(tick); fs.rmSync(prog, { force: true }); replayJobs.delete(id);
                push('kiln:replayvideo', { id, done: true, ok: ok && fs.existsSync(path.join(DIR.out, 'replays', id + '.mp4')), url: `/kiln-replay/${id}.mp4` });
              })();
              return json({ ok: true });
            }
            if (p === '/api/refs/remove') { const dest = removeRef(id, b.file); pushState(); return json({ ok: true, movedTo: dest }); }   // F-624 { id, file }
            if (p === '/api/refs') { const saved = await saveRefs(id, b.refs); pushState(); return json({ ok: true, saved: saved.length }); }
            if (p === '/api/build') { const r = await kilnCli(['build', id, '--no-sheet']); push('kiln:built', { name: id, ...r }); pushState(); return json(r); }
            if (p === '/api/version/save') { const v = snapshot(id, { note: b.note || 'Saved by hand' }); pushState(); return json({ ok: true, version: v }); }
            if (p === '/api/version/restore') {
              restore(id, +b.n);
              const r = await kilnCli(['build', id, '--no-sheet']);
              const v = snapshot(id, { note: `Restored version ${listVersions(id).find((x) => x.n === +b.n)?.label ?? b.n}` });
              push('kiln:built', { name: id, ...r }); pushState(); return json({ ok: r.ok, version: v });
            }
            if (p === '/api/notes') {       // { id, op: 'add' | 'remove' | 'clearDone', note?, noteId? }
              let notes = readNotes(id);
              if (b.op === 'add') notes.push({ id: Math.random().toString(36).slice(2, 8), time: new Date().toISOString().slice(0, 16).replace('T', ' '), part: b.note.part, text: b.note.text, point: b.note.point, camera: b.note.camera });
              if (b.op === 'remove') notes = notes.filter((n) => n.id !== b.noteId);
              if (b.op === 'clearDone') notes = notes.filter((n) => !n.done);
              writeNotes(id, notes); pushState(); return json({ ok: true, notes });
            }
          }
        } catch (e) { return json({ error: e.message }, 500); }
        next();
      });
    },
  };
}

export default defineConfig({
  root: path.join(ROOT, 'viewer'),
  plugins: [kiln()],
  server: { port: 5191, strictPort: true, fs: { allow: [ROOT, FS_ALLOW] }, watch: { ignored: ['**/out/**', '**/versions/**', '**/.trash/**', '**/jobs/**', '**/refs/**', '**/notes/**', '**/library.json'] } },
  // 'three/addons/*' is a package export, not a folder, so it is pointed at examples/jsm by hand: a folder alias for
  // 'three' skips the export map and the app failed to start.
  resolve: {
    alias: [
      { find: /^three\/addons\/(.*)$/, replacement: path.join(ROOT, 'node_modules/three/examples/jsm') + '/$1' },
      { find: /^three$/, replacement: path.join(ROOT, 'node_modules/three/build/three.module.js') },
      { find: /^three\/(.*)$/, replacement: path.join(ROOT, 'node_modules/three') + '/$1' },
      { find: 'kiln-rapier', replacement: RAPIER },
    ],
  },
});
