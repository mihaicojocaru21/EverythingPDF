'use strict';
/* EverythingPDF — Print window with a preview of every page (signatures, text and drawings included),
   printer, copies, pages, color and orientation. Prints straight to the chosen printer; "System Dialog…" opens the
   operating system's own print dialog for advanced printer settings. */
const PrintUI = (() => {
  let cur = null;     // { doc, wrap, imgs: [url], sizes: [{w,h}], opts }

  function el(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function seg(options, value, onChange) {
    const w = el('div', 'seg');
    const draw = v => { w.innerHTML = ''; for (const [val, lab] of options) { const b = el('button', val === v ? 'on' : '', lab); b.onclick = () => { draw(val); onChange(val); }; w.append(b); } };
    draw(value); return w;
  }
  async function renderPage(doc, n, dpi, type = 'image/jpeg') {
    const pg = await doc.getPage(n), v1 = pg.getViewport({ scale: 1 });
    const k = Math.min(dpi / 72, Math.sqrt(16e6 / (v1.width * v1.height)));
    const vp = pg.getViewport({ scale: k }), cv = document.createElement('canvas');
    cv.width = Math.floor(vp.width); cv.height = Math.floor(vp.height);
    await pg.render({ canvasContext: cv.getContext('2d', { alpha: false }), viewport: vp, intent: 'print' }).promise;
    const blob = await new Promise(r => cv.toBlob(r, type, 0.92)); cv.width = 0;
    return { blob, w: v1.width, h: v1.height };
  }

  function close() {
    if (!cur) return;
    cur.alive = false; cur.wrap.remove(); cur.imgs.forEach(u => u && URL.revokeObjectURL(u)); cur.doc?.destroy(); cur = null;
    document.removeEventListener('keydown', onKey, true);
  }
  function onKey(e) {
    if (!cur) return;
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
    if (e.key === 'Enter' && !['TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) { e.preventDefault(); e.stopPropagation(); cur.go?.(); }
  }

  async function open() {
    if (!state.doc) return;
    if (!desk?.printPages) return printPdf.system();          // browser: the browser's own dialog
    const ed = document.activeElement; if (ed?.isContentEditable) { ed.blur(); await nextFrame(); }
    close();
    busy('Preparing the preview…');
    let doc;
    try { doc = await pdfjsLib.getDocument({ data: await buildOutput({ protect: false }), isEvalSupported: false }).promise; }
    catch (e) { idle(); toast('Couldn’t prepare the document: ' + (e.message || e), true); return; }
    idle();
    const n = doc.numPages, here = currentPageIndex() + 1;
    const o = { printer: '', copies: 1, pages: 'all', range: '', color: store.get('print.color', true), orient: 'auto' };
    cur = { doc, imgs: new Array(n), sizes: new Array(n), alive: true, opts: o };

    // ---- layout ----
    const wrap = el('div', 'printwrap'), card = el('div', 'printcard'); wrap.append(card); cur.wrap = wrap;
    const prev = el('div', 'pprev'), side = el('div', 'popts');
    card.append(prev, side);
    wrap.addEventListener('pointerdown', e => { if (e.target === wrap) close(); });
    const h = el('h3', null, 'Print'), info = el('div', 'pinfo');
    const row = (label, ctl) => { const r = el('div', 'prow'); r.append(el('div', 'lab', label), ctl); return r; };

    const printerSel = el('select', 'input'); printerSel.disabled = true; printerSel.append(new Option('Loading printers…', ''));
    const copies = el('input', 'input'); copies.type = 'number'; copies.min = 1; copies.max = 99; copies.value = 1;
    copies.oninput = () => { o.copies = Math.max(1, Math.min(99, +copies.value || 1)); summary(); };
    const range = el('input', 'input prange'); range.placeholder = 'e.g. 1-3, 5'; range.hidden = true;
    range.oninput = () => { o.range = range.value; mark(); };
    const pagesSeg = seg([['all', 'All'], ['current', `Current (${here})`], ['custom', 'Custom']], o.pages, v => { o.pages = v; range.hidden = v !== 'custom'; if (v === 'custom') range.focus(); mark(); });
    const colorSeg = seg([[true, 'Color'], [false, 'Black & white']], o.color, v => { o.color = v; store.set('print.color', v); prev.classList.toggle('bw', !v); });
    const orientSeg = seg([['auto', 'Auto'], ['portrait', 'Portrait'], ['landscape', 'Landscape']], o.orient, v => { o.orient = v; sheets(); });
    const pagesBox = el('div', 'pstack'); pagesBox.append(pagesSeg, range);
    const err = el('div', 'perr');
    const btns = el('div', 'pbtns');
    const sys = el('button', 'btn ghost', 'System Dialog…'); sys.title = 'The operating system’s print dialog, for advanced printer settings';
    const cancel = el('button', 'btn', 'Cancel'), go = el('button', 'btn primary', 'Print');
    btns.append(sys, el('span', 'spacer'), cancel, go);
    side.append(h, info, row('Printer', printerSel), row('Copies', copies), row('Pages', pagesBox), row('Color', colorSeg), row('Orientation', orientSeg), err, btns);
    document.body.append(wrap);
    prev.classList.toggle('bw', !o.color);
    document.addEventListener('keydown', onKey, true);
    cancel.onclick = close;
    sys.onclick = () => { close(); printPdf.system(); };

    // ---- printers ----
    desk.printers().then(list => {
      if (!cur) return;
      printerSel.innerHTML = '';
      if (!list.length) { printerSel.append(new Option('No printers found', '')); cur.noPrinters = true; go.disabled = true; err.textContent = 'No printer is set up on this computer. Add one in your system settings, or use System Dialog… to save as PDF.'; return; }
      const last = store.get('print.printer', '');
      for (const p of list) printerSel.append(new Option(p.label + (p.isDefault ? ' (default)' : ''), p.name));
      printerSel.value = list.some(p => p.name === last) ? last : (list.find(p => p.isDefault) || list[0]).name;
      o.printer = printerSel.value; printerSel.disabled = false;
    });
    printerSel.onchange = () => { o.printer = printerSel.value; store.set('print.printer', o.printer); };

    // ---- preview: a sheet per page, filled in as pages render ----
    const sheetEls = [];
    for (let i = 0; i < n; i++) {
      const s = el('div', 'psheet'), img = el('img'); img.alt = `Page ${i + 1}`; s.append(img, el('span', 'pnum', `Page ${i + 1}`));
      s.onclick = () => { if (o.pages !== 'custom') { o.pages = 'custom'; pagesSeg.querySelectorAll('button')[2].click(); } toggleInRange(i + 1); };
      prev.append(s); sheetEls.push(s);
    }
    function landscapeFor(i) {
      if (o.orient !== 'auto') return o.orient === 'landscape';
      const known = cur.sizes.filter(Boolean); const land = known.filter(z => z.w > z.h).length;
      return known.length ? land > known.length / 2 : false;
    }
    function sheets() {
      for (let i = 0; i < n; i++) sheetEls[i].classList.toggle('land', landscapeFor(i));
    }
    function selected() {
      if (o.pages === 'all') return Array.from({ length: n }, (_, i) => i + 1);
      if (o.pages === 'current') return [here];
      return [...new Set(PDFOps.parseRanges(o.range, n).flatMap(PDFOps.rangeToList))].sort((a, b) => a - b).map(i => i + 1);
    }
    function toggleInRange(p) {
      let list = []; try { list = selected(); } catch {}
      list = list.includes(p) ? list.filter(x => x !== p) : [...list, p].sort((a, b) => a - b);
      // back to a compact range text: 1-3, 5
      const parts = []; for (let i = 0; i < list.length; i++) { let j = i; while (j + 1 < list.length && list[j + 1] === list[j] + 1) j++; parts.push(i === j ? `${list[i]}` : `${list[i]}-${list[j]}`); i = j; }
      range.value = o.range = parts.join(', '); mark();
    }
    function mark() {
      let list = null; err.textContent = '';
      try { list = selected(); } catch (e) { if (o.range.trim()) err.textContent = e.message; list = []; }
      sheetEls.forEach((s, i) => s.classList.toggle('off', !list.includes(i + 1)));
      go.disabled = !list.length || cur.noPrinters;
      summary(list);
    }
    function summary(list) {
      try { list = list || selected(); } catch { list = []; }
      info.textContent = `${list.length} of ${n} ${n === 1 ? 'page' : 'pages'}` + (o.copies > 1 ? ` · ${o.copies} copies` : '');
    }
    mark();
    (async () => {
      for (let i = 0; i < n && cur?.alive; i++) {
        try {
          const r = await renderPage(doc, i + 1, 72);
          if (!cur?.alive) return;
          cur.sizes[i] = { w: r.w, h: r.h }; cur.imgs[i] = URL.createObjectURL(r.blob);
          sheetEls[i].querySelector('img').src = cur.imgs[i]; sheetEls[i].classList.add('ready');
          sheets();
        } catch {}
      }
    })();
    sheetEls[here - 1]?.scrollIntoView({ block: 'center' });

    // ---- print ----
    cur.go = go.onclick = async () => {
      if (go.disabled) return;
      let list; try { list = selected(); } catch (e) { err.textContent = e.message; return; }
      const opts = { deviceName: o.printer, copies: o.copies, color: o.color, landscape: landscapeFor(0) };
      go.disabled = true; go.textContent = 'Printing…';
      try {
        const pages = [];
        for (let k = 0; k < list.length; k++) {
          busy(`Preparing page ${k + 1} of ${list.length}…`, k / list.length);
          const r = await renderPage(doc, list[k], 200);
          pages.push(new Uint8Array(await r.blob.arrayBuffer()));
        }
        busy('Sending to the printer…');
        const res = await desk.printPages(pages, opts);
        idle();
        if (res?.ok) { close(); toast(`Sent ${list.length} ${list.length === 1 ? 'page' : 'pages'} to ${printerSel.selectedOptions[0]?.textContent.replace(/ \(default\)$/, '')}.`); }
        else { go.disabled = false; go.textContent = 'Print'; err.textContent = res?.reason === 'cancelled' ? 'Printing was cancelled.' : 'The printer didn’t accept the job. Check that it’s on and connected, or try System Dialog….'; }
      } catch (e) { idle(); go.disabled = false; go.textContent = 'Print'; err.textContent = 'Couldn’t print: ' + (e.message || e); }
    };
    setTimeout(() => go.focus(), 0);
  }
  return { open, close, isOpen: () => !!cur };
})();
