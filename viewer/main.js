import { thumb, viewFor } from './thumbs.js';
import { createStage } from './stage.js';
import { openMarkup } from './markup.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const api = async (url, body) => { const r = await fetch(url, body ? { method: 'POST', body: JSON.stringify(body) } : undefined); const j = await r.json().catch(() => ({})); if (!r.ok || j.error) throw new Error(j.error || `request failed (${r.status})`); return j; };
const stage = createStage($('c')); window.__kilnStage = stage;

const st = { items: [], folders: [], jobs: {}, jobOpen: {}, think: {}, thinkOpen: false, models: [], config: {}, current: null, viewN: null, replay: false, playing: null, busy: new Set(), buildError: null, dismissed: new Set() };
const item = (id = st.current) => st.items.find((x) => x.id === id);
const jobFor = (id) => Object.values(st.jobs).filter((j) => j.id === id).sort((a, b) => b.started - a.started)[0];
const running = (j) => j && !j.ended;

// ---------------------------------------------------------------- dialogs
function dialog({ title, text, value, ok = 'OK', danger = false }) {
  return new Promise((resolve) => {
    const w = document.createElement('div'); w.className = 'modal';
    w.innerHTML = `<div class="sheet"><h2>${esc(title)}</h2>${text ? `<p>${esc(text)}</p>` : ''}${value !== undefined ? `<input type="text" value="${esc(value)}">` : ''}<footer><span class="spacer"></span><button class="btn" data-a="no">Cancel</button><button class="btn ${danger ? 'danger' : 'primary'}" data-a="yes">${esc(ok)}</button></footer></div>`;
    document.body.appendChild(w);
    const inp = w.querySelector('input'), close = (v) => { w.remove(); resolve(v); };
    w.querySelector('[data-a="no"]').onclick = () => close(null);
    w.querySelector('[data-a="yes"]').onclick = () => close(inp ? inp.value.trim() : true);
    w.onkeydown = (e) => { if (e.key === 'Enter') close(inp ? inp.value.trim() : true); if (e.key === 'Escape') close(null); };
    (inp || w.querySelector('[data-a="yes"]')).focus(); inp?.select();
  });
}
function menu(x, y, entries) {
  document.querySelector('.menu')?.remove();
  const m = document.createElement('div'); m.className = 'menu';
  for (const e of entries) { const d = document.createElement('div'); if (e === '-') d.className = 'sep'; else if (e.label) { d.className = 'lbl'; d.textContent = e.label; } else { d.textContent = e.text; d.onclick = () => { m.remove(); e.run(); }; } m.appendChild(d); }
  document.body.appendChild(m);
  m.style.left = Math.min(x, innerWidth - m.offsetWidth - 8) + 'px'; m.style.top = Math.min(y, innerHeight - m.offsetHeight - 8) + 'px';
  setTimeout(() => addEventListener('pointerdown', function off(ev) { if (!m.contains(ev.target)) { m.remove(); removeEventListener('pointerdown', off); } }));
}

// ---------------------------------------------------------------- composers (prompt + reference pictures)
const fileToDataUrl = (f) => new Promise((res) => { const r = new FileReader(); r.onload = () => res(r.result); r.readAsDataURL(f); });
const slug = (s) => String(s || 'ref').toLowerCase().replace(/\.[a-z0-9]+$/, '').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40) || 'ref';
function makeComposer({ root, refsEl, textEl }) {
  const C = { refs: [] };
  C.draw = () => {
    refsEl.innerHTML = C.refs.map((r, i) => `<div class="refthumb" data-i="${i}" style="background-image:url('${r.markedUrl || r.dataUrl}')" title="Click to mark up"><button class="x" data-x="${i}">×</button><div class="tag ${r.marks?.length ? 'marked' : ''}">${r.marks?.length ? r.marks.length + ' mark' + (r.marks.length > 1 ? 's' : '') : 'mark up'}</div></div>`).join('');
    refsEl.querySelectorAll('.refthumb').forEach((el) => (el.onclick = async (e) => {
      const i = +el.dataset.i; if (e.target.dataset.x) { C.refs.splice(+e.target.dataset.x, 1); return C.draw(); }
      const out = await openMarkup({ dataUrl: C.refs[i].dataUrl, marks: C.refs[i].marks }); if (out) { C.refs[i].marks = out.marks; C.refs[i].markedUrl = out.markedUrl; C.draw(); }
    }));
  };
  C.add = (name, dataUrl, credit) => { C.refs.push({ name: slug(name), dataUrl, credit, marks: [] }); C.draw(); };
  C.addFiles = async (files) => { for (const f of files) if (f.type.startsWith('image/')) C.add(f.name, await fileToDataUrl(f)); };
  C.payload = () => {
    const refs = [], marks = [];
    for (const r of C.refs) {
      refs.push({ name: r.name, dataUrl: r.dataUrl, credit: r.credit });
      if (r.marks?.length && r.markedUrl) { refs.push({ name: r.name + '_marked', dataUrl: r.markedUrl }); r.marks.forEach((m, i) => marks.push({ file: r.name + '_marked', n: i + 1, label: m.label || '' })); }
    }
    return { refs, marks };
  };
  C.clear = () => { C.refs = []; textEl.value = ''; C.draw(); };
  root.addEventListener('dragover', (e) => { e.preventDefault(); root.classList.add('drag'); });
  root.addEventListener('dragleave', () => root.classList.remove('drag'));
  root.addEventListener('drop', (e) => { e.preventDefault(); root.classList.remove('drag'); C.addFiles(e.dataTransfer.files); });
  textEl.addEventListener('paste', (e) => { const fs = [...e.clipboardData.files]; if (fs.length) { e.preventDefault(); C.addFiles(fs); } });
  return C;
}
let pickTarget = null;
$('filePick').onchange = (e) => { pickTarget?.addFiles(e.target.files); e.target.value = ''; };
const pickFiles = (composer) => { pickTarget = composer; $('filePick').click(); };

// ---------------------------------------------------------------- home
const home = makeComposer({ root: $('hComposer'), refsEl: $('hRefs'), textEl: $('hPrompt') });
$('hAdd').onclick = () => pickFiles(home);
$('hFind').onclick = () => { const f = $('finder'); f.hidden = !f.hidden; $('hFind').classList.toggle('on', !f.hidden); if (!f.hidden) { if (!$('fQuery').value) $('fQuery').value = $('hPrompt').value.trim().split(/[.,\n]/)[0].slice(0, 60); $('fQuery').focus(); } };
$('hRounds').value = localStorage['kiln.rounds'] ?? '2';
$('hRounds').onchange = () => (localStorage['kiln.rounds'] = $('hRounds').value);
$('hPrompt').addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) $('hCreate').click(); });
// Every new request says which style it is in: a batch (reuses that batch's style), a new batch, or a style of its own. Nothing is preselected.
const stylePresets = () => (st.styles || []).map((s) => `<option value="preset:${esc(s.id)}">${esc(s.name)}</option>`).join('');
function drawStyles() {
  const keep = $('hStyle').value, keepB = $('hBatchStyle').value, has = (el, v) => [...el.options].some((o) => o.value === v);
  $('hStyle').innerHTML = `<option value="">Choose a batch or style…</option>${st.batches?.length ? `<optgroup label="Add to a batch">${st.batches.map((b) => `<option value="batch:${esc(b.id)}">${esc(b.name)} (${b.count})</option>`).join('')}</optgroup>` : ''}<option value="new">New batch…</option><optgroup label="This item only">${stylePresets()}<option value="text">Describe a style…</option></optgroup>`;
  $('hBatchStyle').innerHTML = `<option value="">Style for the batch…</option>${stylePresets()}<option value="text">Describe a style…</option>`;
  if (has($('hStyle'), keep)) $('hStyle').value = keep; if (has($('hBatchStyle'), keepB)) $('hBatchStyle').value = keepB;
  syncStyle();
}
function syncStyle() {
  const v = $('hStyle').value, b = $('hBatchStyle').value, isNew = v === 'new', pick = isNew ? b : v, batch = (st.batches || []).find((x) => 'batch:' + x.id === v);
  $('hBatchNew').hidden = !isNew; $('hStyleText').hidden = pick !== 'text'; $('hStyleRow').classList.remove('ask');
  const preset = (st.styles || []).find((s) => 'preset:' + s.id === pick || (batch && s.id === batch.style));
  $('hStyleHint').textContent = batch ? `Same style as the rest of the batch${preset ? ': ' + preset.name : ''}.` : preset ? preset.about : '';
}
$('hStyle').onchange = () => { syncStyle(); if ($('hStyle').value === 'new') $('hBatchName').focus(); }; $('hBatchStyle').onchange = syncStyle;
/** The style choice as the server wants it, or null (with the missing field highlighted). */
function readStyle() {
  const ask = (el, msg) => { $('hStyleRow').classList.add('ask'); $('hStyleHint').textContent = msg; el.focus(); return null; };
  const v = $('hStyle').value; if (!v) return ask($('hStyle'), 'Which style is this in? Pick an existing batch, a new batch, or a style for this item only.');
  if (v.startsWith('batch:')) return { batch: v.slice(6) };
  const out = {}; let pick = v;
  if (v === 'new') { out.newBatch = $('hBatchName').value.trim(); if (!out.newBatch) return ask($('hBatchName'), 'Give the batch a name.'); pick = $('hBatchStyle').value; if (!pick) return ask($('hBatchStyle'), 'Pick the style for this batch.'); }
  if (pick === 'text') { out.text = $('hStyleText').value.trim(); if (!out.text) return ask($('hStyleText'), 'Describe the style.'); } else out.preset = pick.slice(7);
  return out;
}
$('hCreate').onclick = async () => {
  const prompt = $('hPrompt').value.trim(); if (!prompt) return $('hPrompt').focus();
  const style = readStyle(); if (!style) return;
  $('hCreate').disabled = true;
  try {
    const rounds = +$('hRounds').value, job = await api('/api/job', { kind: 'create', prompt, style, folder: $('hFolder').value || null, critic: rounds > 0, rounds, ...home.payload() });
    st.jobs[job.jobId] = job; home.clear(); $('hStyle').value = ''; $('hBatchName').value = ''; $('hBatchStyle').value = ''; $('hStyleText').value = ''; syncStyle(); $('finder').hidden = true; $('hFind').classList.remove('on'); $('fResults').innerHTML = '';
    await refresh(); go(job.id);
  } catch (e) { await dialog({ title: 'Could not start', text: e.message, ok: 'OK' }); }
  $('hCreate').disabled = false;
};
async function runSearch() {
  const q = $('fQuery').value.trim(); if (!q) return;
  $('fInfo').textContent = 'Searching…'; $('fResults').innerHTML = '';
  try {
    const { results, errors } = await api('/api/search?q=' + encodeURIComponent(q));
    $('fInfo').textContent = results.length ? `${results.length} pictures. Click one to add it to your request.${errors.length ? ' (One source did not answer.)' : ''}` : `Nothing found${errors.length ? ': ' + errors.join('; ') : '. Try other words.'}`;
    $('fResults').innerHTML = results.map((r, i) => `<div class="res" data-i="${i}" title="${esc(r.title)} · ${esc(r.license)} · ${esc(r.by)}"><img loading="lazy" src="${esc(r.thumb)}" alt=""><span>${esc(r.source)}${r.license ? ' · ' + esc(r.license) : ''}</span></div>`).join('');
    $('fResults').querySelectorAll('.res').forEach((el) => (el.onclick = async () => {
      if (el.classList.contains('added') || el.classList.contains('busy')) return;
      const r = results[+el.dataset.i]; el.classList.add('busy');
      try { const blob = await (await fetch('/api/pick?url=' + encodeURIComponent(r.thumb))).blob(); if (!blob.type.startsWith('image/')) throw new Error('not an image'); home.add(r.title || q, await fileToDataUrl(blob), { title: r.title, source: r.source, license: r.license, by: r.by, page: r.page }); el.classList.add('added'); }
      catch { $('fInfo').textContent = 'That picture could not be loaded. Try another.'; }
      el.classList.remove('busy');
    }));
  } catch (e) { $('fInfo').textContent = 'Search failed: ' + e.message; }
}
$('fGo').onclick = runSearch;
$('fQuery').addEventListener('keydown', (e) => e.key === 'Enter' && runSearch());

