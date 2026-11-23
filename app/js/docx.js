'use strict';
/* EverythingPDF — PDF → Word (.docx).
   Rebuilds paragraphs, headings, bold/italic, alignment and fonts from the PDF text layer.
   Pages without a text layer (scans) are inserted as images. */
const PdfToWord = (() => {
  const esc = s => s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g, '')
    .replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const BULLET = /^\s*([•▪◦●■□–\-*]|\d{1,3}[.)]|[a-zA-Z][.)])\s+/;
  const FONT_MAP = [[/times/i, 'Times New Roman'], [/arial|helvetica|liberation ?sans/i, 'Arial'], [/calibri|carlito/i, 'Calibri'], [/cambria/i, 'Cambria'],
    [/georgia/i, 'Georgia'], [/verdana/i, 'Verdana'], [/tahoma/i, 'Tahoma'], [/courier|mono/i, 'Courier New'], [/garamond/i, 'Garamond'],
    [/segoe/i, 'Segoe UI'], [/roboto/i, 'Roboto'], [/open ?sans/i, 'Open Sans'], [/book ?antiqua|palatino/i, 'Book Antiqua'], [/trebuchet/i, 'Trebuchet MS']];
  const mapFont = name => { const n = name.replace(/^[A-Z]{6}\+/, ''); for (const [re, f] of FONT_MAP) if (re.test(n)) return f; return null; };
  const median = a => { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y); return s[s.length >> 1]; };

  async function readPage(page) {
    const vp = page.getViewport({ scale: 1 });
    const [tc, ops] = await Promise.all([page.getTextContent(), page.getOperatorList().catch(() => null)]);
    const names = {};
    for (const id of new Set(tc.items.map(t => t.fontName))) { try { names[id] = page.commonObjs.get(id)?.name || ''; } catch { names[id] = ''; } }
    const O = pdfjsLib.OPS, imgOps = new Set([O.paintImageXObject, O.paintJpegXObject, O.paintInlineImageXObject, O.paintImageXObjectRepeat]);
    const hasImages = !!ops && ops.fnArray.some(f => imgOps.has(f));
    const items = [];
    for (const t of tc.items) {
      if (!t.str || !t.str.trim() && !t.str.length) continue;
      const tx = pdfjsLib.Util.transform(vp.transform, t.transform);
      const size = Math.hypot(tx[2], tx[3]); if (!size) continue;
      const font = names[t.fontName] || '';
      items.push({ str: t.str, x: tx[4], y: tx[5], w: t.width, size, font,
        bold: /bold|black|heavy|semibold|demi/i.test(font), italic: /italic|oblique/i.test(font) });
    }
    return { vp, items, hasImages, chars: items.reduce((a, t) => a + t.str.trim().length, 0) };
  }

  function buildLines(items) {
    const sorted = [...items].sort((a, b) => a.y - b.y || a.x - b.x), lines = [];
    for (const it of sorted) {
      const ln = lines[lines.length - 1];
      if (ln && Math.abs(it.y - ln.y) <= Math.max(2, Math.min(ln.size, it.size) * 0.45)) ln.items.push(it);
      else lines.push({ y: it.y, size: it.size, items: [it] });
    }
    for (const ln of lines) {
      ln.items.sort((a, b) => a.x - b.x);
      ln.runs = []; let prevEnd = null, text = '';
      for (const it of ln.items) {
        let s = it.str;
        if (prevEnd !== null && it.x - prevEnd > it.size * 0.22 && !/\s$/.test(text) && !/^\s/.test(s)) s = ' ' + s;
        const last = ln.runs[ln.runs.length - 1];
        const key = `${it.bold}|${it.italic}|${Math.round(it.size * 2)}|${mapFont(it.font) || ''}`;
        if (last && last.key === key) last.text += s; else ln.runs.push({ key, text: s, bold: it.bold, italic: it.italic, size: it.size, font: mapFont(it.font) });
        text += s; prevEnd = Math.max(prevEnd ?? -1e9, it.x + it.w);
      }
      ln.text = text; ln.x0 = ln.items[0].x; ln.x1 = prevEnd;
      const sizes = {}; for (const it of ln.items) sizes[Math.round(it.size * 2)] = (sizes[Math.round(it.size * 2)] || 0) + it.str.length;
      ln.size = +Object.entries(sizes).sort((a, b) => b[1] - a[1])[0][0] / 2;
      ln.bold = ln.runs.every(r => r.bold || !r.text.trim());
    }
    return lines.filter(l => l.text.trim());
  }

  function buildParagraphs(lines, page, body) {
    const W = page.vp.width, left = Math.min(...lines.map(l => l.x0)), right = Math.max(...lines.map(l => l.x1));
    const textW = right - left, paras = [];
    let cur = null;
    lines.forEach((ln, i) => {
      const prev = lines[i - 1];
      const gap = prev ? ln.y - prev.y : 0;
      const centered = Math.abs((ln.x0 + ln.x1) / 2 - W / 2) < W * 0.035 && (ln.x1 - ln.x0) < textW * 0.8 && ln.x0 > left + 12;
      const newPara = !cur || gap > prev.size * 1.75 || Math.abs(ln.size - prev.size) > 1.2 || BULLET.test(ln.text) ||
        (prev.x1 < right - prev.size * 4 && /[.!?:;]\s*$/.test(prev.text)) || centered !== cur.centered || ln.bold !== prev.bold && ln.text.length < 90 ||
        (ln.x0 > prev.x0 + ln.size * 1.5 && /[.!?:]\s*$/.test(prev.text));
      if (newPara) {
        cur = { lines: [ln], runs: ln.runs.map(r => ({ ...r })), size: ln.size, centered, x0: ln.x0, spaceBefore: prev ? gap - prev.size * 1.2 : 0 };
        paras.push(cur);
      } else {
        const lastRun = cur.runs[cur.runs.length - 1], first = ln.runs[0];
        if (/[A-Za-zĂÂÎȘȚăâîșț]-$/.test(lastRun.text) && /^[a-zăâîșț]/.test(first.text)) lastRun.text = lastRun.text.slice(0, -1);
        else if (!/\s$/.test(lastRun.text)) lastRun.text += ' ';
        for (const r of ln.runs) { const l = cur.runs[cur.runs.length - 1]; if (l.key === r.key) l.text += r.text; else cur.runs.push({ ...r }); }
        cur.lines.push(ln);
      }
    });
    for (const p of paras) {
      const text = p.runs.map(r => r.text).join('').trim();
      p.style = p.size >= body * 1.6 ? 'Heading1' : p.size >= body * 1.25 ? 'Heading2'
        : (p.lines.length === 1 && p.lines[0].bold && text.length < 90 && !BULLET.test(text) && p.size >= body * 0.95) ? 'Heading3' : null;
      p.align = p.centered ? 'center'
        : (p.lines.length === 1 && p.x0 > W / 2 && Math.abs(p.lines[0].x1 - right) < 8) ? 'right'
        : (p.lines.length > 2 && p.lines.slice(0, -1).every(l => Math.abs(l.x1 - right) < 6)) ? 'both' : null;
      p.indent = Math.max(0, p.x0 - left);
    }
    return { paras, left, right };
  }

  const runXml = (r, defFont) => {
    const rp = [];
    if (r.font && r.font !== defFont) rp.push(`<w:rFonts w:ascii="${r.font}" w:hAnsi="${r.font}" w:cs="${r.font}"/>`);
    if (r.bold) rp.push('<w:b/>'); if (r.italic) rp.push('<w:i/>');
    rp.push(`<w:sz w:val="${Math.max(8, Math.round(r.size * 2))}"/>`);
    return `<w:r><w:rPr>${rp.join('')}</w:rPr><w:t xml:space="preserve">${esc(r.text)}</w:t></w:r>`;
  };
  const paraXml = (p, defFont) => {
    const pp = [];
    if (p.style) pp.push(`<w:pStyle w:val="${p.style}"/>`);
    pp.push(`<w:spacing w:before="${Math.round(Math.min(24, Math.max(0, p.spaceBefore)) * 10)}" w:after="80"/>`);
    if (p.indent > 6 && !p.align) pp.push(`<w:ind w:left="${Math.round(Math.min(p.indent, 200) * 20)}"/>`);
    if (p.align) pp.push(`<w:jc w:val="${p.align}"/>`);
    const runs = p.runs.map((r, i) => ({ ...r, text: i === 0 ? r.text.replace(/^\s+/, '') : i === p.runs.length - 1 ? r.text.replace(/\s+$/, '') : r.text })).filter(r => r.text);
    return `<w:p><w:pPr>${pp.join('')}</w:pPr>${runs.map(r => runXml(r, defFont)).join('')}</w:p>`;
  };
  const imageXml = (rid, id, cx, cy) => `<w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${id}" name="Pagina ${id}"/><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="${id}" name="pagina${id}.jpeg"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${rid}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`;
  const PAGE_BREAK = '<w:p><w:r><w:br w:type="page"/></w:r></w:p>';

  async function renderJpeg(page, scale) {
    const vp = page.getViewport({ scale });
    const c = document.createElement('canvas'); c.width = Math.ceil(vp.width); c.height = Math.ceil(vp.height);
    const g = c.getContext('2d', { alpha: false }); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
    await page.render({ canvasContext: g, viewport: vp }).promise;
    const b = new Uint8Array(await (await new Promise(r => c.toBlob(r, 'image/jpeg', 0.85))).arrayBuffer());
    c.width = 0; return b;
  }

  /** mode: 'text' (editable) or 'image' (every page as a picture, looks identical) */
  async function convert(bytes, { mode = 'text', onProgress } = {}) {
    const doc = await pdfjsLib.getDocument({ data: bytes.slice(), isEvalSupported: false }).promise.then(PdfText.fix);
    const n = doc.numPages, pages = [];
    for (let i = 1; i <= n; i++) { const page = await doc.getPage(i); pages.push({ page, ...(await readPage(page)) }); onProgress?.(i / n * 0.4); }
    const all = pages.flatMap(p => p.items);
    const hist = {}; for (const t of all) hist[Math.round(t.size * 2) / 2] = (hist[Math.round(t.size * 2) / 2] || 0) + t.str.length;
    const body = +(Object.entries(hist).sort((a, b) => b[1] - a[1])[0]?.[0] || 11);
    const fh = {}; for (const t of all) { const f = mapFont(t.font); if (f) fh[f] = (fh[f] || 0) + t.str.length; }
    const defFont = Object.entries(fh).sort((a, b) => b[1] - a[1])[0]?.[0] || 'Calibri';

    const first = pages[0].vp, pgW = Math.round(first.width * 20), pgH = Math.round(first.height * 20);
    const lefts = [], rights = [];
    let xml = '', media = {}, rels = '', imgN = 0, scanned = 0;
    const contentW = first.width - 2 * 54;   // twips later
    for (let i = 0; i < pages.length; i++) {
      const p = pages[i];
      const asImage = mode === 'image' || (p.chars < 25 && p.hasImages);
      if (asImage) {
        scanned += p.chars < 25 ? 1 : 0;
        const jpg = await renderJpeg(p.page, mode === 'image' ? 2 : 2.1);
        imgN++; const rid = 'rIdImg' + imgN, file = `media/pagina${imgN}.jpeg`;
        media['word/' + file] = jpg;
        rels += `<Relationship Id="${rid}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="${file}"/>`;
        const maxW = (first.width - 2 * 36) * 12700, maxH = (first.height - 2 * 36) * 12700 * 0.97;
        let cx = p.vp.width * 12700, cy = p.vp.height * 12700; const s = Math.min(maxW / cx, maxH / cy); cx = Math.round(cx * s); cy = Math.round(cy * s);
        xml += imageXml(rid, imgN, cx, cy);
      } else if (p.items.length) {
        const lines = buildLines(p.items);
        if (lines.length) {
          const { paras, left, right } = buildParagraphs(lines, p, body);
          lefts.push(left); rights.push(p.vp.width - right);
          xml += paras.map(pp => paraXml(pp, defFont)).join('');
        }
      }
      if (i < pages.length - 1) xml += PAGE_BREAK;
      onProgress?.(0.4 + (i + 1) / n * 0.55);
    }
    const anyImage = imgN > 0;
    const ml = Math.round(Math.min(108, Math.max(anyImage ? 36 : 40, median(lefts) || 72)) * 20);
    const mr = Math.round(Math.min(108, Math.max(anyImage ? 36 : 40, median(rights) || 72)) * 20);
    const sect = `<w:sectPr><w:pgSz w:w="${pgW}" w:h="${pgH}"${first.width > first.height ? ' w:orient="landscape"' : ''}/><w:pgMar w:top="${anyImage ? 720 : 1080}" w:right="${mr}" w:bottom="${anyImage ? 720 : 1080}" w:left="${ml}" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr>`;
    const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"';
    const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document ${NS}><w:body>${xml}${sect}</w:body></w:document>`;
    const bs = Math.round(body * 2);
    const heading = (id, name, mult, lvl) => `<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${name}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="240" w:after="120"/><w:outlineLvl w:val="${lvl}"/></w:pPr><w:rPr><w:b/><w:sz w:val="${Math.round(bs * mult)}"/></w:rPr></w:style>`;
    const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="${defFont}" w:hAnsi="${defFont}" w:cs="${defFont}" w:eastAsia="${defFont}"/><w:sz w:val="${bs}"/><w:szCs w:val="${bs}"/><w:lang w:val="ro-RO"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="80" w:line="264" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>${heading('Heading1', 'heading 1', 1.8, 0)}${heading('Heading2', 'heading 2', 1.4, 1)}${heading('Heading3', 'heading 3', 1.1, 2)}</w:styles>`;
    const u = s => fflate.strToU8(s);
    const files = {
      '[Content_Types].xml': u('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="jpeg" ContentType="image/jpeg"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>'),
      '_rels/.rels': u('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>'),
      'docProps/core.xml': u(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:creator>EverythingPDF</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">${new Date().toISOString().replace(/\.\d+Z$/, 'Z')}</dcterms:created></cp:coreProperties>`),
      'word/document.xml': u(documentXml),
      'word/styles.xml': u(stylesXml),
      'word/_rels/document.xml.rels': u(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>${rels}</Relationships>`),
      ...media,
    };
    doc.destroy();
    onProgress?.(1);
    return { bytes: fflate.zipSync(files, { level: 6 }), pages: n, scanned };
  }

  /** quick check: does the PDF have real text (vs. a scan)? */
  async function textStats(pdfDoc, maxPages = 8) {
    let chars = 0; const n = Math.min(pdfDoc.numPages, maxPages);
    for (let i = 1; i <= n; i++) { const tc = await (await pdfDoc.getPage(i)).getTextContent(); chars += tc.items.reduce((a, t) => a + (t.str || '').trim().length, 0); }
    return { avgChars: chars / n };
  }
  return { convert, textStats };
})();
