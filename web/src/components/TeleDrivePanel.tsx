import { useEffect, useState } from 'react';
import {
  CheckCircle2,
  CloudUpload,
  Film,
  FolderSync,
  HardDrive,
  Image as ImageIcon,
  Play,
  RefreshCw,
  Send,
  X,
} from 'lucide-react';
import { MagicCard } from '@/components/ui/magic-card';
import { NumberTicker } from '@/components/ui/number-ticker';
import { ShimmerButton } from '@/components/ui/shimmer-button';
import {
  apiFetch,
  formatBytes,
  withPinQuery,
  type MediaFileItem,
  type TeleDriveStatus,
} from '@/lib/api';
import { cn } from '@/lib/utils';

export function TeleDrivePanel() {
  const [status, setStatus] = useState<TeleDriveStatus | null>(null);
  const [mediaType, setMediaType] = useState<'video' | 'snapshot'>('video');
  const [items, setItems] = useState<MediaFileItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [preview, setPreview] = useState<MediaFileItem | null>(null);

  const [botToken, setBotToken] = useState('');
  const [chatId, setChatId] = useState('');
  const [autoPrune, setAutoPrune] = useState(true);
  const [savingBot, setSavingBot] = useState(false);
  const [botNotice, setBotNotice] = useState<string | null>(null);

  const loadAll = async () => {
    setLoading(true);
    try {
      const [st, list] = await Promise.all([
        apiFetch<TeleDriveStatus>('/api/teledrive/status'),
        apiFetch<{ items: MediaFileItem[] }>(`/api/recordings?type=${mediaType}`),
      ]);
      setStatus(st);
      setItems(list.items || []);
      if (st.telegramCloud?.chatId && !chatId) {
        setChatId(st.telegramCloud.chatId);
      }
      if (typeof st.telegramCloud?.autoDeleteLocal === 'boolean') {
        setAutoPrune(st.telegramCloud.autoDeleteLocal);
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAll();
  }, [mediaType]);

  const handleSaveAndTestBot = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingBot(true);
    setBotNotice(null);
    try {
      await apiFetch('/api/settings', {
        method: 'POST',
        body: JSON.stringify({
          ...(botToken.trim() ? { telegramBotToken: botToken.trim() } : {}),
          telegramChatId: chatId.trim(),
          cloudAutoPrune: autoPrune,
        }),
      });
      await apiFetch('/api/cloud/test', { method: 'POST' });
      setBotToken('');
      setBotNotice('Berhasil! Pesan tes terkirim ke channel Telegram / TeleDrive Cloud Anda.');
      loadAll();
    } catch (err) {
      setBotNotice(err instanceof Error ? err.message : 'Gagal menghubungkan Telegram Cloud');
    } finally {
      setSavingBot(false);
    }
  };

  const getMediaSrc = (item: MediaFileItem) => {
    if (item.storage === 'telegram_cloud') {
      return withPinQuery(`/api/cloud/media/${encodeURIComponent(item.relativePath)}`);
    }
    return withPinQuery(`/api/media/${item.type}/${item.relativePath}`);
  };

  return (
    <div className="space-y-5">
      {/* TeleDrive Sync Status Cards */}
      <div className="grid grid-cols-1 gap-3.5 md:grid-cols-3">
        <MagicCard className="p-4">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-zinc-400">Auto-Upload Cloud 24 Jam</span>
            <CloudUpload className="h-4 w-4 text-emerald-400" />
          </div>
          <div className="mt-2 flex items-center gap-2">
            <span
              className={cn(
                'inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold',
                status?.telegramCloud?.configured
                  ? 'bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/40'
                  : 'bg-amber-500/15 text-amber-300 ring-1 ring-amber-500/35'
              )}
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              {status?.telegramCloud?.configured
                ? `Cloud Aktif (${status.telegramCloud.uploadedCount} file)`
                : status?.running
                ? 'TeleDrive Desktop Aktif'
                : 'Belum Konfigurasi Bot Cloud'}
            </span>
          </div>
          <p className="mt-2 truncate font-mono text-[11px] text-zinc-500">
            {status?.telegramCloud?.configured
              ? `Channel: ${status.telegramCloud.chatId}`
              : 'Isi Bot Token & Chat ID di bawah agar upload otomatis tanpa laptop'}
          </p>
        </MagicCard>

        <MagicCard className="p-4">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-zinc-400">Klip Video & Snapshot</span>
            <FolderSync className="h-4 w-4 text-cyan-400" />
          </div>
          <div className="mt-2 flex items-baseline gap-3">
            <div className="text-2xl font-bold text-zinc-100">
              <NumberTicker value={(status?.videoCount || 0) + (status?.telegramCloud?.uploadedCount || 0)} />
              <span className="ml-1 text-xs font-normal text-zinc-400">Arsip</span>
            </div>
            <div className="text-2xl font-bold text-zinc-100">
              <NumberTicker value={status?.snapshotCount || 0} />
              <span className="ml-1 text-xs font-normal text-zinc-400">JPG</span>
            </div>
          </div>
          <p className="mt-1 text-[11px] text-zinc-500">Tersimpan otomatis di Telegram / TeleDrive Cloud</p>
        </MagicCard>

        <MagicCard className="p-4">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-zinc-400">Cache Penyimpanan Lokal</span>
            <HardDrive className="h-4 w-4 text-zinc-400" />
          </div>
          <div className="mt-2 font-mono text-2xl font-bold text-zinc-100 tabular-nums">
            {formatBytes(status?.totalBytes || 0)}
          </div>
          <p className="mt-1 truncate font-mono text-[11px] text-zinc-500" title={status?.videosDir}>
            {status?.videosDir || '/app/storage/videos'}
          </p>
        </MagicCard>
      </div>

      {/* Direct Telegram Cloud Auto-Upload Form (No Laptop Needed) */}
      <MagicCard className="p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-zinc-100">
              Auto-Save Cloud ke Channel TeleDrive (Tanpa Upload dari Laptop)
            </h3>
            <p className="mt-0.5 text-xs text-zinc-400">
              Masukkan Token Bot dari <span className="font-mono text-zinc-200">@BotFather</span> dan ID Channel Telegram TeleDrive Anda (jadikan bot sebagai admin channel). Setiap klip rekaman & snapshot otomatis langsung tersimpan ke cloud 24 jam.
            </p>
          </div>
        </div>

        <form onSubmit={handleSaveAndTestBot} className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs font-medium text-zinc-400">Telegram Bot Token</label>
            <input
              type="password"
              placeholder={status?.telegramCloud?.configured ? 'Token tersimpan (isi untuk ganti)' : '123456:ABC-DEF...'}
              value={botToken}
              onChange={(e) => setBotToken(e.target.value)}
              className="w-full rounded-xl border border-white/[0.08] bg-zinc-950 px-3.5 py-2 font-mono text-xs text-zinc-100 placeholder:text-zinc-600 focus:border-emerald-500/60 focus:outline-none"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-zinc-400">Channel / Chat ID TeleDrive</label>
            <input
              type="text"
              required
              placeholder="Contoh: -1001234567890"
              value={chatId}
              onChange={(e) => setChatId(e.target.value)}
              className="w-full rounded-xl border border-white/[0.08] bg-zinc-950 px-3.5 py-2 font-mono text-xs text-zinc-100 placeholder:text-zinc-600 focus:border-emerald-500/60 focus:outline-none"
            />
          </div>

          <div className="flex items-center justify-between rounded-xl border border-white/[0.08] bg-zinc-950/70 px-3.5 py-2 sm:col-span-2">
            <span className="text-xs text-zinc-300">
              Otomatis hapus file sementara di server setelah sukses terunggah ke Telegram Cloud (hemat ruang disk)
            </span>
            <input
              type="checkbox"
              checked={autoPrune}
              onChange={(e) => setAutoPrune(e.target.checked)}
              className="h-4 w-4 accent-emerald-500"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 sm:col-span-2">
            {botNotice ? (
              <span className="text-xs text-emerald-300">{botNotice}</span>
            ) : (
              <span className="text-xs text-zinc-500">Rekaman dipecah per 3 menit (&lt;48 MB) agar upload instan.</span>
            )}
            <ShimmerButton type="submit" disabled={savingBot}>
              <Send className="h-3.5 w-3.5" />
              {savingBot ? 'Menguji...' : 'Simpan & Tes Cloud'}
            </ShimmerButton>
          </div>
        </form>
      </MagicCard>

      {/* Media Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-xl border border-white/[0.08] bg-[#111114] p-1">
          <button
            type="button"
            onClick={() => setMediaType('video')}
            className={cn(
              'inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition',
              mediaType === 'video' ? 'bg-zinc-800 text-white' : 'text-zinc-400 hover:text-zinc-200'
            )}
          >
            <Film className="h-3.5 w-3.5" />
            Rekaman Video (MP4)
          </button>
          <button
            type="button"
            onClick={() => setMediaType('snapshot')}
            className={cn(
              'inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition',
              mediaType === 'snapshot' ? 'bg-zinc-800 text-white' : 'text-zinc-400 hover:text-zinc-200'
            )}
          >
            <ImageIcon className="h-3.5 w-3.5" />
            Snapshot (JPG)
          </button>
        </div>

        <button
          type="button"
          onClick={loadAll}
          className="inline-flex items-center gap-1.5 rounded-xl border border-white/[0.08] bg-[#111114] px-3 py-1.5 text-xs font-medium text-zinc-300 hover:bg-zinc-900"
        >
          <RefreshCw className={cn('h-3.5 w-3.5', loading && 'animate-spin')} />
          Muat Ulang
        </button>
      </div>

      {/* Media List / Grid */}
      {items.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-white/[0.1] bg-[#111114]/60 py-14 text-center">
          <p className="text-sm font-medium text-zinc-300">
            Belum ada {mediaType === 'video' ? 'rekaman video' : 'snapshot'} tersimpan.
          </p>
          <p className="mt-1 text-xs text-zinc-500">
            Saat kamera aktif dan mode Rekam 24 Jam menyala, file otomatis muncul di sini dan langsung naik ke TeleDrive Cloud.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {items.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setPreview(item)}
              className="group flex items-center gap-3 rounded-xl border border-white/[0.08] bg-[#111114] p-3 text-left transition hover:border-emerald-500/40"
            >
              {item.type === 'snapshot' ? (
                <img
                  src={getMediaSrc(item)}
                  alt={item.name}
                  className="h-14 w-20 shrink-0 rounded-lg object-cover"
                />
              ) : (
                <div className="flex h-14 w-20 shrink-0 items-center justify-center rounded-lg bg-zinc-900 text-emerald-400 group-hover:bg-emerald-500/15">
                  <Play className="h-5 w-5" />
                </div>
              )}
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                  <span className="truncate text-sm font-semibold text-zinc-100">{item.cameraName}</span>
                  {item.storage === 'telegram_cloud' && (
                    <span className="shrink-0 rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-300">
                      CLOUD
                    </span>
                  )}
                </div>
                <div className="truncate font-mono text-[11px] text-zinc-400">
                  {item.dateFolder} • {item.name}
                </div>
                <div className="mt-0.5 font-mono text-[11px] text-zinc-500">
                  {formatBytes(item.size)}
                </div>
              </div>
            </button>
          ))}
        </div>
      )}

      {/* Playback / Lightbox Modal */}
      {preview && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-4 backdrop-blur-sm">
          <div className="w-full max-w-4xl overflow-hidden rounded-2xl border border-white/[0.12] bg-[#111114]">
            <div className="flex items-center justify-between border-b border-white/[0.08] px-4 py-3">
              <div>
                <div className="text-sm font-semibold text-zinc-100">{preview.cameraName}</div>
                <div className="font-mono text-xs text-zinc-400">
                  {preview.dateFolder} • {preview.name} ({formatBytes(preview.size)})
                </div>
              </div>
              <button
                type="button"
                onClick={() => setPreview(null)}
                className="rounded-lg border border-white/[0.08] bg-zinc-900 p-1.5 text-zinc-300 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="bg-black">
              {preview.type === 'video' ? (
                <video src={getMediaSrc(preview)} controls autoPlay className="max-h-[75vh] w-full" />
              ) : (
                <img
                  src={getMediaSrc(preview)}
                  alt={preview.name}
                  className="mx-auto max-h-[75vh] object-contain"
                />
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