function drawSettings() {
  drawStyles();
  const opts = (sel) => st.models.map(([id, nm]) => `<option value="${id}" ${id === sel ? 'selected' : ''}>${nm}</option>`).join('');
  $('hBuilder').innerHTML = opts(st.config.builderModel); $('hCritic').innerHTML = opts(st.config.criticModel); $('hOversight').checked = !!st.config.oversight;
  const loc = String(st.config.builderModel).startsWith('local:') || String(st.config.criticModel).startsWith('local:');
  $('hAssistWrap').hidden = !loc; $('hAssist').checked = st.config.assisted !== false; $('hLocalHint').hidden = st.models.some((m) => String(m[0]).startsWith('local:'));
  $('hEffort').innerHTML = (st.efforts || []).map(([id, nm]) => `<option value="${id}" ${id === st.config.builderEffort ? 'selected' : ''}>${nm}</option>`).join('');
}
$('hEffort').onchange = async () => { st.config = await api('/api/config', { builderEffort: $('hEffort').value }); };
for (const [id, key] of [['hBuilder', 'builderModel'], ['hCritic', 'criticModel']]) $(id).onchange = async () => { st.config = await api('/api/config', { [key]: $(id).value }); drawSettings(); };
$('hAssist').onchange = async () => { st.config = await api('/api/config', { assisted: $('hAssist').checked }); };
$('hOversight').onchange = async () => { st.config = await api('/api/config', { oversight: $('hOversight').checked }); };
function drawHome() {
  drawSettings();
  const keep = $('hFolder').value;
  $('hFolder').innerHTML = `<option value="">No folder</option>` + st.folders.map((f) => `<option>${esc(f)}</option>`).join(''); $('hFolder').value = st.folders.includes(keep) ? keep : '';
  const mine = st.items.filter((a) => !a.test);
  $('recent').innerHTML = mine.length ? mine.map((a) => {
    const j = jobFor(a.id), thumb = localStorage['kiln.thumb.' + a.id];
    return `<div class="card" data-id="${a.id}"><div class="pic" ${thumb ? `style="background-image:url('${thumb}')"` : ''}></div><div class="cap">${esc(a.title)}<small>${running(j) ? esc(j.label) + '…' : a.report ? `${a.report.tris} triangles${a.versions.length ? ' · v' + a.versions.at(-1).label : ''}` : 'not built'}</small></div></div>`;
  }).join('') : '<p class="hint">Nothing here yet. Describe something above to make your first item.</p>';
  $('recent').querySelectorAll('.card').forEach((el) => (el.onclick = () => go(el.dataset.id)));
}

// ---------------------------------------------------------------- library sidebar
const PROJECTS = { kiln: 'Kiln demos', unassigned: 'Other' };
const PROJECT_ORDER = ['kiln', 'unassigned'];
const projName = (k) => (st.projects || PROJECTS)[k] || k;
function drawTree() {
  const row = (a) => {
    const r = a.report, j = jobFor(a.id), cls = running(j) || st.busy.has(a.id) ? 'busy' : !r ? 'none' : r.errors.length ? 'bad' : r.warnings.length ? 'warn' : '';
    return `<div class="asset ${a.id === st.current ? 'on' : ''}" data-id="${a.id}"><div class="dot ${cls}"></div><div class="nm">${esc(a.title)}</div><button class="more" data-more="${a.id}">⋯</button></div>`;
  };
  // F-625: one collapsible section per project (the exemplars' project rule), folders inside it; tests last. Open/closed is remembered.
  const groups = [...PROJECT_ORDER.map((k) => [k, projName(k), st.items.filter((a) => !a.test && (a.project || 'unassigned') === k)]),
    ...[...new Set(st.items.filter((a) => !a.test && !PROJECT_ORDER.includes(a.project)).map((a) => a.project))].map((k) => [k, projName(k), st.items.filter((a) => !a.test && a.project === k)]),
    ['_tests', 'Tests', st.items.filter((a) => a.test)]];
  let h = '';
  for (const [k, label, list] of groups) {
    if (!list.length) continue;
    const open = (localStorage['kiln.grp.' + k] ?? '0') === '1';
    h += `<div class="grp ${open ? 'open' : ''}" data-grp="${esc(k)}"><span class="chev">${open ? '▾' : '▸'}</span>${esc(label)}<small>${list.length}</small></div>`;
    if (!open) continue;
    for (const f of st.folders) { const inF = list.filter((a) => a.folder === f); if (inF.length) h += `<div class="folder">${esc(f)}<button class="more" data-folder="${esc(f)}">⋯</button></div>` + inF.map(row).join(''); }
    const loose = list.filter((a) => !a.folder || !st.folders.includes(a.folder));
    if (loose.length && loose.length < list.length) h += `<div class="folder">Unfiled</div>`;
    h += loose.map(row).join('');
  }
  const emptyFolders = st.folders.filter((f) => !st.items.some((a) => a.folder === f));
  for (const f of emptyFolders) h += `<div class="folder">${esc(f)}<button class="more" data-folder="${esc(f)}">⋯</button></div>`;
  $('tree').innerHTML = h;
  $('tree').querySelectorAll('[data-grp]').forEach((el) => (el.onclick = () => { const k = 'kiln.grp.' + el.dataset.grp; localStorage[k] = el.classList.contains('open') ? '0' : '1'; drawTree(); }));
  $('tree').querySelectorAll('.asset').forEach((el) => (el.onclick = (e) => {
    const id = el.dataset.id; if (!e.target.dataset.more) return go(id);
    const a = item(id), r = e.target.getBoundingClientRect();
    menu(r.left, r.bottom + 4, [
      { text: 'Rename…', run: () => renameItem(id) },
      { label: 'Move to group' }, ...Object.keys(st.projects || PROJECTS).filter((k) => k !== (a.project || 'unassigned')).map((k) => ({ text: projName(k), run: () => api('/api/item/project', { id, project: k }) })),
      ...(st.folders.length || a.folder ? [{ label: 'Move to folder' }] : []), ...st.folders.filter((f) => f !== a.folder).map((f) => ({ text: f, run: () => api('/api/item/move', { id, folder: f }) })),
      ...(a.folder ? [{ text: 'No folder', run: () => api('/api/item/move', { id, folder: null }) }] : []),
      { text: 'New folder…', run: async () => { const f = await dialog({ title: 'New folder', value: '', ok: 'Create' }); if (f) api('/api/item/move', { id, folder: f }); } },
      '-', { text: 'Delete…', run: () => deleteItem(id) },
    ]);
  }));
  $('tree').querySelectorAll('[data-folder]').forEach((el) => (el.onclick = () => {
    const f = el.dataset.folder, r = el.getBoundingClientRect();
    menu(r.left, r.bottom + 4, [
      { text: 'Rename folder…', run: async () => { const to = await dialog({ title: 'Rename folder', value: f, ok: 'Rename' }); if (to && to !== f) api('/api/folder', { op: 'rename', name: f, to }); } },
      { text: 'Remove folder', run: async () => { if (await dialog({ title: `Remove the folder "${f}"?`, text: 'Its items are kept and become unfiled.', ok: 'Remove' })) api('/api/folder', { op: 'remove', name: f }); } },
    ]);
  }));
}
async function renameItem(id) { const t = await dialog({ title: 'Rename', value: item(id).title, ok: 'Rename' }); if (t) await api('/api/item/rename', { id, title: t }); }
async function deleteItem(id) {
  const a = item(id);
  if (!(await dialog({ title: `Delete "${a.title}"?`, text: `The item and its ${a.versions.length} saved version${a.versions.length === 1 ? '' : 's'} move to Kiln's .trash folder, where they can be recovered by hand.`, ok: 'Delete', danger: true }))) return;
  await api('/api/item/delete', { id }); localStorage.removeItem('kiln.thumb.' + id); if (st.current === id) go(null);
}
$('addFolder').onclick = async () => { const f = await dialog({ title: 'New folder', value: '', ok: 'Create' }); if (f) api('/api/folder', { op: 'add', name: f }); };
$('brand').onclick = $('newBtn').onclick = () => go(null);

