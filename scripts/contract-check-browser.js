#!/usr/bin/env node
/**
 * The contract acceptance check in a real browser: the same game code as test/contract-integration.test.js
 * (test/contract-consumer.js), but loading the GLBs with three's GLTFLoader in a page, textures and all.
 * NOT RUN in the test suite (no browser there): run it by hand when a browser and disk space are available.
 *
 *   node scripts/contract-check-browser.js [--port=5199]
 *     builds kit_human --rig and vase into a temp folder (KILN_OUT_DIR), serves the kiln folder and that folder on
 *     http://localhost:<port>/, and prints the address of the check page. Open it: it lists each step as ok or FAIL
 *     (window.__contractCheck holds the results for an automated browser). Ctrl-C stops it and removes the temp folder.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const port = +(process.argv.find((a) => a.startsWith('--port='))?.slice(7) || 5199);
const out = fs.mkdtempSync(path.join(os.tmpdir(), 'kiln-contract-browser-'));
const kiln = (...a) => { const r = spawnSync(process.execPath, [path.join(ROOT, 'bin', 'kiln.js'), ...a, '--no-sheet'], { encoding: 'utf8', env: { ...process.env, KILN_OUT_DIR: out } }); if (r.status) throw new Error(r.stdout + r.stderr); };
kiln('build', 'kit_human', '--rig'); kiln('build', 'vase');

const page = `<!doctype html><meta charset="utf-8"><title>Kiln contract check</title><pre id="log"></pre>
<script type="importmap">{ "imports": { "three": "/node_modules/three/build/three.module.js", "three/addons/": "/node_modules/three/examples/jsm/" } }</script>
<script type="module">
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { useAsset } from '/test/contract-consumer.js';
const log = (ok, t) => { document.getElementById('log').textContent += (ok ? 'ok   ' : 'FAIL ') + t + '\\n'; (window.__contractCheck ||= []).push({ ok, t }); };
const near = (a, b) => a.distanceTo(b) < 1e-3, loader = { loadAsync: (f) => new GLTFLoader().loadAsync('/out/' + f) };
for (const [name, file] of [['kit_human', 'kit_human.rig.contract.json'], ['vase', 'vase.contract.json']]) {
  const contract = await (await fetch('/out/' + file)).json(), scene = new THREE.Scene(), g = await useAsset({ contract, loader, scene, THREE });
  g.place([1, 0, 2]); log(near(g.root.getWorldPosition(new THREE.Vector3()), new THREE.Vector3(1, 0, 2)), name + ': placed');
  if (contract.rig) {
    const clip = contract.rig.clips.find((c) => c.loop) || contract.rig.clips[0], bones = g.root.userData.kiln.bones, rest = clip.bones.map((b) => bones[b].quaternion.clone());
    g.play(clip.name, 0.37); log(clip.bones.some((b, i) => bones[b].quaternion.angleTo(rest[i]) > 1e-3), name + ': clip ' + clip.name + ' moves its bones');
    const a = contract.anchors.find((x) => x.attach.bone); if (a) { const p = new THREE.Object3D(); g.attach(a.name, p); log(!!p.parent, name + ': prop on ' + a.name); }
  }
  if (contract.breakable) log(g.breakAll() < 1, name + ': breaks');
}
log(true, 'done');
</script>`;
const types = { '.js': 'text/javascript', '.json': 'application/json', '.glb': 'model/gltf-binary', '.html': 'text/html' };
http.createServer((req, res) => {
  const u = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (u === '/') { res.writeHead(200, { 'content-type': 'text/html' }); return res.end(page); }
  const f = u.startsWith('/out/') ? path.join(out, u.slice(5)) : path.join(ROOT, u);
  if (!f.startsWith(out) && !f.startsWith(ROOT)) { res.writeHead(403); return res.end(); }
  fs.readFile(f, (e, b) => { if (e) { res.writeHead(404); return res.end(); } res.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' }); res.end(b); });
}).listen(port, () => console.log(`Open http://localhost:${port}/ (Ctrl-C to stop)`));
process.on('SIGINT', () => { fs.rmSync(out, { recursive: true, force: true }); process.exit(0); });
