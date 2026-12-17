import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { V380Session } from './v380Protocol.js';
import { sanitizeFolderName } from './teledriveSync.js';
import { uploadMediaToTelegram } from './telegramCloud.js';

const SOI = Buffer.from([0xff, 0xd8]);
const EOI = Buffer.from([0xff, 0xd9]);

class CameraWorker {
  constructor(camera, getSettings) {
    this.camera = camera;
    this.getSettings = getSettings;

    this.v380 = null;
    this.mjpegProc = null;
    this.recProc = null;
    this.mjpegClients = new Set();
    this.latestJpeg = null;
    this.latestJpegAt = 0;
    this.jpegBuf = Buffer.alloc(0);

    this.status = {
      state: 'offline',
      message: 'Menunggu koneksi',
      width: 1280,
      height: 720,
      fps: 0,
      recording: false,
      encrypted: false,
      deviceVersion: 0,
      startedAt: null,
      lastFrameAt: null,
    };

    this.frameCounter = 0;
    this.fpsTimer = setInterval(() => {
      this.status.fps = this.frameCounter;
      this.frameCounter = 0;
    }, 1000);
  }

  start() {
    this.stop();
    if (!this.camera.enabled) {
      this.status.state = 'paused';
      this.status.message = 'Kamera dinonaktifkan';
      return;
    }

    this.status.startedAt = new Date().toISOString();
    if (this.camera.source === 'rtsp' && this.camera.rtspUrl) {
      this._startRtspPipeline();
      return;
    }

    this._startV380Pipeline();
  }

  stop() {
    if (this.v380) {
      try { this.v380.stop(); } catch {}
      this.v380 = null;
    }
    this._killProc('mjpegProc');
    this._killProc('recProc');
    this.status.recording = false;
    this.status.state = 'offline';
    this.status.message = 'Berhenti';
  }

  destroy() {
    this.stop();
    clearInterval(this.fpsTimer);
    for (const res of this.mjpegClients) {
      try { res.end(); } catch {}
    }
    this.mjpegClients.clear();
  }

  _killProc(prop) {
    const proc = this[prop];
    if (!proc) return;
    this[prop] = null;
    try { proc.stdin?.end(); } catch {}
    try { proc.kill('SIGKILL'); } catch {}
  }

  _startV380Pipeline() {
    const sourceMode = this.camera.source === 'cloud' ? 'cloud' : 'lan';
    const targetIp = this.camera.source === 'hotspot' && !this.camera.ip ? '192.168.1.1' : this.camera.ip;

    this.v380 = new V380Session({
      id: this.camera.id,
      deviceId: this.camera.deviceId,
      ip: targetIp,
      port: this.camera.port || 8800,
      username: this.camera.username || 'admin',
      password: this.camera.password || '',
      source: sourceMode,
      quality: this.camera.quality || 'hd',
    });

    this.v380.on('status', (st) => {
      this.status = { ...this.status, ...st };
    });

    this.v380.on('mjpeg', (jpegBuf) => {
      this.latestJpeg = jpegBuf;
      this.latestJpegAt = Date.now();
      this.frameCounter += 1;
      this.status.lastFrameAt = new Date().toISOString();
      if (this.status.state !== 'online') {
        this.status.state = 'online';
        this.status.message = 'Live';
      }
      this._broadcastFrame(jpegBuf);
      if (this.camera.record24x7) {
        if (!this.recProc) this._ensureRecorder('mjpeg');
        if (this.recProc?.stdin?.writable) {
          try { this.recProc.stdin.write(jpegBuf); } catch {}
        }
      }
    });

    this.v380.on('video', (nalBuf, meta) => {
      if (!this.detectedCodec) {
        this.detectedCodec = this._detectAnnexBCodec(nalBuf);
        console.log(`[CamDrive:${this.camera.deviceId}] First NAL received len=${nalBuf.length} isIFrame=${Boolean(meta?.isIFrame)} codec=${this.detectedCodec}`);
      }
      if (!this.mjpegProc) this._ensureMjpegDecoder('pipe', this.detectedCodec);
      if (this.camera.record24x7 && !this.recProc) this._ensureRecorder('pipe');
      if (this.mjpegProc?.stdin?.writable) {
        try { this.mjpegProc.stdin.write(nalBuf); } catch {}
      }
      if (this.recProc?.stdin?.writable) {
        try { this.recProc.stdin.write(nalBuf); } catch {}
      }
    });

    this.v380.start();
  }