// ---------------------------------------------------------------- navigation + stage
function go(id) { const h = id ? '#/item/' + id : '#/'; if (location.hash === h) route(); else location.hash = h; }
addEventListener('hashchange', route);
async function route() {
  const m = location.hash.match(/^#\/item\/(.+)$/), id = m && item(m[1]) ? m[1] : null;
  const changed = id !== st.current;
  st.current = id; $('home').hidden = !!id; $('item').hidden = !id; document.body.classList.toggle('at-home', !id);
  if (changed) { st.viewN = null; st.compareN = null; st.buildError = null; stopReplay(); closePop(); st.following = []; stage.follow([]); }
  if (changed && id) { const a = item(id); localStorage['kiln.grp.' + (a.test ? '_tests' : a.project || 'unassigned')] = '1'; }   // the open item's group is shown open
  drawTree();
  if (!id) return drawHome();
  if (changed) await loadStage(false);
  drawItem();
}
async function loadStage(keepView) {
  const a = item(); if (!a) return;
  const v = st.viewN ? a.versions.find((x) => x.n === st.viewN) : null, base = v ? `/kiln-version/${a.id}/v${String(v.n).padStart(3, '0')}/` : null;
  const cmp = st.compareN ? a.versions.find((x) => x.n === st.compareN) : null;
  await stage.load({ glb: v ? base + 'model.glb' : a.glb, ref: cmp ? `/kiln-version/${a.id}/v${String(cmp.n).padStart(3, '0')}/model.glb` : a.ref, timeline: v ? base + 'timeline.json' : a.timeline, keepView });
  for (const b of document.querySelectorAll('#mode button')) { b.disabled = !stage.hasRef; b.title = stage.hasRef ? '' : 'This item has no reference model to compare with'; }
  $('mode').classList.toggle('off', !stage.hasRef);
  $('fxBtn').hidden = !stage.hasFx; $('replayBtn').hidden = !stage.timeline;
  $('varBtn').hidden = !a.contract?.options?.length || !!v; $('moveBtn').hidden = !stage.jointNames.length; $('moveBtn').classList.toggle('on', stage.demoOn);
  $('breakBtn').hidden = !a.glb || !!v; if ($('breakBtn').hidden) setBreaking(false); else drawBreak();
  $('empty').hidden = !!(v || a.glb); $('empty').textContent = running(jobFor(a.id)) ? 'Kiln is working on this. The model appears here as soon as the first build finishes.' : 'Not built yet.';
  drawLabels();
  if (st.replay && !st.rp) { if (stage.timeline) { drawCode(); setStep(0); } else stopReplay(); }
  if (!v && a.glb) setTimeout(() => { if (st.current === a.id && !st.replay) { try { localStorage['kiln.thumb.' + a.id] = stage.thumbnail(); } catch { /* storage full */ } } }, 700);
}
function drawLabels() {
  if (st.replay) { stage.setTags({}); return ($('labels').innerHTML = ''); }
  const mode = document.querySelector('#mode .on')?.dataset.m;
  const cmp = st.compareN && item()?.versions.find((x) => x.n === st.compareN), other = cmp ? `${cmp.draft ? 'draft ' : 'v'}${cmp.label}` : 'reference', mine = cmp ? 'this version' : 'ours';
  stage.setTags(stage.hasRef ? { ours: mine, ref: other } : {});
  $('labels').innerHTML = stage.hasRef && mode === 'overlay' ? `<span>solid: ${mine} · ghost: ${other}</span>` : '';
}
for (const b of document.querySelectorAll('#mode button')) b.onclick = () => { document.querySelectorAll('#mode button').forEach((x) => x.classList.toggle('on', x === b)); stage.setMode(b.dataset.m); drawLabels(); };
const toggle = (id, fn) => ($(id).onclick = () => { const on = $(id).classList.toggle('on'); fn(on); });
toggle('wire', (v) => stage.setWire(v)); toggle('spin', (v) => stage.setSpin(v)); toggle('fxBtn', (v) => stage.setFx(v));
$('homeView').onclick = () => stage.resetView();
const setStatus = (t) => ($('status').textContent = t);

// ---------------------------------------------------------------- breakable items
// The Break button opens a bar: make the item breakable (material, how many pieces), then click the model to hit it.
function setBreaking(on) { st.breaking = !!on; $('breakBtn').classList.toggle('on', st.breaking); $('breakBar').hidden = !st.breaking; $('c').classList.toggle('breaking', st.breaking && stage.canBreak); if (on) { closePop(); drawBreak(); } }
function drawBreak(msg) {
  const a = item(); if (!a || !st.breaking) return;
  const b = a.contract?.breakable, can = !!b && stage.canBreak;
  $('brkPlay').hidden = !can; $('brkOff').hidden = !b; $('brkApply').textContent = b ? 'Rebuild pieces' : 'Make breakable';
  if (b && !st.brkTouched) { $('brkMat').value = b.material; $('brkN').value = b.asked ?? b.pieces; }
  $('brkNv').textContent = $('brkN').value; $('c').classList.toggle('breaking', can);
  $('brkInfo').textContent = msg || (can ? `${b.pieces} pieces, ${b.cracks} cracks. Click the model to hit it.` : b ? 'Rebuilding…' : 'Not breakable yet.');
}
$('breakBtn').onclick = () => setBreaking(!st.breaking);
for (const btn of document.querySelectorAll('#brkForce button')) btn.onclick = () => document.querySelectorAll('#brkForce button').forEach((x) => x.classList.toggle('on', x === btn));
$('brkN').oninput = () => { st.brkTouched = true; $('brkNv').textContent = $('brkN').value; };
$('brkMat').onchange = () => { st.brkTouched = true; };
$('brkAll').onclick = () => { const r = stage.shatter(); drawBreak(r ? `Shattered: ${r.pieces} pieces. Physics: ${stage.physics}.` : null); };
$('brkFix').onclick = () => { stage.repair(); drawBreak(); };
async function saveBreak(on) {
  const a = item(); if (!a) return;
  $('brkInfo').textContent = on ? 'Cutting it into pieces…' : 'Turning it off…'; st.brkTouched = false;
  try { const r = await api('/api/breakable', { id: a.id, on, material: $('brkMat').value, pieces: +$('brkN').value }); if (!r.ok) drawBreak('That did not build. See the note at the top.'); }
  catch (e) { drawBreak(e.message); }
}
$('brkApply').onclick = () => saveBreak(true);
$('brkOff').onclick = () => saveBreak(false);

// ---------------------------------------------------------------- build replay + time-lapse
$('replayBtn').onclick = () => (st.replay ? stopReplay() : startReplay());
/**
 * The replay runs the item's whole history: the first version is built line by line, then each later
 * version appears in turn, up to the version you are viewing (or the latest).
 */
const vBase = (a, n) => `/kiln-version/${a.id}/v${String(n).padStart(3, '0')}/`, vName = (v) => (v.draft ? `draft ${v.label}` : `v${v.label}`);
async function rpShow(k) {                              // put version k of the sequence on the stage
  const a = item(), rp = st.rp; if (!rp || rp.k === k) return;
  rp.k = k; rp.loading = true;
  await stage.load({ glb: vBase(a, rp.seq[k].n) + 'model.glb', timeline: vBase(a, rp.seq[k].n) + 'timeline.json', keepView: true });
  rp.loading = false; if (!st.replay) return;
  stage.setSolo(true); if (stage.timeline) drawCode(); else $('code').hidden = true;
}
async function startReplay() {
  const a = item(); if (!a || !stage.timeline) return;
  const upTo = st.viewN || a.versions.at(-1)?.n, seq = a.versions.filter((v) => v.n <= upTo);
  st.replay = true; $('replayBtn').classList.add('on'); closePop(); stage.setSolo(true); st.stepI = 0;
  st.rp = seq.length > 1 ? { seq, k: -1, n0: 0 } : null;
  if (st.rp) { await rpShow(0); st.rp.n0 = stage.timeline?.states.length || 0; } else drawCode();
  drawLabels(); drawDock(); setStep(0); play();
}
async function stopReplay() {
  pause(); const had = st.rp; st.replay = false; st.rp = null; $('replayBtn').classList.remove('on'); $('code').hidden = true; stage.setStep(-1); stage.setSolo(false);
  if (st.current) { if (had) await loadStage(true); drawLabels(); drawDock(); }
}
function drawCode() {
  const tl = stage.timeline, lines = new Set(tl.states.map((s) => s.line));
  $('code').hidden = false;
  $('code').innerHTML = tl.source.map((l, i) => `<div data-l="${i + 1}" class="${lines.has(i + 1) ? 'step' : ''}"><i>${i + 1}</i>${esc(l) || ' '}</div>`).join('');
  $('code').querySelectorAll('.step').forEach((el) => (el.onclick = () => { pause(); setStep(tl.states.findLastIndex((s) => s.line === +el.dataset.l)); }));
}
async function setStep(i) {
  const rp = st.rp;
  if (rp) {                                              // steps past the first version's build are whole versions
    i = Math.max(0, Math.min(rp.n0 + rp.seq.length - 1, i)); st.stepI = i;
    const k = Math.max(0, i - rp.n0); await rpShow(k); if (!st.replay) return;
    const s = $('rpSlider'), v = rp.seq[k];
    if (k > 0) { stage.setStep(-1); $('code').querySelectorAll('.on').forEach((e) => e.classList.remove('on')); if (s) { s.max = rp.n0 + rp.seq.length - 1; s.value = i; $('rpLabel').textContent = `${vName(v)} of ${vName(rp.seq.at(-1))} · ${(v.note || '').slice(0, 60)}`; } return; }
  }
  const tl = stage.timeline; if (!tl) return;
  i = Math.max(0, Math.min(tl.states.length, i)); st.stepI = i; stage.setStep(i);
  const line = i < tl.states.length ? tl.states[i].line : null;
  $('code').querySelectorAll('.on').forEach((e) => e.classList.remove('on'));
  const el = line && $('code').querySelector(`[data-l="${line}"]`); if (el) { el.classList.add('on'); el.scrollIntoView({ block: 'center', behavior: 'smooth' }); }
  const s = $('rpSlider'); if (s) { if (rp) s.max = rp.n0 + rp.seq.length - 1; s.value = i; $('rpLabel').textContent = (rp ? vName(rp.seq[0]) + ' · ' : '') + (i < tl.states.length ? `step ${i + 1} of ${tl.states.length}${line ? ' · line ' + line : ''}` : rp ? 'built' : 'Finished'); }
}
function play() {
  pause(); const n0 = st.rp ? st.rp.n0 : stage.timeline.states.length, end = () => (st.rp ? st.rp.n0 + st.rp.seq.length - 1 : n0);
  if (st.stepI >= end()) setStep(0);
  const tick = async () => { if (st.stepI >= end()) return pause(); await setStep(st.stepI + 1); if (st.playing) st.playing = setTimeout(tick, st.stepI >= n0 ? 1500 : Math.max(250, Math.min(800, 8000 / Math.max(1, n0)))); };
  st.playing = setTimeout(tick, 400); const b = $('rpPlay'); if (b) b.textContent = 'Pause';
}
function pause() { clearTimeout(st.playing); st.playing = null; const b = $('rpPlay'); if (b) b.textContent = 'Play'; }
/** Export the replay as an MP4: the whole history with the turntable on, ending on the finished model and its variants. Rendered by the app in the background. */
async function recordTimelapse() {
  const a = item(); st.videoJob = { id: a.id, progress: 0 }; drawVideoBtn();
  await api('/api/replay-video', { id: a.id, upto: st.viewN || undefined });
}
function drawVideoBtn() {
  const b = $('rpRec'), v = st.videoJob; if (!b) return;
  const mine = v && v.id === st.current; b.disabled = !!mine && !v.done;
  b.textContent = mine && !v.done ? `Exporting video ${Math.round((v.progress || 0) * 100)}%` : 'Export MP4';
}
function onReplayVideo(m) {
  if (!m.done) { st.videoJob = { id: m.id, progress: m.progress }; return drawVideoBtn(); }
  st.videoJob = null; drawVideoBtn();
  if (!m.ok) return dialog({ title: 'Could not export the video', text: 'The video needs ffmpeg installed and Chrome available. Check both and try again.' });
  const link = document.createElement('a'); link.href = m.url + '?t=' + Date.now(); link.download = `${st.items.find((x) => x.id === m.id)?.title || m.id} build replay.mp4`; link.click(); setStatus('video saved');
}

// ---------------------------------------------------------------- dock: job progress, replay bar, edit box
let edit = null;
const fmtTok = (n) => (n >= 1e6 ? (n / 1e6).toFixed(2) + 'M' : n >= 1e3 ? Math.round(n / 1e3) + 'k' : String(n || 0));
const usageLine = (u, cost) => [u && u.local ? `${fmtTok(u.local)} local tokens (free)` : '', u && u.input + u.cacheWrite + u.cacheRead + u.output ? `${fmtTok(u.input + u.cacheWrite)} new · ${fmtTok(u.cacheRead)} re-read · ${fmtTok(u.output)} written${cost ? ` · ≈ $${cost.toFixed(2)} at API prices` : ''}` : ''].filter(Boolean).join(' · ');
const modelName = (id) => (st.models.find((m) => m[0] === id) || [0, id])[1];
const clock = (ms) => { const s = Math.round(ms / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
/** Seconds left in an active stage: the server's rule (server/agent.js stageLeft). Past its estimate, from past jobs whose stage ran at least this long. */
function stageLeft(x, el) {
  if (el < x.expect) return Math.max(x.expect * 0.08, x.expect - el);
  const longer = (x.hist || []).filter((v) => v > el);
  return Math.max(30, longer.length ? longer[Math.floor(longer.length / 2)] - el : el * 0.5);
}
/** Same sum as the server's, recomputed here so the bar moves between events. `over`: the active stage has run past its estimate. */
function progressOf(j) {
  let done = 0, total = 0, left = 0, over = false;
  for (const x of j.stages || []) {
    if (x.state === 'skipped') continue;
    const w = x.expect * (x.maybe && x.state === 'pending' ? 0.6 : 1); total += w;
    if (x.state === 'done') done += w;
    else if (x.state === 'active') { const el = (Date.now() - x.started) / 1000; done += w * Math.min(0.95, el / x.expect); left += stageLeft(x, el); over ||= el >= x.expect; }
    else left += w;
  }
  return { fraction: j.ended ? 1 : Math.min(0.99, done / (total || 1)), secondsLeft: j.ended ? 0 : Math.round(left), over };
}
const mins = (s) => (s > 75 ? `${Math.round(s / 60)} min` : 'a minute');
function jobHead(j) {
  const pr = progressOf(j), waiting = j.status === 'awaiting';
  // F-622: an honest estimate. Past the stage's usual time it says so and re-estimates from the time spent.
  const eta = j.ended ? '' : waiting ? 'waiting for you' : pr.over ? `taking longer than usual · ~${mins(pr.secondsLeft)} more` : pr.secondsLeft > 75 ? `about ${mins(pr.secondsLeft)} left` : 'under a minute left';
  return { pct: Math.round(pr.fraction * 100), text: `${clock((j.ended || Date.now()) - j.started)}${eta ? ' · ' + eta : ''}${j.reviews.length ? ' · score ' + j.reviews.map((r) => r.score).join(' → ') : ''}${j.version ? ' · saved as v' + j.version : ''}` };
}
/** Claude Code-style thinking line: a live title that changes with what the model is thinking about; click to show or hide the full stream. */
const thinkOf = (j) => st.think[j.jobId] || j.think || null;
function thinkRow(j) {
  const k = thinkOf(j); if (!k?.title) return '';
  const live = running(j) && j.status !== 'awaiting';
  return `<div class="think ${live ? 'live' : ''}" id="jThink" title="${st.thinkOpen ? 'Hide' : 'Show'} the thinking"><span class="tk">✻</span><span class="tt" id="jThinkT">${esc(k.title)}${live ? '…' : ''}</span><span class="chev">${st.thinkOpen ? '▾' : '▸'}</span></div>`
    + (st.thinkOpen ? `<div class="thinkbody" id="jThinkB">${esc(k.text)}</div>` : '');
}
/**
 * F-620 follow the builder: the parts named by the builder's newest thinking title, note or edit get a faint outline on
 * the stage. An edit counts the part names quoted in its new code; a title or note is matched as fixes are (partsInFix).
 * The outline stays on those parts until a newer line names others, and goes when the stage changes, the job waits for
 * you or ends. Nothing is outlined when nothing names a part.
 */
const followKey = {};
function followBuilder() {
  const a = item(), j = a && jobFor(a.id), live = running(j) && j.status !== 'awaiting' && !st.viewN && !st.replay;
  if (!live) { if (st.following?.length) { st.following = []; stage.follow([]); } return; }
  const names = stage.partNames(), stageKey = j.stages?.find((x) => x.state === 'active')?.key || '';
  const k = thinkOf(j), note = [...j.log].reverse().find((l) => l.kind === 'builder');
  if (k?.title && followKey[j.jobId]?.title !== k.title) followKey[j.jobId] = { title: k.title, t: Date.now() };
  const quoted = (text) => names.filter((n) => new RegExp(`['"\`]${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}['"\`]`).test(text));
  const sources = [k?.title && { t: followKey[j.jobId]?.t || 0, hit: () => partsInFix(k.title, names) }, note && { t: note.t, hit: () => partsInFix(note.text.split('\n')[0], names) },
    j.lastEdit && { t: j.lastEdit.t, hit: () => quoted(j.lastEdit.text) }].filter(Boolean).sort((x, y) => y.t - x.t);
  const prev = st.followFor === j.jobId + '/' + stageKey ? st.following || [] : [];
  let want = prev;
  for (const s of sources) { const h = s.hit(); if (h.length) { want = h.length > 8 ? prev : h; break; } }   // a line naming most of the model is not a focus
  st.followFor = j.jobId + '/' + stageKey;
  if (want.join() !== (st.following || []).join()) { st.following = want; stage.follow(want); }
}
function updateThink(t) {
  st.think[t.jobId] = t; followBuilder();
  const j = st.current && jobFor(st.current); if (!j || j.jobId !== t.jobId) return;
  if (!$('jThink')) return drawDock();
  $('jThinkT').textContent = t.title + (running(j) && j.status !== 'awaiting' ? '…' : '');
  const b = $('jThinkB'); if (b) { const atEnd = b.scrollHeight - b.scrollTop - b.clientHeight < 30; b.textContent = t.text; if (atEnd) b.scrollTop = b.scrollHeight; }
}
// ---------------------------------------------------------------- options, variants and moving parts
const SW = { red: '#c8372d', teal: '#2a9d8f', yellow: '#e9b824', blue: '#3a6fd8', cream: '#efe6cf', purple: '#7a3fb5', green: '#4caf50', orange: '#e8862e', navy: '#27336b', black: '#222', white: '#f4f4f4', pink: '#e87aa4', crimson: '#a31f2b', grey: '#8a8f96' };
const optsFor = (a, part) => (a?.contract?.options || []).filter((o) => !part || o.on.includes(part));
const fmtVal = (v) => (typeof v === 'number' ? String(+v.toFixed(3)) : String(v).replace(/_/g, ' '));
/** A range with four or fewer steps (a band count of 2 or 3) is shown as buttons, like a choice. */
const stepsOf = (o) => { if (o.choices) return o.choices; const n = Math.round((o.max - o.min) / (o.step || 1)) + 1; return n <= 4 ? Array.from({ length: n }, (_, i) => +(o.min + i * (o.step || 1)).toFixed(4)) : null; };
function optionControls(list, { pictures = false } = {}) {
  return list.map((o0) => ({ ...o0, choices: stepsOf(o0) })).map((o) => `<div class="opt" data-opt="${esc(o.key)}"><div class="optl"><span>${esc(o.label)}</span><small id="ov_${esc(o.key)}">${esc(fmtVal(o.value))}</small></div>` + (o.choices
    ? `<div class="chips">${o.choices.map((c) => `<button class="chip ${SW[c] && !pictures ? 'sw' : ''} ${String(c) === String(o.value) ? 'on' : ''}" data-choice="${esc(String(c))}">${pictures ? '<img>' : SW[c] ? `<i style="background:${SW[c]}"></i>` : ''}<span>${esc(fmtVal(c))}</span></button>`).join('')}</div>`
    : `<input type="range" data-range min="${o.min}" max="${o.max}" step="${o.step}" value="${o.value}">`) + '</div>').join('');
}
let optTimer = null;
async function setOptions(values, extra = {}) {
  const a = item(); if (!a) return; setStatus('rebuilding…');
  const r = await api('/api/options', { id: a.id, values, ...extra }); if (!r.ok) setStatus('build failed');
  return r;
}
function bindOptions(root, a, { pictures = false } = {}) {
  root.querySelectorAll('.opt').forEach((el) => {
    const o = optsFor(a).find((x) => x.key === el.dataset.opt); if (!o) return;
    el.onmouseenter = () => stage.highlight(o.on); el.onmouseleave = () => stage.highlight(null);
    // every change is saved as a version, so you can compare before and after (a slider saves when you let go)
    const saved = (v) => ({ save: true, note: `${o.label}: ${fmtVal(v)}` });
    el.querySelectorAll('[data-choice]').forEach((b) => (b.onclick = () => { el.querySelectorAll('.chip').forEach((x) => x.classList.toggle('on', x === b)); setOptions({ [o.key]: b.dataset.choice }, saved(b.dataset.choice)); }));
    const rg = el.querySelector('[data-range]');
    if (rg) { rg.oninput = () => { $('ov_' + o.key).textContent = fmtVal(+rg.value); clearTimeout(optTimer); optTimer = setTimeout(() => setOptions({ [o.key]: +rg.value }), 180); }; rg.onchange = () => { clearTimeout(optTimer); setOptions({ [o.key]: +rg.value }, saved(+rg.value)); }; }
    if (pictures && stepsOf(o)) choicePictures(a, { ...o, choices: stepsOf(o) }, el);
  });
}
/** Pictures of what each choice of an option looks like, zoomed on the parts it changes. Built once per combination of the other options. */
const choiceCache = {};
async function choicePictures(a, o, el) {
  const others = optsFor(a).filter((x) => x.key !== o.key).map((x) => x.value).join('|'), key = `${a.id}/${o.key}/${others}`;
  const show = (urls) => el.querySelectorAll('[data-choice] img').forEach((img, i) => urls[i] && (img.src = urls[i]));
  if (choiceCache[key]) return show(await choiceCache[key]);
  choiceCache[key] = (async () => {
    const r = await api('/api/choices', { id: a.id, option: o.key }); if (!r.ok) return [];
    const az = viewFor(a.contract, o.on), urls = [];
    for (const v of r.list) urls.push(await thumb(v.glb, { w: 184, h: 136, focus: o.on, az }));
    return urls;
  })();
  show(await choiceCache[key]); placePop();
}
function placePop() { const pop = $('pop'); if (pop.hidden) return; const H = $('stagewrap').clientHeight; pop.style.top = Math.max(8, Math.min(H - pop.offsetHeight - 8, parseFloat(pop.style.top) || 8)) + 'px'; }
async function openVariants(seed) {
  const a = item(), box = $('variants'); if (!a) return;
  box.hidden = false; closePop();
  box.innerHTML = `<div class="vhead"><div class="spin"></div><b>Building 6 variants from this item's options…</b><button class="x" id="vClose">×</button></div>`;
  $('vClose').onclick = () => (box.hidden = true);
  const r = await api('/api/variants', { id: a.id, n: 6, seed });
  if (box.hidden) return;
  if (!r.ok) { box.innerHTML = `<div class="vhead"><b>Could not build variants</b><button class="x" id="vClose">×</button></div><pre class="hint">${esc((r.log || '').slice(0, 600))}</pre>`; $('vClose').onclick = () => (box.hidden = true); return; }
  box.innerHTML = `<div class="vhead"><b>Pick a variant</b><span class="hint">same code, different options · no AI used</span><button class="btn small" id="vShuffle">Shuffle</button><button class="x" id="vClose">×</button></div><div class="vgrid">${r.list.map((v, i) => `<button class="vcard" data-v="${i}" style="animation-delay:${i * 70}ms"><img><small>${Object.entries(v.values).map(([k, x]) => esc(fmtVal(x))).join(' · ')}</small></button>`).join('')}</div>`;
  $('vClose').onclick = () => (box.hidden = true); $('vShuffle').onclick = () => openVariants(Math.floor(Math.random() * 1e5));
  box.querySelectorAll('.vcard').forEach((c, i) => (c.onclick = async () => { box.hidden = true; await setOptions(r.list[i].values, { save: true, note: `Chose variant: ${Object.values(r.list[i].values).map(fmtVal).join(', ')}` }); }));
  for (const [i, v] of r.list.entries()) { const url = await thumb(v.glb, { w: 330, h: 240 }); const img = box.querySelector(`[data-v="${i}"] img`); if (img) img.src = url; }
}
$('varBtn').onclick = () => ($('variants').hidden ? openVariants() : ($('variants').hidden = true));
$('moveBtn').onclick = () => { stage.demoJoints(!stage.demoOn); $('moveBtn').classList.toggle('on', stage.demoOn); };

function drawDock() {
  const a = item(); if (!a) return;
  const j = jobFor(a.id), dock = $('dock'), keepText = $('eText')?.value || '', hadFocus = document.activeElement === $('eText');
  if (j?.awaiting && $('dApprove')?.dataset.key === j.jobId + ':' + j.awaiting.round) return;      // don't wipe a decision being made
  let h = '';
  if (st.buildError) h += `<div class="err">${esc(st.buildError)}</div>`;
  if (j && (running(j) || !st.dismissed.has(j.jobId))) {
    const hd = jobHead(j), icon = (x) => (x === 'done' ? '✓' : x === 'active' ? '<span class="spin"></span>' : x === 'skipped' ? '–' : '○');
    // details are open while it works, folded while it waits for you or once it has ended (unless you choose otherwise)
    const openNow = st.jobOpen[j.jobId] ?? (running(j) && j.status !== 'awaiting');
    const steps = j.stages.map((x) => `<div class="st ${x.state}"><i>${icon(x.state)}</i><span>${esc(x.label)}</span></div>` + (x.state === 'active' ? j.plan.map((p) => `<div class="st sub ${p.done ? 'done' : ''}"><i>${p.done ? '✓' : '○'}</i><span>${esc(p.text)}</span></div>`).join('') : '')).join('');
    const lines = []; for (const l of j.log.slice(-120)) { const last = lines.at(-1); if (last && last.kind === l.kind && last.text === l.text) last.n++; else lines.push({ ...l, n: 1 }); }
    const active = j.stages.find((x) => x.state === 'active'), lastLine = j.log.at(-1)?.text.split('\n')[0] || '';
    h += `<div class="dockcard job"><div class="head">${running(j) && j.status !== 'awaiting' ? '<div class="spin"></div>' : ''}<b>${esc(j.label)}</b><span class="hint" id="jMeta">${hd.text}</span><span class="spacer"></span>
      <button class="btn small" id="jToggle">${openNow ? 'Hide details' : 'Details'}</button>${running(j) ? '<button class="btn small danger" id="jCancel">Stop</button>' : '<button class="btn small" id="jClose">Dismiss</button>'}</div>
      <div class="pbar"><i id="jBar" style="width:${hd.pct}%"></i><span id="jPct">${hd.pct}%</span></div>
      ${thinkRow(j)}
      ${openNow ? `<div class="steps">${steps}</div>${lines.filter((l) => l.kind === 'error').slice(-2).map((l) => `<div class="hint err1">${esc(l.text)}</div>`).join('')}
        <div class="hint tok">${[usageLine(j.usage, j.cost), `${modelName(j.models.builder)} builds${j.rounds ? ', ' + modelName(j.models.critic) + ' reviews' : ''}`, j.builds ? `${j.builds} build${j.builds > 1 ? 's' : ''}` : '', j.handoffs?.length ? 'handed to Claude: ' + [...new Set(j.handoffs)].join(', ') : ''].filter(Boolean).join(' · ')}</div>`
      : `${j.ended ? changesHtml(j.reviews.find((r) => r.final)?.changes) : ''}<div class="hint one">${j.ended ? esc((j.summary || j.error || '').split('\n').filter((l) => l.trim() && !/^\s*(STEP|DONE)\s+\d+/i.test(l)).join(' ')) : j.status === 'awaiting' ? 'Paused until you answer the review below.' : esc(active ? active.label : '')}</div>`}</div>`;
    if (j.awaiting) {
      const r = j.awaiting.review;
      h += `<div class="dockcard decide"><div class="head"><b>Review ${j.awaiting.round}: ${r.score} / 100</b><span class="hint clamp" title="${esc(r.summary)}">${esc(r.summary)}</span></div>
        <div class="fixes2">${r.fixes.map((f, i) => `<label class="fix" title="${esc(f)}"><input type="checkbox" checked data-fix="${i}"><span class="clamp">${esc(f)}</span></label>`).join('')}</div>
        ${a.refs.length ? `<div class="drefs"><div class="hint">References for the next revision</div><div class="drow">${a.refs.map((f) => `<label class="dref" title="${esc(f.file)}"><span class="pic" style="background-image:url('${f.url}')"></span><input type="checkbox" checked data-dref="${esc(f.file)}"><span class="sw"></span></label>`).join('')}</div>
          <div class="seg" id="dRefMode">${[['stick', 'Stick to the references', 'The builder treats the pictures as the target and corrects differences'], ['balanced', 'Balanced', 'Proportions and identity from the references, details its own (as before)'], ['own', 'Use your own judgement', 'The pictures are not shown again; it works from the written goal and the review']].map(([k, t, tip]) => `<button class="${k === 'balanced' ? 'on' : ''}" data-rmode="${k}" title="${esc(tip)}">${t}</button>`).join('')}</div></div>` : ''}
        <div class="acts"><input type="text" id="dNote" placeholder="Add your own instruction (optional)"><button class="btn" id="dAccept">Accept as it is</button><button class="btn primary" id="dApprove" data-key="${j.jobId}:${j.awaiting.round}">Approve ticked fixes</button></div>
        <div class="hint" style="margin-top:6px">Or tick fixes and add your own in the Review panel on the right, then press Apply there.</div></div>`;
    }
  }
  if (st.replay && (stage.timeline || st.rp)) {
    const n = st.rp ? st.rp.n0 + st.rp.seq.length - 1 : stage.timeline.states.length;
    h += `<div class="dockcard replay"><button class="btn small" id="rpPrev">◀</button><button class="btn small" id="rpPlay">${st.playing ? 'Pause' : 'Play'}</button><button class="btn small" id="rpNext">▶</button><input type="range" id="rpSlider" min="0" max="${n}" value="${st.stepI || 0}"><span class="hint" id="rpLabel" style="min-width:150px"></span><button class="btn small primary" id="rpRec">Export MP4</button></div>`;
  } else if (!running(j)) {
    const open = a.notes.filter((n) => !n.done).length;
    h += `<div class="dockcard edit" id="eCard"><div class="refs" id="eRefs"></div><textarea id="eText" placeholder="Ask for changes: e.g. make the blade longer and give the gem a smouldering fire"></textarea>
      <button class="btn" id="eAdd" title="Add a reference picture">Add image</button><span class="grow"></span>${open ? `<label class="hint" style="display:flex;gap:5px;align-items:center"><input type="checkbox" id="eNotes" checked>include ${open} note${open > 1 ? 's' : ''}</label>` : ''}<button class="btn primary" id="eSend">Make next version</button></div>`;
  }
  dock.innerHTML = h;
  stage.setInset(dock.offsetHeight + 12);
  if ($('jLog')) $('jLog').scrollTop = $('jLog').scrollHeight;
  if ($('jThinkB')) $('jThinkB').scrollTop = $('jThinkB').scrollHeight;
  if ($('jThink')) $('jThink').onclick = () => { st.thinkOpen = !st.thinkOpen; if ($('dApprove')) $('dApprove').dataset.key = ''; drawDock(); };
  if ($('jToggle')) $('jToggle').onclick = () => { st.jobOpen[j.jobId] = !(st.jobOpen[j.jobId] ?? (running(j) && j.status !== 'awaiting')); if ($('dApprove')) $('dApprove').dataset.key = ''; drawDock(); };
  if ($('jCancel')) $('jCancel').onclick = () => api('/api/job/cancel', { jobId: j.jobId });
  if ($('jClose')) $('jClose').onclick = () => { st.dismissed.add(j.jobId); drawDock(); };
  dock.querySelectorAll('.decide .fix').forEach((el, i) => { const hitNames = partsInFix(j?.awaiting?.review?.fixes?.[i] || '', stage.partNames()); el.onmouseenter = () => stage.highlight(hitNames); el.onmouseleave = () => stage.highlight(null); });
  dock.querySelectorAll('.clamp').forEach((el) => (el.onclick = (e) => { if (e.target.tagName !== 'INPUT') { el.classList.toggle('full'); if (el.closest('label')) e.preventDefault(); } }));
  if ($('dApprove')) {
    dock.querySelectorAll('[data-rmode]').forEach((b) => (b.onclick = () => { dock.querySelectorAll('[data-rmode]').forEach((x) => x.classList.toggle('on', x === b)); dock.querySelectorAll('.dref').forEach((x) => x.classList.toggle('dim', b.dataset.rmode === 'own')); }));
    const send = (action) => api('/api/job/decision', { jobId: j.jobId, action, note: $('dNote').value.trim(), fixes: [...dock.querySelectorAll('[data-fix]')].filter((c) => c.checked).map((c) => j.awaiting.review.fixes[+c.dataset.fix]), ...refDecision() });
    $('dApprove').onclick = () => { send('revise'); $('dApprove').dataset.key = ''; }; $('dAccept').onclick = () => { send('accept'); $('dApprove').dataset.key = ''; };
  }
  if ($('rpSlider')) {
    $('rpSlider').oninput = (e) => { pause(); setStep(+e.target.value); };
    $('rpPrev').onclick = () => { pause(); setStep(st.stepI - 1); }; $('rpNext').onclick = () => { pause(); setStep(st.stepI + 1); };
    $('rpPlay').onclick = () => (st.playing ? pause() : play()); $('rpRec').onclick = recordTimelapse; drawVideoBtn(); setStep(st.stepI || 0);
  }
  if ($('eCard')) {
    const refs = edit?.id === a.id ? edit.refs : [];
    edit = makeComposer({ root: $('eCard'), refsEl: $('eRefs'), textEl: $('eText') }); edit.id = a.id; edit.refs = refs; edit.draw(); $('eText').value = keepText; if (hadFocus) $('eText').focus();
    $('eAdd').onclick = () => pickFiles(edit);
    $('eText').addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) $('eSend').click(); });
    $('eSend').onclick = () => sendEdit($('eText').value.trim(), $('eNotes')?.checked);
  }
}
/** F-626: the reference choice on the decision card (nothing when the item has no references). */
const refDecision = () => (document.querySelector('[data-rmode]') ? { refMode: document.querySelector('[data-rmode].on')?.dataset.rmode || 'balanced', refsOff: [...document.querySelectorAll('[data-dref]')].filter((c) => !c.checked).map((c) => c.dataset.dref) } : {});
async function sendEdit(prompt, useNotes) {
  const a = item(), open = a.notes.filter((n) => !n.done).length;
  if (!prompt && !(useNotes && open)) return $('eText')?.focus();
  try {
    const rounds = +(localStorage['kiln.rounds'] ?? 2), job = await api('/api/job', { kind: 'edit', id: a.id, prompt, useNotes: !!useNotes, critic: rounds > 0, rounds: Math.min(rounds, 1), ...(edit?.payload() || {}) });
    st.jobs[job.jobId] = job; if (edit) edit.refs = []; if ($('eText')) $('eText').value = ''; st.viewN = null; drawItem(); drawTree();
  } catch (e) { await dialog({ title: 'Could not start', text: e.message }); }
}

