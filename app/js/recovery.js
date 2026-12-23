'use strict';
/* EverythingPDF — unsaved work survives a crash. Every few seconds a copy of each changed document is kept in the app's own
   folder on this computer (main.js writes it). It is deleted when the document is saved or closed; what is left after a crash,
   a power cut or a forced restart is offered at the next start. */
const Recovery = (() => {
  const back = window.desktop?.recovery;
  if (!back) return { offer: async () => {}, drop() {}, tick: async () => {} };
  const EVERY = 3000;
  let busyNow = false, pause = 0;

  // the words in the text box being typed in, which the document only gets when typing ends
  function liveText(t) {
    if (t !== activeTab || !typing) return null;
    const s = $(`.item[data-id="${typing.it.id}"]`)?.firstChild?.innerText?.replace(/\n+$/, '');
    return s?.trim() && s !== typing.it.text ? s : null;
  }
  function drop(t) {
    if (t.recId) back.drop(t.recId);
    t.recId = t.recVer = t.recBytes = null;
  }
  async function tick() {
    if (busyNow || Date.now() < pause) return;
    busyNow = true;
    try {
      for (const t of [...tabs]) {
        const s = t === activeTab ? state : t, live = liveText(t);
        if (!tabDirty(t) && live == null) { if (t.recId) drop(t); continue; }
        const ver = s.version + '|' + (live ?? '');
        if (ver === t.recVer || !s.bytes) continue;
        const id = t.recId ||= crypto.randomUUID(), bytes = s.bytes, old = t.recVer;
        const items = s.items.filter(i => !i.fresh || (live != null && i === typing.it)).map(i => {
          if (live == null || i !== typing.it) return i;
          const { fresh, ...rest } = i; return { ...rest, text: live };
        });
        const doc = { name: t.name, path: t.path && !t.path.startsWith('mem:') ? t.path : null, isNew: !!t.isNew,
          items, fonts: PdfFonts.pack(items), form: [...(s.form || new Map())], hadPassword: !!s.protect };   // the password itself is never written to disk
        t.recVer = ver;
        const ok = await back.save(id, doc, bytes === t.recBytes ? null : bytes).catch(() => false);
        if (t.recId !== id) continue;                      // saved or closed in the meantime
        if (ok) t.recBytes = bytes; else { t.recVer = old; t.recBytes = null; pause = Date.now() + 30000; }     // disk full…: try again later
      }
    } finally { busyNow = false; }
  }
  setInterval(tick, EVERY);

  async function offer() {
    const list = await back.found().catch(() => []);
    if (!list.length) return;
    const one = list.length === 1;
    const v = await ask({
      tone: 'save', title: one ? 'Restore your unsaved document?' : `Restore ${list.length} unsaved documents?`,
      message: `EverythingPDF closed before ${one ? 'this document was' : 'these documents were'} saved. Your changes are still here.`,
      items: list.map(r => `${r.name}, ${fmtDate(r.savedAt).replace(/^[TY]/, c => c.toLowerCase())}`),
      buttons: [{ label: 'Delete Changes', value: 'delete', kind: 'danger', left: true }, { label: 'Not Now', value: null }, { label: 'Restore', value: 'restore', kind: 'primary' }],
    });
    if (v === 'delete') { for (const r of list) back.drop(r.id); return; }
    if (v !== 'restore') return;                           // asked again at the next start
    let password = false, failed = 0;
    for (const r of list) {
      const d = await back.open(r.id).catch(() => null);
      if (!d) { failed++; continue; }
      const had = new Set(tabs);
      await openDocument({ name: d.name, path: d.path, bytes: d.bytes, isNew: d.isNew, restored: true,
        moved: { items: d.items, fonts: d.fonts, form: d.form, dirty: true } });
      const t = tabs.find(x => !had.has(x));
      if (!t) { failed++; continue; }
      t.recId = r.id;                                      // the same copy goes on being used
      password ||= d.hadPassword;
    }
    if (failed) toast(failed === 1 ? 'One document couldn’t be restored.' : `${failed} documents couldn’t be restored.`, true);
    else if (password) toast('Restored. Set the password again before you save: passwords are not kept.');
    else toast(one ? 'Restored. Save it to keep your changes.' : 'Restored. Save them to keep your changes.');
  }
  return { offer, drop, tick };
})();
