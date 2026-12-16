'use strict';
/* EverythingPDF — split view: other open documents shown beside the one being edited.
   Drag a document's tab onto the page area (or right-click a tab → View Side by Side). Up to 3 extra documents.
   The main document is the one the toolbar edits; "Edit Here" on a side document swaps the two. */
const Split = (() => {
  const box = $('#splits'), work = $('#editor .work');
  const MAX = 3, TAB_MIME = 'application/x-epdf-tab';
  let panes = [];            // { tab, el, body, pagesEl, pages: [{ page, w, h, el, done }], io, scale }

  const isSplit = t => panes.some(p => p.tab === t);
  // the edited document gets narrower or wider: fit it to its new width and keep the reading position
  function refitMain() {
    if (!state.doc || !state.pages.length || onHome()) return;
    const s = clamp(fitScale(false), 0.25, 4); if (Math.abs(s - state.scale) < 0.001) return;
    const a = captureAnchor(); state.scale = s; layoutPages(); restoreAnchor(a);
    clearTimeout(rerenderTimer); rerenderTimer = setTimeout(() => state.pages.forEach(renderPage), 140);
  }

  function build(p) {
    const t = p.tab;
    p.el = document.createElement('section'); p.el.className = 'spane';
    const head = document.createElement('div'); head.className = 'shead';
    const name = document.createElement('span'); name.className = 'sname'; name.textContent = t.name.replace(/\.pdf$/i, ''); name.title = t.name;
    const edit = document.createElement('button'); edit.className = 'btn small ghost'; edit.textContent = 'Edit Here'; edit.title = 'Make this the document you edit (the other one moves here)';
    edit.onclick = () => activateTab(t);
    const x = document.createElement('button'); x.className = 'iconbtn'; x.title = 'Close side view (the document stays open)'; x.innerHTML = icon('x');
    x.onclick = () => close(t);
    head.append(name);
    if (t.items?.length) { const b = document.createElement('span'); b.className = 'sbadge'; b.textContent = 'Unsaved changes not shown'; b.title = 'Click Edit Here to see and change them'; head.append(b); }
    head.append(edit, x);
    p.body = document.createElement('div'); p.body.className = 'sbody';
    p.pagesEl = document.createElement('div'); p.pagesEl.className = 'spages';
    p.body.append(p.pagesEl);
    p.el.append(head, p.body);
  }
  async function render(p) {
    const doc = p.tab.doc; if (!doc) return;
    p.io?.disconnect(); p.pagesEl.innerHTML = '';
    if (!p.pages) p.pages = await Promise.all(Array.from({ length: doc.numPages }, (_, i) => doc.getPage(i + 1).then(page => { const v = page.getViewport({ scale: 1 }); return { page, w: v.width, h: v.height }; })));
    if (!panes.includes(p)) return;
    const avail = Math.max(120, p.body.clientWidth - 28);
    p.scale = clamp(avail / Math.max(...p.pages.map(x => x.w)), 0.15, 2.5);
    p.pagesEl.style.setProperty('--scale-factor', p.scale);
    p.io = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) draw(p, e.target.pg); }), { root: p.body, rootMargin: '600px 0px' });
    for (const pg of p.pages) {
      pg.done = false;
      pg.el = document.createElement('div'); pg.el.className = 'spage'; pg.el.pg = pg;
      pg.el.style.width = Math.round(pg.w * p.scale) + 'px'; pg.el.style.height = Math.round(pg.h * p.scale) + 'px';
      p.pagesEl.append(pg.el); p.io.observe(pg.el);
    }
  }
  async function draw(p, pg) {
    if (pg.done) return; pg.done = true;
    const s = p.scale, k = s * (window.devicePixelRatio || 1), vp = pg.page.getViewport({ scale: k });
    const cv = document.createElement('canvas'); cv.width = Math.floor(vp.width); cv.height = Math.floor(vp.height);
    try { await pg.page.render({ canvasContext: cv.getContext('2d', { alpha: false }), viewport: vp }).promise; } catch { pg.done = false; return; }
    if (!pg.el.isConnected) return;
    pg.el.prepend(cv);
    // selectable text, so you can copy from the side document too
    try {
      const tl = document.createElement('div'); tl.className = 'textLayer'; pg.el.append(tl);
      await pdfjsLib.renderTextLayer({ textContentSource: await pg.page.getTextContent(), container: tl, viewport: pg.page.getViewport({ scale: s }) }).promise;
    } catch {}
  }
  function layout() {
    box.hidden = !panes.length;
    box.style.setProperty('--n', panes.length);
    work.classList.toggle('split', !!panes.length);
    renderTabs();
    requestAnimationFrame(() => { refitMain(); panes.forEach(render); });
  }
  function open(t) {
    if (!t || !t.doc) return;
    if (onHome()) { toast('Open a document first, then drag another tab next to it.'); return; }
    if (t === activeTab) { toast('That’s the document you’re editing — drag a different tab here to see it side by side.'); return; }
    if (isSplit(t)) return;
    if (panes.length >= MAX) close(panes[0].tab, true);
    const p = { tab: t }; build(p); panes.push(p); box.append(p.el);
    layout();
  }
  function close(t, quiet) {
    const p = panes.find(x => x.tab === t); if (!p) return;
    p.io?.disconnect(); p.el.remove(); panes = panes.filter(x => x !== p);
    if (!quiet) layout();
  }
  // a side document became the edited one: the previous edited document takes its place
  function swapped(t, prev) {
    const p = panes.find(x => x.tab === t); if (!p) return;
    if (!prev || !prev.doc || isSplit(prev)) { close(t); return; }
    const np = { tab: prev }; build(np); p.el.replaceWith(np.el); p.io?.disconnect();
    panes[panes.indexOf(p)] = np;
    layout();
  }
  addEventListener('resize', () => { clearTimeout(Split.rt); Split.rt = setTimeout(() => panes.forEach(render), 150); });

  /* ---------------- drag a tab onto the page area ---------------- */
  const zone = document.createElement('div'); zone.className = 'splitdrop'; zone.hidden = true;
  zone.innerHTML = `<div>${icon('compare')}<b>Drop to view side by side</b><small>You can show up to 4 documents at once</small></div>`;
  work.append(zone);
  const isTabDrag = e => [...(e.dataTransfer?.types || [])].includes(TAB_MIME);
  work.addEventListener('dragover', e => { if (!isTabDrag(e)) return; e.preventDefault(); e.stopPropagation(); e.dataTransfer.dropEffect = 'move'; zone.hidden = false; });
  work.addEventListener('dragleave', e => { if (isTabDrag(e) && !work.contains(e.relatedTarget)) zone.hidden = true; });
  work.addEventListener('drop', e => {
    if (!isTabDrag(e)) return;
    e.preventDefault(); e.stopPropagation(); zone.hidden = true;
    const t = tabs[+e.dataTransfer.getData(TAB_MIME)]; open(t);
  });
  function dragTab(el, t) {
    el.draggable = true;
    el.addEventListener('dragstart', e => {
      e.dataTransfer.setData(TAB_MIME, String(tabs.indexOf(t))); e.dataTransfer.effectAllowed = 'move';
      document.body.classList.add('tabdragging');
    });
    el.addEventListener('dragend', e => {
      document.body.classList.remove('tabdragging'); zone.hidden = true;
      // dropped outside the window → the document gets a window of its own
      const out = e.screenX < window.screenX || e.screenX > window.screenX + window.outerWidth || e.screenY < window.screenY || e.screenY > window.screenY + window.outerHeight;
      if (desk?.newWindow && e.dataTransfer.dropEffect === 'none' && out) moveToNewWindow(t, { x: e.screenX, y: e.screenY });
    });
    el.addEventListener('contextmenu', e => {
      e.preventDefault();
      const entries = [];
      if (isSplit(t)) entries.push({ label: 'Close Side View', icon: 'x', action: () => close(t) }, { label: 'Edit Here', icon: 'edit', action: () => activateTab(t) });
      else if (t !== activeTab || onHome()) entries.push({ label: 'View Side by Side', icon: 'compare', action: () => { if (onHome()) toast('Open a document first, then add this one beside it.'); else open(t); } });
      if (desk?.newWindow) entries.push({ label: 'Move to New Window', icon: 'open', action: () => moveToNewWindow(t) });
      if (desk?.newWindow && tabs.length > 1) entries.push({ label: `Split All into Windows (${tabs.length})`, icon: 'grid', action: splitAllWindows });
      entries.push({ label: 'Close Document', icon: 'x', action: () => closeTab(t) });
      Tools.showMenu(el, entries);
    });
  }

  return { open, close, swapped, isSplit, dragTab, isTabDrag, count: () => panes.length, TAB_MIME };
})();