// ---------------------------------------------------------------- which parts a fix is about
/** "wheels: enlarge..." -> the parts named wheel_fl, wheel_fr... Matches the text before the colon first, then any part named in the text. */
function partsInFix(text, names) {
  const norm = (w) => w.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const sing = (w) => w.replace(/(ies)$/, 'y').replace(/(ches|shes|xes|ses)$/, (m) => m.slice(0, -2)).replace(/s$/, '');
  const head = text.includes(':') ? text.split(':')[0] : '';
  const refs = norm(head).split(/\s*(?:\band\b|,|&|\/)\s*/).map((r) => r.trim()).filter(Boolean);
  const keyOf = (n) => norm(n.replace(/_/g, ' '));
  const hit = (ref) => names.filter((n) => { const k = keyOf(n), r = sing(ref); return k === ref || k === r || k.startsWith(r) || r.startsWith(k) || k.split(' ').some((w) => sing(w) === r) || (r.includes(' ') && r.split(' ').every((w) => k.includes(sing(w)))); });
  let found = [...new Set(refs.flatMap(hit))];
  if (!found.length) { const words = new Set(norm(text).split(' ').map(sing)); found = names.filter((n) => keyOf(n).split(' ').some((w) => w.length > 2 && words.has(sing(w)))); }
  return found;
}

