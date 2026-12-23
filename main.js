const { app, BrowserWindow, Menu, dialog, ipcMain, shell, nativeTheme, net, systemPreferences } = require('electron');
const fs = require('fs/promises');
const fss = require('fs');
const path = require('path');
const v8 = require('v8');

const APP_NAME = 'EverythingPDF';
const isMac = process.platform === 'darwin';
// `npm start` uses its own data folder, so it can run next to the installed app without touching its recents/signatures
if (!app.isPackaged) app.setPath('userData', path.join(app.getPath('appData'), 'EverythingPDF-dev'));
const MAX_RECENTS = 50;
let win = null;
// Several windows can be open; `win` is the one the user last used (menus, files from Finder, updates go there).
// Each window keeps its own state on itself: w.ready (page loaded), w.dirty (unsaved changes), w.allow (may close).
const allWins = () => BrowserWindow.getAllWindows().filter(w => !w.isDestroyed() && w.epdf);
const winOf = e => BrowserWindow.fromWebContents(e.sender) || win;
let lastDir = app.getPath('documents');
const pendingFiles = [];

/* ---------------- recent files (stored as JSON in the user data folder) ---------------- */
const recentsFile = () => path.join(app.getPath('userData'), 'recents.json');
let recents = [];
function loadRecents() {
  try { recents = JSON.parse(fss.readFileSync(recentsFile(), 'utf8')); if (!Array.isArray(recents)) recents = []; }
  catch { recents = []; }
}
let saveTimer = null;
function saveRecents() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    fs.mkdir(path.dirname(recentsFile()), { recursive: true })
      .then(() => fs.writeFile(recentsFile() + '.tmp', JSON.stringify(recents)))
      .then(() => fs.rename(recentsFile() + '.tmp', recentsFile()))
      .catch(e => console.error('recents save failed', e));
  }, 150);
}
function touchRecent(filePath, size) {
  const old = recents.find(r => r.path === filePath);
  const entry = { path: filePath, name: path.basename(filePath), size, openedAt: Date.now(), starred: old?.starred || false, thumb: old?.thumb || null };
  recents = [entry, ...recents.filter(r => r.path !== filePath)].slice(0, MAX_RECENTS);
  saveRecents();
  app.addRecentDocument(filePath);
  notifyRecents();
}
function notifyRecents() { for (const w of allWins()) if (w.ready) w.webContents.send('recents-changed'); }
const isKnown = p => recents.some(r => r.path === p);

const openedPaths = new Set();     // files the user opened in this session: the only ones "Save" may overwrite
async function readPdf(filePath) {
  const bytes = await fs.readFile(filePath);
  openedPaths.add(filePath);
  lastDir = path.dirname(filePath);
  touchRecent(filePath, bytes.length);
  return { name: path.basename(filePath), path: filePath, bytes: new Uint8Array(bytes) };
}

/* ---------------- files from the OS (double-click, "Open with", dock) ---------------- */
const pdfArgs = argv => argv.slice(1).filter(a => /\.pdf$/i.test(a) && !a.startsWith('-'));

// Bring the window to the front, creating it if the user had closed it (macOS keeps the app running).
function showWindow() {
  if (!win) createWindow();
  else { if (!win.isVisible()) win.show(); if (win.isMinimized()) win.restore(); }
  if (isMac) app.focus({ steal: true });
  win.focus();
}
async function sendFile(filePath) {
  if (app.isReady()) showWindow();
  if (!win || !win.ready) { if (!pendingFiles.includes(filePath)) pendingFiles.push(filePath); return; }
  try {
    win.webContents.send('open-file', await readPdf(filePath));
  } catch (e) {
    dialog.showErrorBox('Couldn’t open the file', String(e.message || e));
  }
}

app.on('open-file', (e, filePath) => { e.preventDefault(); sendFile(filePath); }); // macOS

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', (_e, argv) => {          // Windows: a PDF opened while the app runs
    pdfArgs(argv).forEach(sendFile);
    if (win) { if (win.isMinimized()) win.restore(); win.focus(); }
  });
  if (!isMac) pdfArgs(process.argv).forEach(f => pendingFiles.push(f));
}

/* ---------------- window ---------------- */
// The app draws its own top bar on both systems: on macOS it sits under the traffic lights,
// on Windows the native min/max/close buttons are overlaid on it in the app's own colors.
const HEADER_H = 56;
const overlay = () => nativeTheme.shouldUseDarkColors
  ? { color: '#1d1d1f', symbolColor: '#ededee', height: HEADER_H - 1 }
  : { color: '#ffffff', symbolColor: '#18191b', height: HEADER_H - 1 };
nativeTheme.on('updated', () => { if (!isMac) for (const w of allWins()) try { w.setTitleBarOverlay(overlay()); } catch {} });
// Light / dark / follow the system — chosen in Settings, remembered in theme.json, applied before the window opens.
const themeFile = () => path.join(app.getPath('userData'), 'theme.json');
try { const t = JSON.parse(fss.readFileSync(themeFile(), 'utf8')).theme; if (['light', 'dark', 'system'].includes(t)) nativeTheme.themeSource = t; } catch {}
ipcMain.handle('theme-get', () => nativeTheme.themeSource);
ipcMain.handle('theme-set', (_e, t) => {
  if (!['light', 'dark', 'system'].includes(t)) return;
  nativeTheme.themeSource = t;
  for (const w of allWins()) try { w.setBackgroundColor(nativeTheme.shouldUseDarkColors ? '#161617' : '#f4f4f5'); } catch {}
  fs.mkdir(path.dirname(themeFile()), { recursive: true }).then(() => fs.writeFile(themeFile(), JSON.stringify({ theme: t }))).catch(() => {});
});
/* ---------------- unsaved work, kept so it survives a crash (app/js/recovery.js) ---------------- */
// <id>.rec holds the placed items and details, <id>.<time>.pdf the document itself (written again only when it changed).
// Each file is written completely before it replaces the previous one, so a crash while writing never costs the older copy.
const recDir = () => path.join(app.getPath('userData'), 'recovery');
const recs = new Map();            // id → { win, pdf, gone, chain }: copies of documents open now
let recFound = [], keepRecs = false;      // ids left by a crash and not offered yet; keepRecs: the computer is shutting down
const okId = id => typeof id === 'string' && /^[\w-]{8,64}$/.test(id);
const recPath = f => path.join(recDir(), f);
function scanRecs() {
  let files = []; try { files = fss.readdirSync(recDir()); } catch { return; }
  recFound = files.filter(f => f.endsWith('.rec')).map(f => f.slice(0, -4)).filter(okId);
  for (const f of files) if (f.endsWith('.tmp') || (f.endsWith('.pdf') && !recFound.includes(f.split('.')[0]))) fss.rm(recPath(f), { force: true }, () => {});
}
function dropRec(id) {
  const r = recs.get(id); if (r) r.gone = true; recs.delete(id);
  let files = []; try { files = fss.readdirSync(recDir()).filter(f => f.split('.')[0] === id); } catch {}
  for (const f of files) try { fss.rmSync(recPath(f), { force: true }); } catch {}
}
function dropRecsOf(winId) { if (!keepRecs) for (const [id, r] of [...recs]) if (r.win === winId) dropRec(id); }
const readRec = async id => { const d = v8.deserialize(await fs.readFile(recPath(id + '.rec'))); if (!/^[\w-]+\.\d+\.pdf$/.test(d.pdf)) throw new Error('bad copy'); return d; };
ipcMain.handle('recovery-save', (e, id, doc, bytes) => {
  const w = winOf(e); if (!okId(id) || !w) return false;
  let r = recs.get(id); if (!r) recs.set(id, r = { pdf: null, gone: false, chain: Promise.resolve() });
  r.win = w.id;
  const job = r.chain.then(async () => {
    if (r.gone || (!bytes && !r.pdf)) return false;
    const old = r.pdf, stamp = Date.now(), pdf = bytes ? `${id}.${stamp}.pdf` : old, tmp = recPath(`${id}.${stamp}.tmp`);
    try {
      await fs.mkdir(recDir(), { recursive: true });
      if (bytes) await fs.writeFile(recPath(pdf), bytes, { flush: true });
      await fs.writeFile(tmp, v8.serialize({ ...doc, pdf, savedAt: stamp }), { flush: true });
      if (!r.gone) { fss.renameSync(tmp, recPath(id + '.rec')); r.pdf = pdf; if (bytes && old) fs.rm(recPath(old), { force: true }).catch(() => {}); return true; }
    } catch (err) { console.error('recovery copy failed', err); }
    for (const f of [tmp, ...(bytes ? [recPath(pdf)] : [])]) fs.rm(f, { force: true }).catch(() => {});
    return false;
  });
  r.chain = job; return job;
});
ipcMain.on('recovery-drop', (_e, id) => { if (okId(id)) dropRec(id); });
ipcMain.handle('recovery-found', async e => {
  if (winOf(e)?.isSpare) return [];
  const out = [];
  for (const id of recFound.splice(0)) try { const d = await readRec(id); out.push({ id, name: d.name, savedAt: d.savedAt }); } catch (err) { console.error('unreadable recovery copy', id, err); }
  return out.sort((a, b) => a.savedAt - b.savedAt);
});
ipcMain.handle('recovery-open', async (e, id) => {
  if (!okId(id)) return null;
  const d = await readRec(id), bytes = await fs.readFile(recPath(d.pdf));
  // the original was moved, or changed after the crash: "Save" must not replace it
  if (d.path) { const st = await fs.stat(d.path).catch(() => null); if (!st || st.mtimeMs > d.savedAt) d.path = null; else openedPaths.add(d.path); }
  recs.set(id, { win: winOf(e)?.id, pdf: d.pdf, gone: false, chain: Promise.resolve() });
  return { ...d, bytes: new Uint8Array(bytes) };
});

