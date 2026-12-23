'use strict';
/* EverythingPDF — tools UI: side panels, page organizer, merge, Word → PDF, menus, tool grid. */
const Tools = (() => {
  /* ---------------- helpers ---------------- */
  function h(tag, props, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'html') el.innerHTML = v;
      else if (k === 'style') el.style.cssText = v;
      else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
      else if (['value', 'checked', 'disabled', 'hidden', 'draggable'].includes(k)) el[k] = v;
      else el.setAttribute(k, v === true ? '' : v);
    }
    for (const c of kids.flat(3)) if (c != null && c !== false) el.append(c.nodeType ? c : document.createTextNode(String(c)));
    return el;
  }
  const ico = id => { const t = document.createElement('template'); t.innerHTML = icon(id); return t.content.firstChild; };
  const ctl = (label, ...kids) => h('div', { class: 'ctl' }, h('div', { class: 'lab' }, label), ...kids);
  const note = (text, kind = '') => h('div', { class: 'note ' + kind }, text);
  function seg(options, value, onChange) {
    const wrap = h('div', { class: 'seg' });
    const draw = v => { wrap.innerHTML = ''; for (const [val, lab] of options) wrap.append(h('button', { class: val === v ? 'on' : '', onclick: () => { draw(val); onChange(val); } }, lab)); };
    draw(value); return wrap;
  }
  const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
  const baseName = () => state.name.replace(/\.(pdf|docx?|odt|rtf)$/i, '');
  const currentPage = () => clamp((parseInt($('#pageIn').value, 10) || 1) - 1, 0, state.pages.length - 1);
  const median = a => { const s = [...a].sort((x, y) => x - y); return s[s.length >> 1] || 0; };
  const safeName = s => s.replace(/[\\/:*?"<>|\n\r]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);

  /* ---------------- menus ---------------- */
  let menuAnchor = null;
  function showMenu(anchor, entries) {
    anchor = Toolbar.anchor(anchor);
    const m = $('#menu');
    if (m.classList.contains('show') && menuAnchor === anchor) return closeMenu();
    m.innerHTML = ''; menuAnchor = anchor;
    for (const e of entries) {
      if (e === '-') m.append(h('div', { class: 'msep' }));
      else if (e.head) m.append(h('div', { class: 'mhead' }, e.head));
      else m.append(h('button', { onclick: () => { closeMenu(); e.action(); } }, e.icon ? ico(e.icon) : null, h('span', {}, e.label), e.kbd ? h('span', { class: 'kbd' }, e.kbd) : null));
    }
    m.classList.add('show');
    const r = anchor.getBoundingClientRect();
    m.style.left = Math.max(8, Math.min(r.left, innerWidth - m.offsetWidth - 8)) + 'px'; m.style.top = r.bottom + 6 + 'px';
    m.style.setProperty('--ox', r.left + r.width / 2 - m.offsetLeft + 'px');
  }
  function closeMenu() { $('#menu').classList.remove('show'); menuAnchor = null; }
  document.addEventListener('pointerdown', e => { if (!e.target.closest('#menu') && !e.target.closest('[data-menu]')) closeMenu(); });

  /* ---------------- side panel framework ---------------- */
  let panel = null, previewSeq = 0;
  const TOOL_BUTTON = { toc: 'tocBtn', crop: 'moreBtn', redact: 'moreBtn', pages: 'pagesBtn', numbers: 'moreBtn', watermark: 'moreBtn', protect: 'moreBtn', compress: 'moreBtn', split: 'moreBtn', word: 'moreBtn' };
  function setToolActive(name) {
    $$('#toolbar .tbtn').forEach(b => b.classList.remove('on'));
    if (name && TOOL_BUTTON[name]) Toolbar.anchor($('#tb-' + name) || $('#' + TOOL_BUTTON[name])).classList.add('on');
  }
  function openPanel(name) {
    if (!state.doc) return;
    if (panel?.name === name) return closePanel();
    if (state.encrypted && !['word', 'toc'].includes(name)) { toast('The author restricted this document, so it can’t be modified.', true); return; }
    closeOrganizer(); closePanel(); stopPlacing(); closePop();
    const def = PANELS[name];
    panel = { name, def };
    $('#panel').hidden = false; $('#panelTitle').textContent = def.title;
    const body = $('#panelBody'), foot = $('#panelFoot'); body.innerHTML = ''; foot.innerHTML = ''; body.scrollTop = 0;
    setToolActive(name);
    def.open(body, foot);
  }
  function closePanel() {
    if (!panel) return;
    const p = panel; panel = null; previewSeq++;
    p.def.close?.();
    $('#panel').hidden = true; setToolActive(org ? 'pages' : null);
    if (state.mode) { state.mode = null; viewer.classList.remove('drawmode'); }
    clearCropUI();
    if (state.previewBytes) { state.previewBytes = null; reloadView(); }
  }
  async function preview(fn) {
    const seq = ++previewSeq;
    try {
      const b = await fn(state.bytes);
      if (seq !== previewSeq || !panel) return;
      state.previewBytes = b; await reloadView();
    } catch (e) { if (seq === previewSeq) toast(e.message || String(e), true); }
  }
  async function applyPending() { if (panel?.def.apply) await panel.def.apply(); }
  const footButtons = (foot, primaryLabel, onPrimary, { cancel = true } = {}) => {
    if (cancel) foot.append(h('button', { class: 'btn', onclick: closePanel }, 'Cancel'));
    const b = h('button', { class: 'btn primary', onclick: onPrimary }, primaryLabel);
    foot.append(b); return b;
  };

  /* ---------------- smart helpers ---------------- */
  async function pageChars(i) {
    const tc = await state.pages[i].page.getTextContent();
    return tc.items.reduce((a, t) => a + (t.str || '').trim().length, 0);
  }
  async function detectCover() {          // first page much emptier than the rest → probably a cover
    const n = state.pages.length; if (n < 3) return false;
    const counts = []; for (let i = 0; i < Math.min(n, 6); i++) counts.push(await pageChars(i));
    const rest = median(counts.slice(1));
    return rest > 200 && counts[0] < rest * 0.35;
  }
  async function loadChapters() {
    try {
      const outline = await state.doc.getOutline(); if (!outline?.length) return [];
      const res = [];
      for (const item of outline) {
        let dest = item.dest; if (typeof dest === 'string') dest = await state.doc.getDestination(dest);
        if (!Array.isArray(dest)) continue;
        const ref = dest[0];
        const idx = typeof ref === 'number' ? ref : await state.doc.getPageIndex(ref);
        res.push({ title: item.title || 'Chapter', start: idx });
      }
      const uniq = []; for (const c of res.sort((a, b) => a.start - b.start)) if (!uniq.length || uniq[uniq.length - 1].start !== c.start) uniq.push(c);
      return uniq.length >= 2 ? uniq : [];
    } catch { return []; }
  }

  /* ================= PANELS ================= */
  const PANELS = {};

  /* ---------- table of contents ---------- */
  PANELS.toc = {
    title: 'Contents',
    open(body) { this.body = body; this.fill(); },
    async fill() {
      const body = this.body, doc = state.doc;
      body.innerHTML = ''; body.classList.add('tocbody');
      body.append(h('div', { class: 'note' }, 'Looking for the table of contents…'));
      const outline = await Nav.outline();
      const toc = outline ? null : await Nav.scanToc();
      if (doc !== state.doc || panel?.name !== 'toc') return;
      body.innerHTML = '';
      const list = h('div', { class: 'tocl' });
      const row = (title, depth, target, pageLabel, kids) => {
        const num = h('span', { class: 'tnum' }, pageLabel ?? '');
        const tw = kids?.length ? h('button', { class: 'ttw', title: 'Show / hide', onclick: e => { e.stopPropagation(); wrap.classList.toggle('open'); } }, ico('down')) : h('span', { class: 'ttw' });
        const r = h('div', { class: 'trow', style: `padding-left:${4 + depth * 16}px`, title, onclick: () => Nav.follow(target) }, tw, h('span', { class: 'tt' }, title), num);
        const wrap = h('div', { class: 'tnode' + (depth === 0 && (kids?.length || 0) && openAll ? ' open' : '') }, r);
        if (kids?.length) wrap.append(h('div', { class: 'tkids' }, kids));
        return { wrap, num };
      };
      let openAll = false;
      if (outline) {
        openAll = outline.length <= 3;
        const build = (items, depth) => items.map(it => {
          const target = it.dest ? { dest: it.dest } : it.url ? { url: it.url } : { action: it.action };
          const kids = it.items?.length ? build(it.items, depth + 1) : null;
          const { wrap, num } = row(it.title || '(untitled)', depth, target, '', kids);
          if (it.dest) Nav.resolveDest(it.dest).then(d => { if (d) num.textContent = d.idx + 1; });
          return wrap;
        });
        list.append(...build(outline, 0));
        body.append(h('div', { class: 'note' }, 'The document’s bookmarks. Click a title to jump there.'), list);
      } else if (toc?.entries.length) {
        for (const e of toc.entries) list.append(row(e.title, /^\s*(\d+\.\d+|[a-z]\)|art\.?\s)/i.test(e.title) ? 1 : 0, { page: e.page, top: e.top }, e.page + 1).wrap);
        body.append(h('div', { class: 'note' }, 'Read from the printed table of contents. Click a title (or the line on the contents page itself) to jump there.'), list);
      } else {
        body.append(h('div', { class: 'tocempty' }, ico('list'), h('b', {}, 'No table of contents'), h('span', {}, 'This document has no bookmarks, and no contents page with page numbers was found.')));
      }
    },
    close() { this.body?.classList.remove('tocbody'); },
  };

  /* ---------- page numbers ---------- */
  PANELS.numbers = {
    title: 'Page numbers',
    open(body, foot) {
      const o = { position: 'bc', format: 'n', start: 1, skipFirst: false, size: 10 };
      const run = debounce(() => preview(b => PDFOps.addPageNumbers(b, o)), 220);
      const pos = h('div', { class: 'posgrid' });
      const drawPos = () => {
        pos.innerHTML = '';
        const b = p => h('button', { class: o.position === p ? 'on' : '', title: 'Position', onclick: () => { o.position = p; drawPos(); run(); } }, '1');
        pos.append(b('tl'), b('tc'), b('tr'), h('div', { class: 'mid' }), b('bl'), b('bc'), b('br'));
      };
      drawPos();
      const fmt = h('select', { class: 'select', onchange: e => { o.format = e.target.value; run(); } },
        h('option', { value: 'n' }, '1, 2, 3'), h('option', { value: 'nN' }, '1 / 10'), h('option', { value: 'page' }, 'Page 1 of 10'), h('option', { value: 'dash' }, '– 1 –'));
      const start = h('input', { class: 'input', type: 'number', min: '1', value: '1', oninput: e => { o.start = Math.max(1, parseInt(e.target.value, 10) || 1); run(); } });
      const skip = h('input', { type: 'checkbox', onchange: e => { o.skipFirst = e.target.checked; run(); } });
      const coverNote = note('The first page looks like a cover, so it was left without a number.', 'info'); coverNote.hidden = true;
      body.append(
        ctl('Position', pos), ctl('Format', fmt),
        ctl('Size', seg([['9', 'Small'], ['10', 'Normal'], ['12', 'Large']], '10', v => { o.size = +v; run(); })),
        ctl('Start at', start),
        h('label', { class: 'check' }, skip, 'No number on the first page (cover)'), coverNote,
        note('The preview appears right in the document.'));
      this.apply = async () => { if (await applyBytes(b => PDFOps.addPageNumbers(b, o), { msg: 'Adding page numbers…' })) closePanel(); };
      footButtons(foot, 'Apply', this.apply);
      run();
      detectCover().then(c => { if (c && panel?.name === 'numbers') { o.skipFirst = true; skip.checked = true; coverNote.hidden = false; run(); } });
    },
  };

  /* ---------- watermark ---------- */
  PANELS.watermark = {
    title: 'Watermark',
    open(body, foot) {
      const n = state.pages.length;
      const o = { kind: 'text', text: 'CONFIDENTIAL', color: '#d64545', angle: 45, opacity: 0.18, scale: 1, layout: 'center', image: null, pagesMode: 'all', range: '' };
      const opts = () => ({ ...o, pages: o.pagesMode === 'range' ? [...new Set(PDFOps.parseRanges(o.range, n).flatMap(PDFOps.rangeToList))] : null });
      const make = async b => { await document.fonts.load('600 40px Inter'); return PDFOps.addWatermark(b, opts()); };
      const run = debounce(() => preview(make), 300);
      const textBox = h('div', { class: 'ctl' },
        h('div', { class: 'lab' }, 'Text'),
        h('input', { class: 'input', value: o.text, maxlength: '60', oninput: e => { o.text = e.target.value; run(); } }),
        h('div', { class: 'chips' }, ['CONFIDENTIAL', 'COPY', 'DRAFT', 'APPROVED'].map(t => h('button', { class: 'chip', onclick: () => { o.text = t; textBox.querySelector('input').value = t; run(); } }, t))));
      const colors = h('div', { class: 'colors' });
      const drawColors = () => { colors.innerHTML = ''; for (const c of ['#888888', '#d64545', '#2f6bf3', '#111111']) colors.append(h('button', { class: 'color' + (c === o.color ? ' on' : ''), style: `background:${c}`, onclick: () => { o.color = c; drawColors(); run(); } })); };
      drawColors();
      const imgPrev = h('div', { class: 'note' }, 'A PNG with a transparent background looks best.');
      const imgIn = h('input', { type: 'file', accept: 'image/png,image/jpeg', onchange: e => {
        const f = e.target.files[0]; if (!f) return;
        const r = new FileReader(); r.onload = () => { o.image = r.result; run(); }; r.readAsDataURL(f);
      } });
      const textOnly = [textBox, ctl('Color', colors), ctl('Orientation', seg([['45', 'Diagonal'], ['0', 'Horizontal']], '45', v => { o.angle = +v; run(); }))];
      const imageOnly = [ctl('Image', imgIn, imgPrev)];
      const rangeIn = h('input', { class: 'input', placeholder: 'e.g. 1-3, 5', hidden: true, oninput: e => { o.range = e.target.value; run(); } });
      const sync = () => { textOnly.forEach(x => x.hidden = o.kind !== 'text'); imageOnly.forEach(x => x.hidden = o.kind !== 'image'); rangeIn.hidden = o.pagesMode !== 'range'; };
      body.append(
        seg([['text', 'Text'], ['image', 'Image']], 'text', v => { o.kind = v; sync(); if (v === 'text' || o.image) run(); }),
        ...textOnly, ...imageOnly,
        ctl('Layout', seg([['center', 'Once, centered'], ['tile', 'Tiled']], 'center', v => { o.layout = v; run(); })),
        ctl('Opacity', h('input', { type: 'range', min: '5', max: '70', value: '18', oninput: e => { o.opacity = e.target.value / 100; run(); } })),
        ctl('Size', h('input', { type: 'range', min: '30', max: '150', value: '100', oninput: e => { o.scale = e.target.value / 100; run(); } })),
        ctl('Pages', seg([['all', 'All'], ['range', 'Only some']], 'all', v => { o.pagesMode = v; sync(); run(); }), rangeIn));
      sync();
      this.apply = async () => { if (await applyBytes(make, { msg: 'Adding the watermark…' })) closePanel(); };
      footButtons(foot, 'Apply', this.apply);
      run();
    },
  };

  /* ---------- protect ---------- */
  PANELS.protect = {
    title: 'Protect with password',
    open(body, foot) {
      const strength = pw => {
        let s = 0; if (pw.length >= 8) s++; if (pw.length >= 12) s++; if (/[a-z]/.test(pw) && /[A-Z]/.test(pw)) s++; if (/\d/.test(pw)) s++; if (/[^A-Za-z0-9]/.test(pw)) s++;
        return pw.length < 6 ? 0 : s;
      };
      const pw1 = h('input', { class: 'input', type: 'password', autocomplete: 'new-password', placeholder: 'Password' });
      const pw2 = h('input', { class: 'input', type: 'password', autocomplete: 'new-password', placeholder: 'Repeat password' });
      const eye = h('button', { class: 'iconbtn', title: 'Show password', onclick: () => { const t = pw1.type === 'password' ? 'text' : 'password'; pw1.type = pw2.type = t; } }, ico('eye'));
      const bar = h('i'), lbl = h('span', { class: 'muted' }, ' ');
      const upd = () => {
        const s = strength(pw1.value);
        bar.style.width = (pw1.value ? Math.max(12, s * 20) : 0) + '%';
        bar.style.background = ['#d64545', '#e5873d', '#e5b53d', '#3aa76d', '#2e8f5b', '#2e8f5b'][s];
        lbl.textContent = pw1.value ? ['Too short', 'Weak', 'Fair', 'Good', 'Strong', 'Very strong'][s] : ' ';
      };
      pw1.oninput = upd;
      const print = h('input', { type: 'checkbox', checked: true }), copy = h('input', { type: 'checkbox' }), modify = h('input', { type: 'checkbox' });
      if (state.protect) body.append(note('The document will be saved with a password.', 'info'),
        h('button', { class: 'btn', onclick: () => { state.protect = null; $('#lockBadge').hidden = true; changed(); closePanel(); toast('Password removed.'); } }, 'Remove password'));
      body.append(
        ctl('Password to open', h('div', { class: 'pwwrap' }, pw1, eye), h('div', { class: 'meter' }, bar), lbl),
        ctl('Confirm password', pw2),
        ctl('What people with the password can do',
          h('label', { class: 'check' }, print, 'Print the document'),
          h('label', { class: 'check' }, copy, 'Copy text and images'),
          h('label', { class: 'check' }, modify, 'Modify the document')),
        note('AES-256 encryption, the modern PDF standard. If you forget the password, nobody can open the document — keep it somewhere safe.', 'warn'));
      footButtons(foot, 'Protect and Save', async () => {
        if (pw1.value.length < 4) return toast('The password must be at least 4 characters.', true);
        if (pw1.value !== pw2.value) return toast('The passwords don’t match.', true);
        state.protect = { userPassword: pw1.value, allowPrint: print.checked, allowCopy: copy.checked, allowModify: modify.checked };
        $('#lockBadge').hidden = false; changed(); closePanel();
        await savePdf();
      });
      setTimeout(() => pw1.focus(), 50);
    },
  };

  /* ---------- compress ---------- */
  PANELS.compress = {
    title: 'Compress PDF',
    open(body, foot) {
      let level = 'medium';
      const info = note('Analyzing the document…');
      const levels = h('div', { class: 'levels' });
      const L = [['low', 'Light', 'Very good quality, a somewhat smaller file.'], ['medium', 'Recommended', 'A good balance of quality and size.'], ['high', 'Strong', 'The smallest file; images lose some detail.']];
      const drawLevels = () => { levels.innerHTML = ''; for (const [v, t, d] of L) levels.append(h('button', { class: 'level' + (v === level ? ' on' : ''), onclick: () => { level = v; drawLevels(); } }, h('b', {}, t), h('small', {}, d))); };
      drawLevels();
      const result = h('div', { class: 'result', hidden: true });
      body.append(info, ctl('Compression level', levels), result,
        note('Text and graphics stay vector and perfectly sharp; only images are reduced, and the file is reorganized efficiently.'));
      PDFOps.load(state.bytes).then(pdf => {
        const imgs = PDFOps.countImages(pdf);
        info.textContent = `Current size: ${fmtSize(state.bytes.length)}, ${state.pages.length} ${state.pages.length === 1 ? 'page' : 'pages'}, ${imgs} ${imgs === 1 ? 'image' : 'images'}.`;
        if (!imgs) { info.textContent += ' The document is text only, so it will shrink only a little.'; }
        else if (state.bytes.length / state.pages.length > 400e3) { level = 'high'; drawLevels(); info.textContent += ' It looks like a scanned document — strong compression was selected.'; }
        info.className = 'note info';
      }).catch(() => { info.textContent = 'Couldn’t analyze the document.'; });
      footButtons(foot, 'Compress and Save', async () => {
        try {
          busy('Preparing the document…');
          const src = await buildOutput({ protect: false });
          const r = await PDFOps.compress(src, level, f => busy('Compressing images…', f));
          let out = r.bytes;
          result.hidden = false;
          if (out.length >= src.length * 0.97) {
            idle();
            result.innerHTML = '<b>The document is already optimized.</b><div class="note">It can’t get significantly smaller without losing quality, so no new file was created.</div>';
            return;
          }
          if (state.protect) { busy('Encrypting…'); out = await PDFOps.protect(out, state.protect); }
          idle();
          const pct = Math.round((1 - out.length / src.length) * 100);
          result.innerHTML = `<div class="big">−${pct}%</div><div class="note">${fmtSize(src.length)} → <b>${fmtSize(out.length)}</b>, ${r.changed} of ${r.images} images optimized</div>`;
          const saved = await saveBytes(`${baseName()}-compressed.pdf`, out, 'pdf');
          if (saved) toast('Saved: ' + saved.name);
        } catch (e) { idle(); toast(e.message || String(e), true); }
      });
    },
  };

  /* ---------- split ---------- */
  PANELS.split = {
    title: 'Split PDF',
    open(body, foot) {
      const n = state.pages.length, half = Math.ceil(n / 2);
      const o = { mode: 'ranges', ranges: n > 1 ? `1-${half}, ${half + 1}-${n}` : '1', every: Math.min(5, Math.max(1, half)), extract: '1' };
      let chapters = [];
      const list = h('div', { class: 'filelist' }), err = note('', 'warn'); err.hidden = true;
      const modeBox = h('div');
      const inRanges = h('input', { class: 'input', value: o.ranges, placeholder: 'e.g. 1-3, 4-8, 9-', oninput: e => { o.ranges = e.target.value; update(); } });
      const inEvery = h('input', { class: 'input', type: 'number', min: '1', max: String(n), value: String(o.every), oninput: e => { o.every = Math.max(1, parseInt(e.target.value, 10) || 1); update(); } });
      const inExtract = h('input', { class: 'input', value: o.extract, placeholder: 'e.g. 2, 5-7', oninput: e => { o.extract = e.target.value; update(); } });
      const groups = () => {
        const b = baseName();
        if (o.mode === 'ranges') return PDFOps.parseRanges(o.ranges, n).map(([a, z]) => ({ name: `${b}-p${a + 1}${z > a ? '-' + (z + 1) : ''}.pdf`, pages: PDFOps.rangeToList([a, z]) }));
        if (o.mode === 'every') { const g = []; for (let a = 0; a < n; a += o.every) { const z = Math.min(n - 1, a + o.every - 1); g.push({ name: `${b}-p${a + 1}${z > a ? '-' + (z + 1) : ''}.pdf`, pages: PDFOps.rangeToList([a, z]) }); } return g; }
        if (o.mode === 'single') return Array.from({ length: n }, (_, i) => ({ name: `${b}-p${i + 1}.pdf`, pages: [i] }));
        if (o.mode === 'chapters') {
          const g = [];
          if (chapters[0].start > 0) g.push({ name: `${b}-00-start.pdf`, pages: PDFOps.rangeToList([0, chapters[0].start - 1]) });
          chapters.forEach((c, i) => { const z = (chapters[i + 1]?.start ?? n) - 1; if (z >= c.start) g.push({ name: `${b}-${String(i + 1).padStart(2, '0')}-${safeName(c.title)}.pdf`, pages: PDFOps.rangeToList([c.start, z]) }); });
          return g;
        }
        const pages = [...new Set(PDFOps.parseRanges(o.extract, n).flatMap(PDFOps.rangeToList))];
        return [{ name: `${b}-extract.pdf`, pages }];
      };
      let current = [];
      const update = () => {
        modeBox.innerHTML = '';
        if (o.mode === 'ranges') modeBox.append(ctl('Ranges (each becomes a file)', inRanges));
        if (o.mode === 'every') modeBox.append(ctl('Pages per file', inEvery));
        if (o.mode === 'extract') modeBox.append(ctl('Pages to extract into one PDF', inExtract));
        if (o.mode === 'chapters') modeBox.append(note(`Found ${chapters.length} chapters in the document’s contents; each becomes a separate file.`, 'info'));
        list.innerHTML = '';
        try {
          current = groups(); err.hidden = true;
          for (const g of current.slice(0, 200)) list.append(h('div', {}, h('span', {}, g.name), h('span', {}, `${g.pages.length} ${g.pages.length === 1 ? 'page' : 'pages'}`)));
          btn.textContent = current.length === 1 ? 'Save PDF' : `Split into ${current.length} files`;
          btn.disabled = false;
        } catch (e) { current = []; err.textContent = e.message; err.hidden = false; btn.disabled = true; }
      };
      const modes = () => [['ranges', 'By ranges'], ['every', 'Every N pages'], ['single', 'Every page'], ...(chapters.length ? [['chapters', 'By chapters']] : []), ['extract', 'Extract pages']];
      const modeSel = h('select', { class: 'select', onchange: e => { o.mode = e.target.value; update(); } });
      const drawModes = () => { modeSel.innerHTML = ''; for (const [v, l] of modes()) modeSel.append(h('option', { value: v, selected: v === o.mode ? true : null }, l)); modeSel.value = o.mode; };
      drawModes();
      body.append(ctl('Mode', modeSel), modeBox, err, ctl('Result', list));
      const btn = footButtons(foot, 'Split', async () => {
        if (!current.length) return;
        try {
          busy('Preparing the document…');
          const src = await buildOutput({ protect: false });
          let outs = await PDFOps.split(src, current.map(g => g.pages), f => busy('Creating files…', f));
          if (state.protect) { busy('Encrypting…'); outs = await Promise.all(outs.map(b => PDFOps.protect(b, state.protect))); }
          idle();
          const files = outs.map((b, i) => ({ name: current[i].name, bytes: b }));
          if (files.length === 1) { const r = await saveBytes(files[0].name, files[0].bytes, 'pdf'); if (r) toast('Saved: ' + r.name); return; }
          if (desk) { const r = await desk.saveFiles(files); if (r) toast(`${r.count} files saved.`); }
          else { const zip = fflate.zipSync(Object.fromEntries(files.map(f => [f.name, f.bytes])), { level: 0 }); await saveBytes(`${baseName()}-split.zip`, zip, 'zip'); }
        } catch (e) { idle(); toast(e.message || String(e), true); }
      });
      update();
      loadChapters().then(c => { if (!c.length || panel?.name !== 'split') return; chapters = c; o.mode = 'chapters'; drawModes(); update(); });
    },
  };

  /* ---------- PDF → Word ---------- */
  PANELS.word = {
    title: 'Export to Word',
    open(body, foot) {
      let mode = 'text';
      const scanNote = note('', 'warn'); scanNote.hidden = true;
      body.append(
        ctl('Conversion type', seg([['text', 'Editable text'], ['image', 'Exact look']], 'text', v => { mode = v; desc.textContent = DESC[v]; })),
        scanNote);
      const DESC = {
        text: 'Rebuilds headings, paragraphs, bold/italic text, alignment and fonts, so you can easily edit the document in Word.',
        image: 'Each page becomes an image in Word: it looks exactly like the PDF, but the text can’t be edited.',
      };
      const desc = note(DESC.text); body.append(desc);
      PdfToWord.textStats(state.doc).then(s => {
        if (s.avgChars < 25) { scanNote.textContent = 'The document looks scanned (it has no text). Pages will be placed in Word as images, without editable text.'; scanNote.hidden = false; }
      }).catch(() => {});
      footButtons(foot, 'Convert and Save .docx', async () => {
        try {
          busy('Preparing the document…');
          const src = await buildOutput({ protect: false });
          const r = await PdfToWord.convert(src, { mode, onProgress: f => busy('Converting to Word…', f) });
          idle();
          const saved = await saveBytes(baseName() + '.docx', r.bytes, 'docx');
          if (saved) toast('Saved: ' + saved.name + (r.scanned ? ` (${r.scanned} scanned pages placed as images)` : ''));
        } catch (e) { idle(); toast(e.message || String(e), true); }
      });
    },
  };

  /* ---------- crop ---------- */
  let cropScope = 'all';
  function cropTargets() { return cropScope === 'all' ? state.pages.map((_, i) => i) : [state.crop.page]; }
  function clearCropUI() { $$('.croprect').forEach(e => e.remove()); $$('.page.cropping').forEach(e => e.classList.remove('cropping')); }
  function renderCropUI() {
    clearCropUI();
    const c = state.crop; if (!c || state.mode !== 'crop') return;
    const s = state.scale;
    for (const i of cropTargets()) {
      const pg = state.pages[i]; if (!pg) continue;
      const x0 = clamp(c.x, 0, pg.w), y0 = clamp(c.y, 0, pg.h), x1 = clamp(c.x + c.w, 0, pg.w), y1 = clamp(c.y + c.h, 0, pg.h);
      const el = h('div', { class: 'croprect' + (i === c.page ? '' : ' ghost'), style: `left:${x0 * s}px;top:${y0 * s}px;width:${(x1 - x0) * s}px;height:${(y1 - y0) * s}px` });
      if (i === c.page) { el.append(h('div', { class: 'rs' })); cropInteract(el, pg); }
      pg.el.classList.add('cropping'); pg.layer.append(el);
    }
  }
  function cropInteract(el, pg) {
    el.addEventListener('pointerdown', e => {
      e.preventDefault(); e.stopPropagation();
      const resize = e.target.classList.contains('rs'), c = state.crop, o = { ...c }, sx = e.clientX, sy = e.clientY;
      el.setPointerCapture(e.pointerId);
      const move = ev => {
        const dx = (ev.clientX - sx) / state.scale, dy = (ev.clientY - sy) / state.scale;
        if (resize) { c.w = clamp(o.w + dx, 20, pg.w - o.x); c.h = clamp(o.h + dy, 20, pg.h - o.y); }
        else { c.x = clamp(o.x + dx, 0, pg.w - o.w); c.y = clamp(o.y + dy, 0, pg.h - o.h); }
        renderCropUI(); cropInfo?.();
      };
      const up = () => { el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); };
      el.addEventListener('pointermove', move); el.addEventListener('pointerup', up);
    });
    el.addEventListener('click', e => e.stopPropagation());
  }
  async function contentBox(i) {            // bounding box of non-white content, in page points
    const pg = state.pages[i], k = 0.5, vp = pg.page.getViewport({ scale: k });
    const c = document.createElement('canvas'); c.width = Math.ceil(vp.width); c.height = Math.ceil(vp.height);
    const g = c.getContext('2d', { alpha: false, willReadFrequently: true });
    g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
    await pg.page.render({ canvasContext: g, viewport: vp }).promise;
    const d = g.getImageData(0, 0, c.width, c.height).data; let x0 = c.width, y0 = c.height, x1 = -1, y1 = -1;
    for (let y = 0; y < c.height; y++) for (let x = 0; x < c.width; x++) {
      const p = (y * c.width + x) * 4;
      if (d[p] < 235 || d[p + 1] < 235 || d[p + 2] < 235) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    }
    c.width = 0;
    if (x1 < 0) return null;
    return { x: x0 / k, y: y0 / k, x1: (x1 + 1) / k, y1: (y1 + 1) / k };
  }
  async function autoCrop() {
    const cur = currentPage();
    const idx = cropScope === 'all' ? [...new Set(Array.from({ length: Math.min(24, state.pages.length) }, (_, j) => Math.floor(j * state.pages.length / Math.min(24, state.pages.length))))] : [cur];
    busy('Finding the margins…', 0);
    try {
      let u = null;
      for (let j = 0; j < idx.length; j++) {
        const b = await contentBox(idx[j]); busy('Finding the margins…', (j + 1) / idx.length);
        if (b) u = u ? { x: Math.min(u.x, b.x), y: Math.min(u.y, b.y), x1: Math.max(u.x1, b.x1), y1: Math.max(u.y1, b.y1) } : b;
      }
      const pg = state.pages[cur], m = 10;
      if (!u) { toast('The page looks empty.', true); return; }
      state.crop = { page: cur, x: Math.max(0, u.x - m), y: Math.max(0, u.y - m), w: Math.min(pg.w, u.x1 + m) - Math.max(0, u.x - m), h: Math.min(pg.h, u.y1 + m) - Math.max(0, u.y - m) };
      cropChanged();
    } finally { idle(); }
  }
  let cropInfo = null;
  function cropChanged() { if (panel?.name !== 'crop') return; renderCropUI(); cropInfo?.(); }
  PANELS.crop = {
    title: 'Crop',
    open(body, foot) {
      state.mode = 'crop'; state.crop = null; viewer.classList.add('drawmode');
      const sameSize = state.pages.every(p => Math.abs(p.w - state.pages[0].w) < 1 && Math.abs(p.h - state.pages[0].h) < 1);
      cropScope = sameSize ? 'all' : 'page';
      const dims = h('div', { class: 'note' }, 'Drag a rectangle over the area you want to keep.');
      cropInfo = () => {
        const c = state.crop; btn.disabled = !c;
        if (c) dims.innerHTML = `Area kept: <b>${Math.round(c.w * 25.4 / 72)} × ${Math.round(c.h * 25.4 / 72)} mm</b>. Move it, or resize it from the corner.`;
      };
      body.append(
        note('Drag over the area to keep, or let the app find the white margins automatically.', 'info'),
        ctl('Apply to', seg([['page', 'Current page'], ['all', 'All pages']], cropScope, v => { cropScope = v; if (state.crop && v === 'page') state.crop.page = currentPage(); renderCropUI(); })),
        h('button', { class: 'btn', onclick: autoCrop }, ico('fit'), 'Detect margins automatically'),
        dims);
      const btn = footButtons(foot, 'Crop', async () => {
        const c = state.crop; if (!c) return;
        const boxes = cropTargets().map(i => {
          const pg = state.pages[i];
          const x0 = clamp(c.x, 0, pg.w), y0 = clamp(c.y, 0, pg.h), x1 = clamp(c.x + c.w, 0, pg.w), y1 = clamp(c.y + c.h, 0, pg.h);
          const [ax, ay] = pg.base.convertToPdfPoint(x0, y1), [bx, by] = pg.base.convertToPdfPoint(x1, y0);
          return { index: i, x0: Math.min(ax, bx), y0: Math.min(ay, by), x1: Math.max(ax, bx), y1: Math.max(ay, by) };
        });
        const ok = await applyBytes(b => PDFOps.cropPages(b, boxes), { flatten: true, msg: 'Cropping…' });
        if (ok) { state.crop = null; closePanel(); }
      });
      btn.disabled = true;
      autoCrop();
    },
    close() { cropInfo = null; state.crop = null; },
  };

  /* ---------- redact ---------- */
  const cnpValid = s => { if (!/^[1-9]\d{12}$/.test(s)) return false; const w = '279146358279'; let t = 0; for (let i = 0; i < 12; i++) t += s[i] * w[i]; const c = t % 11 === 10 ? 1 : t % 11; return c === +s[12]; };
  const ibanValid = s => {
    const x = s.replace(/\s+/g, '').toUpperCase(); if (x.length < 15 || x.length > 34) return false;
    const r = (x.slice(4) + x.slice(0, 4)).replace(/[A-Z]/g, ch => ch.charCodeAt(0) - 55);
    let m = 0; for (const d of r) m = (m * 10 + +d) % 97; return m === 1;
  };
  const PRESETS = {
    cnp: { label: 'CNP', find: t => [...t.matchAll(/(?<!\d)\d{13}(?!\d)/g)].filter(m => cnpValid(m[0])) },
    iban: { label: 'IBAN', find: t => [...t.matchAll(/\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){2,7}(?: ?[A-Z0-9]{1,3})?\b/g)].filter(m => ibanValid(m[0])) },
    email: { label: 'E-mail', find: t => [...t.matchAll(/[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g)] },
    phone: { label: 'Phone', find: t => [...t.matchAll(/(?<![\d+])(?:\+40|0040|0)\s?(?:7\d{2}|[23]\d{1,2})(?:[ .-]?\d{2,3}){2,3}(?!\d)/g)].filter(m => { const d = m[0].replace(/\D/g, '').replace(/^(0040|40)/, '0'); return d.length === 10; }) },
  };
  const fold = s => [...s].map(ch => ch.normalize('NFD')[0].toLowerCase()).join('');
  async function findBoxes(finder) {
    const boxes = [];
    for (let i = 0; i < state.pages.length; i++) {
      const pg = state.pages[i], ocrItems = OCR.searchItems(i), tc = ocrItems ? null : await pg.page.getTextContent();
      const items = ocrItems ? ocrItems.sort((a, b) => a.y - b.y || a.x - b.x) : tc.items.filter(t => t.str).map(t => { const m = pdfjsLib.Util.transform(pg.base.transform, t.transform); return { str: t.str, x: m[4], y: m[5], w: t.width, size: Math.hypot(m[2], m[3]) }; })
        .filter(t => t.size > 0).sort((a, b) => a.y - b.y || a.x - b.x);
      const lines = [];
      for (const it of items) { const l = lines[lines.length - 1]; if (l && Math.abs(it.y - l.y) < Math.max(2, it.size * 0.5)) l.items.push(it); else lines.push({ y: it.y, items: [it] }); }
      for (const l of lines) {
        l.items.sort((a, b) => a.x - b.x);
        let text = ''; const map = []; let prevEnd = null;
        for (const it of l.items) {
          if (prevEnd !== null && it.x - prevEnd > it.size * 0.2) { text += ' '; map.push(null); }
          for (let c = 0; c < it.str.length; c++) { text += it.str[c]; map.push({ it, c }); }
          prevEnd = it.x + it.w;
        }
        for (const [s, e] of finder(text)) {
          const groups = new Map();
          for (let k = s; k < e; k++) { const m = map[k]; if (!m) continue; const g = groups.get(m.it) || [m.c, m.c]; g[0] = Math.min(g[0], m.c); g[1] = Math.max(g[1], m.c); groups.set(m.it, g); }
          for (const [it, [a, b]] of groups) {
            const len = Math.max(1, it.str.length), x0 = it.x + it.w * a / len, x1 = it.x + it.w * (b + 1) / len;
            boxes.push({ page: i, x: x0 - 1.5, y: it.y - it.size * 0.9, w: x1 - x0 + 3, h: it.size * 1.18 });
          }
        }
      }
    }
    return boxes;
  }
  let redactInfo = null;
  function redactChanged() { redactInfo?.(); }
  PANELS.redact = {
    title: 'Redact',
    open(body, foot) {
      state.mode = 'redact'; viewer.classList.add('drawmode');
      const count = h('div', { class: 'note' }), found = h('div', { class: 'note info', hidden: true });
      redactInfo = () => {
        const n = state.items.filter(i => i.type === 'redact').length;
        count.textContent = n ? `${n} ${n === 1 ? 'area' : 'areas'} marked for permanent removal.` : 'No areas marked yet.';
        clearAll.disabled = !n;
      };
      const addBoxes = (boxes, label) => {
        const before = snap(), existing = new Set(state.items.filter(i => i.type === 'redact').map(i => `${i.page}:${Math.round(i.x)}:${Math.round(i.y)}`));
        const fresh = boxes.filter(b => !existing.has(`${b.page}:${Math.round(b.x)}:${Math.round(b.y)}`));
        found.hidden = false;
        if (!fresh.length) { found.textContent = boxes.length ? `All matches for ${label} are already marked.` : `No ${label} found in the document.`; return; }
        for (const b of fresh) state.items.push({ id: ++uid, type: 'redact', ...b });
        renderItems(); commit(before); redactInfo();
        found.textContent = `Marked ${fresh.length} ${fresh.length === 1 ? 'match' : 'matches'} for ${label}.`;
        const first = fresh[0]; goToPage(first.page + 1);
      };
      const run = async (finder, label) => { busy('Searching the document…'); try { addBoxes(await findBoxes(finder), label); } catch (e) { toast(e.message, true); } finally { idle(); } };
      const q = h('input', { class: 'input', placeholder: 'Search for a word or phrase', onkeydown: e => { if (e.key === 'Enter') search(); } });
      const search = () => {
        const term = fold(q.value.trim()); if (!term) return;
        run(t => { const f = fold(t), out = []; let i = f.indexOf(term); while (i >= 0) { out.push([i, i + term.length]); i = f.indexOf(term, i + term.length); } return out; }, `“${q.value.trim()}”`);
      };
      const clearAll = h('button', { class: 'btn', onclick: () => { const before = snap(); state.items = state.items.filter(i => i.type !== 'redact'); renderItems(); commit(before); redactInfo(); } }, ico('trash'), 'Clear all marks');
      body.append(
        note('Drag over the text, signature or image you want to hide permanently.', 'info'),
        ctl('Find and hide', h('div', { class: 'row2' }, q, h('button', { class: 'btn', onclick: search }, 'Find'))),
        ctl('Personal data (found and checked automatically)', h('div', { class: 'chips' }, Object.values(PRESETS).map(p => h('button', { class: 'chip', onclick: () => run(t => p.find(t).map(m => [m.index, m.index + m[0].length]), p.label) }, p.label)))),
        found, count, clearAll,
        note('When saving, pages with redactions are rebuilt as images so the hidden information is really gone — it can’t be copied, searched or recovered from under the box.', 'warn'));
      redactInfo();
      footButtons(foot, 'Done', closePanel, { cancel: false });
    },
    close() { redactInfo = null; },
  };

  /* ================= PAGE ORGANIZER ================= */
  let org = null;
  function openOrganizer() {
    if (!state.doc) return;
    if (state.encrypted) { toast('The author restricted this document, so it can’t be modified.', true); return; }
    if (org) return closeOrganizer();
    closePanel(); stopPlacing(); closePop();
    org = { sel: new Set(), last: null, drag: null };
    $('#viewer').hidden = true; $('#organizer').hidden = false; setToolActive('pages');
    drawOrganizer();
  }
  function closeOrganizer() {
    if (!org) return;
    org.io?.disconnect(); org = null;
    $('#organizer').hidden = true; $('#organizer').innerHTML = ''; $('#viewer').hidden = false; setToolActive(panel?.name);
    updatePager();
  }
  function drawOrganizer() {
    const root = $('#organizer'); org.io?.disconnect(); root.innerHTML = '';
    const n = state.pages.length;
    org.sel = new Set([...org.sel].filter(i => i < n));
    const count = h('span', { class: 'count' });
    const sel = () => [...org.sel].sort((a, b) => a - b);
    const need = fn => () => { if (!org.sel.size) return toast('First select one or more pages (click, ⌘/Ctrl+click, Shift+click).'); fn(); };
    const bRotL = h('button', { class: 'tbtn', onclick: need(() => applyBytes(b => PDFOps.rotatePages(b, sel(), -90), { flatten: true, msg: 'Rotating pages…' })) }, ico('rot-l'), h('span', {}, 'Left'));
    const bRotR = h('button', { class: 'tbtn', onclick: need(() => applyBytes(b => PDFOps.rotatePages(b, sel(), 90), { flatten: true, msg: 'Rotating pages…' })) }, ico('rot-r'), h('span', {}, 'Right'));
    const bDel = h('button', { class: 'tbtn', onclick: need(async () => { const s = sel(); if (await applyBytes(b => PDFOps.deletePages(b, s), { flatten: true, msg: 'Deleting pages…' })) { org && (org.sel = new Set()); toast(`${s.length} ${s.length === 1 ? 'page' : 'pages'} deleted. You can undo with ⌘/Ctrl+Z.`); } }) }, ico('trash'), h('span', {}, 'Delete'));
    const bExt = h('button', { class: 'tbtn', onclick: need(async () => {
      try {
        const s = sel(); busy('Extracting pages…');
        const src = await buildOutput({ protect: false }); let out = await PDFOps.extractPages(src, s);
        if (state.protect) out = await PDFOps.protect(out, state.protect);
        idle();
        const label = s.length > 3 ? `${s.length}-pages` : 'p' + s.map(i => i + 1).join('-');
        const r = await saveBytes(`${baseName()}-${label}.pdf`, out, 'pdf'); if (r) toast('Saved: ' + r.name);
      } catch (e) { idle(); toast(e.message, true); }
    }) }, ico('extract'), h('span', {}, 'Extract'));
    const bIns = h('button', { class: 'tbtn', onclick: () => pickPdfs(false, async files => {
      const f = files[0]; if (!f) return;
      const at = org.sel.size ? Math.max(...org.sel) + 1 : n;
      if (await applyBytes(b => PDFOps.insertPdf(b, f.bytes, at), { flatten: true, msg: 'Inserting pages…' })) toast(`Inserted “${f.name}” after page ${at}.`);
    }) }, ico('plus'), h('span', {}, 'Insert PDF'));
    const bAll = h('button', { class: 'tbtn', onclick: () => { org.sel = org.sel.size === n ? new Set() : new Set(state.pages.map((_, i) => i)); paintSel(); } }, h('span', {}, 'Select all'));
    root.append(h('div', { class: 'orgbar' }, count, bAll, h('span', { class: 'vsep' }), bRotL, bRotR, bDel, bExt, bIns, h('span', { class: 'spacer' }),
      h('button', { class: 'btn primary', onclick: closeOrganizer }, 'Done')));
    const grid = h('div', { class: 'orggrid' });
    const cards = state.pages.map((pg, i) => {
      const th = h('div', { class: 'othumb' }, h('div', { class: 'ph', style: `aspect-ratio:${pg.w}/${pg.h};width:${pg.w > pg.h ? 150 : 150 * pg.w / pg.h}px;height:auto` }));
      const card = h('div', { class: 'ocard', draggable: true, 'data-i': i, title: 'Double-click to open' }, th, h('div', { class: 'num' }, String(i + 1)),
        h('div', { class: 'orot' },
          h('button', { title: 'Rotate left', onclick: e => { e.stopPropagation(); applyBytes(b => PDFOps.rotatePages(b, [i], -90), { flatten: true }); } }, ico('rot-l')),
          h('button', { title: 'Rotate right', onclick: e => { e.stopPropagation(); applyBytes(b => PDFOps.rotatePages(b, [i], 90), { flatten: true }); } }, ico('rot-r'))));
      card.addEventListener('click', e => {
        if (e.shiftKey && org.last != null) { const [a, b] = [Math.min(org.last, i), Math.max(org.last, i)]; for (let k = a; k <= b; k++) org.sel.add(k); }
        else if (e.metaKey || e.ctrlKey) { org.sel.has(i) ? org.sel.delete(i) : org.sel.add(i); org.last = i; }
        else { org.sel = new Set([i]); org.last = i; }
        paintSel();
      });
      card.addEventListener('dblclick', () => { closeOrganizer(); goToPage(i + 1); });
      card.addEventListener('dragstart', e => {
        org.drag = org.sel.has(i) ? sel() : [i];
        org.drag.forEach(k => cards[k].classList.add('dragging'));
        e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', String(i));
      });
      card.addEventListener('dragend', () => { cards.forEach(c => c.classList.remove('dragging', 'drop-before', 'drop-after')); org && (org.drag = null); });
      card.addEventListener('dragover', e => {
        if (!org?.drag) return; e.preventDefault(); e.stopPropagation();
        const r = card.getBoundingClientRect(), after = e.clientX > r.left + r.width / 2;
        cards.forEach(c => c.classList.remove('drop-before', 'drop-after'));
        card.classList.add(after ? 'drop-after' : 'drop-before'); card.dataset.after = after ? '1' : '';
      });
      card.addEventListener('drop', e => {
        if (!org?.drag) return; e.preventDefault(); e.stopPropagation();
        const moving = org.drag, after = card.dataset.after === '1';
        if (moving.includes(i)) return;
        const rest = state.pages.map((_, k) => k).filter(k => !moving.includes(k));
        const at = rest.indexOf(i) + (after ? 1 : 0);
        const order = [...rest.slice(0, at), ...moving, ...rest.slice(at)];
        if (order.every((v, k) => v === k)) return;
        const newSel = new Set(moving.map(m => order.indexOf(m)));
        applyBytes(b => PDFOps.reorderPages(b, order), { flatten: true, msg: 'Reordering pages…' }).then(ok => { if (ok && org) { org.sel = newSel; paintSel(); } });
      });
      grid.append(card);
      return card;
    });
    root.append(grid);
    const paintSel = () => {
      cards.forEach((c, i) => c.classList.toggle('sel', org.sel.has(i)));
      count.textContent = `${n} ${n === 1 ? 'page' : 'pages'}${org.sel.size ? `, ${org.sel.size} selected` : ''}`;
      bAll.querySelector('span').textContent = org.sel.size === n ? 'Deselect all' : 'Select all';
    };
    paintSel();
    org.io = new IntersectionObserver(async entries => {
      for (const e of entries) {
        if (!e.isIntersecting) continue;
        org.io.unobserve(e.target);
        const i = +e.target.dataset.i, pg = state.pages[i]; if (!pg) continue;
        const k = 150 / Math.max(pg.w, pg.h) * (window.devicePixelRatio || 1), vp = pg.page.getViewport({ scale: k });
        const c = document.createElement('canvas'); c.width = Math.ceil(vp.width); c.height = Math.ceil(vp.height);
        c.style.width = vp.width / (window.devicePixelRatio || 1) + 'px';
        try { await pg.page.render({ canvasContext: c.getContext('2d', { alpha: false }), viewport: vp }).promise; } catch { continue; }
        e.target.querySelector('.othumb').replaceChildren(c);
      }
    }, { root, rootMargin: '400px' });
    cards.forEach(c => org.io.observe(c));
  }

  /* ================= files: pick PDFs (desktop dialog or browser input) ================= */
  let pickCb = null;
  async function pickPdfs(multi, cb) {
    if (desk) { const files = await desk.pickFiles('pdf', multi); if (files.length) cb(files); return; }
    pickCb = cb; const inp = $('#multiIn'); inp.multiple = multi; inp.click();
  }
  $('#multiIn').onchange = async e => {
    const files = await Promise.all([...e.target.files].map(async f => ({ name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) })));
    e.target.value = ''; const cb = pickCb; pickCb = null; if (files.length && cb) cb(files);
  };

  /* ================= MERGE (home view) ================= */
  let merge = [], mergeId = 0;
  async function thumbOf(bytes) {
    const d = await pdfjsLib.getDocument({ data: bytes.slice(), isEvalSupported: false }).promise.then(PdfText.fix);
    try {
      const p = await d.getPage(1), b = p.getViewport({ scale: 1 }), vp = p.getViewport({ scale: 260 / Math.max(b.width, b.height) });
      const c = document.createElement('canvas'); c.width = Math.ceil(vp.width); c.height = Math.ceil(vp.height);
      await p.render({ canvasContext: c.getContext('2d', { alpha: false }), viewport: vp }).promise;
      return { pages: d.numPages, thumb: c.toDataURL('image/jpeg', 0.75) };
    } finally { d.destroy(); }
  }
  async function mergeAdd(files) {
    const pdfs = files.filter(f => /\.pdf$/i.test(f.name));
    if (pdfs.length < files.length) toast('Files that aren’t PDFs were skipped.', true);
    busy('Loading files…');
    try {
      for (const f of pdfs) {
        const item = { id: ++mergeId, name: f.name, bytes: f.bytes, pages: 0, thumb: null, error: null };
        try {
          if (await PDFOps.isEncrypted(f.bytes)) item.error = 'Password-protected';
          Object.assign(item, await thumbOf(f.bytes));
        } catch { item.error = item.error || 'Invalid PDF file'; }
        merge.push(item);
      }
    } finally { idle(); }
    refreshHome();
  }
  async function mergeAddBrowserFiles(list) {
    return mergeAdd(await Promise.all(list.map(async f => ({ name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) }))));
  }
  function drawMergeView(body, actions) {
    const ok = merge.filter(m => !m.error);
    if (merge.length > 1) actions.append(h('button', { class: 'btn ghost', onclick: () => { merge.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })); refreshHome(); } }, ico('sort'), 'Sort by name'));
    if (merge.length) actions.append(h('button', { class: 'btn', onclick: () => pickPdfs(true, mergeAdd) }, ico('plus'), 'Add'));
    if (merge.length) actions.append(h('button', { class: 'btn primary', disabled: ok.length < 2, onclick: doMerge }, ico('merge'), `Merge ${ok.length} files`));
    if (!merge.length) {
      body.append(h('div', { class: 'dropzone' }, h('h3', {}, 'Choose the PDFs you want to merge'),
        h('p', {}, 'You can drop them here, several at once. Then drag them into the order you want.'),
        h('button', { class: 'btn primary', onclick: () => pickPdfs(true, mergeAdd) }, ico('plus'), 'Choose PDF Files')));
      return;
    }
    const total = ok.reduce((a, m) => a + m.pages, 0);
    body.append(h('p', { class: 'muted', style: 'margin:0 0 14px' }, `${ok.length} files, ${total} pages in total. Drag the cards to change the order.`));
    const list = h('div', { class: 'mlist' });
    let dragId = null;
    merge.forEach((m, idx) => {
      const card = h('div', { class: 'mcard' + (m.error ? ' err' : ''), draggable: true },
        h('span', { class: 'order' }, String(idx + 1)),
        h('button', { class: 'iconbtn mx', title: 'Remove', onclick: () => { merge = merge.filter(x => x !== m); refreshHome(); } }, ico('x')),
        h('div', { class: 'othumb' }, m.thumb ? h('img', { src: m.thumb, style: 'max-width:100%;max-height:100%;box-shadow:var(--page-shadow)' }) : h('div', { class: 'ph' })),
        h('div', { class: 'mname', title: m.name }, m.name.replace(/\.pdf$/i, '')),
        h('div', { class: 'msub' }, m.error || `${m.pages} ${m.pages === 1 ? 'page' : 'pages'}, ${fmtSize(m.bytes.length)}`));
      card.addEventListener('dragstart', e => { dragId = m.id; card.classList.add('dragging'); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', String(m.id)); });
      card.addEventListener('dragend', () => card.classList.remove('dragging'));
      card.addEventListener('dragover', e => { if (dragId != null) { e.preventDefault(); e.stopPropagation(); } });
      card.addEventListener('drop', e => {
        if (dragId == null || dragId === m.id) return; e.preventDefault(); e.stopPropagation();
        const from = merge.findIndex(x => x.id === dragId), [it] = merge.splice(from, 1);
        const r = card.getBoundingClientRect(), to = merge.indexOf(m) + (e.clientX > r.left + r.width / 2 ? 1 : 0);
        merge.splice(to, 0, it); dragId = null; refreshHome();
      });
      list.append(card);
    });
    list.append(h('div', { class: 'mcard add', onclick: () => pickPdfs(true, mergeAdd) }, ico('plus'), 'Add files'));
    body.append(list);
  }
  async function doMerge() {
    const ok = merge.filter(m => !m.error); if (ok.length < 2) return;
    busy('Merging files…', 0);
    try {
      const bytes = await PDFOps.merge(ok, f => busy('Merging files…', f));
      const name = ok[0].name.replace(/\.pdf$/i, '') + '-merged.pdf';
      idle(); merge = [];
      await openDocument({ name, bytes, isNew: true });
      toast('The merged document is ready. Check it and click Save.');
    } catch (e) { idle(); toast(e.message, true); }
  }

  /* ================= WORD → PDF (home view) ================= */
  function drawWordView(body) {
    const pick = async () => {
      if (desk) { const [f] = await desk.pickFiles('word', false); if (f) convertWord(f); }
      else $('#wordIn').click();
    };
    body.append(h('div', { class: 'dropzone' },
      h('h3', {}, 'Choose a Word document'),
      h('p', {}, desk ? '.docx files — and .doc, .odt or .rtf if Microsoft Word or LibreOffice is installed. You can also drop them here.' : 'Word → PDF conversion is available in the desktop app.'),
      h('button', { class: 'btn primary', onclick: pick, disabled: !desk }, ico('word'), 'Choose Document')),
      h('p', { class: 'note', style: 'margin-top:14px' }, 'For an identical result, Microsoft Word (on Windows) or LibreOffice is used automatically when installed. Otherwise the built-in converter keeps the text, tables, images and basic formatting.'));
  }
  $('#wordIn').onchange = async e => { const f = e.target.files[0]; e.target.value = ''; if (f) wordFromBrowserFile(f); };
  async function wordFromBrowserFile(f) {
    if (!f) return;
    if (!/\.(docx|doc|odt|rtf)$/i.test(f.name)) return toast('Choose a Word document (.docx).', true);
    convertWord({ name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) });
  }
  async function builtinDocxToPdf(bytes) {
    const host = h('div', { style: 'position:fixed;left:-20000px;top:0;width:1000px' }), styles = h('div');
    document.body.append(host, styles);
    try {
      await docx.renderAsync(bytes, host, styles, { inWrapper: false, ignoreWidth: false, ignoreHeight: false, breakPages: true, ignoreLastRenderedPageBreak: true,
        renderHeaders: true, renderFooters: true, renderFootnotes: true, renderEndnotes: true, useBase64URL: true, experimental: true });
      for (const s of host.querySelectorAll('section.docx')) {      // documents without page settings: use Word's defaults (A4, 2.54 cm margins)
        if (!s.style.width) { s.style.width = '595.3pt'; s.style.minHeight = '841.9pt'; }
        if (!s.style.paddingLeft && !s.style.padding) s.style.padding = '72pt';
      }
      const sec = host.querySelector('section.docx');
      const w = sec?.style.width || '210mm', hh = sec?.style.minHeight || '297mm';
      const css = `@page{size:${w} ${hh};margin:0}html,body{margin:0;padding:0;background:#fff}section.docx{margin:0!important;box-shadow:none!important;break-after:page;page-break-after:always;box-sizing:border-box}section.docx:last-of-type{break-after:auto;page-break-after:auto}`;
      const styleHtml = [...styles.querySelectorAll('style')].map(s => s.outerHTML).join('');
      return await desk.htmlToPdf(`<!doctype html><html><head><meta charset="utf-8"><style>${css}</style>${styleHtml}</head><body>${host.innerHTML}</body></html>`);
    } finally { host.remove(); styles.remove(); }
  }
  async function convertWord(f) {
    if (!desk) return toast('Word → PDF conversion is available in the desktop app.', true);
    busy('Converting the Word document…');
    try {
      const r = await desk.wordToPdf(f.name, f.bytes);
      let pdf = r?.bytes, engine = r?.engine;
      if (!pdf) {
        if (!/\.docx$/i.test(f.name)) throw new Error('.doc, .odt and .rtf need Microsoft Word or LibreOffice. Save the document as .docx and try again.');
        pdf = await builtinDocxToPdf(f.bytes); engine = 'the built-in converter';
      }
      idle();
      await openDocument({ name: f.name.replace(/\.\w+$/, '.pdf'), bytes: pdf, isNew: true });
      toast(`Converted with ${engine}. Check the document and click Save.`);
    } catch (e) { idle(); toast(e.message || 'The conversion failed.', true); }
  }

  /* ================= TOOL GRID (home) ================= */
  const TOOL_LIST = [
    { sec: 'Organize' },
    { id: 'merge', t: 'Merge PDF', d: 'Combine several PDFs into one, in the order you want.', i: 'merge' },
    { id: 'split', t: 'Split PDF', d: 'By ranges, every N pages, or automatically by chapter.', i: 'split' },
    { id: 'organize', t: 'Organize pages', d: 'Reorder, delete, extract or add pages.', i: 'grid' },
    { id: 'rotate', t: 'Rotate PDF', d: 'Rotate all pages or just the ones you choose.', i: 'rot-r' },
    { id: 'batch', t: 'Batch process', d: 'Compress, number, watermark, protect or rotate many PDFs at once.', i: 'layers' },
    { id: 'compare', t: 'Compare PDFs', d: 'See exactly what changed between two versions of a document.', i: 'compare' },
    { sec: 'Optimize and convert' },
    { id: 'compress', t: 'Compress PDF', d: 'A smaller file, with text just as sharp.', i: 'compress' },
    { id: 'pdf2word', t: 'PDF to Word', d: 'An editable .docx with headings and paragraphs.', i: 'word' },
    { id: 'word2pdf', t: 'Word to PDF', d: 'Turn a Word document into a PDF.', i: 'pdf' },
    { id: 'img2pdf', t: 'Images to PDF', d: 'Photos or scans (JPG, PNG) into one PDF, a page per image.', i: 'image' },
    { id: 'ocr', t: 'Recognize text (OCR)', d: 'Scans become text you can select, search and export.', i: 'text' },
    { sec: 'Edit and secure' },
    { id: 'sign', t: 'Sign', d: 'Your signature, initials, text and the date, anywhere on the page.', i: 'pen' },
    { id: 'edit', t: 'Edit text', d: 'Change the words already in the PDF.', i: 'edit' },
    { id: 'whiteout', t: 'Whiteout', d: 'Cover text or anything on the page with a white box, then type over it.', i: 'whiteout' },
    { id: 'markup', t: 'Highlight & notes', d: 'Highlight, underline or strike out text, and add comments.', i: 'highlight' },
    { id: 'draw', t: 'Draw', d: 'Pen, checkmarks, crosses, arrows and shapes.', i: 'draw' },
    { id: 'watermark', t: 'Watermark', d: 'Text or an image over the pages, like “CONFIDENTIAL”.', i: 'drop' },
    { id: 'numbers', t: 'Page numbers', d: 'Page numbers that skip the cover automatically.', i: 'hash' },
    { id: 'crop', t: 'Crop PDF', d: 'Trim the margins, by hand or detected automatically.', i: 'crop' },
    { id: 'protect', t: 'Protect with password', d: 'AES-256 encryption, with print and copy permissions.', i: 'lock' },
    { id: 'redact', t: 'Redact', d: 'Permanently hide personal IDs, IBANs, emails or any text.', i: 'redact' },
  ];
  const VIEW_TOOLS = ['merge', 'word2pdf', 'img2pdf', 'batch', 'compare'];
  const startTool = id => VIEW_TOOLS.includes(id) ? setView(id) : openWithTool(id);
  // compact tool buttons for the home page
  function drawQuickTools(el, ids) {
    for (const id of ids) {
      const t = TOOL_LIST.find(x => x.id === id); if (!t) continue;
      el.append(h('button', { class: 'qtool', title: t.d, onclick: () => startTool(t.id) },
        h('span', { class: 'qicon' }, ico(t.i)), h('span', { class: 'qlabel' }, t.t)));
    }
  }
  function drawToolsView(body) {
    let grid = null;
    for (const t of TOOL_LIST) {
      if (t.sec) { grid = h('div', { class: 'toolgrid' }); body.append(h('section', { class: 'tgroup' }, h('h3', { class: 'tsec' }, t.sec), grid)); continue; }
      grid.append(h('button', { class: 'tcard', onclick: () => startTool(t.id) },
        h('div', { class: 'ticon' }, ico(t.i)), h('b', {}, t.t), h('small', {}, t.d)));
    }
  }
  function run(tool) {
    const map = { split: 'split', compress: 'compress', pdf2word: 'word', watermark: 'watermark', numbers: 'numbers', protect: 'protect', crop: 'crop', redact: 'redact' };
    if (map[tool]) return openPanel(map[tool]);
    if (tool === 'organize' || tool === 'rotate') { openOrganizer(); if (tool === 'rotate' && org) { org.sel = new Set(state.pages.map((_, i) => i)); drawOrganizer(); toast('All pages are selected — choose Left or Right.'); } return; }
    if (tool === 'sign') return openPop();
    if (tool === 'edit') return Annot.setEdit(true);
    if (tool === 'whiteout') return Annot.setTool({ kind: 'whiteout', color: '#ffffff', lw: 0 });
    if (tool === 'markup') return Annot.setTool({ kind: 'highlight', color: store.get('annot.hl', '#ffe14d') });
    if (tool === 'draw') return Annot.setTool({ kind: 'ink', color: store.get('annot.ink', '#111111'), lw: store.get('annot.lw', 1.8) });
    if (tool === 'ocr') return OCR.start(true);
  }

  /* ================= toolbar wiring ================= */
  $('#pagesBtn').onclick = openOrganizer;
  $('#rotateBtn').dataset.menu = '1';
  $('#rotateBtn').onclick = e => {
    const rot = (idx, d) => { closePanel(); applyBytes(b => PDFOps.rotatePages(b, idx, d), { flatten: true, msg: 'Rotating…' }); };
    const all = () => state.pages.map((_, i) => i);
    showMenu(e.currentTarget, [
      { head: `Page ${currentPage() + 1}` },
      { label: 'Rotate right', icon: 'rot-r', action: () => rot([currentPage()], 90) },
      { label: 'Rotate left', icon: 'rot-l', action: () => rot([currentPage()], -90) },
      '-', { head: 'All pages' },
      { label: 'Rotate all right', icon: 'rot-r', action: () => rot(all(), 90) },
      { label: 'Rotate all left', icon: 'rot-l', action: () => rot(all(), -90) },
      '-', { label: 'Choose pages…', icon: 'grid', action: openOrganizer },
    ]);
  };
  $('#moreBtn').dataset.menu = '1';
  $('#moreBtn').onclick = e => showMenu(e.currentTarget, [
    ...(Toolbar.left().length ? [{ head: 'Not on the taskbar' }, ...Toolbar.left(), '-'] : []),
    { head: 'Edit' },
    { label: 'Highlight & notes…', icon: 'highlight', action: () => Annot.markupMenu($('#moreBtn')) },
    { label: 'Crop', icon: 'crop', action: () => openPanel('crop') },
    { label: 'Redact', icon: 'redact', action: () => openPanel('redact') },
    { label: 'Page numbers', icon: 'hash', action: () => openPanel('numbers') },
    { label: 'Watermark', icon: 'drop', action: () => openPanel('watermark') },
    { label: 'Protect with password', icon: 'lock', action: () => openPanel('protect') },
    { label: 'Recognize text (OCR)', icon: 'text', action: () => OCR.start(true) },
    '-', { head: 'Export' },
    { label: 'Compress PDF', icon: 'compress', action: () => openPanel('compress') },
    { label: 'Split PDF', icon: 'split', action: () => openPanel('split') },
    { label: 'Export to Word (.docx)', icon: 'word', action: () => openPanel('word') },
    '-',
    { label: 'Saved layouts…', icon: 'doc', action: () => Layouts.menu($('#moreBtn')) },
    { label: 'Apply to Other PDFs…', icon: 'layers', action: () => Extras.applyToOthers() },
    { label: 'Print…', icon: 'print', kbd: isMac ? '⌘P' : 'Ctrl+P', action: printPdf },
    '-', { label: 'Customize taskbar…', icon: 'sliders', action: () => Toolbar.customize() },
  ]);
  $('#tocBtn').onclick = () => openPanel('toc');
  $('#panelClose').onclick = closePanel;

  const api = {
    drawToolsView, drawQuickTools, drawMergeView, drawWordView, mergeAddBrowserFiles, wordFromBrowserFile,
    run, openPanel, closePanel, closeMenu, showMenu, applyPending, cropChanged, redactChanged,
    closeAll() { closePanel(); closeOrganizer(); closeMenu(); },
    escape() { if (panel) { closePanel(); return true; } if (org) { closeOrganizer(); return true; } return false; },
    afterReload() { if (panel?.name === 'toc') PANELS.toc.fill(); if (org) drawOrganizer(); if (panel?.name === 'crop') renderCropUI(); if (panel?.name === 'redact') redactInfo?.(); },
  };
  return api;
})();

init();
