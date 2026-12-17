import { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Cloud,
  Plus,
  Radar,
  Radio,
  Router,
  Wifi,
} from 'lucide-react';
import { MagicCard } from '@/components/ui/magic-card';
import { ShimmerButton } from '@/components/ui/shimmer-button';
import { BlurFade } from '@/components/ui/blur-fade';
import {
  apiFetch,
  discoverCamerasHybrid,
  isRemoteApiBase,
  type DiscoveredDevice,
  type WifiInfo,
} from '@/lib/api';
import { cn } from '@/lib/utils';

interface QuickPairPanelProps {
  onAdded: () => void;
  onToast: (msg: string) => void;
}

type PairMode = 'wifi' | 'hotspot' | 'cloud';

export function QuickPairPanel({ onAdded, onToast }: QuickPairPanelProps) {
  const [mode, setMode] = useState<PairMode>('wifi');
  const [scanning, setScanning] = useState(false);
  const [devices, setDevices] = useState<DiscoveredDevice[]>([]);
  const [wifi, setWifi] = useState<WifiInfo | null>(null);
  const [viaLocalBridge, setViaLocalBridge] = useState(false);
  const [bridgeOffline, setBridgeOffline] = useState(false);

  const [name, setName] = useState('');
  const [deviceId, setDeviceId] = useState('');
  const [ip, setIp] = useState('');
  const [username, setUsername] = useState('admin');
  const [password, setPassword] = useState('');
  const [record24x7, setRecord24x7] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  const runScan = async () => {
    setScanning(true);
    try {
      const res = await discoverCamerasHybrid();
      setDevices(res.devices || []);
      setWifi(res.wifi || null);
      setViaLocalBridge(res.viaLocalBridge);
      setBridgeOffline(res.bridgeOffline);

      if (res.bridgeOffline) {
        onToast('Mode Cloud aktif. Buka dari PC dengan Bridge Wi-Fi lokal atau gunakan tab ID Kamera / Cloud.');
      } else if (res.wifi?.isCameraHotspot && res.wifi.hotspotDeviceId) {
        setMode('hotspot');
        setDeviceId(res.wifi.hotspotDeviceId);
        setIp('192.168.1.1');
        if (!name) setName(`Kamera ${res.wifi.hotspotDeviceId.slice(-4)}`);
        onToast(`Hotspot kamera ${res.wifi.ssid} terdeteksi otomatis!`);
      } else if (res.devices.length > 0) {
        onToast(`Ditemukan ${res.devices.length} kamera V380 di Wi-Fi ${res.wifi?.ssid || 'lokal'}!`);
      } else {
        onToast(
          res.wifi?.ssid
            ? `Scan Wi-Fi "${res.wifi.ssid}" selesai. Pastikan kamera V380 menyala di Wi-Fi yang sama.`
            : 'Scan selesai. Pastikan kamera & PC di Wi-Fi atau Hotspot MV yang sama.'
        );
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal memindai jaringan');
    } finally {
      setScanning(false);
    }
  };

  useEffect(() => {
    runScan();
  }, []);

  const pickDiscovered = (dev: DiscoveredDevice) => {
    setDeviceId(dev.deviceId);
    setIp(dev.ip);
    setName(`Kamera ${dev.deviceId.slice(-4)}`);
    setUsername(dev.deviceId);
    setMode(dev.connectionType === 'hotspot' ? 'hotspot' : 'wifi');
  };

  const handleConnect = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!deviceId.trim()) {
      onToast('Masukkan Device ID 8 digit kamera V380');
      return;
    }
    setSubmitting(true);
    try {
      const useCloudRelay = mode === 'cloud' || isRemoteApiBase();
      await apiFetch('/api/cameras', {
        method: 'POST',
        body: JSON.stringify({
          name: name.trim() || `Kamera ${deviceId.slice(-4)}`,
          deviceId: deviceId.trim(),
          ip: useCloudRelay ? '' : (ip.trim() || (mode === 'hotspot' ? '192.168.1.1' : '')),
          username: username.trim() || deviceId.trim() || 'admin',
          password,
          source: useCloudRelay ? 'cloud' : (mode === 'wifi' ? 'lan' : mode),
          record24x7,
        }),
      });
      onToast(`Kamera ${name || deviceId} berhasil ditambahkan & mulai live!`);
      onAdded();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal menambahkan kamera');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="mx-auto max-w-4xl space-y-5">
      {/* Mode Selector */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        {[
          {
            id: 'wifi' as const,
            title: 'Auto-Scan Wi-Fi',
            desc: '1-klik deteksi kamera V380 di Wi-Fi rumah',
            icon: Wifi,
          },
          {
            id: 'hotspot' as const,
            title: 'Hotspot Kamera (MV)',
            desc: 'Sambung langsung ke Wi-Fi MVxxxxxxxx kamera',
            icon: Radio,
          },
          {
            id: 'cloud' as const,
            title: 'ID Kamera / Cloud',
            desc: 'Cukup masukkan Device ID 8 digit + password',
            icon: Cloud,
          },
        ].map((item) => {
          const Icon = item.icon;
          const active = mode === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setMode(item.id)}
              className="text-left"
            >
              <MagicCard
                className={cn(
                  'h-full p-4 transition-all',
                  active && 'border-emerald-500/50 bg-emerald-500/[0.06]'
                )}
              >
                <div className="flex items-start gap-3">
                  <div
                    className={cn(
                      'rounded-xl p-2.5',
                      active ? 'bg-emerald-500/20 text-emerald-300' : 'bg-zinc-900 text-zinc-400'
                    )}
                  >
                    <Icon className="h-5 w-5" />
                  </div>
                  <div>
                    <div className="text-sm font-semibold text-zinc-100">{item.title}</div>
                    <p className="mt-0.5 text-xs text-zinc-400">{item.desc}</p>
                  </div>
                </div>
              </MagicCard>
            </button>
          );
        })}
      </div>

      {/* Live Scan Panel */}
      <BlurFade>
        <MagicCard className="p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-zinc-100">
                {mode === 'hotspot'
                  ? 'Deteksi Hotspot Kamera (Mode AP MV...)'
                  : mode === 'cloud'
                  ? 'Hubungkan via Device ID & Cloud Relay V380'
                  : 'Pemindai Otomatis Kamera V380 di Wi-Fi'}
              </h2>
              <p className="mt-0.5 text-xs text-zinc-400">
                Tanpa login akun cloud V380.{' '}
                {wifi?.ssid ? (
                  <span>
                    Wi-Fi PC saat ini:{' '}
                    <span className="font-mono text-emerald-300">{wifi.ssid}</span>
                    {wifi.isCameraHotspot && ' (Hotspot Kamera Terdeteksi!)'}
                    {viaLocalBridge && (
                      <span className="ml-2 inline-flex items-center rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-medium text-emerald-300">
                        Bridge Wi-Fi Lokal Aktif
                      </span>
                    )}
                  </span>
                ) : bridgeOffline ? (
                  <span>
                    Bridge Wi-Fi lokal tidak terdeteksi di perangkat ini — pilih tab{' '}
                    <button
                      type="button"
                      onClick={() => setMode('cloud')}
                      className="font-medium text-emerald-400 underline underline-offset-2"
                    >
                      ID Kamera / Cloud
                    </button>{' '}
                    untuk sambung langsung 24 jam.
                  </span>
                ) : (
                  'Pastikan PC terhubung ke Wi-Fi rumah atau hotspot MVxxxxxxxx kamera.'
                )}
              </p>
            </div>

            {mode !== 'cloud' && (
              <ShimmerButton type="button" onClick={runScan} disabled={scanning}>
                <Radar className={cn('h-4 w-4', scanning && 'animate-spin')} />
                {scanning ? 'Memindai...' : 'Scan Wi-Fi / Hotspot'}
              </ShimmerButton>
            )}
          </div>

          {/* Hotspot 3-Step Mini Guide */}
          {mode === 'hotspot' && (
            <div className="mt-4 grid grid-cols-1 gap-2.5 rounded-xl border border-amber-500/20 bg-amber-500/[0.06] p-3.5 text-xs text-amber-200/90 sm:grid-cols-3">
              <div>
                <span className="font-mono font-semibold text-amber-300">1.</span> Nyalakan kamera V380 sampai terdengar suara siap (AP Mode).
              </div>
              <div>
                <span className="font-mono font-semibold text-amber-300">2.</span> Sambungkan Wi-Fi PC ke hotspot <span className="font-mono font-semibold">MVxxxxxxxx</span>.
              </div>
              <div>
                <span className="font-mono font-semibold text-amber-300">3.</span> Klik <strong>Scan Wi-Fi / Hotspot</strong>, lalu langsung klik <strong>Hubungkan Kamera</strong>.
              </div>
            </div>
          )}

          {/* Discovered Devices */}
          {devices.length > 0 && (
            <div className="mt-4 space-y-2">
              <div className="text-xs font-medium uppercase tracking-wider text-zinc-500">
                Kamera Terdeteksi Otomatis ({devices.length})
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {devices.map((dev) => {
                  const selected = deviceId === dev.deviceId;
                  return (
                    <button
                      key={`${dev.deviceId}-${dev.ip}`}
                      type="button"
                      onClick={() => pickDiscovered(dev)}
                      className={cn(
                        'flex items-center justify-between rounded-xl border p-3 text-left transition',
                        selected
                          ? 'border-emerald-500/60 bg-emerald-500/10'
                          : 'border-white/[0.08] bg-zinc-950/70 hover:border-white/20'
                      )}
                    >
                      <div className="flex items-center gap-3">
                        <Router className="h-4 w-4 text-emerald-400" />
                        <div>
                          <div className="font-mono text-sm font-semibold text-zinc-100">
                            ID {dev.deviceId}
                          </div>
                          <div className="font-mono text-[11px] text-zinc-400">
                            {dev.ip} • {dev.connectionType === 'hotspot' ? 'Hotspot AP' : 'Wi-Fi LAN'}
                          </div>
                        </div>
                      </div>
                      {selected ? (
                        <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                      ) : (
                        <span className="rounded-md bg-zinc-800 px-2 py-1 text-[11px] font-medium text-zinc-300">
                          Pilih
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Quick Connect Form */}
          <form onSubmit={handleConnect} className="mt-5 grid grid-cols-1 gap-3.5 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-zinc-400">Nama Kamera</label>
              <input
                type="text"
                placeholder="Contoh: Teras Rumah / Ruang Tamu"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full rounded-xl border border-white/[0.08] bg-zinc-950 px-3.5 py-2.5 text-sm text-zinc-100 placeholder:text-zinc-600 focus:border-emerald-500/60 focus:outline-none"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-zinc-400">
                Device ID V380 (8 digit di stiker kamera)
              </label>
              <input
                type="text"
                required
                placeholder="Contoh: 72644816"
                value={deviceId}
                onChange={(e) => setDeviceId(e.target.value)}
                className="w-full rounded-xl border border-white/[0.08] bg-zinc-950 px-3.5 py-2.5 font-mono text-sm text-zinc-100 placeholder:text-zinc-600 focus:border-emerald-500/60 focus:outline-none"
              />
            </div>

            {mode !== 'cloud' && (
              <div>
                <label className="mb-1 block text-xs font-medium text-zinc-400">
                  IP Kamera {mode === 'hotspot' ? '(Default Hotspot: 192.168.1.1)' : '(Otomatis saat scan)'}
                </label>
                <input
                  type="text"
                  placeholder={mode === 'hotspot' ? '192.168.1.1' : '192.168.1.x'}
                  value={ip}
                  onChange={(e) => setIp(e.target.value)}
                  className="w-full rounded-xl border border-white/[0.08] bg-zinc-950 px-3.5 py-2.5 font-mono text-sm text-zinc-100 placeholder:text-zinc-600 focus:border-emerald-500/60 focus:outline-none"
                />
              </div>
            )}

            <div>
              <label className="mb-1 block text-xs font-medium text-zinc-400">
                Password Kamera (Kosongkan jika belum diatur)
              </label>
              <input
                type="password"
                placeholder="Password perangkat V380"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full rounded-xl border border-white/[0.08] bg-zinc-950 px-3.5 py-2.5 text-sm text-zinc-100 placeholder:text-zinc-600 focus:border-emerald-500/60 focus:outline-none"
              />
            </div>

            <div className="flex items-center justify-between rounded-xl border border-white/[0.08] bg-zinc-950/70 px-3.5 py-2.5 sm:col-span-2">
              <div>
                <div className="text-sm font-medium text-zinc-200">Rekam Otomatis 24 Jam ke TeleDrive</div>
                <div className="text-xs text-zinc-500">
                  Menyimpan klip MP4 tiap 5 menit ke folder sync TeleDrive Desktop di PC.
                </div>
              </div>
              <input
                type="checkbox"
                checked={record24x7}
                onChange={(e) => setRecord24x7(e.target.checked)}
                className="h-4 w-4 accent-emerald-500"
              />
            </div>

            <div className="flex items-center justify-between gap-3 pt-1 sm:col-span-2">
              <div className="text-xs text-zinc-500">
                Username default: <span className="font-mono text-zinc-300">{username}</span>
                <button
                  type="button"
                  onClick={() => {
                    const next = window.prompt('Ubah username kamera (default: admin):', username);
                    if (next !== null && next.trim()) setUsername(next.trim());
                  }}
                  className="ml-2 text-emerald-400 hover:underline"
                >
                  ubah
                </button>
              </div>

              <ShimmerButton type="submit" disabled={submitting}>
                <Plus className="h-4 w-4" />
                {submitting ? 'Menghubungkan...' : 'Hubungkan Kamera'}
              </ShimmerButton>
            </div>
          </form>
        </MagicCard>
      </BlurFade>
    </div>
  );
}
