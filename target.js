/* ---------- Vyhodnocení terče z fotky ----------
   Fotka z fotoaparátu nebo z knihovny se zpracuje jen v telefonu a neukládá se.
   Postup: 1) klepnout na střed terče, 2) klepnout na okraj zvoleného kruhu (určí měřítko),
   3) klepat na zásahy. Aplikace spočítá body, rozptyl (střed–střed) a posun skupiny.
   Ukládají se jen souřadnice zásahů v mm (x vpravo, y nahoru od středu). */

// Kruhové terče: průměr desítky (mm), o kolik roste průměr s každým kruhem, nejnižší počítaný kruh
const TARGETS = [
  { id: 'p25', name: 'ISSF pistole 25/50 m (přesná)', ten: 50, step: 50, low: 1 },
  { id: 'rapid', name: 'ISSF pistole 25 m (rychlá, duel)', ten: 100, step: 80, low: 5 },
  { id: 'ap10', name: 'ISSF vzduchová pistole 10 m', ten: 11.5, step: 16, low: 1 },
  { id: 'r50', name: 'ISSF malorážka 50 m', ten: 10.4, step: 16, low: 1 },
  { id: 'custom', name: 'Vlastní kruhový terč', ten: 50, step: 50, low: 1 }
];
const ringDiam = (t, k) => t.ten + (10 - k) * t.step;

// orientační průměr střely podle ráže (mm), uživatel ho může přepsat
function bulletDiameter(caliber) {
  const c = (caliber || '').toLowerCase().replace(',', '.');
  const rules = [[/\.22|5[.,]6/, 5.7], [/\.223|5[.,]56/, 5.7], [/\.30|\.308|7[.,]62|\.30-06/, 7.8], [/6[.,]5/, 6.7],
    [/\.357|\.38/, 9.1], [/\.40|10 ?mm/, 10.2], [/\.45/, 11.5], [/9 ?mm|9x19|9 ?luger|9 ?para/, 9.0], [/4[.,]5|\.177/, 4.5]];
  for (const [re, d] of rules) if (re.test(c)) return d;
  return 9.0;
}

// výpočet bodů a skupiny; holes v mm
function scoreTarget(t, holes, bullet) {
  const out = holes.map(h => {
    const d = Math.hypot(h.x, h.y);
    let s = 0;
    for (let k = 10; k >= t.low; k--) if (d - bullet / 2 <= ringDiam(t, k) / 2) { s = k; break; }
    return s;
  });
  let group = 0;
  for (let i = 0; i < holes.length; i++) for (let j = i + 1; j < holes.length; j++) group = Math.max(group, Math.hypot(holes[i].x - holes[j].x, holes[i].y - holes[j].y));
  const n = holes.length;
  const offX = n ? holes.reduce((s, h) => s + h.x, 0) / n : 0, offY = n ? holes.reduce((s, h) => s + h.y, 0) / n : 0;
  return { scores: out, points: out.reduce((s, v) => s + v, 0), count: n, hits: out.filter(v => v > 0).length, group: n > 1 ? group : null, offX, offY };
}
function offsetText(x, y) {
  const p = [];
  if (Math.abs(x) >= 1) p.push(`${fmtNum(Math.round(Math.abs(x)))} mm ${x > 0 ? 'vpravo' : 'vlevo'}`);
  if (Math.abs(y) >= 1) p.push(`${fmtNum(Math.round(Math.abs(y)))} mm ${y > 0 ? 'nahoru' : 'dolů'}`);
  return p.length ? p.join(', ') : 'na středu';
}

const TG = {
  img: null, center: null, edge: null, ring: 1, holes: [], mode: 'center', view: { s: 1, x: 0, y: 0 },
  type: TARGETS[0], bullet: 9, opts: null, pointers: new Map(), gesture: null
};