// ---------------------------------------------------------------- right panel
const FX_FIELDS = [['size', 'Size', 0.02, 1, 0.01], ['intensity', 'Intensity', 0, 3, 0.05], ['rate', 'Speed', 0, 3, 0.05], ['random', 'Randomness', 0, 2, 0.05], ['count', 'Particles', 0, 60, 1]];
const FX_DEFAULT = { intensity: 1, rate: 1, random: 1 };
/** The read-only lessons panel (GET /api/lessons, docs/lessons.md): the set in use, this item's last set, and the lessons by state. */
function lessonsHtml(a) {
  const L = st.lessons; if (!L) return '';
  const row = (k, v) => `<div class="rowl"><span>${k}</span><small>${esc(String(v))}</small></div>`, used = L.byAsset?.[a.id];
  const list = (ls) => ls.map((l) => `<div class="rowl"><span>${esc(l.id)}</span><small>${esc(l.scope.level)} · ${esc(l.codes.join(', '))}</small></div>`).join('');
  return row('Set in use', L.currentSet) + row('This item last used', used ? `${used.lessonSet}${used.lessonIds ? ' (' + used.lessonIds.length + ' lessons)' : ''}` : 'no recorded job')
    + (L.due?.length ? `<div class="msg warn">! Due for review: ${L.due.map((d) => esc(`${d.id} ${d.overdue ? 'overdue since' : 'by'} ${d.reviewBy}`)).join(', ')} (still in use; kiln lessons approve or retire)</div>` : '') + row('Active', L.active.length) + row('On probation', L.probation.length) + row('Awaiting approval', L.candidates.length) + row('Retired or rejected', L.retired.length)
    + (L.candidates.length ? `<p class="hint" style="margin:6px 0 2px">Candidates (approve with kiln lessons approve &lt;id&gt; --by=owner):</p>` + list(L.candidates) : '')
    + `<p class="hint" style="margin:6px 0 0">Read only. The full report: node bin/kiln.js lessons report.</p>`;
}
/** F-621: the judge's list of what changed between the draft and the revision (fixed, improved, worse). */
const changesHtml = (ch) => (ch?.length ? `<div class="hint" style="margin:8px 0 4px">Draft → revision</div>${ch.map((x) => `<div class="msg ${x.kind === 'worse' ? 'bad' : ''}"><b>${esc(x.kind)}</b>: ${esc(x.what)}</div>`).join('')}` : '');
const sec = (key, title, html, open = true) => (html ? `<details class="sec" data-k="${key}" ${(localStorage['kiln.sec.' + key] ?? (open ? '1' : '0')) === '1' ? 'open' : ''}><summary>${title}</summary>${html}</details>` : '');
function drawItem() {
  const a = item(); if (!a) return;
  const r = a.report, vs = a.versions, cur = st.viewN ? vs.find((v) => v.n === st.viewN) : null, latest = vs.at(-1);
  const shown = cur || latest, idx = shown ? vs.indexOf(shown) : -1, q = `id=${a.id}${cur ? '&n=' + cur.n : ''}`;
  const open = a.notes.filter((n) => !n.done), done = a.notes.filter((n) => n.done), c = a.critic, u = a.usage, name = (v) => (v.draft ? `draft ${v.label}` : `v${v.label}`);
  $('banner').hidden = !cur; if (cur) { $('banner').innerHTML = `Viewing ${name(cur)} (latest is ${name(latest)}) <button class="btn small primary" id="bRestore">Make this the current version</button><button class="btn small" id="bBack">Back to latest</button>`; $('bRestore').onclick = () => restoreVersion(cur); $('bBack').onclick = () => viewVersion(null); }
  const fx = r?.effects || [], draft = (st.fxDraft ||= {})[a.id] || {}, own = ((st.ownFixes ||= {})[a.id] ||= []);
  $('side').innerHTML = `
    <div class="title" id="sTitle" title="Click to rename">${esc(a.title)}</div>
    <div class="hint">${r ? `${(cur?.tris ?? r.tris)} triangles${cur ? '' : ' / ' + r.budget} · ${r.size.map((v) => v.toFixed(2)).join(' × ')} m` : 'not built yet'}${a.folder ? ' · ' + esc(a.folder) : ''}</div>
    ${a.prompt ? `<p class="hint" style="margin:8px 0 0">“${esc(a.prompt)}”</p>` : ''}
    <label class="hint" style="display:flex;gap:6px;align-items:center;margin-top:8px" title="Used by the next change or review. It does not rebuild the model by itself.">Style <select id="sStyle" style="min-width:0;flex:1"><option value="">${esc(a.style?.batch ? a.style.batch.name + ' batch: ' : '')}${esc(a.style?.name || '')}</option><optgroup label="Move to a batch">${(st.batches || []).filter((b) => b.id !== a.style?.batch?.id).map((b) => `<option value="batch:${esc(b.id)}">${esc(b.name)}</option>`).join('')}</optgroup><optgroup label="This item only">${stylePresets()}</optgroup></select></label>
    ${sec('brief', 'Success brief', a.brief ? `<div class="brief">${esc(a.brief)}</div>` : '', false)}
    ${sec('version', 'Version', vs.length ? `<div class="ver"><button class="btn small" id="vPrev" ${idx <= 0 ? 'disabled' : ''}>◀</button><b>${name(shown)}${cur ? '' : ' · current'}</b><button class="btn small" id="vNext" ${idx >= vs.length - 1 ? 'disabled' : ''}>▶</button></div>
      <p class="vernote">${esc(shown.note || 'No description')}</p><div class="hint">${shown.time} · by ${esc(shown.by || 'you')}${shown.match ? ' · match ' + shown.match + '/100' : ''}${shown.costUsd ? ` · ${fmtTok(shown.tokens)} tokens, ≈ $${shown.costUsd.toFixed(2)}` : ''}</div>
      ${vs.length > 1 ? `<label class="cmp">Compare with <select id="vCmp"><option value="">nothing</option>${vs.filter((x) => x.n !== shown.n).map((x) => `<option value="${x.n}" ${st.compareN === x.n ? 'selected' : ''}>${x.draft ? 'draft ' : 'v'}${x.label} · ${esc((x.note || '').slice(0, 40))}</option>`).join('')}</select></label>` : ''}
      <p class="hint" style="margin:6px 0 0">Versions save themselves: whole numbers are results you were shown, drafts are the builder's work before a review.</p>` : '<p class="hint">The first result is saved as version 1 automatically.</p>')}
    ${sec('export', 'Export', `<div class="exports"><a class="btn" href="/api/download?${q}&kind=glb" download>Download .glb model</a><a class="btn" href="/api/download?${q}&kind=code" download>Download code</a></div>
      <p class="hint" style="margin:6px 0 0">GLB opens in game engines, Blender and web viewers.${fx.length ? ' Moving effects also need <code>src/fx/runtime.js</code> in the game.' : ''}</p>`)}
    ${sec('review', 'Kiln review', c ? `<div class="score"><b style="color:${c.score >= 90 ? 'var(--good)' : c.score >= 75 ? 'var(--warn)' : 'var(--bad)'}">${c.score}</b><span class="hint">/ 100${c.rescored === false ? ' · revised afterwards, not re-scored' : ''}</span></div><p class="vernote">${esc(c.summary)}</p>${changesHtml(c.changes)}${c.capped ? `<p class="hint" style="margin:0 0 6px">Score ${esc(c.capped)}.</p>` : ''}${c.holding_back?.length ? `<div class="hint" style="margin:8px 0 4px">Holding it back from 100</div>${c.holding_back.map((h) => `<div class="rowl"><span>${esc(h.what)}</span><small>+${h.points}</small></div>`).join('')}` : ''}${c.weak?.length ? `<div class="hint" style="margin:8px 0 4px">Weak parts</div>${c.weak.map((w) => `<div class="msg warn"><b>${esc(w.part)}</b>: ${esc(w.why)}</div>`).join('')}` : ''}${c.followup?.length ? `<div class="hint" style="margin:8px 0 4px">Follow-up on the last review</div>${c.followup.map((f) => `<div class="msg ${f.status === 'fixed' ? '' : f.status === 'partly' ? 'warn' : 'bad'}"><b>${esc(f.what)}</b>: ${esc(f.status.replace('_', ' '))}${f.why ? '. ' + esc(f.why) : ''}${f.diagnosis ? `<br><small>Blocker (${esc(f.diagnosis.replace('_', ' '))}): ${esc(f.discrepancy)}</small>` : ''}</div>`).join('')}` : ''}<div class="hint" style="margin:8px 0 4px">Fixes</div>${c.parts ? `<div class="grades">${Object.entries(c.parts).sort((x, y) => x[1] - y[1]).map(([n, g]) => `<span class="grade g${g}" data-gpart="${esc(n)}" title="${esc(n)}: ${g} of 5">${esc(n)} ${g}</span>`).join('')}</div>` : ''}<div class="fixlist">${(c.fixes || []).map((f, i) => `<label class="fix"><input type="checkbox" checked data-rfix="${i}"><span>${esc(f)}</span></label>`).join('')}${own.map((f, i) => `<label class="fix own"><input type="checkbox" ${f.on ? 'checked' : ''} data-xfix="${i}"><span>${esc(f.text)} <em>yours</em></span><button class="x" data-xdel="${i}" title="Remove">×</button></label>`).join('')}</div>
      <div class="addfix"><input type="text" id="rOwn" placeholder="Add your own change, e.g. give it a wide grinning mouth"><button class="btn small" id="rOwnAdd">Add</button></div>
      <button class="btn primary wide" id="rApply" ${(running(jobFor(a.id)) && !jobFor(a.id)?.awaiting) || cur ? 'disabled' : ''}>Apply selected fixes → next version</button><button class="btn small" id="rNow" style="margin-top:6px">Score it again now</button>` : r && !cur ? '<p class="hint">Not reviewed yet.</p><button class="btn small" id="rNow">Score it now</button>' : '')}
    ${sec('match', 'Match to reference', r?.match ? `<div class="score"><b>${r.match.score}</b><span class="hint">/ 100 · outline overlap ${Object.entries(r.match.views).map(([k, v]) => `${k} ${v}%`).join(', ')} · ${r.match.triRatio}× the triangles</span></div>` : '')}
    ${sec('fx', 'Effects', fx.length && !cur ? fx.map((e, i) => { const d = { ...FX_DEFAULT, ...e, ...(draft[i] || {}) }; return `<div class="fxbox" data-fx="${i}"><div class="fxhead"><b>${e.type}</b>${e.on ? `<span class="hint">on ${esc(e.on)}</span>` : ''}<span class="spacer"></span><input type="color" data-f="color" value="${d.color || '#ff8a2a'}" title="Colour"></div>
        ${FX_FIELDS.filter(([k]) => k !== 'count' || e.type !== 'glow').map(([k, label, mn, mx, stp]) => `<label class="slide"><span>${label}</span><input type="range" data-f="${k}" min="${mn}" max="${mx}" step="${stp}" value="${d[k] ?? (k === 'count' ? 16 : 1)}"><em>${(+(d[k] ?? (k === 'count' ? 16 : 1))).toFixed(k === 'count' ? 0 : 2)}</em></label>`).join('')}</div>`; }).join('')
      + `<div class="exports"><button class="btn primary small" id="fxSave" ${Object.keys(draft).length ? '' : 'disabled'}>Save as next version</button><button class="btn small" id="fxReset" ${Object.keys(draft).length || a.tweaks ? '' : 'disabled'}>Reset</button></div>` : '')}
    ${sec('notes', 'Notes for Kiln', (open.map((n) => `<div class="note" data-part="${esc(n.part)}"><b>${esc(n.part)}</b> ${esc(n.text)}<small>${n.time}</small><button data-del="${n.id}" title="Remove">×</button></div>`).join('') || '<p class="hint">Click any part of the model to pin a note on it.</p>')
      + (open.length ? `<button class="btn primary wide" id="nSend" ${running(jobFor(a.id)) ? 'disabled' : ''}>Send ${open.length} note${open.length > 1 ? 's' : ''} → make next version</button>` : '')
      + (done.length ? `<p class="hint" style="margin-top:8px">${done.length} earlier note${done.length > 1 ? 's' : ''} already applied. <a href="#" id="nClear" style="color:var(--dim)">Clear</a></p>` : ''))}
    ${sec('usage', 'Usage', u ? `<div class="rowl"><span>Requests</span><small>${u.jobs} · ${clock(u.seconds * 1000)} of agent time</small></div><div class="rowl"><span>Tokens</span><small>${fmtTok(u.tokens)} in total</small></div>
      <div class="rowl"><span>New input</span><small>${fmtTok(u.input + u.cacheWrite)}</small></div><div class="rowl"><span>Re-read (cached)</span><small>${fmtTok(u.cacheRead)}</small></div><div class="rowl"><span>Written</span><small>${fmtTok(u.output)}</small></div>
      <div class="rowl"><span>Cost at API prices</span><small>≈ $${u.costUsd.toFixed(2)}</small></div><p class="hint" style="margin:6px 0 0">The dollar figure is what these tokens would cost through the paid API. On a Claude subscription you are not billed it; the tokens count toward your plan's usage limits.</p>` : '', false)}
    ${sec('lessons', 'Lessons', lessonsHtml(a), false)}
    ${sec('refs', 'References', a.refs.length ? `<div class="mini">${a.refs.map((f) => `<a class="refthumb" href="${f.url}" target="_blank" style="background-image:url('${f.url}')" title="${esc(f.file)}"><button class="x" data-rmref="${esc(f.file)}" title="Remove this picture">×</button></a>`).join('')}</div>` : '')}
    ${sec('options', 'Options', optsFor(a).length ? optionControls(optsFor(a)) + `<div class="exports"><button class="btn small" id="optVariants">Variants</button></div><p class="hint" style="margin:6px 0 0">Options are part of the item's code, so changing one costs no AI, and each change is saved as a version. Click a part in the 3D view to see pictures of its choices.</p>` : '')}
    ${sec('states', 'States', a.contract?.states?.length ? `<div class="chips">${[{ state: '', label: 'default' }, ...a.contract.states].map((s) => `<button class="chip ${(st.stateName?.[a.id] || '') === s.state ? 'on' : ''}" data-state="${esc(s.state)}">${esc(s.label)}</button>`).join('')}</div><p class="hint" style="margin:6px 0 0">A state is a named preset a game can switch to with one call: lights, moving parts, spin, or a different shape.</p>` : '')}
    ${sec('parts', 'Parts', r ? r.partList.map((p) => `<div class="rowl prow" data-part="${esc(p.name)}"><span>${esc(p.name)}</span><small>${p.swatch}${p.detail ? ' · ' + p.detail : ''}${p.finish && p.finish !== 'standard' ? ' · ' + p.finish : ''} · ${p.tris}</small>${p.joint || optsFor(a, p.name).length ? `<div class="badges">${p.joint ? `<i class="badge">${p.joint}</i>` : ''}${optsFor(a, p.name).length ? `<i class="badge">${optsFor(a, p.name).length} option${optsFor(a, p.name).length > 1 ? 's' : ''}</i>` : ''}</div>` : ''}</div>`).join('') : '')}
    ${sec('checks', 'Checks', r && (r.errors.length || r.warnings.length) ? r.errors.map((e) => `<div class="msg bad">✕ ${esc(e)}</div>`).join('') + r.warnings.map((e) => `<div class="msg warn">! ${esc(e)}</div>`).join('') : '')}`;
  $('side').querySelectorAll('details.sec').forEach((d) => (d.ontoggle = () => (localStorage['kiln.sec.' + d.dataset.k] = d.open ? '1' : '0')));
  $('sTitle').onclick = () => renameItem(a.id);
  $('sStyle').onchange = async (e) => { const v = e.target.value; if (v) await api('/api/item/style', { id: a.id, style: v.startsWith('batch:') ? { batch: v.slice(6) } : { preset: v.slice(7) } }); };
  bindOptions($('side'), a);
  $('side').querySelectorAll('[data-state]').forEach((b) => (b.onclick = () => applyState(b.dataset.state)));
  $('side').querySelectorAll('[data-gpart]').forEach((el) => { el.onmouseenter = () => stage.highlight([el.dataset.gpart]); el.onmouseleave = () => stage.highlight(null); });
  if ($('optVariants')) $('optVariants').onclick = () => openVariants();
  if ($('vCmp')) $('vCmp').onchange = async () => { st.compareN = +$('vCmp').value || null; await loadStage(true); if (st.compareN) { document.querySelectorAll('#mode button').forEach((x) => x.classList.toggle('on', x.dataset.m === 'side')); stage.setMode('side'); } drawLabels(); };
  if ($('vPrev')) { $('vPrev').onclick = () => viewVersion(vs[idx - 1].n); $('vNext').onclick = () => viewVersion(vs[idx + 1].n === latest.n ? null : vs[idx + 1].n); }
  if ($('rOwnAdd')) {
    const add = () => { const t = $('rOwn').value.trim(); if (!t) return; own.push({ text: t, on: true }); drawItem(); $('rOwn')?.focus(); };
    $('rOwnAdd').onclick = add; $('rOwn').onkeydown = (e) => { if (e.key === 'Enter') add(); };
    $('side').querySelectorAll('[data-xdel]').forEach((b) => (b.onclick = (e) => { e.preventDefault(); own.splice(+b.dataset.xdel, 1); drawItem(); }));
    $('side').querySelectorAll('[data-xfix]').forEach((b) => (b.onchange = () => { own[+b.dataset.xfix].on = b.checked; }));
  }
  if ($('rApply')) {
    const boxes = [...$('side').querySelectorAll('[data-rfix], [data-xfix]')], sync = () => { const n = boxes.filter((b) => b.checked).length; $('rApply').textContent = n ? `Apply ${n} selected fix${n > 1 ? 'es' : ''} → next version` : 'Select at least one fix'; const jj = jobFor(a.id); $('rApply').disabled = !n || (running(jj) && !jj.awaiting) || !!cur; };
    boxes.forEach((b) => (b.onchange = sync)); sync();
    $('side').querySelectorAll('.fixlist .fix').forEach((el, i) => { const hitNames = partsInFix(i < (c.fixes || []).length ? c.fixes[i] : own[i - (c.fixes || []).length]?.text || '', stage.partNames()); el.title = hitNames.length ? 'Highlights: ' + hitNames.join(', ') : 'No part named in this fix'; el.onmouseenter = () => stage.highlight(hitNames); el.onmouseleave = () => stage.highlight(null); });
    $('rApply').onclick = () => {
      const picked = boxes.filter((b) => b.checked && b.dataset.rfix !== undefined).map((b) => c.fixes[+b.dataset.rfix]), mine = boxes.filter((b) => b.checked && b.dataset.xfix !== undefined).map((b) => own[+b.dataset.xfix].text);
      if (!picked.length && !mine.length) return;
      const waiting = jobFor(a.id);
      if (waiting?.awaiting) { api('/api/job/decision', { jobId: waiting.jobId, action: 'revise', fixes: [...picked, ...mine], note: '', ...refDecision() }); st.ownFixes[a.id] = []; setStatus('sent to the builder'); return; }
      sendEdit([picked.length ? `Apply these review fixes:\n- ${picked.join('\n- ')}` : '', mine.length ? `Also make these changes the user asked for:\n- ${mine.join('\n- ')}` : ''].filter(Boolean).join('\n\n'), false);
      st.ownFixes[a.id] = [];
    };
  }
  if ($('rNow')) { $('rNow').disabled = running(jobFor(a.id)); $('rNow').onclick = async () => { $('rNow').disabled = true; try { const job = await api('/api/review', { id: a.id }); st.jobs[job.jobId] = job; st.dismissed.delete(job.jobId); drawDock(); } catch (e) { $('rNow').disabled = false; await dialog({ title: 'Could not review', text: e.message }); } }; }
  $('side').querySelectorAll('[data-rmref]').forEach((b) => (b.onclick = async (e) => {
    e.preventDefault(); e.stopPropagation();
    if (await dialog({ title: 'Remove this reference picture?', text: `${b.dataset.rmref} moves to Kiln's .trash folder. The builder and the reviewer will not see it again.`, ok: 'Remove', danger: true })) await api('/api/refs/remove', { id: a.id, file: b.dataset.rmref }).catch((err) => dialog({ title: 'Could not remove', text: err.message }));
  }));
  if ($('nSend')) $('nSend').onclick = () => sendEdit('', true);
  if ($('nClear')) $('nClear').onclick = (e) => { e.preventDefault(); api('/api/notes', { id: a.id, op: 'clearDone' }); };
  $('side').querySelectorAll('[data-part]').forEach((el) => { el.onmouseenter = () => stage.highlight(el.dataset.part); el.onmouseleave = () => stage.highlight(null); });
  $('side').querySelectorAll('.note [data-del]').forEach((b) => (b.onclick = () => api('/api/notes', { id: a.id, op: 'remove', noteId: b.dataset.del })));
  // effect sliders: preview live, save as a version
  $('side').querySelectorAll('.fxbox').forEach((box) => box.querySelectorAll('[data-f]').forEach((inp) => (inp.oninput = () => {
    const i = +box.dataset.fx, d = ((st.fxDraft[a.id] ||= {})[i] ||= {});
    d[inp.dataset.f] = inp.type === 'color' ? inp.value : +inp.value;
    if (inp.nextElementSibling?.tagName === 'EM') inp.nextElementSibling.textContent = (+inp.value).toFixed(inp.dataset.f === 'count' ? 0 : 2);
    stage.tweakFx(i, d); $('fxSave').disabled = false; $('fxReset').disabled = false;
  })));
  if ($('fxSave')) {
    $('fxSave').onclick = async () => {
      const merged = { ...(a.tweaks?.fx || {}) }; for (const [i, d] of Object.entries(st.fxDraft[a.id] || {})) merged[i] = { ...(merged[i] || {}), ...d };
      const names = Object.keys(st.fxDraft[a.id] || {}).map((i) => fx[i]?.type).filter(Boolean);
      $('fxSave').disabled = true; setStatus('saving…'); delete st.fxDraft[a.id];
      const res = await api('/api/tweaks', { id: a.id, fx: merged, note: `Adjusted the ${names.join(' and ')} effect${names.length > 1 ? 's' : ''}` }); setStatus(res.version ? `saved as v${res.version}` : 'saved');
    };
    $('fxReset').onclick = async () => { delete st.fxDraft[a.id]; if (a.tweaks) { setStatus('resetting…'); await api('/api/tweaks', { id: a.id, fx: {}, note: 'Reset the effects to the code\'s settings' }); } else { await loadStage(true); drawItem(); } };
  }
  drawDock();
}
/** Show one of the item's states. A state that changes the shape loads its own model file. */
async function applyState(name) {
  const a = item(), s = a.contract?.states?.find((x) => x.state === name) || null, was = (st.stateName ||= {})[a.id], wasModel = a.contract?.states?.find((x) => x.state === was)?.model;
  st.stateName[a.id] = name || ''; stage.demoJoints(false); $('moveBtn').classList.remove('on');
  if (s?.model) await stage.load({ glb: `/kiln-out/${s.model}`, keepView: true }); else if (wasModel) await loadStage(true);
  stage.setState(s); drawItem();
}
async function viewVersion(n) { st.viewN = n; await loadStage(true); drawItem(); }
async function restoreVersion(v) {
  const a = item(); if (!(await dialog({ title: `Make ${v.draft ? 'draft' : 'version'} ${v.label} current?`, text: 'It is saved again as the newest version, so nothing is lost.', ok: 'Restore' }))) return;
  setStatus('restoring…'); st.viewN = null; await api('/api/version/restore', { id: a.id, n: v.n }); setStatus(`restored ${v.label}`);
}

