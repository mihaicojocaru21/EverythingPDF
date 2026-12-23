'use strict';
/* EverythingPDF — the toolbar above a document: which buttons it has and in what order.
   Everything left out stays reachable from Tools. Saved on this computer. */
const Toolbar = (() => {
  const bar = $('#toolbar'), more = $('#moreBtn');
  // id, name, icon, group (a line separates the two), and the button's id in the page or what the added button does
  const ITEMS = [
    ['sign', 'Sign', 'pen', 'edit', '#signBtn'], ['text', 'Text', 'text', 'edit', '#textBtn'], ['date', 'Date', 'cal', 'edit', '#dateBtn'],
    ['fill', 'Fill', 'fill', 'edit', '#fillBtn'], ['edit', 'Edit Text', 'edit', 'edit', '#editBtn'], ['check', 'Check', 'check', 'edit', '#checkBtn'],
    ['whiteout', 'Whiteout', 'whiteout', 'edit', '#whiteoutBtn'], ['draw', 'Draw', 'draw', 'edit', '#drawBtn'],
    ['toc', 'Contents', 'list', 'file', '#tocBtn'], ['pages', 'Pages', 'grid', 'file', '#pagesBtn'], ['rotate', 'Rotate', 'rot-r', 'file', '#rotateBtn'],
    ['layouts', 'Layouts', 'doc', 'edit', b => Layouts.menu(b)],
    ['highlight', 'Highlight', 'highlight', 'edit', b => Annot.markupMenu(b)], ['crop', 'Crop', 'crop', 'file', 'crop'], ['redact', 'Redact', 'redact', 'edit', 'redact'],
    ['numbers', 'Page numbers', 'hash', 'file', 'numbers'], ['watermark', 'Watermark', 'drop', 'file', 'watermark'], ['protect', 'Protect', 'lock', 'file', 'protect'],
    ['ocr', 'Recognize text', 'text', 'file', () => OCR.start(true)], ['compress', 'Compress', 'compress', 'file', 'compress'],
    ['split', 'Split', 'split', 'file', 'split'], ['word', 'Export to Word', 'word', 'file', 'word'],
  ].map(([id, label, ic, group, does]) => ({ id, label, icon: ic, group, does }));
  const DEFAULT = ['sign', 'text', 'date', 'fill', 'edit', 'check', 'whiteout', 'draw', 'toc', 'pages', 'rotate'];
  let box = null;                                        // the customizing panel, while open
  const byId = id => ITEMS.find(i => i.id === id);
  const order = () => { const o = store.get('toolbar', null); return Array.isArray(o) ? [...new Set(o)].filter(byId) : [...DEFAULT]; };

  // the element of each item: the page's own button, or one made here
  const els = new Map();
  for (const it of ITEMS) {
    let b;
    if (typeof it.does === 'string' && it.does[0] === '#') { b = $(it.does); b = b.closest('.split') || b; }
    else {
      b = document.createElement('button'); b.className = 'tbtn'; b.id = `tb-${it.id}`; b.title = it.label; b.innerHTML = `${icon(it.icon)}<span>${it.label}</span>`;
      if (typeof it.does === 'function') b.dataset.menu = '1';
      b.onclick = () => typeof it.does === 'function' ? it.does(b) : Tools.openPanel(it.does);
    }
    b.dataset.tb = it.id; b.classList.add('g-' + it.group); els.set(it.id, b);
  }
  bar.querySelectorAll('.vsep').forEach((s, k) => { if (k === 0) s.remove(); });           // placed again below, between the groups
  const sep = document.createElement('span'); sep.className = 'vsep';
  // always there, before the page number: opens and closes the customizing panel
  const custom = document.createElement('button'); custom.className = 'tbtn'; custom.id = 'customBtn'; custom.title = 'Customize taskbar'; custom.setAttribute('aria-label', 'Customize taskbar'); custom.setAttribute('aria-expanded', 'false');
  custom.innerHTML = `${icon('sliders')}<span>Customize taskbar</span>`; custom.onclick = () => box ? close() : customize(); $('.pager', bar).before(custom);
  const store0 = document.createElement('div'); store0.hidden = true; bar.after(store0);   // buttons that are not on the toolbar

  function apply() {
    const list = order();
    for (const it of ITEMS) if (!list.includes(it.id)) store0.append(els.get(it.id));
    sep.remove();
    let prev = null, split = false;
    for (const id of list) {
      const g = byId(id).group;
      if (!split && prev && g !== prev) { more.before(sep); split = true; }
      more.before(els.get(id)); prev = g;
    }
    if (!split && prev === 'edit') more.before(sep);
    fit();
  }
  // Names are shown while there is room: first the page tools go icon-only, then Customize, then all of them.
  // Buttons that still don't fit are left out from the end, and wait in Tools.
  function fit() {
    if (!bar.clientWidth) return;
    bar.classList.remove('fit1', 'fitc', 'fit2'); for (const e of els.values()) e.classList.remove('nofit');
    const over = () => bar.scrollWidth > bar.clientWidth + 1;
    for (const c of ['fit1', 'fitc', 'fit2']) if (over()) bar.classList.add(c);
    for (const id of order().reverse()) { if (!over()) break; els.get(id).classList.add('nofit'); }
  }
  const ro = new ResizeObserver(() => fit()); for (const e of [bar, $('#ocrChip'), $('.pager', bar)]) ro.observe(e);
  document.fonts.ready.then(fit);

  function set(list) {
    if (list.join() === DEFAULT.join()) store.set('toolbar', null); else store.set('toolbar', list);
    apply();
  }
  const has = id => order().includes(id);
  // where a menu opens, and which button lights up, when the tool's own button is not on the toolbar
  const anchor = el => el && el.getClientRects().length ? el : more;
  // for the Tools menu: the usual buttons that were taken off the toolbar, and those there is no room for
  const left = () => ITEMS.map(i => i.id).filter(id => has(id) ? els.get(id).classList.contains('nofit') && DEFAULT.includes(id) : DEFAULT.includes(id)).map(id => {
    const it = byId(id), b = $(it.does);
    return { label: it.label, icon: it.icon, action: () => setTimeout(() => b.click()) };
  });

  /* ---------------- customizing ---------------- */
  function close() { if (!box) return false; box.remove(); box = null; custom.classList.remove('on'); custom.setAttribute('aria-expanded', 'false'); removeEventListener('pointerdown', outside, true); return true; }
  const outside = e => { if (box && !box.contains(e.target) && !custom.contains(e.target)) close(); };
  function customize() {
    close(); Tools.closeMenu(); closePop();
    box = document.createElement('div'); box.className = 'tbcustom'; box.setAttribute('role', 'dialog'); box.setAttribute('aria-label', 'Customize taskbar');
    box.innerHTML = `<div class="tbchead"><b>Customize taskbar</b><span>Drag to change the order. Anything you remove stays in Tools.</span></div>
      <div class="tbcbody"><div class="tbclist" role="list"></div><div class="tbcadd"><b>Add to taskbar</b><div class="tbcmore"></div></div></div>
      <div class="tbcfoot"><button class="btn small ghost" data-a="reset">Reset</button><button class="btn small primary" data-a="done">Done</button></div>`;
    $('[data-a="done"]', box).onclick = close;
    $('[data-a="reset"]', box).onclick = () => { set([...DEFAULT]); draw(); };
    document.body.append(box); draw(); custom.classList.add('on'); custom.setAttribute('aria-expanded', 'true');
    const r = bar.getBoundingClientRect();
    if (r.width) { box.style.top = r.bottom + 8 + 'px'; const m = custom.getBoundingClientRect(); box.style.left = clamp(m.left + m.width / 2 - box.offsetWidth / 2, 8, innerWidth - box.offsetWidth - 8) + 'px'; }
    else box.classList.add('mid');
    addEventListener('pointerdown', outside, true);
    $('.tbcrow .tbcgrip', box)?.focus({ preventScroll: true });
  }
  function draw(focusId, part = '.tbcgrip') {
    const list = order(), rows = $('.tbclist', box), add = $('.tbcmore', box);
    rows.innerHTML = ''; add.innerHTML = '';
    for (const id of list) {
      const it = byId(id), row = document.createElement('div'); row.className = 'tbcrow'; row.dataset.id = id; row.setAttribute('role', 'listitem');
      row.innerHTML = `<button class="tbcgrip" title="Drag, or use the up and down arrow keys" aria-label="Move ${it.label}">${icon('grip')}</button>${icon(it.icon)}<span>${it.label}</span><button class="iconbtn" title="Remove from taskbar" aria-label="Remove ${it.label}">${icon('x')}</button>`;
      $('.iconbtn', row).onclick = () => { set(order().filter(x => x !== id)); draw(); };
      $('.tbcgrip', row).onkeydown = e => {
        const d = { ArrowUp: -1, ArrowDown: 1 }[e.key]; if (!d) return;
        e.preventDefault(); e.stopPropagation();
        const o = order(), k = o.indexOf(id), n = k + d; if (n < 0 || n >= o.length) return;
        o.splice(k, 1); o.splice(n, 0, id); set(o); draw(id);
      };
      row.addEventListener('pointerdown', e => dragRow(e, row, rows));
      rows.append(row);
    }
    if (!list.length) rows.innerHTML = '<div class="tbcnone">Only Tools, undo and zoom are shown. Add buttons below.</div>';
    for (const it of ITEMS.filter(i => !list.includes(i.id))) {
      const b = document.createElement('button'); b.className = 'tbcchip'; b.innerHTML = `${icon(it.icon)}<span>${it.label}</span>`; b.title = `Add ${it.label}`;
      b.onclick = () => { set([...order(), it.id]); draw(); rows.scrollTop = rows.scrollHeight; };
      add.append(b);
    }
    $('.tbcadd', box).hidden = !add.children.length;
    if (focusId) $(`.tbcrow[data-id="${focusId}"] ${part}`, box)?.focus();
  }
  // the row follows the mouse and the others make room; the toolbar changes when it is dropped
  function dragRow(e, row, rows) {
    if (e.button || e.target.closest('.iconbtn')) return;
    const all = [...rows.children], from = all.indexOf(row), h = row.offsetHeight, y0 = e.clientY, s0 = rows.scrollTop, off = new AbortController();
    let to = from, y = y0, raf = 0;
    e.preventDefault(); $('.tbcgrip', row).focus({ preventScroll: true });
    const paint = () => {
      const r = rows.getBoundingClientRect();
      if (y < r.top + 16) rows.scrollTop -= 5; else if (y > r.bottom - 16) rows.scrollTop += 5;
      const d = clamp(y - y0 + rows.scrollTop - s0, -from * h, (all.length - 1 - from) * h);
      to = clamp(from + Math.round(d / h), 0, all.length - 1);
      row.style.transform = `translateY(${d}px)`;
      all.forEach((o, k) => { if (o !== row) o.style.transform = k > from && k <= to ? `translateY(${-h}px)` : k < from && k >= to ? `translateY(${h}px)` : ''; });
      raf = requestAnimationFrame(paint);
    };
    const end = drop => {
      off.abort(); cancelAnimationFrame(raf); rows.classList.remove('sorting'); if (!box) return;
      const top = rows.scrollTop;
      if (drop && to !== from) { const o = order(), [id] = o.splice(from, 1); o.splice(to, 0, id); set(o); }
      draw(row.dataset.id); rows.scrollTop = top;
    };
    rows.classList.add('sorting'); row.classList.add('held'); paint();
    addEventListener('pointermove', ev => { y = ev.clientY; }, { signal: off.signal });
    addEventListener('pointerup', () => { paint(); end(true); }, { signal: off.signal });
    addEventListener('pointercancel', () => end(false), { signal: off.signal });
  }
  bar.addEventListener('contextmenu', e => {
    if (e.target.closest('input')) return;
    e.preventDefault();
    const b = e.target.closest('[data-tb]'), it = b && byId(b.dataset.tb);
    Tools.closeMenu();
    Tools.showMenu(b || more, [...(it ? [{ label: `Remove ${it.label} from taskbar`, icon: 'x', action: () => set(order().filter(x => x !== it.id)) }] : []), { label: 'Customize taskbar…', icon: 'sliders', action: customize }]);
  });
  apply();
  return { customize, close, anchor, has, left, apply, reset: () => set([...DEFAULT]) };
})();