let quitting = false;
app.on('before-quit', () => { quitting = true; });

// hidden: prepare a window in the background (after the user closes the last one on macOS),
// so the next PDF opened from Finder or a Dock click shows up instantly.
// open: a document to show in the new window (moved from another window); bounds: where to put it
/* Window motion: a new window fades in while gliding into place; a window that empties fades out drifting toward the
   window its documents went to. Position and opacity only while gliding (no resizing each frame, which would make the page
   re-layout); a window changing size moves there in one quick ease. Skipped when the system asks for reduced motion. */
const reducedMotion = () => { try { return !!systemPreferences.getAnimationSettings?.().prefersReducedMotion; } catch { return false; } };
const easeOut = t => 1 - Math.pow(1 - t, 3), easeIn = t => t * t * t;
function glide(w, from, to, { ms = 220, fade = 'in', ease = easeOut, size = false } = {}) {
  return new Promise(res => {
    if (w.isDestroyed()) return res();
    if (reducedMotion()) { w.setBounds(to); w.setOpacity(fade === 'out' ? 0 : 1); return res(); }
    const t0 = Date.now();
    const step = () => {
      if (w.isDestroyed()) return res();
      const k = Math.min(1, (Date.now() - t0) / ms), e = ease(k), L = (a, b) => Math.round(a + (b - a) * e);
      const b = { x: L(from.x, to.x), y: L(from.y, to.y), width: size ? L(from.width, to.width) : to.width, height: size ? L(from.height, to.height) : to.height };
      w.setBounds(b);
      if (fade === 'in') w.setOpacity(Math.min(1, e * 1.4)); else if (fade === 'out') w.setOpacity(1 - e);
      if (k < 1) setTimeout(step, 10); else res();
    };
    step();
  });
}
// where a new window comes from: the point it was dropped (it settles from a little above), or the window it split from
function startRect(to, anim) {
  if (anim?.from) { const f = anim.from; return { x: Math.round(f.x + f.width / 2 - to.width / 2), y: Math.round(f.y + f.height / 2 - to.height / 2), width: to.width, height: to.height }; }
  return { x: to.x, y: to.y - 18, width: to.width, height: to.height };
}
// The window stays invisible until its first page is drawn, so the fade and glide run on a finished picture
// (moving and drawing at the same time is what made the first split stutter).
function waitShown(w, ms) {
  return new Promise(res => {
    const done = () => { clearTimeout(t); ipcMain.removeListener('doc-shown', on); res(); };
    const on = e => { if (BrowserWindow.fromWebContents(e.sender) === w) done(); };
    const t = setTimeout(done, ms);
    ipcMain.on('doc-shown', on);
  });
}
async function showAnimated(w, bounds, anim, wait = 900) {
  const quiet = reducedMotion();
  w.setOpacity(0); w.setBounds(quiet ? bounds : startRect(bounds, anim)); w.showInactive();
  await waitShown(w, wait);
  if (w.isDestroyed()) return;
  w.focus();
  if (quiet) { w.setOpacity(1); return; }
  glide(w, startRect(bounds, anim), bounds, { ms: anim?.from ? 260 : 180 });
}
// A spare window, loaded and hidden, so a document moved to a new window appears at once (made while 2+ documents are open).
let spares = [];
function prepareSpare(count = 1) {
  spares = spares.filter(w => !w.isDestroyed());
  while (!quitting && spares.length < Math.min(count, 6)) spares.push(createWindow({ hidden: true, isSpare: true }));
}
function createWindow({ hidden = false, open = null, bounds = null, isSpare = false, anim = null } = {}) {
  const w = new BrowserWindow({
    width: 1320, height: 880, minWidth: 420, minHeight: 360, ...(bounds || {}),
    title: APP_NAME,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#161617' : '#f4f4f5',
    show: false,
    titleBarStyle: 'hidden',
    ...(isMac ? { trafficLightPosition: { x: 18, y: 21 } } : { titleBarOverlay: overlay() }),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false,
      backgroundThrottling: !isSpare,           // a hidden spare still has to finish loading
    },
  });
  Object.assign(w, { epdf: true, ready: false, dirty: false, allow: false, pendingOpen: open, isSpare });
  if (!isSpare && (!win || !hidden)) win = w;
  w.on('focus', () => { win = w; });
  w.once('ready-to-show', () => { if (hidden) return; if (anim && bounds) showAnimated(w, bounds, anim, 2500); else w.show(); });
  const fsv = v => () => w.isDestroyed() || w.webContents.send('fullscreen', v);   // traffic lights disappear in full screen
  w.on('enter-full-screen', fsv(true)); w.on('leave-full-screen', fsv(false));
  w.loadFile(path.join(__dirname, 'app', 'index.html'));
  w.webContents.on('will-navigate', e => e.preventDefault());
  w.webContents.setWindowOpenHandler(({ url }) => {
    if (/^(https?:|mailto:)/i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  w.on('close', e => {
    if (!w.dirty || w.allow) return;
    e.preventDefault();
    if (w.ready) { w.webContents.send('close-request'); return; }   // the app asks in its own dialog
    const choice = dialog.showMessageBoxSync(w, {
      type: 'warning', buttons: ['Close without saving', 'Cancel'], defaultId: 1, cancelId: 1,
      message: 'You have unsaved changes', detail: 'If you close now, your edits will be lost.',
    });
    if (choice === 0) { w.allow = true; w.dirty = false; quitting ? app.quit() : w.close(); } else quitting = false;
  });
  // the page itself crashed: load it again, and offer what was open and unsaved in it
  const wid = w.id;
  w.webContents.on('render-process-gone', (_e, d) => {
    if (d.reason === 'clean-exit' || w.isDestroyed()) return;
    w.ready = false; w.dirty = false;
    for (const [id, r] of recs) if (r.win === wid) { r.win = null; recFound.push(id); }
    if (w.isSpare) return w.destroy();
    if (Date.now() - (w.goneAt || 0) < 10000) return dialog.showErrorBox('EverythingPDF stopped working', 'Close the app and open it again. Your unsaved changes were kept.');
    w.goneAt = Date.now(); setTimeout(() => w.isDestroyed() || w.webContents.reload(), 100);
  });
  w.on('session-end', () => { keepRecs = true; });          // Windows is shutting down: nobody was asked about unsaved work
  w.on('closed', () => {
    dropRecsOf(wid);                                         // closed normally: saved, or the user chose not to
    if (spares.includes(w)) { spares = spares.filter(x => x !== w); return; }
    const rest = allWins().filter(x => x !== w && !x.isSpare);
    if (win === w) win = rest.find(x => x.isVisible()) || rest[0] || null;
    if (!isMac && !quitting && !rest.some(x => x.isVisible())) { app.quit(); return; }    // the spare alone doesn't keep the app open
    if (isMac && !quitting && !win) {
      const sp = spares.find(x => !x.isDestroyed());
      if (sp) { win = sp; sp.isSpare = false; spares = spares.filter(x => x !== sp); }   // it becomes the prepared window
      else setTimeout(() => { if (!win && !quitting) createWindow({ hidden: true }); }, 400);
    }
  });
  return w;
}

/* ---------------- IPC ---------------- */
ipcMain.on('renderer-ready', e => {
  const w = winOf(e); if (!w) return;
  w.ready = true;
  if (w.pendingPreview) { w.webContents.send('tear-preview', w.pendingPreview); w.pendingPreview = null; }
  if (w.pendingOpen) { const f = w.pendingOpen; w.pendingOpen = null; w.webContents.send('open-file', f); }
  if (w.pendingGiveAll) { const to = w.pendingGiveAll; w.pendingGiveAll = null; setTimeout(() => w.isDestroyed() || w.webContents.send('give-all', to), 600); }
  if (w === win) pendingFiles.splice(0).forEach(sendFile);
});
ipcMain.on('set-dirty', (e, v) => { const w = winOf(e); if (!w) return; w.dirty = !!v; if (isMac) w.setDocumentEdited(w.dirty); });
// answer to 'close-request': true = close (changes saved or discarded), false = stay
ipcMain.on('close-answer', (e, ok) => {
  const w = winOf(e); if (!w) return;
  if (ok) { w.allow = true; w.dirty = false; if (quitting) app.quit(); else w.close(); }
  else quitting = false;
});
const roundB = b => ({ x: Math.round(b.x), y: Math.round(b.y), width: Math.round(b.width), height: Math.round(b.height) });
// "Split All into Windows": the window that asked takes its own place in the grid
ipcMain.handle('win-bounds', async (e, b) => {
  const w = winOf(e); if (!w || !b) return;
  if (w.isFullScreen()) w.setFullScreen(false); if (w.isMaximized()) w.unmaximize();
  await glide(w, w.getBounds(), roundB(b), { ms: 240, fade: null, size: true });      // the window eases into its tile
});
// a document dragged out of its window (or "Move to New Window"): it opens in a window of its own
ipcMain.handle('new-window', (e, doc, at) => {
  const from = winOf(e), b = from?.getBounds() || { width: 1320, height: 880 };
  const width = Math.max(760, Math.round(b.width * 0.75)), height = Math.max(520, Math.round(b.height * 0.9));
  const bounds = at?.bounds ? roundB(at.bounds)
    : at && Number.isFinite(at.x) ? { x: Math.round(at.x - 120), y: Math.round(at.y - 20), width, height }
    : { x: (b.x ?? 0) + 40, y: (b.y ?? 0) + 40, width, height };
  if (doc?.path) openedPaths.add(doc.path);
  const anim = at?.bounds && at.fromSource ? { from: b } : null;       // Split All: windows fly out of this one
  const w = spares.find(x => !x.isDestroyed() && x.ready);
  if (w) {                                              // a spare is loaded already: show it with the document at once
    spares = spares.filter(x => x !== w); w.isSpare = false; w.webContents.setBackgroundThrottling(true);
    w.webContents.send('open-file', doc); showAnimated(w, bounds, anim); win = w;
  } else createWindow({ open: doc, bounds, anim: anim || {} });
  setTimeout(() => prepareSpare(1), 1200);
  return true;
});
/* Tearing a tab off (like Chrome): as soon as the dragged tab leaves the window, a window with that document appears under
   the pointer and follows it; releasing leaves it there. Released over another EverythingPDF window, the document moves into
   that window instead. The pointer stays with the original window the whole time (its events arrive even outside it), so
   the system never plays its "drop failed" slide-back. */
let tear = null;            // { w, src, hover, grab, loop, self }
const inside = (b, x, y) => x >= b.x && x < b.x + b.width && y >= b.y && y < b.y + b.height;
const windowAt = (x, y, except) => allWins().find(w => !except.includes(w) && !w.isSpare && w.isVisible() && inside(w.getBounds(), x, y));
// The moving window follows the cursor straight from the system. Each step is paced by the screen's refresh: the original
// window's page sends a tick every frame it draws (requestAnimationFrame), so the window moves once per refresh, evenly,
// like Chrome. A timer covers the gaps if ticks stop. Other windows' positions are read once, not on every step.
function followCursor(t) {
  const { screen } = require('electron');
  t.t0 = Date.now(); t.op = -1; t.lx = null; t.size = t.w.getBounds();
  t.others = allWins().filter(w => w !== t.w && w !== t.src && !w.isSpare && w.isVisible()).map(w => ({ w, b: w.getBounds() }));
  t.tick = () => {
    if (tear !== t || t.w.isDestroyed()) return;
    const p = screen.getCursorScreenPoint();
    if (p.x !== t.lx || p.y !== t.ly) {
      t.lx = p.x; t.ly = p.y;
      const nx = Math.round(p.x - t.grab.dx), ny = Math.round(p.y - t.grab.dy);
      if (isMac) t.w.setPosition(nx, ny); else t.w.setBounds({ x: nx, y: ny, width: t.size.width, height: t.size.height });
      const h = t.others.find(o => inside(o.b, p.x, p.y))?.w || null;
      if (h !== t.hover) { if (t.hover && !t.hover.isDestroyed()) t.hover.webContents.send('drag-hover', false); if (h) h.webContents.send('drag-hover', true); t.hover = h; }
    }
    // fades in over ~130 ms after tearing off; faint while over another window or the side-by-side zone
    let op = t.self || reducedMotion() || !isMac ? 1 : easeOut(Math.min(1, (Date.now() - t.t0) / 130));
    if (t.hover || t.dim) op = Math.min(op, 0.4);
    if (op > 0.995) op = 1;
    if (t.shown && (Math.abs(op - t.op) > 0.01 || (op === 1 && t.op !== 1))) { t.w.setOpacity(op); t.op = op; }
  };
  t.loop = setInterval(() => { if (Date.now() - (t.lastTick || 0) > 34) t.tick(); }, 8);
}
ipcMain.on('tear-tick', () => { const t = tear; if (t?.tick) { t.lastTick = Date.now(); t.tick(); } });
// a torn-off window that wasn't kept goes back to being the waiting spare (emptied), so the next tear-off is instant again
function recycle(w) {
  if (!w || w.isDestroyed()) return;
  w.setAlwaysOnTop(false); w.hide(); w.setOpacity(1); w.setIgnoreMouseEvents(false);
  w.isSpare = true; w.dirty = false; w.webContents.setBackgroundThrottling(false);
  w.webContents.send('reset-spare');
  spares = spares.filter(x => !x.isDestroyed()); if (!spares.includes(w)) spares.unshift(w);
  while (spares.length > 2) { const x = spares.pop(); x.allow = true; x.destroy(); }
}
function endTear(t) { clearInterval(t.loop); if (t.hover && !t.hover.isDestroyed()) t.hover.webContents.send('drag-hover', false); }
// As soon as a tab starts moving, a hidden spare opens that document in the background (with a snapshot of the page as a
// stand-in), so a tear-off shows a finished window the instant it happens. Not torn off → the spare is emptied and kept.
const preps = new Map();      // source window id → { w }
function takeSpare(doc, bounds) {
  let w = spares.find(x => !x.isDestroyed() && x.ready);
  if (w) { spares = spares.filter(x => x !== w); w.isSpare = false; w.webContents.send('open-file', doc); }
  else w = createWindow({ hidden: true, open: doc, bounds });
  return w;
}
ipcMain.handle('tear-prepare', (e, doc, preview) => {
  const src = winOf(e); if (!src || preps.has(src.id)) return false;
  if (doc?.path) openedPaths.add(doc.path);
  const w = takeSpare(doc, null);
  const b = src.getBounds(); if (!w.isVisible()) w.setSize(Math.max(760, Math.round(b.width * 0.8)), Math.max(520, Math.round(b.height * 0.9)));   // opens at the size it will have
  if (preview) { if (w.ready) w.webContents.send('tear-preview', preview); else w.pendingPreview = preview; }
  preps.set(src.id, { w });
  setTimeout(() => prepareSpare(1), 1500);
  return true;
});
ipcMain.on('tear-unprepare', e => { const src = winOf(e); const p = src && preps.get(src.id); if (!p) return; preps.delete(src.id); if (tear?.w !== p.w) recycle(p.w); });
// grab: where the pointer holds the new window (over its own tab, like Chrome)
ipcMain.handle('tear-start', (e, doc, at, grab) => {
  const src = winOf(e); if (!src || tear) return false;
  const b = src.getBounds(), width = Math.max(760, Math.round(b.width * 0.8)), height = Math.max(520, Math.round(b.height * 0.9));
  const g = { dx: grab?.dx ?? 300, dy: grab?.dy ?? 24 };
  const bounds = { x: Math.round(at.x - g.dx), y: Math.round(at.y - g.dy), width, height };
  const p = preps.get(src.id); preps.delete(src.id);
  let w = p?.w && !p.w.isDestroyed() ? p.w : null;
  if (!w) { if (doc?.path) openedPaths.add(doc.path); w = takeSpare(doc, bounds); }
  w.webContents.setBackgroundThrottling(true);
  w.setBounds(bounds); w.setIgnoreMouseEvents(true); w.setOpacity(isMac ? 0.01 : 1);
  w.setAlwaysOnTop(true, isMac ? 'floating' : 'pop-up-menu'); w.showInactive(); w.moveTop();     // above the window it came from while carried
  const t = tear = { w, src, hover: null, grab: g, shown: true };
  followCursor(t);
  setTimeout(() => prepareSpare(1), 1200);
  return true;
});
// a window's only tab: the window itself moves with the pointer (Chrome does the same)
ipcMain.handle('drag-window', (e, grab) => {
  const src = winOf(e); if (!src || tear) return false;
  const t = tear = { w: src, src: null, hover: null, grab, shown: true, self: true };
  if (!isMac) { src.setAlwaysOnTop(true, 'pop-up-menu'); src.moveTop(); }
  followCursor(t);
  return true;
});
ipcMain.on('tear-dim', (_e, on) => { if (tear) { tear.dim = !!on; tear.tick?.(); } });
// released: { window: true } it stays where it is · { to: id } the document goes into the window under the pointer
ipcMain.handle('tear-end', (_e, at) => {
  const t = tear; tear = null; if (!t) return null;
  endTear(t);
  const target = at && Number.isFinite(at.x) && Number.isFinite(at.y) ? windowAt(at.x, at.y, [t.w, t.src].filter(Boolean)) : null;
  if (t.self) { t.w.setOpacity(1); t.w.setAlwaysOnTop(false); return target ? { to: target.id } : { window: true }; }
  t.w.setOpacity(1);
  if (target || t.w.isDestroyed()) { recycle(t.w); target?.focus(); return target ? { to: target.id } : null; }
  t.w.setIgnoreMouseEvents(false); t.w.setOpacity(1); t.w.setAlwaysOnTop(false); t.w.show(); t.w.moveTop(); t.w.focus(); win = t.w;
  return { window: true };
});
ipcMain.on('tear-cancel', () => {
  const t = tear; tear = null; if (!t) return;
  endTear(t);
  if (t.self) { t.w.setOpacity(1); t.w.setAlwaysOnTop(false); return; }
  if (reducedMotion() || !isMac || t.w.isDestroyed()) return recycle(t.w);
  const w = t.w, o0 = Math.max(0.05, t.op > 0 ? t.op : 1), t0 = Date.now();
  const fade = setInterval(() => {
    if (w.isDestroyed()) return clearInterval(fade);
    const k = Math.min(1, (Date.now() - t0) / 90);
    w.setOpacity(o0 * (1 - easeIn(k)));
    if (k >= 1) { clearInterval(fade); recycle(w); }
  }, 8);
});

// Tabs between windows: the window a tab is dropped on asks the window it came from to hand it over.
ipcMain.handle('win-id', e => winOf(e)?.id ?? null);
ipcMain.handle('pull-tab', (e, fromId, i, name) => {
  const src = BrowserWindow.fromId(+fromId), to = winOf(e);
  if (!src || src.isDestroyed() || !to || src === to) return false;
  src.webContents.send('give-tab', i, name, to.id); to.focus();
  return true;
});
ipcMain.on('hand-tab', (_e, toId, doc) => {
  const to = BrowserWindow.fromId(+toId); if (!to || to.isDestroyed()) return;
  if (doc?.path) openedPaths.add(doc.path);
  to.webContents.send('open-file', doc);
});
ipcMain.handle('merge-all', e => {
  const to = winOf(e); if (!to) return 0;
  let n = 0;
  for (const w of allWins()) if (w !== to && !w.isSpare && w.isVisible()) { if (w.ready) w.webContents.send('give-all', to.id); else w.pendingGiveAll = to.id; n++; }   // a window still opening gets it once ready
  return n;
});
// an emptied window leaves: fades out, drifting toward the window that took its documents (if given)
ipcMain.on('close-me', async (e, toId) => {
  const w = winOf(e); if (!w || w.isDestroyed()) return;
  const to = toId ? BrowserWindow.fromId(+toId) : null, b = w.getBounds();
  let end = { ...b, y: b.y + 14 };
  if (to && !to.isDestroyed()) { const t = to.getBounds(); end = { ...b, x: Math.round(b.x + (t.x + t.width / 2 - b.x - b.width / 2) * 0.35), y: Math.round(b.y + (t.y + t.height / 2 - b.y - b.height / 2) * 0.35) }; }
  await glide(w, b, end, { ms: 200, fade: 'out', ease: easeIn });
  if (!w.isDestroyed()) { w.allow = true; w.close(); }
});
ipcMain.handle('window-count', () => allWins().filter(w => !w.isSpare && w.isVisible()).length);
ipcMain.on('prepare-window', (_e, n = 1) => setTimeout(() => prepareSpare(n), n > 1 ? 0 : 800));

ipcMain.handle('open-pdf', async () => {
  const r = await dialog.showOpenDialog(BrowserWindow.getFocusedWindow() || win, {
    title: 'Open PDF', defaultPath: lastDir,
    filters: [{ name: 'PDF Documents', extensions: ['pdf'] }], properties: ['openFile'],
  });
  if (r.canceled || !r.filePaths[0]) return null;
  return readPdf(r.filePaths[0]);
});

ipcMain.handle('open-path', async (_e, p) => {          // a PDF dropped onto the window
  if (typeof p !== 'string' || !/\.pdf$/i.test(p)) return null;
  try { return await readPdf(p); } catch { return { error: 'missing' }; }
});

ipcMain.handle('save-pdf', async (_e, name, bytes, thumb) => {
  const r = await dialog.showSaveDialog(BrowserWindow.getFocusedWindow() || win, {
    title: 'Save PDF', defaultPath: path.join(lastDir, name),
    filters: [{ name: 'PDF Document', extensions: ['pdf'] }],
  });
  if (r.canceled || !r.filePath) return null;
  const buf = Buffer.from(bytes);
  await fs.writeFile(r.filePath, buf);
  lastDir = path.dirname(r.filePath);
  touchRecent(r.filePath, buf.length);
  if (typeof thumb === 'string' && thumb.startsWith('data:image/')) {
    const e = recents.find(x => x.path === r.filePath); if (e) { e.thumb = thumb; saveRecents(); notifyRecents(); }
  }
  return { path: r.filePath, name: path.basename(r.filePath) };
});

// "Save" on an opened document: replace the original file. Written to a temp file first and then renamed,
// so a failure (disk full, file locked by another app) never leaves a half-written PDF behind.
ipcMain.handle('write-pdf', async (_e, filePath, bytes, thumb) => {
  if (typeof filePath !== 'string' || !/\.pdf$/i.test(filePath) || !(openedPaths.has(filePath) || isKnown(filePath))) return { error: 'not-allowed' };
  const buf = Buffer.from(bytes), tmp = path.join(path.dirname(filePath), `.${path.basename(filePath)}.${process.pid}.tmp`);
  try {
    await fs.writeFile(tmp, buf);
    try { await fs.rename(tmp, filePath); }
    catch { await fs.copyFile(tmp, filePath); await fs.rm(tmp, { force: true }); }   // Windows: rename over a file can fail; copy keeps it simple
  } catch (e) {
    fs.rm(tmp, { force: true }).catch(() => {});
    return { error: e.code === 'EBUSY' || e.code === 'EPERM' || e.code === 'EACCES' ? 'locked' : (e.message || String(e)) };
  }
  touchRecent(filePath, buf.length);
  if (typeof thumb === 'string' && thumb.startsWith('data:image/')) { const r = recents.find(x => x.path === filePath); if (r) { r.thumb = thumb; saveRecents(); notifyRecents(); } }
  return { path: filePath, name: path.basename(filePath) };
});

ipcMain.handle('recents-list', async () => {
  return Promise.all(recents.map(async r => ({ ...r, exists: await fs.access(r.path).then(() => true, () => false) })));
});
ipcMain.handle('recents-open', async (_e, p) => {
  if (!isKnown(p)) return null;
  try { return await readPdf(p); } catch { return { error: 'missing' }; }
});
ipcMain.handle('recents-update', (_e, p, patch) => {
  const r = recents.find(x => x.path === p); if (!r) return;
  if ('starred' in patch) r.starred = !!patch.starred;
  if (typeof patch.thumb === 'string' && patch.thumb.startsWith('data:image/') && patch.thumb.length < 200000) r.thumb = patch.thumb;
  saveRecents();
});
ipcMain.handle('recents-remove', (_e, p) => { recents = recents.filter(r => r.path !== p); saveRecents(); });
ipcMain.handle('recents-clear', () => { recents = recents.filter(r => r.starred); saveRecents(); });
ipcMain.handle('show-in-folder', (_e, p) => { if (isKnown(p)) shell.showItemInFolder(p); });

/* ---------------- generic files (merge inputs, Word files, outputs) ---------------- */
const FILTERS = {
  pdf: [{ name: 'PDF Documents', extensions: ['pdf'] }],
  word: [{ name: 'Word Documents', extensions: ['docx', 'doc', 'odt', 'rtf'] }],
  docx: [{ name: 'Word Document', extensions: ['docx'] }],
  zip: [{ name: 'ZIP Archive', extensions: ['zip'] }],
  image: [{ name: 'Images', extensions: ['jpg', 'jpeg', 'png', 'webp', 'gif', 'bmp'] }],
};
ipcMain.handle('pick-files', async (_e, kind, multi) => {
  const r = await dialog.showOpenDialog(BrowserWindow.getFocusedWindow() || win, {
    title: kind === 'word' ? 'Choose a Word document' : kind === 'image' ? 'Choose images' : 'Choose PDF files', defaultPath: lastDir,
    filters: FILTERS[kind] || FILTERS.pdf, properties: multi ? ['openFile', 'multiSelections'] : ['openFile'],
  });
  if (r.canceled) return [];
  lastDir = path.dirname(r.filePaths[0]);
  return Promise.all(r.filePaths.map(async p => ({ name: path.basename(p), path: p, bytes: new Uint8Array(await fs.readFile(p)) })));
});
ipcMain.handle('save-file', async (_e, name, bytes, kind, thumb) => {
  const r = await dialog.showSaveDialog(BrowserWindow.getFocusedWindow() || win, { title: 'Save', defaultPath: path.join(lastDir, name), filters: FILTERS[kind] || FILTERS.pdf });
  if (r.canceled || !r.filePath) return null;
  const buf = Buffer.from(bytes);
  await fs.writeFile(r.filePath, buf);
  lastDir = path.dirname(r.filePath);
  if (/\.pdf$/i.test(r.filePath)) {
    touchRecent(r.filePath, buf.length);
    if (typeof thumb === 'string' && thumb.startsWith('data:image/')) { const e = recents.find(x => x.path === r.filePath); if (e) { e.thumb = thumb; saveRecents(); } }
  }
  shell.showItemInFolder(r.filePath);
  return { path: r.filePath, name: path.basename(r.filePath) };
});
ipcMain.handle('save-files', async (_e, files) => {        // several outputs (split) → pick a folder
  const r = await dialog.showOpenDialog(BrowserWindow.getFocusedWindow() || win, { title: 'Choose a folder for the files', defaultPath: lastDir, properties: ['openDirectory', 'createDirectory'], buttonLabel: 'Save Here' });
  if (r.canceled || !r.filePaths[0]) return null;
  const dir = r.filePaths[0]; let first = null;
  for (const f of files) {
    const ext = path.extname(f.name), base = path.basename(f.name, ext).replace(/[\\/:*?"<>|]+/g, '-');
    let target = path.join(dir, base + ext);
    for (let n = 2; await fs.access(target).then(() => true, () => false); n++) target = path.join(dir, `${base} (${n})${ext}`);
    await fs.writeFile(target, Buffer.from(f.bytes));
    first = first || target;
  }
  lastDir = dir;
  if (first) shell.showItemInFolder(first);
  return { dir, count: files.length };
});

/* ---------------- Word → PDF: Microsoft Word (Windows) → LibreOffice → built-in renderer ---------------- */
const os = require('os');
const { execFile } = require('child_process');
const { pathToFileURL } = require('url');
const run = (cmd, args, opts = {}) => new Promise((res, rej) =>
  execFile(cmd, args, { windowsHide: true, timeout: 180000, maxBuffer: 1 << 20, ...opts }, (e, out) => e ? rej(e) : res(out)));
function findSoffice() {
  const c = process.platform === 'darwin' ? ['/Applications/LibreOffice.app/Contents/MacOS/soffice']
    : process.platform === 'win32' ? [path.join(process.env.ProgramFiles || 'C:\\Program Files', 'LibreOffice', 'program', 'soffice.exe'),
      path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'LibreOffice', 'program', 'soffice.exe')]
    : ['/usr/bin/soffice', '/usr/bin/libreoffice', '/snap/bin/libreoffice'];
  return c.find(p => fss.existsSync(p)) || null;
}
const WORD_PS = `$ErrorActionPreference='Stop'; $w = New-Object -ComObject Word.Application; $w.Visible = $false; $w.DisplayAlerts = 0;
try { $d = $w.Documents.Open($env:EPDF_IN, $false, $true, $false); $d.SaveAs2($env:EPDF_OUT, 17); $d.Close(0) } finally { $w.Quit() }`;
ipcMain.handle('word-to-pdf', async (_e, name, bytes) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'everythingpdf-'));
  const ext = (path.extname(name) || '.docx').toLowerCase();
  const inPath = path.join(dir, 'document' + ext), outPath = path.join(dir, 'document.pdf');
  try {
    await fs.writeFile(inPath, Buffer.from(bytes));
    if (process.platform === 'win32') {
      try {
        await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', WORD_PS], { env: { ...process.env, EPDF_IN: inPath, EPDF_OUT: outPath } });
        return { bytes: new Uint8Array(await fs.readFile(outPath)), engine: 'Microsoft Word' };
      } catch { /* Word not installed or failed — try LibreOffice */ }
    }
    const so = findSoffice();
    if (so) {
      try {
        await run(so, ['-env:UserInstallation=' + pathToFileURL(path.join(dir, 'profile')).href, '--headless', '--norestore', '--convert-to', 'pdf', '--outdir', dir, inPath]);
        return { bytes: new Uint8Array(await fs.readFile(outPath)), engine: 'LibreOffice' };
      } catch { /* fall back to the built-in renderer */ }
    }
    return null;
  } finally { fs.rm(dir, { recursive: true, force: true }).catch(() => {}); }
});
ipcMain.handle('html-to-pdf', async (_e, html) => {         // built-in renderer: HTML made by docx-preview → PDF
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'everythingpdf-'));
  const file = path.join(dir, 'document.html');
  const w = new BrowserWindow({ show: false, webPreferences: { javascript: false, sandbox: true } });
  try {
    await fs.writeFile(file, html, 'utf8');
    await w.loadFile(file);
    const pdf = await w.webContents.printToPDF({ printBackground: true, preferCSSPageSize: true, margins: { marginType: 'none' } });
    return new Uint8Array(pdf);
  } finally { w.destroy(); fs.rm(dir, { recursive: true, force: true }).catch(() => {}); }
});

