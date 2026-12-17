import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { exec } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import express from 'express';
import cors from 'cors';
import { loadConfig, saveConfig, createCameraRecord } from './store.js';
import { discoverV380Cameras, getCurrentWifiInfo } from './v380Discovery.js';
import { CameraManager } from './cameraManager.js';
import { getTeleDriveStatus, listMediaFiles, resolveSafeMediaPath } from './teledriveSync.js';
import {
  fetchTelegramFileStream,
  getTelegramConfig,
  loadCloudIndex,
  testTelegramConnection,
  uploadMediaToTelegram,
} from './telegramCloud.js';

const execAsync = promisify(exec);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WEB_DIST_DIR = path.resolve(__dirname, '../web/dist');

const config = loadConfig();
const manager = new CameraManager(config, saveConfig);
manager.startAll();

// Background 24/7 Cloud Uploader: watches for completed MP4 segments (>25s idle) and uploads to Telegram/TeleDrive Cloud
const uploadedPaths = new Set();
setInterval(async () => {
  const tg = getTelegramConfig(config.settings);
  if (!tg.configured) return;
  const videos = listMediaFiles(config.settings.videosDir, '.mp4');
  const now = Date.now();
  for (const item of videos) {
    const fullPath = resolveSafeMediaPath(config.settings.videosDir, item.relativePath);
    if (!fullPath || uploadedPaths.has(fullPath)) continue;
    const ageMs = now - new Date(item.mtime).getTime();
    if (ageMs < 25000) continue; // still being written by FFmpeg
    uploadedPaths.add(fullPath);
    try {
      await uploadMediaToTelegram({
        filePath: fullPath,
        cameraName: item.cameraName,
        type: 'video',
        settings: config.settings,
      });
    } catch (err) {
      uploadedPaths.delete(fullPath);
      console.error(`[TelegramCloud] Video upload gagal (${item.name}): ${err.message}`);
    }
  }
}, 20000);

const app = express();
app.use((req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, x-camdrive-pin');
  res.setHeader('Access-Control-Allow-Private-Network', 'true');
  if (req.method === 'OPTIONS') {
    return res.sendStatus(204);
  }
  return next();
});
app.use(cors());
app.use(express.json({ limit: '2mb' }));

// Optional PIN protection for remote 24/7 access
app.use('/api', (req, res, next) => {
  const pin = config.settings.remotePin;
  if (!pin) return next();
  if (req.path === '/auth/status' || req.path === '/auth/verify' || req.path === '/health') {
    return next();
  }
  const provided = req.headers['x-camdrive-pin'] || req.query.pin;
  if (provided === pin) return next();
  return res.status(401).json({ error: 'PIN akses diperlukan', pinRequired: true });
});

app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    uptimeSec: Math.floor(process.uptime()),
    hostname: os.hostname(),
    cloudMode: Boolean(process.env.SPACE_ID || process.env.CAMDRIVE_VIDEOS_DIR),
    time: new Date().toISOString(),
  });
});

app.get('/api/auth/status', (_req, res) => {
  res.json({ pinEnabled: Boolean(config.settings.remotePin) });
});

app.post('/api/auth/verify', (req, res) => {
  const { pin } = req.body || {};
  if (!config.settings.remotePin || pin === config.settings.remotePin) {
    return res.json({ ok: true });
  }
  return res.status(401).json({ ok: false, error: 'PIN salah' });
});