// ---------------------------------------------------------------- pin notes on parts
let down = null, picked = null;
$('c').addEventListener('pointerdown', (e) => (down = [e.clientX, e.clientY]));
$('c').addEventListener('pointerup', (e) => {
  if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 4 || st.replay || st.viewN) return;
  if (st.breaking) {            // break mode: a click is a hit
    if (!stage.canBreak) return;
    const f = +(document.querySelector('#brkForce .on')?.dataset.f || 1.5), r = stage.breakAt(e.clientX, e.clientY, f);
    if (r) drawBreak(r.cracks || r.pieces ? `${r.pieces} piece${r.pieces === 1 ? '' : 's'} came off, ${r.cracks} crack${r.cracks === 1 ? '' : 's'} opened. ${Math.round(r.left * 100)}% still standing. Physics: ${stage.physics}.` : 'Too gentle: nothing gave. Try Hit or Smash.');
    return;
  }
  const hit = stage.pick(e.clientX, e.clientY); if (!hit) return closePop();
  picked = hit; stage.select(hit.mesh);
  const rect = $('stagewrap').getBoundingClientRect(), pop = $('pop');
  $('popPart').textContent = hit.part; $('popText').value = ''; pop.hidden = false; fillPop();
  pop.style.left = Math.max(8, Math.min(rect.width - 355, e.clientX - rect.left + 12)) + 'px'; pop.style.top = Math.max(8, Math.min(rect.height - 160, e.clientY - rect.top + 12)) + 'px';
  $('popText').focus();
});
function closePop() { $('pop').hidden = true; picked = null; stage.select(null); stage.highlight(null); }
/** The clicked part's own controls: pictures of each choice, sliders, and how far a moving part is open. */
function fillPop() {
  const a = item(), clicked = picked?.part; if (!a || !clicked) return;
  const parts = a.contract?.parts || [], byName = (n) => parts.find((p) => p.name === n);
  // Clicking a part selects its group first: the part it rides on and everything riding with it (a lid and its bands).
  // "Only <part>" scopes down to the one piece you clicked.
  const g = (a.contract?.groups || []).find((x) => x.parts.includes(clicked)), solo = !g || picked.solo;
  const root = solo ? clicked : g.root, joint = byName(root)?.joint;
  // older models: parts that copy the same hinge also move together
  const same = (j) => j && joint && j.type === joint.type && j.pivot.join() === joint.pivot.join() && j.axis.join() === joint.axis.join();
  const members = solo ? [clicked] : g.parts, movers = joint ? [...new Set([root, ...parts.filter((p) => same(p.joint) && !picked.solo).map((p) => p.name)])] : [];
  const shown = [...new Set([...members, ...movers])];
  const list = (a.contract?.options || []).filter((o) => o.on.some((n) => members.includes(n)));
  $('popPart').textContent = shown.length > 1 ? `${root} group` : clicked;
  $('pop').classList.toggle('wide', list.length > 0);
  $('popOpts').innerHTML = (g ? `<label class="hint" style="display:flex;gap:5px;align-items:center;margin:6px 0 2px"><input type="checkbox" id="popSolo" ${picked.solo ? 'checked' : ''}>only ${esc(clicked)}${picked.solo ? '' : ` <span style="opacity:.7">(now: ${esc(g.parts.join(' + '))})</span>`}</label>` : '')
    + optionControls(list, { pictures: true })
    + (joint ? `<div class="opt"><div class="optl"><span>${joint.type === 'hinge' ? 'Open' : joint.type === 'spin' ? 'Turn' : 'Slide'}</span><small>${shown.length > 1 ? esc(shown.join(' + ')) : joint.type}</small></div><input type="range" id="popJoint" min="0" max="1" step="0.01" value="${stage.jointValue(root)}"></div>` : '');
  bindOptions($('popOpts'), a, { pictures: true });
  stage.highlight(shown);
  if ($('popJoint')) $('popJoint').oninput = (e) => { for (const n of movers) stage.setJoint(n, +e.target.value); };
  if ($('popSolo')) $('popSolo').onchange = () => { picked.solo = $('popSolo').checked; fillPop(); };
  placePop();
}
$('popX').onclick = closePop;
$('popCancel').onclick = closePop;
$('popText').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); $('popSave').click(); } if (e.key === 'Escape') closePop(); });
$('popSave').onclick = async () => { const text = $('popText').value.trim(), p = picked; closePop(); if (text && p) await api('/api/notes', { id: st.current, op: 'add', note: { part: p.part, text, point: p.point, camera: p.camera } }); };

