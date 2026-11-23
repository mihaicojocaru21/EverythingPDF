'use strict';
/* EverythingPDF — PDF operations. Pure functions: PDF bytes in, PDF bytes out.
   Uses pdf-lib (PDFLib) for editing and pdf.js (pdfjsLib) where pages must be rendered. */
const PDFOps = (() => {
  const L = PDFLib;
  const { PDFDocument, degrees, StandardFonts, rgb } = L;
  const N = n => L.PDFName.of(n);

  const load = bytes => PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
  const save = (pdf, objectStreams = true) => pdf.save({ useObjectStreams: objectStreams });
  async function loadChecked(bytes, label) {
    const pdf = await load(bytes);
    if (pdf.isEncrypted) throw new Error(`${label || 'The document'} is password-protected. Open it without a password first.`);
    return pdf;
  }

  /* ---------- geometry: visual page space (top-left origin, as displayed) → PDF user space ---------- */
  function pageGeom(page) {
    const cb = page.getCropBox();
    const rot = ((page.getRotation().angle % 360) + 360) % 360;
    const W = rot % 180 ? cb.height : cb.width, H = rot % 180 ? cb.width : cb.height;
    const toPdf = (vx, vy) => {
      switch (rot) {
        case 90: return [cb.x + vy, cb.y + vx];
        case 180: return [cb.x + cb.width - vx, cb.y + vy];
        case 270: return [cb.x + cb.width - vy, cb.y + cb.height - vx];
        default: return [cb.x + vx, cb.y + cb.height - vy];
      }
    };
    return { W, H, rot, toPdf };
  }

  /* ---------- page ranges like "1-3, 5, 8-" ---------- */
  function parseRanges(text, n) {
    const out = [];
    for (const part of String(text).split(/[,;]+/)) {
      const s = part.trim(); if (!s) continue;
      let a, b; const m = s.match(/^(\d*)\s*[-–]\s*(\d*)$/);
      if (m) { a = m[1] ? +m[1] : 1; b = m[2] ? +m[2] : n; }
      else if (/^\d+$/.test(s)) a = b = +s;
      else throw new Error(`“${s}” isn’t a valid range. Example: 1-3, 5, 8-10`);
      if (a < 1 || b < 1 || a > n || b > n) throw new Error(`Page ${Math.max(a, b)} doesn’t exist — the document has ${n} ${n === 1 ? 'page' : 'pages'}.`);
      if (a > b) [a, b] = [b, a];
      out.push([a - 1, b - 1]);
    }
    if (!out.length) throw new Error('Enter at least one range, for example 1-3, 5');
    return out;
  }
  const rangeToList = ([a, b]) => Array.from({ length: b - a + 1 }, (_, i) => a + i);

  /* ---------- pages: rotate, delete, reorder, extract, insert ---------- */
  async function rotatePages(bytes, indices, delta) {
    const pdf = await load(bytes), pages = pdf.getPages();
    for (const i of indices) { const p = pages[i]; p.setRotation(degrees((((p.getRotation().angle + delta) % 360) + 360) % 360)); }
    return save(pdf);
  }
  async function deletePages(bytes, indices) {
    const pdf = await load(bytes);
    if (new Set(indices).size >= pdf.getPageCount()) throw new Error('You can’t delete all the pages.');
    [...new Set(indices)].sort((a, b) => b - a).forEach(i => pdf.removePage(i));
    return save(pdf);
  }
  async function reorderPages(bytes, order) {
    const pdf = await load(bytes), pages = pdf.getPages();
    for (let i = pages.length - 1; i >= 0; i--) pdf.removePage(i);
    order.forEach((o, i) => pdf.insertPage(i, pages[o]));
    return save(pdf);
  }
  async function extractPages(bytes, indices) {
    const src = await loadChecked(bytes), out = await PDFDocument.create();
    (await out.copyPages(src, indices)).forEach(p => out.addPage(p));
    return save(out);
  }
  async function insertPdf(bytes, other, at) {
    const pdf = await load(bytes), src = await loadChecked(other, 'The added file');
    (await pdf.copyPages(src, src.getPageIndices())).forEach((p, i) => pdf.insertPage(at + i, p));
    return save(pdf);
  }
  async function merge(files, onProgress) {          // files: [{name, bytes}]
    const out = await PDFDocument.create();
    for (let i = 0; i < files.length; i++) {
      const src = await loadChecked(files[i].bytes, files[i].name);
      (await out.copyPages(src, src.getPageIndices())).forEach(p => out.addPage(p));
      onProgress?.((i + 1) / files.length);
    }
    return save(out);
  }
  async function split(bytes, groups, onProgress) {   // groups: [[pageIndex...]...] → [bytes...]
    const src = await loadChecked(bytes), res = [];
    for (let g = 0; g < groups.length; g++) {
      const out = await PDFDocument.create();
      (await out.copyPages(src, groups[g])).forEach(p => out.addPage(p));
      res.push(await save(out));
      onProgress?.((g + 1) / groups.length);
    }
    return res;
  }

  /* ---------- crop ---------- */
  async function cropPages(bytes, boxes) {          // [{index, x0, y0, x1, y1}] in PDF user space
    const pdf = await load(bytes), pages = pdf.getPages();
    for (const b of boxes) {
      const p = pages[b.index], w = b.x1 - b.x0, h = b.y1 - b.y0;
      if (w < 10 || h < 10) continue;
      p.setMediaBox(b.x0, b.y0, w, h); p.setCropBox(b.x0, b.y0, w, h);
      p.setTrimBox(b.x0, b.y0, w, h); p.setBleedBox(b.x0, b.y0, w, h); p.setArtBox(b.x0, b.y0, w, h);
    }
    return save(pdf);
  }

  /* ---------- page numbers ---------- */
  const NUMBER_FORMATS = {
    n: (i) => `${i}`,
    nN: (i, t) => `${i} / ${t}`,
    page: (i, t) => `Page ${i} of ${t}`,
    dash: (i) => `– ${i} –`,
  };
  async function addPageNumbers(bytes, o) {
    // o: { position: 'bl'|'bc'|'br'|'tl'|'tc'|'tr', format, start, skipFirst, size, margin }
    const pdf = await load(bytes), font = await pdf.embedFont(StandardFonts.Helvetica);
    const pages = pdf.getPages(), first = o.skipFirst ? 1 : 0;
    const total = (o.start || 1) - 1 + (pages.length - first);
    const fmt = NUMBER_FORMATS[o.format] || NUMBER_FORMATS.n, size = o.size || 10, m = o.margin ?? 28;
    pages.forEach((page, i) => {
      if (i < first) return;
      const text = fmt((o.start || 1) + i - first, total), g = pageGeom(page);
      const w = font.widthOfTextAtSize(text, size);
      const vx = o.position[1] === 'l' ? m : o.position[1] === 'r' ? g.W - m - w : (g.W - w) / 2;
      const vy = o.position[0] === 't' ? m + size * 0.72 : g.H - m;
      const [x, y] = g.toPdf(vx, vy);
      page.drawText(text, { x, y, size, font, color: rgb(0.2, 0.2, 0.22), rotate: degrees(g.rot) });
    });
    return save(pdf);
  }

  /* ---------- watermark ---------- */
  function textStamp(text, color, angle) {
    const fs = 220, font = `600 ${fs}px Inter, Arial, sans-serif`;
    const c = document.createElement('canvas'), ctx = c.getContext('2d');
    ctx.font = font;
    const tw = ctx.measureText(text).width, th = fs * 1.15;
    const a = angle * Math.PI / 180, cos = Math.abs(Math.cos(a)), sin = Math.abs(Math.sin(a));
    c.width = Math.ceil(tw * cos + th * sin) + 20; c.height = Math.ceil(tw * sin + th * cos) + 20;
    ctx.translate(c.width / 2, c.height / 2); ctx.rotate(-a);
    ctx.font = font; ctx.fillStyle = color; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(text, 0, 0);
    return c.toDataURL('image/png');
  }
  async function addWatermark(bytes, o) {
    // o: { kind:'text'|'image', text, color, angle, opacity, scale (0.2–1.5), layout:'center'|'tile', image (dataURL), pages: [idx]|null }
    const pdf = await load(bytes), pages = pdf.getPages();
    let img;
    if (o.kind === 'image') {
      if (!o.image) throw new Error('Choose an image for the watermark.');
      img = /^data:image\/jpe?g/.test(o.image) ? await pdf.embedJpg(o.image) : await pdf.embedPng(o.image);
    } else {
      if (!o.text?.trim()) throw new Error('Enter the watermark text.');
      img = await pdf.embedPng(textStamp(o.text.trim(), o.color || '#888888', o.angle ?? 45));
    }
    const ratio = img.width / img.height, targets = o.pages || pages.map((_, i) => i);
    for (const i of targets) {
      const page = pages[i]; if (!page) continue;
      const g = pageGeom(page), sc = o.scale ?? 1;
      const draw = (cx, cy, w) => {
        const h = w / ratio, [x, y] = g.toPdf(cx - w / 2, cy + h / 2);
        page.drawImage(img, { x, y, width: w, height: h, opacity: o.opacity ?? 0.18, rotate: degrees(g.rot) });
      };
      if (o.layout === 'tile') {
        const w = Math.min(g.W, g.H) * 0.42 * sc, h = w / ratio, sx = w * 1.25, sy = Math.max(h * 1.6, w * 0.55);
        for (let row = 0, cy = sy / 2; cy - h / 2 < g.H; row++, cy += sy)
          for (let cx = (row % 2 ? sx / 2 : 0) + w / 2 - w * 0.15; cx - w / 2 < g.W; cx += sx) draw(cx, cy, w);
      } else {
        const fit = Math.min(g.W * 0.8, g.H * 0.8 * ratio) * sc;
        draw(g.W / 2, g.H / 2, fit);
      }
    }
    return save(pdf);
  }

  /* ---------- compress: recompress images, rebuild structure ---------- */
  function pngUnpredict(data, w, colors, bpc, columns) {
    const bpp = Math.max(1, (colors * bpc) >> 3), rowLen = Math.ceil((columns * colors * bpc) / 8);
    const rows = Math.floor(data.length / (rowLen + 1)), out = new Uint8Array(rows * rowLen);
    for (let r = 0; r < rows; r++) {
      const type = data[r * (rowLen + 1)], src = r * (rowLen + 1) + 1, dst = r * rowLen;
      for (let i = 0; i < rowLen; i++) {
        const raw = data[src + i], a = i >= bpp ? out[dst + i - bpp] : 0, b = r ? out[dst - rowLen + i] : 0, c = r && i >= bpp ? out[dst - rowLen + i - bpp] : 0;
        let v;
        switch (type) {
          case 1: v = raw + a; break;
          case 2: v = raw + b; break;
          case 3: v = raw + ((a + b) >> 1); break;
          case 4: { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); v = raw + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c); break; }
          default: v = raw;
        }
        out[dst + i] = v & 255;
      }
    }
    return out;
  }
  function colorComponents(cs) {
    if (!cs) return 0;
    if (cs instanceof L.PDFName) return { '/DeviceRGB': 3, '/DeviceGray': 1, '/CalRGB': 3, '/CalGray': 1 }[cs.asString()] || 0;
    if (cs instanceof L.PDFArray) {
      const kind = cs.lookup(0)?.asString?.();
      if (kind === '/ICCBased') { const n = cs.lookup(1)?.dict?.lookup(N('N'))?.asNumber?.(); return n === 1 || n === 3 ? n : 0; }
      if (kind === '/CalRGB') return 3; if (kind === '/CalGray') return 1;
    }
    return 0;
  }
  async function recompressImage(stream, ctx, maxPx, quality) {
    const d = stream.dict, get = k => d.lookup(N(k));
    if (String(get('ImageMask')) === 'true' || d.has(N('Mask')) || d.has(N('Decode'))) return null;
    if (get('BitsPerComponent')?.asNumber?.() !== 8) return null;
    let filter = get('Filter'), parms = get('DecodeParms');
    if (filter instanceof L.PDFArray) { if (filter.size() !== 1) return null; filter = filter.lookup(0); }
    if (parms instanceof L.PDFArray) parms = parms.lookup(0);
    const fname = filter?.asString?.() || '';
    const comps = colorComponents(get('ColorSpace'));
    if (comps !== 1 && comps !== 3) return null;
    const w = get('Width')?.asNumber?.(), h = get('Height')?.asNumber?.();
    if (!w || !h || w * h < 10000) return null;
    let bitmap;
    if (fname === '/DCTDecode') {
      bitmap = await createImageBitmap(new Blob([stream.contents], { type: 'image/jpeg' }));
    } else if (fname === '/FlateDecode') {
      let raw = L.decodePDFRawStream(stream).decode();
      const pred = parms?.lookup?.(N('Predictor'))?.asNumber?.() || 1;
      if (pred >= 10) raw = pngUnpredict(raw, w, parms.lookup(N('Colors'))?.asNumber?.() || comps, 8, parms.lookup(N('Columns'))?.asNumber?.() || w);
      else if (pred !== 1) return null;
      if (raw.length < w * h * comps) return null;
      const id = new ImageData(w, h), px = id.data;
      for (let i = 0, j = 0; i < w * h; i++, j += comps) {
        const r = raw[j], g = comps === 3 ? raw[j + 1] : r, b = comps === 3 ? raw[j + 2] : r;
        px[i * 4] = r; px[i * 4 + 1] = g; px[i * 4 + 2] = b; px[i * 4 + 3] = 255;
      }
      bitmap = await createImageBitmap(id);
    } else return null;
    const s = Math.min(1, maxPx / Math.max(w, h)), nw = Math.max(1, Math.round(w * s)), nh = Math.max(1, Math.round(h * s));
    const c = document.createElement('canvas'); c.width = nw; c.height = nh;
    const g = c.getContext('2d', { alpha: false });
    g.fillStyle = '#fff'; g.fillRect(0, 0, nw, nh);
    g.imageSmoothingQuality = 'high'; g.drawImage(bitmap, 0, 0, nw, nh); bitmap.close();
    const jpg = new Uint8Array(await (await new Promise(r => c.toBlob(r, 'image/jpeg', quality))).arrayBuffer());
    c.width = 0;
    if (jpg.length >= stream.contents.length * 0.9) return null;  // not worth it
    const nd = d.clone(ctx);
    nd.set(N('Filter'), N('DCTDecode')); nd.delete(N('DecodeParms'));
    nd.set(N('Width'), L.PDFNumber.of(nw)); nd.set(N('Height'), L.PDFNumber.of(nh));
    nd.set(N('ColorSpace'), N('DeviceRGB')); nd.set(N('BitsPerComponent'), L.PDFNumber.of(8));
    nd.set(N('Length'), L.PDFNumber.of(jpg.length));
    return L.PDFRawStream.of(nd, jpg);
  }
  const COMPRESS_LEVELS = { low: { dpi: 200, q: 0.82 }, medium: { dpi: 144, q: 0.68 }, high: { dpi: 96, q: 0.5 } };
  function countImages(pdf) {
    return pdf.context.enumerateIndirectObjects().filter(([, o]) => o instanceof L.PDFRawStream && o.dict.lookup(N('Subtype')) === N('Image')).length;
  }
  async function compress(bytes, level, onProgress) {
    const cfg = COMPRESS_LEVELS[level] || COMPRESS_LEVELS.medium;
    const pdf = await loadChecked(bytes), ctx = pdf.context;
    const maxIn = Math.max(...pdf.getPages().map(p => Math.max(p.getWidth(), p.getHeight()))) / 72;
    const maxPx = Math.round(maxIn * cfg.dpi);
    const images = ctx.enumerateIndirectObjects().filter(([, o]) => o instanceof L.PDFRawStream && o.dict.lookup(N('Subtype')) === N('Image'));
    let changed = 0;
    for (let i = 0; i < images.length; i++) {
      const [ref, s] = images[i];
      try { const r = await recompressImage(s, ctx, maxPx, cfg.q); if (r) { ctx.assign(ref, r); changed++; } } catch (e) { /* leave this image as it is */ }
      onProgress?.((i + 1) / Math.max(1, images.length));
    }
    pdf.setProducer('EverythingPDF');
    const out = await save(pdf, true);
    return { bytes: out, images: images.length, changed };
  }

  /* ---------- protect: AES-256 (PDF 2.0 standard security handler, R6) ---------- */
  const rand = n => crypto.getRandomValues(new Uint8Array(n));
  const cat = (...a) => { const o = new Uint8Array(a.reduce((s, x) => s + x.length, 0)); let p = 0; for (const x of a) { o.set(x, p); p += x.length; } return o; };
  const hex = b => Array.from(b, x => x.toString(16).padStart(2, '0')).join('');
  async function aesCbc(key, iv, data) {
    const k = await crypto.subtle.importKey('raw', key, 'AES-CBC', false, ['encrypt']);
    return new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-CBC', iv }, k, data));
  }
  async function hash2B(pwd, salt, udata) {               // ISO 32000-2, algorithm 2.B
    let K = new Uint8Array(await crypto.subtle.digest('SHA-256', cat(pwd, salt, udata)));
    let i = 0, E = null;
    while (i < 64 || E[E.length - 1] > i - 32) {
      const unit = cat(pwd, K, udata), K1 = new Uint8Array(unit.length * 64);
      for (let j = 0; j < 64; j++) K1.set(unit, j * unit.length);
      E = (await aesCbc(K.slice(0, 16), K.slice(16, 32), K1)).slice(0, K1.length);
      let sum = 0; for (let j = 0; j < 16; j++) sum += E[j];
      K = new Uint8Array(await crypto.subtle.digest(['SHA-256', 'SHA-384', 'SHA-512'][sum % 3], E));
      i++;
    }
    return K.slice(0, 32);
  }
  async function protect(bytes, { userPassword, ownerPassword, allowPrint = true, allowCopy = false, allowModify = false }) {
    if (!userPassword) throw new Error('Choose a password.');
    const pdf = await loadChecked(bytes), ctx = pdf.context, enc = new TextEncoder();
    const up = enc.encode(userPassword.normalize('NFKC')).slice(0, 127);
    const op = enc.encode((ownerPassword || hex(rand(24))).normalize('NFKC')).slice(0, 127);
    const fileKey = rand(32), zero = new Uint8Array(16), empty = new Uint8Array(0);
    const uvs = rand(8), uks = rand(8), ovs = rand(8), oks = rand(8);
    const U = cat(await hash2B(up, uvs, empty), uvs, uks);
    const UE = (await aesCbc(await hash2B(up, uks, empty), zero, fileKey)).slice(0, 32);
    const O = cat(await hash2B(op, ovs, U), ovs, oks);
    const OE = (await aesCbc(await hash2B(op, oks, U), zero, fileKey)).slice(0, 32);
    let P = 0xFFFFF0C0 | 0;
    if (allowPrint) P |= 4 | 2048;
    if (allowModify) P |= 8 | 32 | 256 | 1024;
    if (allowCopy) P |= 16 | 512;
    const permsPlain = new Uint8Array(16);
    new DataView(permsPlain.buffer).setInt32(0, P, true);
    permsPlain.set([0xff, 0xff, 0xff, 0xff, 0x54, 0x61, 0x64, 0x62], 4); permsPlain.set(rand(4), 12);
    const Perms = (await aesCbc(fileKey, zero, permsPlain)).slice(0, 16);

    const key = await crypto.subtle.importKey('raw', fileKey, 'AES-CBC', false, ['encrypt']);
    const encBytes = async data => { const iv = rand(16); return cat(iv, new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-CBC', iv }, key, data))); };
    const encObj = async o => {
      if (o instanceof L.PDFString || o instanceof L.PDFHexString) return L.PDFHexString.of(hex(await encBytes(o.asBytes())));
      if (o instanceof L.PDFDict) { for (const [k, v] of o.entries()) { const n = await encObj(v); if (n !== v) o.set(k, n); } }
      else if (o instanceof L.PDFArray) { for (let i = 0; i < o.size(); i++) { const v = o.get(i), n = await encObj(v); if (n !== v) o.set(i, n); } }
      return o;
    };
    for (const [ref, obj] of ctx.enumerateIndirectObjects()) {
      if (obj instanceof L.PDFStream) {
        if (obj.dict.lookup(N('Type')) === N('XRef')) continue;
        await encObj(obj.dict);
        const data = obj instanceof L.PDFRawStream ? obj.contents : obj.getContents();
        const c = await encBytes(data);
        obj.dict.set(N('Length'), L.PDFNumber.of(c.length));
        ctx.assign(ref, L.PDFRawStream.of(obj.dict, c));
      } else {
        const n = await encObj(obj); if (n !== obj) ctx.assign(ref, n);
      }
    }
    const H = b => L.PDFHexString.of(hex(b));
    const encrypt = ctx.obj({
      Filter: 'Standard', V: 5, R: 6, Length: 256, P,
      CF: { StdCF: { AuthEvent: 'DocOpen', CFM: 'AESV3', Length: 32 } }, StmF: 'StdCF', StrF: 'StdCF', EncryptMetadata: true,
    });
    encrypt.set(N('O'), H(O)); encrypt.set(N('U'), H(U)); encrypt.set(N('OE'), H(OE)); encrypt.set(N('UE'), H(UE)); encrypt.set(N('Perms'), H(Perms));
    ctx.trailerInfo.Encrypt = ctx.register(encrypt);
    if (!ctx.trailerInfo.ID) { const id = H(rand(16)); ctx.trailerInfo.ID = ctx.obj([id, id]); }
    return pdf.save({ useObjectStreams: false });
  }

  /* ---------- redaction: pages with redactions are re-drawn as images so hidden text is really gone ---------- */
  async function redact(bytes, boxesByPage, dpi = 200, onProgress) {
    const pdf = await load(bytes);
    const js = await pdfjsLib.getDocument({ data: bytes.slice(), isEvalSupported: false }).promise.then(PdfText.fix);
    const k = dpi / 72, entries = [...boxesByPage.entries()].filter(([, b]) => b.length);
    const redacted = new Map();
    for (let n = 0; n < entries.length; n++) {
      const [idx, boxes] = entries[n];
      const page = await js.getPage(idx + 1), vp = page.getViewport({ scale: k }), base = page.getViewport({ scale: 1 });
      const c = document.createElement('canvas'); c.width = Math.ceil(vp.width); c.height = Math.ceil(vp.height);
      const g = c.getContext('2d', { alpha: false });
      g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
      await page.render({ canvasContext: g, viewport: vp }).promise;
      g.fillStyle = '#000';
      for (const b of boxes) g.fillRect(Math.floor(b.x * k), Math.floor(b.y * k), Math.ceil(b.w * k) + 1, Math.ceil(b.h * k) + 1);
      const jpg = new Uint8Array(await (await new Promise(r => c.toBlob(r, 'image/jpeg', 0.9))).arrayBuffer());
      c.width = 0;
      redacted.set(idx, { jpg, w: base.width, h: base.height });
      onProgress?.((n + 1) / entries.length);
    }
    js.destroy();
    // Build a fresh document so nothing from the original redacted pages survives as unused objects.
    const out = await PDFDocument.create(), pages = pdf.getPages();
    const title = pdf.getTitle(); if (title) out.setTitle(title);
    for (let i = 0; i < pages.length; i++) {
      const r = redacted.get(i);
      if (r) {
        const img = await out.embedJpg(r.jpg), p = out.addPage([r.w, r.h]);
        p.drawImage(img, { x: 0, y: 0, width: r.w, height: r.h });
      } else {
        const [p] = await out.copyPages(pdf, [i]); out.addPage(p);
      }
    }
    return save(out);
  }

  /* ---------- invisible text layer (OCR results) so saved PDFs are searchable/selectable ---------- */
  let textFontBytes = null;
  async function addTextLayer(bytes, ocr, exclude = new Map()) {
    const pdf = await load(bytes);
    pdf.registerFontkit(fontkit);
    textFontBytes = textFontBytes || new Uint8Array(await (await fetch('vendor/fonts/text-layer.ttf')).arrayBuffer());
    const font = await pdf.embedFont(textFontBytes, { subset: true }), pages = pdf.getPages();
    for (const [i, r] of ocr) {
      const page = pages[i]; if (!page) continue;
      const g = pageGeom(page), ex = exclude.get(i) || [], key = page.node.newFontDictionary(font.name, font.ref);
      const ops = [L.pushGraphicsState(), L.beginText(), L.setTextRenderingMode(L.TextRenderingMode.Invisible)];
      for (const l of r.lines) for (const wd of l.words) {
        if (ex.some(b => wd.x1 > b.x && wd.x0 < b.x + b.w && wd.y1 > b.y && wd.y0 < b.y + b.h)) continue;   // never re-add redacted text
        const h = Math.max(2, wd.y1 - wd.y0);
        let enc, tw; try { enc = font.encodeText(wd.text); tw = font.widthOfTextAtSize(wd.text, 1); } catch { continue; }
        const size = tw > 0 ? Math.min(h * 1.4, Math.max(h * 0.5, (wd.x1 - wd.x0) / tw)) : h;
        const [x, y] = g.toPdf(wd.x0, wd.y1 - h * 0.18);
        ops.push(L.setFontAndSize(key, size), L.rotateAndSkewTextDegreesAndTranslate(g.rot, 0, 0, x, y), L.showText(enc));
      }
      ops.push(L.endText(), L.popGraphicsState());
      page.pushOperators(...ops);
    }
    return save(pdf);
  }

  /* ---------- fillable forms (AcroForm): write the values typed in the app ---------- */
  // values: Map fieldName → string (text, choice, radio option) or boolean (checkbox).
  // The fields stay fillable; their look is redrawn with a font that has ă â î ș ț.
  async function fillForm(bytes, values) {
    if (!values?.size) return bytes;
    const pdf = await load(bytes);
    let form; try { form = pdf.getForm(); } catch { return bytes; }
    pdf.registerFontkit(fontkit);
    textFontBytes = textFontBytes || new Uint8Array(await (await fetch('vendor/fonts/text-layer.ttf')).arrayBuffer());
    const font = await pdf.embedFont(textFontBytes, { subset: false });
    for (const [name, v] of values) {
      let f; try { f = form.getField(name); } catch { continue; }
      try {
        if (f instanceof L.PDFTextField) {
          const s = String(v ?? ''), max = f.getMaxLength();
          f.setText(max ? s.slice(0, max) : s);
        } else if (f instanceof L.PDFCheckBox) { v ? f.check() : f.uncheck(); }
        else if (f instanceof L.PDFRadioGroup) { if (v) f.select(String(v)); else f.clear(); }
        else if (f instanceof L.PDFDropdown || f instanceof L.PDFOptionList) { if (v) f.select(String(v)); else f.clear(); }
      } catch (e) { console.warn('form field', name, e); }
    }
    try { form.updateFieldAppearances(font); } catch (e) { console.warn('form appearances', e); }
    return save(pdf);
  }

  async function isEncrypted(bytes) { try { return (await load(bytes)).isEncrypted; } catch { return false; } }

  return {
    parseRanges, rangeToList, pageGeom,
    rotatePages, deletePages, reorderPages, extractPages, insertPdf, merge, split,
    cropPages, addPageNumbers, addWatermark, compress, protect, redact, isEncrypted, countImages, load, addTextLayer, fillForm,
  };
})();
