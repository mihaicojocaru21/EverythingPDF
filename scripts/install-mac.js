// Builds the universal macOS app and installs it in /Applications, replacing the previous version.
// Only the installed copy is left registered with macOS, so "Open With" shows a single EverythingPDF.
// Usage: npm run app:install
const { execFileSync, execSync } = require('child_process');
const fs = require('fs'), path = require('path');

const root = path.join(__dirname, '..');
const { version } = require(path.join(root, 'package.json'));
const LSR = '/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister';
const TARGET = '/Applications/EverythingPDF.app';
const run = (cmd, args, opts = {}) => execFileSync(cmd, args, { stdio: 'inherit', cwd: root, ...opts });
const sh = cmd => { try { return execSync(cmd, { encoding: 'utf8', maxBuffer: 512 * 1024 * 1024 }).trim(); } catch { return ''; } };
const unregister = p => { try { execFileSync(LSR, ['-u', p], { stdio: 'ignore' }); } catch {} };

function cleanRegistrations() {
  const dump = sh(`"${LSR}" -dump`);
  const paths = new Set([...dump.matchAll(/^path:\s+(.*?EverythingPDF[^/\n]*\.app)(?: \(0x[0-9a-f]+\))?$/gim)].map(m => m[1]));
  for (const p of paths) if (!p.startsWith(TARGET)) unregister(p);
  try { execFileSync(LSR, ['-gc'], { stdio: 'ignore' }); } catch {}
}

if (process.platform !== 'darwin') { console.error('Scriptul instalează doar pe macOS.'); process.exit(1); }
if (process.argv.includes('--clean-only')) { cleanRegistrations(); console.log('✓ Doar copia din Aplicații a rămas înregistrată.'); process.exit(0); }

// 1. build
console.log(`\n▸ Construiesc EverythingPDF ${version} (universal)…`);
run('npx', ['electron-builder', '--mac', 'dmg']);
const dmg = path.join(root, 'release', `EverythingPDF-${version}-Mac.dmg`);
if (!fs.existsSync(dmg)) { console.error('Nu găsesc ' + dmg); process.exit(1); }

// 2. close the running app (it asks about unsaved changes itself)
if (sh(`pgrep -f "${TARGET}/Contents/MacOS/EverythingPDF"`)) {
  console.log('▸ Închid aplicația deschisă…');
  sh(`osascript -e 'tell application id "ro.everythingpdf.app" to quit'`);
  for (let i = 0; i < 60 && sh(`pgrep -f "${TARGET}/Contents/MacOS/EverythingPDF"`); i++) execSync('sleep 0.5');
  if (sh(`pgrep -f "${TARGET}/Contents/MacOS/EverythingPDF"`)) { console.error('Aplicația e încă deschisă (poate are modificări nesalvate). Închide-o și rulează din nou.'); process.exit(1); }
}

// 3. install from the DMG (new copy first, then swap, so a failure never leaves you without the app)
console.log('▸ Instalez în Aplicații…');
const mount = sh(`hdiutil attach "${dmg}" -nobrowse -readonly | awk -F'\\t' '/\\/Volumes\\//{print $NF}' | tail -1`);
try {
  const tmp = TARGET + '.new', old = TARGET + '.old';
  fs.rmSync(tmp, { recursive: true, force: true });
  run('ditto', [path.join(mount, 'EverythingPDF.app'), tmp]);
  if (fs.existsSync(TARGET)) fs.renameSync(TARGET, old);
  fs.renameSync(tmp, TARGET);
  fs.rmSync(old, { recursive: true, force: true });
} finally {
  unregister(path.join(mount, 'EverythingPDF.app'));
  sh(`hdiutil detach "${mount}" -quiet`);
}

// 4. remove unpacked build copies so macOS doesn't list them as extra apps
for (const d of fs.readdirSync(path.join(root, 'release'))) {
  const p = path.join(root, 'release', d);
  if (/^mac/.test(d) && fs.statSync(p).isDirectory()) { unregister(path.join(p, 'EverythingPDF.app')); fs.rmSync(p, { recursive: true, force: true }); }
}
try { execFileSync(LSR, ['-f', TARGET], { stdio: 'ignore' }); } catch {}

// 5. final pass: macOS may have registered build/Trash copies in the background — keep only /Applications
execSync('sleep 2');
cleanRegistrations();

console.log(`\n✓ EverythingPDF ${version} e instalată în Aplicații.\n`);
sh(`open -a "${TARGET}"`);
