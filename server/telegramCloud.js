import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CLOUD_INDEX_FILE = path.resolve(__dirname, '../data/cloud-index.json');
const MAX_BOT_UPLOAD_BYTES = 48 * 1024 * 1024; // 48 MB safe limit for standard Telegram Bot API

export function loadCloudIndex() {
  try {
    if (!fs.existsSync(CLOUD_INDEX_FILE)) return [];
    const raw = fs.readFileSync(CLOUD_INDEX_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveCloudIndex(items) {
  fs.mkdirSync(path.dirname(CLOUD_INDEX_FILE), { recursive: true });
  fs.writeFileSync(CLOUD_INDEX_FILE, JSON.stringify(items.slice(0, 500), null, 2), 'utf8');
}

export function getTelegramConfig(settings = {}) {
  const botToken = (process.env.TELEGRAM_BOT_TOKEN || settings.telegramBotToken || '').trim();
  const chatId = (process.env.TELEGRAM_CHAT_ID || settings.telegramChatId || '').trim();
  const autoDeleteLocal =
    process.env.CLOUD_AUTO_PRUNE === 'true' || Boolean(settings.cloudAutoPrune);
  return {
    configured: Boolean(botToken && chatId),
    botToken,
    chatId,
    autoDeleteLocal,
  };
}

export async function testTelegramConnection(settings) {
  const { configured, botToken, chatId } = getTelegramConfig(settings);
  if (!configured) {
    throw new Error('Bot Token dan Chat/Channel ID Telegram belum diisi.');
  }

  const res = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      chat_id: chatId,
      text: '✅ CamDrive 24/7 Cloud terhubung! Rekaman CCTV & snapshot otomatis akan tersimpan di channel ini.',
    }),
    signal: AbortSignal.timeout(10000),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.ok) {
    throw new Error(data.description || `Telegram API HTTP ${res.status}`);
  }
  return { ok: true, messageId: data.result?.message_id };
}

export async function uploadMediaToTelegram({ filePath, cameraName, type, settings }) {
  const { configured, botToken, chatId, autoDeleteLocal } = getTelegramConfig(settings);
  if (!configured) return { skipped: true, reason: 'not_configured' };
  if (!fs.existsSync(filePath)) return { skipped: true, reason: 'missing_file' };

  const stat = fs.statSync(filePath);
  if (stat.size === 0) return { skipped: true, reason: 'empty_file' };
  if (stat.size > MAX_BOT_UPLOAD_BYTES) {
    return { skipped: true, reason: 'file_too_large_for_bot_api' };
  }

  const fileName = path.basename(filePath);
  const fileBytes = fs.readFileSync(filePath);
  const form = new FormData();
  form.append('chat_id', chatId);

  const stamp = new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' });
  const caption = `📹 ${cameraName} • ${type === 'snapshot' ? 'Snapshot' : 'Rekaman 24J'}\n🕒 ${stamp}\n📄 ${fileName}`;
  form.append('caption', caption);

  const isPhoto = type === 'snapshot';
  const endpoint = isPhoto ? 'sendPhoto' : 'sendVideo';
  const fieldName = isPhoto ? 'photo' : 'video';
  const mime = isPhoto ? 'image/jpeg' : 'video/mp4';

  form.append(fieldName, new Blob([fileBytes], { type: mime }), fileName);
  if (!isPhoto) {
    form.append('supports_streaming', 'true');
  }

  const res = await fetch(`https://api.telegram.org/bot${botToken}/${endpoint}`, {
    method: 'POST',
    body: form,
    signal: AbortSignal.timeout(60000),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.ok) {
    throw new Error(data.description || `Telegram upload HTTP ${res.status}`);
  }

  const msg = data.result || {};
  const fileId = isPhoto
    ? msg.photo?.[msg.photo.length - 1]?.file_id || null
    : msg.video?.file_id || msg.document?.file_id || null;

  const entry = {
    id: `tg-${msg.message_id || Date.now()}`,
    messageId: msg.message_id || null,
    fileId,
    name: fileName,
    cameraName,
    type: isPhoto ? 'snapshot' : 'video',
    size: stat.size,
    uploadedAt: new Date().toISOString(),
  };

  const index = loadCloudIndex();
  index.unshift(entry);
  saveCloudIndex(index);

  if (autoDeleteLocal) {
    try { fs.unlinkSync(filePath); } catch {}
  }

  console.log(`[TelegramCloud] Uploaded ${fileName} (${cameraName}) -> msg #${entry.messageId}`);
  return { ok: true, entry };
}

export async function fetchTelegramFileStream(fileId, settings) {
  const { configured, botToken } = getTelegramConfig(settings);
  if (!configured) throw new Error('Telegram Cloud belum dikonfigurasi');

  const metaRes = await fetch(
    `https://api.telegram.org/bot${botToken}/getFile?file_id=${encodeURIComponent(fileId)}`,
    { signal: AbortSignal.timeout(10000) }
  );
  const meta = await metaRes.json().catch(() => ({}));
  if (!metaRes.ok || !meta.ok || !meta.result?.file_path) {
    throw new Error(meta.description || 'File tidak ditemukan di Telegram Cloud');
  }

  const fileUrl = `https://api.telegram.org/file/bot${botToken}/${meta.result.file_path}`;
  return fetch(fileUrl, { signal: AbortSignal.timeout(30000) });
}