// ---------------------------------------------------------------- live updates
async function refresh() {
  if (!st.lessons) api('/api/lessons').then((l) => { st.lessons = l; }).catch(() => {});   // lessons panel data, fetched once
  const s = await api('/api/state'); st.items = s.items; st.folders = s.folders; st.projects = s.projects || null; st.styles = s.styles || []; st.batches = s.batches || []; st.models = s.models || []; st.efforts = s.efforts || []; st.config = s.config || {};
  const live = new Set((s.jobs || []).map((j) => j.jobId));
  for (const j of s.jobs || []) st.jobs[j.jobId] = j;
  // A job the server no longer knows about was lost when the app server restarted: say so instead of freezing.
  for (const j of Object.values(st.jobs)) if (!j.ended && !live.has(j.jobId)) Object.assign(j, { ended: Date.now(), status: 'failed', label: 'Interrupted: the app restarted', error: 'The app server restarted while this was running, so it stopped. Anything already built is kept; start it again to continue.', stages: (j.stages || []).map((x) => (x.state === 'done' ? x : { ...x, state: 'skipped' })) });
}
function redraw() { drawTree(); if (st.current && !item()) return go(null); st.current ? drawItem() : drawHome(); }
if (import.meta.hot) {
  // After the server restarts, the page reconnects: check which jobs survived.
  import.meta.hot.on('vite:ws:connect', async () => { try { await refresh(); redraw(); } catch { /* server still starting */ } });
  import.meta.hot.on('kiln:state', (s) => { st.items = s.items; st.folders = s.folders; redraw(); });
  import.meta.hot.on('kiln:think', updateThink);
  import.meta.hot.on('kiln:replayvideo', onReplayVideo);
  import.meta.hot.on('kiln:job', (j) => { const was = st.jobs[j.jobId]; st.jobs[j.jobId] = j; if (j.id === st.current) { followBuilder(); if (j.ended && !was?.ended) setStatus(j.status === 'done' ? `version ${j.version ?? ''} ready` : j.label.toLowerCase()); drawDock(); } if (!was || was.status !== j.status) { drawTree(); if (!st.current) drawHome(); } });
  import.meta.hot.on('kiln:building', ({ name }) => { st.busy.add(name); drawTree(); if (name === st.current) setStatus('rebuilding…'); });
  import.meta.hot.on('kiln:built', async ({ name, ok, log, fromJob }) => {
    st.busy.delete(name); await refresh(); drawTree();
    if (name !== st.current) return;
    if (fromJob && !item()?.glb) return drawItem();
    st.buildError = ok ? null : log.trim().split('\n').slice(0, 12).join('\n');
    setStatus(ok ? 'updated ' + new Date().toLocaleTimeString() : 'build failed');
    if (ok && !st.viewN && !st.replay) await loadStage(true);
    drawItem();
    if (!$('pop').hidden && picked) fillPop();
  });
}
// keep the clock, the estimate and the bar moving between events
setInterval(() => { const j = st.current && jobFor(st.current); if (!running(j) || !$('jMeta')) return; const hd = jobHead(j); $('jMeta').textContent = hd.text; $('jBar').style.width = hd.pct + '%'; $('jPct').textContent = hd.pct + '%'; }, 1000);

