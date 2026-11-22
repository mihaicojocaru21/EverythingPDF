// Renders build/icon.png (1024x1024) with Electron. Run: npx electron scripts/icon.js
const { app, BrowserWindow } = require('electron');
const fs = require('fs'), path = require('path');
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">
<defs>
 <linearGradient id="bg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#3d74f0"/><stop offset="1" stop-color="#1f47b8"/></linearGradient>
 <filter id="sh" x="-20%" y="-20%" width="140%" height="140%"><feDropShadow dx="0" dy="14" stdDeviation="18" flood-color="#0a1f5c" flood-opacity=".35"/></filter>
 <filter id="osh" x="-10%" y="-10%" width="120%" height="125%"><feDropShadow dx="0" dy="10" stdDeviation="14" flood-color="#000" flood-opacity=".28"/></filter>
</defs>
<rect x="100" y="100" width="824" height="824" rx="185" fill="url(#bg)" filter="url(#osh)"/>
<g filter="url(#sh)">
 <path d="M318 214 H616 L726 324 V794 Q726 810 710 810 H318 Q302 810 302 794 V230 Q302 214 318 214 Z" fill="#fff"/>
 <path d="M616 214 V306 Q616 324 634 324 H726 Z" fill="#c9d6f5"/>
</g>
<g stroke="#d9e0ec" stroke-width="16" stroke-linecap="round">
 <line x1="370" y1="330" x2="560" y2="330"/><line x1="370" y1="400" x2="656" y2="400"/><line x1="370" y1="470" x2="656" y2="470"/><line x1="370" y1="540" x2="600" y2="540"/>
</g>
<path d="M362 700 C 392 600, 430 600, 420 668 C 412 720, 452 716, 478 664 C 500 622, 518 640, 520 676 C 522 712, 552 708, 580 668 C 600 640, 622 646, 640 672 C 652 690, 668 690, 684 676"
 fill="none" stroke="#1f47b8" stroke-width="22" stroke-linecap="round" stroke-linejoin="round"/>
<line x1="360" y1="742" x2="670" y2="742" stroke="#9fb4e6" stroke-width="8" stroke-linecap="round"/>
</svg>`;
app.whenReady().then(async () => {
  const w = new BrowserWindow({ width: 1024, height: 1024, show: false, transparent: true, frame: false, useContentSize: true,
    webPreferences: { offscreen: true, zoomFactor: 1 } });
  await w.loadURL('data:text/html,' + encodeURIComponent(`<html><body style="margin:0;background:transparent">${svg}</body></html>`));
  await new Promise(r => setTimeout(r, 400));
  const img = await w.webContents.capturePage({ x: 0, y: 0, width: 1024, height: 1024 });
  const out = path.join(__dirname, '..', 'build', 'icon.png');
  fs.writeFileSync(out, img.resize({ width: 1024, height: 1024 }).toPNG());
  console.log('icon', img.getSize());
  app.quit();
});
