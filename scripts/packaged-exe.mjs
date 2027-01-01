import fs from 'node:fs';
import path from 'node:path';

/** Locate the packaged main executable across the pre/post rename builds. */
export function findPackagedExe(root) {
  const candidates = ['Weixi Minecraft Launcher.exe', '星屿启动器.exe'].map((name) => path.join(root, 'release', 'win-unpacked', name));
  const found = candidates.find((candidate) => fs.existsSync(candidate));
  if (!found) throw new Error(`Packaged executable not found in ${path.join(root, 'release', 'win-unpacked')}`);
  return found;
}

export function installerPath(root) {
  const releaseDir = path.join(root, 'release');
  const version = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;
  const matched = fs.existsSync(releaseDir)
    ? fs.readdirSync(releaseDir).filter((name) => /^Weixi-Minecraft-Launcher-Setup-\d+\.\d+\.\d+\.exe$/.test(name)).sort()
    : [];
  const candidates = [`Weixi-Minecraft-Launcher-Setup-${version}.exe`, ...matched].map((name) => path.join(releaseDir, name));
  const found = candidates.find((candidate) => fs.existsSync(candidate));
  if (!found) throw new Error('Installer not found in release directory');
  return found;
}
