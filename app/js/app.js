'use strict';
pdfjsLib.GlobalWorkerOptions.workerSrc = 'vendor/pdf.worker.min.js';
// Every document is opened with the offline CMaps and standard fonts (copied by scripts/vendor.js; fontExtraProperties
// keeps each font's file, which Edit Text needs): without them, text in
// CID fonts (e.g. PDFs from macOS Pages, which embeds fonts against Adobe's Korean/Japanese/Chinese collections) is not drawn.
{
  // (pdf.js's exports are read-only, so the global is replaced by a copy whose getDocument adds these options)
  const base = new URL('vendor/', location.href).href, lib = pdfjsLib;
  globalThis.pdfjsLib = { ...lib, getDocument: src => lib.getDocument({ cMapUrl: base + 'cmaps/', cMapPacked: true, standardFontDataUrl: base + 'standard_fonts/', fontExtraProperties: true, ...src }) };
}

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const desk = window.desktop || null;            // set by preload.js in the desktop app
const isMac = desk ? desk.platform === 'darwin' : /Mac/.test(navigator.platform);
// platform class: the window chrome differs (traffic lights on the left on macOS, caption buttons on the right on Windows)
document.documentElement.classList.add(desk ? (isMac ? 'mac' : 'win') : 'web');
desk?.onFullscreen?.(v => document.documentElement.classList.toggle('fullscreen', v));
const KEY = 'everythingpdf:';
const COLORS = ['#111111', '#1a3a8f', '#0b6b3a'];
const FONTS = [
  // shown first
  { f: 'Stalemate', cedilla: true }, { f: 'Over the Rainbow', cedilla: true }, { f: 'Caveat' }, { f: 'Cedarville Cursive', plain: true },
  { f: 'Dancing Script' }, { f: 'Give You Glory', cedilla: true }, { f: 'Kristi', plain: true }, { f: 'Mr De Haviland', plain: true },
  { f: 'Norican' }, { f: 'Reenie Beanie', plain: true }, { f: 'Satisfy', plain: true }, { f: 'Zeyada', cedilla: true },
  { f: 'Great Vibes' }, { f: 'Allura' }, { f: 'Alex Brush' }, { f: 'Pinyon Script' },
  { f: 'Ms Madi' }, { f: 'Whisper' }, { f: 'Sacramento', cedilla: true }, { f: 'Parisienne', cedilla: true }, { f: 'Yellowtail', cedilla: true },
  // added in 1.5.0
  { f: 'Arizonia' }, { f: 'Birthstone' }, { f: 'Corinthia' }, { f: 'Ephesis' }, { f: 'Italianno' }, { f: 'Mea Culpa' },
  { f: 'Petit Formal Script' }, { f: 'The Nautigal' }, { f: 'Qwigley', cedilla: true }, { f: 'Comforter' },
  { f: 'La Belle Aurore', cedilla: true }, { f: 'Marck Script', cedilla: true }, { f: 'Kaushan Script' },
];
// a few fonts only have ş/ţ (cedilla), which look the same as ș/ț at signature size;
// 'plain' fonts have no ă/ș/ț at all: signatures use a/s/t there, and they aren't offered for text
// Width of each character in a text run, using a font of the same kind (serif / sans / mono) as the PDF's,
// scaled so the run keeps its real width. Used to place search highlights and auto-fill text precisely.
const MEASURE_FONTS = { serif: '"Times New Roman", Times, serif', monospace: '"Courier New", Courier, monospace' };
const measureCtx = document.createElement('canvas').getContext('2d');
function charWidths(it) {
  measureCtx.font = '100px ' + (MEASURE_FONTS[it.ff] || 'Helvetica, Arial, sans-serif');
  const s = [...it.str], ws = s.map(ch => measureCtx.measureText(ch).width), total = ws.reduce((a, b) => a + b, 0) || 1, k = it.w / total;
  return ws.map(w => w * k);
}
const fixText = (t, font) => {
  const o = FONTS.find(x => x.f === font);
  if (o?.plain) return t.replace(/[ăĂșȘşŞțȚţŢ]/g, c => c.normalize('NFD')[0]);
  return o?.cedilla ? t.replace(/ș/g, 'ş').replace(/Ș/g, 'Ş').replace(/ț/g, 'ţ').replace(/Ț/g, 'Ţ') : t;
};
const store = {
  get(k, d) { try { const v = localStorage.getItem(KEY + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(KEY + k, JSON.stringify(v)); } catch {} },
};
function icon(id) { return `<svg class="i"><use href="#i-${id}"/></svg>`; }

// In-app dialog with the same look on macOS and Windows (instead of native message boxes / confirm()).
// buttons: [{ label, value, kind: 'primary' | 'danger' | '', left: true to push it to the left }]
// Resolves with the clicked button's value; Esc or a click outside resolves with null.
let askOpen = null;
// input: { label, value, placeholder } adds a text field; the primary button then resolves with what was typed.
function ask({ title, message = '', items = null, tone = 'warn', buttons, input = null }) {
  askOpen?.(null);
  return new Promise(resolve => {
    const wrap = document.createElement('div'); wrap.className = 'askwrap';
    const card = document.createElement('div'); card.className = 'askcard'; card.setAttribute('role', 'alertdialog'); card.setAttribute('aria-modal', 'true');
    const ic = document.createElement('div'); ic.className = 'askicon ' + tone; ic.innerHTML = icon(tone === 'save' ? 'save' : tone === 'danger' ? 'trash' : 'alert');
    const body = document.createElement('div'); body.className = 'askbody';
    const h = document.createElement('h3'); h.textContent = title; body.append(h);
    if (message) { const p = document.createElement('p'); p.textContent = message; body.append(p); }
    if (items?.length) { const ul = document.createElement('ul'); for (const t of items) { const li = document.createElement('li'); li.innerHTML = icon('doc'); li.append(t); ul.append(li); } body.append(ul); }
    let field = null;
    if (input) {
      const l = document.createElement('label'); l.className = 'askfield'; l.textContent = input.label;
      field = document.createElement('input'); field.className = 'input'; field.maxLength = 60; field.spellcheck = false; field.autocomplete = 'off'; field.value = input.value || ''; field.placeholder = input.placeholder || '';
      l.append(field); body.append(l);
    }
    const row = document.createElement('div'); row.className = 'askbtns';
    let primary = null;
    const done = v => { askOpen = null; document.removeEventListener('keydown', onKey, true); wrap.classList.remove('show'); setTimeout(() => wrap.remove(), 140); resolve(v); };
    for (const b of buttons) {
      const el = document.createElement('button'); el.className = 'btn' + (b.kind ? ' ' + b.kind : '') + (b.left ? ' left' : ''); el.textContent = b.label;
      el.onclick = () => done(field && b.kind === 'primary' ? field.value.trim() : b.value); row.append(el);
      if (b.kind === 'primary') primary = el;
    }
    if (field && primary) { const ok = () => { primary.disabled = !field.value.trim(); }; field.oninput = ok; ok(); }
    const onKey = e => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); done(null); }
      else if (e.key === 'Enter' && primary && document.activeElement?.tagName !== 'BUTTON') { e.preventDefault(); e.stopPropagation(); primary.click(); }
      else if (e.key === 'Tab') {                                 // keep focus inside the dialog
        const f = [...card.querySelectorAll('input, button:not(:disabled)')], i = f.indexOf(document.activeElement);
        e.preventDefault(); f[(i + (e.shiftKey ? -1 : 1) + f.length) % f.length].focus();
      }
    };
    document.addEventListener('keydown', onKey, true);
    wrap.addEventListener('pointerdown', e => { if (e.target === wrap) done(null); });
    card.append(ic, body, row); wrap.append(card); document.body.append(wrap);
    askOpen = done;
    requestAnimationFrame(() => { wrap.classList.add('show'); (field || primary || row.lastChild).focus(); field?.select(); });
  });
}
let toastTimer;
function toast(msg, err) {
  const t = $('#toast'); t.textContent = msg; t.classList.toggle('err', !!err); t.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), 3200);
}

/* ================= recent files: desktop backend or in-memory (browser) ================= */
const mem = { list: [], bytes: new Map() };
const api = desk ? {
  list: () => desk.recents.list(), open: p => desk.recents.open(p), update: (p, x) => desk.recents.update(p, x),
  remove: p => desk.recents.remove(p), clear: () => desk.recents.clear(), reveal: p => desk.recents.reveal(p),
} : {
  list: async () => mem.list.map(r => ({ ...r, exists: true })),
  open: async p => { const r = mem.list.find(x => x.path === p); if (!r) return null; memAdd(r.name, mem.bytes.get(p)); return { name: r.name, path: p, bytes: mem.bytes.get(p).slice() }; },
  update: async (p, x) => { const r = mem.list.find(y => y.path === p); if (r) Object.assign(r, x); },
  remove: async p => { mem.list = mem.list.filter(x => x.path !== p); mem.bytes.delete(p); },
  clear: async () => { mem.list = mem.list.filter(x => x.starred); },
  reveal: null,
};
function memAdd(name, bytes) {
  const p = 'mem:' + name + ':' + bytes.length;
  mem.bytes.set(p, bytes.slice());
  const old = mem.list.find(x => x.path === p);
  mem.list = [{ path: p, name, size: bytes.length, openedAt: Date.now(), starred: old?.starred || false, thumb: old?.thumb || null }, ...mem.list.filter(x => x.path !== p)];
  return p;
}

/* ================= state ================= */
const state = {
  view: 'recent', doc: null, bytes: null, name: '', path: null, thumb: null,
  scale: 1, pages: [], items: [], sel: null, pending: null,
  undo: [], redo: [], version: 0, savedVersion: 0, saving: false, loadId: 0,
  mode: null, crop: null, protect: null, previewBytes: null, pendingTool: null, isNew: false, encrypted: false, ocr: new Map(), form: new Map(),
};
let uid = 0;
const isDirty = () => !!state.doc && state.version !== state.savedVersion;

/* ================= busy overlay ================= */
let busyTimer = null;
function busy(msg, frac) {
  $('#busyMsg').textContent = msg || 'Working…';
  $('#busyBar').style.width = frac == null ? '0' : Math.round(clamp(frac, 0, 1) * 100) + '%';
  $('#busyBar').parentElement.style.visibility = frac == null ? 'hidden' : 'visible';
  if (!$('#busy').classList.contains('show') && !busyTimer) busyTimer = setTimeout(() => $('#busy').classList.add('show'), 180);
}
function idle() { clearTimeout(busyTimer); busyTimer = null; $('#busy').classList.remove('show'); }
const nextFrame = () => new Promise(r => setTimeout(r, 0));

/* ================= views ================= */
function showEditor(on) {
  $('#home').hidden = on; $('#side').hidden = on; $('#editor').hidden = !on;
  $('#topHome').hidden = on; $('#topEditor').hidden = !on;
}
// The marker behind the current page in the sidebar. Placed again whenever the sidebar appears or changes size.
function placeNavPill() {
  const on = $('.navitem.on');
  if (on && on.offsetParent) $('.navpill').style.transform = `translateY(${on.offsetTop}px)`;
}
new ResizeObserver(placeNavPill).observe($('#side'));
const HOME_TOOLS = ['merge', 'word2pdf', 'img2pdf', 'batch', 'compare'];
function setView(v) {
  state.view = v;
  const nav = HOME_TOOLS.includes(v) ? 'tools' : v;
  $$('.navitem').forEach(n => n.classList.toggle('on', n.dataset.view === nav));
  placeNavPill();
  refreshHome();
}
const fmtSize = b => b < 1024 * 1024 ? Math.max(1, Math.round(b / 1024)) + ' KB' : (b / 1048576).toFixed(1) + ' MB';
function fmtDate(t) {
  const d = new Date(t), now = new Date();
  const day = x => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = (day(now) - day(d)) / 864e5;
  const hm = d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  if (diff === 0) return 'Today, ' + hm;
  if (diff === 1) return 'Yesterday, ' + hm;
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', ...(d.getFullYear() !== now.getFullYear() ? { year: 'numeric' } : {}) });
}
const folderOf = p => (p && !p.startsWith('mem:')) ? p.replace(/[\\/][^\\/]*$/, '') : '';

