// Copies pdf.js, pdf-lib and fonts from node_modules into app/vendor so the app works fully offline.
const fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..'), nm = p => path.join(root, 'node_modules', p);
const out = path.join(root, 'app', 'vendor');
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(path.join(out, 'fonts'), { recursive: true });
fs.copyFileSync(nm('pdfjs-dist/build/pdf.min.js'), path.join(out, 'pdf.min.js'));
fs.copyFileSync(nm('pdfjs-dist/build/pdf.worker.min.js'), path.join(out, 'pdf.worker.min.js'));
fs.copyFileSync(nm('pdf-lib/dist/pdf-lib.min.js'), path.join(out, 'pdf-lib.min.js'));
fs.copyFileSync(nm('fflate/umd/index.js'), path.join(out, 'fflate.min.js'));
fs.copyFileSync(nm('jszip/dist/jszip.min.js'), path.join(out, 'jszip.min.js'));
fs.copyFileSync(nm('docx-preview/dist/docx-preview.min.js'), path.join(out, 'docx-preview.min.js'));
const RANGES = {
  latin: 'U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD',
  'latin-ext': 'U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF',
};
const FONTS = [
  ['Inter', 'inter', [400, 500, 600]],
  ['Great Vibes', 'great-vibes', [400]], ['Allura', 'allura', [400]], ['Alex Brush', 'alex-brush', [400]],
  ['Pinyon Script', 'pinyon-script', [400]], ['Dancing Script', 'dancing-script', [500]], ['Ms Madi', 'ms-madi', [400]],
  ['Whisper', 'whisper', [400]], ['Sacramento', 'sacramento', [400]], ['Parisienne', 'parisienne', [400]], ['Yellowtail', 'yellowtail', [400]],
];
let css = '';
for (const [family, pkg, weights] of FONTS) for (const w of weights) for (const sub of Object.keys(RANGES)) {
  const file = `${pkg}-${sub}-${w}-normal.woff2`;
  fs.copyFileSync(nm(`@fontsource/${pkg}/files/${file}`), path.join(out, 'fonts', file));
  css += `@font-face{font-family:'${family}';font-style:normal;font-weight:${w};font-display:swap;src:url(fonts/${file}) format('woff2');unicode-range:${RANGES[sub]}}\n`;
}
fs.writeFileSync(path.join(out, 'fonts.css'), css);
console.log('vendor ok');
