const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const os = require('os');
const { classifyPage, coarseAnalysis } = require('./activity-clues');
const { windowSubject } = require('./activity-names');
const { spawn, execFile } = require('child_process');
const { createInterface } = require('readline');

const SAMPLE_INTERVAL_MS = 15 * 1000;
const SWITCH_SETTLE_MS = 2 * 1000;
const MIN_FRAME_MS = 45_000;
const STEADY_FRAME_MS = 180_000;
const MAX_PENDING = 4;
const lowMemory = () => os.freemem() < 768 * 1024 * 1024;
const IDLE_THRESHOLD_MS = 120 * 1000;
const MAX_FRAME_CACHE_BYTES = 2 * 1024 * 1024 * 1024;
const MAX_FRAME_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const DPAPI_ENTROPY = 'cyberboss-life-frame-key-v1';

const DEFAULT_EXCLUDED_APPS = new Set([
  'keepass', 'keepassxc', '1password', 'bitwarden', 'keeper', 'dashlane',
  'credentialuibroker', 'credentialuiboker', 'consent', 'logonui', 'lockapp',
  'lastpass', 'enpass', 'roboform', 'alipay', 'unionpay', 'bankofchina',
  'icbc', 'ccb', 'abc', 'cmb', 'cmbc', 'boc', 'citibank', 'hsbc', 'paypal',
]);

const SENSITIVE_TITLE_RE = /密码|password|passcode|支付|付款|收银|pay(ment)?|checkout|银行|bank|验证码|otp|登录|sign ?in|log ?in|wallet|钱包/i;

function normalizeApp(value) {
  return String(value || '').trim().replace(/\.exe$/i, '').toLowerCase();
}

function dpapi(buffer, decrypt = false) {
  const entropyArg = Buffer.from(DPAPI_ENTROPY, 'utf8').toString('base64');
  const script = [
    "$ErrorActionPreference='Stop'",
    'Add-Type -AssemblyName System.Security',
    '$data=[Convert]::FromBase64String([Console]::In.ReadToEnd())',
    `$entropy=[Convert]::FromBase64String('${entropyArg}')`,
    '$bytes=[Security.Cryptography.ProtectedData]::' + (decrypt ? 'Unprotect' : 'Protect') +
      '($data,$entropy,[Security.Cryptography.DataProtectionScope]::CurrentUser)',
    '[Console]::Out.Write([Convert]::ToBase64String($bytes))',
  ].join(';');
  return new Promise((resolve, reject) => {
    const child = execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', script],
      { windowsHide: true, timeout: 15000, maxBuffer: 2 * 1024 * 1024 },
      (error, stdout) => {
        if (error || !stdout.trim()) return reject(new Error(decrypt ? '无法解密帧缓存密钥' : '无法保护帧缓存密钥'));
        try { resolve(Buffer.from(stdout.trim(), 'base64')); }
        catch (err) { reject(err); }
      },
    );
    child.stdin.on('error', () => {});
    child.stdin.end(buffer.toString('base64'));
  });
}

function encryptFrame(key, plainBuf) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([cipher.update(plainBuf), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, enc]);
}

function decryptFrame(key, blob) {
  if (!blob || blob.length < 28) throw new Error('帧数据损坏');
  const iv = blob.subarray(0, 12);
  const tag = blob.subarray(12, 28);
  const enc = blob.subarray(28);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(enc), decipher.final()]);
}

function classifyMedia(media) {
  if (!Array.isArray(media)) return [];
  return media
    .filter(m => m && m.status === 'Playing')
    .map(m => ({
      app: normalizeApp(m.app).slice(0, 80) || 'media',
      status: 'playing',
    }));
}

class ActivityCapture {
  constructor(app, lifeLog) {
    this.app = app;
    this.lifeLog = lifeLog;
    this.framesDir = path.join(lifeLog.dir, 'frames');
    this.keyFile = path.join(lifeLog.dir, 'frame.key');
    this.frameKey = null;
    this.keyPromise = null;
    this.child = null;
    this.retry = null;
    this.settleTimer = null;
    this.pendingCapture = null; // { hwnd, at, process, title, media, obsId }
    this.lastFrameHash = '';
    this.lastRequestedAt = 0;
    this.lastPage = '';
    this.frameMode = '';
    this.lastSample = null;
    this.lastIdleMs = 0;
    this.lastFullscreen = false;
    this.lastProcess = '';
    this.lastHwnd = 0;
    this.lastReadyKind = '';
    this.lastReadyResegmentAt = 0;
    this.error = '';
    this.gaps = []; // [{start, end, reason}]
    this.diskFull = false;
    this.inMemoryTitles = new Map();
    fs.mkdirSync(this.framesDir, { recursive: true });
  }

