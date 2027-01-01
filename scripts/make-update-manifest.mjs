import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

/**
 * Build release/latest.json and release/SHA256SUMS.txt for a GitHub Release.
 * The release workflow runs this after electron-builder. Can also be run locally:
 *   $env:GITHUB_REPOSITORY = 'owner/weixi-minecraft-launcher'; node scripts/make-update-manifest.mjs
 */
const root = process.cwd();
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const repo = String(process.env.GITHUB_REPOSITORY || pkg.weixiUpdate?.repo || '').trim();
if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo) || repo.includes('unknown')) {
  throw new Error('缺少 GitHub 仓库：请先设置 package.json 的 weixiUpdate.repo，或运行工作流时使用 GITHUB_REPOSITORY。');
}
const version = String(pkg.version).trim();
const tag = `v${version}`;
const installerName = `Weixi-Minecraft-Launcher-Setup-${version}.exe`;
const installerPath = path.join(root, 'release', installerName);
if (!fs.existsSync(installerPath)) throw new Error(`找不到安装包：release/${installerName}`);
const installer = fs.readFileSync(installerPath);
const sha256 = crypto.createHash('sha256').update(installer).digest('hex');
const notesPath = path.resolve(root, process.env.RELEASE_NOTES_FILE || 'release-notes.md');
let notes = fs.existsSync(notesPath) ? fs.readFileSync(notesPath, 'utf8').trim() : '';
if (process.env.RELEASE_NOTES) notes = process.env.RELEASE_NOTES.trim();
if (!notes) notes = `Weixi Minecraft Launcher v${version}`;
const manifest = {
  schema: 1,
  version,
  tag,
  releasedAt: new Date().toISOString(),
  notes: notes.slice(0, 12000),
  releaseUrl: `https://github.com/${repo}/releases/tag/${tag}`,
  minVersion: String(pkg.weixiUpdate?.minVersion || '1.0.0'),
  installer: {
    file: installerName,
    url: `https://github.com/${repo}/releases/download/${tag}/${installerName}`,
    size: installer.length,
    sha256,
  },
};
const releaseDir = path.join(root, 'release');
const manifestText = `${JSON.stringify(manifest, null, 2)}\n`;
fs.writeFileSync(path.join(releaseDir, 'latest.json'), manifestText);
const manifestHash = crypto.createHash('sha256').update(manifestText).digest('hex');
fs.writeFileSync(path.join(releaseDir, 'SHA256SUMS.txt'), `${sha256}  ${installerName}\n${manifestHash}  latest.json\n`);
console.log(`Manifest generated for ${repo} ${tag}: installer ${installer.length} bytes, sha256 ${sha256}; latest.json sha256 ${manifestHash}`);
