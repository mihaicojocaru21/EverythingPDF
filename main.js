const { app, BrowserWindow, Menu, dialog, ipcMain, shell, nativeTheme } = require('electron');
const fs = require('fs/promises');
const fss = require('fs');
const path = require('path');

const APP_NAME = 'EverythingPDF';
const isMac = process.platform === 'darwin';
// `npm start` uses its own data folder, so it can run next to the installed app without touching its recents/signatures
if (!app.isPackaged) app.setPath('userData', path.join(app.getPath('appData'), 'EverythingPDF-dev'));
const MAX_RECENTS = 50;
let win = null;
let rendererReady = false;
let dirty = false;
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
function notifyRecents() { if (win && rendererReady) win.webContents.send('recents-changed'); }
const isKnown = p => recents.some(r => r.path === p);

async function readPdf(filePath) {
  const bytes = await fs.readFile(filePath);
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
  if (!win || !rendererReady) { if (!pendingFiles.includes(filePath)) pendingFiles.push(filePath); return; }
  try {
    win.webContents.send('open-file', await readPdf(filePath));
  } catch (e) {
    dialog.showErrorBox('Nu am putut deschide fișierul', String(e.message || e));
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
  ? { color: '#26272b', symbolColor: '#ececef', height: HEADER_H - 1 }
  : { color: '#ffffff', symbolColor: '#1d1f23', height: HEADER_H - 1 };
nativeTheme.on('updated', () => { if (win && !isMac) try { win.setTitleBarOverlay(overlay()); } catch {} });
let quitting = false;
app.on('before-quit', () => { quitting = true; });

// hidden: prepare a window in the background (after the user closes the last one on macOS),
// so the next PDF opened from Finder or a Dock click shows up instantly.
function createWindow({ hidden = false } = {}) {
  rendererReady = false;
  dirty = false;
  win = new BrowserWindow({
    width: 1320, height: 880, minWidth: 760, minHeight: 520,
    title: APP_NAME,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#1e1f22' : '#f4f5f7',
    show: false,
    titleBarStyle: 'hidden',
    ...(isMac ? { trafficLightPosition: { x: 18, y: 21 } } : { titleBarOverlay: overlay() }),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false,
    },
  });
  win.once('ready-to-show', () => { if (!hidden) win.show(); });
  const fs = v => () => win?.webContents.send('fullscreen', v);   // traffic lights disappear in full screen
  win.on('enter-full-screen', fs(true)); win.on('leave-full-screen', fs(false));
  win.loadFile(path.join(__dirname, 'app', 'index.html'));
  win.webContents.on('will-navigate', e => e.preventDefault());
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^(https?:|mailto:)/i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.on('close', e => {
    if (!dirty) return;
    const choice = dialog.showMessageBoxSync(win, {
      type: 'warning', buttons: ['Închide fără salvare', 'Anulează'], defaultId: 1, cancelId: 1,
      message: 'Ai modificări nesalvate', detail: 'Semnăturile adăugate se pierd dacă închizi acum.',
    });
    if (choice === 1) e.preventDefault(); else dirty = false;
  });
  win.on('closed', () => {
    win = null; rendererReady = false;
    if (isMac && !quitting) setTimeout(() => { if (!win && !quitting) createWindow({ hidden: true }); }, 400);
  });
}

/* ---------------- IPC ---------------- */
ipcMain.on('renderer-ready', () => {
  rendererReady = true;
  pendingFiles.splice(0).forEach(sendFile);
});
ipcMain.on('set-dirty', (_e, v) => { dirty = !!v; if (win && isMac) win.setDocumentEdited(dirty); });

ipcMain.handle('open-pdf', async () => {
  const r = await dialog.showOpenDialog(win, {
    title: 'Deschide PDF', defaultPath: lastDir,
    filters: [{ name: 'Documente PDF', extensions: ['pdf'] }], properties: ['openFile'],
  });
  if (r.canceled || !r.filePaths[0]) return null;
  return readPdf(r.filePaths[0]);
});

ipcMain.handle('open-path', async (_e, p) => {          // a PDF dropped onto the window
  if (typeof p !== 'string' || !/\.pdf$/i.test(p)) return null;
  try { return await readPdf(p); } catch { return { error: 'missing' }; }
});

ipcMain.handle('save-pdf', async (_e, name, bytes, thumb) => {
  const r = await dialog.showSaveDialog(win, {
    title: 'Salvează PDF semnat', defaultPath: path.join(lastDir, name),
    filters: [{ name: 'Document PDF', extensions: ['pdf'] }],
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
  pdf: [{ name: 'Documente PDF', extensions: ['pdf'] }],
  word: [{ name: 'Documente Word', extensions: ['docx', 'doc', 'odt', 'rtf'] }],
  docx: [{ name: 'Document Word', extensions: ['docx'] }],
  zip: [{ name: 'Arhivă ZIP', extensions: ['zip'] }],
};
ipcMain.handle('pick-files', async (_e, kind, multi) => {
  const r = await dialog.showOpenDialog(win, {
    title: kind === 'word' ? 'Alege documentul Word' : 'Alege fișiere PDF', defaultPath: lastDir,
    filters: FILTERS[kind] || FILTERS.pdf, properties: multi ? ['openFile', 'multiSelections'] : ['openFile'],
  });
  if (r.canceled) return [];
  lastDir = path.dirname(r.filePaths[0]);
  return Promise.all(r.filePaths.map(async p => ({ name: path.basename(p), path: p, bytes: new Uint8Array(await fs.readFile(p)) })));
});
ipcMain.handle('save-file', async (_e, name, bytes, kind, thumb) => {
  const r = await dialog.showSaveDialog(win, { title: 'Salvează', defaultPath: path.join(lastDir, name), filters: FILTERS[kind] || FILTERS.pdf });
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
  const r = await dialog.showOpenDialog(win, { title: 'Alege folderul în care salvez fișierele', defaultPath: lastDir, properties: ['openDirectory', 'createDirectory'], buttonLabel: 'Salvează aici' });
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

/* ---------------- menu ---------------- */
function buildMenu() {
  const send = cmd => () => win && win.webContents.send('menu', cmd);
  // Undo/redo: native for text fields, the app's own history for placed signatures.
  const undoRedo = cmd => (_m, w) => w && w.webContents.send('menu', cmd);
  const template = [
    ...(isMac ? [{ label: APP_NAME, submenu: [
      { role: 'about', label: `Despre ${APP_NAME}` }, { type: 'separator' },
      { role: 'hide', label: `Ascunde ${APP_NAME}` }, { role: 'hideOthers', label: 'Ascunde celelalte' }, { role: 'unhide', label: 'Arată tot' },
      { type: 'separator' }, { role: 'quit', label: `Ieși din ${APP_NAME}` },
    ] }] : []),
    { label: 'Fișier', submenu: [
      { label: 'Deschide…', accelerator: 'CmdOrCtrl+O', click: send('open') },
      { label: 'Acasă', accelerator: 'CmdOrCtrl+Shift+H', click: send('home') },
      { type: 'separator' },
      { label: 'Salvează PDF semnat…', accelerator: 'CmdOrCtrl+S', click: send('save') },
      { type: 'separator' },
      { label: 'Semnătură nouă…', accelerator: 'CmdOrCtrl+Shift+N', click: send('signature') },
      { type: 'separator' },
      { label: 'Închide documentul', accelerator: 'CmdOrCtrl+W', click: send('closeTab') },
      isMac ? { role: 'close', label: 'Închide fereastra', accelerator: 'Cmd+Shift+W' } : { role: 'quit', label: 'Ieșire' },
    ] },
    { label: 'Editare', submenu: [
      { label: 'Anulează', accelerator: 'CmdOrCtrl+Z', click: undoRedo('undo') },
      { label: 'Refă', accelerator: isMac ? 'Cmd+Shift+Z' : 'Ctrl+Y', click: undoRedo('redo') },
      { type: 'separator' },
      { role: 'cut', label: 'Taie' }, { role: 'copy', label: 'Copiază' }, { role: 'paste', label: 'Lipește' },
      { role: 'selectAll', label: 'Selectează tot' },
    ] },
    { label: 'Vizualizare', submenu: [
      { label: 'Mărește', accelerator: 'CmdOrCtrl+=', click: send('zoomIn') },
      { label: 'Micșorează', accelerator: 'CmdOrCtrl+-', click: send('zoomOut') },
      { label: 'Potrivește pe lățime', accelerator: 'CmdOrCtrl+0', click: send('zoomFit') },
      { type: 'separator' },
      { label: 'Documentul următor', accelerator: 'Ctrl+Tab', click: send('nextTab') },
      { label: 'Documentul anterior', accelerator: 'Ctrl+Shift+Tab', click: send('prevTab') },
      { type: 'separator' },
      { role: 'togglefullscreen', label: 'Ecran complet' },
      ...(app.isPackaged ? [] : [{ role: 'toggleDevTools' }, { role: 'reload' }]),
    ] },
    { role: 'windowMenu', label: 'Fereastră' },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

app.whenReady().then(() => {
  loadRecents();
  app.setAboutPanelOptions({ applicationName: APP_NAME, applicationVersion: app.getVersion(), copyright: 'Semnează documente PDF local, fără internet.' });
  buildMenu();
  createWindow();
  app.on('activate', () => showWindow());
});
app.on('window-all-closed', () => { if (!isMac) app.quit(); });
