import crypto from 'node:crypto';
import net from 'node:net';
import { EventEmitter } from 'node:events';
import { resolveCloudRelayIp } from './v380Relay.js';

/**
 * Exact command opcodes from PyanSofyan/V380Decoder (V380Commands.cs)
 */
export const V380_COMMANDS = {
  PTZ_RIGHT: Buffer.from([0xaa, 0x00, 0x00, 0x00, 0xe8, 0x03, 0xe8, 0x03, 0xea, 0x03, 0xe8, 0x03, 0x00, 0x00, 0x01, 0x00]),
  PTZ_LEFT:  Buffer.from([0xaa, 0x00, 0x00, 0x00, 0xe8, 0x03, 0xe8, 0x03, 0xe9, 0x03, 0xe8, 0x03, 0x00, 0x00, 0x01, 0x00]),
  PTZ_UP:    Buffer.from([0xaa, 0x00, 0x00, 0x00, 0xe8, 0x03, 0xe8, 0x03, 0xe8, 0x03, 0xeb, 0x03, 0x00, 0x00, 0x01, 0x00]),
  PTZ_DOWN:  Buffer.from([0xaa, 0x00, 0x00, 0x00, 0xe8, 0x03, 0xe8, 0x03, 0xe8, 0x03, 0xec, 0x03, 0x00, 0x00, 0x01, 0x00]),
  PTZ_STOP:  Buffer.from([0xaa, 0x00, 0x00, 0x00, 0xe8, 0x03, 0xe8, 0x03, 0xe8, 0x03, 0xe8, 0x03, 0x00, 0x00, 0x01, 0x00]),
  LIGHT_ON:   Buffer.from([0xc4, 0x00, 0x00, 0x00, 0xe9, 0x03, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00]),
  LIGHT_OFF:  Buffer.from([0xc4, 0x00, 0x00, 0x00, 0xea, 0x03, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00]),
  LIGHT_AUTO: Buffer.from([0xc4, 0x00, 0x00, 0x00, 0xeb, 0x03, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00]),
  SIREN_ON:   Buffer.from([0xb9, 0x00, 0x00, 0x00, 0xe9, 0x03, 0x00, 0x00, 0x02, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00]),
  SIREN_OFF:  Buffer.from([0xb9, 0x00, 0x00, 0x00, 0xea, 0x03, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00]),
  IMAGE_COLOR: Buffer.from([0xc5, 0x00, 0x00, 0x00, 0xe9, 0x03, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00]),
  IMAGE_BW:    Buffer.from([0xc5, 0x00, 0x00, 0x00, 0xea, 0x03, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00]),
  IMAGE_AUTO:  Buffer.from([0xc5, 0x00, 0x00, 0x00, 0xeb, 0x03, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00]),
  IMAGE_FLIP:  Buffer.from([0xbe, 0x00, 0x00, 0x00, 0xe8, 0x03, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00]),
};

const STATIC_KEY = Buffer.from('macrovideo+*#!^@', 'ascii');
const RAND_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
const JPEG_SOI = Buffer.from([0xff, 0xd8]);
const JPEG_EOI = Buffer.from([0xff, 0xd9]);

function aesEcbEncryptInPlace(buf, key) {
  const cipher = crypto.createCipheriv('aes-128-ecb', key, null);
  cipher.setAutoPadding(false);
  const enc = Buffer.concat([cipher.update(buf), cipher.final()]);
  enc.copy(buf);
}

function generatePassword(password = '') {
  const rk = Buffer.alloc(16);
  for (let i = 0; i < 16; i += 1) {
    rk[i] = RAND_CHARS.charCodeAt(crypto.randomInt(RAND_CHARS.length));
  }
  const pad = Buffer.alloc(48);
  const pb = Buffer.from(password, 'ascii');
  pb.copy(pad, 0, 0, Math.min(pb.length, 48));

  aesEcbEncryptInPlace(pad, STATIC_KEY);
  aesEcbEncryptInPlace(pad, rk);

  return Buffer.concat([rk, pad]); // 64 bytes
}

function generateMediaKey(authTicket) {
  const key = Buffer.alloc(16);
  key.writeUInt32LE(authTicket >>> 0, 0);
  key.writeBigUInt64LE(0x618123462c14795cn, 4);
  key.writeUInt32LE(0x82800df0 >>> 0, 12);
  return key;
}

function decryptVideoFrame(buf, aesKey) {
  const len = buf.length;
  for (let offset = 0; offset + 64 <= len; offset += 80) {
    const decipher = crypto.createDecipheriv('aes-128-ecb', aesKey, null);
    decipher.setAutoPadding(false);
    const chunk = buf.subarray(offset, offset + 64);
    const dec = Buffer.concat([decipher.update(chunk), decipher.final()]);
    dec.copy(buf, offset);
  }
}

function decryptAudioFrame(buf, aesKey) {
  const aligned = Math.floor(buf.length / 16) * 16;
  if (aligned <= 0) return;
  const decipher = crypto.createDecipheriv('aes-128-ecb', aesKey, null);
  decipher.setAutoPadding(false);
  const dec = Buffer.concat([decipher.update(buf.subarray(0, aligned)), decipher.final()]);
  dec.copy(buf, 0);
}

function decryptMediaPre2k(buf, aesKey) {
  const aligned = Math.floor(buf.length / 16) * 16;
  if (aligned <= 0) return;
  const decipher = crypto.createDecipheriv('aes-128-ecb', aesKey, null);
  decipher.setAutoPadding(false);
  const dec = Buffer.concat([decipher.update(buf.subarray(0, aligned)), decipher.final()]);
  dec.copy(buf, 0);
}

function connectTcp(host, port, timeoutMs = 5000) {
  return new Promise((resolve, reject) => {
    const sock = new net.Socket();
    sock.setNoDelay(true);
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      sock.destroy();
      reject(new Error(`TCP timeout ke ${host}:${port}`));
    }, timeoutMs);

    sock.once('connect', () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(sock);
    });
    sock.once('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(err);
    });
    sock.connect(port, host);
  });
}

function readSocketBytes(sock, expectedMin, timeoutMs = 5000) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    let done = false;

    const finish = (err) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      sock.removeListener('data', onData);
      sock.removeListener('error', onErr);
      sock.removeListener('close', onClose);
      if (err) reject(err);
      else resolve(Buffer.concat(chunks));
    };

    const onData = (chunk) => {
      chunks.push(chunk);
      total += chunk.length;
      if (total >= expectedMin) finish(null);
    };
    const onErr = (err) => finish(err);
    const onClose = () => finish(total > 0 ? null : new Error('Koneksi ditutup sebelum respon diterima'));

    const timer = setTimeout(() => {
      finish(total > 0 ? null : new Error('Timeout menunggu respon kamera'));
    }, timeoutMs);

    sock.on('data', onData);
    sock.once('error', onErr);
    sock.once('close', onClose);
  });
}

/**
 * Pure Node.js native V380 / V380 Pro client (ported from PyanSofyan/V380Decoder + prsyahmi/v380).
 * Auto-negotiates firmware auth variants (unknown2=31 vs 2 vs 1, username admin vs deviceId, encrypted vs plain pw)
 * and supports both H.264/H.265 (0x00/0x01/0x28/0x29) and native MJPEG (0x09) streams.
 */
export class V380Session extends EventEmitter {
  constructor(config) {
    super();
    this.id = config.id;
    this.deviceId = Number.parseInt(String(config.deviceId || '0'), 10);
    this.ip = config.ip || '';
    this.port = Number(config.port || 8800);
    this.username = config.username || 'admin';
    this.password = config.password || '';
    this.source = config.source === 'cloud' ? 'cloud' : 'lan';
    this.quality = config.quality === 'sd' ? 0 : 1;

    this.streamSocket = null;
    this.running = false;
    this.authTicket = 0;
    this.sessionId = 0;
    this.deviceVersion = 0;
    this.communicationVersion = 0;
    this.frameWidth = 1280;
    this.frameHeight = 720;
    this.aesKey = null;
    this.activeHost = this.ip;
    this.negotiatedVariant = null;

    this.sirenTimer = null;
    this.sirenStopTimeout = null;
    this.reconnectTimer = null;
    this.watchdogTimer = null;
    this.lastFrameAt = 0;
  }

