import { useEffect, useState } from 'react';
import {
  Check,
  Cloud,
  Copy,
  Globe,
  Lock,
  Save,
  ShieldCheck,
  Smartphone,
} from 'lucide-react';
import { MagicCard } from '@/components/ui/magic-card';
import { ShimmerButton } from '@/components/ui/shimmer-button';
import { apiFetch, getApiBase, saveApiBase, savePin, type RemoteAccessInfo } from '@/lib/api';

interface RemoteAccessPanelProps {
  onToast: (msg: string) => void;
}

export function RemoteAccessPanel({ onToast }: RemoteAccessPanelProps) {
  const [info, setInfo] = useState<RemoteAccessInfo | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [newPin, setNewPin] = useState('');
  const [segmentMin, setSegmentMin] = useState(3);
  const [saving, setSaving] = useState(false);
  const [cloudUrl, setCloudUrl] = useState(() => getApiBase());

  const load = async () => {
    try {
      const res = await apiFetch<RemoteAccessInfo>('/api/remote');
      setInfo(res);
    } catch {}
  };

  useEffect(() => {
    load();
  }, []);

  const copyText = (text: string) => {
    navigator.clipboard.writeText(text);
    setCopied(text);
    onToast('Link disalin ke clipboard');
    setTimeout(() => setCopied(null), 1800);
  };

  const handleSaveCloudUrl = (e: React.FormEvent) => {
    e.preventDefault();
    saveApiBase(cloudUrl);
    onToast(cloudUrl.trim() ? 'URL Cloud Backend tersimpan! Memuat ulang...' : 'Kembali ke server asal...');
    setTimeout(() => window.location.reload(), 600);
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await apiFetch('/api/settings', {
        method: 'POST',
        body: JSON.stringify({
          remotePin: newPin.trim(),
          segmentSeconds: Math.max(1, segmentMin) * 60,
        }),
      });
      savePin(newPin.trim());
      onToast(newPin.trim() ? 'PIN akses jarak jauh aktif & tersimpan' : 'PIN dinonaktifkan & pengaturan tersimpan');
      load();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal menyimpan pengaturan');
    } finally {
      setSaving(false);
    }
  };

  const formatUptime = (sec = 0) => {
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = sec % 60;
    return `${h}j ${m}m ${s}d`;
  };

  return (
    <div className="mx-auto max-w-4xl space-y-5">
      {/* Cloud Backend URL Connector (for Vercel) */}
      <MagicCard className="p-5">
        <div className="flex items-start gap-3">
          <div className="rounded-xl bg-cyan-500/15 p-2.5 text-cyan-400">
            <Cloud className="h-5 w-5" />
          </div>
          <div className="flex-1">
            <h2 className="text-base font-semibold text-zinc-100">
              Server Cloud 24 Jam (Tanpa Laptop Menyala)
            </h2>
            <p className="mt-0.5 text-xs text-zinc-400">
              Untuk memantau dari website <strong>Vercel</strong> 24 jam tanpa menyalakan laptop, masukkan URL container Docker CamDrive Anda (misal dari <strong>Hugging Face Spaces</strong> atau VPS Docker).
            </p>
            <form onSubmit={handleSaveCloudUrl} className="mt-3 flex flex-wrap gap-2">
              <input
                type="url"
                placeholder="Tempel URL server cloud Docker Anda (kosongkan jika buka langsung dari server)"
                value={cloudUrl}
                onChange={(e) => setCloudUrl(e.target.value)}
                className="min-w-0 flex-1 rounded-xl border border-white/[0.08] bg-zinc-950 px-3.5 py-2 font-mono text-xs text-zinc-100 placeholder:text-zinc-600 focus:border-emerald-500/60 focus:outline-none"
              />
              <ShimmerButton type="submit">Sambungkan Server</ShimmerButton>
            </form>
          </div>
        </div>
      </MagicCard>

      {/* 24/7 Remote URL Card */}
      <MagicCard className="p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="rounded-xl bg-emerald-500/15 p-2.5 text-emerald-400">
              <Globe className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-zinc-100">
                Status Koneksi & Link Pantau 24 Jam
              </h2>
              <p className="mt-0.5 text-xs text-zinc-400">
                Uptime server aktif:{' '}
                <span className="font-mono text-emerald-300">{formatUptime(info?.uptimeSec)}</span>
              </p>
            </div>
          </div>
          <span className="rounded-full bg-emerald-500/15 px-2.5 py-1 font-mono text-[11px] font-semibold text-emerald-300 ring-1 ring-emerald-500/35">
            {info?.tailscaleStatus === 'active' ? 'ONLINE 24/7' : 'LOKAL / SIAP CLOUD'}
          </span>
        </div>

        <div className="mt-4 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/[0.08] bg-zinc-950 p-3">
            <div className="min-w-0">
              <div className="text-[11px] font-medium uppercase tracking-wider text-zinc-500">
                Link Publik HTTPS 24 Jam
              </div>
              <div className="mt-0.5 truncate font-mono text-sm text-emerald-300">
                {info?.funnelUrl || cloudUrl || 'Deploy Docker ke Hugging Face Spaces atau aktifkan Tailscale Funnel'}
              </div>
            </div>
            {(info?.funnelUrl || cloudUrl) && (
              <button
                type="button"
                onClick={() => copyText((info?.funnelUrl || cloudUrl)!)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-zinc-900 px-3 py-1.5 text-xs font-medium text-zinc-200 hover:bg-zinc-800"
              >
                {copied === (info?.funnelUrl || cloudUrl) ? (
                  <Check className="h-3.5 w-3.5 text-emerald-400" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
                Salin
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/[0.08] bg-zinc-950 p-3">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wider text-zinc-500">
                <Smartphone className="h-3.5 w-3.5" />
                Link Wi-Fi Lokal
              </div>
              <div className="mt-0.5 flex flex-wrap gap-2 font-mono text-sm text-zinc-200">
                {(info?.lanUrls?.length ? info.lanUrls : [info?.localUrl || 'localhost:3800']).map((url) => (
                  <button
                    key={url}
                    type="button"
                    onClick={() => copyText(url)}
                    className="rounded-md bg-zinc-900 px-2 py-0.5 text-xs hover:bg-zinc-800"
                  >
                    {url}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
      </MagicCard>

      {/* PIN & Recording Settings */}
      <MagicCard className="p-5">
        <div className="flex items-center gap-2.5">
          <ShieldCheck className="h-5 w-5 text-emerald-400" />
          <div>
            <h3 className="text-sm font-semibold text-zinc-100">Keamanan Akses Jarak Jauh & Rekaman</h3>
            <p className="text-xs text-zinc-400">
              Pasang PIN agar hanya Anda yang bisa membuka dashboard saat diakses lewat internet.
            </p>
          </div>
        </div>

        <form onSubmit={handleSaveSettings} className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label className="mb-1 flex items-center gap-1.5 text-xs font-medium text-zinc-400">
              <Lock className="h-3.5 w-3.5" />
              PIN Akses Dashboard (Kosongkan untuk tanpa PIN)
            </label>
            <input
              type="password"
              placeholder={info?.pinEnabled ? 'PIN sedang aktif (isi untuk ganti)' : 'Contoh: 123456'}
              value={newPin}
              onChange={(e) => setNewPin(e.target.value)}
              className="w-full rounded-xl border border-white/[0.08] bg-zinc-950 px-3.5 py-2.5 font-mono text-sm text-zinc-100 placeholder:text-zinc-600 focus:border-emerald-500/60 focus:outline-none"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-zinc-400">
              Durasi Klip MP4 per File (Menit)
            </label>
            <input
              type="number"
              min={1}
              max={60}
              value={segmentMin}
              onChange={(e) => setSegmentMin(Number(e.target.value))}
              className="w-full rounded-xl border border-white/[0.08] bg-zinc-950 px-3.5 py-2.5 font-mono text-sm text-zinc-100 focus:border-emerald-500/60 focus:outline-none"
            />
          </div>

          <div className="flex justify-end sm:col-span-2">
            <ShimmerButton type="submit" disabled={saving}>
              <Save className="h-4 w-4" />
              {saving ? 'Menyimpan...' : 'Simpan Pengaturan'}
            </ShimmerButton>
          </div>
        </form>
      </MagicCard>
    </div>
  );
}
