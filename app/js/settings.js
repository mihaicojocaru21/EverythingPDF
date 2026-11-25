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

    const edit = section('Editing');
    edit.append(row('Click on a page to add text', 'A single click on an open document starts a text box there. Press Enter to apply it.', toggle('clickToText', true)));
    const df = document.createElement('select'); df.className = 'input setselect';
    for (const f of DATE_FORMATS) { const o = document.createElement('option'); o.value = f.id; o.textContent = f.f(new Date()); df.append(o); }
    df.value = dateFormat(); df.onchange = () => store.set('dateFormat', df.value);
    edit.append(row('Date format', 'Used by Date and by Auto-fill.', df));

    const fill = section('Auto-fill');
    const pr = document.createElement('button'); pr.className = 'btn small'; pr.textContent = 'Edit My Details…'; pr.onclick = () => Fill.openProfile();
    fill.append(row('My details and company role', 'Your name, company, MC/DOT numbers, and which section (e.g. Carrier) auto-fill should fill.', pr));

    wrap.append(look, edit, fill);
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