  start() {
    if (this.running) return;
    this.running = true;
    this._connectLoop();
  }

  stop() {
    this.running = false;
    this.sirenOff();
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    if (this.watchdogTimer) clearInterval(this.watchdogTimer);
    this.reconnectTimer = null;
    this.watchdogTimer = null;
    if (this.streamSocket) {
      try { this.streamSocket.destroy(); } catch {}
      this.streamSocket = null;
    }
    this.emit('status', { state: 'offline', message: 'Dihentikan' });
  }

  async _connectLoop() {
    if (!this.running) return;
    try {
      this.emit('status', { state: 'connecting', message: 'Menghubungkan ke kamera V380...' });

      if (this.source === 'cloud' || !this.ip) {
        this.emit('status', { state: 'connecting', message: 'Mencari server V380 Cloud Relay...' });
        this.activeHost = await resolveCloudRelayIp(this.deviceId);
      } else {
        this.activeHost = this.ip;
      }

      await this._getAuthTicketAuto();
      await this._streamLoginAndStart();
    } catch (err) {
      if (!this.running) return;
      console.error(`[V380:${this.deviceId}] ${err.message}`);
      this.emit('status', { state: 'reconnecting', message: err.message });
      this._scheduleReconnect(4000);
    }
  }

  _scheduleReconnect(delayMs = 4000) {
    if (!this.running) return;
    if (this.streamSocket) {
      try { this.streamSocket.destroy(); } catch {}
      this.streamSocket = null;
    }
    if (this.watchdogTimer) {
      clearInterval(this.watchdogTimer);
      this.watchdogTimer = null;
    }
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = setTimeout(() => this._connectLoop(), delayMs);
  }

  async _tryAuthVariant({ versionByte, username, encryptPw, unknown1 }) {
    const authSock = await connectTcp(this.activeHost, this.port, 4500);
    try {
      const pwBuf = encryptPw
        ? generatePassword(this.password)
        : Buffer.from(this.password, 'ascii');
      const userBuf = Buffer.from(username, 'ascii');
      const cmd1167 = Buffer.alloc(520);
      cmd1167.writeUInt32LE(1167, 0);

      if (this.source === 'lan') {
        cmd1167.writeUInt32LE(unknown1, 4);
        cmd1167[8] = versionByte;
        cmd1167.writeUInt32LE(1, 9);
        cmd1167.writeUInt32LE(this.deviceId >>> 0, 13);
        userBuf.copy(cmd1167, 49, 0, Math.min(userBuf.length, 32));
        pwBuf.copy(cmd1167, 81, 0, Math.min(pwBuf.length, 64));
      } else {
        cmd1167.writeUInt32LE(1022, 4);
        cmd1167[8] = versionByte;
        cmd1167.writeUInt32LE(1, 9);
        cmd1167.writeUInt32LE(this.deviceId >>> 0, 13);
        const hostBuf = Buffer.from(`${this.deviceId}.nvdvr.net`, 'ascii');
        hostBuf.copy(cmd1167, 17, 0, Math.min(hostBuf.length, 50));
        cmd1167.writeUInt32LE(this.port >>> 0, 67);
        userBuf.copy(cmd1167, 71, 0, Math.min(userBuf.length, 32));
        pwBuf.copy(cmd1167, 103, 0, Math.min(pwBuf.length, 64));
      }

      authSock.write(cmd1167);
      const resp = await readSocketBytes(authSock, 256, 4500);
      if (resp.length < 25) return { ok: false, code: -1, error: 'Respon auth terlalu pendek' };

      const respCmd = resp.readUInt32LE(0);
      if (respCmd !== 1168) return { ok: false, code: -2, error: `Respon auth tidak dikenali (cmd ${respCmd})` };

      const loginResult = resp.readUInt32LE(4);
      if (loginResult !== 1001) {
        return { ok: false, code: loginResult };
      }

      this.deviceVersion = resp[12];
      this.authTicket = resp.readUInt32LE(13);
      this.sessionId = resp.readUInt32LE(17);
      this.aesKey = this.deviceVersion > 30 ? generateMediaKey(this.authTicket) : null;
      return { ok: true, code: 1001 };
    } finally {
      try { authSock.destroy(); } catch {}
    }
  }

  async _getAuthTicketAuto() {
    const devStr = String(this.deviceId);
    const baseUser = this.username || 'admin';

    const variants = this.negotiatedVariant
      ? [this.negotiatedVariant]
      : [
          // 1. PyanSofyan/V380Decoder (newer V380 Pro v31+, username = configured/admin)
          { label: 'v31/admin/aes', versionByte: 31, username: baseUser, encryptPw: true, unknown1: 120 },
          // 2. Newer V380 Pro v31+ where username = Device ID (e.g. 72644816)
          { label: 'v31/devId/aes', versionByte: 31, username: devStr, encryptPw: true, unknown1: 120 },
          // 3. prsyahmi/v380 classic & Xiongmai V380 Pro (v2)
          { label: 'v2/admin/aes', versionByte: 2, username: baseUser, encryptPw: true, unknown1: 120 },
          { label: 'v2/devId/aes', versionByte: 2, username: devStr, encryptPw: true, unknown1: 120 },
          // 4. Plain password fallback (older unencrypted V380)
          { label: 'v31/admin/plain', versionByte: 31, username: baseUser, encryptPw: false, unknown1: 120 },
          { label: 'v2/admin/plain', versionByte: 2, username: baseUser, encryptPw: false, unknown1: 120 },
        ];

    let lastCode = 0;
    let lastErr = '';
    let acceptedUserNeedsPw = null;

    for (const v of variants) {
      const res = await this._tryAuthVariant(v);
      console.log(`[V380:${this.deviceId}] Auth try ${v.label} -> code=${res.code}`);
      if (res.ok) {
        this.negotiatedVariant = v;
        console.log(
          `[V380:${this.deviceId}] Auth OK (${v.label}) ticket=${this.authTicket} sessionId=${this.sessionId} deviceVersion=${this.deviceVersion}`
        );
        return;
      }
      lastCode = res.code;
      lastErr = res.error || '';
      if (res.code === 1012) {
        acceptedUserNeedsPw = v.username;
        break;
      }
    }

    this.negotiatedVariant = null;
    if (acceptedUserNeedsPw !== null) {
      throw new Error(
        `Password kamera diperlukan / salah (username "${acceptedUserNeedsPw}" diterima kamera).`
      );
    }
    if (lastCode === 1011) {
      throw new Error('Username/protokol ditolak kamera (kode 1011).');
    }
    if (lastCode === 1018) {
      throw new Error('Device ID kamera tidak cocok (kode 1018).');
    }
    throw new Error(lastErr || `Login kamera gagal (kode ${lastCode})`);
  }

