'use strict';
/* EverythingPDF — autofill.
   - "My Details": the user's own details, stored only on this computer.
   - Suggestions while typing in a text box (from My Details and texts typed before).
   - Fillable PDF forms: the form's text fields, checkboxes, radio buttons and lists become editable on the page;
     the values are written into the PDF on save (the fields stay fillable).
   - Auto-fill: fills form fields, or, on flat PDFs, places the details next to labels such as "Name: ______". */
const Fill = (() => {
  /* ---------------- My Details ---------------- */
  const FIELDS = [
    { k: 'name', label: 'Full name', ph: 'Jane Doe', ac: 'name' },
    { k: 'email', label: 'Email', ph: 'jane@example.com', ac: 'email', type: 'email' },
    { k: 'phone', label: 'Phone', ph: '+1 555 123 4567', ac: 'tel', type: 'tel' },
    { k: 'company', label: 'Company', ph: 'Acme Inc.', ac: 'organization' },
    { k: 'title', label: 'Job title', ph: 'Manager', ac: 'organization-title' },
    { k: 'address', label: 'Street address', ph: '123 Main Street', ac: 'street-address' },
    { k: 'city', label: 'City', ph: 'Springfield', ac: 'address-level2' },
    { k: 'zip', label: 'Postal code', ph: '12345', ac: 'postal-code' },
    { k: 'country', label: 'Country', ph: 'United States', ac: 'country-name' },
  ];
  // Words that label each detail on forms, in English and Romanian (compared without diacritics or punctuation).
  const LABELS = {
    name: ['name', 'full name', 'your name', 'printed name', 'print name', 'name printed', 'signer name', 'name of signer', 'contact name', 'driver name', 'nume', 'numele', 'nume complet', 'nume si prenume', 'numele si prenumele', 'prenume si nume', 'nume prenume', 'subsemnatul', 'subsemnata'],
    first: ['first name', 'given name', 'forename', 'prenume', 'prenumele'],
    last: ['last name', 'surname', 'family name', 'nume de familie'],
    email: ['email', 'e mail', 'mail', 'email address', 'e mail address', 'adresa de email', 'adresa email', 'adresa de e mail', 'posta electronica'],
    phone: ['phone', 'phone number', 'phone no', 'telephone', 'tel', 'tel no', 'mobile', 'mobile phone', 'cell', 'cell phone', 'telefon', 'nr telefon', 'nr de telefon', 'numar de telefon', 'mobil'],
    company: ['company', 'company name', 'organization', 'organisation', 'employer', 'business name', 'firma', 'societate', 'societatea', 'companie', 'compania', 'denumire', 'denumire firma'],
    title: ['title', 'job title', 'position', 'role', 'occupation', 'functie', 'functia', 'pozitie', 'ocupatie'],
    address: ['address', 'street address', 'street', 'mailing address', 'home address', 'adresa', 'domiciliu', 'domiciliul', 'domiciliat', 'domiciliat in', 'strada', 'sediu', 'sediul'],
    city: ['city', 'town', 'oras', 'orasul', 'localitate', 'localitatea', 'municipiu', 'municipiul'],
    zip: ['zip', 'zip code', 'postal code', 'postcode', 'post code', 'cod postal'],
    country: ['country', 'tara', 'tara de resedinta'],
    date: ['date', 'dated', 'date signed', 'signing date', 'today s date', 'data', 'data semnarii', 'data completarii', 'data intocmirii'],
  };
  const fold = s => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9@.+]+/g, ' ').trim();
  const words = s => fold(s).replace(/[.@+]/g, ' ').replace(/\s+/g, ' ').trim();
  const profile = () => store.get('profile', {});
  const hasProfile = () => FIELDS.some(f => (profile()[f.k] || '').trim());
  // every value auto-fill can use, by key (first/last name and the date are derived)
  function values() {
    const p = profile(), v = {};
    for (const f of FIELDS) if ((p[f.k] || '').trim()) v[f.k] = p[f.k].trim();
    if (v.name) { const parts = v.name.split(/\s+/); if (parts.length > 1) { v.first = parts.slice(0, -1).join(' '); v.last = parts[parts.length - 1]; } }
    v.date = formatDate(Date.now(), dateFormat());
    return v;
  }
  const labelOf = k => ({ first: 'First name', last: 'Last name', date: 'Today’s date' }[k] || FIELDS.find(f => f.k === k)?.label || k);
  // which detail a label is asking for: the longest known phrase at the end of the label wins
  function keyFor(label) {
    const w = words(label); if (!w) return null;
    let best = null, len = 0;
    for (const [k, list] of Object.entries(LABELS)) for (const phrase of list) {
      if ((w === phrase || w.endsWith(' ' + phrase)) && phrase.length > len) { best = k; len = phrase.length; }
    }
    return best;
  }

  /* ---------------- history of typed texts ---------------- */
  function remember(text) {
    const t = String(text || '').trim();
    if (t.length < 2 || t.length > 120 || /^(text|your signature)$/i.test(t)) return;
    const h = store.get('textHistory', []).filter(x => x !== t);
    h.unshift(t); store.set('textHistory', h.slice(0, 40));
  }

  /* ---------------- suggestions while typing ---------------- */
  let ac = null;      // { el, list, rows, active, set, accept }
  function closeSuggest() { ac?.box.remove(); ac = null; }
  function candidates(q) {
    const v = values(), out = [], seen = new Set(), fq = fold(q);
    const add = (value, label) => {
      const key = fold(value); if (!key || seen.has(key) || key === fq) return;
      if (fq && !(key.startsWith(fq) || key.includes(' ' + fq))) return;
      seen.add(key); out.push({ value, label });
    };
    for (const k of ['name', 'email', 'phone', 'company', 'title', 'address', 'city', 'zip', 'country', 'date']) if (v[k]) add(v[k], labelOf(k));
    for (const h of store.get('textHistory', [])) add(h, 'Recent');
    return out.slice(0, fq ? 7 : 9);
  }
  // el: a contenteditable span or an <input>. get/set read and replace its text.
  function attach(el, { get, set, startOpen = false }) {
    const show = () => {
      const q = get().trim(), list = candidates(startOpen && /^text$/i.test(q) ? '' : q);
      if (!list.length || document.activeElement !== el) { closeSuggest(); return; }
      if (!ac || ac.el !== el) { closeSuggest(); const box = document.createElement('div'); box.className = 'acmenu'; box.addEventListener('pointerdown', e => e.preventDefault()); document.body.append(box); ac = { el, box, active: -1, set }; }
      ac.list = list; ac.active = -1; ac.set = set;
      ac.box.innerHTML = '';
      list.forEach((c, i) => {
        const b = document.createElement('button'); b.className = 'acrow' + (i === 0 ? ' first' : '');
        const v = document.createElement('span'); v.className = 'acval'; v.textContent = c.value;
        const l = document.createElement('small'); l.textContent = c.label;
        b.append(v, l); b.onclick = () => pick(i);
        ac.box.append(b);
      });
      const hint = document.createElement('div'); hint.className = 'achint'; hint.textContent = 'Tab to complete · ↑↓ to choose'; ac.box.append(hint);
      const r = el.getBoundingClientRect(), bh = ac.box.offsetHeight;
      ac.box.style.left = clamp(r.left, 8, innerWidth - ac.box.offsetWidth - 8) + 'px';
      ac.box.style.top = (r.bottom + 6 + bh < innerHeight ? r.bottom + 6 : Math.max(8, r.top - 6 - bh)) + 'px';
    };
    const paint = () => ac?.box.querySelectorAll('.acrow').forEach((b, i) => b.classList.toggle('on', i === ac.active));
    const pick = i => { const c = ac?.list[i]; if (!c) return; ac.set(c.value); closeSuggest(); };
    el.addEventListener('input', show);
    el.addEventListener('focus', () => { if (startOpen) show(); });
    el.addEventListener('blur', () => setTimeout(() => { if (ac?.el === el && document.activeElement !== el) closeSuggest(); }, 0));
    el.addEventListener('keydown', e => {
      if (!ac || ac.el !== el) return;
      const n = ac.list.length;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault(); e.stopImmediatePropagation();
        ac.active = e.key === 'ArrowDown' ? (ac.active + 1) % n : (ac.active <= 0 ? n - 1 : ac.active - 1);
        paint();
      }
      else if (e.key === 'Tab') { e.preventDefault(); e.stopImmediatePropagation(); pick(ac.active >= 0 ? ac.active : 0); }
      else if (e.key === 'Enter' && ac.active >= 0) { e.preventDefault(); e.stopImmediatePropagation(); pick(ac.active); }
      else if (e.key === 'Escape') { e.stopImmediatePropagation(); e.preventDefault(); closeSuggest(); }
    }, true);
    if (startOpen && document.activeElement === el) setTimeout(show, 0);
  }
  addEventListener('resize', closeSuggest);
  document.addEventListener('scroll', e => { if (ac && !ac.box.contains(e.target)) closeSuggest(); }, true);

  /* ---------------- fillable PDF forms ---------------- */
  const cache = new WeakMap();      // doc → Map(page → widgets)
  async function widgets(i) {
    let c = cache.get(state.doc); if (!c) cache.set(state.doc, c = new Map());
    if (c.has(i)) return c.get(i);
    const p = state.pages[i]; let out = [];
    try {
      out = (await p.page.getAnnotations({ intent: 'display' })).filter(a => a.subtype === 'Widget' && a.fieldName && a.rect && !a.hidden &&
        (a.fieldType === 'Tx' || a.fieldType === 'Ch' || (a.fieldType === 'Btn' && (a.checkBox || a.radioButton))));
    } catch { out = []; }
    c.set(i, out);
    return out;
  }
  const rectOf = (p, a) => { const [x1, y1, x2, y2] = p.base.convertToViewportRectangle(a.rect); return { x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.abs(x2 - x1), h: Math.abs(y2 - y1) }; };
  // the value the app shows for a field: what the user typed, else what the PDF already holds
  function current(a) {
    if (state.form.has(a.fieldName)) return state.form.get(a.fieldName);
    if (a.checkBox) return !!a.fieldValue && a.fieldValue !== 'Off';
    if (a.radioButton) return a.fieldValue && a.fieldValue !== 'Off' ? a.fieldValue : '';
    return Array.isArray(a.fieldValue) ? a.fieldValue[0] || '' : a.fieldValue || '';
  }
  function setValue(name, v) {
    state.form.set(name, v);
    for (const el of document.querySelectorAll('.ffield')) {
      if (el.dataset.name !== name) continue;
      if (el.type === 'checkbox') el.checked = !!v;
      else if (el.type === 'radio') el.checked = el.value === v;
      else if (el.value !== v) el.value = v;
    }
    changed();
  }
  function layerOf(p) {
    let l = p.el.querySelector('.forms');
    if (!l) { l = document.createElement('div'); l.className = 'forms'; p.el.insertBefore(l, p.layer); }
    return l;
  }
  async function decorate(p) {
    if (p.formDone) return; p.formDone = true;
    const doc = state.doc, i = state.pages.indexOf(p), list = await widgets(i);
    if (doc !== state.doc || !p.el.isConnected || !list.length) return;
    const l = layerOf(p);
    for (const a of list) {
      const r = rectOf(p, a); if (r.w < 3 || r.h < 3) continue;
      let el;
      if (a.fieldType === 'Tx') {
        el = document.createElement(a.multiLine ? 'textarea' : 'input');
        if (!a.multiLine) el.type = 'text';
        el.value = current(a); if (a.maxLen) el.maxLength = a.maxLen;
        el.style.textAlign = ['left', 'center', 'right'][a.textAlignment] || 'left';
        const fs = a.defaultAppearanceData?.fontSize || Math.min(12, r.h * (a.multiLine ? 0.42 : 0.68));
        el.style.fontSize = `calc(var(--scale-factor) * ${Math.max(5, Math.min(fs, r.h * 0.85)).toFixed(2)}px)`;
        el.oninput = () => setValue(a.fieldName, el.value);
        attach(el, { get: () => el.value, set: v => { el.value = v; setValue(a.fieldName, v); } });
      } else if (a.fieldType === 'Ch') {
        el = document.createElement('select');
        for (const o of a.options || []) { const op = document.createElement('option'); op.value = o.exportValue ?? o.displayValue; op.textContent = o.displayValue ?? o.exportValue; el.append(op); }
        el.value = current(a);
        el.onchange = () => setValue(a.fieldName, el.value);
      } else {
        el = document.createElement('input'); el.type = a.checkBox ? 'checkbox' : 'radio';
        if (a.radioButton) { el.name = 'rb-' + i + '-' + a.fieldName; el.value = a.buttonValue; el.checked = current(a) === a.buttonValue; el.onchange = () => setValue(a.fieldName, a.buttonValue); }
        else { el.checked = !!current(a); el.onchange = () => setValue(a.fieldName, el.checked); }
      }
      el.className = 'ffield ' + (a.fieldType === 'Tx' ? 'ftext' : a.fieldType === 'Ch' ? 'fchoice' : 'fcheck');
      el.dataset.name = a.fieldName; el.title = a.alternativeText || '';
      el.disabled = !!a.readOnly || !!state.encrypted;
      el.spellcheck = false; el.autocomplete = 'off';
      Object.assign(el.style, { left: r.x / p.w * 100 + '%', top: r.y / p.h * 100 + '%', width: r.w / p.w * 100 + '%', height: r.h / p.h * 100 + '%' });
      el.addEventListener('pointerdown', e => e.stopPropagation());
      el.addEventListener('click', e => e.stopPropagation());
      el.addEventListener('keydown', e => { if (e.key !== 'Tab') e.stopPropagation(); });
      l.append(el);
    }
  }
  async function hasForm() {
    for (let i = 0; i < state.pages.length; i++) if ((await widgets(i)).length) return true;
    return false;
  }

  /* ---------------- auto-fill ---------------- */
  // text the label of a form field: its tooltip, else the words just left of it or just above it
  async function fieldLabel(i, a, lines) {
    if (a.alternativeText && keyFor(a.alternativeText)) return a.alternativeText;
    const p = state.pages[i], r = rectOf(p, a), cy = r.y + r.h / 2;
    let best = '';
    for (const l of lines) {
      if (Math.abs(l.y - l.size * 0.35 - cy) < Math.max(r.h * 0.7, l.size)) {          // same row, left of the field
        const left = l.items.filter(t => t.x + t.w <= r.x + 2 && r.x - (t.x + t.w) < 260);
        if (left.length) best = left.slice(-5).map(t => t.str).join(' ');
      }
    }
    if (!best) {                                                                         // label right above the field
      const above = lines.filter(l => l.y <= r.y + 2 && r.y - l.y < Math.max(18, r.h * 1.6) && l.x0 < r.x + r.w && l.x1 > r.x - 4).pop();
      if (above) best = above.items.filter(t => t.x < r.x + r.w && t.x + t.w > r.x - 4).map(t => t.str).join(' ');
    }
    return best.replace(/[:*]+\s*$/, '') || a.fieldName.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_\d\[\].]+/g, ' ');
  }
  // On a flat PDF: "Label:" followed by nothing, underscores or dots → where the answer goes.
  // Character positions inside a text run: real glyph widths (measured with a similar font and scaled to the
  // run's width), since dots and underscores are much narrower or wider than letters.
  const mctx = document.createElement('canvas').getContext('2d');
  function blanksOnLine(line) {
    const chars = [];                       // every character with its x position
    let prevEnd = null;
    mctx.font = '100px Helvetica, Arial, sans-serif';
    for (const it of line.items) {
      if (prevEnd !== null && it.x - prevEnd > it.size * 0.2) chars.push({ ch: ' ', x: prevEnd, x1: it.x });
      const ws = [...it.str].map(ch => mctx.measureText(ch).width), total = ws.reduce((a, b) => a + b, 0) || 1, k = it.w / total;
      let x = it.x;
      [...it.str].forEach((ch, c) => { const w = ws[c] * k; chars.push({ ch, x, x1: x + w }); x += w; });
      prevEnd = it.x + it.w;
    }
    const text = chars.map(c => c.ch).join(''), out = [];
    const re = /([\p{L}][\p{L}0-9 .'’\/-]{0,48}?)\s*(?::|(?=\s*[_.…]{4,}))\s*([_.…\s]*)/gu;
    let m;
    while ((m = re.exec(text))) {
      const key = keyFor(m[1]);
      const end = m.index + m[0].length, after = text.slice(end);
      const filled = /^[^\s_.…]/.test(after) && !/^\p{L}[\p{L} .'’\/-]{0,48}?\s*(?::|[_.…]{4,})/u.test(after);
      if (key && !filled) {
        const blank = m[2], startIdx = m.index + m[0].length - blank.length, lead = blank.search(/[_.…]/);
        const at = chars[startIdx + (lead >= 0 ? lead : 0)] || chars[chars.length - 1];
        const x = lead >= 0 ? at.x + line.size * 0.15 : (chars[startIdx - 1]?.x1 ?? at.x) + line.size * 0.35;
        out.push({ key, x, label: m[1].trim() });
      }
      if (m[0].length === 0) re.lastIndex++;
    }
    return out;
  }
  async function autoFill() {
    if (!state.doc) return;
    if (state.encrypted) { toast('This document has security restrictions and can’t be modified.', true); return; }
    const v = values();
    if (!hasProfile()) {
      const go = await ask({ tone: 'save', title: 'Add your details first', message: 'Auto-fill uses your name, email, phone and address. They’re saved only on this computer.',
        buttons: [{ label: 'Not Now', value: false }, { label: 'Add My Details', value: true, kind: 'primary' }] });
      if (go) openProfile();
      return;
    }
    busy('Looking for fields to fill…');
    let fields = 0, placed = 0;
    const before = snap(), skipped = new Set();
    try {
      const form = await hasForm();
      for (let i = 0; i < state.pages.length; i++) {
        const lines = await Nav.pageLines(i);
        if (form) {
          for (const a of await widgets(i)) {
            if (a.fieldType !== 'Tx' || a.readOnly || String(current(a)).trim()) continue;
            const k = keyFor(await fieldLabel(i, a, lines));
            if (k && v[k]) { setValue(a.fieldName, v[k]); fields++; } else if (k) skipped.add(labelOf(k));
          }
          continue;
        }
        const pg = state.pages[i];
        for (const line of lines) for (const b of blanksOnLine(line)) {
          if (!v[b.key]) { skipped.add(labelOf(b.key)); continue; }
          const fs = clamp(Math.round(line.size * 2) / 2, 7, 16);
          const y = line.y - fs * 1.05;
          if (state.items.some(it => it.page === i && Math.abs(it.y - y) < fs && it.x < b.x + 40 && it.x + it.w > b.x - 4)) continue;   // already filled
          // plain text, like handwriting on a form (not the last style used for free text)
          const it = { id: ++uid, page: i, type: 'text', text: v[b.key], fontSize: fs, ...TEXT_DEFAULTS, w: 0, h: 0, x: b.x, y };
          if (b.key === 'date') { it.date = Date.now(); it.fmt = dateFormat(); }
          state.items.push(it); placed++;
          if (b.x > pg.w - 20) it.x = pg.w - 60;
        }
      }
    } finally { idle(); }
    if (placed) { renderItems(); commit(before); }
    const n = fields + placed;
    if (!n) toast(skipped.size ? `Found fields for ${[...skipped].join(', ')}, but those details are empty in My Details.` : 'No fields to fill were found in this document.', !skipped.size);
    else toast(`Filled ${n} ${n === 1 ? 'field' : 'fields'}. Check them — you can edit, move or delete any of them.` + (skipped.size ? ` Missing in My Details: ${[...skipped].join(', ')}.` : ''));
  }

  /* ---------------- My Details page ---------------- */
  function openProfile() { if (state.doc && !onHome()) goHome(); setView('profile'); }
  function drawProfileView(body) {
    const p = profile();
    const intro = document.createElement('p'); intro.className = 'muted'; intro.style.margin = '0 0 18px';
    intro.textContent = 'Saved only on this computer. Used by Fill and Auto-fill, and suggested while you type in a text box.';
    const grid = document.createElement('div'); grid.className = 'profgrid';
    const status = document.createElement('span'); status.className = 'profsaved';
    let t;
    for (const f of FIELDS) {
      const lab = document.createElement('label'); lab.className = 'proffield' + (f.k === 'address' ? ' wide' : '');
      const s = document.createElement('span'); s.textContent = f.label;
      const inp = document.createElement('input'); inp.className = 'input'; inp.type = f.type || 'text'; inp.placeholder = f.ph; inp.autocomplete = f.ac; inp.value = p[f.k] || ''; inp.spellcheck = false;
      inp.oninput = () => {
        const cur = profile(); cur[f.k] = inp.value; store.set('profile', cur);
        clearTimeout(t); status.textContent = 'Saved'; status.classList.add('on'); t = setTimeout(() => status.classList.remove('on'), 1400);
      };
      lab.append(s, inp); grid.append(lab);
    }
    const foot = document.createElement('div'); foot.className = 'proffoot';
    const hist = store.get('textHistory', []);
    const clear = document.createElement('button'); clear.className = 'btn ghost small'; clear.textContent = `Clear typing history (${hist.length})`; clear.disabled = !hist.length;
    clear.onclick = () => { store.set('textHistory', []); clear.textContent = 'Clear typing history (0)'; clear.disabled = true; };
    foot.append(status, clear);
    body.append(intro, grid, foot);
  }

  /* ---------------- toolbar: Fill ---------------- */
  $('#fillBtn').dataset.menu = '1';
  $('#fillBtn').onclick = e => {
    const v = values(), entries = [{ head: 'Insert your details' }];
    const keys = ['name', 'email', 'phone', 'company', 'title', 'address', 'city', 'zip', 'country'].filter(k => v[k]);
    for (const k of keys) entries.push({ label: `${labelOf(k)}: ${v[k].length > 34 ? v[k].slice(0, 33) + '…' : v[k]}`, icon: 'text', action: () => startPlacing({ type: 'text', text: v[k] }) });
    if (!keys.length) entries.push({ label: 'Add your details…', icon: 'user', action: openProfile });
    entries.push('-', { label: 'Auto-fill this document', icon: 'wand', action: autoFill });
    if (keys.length) entries.push({ label: 'Edit my details…', icon: 'user', action: openProfile });
    Tools.showMenu(e.currentTarget, entries);
  };

  return { attach, closeSuggest, remember, decorate, autoFill, hasForm, drawProfileView, openProfile, keyFor, blanksOnLine, values };
})();
