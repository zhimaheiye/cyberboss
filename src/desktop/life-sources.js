const fs = require('fs');
const os = require('os');
const path = require('path');
const { McpHttpClient, extractToolPayload } = require('./mcp-http');
const { classifyPage } = require('./activity-clues');
const { shortName, windowSubject } = require('./activity-names');
const { DEFAULT_EXCLUDED_APPS, SENSITIVE_TITLE_RE, normalizeApp } = require('./activity-capture');

const CONTEXT_INTERVAL_MS = 5 * 60 * 1000;
const DEVICES_INTERVAL_MS = 30 * 60 * 1000;
const SLEEP_INTERVAL_MS = 2 * 60 * 60 * 1000;
const REMOTE_EVENT_MAX_AGE_MS = 24 * 60 * 60 * 1000;
const REMOTE_EVENT_JOIN_GAP_MS = 5 * 60 * 1000;
const REMOTE_EVENT_MAX_SPAN_MS = 3 * 60 * 1000;
// These are desktop sources. Codex's enabled flag controls its own tool catalog.
const SOURCES = Object.freeze({ activity: 'vegila', sleep: 'health' });

function readCodexMcpServers() {
  const file = path.join(os.homedir(), '.codex', 'config.toml');
  if (!fs.existsSync(file)) return [];
  let text = '';
  try { text = fs.readFileSync(file, 'utf8'); } catch { return []; }

  const sections = {};
  let current = null;
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const sec = line.match(/^\[mcp_servers\.([^\].]+)\]$/);
    if (sec && Object.values(SOURCES).includes(sec[1].replace(/^"|"$/g, ''))) {
      current = sec[1].replace(/^"|"$/g, '');
      sections[current] = { name: current, url: '', bearer: '', bearerEnvVar: '' };
      continue;
    }
    if (line.startsWith('[')) {
      current = null;
      continue;
    }
    if (!current) continue;
    const kv = line.match(/^([A-Za-z0-9_]+)\s*=\s*(.+)$/);
    if (!kv) continue;
    const key = kv[1];
    let val = kv[2].trim();
    if (val.startsWith('"') && val.endsWith('"')) val = val.slice(1, -1);
    if (key === 'url') sections[current].url = val;
    else if (key === 'bearer_token' || key === 'bearer') sections[current].bearer = val;
    else if (key === 'bearer_token_env_var') sections[current].bearerEnvVar = val;
  }

  // Secrets stay in memory only when connecting and are never persisted or exposed.
  return Object.values(sections).filter(s => /^https?:\/\//i.test(s.url));
}

function resolveBearer(server) {
  if (!server) return '';
  if (server.bearer) return server.bearer;
  if (server.bearerEnvVar && process.env[server.bearerEnvVar]) return process.env[server.bearerEnvVar];
  return '';
}

