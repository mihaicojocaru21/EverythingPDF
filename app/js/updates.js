'use strict';
/* EverythingPDF — update notice (desktop app only). The main process checks GitHub releases; this shows the result:
   a card with Install (Windows Setup install) or Download (macOS, portable), download progress, and Restart. */
const Updates = (() => {
  const U = desk?.updates;
  if (!U) return { check() {} };

  // version + "Check for updates" under Open File in the sidebar
  const line = document.createElement('div'); line.className = 'verline';
  const ver = document.createElement('span');
  const btn = document.createElement('button'); btn.className = 'link small'; btn.textContent = 'Check for updates';
  line.append(ver, btn);
  $('#side .open').after(line);
  U.version().then(v => { ver.textContent = 'Version ' + v; });
  let checking = false;
  btn.onclick = async () => { if (checking) return; checking = true; btn.textContent = 'Checking…'; try { await U.check(); } finally { checking = false; btn.textContent = 'Check for updates'; } };

  let card = null, last = null, dismissed = null;
  function close() { card?.remove(); card = null; }
  function show(s) {
    if (s.state === 'downloading' && card?.dataset.state === 'downloading') {      // just move the bar
      if (card.querySelector('b').textContent === 'Cancelling…') return;
      const mb = n => (n / 1048576).toFixed(n < 10485760 ? 1 : 0);
      card.querySelector('.updbar i').style.width = (s.percent || 0) + '%';
      card.querySelector('.updbody p').textContent = `${s.percent || 0}%` + (s.total ? ` · ${mb(s.got || 0)} of ${mb(s.total)} MB` : '');
      return;
    }
    close();
    card = document.createElement('div'); card.className = 'updcard'; card.setAttribute('role', 'status'); card.dataset.state = s.state;
    const ic = document.createElement('div'); ic.className = 'updicon'; ic.innerHTML = icon(s.state === 'ready' ? 'check' : 'save');
    const body = document.createElement('div'); body.className = 'updbody';
    const h = document.createElement('b'), p = document.createElement('p');
    body.append(h, p);
    const row = document.createElement('div'); row.className = 'updbtns';
    const b = (label, fn, primary) => { const x = document.createElement('button'); x.className = 'btn small' + (primary ? ' primary' : ' ghost'); x.textContent = label; x.onclick = fn; row.append(x); return x; };
    const x = document.createElement('button'); x.className = 'iconbtn updx'; x.title = 'Close'; x.innerHTML = icon('x');
    x.onclick = () => { if (s.state === 'available') dismissed = s.version; close(); };
    if (s.state === 'downloading') x.hidden = true;        // a running download is stopped with Cancel, never hidden
    if (s.state === 'available') {
      h.textContent = `EverythingPDF ${s.version} is available`;
      // release notes: the first few bullet points, without Markdown headings or symbols
      const points = (s.notes || '').split('\n').map(l => l.trim()).filter(l => l && !l.startsWith('#')).map(l => l.replace(/^[-*•]\s*/, '').replace(/[*_`>]/g, ''));
      p.textContent = points.length ? points.slice(0, 3).join(' · ').slice(0, 220) : `You have ${ver.textContent.toLowerCase()}.`;
      if (s.canInstall) b('Install Update', async () => { try { await U.install(); } catch { toast('The update couldn’t be installed. Please try again later.', true); } }, true);
      else b('Download', () => U.open(), true);
      b('Later', () => { dismissed = s.version; close(); });
    } else if (s.state === 'downloading') {
      h.textContent = 'Downloading the update…';
      const bar = document.createElement('div'); bar.className = 'updbar'; const fill = document.createElement('i'); fill.style.width = (s.percent || 0) + '%'; bar.append(fill);
      const mb = n => (n / 1048576).toFixed(n < 10485760 ? 1 : 0);
      p.textContent = `${s.percent || 0}%` + (s.total ? ` · ${mb(s.got || 0)} of ${mb(s.total)} MB` : '');
      body.append(bar);
      b('Cancel', () => { row.querySelector('button').disabled = true; h.textContent = 'Cancelling…'; U.cancel(); });
    } else if (s.state === 'ready') {
      h.textContent = 'Update ready';
      p.textContent = 'Restart EverythingPDF to finish. If you choose Later, it installs the next time you quit.';
      b('Restart Now', async () => {
        const dirty = tabs.filter(tabDirty);
        if (dirty.length && !(await confirmDiscard(dirty))) return;
        desk.setDirty(false);
        U.restart();
      }, true);
      b('Later', close);
    }
    card.append(ic, body, x);
    if (row.childNodes.length) body.append(row);
    document.body.append(card);
  }
  U.onStatus(s => {
    last = s;
    if (s.state === 'none') { close(); toast(`You’re up to date — EverythingPDF ${s.version} is the latest version.`); return; }
    if (s.state === 'cancelled') { close(); toast('Update cancelled. You can install it any time from “Check for updates”.'); return; }
    if (s.state === 'error') { const was = card?.dataset.state === 'downloading'; if (was) close(); toast((was ? 'The update couldn’t be installed. ' : 'Couldn’t check for updates. ') + String(s.message || '').slice(0, 160), true); return; }
    if (s.state === 'available' && dismissed === s.version && !s.manual) return;
    show(s);
  });
  return { check: () => btn.click(), last: () => last };
})();