function tgEl() {
  let el = $('#tgt');
  if (el) return el;
  el = document.createElement('div');
  el.id = 'tgt';
  el.className = 'tgt hidden';
  el.innerHTML = `
    <div class="tgt-top">
      <button class="ghost" id="tg-close">✕</button>
      <b>Vyhodnocení terče</b>
      <span></span>
    </div>
    <div id="tg-pick" class="tgt-pick">
      <p class="meta">Terč foťte co nejvíc kolmo, celý a dobře osvětlený. Fotka se neukládá.</p>
      <label class="tgt-file"><input type="file" accept="image/*" capture="environment" id="tg-cam">📷 Vyfotit terč</label>
      <label class="tgt-file ghost"><input type="file" accept="image/*" id="tg-lib">🖼 Vybrat z knihovny</label>
    </div>
    <div id="tg-work" class="hidden">
      <div class="tgt-set">
        <select id="tg-type">${TARGETS.map(t => `<option value="${t.id}">${esc(t.name)}</option>`).join('')}</select>
        <div class="row" id="tg-custom">
          <div><label>Průměr desítky (mm)</label><input type="number" id="tg-ten" min="1" step="0.1" inputmode="decimal"></div>
          <div><label>Přírůstek průměru (mm)</label><input type="number" id="tg-step" min="1" step="0.1" inputmode="decimal"></div>
          <div><label>Nejnižší kruh</label><input type="number" id="tg-low" min="1" max="10" step="1" inputmode="numeric"></div>
        </div>
        <div class="row">
          <div><label>Kalibrační kruh</label><select id="tg-ring"></select></div>
          <div><label>Průměr střely (mm)</label><input type="number" id="tg-bullet" min="1" step="0.1" inputmode="decimal"></div>
        </div>
      </div>
      <div class="seg" id="tg-mode"><button data-m="center">1 Střed</button><button data-m="edge">2 Okraj kruhu</button><button data-m="hole">3 Zásahy</button></div>
      <div class="meta" id="tg-hint"></div>
      <div class="tgt-canvas-wrap"><canvas id="tg-canvas"></canvas>
        <div class="tgt-zoom"><button class="ghost" id="tg-zin">+</button><button class="ghost" id="tg-zout">−</button><button class="ghost" id="tg-fit">⤢</button></div>
      </div>
      <div class="tgt-res" id="tg-res"></div>
      <div class="actions" id="tg-acts"></div>
    </div>`;
  document.body.appendChild(el);
  $('#tg-close').onclick = closeTarget;
  const load = ev => { const f = ev.target.files[0]; ev.target.value = ''; if (f) loadTargetPhoto(f); };
  $('#tg-cam').onchange = load; $('#tg-lib').onchange = load;
  $('#tg-type').onchange = () => { TG.type = Object.assign({}, TARGETS.find(t => t.id === $('#tg-type').value)); fillRingSelect(); syncCustom(); redrawTarget(); };
  ['#tg-ten', '#tg-step', '#tg-low'].forEach(s => $(s).addEventListener('input', () => {
    const v = parseFloat(($(s).value || '').replace(',', '.'));
    if (v > 0) { TG.type[{ '#tg-ten': 'ten', '#tg-step': 'step', '#tg-low': 'low' }[s]] = s === '#tg-low' ? Math.min(10, Math.round(v)) : v; fillRingSelect(); redrawTarget(); }
  }));
  $('#tg-ring').onchange = () => { TG.ring = +$('#tg-ring').value; redrawTarget(); };
  $('#tg-bullet').addEventListener('input', () => { const v = parseFloat(($('#tg-bullet').value || '').replace(',', '.')); if (v > 0) { TG.bullet = v; redrawTarget(); } });
  $('#tg-mode').querySelectorAll('button').forEach(b => b.onclick = () => setTgMode(b.dataset.m));
  $('#tg-zin').onclick = () => zoomAt(1.5); $('#tg-zout').onclick = () => zoomAt(1 / 1.5); $('#tg-fit').onclick = () => { fitView(); redrawTarget(); };
  setupCanvasGestures($('#tg-canvas'));
  window.addEventListener('resize', () => { if (!el.classList.contains('hidden') && TG.img) { sizeCanvas(); redrawTarget(); } });
  return el;
}
function fillRingSelect() {
  const t = TG.type, opts = [];
  for (let k = t.low; k <= 10; k++) opts.push(k);
  if (TG.ring < t.low || TG.ring > 10) TG.ring = t.low;
  $('#tg-ring').innerHTML = opts.map(k => `<option value="${k}"${k === TG.ring ? ' selected' : ''}>${k === t.low ? 'vnější ' : ''}${k} (⌀ ${fmtNum(ringDiam(t, k))} mm)</option>`).join('');
}
function syncCustom() {
  const c = TG.type.id === 'custom';
  $('#tg-custom').classList.toggle('hidden', !c);
  $('#tg-ten').value = TG.type.ten; $('#tg-step').value = TG.type.step; $('#tg-low').value = TG.type.low;
}