  async _streamLoginAndStart() {
    const streamVersions = [20, 21, 0, 1];
    let connectedSock = null;
    let resp401 = null;

    let negotiatedSv = 20;
    for (const sv of streamVersions) {
      const sock = await connectTcp(this.activeHost, this.port, 5000);
      const cmd301 = Buffer.alloc(256);
      cmd301.writeUInt32LE(301, 0);
      if (this.source === 'lan') {
        cmd301.writeUInt32LE(this.deviceId >>> 0, 4);
        cmd301.writeUInt32LE(0, 8);
        cmd301.writeUInt16LE(sv, 12);
        cmd301.writeUInt32LE(this.authTicket >>> 0, 14);
        cmd301.writeUInt32LE(4097, 22); // audio on
        cmd301.writeUInt32LE(this.quality, 26); // 1=HD, 0=SD
      } else {
        cmd301.writeUInt32LE(1022, 4);
        const hostBuf = Buffer.from(`${this.deviceId}.nvdvr.net`, 'ascii');
        hostBuf.copy(cmd301, 8, 0, Math.min(hostBuf.length, 50));
        cmd301.writeUInt32LE(this.port >>> 0, 58);
        cmd301.writeUInt32LE(this.deviceId >>> 0, 62);
        cmd301.writeUInt32LE(this.authTicket >>> 0, 66);
        cmd301.writeUInt32LE(this.sessionId >>> 0, 70);
        cmd301.writeUInt32LE(this.quality ? 1 : 0, 74);
        cmd301[78] = sv;
        cmd301.writeUInt32LE(1, 79);
      }

      sock.write(cmd301);
      const resp = await readSocketBytes(sock, 26, 8000);
      if (resp.length >= 8 && resp.readUInt32LE(0) === 401) {
        const result = resp.readInt32LE(4);
        if (result !== -11 && result !== -12) {
          connectedSock = sock;
          resp401 = resp;
          negotiatedSv = sv;
          break;
        }
        const rejHex = resp.subarray(0, Math.min(resp.length, 32)).toString('hex');
        console.log(`[V380:${this.deviceId}] StreamLogin (${this.source}) sv=${sv} rejected result=${result} len=${resp.length} hex=${rejHex}`);
      } else {
        console.log(`[V380:${this.deviceId}] StreamLogin (${this.source}) sv=${sv} bad resp len=${resp.length} hex=${resp.subarray(0, 16).toString('hex')}`);
      }
      try { sock.destroy(); } catch {}
    }

    if (!connectedSock || !resp401) {
      throw new Error('Stream ditolak kamera pada semua mode');
    }

    this.streamSocket = connectedSock;
    this.detectedDecryptMode = null;

    if (resp401.length >= 25) {
      const respCommVer = resp401.readUInt16LE(8);
      const w = resp401.readUInt32LE(10);
      const h = resp401.readUInt32LE(14);
      this.communicationVersion = respCommVer || negotiatedSv;
      if (w >= 160 && w <= 4096) this.frameWidth = w;
      if (h >= 120 && h <= 3072) this.frameHeight = h;
    } else {
      this.communicationVersion = negotiatedSv;
    }

    const resp401Result = resp401.readInt32LE(4);
    const resp401Hex = resp401.subarray(0, Math.min(resp401.length, 48)).toString('hex');
    console.log(
      `[V380:${this.deviceId}] StreamLogin OK (${this.source}) sv=${negotiatedSv} commVer=${this.communicationVersion} result=${resp401Result} size=${this.frameWidth}x${this.frameHeight} respLen=${resp401.length} hex=${resp401Hex}`
    );

    // Start stream (cmd 303):
    // In prsyahmi/v380, cmd303 offset 4 is uint32_t = loginResp.v21 (e.g. 1001/402/100).
    // Newer LAN cameras sometimes expect 0x3001 (12289).
    const sendStart = (val, label) => {
      if (!connectedSock || connectedSock.destroyed) return;
      const cmd303 = Buffer.alloc(256);
      cmd303.writeUInt32LE(303, 0);
      cmd303.writeUInt32LE(val >>> 0, 4);
      console.log(`[V380:${this.deviceId}] Send cmd303 (${label}) val=${val} (0x${(val >>> 0).toString(16)})`);
      try {
        connectedSock.write(cmd303);
      } catch {}
    };

    // Per OpenV380 / V380 Pro cloud relay: cmd 303 always sends 0x3001 at offset 4
    sendStart(0x3001, '0x3001');

    this.lastFrameAt = Date.now();
    this.emit('status', {
      state: 'online',
      message: 'Live',
      width: this.frameWidth,
      height: this.frameHeight,
      deviceVersion: this.deviceVersion,
      encrypted: Boolean(this.aesKey),
    });

    this._attachFrameParser(connectedSock, sendStart, resp401Result);
  }

  _findStartCode(buf) {
    const searchEnd = Math.min(24, buf.length - 3);
    for (let i = 0; i < searchEnd; i += 1) {
      if (buf[i] === 0 && buf[i + 1] === 0 && buf[i + 2] === 1) {
        return i > 0 && buf[i - 1] === 0 ? i - 1 : i;
      }
    }
    return -1;
  }

  _decryptVideoAuto(rawMedia) {
    if (!this.aesKey) {
      return { buf: Buffer.from(rawMedia), mode: 'plain', scPos: this._findStartCode(rawMedia) };
    }

    const tryMode = (mode) => {
      const copy = Buffer.from(rawMedia);
      if (mode === 'pre2k') decryptMediaPre2k(copy, this.aesKey);
      else if (mode === 'stride80') decryptVideoFrame(copy, this.aesKey);
      const scPos = this._findStartCode(copy);
      const hasJpeg = scPos < 0 && copy.indexOf(JPEG_SOI) >= 0;
      return { buf: copy, mode, scPos, ok: scPos >= 0 || hasJpeg };
    };

    if (this.detectedDecryptMode) {
      const res = tryMode(this.detectedDecryptMode);
      if (res.ok) return res;
    }

    const order =
      this.communicationVersion === 21
        ? ['pre2k', 'stride80', 'plain']
        : ['stride80', 'pre2k', 'plain'];

    for (const m of order) {
      const res = tryMode(m);
      if (res.ok) {
        if (this.detectedDecryptMode !== m) {
          this.detectedDecryptMode = m;
          console.log(`[V380:${this.deviceId}] Auto-detected video decrypt mode=${m} (scPos=${res.scPos})`);
        }
        return res;
      }
    }

    return tryMode(order[0]);
  }

