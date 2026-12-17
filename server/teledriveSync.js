import fs from 'node:fs';
import path from 'node:path';
import { exec } from 'node:child_process';
import { promisify } from 'node:util';

const execAsync = promisify(exec);

export function sanitizeFolderName(name) {
  return String(name || 'Kamera')
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .replace(/\s+/g, ' ')
    .trim() || 'Kamera';
}

export function ensureTeleDriveFolders(settings) {
  const result = { videosReady: false, picturesReady: false };
  try {
    fs.mkdirSync(settings.videosDir, { recursive: true });
    result.videosReady = true;
  } catch {}
  try {
    fs.mkdirSync(settings.picturesDir, { recursive: true });
    result.picturesReady = true;
  } catch {}
  return result;
}

export async function getTeleDriveStatus(settings) {
  const folders = ensureTeleDriveFolders(settings);
  let installed = false;
  let running = false;

  try {
    installed = fs.existsSync(settings.teledriveExe);
  } catch {}

  try {
    const { stdout } = await execAsync('tasklist /FI "IMAGENAME eq TeleDrive.exe" /NH', { timeout: 3000 });
    running = /TeleDrive\.exe/i.test(stdout);
  } catch {}

  const videos = listMediaFiles(settings.videosDir, '.mp4');
  const snapshots = listMediaFiles(settings.picturesDir, '.jpg');

  const totalVideoBytes = videos.reduce((acc, f) => acc + f.size, 0);
  const totalSnapshotBytes = snapshots.reduce((acc, f) => acc + f.size, 0);

  return {
    mode: 'desktop_sync',
    installed,
    running,
    executablePath: settings.teledriveExe,
    videosDir: settings.videosDir,
    picturesDir: settings.picturesDir,
    foldersReady: folders.videosReady && folders.picturesReady,
    videoCount: videos.length,
    snapshotCount: snapshots.length,
    totalBytes: totalVideoBytes + totalSnapshotBytes,
    totalVideoBytes,
    totalSnapshotBytes,
    latestClipAt: videos[0]?.mtime || null,
    latestSnapshotAt: snapshots[0]?.mtime || null,
  };
}

export function listMediaFiles(rootDir, extFilter) {
  const items = [];
  if (!rootDir || !fs.existsSync(rootDir)) return items;

  const walk = (dir, relBase = '') => {
    let entries = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      const relPath = relBase ? `${relBase}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        walk(fullPath, relPath);
      } else if (entry.isFile()) {
        const ext = path.extname(entry.name).toLowerCase();
        if (extFilter && ext !== extFilter) continue;
        try {
          const stat = fs.statSync(fullPath);
          const segments = relPath.split('/');
          items.push({
            id: Buffer.from(relPath).toString('base64url'),
            name: entry.name,
            cameraName: segments[0] || 'Umum',
            dateFolder: segments.length >= 3 ? segments[1] : stat.mtime.toISOString().slice(0, 10),
            relativePath: relPath,
            size: stat.size,
            mtime: stat.mtime.toISOString(),
            type: ext === '.mp4' ? 'video' : 'snapshot',
          });
        } catch {}
      }
    }
  };

  walk(rootDir);
  items.sort((a, b) => (a.mtime < b.mtime ? 1 : -1));
  return items;
}

export function resolveSafeMediaPath(rootDir, relativePath) {
  const normalized = path.normalize(String(relativePath || '')).replace(/^(\.\.(\/|\\|$))+/, '');
  const resolved = path.resolve(rootDir, normalized);
  const rootResolved = path.resolve(rootDir);
  if (!resolved.startsWith(rootResolved)) {
    return null;
  }
  return resolved;
}
