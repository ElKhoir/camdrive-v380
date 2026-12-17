import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = process.env.CAMDRIVE_DATA_DIR || path.resolve(__dirname, '../data');
const CONFIG_FILE = path.join(DATA_DIR, 'config.json');

const USER_HOME = os.homedir();
const DEFAULT_VIDEOS_DIR = process.env.CAMDRIVE_VIDEOS_DIR || path.join(USER_HOME, 'Videos', 'CamDrive');
const DEFAULT_PICTURES_DIR = process.env.CAMDRIVE_PICTURES_DIR || path.join(USER_HOME, 'Pictures', 'CamDrive');
const DEFAULT_TELEDRIVE_EXE = path.join(USER_HOME, 'AppData', 'Local', 'TeleDrive', 'TeleDrive.exe');

const DEFAULT_CONFIG = {
  cameras: [],
  settings: {
    port: Number(process.env.PORT || 3800),
    segmentSeconds: 180,
    autoRecord24x7: true,
    videosDir: DEFAULT_VIDEOS_DIR,
    picturesDir: DEFAULT_PICTURES_DIR,
    teledriveExe: DEFAULT_TELEDRIVE_EXE,
    remotePin: process.env.CAMDRIVE_PIN || '',
    telegramBotToken: process.env.TELEGRAM_BOT_TOKEN || '',
    telegramChatId: process.env.TELEGRAM_CHAT_ID || '',
    cloudAutoPrune: process.env.CLOUD_AUTO_PRUNE === 'true',
  },
};

function ensureDir(dirPath) {
  try {
    fs.mkdirSync(dirPath, { recursive: true });
    return true;
  } catch {
    return false;
  }
}

export function loadConfig() {
  ensureDir(DATA_DIR);
  if (!fs.existsSync(CONFIG_FILE)) {
    saveConfig(DEFAULT_CONFIG);
    return structuredClone(DEFAULT_CONFIG);
  }
  try {
    const raw = fs.readFileSync(CONFIG_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    return {
      cameras: Array.isArray(parsed.cameras) ? parsed.cameras : [],
      settings: {
        ...DEFAULT_CONFIG.settings,
        ...(parsed.settings || {}),
        videosDir: process.env.CAMDRIVE_VIDEOS_DIR || parsed.settings?.videosDir || DEFAULT_VIDEOS_DIR,
        picturesDir: process.env.CAMDRIVE_PICTURES_DIR || parsed.settings?.picturesDir || DEFAULT_PICTURES_DIR,
      },
    };
  } catch {
    return structuredClone(DEFAULT_CONFIG);
  }
}

export function saveConfig(config) {
  ensureDir(DATA_DIR);
  fs.writeFileSync(CONFIG_FILE, JSON.stringify(config, null, 2), 'utf8');
}

export function createCameraRecord(input) {
  return {
    id: input.id || `cam-${crypto.randomBytes(4).toString('hex')}`,
    name: String(input.name || `Kamera ${input.deviceId || 'V380'}`).trim(),
    deviceId: String(input.deviceId || '').trim(),
    ip: String(input.ip || '').trim(),
    port: Number(input.port || 8800),
    username: String(input.username || 'admin').trim(),
    password: String(input.password || ''),
    mac: String(input.mac || '').trim(),
    source: ['lan', 'cloud', 'hotspot', 'rtsp'].includes(input.source) ? input.source : 'lan',
    rtspUrl: String(input.rtspUrl || '').trim(),
    quality: input.quality === 'sd' ? 'sd' : 'hd',
    record24x7: input.record24x7 !== false,
    enabled: input.enabled !== false,
    createdAt: new Date().toISOString(),
  };
}