  get paused() {
    return this.app.store.data.settings.activityCaptureEnabled === false;
  }

  get enabled() {
    return process.platform === 'win32' && !this.paused && !this.app.stopped;
  }

  async ensureKey() {
    if (this.frameKey) return this.frameKey;
    if (this.keyPromise) return this.keyPromise;
    this.keyPromise = (async () => {
      fs.mkdirSync(this.lifeLog.dir, { recursive: true });
      if (fs.existsSync(this.keyFile)) {
        const enc = fs.readFileSync(this.keyFile);
        this.frameKey = await dpapi(enc, true);
      } else {
        const raw = crypto.randomBytes(32);
        const enc = await dpapi(raw, false);
        fs.writeFileSync(this.keyFile, enc);
        this.frameKey = raw;
      }
      return this.frameKey;
    })();
    try { return await this.keyPromise; }
    finally { this.keyPromise = null; }
  }

  isExcluded(procName, title) {
    const p = normalizeApp(procName);
    if (!p) return false;
    if (DEFAULT_EXCLUDED_APPS.has(p)) return true;
    const userExcluded = this.lifeLog.getExcludedApps();
    if (userExcluded.includes(p)) return true;
    if (title && SENSITIVE_TITLE_RE.test(title)) return true;
    return false;
  }

  frameCacheBytes() {
    let total = 0;
    try {
      for (const name of fs.readdirSync(this.framesDir)) {
        if (!name.endsWith('.bin')) continue;
        try { total += fs.statSync(path.join(this.framesDir, name)).size; } catch {}
      }
    } catch {}
    return total;
  }

  pruneExpiredFrames() {
    const cutoff = Date.now() - MAX_FRAME_AGE_MS;
    try {
      for (const name of fs.readdirSync(this.framesDir)) {
        if (!name.endsWith('.bin')) continue;
        const full = path.join(this.framesDir, name);
        try {
          const st = fs.statSync(full);
          if (st.mtimeMs < cutoff) fs.unlinkSync(full);
        } catch {}
      }
    } catch {}
  }

