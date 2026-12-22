// Copies pdf.js, pdf-lib and fonts from node_modules into app/vendor so the app works fully offline.
const fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..'), nm = p => path.join(root, 'node_modules', p);
const out = path.join(root, 'app', 'vendor');
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(path.join(out, 'fonts'), { recursive: true });
fs.copyFileSync(nm('pdfjs-dist/build/pdf.min.js'), path.join(out, 'pdf.min.js'));
// pdf.js worker, patched: some generators write the ToUnicode table byte-swapped (UTF-16LE), so "8416 KELSO"
// would copy as "㠀㐀㄀㘀 䬀䔀䰀匀伀" and the zeros (swapped into U+3000, a space) would vanish. Swap such tables back.
{
  const ANCHOR = 'class ToUnicodeMap{constructor(e=[]){this._map=e}';
  const FIX = 'class ToUnicodeMap{constructor(e=[]){this._map=e;' +
    'const w=c=>c>255&&(c&255)===0&&((c>>8)>=32&&(c>>8)<127||(c>>8)>=160);let s=0,o=0;' +
    'for(const k in e){const v=e[k];if(typeof v!=="string"||v.length!==1)continue;w(v.charCodeAt(0))?s++:o++}' +
    'if(s>=3&&s>=(s+o)*.8)for(const k in e){const v=e[k];if(typeof v==="string"&&v.length===1&&w(v.charCodeAt(0)))e[k]=String.fromCharCode(v.charCodeAt(0)>>8)}}';
  const src = fs.readFileSync(nm('pdfjs-dist/build/pdf.worker.min.js'), 'utf8');
  if (!src.includes(ANCHOR)) throw new Error('vendor: pdf.js worker changed, byte-swapped ToUnicode patch not applied');
  fs.writeFileSync(path.join(out, 'pdf.worker.min.js'), src.replace(ANCHOR, FIX));
}
// CMaps (CID fonts such as the CJK-collection fonts macOS Pages/Quartz embeds) and the standard 14 fonts for PDFs that
// don't embed them: without these pdf.js can't load those fonts and their text isn't drawn at all.
fs.cpSync(nm('pdfjs-dist/cmaps'), path.join(out, 'cmaps'), { recursive: true });
fs.cpSync(nm('pdfjs-dist/standard_fonts'), path.join(out, 'standard_fonts'), { recursive: true });
fs.copyFileSync(nm('pdf-lib/dist/pdf-lib.min.js'), path.join(out, 'pdf-lib.min.js'));
fs.copyFileSync(nm('fflate/umd/index.js'), path.join(out, 'fflate.min.js'));
fs.copyFileSync(nm('jszip/dist/jszip.min.js'), path.join(out, 'jszip.min.js'));
fs.copyFileSync(nm('docx-preview/dist/docx-preview.min.js'), path.join(out, 'docx-preview.min.js'));
fs.copyFileSync(nm('@pdf-lib/fontkit/dist/fontkit.umd.min.js'), path.join(out, 'fontkit.umd.min.js'));
// text layer styles from pdf.js (selectable text over the rendered page)
const viewerCss = fs.readFileSync(nm('pdfjs-dist/web/pdf_viewer.css'), 'utf8');
fs.writeFileSync(path.join(out, 'textlayer.css'), (viewerCss.match(/^\.textLayer[^{]*\{[^}]*\}/gm) || []).join('\n') + '\n');
// OCR (Tesseract, offline): engine, LSTM cores (with/without SIMD), Romanian model (also reads English)
for (const d of ['ocr/core', 'ocr/lang']) fs.mkdirSync(path.join(out, d), { recursive: true });
fs.copyFileSync(nm('tesseract.js/dist/tesseract.min.js'), path.join(out, 'ocr', 'tesseract.min.js'));
fs.copyFileSync(nm('tesseract.js/dist/worker.min.js'), path.join(out, 'ocr', 'worker.min.js'));
for (const f of ['tesseract-core-simd-lstm.wasm.js', 'tesseract-core-lstm.wasm.js']) fs.copyFileSync(nm('tesseract.js-core/' + f), path.join(out, 'ocr', 'core', f));
for (const l of ['ron']) fs.copyFileSync(nm(`@tesseract.js-data/${l}/4.0.0_best_int/${l}.traineddata.gz`), path.join(out, 'ocr', 'lang', `${l}.traineddata.gz`));
// full-coverage font (with ă â î ș ț) for the invisible OCR text saved into PDFs
fs.copyFileSync(nm('@expo-google-fonts/roboto/Roboto_400Regular.ttf'), path.join(out, 'fonts', 'text-layer.ttf'));
const RANGES = {
  latin: 'U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD',
  'latin-ext': 'U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF',
};
const FONTS = [
  ['Inter', 'inter', [400, 500, 600]],
  ['Instrument Sans', 'instrument-sans', [400, 500, 600]],
  ['Great Vibes', 'great-vibes', [400]], ['Allura', 'allura', [400]], ['Alex Brush', 'alex-brush', [400]],
  ['Pinyon Script', 'pinyon-script', [400]], ['Dancing Script', 'dancing-script', [500]], ['Ms Madi', 'ms-madi', [400]],
  ['Whisper', 'whisper', [400]], ['Sacramento', 'sacramento', [400]], ['Parisienne', 'parisienne', [400]], ['Yellowtail', 'yellowtail', [400]],
  ['Arizonia', 'arizonia', [400]], ['Birthstone', 'birthstone', [400]], ['Corinthia', 'corinthia', [400]], ['Ephesis', 'ephesis', [400]], ['Italianno', 'italianno', [400]], ['Mea Culpa', 'mea-culpa', [400]], ['Petit Formal Script', 'petit-formal-script', [400]], ['The Nautigal', 'the-nautigal', [400]], ['Qwigley', 'qwigley', [400]], ['Caveat', 'caveat', [400]], ['Comforter', 'comforter', [400]], ['La Belle Aurore', 'la-belle-aurore', [400]], ['Zeyada', 'zeyada', [400]], ['Marck Script', 'marck-script', [400]], ['Kaushan Script', 'kaushan-script', [400]],
  ['Stalemate', 'stalemate', [400]], ['Over the Rainbow', 'over-the-rainbow', [400]], ['Cedarville Cursive', 'cedarville-cursive', [400]], ['Give You Glory', 'give-you-glory', [400]], ['Kristi', 'kristi', [400]], ['Mr De Haviland', 'mr-de-haviland', [400]], ['Norican', 'norican', [400]], ['Reenie Beanie', 'reenie-beanie', [400]], ['Satisfy', 'satisfy', [400]],
];
let css = '';
for (const [family, pkg, weights] of FONTS) for (const w of weights) for (const sub of Object.keys(RANGES)) {
  const file = `${pkg}-${sub}-${w}-normal.woff2`;
  if (sub !== 'latin' && !fs.existsSync(nm(`@fontsource/${pkg}/files/${file}`))) continue;      // a few fonts only have basic Latin
  fs.copyFileSync(nm(`@fontsource/${pkg}/files/${file}`), path.join(out, 'fonts', file));
  css += `@font-face{font-family:'${family}';font-style:normal;font-weight:${w};font-display:swap;src:url(fonts/${file}) format('woff2');unicode-range:${RANGES[sub]}}\n`;
}
fs.writeFileSync(path.join(out, 'fonts.css'), css);
console.log('vendor ok');
