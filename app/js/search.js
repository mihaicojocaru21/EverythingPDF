'use strict';
/* EverythingPDF — find in document (⌘F / Ctrl+F).
   Searches the page text (or the OCR text of scanned pages), ignoring case and diacritics ("stefan" finds "Ștefan"),
   highlights every match and steps through them with Enter / Shift+Enter, ⌘G / Ctrl+G or F3. */
const Search = (() => {
  const bar = $('#findbar'), input = $('#findIn'), count = $('#findCount');
  let hits = [], cur = -1, seq = 0, lastQ = '';
  const fold = s => [...s].map(ch => ch.normalize('NFD')[0].toLowerCase()).join('');   // 1:1 with the original characters

  // every character of a text line with its x position (real glyph widths, scaled to each text run)
  const charsCache = new WeakMap();
  function charsOf(line) {
    let c = charsCache.get(line); if (c) return c;
    c = []; let prevEnd = null;
    for (const it of line.items) {
      if (prevEnd !== null && it.x - prevEnd > it.size * 0.2) c.push({ ch: ' ', x: prevEnd, x1: it.x });
      const ws = charWidths(it);
      let x = it.x;
      [...it.str].forEach((ch, j) => { c.push({ ch, x, x1: x + ws[j] }); x += ws[j]; });
      prevEnd = it.x + it.w;
    }
    c.text = fold(c.map(x => x.ch).join(''));
    charsCache.set(line, c);
    return c;
  }

  function layerOf(p) {
    let l = p.el.querySelector('.hits');
    if (!l) { l = document.createElement('div'); l.className = 'hits'; p.el.insertBefore(l, p.layer); }
    return l;
  }
  function clearMarks() { $$('.hits').forEach(l => l.remove()); }
  function paint(h, i) {
    const p = state.pages[h.page]; if (!p) return;
    const b = document.createElement('div'); b.className = 'hit' + (i === cur ? ' cur' : ''); b.dataset.i = i;
    Object.assign(b.style, { left: h.x / p.w * 100 + '%', top: h.y / p.h * 100 + '%', width: h.w / p.w * 100 + '%', height: h.h / p.h * 100 + '%' });
    layerOf(p).append(b); h.el = b;
  }
  function showCount(searching) {
    const q = input.value.trim();
    count.textContent = !q ? '' : hits.length ? `${cur + 1} of ${hits.length}${searching ? '+' : ''}` : searching ? 'Searching…' : 'No matches';
    bar.classList.toggle('none', !!q && !hits.length && !searching);
    $('#findPrev').disabled = $('#findNext').disabled = !hits.length;
  }

  async function run() {
    const id = ++seq, q = fold(input.value.trim());
    hits = []; cur = -1; clearMarks(); lastQ = q;
    if (!q || !state.doc) { showCount(false); return; }
    const doc = state.doc, here = (parseInt($('#pageIn').value, 10) || 1) - 1;
    showCount(true);
    for (let i = 0; i < state.pages.length; i++) {
      const lines = await Nav.pageLines(i);
      if (id !== seq || state.doc !== doc) return;
      for (const line of lines) {
        const c = charsOf(line);
        for (let at = c.text.indexOf(q); at >= 0; at = c.text.indexOf(q, at + q.length)) {
          const a = c[at], z = c[at + q.length - 1];
          const h = { page: i, x: a.x - 1, y: line.y - line.size * 0.92, w: z.x1 - a.x + 2, h: line.size * 1.2 };
          hits.push(h); paint(h, hits.length - 1);
          if (cur < 0 && i >= here) { cur = hits.length - 1; h.el.classList.add('cur'); reveal(h); }   // first match from the page on screen
        }
      }
      if (i % 8 === 7) { showCount(true); await new Promise(r => setTimeout(r, 0)); if (id !== seq) return; }
    }
    if (cur < 0 && hits.length) { cur = 0; hits[0].el.classList.add('cur'); reveal(hits[0]); }
    showCount(false);
  }
  const runSoon = (() => { let t; return () => { clearTimeout(t); t = setTimeout(run, 140); }; })();

  function reveal(h) {
    const p = state.pages[h.page]; if (!p) return;
    const top = p.el.offsetTop + h.y * state.scale, left = p.el.offsetLeft + h.x * state.scale;
    const vTop = viewer.scrollTop, vH = viewer.clientHeight;
    if (top < vTop + 60 || top > vTop + vH - 80) viewer.scrollTo({ top: Math.max(0, top - vH * 0.35), behavior: 'smooth' });
    const vL = viewer.scrollLeft, vW = viewer.clientWidth;
    if (left < vL || left + h.w * state.scale > vL + vW) viewer.scrollTo({ left: Math.max(0, left - vW / 3), behavior: 'smooth' });
  }
  function go(step) {
    if (!hits.length) return;
    hits[cur]?.el?.classList.remove('cur');
    cur = (cur + step + hits.length) % hits.length;
    const h = hits[cur]; h.el?.classList.add('cur'); reveal(h); showCount(false);
  }

  function open() {
    if (!state.doc || onHome()) { const s = $('#search'); if (s) { s.focus(); s.select(); } return; }
    bar.hidden = false;
    const sel = String(getSelection() || '').trim();
    if (sel && sel.length < 80 && !sel.includes('\n') && !bar.contains(document.activeElement)) input.value = sel;
    input.focus(); input.select();
    if (fold(input.value.trim()) !== lastQ || !hits.length) run(); else showCount(false);
  }
  function close() {
    if (bar.hidden) return false;
    bar.hidden = true; seq++; hits = []; cur = -1; lastQ = ''; clearMarks();
    viewer.focus({ preventScroll: true });
    return true;
  }
  // the document changed (another tab, an edit, OCR finished): search again if the bar is open
  function refresh() { if (!bar.hidden && input.value.trim()) run(); else { hits = []; cur = -1; clearMarks(); } }
  function reset() { close(); input.value = ''; lastQ = ''; showCount(false); }

  input.addEventListener('input', runSoon);
  input.addEventListener('keydown', e => {
    e.stopPropagation();
    if (e.key === 'Enter') { e.preventDefault(); if (fold(input.value.trim()) !== lastQ) run(); else go(e.shiftKey ? -1 : 1); }
    else if (e.key === 'Escape') { e.preventDefault(); close(); }
    else if (e.key === 'F3' || ((isMac ? e.metaKey : e.ctrlKey) && e.key.toLowerCase() === 'g')) { e.preventDefault(); go(e.shiftKey ? -1 : 1); }
    else if ((isMac ? e.metaKey : e.ctrlKey) && e.key.toLowerCase() === 'f') { e.preventDefault(); input.select(); }
  });
  $('#findNext').onclick = () => go(1);
  $('#findPrev').onclick = () => go(-1);
  $('#findClose').onclick = close;

  return { open, close, refresh, reset, next: () => bar.hidden ? open() : go(1), prev: () => bar.hidden ? open() : go(-1), isOpen: () => !bar.hidden };
})();
