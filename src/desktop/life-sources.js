const fs = require('fs');
const os = require('os');
const path = require('path');
const { McpHttpClient, extractToolPayload } = require('./mcp-http');

const CONTEXT_INTERVAL_MS = 5 * 60 * 1000;
const DEVICES_INTERVAL_MS = 30 * 60 * 1000;
const SLEEP_INTERVAL_MS = 2 * 60 * 60 * 1000;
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

function parseDeviceSpans(payload) {
  const byDevice = new Map();
  const pushSpan = (device, start, end, topic, activity_type) => {
    const dev = String(device || '').trim();
    if (!dev || isLocalDeviceName(dev)) return;
    const s = toIso(start);
    const e = toIso(end);
    if (!s || !e || Date.parse(e) <= Date.parse(s)) return;
    if (!byDevice.has(dev)) byDevice.set(dev, []);
    byDevice.get(dev).push({
      start: s,
      end: e,
      topic: topic || (dev.toLowerCase().includes('phone') ? '使用手机' : '使用其他设备'),
      activity_type: activity_type || (dev.toLowerCase().includes('phone') ? 'phone' : 'device'),
    });
  };

  const devices = Array.isArray(payload?.devices) ? payload.devices
    : Array.isArray(payload) ? payload
    : Array.isArray(payload?.items) ? payload.items
    : [];
  for (const d of devices) {
    if (!d || typeof d !== 'object') continue;
    const name = d.device || d.device_name || d.name || d.id || 'other-device';
    const events = Array.isArray(d.activities) ? d.activities
      : Array.isArray(d.events) ? d.events
      : Array.isArray(d.spans) ? d.spans
      : Array.isArray(d.sessions) ? d.sessions
      : null;
    if (events) {
      for (const ev of events) {
        if (!ev) continue;
        pushSpan(
          name,
          ev.start || ev.start_time || ev.startedAt || ev.at || ev.timestamp,
          ev.end || ev.end_time || ev.endedAt || (ev.at ? Date.parse(ev.at) + 60 * 1000 : null),
          ev.category || ev.topic || '',
          ev.type || '',
        );
      }
    } else if (d.active && (d.since || d.updated_at || d.last_seen || d.timestamp)) {
      const start = d.since || d.updated_at || d.last_seen || d.timestamp;
      const end = d.until || d.last_seen || Date.now();
      pushSpan(name, start, end, d.category || '', '');
    }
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
      if (!hasContext && !hasDevices) {
        this.status.activity.kind = 'missing-tool';
        this.status.activity.lastError = '缺少 get_context / get_devices_activity 工具';
        return;
      }

      let gotAny = false;
      if (!hasContext || !hasDevices) mode = 'both';
      if ((mode === 'context' || mode === 'both') && hasContext) {
        const res = await client.callTool('get_context', {});
        const payload = extractToolPayload(res);
        if (payload) {
          const byDev = parseDeviceSpans(payload);
          gotAny ||= byDev.size > 0;
          for (const [dev, spans] of byDev.entries()) this.lifeLog.mergeDeviceSpans(dev, spans);
        }
      }
      if ((mode === 'devices' || mode === 'both') && hasDevices) {
        const res = await client.callTool('get_devices_activity', {});
        const payload = extractToolPayload(res);
        if (payload) {
          const byDev = parseDeviceSpans(payload);
          gotAny ||= byDev.size > 0;
          for (const [dev, spans] of byDev.entries()) this.lifeLog.mergeDeviceSpans(dev, spans);
        }
      }
      this.status.activity.lastOk = new Date().toISOString();
      this.status.activity.lastError = '';
      this.status.activity.kind = gotAny ? 'ok' : 'empty';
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
