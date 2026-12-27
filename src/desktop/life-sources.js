const fs = require('fs');
const os = require('os');
const path = require('path');
const { McpHttpClient, extractToolPayload } = require('./mcp-http');

const CONTEXT_INTERVAL_MS = 5 * 60 * 1000;
const DEVICES_INTERVAL_MS = 30 * 60 * 1000;
const SLEEP_INTERVAL_MS = 2 * 60 * 60 * 1000;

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
    if (sec) {
      current = sec[1].replace(/^"|"$/g, '');
      sections[current] = { name: current, url: '', bearer: '', bearerEnvVar: '', enabled: true };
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
    else if (key === 'enabled') sections[current].enabled = val !== 'false';
  }

  // Only list HTTP MCP servers (entries with url), including disabled ones.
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
  if (typeof val === 'number' && Number.isFinite(val)) {
    const ms = val < 1e12 ? val * 1000 : val;
    return new Date(ms).toISOString();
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

function parseSleepRecords(payload) {
  const list = Array.isArray(payload) ? payload
    : Array.isArray(payload?.records) ? payload.records
    : Array.isArray(payload?.sleep_records) ? payload.sleep_records
    : Array.isArray(payload?.data) ? payload.data
    : Array.isArray(payload?.items) ? payload.items
    : [];
  const out = [];
  for (const r of list) {
    if (!r || typeof r !== 'object') continue;
    const start = toIso(r.start || r.startTime || r.start_time || r.bedTime || r.sleep_start || r.asleep_at);
    const end = toIso(r.end || r.endTime || r.end_time || r.wakeTime || r.sleep_end || r.awake_at);
    if (!start || !end) continue;
    const rawKind = String(r.kind || r.type || r.sleepType || r.sleep_type || r.category || '').toLowerCase();
    let kind = 'unknown';
    if (/main|night|primary|主/.test(rawKind)) kind = 'main';
    else if (/nap|noon|short|小睡|午睡/.test(rawKind)) kind = 'nap';
    const asleepMinutes = Number.isFinite(Number(r.asleepMinutes ?? r.asleep_minutes ?? r.durationMinutes ?? r.duration_minutes))
      ? Number(r.asleepMinutes ?? r.asleep_minutes ?? r.durationMinutes ?? r.duration_minutes)
      : (Number.isFinite(Number(r.duration)) ? Math.round(Number(r.duration) / (Number(r.duration) > 1440 ? 60 : 1)) : null);
    const sourceId = r.id || r.record_id || r.sourceId || `${start}_${end}`;
    out.push({ sourceId: String(sourceId), kind, start, end, asleepMinutes, source: 'health' });
  }
  return out;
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
  return { lastOk: null, lastError: '', kind: 'unbound', toolNames: [] };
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

  servers() {
    return readCodexMcpServers().map(s => ({
      name: s.name,
      enabled: s.enabled,
      hasBearer: !!(s.bearer || s.bearerEnvVar),
    }));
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

  bind({ activity, sleep }) {
    if (activity !== undefined) this.lifeLog.sourcesConfig.activity = String(activity || '').trim();
    if (sleep !== undefined) this.lifeLog.sourcesConfig.sleep = String(sleep || '').trim();
    this.lifeLog.saveSourcesConfig();
    this.status.activity = this.lifeLog.sourcesConfig.activity ? defaultStatus() : { ...defaultStatus(), kind: 'unbound' };
    this.status.sleep = this.lifeLog.sourcesConfig.sleep ? defaultStatus() : { ...defaultStatus(), kind: 'unbound' };
    this.app.pageRevisions.life = (this.app.pageRevisions.life || 0) + 1;
    this.app.changed();
    if (this.lifeLog.sourcesConfig.activity) void this.syncActivity('both');
    if (this.lifeLog.sourcesConfig.sleep) void this.syncSleep();
    return this.view();
  }

  start() {
    if (this.contextTimer) return;
    setTimeout(() => {
      void this.syncActivity('both');
      void this.syncSleep();
    }, 5000);
    this.contextTimer = setInterval(() => void this.syncActivity('context'), CONTEXT_INTERVAL_MS);
    this.devicesTimer = setInterval(() => void this.syncActivity('devices'), DEVICES_INTERVAL_MS);
    this.sleepTimer = setInterval(() => void this.syncSleep(), SLEEP_INTERVAL_MS);
  }

  stop() {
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
    const serverName = this.lifeLog.sourcesConfig.activity;
    if (!serverName) {
      this.status.activity = { ...defaultStatus(), kind: 'unbound' };
      return;
    }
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
      if ((mode === 'context' || mode === 'both') && hasContext) {
        const res = await client.callTool('get_context', {});
        const payload = extractToolPayload(res);
        if (payload) {
          gotAny = true;
          const byDev = parseDeviceSpans(payload);
          for (const [dev, spans] of byDev.entries()) this.lifeLog.mergeDeviceSpans(dev, spans);
        }
      }
      if ((mode === 'devices' || mode === 'both') && hasDevices) {
        const res = await client.callTool('get_devices_activity', {});
        const payload = extractToolPayload(res);
        if (payload) {
          gotAny = true;
          const byDev = parseDeviceSpans(payload);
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
      this.app.changed();
    }
  }

  async syncSleep() {
    const serverName = this.lifeLog.sourcesConfig.sleep;
    if (!serverName) {
      this.status.sleep = { ...defaultStatus(), kind: 'unbound' };
      return;
    }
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
      const end = new Date();
      const start = new Date(end.getTime() - 3 * 24 * 60 * 60 * 1000);
      const fmt = d => d.toISOString().slice(0, 10);
      const res = await client.callTool('get_sleep_records', { start_date: fmt(start), end_date: fmt(end) });
      const payload = extractToolPayload(res);
      const parsed = parseSleepRecords(payload);
      if (parsed.length) this.lifeLog.upsertSleepRecords(parsed);
      this.status.sleep.lastOk = new Date().toISOString();
      this.status.sleep.lastError = '';
      this.status.sleep.kind = parsed.length ? 'ok' : 'empty';
    } catch (err) {
      this.status.sleep.kind = err.kind || 'offline';
      this.status.sleep.lastError = err.message;
    } finally {
      this.busy.sleep = false;
      this.app.changed();
    }
  }

  view() {
    return {
      bindings: {
        activity: this.lifeLog.sourcesConfig.activity || '',
        sleep: this.lifeLog.sourcesConfig.sleep || '',
      },
      servers: this.servers(),
      status: this.status,
    };
  }
}

module.exports = { LifeSources, readCodexMcpServers };
