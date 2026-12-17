import dgram from 'node:dgram';
import os from 'node:os';
import { exec } from 'node:child_process';
import { promisify } from 'node:util';

const execAsync = promisify(exec);

function getBroadcastTargets() {
  const targets = new Set(['255.255.255.255', '192.168.1.1', '192.168.10.1', '192.168.1.255']);
  const ifaces = os.networkInterfaces();
  for (const entries of Object.values(ifaces)) {
    if (!entries) continue;
    for (const addr of entries) {
      if (addr.family !== 'IPv4' || addr.internal) continue;
      if (addr.address.startsWith('169.254.')) continue;
      const ipParts = addr.address.split('.').map(Number);
      const maskParts = (addr.netmask || '255.255.255.0').split('.').map(Number);
      if (ipParts.length === 4 && maskParts.length === 4) {
        const bcast = ipParts.map((p, i) => (p | (~maskParts[i] & 255))).join('.');
        targets.add(bcast);
        const gw = `${ipParts[0]}.${ipParts[1]}.${ipParts[2]}.1`;
        targets.add(gw);
      }
    }
  }
  return Array.from(targets);
}

/**
 * Exact Node.js port of PyanSofyan/V380Decoder DeviceDiscovery.cs
 * Broadcasts "NVDEVSEARCH^100" to UDP port 10008 and listens on port 10009 (or ephemeral fallback).
 */
export async function discoverV380Cameras({ timeoutMs = 2400, retries = 4 } = {}) {
  const devices = new Map();

  const runProbe = (bindPort) =>
    new Promise((resolve) => {
      const socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
      let closed = false;
      const cleanup = () => {
        if (closed) return;
        closed = true;
        try { socket.close(); } catch {}
        resolve();
      };

      socket.on('error', () => cleanup());

      socket.on('message', (msg, rinfo) => {
        const text = msg.toString('ascii').replace(/\0/g, '').trim();
        const parts = text.split('^');
        if (parts.length < 13 || parts[0] !== 'NVDEVRESULT') return;
        const mac = (parts[2] || '').trim();
        const ip = (parts[3] || rinfo.address || '').trim();
        const subnet = (parts[4] || '').trim();
        const gateway = (parts[5] || '').trim();
        const devId = (parts[12] || '').trim();
        if (!devId) return;

        const key = mac || devId;
        if (!devices.has(key)) {
          const isHotspot = ip === '192.168.1.1' || ip === '192.168.10.1' || gateway === ip;
          devices.set(key, {
            deviceId: devId,
            ip,
            port: 8800,
            mac,
            subnet,
            gateway,
            sourceIp: rinfo.address,
            connectionType: isHotspot ? 'hotspot' : 'lan',
            discoveredAt: new Date().toISOString(),
          });
        }
      });

      socket.bind(bindPort, () => {
        try { socket.setBroadcast(true); } catch {}
        const cmd = Buffer.from('NVDEVSEARCH^100', 'ascii');
        const targets = getBroadcastTargets();

        let sent = 0;
        const sendBurst = () => {
          if (closed) return;
          for (const target of targets) {
            try { socket.send(cmd, 0, cmd.length, 10008, target); } catch {}
          }
          sent += 1;
          if (sent < retries) {
            setTimeout(sendBurst, Math.max(250, Math.floor(timeoutMs / (retries + 1))));
          }
        };
        sendBurst();
        setTimeout(cleanup, timeoutMs);
      });
    });

  await runProbe(10009);
  if (devices.size === 0) {
    await runProbe(0);
  }

  return Array.from(devices.values());
}

/**
 * Inspects Windows Wi-Fi status to detect whether the PC is connected to a V380 AP hotspot (MVxxxxxxxx / GMxxxxxxxx)
 * or regular home Wi-Fi.
 */
export async function getCurrentWifiInfo() {
  const info = {
    ssid: null,
    bssid: null,
    signal: null,
    state: 'unknown',
    isCameraHotspot: false,
    hotspotDeviceId: null,
    localIps: [],
  };

  const ifaces = os.networkInterfaces();
  for (const [name, entries] of Object.entries(ifaces)) {
    if (!entries) continue;
    for (const addr of entries) {
      if (addr.family === 'IPv4' && !addr.internal && !addr.address.startsWith('169.254.')) {
        info.localIps.push({ interface: name, ip: addr.address });
      }
    }
  }

  try {
    const { stdout } = await execAsync('netsh wlan show interfaces', { timeout: 3000 });
    const ssidMatch = stdout.match(/^\s*SSID\s*:\s*(.+)$/m);
    const bssidMatch = stdout.match(/^\s*BSSID\s*:\s*(.+)$/m);
    const sigMatch = stdout.match(/^\s*Signal\s*:\s*(.+)$/m);
    const stateMatch = stdout.match(/^\s*State\s*:\s*(.+)$/m);

    if (ssidMatch) info.ssid = ssidMatch[1].trim();
    if (bssidMatch) info.bssid = bssidMatch[1].trim();
    if (sigMatch) info.signal = sigMatch[1].trim();
    if (stateMatch) info.state = stateMatch[1].trim();

    if (info.ssid) {
      const mvMatch = info.ssid.match(/^(?:MV|GM|V380)[-_]?(\d{6,10})$/i);
      if (mvMatch) {
        info.isCameraHotspot = true;
        info.hotspotDeviceId = mvMatch[1];
      }
    }
  } catch {
    // Non-fatal if PC uses Ethernet or netsh is restricted
  }

  return info;
}