// otevře vyhodnocení; opts: { caliber, onApply(result) , targetId }
function openTarget(opts) {
  const el = tgEl();
  TG.opts = opts || {};
  TG.img = null; TG.center = null; TG.edge = null; TG.holes = [];
  const last = (() => { try { return JSON.parse(localStorage.getItem('badguns.target') || 'null'); } catch (e) { return null; } })();
  const base = TARGETS.find(t => t.id === (TG.opts.targetId || (last && last.id))) || TARGETS[0];
  TG.type = Object.assign({}, base, base.id === 'custom' && last && last.custom ? last.custom : {});
  TG.ring = TG.type.low;
  TG.bullet = bulletDiameter(TG.opts.caliber);
  $('#tg-type').value = TG.type.id;
  $('#tg-bullet').value = TG.bullet;
  fillRingSelect(); syncCustom();
  $('#tg-pick').classList.remove('hidden');
  $('#tg-work').classList.add('hidden');
  el.classList.remove('hidden');
  document.body.classList.add('noscroll');
}
function closeTarget() {
  $('#tgt').classList.add('hidden');
  document.body.classList.remove('noscroll');
  TG.img = null;
}

function loadTargetPhoto(file) {
  const url = URL.createObjectURL(file);
  const img = new Image();
  img.onload = () => {
    // zmenšit na rozumnou velikost (EXIF otočení prohlížeč použije sám)
    const max = 2000, sc = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement('canvas');
    c.width = Math.round(img.naturalWidth * sc); c.height = Math.round(img.naturalHeight * sc);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    URL.revokeObjectURL(url);
    TG.img = c; TG.center = null; TG.edge = null; TG.holes = [];
    $('#tg-pick').classList.add('hidden');
    $('#tg-work').classList.remove('hidden');
    sizeCanvas(); fitView(); setTgMode('center');
  };
  img.onerror = () => { URL.revokeObjectURL(url); alert('Fotku se nepodařilo načíst.'); };
  img.src = url;
}

function sizeCanvas() {
  const cv = $('#tg-canvas'), w = cv.parentElement.clientWidth, h = Math.max(260, Math.round(window.innerHeight * 0.55));
  const dpr = window.devicePixelRatio || 1;
  cv.style.width = w + 'px'; cv.style.height = h + 'px';
  cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
}
function fitView() {
  const cv = $('#tg-canvas'), s = Math.min(cv.width / TG.img.width, cv.height / TG.img.height);
  TG.view = { s, x: (cv.width - TG.img.width * s) / 2, y: (cv.height - TG.img.height * s) / 2 };
}
function zoomAt(f, px, py) {
  const cv = $('#tg-canvas');
  if (px == null) { px = cv.width / 2; py = cv.height / 2; }
  const v = TG.view, ns = Math.max(0.05, Math.min(40, v.s * f));
  v.x = px - (px - v.x) * ns / v.s; v.y = py - (py - v.y) * ns / v.s; v.s = ns;
  redrawTarget();
}
const toImg = (px, py) => ({ x: (px - TG.view.x) / TG.view.s, y: (py - TG.view.y) / TG.view.s });

function setTgMode(m) {
  if (m !== 'center' && !TG.center) m = 'center';
  if (m === 'hole' && !TG.edge) m = 'edge';
  TG.mode = m;
  $('#tg-mode').querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.m === m));
  $('#tg-hint').textContent = {
    center: 'Klepněte na střed terče (střed desítky). Přiblížení: dva prsty nebo tlačítko +.',
    edge: `Klepněte na vnější okraj kruhu ${TG.ring} (vyberte nahoře, který kruh je na fotce dobře vidět).`,
    hole: 'Klepejte na středy zásahů. Klepnutím na označený zásah ho odeberete.'
  }[m];
  redrawTarget();
}

const pxPerMm = () => TG.center && TG.edge ? Math.hypot(TG.edge.x - TG.center.x, TG.edge.y - TG.center.y) / (ringDiam(TG.type, TG.ring) / 2) : null;
const holesMm = () => { const k = pxPerMm(); return k ? TG.holes.map(h => ({ x: (h.x - TG.center.x) / k, y: -(h.y - TG.center.y) / k })) : []; };