  _attachFrameParser(sock, sendStart, resp401Result) {
    let rxBuf = Buffer.alloc(0);
    let videoFrags = [];
    let videoTotal = 0;
    let audioFrags = [];
    let audioTotal = 0;
    let totalRxBytes = 0;
    let decodedVideoFrames = 0;
    let loggedFirstRx = false;
    let loggedFirstPkt = false;
    let loggedFirstDrop = false;

    const retryTimers = [];
    const clearRetries = () => {
      while (retryTimers.length) clearTimeout(retryTimers.pop());
    };
    if (typeof sendStart === 'function') {
      retryTimers.push(
        setTimeout(() => {
          if (this.running && totalRxBytes === 0 && !sock.destroyed) {
            sendStart(resp401Result === 0x3001 ? 1001 : 0x3001, 'fallback-0x3001');
          }
        }, 3000)
      );
      retryTimers.push(
        setTimeout(() => {
          if (this.running && totalRxBytes === 0 && !sock.destroyed) {
            sendStart(0x1001, 'fallback-0x1001');
          }
        }, 6500)
      );
      retryTimers.push(
        setTimeout(() => {
          if (this.running && totalRxBytes === 0 && !sock.destroyed) {
            sendStart(1, 'fallback-1');
          }
        }, 10000)
      );
    }
    sock.once('data', () => clearRetries());
    sock.once('close', () => clearRetries());

    const processBuffer = () => {
      while (rxBuf.length >= 12) {
        if (rxBuf[0] !== 0x7f) {
          const nextSync = rxBuf.indexOf(0x7f, 1);
          if (nextSync === -1) {
            rxBuf = Buffer.alloc(0);
            return;
          }
          rxBuf = rxBuf.subarray(nextSync);
          if (rxBuf.length < 12) return;
        }

        const type = rxBuf[1];
        const totalFrame = rxBuf.readUInt16LE(3);
        const curFrame = rxBuf.readUInt16LE(5);
        const payLen = rxBuf.readUInt16LE(7);

        if (!loggedFirstPkt) {
          loggedFirstPkt = true;
          console.log(
            `[V380:${this.deviceId}] First 0x7f pkt type=0x${type.toString(16)} total=${totalFrame} cur=${curFrame} payLen=${payLen} hdr=${rxBuf.subarray(0, 12).toString('hex')}`
          );
        }

        if (payLen === 0 || payLen > 20000 || totalFrame === 0 || curFrame >= totalFrame) {
          rxBuf = rxBuf.subarray(1);
          continue;
        }

        if (rxBuf.length < 12 + payLen) return;

        const payloadChunk = Buffer.from(rxBuf.subarray(12, 12 + payLen));
        rxBuf = rxBuf.subarray(12 + payLen);

        // Video frames: 0x00=I-frame, 0x01=P-frame, 0x09=MJPEG, 0x28/0x29=alt-video (fw v32+)
        if (type === 0x00 || type === 0x01 || type === 0x09 || type === 0x28 || type === 0x29) {
          if (curFrame === 0 || totalFrame !== videoTotal) {
            videoFrags = [];
            videoTotal = totalFrame;
          }
          videoFrags.push(payloadChunk);
          if (curFrame !== totalFrame - 1) continue;

          const full = Buffer.concat(videoFrags);
          videoFrags = [];
          if (full.length <= 16) continue;

          const rawMedia = full.subarray(16);
          const { buf: media, scPos } = this._decryptVideoAuto(rawMedia);

          // Native MJPEG frame (0x09)
          if (type === 0x09) {
            const soi = media.indexOf(JPEG_SOI);
            const eoi = soi >= 0 ? media.lastIndexOf(JPEG_EOI) : -1;
            if (soi >= 0 && eoi > soi) {
              const jpeg = Buffer.from(media.subarray(soi, eoi + 2));
              decodedVideoFrames += 1;
              this.lastFrameAt = Date.now();
              this.emit('mjpeg', jpeg);
            }
            continue;
          }

          if (scPos < 0) {
            // Check if JPEG arrived inside non-0x09 frame
            const soi = media.indexOf(JPEG_SOI);
            const eoi = soi >= 0 ? media.lastIndexOf(JPEG_EOI) : -1;
            if (soi >= 0 && eoi > soi) {
              decodedVideoFrames += 1;
              this.lastFrameAt = Date.now();
              this.emit('mjpeg', Buffer.from(media.subarray(soi, eoi + 2)));
            } else if (!loggedFirstDrop) {
              loggedFirstDrop = true;
              console.log(
                `[V380:${this.deviceId}] Dropped video frame type=0x${type.toString(16)} len=${media.length} head=${media.subarray(0, 24).toString('hex')}`
              );
            }
            continue;
          }

          const nalPayload = scPos > 0 ? media.subarray(scPos) : media;
          decodedVideoFrames += 1;
          this.lastFrameAt = Date.now();
          this.emit('video', nalPayload, {
            isIFrame: type === 0x00 || type === 0x28,
            rawType: type,
          });
        } else if (type === 0x1a) {
          if (curFrame === 0 || totalFrame !== audioTotal) {
            audioFrags = [];
            audioTotal = totalFrame;
          }
          audioFrags.push(payloadChunk);
          if (curFrame !== totalFrame - 1) continue;

          const full = Buffer.concat(audioFrags);
          audioFrags = [];
          if (full.length <= 16) continue;

          const media = Buffer.from(full.subarray(16));
          if (this.aesKey) {
            if (this.communicationVersion === 21) decryptMediaPre2k(media, this.aesKey);
            else decryptAudioFrame(media, this.aesKey);
          }
          this.emit('audio', media);
        }
      }
    };

    sock.on('data', (chunk) => {
      totalRxBytes += chunk.length;
      if (!loggedFirstRx) {
        loggedFirstRx = true;
        console.log(
          `[V380:${this.deviceId}] First stream RX len=${chunk.length} head=${chunk.subarray(0, 24).toString('hex')}`
        );
      }
      rxBuf = rxBuf.length === 0 ? chunk : Buffer.concat([rxBuf, chunk]);
      try {
        processBuffer();
      } catch {
        rxBuf = Buffer.alloc(0);
      }
    });

    sock.once('error', (err) => {
      if (!this.running) return;
      this.emit('status', { state: 'reconnecting', message: err.message });
      this._scheduleReconnect(3000);
    });

    sock.once('close', () => {
      if (!this.running) return;
      console.log(`[V380:${this.deviceId}] Stream socket closed (rxBytes=${totalRxBytes}, frames=${decodedVideoFrames})`);
      this.emit('status', { state: 'reconnecting', message: 'Stream terputus, menyambung ulang...' });
      this._scheduleReconnect(3000);
    });

    if (this.watchdogTimer) clearInterval(this.watchdogTimer);
    this.watchdogTimer = setInterval(() => {
      if (!this.running) return;
      if (Date.now() - this.lastFrameAt > 18000) {
        console.log(`[V380:${this.deviceId}] Watchdog >18s no frame (rxBytes=${totalRxBytes}, frames=${decodedVideoFrames})`);
        this.emit('status', { state: 'reconnecting', message: 'Tidak ada frame >18d, menyambung ulang...' });
        this._scheduleReconnect(1500);
      }
    }, 6000);
  }

  sendControl(buf) {
    if (!this.streamSocket || this.streamSocket.destroyed) return false;
    try {
      this.streamSocket.write(buf);
      return true;
    } catch {
      return false;
    }
  }

  ptz(direction) {
    const map = {
      up: V380_COMMANDS.PTZ_UP,
      down: V380_COMMANDS.PTZ_DOWN,
      left: V380_COMMANDS.PTZ_LEFT,
      right: V380_COMMANDS.PTZ_RIGHT,
      stop: V380_COMMANDS.PTZ_STOP,
    };
    const cmd = map[direction];
    if (!cmd) return false;
    const ok = this.sendControl(cmd);
    if (ok && direction !== 'stop') {
      setTimeout(() => this.sendControl(V380_COMMANDS.PTZ_STOP), 450);
    }
    return ok;
  }

  light(mode) {
    const map = {
      on: V380_COMMANDS.LIGHT_ON,
      off: V380_COMMANDS.LIGHT_OFF,
      auto: V380_COMMANDS.LIGHT_AUTO,
    };
    return map[mode] ? this.sendControl(map[mode]) : false;
  }

  image(mode) {
    const map = {
      color: V380_COMMANDS.IMAGE_COLOR,
      bw: V380_COMMANDS.IMAGE_BW,
      auto: V380_COMMANDS.IMAGE_AUTO,
      flip: V380_COMMANDS.IMAGE_FLIP,
    };
    return map[mode] ? this.sendControl(map[mode]) : false;
  }

  sirenOn(seconds = 8) {
    this.sirenOff();
    const ok = this.sendControl(V380_COMMANDS.SIREN_ON);
    if (!ok) return false;
    const clamped = Math.max(1, Math.min(60, Number(seconds) || 8));
    this.sirenTimer = setInterval(() => this.sendControl(V380_COMMANDS.SIREN_ON), 500);
    this.sirenStopTimeout = setTimeout(() => this.sirenOff(), clamped * 1000);
    return true;
  }

  sirenOff() {
    if (this.sirenTimer) clearInterval(this.sirenTimer);
    if (this.sirenStopTimeout) clearTimeout(this.sirenStopTimeout);
    this.sirenTimer = null;
    this.sirenStopTimeout = null;
    return this.sendControl(V380_COMMANDS.SIREN_OFF);
  }
}
import crypto from 'node:crypto';
import net from 'node:net';
import { EventEmitter } from 'node:events';
import { resolveCloudRelayIp } from './v380Relay.js';

