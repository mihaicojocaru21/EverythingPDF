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
    const p = { tab: t }; build(p); p.el.classList.add('enter'); panes.push(p); box.append(p.el);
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
  // which window a dragged tab comes from is part of its type list (readable while dragging, unlike its data)
  const WIN_MIME = id => 'application/x-epdf-win-' + id;
  const isForeign = e => isTabDrag(e) && !(myWinId != null && [...e.dataTransfer.types].includes(WIN_MIME(myWinId)));
  work.addEventListener('dragover', e => { if (!isTabDrag(e) || isForeign(e)) return; e.preventDefault(); e.stopPropagation(); e.dataTransfer.dropEffect = 'move'; zone.hidden = false; });
  work.addEventListener('dragleave', e => { if (isTabDrag(e) && !work.contains(e.relatedTarget)) zone.hidden = true; });
  work.addEventListener('drop', e => {
    if (!isTabDrag(e) || isForeign(e)) return;
    e.preventDefault(); e.stopPropagation(); zone.hidden = true;
    const t = tabs[JSON.parse(e.dataTransfer.getData(TAB_MIME)).i]; open(t);
  });
  // a small picture of a document: its first page as shown, else the saved thumbnail
  function thumbOf(t) {
    if (t === activeTab && !onHome() && state.pages[0]?.canvas) {
      const src = state.pages[0].canvas, c = document.createElement('canvas'), k = 180 / src.width;
      c.width = 180; c.height = Math.round(src.height * k); c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
      return c.toDataURL('image/jpeg', 0.8);
    }
    return t === activeTab ? state.thumb || t.thumb : t.thumb;
  }
  // the card that follows the pointer while a tab is dragged (it's what you see outside the window too)
  function dragCard(t) {
    const card = document.createElement('div'); card.className = 'dragcard';
    const th = thumbOf(t);
    card.innerHTML = `<div class="dcwin"><div class="dcbar"><i></i><i></i><i></i><span></span></div><div class="dcpage">${th ? `<img src="${th}">` : icon('pdf')}</div></div>
      <div class="dchint"><b></b><small>Drop outside to open a new window, on another window to move it there, or on the page to view side by side</small></div>`;
    card.querySelector('.dcbar span').textContent = card.querySelector('.dchint b').textContent = t.name.replace(/\.pdf$/i, '');
    document.body.append(card);
    return card;
  }
  /* Dragging a tab with the pointer itself (not the system's drag and drop, whose "failed drop" slide-back made a tab
     dropped on the desktop fly back to the window before its new window appeared).
     Along the tab bar: reorder · on the page: side by side · out of the window: tear off into a window that follows the pointer
     (released over another EverythingPDF window, the document moves into that one). */
  let dragging = false;
  function dragTab(el, t) {
    el.draggable = false;
    let suppressClick = false;
    el.addEventListener('click', ev => { if (suppressClick) { suppressClick = false; ev.stopImmediatePropagation(); ev.preventDefault(); } }, true);
    el.addEventListener('pointerdown', e => {
      if (e.button !== 0 || e.target.closest('.dx') || dragging) return;
      const bar = $('#tabs'), r0 = el.getBoundingClientRect(), gx = e.clientX - r0.left, gy = e.clientY - r0.top;
      const sx = e.clientX, sy = e.clientY, pid = e.pointerId, only = tabs.length === 1;
      let mode = null, last = e, tearing = null, payload = null, side = false, prep = null;
      // the moment the tab starts moving, a hidden window starts opening it (page 1 as a snapshot first)
      let prepTimer = 0;
      const prepare = (now) => {
        if (prep || !desk?.tearPrepare || only) return;
        // the heavy part waits until the pickup motion is under way (or starts at once when the tab is pulled off)
        if (!now) { clearTimeout(prepTimer); prepTimer = setTimeout(() => prepare(true), 140); return; }
        clearTimeout(prepTimer);
        prep = (async () => {
          payload = await tabPayload(t);
          let preview = null;
          try {
            const pg = await t.doc.getPage(1), v1 = pg.getViewport({ scale: 1 }), k = Math.min(2, 900 / v1.width), vp = pg.getViewport({ scale: k });
            const cv = document.createElement('canvas'); cv.width = Math.round(vp.width); cv.height = Math.round(vp.height);
            await pg.render({ canvasContext: cv.getContext('2d', { alpha: false }), viewport: vp }).promise;
            const blob = await new Promise(r => cv.toBlob(r, 'image/jpeg', 0.8));          // encoded off the main thread
            const src = await new Promise(r => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(blob); });
            preview = { src, w: v1.width, h: v1.height, name: t.name }; cv.width = 0;
          } catch {}
          return desk.tearPrepare(payload, preview);
        })();
      };
      // ---- sliding along the tab bar: the tab follows the pointer, the others glide aside ----
      let ds = null, from = -1, rects = null, W = 0, slot = -1;
      const startBar = () => {
        ds = [...bar.querySelectorAll('.dtab')]; from = ds.indexOf(el); rects = ds.map(d => d.getBoundingClientRect()); W = rects[from].width + 4; slot = from;
        el.classList.add('lifted'); ds.forEach(d => d !== el && d.classList.add('sliding'));
      };
      const slideTo = x => {
        const dx = clamp(x - sx, rects[0].left - rects[from].left, rects[rects.length - 1].right - rects[from].right);
        el.style.transform = `translate(${dx}px, -1px)`;
        const c = rects[from].left + rects[from].width / 2 + dx;
        slot = ds.filter((d, j) => j !== from && rects[j].left + rects[j].width / 2 < c).length;
        ds.forEach((d, j) => { if (d === el) return; const shift = j > from && j <= slot ? -W : j < from && j >= slot ? W : 0; d.style.transform = shift ? `translateX(${shift}px)` : ''; });
      };
      const resetBar = () => { ds?.forEach(d => { d.style.transform = ''; d.classList.remove('sliding', 'lifted'); }); ds = null; };
      // ---- tearing off ----
      let ticking = false;
      const tickLoop = () => { if (!ticking) return; desk.tearTick?.(); requestAnimationFrame(tickLoop); };
      const startTicks = () => { if (!ticking) { ticking = true; requestAnimationFrame(tickLoop); } };
      const startTear = ev => {
        if (tearing || !desk?.tearStart) return;
        const home = $('.tab0')?.getBoundingClientRect(), firstTab = (home ? home.right : 200) + 4;
        const grab = { dx: firstTab + Math.min(gx, 120), dy: r0.top + gy };          // the pointer lands on the new window's own tab
        const at = { x: ev.screenX, y: ev.screenY };
        prepare(true);
        tearing = (async () => { await prep; const ok = await desk.tearStart(payload, at, grab); if (ok) startTicks(); return ok; })();
        el.classList.add('detached');
      };
      const reattach = () => {
        if (!tearing) return;
        const p = tearing; tearing = null; side = false; zone.hidden = true;
        p.then(ok => ok && desk.tearCancel());
        el.classList.remove('detached');
        prep = null; prepare();                  // ready again in case it's pulled off once more (after a short pause)
      };
      const move = ev => {
        last = ev;
        if (!mode && Math.hypot(ev.clientX - sx, ev.clientY - sy) < 5) return;
        if (!mode) { dragging = true; document.body.classList.add('tabdragging'); prepare(); }
        const b = bar.getBoundingClientRect();
        const inWin = ev.clientX >= 0 && ev.clientY >= 0 && ev.clientX <= innerWidth && ev.clientY <= innerHeight;
        const inBar = inWin && ev.clientY > b.top - 14 && ev.clientY < b.bottom + 14;
        const pulled = !inWin || ev.clientY > b.bottom + 40 || ev.clientY < b.top - 26;
        if (only && desk?.dragWindow) {                         // a single tab: the window itself goes with the pointer
          if (!mode) { mode = 'self'; desk.dragWindow({ dx: sx, dy: sy }).then(ok => ok && startTicks()); }
          return;
        }
        if (mode === 'tear') {
          if (inBar) { reattach(); mode = 'bar'; startBar(); slideTo(ev.clientX); return; }
          const w = work.getBoundingClientRect();
          const wantSide = inWin && t !== activeTab && !onHome() && ev.clientY > w.top && ev.clientX > w.left + w.width * 0.55;
          if (wantSide !== side) { side = wantSide; zone.hidden = !side; desk.tearDim?.(side); }
          return;
        }
        if (pulled && desk?.tearStart) { resetBar(); mode = 'tear'; startTear(ev); return; }
        if (!mode || mode === 'bar') { if (mode !== 'bar') { mode = 'bar'; startBar(); } slideTo(ev.clientX); }
      };
      const finish = async cancel => {
        el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', onCancel);
        document.removeEventListener('keydown', esc, true);
        document.body.classList.remove('tabdragging'); zone.hidden = true; dragging = false; ticking = false;
        if (mode) suppressClick = true;
        const unprep = () => { clearTimeout(prepTimer); if (prep) prep.then(() => desk.tearUnprepare()); };
        if (cancel) {
          if (mode === 'self') desk.tearCancel(); else reattach();
          resetBar(); unprep(); return;
        }
        if (mode === 'bar') {
          const k = slot, f = tabs.indexOf(t);
          resetBar();
          if (f >= 0 && k >= 0 && k !== f) { tabs.splice(f, 1); tabs.splice(k, 0, t); }
          renderTabs(); unprep();
        } else if (mode === 'self') {
          const r = await desk.tearEnd({ x: last.screenX, y: last.screenY });
          if (r?.to) { for (const x of [...tabs]) { desk.handTab(r.to, await tabPayload(x)); await closeTab(x, true); } desk.closeMe(r.to); }
        } else if (mode === 'tear' && tearing) {
          const ok = await tearing; tearing = null; if (!ok) { el.classList.remove('detached'); return; }
          if (side) { desk.tearCancel(); el.classList.remove('detached'); open(t); unprep(); return; }
          const r = await desk.tearEnd({ x: last.screenX, y: last.screenY });
          if (!r) { el.classList.remove('detached'); return; }
          if (r.to) desk.handTab(r.to, payload);
          await closeTab(t, true); closeIfEmpty(r.to);
        }
      };
      const up = ev => { last = ev; finish(false); };
      const onCancel = () => finish(true);
      const esc = ev => { if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); finish(true); } };
      try { el.setPointerCapture(pid); } catch {}
      el.addEventListener('pointermove', move); el.addEventListener('pointerup', up); el.addEventListener('pointercancel', onCancel);
      document.addEventListener('keydown', esc, true);
    });
    el.addEventListener('contextmenu', e => {
      e.preventDefault();
      const entries = [];
      if (isSplit(t)) entries.push({ label: 'Close Side View', icon: 'x', action: () => close(t) }, { label: 'Edit Here', icon: 'edit', action: () => activateTab(t) });
      else if (t !== activeTab || onHome()) entries.push({ label: 'View Side by Side', icon: 'compare', action: () => { if (onHome()) toast('Open a document first, then add this one beside it.'); else open(t); } });
      if (desk?.newWindow) entries.push({ label: 'Move to New Window', icon: 'open', action: () => moveToNewWindow(t) });
      if (desk?.newWindow && tabs.length > 1) entries.push({ label: `Split All into Windows (${tabs.length})…`, icon: 'grid', action: () => splitDialog() });
      if (desk?.mergeAll) entries.push({ label: 'Merge All Windows Here', icon: 'layers', action: mergeAllWindows });
      entries.push({ label: 'Close Document', icon: 'x', action: () => closeTab(t) });
      Tools.showMenu(el, entries);
    });
  }

  /* ---------------- a tab from ANOTHER window: drop anywhere here to move it into this window ---------------- */
  const takeZone = document.createElement('div'); takeZone.className = 'takezone'; takeZone.hidden = true;
  takeZone.innerHTML = `<div>${icon('open')}<b>Drop to move it into this window</b></div>`;
  document.body.append(takeZone);
  desk?.onDragHover?.(on => { takeZone.hidden = !on; });
  let takeT = 0;
  window.addEventListener('dragover', e => {
    if (!isForeign(e)) return;
    e.preventDefault(); e.dataTransfer.dropEffect = 'move'; takeZone.hidden = false;
    clearTimeout(takeT); takeT = setTimeout(() => { takeZone.hidden = true; }, 250);    // no dragleave across windows: hide when the drag goes quiet
  }, true);
  window.addEventListener('drop', async e => {
    if (!isForeign(e)) return;
    e.preventDefault(); e.stopPropagation(); takeZone.hidden = true;
    let d; try { d = JSON.parse(e.dataTransfer.getData(TAB_MIME)); } catch { return; }
    if (d?.win != null) desk.pullTab(d.win, d.i, d.name);
  }, true);

  /* ---------------- reorder tabs: drag along this window's tab bar ---------------- */
  const bar = $('#tabs');
  const slot = e => { const ds = [...bar.querySelectorAll('.dtab')]; let k = ds.length; for (let j = 0; j < ds.length; j++) { const r = ds[j].getBoundingClientRect(); if (e.clientX < r.left + r.width / 2) { k = j; break; } } return { ds, k }; };
  bar.addEventListener('dragover', e => {
    if (!isTabDrag(e) || isForeign(e)) return;
    e.preventDefault(); e.stopPropagation(); e.dataTransfer.dropEffect = 'move';
    const { ds, k } = slot(e); ds.forEach((d, j) => { d.classList.toggle('dropbefore', j === k); d.classList.toggle('dropafter', k === ds.length && j === ds.length - 1); });
  });
  bar.addEventListener('dragleave', e => { if (!bar.contains(e.relatedTarget)) bar.querySelectorAll('.dropbefore,.dropafter').forEach(d => d.classList.remove('dropbefore', 'dropafter')); });
  bar.addEventListener('drop', e => {
    if (!isTabDrag(e) || isForeign(e)) return;
    e.preventDefault(); e.stopPropagation();
    const { k } = slot(e), from = JSON.parse(e.dataTransfer.getData(TAB_MIME)).i, t = tabs[from];
    if (!t) return;
    tabs.splice(from, 1); tabs.splice(k > from ? k - 1 : k, 0, t);
    renderTabs();
  });

  /* ---------------- Split All: a preview of the screen before anything moves ---------------- */
  function splitDialog() {
    const n = tabs.length; if (n < 2) return;
    desk?.prepareWindow?.(n - 1);              // windows load while you look at the preview
    let layout = n <= 3 ? 'side' : 'grid';
    const wrap = document.createElement('div'); wrap.className = 'askwrap show';
    const card = document.createElement('div'); card.className = 'askcard splitcard';
    const h = document.createElement('h3'); h.textContent = `Split ${n} documents into windows`;
    const p = document.createElement('p'); p.className = 'muted'; p.textContent = 'Each document gets its own window, arranged on this screen like this:';
    const seg = document.createElement('div'); seg.className = 'seg';
    const scr = document.createElement('div'); scr.className = 'splitscreen'; scr.style.aspectRatio = `${screen.availWidth} / ${screen.availHeight}`;
    const note = document.createElement('div'); note.className = 'note';
    const btns = document.createElement('div'); btns.className = 'askbtns';
    const cancel = document.createElement('button'); cancel.className = 'btn'; cancel.textContent = 'Cancel';
    const go = document.createElement('button'); go.className = 'btn primary'; go.textContent = `Split into ${n} Windows`;
    btns.append(cancel, go);
    const keep = !onHome() && activeTab ? activeTab : tabs[0], order = [keep, ...tabs.filter(t => t !== keep)];
    const thumbs = order.map(thumbOf);
    const draw = () => {
      seg.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.l === layout));
      const { cols, rows } = splitGrid(n, layout);
      scr.style.gridTemplateColumns = `repeat(${cols}, 1fr)`; scr.style.gridTemplateRows = `repeat(${rows}, 1fr)`;
      scr.innerHTML = '';
      order.forEach((t, k) => {
        const tile = document.createElement('div'); tile.className = 'splittile' + (k === 0 ? ' here' : '');
        tile.innerHTML = `<div class="stbar"><span></span></div><div class="stpage">${thumbs[k] ? `<img src="${thumbs[k]}">` : icon('pdf')}</div>`;
        tile.querySelector('span').textContent = t.name.replace(/\.pdf$/i, '') + (k === 0 ? ' (this window)' : '');
        scr.append(tile);
      });
      const w = screen.availWidth / cols;
      note.textContent = w < 420 ? 'The windows are narrower than the smallest window size, so they will overlap a little. Try Grid or Stacked.' : 'Each window keeps its own unsaved changes. You can close or move them like any window.';
    };
    for (const [l, label] of [['side', 'Side by side'], ['grid', 'Grid'], ['stack', 'Stacked']]) {
      const b = document.createElement('button'); b.textContent = label; b.dataset.l = l; b.onclick = () => { layout = l; draw(); }; seg.append(b);
    }
    card.append(h, p, seg, scr, note, btns); wrap.append(card); document.body.append(wrap);
    const close = () => { wrap.remove(); document.removeEventListener('keydown', key, true); };
    const key = e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); } if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); go.click(); } };
    document.addEventListener('keydown', key, true);
    wrap.addEventListener('pointerdown', e => { if (e.target === wrap) close(); });
    cancel.onclick = close;
    go.onclick = () => { close(); splitAllWindows(layout); };
    draw(); setTimeout(() => go.focus(), 0);
  }

  return { splitDialog, isForeign, open, close, swapped, isSplit, dragTab, isTabDrag, count: () => panes.length, TAB_MIME };
})();
