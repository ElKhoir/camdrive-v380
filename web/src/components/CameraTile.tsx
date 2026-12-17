import { useState } from 'react';
import {
  Camera,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  CircleDot,
  FlipVertical2,
  Lightbulb,
  Maximize2,
  Moon,
  RefreshCw,
  ShieldAlert,
  SlidersHorizontal,
  Sun,
  Trash2,
  Wifi,
} from 'lucide-react';
import { BorderBeam } from '@/components/ui/border-beam';
import { apiFetch, withPinQuery, type CameraItem } from '@/lib/api';
import { cn } from '@/lib/utils';

interface CameraTileProps {
  camera: CameraItem;
  focused?: boolean;
  onFocus: (cam: CameraItem) => void;
  onRefresh: () => void;
  onToast: (msg: string) => void;
}

export function CameraTile({ camera, focused, onFocus, onRefresh, onToast }: CameraTileProps) {
  const [showControls, setShowControls] = useState(Boolean(focused));
  const [busy, setBusy] = useState<string | null>(null);
  const [streamKey, setStreamKey] = useState(0);
  const [inlinePw, setInlinePw] = useState('');
  const [savingPw, setSavingPw] = useState(false);

  const isOnline = camera.status?.state === 'online';
  const isRecording = camera.status?.recording;
  const needsPassword = !isOnline && /password/i.test(camera.status?.message || '');

  const handleSavePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingPw(true);
    try {
      await apiFetch(`/api/cameras/${camera.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ password: inlinePw }),
      });
      setInlinePw('');
      setStreamKey((k) => k + 1);
      onToast(`Password ${camera.name} diperbarui, menyambungkan...`);
      onRefresh();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal memperbarui password');
    } finally {
      setSavingPw(false);
    }
  };

  const sendControl = async (action: string, value: string | number, label: string) => {
    setBusy(`${action}-${value}`);
    try {
      await apiFetch(`/api/cameras/${camera.id}/control`, {
        method: 'POST',
        body: JSON.stringify({ action, value }),
      });
      onToast(`${camera.name}: ${label}`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal mengirim perintah');
    } finally {
      setBusy(null);
    }
  };

  const handleSnapshot = async () => {
    setBusy('snapshot');
    try {
      const res = await apiFetch<{ snapshot: { filename: string } }>(`/api/cameras/${camera.id}/snapshot`, {
        method: 'POST',
      });
      onToast(`Snapshot tersimpan ke TeleDrive (${res.snapshot.filename})`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal mengambil snapshot');
    } finally {
      setBusy(null);
    }
  };

  const toggleRecording = async () => {
    setBusy('rec');
    try {
      const next = !camera.record24x7;
      await apiFetch(`/api/cameras/${camera.id}/recording`, {
        method: 'POST',
        body: JSON.stringify({ enabled: next }),
      });
      onToast(next ? `${camera.name}: Rekam 24 Jam ke TeleDrive aktif` : `${camera.name}: Perekaman dijeda`);
      onRefresh();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal mengubah status rekam');
    } finally {
      setBusy(null);
    }
  };

  const handleReconnect = async () => {
    setBusy('reconnect');
    try {
      await apiFetch(`/api/cameras/${camera.id}/reconnect`, { method: 'POST' });
      setStreamKey((k) => k + 1);
      onToast(`${camera.name}: Menyambung ulang...`);
      onRefresh();
    } finally {
      setBusy(null);
    }
  };

  const handleDelete = async () => {
    if (!window.confirm(`Hapus kamera "${camera.name}" dari CamDrive?`)) return;
    await apiFetch(`/api/cameras/${camera.id}`, { method: 'DELETE' });
    onToast(`Kamera ${camera.name} dihapus`);
    onRefresh();
  };

  const mjpegUrl = withPinQuery(`/api/cameras/${camera.id}/mjpeg?k=${streamKey}`);

  return (
    <div
      className={cn(
        'group relative flex flex-col overflow-hidden rounded-2xl border bg-[#111114] transition-colors',
        isRecording ? 'border-emerald-500/30' : 'border-white/[0.08]'
      )}
    >
      {isOnline && (
        <BorderBeam
          size={110}
          duration={9}
          colorFrom={isRecording ? '#ef4444' : '#10b981'}
          colorTo="#06b6d4"
          borderWidth={1.25}
        />
      )}

      {/* Video Surface */}
      <div className="relative aspect-video w-full overflow-hidden bg-black">
        {isOnline ? (
          <img
            src={mjpegUrl}
            alt={camera.name}
            className="h-full w-full object-cover"
          />
        ) : (
          <div className="flex h-full w-full flex-col items-center justify-center gap-2.5 bg-zinc-950/90 px-4 text-center">
            <Wifi className="h-6 w-6 animate-pulse text-zinc-600" />
            <p className="max-w-xs text-xs font-medium text-zinc-200">
              {camera.status?.message || 'Menghubungkan...'}
            </p>
            <p className="font-mono text-[11px] text-zinc-500">
              ID {camera.deviceId || 'RTSP'} • {camera.source.toUpperCase()}
              {camera.ip ? ` (${camera.ip})` : ''}
            </p>
            {needsPassword && (
              <form
                onSubmit={handleSavePassword}
                className="mt-1 flex w-full max-w-xs items-center gap-1.5"
              >
                <input
                  type="password"
                  required
                  placeholder="Masukkan password kamera V380..."
                  value={inlinePw}
                  onChange={(e) => setInlinePw(e.target.value)}
                  className="min-w-0 flex-1 rounded-lg border border-emerald-500/40 bg-zinc-900 px-2.5 py-1.5 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-emerald-400 focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={savingPw}
                  className="shrink-0 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
                >
                  {savingPw ? '...' : 'Buka'}
                </button>
              </form>
            )}
          </div>
        )}

        {/* Top Telemetry Overlay */}
        <div className="pointer-events-none absolute inset-x-0 top-0 flex items-center justify-between bg-gradient-to-b from-black/80 via-black/35 to-transparent px-3 py-2.5">
          <div className="flex items-center gap-2">
            <span
              className={cn(
                'inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-semibold tracking-wide backdrop-blur-md',
                isOnline
                  ? 'bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-500/40'
                  : 'bg-amber-500/15 text-amber-300 ring-1 ring-amber-500/30'
              )}
            >
              <span
                className={cn(
                  'h-1.5 w-1.5 rounded-full',
                  isOnline ? 'animate-pulse bg-emerald-400' : 'bg-amber-400'
                )}
              />
              {isOnline ? 'LIVE' : 'SYNC'}
            </span>

            {isRecording && (
              <span className="inline-flex items-center gap-1 rounded-full bg-red-500/20 px-2 py-0.5 text-[11px] font-semibold text-red-300 ring-1 ring-red-500/40 backdrop-blur-md">
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-red-500" />
                REC 24J
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5 font-mono text-[11px] text-zinc-300">
            {isOnline && (
              <span className="rounded bg-black/55 px-1.5 py-0.5 tabular-nums backdrop-blur-md">
                {camera.status.fps} FPS
              </span>
            )}
            <span className="rounded bg-black/55 px-1.5 py-0.5 uppercase backdrop-blur-md">
              {camera.source}
            </span>
          </div>
        </div>
      </div>

      {/* Bottom Control Bar */}
      <div className="flex items-center justify-between gap-2 border-t border-white/[0.06] px-3.5 py-2.5">
        <div className="min-w-0">
          <h3 className="truncate text-sm font-semibold text-zinc-100">{camera.name}</h3>
          <p className="truncate font-mono text-[11px] text-zinc-500">
            ID {camera.deviceId || 'RTSP'} {camera.ip ? `• ${camera.ip}` : '• Cloud Relay'}
          </p>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={handleSnapshot}
            disabled={!isOnline || busy === 'snapshot'}
            title="Ambil Snapshot ke TeleDrive"
            className="rounded-lg border border-white/[0.08] bg-zinc-900 p-2 text-zinc-300 transition hover:bg-zinc-800 hover:text-white disabled:opacity-40"
          >
            <Camera className="h-4 w-4" />
          </button>

          <button
            type="button"
            onClick={toggleRecording}
            disabled={busy === 'rec'}
            title={camera.record24x7 ? 'Jeda Rekam 24 Jam' : 'Aktifkan Rekam 24 Jam ke TeleDrive'}
            className={cn(
              'rounded-lg border p-2 transition',
              camera.record24x7
                ? 'border-red-500/40 bg-red-500/15 text-red-400 hover:bg-red-500/25'
                : 'border-white/[0.08] bg-zinc-900 text-zinc-400 hover:bg-zinc-800 hover:text-white'
            )}
          >
            <CircleDot className="h-4 w-4" />
          </button>

          <button
            type="button"
            onClick={() => setShowControls((s) => !s)}
            title="Kontrol PTZ, Lampu & Sirine"
            className={cn(
              'rounded-lg border p-2 transition',
              showControls
                ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                : 'border-white/[0.08] bg-zinc-900 text-zinc-300 hover:bg-zinc-800 hover:text-white'
            )}
          >
            <SlidersHorizontal className="h-4 w-4" />
          </button>

          <button
            type="button"
            onClick={handleReconnect}
            title="Sambung Ulang"
            className="rounded-lg border border-white/[0.08] bg-zinc-900 p-2 text-zinc-300 transition hover:bg-zinc-800 hover:text-white"
          >
            <RefreshCw className={cn('h-4 w-4', busy === 'reconnect' && 'animate-spin')} />
          </button>

          {!focused && (
            <button
              type="button"
              onClick={() => onFocus(camera)}
              title="Mode Fokus"
              className="rounded-lg border border-white/[0.08] bg-zinc-900 p-2 text-zinc-300 transition hover:bg-zinc-800 hover:text-white"
            >
              <Maximize2 className="h-4 w-4" />
            </button>
          )}

          <button
            type="button"
            onClick={handleDelete}
            title="Hapus Kamera"
            className="rounded-lg border border-white/[0.08] bg-zinc-900 p-2 text-zinc-500 transition hover:border-red-500/30 hover:bg-red-500/15 hover:text-red-400"
          >
            <Trash2 className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Tactile PTZ & V380 Control Drawer */}
      {showControls && (
        <div className="grid grid-cols-1 gap-3 border-t border-white/[0.06] bg-zinc-950/80 p-3.5 sm:grid-cols-2">
          {/* PTZ D-Pad */}
          <div className="flex flex-col items-center justify-center rounded-xl border border-white/[0.06] bg-[#111114] p-2.5">
            <span className="mb-1.5 text-[11px] font-medium uppercase tracking-wider text-zinc-500">
              Gerak Kamera (PTZ)
            </span>
            <div className="grid grid-cols-3 gap-1.5">
              <div />
              <button
                type="button"
                onClick={() => sendControl('ptz', 'up', 'PTZ Atas')}
                className="flex h-9 w-9 items-center justify-center rounded-lg border border-white/[0.08] bg-zinc-900 text-zinc-200 hover:bg-zinc-800 active:scale-95"
              >
                <ChevronUp className="h-4 w-4" />
              </button>
              <div />
              <button
                type="button"
                onClick={() => sendControl('ptz', 'left', 'PTZ Kiri')}
                className="flex h-9 w-9 items-center justify-center rounded-lg border border-white/[0.08] bg-zinc-900 text-zinc-200 hover:bg-zinc-800 active:scale-95"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => sendControl('ptz', 'stop', 'PTZ Stop')}
                className="flex h-9 w-9 items-center justify-center rounded-lg border border-white/[0.08] bg-zinc-800 font-mono text-[10px] font-semibold text-zinc-300 hover:bg-zinc-700"
              >
                STOP
              </button>
              <button
                type="button"
                onClick={() => sendControl('ptz', 'right', 'PTZ Kanan')}
                className="flex h-9 w-9 items-center justify-center rounded-lg border border-white/[0.08] bg-zinc-900 text-zinc-200 hover:bg-zinc-800 active:scale-95"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
              <div />
              <button
                type="button"
                onClick={() => sendControl('ptz', 'down', 'PTZ Bawah')}
                className="flex h-9 w-9 items-center justify-center rounded-lg border border-white/[0.08] bg-zinc-900 text-zinc-200 hover:bg-zinc-800 active:scale-95"
              >
                <ChevronDown className="h-4 w-4" />
              </button>
              <div />
            </div>
          </div>

          {/* Light, Image Mode & Siren */}
          <div className="flex flex-col justify-between gap-2 rounded-xl border border-white/[0.06] bg-[#111114] p-2.5">
            <div>
              <span className="mb-1.5 block text-[11px] font-medium uppercase tracking-wider text-zinc-500">
                Lampu LED & Mode Gambar
              </span>
              <div className="grid grid-cols-3 gap-1.5">
                <button
                  type="button"
                  onClick={() => sendControl('light', 'on', 'Lampu Nyala')}
                  className="flex items-center justify-center gap-1 rounded-lg border border-white/[0.08] bg-zinc-900 py-1.5 text-xs text-zinc-200 hover:bg-zinc-800"
                >
                  <Lightbulb className="h-3.5 w-3.5 text-amber-400" />
                  Nyala
                </button>
                <button
                  type="button"
                  onClick={() => sendControl('light', 'auto', 'Lampu Auto')}
                  className="rounded-lg border border-white/[0.08] bg-zinc-900 py-1.5 text-xs text-zinc-200 hover:bg-zinc-800"
                >
                  Auto
                </button>
                <button
                  type="button"
                  onClick={() => sendControl('light', 'off', 'Lampu Mati')}
                  className="rounded-lg border border-white/[0.08] bg-zinc-900 py-1.5 text-xs text-zinc-400 hover:bg-zinc-800"
                >
                  Mati
                </button>
              </div>
              <div className="mt-1.5 grid grid-cols-3 gap-1.5">
                <button
                  type="button"
                  onClick={() => sendControl('image', 'color', 'Mode Siang Warna')}
                  className="flex items-center justify-center gap-1 rounded-lg border border-white/[0.08] bg-zinc-900 py-1.5 text-xs text-zinc-200 hover:bg-zinc-800"
                >
                  <Sun className="h-3.5 w-3.5 text-emerald-400" />
                  Warna
                </button>
                <button
                  type="button"
                  onClick={() => sendControl('image', 'bw', 'Mode Malam IR')}
                  className="flex items-center justify-center gap-1 rounded-lg border border-white/[0.08] bg-zinc-900 py-1.5 text-xs text-zinc-200 hover:bg-zinc-800"
                >
                  <Moon className="h-3.5 w-3.5 text-cyan-400" />
                  IR
                </button>
                <button
                  type="button"
                  onClick={() => sendControl('image', 'flip', 'Putar 180°')}
                  className="flex items-center justify-center gap-1 rounded-lg border border-white/[0.08] bg-zinc-900 py-1.5 text-xs text-zinc-200 hover:bg-zinc-800"
                >
                  <FlipVertical2 className="h-3.5 w-3.5" />
                  Flip
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-1.5 pt-1">
              <button
                type="button"
                onClick={() => sendControl('siren', 8, 'Sirine 8 detik')}
                className="flex items-center justify-center gap-1.5 rounded-lg border border-red-500/30 bg-red-500/15 py-1.5 text-xs font-medium text-red-300 hover:bg-red-500/25"
              >
                <ShieldAlert className="h-3.5 w-3.5" />
                Sirine 8d
              </button>
              <button
                type="button"
                onClick={() => sendControl('siren', 'off', 'Sirine Mati')}
                className="rounded-lg border border-white/[0.08] bg-zinc-900 py-1.5 text-xs text-zinc-400 hover:bg-zinc-800"
              >
                Matikan Sirine
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
