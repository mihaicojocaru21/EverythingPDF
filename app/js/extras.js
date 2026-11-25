'use strict';
/* EverythingPDF — home tools: Images to PDF, Batch (several PDFs at once), Compare two PDFs,
   and "Apply to other PDFs" (put the signatures/text/drawings of the open document on other PDFs). */
const Extras = (() => {
  function h(tag, props, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'style') el.style.cssText = v;
      else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
      else if (['value', 'checked', 'disabled', 'hidden', 'draggable'].includes(k)) el[k] = v;
      else el.setAttribute(k, v === true ? '' : v);
    }
    for (const c of kids.flat(3)) if (c != null && c !== false) el.append(c.nodeType ? c : document.createTextNode(String(c)));
    return el;
  }
  const ico = id => { const t = document.createElement('template'); t.innerHTML = icon(id); return t.content.firstChild; };
  function seg(options, value, onChange) {
    const wrap = h('div', { class: 'seg' });
    const draw = v => { wrap.innerHTML = ''; for (const [val, lab] of options) wrap.append(h('button', { class: val === v ? 'on' : '', onclick: () => { draw(val); onChange(val); } }, lab)); };
    draw(value); return wrap;
  }
  const ctl = (label, ...kids) => h('div', { class: 'ctl' }, h('div', { class: 'lab' }, label), ...kids);
  const base = n => n.replace(/\.[^.]+$/, '');
  const IMG_RE = /\.(jpe?g|png|webp|gif|bmp)$/i;

  async function pick(kind, multi) {
    if (desk) return desk.pickFiles(kind, multi);
    return new Promise(res => {
      const inp = h('input', { type: 'file', accept: kind === 'image' ? 'image/*' : 'application/pdf,.pdf' }); inp.multiple = multi;
      inp.onchange = async () => res(await Promise.all([...inp.files].map(async f => ({ name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) }))));
      inp.click();
    });
  }
  async function saveMany(files) {
    if (!files.length) return;
    if (files.length === 1) return saveBytes(files[0].name, files[0].bytes, 'pdf');
    if (desk) return desk.saveFiles(files);
    for (const f of files) await saveBytes(f.name, f.bytes, 'pdf');
  }

  /* ================= IMAGES → PDF ================= */
  let imgs = [], imgId = 0, imgOpts = { size: 'a4', margin: 'small' };
  async function addImages(files) {
    const ok = files.filter(f => IMG_RE.test(f.name));
    if (ok.length < files.length) toast('Only JPG, PNG, WEBP, GIF and BMP images can be added.', true);
    for (const f of ok) {
      const url = URL.createObjectURL(new Blob([f.bytes]));
      imgs.push({ id: ++imgId, name: f.name, bytes: f.bytes, url });
    }
    if (state.view === 'img2pdf') refreshHome(); else { if (state.doc && !onHome()) await goHome(); setView('img2pdf'); }
  }
  // the image upright (phone photos carry their rotation in EXIF), at most 3000 px, as JPEG on white
  async function decode(im) {
    const bmp = await createImageBitmap(new Blob([im.bytes]), { imageOrientation: 'from-image' });
    const k = Math.min(1, 3000 / Math.max(bmp.width, bmp.height));
    const cv = document.createElement('canvas'); cv.width = Math.round(bmp.width * k); cv.height = Math.round(bmp.height * k);
    const ctx = cv.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, cv.width, cv.height); ctx.drawImage(bmp, 0, 0, cv.width, cv.height); bmp.close();
    const jpg = new Uint8Array(await (await new Promise(r => cv.toBlob(r, 'image/jpeg', 0.9))).arrayBuffer());
    const out = { jpg, w: cv.width, h: cv.height }; cv.width = 0; return out;
  }
  async function imagesToPdf(list, o) {
    const pdf = await PDFLib.PDFDocument.create();
    const SIZES = { a4: [595.28, 841.89], letter: [612, 792] }, m = o.margin === 'small' ? 24 : 0;
    for (let i = 0; i < list.length; i++) {
      busy('Creating the PDF…', i / list.length);
      const d = await decode(list[i]), img = await pdf.embedJpg(d.jpg);
      let W, H;
      if (o.size === 'fit') { const k = 72 / 150; W = d.w * k + 2 * m; H = d.h * k + 2 * m; }
      else { [W, H] = SIZES[o.size]; if (d.w > d.h) [W, H] = [H, W]; }
      const page = pdf.addPage([W, H]);
      const sc = Math.min((W - 2 * m) / d.w, (H - 2 * m) / d.h), w = d.w * sc, hh = d.h * sc;
      page.drawImage(img, { x: (W - w) / 2, y: (H - hh) / 2, width: w, height: hh });
    }
    return pdf.save();
  }
  function drawImagesView(body, actions) {
    const add = async () => { const f = await pick('image', true); if (f.length) addImages(f); };
    if (!imgs.length) {
      body.append(h('div', { class: 'dropzone' }, h('h3', {}, 'Choose the images to turn into a PDF'),
        h('p', {}, 'Photos or scans of a BOL, receipt or any paper — JPG, PNG, WEBP. You can also drop them here. Each image becomes a page.'),
        h('button', { class: 'btn primary', onclick: add }, ico('image'), 'Choose Images')));
      return;
    }
    actions.append(h('button', { class: 'btn', onclick: add }, ico('plus'), 'Add'),
      h('button', { class: 'btn primary', onclick: async () => {
        try {
          const bytes = await imagesToPdf(imgs, imgOpts); idle();
          const name = base(imgs[0].name) + (imgs.length > 1 ? `-and-${imgs.length - 1}-more` : '') + '.pdf';
          imgs.forEach(i => URL.revokeObjectURL(i.url)); imgs = [];
          await openDocument({ name, bytes, isNew: true });
          toast('The PDF is ready. Check it and click Save.');
        } catch (e) { idle(); toast('Couldn’t create the PDF: ' + (e.message || e), true); }
      } }, ico('pdf'), `Create PDF (${imgs.length} ${imgs.length === 1 ? 'page' : 'pages'})`));
    body.append(h('div', { class: 'xopts' },
      ctl('Page size', seg([['a4', 'A4'], ['letter', 'Letter'], ['fit', 'Same as image']], imgOpts.size, v => imgOpts.size = v)),
      ctl('Margin', seg([['small', 'Small'], ['none', 'None']], imgOpts.margin, v => imgOpts.margin = v))));
    body.append(h('p', { class: 'muted', style: 'margin:14px 0' }, 'Drag the images to change the page order.'));
    const list = h('div', { class: 'mlist' });
    let dragId = null;
    imgs.forEach((m, idx) => {
      const card = h('div', { class: 'mcard', draggable: true },
        h('span', { class: 'order' }, String(idx + 1)),
        h('button', { class: 'iconbtn mx', title: 'Remove', onclick: () => { URL.revokeObjectURL(m.url); imgs = imgs.filter(x => x !== m); refreshHome(); } }, ico('x')),
        h('div', { class: 'othumb' }, h('img', { src: m.url, style: 'max-width:100%;max-height:100%;box-shadow:var(--page-shadow);image-orientation:from-image' })),
        h('div', { class: 'mname', title: m.name }, base(m.name)), h('div', { class: 'msub' }, fmtSize(m.bytes.length)));
      card.addEventListener('dragstart', e => { dragId = m.id; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', String(m.id)); });
      card.addEventListener('dragover', e => { if (dragId != null) { e.preventDefault(); e.stopPropagation(); } });
      card.addEventListener('drop', e => {
        if (dragId == null || dragId === m.id) return; e.preventDefault(); e.stopPropagation();
        const from = imgs.findIndex(x => x.id === dragId), [it] = imgs.splice(from, 1);
        const r = card.getBoundingClientRect(); imgs.splice(imgs.indexOf(m) + (e.clientX > r.left + r.width / 2 ? 1 : 0), 0, it);
        dragId = null; refreshHome();
      });
      list.append(card);
    });
    list.append(h('div', { class: 'mcard add', onclick: add }, ico('plus'), 'Add images'));
    body.append(list);
  }

  /* ================= BATCH: one action on many PDFs ================= */
  let batch = [], bo = { action: 'compress', level: 'medium', text: 'CONFIDENTIAL', pw: '', dir: 90 };
  const ACTIONS = [['compress', 'Compress'], ['numbers', 'Page numbers'], ['watermark', 'Watermark'], ['protect', 'Password'], ['rotate', 'Rotate']];
  const SUFFIX = { compress: 'compressed', numbers: 'numbered', watermark: 'watermarked', protect: 'protected', rotate: 'rotated' };
  async function runOne(bytes, n) {
    switch (bo.action) {
      case 'compress': return (await PDFOps.compress(bytes, bo.level)).bytes;
      case 'numbers': return PDFOps.addPageNumbers(bytes, { position: 'bc', format: 'n', start: 1, skipFirst: false, size: 10 });
      case 'watermark': await document.fonts.load('600 40px Inter'); return PDFOps.addWatermark(bytes, { kind: 'text', text: bo.text, color: '#888888', angle: 45, opacity: 0.18, scale: 0.8, layout: 'center', pages: null });
      case 'protect': return PDFOps.protect(bytes, { userPassword: bo.pw, allowPrint: true });
      case 'rotate': return PDFOps.rotatePages(bytes, Array.from({ length: n }, (_, i) => i), bo.dir);
    }
  }
  async function runBatch() {
    if (bo.action === 'protect' && bo.pw.length < 4) return toast('Choose a password of at least 4 characters.', true);
    if (bo.action === 'watermark' && !bo.text.trim()) return toast('Enter the watermark text.', true);
    const out = [], failed = [];
    try {
      for (let i = 0; i < batch.length; i++) {
        const f = batch[i]; busy(`${ACTIONS.find(a => a[0] === bo.action)[1]}: ${f.name}`, i / batch.length);
        try {
          if (await PDFOps.isEncrypted(f.bytes)) throw new Error('password-protected');
          const n = (await PDFOps.load(f.bytes)).getPageCount();
          out.push({ name: `${base(f.name)}-${SUFFIX[bo.action]}.pdf`, bytes: await runOne(f.bytes, n) });
        } catch (e) { failed.push(`${f.name} (${e.message || e})`); }
      }
      idle();
      if (out.length) await saveMany(out);
      toast(`${out.length} of ${batch.length} files done.` + (failed.length ? ` Skipped: ${failed.join(', ')}.` : ''), !!failed.length && !out.length);
    } finally { idle(); }
  }
  function fileRows(list, onRemove) {
    return h('div', { class: 'xfiles' }, list.map(f => h('div', { class: 'xfile' }, ico('pdf'), h('span', { class: 'xname', title: f.name }, f.name), h('small', { class: 'muted' }, fmtSize(f.bytes.length)),
      h('button', { class: 'iconbtn', title: 'Remove', onclick: () => onRemove(f) }, ico('x')))));
  }
  function drawBatchView(body, actions) {
    const add = async () => { const f = (await pick('pdf', true)).filter(x => /\.pdf$/i.test(x.name)); if (f.length) { batch.push(...f); refreshHome(); } };
    if (!batch.length) {
      body.append(h('div', { class: 'dropzone' }, h('h3', {}, 'Choose the PDFs to process'),
        h('p', {}, 'Compress, number, watermark, protect or rotate many PDFs in one go. Each file is saved as a new copy.'),
        h('button', { class: 'btn primary', onclick: add }, ico('layers'), 'Choose PDF Files')),
        h('p', { class: 'note', style: 'margin-top:14px' }, 'To sign many PDFs the same way: open one, place your signature, text or date, then use Tools → Apply to Other PDFs.'));
      return;
    }
    actions.append(h('button', { class: 'btn', onclick: add }, ico('plus'), 'Add'), h('button', { class: 'btn primary', onclick: runBatch }, ico('layers'), `Process ${batch.length} ${batch.length === 1 ? 'file' : 'files'}`));
    const opts = h('div', { class: 'xopts' });
    const drawOpts = () => {
      opts.innerHTML = '';
      opts.append(ctl('Action', seg(ACTIONS, bo.action, v => { bo.action = v; drawOpts(); })));
      if (bo.action === 'compress') opts.append(ctl('Level', seg([['low', 'Light'], ['medium', 'Medium'], ['high', 'Strong']], bo.level, v => bo.level = v)));
      if (bo.action === 'watermark') { const i = h('input', { class: 'input', value: bo.text }); i.oninput = () => bo.text = i.value; opts.append(ctl('Text', i)); }
      if (bo.action === 'protect') { const i = h('input', { class: 'input', type: 'password', value: bo.pw, placeholder: 'At least 4 characters' }); i.oninput = () => bo.pw = i.value; opts.append(ctl('Password for all files', i)); }
      if (bo.action === 'rotate') opts.append(ctl('Direction', seg([[90, 'Right'], [-90, 'Left'], [180, '180°']], bo.dir, v => bo.dir = v)));
      if (bo.action === 'numbers') opts.append(h('p', { class: 'muted' }, 'Page numbers at the bottom center of every page.'));
    };
    drawOpts();
    body.append(opts, fileRows(batch, f => { batch = batch.filter(x => x !== f); refreshHome(); }));
  }

  /* ================= APPLY TO OTHER PDFs (batch signing) ================= */
  async function applyToOthers() {
    if (!state.doc) return;
    const items = state.items.filter(i => i.type !== 'redact');
    if (!items.length) return toast('First place your signature, text, date or drawings on this document — they are then copied to the same spots on the other PDFs.', true);
    const files = (await pick('pdf', true)).filter(f => /\.pdf$/i.test(f.name));
    if (!files.length) return;
    const out = [], failed = [];
    try {
      for (let i = 0; i < files.length; i++) {
        busy(`Applying to ${files[i].name}…`, i / files.length);
        try {
          if (await PDFOps.isEncrypted(files[i].bytes)) throw new Error('password-protected');
          out.push({ name: base(files[i].name) + (items.some(x => x.type === 'image') ? '-signed.pdf' : '-edited.pdf'), bytes: await renderItemsInto(files[i].bytes, items) });
        } catch (e) { failed.push(`${files[i].name} (${e.message || e})`); }
      }
      idle();
      if (out.length) await saveMany(out);
      toast(`Applied to ${out.length} ${out.length === 1 ? 'file' : 'files'}.` + (failed.length ? ` Skipped: ${failed.join(', ')}.` : ''));
    } finally { idle(); }
  }

  /* ================= COMPARE two PDFs ================= */
  let cmp = { a: null, b: null, result: null };
  async function words(bytes) {
    const doc = await pdfjsLib.getDocument({ data: bytes.slice(), isEvalSupported: false }).promise.then(PdfText.fix);
    const pages = [], lines = [];
    for (let n = 1; n <= doc.numPages; n++) {
      const p = await doc.getPage(n), vp = p.getViewport({ scale: 1 }), tc = await p.getTextContent();
      pages.push({ page: p, w: vp.width, h: vp.height, vp });
      const items = tc.items.filter(t => t.str && t.str.trim()).map(t => {
        const m = pdfjsLib.Util.transform(vp.transform, t.transform);
        return { str: t.str, x: m[4], y: m[5], w: t.width, size: Math.hypot(m[2], m[3]), ff: tc.styles[t.fontName]?.fontFamily };
      }).sort((a, b) => a.y - b.y || a.x - b.x);
      const pl = [];
      for (const it of items) { const l = pl[pl.length - 1]; if (l && Math.abs(it.y - l.y) < Math.max(2, it.size * 0.5)) l.items.push(it); else pl.push({ y: it.y, items: [it] }); }
      for (const l of pl) {
        l.items.sort((a, b) => a.x - b.x);
        const ws = [];
        for (const it of l.items) {
          const cw = charWidths(it), chars = [...it.str]; let x = it.x, cur = null;
          chars.forEach((ch, k) => {
            if (/\s/.test(ch)) { cur = null; }
            else { if (!cur) { cur = { t: '', x, w: 0, y: it.y - it.size * 0.85, h: it.size * 1.1, page: n - 1 }; ws.push(cur); } cur.t += ch; cur.w = x + cw[k] - cur.x; }
            x += cw[k];
          });
        }
        if (ws.length) lines.push({ key: ws.map(w => w.t).join(' '), words: ws });
      }
    }
    return { doc, pages, lines };
  }
  // longest common subsequence of two lists, as aligned pairs
  function lcs(a, b, eq) {
    const n = a.length, m = b.length;
    if (n * m > 30e6) return null;
    const dp = new Uint32Array((n + 1) * (m + 1));
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--)
      dp[i * (m + 1) + j] = eq(a[i], b[j]) ? dp[(i + 1) * (m + 1) + j + 1] + 1 : Math.max(dp[(i + 1) * (m + 1) + j], dp[i * (m + 1) + j + 1]);
    const ops = []; let i = 0, j = 0;
    while (i < n && j < m) {
      if (eq(a[i], b[j])) { ops.push(['=', i++, j++]); }
      else if (dp[(i + 1) * (m + 1) + j] >= dp[i * (m + 1) + j + 1]) ops.push(['-', i++, -1]);
      else ops.push(['+', -1, j++]);
    }
    while (i < n) ops.push(['-', i++, -1]);
    while (j < m) ops.push(['+', -1, j++]);
    return ops;
  }
  function diff(A, B) {
    const norm = s => s.toLowerCase();
    const ops = lcs(A.lines, B.lines, (x, y) => norm(x.key) === norm(y.key)) || [];
    const changes = [];
    let delL = [], insL = [];
    const flush = () => {
      if (!delL.length && !insL.length) return;
      const dw = delL.flatMap(l => l.words), iw = insL.flatMap(l => l.words);
      const wops = lcs(dw, iw, (x, y) => x.t === y.t) || [...dw.map((_, i) => ['-', i, -1]), ...iw.map((_, j) => ['+', -1, j])];
      // group the changed words into hunks: consecutive removed/added words
      let cur = null;
      for (const [o, i, j] of wops) {
        if (o === '=') { if (cur) { changes.push(cur); cur = null; } continue; }
        cur = cur || { del: [], ins: [] };
        if (o === '-') cur.del.push(dw[i]); else cur.ins.push(iw[j]);
      }
      if (cur) changes.push(cur);
      delL = []; insL = [];
    };
    for (const [o, i, j] of ops) {
      if (o === '=') flush();
      else if (o === '-') delL.push(A.lines[i]); else insL.push(B.lines[j]);
    }
    flush();
    return changes;
  }
  async function runCompare() {
    if (!cmp.a || !cmp.b) return;
    busy('Comparing…');
    try {
      cmp.A?.doc.destroy(); cmp.B?.doc.destroy();
      cmp.A = await words(cmp.a.bytes); cmp.B = await words(cmp.b.bytes);
      cmp.result = diff(cmp.A, cmp.B);
    } catch (e) { toast('Couldn’t compare: ' + (e.message || e), true); cmp.result = null; }
    finally { idle(); }
    refreshHome();
  }
  async function renderCol(col, D, marks, cls) {
    const width = Math.max(240, col.clientWidth - 8);
    for (let n = 0; n < D.pages.length; n++) {
      const pg = D.pages[n], k = width / pg.w, dpr = window.devicePixelRatio || 1;
      const box = h('div', { class: 'cmppage', style: `width:${width}px;height:${pg.h * k}px` });
      box.append(h('span', { class: 'cmpnum' }, `Page ${n + 1}`));
      col.append(box);
      const vp = pg.page.getViewport({ scale: k * dpr }), cv = document.createElement('canvas');
      cv.width = Math.floor(vp.width); cv.height = Math.floor(vp.height); cv.style.width = '100%';
      box.prepend(cv);
      for (const m of marks.filter(m => m.w.page === n)) {
        box.append(h('i', { class: 'cmpmark ' + cls, 'data-c': m.c, style: `left:${m.w.x * k - 1}px;top:${m.w.y * k}px;width:${m.w.w * k + 2}px;height:${m.w.h * k}px` }));
      }
      await pg.page.render({ canvasContext: cv.getContext('2d', { alpha: false }), viewport: vp }).promise;
    }
  }
  function drawCompareView(body, actions) {
    const slot = (key, label) => {
      const f = cmp[key];
      return h('div', { class: 'cmpslot' + (f ? ' on' : '') },
        h('div', { class: 'lab' }, label),
        f ? h('div', { class: 'xfile' }, ico('pdf'), h('span', { class: 'xname', title: f.name }, f.name), h('button', { class: 'iconbtn', title: 'Remove', onclick: () => { cmp[key] = null; cmp.result = null; refreshHome(); } }, ico('x')))
          : h('button', { class: 'btn', onclick: async () => { const [x] = await pick('pdf', false); if (x) { cmp[key] = x; cmp.result = null; if (cmp.a && cmp.b) runCompare(); else refreshHome(); } } }, ico('plus'), 'Choose PDF'));
    };
    body.append(h('div', { class: 'cmpslots' }, slot('a', 'Original'), slot('b', 'New version')));
    if (!cmp.result) {
      body.append(h('p', { class: 'note', style: 'margin-top:14px' }, 'Shows the words that were removed (red, in the original) and added (green, in the new version) — for example a changed rate or date on a new rate confirmation. Works on PDFs that have text; run Recognize Text (OCR) first on scans.'));
      return;
    }
    const ch = cmp.result;
    actions.append(h('button', { class: 'btn', onclick: () => { cmp = { a: null, b: null, result: null }; refreshHome(); } }, 'New Comparison'));
    const quote = ws => ws.map(w => w.t).join(' ');
    const list = h('div', { class: 'cmplist' }, h('b', {}, ch.length ? `${ch.length} ${ch.length === 1 ? 'difference' : 'differences'}` : 'No differences in the text'));
    ch.forEach((c, i) => {
      const pgN = (c.del[0] || c.ins[0]).page + 1;
      list.append(h('button', { class: 'cmpitem', onclick: () => reveal(i) }, h('small', { class: 'muted' }, `Page ${pgN}`),
        c.del.length ? h('span', { class: 'cdel' }, quote(c.del).slice(0, 120)) : null,
        c.del.length && c.ins.length ? ' → ' : null,
        c.ins.length ? h('span', { class: 'cins' }, quote(c.ins).slice(0, 120)) : null));
    });
    const colA = h('div', { class: 'cmpcol' }), colB = h('div', { class: 'cmpcol' });
    body.append(list, h('div', { class: 'cmpcols' }, h('div', {}, h('div', { class: 'lab' }, cmp.a.name), colA), h('div', {}, h('div', { class: 'lab' }, cmp.b.name), colB)));
    const reveal = i => {
      for (const col of [colA, colB]) {
        col.querySelectorAll('.cmpmark.cur').forEach(m => m.classList.remove('cur'));
        const m = [...col.querySelectorAll(`.cmpmark[data-c="${i}"]`)];
        m.forEach(x => x.classList.add('cur'));
        if (m[0]) col.scrollTo({ top: m[0].offsetTop + m[0].parentElement.offsetTop - col.clientHeight / 3, behavior: 'smooth' });
      }
    };
    requestAnimationFrame(async () => {
      await renderCol(colA, cmp.A, ch.flatMap((c, i) => c.del.map(w => ({ w, c: i }))), 'del');
      await renderCol(colB, cmp.B, ch.flatMap((c, i) => c.ins.map(w => ({ w, c: i }))), 'ins');
    });
  }

  return { _runOne: (b, n, o) => { Object.assign(bo, o); return runOne(b, n); }, drawImagesView, drawBatchView, drawCompareView, addImages, applyToOthers, imagesToPdf, diff, words, IMG_RE, _cmp: () => cmp, _batch: () => batch, runCompare, setCompare: (a, b) => { cmp = { a, b, result: null }; return runCompare(); } };
})();
