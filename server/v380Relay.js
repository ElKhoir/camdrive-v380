import crypto from 'node:crypto';
import net from 'node:net';

const DISPATCH_URL = 'http://dispa1.av380.net:8001/api/v1/get_stream_server';

function sha1Hex(input) {
  return crypto.createHash('sha1').update(input, 'utf8').digest('hex').toLowerCase();
}

function isServerReachable(ip, port = 8800, timeoutMs = 3000) {
  return new Promise((resolve) => {
    const sock = new net.Socket();
    let settled = false;
    const finish = (ok) => {
      if (settled) return;
      settled = true;
      try { sock.destroy(); } catch {}
      resolve(ok);
    };
    sock.setTimeout(timeoutMs);
    sock.once('connect', () => finish(true));
    sock.once('timeout', () => finish(false));
    sock.once('error', () => finish(false));
    sock.connect(port, ip);
  });
}

/**
 * Exact Node.js port of PyanSofyan/V380Decoder DispatchRelayServer.cs
 * Resolves a reachable V380 Cloud Relay server IP for a given numeric Device ID.
 */
export async function resolveCloudRelayIp(deviceId) {
  const numericId = Number.parseInt(String(deviceId).trim(), 10);
  if (!Number.isFinite(numericId) || numericId <= 0) {
    throw new Error('Device ID tidak valid untuk Cloud Relay.');
  }

  const timestamp = Math.floor(Date.now() / 1000);
  const platform = 10001;
  const baseString = `dev_id=${numericId}&platform=${platform}&timestamp=${timestamp}hsdata2022`;
  const sign = sha1Hex(baseString);

  const res = await fetch(DISPATCH_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      dev_id: numericId,
      platform,
      timestamp,
      sign,
    }),
    signal: AbortSignal.timeout(8000),
  });

  if (!res.ok) {
    throw new Error(`Dispatch server HTTP ${res.status}`);
  }

  const json = await res.json();
  if (json.code !== 2000 || !Array.isArray(json.data)) {
    throw new Error(`Dispatch server gagal (code: ${json.code})`);
  }

  for (const item of json.data) {
    if (item?.ip && (await isServerReachable(item.ip, 8800, 3000))) {
      return item.ip;
    }
  }

  throw new Error('Tidak ada relay server V380 yang dapat dijangkau.');
}
