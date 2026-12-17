import { useCallback, useEffect, useState } from 'react';
import {
  CloudUpload,
  Globe,
  Grid2x2,
  LayoutGrid,
  Lock,
  PlusCircle,
  Radar,
  Square,
  Video,
} from 'lucide-react';
import { DotPattern } from '@/components/ui/dot-pattern';
import { BlurFade } from '@/components/ui/blur-fade';
import { ShimmerButton } from '@/components/ui/shimmer-button';
import { NumberTicker } from '@/components/ui/number-ticker';
import { CameraTile } from '@/components/CameraTile';
import { QuickPairPanel } from '@/components/QuickPairPanel';
import { TeleDrivePanel } from '@/components/TeleDrivePanel';
import { RemoteAccessPanel } from '@/components/RemoteAccessPanel';
import { apiFetch, savePin, type CameraItem } from '@/lib/api';
import { cn } from '@/lib/utils';

type TabKey = 'live' | 'pair' | 'cloud' | 'remote';

export default function App() {
  const [tab, setTab] = useState<TabKey>('live');
  const [cameras, setCameras] = useState<CameraItem[]>([]);
  const [gridCols, setGridCols] = useState<1 | 2 | 3>(2);
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const [clock, setClock] = useState(() => new Date());
  const [toast, setToast] = useState<string | null>(null);
  const [pinLocked, setPinLocked] = useState(false);
  const [pinInput, setPinInput] = useState('');

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((cur) => (cur === msg ? null : cur)), 3200);
  }, []);

  const fetchCameras = useCallback(async () => {
    try {
      const res = await apiFetch<{ cameras: CameraItem[] }>('/api/cameras');
      setCameras(res.cameras || []);
      setPinLocked(false);
    } catch (err) {
      const e = err as Error & { pinRequired?: boolean };
      if (e.pinRequired) setPinLocked(true);
    }
  }, []);

  useEffect(() => {
    fetchCameras();
    const poll = setInterval(fetchCameras, 5000);
    const tick = setInterval(() => setClock(new Date()), 1000);
    return () => {
      clearInterval(poll);
      clearInterval(tick);
    };
  }, [fetchCameras]);

  const handleUnlockPin = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/auth/verify', {
        method: 'POST',
        body: JSON.stringify({ pin: pinInput }),
      });
      savePin(pinInput);
      setPinLocked(false);
      setPinInput('');
      fetchCameras();
    } catch {
      showToast('PIN salah, coba lagi.');
    }
  };

  const onlineCount = cameras.filter((c) => c.status?.state === 'online').length;
  const recordingCount = cameras.filter((c) => c.status?.recording).length;
  const focusedCam = cameras.find((c) => c.id === focusedId) || null;

  const navItems: Array<{ id: TabKey; label: string; icon: typeof Video }> = [
    { id: 'live', label: 'Monitor Live', icon: Video },
    { id: 'pair', label: 'Tambah Kamera', icon: PlusCircle },
    { id: 'cloud', label: 'TeleDrive Cloud', icon: CloudUpload },
    { id: 'remote', label: 'Akses 24 Jam', icon: Globe },
  ];

  if (pinLocked) {
    return (
      <div className="relative flex min-h-screen items-center justify-center bg-[#09090B] p-4">
        <DotPattern className="opacity-45" />
        <form
          onSubmit={handleUnlockPin}
          className="relative z-10 w-full max-w-sm rounded-2xl border border-white/[0.1] bg-[#111114] p-6 shadow-2xl"
        >
          <div className="mb-4 flex items-center gap-3">
            <div className="rounded-xl bg-emerald-500/15 p-2.5 text-emerald-400">
              <Lock className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-base font-bold text-zinc-100">CamDrive Terkunci</h1>
              <p className="text-xs text-zinc-400">Masukkan PIN akses jarak jauh Anda</p>
            </div>
          </div>
          <input
            type="password"
            autoFocus
            value={pinInput}
            onChange={(e) => setPinInput(e.target.value)}
            placeholder="Masukkan PIN..."
            className="w-full rounded-xl border border-white/[0.1] bg-zinc-950 px-3.5 py-2.5 font-mono text-sm text-zinc-100 focus:border-emerald-500/60 focus:outline-none"
          />
          <ShimmerButton type="submit" className="mt-4 w-full">
            Buka Monitor CCTV
          </ShimmerButton>
        </form>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen bg-[#09090B] text-zinc-100">
      {/* Desktop Left Navigation Rail */}
      <aside className="hidden w-60 shrink-0 flex-col border-r border-white/[0.08] bg-[#0C0C0F] lg:flex">
        <div className="flex items-center gap-2.5 border-b border-white/[0.06] px-5 py-4">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-400 ring-1 ring-emerald-500/35">
            <Video className="h-5 w-5" />
          </div>
          <div>
            <div className="text-sm font-bold tracking-tight text-zinc-100">CamDrive</div>
            <div className="font-mono text-[10px] uppercase tracking-wider text-emerald-400">
              V380 Pro • 24/7 NVR
            </div>
          </div>
        </div>

        <nav className="flex-1 space-y-1 p-3">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setTab(item.id);
                  setFocusedId(null);
                }}
                className={cn(
                  'flex w-full items-center gap-3 rounded-xl px-3.5 py-2.5 text-sm font-medium transition',
                  active
                    ? 'bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/30'
                    : 'text-zinc-400 hover:bg-white/[0.04] hover:text-zinc-200'
                )}
              >
                <Icon className="h-4 w-4" />
                {item.label}
              </button>
            );
          })}
        </nav>

        <div className="border-t border-white/[0.06] p-4">
          <div className="rounded-xl border border-white/[0.06] bg-zinc-950/80 p-3">
            <div className="flex items-center justify-between text-xs text-zinc-400">
              <span>Kamera Live</span>
              <span className="font-mono font-semibold text-emerald-400">
                <NumberTicker value={onlineCount} />/{cameras.length}
              </span>
            </div>
            <div className="mt-1.5 flex items-center justify-between text-xs text-zinc-400">
              <span>Rekam TeleDrive</span>
              <span className="font-mono font-semibold text-red-400">
                <NumberTicker value={recordingCount} /> aktif
              </span>
            </div>
          </div>
        </div>
      </aside>

      {/* Main Workspace */}
      <div className="flex min-w-0 flex-1 flex-col pb-20 lg:pb-0">
        {/* Top Control Bar */}
        <header className="sticky top-0 z-30 flex items-center justify-between gap-3 border-b border-white/[0.08] bg-[#09090B]/85 px-4 py-3 backdrop-blur-xl lg:px-6">
          <div className="flex items-center gap-3">
            <div className="flex items-center gap-2 lg:hidden">
              <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-500/15 text-emerald-400">
                <Video className="h-4 w-4" />
              </div>
              <span className="text-sm font-bold">CamDrive</span>
            </div>
            <h1 className="hidden text-base font-semibold text-zinc-100 lg:block">
              {navItems.find((n) => n.id === tab)?.label}
            </h1>
            <span className="hidden items-center gap-1.5 rounded-full bg-emerald-500/10 px-2.5 py-0.5 font-mono text-[11px] text-emerald-300 ring-1 ring-emerald-500/25 sm:inline-flex">
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400" />
              {onlineCount} LIVE
            </span>
          </div>

          <div className="flex items-center gap-2.5">
            {tab === 'live' && cameras.length > 0 && !focusedCam && (
              <div className="hidden items-center rounded-xl border border-white/[0.08] bg-[#111114] p-0.5 sm:flex">
                {[
                  { v: 1 as const, icon: Square, label: '1x1' },
                  { v: 2 as const, icon: Grid2x2, label: '2x2' },
                  { v: 3 as const, icon: LayoutGrid, label: '3x3' },
                ].map((g) => {
                  const Icon = g.icon;
                  return (
                    <button
                      key={g.v}
                      type="button"
                      onClick={() => setGridCols(g.v)}
                      title={`Grid ${g.label}`}
                      className={cn(
                        'rounded-lg p-1.5 transition',
                        gridCols === g.v ? 'bg-zinc-800 text-white' : 'text-zinc-500 hover:text-zinc-300'
                      )}
                    >
                      <Icon className="h-3.5 w-3.5" />
                    </button>
                  );
                })}
              </div>
            )}

            <div className="rounded-lg border border-white/[0.08] bg-[#111114] px-2.5 py-1 font-mono text-xs text-zinc-300 tabular-nums">
              {clock.toLocaleTimeString('id-ID', { hour12: false })}
            </div>
          </div>
        </header>

        {/* Workspace Content */}
        <main className="relative flex-1 p-4 lg:p-6">
          {tab === 'live' && (
            <>
              {focusedCam ? (
                <div className="mx-auto max-w-5xl space-y-3">
                  <button
                    type="button"
                    onClick={() => setFocusedId(null)}
                    className="rounded-lg border border-white/[0.08] bg-[#111114] px-3 py-1.5 text-xs font-medium text-zinc-300 hover:bg-zinc-900"
                  >
                    ← Kembali ke Semua Kamera
                  </button>
                  <CameraTile
                    camera={focusedCam}
                    focused
                    onFocus={() => {}}
                    onRefresh={fetchCameras}
                    onToast={showToast}
                  />
                </div>
              ) : cameras.length === 0 ? (
                <BlurFade>
                  <div className="relative mx-auto flex max-w-2xl flex-col items-center justify-center overflow-hidden rounded-3xl border border-white/[0.08] bg-[#111114] px-6 py-16 text-center">
                    <DotPattern className="opacity-45 [mask-image:radial-gradient(320px_circle_at_center,white,transparent)]" />
                    <div className="relative z-10 flex flex-col items-center">
                      <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-emerald-500/15 text-emerald-400 ring-1 ring-emerald-500/35">
                        <Radar className="h-7 w-7" />
                      </div>
                      <h2 className="text-xl font-bold tracking-tight text-zinc-100">
                        Siap Memantau Kamera V380 Anda
                      </h2>
                      <p className="mt-2 max-w-md text-sm text-zinc-400">
                        Tanpa login akun V380 yang rumit. Cukup scan kamera di Wi-Fi rumah atau sambungkan ke hotspot <span className="font-mono text-zinc-200">MVxxxxxxxx</span> kamera — rekaman 24 jam langsung tersinkron ke TeleDrive.
                      </p>
                      <ShimmerButton className="mt-6" onClick={() => setTab('pair')}>
                        <PlusCircle className="h-4 w-4" />
                        Scan & Tambah Kamera V380
                      </ShimmerButton>
                    </div>
                  </div>
                </BlurFade>
              ) : (
                <div
                  className={cn(
                    'grid gap-4',
                    gridCols === 1 && 'mx-auto max-w-4xl grid-cols-1',
                    gridCols === 2 && 'grid-cols-1 md:grid-cols-2',
                    gridCols === 3 && 'grid-cols-1 md:grid-cols-2 xl:grid-cols-3'
                  )}
                >
                  {cameras.map((cam, idx) => (
                    <BlurFade key={cam.id} delay={idx * 0.05}>
                      <CameraTile
                        camera={cam}
                        onFocus={(c) => setFocusedId(c.id)}
                        onRefresh={fetchCameras}
                        onToast={showToast}
                      />
                    </BlurFade>
                  ))}
                </div>
              )}
            </>
          )}

          {tab === 'pair' && (
            <QuickPairPanel
              onAdded={() => {
                fetchCameras();
                setTab('live');
              }}
              onToast={showToast}
            />
          )}

          {tab === 'cloud' && <TeleDrivePanel />}

          {tab === 'remote' && <RemoteAccessPanel onToast={showToast} />}
        </main>
      </div>

      {/* Mobile Bottom Navigation */}
      <nav className="fixed inset-x-0 bottom-0 z-40 grid grid-cols-4 border-t border-white/[0.08] bg-[#0C0C0F]/95 px-2 py-2 backdrop-blur-xl lg:hidden">
        {navItems.map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setTab(item.id);
                setFocusedId(null);
              }}
              className={cn(
                'flex flex-col items-center gap-1 rounded-xl py-1.5 text-[11px] font-medium transition',
                active ? 'text-emerald-400' : 'text-zinc-500'
              )}
            >
              <Icon className="h-4 w-4" />
              <span>{item.label.split(' ')[0]}</span>
            </button>
          );
        })}
      </nav>

      {/* Toast Notification */}
      {toast && (
        <div className="fixed bottom-20 right-4 z-50 rounded-xl border border-emerald-500/30 bg-[#111114]/95 px-4 py-2.5 text-xs font-medium text-zinc-100 shadow-2xl backdrop-blur-md lg:bottom-5">
          {toast}
        </div>
      )}
    </div>
  );
}