function toIso(val) {
  if (!val) return null;
  if (typeof val === 'string' && /^\d{10,13}$/.test(val)) val = Number(val);
  if (typeof val === 'number' && Number.isFinite(val)) {
    const ms = val < 1e12 ? val * 1000 : val;
    return Number.isFinite(new Date(ms).getTime()) ? new Date(ms).toISOString() : null;
  }
  const ms = Date.parse(val);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

function isLocalDeviceName(name) {
  const host = os.hostname().toLowerCase();
  const n = String(name || '').toLowerCase();
  if (!n) return false;
  return n === host || n.includes(host);
}

function sleepRows(payload, depth = 0) {
  if (depth > 5 || !payload) return null;
  if (Array.isArray(payload)) return payload;
  if (typeof payload === 'string') {
    try { return sleepRows(JSON.parse(payload), depth + 1); } catch { return null; }
  }
  if (payload.error || payload.ok === false || payload.success === false) throw new Error('华为健康返回错误，请检查授权和同步状态');
  for (const key of ['records','sleep_records','sleepRecords','items','sleeps','sleep','data','result','results','content']) {
    const list = sleepRows(payload[key], depth + 1);
    if (list) return list;
  }
  if (payload.start || payload.start_time || payload.startTime || payload.bed_time) return [payload];
  return null;
}

function parseSleepRecords(payload) {
  const list = sleepRows(payload);
  if (!list) throw new Error('华为健康已响应，但未识别睡眠列表');
  const out = [];
  for (const r of list) {
    if (!r || typeof r !== 'object') continue;
    const start = toIso(r.start || r.startTime || r.start_time || r.start_at || r.bedTime || r.bed_time || r.sleep_start || r.sleep_start_time || r.asleep_at || r.startTimeMs || r.start_time_ms);
    const end = toIso(r.end || r.endTime || r.end_time || r.end_at || r.wakeTime || r.wake_time || r.rising_time || r.sleep_end || r.sleep_end_time || r.awake_at || r.endTimeMs || r.end_time_ms);
    if (!start || !end || end <= start) continue;
    const rawKind = String(r.kind || r.type || r.sleepType || r.sleep_type || r.category || '').toLowerCase();
    let kind = 'unknown';
    if (r.is_nap === true || r.isNap === true || /nap|noon|short|小睡|午睡|零星/.test(rawKind)) kind = 'nap';
    else if (r.is_main_sleep === true || r.isMainSleep === true || /main|night|primary|主|夜间/.test(rawKind)) kind = 'main';
    const minutes = Number(r.asleepMinutes ?? r.asleep_minutes ?? r.sleep_duration_minutes ?? r.sleep_minutes ?? r.total_sleep_minutes ?? r.durationMinutes ?? r.duration_minutes ?? r.duration ?? NaN);
    const asleepMinutes = Number.isFinite(minutes) && minutes >= 0 ? minutes : null;
    const sourceId = r.id || r.record_id || r.recordId || r.sourceId || `${start}_${end}`;
    out.push({ sourceId: String(sourceId), kind, start, end, asleepMinutes, source: 'health' });
  }
  if (list.length && !out.length) throw new Error('收到睡眠记录，但无法识别起止时间');
  return { records: out, skipped: list.length - out.length };
}

function generalizeRemoteActivity(deviceType, app, label, title, excludedApps = [], labels) {
  const isPhone = /phone|android|ios|mobile/i.test(String(deviceType || ''));
  const proc = normalizeApp(app);
  const combined = `${app || ''} ${label || ''} ${title || ''}`;
  if ((proc && (DEFAULT_EXCLUDED_APPS.has(proc) || excludedApps.includes(proc))) || (combined && SENSITIVE_TITLE_RE.test(combined))) {
    return {
      activity_type: 'private',
      topic: isPhone ? '使用手机（隐私应用）' : '使用其他电脑（隐私应用）',
    };
  }
  const lower = `${app || ''} ${label || ''}`.toLowerCase();
  const page = classifyPage(lower, title || '', labels);
  if (['角色互动', '影视页面', '视频页面'].includes(page)) {
    return { activity_type: page, topic: (isPhone ? '用手机浏览' : '浏览') + (page === '角色互动' ? '角色互动页面' : page) };
  }
  if (['阅读', '学习', '写作', '音乐', '游戏', '开发'].includes(page)) {
    return { activity_type: page, topic: (isPhone ? '用手机打开' : '在另一台电脑打开') + (page === '开发' ? '开发工具' : page + '类应用') };
  }
  if (/微信|wechat|\bqq\b|telegram|discord|slack|lark|feishu|钉钉|dingtalk|短信|message|sms|mail|邮件|whatsapp|\bline\b/.test(lower)) {
    return { activity_type: 'chat', topic: isPhone ? '用手机打开通讯应用' : '使用通讯应用' };
  }
  if (/bili|哔哩|youtube|抖音|douyin|tiktok|快手|netflix|爱奇艺|腾讯视频|优酷|video|player|mpv|vlc|potplayer/.test(lower)) {
    return { activity_type: '视频页面', topic: isPhone ? '用手机浏览视频页面' : '浏览视频页面' };
  }
  if (/music|音乐|spotify|netease|网易云|qq音乐|apple music|podcast|播客/.test(lower)) {
    return { activity_type: '音乐', topic: isPhone ? '用手机打开音乐应用' : '使用音乐应用' };
  }
  if (/\b(code|vscode|cursor|windsurf|idea|webstorm|pycharm|zed|terminal|powershell|cmd|wt\.exe|bash|git|codex|antigravity|claude)\b/.test(lower)) {
    return { activity_type: 'coding', topic: isPhone ? '用手机打开开发工具' : '在另一台电脑使用开发工具' };
  }
  if (/chrome|edge|firefox|safari|brave|opera|browser|浏览器|夸克|arc/.test(lower)) {
    return { activity_type: 'browse', topic: isPhone ? '用手机浏览网页' : '在另一台电脑浏览网页' };
  }
  if (/read|阅读|kindle|微信读书|obsidian|notion|pdf|book|zotero|笔记|note/.test(lower)) {
    return { activity_type: 'reading', topic: isPhone ? '用手机阅读' : '在另一台电脑阅读' };
  }
  if (/game|steam|epic|原神|崩坏|星穹|如鸢|王者|和平|game/.test(lower)) {
    return { activity_type: 'game', topic: isPhone ? '用手机打开游戏' : '在另一台电脑打开游戏' };
  }
  return {
    activity_type: isPhone ? 'phone' : 'device',
    topic: isPhone ? '使用手机' : '使用其他电脑',
  };
}

function remoteClue(type, foreground = {}, excluded, labels) {
  const { app, label, title = '' } = foreground || {};
  const clue = generalizeRemoteActivity(type, app, label, title, excluded, labels);
  if (clue.activity_type === 'private') return clue;
  const phone = /phone|android|ios|mobile/i.test(String(type || ''));
  const localApp = (phone && shortName(label)) || shortName(normalizeApp(app));
  const localSubject = windowSubject(normalizeApp(app), String(title), clue.activity_type);
  return { ...clue, ...(localApp ? { localApp } : {}), ...(localSubject ? { localSubject } : {}) };
}

function parseVegliaEvents(deviceLabel, deviceType, events, excludedApps = [], labels) {
  if (!Array.isArray(events) || !events.length) return [];
  const cutoff = Date.now() - REMOTE_EVENT_MAX_AGE_MS;
  const rows = events
    .filter(ev => ev && typeof ev === 'object')
    .map(ev => {
      const tsIso = toIso(ev.ts || ev.start || ev.start_time || ev.at || ev.timestamp);
      const ts = tsIso ? Date.parse(tsIso) : NaN;
      return { ev, ts };
    })
    .filter(item => Number.isFinite(item.ts) && item.ts >= cutoff)
    .sort((a, b) => a.ts - b.ts);

  const spans = [];
  for (let i = 0; i < rows.length; i++) {
    const { ev, ts } = rows[i];
    const nextTs = i + 1 < rows.length ? rows[i + 1].ts : null;
    const endTs = nextTs !== null && nextTs > ts && nextTs - ts <= REMOTE_EVENT_JOIN_GAP_MS
      ? Math.min(nextTs, ts + REMOTE_EVENT_MAX_SPAN_MS)
      : ts + 60 * 1000;
    const gen = remoteClue(deviceType, ev, excludedApps, labels);
    spans.push({
      start: new Date(ts).toISOString(),
      end: new Date(Math.max(endTs, ts + 60 * 1000)).toISOString(),
      ...gen,
      device: deviceLabel,
    });
  }
  return spans;
}

function parseVegliaSnapshot(payload, isLocalFn, excludedApps = [], labels) {
  const byDevice = new Map();
  const devices = Array.isArray(payload?.devices) ? payload.devices : [];
  for (const d of devices) {
    if (!d || typeof d !== 'object') continue;
    if (isLocalFn(d)) continue;
    if (d.online !== true) continue;
    const age = Number(d.age_seconds ?? d.freshness_seconds);
    const idle = Number(d.idle_seconds);
    const isActive = d.activity_state === 'active'
      || d.screen_interactive === true
      || (Number.isFinite(idle) && idle < 120 && (!Number.isFinite(age) || age < 120));
    if (!isActive) continue;
    const tsIso = toIso(d.foreground?.ts || payload?.generated_at || d.last_seen || d.reported_at);
    const ts = tsIso ? Date.parse(tsIso) : NaN;
    if (!Number.isFinite(ts)) continue;
    const devLabel = String(d.device_id || d.device_name || 'other-device').trim();
    const gen = remoteClue(d.device_type, d.foreground, excludedApps, labels);
    if (!gen.localApp && ['phone', 'device'].includes(gen.activity_type)) continue;
    if (!byDevice.has(devLabel)) byDevice.set(devLabel, []);
    byDevice.get(devLabel).push({
      start: new Date(ts - 60 * 1000).toISOString(),
      end: new Date(ts).toISOString(),
      ...gen, observedAt: new Date(ts).toISOString(),
    });
  }
  return byDevice;
}

function defaultStatus() {
  return { lastOk: null, lastError: '', kind: 'pending', toolNames: [] };
}

class LifeSources {
  constructor(app, lifeLog) {
    this.app = app;
    this.lifeLog = lifeLog;
    this.status = {
      activity: defaultStatus(),
      sleep: defaultStatus(),
    };
    this.contextTimer = null;
    this.devicesTimer = null;
    this.sleepTimer = null;
    this.busy = { activity: false, sleep: false };
    this.localDeviceId = '';
  }

  isLikelyLocalPc(d) {
    if (!d || typeof d !== 'object') return false;
    if (isLocalDeviceName(d.device_id) || isLocalDeviceName(d.device_name)) return true;
    if (this.localDeviceId && d.device_id === this.localDeviceId) return true;
    const age = Number(d.age_seconds ?? d.freshness_seconds);
    const pid = Number(d.foreground?.pid);
    const localProc = normalizeApp(this.app.activityCapture?.lastProcess);
    const remoteProc = normalizeApp(d.foreground?.app);
    if (d.device_type === 'windows_pc' && d.online === true && Number.isFinite(age) && age < 30 && Number.isInteger(pid) && pid > 0 && localProc && remoteProc && localProc === remoteProc) {
      try {
        process.kill(pid, 0);
        this.localDeviceId = String(d.device_id || '');
        return true;
      } catch (err) {
        if (err && err.code === 'EPERM') {
          this.localDeviceId = String(d.device_id || '');
          return true;
        }
      }
    }
    return false;
  }

  findServer(name) {
    if (!name) return null;
    return readCodexMcpServers().find(s => s.name === name) || null;
  }

  createClient(name) {
    const server = this.findServer(name);
    if (!server) {
      const err = new Error(`未在 ~/.codex/config.toml 中找到 HTTP 服务 ${name}`);
      err.kind = 'offline';
      throw err;
    }
    if (server.bearerEnvVar && !resolveBearer(server)) {
      const err = new Error(`缺少环境变量 ${server.bearerEnvVar}（鉴权令牌未设置）`);
      err.kind = 'auth';
      throw err;
    }
    return new McpHttpClient({ url: server.url, bearer: resolveBearer(server) });
  }

  start() {
    if (this.contextTimer) return;
    this.initial = setTimeout(() => {
      void this.syncActivity('both');
      void this.syncSleep();
    }, 5000);
    this.contextTimer = setInterval(() => void this.syncActivity('context'), CONTEXT_INTERVAL_MS);
    this.devicesTimer = setInterval(() => void this.syncActivity('devices'), DEVICES_INTERVAL_MS);
    this.sleepTimer = setInterval(() => void this.syncSleep(), SLEEP_INTERVAL_MS);
  }

  stop() {
    clearTimeout(this.initial);
    clearInterval(this.contextTimer); this.contextTimer = null;
    clearInterval(this.devicesTimer); this.devicesTimer = null;
    clearInterval(this.sleepTimer); this.sleepTimer = null;
  }

  async retry(target) {
    if (target === 'activity') return this.syncActivity('both');
    if (target === 'sleep') return this.syncSleep();
    await Promise.all([this.syncActivity('both'), this.syncSleep()]);
  }

  async syncActivity(mode = 'context') {
    const serverName = SOURCES.activity;
    if (this.busy.activity) return;
    this.busy.activity = true;
    try {
      const client = this.createClient(serverName);
      const tools = await client.listTools();
      const names = tools.map(t => t.name);
      this.status.activity.toolNames = names;
      const hasContext = names.includes('get_context');
      const hasDevices = names.includes('get_devices_activity');
      const hasDevice = names.includes('get_device_activity');
      const hasPhone = names.includes('get_phone_activity');
      if (!hasContext && !hasDevices && !hasDevice && !hasPhone) {
        this.status.activity.kind = 'missing-tool';
        this.status.activity.lastError = '缺少 get_context / get_devices_activity / get_phone_activity 工具';
        return;
      }

      const excludedApps = this.lifeLog.getExcludedApps();
      const labels = this.lifeLog.sourcesConfig.activityLabels;
      const isLocal = d => this.isLikelyLocalPc(d);
      let spanCount = 0;

      if ((mode === 'context' || mode === 'both') && hasContext) {
        const res = await client.callTool('get_context', {});
        const payload = extractToolPayload(res);
        if (payload) {
          const byDev = parseVegliaSnapshot(payload, isLocal, excludedApps, labels);
          for (const [dev, spans] of byDev.entries()) {
            spanCount += spans.length;
            this.lifeLog.mergeDeviceSpans(dev, spans);
          }
        }
      }

      if ((mode === 'context' || mode === 'both') && hasPhone) {
        const res = await client.callTool('get_phone_activity', {});
        const payload = extractToolPayload(res);
        if (payload) {
          const spans = parseVegliaEvents('phone', 'android_phone', payload.events || [], excludedApps, labels);
          if (payload.current?.screenInteractive && payload.current?.lastHeartbeatTs) {
            const curTsIso = toIso(payload.current.lastHeartbeatTs);
            const curTs = curTsIso ? Date.parse(curTsIso) : NaN;
            if (Number.isFinite(curTs) && Date.now() - curTs < 5 * 60 * 1000) {
              const gen = remoteClue('android_phone', payload.current, excludedApps, labels);
              if (gen.localApp || gen.activity_type !== 'phone') spans.push({
                start: new Date(curTs - 60 * 1000).toISOString(),
                end: new Date(curTs).toISOString(),
                ...gen, observedAt: new Date(curTs).toISOString(),
              });
            }
          }
          if (spans.length) {
            spanCount += spans.length;
            this.lifeLog.mergeDeviceSpans('phone', spans);
          }
        }
      }

      if ((mode === 'devices' || mode === 'both') && hasDevices) {
        const res = await client.callTool('get_devices_activity', {});
        const payload = extractToolPayload(res);
        if (payload) {
          const byDev = parseVegliaSnapshot(payload, isLocal, excludedApps, labels);
          for (const [dev, spans] of byDev.entries()) {
            spanCount += spans.length;
            this.lifeLog.mergeDeviceSpans(dev, spans);
          }
          if (hasDevice && Array.isArray(payload.devices)) {
            for (const d of payload.devices) {
              if (!d?.device_id || isLocal(d)) continue;
              const age = Number(d.age_seconds);
              if (!d.online && (!Number.isFinite(age) || age >= 3600)) continue;
              try {
                const detailRes = await client.callTool('get_device_activity', { device_id: d.device_id });
                const detail = extractToolPayload(detailRes);
                if (detail && !isLocal(detail) && Array.isArray(detail.recent_activity)) {
                  const devLabel = String(detail.device_id || d.device_id).trim();
                  const spans = parseVegliaEvents(devLabel, detail.device_type || d.device_type, detail.recent_activity, excludedApps, labels);
                  if (spans.length) {
                    spanCount += spans.length;
                    this.lifeLog.mergeDeviceSpans(devLabel, spans);
                  }
                }
              } catch {}
            }
          }
        }
      }

      this.status.activity.lastOk = new Date().toISOString();
      this.status.activity.lastError = '';
      this.status.activity.count = spanCount;
      this.status.activity.kind = spanCount > 0 ? 'ok' : 'empty';
    } catch (err) {
      this.status.activity.kind = err.kind || 'offline';
      this.status.activity.lastError = err.message;
    } finally {
      this.busy.activity = false;
      this.app.pageRevisions.life = (this.app.pageRevisions.life || 0) + 1;
      this.app.changed();
    }
  }

  async syncSleep() {
    const serverName = SOURCES.sleep;
    if (this.busy.sleep) return;
    this.busy.sleep = true;
    try {
      const client = this.createClient(serverName);
      const tools = await client.listTools();
      const names = tools.map(t => t.name);
      this.status.sleep.toolNames = names;
      if (!names.includes('get_sleep_records')) {
        this.status.sleep.kind = 'missing-tool';
        this.status.sleep.lastError = '缺少 get_sleep_records 工具';
        return;
      }
      const schema = tools.find(t => t.name === 'get_sleep_records').inputSchema?.properties;
      const date = daysAgo => new Date(Date.now() + 8 * 3600000 - daysAgo * 86400000).toISOString().slice(0,10);
      const args = schema?.start_date && schema?.end_date && !schema.days
        ? { start_date:date(2), end_date:date(0) } : { days:3 };
      const res = await client.callTool('get_sleep_records', args);
      const payload = extractToolPayload(res);
      const { records: parsed, skipped } = parseSleepRecords(payload);
      if (parsed.length) this.lifeLog.upsertSleepRecords(parsed);
      this.status.sleep.lastOk = new Date().toISOString();
      this.status.sleep.count = parsed.length;
      this.status.sleep.lastError = skipped ? `已读取 ${parsed.length} 条睡眠，另有 ${skipped} 条时间无法识别` : '';
      this.status.sleep.kind = skipped ? 'partial' : parsed.length ? 'ok' : 'empty';
    } catch (err) {
      this.status.sleep.kind = err.kind || 'offline';
      this.status.sleep.lastError = err.message;
    } finally {
      this.busy.sleep = false;
      this.app.pageRevisions.life = (this.app.pageRevisions.life || 0) + 1;
      this.app.changed();
    }
  }

  view() {
    return {
      bindings: SOURCES,
      status: this.status,
    };
  }
}

module.exports = { LifeSources, readCodexMcpServers };