  _detectAnnexBCodec(buf) {
    let idx = 0;
    if (buf.length >= 4 && buf[0] === 0 && buf[1] === 0 && buf[2] === 0 && buf[3] === 1) idx = 4;
    else if (buf.length >= 3 && buf[0] === 0 && buf[1] === 0 && buf[2] === 1) idx = 3;
    else return 'auto';
    const b = buf[idx];
    const hevcType = (b >> 1) & 0x3f;
    // HEVC VPS=32, SPS=33, PPS=34, IDR=19/20
    if (hevcType === 32 || hevcType === 33 || hevcType === 34 || hevcType === 19 || hevcType === 20) {
      return 'hevc';
    }
    const avcType = b & 0x1f;
    // H.264 SPS=7, PPS=8, IDR=5
    if (avcType === 7 || avcType === 8 || avcType === 5) {
      return 'h264';
    }
    return 'auto';
  }

  _startRtspPipeline() {
    this.status.state = 'connecting';
    this.status.message = 'Menghubungkan stream RTSP...';
    this._ensureMjpegDecoder('rtsp');
    if (this.camera.record24x7) {
      this._ensureRecorder('rtsp');
    }
  }

  _ensureMjpegDecoder(mode, codec = 'auto') {
    if (this.mjpegProc) return;

    const codecArgs = codec === 'h264' || codec === 'hevc' ? ['-f', codec] : [];
    const inputArgs =
      mode === 'rtsp'
        ? ['-rtsp_transport', 'tcp', '-i', this.camera.rtspUrl]
        : [
            '-fflags', 'nobuffer+discardcorrupt',
            '-flags', 'low_delay',
            '-probesize', '500000',
            '-analyzeduration', '1000000',
            ...codecArgs,
            '-i', 'pipe:0',
          ];

    const args = [
      '-hide_banner',
      '-loglevel', 'warning',
      ...inputArgs,
      '-vf', 'fps=12,scale=960:-2',
      '-q:v', '6',
      '-f', 'image2pipe',
      '-vcodec', 'mjpeg',
      'pipe:1',
    ];

    const proc = spawn('ffmpeg', args, { stdio: ['pipe', 'pipe', 'pipe'] });
    this.mjpegProc = proc;
    this.jpegBuf = Buffer.alloc(0);

    let errLines = 0;
    proc.stderr.on('data', (chunk) => {
      if (errLines < 8) {
        errLines += 1;
        console.log(`[FFmpeg:${this.camera.deviceId}] ${chunk.toString('utf8').trim().slice(0, 240)}`);
      }
    });

    proc.stdout.on('data', (chunk) => {
      this.jpegBuf = this.jpegBuf.length === 0 ? chunk : Buffer.concat([this.jpegBuf, chunk]);
      this._extractJpegs();
    });

    proc.on('close', (code) => {
      console.log(`[FFmpeg:${this.camera.deviceId}] decoder exited code=${code}`);
      if (this.mjpegProc === proc) {
        this.mjpegProc = null;
        if (this.camera.enabled && this.camera.source === 'rtsp') {
          this.status.state = 'reconnecting';
          this.status.message = 'RTSP terputus, menyambung ulang...';
          setTimeout(() => {
            if (this.camera.enabled) this._ensureMjpegDecoder('rtsp');
          }, 4000);
        }
      }
    });
  }