  sync() {
    if (!this.enabled) {
      this.stop();
      return;
    }
    if (this.child || this.retry) return;
    this.error = '';
    this.pruneExpiredFrames();
    const scriptPath = path.join(__dirname, 'activity-capture.ps1');
    if (!fs.existsSync(scriptPath)) {
      this.error = '缺少采集脚本 activity-capture.ps1';
      this.app.changed();
      return;
    }
    // Keep the command line short even as the native capture helper grows.
    const child = spawn(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', '& ([ScriptBlock]::Create([IO.File]::ReadAllText($env:CYBERBOSS_CAPTURE_FILE)))'],
      { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env,
        CYBERBOSS_CAPTURE_FILE: scriptPath, CYBERBOSS_WATCH_PARENT: String(process.pid) } },
    );
    this.child = child;
    let stderrBuf = '';
    child.stderr.on('data', bytes => { stderrBuf = (stderrBuf + bytes.toString()).slice(-500); });
    const rl = createInterface({ input: child.stdout });
    rl.on('line', line => {
      if (this.child !== child) return;
      let msg;
      try { msg = JSON.parse(line); } catch { return; }
      if (msg.type === 'sample') this.handleSample(msg);
      else if (msg.type === 'frame') void this.handleFrame(msg);
    });
    const exited = reason => {
      if (this.child !== child) return;
      this.child = null;
      clearTimeout(this.settleTimer);
      this.settleTimer = null;
      this.pendingCapture = null;
      this.error = reason || '采集进程已退出';
      this.recordGap(this.error);
      this.app.changed();
      if (this.enabled) {
        this.retry = setTimeout(() => { this.retry = null; this.sync(); }, 30000);
      }
    };
    child.on('error', err => exited(err.message));
    child.on('close', code => exited(stderrBuf.trim() || `活动采集已退出 (${code})`));
    this.app.changed();
  }

  stop() {
    this.app.activityInference?.cancel();
    this.inMemoryTitles.clear();
    clearTimeout(this.retry); this.retry = null;
    clearTimeout(this.settleTimer); this.settleTimer = null;
    this.pendingCapture = null;
    const child = this.child;
    this.child = null;
    if (child) {
      try { child.stdin.write('quit\n'); } catch {}
      try { child.kill(); } catch {}
    }
    this.app.changed();
  }

  recordGap(reason) {
    const now = new Date().toISOString();
    const last = this.gaps[this.gaps.length - 1];
    if (last && !last.end && last.reason === reason) return;
    this.gaps.push({ start: now, end: null, reason });
    if (this.gaps.length > 20) this.gaps = this.gaps.slice(-20);
  }

  closeGap() {
    const last = this.gaps[this.gaps.length - 1];
    if (last && !last.end) last.end = new Date().toISOString();
  }

  handleSample(msg) {
    if (!this.enabled) return;
    clearTimeout(this.settleTimer);
    const at = msg.at || new Date().toISOString();
    const ts = Date.parse(at) || Date.now();
    const proc = normalizeApp(msg.process);
    const title = String(msg.title || '');
    const hwnd = Number(msg.hwnd) || 0;
    const idleMs = Number(msg.idleMs) || 0;
    const locked = !!msg.locked;
    const fullscreen = !!msg.fullscreen;
    const media = classifyMedia(msg.media).filter(m => !this.isExcluded(m.app, ''));
    const hasMedia = media.length > 0;
    const isIdle = locked || (idleMs >= IDLE_THRESHOLD_MS && !hasMedia);

    const switched = hwnd !== this.lastHwnd && hwnd !== 0;
    this.lastHwnd = hwnd;
    this.lastIdleMs = idleMs;
    this.lastFullscreen = fullscreen;
    this.lastSample = { at: ts, process: proc, idleMs, locked, fullscreen, hasMedia };
    this.frameMode = '';
    this.diskFull = false;
    this.closeGap();

    const notifyReady = (kind) => {
      const now = Date.now();
      if (kind !== this.lastReadyKind || now - this.lastReadyResegmentAt >= 60 * 1000) {
        this.lastReadyKind = kind;
        this.lastReadyResegmentAt = now;
        this.lifeLog.resegment(ts);
        this.app.pageRevisions.life = (this.app.pageRevisions.life || 0) + 1;
        this.app.changed();
      }
    };

    if (isIdle) {
      this.lastProcess = '';
      this.lifeLog.appendObservation({
        at,
        kind: locked ? 'locked' : 'idle',
        process: '',
        idleMs,
        media: [],
        status: 'ready',
        analysis: {
          activity_type: locked ? 'locked' : 'idle',
          topic: locked ? '锁屏' : '离开',
          actions: [],
          media_playing: false,
          interaction: 'none',
          uncertainty: 'low',
        },
      });
      notifyReady(locked ? 'locked' : 'idle');
      return;
    }

    if (!proc || this.isExcluded(proc, title)) {
      this.lastProcess = '隐私应用';
      this.lifeLog.appendObservation({
        at,
        kind: 'private',
        process: '隐私应用',
        private: true,
        media: [],
        status: 'ready',
        analysis: {
          activity_type: 'private',
          topic: '隐私应用',
          actions: [],
          media_playing: false,
          interaction: 'active',
          uncertainty: 'low',
        },
      });
      notifyReady('private');
      return;
    }

    this.lastProcess = proc;

    // Media-only passive observation when idle with media playing.
    if (idleMs >= IDLE_THRESHOLD_MS && hasMedia) {
      this.lifeLog.appendObservation({
        at,
        kind: 'media-only',
        process: proc,
        media: media.map(m => ({ app: m.app, status: m.status })),
        status: 'ready',
        analysis: {
          activity_type: 'media',
          topic: '媒体播放',
          actions: ['播放媒体'],
          media_playing: true,
          interaction: 'passive',
          uncertainty: 'low',
        },
      });
      notifyReady('media-only');
      return;
    }

    if (this.lifeLog.isTombstoned(ts)) return;
    const page = classifyPage(proc, title, this.lifeLog.sourcesConfig.activityLabels);
    const changed = !!this.lastPage && (switched || page !== this.lastPage);
    this.lastPage = page;
    // Preserve the sequence even if no frame can be taken or processed.
    const obs = this.lifeLog.appendObservation({
      at, kind: 'sample', process: proc, page, switched: changed,
      localSubject: windowSubject(proc, title, page),
      media: media.map(m => ({ app: m.app, status: m.status })),
      status: 'ready', analysis: coarseAnalysis(page, hasMedia),
    });
    if (lowMemory()) this.frameMode = 'memory';
    else if (this.lifeLog.pendingVisionStats().count >= MAX_PENDING) this.frameMode = 'queue';
    else if (this.app.activityVision?.backoffUntil > Date.now()) this.frameMode = 'offline';
    notifyReady('sample:' + page);
    if (this.frameMode || this.pendingCapture || !hwnd ||
        ts - this.lastRequestedAt < (changed ? MIN_FRAME_MS : STEADY_FRAME_MS)) return;
    if (this.frameCacheBytes() >= MAX_FRAME_CACHE_BYTES) {
      this.diskFull = true;
      return;
    }

    const scheduleCapture = () => {
      if (!this.child || this.paused || this.pendingCapture || lowMemory() || this.isExcluded(proc, title)) return;
      if (this.lifeLog.isTombstoned(ts)) return;
      this.lastRequestedAt = ts;
      this.inMemoryTitles.set(obs.id, { title: title.slice(0, 160) });
      // Cap transient title cache so memory cannot grow unbounded.
      if (this.inMemoryTitles.size > MAX_PENDING) {
        const oldestKey = this.inMemoryTitles.keys().next().value;
        this.inMemoryTitles.delete(oldestKey);
      }
      this.pendingCapture = { hwnd, at, obsId: obs.id, ts, proc };
      try { this.child.stdin.write(`capture ${hwnd} ${msg.seq}\n`); }
      catch { this.pendingCapture = null; this.inMemoryTitles.delete(obs.id); }
    };

    if (switched) {
      clearTimeout(this.settleTimer);
      this.settleTimer = setTimeout(() => {
        this.settleTimer = null;
        if (this.lastHwnd === hwnd) scheduleCapture();
      }, SWITCH_SETTLE_MS);
    } else {
      scheduleCapture();
    }
  }

  async handleFrame(msg) {
    const req = this.pendingCapture;
    this.pendingCapture = null;
    if (!req || !msg.frame || this.paused || this.isExcluded(req.proc, '')) {
      if (req) this.inMemoryTitles.delete(req.obsId);
      return;
    }
    if (this.lifeLog.isTombstoned(req.ts)) {
      this.lifeLog.deleteObservation(req.obsId);
      this.inMemoryTitles.delete(req.obsId);
      return;
    }
    let buf;
    try { buf = Buffer.from(msg.frame, 'base64'); } catch { return; }
    if (!buf.length) return;
    const hash = crypto.createHash('sha1').update(buf).digest('hex');
    if (hash === this.lastFrameHash) {
      this.inMemoryTitles.delete(req.obsId);
      return;
    }
    this.lastFrameHash = hash;
    try {
      const key = await this.ensureKey();
      if (this.paused || this.lifeLog.isTombstoned(req.ts) || this.isExcluded(req.proc, '')) return;
      const encrypted = encryptFrame(key, buf);
      const fileName = `${req.ts}-${req.obsId.slice(0, 8)}.bin`;
      const fullPath = path.join(this.framesDir, fileName);
      fs.writeFileSync(fullPath, encrypted);
      this.lifeLog.updateObservation(req.obsId, { frameFile: fileName, frameHash: hash, status: 'pending-vision' });
      this.app.changed();
    } catch (error) {
      this.error = error.message;
      this.inMemoryTitles.delete(req.obsId);
      this.app.changed();
    }
  }

  takeTitleHint(obsId) {
    const hint = this.inMemoryTitles.get(obsId) || null;
    this.inMemoryTitles.delete(obsId);
    return hint;
  }

  async readDecryptedFrame(frameFile) {
    if (typeof frameFile !== 'string' || !/^[\w.-]+\.bin$/.test(frameFile)) return null;
    const full = path.join(this.framesDir, frameFile);
    if (!fs.existsSync(full)) return null;
    const key = await this.ensureKey();
    return decryptFrame(key, fs.readFileSync(full));
  }

  deleteFrame(frameFile) {
    if (!frameFile) return;
    const full = path.join(this.framesDir, path.basename(frameFile));
    try { if (fs.existsSync(full)) fs.unlinkSync(full); } catch {}
  }

  view() {
    const pending = this.lifeLog.pendingVisionStats();
    return {
      running: !!this.child,
      paused: this.paused,
      supported: process.platform === 'win32',
      currentProcess: this.lastProcess,
      lastSampleAt: this.lastSample?.at ? new Date(this.lastSample.at).toISOString() : null,
      idleMs: this.lastIdleMs,
      fullscreen: this.lastFullscreen,
      backlog: pending.count,
      frameMode: this.frameMode,
      oldestPendingAt: pending.oldestAt,
      error: this.error,
      diskFull: this.diskFull,
      gaps: this.gaps.slice(-5),
      excludedApps: this.lifeLog.getExcludedApps(),
    };
  }
}

module.exports = { ActivityCapture, SAMPLE_INTERVAL_MS, MAX_FRAME_CACHE_BYTES, MAX_FRAME_AGE_MS, normalizeApp, DEFAULT_EXCLUDED_APPS, SENSITIVE_TITLE_RE, lowMemory };