/**
 * Exact command opcodes from PyanSofyan/V380Decoder (V380Commands.cs)
 */
export const V380_COMMANDS = {
  PTZ_RIGHT: Buffer.from([0xaa, 0x00, 0x00, 0x00, 0xe8, 0x03, 0xe8, 0x03, 0xea, 0x03, 0xe8, 0x03, 0x00, 0x00, 0x01, 0x00]),
  PTZ_LEFT:  Buffer.from([0xaa, 0x00, 0x00, 0x00, 0xe8, 0x03, 0xe8, 0x03, 0xe9, 0x03, 0xe8, 0x03, 0x00, 0x00, 0x01, 0x00]),
  PTZ_UP:    Buffer.from([0xaa, 0x00, 0x00, 0x00, 0xe8, 0x03, 0xe8, 0x03, 0xe8, 0x03, 0xeb, 0x03, 0x00, 0x00, 0x01, 0x00]),
  PTZ_DOWN:  Buffer.from([0xaa, 0x00, 0x00, 0x00, 0xe8, 0x03, 0xe8, 0x03, 0xe8, 0x03, 0xec, 0x03, 0x00, 0x00, 0x01, 0x00]),
  PTZ_STOP:  Buffer.from([0xaa, 0x00, 0x00, 0x00, 0xe8, 0x03, 0xe8, 0x03, 0xe8, 0x03, 0xe8, 0x03, 0x00, 0x00, 0x01, 0x00]),
  LIGHT_ON:   Buffer.from([0xc4, 0x00, 0x00, 0x00, 0xe9, 0x03, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00]),
  LIGHT_OFF:  Buffer.from([0xc4, 0x00, 0x00, 0x00, 0xea, 0x03, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00]),
  LIGHT_AUTO: Buffer.from([0xc4, 0x00, 0x00, 0x00, 0xeb, 0x03, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00]),
  SIREN_ON:   Buffer.from([0xb9, 0x00, 0x00, 0x00, 0xe9, 0x03, 0x00, 0x00, 0x02, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00]),
  SIREN_OFF:  Buffer.from([0xb9, 0x00, 0x00, 0x00, 0xea, 0x03, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00]),
  IMAGE_COLOR: Buffer.from([0xc5, 0x00, 0x00, 0x00, 0xe9, 0x03, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00]),
  IMAGE_BW:    Buffer.from([0xc5, 0x00, 0x00, 0x00, 0xea, 0x03, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00]),
  IMAGE_AUTO:  Buffer.from([0xc5, 0x00, 0x00, 0x00, 0xeb, 0x03, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00]),
  IMAGE_FLIP:  Buffer.from([0xbe, 0x00, 0x00, 0x00, 0xe8, 0x03, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00]),
};

const STATIC_KEY = Buffer.from('macrovideo+*#!^@', 'ascii');
const RAND_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
const JPEG_SOI = Buffer.from([0xff, 0xd8]);
const JPEG_EOI = Buffer.from([0xff, 0xd9]);

function aesEcbEncryptInPlace(buf, key) {
  const cipher = crypto.createCipheriv('aes-128-ecb', key, null);
  cipher.setAutoPadding(false);
  const enc = Buffer.concat([cipher.update(buf), cipher.final()]);
  enc.copy(buf);
}

function generatePassword(password = '') {
  const rk = Buffer.alloc(16);
  for (let i = 0; i < 16; i += 1) {
    rk[i] = RAND_CHARS.charCodeAt(crypto.randomInt(RAND_CHARS.length));
  }
  const pad = Buffer.alloc(48);
  const pb = Buffer.from(password, 'ascii');
  pb.copy(pad, 0, 0, Math.min(pb.length, 48));

  aesEcbEncryptInPlace(pad, STATIC_KEY);
  aesEcbEncryptInPlace(pad, rk);

  return Buffer.concat([rk, pad]); // 64 bytes
}

function generateMediaKey(authTicket) {
  const key = Buffer.alloc(16);
  key.writeUInt32LE(authTicket >>> 0, 0);
  key.writeBigUInt64LE(0x618123462c14795cn, 4);
  key.writeUInt32LE(0x82800df0 >>> 0, 12);
  return key;
}

function decryptVideoFrame(buf, aesKey) {
  const len = buf.length;
  for (let offset = 0; offset + 64 <= len; offset += 80) {
    const decipher = crypto.createDecipheriv('aes-128-ecb', aesKey, null);
    decipher.setAutoPadding(false);
    const chunk = buf.subarray(offset, offset + 64);
    const dec = Buffer.concat([decipher.update(chunk), decipher.final()]);
    dec.copy(buf, offset);
  }
}

function decryptAudioFrame(buf, aesKey) {
  const aligned = Math.floor(buf.length / 16) * 16;
  if (aligned <= 0) return;
  const decipher = crypto.createDecipheriv('aes-128-ecb', aesKey, null);
  decipher.setAutoPadding(false);
  const dec = Buffer.concat([decipher.update(buf.subarray(0, aligned)), decipher.final()]);
  dec.copy(buf, 0);
}

function decryptMediaPre2k(buf, aesKey) {
  const aligned = Math.floor(buf.length / 16) * 16;
  if (aligned <= 0) return;
  const decipher = crypto.createDecipheriv('aes-128-ecb', aesKey, null);
  decipher.setAutoPadding(false);
  const dec = Buffer.concat([decipher.update(buf.subarray(0, aligned)), decipher.final()]);
  dec.copy(buf, 0);
}

function connectTcp(host, port, timeoutMs = 5000) {
  return new Promise((resolve, reject) => {
    const sock = new net.Socket();
    sock.setNoDelay(true);
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      sock.destroy();
      reject(new Error(`TCP timeout ke ${host}:${port}`));
    }, timeoutMs);

    sock.once('connect', () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(sock);
    });
    sock.once('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(err);
    });
    sock.connect(port, host);
  });
}

function readSocketBytes(sock, expectedMin, timeoutMs = 5000) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    let done = false;

    const finish = (err) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      sock.removeListener('data', onData);
      sock.removeListener('error', onErr);
      sock.removeListener('close', onClose);
      if (err) reject(err);
      else resolve(Buffer.concat(chunks));
    };

    const onData = (chunk) => {
      chunks.push(chunk);
      total += chunk.length;
      if (total >= expectedMin) finish(null);
    };
    const onErr = (err) => finish(err);
    const onClose = () => finish(total > 0 ? null : new Error('Koneksi ditutup sebelum respon diterima'));

    const timer = setTimeout(() => {
      finish(total > 0 ? null : new Error('Timeout menunggu respon kamera'));
    }, timeoutMs);

    sock.on('data', onData);
    sock.once('error', onErr);
    sock.once('close', onClose);
  });
}

/**
 * Pure Node.js native V380 / V380 Pro client (ported from PyanSofyan/V380Decoder + prsyahmi/v380).
 * Auto-negotiates firmware auth variants (unknown2=31 vs 2 vs 1, username admin vs deviceId, encrypted vs plain pw)
 * and supports both H.264/H.265 (0x00/0x01/0x28/0x29) and native MJPEG (0x09) streams.
 */
export class V380Session extends EventEmitter {
  constructor(config) {
    super();
    this.id = config.id;
    this.deviceId = Number.parseInt(String(config.deviceId || '0'), 10);
    this.ip = config.ip || '';
    this.port = Number(config.port || 8800);
    this.username = config.username || 'admin';
    this.password = config.password || '';
    this.source = config.source === 'cloud' ? 'cloud' : 'lan';
    this.quality = config.quality === 'sd' ? 0 : 1;

    this.streamSocket = null;
    this.running = false;
    this.authTicket = 0;
    this.sessionId = 0;
    this.deviceVersion = 0;
    this.communicationVersion = 0;
    this.frameWidth = 1280;
    this.frameHeight = 720;
    this.aesKey = null;
    this.activeHost = this.ip;
    this.negotiatedVariant = null;

    this.sirenTimer = null;
    this.sirenStopTimeout = null;
    this.reconnectTimer = null;
    this.watchdogTimer = null;
    this.lastFrameAt = 0;
  }