  _extractJpegs() {
    while (this.jpegBuf.length > 4) {
      const start = this.jpegBuf.indexOf(SOI);
      if (start < 0) {
        this.jpegBuf = Buffer.alloc(0);
        return;
      }
      const end = this.jpegBuf.indexOf(EOI, start + 2);
      if (end < 0) {
        if (start > 0) this.jpegBuf = this.jpegBuf.subarray(start);
        return;
      }

      const frame = Buffer.from(this.jpegBuf.subarray(start, end + 2));
      this.jpegBuf = this.jpegBuf.subarray(end + 2);

      this.latestJpeg = frame;
      this.latestJpegAt = Date.now();
      this.frameCounter += 1;
      this.status.lastFrameAt = new Date().toISOString();
      if (this.status.state !== 'online') {
        this.status.state = 'online';
        this.status.message = 'Live';
      }

      this._broadcastFrame(frame);
    }
  }

  _broadcastFrame(frame) {
    if (this.mjpegClients.size === 0) return;
    const header = Buffer.from(
      `--camdriveframe\r\nContent-Type: image/jpeg\r\nContent-Length: ${frame.length}\r\n\r\n`,
      'ascii'
    );
    const tail = Buffer.from('\r\n', 'ascii');
    for (const res of this.mjpegClients) {
      if (res.writableEnded || res.destroyed) {
        this.mjpegClients.delete(res);
        continue;
      }
      try {
        res.write(header);
        res.write(frame);
        res.write(tail);
      } catch {
        this.mjpegClients.delete(res);
      }
    }
  }

  _ensureRecorder(mode) {
    if (this.recProc || !this.camera.record24x7) return;
    const settings = this.getSettings();
    const safeName = sanitizeFolderName(this.camera.name);
    const dateStr = new Date().toISOString().slice(0, 10);
    const outDir = path.join(settings.videosDir, safeName, dateStr);

    try {
      fs.mkdirSync(outDir, { recursive: true });
    } catch {
      this.status.recording = false;
      return;
    }

    const outPattern = path.join(outDir, '%H-%M-%S.mp4');
    const segSec = String(Math.max(30, Number(settings.segmentSeconds || 300)));

    const inputArgs =
      mode === 'rtsp'
        ? ['-rtsp_transport', 'tcp', '-i', this.camera.rtspUrl]
        : mode === 'mjpeg'
        ? ['-f', 'mjpeg', '-r', '10', '-i', 'pipe:0']
        : ['-fflags', '+genpts', '-i', 'pipe:0'];

    const codecArgs =
      mode === 'mjpeg'
        ? ['-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p']
        : ['-c:v', 'copy'];

    const args = [
      '-hide_banner',
      '-loglevel', 'error',
      ...inputArgs,
      ...codecArgs,
      '-an',
      '-f', 'segment',
      '-segment_time', segSec,
      '-reset_timestamps', '1',
      '-strftime', '1',
      '-movflags', '+faststart',
      outPattern,
    ];

    const proc = spawn('ffmpeg', args, { stdio: ['pipe', 'ignore', 'pipe'] });
    this.recProc = proc;
    this.status.recording = true;

    proc.on('close', () => {
      if (this.recProc === proc) {
        this.recProc = null;
        this.status.recording = false;
      }
    });
  }

  setRecording(enabled) {
    this.camera.record24x7 = Boolean(enabled);
    if (!enabled) {
      this._killProc('recProc');
      this.status.recording = false;
    } else if (this.status.state === 'online') {
      this._ensureRecorder(this.camera.source === 'rtsp' ? 'rtsp' : 'pipe');
    }
  }

  attachMjpegClient(req, res) {
    res.writeHead(200, {
      'Content-Type': 'multipart/x-mixed-replace; boundary=camdriveframe',
      'Cache-Control': 'no-cache, no-store, must-revalidate',
      Pragma: 'no-cache',
      Connection: 'close',
    });

    if (this.latestJpeg) {
      res.write(`--camdriveframe\r\nContent-Type: image/jpeg\r\nContent-Length: ${this.latestJpeg.length}\r\n\r\n`);
      res.write(this.latestJpeg);
      res.write('\r\n');
    }

    this.mjpegClients.add(res);
    req.on('close', () => {
      this.mjpegClients.delete(res);
    });
  }

