// Navigation inside a document: clickable links, the PDF's bookmarks and printed tables of contents.
// - Link annotations (internal jumps and web links) become clickable boxes over the page.
// - A printed "Cuprins" without links is recognised: each entry is matched to the page (and the
//   heading on that page) it points to, and becomes clickable too.
// - After a jump, a "back" chip returns to where you were (also ⌘[ / Alt+←).
const Nav = (() => {
  const cache = new WeakMap();          // pdf.js document → { links: Map(page → [...]), outline, toc, tocPromise }
  const info = () => { let c = cache.get(state.doc); if (!c) cache.set(state.doc, c = { links: new Map() }); return c; };

  /* ---------------- destinations ---------------- */
  async function resolveDest(dest) {
    try {
      if (typeof dest === 'string') dest = await state.doc.getDestination(dest);
      if (!Array.isArray(dest) || !dest.length) return null;
      const ref = dest[0];
      const idx = typeof ref === 'number' ? ref : await state.doc.getPageIndex(ref);
      const kind = dest[1]?.name;
      let x = null, y = null;
      if (kind === 'XYZ') { x = dest[2]; y = dest[3]; }
      else if (kind === 'FitH' || kind === 'FitBH') y = dest[2];
      else if (kind === 'FitR') { x = dest[2]; y = dest[5]; }
      const p = state.pages[idx]; if (!p) return null;
      let top = null;
      if (typeof y === 'number') top = p.base.convertToViewportPoint(typeof x === 'number' ? x : 0, y)[1];
      return { idx, top };
    } catch { return null; }
  }

  /* ---------------- jumping + back ---------------- */
  let back = null, backTimer = 0;
  const chip = document.createElement('button');
  chip.className = 'backchip'; chip.hidden = true;
  chip.onclick = () => goBack();
  function here() { return { top: viewer.scrollTop, left: viewer.scrollLeft, page: currentPageIndex() + 1, doc: state.doc }; }
  async function jump(idx, top, { remember = true } = {}) {
    const p = state.pages[idx]; if (!p) return;
    if (remember) {
      back = here();
      chip.innerHTML = icon('back') + `<span>Back to page ${back.page}</span>`;
      if (!chip.isConnected) $('.work').append(chip);
      chip.hidden = false;
      clearTimeout(backTimer); backTimer = setTimeout(() => { chip.hidden = true; }, 12000);
    }
    // The destination is usually the space above a heading: snap to the heading line itself,
    // so it sits at the very top and the end of the previous section stays out of view.
    let line = null;
    if (top != null) {
      try { line = (await pageLines(idx)).find(l => l.y > top + 1) || null; } catch {}
      if (line && line.y - top > line.size * 4) line = null;           // nothing right below → keep the raw spot
    }
    const lineTop = line ? line.y - line.size * 0.95 : top;
    const y = lineTop == null ? -16 : Math.max(0, lineTop * state.scale - 10);
    viewer.scrollTo({ top: p.el.offsetTop + y, behavior: 'smooth' });
    if (line) flash(p, line);
  }
  function flash(p, l) {          // briefly highlight the line the jump landed on
    const m = document.createElement('div'); m.className = 'jumpmark';
    const x0 = Math.max(0, l.x0 - 6), y0 = l.y - l.size * 0.95 - 3;
    m.style.left = (x0 / p.w * 100) + '%'; m.style.top = (y0 / p.h * 100) + '%';
    m.style.width = ((Math.min(p.w, l.x1 + 6) - x0) / p.w * 100) + '%'; m.style.height = ((l.size * 1.25 + 6) / p.h * 100) + '%';
    p.el.append(m); setTimeout(() => m.remove(), 2200);
  }
  function goBack() {
    if (!back || back.doc !== state.doc) { reset(); return false; }
    const b = back; reset();
    viewer.scrollTo({ top: b.top, left: b.left, behavior: 'smooth' });
    return true;
  }
  function reset() { back = null; chip.hidden = true; clearTimeout(backTimer); }
  async function follow(target) {
    if (target.url) { window.open(target.url, '_blank'); return; }
    if (target.action) {
      const n = state.pages.length, cur = currentPageIndex();
      const to = { NextPage: cur + 1, PrevPage: cur - 1, FirstPage: 0, LastPage: n - 1 }[target.action];
      if (target.action === 'GoBack') return goBack();
      if (to != null) jump(clamp(to, 0, n - 1), null);
      return;
    }
    if (target.page != null) return jump(target.page, target.top);
    const d = await resolveDest(target.dest);
    if (d) jump(d.idx, d.top); else toast('This link points to a place that doesn’t exist in the document.', true);
  }

  /* ---------------- clickable boxes over a page ---------------- */
  function box(p, r, target, title) {
    const a = document.createElement('a'); a.className = 'plink' + (target.toc ? ' toc' : '');
    a.href = '#'; a.title = title || '';
    a.style.left = (r.x / p.w * 100) + '%'; a.style.top = (r.y / p.h * 100) + '%';
    a.style.width = (r.w / p.w * 100) + '%'; a.style.height = (r.h / p.h * 100) + '%';
    a.onclick = e => { e.preventDefault(); e.stopPropagation(); follow(target); };
    return a;
  }
  function layerOf(p) {
    let l = p.el.querySelector('.links');
    if (!l) { l = document.createElement('div'); l.className = 'links'; p.el.insertBefore(l, p.layer); }
    return l;
  }
  async function pageLinks(i) {
    const c = info(); if (c.links.has(i)) return c.links.get(i);
    const p = state.pages[i], out = [];
    try {
      for (const a of await p.page.getAnnotations({ intent: 'display' })) {
        if (a.subtype !== 'Link' || !a.rect) continue;
        const [x1, y1, x2, y2] = p.base.convertToViewportRectangle(a.rect);
        const r = { x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.abs(x2 - x1), h: Math.abs(y2 - y1) };
        if (r.w < 2 || r.h < 2) continue;
        const url = a.url || a.unsafeUrl;
        if (url && /^(https?:|mailto:)/i.test(url)) out.push({ r, target: { url }, title: url });
        else if (a.dest) out.push({ r, target: { dest: a.dest } });
        else if (a.action) out.push({ r, target: { action: a.action } });
      }
    } catch {}
    c.links.set(i, out);
    return out;
  }
  // Called when a page is first rendered.
  async function decorate(p) {
    if (p.navDone) return; p.navDone = true;
    const doc = state.doc, i = state.pages.indexOf(p);
    const links = await pageLinks(i);
    if (doc !== state.doc || !p.el.isConnected) return;
    if (links.length) { const l = layerOf(p); for (const k of links) l.append(box(p, k.r, k.target, k.title)); }
    const c = info();
    if (c.toc) addTocBoxes(p, i, c.toc);
  }
  // Rows matched by text replace the PDF's own links on that row: some exporters shift those by a line,
  // so a click on a chapter would open the next one. Rows we could not confirm keep the PDF's link.
  function addTocBoxes(p, i, toc) {
    const mine = toc.entries.filter(e => e.from === i && e.page != null && e.r);
    if (!mine.length || p.el.querySelector('.plink.toc')) return;
    const l = layerOf(p), real = [...l.querySelectorAll('.plink:not(.toc)')];
    for (const e of mine) {
      const c = (e.r.y + e.r.h / 2) / p.h * 100;
      const hit = real.filter(a => { const t = parseFloat(a.style.top), h = parseFloat(a.style.height); return c >= t && c <= t + h; });
      if (hit.length && e.top == null) continue;
      hit.forEach(a => a.remove());
      l.append(box(p, e.r, { page: e.page, top: e.top, toc: true }, `Mergi la pagina ${e.page + 1}`));
    }
  }

  /* ---------------- text lines of a page (PDF text or OCR) ---------------- */
  const linesCache = new WeakMap();
  async function pageLines(i) {
    let c = linesCache.get(state.doc); if (!c) linesCache.set(state.doc, c = new Map());
    if (c.has(i)) return c.get(i);
    const pg = state.pages[i]; let items = OCR.searchItems(i);
    if (!items) {
      const tc = await pg.page.getTextContent();
      items = tc.items.filter(t => t.str && t.str.trim()).map(t => { const m = pdfjsLib.Util.transform(pg.base.transform, t.transform); return { str: t.str, x: m[4], y: m[5], w: t.width, size: Math.hypot(m[2], m[3]), ff: tc.styles[t.fontName]?.fontFamily, font: t.fontName }; });
    }
    items = items.filter(t => t.size > 0).sort((a, b) => a.y - b.y || a.x - b.x);
    const lines = [];
    for (const it of items) { const l = lines[lines.length - 1]; if (l && Math.abs(it.y - l.y) < Math.max(2, it.size * 0.5)) l.items.push(it); else lines.push({ y: it.y, items: [it] }); }
    for (const l of lines) {
      l.items.sort((a, b) => a.x - b.x);
      let text = '', prevEnd = null;
      for (const it of l.items) { if (prevEnd !== null && it.x - prevEnd > it.size * 0.2) text += ' '; text += it.str; prevEnd = it.x + it.w; }
      l.text = text.replace(/\s+/g, ' ').trim();
      l.size = Math.max(...l.items.map(t => t.size));
      l.x0 = l.items[0].x; l.x1 = Math.max(...l.items.map(t => t.x + t.w));
      l.norm = norm(l.text);
    }
    const res = lines.filter(l => l.text);
    c.set(i, res);
    return res;
  }
  // lower-case, no diacritics, no punctuation; "Art." and "Articolul" compare equal, etc.
  const ALIAS = { articolul: 'art', articol: 'art', capitolul: 'cap', capitol: 'cap', sectiunea: 'sect', sectiune: 'sect', chapter: 'ch', section: 'sec', anexa: 'anx', partea: 'part', titlul: 'tit' };
  function norm(s) {
    return s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ').trim().split(' ').map(w => ALIAS[w] || w).join(' ');
  }

  /* ---------------- printed table of contents ---------------- */
  const TOC_HEAD = /^(cuprins|cuprinsul|sumar|tabla de materii|continut|contents|table of contents|index)$/;
  const LEADER = /^(.*?\S)\s*(?:[.·…_]\s*){3,}\s*(\d{1,4})$/;    // "Titlu ........ 12"
  const TRAIL = /^(.*?\D)\s+(\d{1,4})$/;                           // "Titlu      12"
  function entryOf(line) {
    let m = line.text.match(LEADER), lead = !!m;
    if (!m) {
      m = line.text.match(TRAIL); if (!m) return null;
      const last = line.items[line.items.length - 1], prev = line.items[line.items.length - 2];
      if (!prev || !/^\d{1,4}$/.test(last.str.trim()) || last.x - (prev.x + prev.w) < line.size * 2.5) return null;  // number must stand apart
    }
    const title = m[1].replace(/[\s.·…_]+$/, '').trim();
    if (title.length < 2 || !/[a-zA-Zăâîșțşţ]/i.test(title)) return null;
    return { title, num: +m[2], lead };
  }
  async function scanToc() {
    const c = info(); if (c.tocPromise) return c.tocPromise;
    const doc = state.doc;
    c.tocPromise = (async () => {
      const n = state.pages.length, limit = Math.min(n, Math.max(8, Math.min(30, Math.ceil(n * 0.15))));
      const entries = [], tocPages = new Set(), linked = [];
      for (let i = 0; i < limit; i++) {
        if (doc !== state.doc) return null;
        const lines = await pageLines(i);
        const hasHead = lines.slice(0, 6).some(l => TOC_HEAD.test(l.norm));
        const found = [];
        lines.forEach(l => { const e = entryOf(l); if (e) found.push({ ...e, line: l }); });
        const asc = found.slice(1).filter((e, k) => e.num >= found[k].num).length;
        const ok = found.length >= (hasHead ? 2 : 4) && asc >= (found.length - 1) * 0.7 && (hasHead || found.filter(e => e.lead).length >= 2 || found.length >= 6);
        const real = (await pageLinks(i)).filter(k => k.target.dest);
        if (!ok && real.length >= 3) {             // a linked table of contents: list its rows in the panel
          for (const k of real) {
            const mid = k.r.y + k.r.h * 0.7;
            const near = lines.filter(l => l.y > k.r.y + k.r.h * 0.3 && l.y < k.r.y + k.r.h + l.size * 0.4 && l.x1 > k.r.x && l.x0 < k.r.x + k.r.w)
              .sort((a, b) => Math.abs(a.y - mid) - Math.abs(b.y - mid))[0];
            const words = near ? near.text : '';
            const title = words.replace(/\s*(?:[.·…_]\s*){2,}\s*\d*\s*$/, '').replace(/\s+\d{1,4}$/, '').trim();
            const d = title && await resolveDest(k.target.dest);
            if (d) linked.push({ from: i, title, page: d.idx, top: d.top, linked: true });
          }
          continue;
        }
        if (!ok) continue;
        tocPages.add(i);
        for (const e of found) {
          const l = e.line;
          entries.push({ from: i, title: e.title, num: e.num, r: { x: l.x0 - 2, y: l.y - l.size * 0.95, w: l.x1 - l.x0 + 4, h: l.size * 1.25 } });
        }
      }
      if (!entries.length) return linked.length >= 3 ? { entries: linked, pages: [] } : null;
      // printed page number → page in the file: try page labels, then the offset that best matches titles
      let labels = null; try { labels = await doc.getPageLabels(); } catch {}
      if (labels && labels.every((l, k) => l === String(k + 1))) labels = null;     // plain 1..n says nothing
      const first = Math.max(...tocPages) + 1;
      const findOn = async (idx, title) => {
        if (idx < first || idx >= n) return null;
        const t = norm(title), key = t.slice(0, 32);
        const alt = t.replace(/^(?:(?:art|cap|sect|sec|ch|part|tit|anx)\s+)?(?:[0-9]+[a-z]?|[ivxlc]+)(?:\s+[0-9]+)*\s+/, '').slice(0, 32);
        if (key.length < 3) return null;
        const lines = await pageLines(idx);
        for (let k = 0; k < lines.length; k++) {
          const two = (lines[k].norm + ' ' + (lines[k + 1]?.norm || '')).trim();
          if (two.startsWith(key) || (alt.length >= 6 && lines[k].norm.startsWith(alt))) return Math.max(0, lines[k].y - lines[k].size * 1.2);
        }
        return null;
      };
      let offset = 0;
      if (!labels) {
        let best = -1;
        for (let d = -3; d <= 40; d++) {
          let score = 0;
          for (const e of entries.slice(0, 12)) if (await findOn(e.num - 1 + d, e.title) != null) score++;
          if (doc !== state.doc) return null;
          if (score > best) { best = score; offset = d; }
          if (score === Math.min(12, entries.length)) break;
        }
        if (best <= 0) offset = 0;
      }
      for (const e of entries) {
        let idx = labels ? labels.indexOf(String(e.num)) : e.num - 1 + offset;
        if (idx < 0) idx = e.num - 1 + offset;
        let top = null;
        for (const d of [0, 1, -1, 2]) { const t = await findOn(idx + d, e.title); if (t != null) { idx += d; top = t; break; } }
        e.page = idx >= 0 && idx < n ? idx : null; e.top = top;
      }
      if (doc !== state.doc) return null;
      return { entries: entries.filter(e => e.page != null), pages: [...tocPages] };
    })().catch(() => null);
    const toc = await c.tocPromise;
    if (toc && doc === state.doc) {
      c.toc = toc;
      for (const i of toc.pages) { const p = state.pages[i]; if (p?.navDone) addTocBoxes(p, i, toc); }
    }
    return toc;
  }

  /* ---------------- bookmarks (PDF outline) ---------------- */
  async function outline() {
    const c = info();
    if (!('outline' in c)) { try { c.outline = await state.doc.getOutline(); } catch { c.outline = null; } }
    return c.outline?.length ? c.outline : null;
  }

  // Called after a document is shown: look for a printed table of contents in the background.
  function start() {
    reset();
    const doc = state.doc;
    setTimeout(() => { if (doc === state.doc && state.pages.length) scanToc(); }, 300);
  }

  // After OCR the scanned pages have text: look for a table of contents again.
  function refresh() {
    if (!state.doc) return;
    linesCache.delete(state.doc);
    const c = info(); delete c.tocPromise; c.toc = null;
    state.pages.forEach(p => p.el.querySelectorAll('.plink.toc').forEach(a => a.remove()));
    scanToc();
  }

  document.addEventListener('keydown', e => {
    const editing = document.activeElement?.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName);
    if (editing || !back) return;
    if ((isMac && e.metaKey && e.key === '[') || (e.altKey && e.key === 'ArrowLeft')) { e.preventDefault(); goBack(); }
  });

  return { decorate, start, reset, refresh, resolveDest, outline, scanToc, follow, jump, goBack, pageLines };
})();
