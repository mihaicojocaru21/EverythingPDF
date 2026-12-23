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
      case 'whiteout': S.push(['M', 0, 0], ['L', W, 0], ['L', W, H], ['L', 0, H], ['Z']); break;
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
      if (it.kind === 'whiteout') {
        el.classList.add('whiteout'); el.title = 'Whiteout, double-click to type on it'; el.append(fillBar(it));
        el.addEventListener('dblclick', e => {                      // type the new text right on the box
          if (e.target.closest('.mbar, .del')) return;
          e.stopPropagation();
          const pg = state.pages[it.page], pr = pg.el.getBoundingClientRect(), s = state.scale;
          const x = (e.clientX - pr.left) / s, y = (e.clientY - pr.top) / s;
          newText(it.page, x, y);
        });
      }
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
      if (it.kind === 'whiteout') { path.setAttribute('fill', it.color); path.setAttribute('stroke', 'none'); }
      else { path.setAttribute('stroke', it.color); path.setAttribute('stroke-width', (it.lw || 2) * s); }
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
  // color choice on a selected whiteout box: white, the page's own color under it, light gray, black
  function fillBar(it) {
    const bar = document.createElement('div'); bar.className = 'mbar';
    const list = [...new Set([it.pageColor || '#ffffff', '#ffffff', '#eeeeee', '#000000'])];
    for (const c of list) {
      const b = document.createElement('button'); b.className = 'sw' + (c === it.color ? ' on' : ''); b.style.background = c;
      b.title = c === it.pageColor && c !== '#ffffff' ? 'Page color (automatic)' : c === '#ffffff' ? 'White' : c === '#000000' ? 'Black' : 'Light gray';
      b.addEventListener('pointerdown', e => e.stopPropagation());
      b.onclick = e => { e.stopPropagation(); const before = snap(); it.color = c; renderItems(); commit(before); };   // this box only: new boxes take the page color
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
    if (it.type === 'draw' && it.kind === 'whiteout') {
      drawPath(page, segments(it, it.w, it.h), it, { color: hexRgb(it.color) });
    } else if (it.type === 'draw') {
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
  const MARKUP = ['highlight', 'underline', 'strike', 'note'];
  const buttonFor = kind => !kind ? null : MARKUP.includes(kind) ? 'moreBtn' : { check: 'checkBtn', whiteout: 'whiteoutBtn' }[kind] || 'drawBtn';
  function showActive(kind) {
    const at = buttonFor(kind) && Toolbar.anchor(MARKUP.includes(kind) ? $('#tb-highlight') : $('#' + buttonFor(kind)));
    for (const id of ['moreBtn', 'checkBtn', 'whiteoutBtn', 'drawBtn', 'tb-highlight']) { const b = $('#' + id); b.classList.toggle('on', b === at); }
  }
  function setTool(t) {
    if (t && !canEdit()) return;
    tool = t; setEdit(false, true);
    viewer.classList.toggle('drawing', !!t && !['highlight', 'underline', 'strike'].includes(t.kind));
    viewer.classList.toggle('marking', !!t && ['highlight', 'underline', 'strike'].includes(t.kind));
    const H = { highlight: 'Select text to highlight it', underline: 'Select text to underline it', strike: 'Select text to strike it out', note: 'Click where the note goes',
      ink: 'Draw with the pen', check: 'Click to place a checkmark', cross: 'Click to place a cross', line: 'Drag to draw a line', arrow: 'Drag to draw an arrow', rect: 'Drag to draw a rectangle', ellipse: 'Drag to draw an ellipse', whiteout: 'Drag over what you want to cover — double-click a box to type on it' };
    if (t) { $('#hint').innerHTML = `${H[t.kind]}. Press <b>Esc</b> to stop`; $('#hint').classList.add('show'); }
    else if (!state.pending) $('#hint').classList.remove('show');
    if (t) { closeSelBar(); if (state.pending) stopPlacing(); if (state.mode) Tools.closePanel(); }
    showActive(t?.kind);                                  // last: closing a panel clears the toolbar's highlighted button
  }
  const lastColor = (k, def) => store.get('annot.' + k, def);
  function pickTool(kind) {
    const isHl = kind === 'highlight';
    const color = kind === 'whiteout' ? '#ffffff' : isHl ? lastColor('hl', HL_COLORS[0]) : ['underline', 'strike'].includes(kind) ? lastColor('line', '#c62828') : kind === 'note' ? '#ffd43b' : lastColor('ink', INK_COLORS[0]);
    setTool(tool?.kind === kind ? null : { kind, color, lw: kind === 'ink' ? store.get('annot.lw', 1.8) : 1.6 });
  }
  function colorRow(list, cur, onPick) {
    const r = document.createElement('div'); r.className = 'mcolors';
    for (const c of list) { const b = document.createElement('button'); b.className = 'sw' + (c === cur ? ' on' : ''); b.style.background = c; b.title = c; b.onclick = () => { onPick(c); Tools.closeMenu(); }; r.append(b); }
    return r;
  }
  function markupMenu(anchor) {                            // opened from Tools → Highlight & notes
    Tools.showMenu(anchor, [
      { label: 'Highlight', icon: 'highlight', action: () => pickTool('highlight') },
      { label: 'Underline', icon: 'underline', action: () => pickTool('underline') },
      { label: 'Strike out', icon: 'strike', action: () => pickTool('strike') },
      { label: 'Note', icon: 'note', action: () => pickTool('note') },
      '-', { head: 'Highlight color' },
    ]);
    $('#menu').append(colorRow(HL_COLORS, lastColor('hl', HL_COLORS[0]), c => { store.set('annot.hl', c); setTool(null); pickTool('highlight'); }));
  }
  $('#checkBtn').onclick = () => pickTool('check');
  $('#whiteoutBtn').onclick = () => pickTool('whiteout');
  $('#drawBtn').dataset.menu = '1';
  $('#drawBtn').onclick = e => {
    if (buttonFor(tool?.kind) === 'drawBtn') { setTool(null); return; }
    Tools.showMenu(e.currentTarget, [
      { label: 'Pen', icon: 'draw', action: () => pickTool('ink') },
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
    if (t.kind === 'whiteout') { path.setAttribute('fill', t.color); path.setAttribute('stroke', '#2f6bf3'); path.setAttribute('stroke-width', 1); path.setAttribute('stroke-dasharray', '4 3'); }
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
      if (t.kind === 'whiteout') { it.pageColor = it.color = colorAround(pg, it); it.lw = 0; }
      state.items.push(it); renderItems(); commit(before);
    };
    layer.addEventListener('pointermove', move); layer.addEventListener('pointerup', up); layer.addEventListener('pointercancel', up);
    return true;
  }
  // the item for a drawn shape: its box, and its points as fractions of the box (so it scales when resized)
  function box(t, pts) {
    const pad = t.kind === 'rect' || t.kind === 'ellipse' || t.kind === 'whiteout' ? 0 : t.lw / 2 + 0.5;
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
  /* The selectable text layer uses a stand-in font, so within a long line its letters drift from the printed ones.
     Selected stretches are therefore measured again with the widths of a font like the PDF's (serif / sans / mono),
     scaled to the line's real width — the same way search highlights are placed. */
  // The real width of every letter, from the PDF's drawing instructions (each drawn glyph carries its advance width),
  // matched in order to the text the selectable layer shows. Stored on each span as relative widths (span._ws).
  const glyphJobs = new WeakMap();
  function attachGlyphs(p) {
    if (!p?.page) return Promise.resolve();
    if (!glyphJobs.has(p.page)) glyphJobs.set(p.page, glyphData(p).catch(() => null));
    return glyphJobs.get(p.page).then(d => d && assignGlyphs(p, d));
  }
  async function glyphData(p) {
    {
      const [ops, tc] = await Promise.all([p.page.getOperatorList(), p.page.getTextContent()]);
      const O = pdfjsLib.OPS, show = new Set([O.showText, O.showSpacedText, O.nextLineShowText, O.nextLineSetSpacingShowText]), glyphs = [];
      for (let i = 0; i < ops.fnArray.length; i++) {
        if (!show.has(ops.fnArray[i])) continue;
        const arr = ops.argsArray[i].find(a => Array.isArray(a)) || [];
        for (const g of arr) if (g && typeof g === 'object' && typeof g.unicode === 'string') glyphs.push(g);
      }
      if (!glyphs.length) return;
      let gi = 0;
      const widths = tc.items.map(it => {
        if (!it.str) return null;
        const chars = [...it.str], ws = [];
        for (const ch of chars) {
          let found = -1;
          for (let k = gi; k < Math.min(glyphs.length, gi + 8); k++) {
            const u = glyphs[k].unicode;
            if (u === ch || (u.length > 1 && u.normalize('NFKC').startsWith(ch))) { found = k; break; }
          }
          if (found >= 0) { ws.push(glyphs[found].width || 0); gi = found + 1; } else ws.push(null);
        }
        const known = ws.filter(v => v != null);
        if (known.length < chars.length * 0.6) return null;
        const avg = known.reduce((a, b) => a + b, 0) / known.length;
        return ws.map((v, k) => v ?? (/\s/.test(chars[k]) ? avg * 0.5 : avg));
      });
      return { items: tc.items, widths };
    }
  }
  // spans of the text layer follow the text items in order (redone whenever the layer is rebuilt)
  function assignGlyphs(p, { items, widths }) {
    const spans = [...p.el.querySelectorAll('.textLayer span')];
    let si = 0;
    items.forEach((it, idx) => {
      if (!it.str) return;
      for (let k = si; k < Math.min(spans.length, si + 4); k++) if (spans[k].textContent === it.str) { if (widths[idx]) spans[k]._ws = widths[idx]; si = k + 1; break; }
    });
  }
  // the width of each character of a piece of text, as drawn on the page (r: its box on screen)
  function spanWidths(sp, r) {
    const text = sp.textContent, chars = [...text];
    if (sp._ws?.length === chars.length) { const t = sp._ws.reduce((x, y) => x + y, 0) || 1; return sp._ws.map(v => v * r.width / t); }
    const layer = sp.closest('.textLayer'), pg = state.pages.find(p => p.el === sp.closest('.page'));
    if (pg && !layer._glyphTried) { layer._glyphTried = true; attachGlyphs(pg).then(() => { if (!selRaf) selRaf = requestAnimationFrame(drawSelection); }); }
    const fam = /mono|courier/i.test(sp.style.fontFamily) ? 'monospace' : /serif/i.test(sp.style.fontFamily) && !/sans/i.test(sp.style.fontFamily) ? 'serif' : 'sans-serif';
    return charWidths({ str: text, w: r.width, ff: fam });
  }
  function selRects() {
    const sel = getSelection(); if (!sel.rangeCount || sel.isCollapsed) return [];
    const range = sel.getRangeAt(0), out = [];
    const inSpan = (node, sp) => node === sp || sp.contains(node);
    const offsetIn = (node, off, sp, len, atEnd) => {
      if (node.nodeType === 3 && sp.contains(node)) return Math.min(off, len);
      if (node === sp) return off === 0 ? 0 : len;
      return atEnd ? len : 0;
    };
    for (const sp of document.querySelectorAll('.textLayer span')) {
      if (!range.intersectsNode(sp)) continue;
      const text = sp.textContent; if (!text) continue;
      const a = inSpan(range.startContainer, sp) ? offsetIn(range.startContainer, range.startOffset, sp, text.length, false) : 0;
      const b = inSpan(range.endContainer, sp) ? offsetIn(range.endContainer, range.endOffset, sp, text.length, true) : text.length;
      if (b <= a) continue;
      const r = sp.getBoundingClientRect(); if (r.width < 1 || r.height < 1) continue;
      const chars = [...text], ws = spanWidths(sp, r);
      // charWidths works per code point; map the UTF-16 offsets to code points
      const cp = off => [...text.slice(0, off)].length;
      const A = cp(a), B = cp(b);
      let x0 = r.left; for (let k = 0; k < A && k < chars.length; k++) x0 += ws[k];
      let x1 = x0; for (let k = A; k < B && k < chars.length; k++) x1 += ws[k];
      const host = sp.closest('.page, .spage'); if (!host) continue;
      out.push({ host, left: x0, top: r.top, width: x1 - x0, height: r.height });
    }
    return out;
  }
  // our own selection highlight, drawn on the measured rectangles
  let selRaf = 0;
  function drawSelection() {
    selRaf = 0;
    document.querySelectorAll('.selhl').forEach(n => n.remove());
    for (const r of selRects()) {
      const hb = r.host.getBoundingClientRect(), d = document.createElement('i'); d.className = 'selhl';
      Object.assign(d.style, { left: r.left - hb.left + 'px', top: r.top - hb.top + 'px', width: r.width + 'px', height: r.height + 'px' });
      r.host.append(d);
    }
  }
  document.addEventListener('selectionchange', () => { if (!selRaf) selRaf = requestAnimationFrame(drawSelection); });
  function selectionMarks(kind, color) {
    const sel = getSelection(); if (!sel.rangeCount || sel.isCollapsed) return 0;
    const byPage = new Map();
    for (const r of selRects()) {
      const pageEl = r.host; if (!pageEl.classList.contains('page')) continue;       // marks go on the edited document only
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
  function openSelBar() {
    if (onHome() || editMode) return;
    const sel = getSelection();
    if (!sel.rangeCount || sel.isCollapsed || !String(sel).trim() || !viewer.contains(sel.anchorNode) || sel.anchorNode.parentElement?.closest('.item')) { closeSelBar(); return; }
    if (tool && ['highlight', 'underline', 'strike'].includes(tool.kind)) { if (canEdit()) selectionMarks(tool.kind, tool.color); return; }
    if (tool) return;
    const rs = selRects(), nr = sel.getRangeAt(0).getBoundingClientRect();
    const r = rs.length ? { left: Math.min(...rs.map(x => x.left)), top: Math.min(...rs.map(x => x.top)), bottom: Math.max(...rs.map(x => x.top + x.height)), width: Math.max(...rs.map(x => x.left + x.width)) - Math.min(...rs.map(x => x.left)) } : nr;
    selbar.hidden = false;
    selbar.style.left = clamp(r.left + r.width / 2 - selbar.offsetWidth / 2, 8, innerWidth - selbar.offsetWidth - 8) + 'px';
    selbar.style.top = (r.top - selbar.offsetHeight - 8 < 60 ? r.bottom + 8 : r.top - selbar.offsetHeight - 8) + 'px';
  }
  viewer.addEventListener('pointerup', () => setTimeout(openSelBar, 0));
  document.addEventListener('selectionchange', () => { if (!selbar.hidden && getSelection().isCollapsed) closeSelBar(); });
  viewer.addEventListener('scroll', closeSelBar, { passive: true });

  /* ---------------- Edit Text ---------------- */
  function setEdit(on, quiet) {
    if (on && !canEdit()) return;
    editMode = !!on;
    viewer.classList.toggle('editmode', editMode);
    clearHover();
    $('#editBtn').classList.toggle('on', editMode);
    if (editMode) { tool = null; viewer.classList.remove('drawing', 'marking'); showActive(null); closeSelBar(); }
    if (quiet) return;
    if (editMode) { $('#hint').innerHTML = 'Click text to change it, drag it to move it. Press <b>Esc</b> to stop'; $('#hint').classList.add('show'); }
    else $('#hint').classList.remove('show');
  }
  $('#editBtn').onclick = () => setEdit(!editMode);
  const FONT_FOR = ff => /mono|courier/i.test(ff || '') ? 'Courier New' : /serif/i.test(ff || '') && !/sans/i.test(ff || '') ? 'Times New Roman' : 'Arial';
  // The font closest to the PDF's own among those the app offers. The PDF's font name decides the family and the weight;
  // when it says nothing useful ("F1", "TT2"), the one whose text comes out nearest to the original width wins.
  const FONT_NAMES = [[/mono|courier|consol/i, 'Courier New'], [/dejavu ?sans|vera ?sans|verdana|tahoma/i, 'Verdana'], [/arial|helvetica|liberation ?sans|nimbus ?sans/i, 'Arial'],
    [/georgia/i, 'Georgia'], [/times|liberation ?serif|nimbus ?roman/i, 'Times New Roman'], [/^inter\b/i, 'Inter']];
  async function matchFont(pg, hit) {
    const objs = pg.page.commonObjs, f = hit.font && objs.has(hit.font) ? objs.get(hit.font) : null;
    if (!f) return { font: FONT_FOR(hit.ff), bold: false, italic: false };             // recognized (OCR) text has no font
    const name = (f.name || '').replace(/^[A-Z]{6}\+/, '').replace(/[-_,]/g, ' '), named = /[a-z]{4}/i.test(name);
    const italic = !!f.italic || /ital|obliq/i.test(name), bold = !!(f.bold || f.black) || /bold|black|heavy|demi/i.test(name);
    const family = FONT_NAMES.find(([re]) => re.test(name))?.[1], kind = FONT_FOR(hit.ff);
    const families = family ? [family] : kind === 'Arial' ? ['Arial', 'Verdana', 'Inter'] : kind === 'Times New Roman' ? ['Times New Roman', 'Georgia'] : [kind];
    const c = document.createElement('canvas').getContext('2d');
    let best = null;
    for (const font of families) for (const b of named || bold ? [bold] : [false, true]) {
      const o = { font, bold: b, italic };
      c.font = textFont(o, 100); await document.fonts.load(c.font, hit.str).catch(() => {}); c.font = textFont(o, 100);
      const off = Math.abs(c.measureText(hit.str).width * hit.size / 100 / hit.w - 1);
      if (!best || off < best.off - 0.005) best = { off, o };
    }
    const own = await PdfFonts.use(f, best.o);              // the PDF's own font, when it can be used
    return own ? { ...best.o, font: own, pdfFont: own } : best.o;
  }
  // the colors under a box of the rendered page: darkest pixel = the text, the most common edge color = the background
  // The page's own color around a box: a thin ring just outside it (inside is what's being hidden), most common color wins,
  // averaged within that color so the box matches exactly. White when the page isn't drawn yet.
  function colorAround(pg, b) {
    const cv = pg.canvas; if (!cv) return '#ffffff';
    const k = cv.width / pg.w, ctx = cv.getContext('2d', { willReadFrequently: true }), ring = Math.max(2, Math.round(3 * k)), gap = Math.max(1, Math.round(1.5 * k));
    const X0 = Math.floor(b.x * k) - gap - ring, Y0 = Math.floor(b.y * k) - gap - ring, X1 = Math.ceil((b.x + b.w) * k) + gap + ring, Y1 = Math.ceil((b.y + b.h) * k) + gap + ring;
    const buckets = new Map();
    const take = (x, y, w, h) => {
      x = Math.max(0, x); y = Math.max(0, y); w = Math.min(cv.width - x, w); h = Math.min(cv.height - y, h); if (w < 1 || h < 1) return;
      const d = ctx.getImageData(x, y, w, h).data;
      for (let i = 0; i < d.length; i += 4) {
        const key = (d[i] >> 3) << 10 | (d[i + 1] >> 3) << 5 | (d[i + 2] >> 3);
        const e = buckets.get(key) || [0, 0, 0, 0]; e[0]++; e[1] += d[i]; e[2] += d[i + 1]; e[3] += d[i + 2]; buckets.set(key, e);
      }
    };
    take(X0, Y0, X1 - X0, ring); take(X0, Y1 - ring, X1 - X0, ring);                    // top and bottom strips
    take(X0, Y0 + ring, ring, Y1 - Y0 - 2 * ring); take(X1 - ring, Y0 + ring, ring, Y1 - Y0 - 2 * ring);   // left and right
    let best = null; for (const e of buckets.values()) if (!best || e[0] > best[0]) best = e;
    if (!best) return '#ffffff';
    const c = [best[1], best[2], best[3]].map(v => Math.round(v / best[0]));
    if (c.every(v => v >= 250)) return '#ffffff';
    return '#' + c.map(v => v.toString(16).padStart(2, '0')).join('');
  }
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
      const e = counts.get(key) || [0, 0, 0, 0]; e[0]++; e[1] += d[i]; e[2] += d[i + 1]; e[3] += d[i + 2]; counts.set(key, e);
    }
    let top = [1, 255, 255, 255], n = 0; for (const e of counts.values()) if (e[0] > n) { n = e[0]; top = e; }
    const hex = a => '#' + a.map(v => Math.round(v).toString(16).padStart(2, '0')).join('');
    const bg = [top[1], top[2], top[3]].map(v => v / top[0]);         // averaged within the color, so the cover doesn't show on tinted areas
    return { ink: dark > 600 ? '#111111' : hex(ink), bg: bg.every(v => v >= 250) ? '#ffffff' : hex(bg) };
  }
  // The pieces of text that are edited as one. PDFs often store a line word by word: neighbours with the same font, size
  // and color, a space apart at most, belong together.
  const runCache = new WeakMap();                          // pdf.js page → runs
  const runWork = new WeakMap();                           // pdf.js page → runs being worked out, so quick mouse moves share one pass
  function textRuns(i) {
    const pg = state.pages[i]; if (!pg) return Promise.resolve([]);
    if (runCache.has(pg.page)) return Promise.resolve(runCache.get(pg.page));
    if (!runWork.has(pg.page)) runWork.set(pg.page, findRuns(i, pg).finally(() => runWork.delete(pg.page)));
    return runWork.get(pg.page);
  }
  async function findRuns(i, pg) {
    const lines = await Nav.pageLines(i), runs = [];
    let src = null;
    if (pg.canvas) { src = document.createElement('canvas'); src.width = pg.canvas.width; src.height = pg.canvas.height; src.getContext('2d', { willReadFrequently: true }).drawImage(pg.canvas, 0, 0); }
    const inkOf = t => src ? sampleColors({ canvas: src, w: pg.w }, { x: t.x, y: t.y - t.size * 0.8, w: t.w, h: t.size }).ink : '';
    const near = (a, b) => [1, 3, 5].every(k => Math.abs(parseInt(a.slice(k, k + 2), 16) - parseInt(b.slice(k, k + 2), 16)) < 70);
    for (const l of lines) {
      let run = null;
      for (const t of l.items) {
        const gap = run ? t.x - (run.x + run.w) : 0;
        const same = run && t.font && t.font === run.font && Math.abs(t.size - run.size) < run.size * 0.03 && Math.abs(t.y - run.y) < run.size * 0.1 && gap > -run.size * 0.2 && gap < run.size * 0.5;
        const ink = same ? inkOf(t) : null;
        if (same && near(run.ink ??= inkOf(run), ink)) {
          run.str += (gap > run.size * 0.12 && !/\s$/.test(run.str) && !/^\s/.test(t.str) ? ' ' : '') + t.str; run.w = t.x + t.w - run.x;
        } else runs.push(run = { ...t, ...(ink ? { ink } : {}) });
      }
    }
    if (src) { src.width = 0; runCache.set(pg.page, runs); }
    return runs;
  }
  const boxOf = t => ({ x: t.x - 1, y: t.y - t.size * 0.95, w: t.w + 2, h: t.size * 1.27 });
  const isCovered = (i, t) => state.items.some(it => { const c = it.page === i && (it.cover || (it.erased && it)), b = boxOf(t); return c && Math.abs(c.x - b.x) < 0.5 && Math.abs(c.y - b.y) < 0.5; });
  async function runAt(e) {
    const pageEl = e.target.closest?.('.page'); if (!pageEl) return null;
    const i = +pageEl.dataset.i, r = pageEl.getBoundingClientRect(), s = state.scale;
    const x = (e.clientX - r.left) / s, y = (e.clientY - r.top) / s;
    const hit = (await textRuns(i)).filter(t => x >= t.x - 2 && x <= t.x + t.w + 2 && y >= t.y - t.size * 0.95 && y <= t.y + t.size * 0.3 && !isCovered(i, t)).pop();
    return hit ? { i, hit } : null;
  }
  // the document's own text becomes an item: a cover over the original, and the same words on top
  async function pickUp({ i, hit }) {
    const pg = state.pages[i], look = await matchFont(pg, hit);                // before the check below, so a double-click can't edit the same text twice
    if (state.pages[i] !== pg || isCovered(i, hit)) return null;
    const fs = Math.round(hit.size * 20) / 20, cover = boxOf(hit);
    const { ink, bg } = sampleColors(pg, cover); cover.bg = bg;
    const it = { id: ++uid, page: i, type: 'text', text: hit.str.trim(), fontSize: fs, ...TEXT_DEFAULTS, ...look, color: ink, w: 0, h: 0, x: hit.x, y: 0, cover, fresh: true };
    // same width as the original: the difference sits in the spaces (justified lines, or a font stored without its space)
    const gaps = it.text.split(' ').length - 1;
    if (it.pdfFont && gaps && hit.str === it.text) {
      const c = document.createElement('canvas').getContext('2d'); c.font = textFont(it, 100); c.textRendering = 'geometricPrecision';
      const ws = (hit.w / hit.size - c.measureText(it.text).width / 100) / gaps;
      if (Math.abs(ws) < 0.6) it.wordGap = ws;             // in ems
    }
    it.y = hit.y - baseline(it);                           // the new text sits exactly on the old one
    state.items.push(it); state.sel = it.id; renderItems();
    return it;
  }
  // from the top of a text box to the baseline of its first line
  function baseline(it) {
    const c = document.createElement('canvas').getContext('2d'), fs = it.fontSize; c.font = textFont(it, fs * 10);
    const m = c.measureText('Hg'), asc = (m.fontBoundingBoxAscent ?? fs * 9) / 10, desc = (m.fontBoundingBoxDescent ?? fs * 2.2) / 10;
    return (fs * 1.25 - (asc + desc)) / 2 + asc;
  }
  // deleted text: only the cover stays, as a whiteout box
  const coverOnly = it => ({ id: it.id, page: it.page, type: 'draw', kind: 'whiteout', erased: true, color: it.cover.bg, pageColor: it.cover.bg, lw: 0, x: it.cover.x, y: it.cover.y, w: it.cover.w, h: it.cover.h });

  /* moving text: it lines up with the text around it (left edges, right edges, baselines, middle of the page); Alt moves freely */
  function clearGuides() { $$('.snapline').forEach(n => n.remove()); }
  function snapText(it, pg, free) {
    clearGuides(); if (free) return;
    const runs = (runCache.get(pg.page) || []).filter(t => !(it.cover && Math.abs(boxOf(t).x - it.cover.x) < 0.5 && Math.abs(boxOf(t).y - it.cover.y) < 0.5));
    const tol = 4 / state.scale, base = baseline(it), s = state.scale;
    const best = (cands) => cands.filter(c => Math.abs(c.d) < tol).sort((a, b) => Math.abs(a.d) - Math.abs(b.d))[0];
    const vx = best(runs.map(t => ({ d: t.x - it.x, at: t.x }))) || best([{ d: pg.w / 2 - (it.x + it.w / 2), at: pg.w / 2 }]) || best(runs.map(t => ({ d: t.x + t.w - (it.x + it.w), at: t.x + t.w })));
    const hy = best([...runs.map(t => ({ d: t.y - (it.y + base), at: t.y })), ...(it.cover ? [{ d: it.cover.y + (it.cover.h / 1.27) * 0.95 - (it.y + base), at: it.cover.y + (it.cover.h / 1.27) * 0.95 }] : [])]);
    const line = (cls, k, v) => { const l = document.createElement('div'); l.className = 'snapline ' + cls; l.style[k] = v * s + 'px'; pg.layer.append(l); };
    if (vx) { it.x += vx.d; line('v', 'left', vx.at); }
    if (hy) { it.y += hy.d; line('h', 'top', hy.at); }
  }

  // What a click would take gets an outline: the word under the mouse, or in Edit Text the whole line.
  // A click selects the word, a double-click the line; only in Edit Text does a click edit.
  const canPick = () => editMode || (!tool && !state.mode && !state.pending && !!state.doc && !onHome());
  let hoverSeq = 0, mouseAt = null;
  function clearHover() { hoverSeq++; $$('.runhover').forEach(n => n.remove()); }
  async function hover(target, x, y) {
    if (!canPick() || !target?.closest || target.closest('.item, a, .ffield, .pdfnote, input, select, textarea, button')) { clearHover(); return; }
    const seq = ++hoverSeq, at = await runAt({ target, clientX: x, clientY: y });
    if (seq !== hoverSeq || !canPick()) return;
    $$('.runhover').forEach(n => n.remove());
    if (!at) return;
    const b = boxOf(at.hit), s = state.scale, d = document.createElement('div'); d.className = 'runhover';
    const word = !editMode && wordAt(at, x);
    if (word) { b.x = (word.x0 - state.pages[at.i].el.getBoundingClientRect().left) / s - 1; b.w = (word.x1 - word.x0) / s + 2; }
    Object.assign(d.style, { left: b.x * s + 'px', top: b.y * s + 'px', width: b.w * s + 'px', height: b.h * s + 'px' });
    state.pages[at.i].layer.append(d);
  }
  viewer.addEventListener('pointermove', e => {
    mouseAt = [e.clientX, e.clientY];
    if (e.buttons) { if (!editMode) clearHover(); return; }
    hover(e.target, e.clientX, e.clientY);
  });
  viewer.addEventListener('pointerleave', () => { mouseAt = null; clearHover(); });
  viewer.addEventListener('scroll', () => { if (mouseAt) hover(document.elementFromPoint(...mouseAt), ...mouseAt); }, { passive: true });   // the page moved under the mouse

  // the text layer's pieces that make up a line, left to right
  function lineSpans(at) {
    const b = boxOf(at.hit), el = state.pages[at.i].el, r = el.getBoundingClientRect(), s = state.scale;
    const x0 = r.left + b.x * s, x1 = x0 + b.w * s, y0 = r.top + b.y * s, y1 = y0 + b.h * s;
    return [...el.querySelectorAll('.textLayer span')].filter(sp => sp.firstChild?.nodeType === 3 && sp.textContent.trim())
      .map(sp => ({ sp, r: sp.getBoundingClientRect() }))
      .filter(({ r: q }) => { const cx = (q.left + q.right) / 2, cy = (q.top + q.bottom) / 2; return cx > x0 && cx < x1 && cy > y0 && cy < y1; })
      .sort((p, q) => p.r.left - q.r.left);
  }
  // The word at a place on a line: everything up to the next space, without the punctuation around it.
  // Measured with the PDF's own letter widths; a word stored in several pieces is still one word.
  function wordAt(at, x) {
    const cs = [], gapMin = at.hit.size * state.scale * 0.12;
    for (const { sp, r } of lineSpans(at)) {
      if (cs.length && r.left - cs.at(-1).x1 > gapMin) cs.push({ ch: ' ', x0: cs.at(-1).x1, x1: r.left });
      const ws = spanWidths(sp, r); let left = r.left, off = 0;
      [...sp.textContent].forEach((ch, k) => { cs.push({ ch, node: sp.firstChild, off, len: ch.length, x0: left, x1: left += ws[k] }); off += ch.length; });
    }
    const words = [], letter = c => !!c && /\p{L}/u.test(c.ch);
    cs.forEach((c, k) => { if (c.ch === '/' && letter(cs[k - 1]) && letter(cs[k + 1])) c.ch = ' '; });      // Pickup/Stops is two words, 12/24/2026 is one
    for (let k = 0; k < cs.length; k++) {
      if (/\s/.test(cs[k].ch)) continue;
      let a = k; while (k + 1 < cs.length && !/\s/.test(cs[k + 1].ch)) k++;
      let b = k; const edge = /[^\p{L}\p{N}\p{M}$€£¥%#@+&*-]/u, whole = [a, b];
      while (a < b && edge.test(cs[a].ch)) a++;
      while (b > a && edge.test(cs[b].ch)) b--;
      if (edge.test(cs[a].ch)) [a, b] = whole;             // only signs, such as "/"
      words.push({ x0: cs[a].x0, x1: cs[b].x1, a: cs[a], b: cs[b] });
    }
    const far = w => Math.max(w.x0 - x, x - w.x1, 0);
    return words.reduce((m, w) => !m || far(w) < far(m) ? w : m, null);
  }
  // Selects the clicked word, or its whole line, ready to highlight or copy. False when there is no text there.
  async function selectText(e, whole) {
    const at = await runAt(e); if (!at) return false;
    const range = document.createRange(), sel = getSelection();
    if (whole) {
      const list = lineSpans(at); if (!list.length) return true;
      const last = list.at(-1).sp.firstChild;
      range.setStart(list[0].sp.firstChild, 0); range.setEnd(last, last.length);
    } else {
      const w = wordAt(at, e.clientX); if (!w) return true;
      range.setStart(w.a.node, w.a.off); range.setEnd(w.b.node, w.b.off + w.b.len);
    }
    sel.removeAllRanges(); sel.addRange(range);
    openSelBar();
    return true;
  }
  // Edits the line that was clicked. False when there is no text there.
  async function editAt(e) {
    clearHover();
    const at = await runAt(e); if (!at) return false;
    const before = snap(), it = await pickUp(at); if (!it) return true;
    editText($(`.item[data-id="${it.id}"]`), it, before, { x: e.clientX, y: e.clientY });
    return true;
  }
  viewer.addEventListener('click', e => {
    if (!editMode || e.target.closest('.item') || e.button) return;
    e.stopPropagation(); e.preventDefault();
    const was = typing; was?.finish();                                 // on to the next line; an empty spot only finishes
    editAt(e).then(hit => { if (!hit) { if (was) select(null); else toast('Click directly on a line of text.'); } });
  }, true);
  viewer.addEventListener('pointerdown', e => {
    if (!editMode || e.target.closest('.item')) return;
    e.preventDefault();                                    // no text selection in edit mode
    if (e.button || document.activeElement?.isContentEditable) return;
    // dragging the document's own text: it is picked up at the first real movement, then moves like any other text box
    const found = runAt(e), sx = e.clientX, sy = e.clientY;
    let last = e, busy = false;
    const stop = () => { removeEventListener('pointermove', move, true); removeEventListener('pointerup', stop, true); removeEventListener('pointercancel', stop, true); last = null; };
    const move = async ev => {
      last = ev;
      if (busy || Math.abs(ev.clientX - sx) + Math.abs(ev.clientY - sy) < 4) return;
      busy = true;
      const at = await found; if (!at || !last) return stop();
      clearHover();
      const it = await pickUp(at); if (!it) return stop();
      const now = last; stop();
      if (!now) { state.items = state.items.filter(x => x !== it); state.sel = null; renderItems(); return; }     // released meanwhile
      const el = $(`.item[data-id="${it.id}"]`), o = { bubbles: true, button: 0, buttons: 1, pointerId: e.pointerId, pointerType: e.pointerType, isPrimary: true };
      el.dispatchEvent(new PointerEvent('pointerdown', { ...o, clientX: sx, clientY: sy }));
      el.dispatchEvent(new PointerEvent('pointermove', { ...o, clientX: now.clientX, clientY: now.clientY }));
    };
    addEventListener('pointermove', move, true); addEventListener('pointerup', stop, true); addEventListener('pointercancel', stop, true);
  }, true);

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
  return { TYPES, render, place, bake, bakeCover, renderCover, placeCover, openNote, pointerDown, escape, active, decorate, setTool, setEdit, markupMenu, coverOnly, snapText, clearGuides, selectionMarks, redrawSelection: drawSelection, attachGlyphs, selectText, get tool() { return tool; }, get editMode() { return editMode; } };
})();
