'use strict';
pdfjsLib.GlobalWorkerOptions.workerSrc = 'vendor/pdf.worker.min.js';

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
  { f: 'Great Vibes' }, { f: 'Allura' }, { f: 'Alex Brush' }, { f: 'Pinyon Script' }, { f: 'Dancing Script' },
  { f: 'Ms Madi' }, { f: 'Whisper' }, { f: 'Sacramento', cedilla: true }, { f: 'Parisienne', cedilla: true }, { f: 'Yellowtail', cedilla: true },
  // added in 1.5.0
  { f: 'Arizonia' }, { f: 'Birthstone' }, { f: 'Corinthia' }, { f: 'Ephesis' }, { f: 'Italianno' }, { f: 'Mea Culpa' },
  { f: 'Petit Formal Script' }, { f: 'The Nautigal' }, { f: 'Qwigley', cedilla: true }, { f: 'Caveat' }, { f: 'Comforter' },
  { f: 'La Belle Aurore', cedilla: true }, { f: 'Zeyada', cedilla: true }, { f: 'Marck Script', cedilla: true }, { f: 'Kaushan Script' },
];
// a few fonts only have ş/ţ (cedilla), which look the same as ș/ț at signature size
const fixText = (t, font) => FONTS.find(x => x.f === font)?.cedilla ? t.replace(/ș/g, 'ş').replace(/Ș/g, 'Ş').replace(/ț/g, 'ţ').replace(/Ț/g, 'Ţ') : t;
const store = {
  get(k, d) { try { const v = localStorage.getItem(KEY + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(KEY + k, JSON.stringify(v)); } catch {} },
};
function icon(id) { return `<svg class="i"><use href="#i-${id}"/></svg>`; }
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
  mode: null, crop: null, protect: null, previewBytes: null, pendingTool: null, isNew: false, encrypted: false, ocr: new Map(),
};
let uid = 0;
const isDirty = () => !!state.doc && state.version !== state.savedVersion;