let homeReq = 0;
const QUICK_TOOLS = ['sign', 'merge', 'split', 'compress', 'pdf2word', 'word2pdf', 'protect', 'ocr'];
// Home's sheet of paper: the user's newest signature (or their name in the chosen signature font) on the line, with today's date.
// The signature is written in once, when the window first shows Home.
let sheetWritten = false;
// A signature without the empty space around it, and where its baseline is (0–1 from the top): the lowest row that is
// still as busy as the letters themselves, so a tail from a g or y doesn't count.
const inkCache = new Map();
function sigInk(sig) {
  if (!inkCache.has(sig.src)) inkCache.set(sig.src, (async () => {
    const whole = { src: sig.src, ratio: sig.ratio || 3, base: 1 };
    try {
      const im = new Image(); im.src = sig.src; await im.decode();
      const k = Math.min(1, 900 / im.naturalWidth), c = document.createElement('canvas'); c.width = Math.round(im.naturalWidth * k); c.height = Math.round(im.naturalHeight * k);
      const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(im, 0, 0, c.width, c.height);
      const d = g.getImageData(0, 0, c.width, c.height).data, rows = new Array(c.height).fill(0);
      let x0 = c.width, x1 = -1, y0 = c.height, y1 = -1;
      for (let y = 0; y < c.height; y++) for (let x = 0; x < c.width; x++) {
        const i = (y * c.width + x) * 4;
        if (d[i + 3] < 40 || d[i] + d[i + 1] + d[i + 2] > 690) continue;
        rows[y]++; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      }
      if (x1 < 0) return whole;
      const w = x1 - x0 + 1, h = y1 - y0 + 1, busy = [...rows].sort((p, q) => q - p).slice(0, Math.max(1, Math.round(h * .3))).reduce((p, q, _, l) => p + q / l.length, 0);
      let base = y1; while (base > y0 + h * .55 && rows[base] < busy * .5) base--;
      const o = document.createElement('canvas'); o.width = w; o.height = h; o.getContext('2d').drawImage(c, x0, y0, w, h, 0, 0, w, h);
      return { src: o.toDataURL(), ratio: w / h, base: (base - y0 + 1) / h };
    } catch { return whole; }
  })());
  return inkCache.get(sig.src);
}
function drawSheet() {
  const box = $('.sheetsig'); if (!box) return;
  const sig = loadLib()[0], name = Fill.values().name;
  box.innerHTML = '';
  $('.sheet').classList.toggle('unsigned', !sig);
  if (sig) sigInk(sig).then(k => {
    if (!box.isConnected || loadLib()[0]?.src !== sig.src) return;
    // as large as the space allows, resting on the line; what hangs below (g, y) crosses it, as on paper
    const h = Math.min(box.clientWidth / k.ratio, 84 / k.base, 16 / Math.max(.01, 1 - k.base)), img = Object.assign(new Image(), { src: k.src, alt: 'Your signature' });
    img.style.height = h + 'px'; img.style.bottom = -h * (1 - k.base) + 'px'; box.replaceChildren(img);
  });
  else if (name) {
    const f = store.get('font', 'Great Vibes'), s = document.createElement('span'); s.textContent = fixText(name, f); s.style.fontFamily = `"${f}"`; box.append(s);
    document.fonts.load(`46px "${f}"`, name).then(() => { const k = (box.clientWidth - 16) / (s.offsetWidth - 16); if (k < 1) s.style.fontSize = Math.floor(46 * k) + 'px'; });
  }
  $('.sheetdate').textContent = formatDate(Date.now(), dateFormat());
  $('.sheetcap.a').textContent = sig ? name || 'Signature' : 'Add your signature';
  if (!sheetWritten && (sig || name)) { sheetWritten = true; box.classList.add('write'); }
}
const esc = s => String(s).replace(/[<&>"]/g, c => ({ '<': '&lt;', '&': '&amp;', '>': '&gt;', '"': '&quot;' }[c]));

// Home (recent) and starred share one layout; the static part is built once per view so the
// search field keeps focus while only the document list is redrawn.
function buildLibrary(body, v) {
  body.innerHTML = ''; body.dataset.view = v;
  if (v === 'recent') {
    body.insertAdjacentHTML('beforeend', `
      <section class="desk">
        <div>
          <h1>Sign and edit PDFs on your own computer</h1>
          <p>Drop a file anywhere in this window, or open one. Your documents are never uploaded.</p>
          <div class="deskact"><button class="btn primary" data-act="open">${icon('open')}<span>Open file</span></button><kbd>${isMac ? '⌘O' : 'Ctrl+O'}</kbd></div>
        </div>
        <div class="sheetwrap"><button class="sheet" data-act="sheet" title="My Signatures">
          <span class="sheettext">I have read this document and agree to its terms.</span>
          <span class="sheetsig"></span><span class="sheetcap a"></span>
          <span class="sheetdate"></span><span class="sheetcap b">Date</span>
        </button></div>
      </section>
      <section class="quick">
        <div class="sechead"><h2>Quick tools</h2><button class="link" data-act="tools">All tools</button></div>
        <div class="qgrid"></div>
      </section>`);
    drawSheet();
    Tools.drawQuickTools($('.qgrid', body), QUICK_TOOLS);
    $('[data-act="open"]', body).onclick = openDialog;
    $('[data-act="sheet"]', body).onclick = () => loadLib().length ? setView('signatures') : openModal(null);
    $('[data-act="tools"]', body).onclick = () => setView('tools');
  }
  body.insertAdjacentHTML('beforeend', `
    <section class="library">
      <div class="sechead">
        <h2>${v === 'recent' ? 'Recent' : 'Starred documents'}</h2>
        <label class="search">${icon('search')}<input id="search" type="search" placeholder="Search by name" autocomplete="off" spellcheck="false"></label>
        <div class="layoutseg" role="group" aria-label="View">
          <button data-l="grid" title="Grid">${icon('cards')}</button><button data-l="list" title="List">${icon('rows')}</button>
        </div>
        <button class="btn ghost small" data-act="clear" hidden>Clear list</button>
      </div>
      <div id="libList"></div>
    </section>`);
  $('#search').oninput = () => fillLibrary();
  $('#search').onkeydown = e => { if (e.key === 'Escape' && e.target.value) { e.stopPropagation(); e.target.value = ''; fillLibrary(); } };
  $$('.layoutseg button', body).forEach(b => b.onclick = () => { store.set('homeLayout', b.dataset.l); fillLibrary(); });
  $('[data-act="clear"]', body).onclick = async () => { await api.clear(); fillLibrary(); };
}

async function refreshHome() {
  const v = state.view;
  const body = $('#homeBody');
  $('#home').dataset.view = v;
  $('#homeTitle').textContent = { recent: 'Home', starred: 'Starred', signatures: 'My Signatures', tools: 'PDF Tools', merge: 'Merge PDF', word2pdf: 'Word to PDF', profile: 'My Details', settings: 'Settings', img2pdf: 'Images to PDF', batch: 'Batch Process', compare: 'Compare PDFs' }[v];
  $('#homeBack').hidden = !HOME_TOOLS.includes(v);
  if (['recent', 'starred'].includes(v)) {
    $('#homeActions').innerHTML = '';
    if (body.dataset.view !== v) buildLibrary(body, v);
    else if (v === 'recent') drawSheet();
    return fillLibrary();
  }
  const req = ++homeReq;
  const list = await api.list();
  if (req !== homeReq) return;
  updateCounts(list);
  body.innerHTML = ''; body.dataset.view = v;
  const actions = $('#homeActions'); actions.innerHTML = '';
  if (v === 'signatures') return drawSignaturesView(body, loadLib());
  if (v === 'profile') return Fill.drawProfileView(body);
  if (v === 'settings') return Settings.draw(body);
  if (v === 'img2pdf') return Extras.drawImagesView(body, actions);
  if (v === 'batch') return Extras.drawBatchView(body, actions);
  if (v === 'compare') return Extras.drawCompareView(body, actions);
  if (v === 'tools') return Tools.drawToolsView(body);
  if (v === 'merge') return Tools.drawMergeView(body, actions);
  if (v === 'word2pdf') return Tools.drawWordView(body);
}
function updateCounts(list) {
  $('#starCount').textContent = list.filter(r => r.starred).length || '';
  $('#sigCount').textContent = loadLib().length || '';
}

async function fillLibrary() {
  const req = ++homeReq;
  const list = await api.list();
  if (req !== homeReq) return;
  updateCounts(list);
  const v = state.view, box = $('#libList'); if (!box) return;
  const layout = store.get('homeLayout', 'grid');
  $$('#homeBody .layoutseg button').forEach(b => b.classList.toggle('on', b.dataset.l === layout));
  const clear = $('#homeBody [data-act="clear"]'); if (clear) clear.hidden = !(v === 'recent' && list.some(r => !r.starred));
  const q = ($('#search')?.value || '').trim().toLowerCase();
  let rows = v === 'starred' ? list.filter(r => r.starred) : list;
  const total = rows.length;
  if (q) rows = rows.filter(r => r.name.toLowerCase().includes(q));
  $('#homeBody .library .sechead').classList.toggle('bare', !total);
  box.innerHTML = '';
  if (!rows.length) {
    box.innerHTML = q ? `<div class="libempty"><b>No results</b><span>No document has “${esc(q)}” in its name.</span></div>`
      : v === 'starred' ? `<div class="libempty">${icon('star')}<b>No starred documents</b><span>Click the star on a document in Home to find it quickly here.</span></div>`
      : `<div class="libempty">${icon('clock')}<b>You haven’t opened any documents yet</b><span>PDFs you open appear here, so you can get back to them in one click.</span></div>`;
    return;
  }
  const actions = r => `${api.reveal && r.exists ? `<button class="iconbtn" data-a="reveal" title="${isMac ? 'Show in Finder' : 'Show in folder'}">${icon('folder')}</button>` : ''}<button class="iconbtn" data-a="remove" title="Remove from list">${icon('x')}</button>`;
  const starBtn = r => `<button class="iconbtn star${r.starred ? ' on' : ''}" data-a="star" title="${r.starred ? 'Unstar' : 'Star'}">${icon('star')}</button>`;
  let wrap;
  if (layout === 'grid') {
    wrap = document.createElement('div'); wrap.className = 'docgrid';
  } else {
    wrap = document.createElement('table'); wrap.className = 'files';
    wrap.innerHTML = `<colgroup><col style="width:68px"><col><col style="width:150px"><col class="col-size" style="width:96px"><col style="width:${api.reveal ? 84 : 48}px"></colgroup>
      <thead><tr><th></th><th>Name</th><th>Opened</th><th class="col-size">Size</th><th></th></tr></thead><tbody></tbody>`;
  }
  const tb = layout === 'grid' ? wrap : $('tbody', wrap);
  for (const r of rows) {
    const sub = r.exists ? (folderOf(r.path) || 'PDF') : 'The file was moved or deleted';
    const thumb = `<div class="thumb">${r.thumb ? '<img alt="" draggable="false">' : icon('doc')}</div>`;
    let el;
    if (layout === 'grid') {
      el = document.createElement('div'); el.className = 'doccard' + (r.exists ? '' : ' missing');
      el.innerHTML = `<div class="docthumb">${thumb}${starBtn(r)}<div class="acts">${actions(r)}</div></div>
        <div class="docmeta"><div class="fname"></div><div class="fsub"><span>${fmtDate(r.openedAt)}</span><span class="dotsep">·</span><span>${fmtSize(r.size || 0)}</span></div></div>`;
      el.title = r.exists ? r.path : sub;
    } else {
      el = document.createElement('tr'); el.className = 'row' + (r.exists ? '' : ' missing');
      el.innerHTML = `<td>${thumb}</td>
        <td><div class="namewrap"><div style="min-width:0"><div class="fname"></div><div class="fsub"></div></div>${starBtn(r)}</div></td>
        <td class="cell-muted">${fmtDate(r.openedAt)}</td><td class="cell-muted col-size">${fmtSize(r.size || 0)}</td>
        <td><div class="acts">${actions(r)}</div></td>`;
      $('.fsub', el).textContent = sub;
    }
    el.tabIndex = 0;
    if (r.thumb) { const im = $('img', el); im.onload = () => im.classList.toggle('wide', im.naturalWidth > im.naturalHeight); im.src = r.thumb; }
    $('.fname', el).textContent = r.name.replace(/\.pdf$/i, '');
    $('[data-a="star"]', el).onclick = async e => { e.stopPropagation(); await api.update(r.path, { starred: !r.starred }); fillLibrary(); };
    $('[data-a="remove"]', el).onclick = async e => { e.stopPropagation(); await api.remove(r.path); fillLibrary(); };
    const rv = $('[data-a="reveal"]', el); if (rv) rv.onclick = e => { e.stopPropagation(); api.reveal(r.path); };
    const open = async () => { if (!r.exists) { toast('The file is no longer in that location.', true); return; } openDocument(await api.open(r.path)); };
    el.onclick = open;
    el.onkeydown = e => { if (e.key === 'Enter' && e.target === el) open(); };
    tb.append(el);
  }
  box.append(wrap);
}

function drawSignaturesView(body, lib) {
  const grid = document.createElement('div'); grid.className = 'siggrid';
  lib.forEach((s, i) => {
    const c = document.createElement('div'); c.className = 'sigcard';
    c.innerHTML = `<span class="sigrest"><img alt="signature"></span><button class="iconbtn" title="Delete signature">${icon('trash')}</button>`;
    sigInk(s).then(k => { const im = $('img', c), h = Math.min(180 / k.ratio, 62 / k.base); im.src = k.src; im.style.height = h + 'px'; im.style.bottom = -h * (1 - k.base) + 'px'; });
    $('button', c).onclick = async () => {
      const ok = await ask({ tone: 'danger', title: 'Delete this signature?', message: 'It will be removed from this computer. Documents you already signed are not affected.' + (Layouts.uses(s.src) ? ' Saved layouts that use it will leave it out.' : ''),
        buttons: [{ label: 'Cancel', value: false }, { label: 'Delete', value: true, kind: 'primary' }] });
      if (ok) { lib.splice(i, 1); saveLib(lib); refreshHome(); }
    };
    grid.append(c);
  });
  const add = document.createElement('button'); add.className = 'sigcard add';
  add.innerHTML = `${icon('plus')}Add signature`;
  add.onclick = () => openModal(null);
  grid.append(add);
  body.innerHTML = `<p class="muted" style="margin:0 0 8px">Signatures are stored only on this computer. Use them from the “Sign” button when a document is open. The first one is shown on Home.</p>`;
  body.append(grid);
}

/* ================= tabs: several documents open at once ================= */
// Each tab keeps its own document state; the active tab's values live in `state` while it is shown.
const TAB_FIELDS = ['doc', 'bytes', 'name', 'path', 'thumb', 'items', 'sel', 'undo', 'redo', 'version', 'savedVersion', 'protect', 'isNew', 'encrypted', 'ocr', 'form', 'scale', 'saveMode'];
const tabs = [];
let activeTab = null;
const onHome = () => $('#editor').hidden;
const tabDirty = t => t === activeTab ? state.version !== state.savedVersion : t.version !== t.savedVersion;
const anyDirty = () => tabs.some(tabDirty);
function stashActive() {
  if (!activeTab) return;
  for (const k of TAB_FIELDS) activeTab[k] = state[k];
  if (!onHome() && state.pages.length) activeTab.anchor = captureAnchor();
}
function leaveDocument() {             // hide the current document (it stays open in its tab)
  typing?.finish(); stopPlacing(); closePop(); Annot.setTool(null); Annot.setEdit(false);
  if (typeof Tools !== 'undefined') Tools.closeAll();
  OCR.reset(); Nav.reset(); Fill.closeSuggest(); Search.reset();
  stashActive();
  teardownPages();
  state.previewBytes = null; state.mode = null; state.crop = null;
}
async function activateTab(t, fresh = false) {
  if (t === activeTab && !onHome()) return;
  const prev = !onHome() ? activeTab : null;           // a side-by-side document taking over: the old one moves to its place
  if (activeTab && !onHome()) leaveDocument();
  activeTab = t;
  for (const k of TAB_FIELDS) state[k] = t[k];
  state.previewBytes = null; state.mode = null; state.crop = null; state.pending = null;
  document.title = t.name + ' — EverythingPDF';
  $('#lockBadge').hidden = !state.protect;
  showEditor(true); renderTabs(); updateDirty(); updateHistoryButtons();
  const id = ++state.loadId;
  await setupPages(id, !fresh && !!t.anchor);
  if (id !== state.loadId) return;
  if (!fresh && t.anchor) restoreAnchor(t.anchor);
  renderItems();
  OCR.start();
  Nav.start();
  Search.refresh();
  if (Split.isSplit(t)) Split.swapped(t, prev);
}
function renderTabs() {
  if (tabs.length > 0 && desk?.prepareWindow && !renderTabs.spare) { renderTabs.spare = true; desk.prepareWindow(); }   // so a move to a new window is instant
  const bar = $('#tabs'); bar.innerHTML = '';
  bar.hidden = !tabs.length;
  if (!tabs.length) return;
  const home = document.createElement('button'); home.className = 'tab0' + (onHome() ? ' on' : ''); home.title = 'Documents and tools';
  home.innerHTML = icon('home') + '<span>Home</span>'; home.onclick = goHome; bar.append(home);
  for (const t of tabs) {
    const el = document.createElement('div'); el.className = 'dtab' + (t === activeTab && !onHome() ? ' on' : '');
    el.title = t.path && !t.path.startsWith('mem:') ? t.path : t.name;
    const name = document.createElement('span'); name.className = 'dname'; name.textContent = t.name.replace(/\.pdf$/i, '');
    const dot = document.createElement('i'); dot.className = 'ddot'; dot.hidden = !tabDirty(t);
    const x = document.createElement('button'); x.className = 'dx'; x.title = 'Close document'; x.innerHTML = icon('x');
    x.onclick = e => { e.stopPropagation(); closeTab(t); };
    el.append(name, dot, x);
    el.onclick = () => activateTab(t);
    el.onauxclick = e => { if (e.button === 1) closeTab(t); };
    if (t.arrived) { el.classList.add('arrive'); delete t.arrived; }
    if (typeof Split !== 'undefined') { Split.dragTab(el, t); if (Split.isSplit(t)) { el.classList.add('insplit'); el.title += ' — shown side by side'; } }
    bar.append(el);
  }
  bar.querySelector('.dtab.on')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}
async function closeTab(t, force = false) {
  if (!t) return;
  if (!force && tabDirty(t) && !(await confirmDiscard([t]))) return;
  Split.close(t);
  const idx = tabs.indexOf(t), wasActive = t === activeTab, visible = wasActive && !onHome();
  if (wasActive) {
    if (visible) leaveDocument(); else stashActive();
    state.doc = null; activeTab = null;
  }
  t.doc?.destroy(); Recovery.drop(t);
  tabs.splice(idx, 1);
  updateDirty();
  if (visible) {
    const next = tabs[Math.min(idx, tabs.length - 1)];
    if (next) return activateTab(next);
    showEditor(false); document.title = 'EverythingPDF'; refreshHome();
  }
  renderTabs();
}
// Move a document to a window of its own (dragged out of the window, or "Move to New Window"); at: screen point
// everything another window needs to carry on with a document, unsaved work included
async function tabPayload(t) {
  if (t === activeTab) { const ed = document.activeElement; if (ed?.isContentEditable) { ed.blur(); await nextFrame(); } stashActive(); }
  return {
    name: t.name, path: t.path && !t.path.startsWith('mem:') ? t.path : null, bytes: t.bytes, isNew: t.isNew,
    moved: { items: t.items, fonts: PdfFonts.pack(t.items), form: [...(t.form || new Map())], protect: t.protect, saveMode: t.saveMode, dirty: tabDirty(t) },
  };
}
// the tab shrinks and fades out of the bar before the document leaves this window
const quiet = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
function tabLeaves(t) {
  const el = [...document.querySelectorAll('.dtab')][tabs.indexOf(t)];
  if (!el || quiet()) return Promise.resolve();
  const w = el.getBoundingClientRect().width;
  return el.animate([{ opacity: 1, maxWidth: w + 'px', minWidth: '0px' }, { opacity: 0, maxWidth: '0px', minWidth: '0px', paddingLeft: '0px', paddingRight: '0px', marginLeft: '-4px' }],
    { duration: 170, easing: 'cubic-bezier(.4,0,1,1)', fill: 'forwards' }).finished.catch(() => {});
}
async function moveToNewWindow(t, at) {
  if (!desk?.newWindow || !t) return;
  const doc = await tabPayload(t);
  await Promise.all([desk.newWindow(doc, at), tabLeaves(t)]);
  await closeTab(t, true);
  closeIfEmpty();
}
// a window left with no documents (after its tabs moved elsewhere) closes, as long as another window stays open
async function closeIfEmpty(toId) {
  if (tabs.length || !desk?.closeMe) return;
  if ((await desk.windowCount()) > 1) desk.closeMe(toId);
}
let myWinId = null, spareGen = 0;     // spareGen: bumped when this window is emptied back into a spare
if (desk?.windowId) {
  desk.windowId().then(id => { myWinId = id; });
  // another window took one of our tabs (dragged onto it) or asked for all of them (Merge All Windows)
  desk.onGiveTab(async (i, name, to) => {
    const t = tabs[i]?.name === name ? tabs[i] : tabs.find(x => x.name === name); if (!t) return;
    const doc = await tabPayload(t); desk.handTab(to, doc); await tabLeaves(t); await closeTab(t, true); closeIfEmpty(to);
  });
  // a tab is being pulled toward this (hidden) window: show its first page right away, until the real one is drawn
  desk.onTearPreview?.(p => {
    if (state.doc || !p?.src) return;
    showEditor(true);
    $('#pages').innerHTML = `<div class="page tearprev" style="aspect-ratio:${p.w}/${p.h};width:min(calc(100% - 64px),${Math.round(p.w * 1.5)}px)"><img alt="" src="${p.src}"></div>`;
  });
  // this window was a torn-off tab that snapped back: empty it and wait as the spare
  desk.onResetSpare?.(async () => { spareGen++; if (!state.doc) $('#pages').innerHTML = ''; for (const t of [...tabs]) await closeTab(t, true); if (!tabs.length) { showEditor(false); document.title = 'EverythingPDF'; } });
  desk.onGiveAll(async to => {
    for (const t of [...tabs]) { desk.handTab(to, await tabPayload(t)); await closeTab(t, true); }
    desk.closeMe(to);
  });
}
async function mergeAllWindows() {
  const n = await desk.mergeAll();
  if (!n) toast('There are no other windows to bring back.');
}
// Every open document in a window of its own, arranged in a grid on this screen (this window keeps the one in view).
const splitGrid = (n, layout) => layout === 'stack' ? { cols: 1, rows: n } : layout === 'grid' ? { cols: Math.ceil(Math.sqrt(n)), rows: Math.ceil(n / Math.ceil(Math.sqrt(n))) } : { cols: n, rows: 1 };
async function splitAllWindows(layout) {
  if (!desk?.newWindow || tabs.length < 2) return;
  if (!layout) return Split.splitDialog();
  const keep = !onHome() && activeTab ? activeTab : tabs[0];
  const n = tabs.length, { cols, rows } = splitGrid(n, layout);
  const A = { x: screen.availLeft ?? 0, y: screen.availTop ?? 0, w: screen.availWidth, h: screen.availHeight };
  const cell = k => ({ x: A.x + (k % cols) * A.w / cols, y: A.y + Math.floor(k / cols) * A.h / rows, width: A.w / cols, height: A.h / rows });
  if (keep !== activeTab || onHome()) await activateTab(keep);
  const others = tabs.filter(t => t !== keep);
  for (let k = 0; k < others.length; k++) await moveToNewWindow(others[k], { bounds: cell(k + 1), fromSource: true });
  await desk.setBounds(cell(0));
  setTimeout(() => { if (state.pages.length && !onHome()) setScale(fitScale(false)); }, 60);   // fit the page to the smaller window
}
function cycleTab(step) {
  if (!tabs.length) return;
  const i = onHome() ? (step > 0 ? -1 : 0) : tabs.indexOf(activeTab);
  activateTab(tabs[(i + step + tabs.length) % tabs.length]);
}

/* ================= open / close documents ================= */
async function openDialog() {
  if (desk) { const f = await desk.openPdf(); if (f) openDocument(f); else state.pendingTool = null; }
  else $('#fileIn').click();
}
function openWithTool(tool) { state.pendingTool = tool; openDialog(); }
async function openBrowserFile(file) {
  if (!file) return;
  if (file.type !== 'application/pdf' && !/\.pdf$/i.test(file.name)) { toast('Choose a PDF file.', true); return; }
  const bytes = new Uint8Array(await file.arrayBuffer());
  openDocument({ name: file.name, path: memAdd(file.name, bytes), bytes });
}
async function openDocument(f) {
  if (!f) return;
  if (f.error) { toast('The file is no longer in that location.', true); refreshHome(); return; }
  let already = f.path && tabs.find(t => t.path === f.path);
  if (already && f.restored) {                          // restored after a crash while the original is open too
    if (tabDirty(already)) f.path = null; else await closeTab(already, true);
    already = null;
  }
  if (already) {                                        // already open → just switch to its tab
    await activateTab(already);
    if (state.pendingTool) { const tool = state.pendingTool; state.pendingTool = null; Tools.run(tool); }
    return;
  }
  const bytes = new Uint8Array(f.bytes);
  let doc;
  try { doc = await pdfjsLib.getDocument({ data: bytes.slice(), isEvalSupported: false }).promise.then(PdfText.fix); }
  catch (e) {
    toast(e?.name === 'PasswordException' ? 'This PDF is password-protected and can’t be opened.' : 'This file doesn’t look like a valid PDF.', true);
    return;
  }
  const encrypted = (await doc.getPermissions().catch(() => null)) !== null;   // instant (no second full parse of the file)
  const t = { doc, bytes, name: f.name, path: f.path || null, thumb: null, items: [], sel: null, undo: [], redo: [],
    version: f.isNew ? 1 : 0, savedVersion: 0, protect: null, isNew: !!f.isNew, encrypted, ocr: new Map(), form: new Map(), scale: 1, anchor: null };
  tabs.splice(activeTab ? tabs.indexOf(activeTab) + 1 : tabs.length, 0, t);   // new tab opens next to the current one
  await activateTab(t, true);
  if (t !== activeTab) return;
  if (f.moved) {                                        // moved here from another window, with its unsaved work
    const m = f.moved; t.arrived = true;
    await PdfFonts.unpack(m.fonts); if (t !== activeTab) return;
    // tell the main process when the first page is on screen: a new window fades in only then
    (function shown(k = 0) { if (state.pages[0]?.canvas || k > 60) desk?.docShown?.(); else requestAnimationFrame(() => shown(k + 1)); })();
    if (!quiet() && !f.newWindow) $('#pages').animate([{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }], { duration: 240, easing: 'cubic-bezier(0,0,.2,1)' });
    state.items = m.items || []; state.form = new Map(m.form || []); state.protect = m.protect || null; state.saveMode = m.saveMode || null;
    uid = Math.max(uid, ...state.items.map(i => +i.id || 0));
    if (m.dirty) { state.version = Math.max(state.version, 1); state.savedVersion = 0; }
    $('#lockBadge').hidden = !state.protect;
    renderItems(); updateDirty(); renderTabs();
  }
  if (f.path) makeThumb(state.loadId);
  if (encrypted) toast('The author restricted this document. You can read it, but not change it.', true);
  if (state.pendingTool) { const tool = state.pendingTool; state.pendingTool = null; Tools.run(tool); }
}
function teardownPages() {
  if (io) { io.disconnect(); io = null; }
  state.pages.forEach(p => { p.task?.cancel(); if (p.canvas) p.canvas.width = 0; });
  state.pages = []; $('#pages').innerHTML = '';
}
// Re-open the working bytes (or a live preview) in the viewer, keeping zoom and scroll position.
async function reloadView() {
  const id = ++state.loadId;
  const bytes = state.previewBytes || state.bytes;
  const doc = await pdfjsLib.getDocument({ data: bytes.slice(), isEvalSupported: false }).promise.then(PdfText.fix);
  if (id !== state.loadId) { doc.destroy(); return; }
  const anchor = captureAnchor();
  teardownPages();
  if (state.doc) state.doc.destroy();
  state.doc = doc; if (activeTab) activeTab.doc = doc;
  await setupPages(id, true);
  restoreAnchor(anchor);
  renderItems();
  if (typeof Tools !== 'undefined') Tools.afterReload();
  OCR.start();
  Nav.start();
  Search.refresh();
}
function captureAnchor() {
  if (!state.pages.length) return null;
  const vr = viewer.getBoundingClientRect(), p = pageAtY(vr.top + 1), r = p.el.getBoundingClientRect();
  return { i: state.pages.indexOf(p), f: (vr.top - r.top) / r.height, left: viewer.scrollLeft };
}
function restoreAnchor(a) {
  if (!a) return;
  const p = state.pages[Math.min(a.i, state.pages.length - 1)]; if (!p) return;
  viewer.scrollTop = p.el.offsetTop + a.f * p.el.offsetHeight; viewer.scrollLeft = a.left;
  updatePager();
}
async function goHome() {                 // documents stay open in their tabs
  if (activeTab && !onHome()) leaveDocument();
  state.loadId++;
  showEditor(false); document.title = 'EverythingPDF';
  renderTabs(); refreshHome();
}
async function makeThumb(id) {
  try {
    const p = state.pages[0], path = state.path; if (!p) return;
    const s = 104 / p.w, vp = p.page.getViewport({ scale: s });
    const cv = document.createElement('canvas'); cv.width = Math.ceil(vp.width); cv.height = Math.ceil(vp.height);
    await p.page.render({ canvasContext: cv.getContext('2d', { alpha: false }), viewport: vp }).promise;
    const thumb = cv.toDataURL('image/jpeg', 0.72);
    await api.update(path, { thumb });
    if (id === state.loadId) state.thumb = thumb; else if (!state.doc) refreshHome();
  } catch {}
}

/* ================= page rendering (lazy, smooth zoom) ================= */
let io = null, rerenderTimer = null;
const viewer = $('#viewer');
async function setupPages(id, keepView) {
  const n = state.doc.numPages;
  const pages = await Promise.all(Array.from({ length: n }, (_, i) => state.doc.getPage(i + 1)));
  if (id !== state.loadId) return;
  const box = $('#pages');
  const prev = box.querySelector('.tearprev');           // a torn-off tab's snapshot stays on top until page 1 is drawn
  if (prev) { prev.classList.add('floating'); viewer.append(prev); }
  box.innerHTML = '';
  state.pages = pages.map((page, i) => {
    const base = page.getViewport({ scale: 1 });
    const el = document.createElement('div'); el.className = 'page'; el.dataset.i = i;
    const layer = document.createElement('div'); layer.className = 'layer'; layer.dataset.page = i;
    layer.addEventListener('click', onLayerClick);
    layer.addEventListener('pointerdown', onLayerPointerDown);
    el.append(layer); box.append(el);
    return { page, base, w: base.width, h: base.height, el, layer, canvas: null, task: null, renderedScale: 0, visible: false };
  });
  $('#pageCount').textContent = n;
  if (!keepView) state.scale = fitScale(true);
  layoutPages();
  if (!keepView) { viewer.scrollTop = 0; viewer.scrollLeft = 0; }
  io = new IntersectionObserver(entries => {
    for (const e of entries) {
      const p = state.pages[+e.target.dataset.i]; if (!p) continue;
      p.visible = e.isIntersecting;
      if (p.visible) renderPage(p); else freePage(p);
    }
  }, { root: viewer, rootMargin: '1000px 300px' });
  state.pages.forEach(p => io.observe(p.el));
  updatePager();
}
function fitScale(initial) {
  const maxW = Math.max(...state.pages.map(p => p.w));
  const avail = viewer.clientWidth - 64;
  return clamp(avail / maxW, 0.3, initial ? 1.5 : 4);
}
function layoutPages() {
  const s = state.scale;
  for (const p of state.pages) { p.el.style.width = Math.round(p.w * s) + 'px'; p.el.style.height = Math.round(p.h * s) + 'px'; }
  $('#pages').style.setProperty('--scale-factor', s);
  $('#zoomVal').textContent = Math.round(s * 100) + '%';
  positionItems();
  if (typeof Annot !== 'undefined') requestAnimationFrame(() => Annot.redrawSelection());
}
async function renderPage(p) {
  const scale = state.scale;
  if (!p.visible || p.renderedScale === scale) return;
  p.task?.cancel();
  let k = scale * (window.devicePixelRatio || 1);
  const MAXPX = 14e6;                                   // keep canvases within memory limits at high zoom
  if (p.w * p.h * k * k > MAXPX) k = Math.sqrt(MAXPX / (p.w * p.h));
  const vp = p.page.getViewport({ scale: k });
  const cv = document.createElement('canvas'); cv.width = Math.floor(vp.width); cv.height = Math.floor(vp.height);
  const task = p.page.render({ canvasContext: cv.getContext('2d', { alpha: false }), viewport: vp });
  p.task = task;
  try { await task.promise; }
  catch (e) { cv.width = 0; return; }
  if (p.task !== task) { cv.width = 0; return; }
  p.task = null;
  if (p.canvas) { p.canvas.width = 0; p.canvas.remove(); }
  p.canvas = cv; p.el.prepend(cv); p.renderedScale = scale;
  if (p === state.pages[0]) viewer.querySelector('.tearprev.floating')?.remove();
  cacheTextSizes(p);
  renderTextLayer(p);
  Nav.decorate(p);
  Fill.decorate(p);
  Annot.decorate(p);
}
// Selectable text over the page: the PDF's own text, or the OCR result for scanned pages.
async function renderTextLayer(p) {
  if (p.el.querySelector('.textLayer')) return;
  const i = state.pages.indexOf(p); if (i < 0) return;
  if (state.ocr.has(i)) return OCR.applyToPage(i);
  const tl = document.createElement('div'); tl.className = 'textLayer';
  p.el.insertBefore(tl, p.layer);
  try {
    const tc = await p.page.getTextContent();
    if (!tl.isConnected || !tc.items.length) return;
    await pdfjsLib.renderTextLayer({ textContentSource: tc, container: tl, viewport: p.page.getViewport({ scale: state.scale }) }).promise;
    Annot.attachGlyphs(p);                // real letter widths, for selection and highlights
  } catch { /* text layer is a convenience; the page still shows */ }
}
function freePage(p) {
  p.task?.cancel(); p.task = null;
  if (p.canvas) { p.canvas.width = 0; p.canvas.remove(); p.canvas = null; }
  p.el.querySelector('.textLayer')?.remove();
  p.renderedScale = 0;
}
function pageAtY(clientY) {
  let best = state.pages[0];
  for (const p of state.pages) { if (p.el.getBoundingClientRect().top <= clientY) best = p; else break; }
  return best;
}
function setScale(s, clientX, clientY) {
  if (!state.pages.length) return;
  s = clamp(s, 0.25, 4);
  if (Math.abs(s - state.scale) < 0.001) return;
  const vr = viewer.getBoundingClientRect();
  const ax = clientX ?? vr.left + viewer.clientWidth / 2, ay = clientY ?? vr.top + viewer.clientHeight / 2;
  const p = pageAtY(ay), r0 = p.el.getBoundingClientRect();
  const fx = (ax - r0.left) / r0.width, fy = (ay - r0.top) / r0.height;
  state.scale = s;
  layoutPages();
  const r1 = p.el.getBoundingClientRect();
  viewer.scrollLeft += (r1.left + fx * r1.width) - ax;
  viewer.scrollTop += (r1.top + fy * r1.height) - ay;
  clearTimeout(rerenderTimer);
  rerenderTimer = setTimeout(() => state.pages.forEach(renderPage), 140);   // canvases stretch instantly, sharpen after
}
function updatePager() {
  if (!state.pages.length || document.activeElement === $('#pageIn')) return;
  const vr = viewer.getBoundingClientRect();
  const p = pageAtY(vr.top + viewer.clientHeight * 0.4);
  $('#pageIn').value = state.pages.indexOf(p) + 1;
}
const currentPageIndex = () => clamp((parseInt($('#pageIn').value, 10) || 1) - 1, 0, Math.max(0, state.pages.length - 1));
function goToPage(n) {
  const p = state.pages[clamp(n, 1, state.pages.length) - 1]; if (!p) return;
  viewer.scrollTo({ top: p.el.offsetTop - 16, behavior: 'smooth' });
}
// what was selected or being typed when the click began: such a click only deselects (or finishes typing)
let downAt = null, downHad = false, downMarked = false;
viewer.addEventListener('pointerdown', e => {
  downAt = e.button === 0 ? [e.clientX, e.clientY] : null;
  downMarked = !typing && !!String(getSelection()).trim();      // words were selected: a click on an empty spot only clears that
  downHad = state.sel != null || !!document.querySelector('.item .txt[contenteditable="true"]');
}, true);
viewer.addEventListener('click', e => {
  if (state.pending || e.target.closest('.item')) return;
  const had = downHad; downHad = false;
  select(null);
  // a plain click on the page: not a drag, not a text selection, no tool open
  const page = e.target.closest('.page');
  if (!page || Annot.active() || state.mode || !downAt) return;
  if (e.detail > 1) { Annot.selectText(e, true); return; }            // double-click: the whole line
  if (Math.hypot(e.clientX - downAt[0], e.clientY - downAt[1]) > 4 || e.shiftKey || (!downMarked && String(getSelection()).trim())) return;      // a click inside a selection picks the word there
  if (e.target.closest('a, .ffield, input, select, textarea, button')) return;
  pageClick(e, page, had || downMarked);
});
// A click on the document's own words selects the one clicked (Highlight and Copy appear). On an empty spot it starts a new text,
// or only finishes what was going on.
async function pageClick(e, page, had) {
  const pageIdx = +page.dataset.i, pg = state.pages[pageIdx], r = page.getBoundingClientRect();
  const px = (e.clientX - r.left) / state.scale, py = (e.clientY - r.top) / state.scale;
  if (await Annot.selectText(e) || had || state.pages[pageIdx] !== pg || typing) return;
  if (state.encrypted || store.get('clickToText', true) === false) return;
  newText(pageIdx, px, py);
}
// An empty text box where the page was clicked, ready to type in. Left empty, it goes away again.
function newText(pageIdx, x, y) {
  const pg = state.pages[pageIdx], fs = suggestFontSize(pageIdx, y), before = snap();
  const it = { id: ++uid, page: pageIdx, type: 'text', text: '', fontSize: fs, ...textStyleDefaults(), w: 0, h: 0, x: clamp(x, 0, pg.w - fs), y: clamp(y - fs * 0.62, 0, Math.max(0, pg.h - fs * 1.25)), fresh: true };
  state.items.push(it); state.sel = it.id; renderItems();
  editText($(`.item[data-id="${it.id}"]`), it, before);
}
let scrollRaf = 0;
viewer.addEventListener('scroll', () => { if (!scrollRaf) scrollRaf = requestAnimationFrame(() => { scrollRaf = 0; updatePager(); }); }, { passive: true });
viewer.addEventListener('wheel', e => {
  if (!(e.ctrlKey || e.metaKey)) return;              // pinch on trackpad / Ctrl+wheel = zoom
  e.preventDefault();
  setScale(state.scale * Math.exp(-e.deltaY * (e.deltaMode ? 0.05 : 0.0025) * (e.ctrlKey && !e.metaKey && Math.abs(e.deltaY) < 50 ? 4 : 1)), e.clientX, e.clientY);
}, { passive: false });
window.addEventListener('resize', () => { if (state.pages.length) updatePager(); });

/* ================= placed items + history ================= */
// History entries: { items } for overlay changes, { items, bytes } when the PDF itself changed.
const snap = () => state.items.map(i => ({ ...i }));
function commit(before) { pushUndo({ items: before }); }
function pushUndo(entry) {
  state.undo.push(entry);
  while (state.undo.length > 80 || state.undo.filter(e => e.bytes).length > 15) state.undo.shift();
  state.redo = [];
  changed();
}
function changed() { state.version++; updateDirty(); updateHistoryButtons(); }
function updateDirty() {
  $$('#tabs .dtab').forEach((el, i) => { const dot = el.querySelector('.ddot'); if (dot && tabs[i]) dot.hidden = !tabDirty(tabs[i]); });
  desk?.setDirty(anyDirty());
}
function updateHistoryButtons() { $('#undoBtn').disabled = !state.undo.length; $('#redoBtn').disabled = !state.redo.length; }
let historyBusy = false;
async function stepHistory(from, to) {
  if (!from.length || historyBusy) return;
  historyBusy = true;
  try {
    const e = from.pop();
    to.push({ items: snap(), bytes: e.bytes ? state.bytes : undefined });
    state.items = e.items; state.sel = null;
    if (e.bytes) { state.bytes = e.bytes; state.previewBytes = null; OCR.reset(); state.ocr = new Map(); await reloadView(); } else renderItems();
    state.version++; updateDirty(); updateHistoryButtons();
  } finally { historyBusy = false; }
}
const undo = () => stepHistory(state.undo, state.redo);
const redo = () => stepHistory(state.redo, state.undo);

// Run a PDF operation on the working document (rotate, crop, delete pages…), with undo.
// flatten: first bake placed signatures/texts into the PDF (needed when page geometry changes).
async function applyBytes(fn, { flatten = false, msg = 'Applying changes…' } = {}) {
  if (!state.doc) return false;
  if (state.encrypted) { toast('This document has security restrictions and can’t be modified.', true); return false; }
  const before = { items: snap(), bytes: state.bytes };
  busy(msg);
  try {
    let b = state.bytes, items = state.items;
    if (flatten && items.length) { b = await renderItemsInto(b, items); items = []; }
    b = await fn(b);
    if (!b) return false;
    state.bytes = b; state.items = items; state.previewBytes = null; state.sel = null;
    if (flatten) { OCR.reset(); state.ocr = new Map(); }
    pushUndo(before);
    await reloadView();
    if (flatten && before.items.length) toast('Placed items were merged into the document.');
    return true;
  } catch (e) { console.error(e); toast(e.message || String(e), true); return false; }
  finally { idle(); }
}

// Drawing rectangles on a page: crop area or redaction boxes.
function onLayerPointerDown(e) {
  if (Annot.pointerDown(e)) return;
  if (!state.mode || e.button !== 0 || e.target !== e.currentTarget || state.pending) return;
  e.preventDefault();
  const layer = e.currentTarget, pageIdx = +layer.dataset.page, pg = state.pages[pageIdx];
  const r = layer.getBoundingClientRect(), s = state.scale;
  const sx = clamp((e.clientX - r.left) / s, 0, pg.w), sy = clamp((e.clientY - r.top) / s, 0, pg.h);
  const box = document.createElement('div'); box.className = 'drawrect'; layer.append(box);
  let rect = { x: sx, y: sy, w: 0, h: 0 };
  layer.setPointerCapture(e.pointerId);
  const move = ev => {
    const x = clamp((ev.clientX - r.left) / s, 0, pg.w), y = clamp((ev.clientY - r.top) / s, 0, pg.h);
    rect = { x: Math.min(sx, x), y: Math.min(sy, y), w: Math.abs(x - sx), h: Math.abs(y - sy) };
    Object.assign(box.style, { left: rect.x * s + 'px', top: rect.y * s + 'px', width: rect.w * s + 'px', height: rect.h * s + 'px' });
  };
  const up = () => {
    layer.removeEventListener('pointermove', move); layer.removeEventListener('pointerup', up); layer.removeEventListener('pointercancel', up);
    box.remove();
    if (rect.w < 4 || rect.h < 4) return;
    if (state.mode === 'crop') { state.crop = { page: pageIdx, ...rect }; Tools.cropChanged(); }
    else if (state.mode === 'redact') {
      const before = snap();
      state.items.push({ id: ++uid, page: pageIdx, type: 'redact', ...rect });
      renderItems(); commit(before); Tools.redactChanged();
    }
  };
  layer.addEventListener('pointermove', move); layer.addEventListener('pointerup', up); layer.addEventListener('pointercancel', up);
}

/* ---------- text & date: formats, remembered style, smart size ---------- */
const pad2 = n => String(n).padStart(2, '0');
const DATE_FORMATS = [
  { id: 'dmy.', f: d => `${pad2(d.getDate())}.${pad2(d.getMonth() + 1)}.${d.getFullYear()}` },
  { id: 'dmy/', f: d => `${pad2(d.getDate())}/${pad2(d.getMonth() + 1)}/${d.getFullYear()}` },
  { id: 'ymd', f: d => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}` },
  { id: 'us', f: d => `${pad2(d.getMonth() + 1)}/${pad2(d.getDate())}/${d.getFullYear()}` },
  { id: 'en-long', f: d => d.toLocaleDateString('en-US', { day: 'numeric', month: 'long', year: 'numeric' }) },
  { id: 'en-short', f: d => d.toLocaleDateString('en-US', { day: 'numeric', month: 'short', year: 'numeric' }) },
  { id: 'dmy-short', f: d => `${pad2(d.getDate())}.${pad2(d.getMonth() + 1)}.${String(d.getFullYear()).slice(2)}` },
];
const formatDate = (t, id) => (DATE_FORMATS.find(x => x.id === id) || DATE_FORMATS[0]).f(new Date(t));
const dateFormat = () => store.get('dateFormat', 'dmy.').replace(/^ro-/, 'en-');      // up to 2.1 there were Romanian month names too
// width of a newly placed signature, in PDF points (Settings → Signature size)
const SIG_SIZES = [[72, 'Small'], [96, 'Medium'], [120, 'Large']];
const sigW = () => store.get('sigSize', 72);
// 1.10: new text is 25% bigger — scale up the size remembered from before, once
if (!store.get('textBig125')) { const t = store.get('textStyle', null); if (t?.ratio) { t.ratio *= 1.25; store.set('textStyle', t); } store.set('textBig125', true); }
const TEXT_COLORS = ['#111111', '#1a3a8f', '#c62828', '#2e7d32', '#6b7079'];
// fonts for placed text: classics installed on both macOS and Windows, then the handwriting fonts
const TEXT_FONTS = [
  { group: 'Classic' },
  { f: 'Inter', label: 'Inter (default)' }, { f: 'Arial' }, { f: 'Times New Roman' }, { f: 'Georgia' }, { f: 'Verdana' }, { f: 'Courier New' },
  { group: 'Handwriting' },
  ...FONTS.filter(x => !x.plain).map(x => ({ f: x.f })),
];
const TEXT_BGS = [[null, 'No background'], ['#ffffff', 'White background – covers what’s underneath'], ['#fff3a3', 'Yellow highlight']];
const TEXT_PROPS = ['color', 'font', 'bold', 'italic', 'underline', 'align', 'bg'];
const TEXT_DEFAULTS = { color: '#111111', font: 'Inter', bold: false, italic: false, underline: false, align: 'left', bg: null };
const fontCss = f => `"${f || 'Inter'}", ${PdfFonts.has(f) ? `"${PdfFonts.get(f).like}", ` : ''}Inter, Arial, sans-serif`;
const textFont = (it, px) => `${it.italic ? 'italic ' : ''}${it.bold ? 700 : 400} ${px}px ${fontCss(it.font)}`;
const wordGap = it => it.wordGap && it.font === it.pdfFont ? it.wordGap : 0;      // Edit Text: extra space between words, in ems
const shownText = it => fixText(it.text, it.font);
const textPad = it => it.bg ? [it.fontSize * 0.2, it.fontSize * 0.08] : [0, 0];
// it.wrap: the width of the box in points, once it has one. Until then a line is as long as its text.
const textCtx = document.createElement('canvas').getContext('2d');
function textWidth(it, str) {
  textCtx.font = textFont(it, 100); textCtx.textRendering = 'geometricPrecision'; textCtx.wordSpacing = wordGap(it) * 100 + 'px';
  return textCtx.measureText(str).width * it.fontSize / 100;
}
// The lines as shown on the page and as saved: both use this, so they always break at the same words.
function textLines(it) {
  const lines = shownText(it).split('\n'); if (!it.wrap) return lines;
  const max = it.wrap - 2 * textPad(it)[0] + 0.02, out = [];
  for (const line of lines) {
    let cur = '';
    for (let tok of line.match(/\s+|[^\s-]+-+(?=\S)|\S+?(?=\s|$)/g) || []) {
      if (/^\s/.test(tok)) { cur += tok; continue; }
      if (cur.trim() && textWidth(it, cur + tok) > max) { out.push(cur.trimEnd()); cur = ''; }
      while (tok.length > 1 && textWidth(it, cur + tok) > max) {        // one word wider than the box
        let n = tok.length - 1; while (n > 1 && textWidth(it, cur + tok.slice(0, n)) > max) n--;
        out.push(cur + tok.slice(0, n)); tok = tok.slice(n); cur = '';
      }
      cur += tok;
    }
    out.push(cur);
  }
  return out;
}
// text that would run off the page gets a width instead, up to the page's edge
function keepOnPage(it) {
  const pg = state.pages[it.page]; if (!pg) return;
  const room = pg.w - it.x;
  if (it.wrap) it.wrap = Math.min(it.wrap, room);
  else if (Math.max(...shownText(it).split('\n').map(l => textWidth(it, l))) + 2 * textPad(it)[0] > room) it.wrap = room;
}
function textStyleDefaults() {
  const s = store.get('textStyle', {}), o = {};
  for (const k of TEXT_PROPS) o[k] = s[k] !== undefined ? s[k] : TEXT_DEFAULTS[k];
  return o;
}
// the look of a text span, on the page and in the placing ghost
function styleTxt(t, it, s) {
  const [px, py] = textPad(it);
  Object.assign(t.style, {
    fontSize: it.fontSize * s + 'px', color: it.color || '#111111', fontFamily: fontCss(it.font),
    fontWeight: it.bold ? 700 : 400, fontStyle: it.italic ? 'italic' : 'normal',
    textDecoration: it.underline ? 'underline' : 'none', textAlign: it.align || 'left',
    wordSpacing: wordGap(it) + 'em', background: it.bg || 'transparent', padding: it.bg ? `${py * s}px ${px * s}px` : '0',
  });
}
// remembered as a share of the page width, so it looks the same on small and large pages
function rememberText(it) {
  const pg = state.pages[it.page]; if (!pg) return;
  const s = { ratio: it.fontSize / pg.w };
  for (const k of TEXT_PROPS) s[k] = it[k] ?? TEXT_DEFAULTS[k];
  if (PdfFonts.has(s.font)) s.font = PdfFonts.get(s.font).like;           // a PDF's own font belongs to that document
  store.set('textStyle', s);
}
// Size for new text: the one picked by hand in this document; else the size of the document's own text nearest the click;
// else what was used last; else 14 pt on A4.
const pickedSize = new WeakMap();          // tab → size
function suggestFontSize(pageIdx, y) {
  const pg = state.pages[pageIdx], picked = activeTab && pickedSize.get(activeTab);
  if (picked) return picked;
  const near = (pg.textSizes || []).map(t => ({ d: Math.abs(t.y - y), size: t.size })).filter(t => t.d < 120).sort((a, b) => a.d - b.d).slice(0, 5).map(t => t.size).sort((a, b) => a - b);
  if (near.length) return clamp(Math.round(near[near.length >> 1] * 2) / 2, 6, 50);
  const ratio = store.get('textStyle', {}).ratio || 0.0235;
  return clamp(Math.round(pg.w * ratio * 2) / 2, 7, 72);
}
async function cacheTextSizes(p) {        // positions/sizes of the page's own text, for suggestFontSize
  if (p.textSizes || p.textLoading) return;
  p.textLoading = true;
  try {
    const tc = await p.page.getTextContent();
    p.textSizes = tc.items.filter(t => t.str && t.str.trim()).map(t => {
      const m = pdfjsLib.Util.transform(p.base.transform, t.transform);
      return { y: m[5], size: Math.hypot(m[2], m[3]) };
    }).filter(t => t.size > 3);
  } catch { p.textSizes = []; }
}
/* ---------- text formatting bar (shown above the selected text) ---------- */
let fontMenuEl = null;
const el0 = it => $(`.item[data-id="${it.id}"] .txt`);
function closeFontMenu() { fontMenuEl?.remove(); fontMenuEl = null; }
document.addEventListener('pointerdown', e => { if (fontMenuEl && !e.target.closest('.fontmenu') && !e.target.closest('.tfont')) closeFontMenu(); }, true);
function openFontMenu(anchor, it, onPick) {
  if (fontMenuEl) { closeFontMenu(); return; }
  const m = document.createElement('div'); m.className = 'fontmenu';
  m.addEventListener('pointerdown', e => { e.preventDefault(); e.stopPropagation(); });      // the text keeps the focus
  const sample = (typing?.it === it ? el0(it).innerText : shownText(it)).trim().split('\n')[0].slice(0, 28) || 'Text';
  const own = PdfFonts.get(it.pdfFont);
  for (const o of [...(own ? [{ group: 'This document' }, { f: own.key, label: own.label || 'Original font' }] : []), ...TEXT_FONTS]) {
    if (o.group) { const hd = document.createElement('div'); hd.className = 'fmhead'; hd.textContent = o.group; m.append(hd); continue; }
    const b = document.createElement('button'); b.className = 'fmopt' + (o.f === (it.font || 'Inter') ? ' on' : '');
    const big = document.createElement('span'); big.className = 'fmsample'; big.style.fontFamily = fontCss(o.f); big.textContent = fixText(sample, o.f);
    const name = document.createElement('small'); name.textContent = o.label || o.f;
    b.append(big, name);
    b.onclick = () => { closeFontMenu(); onPick(o.f); };
    m.append(b);
  }
  document.body.append(m); fontMenuEl = m;
  const r = anchor.getBoundingClientRect(), h = Math.min(420, innerHeight - 24);
  m.style.maxHeight = h + 'px';
  m.style.left = clamp(r.left, 8, innerWidth - m.offsetWidth - 8) + 'px';
  m.style.top = (r.bottom + 6 + h < innerHeight ? r.bottom + 6 : Math.max(8, r.top - 6 - m.offsetHeight)) + 'px';
  m.querySelector('.fmopt.on')?.scrollIntoView({ block: 'center' });
}
// ⌘/Ctrl + B / I / U on a text box
const styleKey = e => ((isMac ? e.metaKey : e.ctrlKey) && !e.shiftKey && !e.altKey) ? { b: 'bold', i: 'italic', u: 'underline' }[e.key.toLowerCase()] : null;
let typing = null;                       // the text box being typed in: { it, finish(), changed }
function commitText(it, before) { if (typing?.it === it) typing.changed = true; else commit(before); }
function setTextProp(el, it, k, v) {
  if (it[k] === v) return;
  const before = snap(); it[k] = v;
  const own = PdfFonts.get(it.font);
  if (own && k === 'font') { it.bold = own.bold; it.italic = own.italic; }                              // back to the original
  else if (own && ((k === 'bold' && own.bold && !v) || (k === 'italic' && own.italic && !v))) it.font = own.like;   // a bold font has no regular letters
  keepOnPage(it); place(el, it); rememberText(it); commitText(it, before);
  el.querySelector('.tbar')?.refresh();
}
function textBar(el, it) {
  const bar = document.createElement('div'); bar.className = 'tbar';
  bar.addEventListener('pointerdown', e => {              // keep focus in the text while editing
    if (!['INPUT', 'SELECT'].includes(e.target.tagName)) e.preventDefault();
    if (!e.target.closest('.tgrip')) e.stopPropagation();
    if (!e.target.closest('.tdrop')) closeDrops();
  });
  bar.addEventListener('click', e => e.stopPropagation());
  const mk = (tag, cls, title) => { const b = document.createElement(tag); if (cls) b.className = cls; if (title) b.title = title; return b; };
  const drops = [], closeDrops = () => drops.forEach(d => d.classList.remove('open'));
  const btn = (html, title, fn, cls = '') => { const b = mk('button', cls, title); b.innerHTML = html; b.onclick = fn; return b; };
  const sep = () => mk('i', 'tsep');
  const set = (k, v) => setTextProp(el, it, k, v);

  // font
  const fontBtn = btn('', 'Font', e => openFontMenu(e.currentTarget, it, f => set('font', f)), 'tfont');
  const fontName = mk('span', 'tfname'); fontBtn.append(fontName); fontBtn.insertAdjacentHTML('beforeend', icon('down'));
  // size
  const sizeIn = mk('input', 'tsizein', 'Text size (pt)'); sizeIn.type = 'text'; sizeIn.inputMode = 'decimal';
  const setSize = fs => { const before = snap(); it.fontSize = clamp(Math.round(fs * 2) / 2, 5, 120); keepOnPage(it); place(el, it); rememberText(it); if (activeTab) pickedSize.set(activeTab, it.fontSize); commitText(it, before); bar.refresh(); };
  sizeIn.onkeydown = e => { e.stopPropagation(); if (e.key === 'Enter') { e.preventDefault(); if (typing?.it === it) el.firstChild.focus(); else sizeIn.blur(); } if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); setSize(it.fontSize + (e.key === 'ArrowUp' ? 1 : -1)); } };
  sizeIn.onchange = () => { const v = parseFloat(sizeIn.value.replace(',', '.')); if (v > 0) setSize(v); else bar.refresh(); };
  const sizeBox = mk('span', 'tsizebox');
  sizeBox.append(btn(icon('minus'), 'Smaller', () => setSize(it.fontSize / 1.12), 'tstep'), sizeIn, btn(icon('plus'), 'Larger', () => setSize(it.fontSize * 1.12), 'tstep'));
  // style
  const mod = isMac ? '⌘' : 'Ctrl+';
  const bB = btn('<b>B</b>', `Bold (${mod}B)`, () => set('bold', !it.bold), 'ttog');
  const bI = btn('<i>I</i>', `Italic (${mod}I)`, () => set('italic', !it.italic), 'ttog tital');
  const bU = btn('<u>U</u>', `Underline (${mod}U)`, () => set('underline', !it.underline), 'ttog');
  // alignment
  const aligns = [['left', 'Align left'], ['center', 'Center'], ['right', 'Align right']].map(([a, t]) => { const b = btn(icon('al-' + a), t, () => set('align', a), 'ttog'); b.dataset.a = a; return b; });
  // colors
  const colorBtns = TEXT_COLORS.map(c => { const b = btn('', 'Color', () => set('color', c), 'tcol'); b.style.background = c; b.dataset.c = c; return b; });
  const custom = mk('label', 'tcol tcustom', 'Custom color');
  const picker = mk('input'); picker.type = 'color'; custom.append(picker);
  picker.oninput = () => { it.color = picker.value; place(el, it); };                 // live preview while dragging
  picker.onchange = () => { const c = it.color; it.color = picker.dataset.prev; set('color', c); };
  picker.onclick = () => { picker.dataset.prev = it.color; };
  // background
  const bgBtns = TEXT_BGS.map(([c, t]) => { const b = btn('', t, () => set('bg', c), 'tbg' + (c ? '' : ' none')); if (c) b.style.background = c; b.dataset.c = c || ''; return b; });

  // a button that opens a small panel over the bar
  const drop = (html, title, cls, ...kids) => {
    const d = mk('span', 'tdrop'), p = mk('span', 'tpanel'); p.append(...kids);
    d.append(btn(html, title, () => { const open = d.classList.contains('open'); closeDrops(); d.classList.toggle('open', !open); }, cls), p); drops.push(d); return d;
  };
  const row = (label, ...kids) => { const r = mk('span', 'trow2'), l = mk('span', 'tlab'); l.textContent = label; r.append(l, ...kids); return r; };
  const colorDrop = drop('<i class="tdot"></i>', 'Color', 'tcolbtn', ...colorBtns, custom);
  const moreDrop = drop(icon('more'), 'Alignment and background', 'ttog', row('Align', ...aligns), row('Background', ...bgBtns));
  moreDrop.classList.add('tmoredrop');
  bar.append(btn(icon('grip'), 'Drag to move', () => {}, 'tgrip'), fontBtn, sizeBox, sep(), bB, bI, bU, colorDrop, moreDrop, sep(),
    btn(icon('copy'), 'Duplicate', () => duplicateText(it), 'ttog'), btn(icon('trash'), 'Delete', () => removeItem(it.id), 'ttog tdel'));

  bar.refresh = () => {
    const f = it.font || 'Inter';
    fontName.textContent = PdfFonts.get(f)?.label || (TEXT_FONTS.find(o => o.f === f)?.f) || (PdfFonts.has(f) ? 'Original font' : f); fontName.style.fontFamily = fontCss(f);
    if (document.activeElement !== sizeIn) sizeIn.value = String(Math.round(it.fontSize * 2) / 2).replace('.', ',');
    bB.classList.toggle('on', !!it.bold); bI.classList.toggle('on', !!it.italic); bU.classList.toggle('on', !!it.underline);
    aligns.forEach(b => b.classList.toggle('on', b.dataset.a === (it.align || 'left')));
    const known = TEXT_COLORS.includes(it.color);
    colorBtns.forEach(b => b.classList.toggle('on', b.dataset.c === it.color));
    colorDrop.querySelector('.tdot').style.background = it.color || '#111111';
    custom.classList.toggle('on', !known); custom.style.setProperty('--cc', known ? 'transparent' : it.color);
    if (/^#[0-9a-f]{6}$/i.test(it.color || '')) picker.value = it.color;
    bgBtns.forEach(b => b.classList.toggle('on', b.dataset.c === (it.bg || '')));
  };
  bar.refresh();
  if (it.date) {
    bar.append(sep());
    const sel = document.createElement('select'); sel.title = 'Date format';
    for (const f of DATE_FORMATS) { const o = document.createElement('option'); o.value = f.id; o.textContent = f.f(new Date(it.date)); sel.append(o); }
    sel.value = it.fmt;
    sel.onchange = () => { const before = snap(); it.fmt = sel.value; it.text = formatDate(it.date, it.fmt); place(el, it); store.set('dateFormat', it.fmt); commitText(it, before); if (typing?.it === it) typing.finish(); };
    bar.append(sel);
  }
  return bar;
}

function duplicateText(it) {
  if (typing?.it === it) typing.finish();
  if (!state.items.includes(it)) return;                  // it was still empty
  const before = snap(), pg = state.pages[it.page], c = { ...it, id: ++uid };
  delete c.cover;                                         // the document's own words are covered once
  c.y = clamp(it.y + it.h + 2, 0, Math.max(0, pg.h - it.h));
  state.items.push(c); state.sel = c.id; renderItems(); commit(before);
}

function renderItems() {
  closeFontMenu();
  $$('.item').forEach(n => n.remove());
  for (const it of state.items) {
    const pg = state.pages[it.page]; if (!pg) continue;
    const el = document.createElement('div'); el.className = 'item' + (it.type === 'redact' ? ' redact' : '') + (BOX_TYPES.has(it.type) && it.type !== 'image' && it.type !== 'redact' ? ' ' + it.type : '') + (state.sel === it.id ? ' sel' : ''); el.dataset.id = it.id;
    if (it.type === 'image') { const img = new Image(); img.src = it.src; img.draggable = false; el.append(img); }
    else if (it.type === 'redact') { el.title = 'Redacted area'; }
    else if (Annot.TYPES.has(it.type)) Annot.render(el, it);
    else {
      const t = document.createElement('span'); t.className = 'txt';
      el.append(t);
    }
    const rs = document.createElement('div'); rs.className = 'rs'; rs.title = 'Drag to resize';
    const del = document.createElement('button'); del.className = 'del'; del.title = 'Delete'; del.innerHTML = icon('x');
    del.addEventListener('pointerdown', e => e.preventDefault());        // the text being typed keeps the focus, so the click still finds it
    del.addEventListener('click', e => { e.stopPropagation(); removeItem(it.id); });
    el.append(rs, del);
    if (it.type === 'text') { el.classList.add('text'); const rw = document.createElement('div'); rw.className = 'rw'; rw.title = 'Drag to set the width'; el.append(rw, textBar(el, it)); }
    if (it.cover) Annot.renderCover(pg, it);
    pg.layer.append(el);
    place(el, it);
    interact(el, it);
  }
}
const BOX_TYPES = new Set(['image', 'redact', 'draw', 'note', 'mark']);
function positionItems() {
  for (const it of state.items) { const el = $(`.item[data-id="${it.id}"]`); if (el) place(el, it); }
}
function place(el, it) {
  const s = state.scale;
  el.style.left = it.x * s + 'px'; el.style.top = it.y * s + 'px';
  if (BOX_TYPES.has(it.type)) { el.style.width = it.w * s + 'px'; el.style.height = it.h * s + 'px'; if (Annot.TYPES.has(it.type)) Annot.place(el, it, s); }
  else {
    const t = el.firstChild, live = typing?.it === it, pg = state.pages[it.page];
    if (!live) { const d = textLines(it).join('\n'); if (t.textContent !== d) t.textContent = d; }
    styleTxt(t, it, s);
    Object.assign(t.style, { whiteSpace: live ? 'pre-wrap' : 'pre', width: it.wrap ? it.wrap * s + 'px' : live ? 'max-content' : 'auto', maxWidth: live && !it.wrap && pg ? (pg.w - it.x) * s + 'px' : 'none' });
    it.w = el.offsetWidth / s; it.h = el.offsetHeight / s;
    if (it.cover) Annot.placeCover(it, s);
    if (el.classList.contains('sel')) fitBar(el);
  }
}
function interact(el, it) {
  el.addEventListener('pointerdown', e => {
    const live = typing?.it === it, handle = e.target.closest('.rs, .rw, .tgrip');
    if (e.button !== 0 || e.target.closest('.del') || e.target.closest('.notepop') || (!handle && (live || e.target.closest('.tbar')))) return;
    e.preventDefault(); e.stopPropagation();
    if (!live) { viewer.focus({ preventScroll: true }); select(it.id); }      // moved by its handles, the text being typed keeps the cursor
    if (it.type === 'mark') return;                      // highlights stay on their words
    const widen = e.target.classList.contains('rw'), resize = widen || e.target.classList.contains('rs');
    const sx = e.clientX, sy = e.clientY, before = snap().filter(i => !i.fresh);      // fresh: the document's own text, just picked up
    const o = { x: it.x, y: it.y, w: it.w, h: it.h, fs: it.fontSize, wrap: it.wrap };
    const pg = state.pages[it.page];
    let moved = false, raf = 0, last = null;
    el.setPointerCapture(e.pointerId); el.classList.add('drag');
    const apply = () => {
      raf = 0; const ev = last;
      const dx = (ev.clientX - sx) / state.scale, dy = (ev.clientY - sy) / state.scale;
      if (resize) {
        if (it.type === 'image') { it.w = clamp(o.w + dx, 16, pg.w - o.x); it.h = it.w * o.h / o.w; }
        else if (it.type === 'redact') { it.w = clamp(o.w + dx, 4, pg.w - o.x); it.h = clamp(o.h + dy, 4, pg.h - o.y); }
        else if (it.type === 'draw') {
          if (it.kind === 'check' || it.kind === 'cross') { it.w = clamp(o.w + dx, 6, pg.w - o.x); it.h = it.w * o.h / o.w; }
          else { it.w = clamp(o.w + dx, 4, pg.w - o.x); it.h = clamp(o.h + dy, 4, pg.h - o.y); }
        }
        else if (it.type === 'note') return;
        else if (widen) it.wrap = clamp(o.w + dx, Math.min(it.fontSize * 2, pg.w - o.x), pg.w - o.x);
        else {
          it.fontSize = clamp(o.fs * Math.min(o.w + dx, pg.w - o.x) / o.w, 5, 96);
          if (o.wrap) it.wrap = o.wrap * it.fontSize / o.fs;
        }
      } else {
        it.x = clamp(o.x + dx, 0, Math.max(0, pg.w - it.w));
        it.y = clamp(o.y + dy, 0, Math.max(0, pg.h - it.h));
        if (it.type === 'text') Annot.snapText(it, pg, ev.altKey);
      }
      place(el, it);
    };
    const move = ev => { if (Math.abs(ev.clientX - sx) + Math.abs(ev.clientY - sy) > 3) moved = true; if (!moved) return; last = ev; if (!raf) raf = requestAnimationFrame(apply); };
    const up = () => {
      el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up); el.removeEventListener('lostpointercapture', up);
      el.classList.remove('drag');
      requestAnimationFrame(() => Annot.clearGuides());
      if (raf) { cancelAnimationFrame(raf); apply(); }
      if (moved && resize && !widen && it.type === 'text') { it.fontSize = Math.round(it.fontSize * 2) / 2; place(el, it); rememberText(it); if (activeTab) pickedSize.set(activeTab, it.fontSize); el.querySelector('.tbar').refresh(); }
      if (moved) { if (!live) delete it.fresh; commitText(it, before); }
      else if (it.type === 'note' && !resize) Annot.openNote(el, it);
      else if (it.type === 'text' && !handle) editText(el, it, undefined, { x: sx, y: sy });      // a click edits, a drag moves
    };
    el.addEventListener('pointermove', move); el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up); el.addEventListener('lostpointercapture', up);   // an interrupted drag ends where it is, and can be undone
  });
  el.addEventListener('click', e => e.stopPropagation());
}
// ⌘/Ctrl+S, P (and Shift+S) still reach the app while typing in a text box or form field
const appShortcut = e => (e.metaKey || e.ctrlKey) && !e.altKey && /^[sp]$/i.test(e.key);
function editText(el, it, placedBefore, caret) {
  if (typing) typing.finish();
  const t = el.firstChild, before = placedBefore || snap(), old = it.text, off = new AbortController(), on = (n, f) => t.addEventListener(n, f, { signal: off.signal });
  const me = typing = { it, changed: false, finish: () => done() };
  const pg = state.pages[it.page], blank = () => t.classList.toggle('blank', !t.innerText.replace(/\n$/, ''));
  t.textContent = shownText(it); t.contentEditable = 'true'; t.spellcheck = false; blank(); place(el, it); t.focus({ preventScroll: true });
  const r = document.createRange(); r.selectNodeContents(t); r.collapse(false);
  if (caret?.x != null) {                                 // where the text was clicked
    const c = document.caretRangeFromPoint(caret.x, caret.y);
    if (c && t.contains(c.startContainer)) { r.setStart(c.startContainer, c.startOffset); r.collapse(true); }
  }
  const s = getSelection(); s.removeAllRanges(); s.addRange(r);
  const done = () => {
    if (typing !== me) return;
    typing = null; off.abort();
    const text = t.innerText.replace(/\n+$/, '');
    t.contentEditable = 'false'; t.classList.remove('blank');
    if (document.activeElement && el.contains(document.activeElement)) document.activeElement.blur();
    Fill.closeSuggest(); closeFontMenu();
    if (!state.items.includes(it)) return;                // deleted while typing
    it.text = text;
    if (!it.date) Fill.remember(it.text);
    const fresh = it.fresh; delete it.fresh;
    if (!it.text.trim() && it.cover) { removeItem(it.id, before); return; }      // all of the document's text deleted
    if (PdfFonts.has(it.font) && it.text !== old) {
      const own = PdfFonts.get(it.font), miss = PdfFonts.missing(it.font, it.text).filter(ch => !old.includes(ch));
      if (miss.length) toast(`This PDF’s font doesn’t include “${miss.join('')}”, so ${own.like} is used for ${miss.length > 1 ? 'them' : 'it'}.`);
    }
    if (!it.text.trim() || (fresh && it.text === old && !me.changed)) {   // left empty, or the document's own text left as it was → no box
      state.items = state.items.filter(i => i.id !== it.id); if (state.sel === it.id) state.sel = null;
      if (it.cover) renderItems(); else el.remove();
      if (!fresh) commit(before);
      return;
    }
    if (it.text !== old && it.date) { delete it.date; delete it.fmt; el.querySelector('.tbar').replaceWith(textBar(el, it)); }   // edited by hand → plain text
    keepOnPage(it); place(el, it);
    it.y = clamp(it.y, 0, Math.max(0, pg.h - it.h)); place(el, it);
    if (it.text !== old || fresh || me.changed) commit(before);
  };
  on('blur', e => {
    if (e.relatedTarget && el.contains(e.relatedTarget)) return;                                      // the size or color field of its own bar
    if (document.activeElement === t && !t.innerText.trim()) return;                                 // another window came forward: an empty box waits
    done();
  });
  el.addEventListener('focusout', e => { if (e.target !== t && !el.contains(e.relatedTarget) && !el.contains(document.activeElement)) done(); }, { signal: off.signal });
  on('input', () => {
    blank();
    if (!it.wrap && !it.cover) {                          // typing in the right margin: the box moves left rather than squeeze the words
      const need = Math.min(150, Math.max(...t.innerText.split('\n').map(l => textWidth(it, l))) + 2 * textPad(it)[0] + 2);
      if (need > pg.w - it.x) it.x = Math.max(0, pg.w - need);
    }
    place(el, it);
  });
  on('paste', e => { e.preventDefault(); e.stopPropagation(); document.execCommand('insertText', false, e.clipboardData.getData('text/plain').replace(/\r\n?/g, '\n')); });
  if (!it.date && !t.dataset.ac && (t.dataset.ac = '1')) Fill.attach(t, { box: true, get: () => t.innerText, set: v => {
    t.textContent = v;
    const r2 = document.createRange(); r2.selectNodeContents(t); r2.collapse(false); const s2 = getSelection(); s2.removeAllRanges(); s2.addRange(r2);
    t.dispatchEvent(new Event('input')); Fill.closeSuggest();
  } });
  on('keydown', e => {
    const sk = styleKey(e); if (sk) { e.preventDefault(); e.stopPropagation(); setTextProp(el, it, sk, !it[sk]); return; }
    // Enter starts a new line; in the document's own text it finishes, because the next line there is another box
    const finish = e.key === 'Escape' || (e.key === 'Enter' && (e.ctrlKey || e.metaKey || (it.cover && !e.shiftKey)));
    if (finish) { e.preventDefault(); done(); if (e.key === 'Enter') select(null); }
    else if (e.key === 'Enter') { e.preventDefault(); document.execCommand('insertLineBreak'); }
    if (!appShortcut(e)) e.stopPropagation();
  });
}
document.fonts.addEventListener('loadingdone', () => { if (state.items.length) positionItems(); });      // measured again with the real letters
function select(id) {
  state.sel = id;
  $$('.item').forEach(n => n.classList.toggle('sel', n.dataset.id == id));
  if (id == null) closeFontMenu();
  const el = $(`.item.sel[data-id="${id}"]`); if (el) fitBar(el);
}
// keep the formatting bar inside the visible area: shift it left near the right edge, flip it below near the top
function fitBar(el) {
  const bar = el.querySelector('.tbar'); if (!bar) return;
  bar.style.left = ''; bar.classList.remove('below');
  const r = bar.getBoundingClientRect(), v = viewer.getBoundingClientRect();
  if (!r.width) return;
  let dx = 0;
  if (r.right > v.right - 14) dx = r.right - (v.right - 14);
  if (r.left - dx < v.left + 8) dx = r.left - (v.left + 8);
  if (dx) bar.style.left = (-2 - dx) + 'px';
  if (r.top < v.top + 6) bar.classList.add('below');
}
function removeItem(id, before = snap().filter(i => !i.fresh)) {
  // deleting the document's own text leaves its cover behind; anything else just goes away
  state.items = state.items.flatMap(i => i.id != id ? [i] : i.cover ? [Annot.coverOnly(i)] : []);
  if (state.sel == id) state.sel = null;
  const empty = typing?.it.id == id && typing.it.fresh && !typing.it.cover;      // deleted before it was ever finished: nothing to undo
  if (typing?.it.id == id) typing.finish();
  renderItems(); if (!empty) commit(before);
}

/* ================= placing ================= */
const ghost = $('#ghost');
const placedW = (p, pg) => Math.min(p.w || sigW(), pg.w * 0.36);      // width of a placed signature, in points
function startPlacing(p) {
  if (!state.doc) return;
  if (state.encrypted) { toast('This document has security restrictions and can’t be modified.', true); return; }
  closePop();
  if (state.mode) Tools.closePanel();
  state.pending = p;
  const typing = p.type === 'typing';
  $('#hint').innerHTML = typing ? 'Click where you want to type. Press <b>Esc</b> to stop' : 'Click on the page to place it. Press <b>Esc</b> to cancel';
  $('#textBtn').classList.toggle('on', typing); viewer.classList.toggle('typing', typing);
  ghost.innerHTML = '';
  if (typing) { Annot.setTool(null); Annot.setEdit(false, true); state.pending = p; viewer.classList.add('placing'); $('#hint').classList.add('show'); return; }
  if (p.type === 'image') {
    const w = placedW(p, state.pages[currentPageIndex()]) * state.scale; ghost.style.width = w + 'px'; ghost.style.height = w / p.ratio + 'px';
    const img = new Image(); img.src = p.src; ghost.append(img);
  } else {
    ghost.style.width = ghost.style.height = 'auto';
    const t = document.createElement('span'); t.className = 'txt'; const g = { ...textStyleDefaults(), text: p.text, fontSize: suggestFontSize(currentPageIndex(), 0) }; t.textContent = shownText(g); styleTxt(t, g, state.scale); ghost.append(t);
  }
  viewer.classList.add('placing'); $('#hint').classList.add('show');
}
function stopPlacing() {
  state.pending = null; ghost.style.display = 'none'; ghost.classList.remove('off');
  viewer.classList.remove('placing', 'typing'); $('#textBtn').classList.remove('on'); $('#hint').classList.remove('show');
}
document.addEventListener('pointermove', e => {
  if (!state.pending || state.pending.type === 'typing') return;
  const over = e.target.closest?.('.layer');
  ghost.style.display = over || state.pending.drag ? 'block' : 'none'; ghost.classList.toggle('off', !over);
  const w = ghost.offsetWidth, h = ghost.offsetHeight;
  const tx = state.pending.type === 'image' ? e.clientX - w / 2 : e.clientX;
  const ty = state.pending.type === 'image' ? e.clientY - h / 2 : e.clientY - h / 2;
  ghost.style.transform = `translate(${tx}px,${ty}px)`;
}, { passive: true });
function onLayerClick(e) {
  const pageIdx = +e.currentTarget.dataset.page;
  if (!state.pending) { select(null); return; }
  e.stopPropagation();          // keep the new item selected (the viewer deselects on plain clicks)
  if (state.pending.type === 'typing') {                  // the Text tool stays on; a click outside a text box only finishes it
    const had = downHad; downHad = false; select(null);
    const b = e.currentTarget.getBoundingClientRect();
    if (!had) newText(pageIdx, (e.clientX - b.left) / state.scale, (e.clientY - b.top) / state.scale);
    return;
  }
  placePending(e.currentTarget, e.clientX, e.clientY);
}
// puts what is being placed on the page, at a point on screen
function placePending(layer, x, y) {
  const r = layer.getBoundingClientRect(), pageIdx = +layer.dataset.page;
  const px = (x - r.left) / state.scale, py = (y - r.top) / state.scale;
  const pg = state.pages[pageIdx], p = state.pending, before = snap();
  let it;
  if (p.type === 'image') {
    const w = placedW(p, pg), h = w / p.ratio;
    it = { id: ++uid, page: pageIdx, type: 'image', src: p.src, w, h, x: px - w / 2, y: py - h / 2 };
  } else {
    const fs = suggestFontSize(pageIdx, py);
    it = { id: ++uid, page: pageIdx, type: 'text', text: p.text, fontSize: fs, ...textStyleDefaults(), w: 0, h: 0, x: px, y: py - fs * 0.62 };
    if (p.date) { it.date = p.date; it.fmt = p.fmt; }
  }
  state.items.push(it); state.sel = it.id;
  stopPlacing(); renderItems();
  it.x = clamp(it.x, 0, Math.max(0, pg.w - it.w)); it.y = clamp(it.y, 0, Math.max(0, pg.h - it.h));
  positionItems(); commit(before);
}

// A saved signature or initials: drag it from the menu to its place on the page, or click it and then click the page.
function sigButton(b, s, w) {
  const img = new Image(); img.src = s.src; img.alt = w ? 'initials' : 'signature'; img.draggable = false; b.append(img);
  b.title = 'Drag it onto the page, or click it and then click the page';
  const what = () => ({ type: 'image', src: s.src, ratio: s.ratio, ...(w ? { w } : {}) });
  b.onclick = () => startPlacing(what());
  b.addEventListener('pointerdown', e => {
    if (e.button) return;
    const sx = e.clientX, sy = e.clientY, off = new AbortController(), opt = { signal: off.signal, capture: true };
    let p = null, at = [sx, sy], raf = 0;
    if (b.hasPointerCapture(e.pointerId)) b.releasePointerCapture(e.pointerId);       // touch: the page under the finger gets the moves
    const end = () => { off.abort(); cancelAnimationFrame(raf); document.body.classList.remove('sigdrag'); };
    const layerAt = () => document.elementFromPoint(...at)?.closest('#viewer .layer');
    // near the top or bottom edge the document scrolls, to reach other pages
    const scroll = () => {
      const r = viewer.getBoundingClientRect(), edge = 56, [x, y] = at;
      if (x > r.left && x < r.right && y > r.top) {
        const d = y < r.top + edge ? y - r.top - edge : y > r.bottom - edge ? Math.min(edge, y - r.bottom + edge) : 0;
        if (d) viewer.scrollTop += d / 4;
      }
      raf = requestAnimationFrame(scroll);
    };
    addEventListener('pointermove', ev => {
      if (ev.pointerId !== e.pointerId) return;
      at = [ev.clientX, ev.clientY];
      if (p) { if (state.pending !== p) end(); return; }                               // cancelled with Esc
      if (Math.hypot(ev.clientX - sx, ev.clientY - sy) < 5) return;
      p = { ...what(), drag: true }; startPlacing(p);
      if (state.pending !== p) return end();                                           // the document can't be changed
      $('#hint').innerHTML = 'Drop it where you want it. Press <b>Esc</b> to cancel';
      document.body.classList.add('sigdrag'); raf = requestAnimationFrame(scroll);
    }, opt);
    addEventListener('pointerup', ev => {
      if (ev.pointerId !== e.pointerId) return;
      at = [ev.clientX, ev.clientY]; end();
      if (!p || state.pending !== p) return;
      const layer = layerAt();
      if (layer) placePending(layer, ...at); else stopPlacing();                       // dropped outside the page: nothing is added
    }, opt);
    addEventListener('pointercancel', () => { end(); if (p && state.pending === p) stopPlacing(); }, opt);
  });
}

/* ================= signature library + popover ================= */
const loadLib = () => store.get('semnaturi', []);
const saveLib = l => store.set('semnaturi', l);
const loadInitials = () => store.get('initials', []);
const INI_W = 46;            // width of placed initials, in PDF points
function closePop() { $('#sigPop').classList.remove('show'); }
function openPop() {
  const pop = $('#sigPop'), lib = loadLib();
  pop.innerHTML = lib.length ? '' : '<div class="none">You don’t have any saved signatures yet.</div>';
  lib.forEach(s => {
    const b = document.createElement('button'); b.className = 'sig'; sigButton(b, s);
    pop.append(b);
  });
  const add = document.createElement('button'); add.className = 'btn addsig'; add.innerHTML = icon('plus') + 'Add signature';
  add.onclick = () => { closePop(); openModal(sig => startPlacing({ type: 'image', ...sig })); };
  if (lib.length) { const tip = document.createElement('div'); tip.className = 'poptip'; tip.textContent = 'Drag a signature onto the page'; pop.prepend(tip); }
  pop.append(add);
  // initials: a smaller mark for "Initial here" boxes
  const ih = document.createElement('div'); ih.className = 'pophead'; ih.textContent = 'Initials'; pop.append(ih);
  const irow = document.createElement('div'); irow.className = 'initrow';
  for (const s of loadInitials()) {
    const b = document.createElement('button'); b.className = 'sig ini'; sigButton(b, s, INI_W);
    irow.append(b);
  }
  const addI = document.createElement('button'); addI.className = 'btn small ghost'; addI.innerHTML = icon('plus') + (loadInitials().length ? '' : 'Add initials'); addI.title = 'Add initials';
  addI.onclick = () => { closePop(); openModal(sig => startPlacing({ type: 'image', ...sig, w: INI_W }), 'initials'); };
  irow.append(addI); pop.append(irow);
  Layouts.section(pop);
  const r = Toolbar.anchor($('#signBtn')).getBoundingClientRect();
  pop.style.left = r.left + 'px'; pop.style.top = r.bottom + 6 + 'px'; pop.style.setProperty('--ox', r.width / 2 + 'px');
  pop.classList.add('show');
}
document.addEventListener('pointerdown', e => {
  if (!e.target.closest('#sigPop') && !e.target.closest('#signBtn')) closePop();
});

/* ================= signature dialog ================= */
let tab = 'type', color = COLORS[0], font = store.get('font', 'Great Vibes'), strokes = [], uploadSrc = null, onSig = null;
const pad = $('#pad'), pctx = pad.getContext('2d');
let modalKind = 'signature';
function openModal(cb, kind = 'signature') {
  onSig = cb; strokes = []; uploadSrc = null; modalKind = kind;
  $('#modal').classList.toggle('initials', kind === 'initials');
  $('#modal .dialog').setAttribute('aria-label', kind === 'initials' ? 'New initials' : 'New signature');
  $('#upPreview').textContent = 'Choose a clear photo of your signature on white paper'; $('#imgIn').value = '';
  const nm = Fill.values().name || store.get('name', '');          // My Details first, so every preview shows the user's name
  $('#typeIn').value = kind === 'initials' ? nm.split(/\s+/).filter(Boolean).map(w => w[0].toUpperCase()).join('') : nm;
  $('#typeIn').placeholder = kind === 'initials' ? 'Your initials, e.g. KR' : 'Your full name';
  $('#modal').classList.add('show');
  setTab(tab); drawFonts();
}
function closeModal() { $('#modal').classList.remove('show'); onSig = null; }
function setTab(t) {
  tab = t;
  $$('.tab').forEach(b => b.classList.toggle('on', b.dataset.tab === t));
  $$('.pane').forEach(p => p.classList.toggle('on', p.dataset.pane === t));
  $('#colors').style.visibility = t === 'upload' ? 'hidden' : 'visible';
  if (t === 'draw') { sizePad(); redrawPad(); }
  if (t === 'type') setTimeout(() => $('#typeIn').focus(), 0);
}
function sizePad() {
  const dpr = window.devicePixelRatio || 1, r = pad.getBoundingClientRect();
  if (!r.width) return;
  pad.width = r.width * dpr; pad.height = r.height * dpr;
  pctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}
function redrawPad() {
  const r = pad.getBoundingClientRect();
  pctx.clearRect(0, 0, r.width, r.height);
  pctx.strokeStyle = '#d5d9df'; pctx.lineWidth = 1; pctx.setLineDash([4, 4]);
  pctx.beginPath(); pctx.moveTo(28, r.height - 56); pctx.lineTo(r.width - 28, r.height - 56); pctx.stroke();
  pctx.setLineDash([]);
  pctx.fillStyle = '#b8bec8'; pctx.font = '20px Inter'; pctx.fillText('×', 26, r.height - 62);
  strokes.forEach(s => drawStroke(pctx, s, 1));
}
// pen-like stroke: thinner when moving fast, thicker when slow
function drawStroke(ctx, s, k) {
  const p = s.pts; ctx.strokeStyle = s.color; ctx.fillStyle = s.color; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  if (p.length < 3) { ctx.beginPath(); ctx.arc(p[0].x * k, p[0].y * k, 1.6 * k, 0, 7); ctx.fill(); return; }
  for (let i = 1; i < p.length - 1; i++) {
    const a = i === 1 ? p[0] : { x: (p[i - 1].x + p[i].x) / 2, y: (p[i - 1].y + p[i].y) / 2 };
    const b = { x: (p[i].x + p[i + 1].x) / 2, y: (p[i].y + p[i + 1].y) / 2 };
    ctx.lineWidth = p[i].w * k;
    ctx.beginPath(); ctx.moveTo(a.x * k, a.y * k); ctx.quadraticCurveTo(p[i].x * k, p[i].y * k, b.x * k, b.y * k); ctx.stroke();
  }
}
pad.addEventListener('pointerdown', e => {
  pad.setPointerCapture(e.pointerId);
  const r = pad.getBoundingClientRect();
  const s = { color, pts: [{ x: e.clientX - r.left, y: e.clientY - r.top, t: e.timeStamp, w: 2.6 }] };
  strokes.push(s);
  let raf = 0;
  const add = c => {
    const last = s.pts[s.pts.length - 1], x = c.clientX - r.left, y = c.clientY - r.top;
    const d = Math.hypot(x - last.x, y - last.y); if (d < 0.8) return;
    const v = d / Math.max(1, c.timeStamp - last.t);
    const target = e.pointerType === 'pen' && c.pressure ? 1 + c.pressure * 2.6 : clamp(3.4 - v * 1.2, 1.2, 3.4);
    s.pts.push({ x, y, t: c.timeStamp, w: last.w * 0.65 + target * 0.35 });
  };
  const move = ev => { (ev.getCoalescedEvents ? ev.getCoalescedEvents() : [ev]).forEach(add); if (!raf) raf = requestAnimationFrame(() => { raf = 0; redrawPad(); }); };
  const up = () => { pad.removeEventListener('pointermove', move); pad.removeEventListener('pointerup', up); pad.removeEventListener('pointercancel', up); redrawPad(); };
  pad.addEventListener('pointermove', move); pad.addEventListener('pointerup', up); pad.addEventListener('pointercancel', up);
});
function trim(cv) {
  const ctx = cv.getContext('2d'), { width: w, height: h } = cv;
  const d = ctx.getImageData(0, 0, w, h).data;
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (d[(y * w + x) * 4 + 3] > 8) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  }
  if (x1 < 0) return null;
  const m = 8, out = document.createElement('canvas');
  out.width = x1 - x0 + 1 + m * 2; out.height = y1 - y0 + 1 + m * 2;
  out.getContext('2d').drawImage(cv, x0, y0, x1 - x0 + 1, y1 - y0 + 1, m, m, x1 - x0 + 1, y1 - y0 + 1);
  return { src: out.toDataURL('image/png'), ratio: out.width / out.height };
}
const loadImg = src => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = src; });
async function buildSignature() {
  if (tab === 'type') {
    const raw = $('#typeIn').value.trim(); if (!raw) return null;
    const text = fixText(raw, font), size = 140;
    await document.fonts.load(`${size}px "${font}"`, text);
    const cv = document.createElement('canvas'), ctx = cv.getContext('2d');
    ctx.font = `${size}px "${font}"`;
    cv.width = Math.ceil(ctx.measureText(text).width + size * 1.2); cv.height = size * 2.6;
    ctx.font = `${size}px "${font}"`; ctx.fillStyle = color; ctx.textBaseline = 'middle';
    ctx.fillText(text, size * 0.6, cv.height / 2);
    return trim(cv);
  }
  if (tab === 'draw') {
    if (!strokes.length) return null;
    const r = pad.getBoundingClientRect(), k = 3;
    const cv = document.createElement('canvas'); cv.width = r.width * k; cv.height = r.height * k;
    strokes.forEach(s => drawStroke(cv.getContext('2d'), s, k));
    return trim(cv);
  }
  if (!uploadSrc) return null;
  const img = await loadImg(uploadSrc);
  const sc = Math.min(1, 1400 / img.width);
  const cv = document.createElement('canvas'); cv.width = Math.round(img.width * sc); cv.height = Math.round(img.height * sc);
  const ctx = cv.getContext('2d'); ctx.drawImage(img, 0, 0, cv.width, cv.height);
  if ($('#rmBg').checked) {
    const id = ctx.getImageData(0, 0, cv.width, cv.height), d = id.data;
    for (let i = 0; i < d.length; i += 4) {
      const lum = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
      if (lum > 225) d[i + 3] = 0; else if (lum > 185) d[i + 3] = Math.round(d[i + 3] * (225 - lum) / 40);
    }
    ctx.putImageData(id, 0, 0);
  }
  return trim(cv);
}
function drawColors() {
  const box = $('#colors'); box.innerHTML = '<span class="muted">Color</span>';
  COLORS.forEach(c => {
    const b = document.createElement('button'); b.className = 'color' + (c === color ? ' on' : '');
    b.style.background = c; b.title = c;
    b.onclick = () => { color = c; strokes.forEach(s => s.color = c); drawColors(); drawFonts(); redrawPad(); };
    box.append(b);
  });
}
function drawFonts() {
  const box = $('#fonts'); box.innerHTML = '';
  const raw = $('#typeIn').value.trim() || Fill.values().name || 'Your signature';
  FONTS.forEach(({ f }) => {
    const b = document.createElement('button'); b.className = 'fontopt' + (f === font ? ' on' : '');
    b.style.fontFamily = `"${f}"`; b.style.color = color; b.textContent = fixText(raw, f);
    const lbl = document.createElement('small'); lbl.textContent = f; b.append(lbl);
    b.onclick = () => { font = f; store.set('font', f); drawFonts(); };
    b.ondblclick = useSignature;
    box.append(b);
  });
}
async function useSignature() {
  const sig = await buildSignature();
  if (!sig) { toast(tab === 'type' ? 'Type your name first.' : tab === 'draw' ? 'Draw your signature first.' : 'Choose an image first.', true); return; }
  if (modalKind === 'initials') { const l = loadInitials(); l.unshift(sig); store.set('initials', l.slice(0, 4)); }
  else {
    if (tab === 'type') store.set('name', $('#typeIn').value.trim());
    const lib = loadLib(); lib.unshift(sig); saveLib(lib.slice(0, 12));
  }
  const cb = onSig; closeModal();
  if (cb) cb(sig); else { refreshHome(); toast(modalKind === 'initials' ? 'Initials saved.' : 'Signature saved.'); }
}

/* ================= export ================= */
// Draws a text box exactly as the page shows it (same line box as CSS line-height 1.25), at 4× for print sharpness.
function textToPng(it) {
  const k = 4, fs = it.fontSize * k, lh = fs * 1.25, f = textFont(it, fs);
  const lines = textLines(it);
  const cv = document.createElement('canvas'), ctx = cv.getContext('2d');
  ctx.font = f; ctx.textRendering = 'geometricPrecision'; ctx.wordSpacing = wordGap(it) * fs + 'px';
  const m = ctx.measureText('Hg'), asc = m.fontBoundingBoxAscent ?? fs * 0.9, desc = m.fontBoundingBoxDescent ?? fs * 0.25;
  const [px, py] = textPad(it).map(v => v * k);
  const widths = lines.map(l => ctx.measureText(l).width), maxW = Math.max(1, it.wrap ? it.wrap * k - 2 * px : 0, ...widths);
  cv.width = Math.ceil(maxW + 2 * px); cv.height = Math.ceil(lh * lines.length + 2 * py);
  if (it.bg) { ctx.fillStyle = it.bg; ctx.fillRect(0, 0, cv.width, cv.height); }
  ctx.font = f; ctx.textRendering = 'geometricPrecision'; ctx.wordSpacing = wordGap(it) * fs + 'px'; ctx.fillStyle = it.color || '#111111'; ctx.textBaseline = 'alphabetic';
  const ax = { left: 0, center: 0.5, right: 1 }[it.align || 'left'] ?? 0;
  lines.forEach((l, i) => {
    const x = px + (maxW - widths[i]) * ax, base = py + lh * i + (lh - (asc + desc)) / 2 + asc;
    ctx.fillText(l, x, base);
    if (it.underline && widths[i]) ctx.fillRect(x, base + fs * 0.1, widths[i], Math.max(1, fs * 0.065));
  });
  return { src: cv.toDataURL('image/png'), w: cv.width / k, h: cv.height / k };
}
// Bake overlay items into PDF bytes: signatures/texts as images, then real redaction.
async function renderItemsInto(bytes, items) {
  const marks = items.filter(i => i.type !== 'redact'), reds = items.filter(i => i.type === 'redact');
  // a font is only downloaded when something uses it: make sure every text's font is ready before drawing
  await Promise.all(marks.filter(i => i.type === 'text').map(i => document.fonts.load(textFont(i, 40), shownText(i)).catch(() => {})));
  await document.fonts.ready;
  let b = bytes;
  if (marks.length) {
    const { degrees } = PDFLib;
    const pdf = await PDFOps.load(b), pages = pdf.getPages(), cache = new Map();
    for (const it of marks) {
      const p = pages[it.page]; if (!p) continue;
      if (it.cover) Annot.bakeCover(pdf, p, it);
      if (Annot.TYPES.has(it.type)) { Annot.bake(pdf, p, it); continue; }
      let src = it.src, w = it.w, h = it.h;
      if (it.type === 'text') ({ src, w, h } = textToPng(it));
      if (!cache.has(src)) cache.set(src, await pdf.embedPng(src));
      const g = PDFOps.pageGeom(p), [x, y] = g.toPdf(it.x, it.y + h);   // visual bottom-left → PDF space
      p.drawImage(cache.get(src), { x, y, width: w, height: h, rotate: degrees(g.rot) });
    }
    b = await pdf.save();
  }
  if (reds.length) {
    const map = new Map();
    for (const r of reds) { if (!map.has(r.page)) map.set(r.page, []); map.get(r.page).push(r); }
    b = await PDFOps.redact(b, map, 200, f => busy('Applying redactions…', f));
  }
  return b;
}
// The final PDF: working document + placed items (+ password if set).
async function buildOutput({ protect = true } = {}) {
  let b = state.bytes;
  if (state.form?.size) b = await PDFOps.fillForm(b, state.form);        // values typed into the PDF's own form fields
  if (state.items.length) b = await renderItemsInto(b, state.items);
  if (state.ocr.size) {
    const exclude = new Map();
    for (const r of state.items.filter(i => i.type === 'redact')) { if (!exclude.has(r.page)) exclude.set(r.page, []); exclude.get(r.page).push(r); }
    b = await PDFOps.addTextLayer(b, state.ocr, exclude);
  }
  if (protect && state.protect) { busy('Encrypting the document…'); b = await PDFOps.protect(b, state.protect); }
  return b;
}
function outputName(suffix) {
  const base = state.name.replace(/\.(pdf|docx?|odt|rtf)$/i, '').replace(/-(semnat|editat|protejat|redactat|signed|edited|protected|redacted)$/i, '');
  if (suffix) return `${base}-${suffix}.pdf`;
  if (state.isNew) return base + '.pdf';
  const s = state.protect ? 'protected' : state.items.some(i => i.type === 'redact') ? 'redacted'
    : state.items.some(i => i.type === 'image') ? 'signed' : 'edited';
  return `${base}-${s}.pdf`;
}
async function saveBytes(name, bytes, kind = 'pdf') {
  if (desk) return desk.saveFile(name, bytes, kind, kind === 'pdf' ? state.thumb : undefined);
  const type = { pdf: 'application/pdf', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', zip: 'application/zip' }[kind];
  const url = URL.createObjectURL(new Blob([bytes], { type }));
  const a = document.createElement('a'); a.href = url; a.download = name;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  if (kind === 'pdf') memAdd(name, bytes);
  return { name, path: null };
}
// A document opened from disk can be saved over the original or as a copy; new documents (merge, Word → PDF) always get a name.
const canReplace = () => !!(desk?.writePdf && state.path && !state.path.startsWith('mem:') && !state.isNew);
// Returns true when the document was saved.
async function savePdf(opts = {}) {
  if (!state.doc || state.saving) return false;
  // text being typed counts: finish it first
  const ed = document.activeElement; if (ed?.isContentEditable || ed?.classList?.contains('ffield')) { ed.blur(); await nextFrame(); }
  if (state.encrypted) { toast('This document has security restrictions and can’t be modified.', true); return false; }
  if (!isDirty() && !state.items.length) { toast('There are no changes to save.'); return false; }
  let mode = 'copy';
  if (opts.copy) mode = 'copy';
  else if (canReplace() && state.saveMode === 'replace') mode = 'replace';      // chose "Save" before: ⌘S just saves
  else if (canReplace()) {
    mode = await ask({
      tone: 'save', title: 'Save changes',
      message: `Update “${state.name}” with your changes, or keep the original as it is and save a copy?`,
      buttons: [{ label: 'Cancel', value: null, left: true }, { label: 'Save as Copy…', value: 'copy' }, { label: 'Save', value: 'replace', kind: 'primary' }],
    });
    if (!mode) return false;
    if (mode === 'replace') state.saveMode = 'replace';
  }
  if (state.previewBytes) await Tools.applyPending();     // a watermark/numbers preview counts as wanted
  const btn = $('#saveBtn'); state.saving = true; btn.disabled = true;
  try {
    busy('Preparing the document…');
    const out = await buildOutput();
    const version = state.version;
    idle();
    let r;
    if (mode === 'replace') {
      busy('Saving…');
      r = await desk.writePdf(state.path, out, state.thumb);
      idle();
      if (r?.error) {
        toast(r.error === 'locked' ? `Couldn’t save: “${state.name}” is open in another app or is read-only. Try Save as Copy.`
          : r.error === 'not-allowed' ? 'This file can’t be replaced. Use Save as Copy.' : 'Couldn’t save the PDF: ' + r.error, true);
        return false;
      }
    } else {
      r = await saveBytes(outputName(), out, 'pdf');
      if (!r) return false;
    }
    toast((desk ? 'Saved: ' : 'Downloaded: ') + r.name);
    state.savedVersion = version; updateDirty();
    return true;
  } catch (e) {
    console.error(e); toast('Couldn’t save the PDF: ' + e.message, true);
    return false;
  } finally { idle(); state.saving = false; btn.disabled = false; }
}

// Print: the document as it will be saved (with signatures, text and drawings), through the system print dialog.
// ⌘P / the printer button: the app's Print window with a preview (print.js); printSystem is the OS dialog.
function printPdf() { return PrintUI.open(); }
async function printSystem() {
  if (!state.doc) return;
  const ed = document.activeElement; if (ed?.isContentEditable) { ed.blur(); await nextFrame(); }
  busy('Preparing to print…', 0);
  let frame = null, doc = null;
  try {
    const bytes = await buildOutput({ protect: false });
    doc = await pdfjsLib.getDocument({ data: bytes, isEvalSupported: false }).promise;
    const urls = [];
    for (let i = 1; i <= doc.numPages; i++) {
      const pg = await doc.getPage(i), vp1 = pg.getViewport({ scale: 1 });
      const k = Math.min(200 / 72, Math.sqrt(16e6 / (vp1.width * vp1.height)));          // ~200 dpi
      const vp = pg.getViewport({ scale: k }), cv = document.createElement('canvas');
      cv.width = Math.floor(vp.width); cv.height = Math.floor(vp.height);
      await pg.render({ canvasContext: cv.getContext('2d', { alpha: false }), viewport: vp, intent: 'print' }).promise;
      urls.push({ url: URL.createObjectURL(await new Promise(r => cv.toBlob(r, 'image/jpeg', 0.92))), land: vp1.width > vp1.height });
      cv.width = 0; busy('Preparing to print…', i / doc.numPages);
    }
    frame = document.createElement('iframe');
    Object.assign(frame.style, { position: 'fixed', right: '0', bottom: '0', width: '0', height: '0', border: '0', visibility: 'hidden' });
    document.body.append(frame);
    const d = frame.contentDocument;
    d.open(); d.write(`<!doctype html><html><head><title>${state.name.replace(/[<&]/g, '')}</title><style>@page{margin:0}html,body{margin:0;padding:0}
      .p{width:100vw;height:100vh;display:flex;align-items:center;justify-content:center;break-after:page;page-break-after:always;overflow:hidden}
      .p:last-child{break-after:auto;page-break-after:auto} img{max-width:100%;max-height:100%;display:block}</style></head><body>${urls.map(u => `<div class="p"><img src="${u.url}"></div>`).join('')}</body></html>`);
    d.close();
    await Promise.all([...d.images].map(im => im.complete ? 0 : new Promise(r => { im.onload = im.onerror = r; })));
    idle();
    frame.contentWindow.focus(); frame.contentWindow.print();
    setTimeout(() => { urls.forEach(u => URL.revokeObjectURL(u.url)); frame?.remove(); }, 60000);
  } catch (e) { console.error(e); toast('Couldn’t print: ' + (e.message || e), true); frame?.remove(); }
  finally { idle(); doc?.destroy(); }
}

printPdf.system = printSystem;

// Unsaved work when closing a document or the window: Save / Don't Save / Cancel.
async function confirmDiscard(list) {
  const one = list.length === 1;
  const v = await ask({
    title: one ? `Save changes to “${list[0].name}”?` : `You have unsaved changes in ${list.length} documents`,
    message: one ? 'If you don’t save, the signatures, text and edits you added will be lost.'
      : 'If you close without saving, the signatures, text and edits you added to them will be lost.',
    items: one ? null : list.map(t => t.name),
    buttons: one
      ? [{ label: 'Don’t Save', value: 'discard', kind: 'danger', left: true }, { label: 'Cancel', value: null }, { label: 'Save…', value: 'save', kind: 'primary' }]
      : [{ label: 'Close Without Saving', value: 'discard', kind: 'danger', left: true }, { label: 'Cancel', value: null }, { label: 'Review', value: 'review', kind: 'primary' }],
  });
  if (v === 'discard') return true;
  if (v === 'save' || v === 'review') {
    if (activeTab !== list[0] || onHome()) await activateTab(list[0]);
    if (v === 'save') return await savePdf() && !tabDirty(list[0]);
  }
  return false;
}
let closingWindow = false;
desk?.onCloseRequest?.(async () => {
  if (closingWindow) return;
  closingWindow = true;
  try {
    const list = tabs.filter(tabDirty);
    // true = the changes were saved (single document) or the user chose to discard them
    desk.closeAnswer(!list.length || await confirmDiscard(list));
  } finally { closingWindow = false; }
});

/* ================= wiring ================= */
$$('.navitem').forEach(n => n.onclick = () => setView(n.dataset.view));
$('#openBtn').onclick = openDialog;
$('#fileIn').onchange = e => { openBrowserFile(e.target.files[0]); e.target.value = ''; };
$('#fileIn').addEventListener('cancel', () => { state.pendingTool = null; });
$('#homeBack').onclick = () => setView('tools');
$('#saveBtn').onclick = () => savePdf();
$('#printBtn').onclick = printPdf;
if (isMac) { $('#saveBtn').title = 'Save (⌘S)'; $('#printBtn').title = 'Print (⌘P)'; }
$('#signBtn').onclick = () => $('#sigPop').classList.contains('show') ? closePop() : openPop();
$('#textBtn').onclick = () => state.pending?.type === 'typing' ? stopPlacing() : startPlacing({ type: 'typing' });
const placeDate = fmt => { const now = Date.now(); startPlacing({ type: 'text', text: formatDate(now, fmt), date: now, fmt }); };
$('#dateBtn').onclick = () => placeDate(dateFormat());
$('#dateFmtBtn').dataset.menu = '1';
$('#dateFmtBtn').onclick = e => {
  const cur = dateFormat(), now = Date.now();
  Tools.showMenu(e.currentTarget, [{ head: 'Date format (remembered)' }, ...DATE_FORMATS.map(f => ({
    label: f.f(new Date(now)), icon: f.id === cur ? 'check' : null, action: () => { store.set('dateFormat', f.id); placeDate(f.id); },
  }))]);
};
$('#undoBtn').onclick = undo; $('#redoBtn').onclick = redo;
$('#zoomIn').onclick = () => setScale(state.scale * 1.2);
$('#zoomOut').onclick = () => setScale(state.scale / 1.2);
$('#zoomFit').onclick = () => setScale(fitScale(false));
$('#pageIn').onkeydown = e => { if (e.key === 'Enter') { goToPage(parseInt(e.target.value, 10) || 1); e.target.blur(); } };
$('#pageIn').onblur = updatePager;
$$('.tab').forEach(b => b.onclick = () => setTab(b.dataset.tab));
$('#clearPad').onclick = () => { strokes = []; redrawPad(); };
$('#typeIn').oninput = drawFonts;
$('#typeIn').onkeydown = e => { if (e.key === 'Enter') useSignature(); };
$('#cancelSig').onclick = $('#closeModal').onclick = closeModal;
$('#useSig').onclick = useSignature;
$('#modal').addEventListener('pointerdown', e => { if (e.target.id === 'modal') closeModal(); });
$('#imgIn').onchange = e => {
  const f = e.target.files[0]; if (!f) return;
  const r = new FileReader();
  r.onload = () => { uploadSrc = r.result; $('#upPreview').innerHTML = ''; const i = new Image(); i.src = uploadSrc; $('#upPreview').append(i); };
  r.readAsDataURL(f);
};

let lastCmd = { c: null, t: 0 };
function runCommand(cmd) {
  // on Windows the menu bar is hidden, so shortcuts are handled here too; a menu accelerator
  // that also fires for the same key press must not run the command twice
  const now = performance.now();
  if (cmd === lastCmd.c && now - lastCmd.t < 120) return;
  lastCmd = { c: cmd, t: now };
  const editing = document.activeElement?.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName);
  const inEditor = !!state.doc && !onHome();
  switch (cmd) {
    case 'open': return openDialog();
    case 'settings': return Settings.open();
    case 'home': return inEditor && goHome();
    case 'closeTab': return inEditor ? closeTab(activeTab) : null;
    case 'nextTab': return cycleTab(1);
    case 'prevTab': return cycleTab(-1);
    case 'save': return inEditor && savePdf();
    case 'saveCopy': return inEditor && savePdf({ copy: true });
    case 'print': return inEditor && printPdf();
    case 'signature': return inEditor ? openModal(sig => startPlacing({ type: 'image', ...sig })) : openModal(null);
    case 'zoomIn': return inEditor && setScale(state.scale * 1.2);
    case 'zoomOut': return inEditor && setScale(state.scale / 1.2);
    case 'zoomFit': return inEditor && setScale(fitScale(false));
    case 'find': return Search.open();
    case 'findNext': return inEditor && Search.next();
    case 'findPrev': return inEditor && Search.prev();
    case 'undo': return editing ? document.execCommand('undo') : undo();
    case 'redo': return editing ? document.execCommand('redo') : redo();
  }
}
document.addEventListener('keydown', e => {
  const mod = isMac ? e.metaKey : e.ctrlKey;
  const editing = document.activeElement?.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName);
  if (e.key === 'Escape') {
    if ($('#modal').classList.contains('show')) return closeModal();
    if ($('#menu').classList.contains('show')) return Tools.closeMenu();
    if ($('#sigPop').classList.contains('show')) return closePop();
    if (Toolbar.close()) return;
    if (state.pending) return stopPlacing();
    if (Annot.escape()) return;
    if (state.sel) return select(null);
    if (Search.close()) return;
    if (!editing && Tools.escape()) return;
  }
  if (e.key === 'F3') { e.preventDefault(); return runCommand(e.shiftKey ? 'findPrev' : 'findNext'); }
  if (e.ctrlKey && e.key === 'Tab') { e.preventDefault(); return runCommand(e.shiftKey ? 'prevTab' : 'nextTab'); }
  if ((!desk || !isMac) && mod) {                       // on macOS the menu bar handles these
    const k = e.key.toLowerCase();
    const map = e.shiftKey ? { h: 'home', n: 'signature', s: 'saveCopy' }
      : { o: 'open', s: 'save', p: 'print', w: desk ? 'closeTab' : null, f: 'find', g: 'findNext', '=': 'zoomIn', '+': 'zoomIn', '-': 'zoomOut', '0': 'zoomFit', ',': 'settings' };
    if (e.shiftKey && k === 'g') { e.preventDefault(); return runCommand('findPrev'); }
    if (k === 'z' && !editing) { e.preventDefault(); return runCommand(e.shiftKey ? 'redo' : 'undo'); }
    if (k === 'y' && !isMac && !editing) { e.preventDefault(); return runCommand('redo'); }
    if (map[k]) { e.preventDefault(); return runCommand(map[k]); }
  }
  if (editing || $('#modal').classList.contains('show') || !state.doc || onHome()) return;
  const it = state.items.find(i => i.id === state.sel);
  const sk = it?.type === 'text' && styleKey(e);
  if (sk) { e.preventDefault(); const el = $(`.item[data-id="${it.id}"]`); if (el) setTextProp(el, it, sk, !it[sk]); return; }
  if (it && (e.key === 'Delete' || e.key === 'Backspace')) { e.preventDefault(); removeItem(it.id); return; }
  if (it && e.key.startsWith('Arrow')) {
    e.preventDefault();
    const st = e.shiftKey ? 10 : 1, before = snap(), pg = state.pages[it.page];
    if (e.key === 'ArrowLeft') it.x -= st; if (e.key === 'ArrowRight') it.x += st;
    if (e.key === 'ArrowUp') it.y -= st; if (e.key === 'ArrowDown') it.y += st;
    it.x = clamp(it.x, 0, Math.max(0, pg.w - it.w)); it.y = clamp(it.y, 0, Math.max(0, pg.h - it.h));
    positionItems(); commit(before);
  }
});

// drag & drop a PDF anywhere
let dragDepth = 0;
window.addEventListener('dragenter', e => { e.preventDefault(); if (Split.isTabDrag(e)) return; if (++dragDepth === 1) document.body.classList.add('dragging'); });
window.addEventListener('dragover', e => e.preventDefault());
window.addEventListener('dragleave', e => { e.preventDefault(); if (Split.isTabDrag(e)) return; if (--dragDepth <= 0) { dragDepth = 0; document.body.classList.remove('dragging'); } });
window.addEventListener('drop', async e => {
  e.preventDefault();
  if (Split.isTabDrag(e)) return; dragDepth = 0; document.body.classList.remove('dragging');
  const onHome = !$('#home').hidden;
  if (onHome && state.view === 'merge') return Tools.mergeAddBrowserFiles([...e.dataTransfer.files]);
  if (onHome && state.view === 'word2pdf') return Tools.wordFromBrowserFile(e.dataTransfer.files[0]);
  const images = [...e.dataTransfer.files].filter(f => Extras.IMG_RE.test(f.name));
  if (images.length && (onHome || state.view === 'img2pdf')) return Extras.addImages(await Promise.all(images.map(async f => ({ name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) }))));
  const file = [...e.dataTransfer.files].find(f => f.type === 'application/pdf' || /\.pdf$/i.test(f.name));
  if (!file) { if (e.dataTransfer.files.length) toast('Only PDF files can be opened.', true); return; }
  if (desk?.pathForFile) { const p = desk.pathForFile(file); if (p) return openDocument(await desk.openPath(p)); }
  openBrowserFile(file);
});
if (!desk) window.addEventListener('beforeunload', e => { if (anyDirty()) { e.preventDefault(); e.returnValue = ''; } });

function init() {               // called by tools.js once everything is loaded
  if (desk) {
    desk.onOpenFile(f => {
      const g = spareGen;
      openDocument(f).then(() => {                       // arrived after this window was emptied (a tab that snapped back quickly): drop it
        if (g === spareGen || !f.moved) return;
        const t = tabs.find(x => x.name === f.name); if (t) closeTab(t, true).then(() => { if (!tabs.length) showEditor(false); });
      });
    });
    desk.onMenu(runCommand);
    desk.recents.onChange(() => { if ($('#editor').hidden && ['recent', 'starred'].includes(state.view)) refreshHome(); });
    desk.ready();
  }
  drawColors();
  setView(Fill.needsName() ? 'profile' : 'recent');
  Recovery.offer();
}
