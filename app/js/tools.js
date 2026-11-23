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
  }
  function closeMenu() { $('#menu').classList.remove('show'); menuAnchor = null; }
  document.addEventListener('pointerdown', e => { if (!e.target.closest('#menu') && !e.target.closest('[data-menu]')) closeMenu(); });

  /* ---------------- side panel framework ---------------- */
  let panel = null, previewSeq = 0;
  const TOOL_BUTTON = { toc: 'tocBtn', crop: 'cropBtn', redact: 'redactBtn', pages: 'pagesBtn', numbers: 'moreBtn', watermark: 'moreBtn', protect: 'moreBtn', compress: 'moreBtn', split: 'moreBtn', word: 'moreBtn' };
  function setToolActive(name) {
    $$('#toolbar .tbtn').forEach(b => b.classList.remove('on'));
    if (name && TOOL_BUTTON[name]) $('#' + TOOL_BUTTON[name]).classList.add('on');
  }
  function openPanel(name) {
    if (!state.doc) return;
    if (panel?.name === name) return closePanel();
    if (state.encrypted && !['word', 'toc'].includes(name)) { toast('Documentul are restricții de securitate de la autor și nu poate fi modificat.', true); return; }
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
    if (cancel) foot.append(h('button', { class: 'btn', onclick: closePanel }, 'Anulează'));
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
        res.push({ title: item.title || 'Capitol', start: idx });
      }
      const uniq = []; for (const c of res.sort((a, b) => a.start - b.start)) if (!uniq.length || uniq[uniq.length - 1].start !== c.start) uniq.push(c);
      return uniq.length >= 2 ? uniq : [];
    } catch { return []; }
  }

  /* ================= PANELS ================= */
  const PANELS = {};

  /* ---------- table of contents ---------- */
  PANELS.toc = {
    title: 'Cuprins',
    open(body) { this.body = body; this.fill(); },
    async fill() {
      const body = this.body, doc = state.doc;
      body.innerHTML = ''; body.classList.add('tocbody');
      body.append(h('div', { class: 'note' }, 'Caut cuprinsul…'));
      const outline = await Nav.outline();
      const toc = outline ? null : await Nav.scanToc();
      if (doc !== state.doc || panel?.name !== 'toc') return;
      body.innerHTML = '';
      const list = h('div', { class: 'tocl' });
      const row = (title, depth, target, pageLabel, kids) => {
        const num = h('span', { class: 'tnum' }, pageLabel ?? '');
        const tw = kids?.length ? h('button', { class: 'ttw', title: 'Arată / ascunde', onclick: e => { e.stopPropagation(); wrap.classList.toggle('open'); } }, ico('down')) : h('span', { class: 'ttw' });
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
          const { wrap, num } = row(it.title || '(fără titlu)', depth, target, '', kids);
          if (it.dest) Nav.resolveDest(it.dest).then(d => { if (d) num.textContent = d.idx + 1; });
          return wrap;
        });
        list.append(...build(outline, 0));
        body.append(h('div', { class: 'note' }, 'Semnele de carte ale documentului. Apasă un titlu ca să sari acolo.'), list);
      } else if (toc?.entries.length) {
        for (const e of toc.entries) list.append(row(e.title, /^\s*(\d+\.\d+|[a-z]\)|art\.?\s)/i.test(e.title) ? 1 : 0, { page: e.page, top: e.top }, e.page + 1).wrap);
        body.append(h('div', { class: 'note' }, 'Am citit cuprinsul tipărit din document. Apasă un titlu (sau direct rândul din pagina de cuprins) ca să sari acolo.'), list);
      } else {
        body.append(h('div', { class: 'tocempty' }, ico('list'), h('b', {}, 'Documentul nu are cuprins'), h('span', {}, 'Nu are semne de carte și nu am găsit o pagină de cuprins cu numere de pagină.')));
      }
    },
    close() { this.body?.classList.remove('tocbody'); },
  };

  /* ---------- page numbers ---------- */
  PANELS.numbers = {
    title: 'Numerotare pagini',
    open(body, foot) {
      const o = { position: 'bc', format: 'n', start: 1, skipFirst: false, size: 10 };
      const run = debounce(() => preview(b => PDFOps.addPageNumbers(b, o)), 220);
      const pos = h('div', { class: 'posgrid' });
      const drawPos = () => {
        pos.innerHTML = '';
        const b = p => h('button', { class: o.position === p ? 'on' : '', title: 'Poziție', onclick: () => { o.position = p; drawPos(); run(); } }, '1');
        pos.append(b('tl'), b('tc'), b('tr'), h('div', { class: 'mid' }), b('bl'), b('bc'), b('br'));
      };
      drawPos();
      const fmt = h('select', { class: 'select', onchange: e => { o.format = e.target.value; run(); } },
        h('option', { value: 'n' }, '1, 2, 3'), h('option', { value: 'nN' }, '1 / 10'), h('option', { value: 'page' }, 'Pagina 1 din 10'), h('option', { value: 'dash' }, '– 1 –'));
      const start = h('input', { class: 'input', type: 'number', min: '1', value: '1', oninput: e => { o.start = Math.max(1, parseInt(e.target.value, 10) || 1); run(); } });
      const skip = h('input', { type: 'checkbox', onchange: e => { o.skipFirst = e.target.checked; run(); } });
      const coverNote = note('Prima pagină pare să fie o copertă, așa că am lăsat-o fără număr.', 'info'); coverNote.hidden = true;
      body.append(
        ctl('Poziție', pos), ctl('Format', fmt),
        ctl('Mărime', seg([['9', 'Mic'], ['10', 'Normal'], ['12', 'Mare']], '10', v => { o.size = +v; run(); })),
        ctl('Începe de la', start),
        h('label', { class: 'check' }, skip, 'Fără număr pe prima pagină (copertă)'), coverNote,
        note('Previzualizarea apare direct în document.'));
      this.apply = async () => { if (await applyBytes(b => PDFOps.addPageNumbers(b, o), { msg: 'Se adaugă numerele de pagină…' })) closePanel(); };
      footButtons(foot, 'Aplică', this.apply);
      run();
      detectCover().then(c => { if (c && panel?.name === 'numbers') { o.skipFirst = true; skip.checked = true; coverNote.hidden = false; run(); } });
    },
  };

  /* ---------- watermark ---------- */
  PANELS.watermark = {
    title: 'Filigran',
    open(body, foot) {
      const n = state.pages.length;
      const o = { kind: 'text', text: 'CONFIDENȚIAL', color: '#d64545', angle: 45, opacity: 0.18, scale: 1, layout: 'center', image: null, pagesMode: 'all', range: '' };
      const opts = () => ({ ...o, pages: o.pagesMode === 'range' ? [...new Set(PDFOps.parseRanges(o.range, n).flatMap(PDFOps.rangeToList))] : null });
      const make = async b => { await document.fonts.load('600 40px Inter'); return PDFOps.addWatermark(b, opts()); };
      const run = debounce(() => preview(make), 300);
      const textBox = h('div', { class: 'ctl' },
        h('div', { class: 'lab' }, 'Text'),
        h('input', { class: 'input', value: o.text, maxlength: '60', oninput: e => { o.text = e.target.value; run(); } }),
        h('div', { class: 'chips' }, ['CONFIDENȚIAL', 'COPIE', 'CIORNĂ', 'APROBAT'].map(t => h('button', { class: 'chip', onclick: () => { o.text = t; textBox.querySelector('input').value = t; run(); } }, t))));
      const colors = h('div', { class: 'colors' });
      const drawColors = () => { colors.innerHTML = ''; for (const c of ['#888888', '#d64545', '#2f6bf3', '#111111']) colors.append(h('button', { class: 'color' + (c === o.color ? ' on' : ''), style: `background:${c}`, onclick: () => { o.color = c; drawColors(); run(); } })); };
      drawColors();
      const imgPrev = h('div', { class: 'note' }, 'PNG cu fundal transparent arată cel mai bine.');
      const imgIn = h('input', { type: 'file', accept: 'image/png,image/jpeg', onchange: e => {
        const f = e.target.files[0]; if (!f) return;
        const r = new FileReader(); r.onload = () => { o.image = r.result; run(); }; r.readAsDataURL(f);
      } });
      const textOnly = [textBox, ctl('Culoare', colors), ctl('Orientare', seg([['45', 'Diagonal'], ['0', 'Orizontal']], '45', v => { o.angle = +v; run(); }))];
      const imageOnly = [ctl('Imagine', imgIn, imgPrev)];
      const rangeIn = h('input', { class: 'input', placeholder: 'ex. 1-3, 5', hidden: true, oninput: e => { o.range = e.target.value; run(); } });
      const sync = () => { textOnly.forEach(x => x.hidden = o.kind !== 'text'); imageOnly.forEach(x => x.hidden = o.kind !== 'image'); rangeIn.hidden = o.pagesMode !== 'range'; };
      body.append(
        seg([['text', 'Text'], ['image', 'Imagine']], 'text', v => { o.kind = v; sync(); if (v === 'text' || o.image) run(); }),
        ...textOnly, ...imageOnly,
        ctl('Așezare', seg([['center', 'O dată, centrat'], ['tile', 'Mozaic']], 'center', v => { o.layout = v; run(); })),
        ctl('Transparență', h('input', { type: 'range', min: '5', max: '70', value: '18', oninput: e => { o.opacity = e.target.value / 100; run(); } })),
        ctl('Mărime', h('input', { type: 'range', min: '30', max: '150', value: '100', oninput: e => { o.scale = e.target.value / 100; run(); } })),
        ctl('Pagini', seg([['all', 'Toate'], ['range', 'Doar unele']], 'all', v => { o.pagesMode = v; sync(); run(); }), rangeIn));
      sync();
      this.apply = async () => { if (await applyBytes(make, { msg: 'Se adaugă filigranul…' })) closePanel(); };
      footButtons(foot, 'Aplică', this.apply);
      run();
    },
  };

  /* ---------- protect ---------- */
  PANELS.protect = {
    title: 'Protejează cu parolă',
    open(body, foot) {
      const strength = pw => {
        let s = 0; if (pw.length >= 8) s++; if (pw.length >= 12) s++; if (/[a-z]/.test(pw) && /[A-Z]/.test(pw)) s++; if (/\d/.test(pw)) s++; if (/[^A-Za-z0-9]/.test(pw)) s++;
        return pw.length < 6 ? 0 : s;
      };
      const pw1 = h('input', { class: 'input', type: 'password', autocomplete: 'new-password', placeholder: 'Parola' });
      const pw2 = h('input', { class: 'input', type: 'password', autocomplete: 'new-password', placeholder: 'Repetă parola' });
      const eye = h('button', { class: 'iconbtn', title: 'Arată parola', onclick: () => { const t = pw1.type === 'password' ? 'text' : 'password'; pw1.type = pw2.type = t; } }, ico('eye'));
      const bar = h('i'), lbl = h('span', { class: 'muted' }, ' ');
      const upd = () => {
        const s = strength(pw1.value);
        bar.style.width = (pw1.value ? Math.max(12, s * 20) : 0) + '%';
        bar.style.background = ['#d64545', '#e5873d', '#e5b53d', '#3aa76d', '#2e8f5b', '#2e8f5b'][s];
        lbl.textContent = pw1.value ? ['Prea scurtă', 'Slabă', 'Medie', 'Bună', 'Puternică', 'Foarte puternică'][s] : ' ';
      };
      pw1.oninput = upd;
      const print = h('input', { type: 'checkbox', checked: true }), copy = h('input', { type: 'checkbox' }), modify = h('input', { type: 'checkbox' });
      if (state.protect) body.append(note('Documentul va fi salvat protejat cu parolă.', 'info'),
        h('button', { class: 'btn', onclick: () => { state.protect = null; $('#lockBadge').hidden = true; changed(); closePanel(); toast('Parola a fost eliminată.'); } }, 'Elimină parola'));
      body.append(
        ctl('Parolă pentru deschidere', h('div', { class: 'pwwrap' }, pw1, eye), h('div', { class: 'meter' }, bar), lbl),
        ctl('Confirmă parola', pw2),
        ctl('Ce poate face cine are parola',
          h('label', { class: 'check' }, print, 'Să tipărească documentul'),
          h('label', { class: 'check' }, copy, 'Să copieze text și imagini'),
          h('label', { class: 'check' }, modify, 'Să modifice documentul')),
        note('Criptare AES-256, standardul PDF modern. Dacă uiți parola, documentul nu mai poate fi deschis de nimeni — păstreaz-o undeva sigur.', 'warn'));
      footButtons(foot, 'Protejează și salvează', async () => {
        if (pw1.value.length < 4) return toast('Parola trebuie să aibă cel puțin 4 caractere.', true);
        if (pw1.value !== pw2.value) return toast('Parolele nu coincid.', true);
        state.protect = { userPassword: pw1.value, allowPrint: print.checked, allowCopy: copy.checked, allowModify: modify.checked };
        $('#lockBadge').hidden = false; changed(); closePanel();
        await savePdf();
      });
      setTimeout(() => pw1.focus(), 50);
    },
  };

  /* ---------- compress ---------- */
  PANELS.compress = {
    title: 'Comprimă PDF',
    open(body, foot) {
      let level = 'medium';
      const info = note('Se analizează documentul…');
      const levels = h('div', { class: 'levels' });
      const L = [['low', 'Ușoară', 'Calitate foarte bună, fișier ceva mai mic.'], ['medium', 'Recomandată', 'Echilibru bun între calitate și mărime.'], ['high', 'Puternică', 'Fișier cât mai mic; pozele pierd din detalii.']];
      const drawLevels = () => { levels.innerHTML = ''; for (const [v, t, d] of L) levels.append(h('button', { class: 'level' + (v === level ? ' on' : ''), onclick: () => { level = v; drawLevels(); } }, h('b', {}, t), h('small', {}, d))); };
      drawLevels();
      const result = h('div', { class: 'result', hidden: true });
      body.append(info, ctl('Nivel de compresie', levels), result,
        note('Textul și graficele rămân vectoriale și perfect clare; se micșorează doar imaginile, iar fișierul e reorganizat eficient.'));
      PDFOps.load(state.bytes).then(pdf => {
        const imgs = PDFOps.countImages(pdf);
        info.textContent = `Mărime actuală: ${fmtSize(state.bytes.length)} · ${state.pages.length} pagini · ${imgs} ${imgs === 1 ? 'imagine' : 'imagini'}.`;
        if (!imgs) { info.textContent += ' Documentul are doar text, așa că va scădea puțin.'; }
        else if (state.bytes.length / state.pages.length > 400e3) { level = 'high'; drawLevels(); info.textContent += ' Pare un document scanat — am ales compresia puternică.'; }
        info.className = 'note info';
      }).catch(() => { info.textContent = 'Nu am putut analiza documentul.'; });
      footButtons(foot, 'Comprimă și salvează', async () => {
        try {
          busy('Se pregătește documentul…');
          const src = await buildOutput({ protect: false });
          const r = await PDFOps.compress(src, level, f => busy('Se comprimă imaginile…', f));
          let out = r.bytes;
          result.hidden = false;
          if (out.length >= src.length * 0.97) {
            idle();
            result.innerHTML = '<b>Documentul e deja optimizat.</b><div class="note">Nu se poate micșora semnificativ fără să pierzi calitate, așa că nu am creat un fișier nou.</div>';
            return;
          }
          if (state.protect) { busy('Se criptează…'); out = await PDFOps.protect(out, state.protect); }
          idle();
          const pct = Math.round((1 - out.length / src.length) * 100);
          result.innerHTML = `<div class="big">−${pct}%</div><div class="note">${fmtSize(src.length)} → <b>${fmtSize(out.length)}</b> · ${r.changed} din ${r.images} imagini optimizate</div>`;
          const saved = await saveBytes(`${baseName()}-comprimat.pdf`, out, 'pdf');
          if (saved) toast('Salvat: ' + saved.name);
        } catch (e) { idle(); toast(e.message || String(e), true); }
      });
    },
  };

  /* ---------- split ---------- */
  PANELS.split = {
    title: 'Împarte PDF',
    open(body, foot) {
      const n = state.pages.length, half = Math.ceil(n / 2);
      const o = { mode: 'ranges', ranges: n > 1 ? `1-${half}, ${half + 1}-${n}` : '1', every: Math.min(5, Math.max(1, half)), extract: '1' };
      let chapters = [];
      const list = h('div', { class: 'filelist' }), err = note('', 'warn'); err.hidden = true;
      const modeBox = h('div');
      const inRanges = h('input', { class: 'input', value: o.ranges, placeholder: 'ex. 1-3, 4-8, 9-', oninput: e => { o.ranges = e.target.value; update(); } });
      const inEvery = h('input', { class: 'input', type: 'number', min: '1', max: String(n), value: String(o.every), oninput: e => { o.every = Math.max(1, parseInt(e.target.value, 10) || 1); update(); } });
      const inExtract = h('input', { class: 'input', value: o.extract, placeholder: 'ex. 2, 5-7', oninput: e => { o.extract = e.target.value; update(); } });
      const groups = () => {
        const b = baseName();
        if (o.mode === 'ranges') return PDFOps.parseRanges(o.ranges, n).map(([a, z]) => ({ name: `${b}-p${a + 1}${z > a ? '-' + (z + 1) : ''}.pdf`, pages: PDFOps.rangeToList([a, z]) }));
        if (o.mode === 'every') { const g = []; for (let a = 0; a < n; a += o.every) { const z = Math.min(n - 1, a + o.every - 1); g.push({ name: `${b}-p${a + 1}${z > a ? '-' + (z + 1) : ''}.pdf`, pages: PDFOps.rangeToList([a, z]) }); } return g; }
        if (o.mode === 'single') return Array.from({ length: n }, (_, i) => ({ name: `${b}-p${i + 1}.pdf`, pages: [i] }));
        if (o.mode === 'chapters') {
          const g = [];
          if (chapters[0].start > 0) g.push({ name: `${b}-00-inceput.pdf`, pages: PDFOps.rangeToList([0, chapters[0].start - 1]) });
          chapters.forEach((c, i) => { const z = (chapters[i + 1]?.start ?? n) - 1; if (z >= c.start) g.push({ name: `${b}-${String(i + 1).padStart(2, '0')}-${safeName(c.title)}.pdf`, pages: PDFOps.rangeToList([c.start, z]) }); });
          return g;
        }
        const pages = [...new Set(PDFOps.parseRanges(o.extract, n).flatMap(PDFOps.rangeToList))];
        return [{ name: `${b}-extras.pdf`, pages }];
      };
      let current = [];
      const update = () => {
        modeBox.innerHTML = '';
        if (o.mode === 'ranges') modeBox.append(ctl('Intervale (fiecare devine un fișier)', inRanges));
        if (o.mode === 'every') modeBox.append(ctl('Câte pagini în fiecare fișier', inEvery));
        if (o.mode === 'extract') modeBox.append(ctl('Pagini de extras într-un singur PDF', inExtract));
        if (o.mode === 'chapters') modeBox.append(note(`Am găsit ${chapters.length} capitole în cuprinsul documentului; fiecare devine un fișier separat.`, 'info'));
        list.innerHTML = '';
        try {
          current = groups(); err.hidden = true;
          for (const g of current.slice(0, 200)) list.append(h('div', {}, h('span', {}, g.name), h('span', {}, `${g.pages.length} ${g.pages.length === 1 ? 'pag.' : 'pag.'}`)));
          btn.textContent = current.length === 1 ? 'Salvează PDF-ul' : `Împarte în ${current.length} fișiere`;
          btn.disabled = false;
        } catch (e) { current = []; err.textContent = e.message; err.hidden = false; btn.disabled = true; }
      };
      const modes = () => [['ranges', 'Intervale'], ['every', 'La fiecare N'], ['single', 'Fiecare pagină'], ...(chapters.length ? [['chapters', 'Pe capitole']] : []), ['extract', 'Extrage']];
      const modeSel = h('select', { class: 'select', onchange: e => { o.mode = e.target.value; update(); } });
      const drawModes = () => { modeSel.innerHTML = ''; for (const [v, l] of modes()) modeSel.append(h('option', { value: v, selected: v === o.mode ? true : null }, l)); modeSel.value = o.mode; };
      drawModes();
      body.append(ctl('Mod', modeSel), modeBox, err, ctl('Rezultat', list));
      const btn = footButtons(foot, 'Împarte', async () => {
        if (!current.length) return;
        try {
          busy('Se pregătește documentul…');
          const src = await buildOutput({ protect: false });
          let outs = await PDFOps.split(src, current.map(g => g.pages), f => busy('Se creează fișierele…', f));
          if (state.protect) { busy('Se criptează…'); outs = await Promise.all(outs.map(b => PDFOps.protect(b, state.protect))); }
          idle();
          const files = outs.map((b, i) => ({ name: current[i].name, bytes: b }));
          if (files.length === 1) { const r = await saveBytes(files[0].name, files[0].bytes, 'pdf'); if (r) toast('Salvat: ' + r.name); return; }
          if (desk) { const r = await desk.saveFiles(files); if (r) toast(`${r.count} fișiere salvate.`); }
          else { const zip = fflate.zipSync(Object.fromEntries(files.map(f => [f.name, f.bytes])), { level: 0 }); await saveBytes(`${baseName()}-impartit.zip`, zip, 'zip'); }
        } catch (e) { idle(); toast(e.message || String(e), true); }
      });
      update();
      loadChapters().then(c => { if (!c.length || panel?.name !== 'split') return; chapters = c; o.mode = 'chapters'; drawModes(); update(); });
    },
  };

  /* ---------- PDF → Word ---------- */
  PANELS.word = {
    title: 'Exportă în Word',
    open(body, foot) {
      let mode = 'text';
      const scanNote = note('', 'warn'); scanNote.hidden = true;
      body.append(
        ctl('Tip de conversie', seg([['text', 'Text editabil'], ['image', 'Aspect identic']], 'text', v => { mode = v; desc.textContent = DESC[v]; })),
        scanNote);
      const DESC = {
        text: 'Reconstruiesc titlurile, paragrafele, textul îngroșat/înclinat, alinierea și fonturile, ca să poți edita ușor documentul în Word.',
        image: 'Fiecare pagină devine o imagine în Word: arată exact ca PDF-ul, dar textul nu se poate edita.',
      };
      const desc = note(DESC.text); body.append(desc);
      PdfToWord.textStats(state.doc).then(s => {
        if (s.avgChars < 25) { scanNote.textContent = 'Documentul pare scanat (nu are text). Paginile vor fi puse în Word ca imagini, fără text editabil.'; scanNote.hidden = false; }
      }).catch(() => {});
      footButtons(foot, 'Convertește și salvează .docx', async () => {
        try {
          busy('Se pregătește documentul…');
          const src = await buildOutput({ protect: false });
          const r = await PdfToWord.convert(src, { mode, onProgress: f => busy('Se convertește în Word…', f) });
          idle();
          const saved = await saveBytes(baseName() + '.docx', r.bytes, 'docx');
          if (saved) toast('Salvat: ' + saved.name + (r.scanned ? ` (${r.scanned} pagini scanate puse ca imagini)` : ''));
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
    busy('Se caută marginile…', 0);
    try {
      let u = null;
      for (let j = 0; j < idx.length; j++) {
        const b = await contentBox(idx[j]); busy('Se caută marginile…', (j + 1) / idx.length);
        if (b) u = u ? { x: Math.min(u.x, b.x), y: Math.min(u.y, b.y), x1: Math.max(u.x1, b.x1), y1: Math.max(u.y1, b.y1) } : b;
      }
      const pg = state.pages[cur], m = 10;
      if (!u) { toast('Pagina pare goală.', true); return; }
      state.crop = { page: cur, x: Math.max(0, u.x - m), y: Math.max(0, u.y - m), w: Math.min(pg.w, u.x1 + m) - Math.max(0, u.x - m), h: Math.min(pg.h, u.y1 + m) - Math.max(0, u.y - m) };
      cropChanged();
    } finally { idle(); }
  }
  let cropInfo = null;
  function cropChanged() { if (panel?.name !== 'crop') return; renderCropUI(); cropInfo?.(); }
  PANELS.crop = {
    title: 'Decupează',
    open(body, foot) {
      state.mode = 'crop'; state.crop = null; viewer.classList.add('drawmode');
      const sameSize = state.pages.every(p => Math.abs(p.w - state.pages[0].w) < 1 && Math.abs(p.h - state.pages[0].h) < 1);
      cropScope = sameSize ? 'all' : 'page';
      const dims = h('div', { class: 'note' }, 'Trage un dreptunghi peste zona pe care vrei s-o păstrezi.');
      cropInfo = () => {
        const c = state.crop; btn.disabled = !c;
        if (c) dims.innerHTML = `Zona păstrată: <b>${Math.round(c.w * 25.4 / 72)} × ${Math.round(c.h * 25.4 / 72)} mm</b>. O poți muta sau redimensiona din colț.`;
      };
      body.append(
        note('Trage pe pagină peste zona de păstrat, sau lasă-mă să găsesc automat marginile albe.', 'info'),
        ctl('Aplică pe', seg([['page', 'Pagina curentă'], ['all', 'Toate paginile']], cropScope, v => { cropScope = v; if (state.crop && v === 'page') state.crop.page = currentPage(); renderCropUI(); })),
        h('button', { class: 'btn', onclick: autoCrop }, ico('fit'), 'Detectează automat marginile'),
        dims);
      const btn = footButtons(foot, 'Decupează', async () => {
        const c = state.crop; if (!c) return;
        const boxes = cropTargets().map(i => {
          const pg = state.pages[i];
          const x0 = clamp(c.x, 0, pg.w), y0 = clamp(c.y, 0, pg.h), x1 = clamp(c.x + c.w, 0, pg.w), y1 = clamp(c.y + c.h, 0, pg.h);
          const [ax, ay] = pg.base.convertToPdfPoint(x0, y1), [bx, by] = pg.base.convertToPdfPoint(x1, y0);
          return { index: i, x0: Math.min(ax, bx), y0: Math.min(ay, by), x1: Math.max(ax, bx), y1: Math.max(ay, by) };
        });
        const ok = await applyBytes(b => PDFOps.cropPages(b, boxes), { flatten: true, msg: 'Se decupează…' });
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
    phone: { label: 'Telefon', find: t => [...t.matchAll(/(?<![\d+])(?:\+40|0040|0)\s?(?:7\d{2}|[23]\d{1,2})(?:[ .-]?\d{2,3}){2,3}(?!\d)/g)].filter(m => { const d = m[0].replace(/\D/g, '').replace(/^(0040|40)/, '0'); return d.length === 10; }) },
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
    title: 'Redactează',
    open(body, foot) {
      state.mode = 'redact'; viewer.classList.add('drawmode');
      const count = h('div', { class: 'note' }), found = h('div', { class: 'note info', hidden: true });
      redactInfo = () => {
        const n = state.items.filter(i => i.type === 'redact').length;
        count.textContent = n ? `${n} ${n === 1 ? 'zonă marcată' : 'zone marcate'} pentru ștergere definitivă.` : 'Nicio zonă marcată încă.';
        clearAll.disabled = !n;
      };
      const addBoxes = (boxes, label) => {
        const before = snap(), existing = new Set(state.items.filter(i => i.type === 'redact').map(i => `${i.page}:${Math.round(i.x)}:${Math.round(i.y)}`));
        const fresh = boxes.filter(b => !existing.has(`${b.page}:${Math.round(b.x)}:${Math.round(b.y)}`));
        found.hidden = false;
        if (!fresh.length) { found.textContent = boxes.length ? `Toate aparițiile de ${label} sunt deja marcate.` : `Nu am găsit ${label} în document.`; return; }
        for (const b of fresh) state.items.push({ id: ++uid, type: 'redact', ...b });
        renderItems(); commit(before); redactInfo();
        found.textContent = `Am marcat ${fresh.length} ${fresh.length === 1 ? 'apariție' : 'apariții'} de ${label}.`;
        const first = fresh[0]; goToPage(first.page + 1);
      };
      const run = async (finder, label) => { busy('Se caută în document…'); try { addBoxes(await findBoxes(finder), label); } catch (e) { toast(e.message, true); } finally { idle(); } };
      const q = h('input', { class: 'input', placeholder: 'Caută un cuvânt sau o expresie', onkeydown: e => { if (e.key === 'Enter') search(); } });
      const search = () => {
        const term = fold(q.value.trim()); if (!term) return;
        run(t => { const f = fold(t), out = []; let i = f.indexOf(term); while (i >= 0) { out.push([i, i + term.length]); i = f.indexOf(term, i + term.length); } return out; }, `„${q.value.trim()}”`);
      };
      const clearAll = h('button', { class: 'btn', onclick: () => { const before = snap(); state.items = state.items.filter(i => i.type !== 'redact'); renderItems(); commit(before); redactInfo(); } }, ico('trash'), 'Șterge toate marcajele');
      body.append(
        note('Trage peste textul, semnătura sau imaginea pe care vrei s-o ascunzi definitiv.', 'info'),
        ctl('Caută și ascunde', h('div', { class: 'row2' }, q, h('button', { class: 'btn', onclick: search }, 'Caută'))),
        ctl('Date personale (găsite și verificate automat)', h('div', { class: 'chips' }, Object.values(PRESETS).map(p => h('button', { class: 'chip', onclick: () => run(t => p.find(t).map(m => [m.index, m.index + m[0].length]), p.label) }, p.label)))),
        found, count, clearAll,
        note('La salvare, paginile cu zone redactate sunt refăcute ca imagini, ca informația ascunsă să dispară cu adevărat — nu mai poate fi copiată, căutată sau recuperată de sub dreptunghi.', 'warn'));
      redactInfo();
      footButtons(foot, 'Gata', closePanel, { cancel: false });
    },
    close() { redactInfo = null; },
  };

  /* ================= PAGE ORGANIZER ================= */
  let org = null;
  function openOrganizer() {
    if (!state.doc) return;
    if (state.encrypted) { toast('Documentul are restricții de securitate de la autor și nu poate fi modificat.', true); return; }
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
    const need = fn => () => { if (!org.sel.size) return toast('Selectează mai întâi una sau mai multe pagini (click, ⌘/Ctrl+click, Shift+click).'); fn(); };
    const bRotL = h('button', { class: 'tbtn', onclick: need(() => applyBytes(b => PDFOps.rotatePages(b, sel(), -90), { flatten: true, msg: 'Se rotesc paginile…' })) }, ico('rot-l'), h('span', {}, 'Stânga'));
    const bRotR = h('button', { class: 'tbtn', onclick: need(() => applyBytes(b => PDFOps.rotatePages(b, sel(), 90), { flatten: true, msg: 'Se rotesc paginile…' })) }, ico('rot-r'), h('span', {}, 'Dreapta'));
    const bDel = h('button', { class: 'tbtn', onclick: need(async () => { const s = sel(); if (await applyBytes(b => PDFOps.deletePages(b, s), { flatten: true, msg: 'Se șterg paginile…' })) { org && (org.sel = new Set()); toast(`${s.length} ${s.length === 1 ? 'pagină ștearsă' : 'pagini șterse'}. Poți anula cu ⌘/Ctrl+Z.`); } }) }, ico('trash'), h('span', {}, 'Șterge'));
    const bExt = h('button', { class: 'tbtn', onclick: need(async () => {
      try {
        const s = sel(); busy('Se extrag paginile…');
        const src = await buildOutput({ protect: false }); let out = await PDFOps.extractPages(src, s);
        if (state.protect) out = await PDFOps.protect(out, state.protect);
        idle();
        const label = s.length > 3 ? `${s.length}-pagini` : 'p' + s.map(i => i + 1).join('-');
        const r = await saveBytes(`${baseName()}-${label}.pdf`, out, 'pdf'); if (r) toast('Salvat: ' + r.name);
      } catch (e) { idle(); toast(e.message, true); }
    }) }, ico('extract'), h('span', {}, 'Extrage'));
    const bIns = h('button', { class: 'tbtn', onclick: () => pickPdfs(false, async files => {
      const f = files[0]; if (!f) return;
      const at = org.sel.size ? Math.max(...org.sel) + 1 : n;
      if (await applyBytes(b => PDFOps.insertPdf(b, f.bytes, at), { flatten: true, msg: 'Se inserează paginile…' })) toast(`Am inserat „${f.name}” după pagina ${at}.`);
    }) }, ico('plus'), h('span', {}, 'Inserează PDF'));
    const bAll = h('button', { class: 'tbtn', onclick: () => { org.sel = org.sel.size === n ? new Set() : new Set(state.pages.map((_, i) => i)); paintSel(); } }, h('span', {}, 'Selectează tot'));
    root.append(h('div', { class: 'orgbar' }, count, bAll, h('span', { class: 'vsep' }), bRotL, bRotR, bDel, bExt, bIns, h('span', { class: 'spacer' }),
      h('button', { class: 'btn primary', onclick: closeOrganizer }, 'Gata')));
    const grid = h('div', { class: 'orggrid' });
    const cards = state.pages.map((pg, i) => {
      const th = h('div', { class: 'othumb' }, h('div', { class: 'ph', style: `aspect-ratio:${pg.w}/${pg.h};width:${pg.w > pg.h ? 150 : 150 * pg.w / pg.h}px;height:auto` }));
      const card = h('div', { class: 'ocard', draggable: true, 'data-i': i, title: 'Dublu-click ca s-o deschizi' }, th, h('div', { class: 'num' }, String(i + 1)),
        h('div', { class: 'orot' },
          h('button', { title: 'Rotește la stânga', onclick: e => { e.stopPropagation(); applyBytes(b => PDFOps.rotatePages(b, [i], -90), { flatten: true }); } }, ico('rot-l')),
          h('button', { title: 'Rotește la dreapta', onclick: e => { e.stopPropagation(); applyBytes(b => PDFOps.rotatePages(b, [i], 90), { flatten: true }); } }, ico('rot-r'))));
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
        applyBytes(b => PDFOps.reorderPages(b, order), { flatten: true, msg: 'Se reordonează paginile…' }).then(ok => { if (ok && org) { org.sel = newSel; paintSel(); } });
      });
      grid.append(card);
      return card;
    });
    root.append(grid);
    const paintSel = () => {
      cards.forEach((c, i) => c.classList.toggle('sel', org.sel.has(i)));
      count.textContent = `${n} ${n === 1 ? 'pagină' : 'pagini'}${org.sel.size ? ` · ${org.sel.size} selectate` : ''}`;
      bAll.querySelector('span').textContent = org.sel.size === n ? 'Deselectează' : 'Selectează tot';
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
    if (pdfs.length < files.length) toast('Am ignorat fișierele care nu sunt PDF.', true);
    busy('Se încarcă fișierele…');
    try {
      for (const f of pdfs) {
        const item = { id: ++mergeId, name: f.name, bytes: f.bytes, pages: 0, thumb: null, error: null };
        try {
          if (await PDFOps.isEncrypted(f.bytes)) item.error = 'Protejat cu parolă';
          Object.assign(item, await thumbOf(f.bytes));
        } catch { item.error = item.error || 'Fișier PDF invalid'; }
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
    if (merge.length > 1) actions.append(h('button', { class: 'btn ghost', onclick: () => { merge.sort((a, b) => a.name.localeCompare(b.name, 'ro', { numeric: true })); refreshHome(); } }, ico('sort'), 'Sortează după nume'));
    if (merge.length) actions.append(h('button', { class: 'btn', onclick: () => pickPdfs(true, mergeAdd) }, ico('plus'), 'Adaugă'));
    if (merge.length) actions.append(h('button', { class: 'btn primary', disabled: ok.length < 2, onclick: doMerge }, ico('merge'), `Îmbină ${ok.length} fișiere`));
    if (!merge.length) {
      body.append(h('div', { class: 'dropzone' }, h('h3', {}, 'Alege PDF-urile pe care vrei să le îmbini'),
        h('p', {}, 'Le poți trage aici, chiar mai multe deodată. Apoi le aranjezi în ordinea dorită prin tragere.'),
        h('button', { class: 'btn primary', onclick: () => pickPdfs(true, mergeAdd) }, ico('plus'), 'Alege fișiere PDF')));
      return;
    }
    const total = ok.reduce((a, m) => a + m.pages, 0);
    body.append(h('p', { class: 'muted', style: 'margin:0 0 14px' }, `${ok.length} fișiere · ${total} pagini în total. Trage cardurile ca să schimbi ordinea.`));
    const list = h('div', { class: 'mlist' });
    let dragId = null;
    merge.forEach((m, idx) => {
      const card = h('div', { class: 'mcard' + (m.error ? ' err' : ''), draggable: true },
        h('span', { class: 'order' }, String(idx + 1)),
        h('button', { class: 'iconbtn mx', title: 'Scoate', onclick: () => { merge = merge.filter(x => x !== m); refreshHome(); } }, ico('x')),
        h('div', { class: 'othumb' }, m.thumb ? h('img', { src: m.thumb, style: 'max-width:100%;max-height:100%;box-shadow:var(--page-shadow)' }) : h('div', { class: 'ph' })),
        h('div', { class: 'mname', title: m.name }, m.name.replace(/\.pdf$/i, '')),
        h('div', { class: 'msub' }, m.error || `${m.pages} ${m.pages === 1 ? 'pagină' : 'pagini'} · ${fmtSize(m.bytes.length)}`));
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
    list.append(h('div', { class: 'mcard add', onclick: () => pickPdfs(true, mergeAdd) }, ico('plus'), 'Adaugă fișiere'));
    body.append(list);
  }
  async function doMerge() {
    const ok = merge.filter(m => !m.error); if (ok.length < 2) return;
    busy('Se îmbină fișierele…', 0);
    try {
      const bytes = await PDFOps.merge(ok, f => busy('Se îmbină fișierele…', f));
      const name = ok[0].name.replace(/\.pdf$/i, '') + '-imbinat.pdf';
      idle(); merge = [];
      await openDocument({ name, bytes, isNew: true });
      toast('Documentul îmbinat e gata. Verifică-l și apasă Salvează.');
    } catch (e) { idle(); toast(e.message, true); }
  }

  /* ================= WORD → PDF (home view) ================= */
  function drawWordView(body) {
    const pick = async () => {
      if (desk) { const [f] = await desk.pickFiles('word', false); if (f) convertWord(f); }
      else $('#wordIn').click();
    };
    body.append(h('div', { class: 'dropzone' },
      h('h3', {}, 'Alege documentul Word'),
      h('p', {}, desk ? 'Fișiere .docx — și .doc, .odt sau .rtf dacă ai Microsoft Word ori LibreOffice instalat. Le poți trage și aici.' : 'Conversia Word → PDF e disponibilă în aplicația desktop.'),
      h('button', { class: 'btn primary', onclick: pick, disabled: !desk }, ico('word'), 'Alege document')),
      h('p', { class: 'note', style: 'margin-top:14px' }, 'Pentru un rezultat identic folosesc automat Microsoft Word (pe Windows) sau LibreOffice, dacă sunt instalate. Altfel folosesc convertorul integrat, care păstrează textul, tabelele, imaginile și formatarea de bază.'));
  }
  $('#wordIn').onchange = async e => { const f = e.target.files[0]; e.target.value = ''; if (f) wordFromBrowserFile(f); };
  async function wordFromBrowserFile(f) {
    if (!f) return;
    if (!/\.(docx|doc|odt|rtf)$/i.test(f.name)) return toast('Alege un document Word (.docx).', true);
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
    if (!desk) return toast('Conversia Word → PDF e disponibilă în aplicația desktop.', true);
    busy('Se convertește documentul Word…');
    try {
      const r = await desk.wordToPdf(f.name, f.bytes);
      let pdf = r?.bytes, engine = r?.engine;
      if (!pdf) {
        if (!/\.docx$/i.test(f.name)) throw new Error('Pentru .doc, .odt sau .rtf e nevoie de Microsoft Word sau LibreOffice. Salvează documentul ca .docx și încearcă din nou.');
        pdf = await builtinDocxToPdf(f.bytes); engine = 'convertorul integrat';
      }
      idle();
      await openDocument({ name: f.name.replace(/\.\w+$/, '.pdf'), bytes: pdf, isNew: true });
      toast(`Convertit cu ${engine}. Verifică documentul și apasă Salvează.`);
    } catch (e) { idle(); toast(e.message || 'Conversia nu a reușit.', true); }
  }

  /* ================= TOOL GRID (home) ================= */
  const TOOL_LIST = [
    { sec: 'Organizează' },
    { id: 'merge', t: 'Îmbină PDF', d: 'Combină mai multe PDF-uri într-unul, în ordinea dorită.', i: 'merge', c: '#e5533d' },
    { id: 'split', t: 'Împarte PDF', d: 'Pe intervale, la fiecare N pagini sau automat pe capitole.', i: 'split', c: '#e5533d' },
    { id: 'organize', t: 'Organizează pagini', d: 'Reordonează, șterge, extrage sau adaugă pagini.', i: 'grid', c: '#e5533d' },
    { id: 'rotate', t: 'Rotește PDF', d: 'Rotește toate paginile sau doar pe cele alese.', i: 'rot-r', c: '#e5533d' },
    { sec: 'Optimizează și convertește' },
    { id: 'compress', t: 'Comprimă PDF', d: 'Fișier mai mic, cu textul la fel de clar.', i: 'compress', c: '#2e9e62' },
    { id: 'pdf2word', t: 'PDF în Word', d: 'Document .docx editabil, cu titluri și paragrafe.', i: 'word', c: '#2f6bf3' },
    { id: 'word2pdf', t: 'Word în PDF', d: 'Transformă un document Word în PDF.', i: 'pdf', c: '#2f6bf3' },
    { id: 'ocr', t: 'Recunoaște text (OCR)', d: 'Scanările devin text pe care îl poți selecta, căuta și exporta.', i: 'text', c: '#2e9e62' },
    { sec: 'Editează și securizează' },
    { id: 'sign', t: 'Semnează', d: 'Semnătura ta, un text și data, oriunde pe pagină.', i: 'pen', c: '#7c5ce6' },
    { id: 'watermark', t: 'Filigran', d: 'Text sau imagine peste pagini, ca „CONFIDENȚIAL”.', i: 'drop', c: '#7c5ce6' },
    { id: 'numbers', t: 'Numerotare pagini', d: 'Numere de pagină, cu sărirea automată a copertei.', i: 'hash', c: '#7c5ce6' },
    { id: 'crop', t: 'Decupează PDF', d: 'Taie marginile, manual sau detectate automat.', i: 'crop', c: '#7c5ce6' },
    { id: 'protect', t: 'Protejează cu parolă', d: 'Criptare AES-256, cu permisiuni de tipărire și copiere.', i: 'lock', c: '#d64545' },
    { id: 'redact', t: 'Redactează', d: 'Ascunde definitiv CNP, IBAN, e-mail sau orice text.', i: 'redact', c: '#d64545' },
  ];
  const startTool = id => id === 'merge' || id === 'word2pdf' ? setView(id) : openWithTool(id);
  // compact tool buttons for the home page
  function drawQuickTools(el, ids) {
    for (const id of ids) {
      const t = TOOL_LIST.find(x => x.id === id); if (!t) continue;
      el.append(h('button', { class: 'qtool', title: t.d, onclick: () => startTool(t.id) },
        h('span', { class: 'qicon', style: `--c:${t.c}` }, ico(t.i)), h('span', { class: 'qlabel' }, t.t)));
    }
  }
  function drawToolsView(body) {
    let grid = null;
    for (const t of TOOL_LIST) {
      if (t.sec) { body.append(h('div', { class: 'tsec' }, t.sec)); grid = h('div', { class: 'toolgrid' }); body.append(grid); continue; }
      grid.append(h('button', { class: 'tcard', onclick: () => t.id === 'merge' || t.id === 'word2pdf' ? setView(t.id) : openWithTool(t.id) },
        h('div', { class: 'ticon', style: `background:${t.c}` }, ico(t.i)), h('b', {}, t.t), h('small', {}, t.d)));
    }
  }
  function run(tool) {
    const map = { split: 'split', compress: 'compress', pdf2word: 'word', watermark: 'watermark', numbers: 'numbers', protect: 'protect', crop: 'crop', redact: 'redact' };
    if (map[tool]) return openPanel(map[tool]);
    if (tool === 'organize' || tool === 'rotate') { openOrganizer(); if (tool === 'rotate' && org) { org.sel = new Set(state.pages.map((_, i) => i)); drawOrganizer(); toast('Toate paginile sunt selectate — alege Stânga sau Dreapta.'); } return; }
    if (tool === 'sign') return openPop();
    if (tool === 'ocr') return OCR.start(true);
  }

  /* ================= toolbar wiring ================= */
  $('#pagesBtn').onclick = openOrganizer;
  $('#cropBtn').onclick = () => openPanel('crop');
  $('#redactBtn').onclick = () => openPanel('redact');
  $('#rotateBtn').dataset.menu = '1';
  $('#rotateBtn').onclick = e => {
    const rot = (idx, d) => { closePanel(); applyBytes(b => PDFOps.rotatePages(b, idx, d), { flatten: true, msg: 'Se rotește…' }); };
    const all = () => state.pages.map((_, i) => i);
    showMenu(e.currentTarget, [
      { head: `Pagina ${currentPage() + 1}` },
      { label: 'Rotește la dreapta', icon: 'rot-r', action: () => rot([currentPage()], 90) },
      { label: 'Rotește la stânga', icon: 'rot-l', action: () => rot([currentPage()], -90) },
      '-', { head: 'Toate paginile' },
      { label: 'Rotește toate la dreapta', icon: 'rot-r', action: () => rot(all(), 90) },
      { label: 'Rotește toate la stânga', icon: 'rot-l', action: () => rot(all(), -90) },
      '-', { label: 'Alege paginile…', icon: 'grid', action: openOrganizer },
    ]);
  };
  $('#moreBtn').dataset.menu = '1';
  $('#moreBtn').onclick = e => showMenu(e.currentTarget, [
    { head: 'Editează' },
    { label: 'Numerotare pagini', icon: 'hash', action: () => openPanel('numbers') },
    { label: 'Filigran', icon: 'drop', action: () => openPanel('watermark') },
    { label: 'Protejează cu parolă', icon: 'lock', action: () => openPanel('protect') },
    { label: 'Recunoaște text (OCR)', icon: 'text', action: () => OCR.start(true) },
    '-', { head: 'Exportă' },
    { label: 'Comprimă PDF', icon: 'compress', action: () => openPanel('compress') },
    { label: 'Împarte PDF', icon: 'split', action: () => openPanel('split') },
    { label: 'Exportă în Word (.docx)', icon: 'word', action: () => openPanel('word') },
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