/* ================= busy overlay ================= */
let busyTimer = null;
function busy(msg, frac) {
  $('#busyMsg').textContent = msg || 'Se lucrează…';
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
function setView(v) {
  state.view = v;
  const nav = ['merge', 'word2pdf'].includes(v) ? 'tools' : v;
  $$('.navitem').forEach(n => n.classList.toggle('on', n.dataset.view === nav));
  refreshHome();
}
const fmtSize = b => b < 1024 * 1024 ? Math.max(1, Math.round(b / 1024)) + ' KB' : (b / 1048576).toFixed(1).replace('.', ',') + ' MB';
function fmtDate(t) {
  const d = new Date(t), now = new Date();
  const day = x => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = (day(now) - day(d)) / 864e5;
  const hm = d.toLocaleTimeString('ro-RO', { hour: '2-digit', minute: '2-digit' });
  if (diff === 0) return 'Azi, ' + hm;
  if (diff === 1) return 'Ieri, ' + hm;
  return d.toLocaleDateString('ro-RO', { day: 'numeric', month: 'short', ...(d.getFullYear() !== now.getFullYear() ? { year: 'numeric' } : {}) });
}
const folderOf = p => (p && !p.startsWith('mem:')) ? p.replace(/[\\/][^\\/]*$/, '') : '';

let homeReq = 0;
const QUICK_TOOLS = ['sign', 'merge', 'split', 'compress', 'pdf2word', 'word2pdf', 'protect', 'ocr'];
const greeting = () => { const h = new Date().getHours(); return h >= 5 && h < 12 ? 'Bună dimineața' : h >= 12 && h < 18 ? 'Bună ziua' : 'Bună seara'; };
const esc = s => String(s).replace(/[<&>"]/g, c => ({ '<': '&lt;', '&': '&amp;', '>': '&gt;', '"': '&quot;' }[c]));

// Home (recent) and starred share one layout; the static part is built once per view so the
// search field keeps focus while only the document list is redrawn.
function buildLibrary(body, v) {
  body.innerHTML = ''; body.dataset.view = v;
  if (v === 'recent') {
    body.insertAdjacentHTML('beforeend', `
      <section class="hero">
        <div class="herotext"><h1></h1><p>Semnează, editează și convertește PDF-uri. Totul rămâne pe calculatorul tău.</p></div>
        <div class="drop" role="button" tabindex="0">
          <div class="dropicon">${icon('upload')}</div>
          <div class="droptext"><b>Trage un PDF aici</b><span>sau alege unul de pe calculator</span></div>
          <div class="dropcta"><span class="btn primary">${icon('open')}<span>Deschide fișier</span></span><kbd>${isMac ? '⌘O' : 'Ctrl+O'}</kbd></div>
        </div>
      </section>
      <section class="quick">
        <div class="sechead"><h2>Unelte rapide</h2><button class="link" data-act="tools">Toate uneltele${icon('arrow')}</button></div>
        <div class="qgrid"></div>
      </section>`);
    $('.herotext h1', body).textContent = greeting();
    Tools.drawQuickTools($('.qgrid', body), QUICK_TOOLS);
    const drop = $('.drop', body);
    drop.onclick = openDialog;
    drop.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDialog(); } };
    $('[data-act="tools"]', body).onclick = () => setView('tools');
  }
  body.insertAdjacentHTML('beforeend', `
    <section class="library">
      <div class="sechead">
        <h2>${v === 'recent' ? 'Recente' : 'Documente cu stea'}</h2>
        <label class="search">${icon('search')}<input id="search" type="search" placeholder="Caută după nume" autocomplete="off" spellcheck="false"></label>
        <div class="layoutseg" role="group" aria-label="Afișare">
          <button data-l="grid" title="Carduri">${icon('cards')}</button><button data-l="list" title="Listă">${icon('rows')}</button>
        </div>
        <button class="btn ghost small" data-act="clear" hidden>Golește lista</button>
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
  $('#homeTitle').textContent = { recent: 'Acasă', starred: 'Cu stea', signatures: 'Semnăturile mele', tools: 'Unelte PDF', merge: 'Îmbină PDF', word2pdf: 'Word în PDF' }[v];
  $('#homeBack').hidden = !['merge', 'word2pdf'].includes(v);
  if (['recent', 'starred'].includes(v)) {
    $('#homeActions').innerHTML = '';
    if (body.dataset.view !== v) buildLibrary(body, v);
    else if (v === 'recent') $('.herotext h1', body).textContent = greeting();
    return fillLibrary();
  }
  const req = ++homeReq;
  const list = await api.list();
  if (req !== homeReq) return;
  updateCounts(list);
  body.innerHTML = ''; body.dataset.view = v;
  const actions = $('#homeActions'); actions.innerHTML = '';
  if (v === 'signatures') return drawSignaturesView(body, loadLib());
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
    box.innerHTML = q ? `<div class="libempty"><b>Niciun rezultat</b><span>Niciun document nu are „${esc(q)}” în nume.</span></div>`
      : v === 'starred' ? `<div class="libempty">${icon('star')}<b>Niciun document cu stea</b><span>Apasă pe steaua unui document din Acasă ca să-l găsești rapid aici.</span></div>`
      : `<div class="libempty">${icon('clock')}<b>Încă nu ai deschis niciun document</b><span>PDF-urile deschise apar aici, ca să revii la ele dintr-un click.</span></div>`;
    return;
  }
  const actions = r => `${api.reveal && r.exists ? `<button class="iconbtn" data-a="reveal" title="${isMac ? 'Arată în Finder' : 'Arată în folder'}">${icon('folder')}</button>` : ''}<button class="iconbtn" data-a="remove" title="Scoate din listă">${icon('x')}</button>`;
  const starBtn = r => `<button class="iconbtn star${r.starred ? ' on' : ''}" data-a="star" title="${r.starred ? 'Scoate steaua' : 'Marchează cu stea'}">${icon('star')}</button>`;
  let wrap;
  if (layout === 'grid') {
    wrap = document.createElement('div'); wrap.className = 'docgrid';
  } else {
    wrap = document.createElement('table'); wrap.className = 'files';
    wrap.innerHTML = `<colgroup><col style="width:68px"><col><col style="width:150px"><col class="col-size" style="width:96px"><col style="width:${api.reveal ? 84 : 48}px"></colgroup>
      <thead><tr><th></th><th>Nume</th><th>Deschis</th><th class="col-size">Mărime</th><th></th></tr></thead><tbody></tbody>`;
  }
  const tb = layout === 'grid' ? wrap : $('tbody', wrap);
  for (const r of rows) {
    const sub = r.exists ? (folderOf(r.path) || 'PDF') : 'Fișierul a fost mutat sau șters';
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
    if (r.thumb) $('img', el).src = r.thumb;
    $('.fname', el).textContent = r.name.replace(/\.pdf$/i, '');
    $('[data-a="star"]', el).onclick = async e => { e.stopPropagation(); await api.update(r.path, { starred: !r.starred }); fillLibrary(); };
    $('[data-a="remove"]', el).onclick = async e => { e.stopPropagation(); await api.remove(r.path); fillLibrary(); };
    const rv = $('[data-a="reveal"]', el); if (rv) rv.onclick = e => { e.stopPropagation(); api.reveal(r.path); };
    const open = async () => { if (!r.exists) { toast('Fișierul nu mai există în locul acela.', true); return; } openDocument(await api.open(r.path)); };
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
    c.innerHTML = `<img alt="semnătură"><button class="iconbtn" title="Șterge semnătura">${icon('trash')}</button>`;
    $('img', c).src = s.src;
    $('button', c).onclick = () => { if (confirm('Ștergi această semnătură salvată?')) { lib.splice(i, 1); saveLib(lib); refreshHome(); } };
    grid.append(c);
  });
  const add = document.createElement('button'); add.className = 'sigcard add';
  add.innerHTML = `${icon('plus')}Adaugă semnătură`;
  add.onclick = () => openModal(null);
  grid.append(add);
  body.innerHTML = `<p class="muted" style="margin:0 0 8px">Semnăturile sunt salvate doar pe acest calculator. Le folosești din butonul „Semnează” când ai un document deschis.</p>`;
  body.append(grid);
}

/* ================= tabs: several documents open at once ================= */
// Each tab keeps its own document state; the active tab's values live in `state` while it is shown.
const TAB_FIELDS = ['doc', 'bytes', 'name', 'path', 'thumb', 'items', 'sel', 'undo', 'redo', 'version', 'savedVersion', 'protect', 'isNew', 'encrypted', 'ocr', 'scale'];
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
  stopPlacing(); closePop();
  if (typeof Tools !== 'undefined') Tools.closeAll();
  OCR.reset(); Nav.reset();
  stashActive();
  teardownPages();
  state.previewBytes = null; state.mode = null; state.crop = null;
}
async function activateTab(t, fresh = false) {
  if (t === activeTab && !onHome()) return;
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
}
function renderTabs() {
  const bar = $('#tabs'); bar.innerHTML = '';
  bar.hidden = !tabs.length;
  if (!tabs.length) return;
  const home = document.createElement('button'); home.className = 'tab0' + (onHome() ? ' on' : ''); home.title = 'Documente și unelte';
  home.innerHTML = icon('home') + '<span>Acasă</span>'; home.onclick = goHome; bar.append(home);
  for (const t of tabs) {
    const el = document.createElement('div'); el.className = 'dtab' + (t === activeTab && !onHome() ? ' on' : '');
    el.title = t.path && !t.path.startsWith('mem:') ? t.path : t.name;
    const name = document.createElement('span'); name.className = 'dname'; name.textContent = t.name.replace(/\.pdf$/i, '');
    const dot = document.createElement('i'); dot.className = 'ddot'; dot.hidden = !tabDirty(t);
    const x = document.createElement('button'); x.className = 'dx'; x.title = 'Închide documentul'; x.innerHTML = icon('x');
    x.onclick = e => { e.stopPropagation(); closeTab(t); };
    el.append(name, dot, x);
    el.onclick = () => activateTab(t);
    el.onauxclick = e => { if (e.button === 1) closeTab(t); };
    bar.append(el);
  }
  bar.querySelector('.dtab.on')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}
async function closeTab(t) {
  if (!t) return;
  if (tabDirty(t) && !confirm(`„${t.name}” are modificări nesalvate. Închizi fără să salvezi?`)) return;
  const idx = tabs.indexOf(t), wasActive = t === activeTab, visible = wasActive && !onHome();
  if (wasActive) {
    if (visible) leaveDocument(); else stashActive();
    state.doc = null; activeTab = null;
  }
  t.doc?.destroy();
  tabs.splice(idx, 1);
  updateDirty();
  if (visible) {
    const next = tabs[Math.min(idx, tabs.length - 1)];
    if (next) return activateTab(next);
    showEditor(false); document.title = 'EverythingPDF'; refreshHome();
  }
  renderTabs();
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
  if (file.type !== 'application/pdf' && !/\.pdf$/i.test(file.name)) { toast('Alege un fișier PDF.', true); return; }
  const bytes = new Uint8Array(await file.arrayBuffer());
  openDocument({ name: file.name, path: memAdd(file.name, bytes), bytes });
}
async function openDocument(f) {
  if (!f) return;
  if (f.error) { toast('Fișierul nu mai există în locul acela.', true); refreshHome(); return; }
  const already = f.path && tabs.find(t => t.path === f.path);
  if (already) {                                        // already open → just switch to its tab
    await activateTab(already);
    if (state.pendingTool) { const tool = state.pendingTool; state.pendingTool = null; Tools.run(tool); }
    return;
  }
  const bytes = new Uint8Array(f.bytes);
  let doc;
  try { doc = await pdfjsLib.getDocument({ data: bytes.slice(), isEvalSupported: false }).promise.then(PdfText.fix); }
  catch (e) {
    toast(e?.name === 'PasswordException' ? 'PDF-ul e protejat cu parolă și nu poate fi deschis.' : 'Fișierul nu pare să fie un PDF valid.', true);
    return;
  }
  const encrypted = (await doc.getPermissions().catch(() => null)) !== null;   // instant (no second full parse of the file)
  const t = { doc, bytes, name: f.name, path: f.path || null, thumb: null, items: [], sel: null, undo: [], redo: [],
    version: f.isNew ? 1 : 0, savedVersion: 0, protect: null, isNew: !!f.isNew, encrypted, ocr: new Map(), scale: 1, anchor: null };
  tabs.splice(activeTab ? tabs.indexOf(activeTab) + 1 : tabs.length, 0, t);   // new tab opens next to the current one
  await activateTab(t, true);
  if (t !== activeTab) return;
  if (f.path) makeThumb(state.loadId);
  if (encrypted) toast('Documentul are restricții de securitate de la autor. Îl poți citi, dar nu și modifica.', true);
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
  const box = $('#pages'); box.innerHTML = '';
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
  cacheTextSizes(p);
  renderTextLayer(p);
  Nav.decorate(p);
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
viewer.addEventListener('click', e => { if (!state.pending && !e.target.closest('.item')) select(null); });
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
async function applyBytes(fn, { flatten = false, msg = 'Se aplică modificările…' } = {}) {
  if (!state.doc) return false;
  if (state.encrypted) { toast('Documentul are restricții de securitate și nu poate fi modificat.', true); return false; }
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
    if (flatten && before.items.length) toast('Elementele plasate au fost fixate în document.');
    return true;
  } catch (e) { console.error(e); toast(e.message || String(e), true); return false; }
  finally { idle(); }
}

// Drawing rectangles on a page: crop area or redaction boxes.
function onLayerPointerDown(e) {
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
  { id: 'ro-long', f: d => d.toLocaleDateString('ro-RO', { day: 'numeric', month: 'long', year: 'numeric' }) },
  { id: 'ro-short', f: d => d.toLocaleDateString('ro-RO', { day: 'numeric', month: 'short', year: 'numeric' }) },
  { id: 'us', f: d => `${pad2(d.getMonth() + 1)}/${pad2(d.getDate())}/${d.getFullYear()}` },
  { id: 'en-long', f: d => d.toLocaleDateString('en-US', { day: 'numeric', month: 'long', year: 'numeric' }) },
  { id: 'en-short', f: d => d.toLocaleDateString('en-US', { day: 'numeric', month: 'short', year: 'numeric' }) },
  { id: 'dmy-short', f: d => `${pad2(d.getDate())}.${pad2(d.getMonth() + 1)}.${String(d.getFullYear()).slice(2)}` },
];
const formatDate = (t, id) => (DATE_FORMATS.find(x => x.id === id) || DATE_FORMATS[0]).f(new Date(t));
const dateFormat = () => store.get('dateFormat', 'dmy.');
const TEXT_COLORS = ['#111111', '#1a3a8f', '#c62828'];
// remembered as a share of the page width, so it looks the same on small and large pages
function rememberText(it) {
  const pg = state.pages[it.page]; if (!pg) return;
  store.set('textStyle', { ratio: it.fontSize / pg.w, color: it.color });
}
// Size for new text: match the document's own text around the click; else what you used last; else ~14 pt on A4.
function suggestFontSize(pageIdx, y) {
  const pg = state.pages[pageIdx];
  const near = (pg.textSizes || []).filter(t => Math.abs(t.y - y) < 120).map(t => t.size).sort((a, b) => a - b);
  if (near.length >= 2) return clamp(Math.round(near[near.length >> 1] * 2) / 2, 7, 40);
  const ratio = store.get('textStyle', {}).ratio || 0.024;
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
function textBar(el, it) {
  const bar = document.createElement('div'); bar.className = 'tbar';
  bar.addEventListener('pointerdown', e => e.stopPropagation());
  bar.addEventListener('click', e => e.stopPropagation());
  const btn = (label, title, fn, cls = '') => { const b = document.createElement('button'); b.className = cls; b.textContent = label; b.title = title; b.onclick = fn; return b; };
  const size = document.createElement('span'); size.className = 'tsize';
  const showSize = () => { size.textContent = Math.round(it.fontSize) + ' pt'; };
  const setSize = fs => { const before = snap(); it.fontSize = clamp(Math.round(fs * 2) / 2, 5, 96); place(el, it); rememberText(it); showSize(); commit(before); };
  bar.append(btn('A−', 'Text mai mic', () => setSize(it.fontSize / 1.15), 'tsm'), size, btn('A+', 'Text mai mare', () => setSize(it.fontSize * 1.15), 'tlg'));
  showSize();
  const sep = () => { const s = document.createElement('i'); s.className = 'tsep'; return s; };
  bar.append(sep());
  for (const c of TEXT_COLORS) {
    const b = btn('', 'Culoare', () => { const before = snap(); it.color = c; place(el, it); rememberText(it); bar.querySelectorAll('.tcol').forEach(x => x.classList.toggle('on', x === b)); commit(before); }, 'tcol' + (it.color === c ? ' on' : ''));
    b.style.background = c; bar.append(b);
  }
  if (it.date) {
    bar.append(sep());
    const sel = document.createElement('select'); sel.title = 'Formatul datei';
    for (const f of DATE_FORMATS) { const o = document.createElement('option'); o.value = f.id; o.textContent = f.f(new Date(it.date)); sel.append(o); }
    sel.value = it.fmt;
    sel.onchange = () => { const before = snap(); it.fmt = sel.value; it.text = formatDate(it.date, it.fmt); el.firstChild.textContent = it.text; place(el, it); store.set('dateFormat', it.fmt); commit(before); };
    bar.append(sel);
  }
  return bar;
}

function renderItems() {
  $$('.item').forEach(n => n.remove());
  for (const it of state.items) {
    const pg = state.pages[it.page]; if (!pg) continue;
    const el = document.createElement('div'); el.className = 'item' + (it.type === 'redact' ? ' redact' : '') + (state.sel === it.id ? ' sel' : ''); el.dataset.id = it.id;
    if (it.type === 'image') { const img = new Image(); img.src = it.src; img.draggable = false; el.append(img); }
    else if (it.type === 'redact') { el.title = 'Zonă redactată'; }
    else {
      const t = document.createElement('span'); t.className = 'txt'; t.textContent = it.text;
      t.addEventListener('dblclick', () => editText(el, it));
      el.append(t);
    }
    const rs = document.createElement('div'); rs.className = 'rs'; rs.title = 'Trage ca să redimensionezi';
    const del = document.createElement('button'); del.className = 'del'; del.title = 'Șterge'; del.innerHTML = icon('x');
    del.addEventListener('click', e => { e.stopPropagation(); removeItem(it.id); });
    el.append(rs, del);
    if (it.type === 'text') el.append(textBar(el, it));
    pg.layer.append(el);
    place(el, it);
    interact(el, it);
  }
}
function positionItems() {
  for (const it of state.items) { const el = $(`.item[data-id="${it.id}"]`); if (el) place(el, it); }
}
function place(el, it) {
  const s = state.scale;
  el.style.left = it.x * s + 'px'; el.style.top = it.y * s + 'px';
  if (it.type === 'image' || it.type === 'redact') { el.style.width = it.w * s + 'px'; el.style.height = it.h * s + 'px'; }
  else {
    const t = el.firstChild;
    t.style.fontSize = it.fontSize * s + 'px'; t.style.color = it.color;
    it.w = el.offsetWidth / s; it.h = el.offsetHeight / s;
  }
}
function interact(el, it) {
  el.addEventListener('pointerdown', e => {
    if (e.button !== 0 || e.target.closest('.del') || e.target.closest('.tbar') || el.querySelector('[contenteditable="true"]')) return;
    e.preventDefault(); e.stopPropagation();
    select(it.id); viewer.focus({ preventScroll: true });
    const resize = e.target.classList.contains('rs');
    const sx = e.clientX, sy = e.clientY, before = snap();
    const o = { x: it.x, y: it.y, w: it.w, h: it.h, fs: it.fontSize };
    const pg = state.pages[it.page];
    let moved = false, raf = 0, last = null;
    el.setPointerCapture(e.pointerId); el.classList.add('drag');
    const apply = () => {
      raf = 0; const ev = last;
      const dx = (ev.clientX - sx) / state.scale, dy = (ev.clientY - sy) / state.scale;
      if (resize) {
        if (it.type === 'image') { it.w = clamp(o.w + dx, 16, pg.w - o.x); it.h = it.w * o.h / o.w; }
        else if (it.type === 'redact') { it.w = clamp(o.w + dx, 4, pg.w - o.x); it.h = clamp(o.h + dy, 4, pg.h - o.y); }
        else it.fontSize = clamp(o.fs * (o.w + dx) / o.w, 5, 96);
      } else {
        it.x = clamp(o.x + dx, 0, Math.max(0, pg.w - it.w));
        it.y = clamp(o.y + dy, 0, Math.max(0, pg.h - it.h));
      }
      place(el, it);
    };
    const move = ev => { if (Math.abs(ev.clientX - sx) + Math.abs(ev.clientY - sy) > 2) moved = true; last = ev; if (!raf) raf = requestAnimationFrame(apply); };
    const up = () => {
      el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up);
      el.classList.remove('drag');
      if (raf) { cancelAnimationFrame(raf); apply(); }
      if (moved && resize && it.type === 'text') { rememberText(it); const l = el.querySelector('.tsize'); if (l) l.textContent = Math.round(it.fontSize) + ' pt'; }
      if (moved) commit(before);
    };
    el.addEventListener('pointermove', move); el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
  });
  el.addEventListener('click', e => e.stopPropagation());
}
function editText(el, it) {
  const t = el.firstChild, before = snap(), old = it.text;
  t.contentEditable = 'true'; t.focus();
  const r = document.createRange(); r.selectNodeContents(t);
  const s = getSelection(); s.removeAllRanges(); s.addRange(r);
  const done = () => {
    t.contentEditable = 'false';
    it.text = t.innerText.replace(/\n+$/, '');
    if (!it.text.trim()) { state.items = state.items.filter(i => i.id !== it.id); state.sel = null; renderItems(); commit(before); }
    else {
      if (it.text !== old && it.date) { delete it.date; delete it.fmt; renderItems(); }   // edited by hand → plain text
      else place(el, it);
      if (it.text !== old) commit(before);
    }
  };
  t.addEventListener('blur', done, { once: true });
  t.addEventListener('keydown', e => {
    if (e.key === 'Escape' || (e.key === 'Enter' && !e.shiftKey)) { e.preventDefault(); t.blur(); }
    e.stopPropagation();
  });
}
function select(id) {
  state.sel = id;
  $$('.item').forEach(n => n.classList.toggle('sel', n.dataset.id == id));
}
function removeItem(id) {
  const before = snap();
  state.items = state.items.filter(i => i.id != id);
  if (state.sel == id) state.sel = null;
  renderItems(); commit(before);
}

/* ================= placing ================= */
const ghost = $('#ghost');
function startPlacing(p) {
  if (!state.doc) return;
  if (state.encrypted) { toast('Documentul are restricții de securitate și nu poate fi modificat.', true); return; }
  closePop();
  if (state.mode) Tools.closePanel();
  state.pending = p;
  $('#hint').innerHTML = 'Click pe pagină ca să plasezi · <b>Esc</b> pentru anulare';
  ghost.innerHTML = '';
  if (p.type === 'image') {
    const w = 150 * state.scale; ghost.style.width = w + 'px'; ghost.style.height = w / p.ratio + 'px';
    const img = new Image(); img.src = p.src; ghost.append(img);
  } else {
    ghost.style.width = ghost.style.height = 'auto';
    const t = document.createElement('span'); t.className = 'txt'; t.textContent = p.text; t.style.fontSize = suggestFontSize(currentPageIndex(), 0) * state.scale + 'px'; ghost.append(t);
  }
  viewer.classList.add('placing'); $('#hint').classList.add('show');
}
function stopPlacing() {
  state.pending = null; ghost.style.display = 'none';
  viewer.classList.remove('placing'); $('#hint').classList.remove('show');
}
document.addEventListener('pointermove', e => {
  if (!state.pending) return;
  const over = e.target.closest?.('.layer');
  ghost.style.display = over ? 'block' : 'none';
  const w = ghost.offsetWidth, h = ghost.offsetHeight;
  const tx = state.pending.type === 'image' ? e.clientX - w / 2 : e.clientX;
  const ty = state.pending.type === 'image' ? e.clientY - h / 2 : e.clientY - h / 2;
  ghost.style.transform = `translate(${tx}px,${ty}px)`;
}, { passive: true });
function onLayerClick(e) {
  const pageIdx = +e.currentTarget.dataset.page;
  if (!state.pending) { select(null); return; }
  e.stopPropagation();          // keep the new item selected (the viewer deselects on plain clicks)
  const r = e.currentTarget.getBoundingClientRect();
  const px = (e.clientX - r.left) / state.scale, py = (e.clientY - r.top) / state.scale;
  const pg = state.pages[pageIdx], p = state.pending, before = snap();
  let it;
  if (p.type === 'image') {
    const w = Math.min(150, pg.w * 0.45), h = w / p.ratio;
    it = { id: ++uid, page: pageIdx, type: 'image', src: p.src, w, h, x: px - w / 2, y: py - h / 2 };
  } else {
    const fs = suggestFontSize(pageIdx, py), style = store.get('textStyle', {});
    it = { id: ++uid, page: pageIdx, type: 'text', text: p.text, fontSize: fs, color: style.color || '#111111', w: 0, h: 0, x: px, y: py - fs * 0.62 };
    if (p.date) { it.date = p.date; it.fmt = p.fmt; }
  }
  state.items.push(it); state.sel = it.id;
  stopPlacing(); renderItems();
  it.x = clamp(it.x, 0, Math.max(0, pg.w - it.w)); it.y = clamp(it.y, 0, Math.max(0, pg.h - it.h));
  positionItems(); commit(before);
  if (p.edit) editText($(`.item[data-id="${it.id}"]`), it);
}

/* ================= signature library + popover ================= */
const loadLib = () => store.get('semnaturi', []);
const saveLib = l => store.set('semnaturi', l);
function closePop() { $('#sigPop').classList.remove('show'); }
function openPop() {
  const pop = $('#sigPop'), lib = loadLib();
  pop.innerHTML = lib.length ? '' : '<div class="none">Nu ai încă nicio semnătură salvată.</div>';
  lib.forEach(s => {
    const b = document.createElement('button'); b.className = 'sig'; b.title = 'Plasează pe document';
    const img = new Image(); img.src = s.src; img.alt = 'semnătură'; b.append(img);
    b.onclick = () => startPlacing({ type: 'image', src: s.src, ratio: s.ratio });
    pop.append(b);
  });
  const add = document.createElement('button'); add.className = 'btn addsig'; add.innerHTML = icon('plus') + 'Adaugă semnătură';
  add.onclick = () => { closePop(); openModal(sig => startPlacing({ type: 'image', ...sig })); };
  pop.append(add);
  const r = $('#signBtn').getBoundingClientRect();
  pop.style.left = r.left + 'px'; pop.style.top = r.bottom + 6 + 'px';
  pop.classList.add('show');
}
document.addEventListener('pointerdown', e => {
  if (!e.target.closest('#sigPop') && !e.target.closest('#signBtn')) closePop();
});

/* ================= signature dialog ================= */
let tab = 'type', color = COLORS[0], font = store.get('font', FONTS[0].f), strokes = [], uploadSrc = null, onSig = null;
const pad = $('#pad'), pctx = pad.getContext('2d');
function openModal(cb) {
  onSig = cb; strokes = []; uploadSrc = null;
  $('#upPreview').textContent = 'Alege o poză clară cu semnătura pe hârtie albă'; $('#imgIn').value = '';
  $('#typeIn').value = store.get('name', '');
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
  const box = $('#colors'); box.innerHTML = '<span class="muted">Culoare</span>';
  COLORS.forEach(c => {
    const b = document.createElement('button'); b.className = 'color' + (c === color ? ' on' : '');
    b.style.background = c; b.title = c;
    b.onclick = () => { color = c; strokes.forEach(s => s.color = c); drawColors(); drawFonts(); redrawPad(); };
    box.append(b);
  });
}
function drawFonts() {
  const box = $('#fonts'); box.innerHTML = '';
  const raw = $('#typeIn').value.trim() || 'Semnătura ta';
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
  if (!sig) { toast(tab === 'type' ? 'Scrie-ți numele mai întâi.' : tab === 'draw' ? 'Desenează semnătura mai întâi.' : 'Alege o imagine mai întâi.', true); return; }
  if (tab === 'type') store.set('name', $('#typeIn').value.trim());
  const lib = loadLib(); lib.unshift(sig); saveLib(lib.slice(0, 12));
  const cb = onSig; closeModal();
  if (cb) cb(sig); else { refreshHome(); toast('Semnătura a fost salvată.'); }
}

/* ================= export ================= */
function textToPng(it) {
  const k = 4, fs = it.fontSize * k, lh = fs * 1.25, f = `${fs}px Inter, Arial, sans-serif`;
  const lines = it.text.split('\n');
  const cv = document.createElement('canvas'), ctx = cv.getContext('2d');
  ctx.font = f;
  cv.width = Math.max(1, Math.ceil(Math.max(...lines.map(l => ctx.measureText(l).width))));
  cv.height = Math.ceil(lh * lines.length);
  ctx.font = f; ctx.fillStyle = it.color; ctx.textBaseline = 'middle';
  lines.forEach((l, i) => ctx.fillText(l, 0, lh * i + lh / 2));
  return { src: cv.toDataURL('image/png'), w: cv.width / k, h: cv.height / k };
}
// Bake overlay items into PDF bytes: signatures/texts as images, then real redaction.
async function renderItemsInto(bytes, items) {
  await document.fonts.ready;
  const marks = items.filter(i => i.type !== 'redact'), reds = items.filter(i => i.type === 'redact');
  let b = bytes;
  if (marks.length) {
    const { degrees } = PDFLib;
    const pdf = await PDFOps.load(b), pages = pdf.getPages(), cache = new Map();
    for (const it of marks) {
      const p = pages[it.page]; if (!p) continue;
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
    b = await PDFOps.redact(b, map, 200, f => busy('Se aplică redactarea…', f));
  }
  return b;
}
// The final PDF: working document + placed items (+ password if set).
async function buildOutput({ protect = true } = {}) {
  let b = state.bytes;
  if (state.items.length) b = await renderItemsInto(b, state.items);
  if (state.ocr.size) {
    const exclude = new Map();
    for (const r of state.items.filter(i => i.type === 'redact')) { if (!exclude.has(r.page)) exclude.set(r.page, []); exclude.get(r.page).push(r); }
    b = await PDFOps.addTextLayer(b, state.ocr, exclude);
  }
  if (protect && state.protect) { busy('Se criptează documentul…'); b = await PDFOps.protect(b, state.protect); }
  return b;
}
function outputName(suffix) {
  const base = state.name.replace(/\.(pdf|docx?|odt|rtf)$/i, '').replace(/-(semnat|editat|protejat|redactat)$/i, '');
  if (suffix) return `${base}-${suffix}.pdf`;
  if (state.isNew) return base + '.pdf';
  const s = state.protect ? 'protejat' : state.items.some(i => i.type === 'redact') ? 'redactat'
    : state.items.some(i => i.type === 'image') ? 'semnat' : 'editat';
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
async function savePdf() {
  if (!state.doc || state.saving) return;
  if (state.encrypted) { toast('Documentul are restricții de securitate și nu poate fi modificat.', true); return; }
  if (!isDirty() && !state.items.length) { toast('Nu ai făcut nicio modificare de salvat.'); return; }
  if (state.previewBytes) await Tools.applyPending();     // a watermark/numbers preview counts as wanted
  const btn = $('#saveBtn'); state.saving = true; btn.disabled = true;
  try {
    busy('Se pregătește documentul…');
    const out = await buildOutput();
    const version = state.version;
    idle();
    const r = await saveBytes(outputName(), out, 'pdf');
    if (!r) return;
    toast((desk ? 'Salvat: ' : 'Descărcat: ') + r.name);
    state.savedVersion = version; updateDirty();
  } catch (e) {
    console.error(e); toast('Nu am putut salva PDF-ul: ' + e.message, true);
  } finally { idle(); state.saving = false; btn.disabled = false; }
}

/* ================= wiring ================= */
$$('.navitem').forEach(n => n.onclick = () => setView(n.dataset.view));
$('#openBtn').onclick = openDialog;
$('#fileIn').onchange = e => { openBrowserFile(e.target.files[0]); e.target.value = ''; };
$('#fileIn').addEventListener('cancel', () => { state.pendingTool = null; });
$('#homeBack').onclick = () => setView('tools');
$('#saveBtn').onclick = savePdf;
$('#signBtn').onclick = () => $('#sigPop').classList.contains('show') ? closePop() : openPop();
$('#textBtn').onclick = () => startPlacing({ type: 'text', text: 'Text', edit: true });
const placeDate = fmt => { const now = Date.now(); startPlacing({ type: 'text', text: formatDate(now, fmt), date: now, fmt }); };
$('#dateBtn').onclick = () => placeDate(dateFormat());
$('#dateFmtBtn').dataset.menu = '1';
$('#dateFmtBtn').onclick = e => {
  const cur = dateFormat(), now = Date.now();
  Tools.showMenu(e.currentTarget, [{ head: 'Formatul datei (îl țin minte)' }, ...DATE_FORMATS.map(f => ({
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
    case 'home': return inEditor && goHome();
    case 'closeTab': return inEditor ? closeTab(activeTab) : null;
    case 'nextTab': return cycleTab(1);
    case 'prevTab': return cycleTab(-1);
    case 'save': return inEditor && savePdf();
    case 'signature': return inEditor ? openModal(sig => startPlacing({ type: 'image', ...sig })) : openModal(null);
    case 'zoomIn': return inEditor && setScale(state.scale * 1.2);
    case 'zoomOut': return inEditor && setScale(state.scale / 1.2);
    case 'zoomFit': return inEditor && setScale(fitScale(false));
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
    if (state.pending) return stopPlacing();
    if (state.sel) return select(null);
    if (!editing && Tools.escape()) return;
  }
  if (e.ctrlKey && e.key === 'Tab') { e.preventDefault(); return runCommand(e.shiftKey ? 'prevTab' : 'nextTab'); }
  if ((!desk || !isMac) && mod) {                       // on macOS the menu bar handles these
    const k = e.key.toLowerCase();
    const map = e.shiftKey ? { h: 'home', n: 'signature' }
      : { o: 'open', s: 'save', w: desk ? 'closeTab' : null, '=': 'zoomIn', '+': 'zoomIn', '-': 'zoomOut', '0': 'zoomFit' };
    if (k === 'z' && !editing) { e.preventDefault(); return runCommand(e.shiftKey ? 'redo' : 'undo'); }
    if (k === 'y' && !isMac && !editing) { e.preventDefault(); return runCommand('redo'); }
    if (map[k]) { e.preventDefault(); return runCommand(map[k]); }
  }
  if (editing || $('#modal').classList.contains('show') || !state.doc || onHome()) return;
  const it = state.items.find(i => i.id === state.sel);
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
window.addEventListener('dragenter', e => { e.preventDefault(); if (++dragDepth === 1) document.body.classList.add('dragging'); });
window.addEventListener('dragover', e => e.preventDefault());
window.addEventListener('dragleave', e => { e.preventDefault(); if (--dragDepth <= 0) { dragDepth = 0; document.body.classList.remove('dragging'); } });
window.addEventListener('drop', async e => {
  e.preventDefault(); dragDepth = 0; document.body.classList.remove('dragging');
  const onHome = !$('#home').hidden;
  if (onHome && state.view === 'merge') return Tools.mergeAddBrowserFiles([...e.dataTransfer.files]);
  if (onHome && state.view === 'word2pdf') return Tools.wordFromBrowserFile(e.dataTransfer.files[0]);
  const file = [...e.dataTransfer.files].find(f => f.type === 'application/pdf' || /\.pdf$/i.test(f.name));
  if (!file) { if (e.dataTransfer.files.length) toast('Poți deschide doar fișiere PDF.', true); return; }
  if (desk?.pathForFile) { const p = desk.pathForFile(file); if (p) return openDocument(await desk.openPath(p)); }
  openBrowserFile(file);
});
if (!desk) window.addEventListener('beforeunload', e => { if (anyDirty()) { e.preventDefault(); e.returnValue = ''; } });

function init() {               // called by tools.js once everything is loaded
  if (desk) {
    desk.onOpenFile(f => openDocument(f));
    desk.onMenu(runCommand);
    desk.recents.onChange(() => { if ($('#editor').hidden && ['recent', 'starred'].includes(state.view)) refreshHome(); });
    desk.ready();
  }
  drawColors();
  setView('recent');
}