  start() {
    if (this.running) return;
    this.running = true;
    this._connectLoop();
  }

  stop() {
    this.running = false;
    this.sirenOff();
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    if (this.watchdogTimer) clearInterval(this.watchdogTimer);
    this.reconnectTimer = null;
    this.watchdogTimer = null;
    if (this.streamSocket) {
      try { this.streamSocket.destroy(); } catch {}
      this.streamSocket = null;
    }
    this.emit('status', { state: 'offline', message: 'Dihentikan' });
  }

  async _connectLoop() {
    if (!this.running) return;
    try {
      this.emit('status', { state: 'connecting', message: 'Menghubungkan ke kamera V380...' });

      if (this.source === 'cloud' || !this.ip) {
        this.emit('status', { state: 'connecting', message: 'Mencari server V380 Cloud Relay...' });
        this.activeHost = await resolveCloudRelayIp(this.deviceId);
      } else {
        this.activeHost = this.ip;
      }

      await this._getAuthTicketAuto();
      await this._streamLoginAndStart();
    } catch (err) {
      if (!this.running) return;
      console.error(`[V380:${this.deviceId}] ${err.message}`);
      this.emit('status', { state: 'reconnecting', message: err.message });
      this._scheduleReconnect(4000);
    }
  }

  _scheduleReconnect(delayMs = 4000) {
    if (!this.running) return;
    if (this.streamSocket) {
      try { this.streamSocket.destroy(); } catch {}
      this.streamSocket = null;
    }
    if (this.watchdogTimer) {
      clearInterval(this.watchdogTimer);
      this.watchdogTimer = null;
    }
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = setTimeout(() => this._connectLoop(), delayMs);
  }

  async _tryAuthVariant({ versionByte, username, encryptPw, unknown1 }) {
    const authSock = await connectTcp(this.activeHost, this.port, 4500);
    try {
      const pwBuf = encryptPw
        ? generatePassword(this.password)
        : Buffer.from(this.password, 'ascii');
      const userBuf = Buffer.from(username, 'ascii');
      const cmd1167 = Buffer.alloc(520);
      cmd1167.writeUInt32LE(1167, 0);

      if (this.source === 'lan') {
        cmd1167.writeUInt32LE(unknown1, 4);
        cmd1167[8] = versionByte;
        cmd1167.writeUInt32LE(1, 9);
        cmd1167.writeUInt32LE(this.deviceId >>> 0, 13);
        userBuf.copy(cmd1167, 49, 0, Math.min(userBuf.length, 32));
        pwBuf.copy(cmd1167, 81, 0, Math.min(pwBuf.length, 64));
      } else {
        cmd1167.writeUInt32LE(1022, 4);
        cmd1167[8] = versionByte;
        cmd1167.writeUInt32LE(1, 9);
        cmd1167.writeUInt32LE(this.deviceId >>> 0, 13);
        const hostBuf = Buffer.from(`${this.deviceId}.nvdvr.net`, 'ascii');
        hostBuf.copy(cmd1167, 17, 0, Math.min(hostBuf.length, 50));
        cmd1167.writeUInt32LE(this.port >>> 0, 67);
        userBuf.copy(cmd1167, 71, 0, Math.min(userBuf.length, 32));
        pwBuf.copy(cmd1167, 103, 0, Math.min(pwBuf.length, 64));
      }

      authSock.write(cmd1167);
      const resp = await readSocketBytes(authSock, 256, 4500);
      if (resp.length < 25) return { ok: false, code: -1, error: 'Respon auth terlalu pendek' };

      const respCmd = resp.readUInt32LE(0);
      if (respCmd !== 1168) return { ok: false, code: -2, error: `Respon auth tidak dikenali (cmd ${respCmd})` };

      const loginResult = resp.readUInt32LE(4);
      if (loginResult !== 1001) {
        return { ok: false, code: loginResult };
      }

      this.deviceVersion = resp[12];
      this.authTicket = resp.readUInt32LE(13);
      this.sessionId = resp.readUInt32LE(17);
      this.aesKey = this.deviceVersion > 30 ? generateMediaKey(this.authTicket) : null;
      return { ok: true, code: 1001 };
    } finally {
      try { authSock.destroy(); } catch {}
    }
  }

  async _getAuthTicketAuto() {
    const devStr = String(this.deviceId);
    const baseUser = this.username || 'admin';

    const variants = this.negotiatedVariant
      ? [this.negotiatedVariant]
      : [
          // 1. PyanSofyan/V380Decoder (newer V380 Pro v31+, username = configured/admin)
          { label: 'v31/admin/aes', versionByte: 31, username: baseUser, encryptPw: true, unknown1: 120 },
          // 2. Newer V380 Pro v31+ where username = Device ID (e.g. 72644816)
          { label: 'v31/devId/aes', versionByte: 31, username: devStr, encryptPw: true, unknown1: 120 },
          // 3. prsyahmi/v380 classic & Xiongmai V380 Pro (v2)
          { label: 'v2/admin/aes', versionByte: 2, username: baseUser, encryptPw: true, unknown1: 120 },
          { label: 'v2/devId/aes', versionByte: 2, username: devStr, encryptPw: true, unknown1: 120 },
          // 4. Plain password fallback (older unencrypted V380)
          { label: 'v31/admin/plain', versionByte: 31, username: baseUser, encryptPw: false, unknown1: 120 },
          { label: 'v2/admin/plain', versionByte: 2, username: baseUser, encryptPw: false, unknown1: 120 },
        ];

    let lastCode = 0;
    let lastErr = '';
    let acceptedUserNeedsPw = null;

    for (const v of variants) {
      const res = await this._tryAuthVariant(v);
      console.log(`[V380:${this.deviceId}] Auth try ${v.label} -> code=${res.code}`);
      if (res.ok) {
        this.negotiatedVariant = v;
        console.log(
          `[V380:${this.deviceId}] Auth OK (${v.label}) ticket=${this.authTicket} sessionId=${this.sessionId} deviceVersion=${this.deviceVersion}`
        );
        return;
      }
      lastCode = res.code;
      lastErr = res.error || '';
      if (res.code === 1012) {
        acceptedUserNeedsPw = v.username;
        break;
      }
    }

    this.negotiatedVariant = null;
    if (acceptedUserNeedsPw !== null) {
      throw new Error(
        `Password kamera diperlukan / salah (username "${acceptedUserNeedsPw}" diterima kamera).`
      );
    }
    if (lastCode === 1011) {
      throw new Error('Username/protokol ditolak kamera (kode 1011).');
    }
    if (lastCode === 1018) {
      throw new Error('Device ID kamera tidak cocok (kode 1018).');
    }
    throw new Error(lastErr || `Login kamera gagal (kode ${lastCode})`);
  }

