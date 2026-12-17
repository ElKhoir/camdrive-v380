export interface CameraStatus {
  state: 'online' | 'connecting' | 'reconnecting' | 'offline' | 'paused';
  message: string;
  width: number;
  height: number;
  fps: number;
  recording: boolean;
  encrypted: boolean;
  deviceVersion: number;
  viewers: number;
  hasSnapshot: boolean;
  lastFrameAt: string | null;
}

export interface CameraItem {
  id: string;
  name: string;
  deviceId: string;
  ip: string;
  port: number;
  username: string;
  hasPassword: boolean;
  mac: string;
  source: 'lan' | 'cloud' | 'hotspot' | 'rtsp';
  rtspUrl: string;
  quality: 'hd' | 'sd';
  record24x7: boolean;
  enabled: boolean;
  status: CameraStatus;
}

export interface DiscoveredDevice {
  deviceId: string;
  ip: string;
  port: number;
  mac: string;
  subnet: string;
  gateway: string;
  connectionType: 'lan' | 'hotspot';
}

export interface WifiInfo {
  ssid: string | null;
  signal: string | null;
  state: string;
  isCameraHotspot: boolean;
  hotspotDeviceId: string | null;
  localIps: Array<{ interface: string; ip: string }>;
}

export interface TeleDriveStatus {
  mode: string;
  installed: boolean;
  running: boolean;
  executablePath: string;
  videosDir: string;
  picturesDir: string;
  foldersReady: boolean;
  videoCount: number;
  snapshotCount: number;
  totalBytes: number;
  totalVideoBytes: number;
  totalSnapshotBytes: number;
  latestClipAt: string | null;
  latestSnapshotAt: string | null;
  telegramCloud?: {
    configured: boolean;
    chatId: string;
    autoDeleteLocal: boolean;
    uploadedCount: number;
  };
}

export interface MediaFileItem {
  id: string;
  name: string;
  cameraName: string;
  dateFolder: string;
  relativePath: string;
  size: number;
  mtime: string;
  type: 'video' | 'snapshot';
  storage?: 'local' | 'telegram_cloud';
}

export interface RemoteAccessInfo {
  port: number;
  localUrl: string;
  lanUrls: string[];
  funnelUrl: string | null;
  tailscaleStatus: 'active' | 'inactive' | 'unavailable' | 'unknown';
  pinEnabled: boolean;
  uptimeSec: number;
}

const PIN_KEY = 'camdrive_pin';
const SERVER_KEY = 'camdrive_api_base';

// Allow passing ?server=https://your-space.hf.space in URL (auto-persisted for Vercel)
if (typeof window !== 'undefined') {
  const params = new URLSearchParams(window.location.search);
  const srv = params.get('server');
  if (srv && /^https?:\/\//i.test(srv.trim())) {
    localStorage.setItem(SERVER_KEY, srv.trim().replace(/\/+$/, ''));
  }
}

export function getApiBase(): string {
  const saved = typeof window !== 'undefined' ? localStorage.getItem(SERVER_KEY) : '';
  const envBase = (import.meta.env.VITE_API_BASE as string | undefined) || '';
  return (saved || envBase || '').trim().replace(/\/+$/, '');
}

export function saveApiBase(url: string) {
  const clean = url.trim().replace(/\/+$/, '');
  if (clean) localStorage.setItem(SERVER_KEY, clean);
  else localStorage.removeItem(SERVER_KEY);
}

export function buildApiUrl(path: string): string {
  const base = getApiBase();
  return base ? `${base}${path}` : path;
}

export function isRemoteApiBase(): boolean {
  const base = getApiBase();
  if (!base) return false;
  return !/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?/i.test(base);
}

const LOCAL_BRIDGE_HOST = '127.0.0.1';
const LOCAL_BRIDGE_PORT = 7860;

export interface HybridDiscoverResult {
  devices: DiscoveredDevice[];
  wifi: WifiInfo | null;
  viaLocalBridge: boolean;
  bridgeOffline: boolean;
}

export async function discoverCamerasHybrid(): Promise<HybridDiscoverResult> {
  if (!isRemoteApiBase()) {
    const res = await apiFetch<{ devices: DiscoveredDevice[]; wifi: WifiInfo }>('/api/discover');
    return {
      devices: res.devices || [],
      wifi: res.wifi || null,
      viaLocalBridge: false,
      bridgeOffline: false,
    };
  }

  // When frontend runs on Vercel + Render Cloud, probe the local PC Wi-Fi Bridge first
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 5000);
    const bridgeOrigin = `${window.location.protocol === 'https:' ? 'http' : 'http'}://${LOCAL_BRIDGE_HOST}:${LOCAL_BRIDGE_PORT}`;
    const res = await fetch(`${bridgeOrigin}/api/discover`, {
      signal: ctrl.signal,
    });
    clearTimeout(timer);
    if (res.ok) {
      const data = await res.json();
      return {
        devices: data.devices || [],
        wifi: data.wifi || null,
        viaLocalBridge: true,
        bridgeOffline: false,
      };
    }
  } catch {
    // Local PC Bridge not running on this device (e.g. opened from mobile)
  }

  return {
    devices: [],
    wifi: null,
    viaLocalBridge: false,
    bridgeOffline: true,
  };
}

export function getSavedPin(): string {
  return localStorage.getItem(PIN_KEY) || '';
}

export function savePin(pin: string) {
  if (pin) localStorage.setItem(PIN_KEY, pin);
  else localStorage.removeItem(PIN_KEY);
}

export function withPinQuery(path: string): string {
  const url = buildApiUrl(path);
  const pin = getSavedPin();
  if (!pin) return url;
  const sep = url.includes('?') ? '&' : '?';
  return `${url}${sep}pin=${encodeURIComponent(pin)}`;
}

export async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const pin = getSavedPin();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(init?.headers as Record<string, string>),
  };
  if (pin) headers['x-camdrive-pin'] = pin;

  const res = await fetch(buildApiUrl(path), { ...init, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `HTTP ${res.status}`) as Error & { pinRequired?: boolean };
    if (data.pinRequired) err.pinRequired = true;
    throw err;
  }
  return data as T;
}

export function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let val = bytes;
  let i = 0;
  while (val >= 1024 && i < units.length - 1) {
    val /= 1024;
    i += 1;
  }
  return `${val.toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}
