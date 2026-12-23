'use strict';
/* EverythingPDF — Settings: appearance (light / dark / system), editing preferences, updates. */
const Settings = (() => {
  const THEMES = [['system', 'System'], ['light', 'Light'], ['dark', 'Dark']];
  // light/dark: the window itself follows (title bar, menus) through the main process; in a browser only the page does
  function applyTheme(t) {
    if (t === 'system') delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = t;
    desk?.theme?.set(t);
  }
  applyTheme(store.get('theme', 'system'));

  function open() { if (state.doc && !onHome()) goHome(); setView('settings'); }

  function section(title, hint) {
    const s = document.createElement('section'); s.className = 'setsec';
    const h = document.createElement('h3'); h.textContent = title; s.append(h);
    if (hint) { const p = document.createElement('p'); p.className = 'muted'; p.textContent = hint; s.append(p); }
    return s;
  }
  function row(label, hint, control) {
    const r = document.createElement('div'); r.className = 'setrow';
    const t = document.createElement('div'); t.className = 'settext';
    const b = document.createElement('b'); b.textContent = label; t.append(b);
    if (hint) { const s = document.createElement('span'); s.textContent = hint; t.append(s); }
    r.append(t, control);
    return r;
  }
  function toggle(key, def, onChange) {
    const l = document.createElement('label'); l.className = 'switch';
    const i = document.createElement('input'); i.type = 'checkbox'; i.checked = store.get(key, def) !== false;
    i.onchange = () => { store.set(key, i.checked); onChange?.(i.checked); };
    l.append(i, document.createElement('i'));
    return l;
  }

  function draw(body) {
    const wrap = document.createElement('div'); wrap.className = 'settings';

    const look = section('Appearance');
    const seg = document.createElement('div'); seg.className = 'seg themeseg'; seg.setAttribute('role', 'radiogroup');
    const cur = store.get('theme', 'system');
    for (const [k, l] of THEMES) {
      const b = document.createElement('button'); b.textContent = l; b.dataset.t = k; b.setAttribute('role', 'radio');
      b.classList.toggle('on', k === cur); b.setAttribute('aria-checked', k === cur);
      b.onclick = () => {
        store.set('theme', k); applyTheme(k);
        seg.querySelectorAll('button').forEach(x => { x.classList.toggle('on', x === b); x.setAttribute('aria-checked', x === b); });
      };
      seg.append(b);
    }
    look.append(row('Theme', 'System follows your computer’s light or dark mode.', seg));
    const tb = document.createElement('button'); tb.className = 'btn small'; tb.textContent = 'Customize…'; tb.onclick = () => Toolbar.customize();
    look.append(row('Taskbar', 'Choose the buttons above a document and their order. You can also right-click the taskbar.', tb));

    const edit = section('Editing');
    edit.append(row('Click on a page to add text', 'A single click on an empty spot starts a text box there. Click outside it to finish.', toggle('clickToText', true)));
    // Small / Medium / Large, or Custom: any width in points
    const ss = document.createElement('div'); ss.className = 'setinline';
    const sizeSeg = document.createElement('div'); sizeSeg.className = 'seg sizeseg';
    const custom = document.createElement('label'); custom.className = 'sizein';
    const num = document.createElement('input'); num.type = 'number'; num.className = 'input'; num.min = 30; num.max = 300; num.step = 2; num.value = sigW();
    const unit = document.createElement('span'); unit.textContent = 'pt'; custom.append(num, unit);
    const isPreset = v => SIG_SIZES.some(x => x[0] === v);
    let mode = isPreset(sigW()) ? sigW() : 'custom';
    let paint = () => { sizeSeg.querySelectorAll('button').forEach(x => x.classList.toggle('on', String(x.dataset.v) === String(mode))); custom.hidden = mode !== 'custom'; };
    for (const [v, l] of [...SIG_SIZES, ['custom', 'Custom']]) {
      const b = document.createElement('button'); b.textContent = l; b.dataset.v = v;
      b.onclick = () => { mode = v; if (v !== 'custom') { store.set('sigSize', v); num.value = v; } else { num.focus(); num.select(); } paint(); };
      sizeSeg.append(b);
    }
    num.oninput = () => { const v = Math.round(+num.value); if (v >= 30 && v <= 300) { store.set('sigSize', v); preview(); } };
    num.onblur = () => { num.value = clamp(Math.round(+num.value) || sigW(), 30, 300); store.set('sigSize', +num.value); preview(); };
    ss.append(sizeSeg, custom);
    edit.append(row('Signature size', 'Width when you place it: Small 72 pt, Medium 96, Large 120, or your own (30–300). Each one can still be resized by its corner.', ss));
    // a live example: the bottom of a Letter page with ordinary 10 pt text, and your signature at the chosen size
    const PAGE_W = 612, VIEW_H = 230;
    const ex = document.createElement('div'); ex.className = 'sigex';
    const pg = document.createElement('div'); pg.className = 'sigexpage';
    const cap = document.createElement('div'); cap.className = 'sigexcap';
    const lib = loadLib(), sig = lib[0];
    const mark = sig ? Object.assign(new Image(), { src: sig.src, alt: 'Your signature' }) : Object.assign(document.createElement('span'), { textContent: (Fill.values().name || store.get('name', '') || 'Your Name'), className: 'sigexname' });
    mark.classList.add('sigexsig');
    pg.innerHTML = `<div class="sigexpar"><i style="width:92%"></i><i style="width:96%"></i><i style="width:88%"></i><i style="width:94%"></i><i style="width:60%"></i></div>
      <div class="sigexline"><span>Carrier signature:</span><b></b><span>Date:</span><b class="short"></b></div>`;
    pg.append(mark); ex.append(pg, cap); edit.append(ex);
    function preview() {
      const k = pg.clientWidth / PAGE_W || 0.6, w = sigW();
      pg.style.height = VIEW_H * k + 'px'; pg.style.setProperty('--k', k);
      const sx = 168, base = VIEW_H - 46;                          // the signature line, in points
      if (sig) { mark.style.width = w * k + 'px'; mark.style.left = sx * k + 'px'; mark.style.top = (base - w / sig.ratio * 0.8) * k + 'px'; }
      else { mark.style.fontSize = w * 0.26 * k + 'px'; mark.style.left = sx * k + 'px'; mark.style.top = (base - w * 0.3) * k + 'px'; }
      cap.textContent = `Example on a Letter page, your signature ${w} pt wide (${(w / 72).toFixed(2)} in / ${(w / 72 * 2.54).toFixed(1)} cm)` + (sig ? '' : ', add a signature to see your own');
    }
    const paint0 = paint; paint = () => { paint0(); preview(); };
    requestAnimationFrame(paint); addEventListener('resize', preview);
    const df = document.createElement('select'); df.className = 'input setselect';
    for (const f of DATE_FORMATS) { const o = document.createElement('option'); o.value = f.id; o.textContent = f.f(new Date()); df.append(o); }
    df.value = dateFormat(); df.onchange = () => store.set('dateFormat', df.value);
    edit.append(row('Date format', 'Used by Date and by Auto-fill.', df));

    const fill = section('Auto-fill');
    const pr = document.createElement('button'); pr.className = 'btn small'; pr.textContent = 'Edit My Details…'; pr.onclick = () => Fill.openProfile();
    fill.append(row('My details and company role', 'Your name, company, MC/DOT numbers, and which section (e.g. Carrier) auto-fill should fill.', pr));

    const lay = section('Saved layouts', 'Where your signature, name and date go on forms you sign often.');
    Layouts.settings(lay, row);

    wrap.append(look, edit, fill, lay);
    if (desk?.updates) {
      const up = section('Updates');
      const v = document.createElement('span'); v.className = 'muted';
      desk.updates.version().then(x => { v.textContent = 'Version ' + x; });
      const b = document.createElement('button'); b.className = 'btn small'; b.textContent = 'Check for Updates';
      b.onclick = async () => { b.disabled = true; b.textContent = 'Checking…'; try { await desk.updates.check(); } finally { b.disabled = false; b.textContent = 'Check for Updates'; } };
      const box = document.createElement('div'); box.className = 'setinline'; box.append(v, b);
      up.append(row('EverythingPDF', 'The app also checks by itself when it starts and every few hours.', box));
      wrap.append(up);
    }
    body.append(wrap);
  }
  return { open, draw, applyTheme };
})();
