/**
 * Mark up a reference image: drag to draw numbered boxes, or switch to the pen to
 * circle things freehand, and label each mark. Returns the marked-up picture (marks
 * burned in, which is what the modelling agent looks at) and the list of labels.
 */
const COLORS = ['#ff5a4f', '#3fb6ff', '#ffd23f', '#7be36a', '#ff8ad8', '#ffa040', '#b08cff', '#48e0c8'];

export function openMarkup({ dataUrl, marks = [] }) {
  return new Promise((resolve) => {
    const wrap = document.createElement('div'); wrap.className = 'modal';
    wrap.innerHTML = `<div class="sheet markup">
      <header><b>Mark up reference</b><span class="hint">Drag on the image to mark what matters, then say what each mark means.</span><span class="spacer"></span>
        <div class="seg"><button data-tool="box" class="on">Box</button><button data-tool="pen">Pen</button></div></header>
      <div class="mk-body"><div class="mk-canvas"><canvas></canvas></div>
        <div class="mk-list"><div class="mk-items"></div><p class="hint mk-empty">No marks yet.</p></div></div>
      <footer><button class="btn" data-a="clear">Clear marks</button><span class="spacer"></span><button class="btn" data-a="cancel">Cancel</button><button class="btn primary" data-a="done">Done</button></footer></div>`;
    document.body.appendChild(wrap);
    const cv = wrap.querySelector('canvas'), ctx = cv.getContext('2d'), list = wrap.querySelector('.mk-items');
    const img = new Image(); let tool = 'box', cur = null; marks = marks.map((m) => ({ ...m }));
    img.onload = () => { const k = Math.min(1, 1400 / Math.max(img.width, img.height)); cv.width = Math.round(img.width * k); cv.height = Math.round(img.height * k); draw(); drawList(); };
    img.src = dataUrl;

    function draw() {
      ctx.drawImage(img, 0, 0, cv.width, cv.height);
      const lw = Math.max(3, cv.width / 260);
      [...marks, cur].filter(Boolean).forEach((m, i) => {
        const c = COLORS[i % COLORS.length]; ctx.strokeStyle = c; ctx.lineWidth = lw; ctx.lineJoin = ctx.lineCap = 'round';
        let ax, ay;
        if (m.type === 'box') { ctx.strokeRect(m.x, m.y, m.w, m.h); ax = Math.min(m.x, m.x + m.w); ay = Math.min(m.y, m.y + m.h); }
        else { ctx.beginPath(); m.pts.forEach((p, k) => (k ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]))); ctx.stroke(); ax = Math.min(...m.pts.map((p) => p[0])); ay = Math.min(...m.pts.map((p) => p[1])); }
        const r = Math.max(13, cv.width / 60); ctx.fillStyle = c; ctx.beginPath(); ctx.arc(ax, ay, r, 0, 7); ctx.fill();
        ctx.fillStyle = '#111'; ctx.font = `700 ${r * 1.15}px -apple-system, Helvetica, sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(i + 1, ax, ay + 1);
      });
    }
    function drawList() {
      wrap.querySelector('.mk-empty').style.display = marks.length ? 'none' : '';
      list.innerHTML = marks.map((m, i) => `<div class="mk-item"><span class="num" style="background:${COLORS[i % COLORS.length]}">${i + 1}</span><input placeholder="What about this? e.g. recreate this guard" value="${(m.label || '').replace(/"/g, '&quot;')}" data-i="${i}"><button data-del="${i}" title="Remove">×</button></div>`).join('');
      list.querySelectorAll('input').forEach((el) => (el.oninput = () => (marks[+el.dataset.i].label = el.value)));
      list.querySelectorAll('[data-del]').forEach((el) => (el.onclick = () => { marks.splice(+el.dataset.del, 1); draw(); drawList(); }));
    }
    const pos = (e) => { const r = cv.getBoundingClientRect(); return [((e.clientX - r.left) / r.width) * cv.width, ((e.clientY - r.top) / r.height) * cv.height]; };
    cv.onpointerdown = (e) => { cv.setPointerCapture(e.pointerId); const [x, y] = pos(e); cur = tool === 'box' ? { type: 'box', x, y, w: 0, h: 0 } : { type: 'pen', pts: [[x, y]] }; };
    cv.onpointermove = (e) => { if (!cur) return; const [x, y] = pos(e); if (cur.type === 'box') { cur.w = x - cur.x; cur.h = y - cur.y; } else cur.pts.push([x, y]); draw(); };
    cv.onpointerup = () => {
      if (!cur) return; const big = cur.type === 'box' ? Math.abs(cur.w) > 8 && Math.abs(cur.h) > 8 : cur.pts.length > 4;
      if (big) { marks.push({ ...cur, label: '' }); } cur = null; draw(); drawList();
      if (big) list.querySelector(`input[data-i="${marks.length - 1}"]`)?.focus();
    };
    wrap.querySelectorAll('[data-tool]').forEach((b) => (b.onclick = () => { tool = b.dataset.tool; wrap.querySelectorAll('[data-tool]').forEach((x) => x.classList.toggle('on', x === b)); }));
    const close = (v) => { wrap.remove(); resolve(v); };
    wrap.querySelector('[data-a="clear"]').onclick = () => { marks = []; draw(); drawList(); };
    wrap.querySelector('[data-a="cancel"]').onclick = () => close(null);
    wrap.querySelector('[data-a="done"]').onclick = () => { cur = null; draw(); close({ marks, markedUrl: marks.length ? cv.toDataURL('image/jpeg', 0.9) : null }); };
  });
}