/* ---------------- printing: the app's own Print window sends finished page images here ---------------- */
ipcMain.handle('printers', async () => {
  try { return (await (BrowserWindow.getFocusedWindow() || win).webContents.getPrintersAsync()).map(p => ({ name: p.name, label: p.displayName || p.name, isDefault: !!p.isDefault })); }
  catch { return []; }
});
// pages: [Uint8Array JPEG], o: { deviceName, copies, color, landscape }
ipcMain.handle('print-pages', async (_e, pages, o = {}) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'everythingpdf-print-'));
  const w = new BrowserWindow({ show: false, webPreferences: { javascript: false, sandbox: true } });
  try {
    for (let i = 0; i < pages.length; i++) await fs.writeFile(path.join(dir, `p${i + 1}.jpg`), Buffer.from(pages[i]));
    const html = `<!doctype html><html><head><meta charset="utf-8"><style>@page{margin:0}html,body{margin:0;padding:0;background:#fff}
      .p{width:100vw;height:100vh;display:flex;align-items:center;justify-content:center;break-after:page;page-break-after:always;overflow:hidden}
      .p:last-child{break-after:auto;page-break-after:auto} img{max-width:100%;max-height:100%;display:block}</style></head>
      <body>${pages.map((_, i) => `<div class="p"><img src="p${i + 1}.jpg"></div>`).join('')}</body></html>`;
    await fs.writeFile(path.join(dir, 'print.html'), html, 'utf8');
    await w.loadFile(path.join(dir, 'print.html'));
    return await new Promise(res => w.webContents.print({
      silent: true, printBackground: true, deviceName: o.deviceName || undefined, copies: clampN(o.copies, 1, 99),
      color: o.color !== false, landscape: !!o.landscape, margins: { marginType: 'none' },
    }, (ok, reason) => res(ok ? { ok: true } : { ok: false, reason: reason || 'failed' })));
  } finally { w.destroy(); fs.rm(dir, { recursive: true, force: true }).catch(() => {}); }
});
const clampN = (v, a, b) => Math.max(a, Math.min(b, Math.round(+v) || a));

