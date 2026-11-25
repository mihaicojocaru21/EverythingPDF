'use strict';
/* EverythingPDF — text recognition (OCR) for scanned pages, fully offline (Tesseract, Romanian model — also reads English).
   Results live in state.ocr: Map(pageIndex → { lines: [{ x0, y0, x1, y1, words: [{ text, x0, y0, x1, y1 }] }] })
   in visual page points (top-left origin), and are used for text selection, search/redaction, text size
   suggestions, Word export and the invisible text layer written into saved PDFs. */
const OCR = (() => {
  const AUTO_LIMIT = 40;                 // scanned pages recognized automatically; more → the user starts it
  // Pages are recognized in parallel, one Tesseract worker per CPU core we can spare (max 4).
  const MAX_WORKERS = Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 4) - 2));
  const workers = [];                    // promises of ready workers
  let runId = 0, running = false;

  function getWorker(n) {
    if (!workers[n]) {
      const base = new URL('vendor/ocr/', location.href).href;
      workers[n] = Tesseract.createWorker('ron', 1,   // the Romanian model also reads English very well, and keeps ă â î ș ț
        {
        workerPath: base + 'worker.min.js', corePath: base + 'core', langPath: base + 'lang',
        gzip: true, cacheMethod: 'none', workerBlobURL: false,
      }).catch(e => { workers[n] = null; throw e; });
    }
    return workers[n];
  }

  /* ---------- results are remembered per document (by content), so reopening a scan is instant ---------- */
  const DB = 'everythingpdf-ocr', STORE = 'docs', KEEP = 60;
  let dbP = null;
  const db = () => dbP || (dbP = new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  }).catch(() => null));
  const tx = async (mode, fn) => { const d = await db(); if (!d) return null; return new Promise(res => { const t = d.transaction(STORE, mode), r = fn(t.objectStore(STORE)); t.oncomplete = () => res(r?.result ?? null); t.onerror = t.onabort = () => res(null); }); };
  async function docKey(bytes) {
    const h = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
    return [...h.slice(0, 16)].map(b => b.toString(16).padStart(2, '0')).join('');
  }
  const loadCache = key => tx('readonly', s => s.get(key));
  async function saveCache(key, pages) {
    await tx('readwrite', s => s.put({ at: Date.now(), pages }, key));
    const all = await tx('readonly', s => s.getAllKeys());                 // keep only the most recent documents
    if (all && all.length > KEEP) {
      const rows = await Promise.all(all.map(async k => [k, (await tx('readonly', s => s.get(k)))?.at || 0]));
      rows.sort((a, b) => a[1] - b[1]);
      for (const [k] of rows.slice(0, rows.length - KEEP)) await tx('readwrite', s => s.delete(k));
    }
  }

  // typical OCR slips: "@" read as "(Q", "(a)", "©"… inside something that is clearly an e-mail address
  const fixWord = t => t.replace(/^([\w.+-]+)(?:\(Q|\(a\)|\(@\)|\(G|©|®|\(9)([\w-]+(?:\.[\w-]+)*\.[A-Za-z]{2,})([.,;:]?)$/, '$1@$2$3');

  async function pageHasText(p) {
    const tc = await p.page.getTextContent();
    return tc.items.reduce((a, t) => a + (t.str || '').trim().length, 0) >= 12;
  }
  // a scan is an image: a page without text and without images is simply blank, nothing to recognize
  async function pageHasImage(p) {
    const O = pdfjsLib.OPS, img = new Set([O.paintImageXObject, O.paintInlineImageXObject, O.paintImageXObjectRepeat, O.paintJpegXObject, O.paintImageMaskXObject].filter(x => x != null));
    try { return (await p.page.getOperatorList()).fnArray.some(f => img.has(f)); } catch { return true; }
  }

  async function recognize(p, n = 0) {
    const k = Math.min(4, 2800 / Math.max(p.w, p.h)), vp = p.page.getViewport({ scale: k });
    const c = document.createElement('canvas'); c.width = Math.ceil(vp.width); c.height = Math.ceil(vp.height);
    const g = c.getContext('2d', { alpha: false }); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
    await p.page.render({ canvasContext: g, viewport: vp }).promise;
    const w = await getWorker(n);
    const { data } = await w.recognize(c, {}, { text: false, blocks: true });
    c.width = 0;
    const lines = [];
    for (const b of data.blocks || []) for (const par of b.paragraphs || []) for (const ln of par.lines || []) {
      const words = (ln.words || []).filter(wd => wd.text.trim() && wd.confidence > 25)
        .map(wd => ({ text: fixWord(wd.text.trim()), x0: wd.bbox.x0 / k, y0: wd.bbox.y0 / k, x1: wd.bbox.x1 / k, y1: wd.bbox.y1 / k }));
      if (!words.length) continue;
      lines.push({ words, x0: Math.min(...words.map(x => x.x0)), y0: Math.min(...words.map(x => x.y0)), x1: Math.max(...words.map(x => x.x1)), y1: Math.max(...words.map(x => x.y1)) });
    }
    return { lines };
  }

  /* ---------- status chip in the toolbar ---------- */
  function chip(text, { busy = false, action = null, title = '' } = {}) {
    const el = $('#ocrChip');
    if (!text) { el.hidden = true; return; }
    el.hidden = false; el.classList.toggle('busy', busy); el.classList.toggle('clickable', !!action);
    el.querySelector('span').textContent = text; el.title = title;
    el.onclick = action;
  }

  /* ---------- run ---------- */
  async function run(indices) {
    const id = ++runId, doc = state.doc, bytes = state.bytes; running = true;
    let done = 0;
    const stale = () => id !== runId || state.doc !== doc;
    try {
      // a scan seen before: reuse its recognized text instead of reading it again
      const key = await docKey(bytes).catch(() => null), cached = key && (await loadCache(key))?.pages;
      if (stale()) return;
      if (cached) for (const i of indices) if (cached[i]) { state.ocr.set(i, cached[i]); applyToPage(i); done++; }
      // the page on screen first, then the ones around it
      const here = (parseInt($('#pageIn').value, 10) || 1) - 1;
      const queue = indices.filter(i => !state.ocr.has(i)).sort((a, b) => Math.abs(a - here) - Math.abs(b - here) || a - b);
      const total = indices.length;
      const label = () => chip(`Recognizing text… ${Math.min(done + 1, total)}/${total}`, { busy: true, title: 'Scanned pages become text you can select, search and export' });
      if (queue.length) { chip('Preparing text recognition…', { busy: true }); getWorker(0); }
      const lane = async n => {
        // the first worker loads alone, so the page on screen is ready as soon as possible; the others join right after
        if (n > 0) { try { await getWorker(0); } catch {} }
        while (queue.length && !stale()) {
          const i = queue.shift(), p = state.pages[i]; if (!p) continue;
          const res = await recognize(p, n);
          if (stale()) return;
          state.ocr.set(i, res); applyToPage(i); done++; label();
        }
      };
      if (queue.length) { label(); await Promise.all(Array.from({ length: Math.min(MAX_WORKERS, queue.length) }, (_, n) => lane(n))); }
      if (stale()) return;
      if (key) saveCache(key, Object.fromEntries([...state.ocr].filter(([i]) => indices.includes(i)))).catch(() => {});
      const words = [...state.ocr.values()].reduce((a, r) => a + r.lines.reduce((b, l) => b + l.words.length, 0), 0);
      chip(words ? `Text recognized · ${indices.length} ${indices.length === 1 ? 'page' : 'pages'}` : 'No text found on the scanned pages', { title: 'You can select, copy and search the text; it’s also saved in the PDF.' });
      setTimeout(() => { if (id === runId) chip(null); }, 6000);
      if (typeof Tools !== 'undefined') Tools.afterReload();
      if (typeof Nav !== 'undefined') Nav.refresh();
      if (typeof Search !== 'undefined') Search.refresh();
    } catch (e) {
      console.error(e);
      if (id === runId) chip('Text recognition failed — try again', { action: () => start(true) });
    } finally { if (id === runId) running = false; }
  }

  // Called after a document (or a new version of it) is shown.
  async function start(force = false) {
    if (!state.doc) return;
    const doc = state.doc, id = runId;
    const todo = [];
    for (let i = 0; i < state.pages.length; i++) {
      if (state.ocr.has(i)) { applyToPage(i); continue; }
      try { if (!(await pageHasText(state.pages[i])) && (force || await pageHasImage(state.pages[i]))) todo.push(i); } catch {}
      if (state.doc !== doc || id !== runId) return;
    }
    if (!todo.length) { if (force) toast('The document already has text; no recognition needed.'); return; }
    if (todo.length > AUTO_LIMIT && !force) {
      chip(`${todo.length} scanned pages · Recognize text`, { action: () => run(todo), title: 'Start text recognition (OCR)' });
      return;
    }
    run(todo);
  }
  function reset() { runId++; running = false; chip(null); }

  /* ---------- after OCR: text layer, size hints ---------- */
  function applyToPage(i) {
    const p = state.pages[i], r = state.ocr.get(i); if (!p || !r) return;
    p.textSizes = r.lines.map(l => ({ y: l.y1, size: Math.max(4, (l.y1 - l.y0) * 0.9) }));
    renderLayer(p, r);
  }
  function renderLayer(p, r) {
    p.el.querySelector('.textLayer')?.remove();
    const tl = document.createElement('div'); tl.className = 'textLayer ocrLayer';
    const s = state.scale;
    for (const l of r.lines) {
      l.words.forEach((wd, j) => {
        const next = l.words[j + 1], h = Math.max(4, wd.y1 - wd.y0);
        const span = document.createElement('span');
        span.textContent = wd.text + (next ? ' ' : '');
        span.style.left = (wd.x0 / p.w * 100) + '%'; span.style.top = (wd.y0 / p.h * 100) + '%';
        span.style.fontSize = `calc(var(--scale-factor) * ${h.toFixed(2)}px)`;
        span.style.fontFamily = 'sans-serif';
        span.dataset.w = ((next ? next.x0 : wd.x1) - wd.x0).toFixed(2);
        tl.append(span);
      });
      tl.append(document.createElement('br'));
    }
    p.el.insertBefore(tl, p.layer);
    // stretch each word to its real width (proportions stay right at every zoom level)
    requestAnimationFrame(() => {
      for (const sp of tl.querySelectorAll('span')) {
        const wpx = sp.getBoundingClientRect().width;
        if (wpx > 0) sp.style.transform = `scaleX(${(+sp.dataset.w * s / wpx).toFixed(4)})`;
      }
    });
  }

  /* ---------- text items for search/redaction (same shape as pdf.js items) ---------- */
  function searchItems(i) {
    const r = state.ocr.get(i); if (!r) return null;
    return r.lines.flatMap(l => l.words.map(wd => ({ str: wd.text, x: wd.x0, y: wd.y1, w: wd.x1 - wd.x0, size: Math.max(4, (wd.y1 - wd.y0) / 1.1) })));
  }

  return { start, reset, run, applyToPage, searchItems, isRunning: () => running };
})();