  async _streamLoginAndStart() {
    const streamVersions = [20, 21, 0, 1];
    let connectedSock = null;
    let resp401 = null;

    let negotiatedSv = 20;
    for (const sv of streamVersions) {
      const sock = await connectTcp(this.activeHost, this.port, 5000);
      const cmd301 = Buffer.alloc(256);
      cmd301.writeUInt32LE(301, 0);
      if (this.source === 'lan') {
        cmd301.writeUInt32LE(this.deviceId >>> 0, 4);
        cmd301.writeUInt32LE(0, 8);
        cmd301.writeUInt16LE(sv, 12);
        cmd301.writeUInt32LE(this.authTicket >>> 0, 14);
        cmd301.writeUInt32LE(4097, 22); // audio on
        cmd301.writeUInt32LE(this.quality, 26); // 1=HD, 0=SD
      } else {
        cmd301.writeUInt32LE(1022, 4);
        const hostBuf = Buffer.from(`${this.deviceId}.nvdvr.net`, 'ascii');
        hostBuf.copy(cmd301, 8, 0, Math.min(hostBuf.length, 32));
        cmd301.writeUInt16LE(this.port & 0xffff, 58);
        cmd301.writeUInt16LE(0, 60);
        cmd301.writeUInt32LE(this.deviceId >>> 0, 62);
        cmd301.writeUInt32LE(this.authTicket >>> 0, 66);
        cmd301.writeUInt32LE(this.sessionId >>> 0, 70);
        cmd301.writeUInt32LE(0, 74);
        cmd301[78] = sv;
        cmd301.writeUInt32LE(0x1001, 79);
        cmd301.writeUInt32LE(this.quality ? 1 : 0, 83);
      }

      sock.write(cmd301);
      const resp = await readSocketBytes(sock, 16, 5000);
      if (resp.length >= 8 && resp.readUInt32LE(0) === 401) {
        const result = resp.readInt32LE(4);
        const accepted =
          this.source === 'cloud'
            ? (result === 1001 || result === 402)
            : (result !== -11 && result !== -12 && result !== 100);
        if (accepted) {
          connectedSock = sock;
          resp401 = resp;
          negotiatedSv = sv;
          break;
        }
        const rejHex = resp.subarray(0, Math.min(resp.length, 32)).toString('hex');
        console.log(`[V380:${this.deviceId}] StreamLogin (${this.source}) sv=${sv} rejected result=${result} len=${resp.length} hex=${rejHex}`);
      } else {
        console.log(`[V380:${this.deviceId}] StreamLogin (${this.source}) sv=${sv} bad resp len=${resp.length} hex=${resp.subarray(0, 16).toString('hex')}`);
      }
      try { sock.destroy(); } catch {}
    }

    if (!connectedSock || !resp401) {
      throw new Error('Stream ditolak kamera pada semua mode');
    }

    this.streamSocket = connectedSock;
    this.detectedDecryptMode = null;

    if (resp401.length >= 25) {
      const respCommVer = resp401.readUInt16LE(8);
      const w = resp401.readUInt32LE(10);
      const h = resp401.readUInt32LE(14);
      this.communicationVersion = respCommVer || negotiatedSv;
      if (w >= 160 && w <= 4096) this.frameWidth = w;
      if (h >= 120 && h <= 3072) this.frameHeight = h;
    } else {
      this.communicationVersion = negotiatedSv;
    }

    const resp401Result = resp401.readInt32LE(4);
    const resp401Hex = resp401.subarray(0, Math.min(resp401.length, 48)).toString('hex');
    console.log(
      `[V380:${this.deviceId}] StreamLogin OK (${this.source}) sv=${negotiatedSv} commVer=${this.communicationVersion} result=${resp401Result} size=${this.frameWidth}x${this.frameHeight} respLen=${resp401.length} hex=${resp401Hex}`
    );

    // Start stream (cmd 303):
    // In prsyahmi/v380, cmd303 offset 4 is uint32_t = loginResp.v21 (e.g. 1001/402/100).
    // Newer LAN cameras sometimes expect 0x3001 (12289).
    const sendStart = (val, label) => {
      if (!connectedSock || connectedSock.destroyed) return;
      const cmd303 = Buffer.alloc(256);
      cmd303.writeUInt32LE(303, 0);
      cmd303.writeUInt32LE(val >>> 0, 4);
      console.log(`[V380:${this.deviceId}] Send cmd303 (${label}) val=${val} (0x${(val >>> 0).toString(16)})`);
      try {
        connectedSock.write(cmd303);
      } catch {}
    };

    if (this.source === 'cloud' && resp401Result > 0) {
      sendStart(resp401Result, 'v21');
    } else {
      sendStart(0x3001, '0x3001');
    }

    this.lastFrameAt = Date.now();
    this.emit('status', {
      state: 'online',
      message: 'Live',
      width: this.frameWidth,
      height: this.frameHeight,
      deviceVersion: this.deviceVersion,
      encrypted: Boolean(this.aesKey),
    });

    this._attachFrameParser(connectedSock, sendStart, resp401Result);
  }

  _findStartCode(buf) {
    const searchEnd = Math.min(24, buf.length - 3);
    for (let i = 0; i < searchEnd; i += 1) {
      if (buf[i] === 0 && buf[i + 1] === 0 && buf[i + 2] === 1) {
        return i > 0 && buf[i - 1] === 0 ? i - 1 : i;
      }
    }
    return -1;
  }

  _decryptVideoAuto(rawMedia) {
    if (!this.aesKey) {
      return { buf: Buffer.from(rawMedia), mode: 'plain', scPos: this._findStartCode(rawMedia) };
    }

    const tryMode = (mode) => {
      const copy = Buffer.from(rawMedia);
      if (mode === 'pre2k') decryptMediaPre2k(copy, this.aesKey);
      else if (mode === 'stride80') decryptVideoFrame(copy, this.aesKey);
      const scPos = this._findStartCode(copy);
      const hasJpeg = scPos < 0 && copy.indexOf(JPEG_SOI) >= 0;
      return { buf: copy, mode, scPos, ok: scPos >= 0 || hasJpeg };
    };

    if (this.detectedDecryptMode) {
      const res = tryMode(this.detectedDecryptMode);
      if (res.ok) return res;
    }

    const order =
      this.communicationVersion === 21
        ? ['pre2k', 'stride80', 'plain']
        : ['stride80', 'pre2k', 'plain'];

    for (const m of order) {
      const res = tryMode(m);
      if (res.ok) {
        if (this.detectedDecryptMode !== m) {
          this.detectedDecryptMode = m;
          console.log(`[V380:${this.deviceId}] Auto-detected video decrypt mode=${m} (scPos=${res.scPos})`);
        }
        return res;
      }
    }

    return tryMode(order[0]);
  }

