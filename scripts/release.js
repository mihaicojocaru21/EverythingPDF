// Publishes the current version for colleagues: builds the Windows installer and the Mac DMG + zip, uploads them as a
// draft GitHub release of this repository, publishes it once every file is there, then removes
// older releases and the local build folder. Installed apps check that repository for updates.
//   npm run release -- "What changed in this version"
// Or, without a Mac: GitHub → Actions → Release → Run workflow (.github/workflows/release.yml).
// Needs: the version in package.json bumped first, and the GitHub CLI signed in (gh auth login).
const { execFileSync } = require('child_process');
const path = require('path');
const root = path.join(__dirname, '..');
const pkg = require(path.join(root, 'package.json'));
const repo = pkg.build.publish?.[0];
if (!repo) throw new Error('package.json build.publish is missing');

let token = process.env.GH_TOKEN;
if (!token) {
  try { token = execFileSync('gh', ['auth', 'token'], { encoding: 'utf8' }).trim(); }
  catch { console.error('Sign in to GitHub first: gh auth login'); process.exit(1); }
}
const notes = process.argv.slice(2).filter(a => !a.startsWith('--')).join(' ').trim() || `EverythingPDF ${pkg.version}`;
const onlyWin = process.argv.includes('--win-only');
// --skip-build: the files are already uploaded to the draft (the GitHub Actions workflow builds on Mac and Windows
// machines); only check the draft, publish it and remove older releases.
const skipBuild = process.argv.includes('--skip-build');

console.log(`Publishing EverythingPDF ${pkg.version} to github.com/${repo.owner}/${repo.repo} …`);
const run = args => execFileSync('npx', ['electron-builder', ...args, '--publish', 'always', `-c.releaseInfo.releaseNotes=${notes}`],
  { cwd: root, stdio: 'inherit', env: { ...process.env, GH_TOKEN: token } });
if (!skipBuild) {
  run(['--win', 'nsis', '--x64']);
  if (!onlyWin) run(['--mac', 'dmg', 'zip']);
}              // the zip is what installed Macs download to update themselves
// The notes are set again when publishing: on Windows, electron-builder only gets their first line.
// The release is uploaded as a draft, so installed apps can't see it half-uploaded; it goes public only now, with every file in place.
const tag = `v${pkg.version}`;
const assets = JSON.parse(execFileSync('gh', ['release', 'view', tag, '--repo', `${repo.owner}/${repo.repo}`, '--json', 'assets'], { encoding: 'utf8', env: { ...process.env, GH_TOKEN: token } })).assets.map(a => a.name);
const need = ['latest.yml', ...(onlyWin ? [] : ['latest-mac.yml']), `EverythingPDF-${pkg.version}-Windows-x64-Setup.exe`, ...(onlyWin ? [] : [`EverythingPDF-${pkg.version}-Mac.zip`, `EverythingPDF-${pkg.version}-Mac.dmg`])];
const missing = need.filter(n => !assets.includes(n));
if (missing.length) { console.error(`Not published: these files are missing from the draft: ${missing.join(', ')}`); process.exit(1); }
// .blockmap files are only for partial downloads: the Mac updater always downloads the whole zip, and Windows falls back
// to the full installer without one. Removed from the draft so the release lists only what people and updaters use.
for (const a of assets.filter(n => n.endsWith('.blockmap'))) {
  execFileSync('gh', ['release', 'delete-asset', tag, a, '--repo', `${repo.owner}/${repo.repo}`, '--yes'], { stdio: 'inherit', env: { ...process.env, GH_TOKEN: token } });
}
execFileSync('gh', ['release', 'edit', tag, '--repo', `${repo.owner}/${repo.repo}`, '--draft=false', '--latest', '--notes', notes], { stdio: 'inherit', env: { ...process.env, GH_TOKEN: token } });
// Only the latest version is kept: older releases (and their tags) are removed from GitHub, and the local build folder is deleted.
const gh = args => execFileSync('gh', args, { encoding: 'utf8', env: { ...process.env, GH_TOKEN: token } });
const older = JSON.parse(gh(['release', 'list', '--repo', `${repo.owner}/${repo.repo}`, '--limit', '100', '--json', 'tagName'])).map(r => r.tagName).filter(t => t !== tag);
for (const t of older) { gh(['release', 'delete', t, '--repo', `${repo.owner}/${repo.repo}`, '--yes', '--cleanup-tag']); console.log(`Removed old release ${t}`); }
require('fs').rmSync(path.join(root, pkg.build.directories?.output || 'release'), { recursive: true, force: true });
console.log(`\nDone. Colleagues on older versions will see "EverythingPDF ${pkg.version} is available" within a few hours (or at the next start).`);
console.log(`Release page: https://github.com/${repo.owner}/${repo.repo}/releases/tag/v${pkg.version}`);
