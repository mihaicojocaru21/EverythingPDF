'use strict';
// Repairs text that some PDF generators store with the two bytes of every character swapped
// (a ToUnicode table written in UTF-16LE): "8416 KELSO" comes out of pdf.js as "㠀㐀㄀㘀 䬀䔀䰀匀伀".
// The decision is made per font across the whole page, so genuine CJK text is never touched.
// Every pdf.js document goes through PdfText.fix(doc) once; it patches the shared prototypes.
const PdfText = (() => {
  const swapped = c => c > 0xff && (c & 0xff) === 0 && ((c >> 8) >= 0x20 && (c >> 8) <= 0x7e || (c >> 8) >= 0xa0);
  const CTRL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g;

  function repair(tc) {
    const stats = new Map();   // fontName → [swapped chars, other non-space chars]
    for (const it of tc.items) {
      if (typeof it.str !== 'string') continue;
      const s = stats.get(it.fontName) || [0, 0];
      for (const ch of it.str) { const c = ch.codePointAt(0); if (c <= 0x20) continue; swapped(c) ? s[0]++ : s[1]++; }
      stats.set(it.fontName, s);
    }
    for (const it of tc.items) {
      if (typeof it.str !== 'string') continue;
      const [sw, other] = stats.get(it.fontName);
      let s = it.str;
      if (sw >= 2 && sw >= (sw + other) * 0.8)
        s = s.replace(/[Ā-￿]/g, ch => { const c = ch.charCodeAt(0); return swapped(c) ? String.fromCharCode(c >> 8) : ch; });
      it.str = s.replace(CTRL, '');
    }
    return tc;
  }

  let done = false;
  function fix(doc) {
    if (done || !doc) return doc;
    done = true;
    const dp = Object.getPrototypeOf(doc), getPage = dp.getPage;
    let pagePatched = false;
    dp.getPage = async function (...a) {
      const page = await getPage.apply(this, a);
      if (!pagePatched) {
        pagePatched = true;
        const pp = Object.getPrototypeOf(page), gtc = pp.getTextContent;
        pp.getTextContent = async function (...b) { return repair(await gtc.apply(this, b)); };
      }
      return page;
    };
    return doc;
  }
  return { fix, repair };
})();