  _attachFrameParser(sock, sendStart, resp401Result) {
    let rxBuf = Buffer.alloc(0);
    let videoFrags = [];
    let videoTotal = 0;
    let audioFrags = [];
    let audioTotal = 0;
    let totalRxBytes = 0;
    let decodedVideoFrames = 0;
    let loggedFirstRx = false;
    let loggedFirstPkt = false;
    let loggedFirstDrop = false;

    const retryTimers = [];
    const clearRetries = () => {
      while (retryTimers.length) clearTimeout(retryTimers.pop());
    };
    if (typeof sendStart === 'function') {
      retryTimers.push(
        setTimeout(() => {
          if (this.running && totalRxBytes === 0 && !sock.destroyed) {
            sendStart(resp401Result === 0x3001 ? 1001 : 0x3001, 'fallback-0x3001');
          }
        }, 3000)
      );
      retryTimers.push(
        setTimeout(() => {
          if (this.running && totalRxBytes === 0 && !sock.destroyed) {
            sendStart(0x1001, 'fallback-0x1001');
          }
        }, 6500)
      );
      retryTimers.push(
        setTimeout(() => {
          if (this.running && totalRxBytes === 0 && !sock.destroyed) {
            sendStart(1, 'fallback-1');
          }
        }, 10000)
      );
    }
    sock.once('data', () => clearRetries());
    sock.once('close', () => clearRetries());

    const processBuffer = () => {
      while (rxBuf.length >= 12) {
        if (rxBuf[0] !== 0x7f) {
          const nextSync = rxBuf.indexOf(0x7f, 1);
          if (nextSync === -1) {
            rxBuf = Buffer.alloc(0);
            return;
          }
          rxBuf = rxBuf.subarray(nextSync);
          if (rxBuf.length < 12) return;
        }

        const type = rxBuf[1];
        const totalFrame = rxBuf.readUInt16LE(3);
        const curFrame = rxBuf.readUInt16LE(5);
        const payLen = rxBuf.readUInt16LE(7);

        if (!loggedFirstPkt) {
          loggedFirstPkt = true;
          console.log(
            `[V380:${this.deviceId}] First 0x7f pkt type=0x${type.toString(16)} total=${totalFrame} cur=${curFrame} payLen=${payLen} hdr=${rxBuf.subarray(0, 12).toString('hex')}`
          );
        }

        if (payLen === 0 || payLen > 20000 || totalFrame === 0 || curFrame >= totalFrame) {
          rxBuf = rxBuf.subarray(1);
          continue;
        }

        if (rxBuf.length < 12 + payLen) return;

        const payloadChunk = Buffer.from(rxBuf.subarray(12, 12 + payLen));
        rxBuf = rxBuf.subarray(12 + payLen);

        // Video frames: 0x00=I-frame, 0x01=P-frame, 0x09=MJPEG, 0x28/0x29=alt-video (fw v32+)
        if (type === 0x00 || type === 0x01 || type === 0x09 || type === 0x28 || type === 0x29) {
          if (curFrame === 0 || totalFrame !== videoTotal) {
            videoFrags = [];
            videoTotal = totalFrame;
          }
          videoFrags.push(payloadChunk);
          if (curFrame !== totalFrame - 1) continue;

          const full = Buffer.concat(videoFrags);
          videoFrags = [];
          if (full.length <= 16) continue;

          const rawMedia = full.subarray(16);
          const { buf: media, scPos } = this._decryptVideoAuto(rawMedia);

          // Native MJPEG frame (0x09)
          if (type === 0x09) {
            const soi = media.indexOf(JPEG_SOI);
            const eoi = soi >= 0 ? media.lastIndexOf(JPEG_EOI) : -1;
            if (soi >= 0 && eoi > soi) {
              const jpeg = Buffer.from(media.subarray(soi, eoi + 2));
              decodedVideoFrames += 1;
              this.lastFrameAt = Date.now();
              this.emit('mjpeg', jpeg);
            }
            continue;
          }

          if (scPos < 0) {
            // Check if JPEG arrived inside non-0x09 frame
            const soi = media.indexOf(JPEG_SOI);
            const eoi = soi >= 0 ? media.lastIndexOf(JPEG_EOI) : -1;
            if (soi >= 0 && eoi > soi) {
              decodedVideoFrames += 1;
              this.lastFrameAt = Date.now();
              this.emit('mjpeg', Buffer.from(media.subarray(soi, eoi + 2)));
            } else if (!loggedFirstDrop) {
              loggedFirstDrop = true;
              console.log(
                `[V380:${this.deviceId}] Dropped video frame type=0x${type.toString(16)} len=${media.length} head=${media.subarray(0, 24).toString('hex')}`
              );
            }
            continue;
          }

          const nalPayload = scPos > 0 ? media.subarray(scPos) : media;
          decodedVideoFrames += 1;
          this.lastFrameAt = Date.now();
          this.emit('video', nalPayload, {
            isIFrame: type === 0x00 || type === 0x28,
            rawType: type,
          });
        } else if (type === 0x1a) {
          if (curFrame === 0 || totalFrame !== audioTotal) {
            audioFrags = [];
            audioTotal = totalFrame;
          }
          audioFrags.push(payloadChunk);
          if (curFrame !== totalFrame - 1) continue;

          const full = Buffer.concat(audioFrags);
          audioFrags = [];
          if (full.length <= 16) continue;

          const media = Buffer.from(full.subarray(16));
          if (this.aesKey) {
            if (this.communicationVersion === 21) decryptMediaPre2k(media, this.aesKey);
            else decryptAudioFrame(media, this.aesKey);
          }
          this.emit('audio', media);
        }
      }
    };

    sock.on('data', (chunk) => {
      totalRxBytes += chunk.length;
      if (!loggedFirstRx) {
        loggedFirstRx = true;
        console.log(
          `[V380:${this.deviceId}] First stream RX len=${chunk.length} head=${chunk.subarray(0, 24).toString('hex')}`
        );
      }
      rxBuf = rxBuf.length === 0 ? chunk : Buffer.concat([rxBuf, chunk]);
      try {
        processBuffer();
      } catch {
        rxBuf = Buffer.alloc(0);
      }
    });

    sock.once('error', (err) => {
      if (!this.running) return;
      this.emit('status', { state: 'reconnecting', message: err.message });
      this._scheduleReconnect(3000);
    });

    sock.once('close', () => {
      if (!this.running) return;
      console.log(`[V380:${this.deviceId}] Stream socket closed (rxBytes=${totalRxBytes}, frames=${decodedVideoFrames})`);
      this.emit('status', { state: 'reconnecting', message: 'Stream terputus, menyambung ulang...' });
      this._scheduleReconnect(3000);
    });

    if (this.watchdogTimer) clearInterval(this.watchdogTimer);
    this.watchdogTimer = setInterval(() => {
      if (!this.running) return;
      if (Date.now() - this.lastFrameAt > 18000) {
        console.log(`[V380:${this.deviceId}] Watchdog >18s no frame (rxBytes=${totalRxBytes}, frames=${decodedVideoFrames})`);
        this.emit('status', { state: 'reconnecting', message: 'Tidak ada frame >18d, menyambung ulang...' });
        this._scheduleReconnect(1500);
      }
    }, 6000);
  }

  sendControl(buf) {
    if (!this.streamSocket || this.streamSocket.destroyed) return false;
    try {
      this.streamSocket.write(buf);
      return true;
    } catch {
      return false;
    }
  }

  ptz(direction) {
    const map = {
      up: V380_COMMANDS.PTZ_UP,
      down: V380_COMMANDS.PTZ_DOWN,
      left: V380_COMMANDS.PTZ_LEFT,
      right: V380_COMMANDS.PTZ_RIGHT,
      stop: V380_COMMANDS.PTZ_STOP,
    };
    const cmd = map[direction];
    if (!cmd) return false;
    const ok = this.sendControl(cmd);
    if (ok && direction !== 'stop') {
      setTimeout(() => this.sendControl(V380_COMMANDS.PTZ_STOP), 450);
    }
    return ok;
  }

  light(mode) {
    const map = {
      on: V380_COMMANDS.LIGHT_ON,
      off: V380_COMMANDS.LIGHT_OFF,
      auto: V380_COMMANDS.LIGHT_AUTO,
    };
    return map[mode] ? this.sendControl(map[mode]) : false;
  }

  image(mode) {
    const map = {
      color: V380_COMMANDS.IMAGE_COLOR,
      bw: V380_COMMANDS.IMAGE_BW,
      auto: V380_COMMANDS.IMAGE_AUTO,
      flip: V380_COMMANDS.IMAGE_FLIP,
    };
    return map[mode] ? this.sendControl(map[mode]) : false;
  }

  sirenOn(seconds = 8) {
    this.sirenOff();
    const ok = this.sendControl(V380_COMMANDS.SIREN_ON);
    if (!ok) return false;
    const clamped = Math.max(1, Math.min(60, Number(seconds) || 8));
    this.sirenTimer = setInterval(() => this.sendControl(V380_COMMANDS.SIREN_ON), 500);
    this.sirenStopTimeout = setTimeout(() => this.sirenOff(), clamped * 1000);
    return true;
  }

  sirenOff() {
    if (this.sirenTimer) clearInterval(this.sirenTimer);
    if (this.sirenStopTimeout) clearTimeout(this.sirenStopTimeout);
    this.sirenTimer = null;
    this.sirenStopTimeout = null;
    return this.sendControl(V380_COMMANDS.SIREN_OFF);
  }
}
