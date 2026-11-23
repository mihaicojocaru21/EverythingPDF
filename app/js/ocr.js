'use strict';
/* EverythingPDF — text recognition (OCR) for scanned pages, fully offline (Tesseract, Romanian model — also reads English).
   Results live in state.ocr: Map(pageIndex → { lines: [{ x0, y0, x1, y1, words: [{ text, x0, y0, x1, y1 }] }] })
   in visual page points (top-left origin), and are used for text selection, search/redaction, text size
   suggestions, Word export and the invisible text layer written into saved PDFs. */
const OCR = (() => {
  const AUTO_LIMIT = 25;                 // scanned pages recognized automatically; more → the user starts it
  let workerP = null, runId = 0, running = false;

  function getWorker() {
    if (!workerP) {
      const base = new URL('vendor/ocr/', location.href).href;
      workerP = Tesseract.createWorker('ron', 1,   // the Romanian model also reads English very well, and keeps ă â î ș ț
        {
        workerPath: base + 'worker.min.js', corePath: base + 'core', langPath: base + 'lang',
        gzip: true, cacheMethod: 'none', workerBlobURL: false,
      }).catch(e => { workerP = null; throw e; });
    }
    return workerP;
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

  async function recognize(p) {
    const k = Math.min(4, 2800 / Math.max(p.w, p.h)), vp = p.page.getViewport({ scale: k });
    const c = document.createElement('canvas'); c.width = Math.ceil(vp.width); c.height = Math.ceil(vp.height);
    const g = c.getContext('2d', { alpha: false }); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
    await p.page.render({ canvasContext: g, viewport: vp }).promise;
    const w = await getWorker();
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
    const id = ++runId, doc = state.doc; running = true;
    let done = 0;
    try {
      chip(`Se pregătește recunoașterea textului…`, { busy: true });
      for (const i of indices) {
        if (id !== runId || state.doc !== doc) return;
        chip(`Recunosc textul… ${done + 1}/${indices.length}`, { busy: true, title: 'Paginile scanate devin text pe care îl poți selecta, căuta și exporta' });
        const p = state.pages[i]; if (!p) continue;
        const res = await recognize(p);
        if (id !== runId || state.doc !== doc) return;
        state.ocr.set(i, res);
        applyToPage(i);
        done++;
      }
      const words = [...state.ocr.values()].reduce((a, r) => a + r.lines.reduce((b, l) => b + l.words.length, 0), 0);
      chip(words ? `Text recunoscut · ${indices.length} ${indices.length === 1 ? 'pagină' : 'pagini'}` : 'Nu am găsit text în paginile scanate', { title: 'Poți selecta, copia și căuta textul; se salvează și în PDF.' });
      setTimeout(() => { if (id === runId) chip(null); }, 6000);
      if (typeof Tools !== 'undefined') Tools.afterReload();
      if (typeof Nav !== 'undefined') Nav.refresh();
    } catch (e) {
      console.error(e);
      if (id === runId) chip('Recunoașterea textului nu a reușit — încearcă din nou', { action: () => start(true) });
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
    if (!todo.length) { if (force) toast('Documentul are deja text, nu e nevoie de recunoaștere.'); return; }
    if (todo.length > AUTO_LIMIT && !force) {
      chip(`${todo.length} pagini scanate · Recunoaște textul`, { action: () => run(todo), title: 'Pornește recunoașterea textului (OCR)' });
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