function handleTap(px, py) {
  if (!TG.img) return;
  const p = toImg(px, py);
  if (TG.mode === 'center') { TG.center = p; setTgMode(TG.edge ? 'hole' : 'edge'); return; }
  if (TG.mode === 'edge') { TG.edge = p; setTgMode('hole'); return; }
  // odebrání zásahu, když se klepne blízko existujícího
  // odebírá se jen klepnutím přímo na značku (blízké zásahy je potřeba přiblížit)
  const k = pxPerMm(), d = window.devicePixelRatio || 1;
  const tol = 1.1 * Math.max(k ? TG.bullet / 2 * k : 0, 4 * d / TG.view.s);
  const i = TG.holes.findIndex(h => Math.hypot(h.x - p.x, h.y - p.y) < tol);
  if (i >= 0) TG.holes.splice(i, 1); else TG.holes.push(p);
  redrawTarget();
}

function setupCanvasGestures(cv) {
  const pos = e => { const r = cv.getBoundingClientRect(), d = window.devicePixelRatio || 1; return { x: (e.clientX - r.left) * d, y: (e.clientY - r.top) * d }; };
  cv.addEventListener('pointerdown', e => {
    cv.setPointerCapture(e.pointerId);
    TG.pointers.set(e.pointerId, pos(e));
    if (TG.pointers.size === 1) TG.gesture = { start: pos(e), moved: false, last: pos(e) };
    else if (TG.pointers.size === 2) { const [a, b] = [...TG.pointers.values()]; TG.gesture = { pinch: Math.hypot(a.x - b.x, a.y - b.y), mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, moved: true }; }
  });
  cv.addEventListener('pointermove', e => {
    if (!TG.pointers.has(e.pointerId) || !TG.gesture) return;
    const p = pos(e); TG.pointers.set(e.pointerId, p);
    const g = TG.gesture;
    if (TG.pointers.size >= 2 && g.pinch) {
      const [a, b] = [...TG.pointers.values()], d = Math.hypot(a.x - b.x, a.y - b.y), mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      TG.view.x += mid.x - g.mid.x; TG.view.y += mid.y - g.mid.y;
      zoomAt(d / g.pinch, mid.x, mid.y);
      g.pinch = d; g.mid = mid;
    } else if (TG.pointers.size === 1) {
      if (!g.moved && Math.hypot(p.x - g.start.x, p.y - g.start.y) > 10 * (window.devicePixelRatio || 1)) g.moved = true;
      if (g.moved) { TG.view.x += p.x - g.last.x; TG.view.y += p.y - g.last.y; redrawTarget(); }
      g.last = p;
    }
  });
  const end = e => {
    if (!TG.pointers.has(e.pointerId)) return;
    const g = TG.gesture, p = pos(e);
    TG.pointers.delete(e.pointerId);
    if (TG.pointers.size === 0) { if (g && !g.moved && e.type === 'pointerup') handleTap(p.x, p.y); TG.gesture = null; }
    else if (TG.pointers.size === 1) { const q = [...TG.pointers.values()][0]; TG.gesture = { start: q, last: q, moved: true }; }
  };
  cv.addEventListener('pointerup', end); cv.addEventListener('pointercancel', end);
  cv.addEventListener('wheel', e => { e.preventDefault(); const p = pos(e); zoomAt(e.deltaY < 0 ? 1.2 : 1 / 1.2, p.x, p.y); }, { passive: false });
}

