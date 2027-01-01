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
  const candidates = ['Weixi-Minecraft-Launcher-Setup-1.0.0.exe', 'Starisle-Launcher-Setup-1.0.0.exe'].map((name) => path.join(root, 'release', name));
  const found = candidates.find((candidate) => fs.existsSync(candidate));
  if (!found) throw new Error('Installer not found in release directory');
  return found;
}