  saveSnapshot() {
    if (!this.latestJpeg) {
      throw new Error('Belum ada frame video aktif dari kamera ini.');
    }
    const settings = this.getSettings();
    const safeName = sanitizeFolderName(this.camera.name);
    const outDir = path.join(settings.picturesDir, safeName);
    fs.mkdirSync(outDir, { recursive: true });

    const now = new Date();
    const stamp = now.toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const filename = `${stamp}.jpg`;
    const fullPath = path.join(outDir, filename);
    fs.writeFileSync(fullPath, this.latestJpeg);

    uploadMediaToTelegram({
      filePath: fullPath,
      cameraName: this.camera.name,
      type: 'snapshot',
      settings,
    }).catch((err) => console.error(`[TelegramCloud] Snapshot upload gagal: ${err.message}`));

    return {
      filename,
      relativePath: `${safeName}/${filename}`,
      fullPath,
      size: this.latestJpeg.length,
      savedAt: now.toISOString(),
    };
  }

  control(action, value) {
    if (!this.v380) return false;
    if (action === 'ptz') return this.v380.ptz(value);
    if (action === 'light') return this.v380.light(value);
    if (action === 'image') return this.v380.image(value);
    if (action === 'siren') {
      return value === 'off' ? this.v380.sirenOff() : this.v380.sirenOn(Number(value) || 8);
    }
    return false;
  }

  toPublicJSON() {
    return {
      ...this.camera,
      password: this.camera.password ? '••••••••' : '',
      hasPassword: Boolean(this.camera.password),
      status: {
        ...this.status,
        viewers: this.mjpegClients.size,
        hasSnapshot: Boolean(this.latestJpeg),
      },
    };
  }
}

export class CameraManager {
  constructor(config, onSaveConfig) {
    this.config = config;
    this.onSaveConfig = onSaveConfig;
    this.workers = new Map();
  }

  startAll() {
    for (const cam of this.config.cameras) {
      this.startCamera(cam);
    }
  }

  startCamera(cam) {
    const existing = this.workers.get(cam.id);
    if (existing) {
      existing.destroy();
      this.workers.delete(cam.id);
    }
    const worker = new CameraWorker(cam, () => this.config.settings);
    this.workers.set(cam.id, worker);
    worker.start();
    return worker;
  }

  addOrUpdateCamera(cam) {
    const idx = this.config.cameras.findIndex((c) => c.id === cam.id || (cam.deviceId && c.deviceId === cam.deviceId));
    if (idx >= 0) {
      const merged = {
        ...this.config.cameras[idx],
        ...cam,
        id: this.config.cameras[idx].id,
      };
      this.config.cameras[idx] = merged;
      this.onSaveConfig(this.config);
      this.startCamera(merged);
      return this.workers.get(merged.id).toPublicJSON();
    }
    this.config.cameras.push(cam);
    this.onSaveConfig(this.config);
    this.startCamera(cam);
    return this.workers.get(cam.id).toPublicJSON();
  }

  removeCamera(id) {
    const worker = this.workers.get(id);
    if (worker) {
      worker.destroy();
      this.workers.delete(id);
    }
    this.config.cameras = this.config.cameras.filter((c) => c.id !== id);
    this.onSaveConfig(this.config);
  }

  getWorker(id) {
    return this.workers.get(id) || null;
  }

  listCameras() {
    return this.config.cameras.map((cam) => {
      const w = this.workers.get(cam.id);
      return w ? w.toPublicJSON() : { ...cam, status: { state: 'offline' } };
    });
  }

  shutdown() {
    for (const worker of this.workers.values()) {
      worker.destroy();
    }
    this.workers.clear();
  }
}
