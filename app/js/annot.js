'use strict';
/* EverythingPDF — markup and drawing on the page.
   - Markup: highlight / underline / strike out selected text, sticky notes (saved as real PDF comments).
   - Draw: pen, checkmark, cross, line, arrow, rectangle, ellipse.
   - Edit Text: click a line of the document's own text to change it (the original is covered, the new text placed on top).
   Items live in state.items like signatures and text, so undo, save, print and "apply to other PDFs" work the same. */
const Annot = (() => {
  const TYPES = new Set(['draw', 'note', 'mark']);
  const HL_COLORS = ['#ffe14d', '#8be28b', '#86c8ff', '#ff9fcf', '#ffb35c'];
  const INK_COLORS = ['#111111', '#1a3a8f', '#c62828', '#2e7d32'];
  const SVGNS = 'http://www.w3.org/2000/svg';
  let tool = null;          // { kind: 'highlight'|'underline'|'strike'|'note'|'ink'|'check'|'cross'|'line'|'arrow'|'rect'|'ellipse', color, lw }
  let editMode = false, consumedAt = 0;      // consumedAt: the click that ends a drawing must not also start a text box

  const hexRgb = h => { const n = parseInt(h.slice(1), 16); return PDFLib.rgb((n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255); };
  const canEdit = () => {
    if (!state.doc) return false;
    if (state.encrypted) { toast('This document has security restrictions and can’t be modified.', true); return false; }
    return true;
  };

  /* ---------------- shapes as path segments (box-relative, in points) ---------------- */
  // segs: ['M',x,y] ['L',x,y] ['C',x1,y1,x2,y2,x,y] ['Z']
  function segments(it, W, H) {
    const lw = it.lw || 2, i = Math.min(lw / 2, W / 4, H / 4), S = [];
    const P = ([fx, fy]) => [fx * W, fy * H];
    switch (it.kind) {
      case 'ink':
        for (const st of it.strokes) {
          const p = st.map(P);
          S.push(['M', ...p[0]]);
          if (p.length === 1) S.push(['L', p[0][0] + 0.01, p[0][1]]);
          for (let k = 1; k < p.length - 1; k++) {           // smooth: curves through the midpoints
            const m = [(p[k][0] + p[k + 1][0]) / 2, (p[k][1] + p[k + 1][1]) / 2];
            S.push(['C', p[k][0], p[k][1], p[k][0], p[k][1], ...m]);
          }
          if (p.length > 1) S.push(['L', ...p[p.length - 1]]);
        }
        break;
      case 'line': case 'arrow': {
        const [a, b] = it.pts.map(P);
        S.push(['M', ...a], ['L', ...b]);
        if (it.kind === 'arrow') {
          const ang = Math.atan2(b[1] - a[1], b[0] - a[0]), L = Math.max(7, lw * 4);
          for (const d of [-0.45, 0.45]) S.push(['M', ...b], ['L', b[0] - L * Math.cos(ang + d), b[1] - L * Math.sin(ang + d)]);
        }
        break;
      }
      case 'rect': S.push(['M', i, i], ['L', W - i, i], ['L', W - i, H - i], ['L', i, H - i], ['Z']); break;
      case 'ellipse': {
        const cx = W / 2, cy = H / 2, rx = W / 2 - i, ry = H / 2 - i, k = 0.5523;
        S.push(['M', cx + rx, cy], ['C', cx + rx, cy + ry * k, cx + rx * k, cy + ry, cx, cy + ry], ['C', cx - rx * k, cy + ry, cx - rx, cy + ry * k, cx - rx, cy],
          ['C', cx - rx, cy - ry * k, cx - rx * k, cy - ry, cx, cy - ry], ['C', cx + rx * k, cy - ry, cx + rx, cy - ry * k, cx + rx, cy], ['Z']);
        break;
      }
      case 'check': S.push(['M', 0.1 * W, 0.55 * H], ['L', 0.38 * W, 0.85 * H], ['L', 0.92 * W, 0.15 * H]); break;
      case 'cross': S.push(['M', 0.15 * W, 0.15 * H], ['L', 0.85 * W, 0.85 * H], ['M', 0.85 * W, 0.15 * H], ['L', 0.15 * W, 0.85 * H]); break;
    }
    return S;
  }
  const toD = (S, f = (x, y) => [x, y]) => S.map(([c, ...n]) => { const o = []; for (let k = 0; k < n.length; k += 2) o.push(...f(n[k], n[k + 1]).map(v => +v.toFixed(2))); return c + o.join(' '); }).join(' ');

  /* ---------------- on-screen rendering ---------------- */
  function render(el, it) {
    if (it.type === 'mark') {
      el.title = { highlight: 'Highlight', underline: 'Underline', strike: 'Strike out' }[it.kind];
      for (const r of it.rects) { const d = document.createElement('i'); d.className = 'mr ' + it.kind; d.style.setProperty('--c', it.color); el.append(d); }
      el.append(markBar(el, it));
    } else if (it.type === 'draw') {
      const svg = document.createElementNS(SVGNS, 'svg'), path = document.createElementNS(SVGNS, 'path');
      path.setAttribute('fill', 'none'); path.setAttribute('stroke-linecap', 'round'); path.setAttribute('stroke-linejoin', 'round');
      svg.append(path); el.append(svg);
    } else if (it.type === 'note') {
      el.innerHTML = `<span class="noteicon" style="--c:${it.color || '#ffd43b'}">${icon('note')}</span>`;
      el.title = it.text || 'Note';
    }
  }
  function place(el, it, s) {
    if (it.type === 'mark') {
      [...el.querySelectorAll('.mr')].forEach((d, k) => {
        const r = it.rects[k];
        Object.assign(d.style, { left: (r.x - it.x) * s + 'px', top: (r.y - it.y) * s + 'px', width: r.w * s + 'px', height: r.h * s + 'px' });
      });
    } else if (it.type === 'draw') {
      const svg = el.querySelector('svg'), path = svg.firstChild, W = it.w * s, H = it.h * s;
      svg.setAttribute('width', W); svg.setAttribute('height', H); svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
      path.setAttribute('d', toD(segments(it, it.w, it.h), (x, y) => [x * s, y * s]));
      path.setAttribute('stroke', it.color); path.setAttribute('stroke-width', (it.lw || 2) * s);
    }
  }
  // a small bar on a selected highlight: change its color
  function markBar(el, it) {
    const bar = document.createElement('div'); bar.className = 'mbar';
    for (const c of it.kind === 'highlight' ? HL_COLORS : INK_COLORS.concat('#c62828').filter((v, i, a) => a.indexOf(v) === i)) {
      const b = document.createElement('button'); b.className = 'sw' + (c === it.color ? ' on' : ''); b.style.background = c; b.title = 'Color';
      b.addEventListener('pointerdown', e => e.stopPropagation());
      b.onclick = e => { e.stopPropagation(); const before = snap(); it.color = c; renderItems(); commit(before); };
      bar.append(b);
    }
    return bar;
  }
  // "Edit Text": the white (or page-colored) box over the original words
  function renderCover(pg, it) {
    const c = document.createElement('div'); c.className = 'item covr'; c.dataset.cover = it.id; c.style.background = it.cover.bg;
    pg.layer.append(c); placeCover(it, state.scale);
  }
  function placeCover(it, s) {
    const c = document.querySelector(`.covr[data-cover="${it.id}"]`); if (!c) return;
    Object.assign(c.style, { left: it.cover.x * s + 'px', top: it.cover.y * s + 'px', width: it.cover.w * s + 'px', height: it.cover.h * s + 'px' });
  }

  /* ---------------- baking into the PDF ---------------- */
  function drawPath(page, S, it, opts) {
    const g = PDFOps.pageGeom(page);
    const d = toD(S, (x, y) => { const [X, Y] = g.toPdf(it.x + x, it.y + y); return [X, -Y]; });     // drawSvgPath flips y
    page.drawSvgPath(d, { x: 0, y: 0, ...opts });
  }
  const rectSegs = (r, it) => [['M', r.x - it.x, r.y - it.y], ['L', r.x - it.x + r.w, r.y - it.y], ['L', r.x - it.x + r.w, r.y - it.y + r.h], ['L', r.x - it.x, r.y - it.y + r.h], ['Z']];
  function bake(pdf, page, it) {
    const { BlendMode, LineCapStyle, PDFHexString, PDFString } = PDFLib;
    if (it.type === 'draw') {
      drawPath(page, segments(it, it.w, it.h), it, { borderColor: hexRgb(it.color), borderWidth: it.lw || 2, borderLineCap: LineCapStyle.Round });
    } else if (it.type === 'mark') {
      for (const r of it.rects) {
        if (it.kind === 'highlight') drawPath(page, rectSegs(r, it), it, { color: hexRgb(it.color), opacity: 0.45, blendMode: BlendMode.Multiply });
        else {
          const t = Math.max(0.6, r.h * 0.07), y = it.kind === 'underline' ? r.y + r.h * 0.9 : r.y + r.h * 0.55;
          drawPath(page, rectSegs({ x: r.x, y: y - t / 2, w: r.w, h: t }, it), it, { color: hexRgb(it.color) });
        }
      }
    } else if (it.type === 'note') {
      // a real PDF comment: Acrobat, Preview, Chrome and Edge show it as a note icon with the text
      const g = PDFOps.pageGeom(page), [x1, y1] = g.toPdf(it.x, it.y + it.h), [x2, y2] = g.toPdf(it.x + it.w, it.y);
      const c = hexRgb(it.color || '#ffd43b');
      const annot = pdf.context.obj({
        Type: 'Annot', Subtype: 'Text', Rect: [Math.min(x1, x2), Math.min(y1, y2), Math.max(x1, x2), Math.max(y1, y2)],
        Contents: PDFHexString.fromText(it.text || ''), T: PDFHexString.fromText(Fill.values().name || 'EverythingPDF'),
        Name: 'Comment', C: [c.red, c.green, c.blue], F: 28, Open: false, M: PDFString.fromDate(new Date()),
      });
      page.node.addAnnot(pdf.context.register(annot));
    }
  }
  function bakeCover(pdf, page, it) {
    const c = it.cover, a = { x: c.x, y: c.y };
    drawPath(page, rectSegs({ x: c.x, y: c.y, w: c.w, h: c.h }, a), a, { color: hexRgb(c.bg) });
  }

  /* ---------------- notes ---------------- */
  let notePop = null;
  function closeNote() {
    if (!notePop) return;
    const { it, ta, before } = notePop; notePop.el.remove(); notePop = null;
    const v = ta.value.trim();
    if (!v) { state.items = state.items.filter(x => x !== it); renderItems(); if (!it.fresh) commit(before); return; }
    const fresh = it.fresh; delete it.fresh;
    if (v !== it.text || fresh) { it.text = v; renderItems(); commit(before); }
  }
  function openNote(itemEl, it, before = snap()) {
    closeNote();
    const el = document.createElement('div'); el.className = 'notepop';
    const ta = document.createElement('textarea'); ta.value = it.text || ''; ta.placeholder = 'Write a note…'; ta.rows = 4;
    const row = document.createElement('div'); row.className = 'noterow';
    const del = document.createElement('button'); del.className = 'btn small ghost'; del.textContent = 'Delete';
    const ok = document.createElement('button'); ok.className = 'btn small primary'; ok.textContent = 'Done';
    del.onclick = e => { e.stopPropagation(); ta.value = ''; closeNote(); };
    ok.onclick = e => { e.stopPropagation(); closeNote(); };
    ta.addEventListener('keydown', e => { if (e.key === 'Escape' || (e.key === 'Enter' && (e.metaKey || e.ctrlKey))) { e.preventDefault(); closeNote(); } if (!appShortcut(e)) e.stopPropagation(); });
    for (const ev of ['pointerdown', 'click', 'dblclick']) el.addEventListener(ev, e => e.stopPropagation());
    row.append(del, ok); el.append(ta, row);
    itemEl.append(el); notePop = { el, ta, it, before };
    setTimeout(() => ta.focus(), 0);
  }
  document.addEventListener('pointerdown', e => { if (notePop && !e.target.closest('.notepop')) closeNote(); }, true);

  /* ---------------- tools: markup & draw ---------------- */
  function setTool(t) {
    if (t && !canEdit()) return;
    tool = t; setEdit(false, true);
    viewer.classList.toggle('drawing', !!t && !['highlight', 'underline', 'strike'].includes(t.kind));
    viewer.classList.toggle('marking', !!t && ['highlight', 'underline', 'strike'].includes(t.kind));
    $('#markBtn').classList.toggle('on', !!t && ['highlight', 'underline', 'strike', 'note'].includes(t.kind));
    $('#drawBtn').classList.toggle('on', !!t && !['highlight', 'underline', 'strike', 'note'].includes(t.kind));
    const H = { highlight: 'Select text to highlight it', underline: 'Select text to underline it', strike: 'Select text to strike it out', note: 'Click where the note goes',
      ink: 'Draw with the pen', check: 'Click to place a checkmark', cross: 'Click to place a cross', line: 'Drag to draw a line', arrow: 'Drag to draw an arrow', rect: 'Drag to draw a rectangle', ellipse: 'Drag to draw an ellipse' };
    if (t) { $('#hint').innerHTML = `${H[t.kind]} · <b>Esc</b> to stop`; $('#hint').classList.add('show'); }
    else if (!state.pending) $('#hint').classList.remove('show');
    if (t) { closeSelBar(); if (state.pending) stopPlacing(); if (state.mode) Tools.closePanel(); }
  }
  const lastColor = (k, def) => store.get('annot.' + k, def);
  function pickTool(kind) {
    const isHl = kind === 'highlight';
    const color = isHl ? lastColor('hl', HL_COLORS[0]) : ['underline', 'strike'].includes(kind) ? lastColor('line', '#c62828') : kind === 'note' ? '#ffd43b' : lastColor('ink', INK_COLORS[0]);
    setTool(tool?.kind === kind ? null : { kind, color, lw: kind === 'ink' ? store.get('annot.lw', 1.8) : 1.6 });
  }
  function colorRow(list, cur, onPick) {
    const r = document.createElement('div'); r.className = 'mcolors';
    for (const c of list) { const b = document.createElement('button'); b.className = 'sw' + (c === cur ? ' on' : ''); b.style.background = c; b.title = c; b.onclick = () => { onPick(c); Tools.closeMenu(); }; r.append(b); }
    return r;
  }
  $('#markBtn').dataset.menu = '1';
  $('#markBtn').onclick = e => {
    if (tool && ['highlight', 'underline', 'strike', 'note'].includes(tool.kind)) { setTool(null); return; }
    Tools.showMenu(e.currentTarget, [
      { label: 'Highlight', icon: 'highlight', action: () => pickTool('highlight') },
      { label: 'Underline', icon: 'underline', action: () => pickTool('underline') },
      { label: 'Strike out', icon: 'strike', action: () => pickTool('strike') },
      { label: 'Note', icon: 'note', action: () => pickTool('note') },
      '-', { head: 'Highlight color' },
    ]);
    $('#menu').append(colorRow(HL_COLORS, lastColor('hl', HL_COLORS[0]), c => { store.set('annot.hl', c); pickTool('highlight'); }));
  };
  $('#drawBtn').dataset.menu = '1';
  $('#drawBtn').onclick = e => {
    if (tool && !['highlight', 'underline', 'strike', 'note'].includes(tool.kind)) { setTool(null); return; }
    Tools.showMenu(e.currentTarget, [
      { label: 'Pen', icon: 'draw', action: () => pickTool('ink') },
      { label: 'Checkmark', icon: 'check', action: () => pickTool('check') },
      { label: 'Cross', icon: 'cross', action: () => pickTool('cross') },
      '-',
      { label: 'Line', icon: 'line', action: () => pickTool('line') },
      { label: 'Arrow', icon: 'arrow', action: () => pickTool('arrow') },
      { label: 'Rectangle', icon: 'rect', action: () => pickTool('rect') },
      { label: 'Ellipse', icon: 'circle', action: () => pickTool('ellipse') },
      '-', { head: 'Color' },
    ]);
    const m = $('#menu');
    m.append(colorRow(INK_COLORS, lastColor('ink', INK_COLORS[0]), c => { store.set('annot.ink', c); if (tool) tool.color = c; }));
    const head = document.createElement('div'); head.className = 'mhead'; head.textContent = 'Pen thickness'; m.append(head);
    const seg = document.createElement('div'); seg.className = 'seg mseg';
    for (const [v, l] of [[1, 'Thin'], [1.8, 'Medium'], [3, 'Thick']]) {
      const b = document.createElement('button'); b.textContent = l; b.classList.toggle('on', store.get('annot.lw', 1.8) === v);
      b.onclick = () => { store.set('annot.lw', v); if (tool?.kind === 'ink') tool.lw = v; Tools.closeMenu(); };
      seg.append(b);
    }
    m.append(seg);
  };

  // drawing on the page (the layer catches the pointer while a draw tool is on)
  function pointerDown(e) {
    if (!tool || e.button !== 0 || e.target !== e.currentTarget) return false;
    if (['highlight', 'underline', 'strike'].includes(tool.kind)) return false;
    e.preventDefault(); e.stopPropagation(); consumedAt = performance.now();
    const layer = e.currentTarget, pageIdx = +layer.dataset.page, pg = state.pages[pageIdx], r = layer.getBoundingClientRect(), s = state.scale;
    const at = ev => [clamp((ev.clientX - r.left) / s, 0, pg.w), clamp((ev.clientY - r.top) / s, 0, pg.h)];
    const p0 = at(e), t = { ...tool };
    if (t.kind === 'note') { addNote(pageIdx, p0); return true; }
    if (t.kind === 'check' || t.kind === 'cross') {
      const sz = clamp(suggestFontSize(pageIdx, p0[1]) * 1.1, 10, 28), before = snap();
      state.items.push({ id: ++uid, page: pageIdx, type: 'draw', kind: t.kind, color: t.color, lw: Math.max(1.4, sz / 9), x: clamp(p0[0] - sz / 2, 0, pg.w - sz), y: clamp(p0[1] - sz / 2, 0, pg.h - sz), w: sz, h: sz });
      renderItems(); commit(before);
      return true;
    }
    // live preview while dragging
    const svg = document.createElementNS(SVGNS, 'svg'), path = document.createElementNS(SVGNS, 'path');
    svg.setAttribute('class', 'drawlive'); path.setAttribute('fill', 'none'); path.setAttribute('stroke', t.color); path.setAttribute('stroke-width', t.lw * s);
    path.setAttribute('stroke-linecap', 'round'); path.setAttribute('stroke-linejoin', 'round');
    svg.append(path); layer.append(svg);
    const pts = [p0];
    const preview = () => {
      const tmp = box(t, pts);
      const S = segments(tmp, tmp.w, tmp.h);
      path.setAttribute('d', toD(S, (x, y) => [(x + tmp.x) * s, (y + tmp.y) * s]));
    };
    layer.setPointerCapture(e.pointerId);
    const move = ev => {
      const co = ev.getCoalescedEvents?.();
      for (const c of co?.length ? co : [ev]) {
        const p = at(c);
        if (t.kind === 'ink') { const q = pts[pts.length - 1]; if (Math.hypot(p[0] - q[0], p[1] - q[1]) > 0.8 / s) pts.push(p); }
        else pts[1] = p;
      }
      preview();
    };
    const up = () => {
      layer.removeEventListener('pointermove', move); layer.removeEventListener('pointerup', up); layer.removeEventListener('pointercancel', up);
      svg.remove();
      if (t.kind !== 'ink' && (!pts[1] || Math.hypot(pts[1][0] - p0[0], pts[1][1] - p0[1]) < 3)) return;
      const before = snap(), it = { id: ++uid, page: pageIdx, type: 'draw', ...box(t, pts) };
      state.items.push(it); renderItems(); commit(before);
    };
    layer.addEventListener('pointermove', move); layer.addEventListener('pointerup', up); layer.addEventListener('pointercancel', up);
    return true;
  }
  // the item for a drawn shape: its box, and its points as fractions of the box (so it scales when resized)
  function box(t, pts) {
    const pad = t.kind === 'rect' || t.kind === 'ellipse' ? 0 : t.lw / 2 + 0.5;
    const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
    let x0 = Math.min(...xs) - pad, y0 = Math.min(...ys) - pad, x1 = Math.max(...xs) + pad, y1 = Math.max(...ys) + pad;
    if (t.kind === 'arrow') { const L = Math.max(7, t.lw * 4); x0 -= L; y0 -= L; x1 += L; y1 += L; }
    const w = Math.max(x1 - x0, 1), h = Math.max(y1 - y0, 1);
    const f = p => [(p[0] - x0) / w, (p[1] - y0) / h];
    const o = { kind: t.kind, color: t.color, lw: t.lw, x: x0, y: y0, w, h };
    if (t.kind === 'ink') o.strokes = [pts.map(f)];
    else if (t.kind === 'line' || t.kind === 'arrow') o.pts = [f(pts[0]), f(pts[1] || pts[0])];
    return o;
  }
  function addNote(pageIdx, [x, y]) {
    const pg = state.pages[pageIdx], before = snap();
    const it = { id: ++uid, page: pageIdx, type: 'note', text: '', color: '#ffd43b', x: clamp(x - 9, 0, pg.w - 18), y: clamp(y - 9, 0, pg.h - 18), w: 18, h: 18, fresh: true };
    state.items.push(it); state.sel = it.id; renderItems();
    setTool(null);
    const el = $(`.item[data-id="${it.id}"]`); if (el) openNote(el, it, before);
  }

  /* ---------------- text selection → highlight / underline / strike ---------------- */
  function selectionMarks(kind, color) {
    const sel = getSelection(); if (!sel.rangeCount || sel.isCollapsed) return 0;
    const range = sel.getRangeAt(0), byPage = new Map();
    for (const r of range.getClientRects()) {
      if (r.width < 1 || r.height < 1) continue;
      const pageEl = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.closest('.page')
        || state.pages.find(p => { const b = p.el.getBoundingClientRect(); return r.top >= b.top - 2 && r.bottom <= b.bottom + 2; })?.el;
      if (!pageEl) continue;
      const i = +pageEl.dataset.i, b = pageEl.getBoundingClientRect(), s = state.scale;
      const rr = { x: (r.left - b.left) / s, y: (r.top - b.top) / s, w: r.width / s, h: r.height / s };
      if (!byPage.has(i)) byPage.set(i, []); byPage.get(i).push(rr);
    }
    if (!byPage.size) return 0;
    const before = snap();
    for (const [i, rects] of byPage) {
      // one rectangle per line: join the pieces that sit on the same line
      rects.sort((a, b) => a.y - b.y || a.x - b.x);
      const lines = [];
      for (const r of rects) {
        const l = lines.find(l => Math.abs(l.y + l.h / 2 - (r.y + r.h / 2)) < Math.min(l.h, r.h) * 0.5 && r.x <= l.x + l.w + Math.max(l.h, r.h) * 0.8 && r.x + r.w >= l.x - 1);
        if (l) { const x1 = Math.max(l.x + l.w, r.x + r.w), y1 = Math.max(l.y + l.h, r.y + r.h); l.x = Math.min(l.x, r.x); l.y = Math.min(l.y, r.y); l.w = x1 - l.x; l.h = y1 - l.y; }
        else lines.push({ ...r });
      }
      const x = Math.min(...lines.map(l => l.x)), y = Math.min(...lines.map(l => l.y));
      const w = Math.max(...lines.map(l => l.x + l.w)) - x, h = Math.max(...lines.map(l => l.y + l.h)) - y;
      state.items.push({ id: ++uid, page: i, type: 'mark', kind, color, rects: lines, x, y, w, h, text: String(sel).slice(0, 500) });
    }
    sel.removeAllRanges();
    renderItems(); commit(before);
    return byPage.size;
  }
  // a small bar over selected text: Highlight · Underline · Strike · Copy
  const selbar = document.createElement('div'); selbar.className = 'selbar'; selbar.hidden = true; document.body.append(selbar);
  const sb = (ic, title, fn) => { const b = document.createElement('button'); b.className = 'iconbtn'; b.title = title; b.innerHTML = icon(ic); b.addEventListener('pointerdown', e => e.preventDefault()); b.onclick = fn; selbar.append(b); return b; };
  sb('highlight', 'Highlight', () => { if (canEdit()) selectionMarks('highlight', lastColor('hl', HL_COLORS[0])); closeSelBar(); });
  sb('underline', 'Underline', () => { if (canEdit()) selectionMarks('underline', lastColor('line', '#c62828')); closeSelBar(); });
  sb('strike', 'Strike out', () => { if (canEdit()) selectionMarks('strike', lastColor('line', '#c62828')); closeSelBar(); });
  sb('doc', 'Copy', () => { document.execCommand('copy'); closeSelBar(); toast('Copied.'); });
  function closeSelBar() { selbar.hidden = true; }
  viewer.addEventListener('pointerup', () => setTimeout(() => {
    if (onHome() || editMode) return;
    const sel = getSelection();
    if (!sel.rangeCount || sel.isCollapsed || !String(sel).trim() || !viewer.contains(sel.anchorNode)) { closeSelBar(); return; }
    if (tool && ['highlight', 'underline', 'strike'].includes(tool.kind)) { if (canEdit()) selectionMarks(tool.kind, tool.color); return; }
    if (tool) return;
    const r = sel.getRangeAt(0).getBoundingClientRect();
    selbar.hidden = false;
    selbar.style.left = clamp(r.left + r.width / 2 - selbar.offsetWidth / 2, 8, innerWidth - selbar.offsetWidth - 8) + 'px';
    selbar.style.top = (r.top - selbar.offsetHeight - 8 < 60 ? r.bottom + 8 : r.top - selbar.offsetHeight - 8) + 'px';
  }, 0));
  document.addEventListener('selectionchange', () => { if (!selbar.hidden && getSelection().isCollapsed) closeSelBar(); });
  viewer.addEventListener('scroll', closeSelBar, { passive: true });

  /* ---------------- Edit Text ---------------- */
  function setEdit(on, quiet) {
    if (on && !canEdit()) return;
    editMode = !!on;
    viewer.classList.toggle('editmode', editMode);
    $('#editBtn').classList.toggle('on', editMode);
    if (editMode) { tool = null; viewer.classList.remove('drawing', 'marking'); $('#markBtn').classList.remove('on'); $('#drawBtn').classList.remove('on'); closeSelBar(); }
    if (quiet) return;
    if (editMode) { $('#hint').innerHTML = 'Click the text you want to change · <b>Esc</b> to stop'; $('#hint').classList.add('show'); }
    else $('#hint').classList.remove('show');
  }
  $('#editBtn').onclick = () => setEdit(!editMode);
  const FONT_FOR = ff => /mono|courier/i.test(ff || '') ? 'Courier New' : /serif/i.test(ff || '') && !/sans/i.test(ff || '') ? 'Times New Roman' : 'Arial';
  // the colors under a box of the rendered page: darkest pixel = the text, the most common edge color = the background
  function sampleColors(pg, b) {
    const cv = pg.canvas; if (!cv) return { ink: '#111111', bg: '#ffffff' };
    const k = cv.width / pg.w, ctx = cv.getContext('2d', { willReadFrequently: true });
    const X = Math.max(0, Math.floor(b.x * k)), Y = Math.max(0, Math.floor(b.y * k)), W = Math.max(1, Math.min(cv.width - X, Math.ceil(b.w * k))), H = Math.max(1, Math.min(cv.height - Y, Math.ceil(b.h * k)));
    const d = ctx.getImageData(X, Y, W, H).data;
    let dark = 765, ink = [17, 17, 17]; const counts = new Map();
    for (let i = 0; i < d.length; i += 4) {
      const sum = d[i] + d[i + 1] + d[i + 2];
      if (sum < dark) { dark = sum; ink = [d[i], d[i + 1], d[i + 2]]; }
      const key = (d[i] >> 4) << 8 | (d[i + 1] >> 4) << 4 | (d[i + 2] >> 4);
      counts.set(key, (counts.get(key) || 0) + 1);
    }
    let bgKey = 0xfff, n = 0; for (const [key, c] of counts) if (c > n) { n = c; bgKey = key; }
    const hex = a => '#' + a.map(v => Math.round(v).toString(16).padStart(2, '0')).join('');
    const bg = [(bgKey >> 8) * 17, (bgKey >> 4 & 15) * 17, (bgKey & 15) * 17];
    return { ink: dark > 600 ? '#111111' : hex(ink), bg: bg.every(v => v >= 238) ? '#ffffff' : hex(bg) };
  }
  async function editAt(e) {
    const pageEl = e.target.closest('.page'); if (!pageEl) return;
    const i = +pageEl.dataset.i, pg = state.pages[i], r = pageEl.getBoundingClientRect(), s = state.scale;
    const x = (e.clientX - r.left) / s, y = (e.clientY - r.top) / s;
    const lines = await Nav.pageLines(i);
    let hit = null;
    for (const l of lines) for (const t of l.items) {
      if (x >= t.x - 2 && x <= t.x + t.w + 2 && y >= t.y - t.size * 0.95 && y <= t.y + t.size * 0.3) hit = t;
    }
    if (!hit) { toast('Click directly on a line of text.'); return; }
    if (state.items.some(it => it.cover && it.page === i && Math.abs(it.cover.x - (hit.x - 1)) < 0.5 && Math.abs(it.cover.y - (hit.y - hit.size * 0.95)) < 0.5)) { toast('That text was already edited — double-click the new text to change it.'); return; }
    const fs = Math.round(hit.size * 2) / 2, font = FONT_FOR(hit.ff);
    const cover = { x: hit.x - 1, y: hit.y - hit.size * 0.95, w: hit.w + 2, h: hit.size * 1.27 };
    const { ink, bg } = sampleColors(pg, cover); cover.bg = bg;
    // where our line box puts the baseline, so the new text sits exactly on the old one
    const c = document.createElement('canvas').getContext('2d'); c.font = `${fs}px ${fontCss(font)}`;
    const m = c.measureText('Hg'), asc = m.fontBoundingBoxAscent ?? fs * 0.9, desc = m.fontBoundingBoxDescent ?? fs * 0.22, lh = fs * 1.25;
    const before = snap();
    const it = { id: ++uid, page: i, type: 'text', text: hit.str.trim(), fontSize: fs, ...TEXT_DEFAULTS, font, color: ink, w: 0, h: 0, x: hit.x, y: hit.y - ((lh - (asc + desc)) / 2 + asc), cover, fresh: true };
    state.items.push(it); state.sel = it.id; renderItems();
    editText($(`.item[data-id="${it.id}"]`), it, before, 'end');
  }
  viewer.addEventListener('click', e => {
    if (!editMode || e.target.closest('.item') || e.button) return;
    e.stopPropagation(); e.preventDefault();
    if (document.activeElement?.isContentEditable) return;             // this click only finished the previous edit
    editAt(e);
  }, true);
  viewer.addEventListener('pointerdown', e => { if (editMode && !e.target.closest('.item')) e.preventDefault(); }, true);   // no text selection in edit mode

  /* ---------------- comments already in the PDF: show them ---------------- */
  async function decorate(p) {
    if (p.notesDone) return; p.notesDone = true;
    let list = [];
    try { list = (await p.page.getAnnotations({ intent: 'display' })).filter(a => a.subtype === 'Text' && a.rect); } catch {}
    if (!list.length || !p.el.isConnected) return;
    const l = document.createElement('div'); l.className = 'pdfnotes'; p.el.insertBefore(l, p.layer);
    for (const a of list) {
      const [x1, y1, x2, y2] = p.base.convertToViewportRectangle(a.rect);
      const d = document.createElement('div'); d.className = 'pdfnote';
      d.innerHTML = icon('note'); d.title = [a.titleObj?.str, a.contentsObj?.str].filter(Boolean).join(': ') || 'Note';
      Object.assign(d.style, { left: Math.min(x1, x2) / p.w * 100 + '%', top: Math.min(y1, y2) / p.h * 100 + '%' });
      l.append(d);
    }
  }

  function escape() {
    if (notePop) { closeNote(); return true; }
    if (tool) { setTool(null); return true; }
    if (editMode) { setEdit(false); return true; }
    if (!selbar.hidden) { closeSelBar(); return true; }
    return false;
  }
  const active = () => !!tool || editMode || performance.now() - consumedAt < 800;
  return { TYPES, render, place, bake, bakeCover, renderCover, placeCover, openNote, pointerDown, escape, active, decorate, setTool, setEdit, selectionMarks, get tool() { return tool; }, get editMode() { return editMode; } };
})();
