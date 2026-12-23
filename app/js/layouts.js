'use strict';
/* EverythingPDF — saved layouts: where the signature, name, date… go on a form that comes back often.
   Placed once and saved under a name, they are added to the next document in one click, with that day's date. */
const Layouts = (() => {
  const all = () => store.get('layouts', []);
  const LIBS = { sig: loadLib, ini: loadInitials };
  // saved signatures are pointed to, not copied: deleting a signature really removes it
  const mark = s => { let h = 5381; for (let i = 0; i < s.length; i++) h = (h * 33 ^ s.charCodeAt(i)) >>> 0; return s.length + ':' + h; };
  const inLib = src => { for (const k in LIBS) if (LIBS[k]().some(s => s.src === src)) return { lib: k, mark: mark(src) }; return null; };
  const srcOf = r => LIBS[r.lib]?.().find(s => mark(s.src) === r.mark)?.src;
  // tied to the words of one document: highlights, redactions, edits of the document's own text
  const fits = i => !['redact', 'mark'].includes(i.type) && !i.cover && !i.erased && !i.fresh;
  const count = n => n === 1 ? '1 item' : n + ' items';
  function put(list) {
    store.set('layouts', list);
    if (JSON.stringify(all()) === JSON.stringify(list)) return true;
    toast('There is no room left for another layout. Delete one in Settings first.', true); return false;
  }

  async function save() {
    if (!state.doc) return;
    typing?.finish();
    const items = state.items.filter(fits), out = state.items.length - items.length;
    if (!items.length) return toast('First place your signature, name or date on this document. Then save where they are as a layout.', true);
    const name = await ask({
      tone: 'save', title: 'Save as layout',
      message: `Remembers where the ${count(items.length)} on this document go. Next time, one click adds them, with that day’s date.`
        + (out ? ' Highlights, redactions and changes to the document’s own text are left out.' : ''),
      input: { label: 'Layout name', placeholder: 'For example the broker’s name' },
      buttons: [{ label: 'Cancel', value: null }, { label: 'Save Layout', value: 'save', kind: 'primary' }],
    });
    if (!name) return;
    const list = all(), at = list.findIndex(l => l.name.toLowerCase() === name.toLowerCase());
    if (at >= 0 && !(await ask({ title: `Replace “${list[at].name}”?`, message: 'There is already a layout with this name.',
      buttons: [{ label: 'Cancel', value: false }, { label: 'Replace', value: true, kind: 'primary' }] }))) return;
    const lay = { name, pages: state.pages.length, items: items.map(i => {
      const { id, ...it } = i, pg = state.pages[i.page]; it.pw = pg.w; it.ph = pg.h;
      const ref = it.type === 'image' && inLib(it.src); if (ref) { it.ref = ref; delete it.src; }
      if (PdfFonts.has(it.font)) it.font = PdfFonts.get(it.font).like;
      delete it.pdfFont;
      return it;
    }) };
    if (at >= 0) list[at] = lay; else list.push(lay);
    if (put(list)) toast(`Layout “${name}” saved. You’ll find it under Sign.`);
  }

  function apply(name) {
    const lay = all().find(l => l.name === name); if (!lay || !state.doc) return;
    if (state.encrypted) return toast('This document has security restrictions and can’t be modified.', true);
    typing?.finish(); stopPlacing(); Annot.setTool(null); Annot.setEdit(false);
    const before = snap(), n = state.pages.length, added = []; let missing = 0;
    for (const s of lay.items) {
      const { ref, pw, ph, ...it } = s;
      // what was on the last page of a longer document goes on the last page of this one too
      const page = lay.pages > 1 && s.page === lay.pages - 1 ? n - 1 : s.page, pg = state.pages[page];
      if (ref) it.src = srcOf(ref);
      if (!pg || (it.type === 'image' && !it.src)) { missing++; continue; }
      it.id = ++uid; it.page = page; it.x *= pg.w / pw; it.y *= pg.h / ph;
      if (it.date) { it.date = Date.now(); it.text = formatDate(it.date, it.fmt); }
      state.items.push(it); added.push(it);
    }
    if (!added.length) return toast(`Nothing was added: the pages or the signature of “${name}” aren’t there.`, true);
    state.sel = null; renderItems();
    for (const it of added) { const pg = state.pages[it.page]; it.x = clamp(it.x, 0, Math.max(0, pg.w - it.w)); it.y = clamp(it.y, 0, Math.max(0, pg.h - it.h)); }
    positionItems(); commit(before);
    const show = added.find(i => i.type === 'image') || added[0];
    $(`.item[data-id="${show.id}"]`)?.scrollIntoView({ block: 'center', inline: 'nearest' });
    toast(`“${name}” added: ${count(added.length)}.` + (missing ? ` ${count(missing)} left out: the page or the signature isn’t there.` : ' Check the position before you save.'));
  }

  const entries = () => [...all().map(l => ({ label: l.name, icon: 'doc', action: () => apply(l.name) })),
    ...(all().length ? ['-'] : []), { label: 'Save as layout…', icon: 'plus', action: save }];
  const menu = anchor => Tools.showMenu(anchor, [{ head: 'Saved layouts' }, ...entries()]);

  // the part at the bottom of the Sign menu
  function section(pop) {
    const h = document.createElement('div'); h.className = 'pophead'; h.textContent = 'Saved layouts'; pop.append(h);
    const box = document.createElement('div'); box.className = 'laylist'; pop.append(box);
    for (const l of all()) {
      const b = document.createElement('button'); b.className = 'layrow'; b.innerHTML = icon('doc') + '<span></span>'; $('span', b).textContent = l.name;
      b.title = `Add ${count(l.items.length)} to this document`; b.onclick = () => { closePop(); apply(l.name); }; box.append(b);
    }
    const s = document.createElement('button'); s.className = 'layrow save'; s.innerHTML = icon('plus') + '<span>Save as layout…</span>';
    s.title = 'Remember where the signature, name and date go on this form'; s.onclick = () => { closePop(); save(); }; pop.append(s);
  }

  // Settings: rename and delete
  function settings(sec, row) {
    const box = document.createElement('div'); sec.append(box);
    const draw = () => {
      box.innerHTML = '';
      if (!all().length) return box.append(row('No layouts yet', 'Place your signature, name and date on a form you sign often, then choose Sign, “Save as layout”.', document.createElement('span')));
      for (const l of all()) {
        const c = document.createElement('div'); c.className = 'setinline';
        const r = document.createElement('button'); r.className = 'btn small'; r.textContent = 'Rename…';
        r.onclick = async () => {
          const name = await ask({ tone: 'save', title: 'Rename layout', input: { label: 'Layout name', value: l.name }, buttons: [{ label: 'Cancel', value: null }, { label: 'Rename', value: 'ok', kind: 'primary' }] });
          if (!name || name === l.name) return;
          if (all().some(x => x.name !== l.name && x.name.toLowerCase() === name.toLowerCase())) return toast('There is already a layout with this name.', true);
          put(all().map(x => x.name === l.name ? { ...x, name } : x)); draw();
        };
        const d = document.createElement('button'); d.className = 'iconbtn'; d.title = 'Delete layout'; d.innerHTML = icon('trash');
        d.onclick = async () => {
          if (await ask({ tone: 'danger', title: `Delete “${l.name}”?`, message: 'Documents you already signed with it are not affected.', buttons: [{ label: 'Cancel', value: false }, { label: 'Delete', value: true, kind: 'primary' }] })) { put(all().filter(x => x.name !== l.name)); draw(); }
        };
        c.append(r, d); box.append(row(l.name, count(l.items.length) + (l.pages > 1 ? `, from a document with ${l.pages} pages` : ''), c));
      }
    };
    draw();
  }
  const uses = src => { const m = mark(src); return all().filter(l => l.items.some(i => i.ref?.mark === m)).length; };
  return { save, apply, menu, section, settings, uses };
})();