function redrawTarget() {
  const cv = $('#tg-canvas');
  if (!cv || !TG.img) return;
  const ctx = cv.getContext('2d'), v = TG.view, d = window.devicePixelRatio || 1;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#0b0e0d'; ctx.fillRect(0, 0, cv.width, cv.height);
  ctx.setTransform(v.s, 0, 0, v.s, v.x, v.y);
  ctx.drawImage(TG.img, 0, 0);
  const k = pxPerMm(), lw = 1.5 * d / v.s;
  // kruhy podle kalibrace – mají sedět na vytištěné kruhy
  if (TG.center && k) {
    ctx.lineWidth = lw;
    for (let r = TG.type.low; r <= 10; r++) {
      ctx.strokeStyle = r === TG.ring ? 'rgba(242,201,76,.95)' : 'rgba(127,209,184,.75)';
      ctx.beginPath(); ctx.arc(TG.center.x, TG.center.y, ringDiam(TG.type, r) / 2 * k, 0, Math.PI * 2); ctx.stroke();
    }
  }
  if (TG.center) {
    ctx.strokeStyle = '#f2c94c'; ctx.lineWidth = 2 * lw; const c = 10 * d / v.s;
    ctx.beginPath(); ctx.moveTo(TG.center.x - c, TG.center.y); ctx.lineTo(TG.center.x + c, TG.center.y);
    ctx.moveTo(TG.center.x, TG.center.y - c); ctx.lineTo(TG.center.x, TG.center.y + c); ctx.stroke();
  }
  if (TG.edge) { ctx.fillStyle = '#f2c94c'; ctx.beginPath(); ctx.arc(TG.edge.x, TG.edge.y, 5 * d / v.s, 0, Math.PI * 2); ctx.fill(); }
  // zásahy v reálné velikosti střely, s číslem bodu
  const mm = holesMm(), res = k ? scoreTarget(TG.type, mm, TG.bullet) : null;
  const rad = k ? Math.max(TG.bullet / 2 * k, 4 * d / v.s) : 8 * d / v.s;
  TG.holes.forEach((h, i) => {
    ctx.fillStyle = 'rgba(217,89,38,.35)'; ctx.strokeStyle = '#ff7a45'; ctx.lineWidth = 2 * lw;
    ctx.beginPath(); ctx.arc(h.x, h.y, rad, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    if (res) {
      ctx.fillStyle = '#fff'; ctx.font = `${Math.round(13 * d / v.s)}px system-ui`; ctx.textAlign = 'left'; ctx.textBaseline = 'bottom';
      const tx = h.x + rad + 2 * d / v.s, ty = h.y - rad / 2;
      ctx.lineWidth = 3 * d / v.s; ctx.strokeStyle = '#000'; ctx.strokeText(String(res.scores[i]), tx, ty);   // čitelné na světlém i tmavém
      ctx.fillText(String(res.scores[i]), tx, ty);
    }
  });
  renderTargetResult(res);
}

function renderTargetResult(res) {
  const box = $('#tg-res'), acts = $('#tg-acts');
  if (!res || !res.count) { box.innerHTML = TG.edge ? '<p class="meta">Zatím žádné zásahy.</p>' : ''; acts.innerHTML = ''; return; }
  const list = [...res.scores].sort((a, b) => b - a);
  box.innerHTML = `
    <div class="summary">
      <div class="stat"><b>${fmtNum(res.points)}</b><span>bodů</span></div>
      <div class="stat"><b>${res.count}</b><span>${plural(res.count, 'zásah', 'zásahy', 'zásahů')}${res.hits < res.count ? ` (${res.count - res.hits} mimo)` : ''}</span></div>
      <div class="stat"><b>${res.group != null ? fmtNum(Math.round(res.group * 10) / 10) : '–'}</b><span>rozptyl mm</span></div>
    </div>
    <div class="meta" style="margin-top:6px">Body: ${list.join(', ')} · posun skupiny: ${offsetText(res.offX, res.offY)}</div>
    <div class="meta">Rozptyl = největší vzdálenost středů dvou zásahů. Zásah dotýkající se čáry se počítá za vyšší hodnotu.</div>`;
  const o = TG.opts || {};
  acts.innerHTML = (o.fields || ['points']).map(f => `<button data-tgapply="${f}">${{ points: `Zapsat ${fmtNum(res.points)} bodů`, hits: `Zapsat ${res.hits} zásahů`, all: 'Zapsat výsledek' }[f]}</button>`).join('')
    + '<button class="ghost" id="tg-undo">Zpět</button>';
  acts.querySelectorAll('[data-tgapply]').forEach(b => b.onclick = () => {
    try { localStorage.setItem('badguns.target', JSON.stringify({ id: TG.type.id, custom: TG.type.id === 'custom' ? { ten: TG.type.ten, step: TG.type.step, low: TG.type.low } : null })); } catch (e) {}
    const r = Object.assign({}, res, { field: b.dataset.tgapply, target: { type: TG.type.id, bullet: TG.bullet, holes: holesMm().map(h => [Math.round(h.x * 10) / 10, Math.round(h.y * 10) / 10]) } });
    if (TG.type.id === 'custom') r.target.ring = { ten: TG.type.ten, step: TG.type.step, low: TG.type.low };
    closeTarget();
    if (o.onApply) o.onApply(r);
  });
  $('#tg-undo').onclick = () => { TG.holes.pop(); redrawTarget(); };
}