// Easy V380 Discovery (Wi-Fi LAN + Hotspot AP)
app.get('/api/discover', async (_req, res) => {
  try {
    const [devices, wifi] = await Promise.all([
      discoverV380Cameras({ timeoutMs: 2500, retries: 4 }),
      getCurrentWifiInfo(),
    ]);
    res.json({ devices, wifi });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/wifi', async (_req, res) => {
  const wifi = await getCurrentWifiInfo();
  res.json(wifi);
});

// Cameras CRUD & Live Control
app.get('/api/cameras', (_req, res) => {
  res.json({ cameras: manager.listCameras() });
});

app.post('/api/cameras', (req, res) => {
  try {
    const body = req.body || {};
    if (!body.deviceId && body.source !== 'rtsp') {
      return res.status(400).json({ error: 'Device ID kamera V380 wajib diisi.' });
    }
    const cam = createCameraRecord(body);
    const saved = manager.addOrUpdateCamera(cam);
    res.status(201).json({ camera: saved });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.patch('/api/cameras/:id', (req, res) => {
  const idx = config.cameras.findIndex((c) => c.id === req.params.id);
  if (idx < 0) return res.status(404).json({ error: 'Kamera tidak ditemukan' });
  const patch = req.body || {};
  const updated = {
    ...config.cameras[idx],
    ...(typeof patch.name === 'string' && patch.name.trim() ? { name: patch.name.trim() } : {}),
    ...(typeof patch.username === 'string' ? { username: patch.username.trim() || 'admin' } : {}),
    ...(typeof patch.password === 'string' ? { password: patch.password } : {}),
    ...(typeof patch.ip === 'string' ? { ip: patch.ip.trim() } : {}),
    ...(typeof patch.source === 'string' ? { source: patch.source } : {}),
  };
  config.cameras[idx] = updated;
  saveConfig(config);
  manager.startCamera(updated);
  res.json({ camera: manager.getWorker(updated.id)?.toPublicJSON() });
});

app.delete('/api/cameras/:id', (req, res) => {
  manager.removeCamera(req.params.id);
  res.json({ ok: true });
});

app.post('/api/cameras/:id/reconnect', (req, res) => {
  const cam = config.cameras.find((c) => c.id === req.params.id);
  if (!cam) return res.status(404).json({ error: 'Kamera tidak ditemukan' });
  manager.startCamera(cam);
  res.json({ ok: true });
});

app.post('/api/cameras/:id/recording', (req, res) => {
  const worker = manager.getWorker(req.params.id);
  if (!worker) return res.status(404).json({ error: 'Kamera tidak ditemukan' });
  const enabled = Boolean(req.body?.enabled);
  worker.setRecording(enabled);
  saveConfig(config);
  res.json({ ok: true, record24x7: enabled });
});

app.post('/api/cameras/:id/control', (req, res) => {
  const worker = manager.getWorker(req.params.id);
  if (!worker) return res.status(404).json({ error: 'Kamera tidak ditemukan' });
  const { action, value } = req.body || {};
  const ok = worker.control(action, value);
  res.json({ ok, action, value });
});

app.get('/api/cameras/:id/mjpeg', (req, res) => {
  const worker = manager.getWorker(req.params.id);
  if (!worker) return res.status(404).end();
  worker.attachMjpegClient(req, res);
});

app.get('/api/cameras/:id/snapshot.jpg', (req, res) => {
  const worker = manager.getWorker(req.params.id);
  if (!worker || !worker.latestJpeg) return res.status(404).json({ error: 'Belum ada frame' });
  res.setHeader('Content-Type', 'image/jpeg');
  res.setHeader('Cache-Control', 'no-store');
  res.send(worker.latestJpeg);
});

app.post('/api/cameras/:id/snapshot', (req, res) => {
  const worker = manager.getWorker(req.params.id);
  if (!worker) return res.status(404).json({ error: 'Kamera tidak ditemukan' });
  try {
    const info = worker.saveSnapshot();
    res.json({ ok: true, snapshot: info });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// TeleDrive Cloud & Telegram Direct Auto-Upload
app.get('/api/teledrive/status', async (_req, res) => {
  const status = await getTeleDriveStatus(config.settings);
  const tg = getTelegramConfig(config.settings);
  const cloudItems = loadCloudIndex();
  res.json({
    ...status,
    telegramCloud: {
      configured: tg.configured,
      chatId: tg.chatId,
      autoDeleteLocal: tg.autoDeleteLocal,
      uploadedCount: cloudItems.length,
    },
  });
});

app.post('/api/cloud/test', async (_req, res) => {
  try {
    const result = await testTelegramConnection(config.settings);
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.get('/api/recordings', (req, res) => {
  const type = req.query.type === 'snapshot' ? 'snapshot' : 'video';
  const cameraFilter = String(req.query.camera || '').trim();
  const rootDir = type === 'snapshot' ? config.settings.picturesDir : config.settings.videosDir;
  const ext = type === 'snapshot' ? '.jpg' : '.mp4';

  const localItems = listMediaFiles(rootDir, ext).map((item) => ({
    ...item,
    storage: 'local',
  }));

  const cloudItems = loadCloudIndex()
    .filter((c) => c.type === type && c.fileId)
    .map((c) => ({
      id: c.id,
      name: c.name,
      cameraName: c.cameraName,
      dateFolder: String(c.uploadedAt || '').slice(0, 10),
      relativePath: c.fileId,
      size: c.size,
      mtime: c.uploadedAt,
      type: c.type,
      storage: 'telegram_cloud',
    }));

  let merged = [...localItems, ...cloudItems];
  if (cameraFilter) {
    merged = merged.filter((item) => item.cameraName === cameraFilter);
  }
  merged.sort((a, b) => (a.mtime < b.mtime ? 1 : -1));
  res.json({ items: merged.slice(0, 200) });
});

app.get('/api/cloud/media/:fileId', async (req, res) => {
  try {
    const upstream = await fetchTelegramFileStream(req.params.fileId, config.settings);
    if (!upstream.ok || !upstream.body) {
      return res.status(404).json({ error: 'Gagal mengambil media dari Telegram Cloud' });
    }
    const contentType = upstream.headers.get('content-type') || 'application/octet-stream';
    res.setHeader('Content-Type', contentType);
    const reader = upstream.body.getReader();
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      res.write(Buffer.from(value));
    }
    res.end();
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/media/:type/{*filepath}', (req, res) => {
  const type = req.params.type === 'snapshot' ? 'snapshot' : 'video';
  const rawParam = req.params.filepath;
  const relPath = Array.isArray(rawParam) ? rawParam.join('/') : String(rawParam || '');
  const rootDir = type === 'snapshot' ? config.settings.picturesDir : config.settings.videosDir;
  const fullPath = resolveSafeMediaPath(rootDir, relPath);
  if (!fullPath || !fs.existsSync(fullPath)) {
    return res.status(404).json({ error: 'File tidak ditemukan' });
  }
  res.sendFile(fullPath);
});

// 24/7 Remote Access (Tailscale Funnel + Cloud + LAN info) & Settings
app.get('/api/remote', async (_req, res) => {
  const port = Number(process.env.PORT || config.settings.port || 3800);
  const wifi = await getCurrentWifiInfo();
  let funnelUrl = null;
  let tailscaleStatus = 'unknown';

  if (process.env.SPACE_HOST) {
    funnelUrl = `https://${process.env.SPACE_HOST}`;
    tailscaleStatus = 'active';
  } else {
    try {
      const { stdout } = await execAsync('tailscale funnel status', { timeout: 3000 });
      const urlMatch = stdout.match(/https:\/\/[^\s]+/);
      if (urlMatch) {
        funnelUrl = urlMatch[0].trim();
        tailscaleStatus = 'active';
      } else {
        tailscaleStatus = 'inactive';
      }
    } catch {
      tailscaleStatus = 'unavailable';
    }
  }

  res.json({
    port,
    localUrl: `http://localhost:${port}`,
    lanUrls: wifi.localIps.map((i) => `http://${i.ip}:${port}`),
    funnelUrl,
    tailscaleStatus,
    pinEnabled: Boolean(config.settings.remotePin),
    uptimeSec: Math.floor(process.uptime()),
  });
});

app.post('/api/settings', (req, res) => {
  const {
    remotePin,
    segmentSeconds,
    autoRecord24x7,
    telegramBotToken,
    telegramChatId,
    cloudAutoPrune,
  } = req.body || {};
  if (typeof remotePin === 'string') config.settings.remotePin = remotePin.trim();
  if (Number.isFinite(Number(segmentSeconds))) {
    config.settings.segmentSeconds = Math.max(30, Math.min(3600, Number(segmentSeconds)));
  }
  if (typeof autoRecord24x7 === 'boolean') {
    config.settings.autoRecord24x7 = autoRecord24x7;
  }
  if (typeof telegramBotToken === 'string' && telegramBotToken.trim()) {
    config.settings.telegramBotToken = telegramBotToken.trim();
  }
  if (typeof telegramChatId === 'string') {
    config.settings.telegramChatId = telegramChatId.trim();
  }
  if (typeof cloudAutoPrune === 'boolean') {
    config.settings.cloudAutoPrune = cloudAutoPrune;
  }
  saveConfig(config);
  res.json({
    ok: true,
    settings: {
      ...config.settings,
      remotePin: config.settings.remotePin ? '••••' : '',
      telegramBotToken: config.settings.telegramBotToken ? '••••' : '',
    },
  });
});

// Serve built React + Magic UI app
if (fs.existsSync(WEB_DIST_DIR)) {
  app.use(express.static(WEB_DIST_DIR));
  app.use((req, res, next) => {
    if (req.method !== 'GET' || req.path.startsWith('/api')) return next();
    res.sendFile(path.join(WEB_DIST_DIR, 'index.html'));
  });
}

const PORT = Number(process.env.PORT || config.settings.port || 3800);
const server = app.listen(PORT, '0.0.0.0', () => {
  console.log(`[CamDrive] Server V380 NVR 24/7 aktif di port ${PORT}`);
});

process.on('SIGINT', () => {
  manager.shutdown();
  server.close(() => process.exit(0));
});
process.on('SIGTERM', () => {
  manager.shutdown();
  server.close(() => process.exit(0));
});