/* ---------------- menu ---------------- */
function buildMenu() {
  const send = cmd => () => { const w = BrowserWindow.getFocusedWindow() || win; if (w && !w.isDestroyed()) w.webContents.send('menu', cmd); };
  // Undo/redo: native for text fields, the app's own history for placed signatures.
  const undoRedo = cmd => (_m, w) => w && w.webContents.send('menu', cmd);
  const template = [
    ...(isMac ? [{ label: APP_NAME, submenu: [
      { role: 'about', label: `About ${APP_NAME}` }, { type: 'separator' },
      { role: 'hide', label: `Hide ${APP_NAME}` }, { role: 'hideOthers', label: 'Hide Others' }, { role: 'unhide', label: 'Show All' },
      { type: 'separator' }, { role: 'quit', label: `Quit ${APP_NAME}` },
    ] }] : []),
    { label: 'File', submenu: [
      { label: 'Open…', accelerator: 'CmdOrCtrl+O', click: send('open') },
      { label: 'Home', accelerator: 'CmdOrCtrl+Shift+H', click: send('home') },
      { type: 'separator' },
      { label: 'Save', accelerator: 'CmdOrCtrl+S', click: send('save') },
      { label: 'Save a Copy…', accelerator: 'CmdOrCtrl+Shift+S', click: send('saveCopy') },
      { type: 'separator' },
      { label: 'Print…', accelerator: 'CmdOrCtrl+P', click: send('print') },
      { type: 'separator' },
      { label: 'New Signature…', accelerator: 'CmdOrCtrl+Shift+N', click: send('signature') },
      { type: 'separator' },
      { label: 'Close Document', accelerator: 'CmdOrCtrl+W', click: send('closeTab') },
      isMac ? { role: 'close', label: 'Close Window', accelerator: 'Cmd+Shift+W' } : { role: 'quit', label: 'Exit' },
    ] },
    { label: 'Edit', submenu: [
      { label: 'Undo', accelerator: 'CmdOrCtrl+Z', click: undoRedo('undo') },
      { label: 'Redo', accelerator: isMac ? 'Cmd+Shift+Z' : 'Ctrl+Y', click: undoRedo('redo') },
      { type: 'separator' },
      { role: 'cut', label: 'Cut' }, { role: 'copy', label: 'Copy' }, { role: 'paste', label: 'Paste' },
      { role: 'selectAll', label: 'Select All' },
      { type: 'separator' },
      { label: 'Find…', accelerator: 'CmdOrCtrl+F', click: send('find') },
      { label: 'Find Next', accelerator: 'CmdOrCtrl+G', click: send('findNext') },
      { label: 'Find Previous', accelerator: 'CmdOrCtrl+Shift+G', click: send('findPrev') },
    ] },
    { label: 'View', submenu: [
      { label: 'Zoom In', accelerator: 'CmdOrCtrl+=', click: send('zoomIn') },
      { label: 'Zoom Out', accelerator: 'CmdOrCtrl+-', click: send('zoomOut') },
      { label: 'Fit to Width', accelerator: 'CmdOrCtrl+0', click: send('zoomFit') },
      { type: 'separator' },
      { label: 'Next Document', accelerator: 'Ctrl+Tab', click: send('nextTab') },
      { label: 'Previous Document', accelerator: 'Ctrl+Shift+Tab', click: send('prevTab') },
      { type: 'separator' },
      { role: 'togglefullscreen', label: 'Enter Full Screen' },
      ...(app.isPackaged ? [] : [{ role: 'toggleDevTools' }, { role: 'reload' }]),
    ] },
    { role: 'windowMenu', label: 'Window' },
    { role: 'help', label: 'Help', submenu: [
      { label: 'Check for Updates…', click: () => checkForUpdates(true) },
      ...(isMac ? [] : [{ type: 'separator' }, { role: 'about', label: `About ${APP_NAME}`, click: () => dialog.showMessageBox(win, { title: APP_NAME, message: `${APP_NAME} ${app.getVersion()}`, detail: 'Sign and edit PDFs on your computer, offline.' }) }]),
    ] },
  ];
  if (isMac) template[0].submenu.splice(1, 0, { label: 'Check for Updates…', click: () => checkForUpdates(true) }, { type: 'separator' }, { label: 'Settings…', accelerator: 'Cmd+,', click: send('settings') });
  else template[0].submenu.splice(8, 0, { label: 'Settings…', accelerator: 'Ctrl+,', click: send('settings') }, { type: 'separator' });
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

/* ---------------- updates ----------------
   New versions are published as GitHub releases of this repository.
   The app checks it at start and every few hours. On Windows (installed with the Setup.exe) the update is
   downloaded and installed by electron-updater; on macOS the app can only point to the download, because
   installing in place needs a paid Apple signing certificate. */
const UPDATE_REPO = 'mihaicojocaru21/EverythingPDF';
const RELEASES_URL = `https://github.com/${UPDATE_REPO}/releases/latest`;
// is version a newer than b? A pre-release (2.2.0-beta.1) counts as older than its release (2.2.0).
const newer = (a, b) => {
  const parse = v => { const [core, ...pre] = String(v).replace(/^v/, '').split('-'); return { n: core.split('.').map(n => parseInt(n, 10) || 0), pre: pre.join('-') }; };
  const x = parse(a), y = parse(b);
  for (let i = 0; i < 3; i++) { if ((x.n[i] || 0) !== (y.n[i] || 0)) return (x.n[i] || 0) > (y.n[i] || 0); }
  if (!x.pre !== !y.pre) return !x.pre;          // same numbers: the release beats the pre-release
  return x.pre.localeCompare(y.pre, 'en', { numeric: true }) > 0;
};
let updateInfo = null, updater = null;
let dl = null;            // the download in progress: { cancelled, abort() }
// What the user sees when an update fails: one short sentence, never a raw HTTP dump or stack (that goes to the log).
function friendlyError(e) {
  const m = String(e?.message || e || '');
  console.error('[update]', m);
  if (!net.isOnline() || /ENOTFOUND|ECONNRESET|ECONNREFUSED|ETIMEDOUT|EAI_AGAIN|ERR_INTERNET|ERR_NAME_NOT_RESOLVED|ERR_CONNECTION|ERR_NETWORK/i.test(m)) return 'Couldn’t reach the update server. Check your internet connection and try again.';
  if (/\b404\b|latest(-mac)?\.yml|Cannot find/i.test(m)) return 'The update isn’t fully uploaded yet. Try again in a few minutes.';
  if (/sha512|checksum|damaged/i.test(m)) return 'The downloaded update was damaged. Please try again.';
  if (/EACCES|EPERM|elevat|UAC|canceled by the user|cancelled by the user|access is denied/i.test(m)) return 'The update needs permission to install. Try again and choose Yes when Windows asks.';
  if (/no data for 45 seconds/.test(m)) return m;
  if (/\b(403|429)\b|rate limit/i.test(m)) return 'GitHub is busy right now. Try again in a few minutes.';
  const first = m.split('\n')[0].replace(/https?:\/\/\S+/g, '').replace(/\s+/g, ' ').trim();
  return first.length > 0 && first.length <= 120 ? first : 'Something went wrong. Please try again later.';
}
const sendUpdate = s => { if (win && !win.isDestroyed() && win.ready) win.webContents.send('update-status', s); };
// macOS: the .app bundle this copy runs from, and whether we may replace it
// (not from the DMG, not from a quarantine "translocation" copy, and the folder must be writable by the user)
const macBundle = () => path.resolve(process.execPath, '..', '..', '..');
function macCanReplace() {
  if (process.platform !== 'darwin' || !app.isPackaged) return false;
  const b = macBundle();
  if (!b.endsWith('.app') || b.startsWith('/Volumes/') || b.includes('/AppTranslocation/')) return false;
  try { fss.accessSync(path.dirname(b), fss.constants.W_OK); fss.accessSync(b, fss.constants.W_OK); return true; } catch { return false; }
}
// a Windows install made by the Setup.exe updates through electron-updater; macOS through our own installer below
const canSelfInstall = () => (process.platform === 'win32' && app.isPackaged && !process.env.PORTABLE_EXECUTABLE_DIR
  && fss.existsSync(path.join(process.resourcesPath, 'app-update.yml'))) || (macCanReplace() && !!updateInfo?.macZip);

/* ---- macOS: download the release's .zip, check it, unpack it next to the app, swap the two when the app quits ---- */
let macPending = null;     // { newApp, oldApp } once a verified update is unpacked and waiting
const execP = (cmd, args) => new Promise((res, rej) => execFile(cmd, args, { maxBuffer: 1 << 20 }, (e, out) => e ? rej(e) : res(String(out))));
async function macDownloadAndUnpack() {
  const { zip, yml } = updateInfo.macZip, version = updateInfo.version;
  const bundle = macBundle(), work = path.join(path.dirname(bundle), '.EverythingPDF-update');
  await fs.rm(work, { recursive: true, force: true }); await fs.mkdir(work, { recursive: true });
  // the expected checksum, published by electron-builder in latest-mac.yml: no checksum, no install
  if (!yml) throw new Error('The update has no checksum file (latest-mac.yml), so it can’t be verified.');
  const ymlRes = await net.fetch(yml.url, { headers: { 'User-Agent': 'EverythingPDF-updater' } });
  if (!ymlRes.ok) throw new Error(`Couldn’t download the update’s checksum file (${ymlRes.status}).`);
  const m = (await ymlRes.text()).match(new RegExp(`url: ${zip.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s+sha512: (\\S+)`));
  const sha = m && m[1];
  if (!sha) throw new Error('The update’s checksum file doesn’t list the download, so it can’t be verified.');
  // download with progress
  // can be cancelled from the card; gives up if no data arrives for 45 seconds
  const ctl = new AbortController(); let stall = null;
  const kick = () => { clearTimeout(stall); stall = setTimeout(() => ctl.abort(new Error('The download stopped (no data for 45 seconds). Check your connection and try again.')), 45000); };
  dl.abort = () => ctl.abort(new Error('cancelled'));
  kick();
  const r = await net.fetch(zip.url, { headers: { 'User-Agent': 'EverythingPDF-updater' }, signal: ctl.signal });
  if (!r.ok) throw new Error(`Download failed (${r.status})`);
  const total = +r.headers.get('content-length') || zip.size || 0, file = path.join(work, zip.name);
  const out = fss.createWriteStream(file), hash = require('crypto').createHash('sha512'), reader = r.body.getReader();
  let got = 0, lastPct = -1;
  try {
  for (;;) {
    const { done, value } = await reader.read(); if (done) break;
    if (dl.cancelled) throw new Error('cancelled');
    kick();
    hash.update(value); got += value.length;
    if (!out.write(value)) await new Promise(res => out.once('drain', res));
    const pct = total ? Math.floor(got / total * 100) : 0;
    if (pct !== lastPct) { lastPct = pct; sendUpdate({ state: 'downloading', percent: pct, got, total }); }
  }
  } catch (e) { out.destroy(); throw ctl.signal.aborted && ctl.signal.reason ? ctl.signal.reason : e; }
  finally { clearTimeout(stall); }
  await new Promise((res, rej) => out.end(e => e ? rej(e) : res()));
  if (dl.cancelled) throw new Error('cancelled');
  if (hash.digest('base64') !== sha) throw new Error('The downloaded update is damaged (checksum mismatch). Try again later.');
  // unpack (ditto keeps the app's symlinks, permissions and signature intact) and check what we got
  const dest = path.join(work, 'app');
  await execP('/usr/bin/ditto', ['-x', '-k', file, dest]);
  const name = (await fs.readdir(dest)).find(n => n.endsWith('.app'));
  if (!name) throw new Error('The update package has no app inside.');
  const newApp = path.join(dest, name);
  const v = (await execP('/usr/libexec/PlistBuddy', ['-c', 'Print CFBundleShortVersionString', path.join(newApp, 'Contents', 'Info.plist')])).trim();
  if (v !== version) throw new Error(`The update package is version ${v}, expected ${version}.`);
  await execP('/usr/bin/xattr', ['-dr', 'com.apple.quarantine', newApp]).catch(() => {});
  await fs.rm(file, { force: true });
  macPending = { newApp, oldApp: bundle, work };
}
// Runs after this process exits: swaps the bundles (putting the old one back if anything fails), then optionally reopens.
function macSwap(relaunch) {
  if (!macPending) return;
  const { newApp, oldApp, work } = macPending; macPending = null;
  const script = path.join(work, 'swap.sh');
  fss.writeFileSync(script, `#!/bin/sh
while kill -0 ${process.pid} 2>/dev/null; do sleep 0.2; done
OLD="$1"; NEW="$2"; BAK="$1.previous"
rm -rf "$BAK"
if mv "$OLD" "$BAK"; then
  if mv "$NEW" "$OLD"; then rm -rf "$BAK"; else mv "$BAK" "$OLD"; fi
fi
rm -rf "$3"
${relaunch ? 'open "$OLD"' : ''}
`, { mode: 0o755 });
  require('child_process').spawn('/bin/sh', [script, oldApp, newApp, work], { detached: true, stdio: 'ignore' }).unref();
}
// "Later": the update is applied when the app quits
app.on('will-quit', () => { if (macPending) macSwap(false); });
async function checkForUpdates(manual = false) {
  if (manual) showWindow();
  try {
    // EPDF_UPDATE_API replaces the GitHub address in tests only
    const r = await net.fetch(process.env.EPDF_UPDATE_API || `https://api.github.com/repos/${UPDATE_REPO}/releases/latest`, { headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'EverythingPDF-updater' } });
    if (r.status === 404) { if (manual) sendUpdate({ state: 'none', version: app.getVersion() }); return; }
    if (!r.ok) throw new Error(`GitHub answered ${r.status}`);
    const j = await r.json(), version = String(j.tag_name || '').replace(/^v/, '');
    if (!version || !newer(version, app.getVersion())) { if (manual) sendUpdate({ state: 'none', version: app.getVersion() }); return; }
    const asset = re => (j.assets || []).map(a => ({ name: a.name, url: a.browser_download_url, size: a.size })).find(a => re.test(a.name));
    const zip = asset(/-Mac\.zip$/i);
    updateInfo = { version, notes: String(j.body || '').trim().slice(0, 600), url: j.html_url || RELEASES_URL,
      macZip: zip ? { zip, yml: asset(/^latest-mac\.yml$/i) } : null };
    sendUpdate({ state: 'available', ...updateInfo, canInstall: canSelfInstall(), manual });
  } catch (e) {
    if (manual) sendUpdate({ state: 'error', message: friendlyError(e) });
  }
}
function getUpdater() {
  if (updater) return updater;
  updater = require('electron-updater').autoUpdater;
  updater.autoDownload = false;
  updater.autoInstallOnAppQuit = true;
  updater.disableDifferentialDownload = true;     // releases carry no .blockmap files: always download the full installer
  updater.on('download-progress', p => { if (!dl?.cancelled) sendUpdate({ state: 'downloading', percent: Math.floor(p.percent || 0), got: p.transferred, total: p.total }); });
  updater.on('update-downloaded', () => { if (!dl?.cancelled) sendUpdate({ state: 'ready', version: updateInfo?.version }); });
  updater.on('error', e => { if (!dl?.cancelled) sendUpdate({ state: 'error', message: friendlyError(e) }); });
  return updater;
}
ipcMain.handle('update-check', () => checkForUpdates(true));
ipcMain.handle('app-version', () => app.getVersion());
ipcMain.handle('update-install', async () => {
  if (!canSelfInstall()) { shell.openExternal(updateInfo?.url || RELEASES_URL); return false; }
  if (dl) return true;                                   // already downloading
  dl = { cancelled: false, abort() {} };
  const me = dl;
  sendUpdate({ state: 'downloading', percent: 0 });
  try {
    if (process.platform === 'darwin') await macDownloadAndUnpack();
    else {
      const { CancellationToken } = require('electron-updater'), u = getUpdater(), token = new CancellationToken();
      me.abort = () => token.cancel();
      await u.checkForUpdates();
      if (me.cancelled) throw new Error('cancelled');
      await u.downloadUpdate(token);
    }
    if (me.cancelled) throw new Error('cancelled');
    if (process.platform === 'darwin') sendUpdate({ state: 'ready', version: updateInfo.version });
  } catch (e) {
    if (process.platform === 'darwin') fs.rm(path.join(path.dirname(macBundle()), '.EverythingPDF-update'), { recursive: true, force: true }).catch(() => {});
    if (me.cancelled) sendUpdate({ state: 'cancelled', ...updateInfo, canInstall: canSelfInstall() });
    else sendUpdate({ state: 'error', message: friendlyError(e) });
  } finally { if (dl === me) dl = null; }
  return true;
});
ipcMain.on('update-cancel', () => { if (!dl) return; dl.cancelled = true; try { dl.abort(); } catch {} });
ipcMain.on('update-restart', () => {
  if (process.platform === 'darwin') { if (!macPending) return; macSwap(true); for (const w of allWins()) { w.dirty = false; w.allow = true; } app.quit(); return; }
  for (const w of allWins()) w.allow = false; getUpdater().quitAndInstall(true, true);
});
ipcMain.on('update-open', () => shell.openExternal(updateInfo?.url || RELEASES_URL));

app.whenReady().then(() => {
  loadRecents(); scanRecs();
  app.setAboutPanelOptions({ applicationName: APP_NAME, applicationVersion: app.getVersion(), copyright: 'Sign and edit PDFs on your computer, offline.' });
  buildMenu();
  createWindow();
  setTimeout(() => prepareSpare(1), 4000);     // ready before the first split, so it's as quick as the next ones
  app.on('activate', () => showWindow());
  if (app.isPackaged || process.env.EPDF_UPDATE_TEST) {
    setTimeout(() => checkForUpdates(false), 8000);
    setInterval(() => checkForUpdates(false), 6 * 3600 * 1000);
  }
});
app.on('window-all-closed', () => { if (!isMac) app.quit(); });
