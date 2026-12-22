'use strict';
// The fonts stored inside the PDF, for Edit Text: changed words keep the document's own letters instead of a lookalike.
// pdf.js hands over each font as a file the browser can load; it is registered here under a name of our own ("pdf-…"),
// so it keeps working after pdf.js drops the document (undo, rotate, other windows).
// PDFs usually store only the letters they use: any other letter is drawn with `like`, the closest installed font.
const PdfFonts = (() => {
  const fonts = new Map();   // key → { key, data, label, like, bold, italic }
  const ctx = document.createElement('canvas').getContext('2d');

  function keyOf(name, data) {
    let h = 2166136261;
    for (let i = 0; i < data.length; i++) h = Math.imul(h ^ data[i], 16777619);
    for (const c of name) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
    return `pdf-${(h >>> 0).toString(36)}-${data.length.toString(36)}`;
  }
  async function add(o) {
    if (fonts.has(o.key)) return true;
    try {
      const face = new FontFace(o.key, o.data.slice().buffer, { weight: o.bold ? '700' : '400', style: o.italic ? 'italic' : 'normal' });
      await face.load();
      document.fonts.add(face); fonts.set(o.key, o);
      return true;
    } catch { return false; }                       // damaged or unusual font: the caller uses the lookalike
  }
  // f: a pdf.js font; look: { font, bold, italic }, the closest installed one. Returns the key, or null when it can't be used.
  async function use(f, look) {
    if (!f?.data?.length || f.missingFile || f.isType3Font || f.vertical) return null;
    const label = (f.name || '').replace(/^[A-Z]{6}\+/, ''), key = keyOf(label, f.data);
    return await add({ key, data: f.data, label, like: look.font, bold: look.bold, italic: look.italic }) ? key : null;
  }
  const has = key => fonts.has(key), get = key => fonts.get(key);
  // characters the font doesn't have: their width then depends on the font that comes after it
  function missing(key, text) {
    const f = fonts.get(key); if (!f) return [];
    return [...new Set(text)].filter(ch => {
      if (/\s/.test(ch)) return false;
      const w = ['Times New Roman', 'Courier New', 'Arial'].map(b => { ctx.font = `${f.italic ? 'italic ' : ''}${f.bold ? 700 : 400} 100px "${key}", "${b}"`; return ctx.measureText(ch).width; });
      return Math.abs(w[0] - w[1]) > 0.01 || Math.abs(w[1] - w[2]) > 0.01;
    });
  }
  // items that go to another window take their fonts along
  const pack = items => [...new Set(items.flatMap(i => [i.font, i.pdfFont]))].filter(has).map(get);
  const unpack = list => Promise.all((list || []).map(add));
  return { use, has, get, missing, pack, unpack };
})();