// drag a seam to resize a side panel; its button folds the panel away and brings it back
for (const [seam, v, min, max, dir] of [['seamL', '--nav-w', 150, 420, 1], ['seamR', '--side-w', 230, 560, -1]]) {
  const el = $(seam), root = document.documentElement, key = 'kiln.' + v, get = () => localStorage[key] || (v === '--nav-w' ? '224' : '318');
  const apply = () => { const off = localStorage[key + '.off'] === '1'; root.style.setProperty(v, off ? '0px' : get() + 'px'); document.body.classList.toggle(seam + '-off', off); el.querySelector('button').textContent = (off ? dir > 0 : dir < 0) ? '›' : '‹'; el.querySelector('button').title = off ? 'Show panel' : 'Hide panel'; };
  el.querySelector('button').onclick = (e) => { e.stopPropagation(); localStorage[key + '.off'] = localStorage[key + '.off'] === '1' ? '0' : '1'; apply(); };
  el.onpointerdown = (e) => {
    if (e.target.tagName === 'BUTTON' || localStorage[key + '.off'] === '1') return;
    el.setPointerCapture(e.pointerId); const x0 = e.clientX, w0 = +get();
    el.onpointermove = (m) => { localStorage[key] = Math.max(min, Math.min(max, w0 + (m.clientX - x0) * dir)); apply(); };
    el.onpointerup = () => { el.onpointermove = el.onpointerup = null; };
  };
  apply();
}

await refresh();
route();
