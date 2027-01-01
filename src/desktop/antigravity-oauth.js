// Native Antigravity OAuth, DPAPI storage, proxy-aware Cloud Code quota fetching,
// and account management for CyberBoss. No OAuth secrets are hardcoded here.
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const https = require('node:https');
const tls = require('node:tls');
const crypto = require('node:crypto');
const { execFile } = require('node:child_process');

const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const USERINFO_URL = 'https://www.googleapis.com/oauth2/v2/userinfo';
const SCOPES = [
  'https://www.googleapis.com/auth/cloud-platform',
  'https://www.googleapis.com/auth/userinfo.email',
  'https://www.googleapis.com/auth/userinfo.profile',
  'https://www.googleapis.com/auth/cclog',
  'https://www.googleapis.com/auth/experimentsandconfigs',
].join(' ');
const HOSTS = [
  'https://daily-cloudcode-pa.googleapis.com',
  'https://cloudcode-pa.googleapis.com',
];
const USER_AGENT = 'antigravity/cli/1.1.24 windows/amd64';
const REFRESH_MARGIN_SECONDS = 180;
const MAX_ACCOUNTS = 8;
const MAX_RESPONSE_BYTES = 1024 * 1024;
const STORE_ENTROPY = 'CyberBoss Antigravity OAuth v1';
const LEGACY_STORE_ENTROPY = 'AI Quota Deck independent Antigravity OAuth v1';
const CLIENT_ENTROPY = 'CyberBoss Antigravity Client v1';

const sha256Hex = text => crypto.createHash('sha256').update(text).digest('hex');
const accountIdFor = subject => 'ag-' + sha256Hex(subject).slice(0, 16);
const rowIdFor = accountId => 'antigravity-' + sha256Hex(sha256Hex(accountId)).slice(0, 24);
const nowSec = () => Math.floor(Date.now() / 1000);
const randomBase64Url = (bytes = 32) => crypto.randomBytes(bytes).toString('base64url');
const clean = value => (typeof value === 'string' ? value.trim().slice(0, 140) : '');
const toIso = seconds => (Number.isFinite(seconds) && seconds > 0 && seconds < 253402300800
  ? new Date(seconds * 1000).toISOString() : null);

function rfc3339ToUnix(value) {
  if (typeof value !== 'string') return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : null;
}

// Windows DPAPI CurrentUser protect/unprotect with optional application entropy.
function dpapi(buffer, decrypt = false, entropy = '') {
  const entropyArg = entropy ? Buffer.from(entropy, 'utf8').toString('base64') : '';
  const script = [
    "$ErrorActionPreference='Stop'",
    'Add-Type -AssemblyName System.Security',
    '$data=[Convert]::FromBase64String([Console]::In.ReadToEnd())',
    entropyArg
      ? `$entropy=[Convert]::FromBase64String('${entropyArg}')`
      : '$entropy=$null',
    '$bytes=[Security.Cryptography.ProtectedData]::' + (decrypt ? 'Unprotect' : 'Protect') +
      '($data,$entropy,[Security.Cryptography.DataProtectionScope]::CurrentUser)',
    '[Console]::Out.Write([Convert]::ToBase64String($bytes))',
  ].join(';');
  return new Promise((resolve, reject) => {
    const fail = () => reject(new Error(decrypt
      ? '无法解密本机 Antigravity 凭据，请重新授权'
      : '无法使用 Windows 当前用户加密保存 Antigravity 凭据'));
    const child = execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', script],
      { windowsHide: true, timeout: 15000, maxBuffer: 4 * 1024 * 1024 },
      (error, stdout) => {
        if (error || !stdout.trim()) return fail();
        try { resolve(Buffer.from(stdout.trim(), 'base64')); }
        catch { fail(); }
      },
    );
    child.stdin.on('error', fail);
    child.stdin.end(buffer.toString('base64'));
  });
}

function storePath(dir) {
  return path.join(dir, 'antigravity-accounts.dpapi');
}

function legacyStorePath() {
  const local = process.env.LOCALAPPDATA;
  if (!local) return null;
  return path.join(local, 'ai-quota-deck', 'auth', 'antigravity-accounts.dpapi');
}

function clientPath(dir) {
  return path.join(dir, 'antigravity-oauth-client.dpapi');
}

function writeFileAtomic(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, content);
  fs.renameSync(tmp, file);
}

async function saveStore(dir, store) {
  const raw = Buffer.from(JSON.stringify(store), 'utf8');
  const encrypted = await dpapi(raw, false, STORE_ENTROPY);
  writeFileAtomic(storePath(dir), encrypted);
}

async function loadStore(dir) {
  const file = storePath(dir);
  if (fs.existsSync(file)) {
    const raw = await dpapi(fs.readFileSync(file), true, STORE_ENTROPY);
    const parsed = JSON.parse(raw.toString('utf8'));
    if (!parsed || !Array.isArray(parsed.accounts)) throw new Error('Antigravity 账号存储格式无效');
    return { version: 2, accounts: parsed.accounts };
  }
  const legacy = legacyStorePath();
  if (legacy && fs.existsSync(legacy)) {
    const encrypted = fs.readFileSync(legacy);
    if (encrypted.length <= 512 * 1024) {
      const raw = await dpapi(encrypted, true, LEGACY_STORE_ENTROPY);
      const parsed = JSON.parse(raw.toString('utf8'));
      const accounts = Array.isArray(parsed?.accounts)
        ? parsed.accounts
        : parsed?.id && parsed?.refresh_token ? [parsed] : null;
      if (accounts) {
        const migrated = { version: 2, accounts };
        await saveStore(dir, migrated);
        return migrated;
      }
    }
  }
  return { version: 2, accounts: [] };
}

async function loadClientConfig(dir) {
  const envId = (process.env.CYBERBOSS_ANTIGRAVITY_CLIENT_ID || '').trim();
  const envSecret = (process.env.CYBERBOSS_ANTIGRAVITY_CLIENT_SECRET || '').trim();
  if (envId && envSecret) return { clientId: envId, clientSecret: envSecret };
  const file = clientPath(dir);
  if (!fs.existsSync(file)) return null;
  try {
    const raw = await dpapi(fs.readFileSync(file), true, CLIENT_ENTROPY);
    const parsed = JSON.parse(raw.toString('utf8'));
    if (parsed?.clientId && parsed?.clientSecret) {
      return { clientId: String(parsed.clientId).trim(), clientSecret: String(parsed.clientSecret).trim() };
    }
  } catch { /* fall through */ }
  return null;
}

async function saveClientConfig(dir, clientId, clientSecret) {
  const raw = Buffer.from(JSON.stringify({ clientId, clientSecret }), 'utf8');
  const encrypted = await dpapi(raw, false, CLIENT_ENTROPY);
  writeFileAtomic(clientPath(dir), encrypted);
}

function normalizeProxy(raw) {
  if (!raw || typeof raw !== 'string') return null;
  let value = raw.trim();
  if (!value) return null;
  if (value.includes('=')) {
    const parts = Object.fromEntries(value.split(';').map(p => p.trim().split('=').map(s => s.trim())).filter(p => p.length === 2));
    value = parts.https || parts.http || '';
  }
  if (!value) return null;
  if (!/^https?:\/\//i.test(value)) value = 'http://' + value;
  try {
    const u = new URL(value);
    if (!['http:', 'https:'].includes(u.protocol) || !u.hostname) return null;
    return u.toString();
  } catch {
    return null;
  }
}

let cachedProxy = { at: 0, value: null };
function detectProxy() {
  const envProxy = process.env.HTTPS_PROXY || process.env.https_proxy
    || process.env.HTTP_PROXY || process.env.http_proxy
    || process.env.ALL_PROXY || process.env.all_proxy;
  if (envProxy) return Promise.resolve(normalizeProxy(envProxy));
  if (process.platform !== 'win32') return Promise.resolve(null);
  if (Date.now() - cachedProxy.at < 30000) return Promise.resolve(cachedProxy.value);
  return new Promise(resolve => {
    execFile(
      'reg.exe',
      ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings'],
      { windowsHide: true, timeout: 4000 },
      (err, stdout = '') => {
        let proxy = null;
        if (!err) {
          const enableMatch = stdout.match(/ProxyEnable\s+REG_DWORD\s+0x([0-9a-fA-F]+)/);
          const serverMatch = stdout.match(/ProxyServer\s+REG_SZ\s+(.+)/);
          if (enableMatch && parseInt(enableMatch[1], 16) === 1 && serverMatch) {
            proxy = normalizeProxy(serverMatch[1]);
          }
        }
        cachedProxy = { at: Date.now(), value: proxy };
        resolve(proxy);
      },
    );
  });
}

function createProxyAgent(proxyUrl, targetHost, targetPort) {
  const proxy = new URL(proxyUrl);
  const agent = new https.Agent({ keepAlive: false });
  agent.createConnection = (_opts, callback) => {
    const req = http.request({
      host: proxy.hostname,
      port: Number(proxy.port) || (proxy.protocol === 'https:' ? 443 : 80),
      method: 'CONNECT',
      path: `${targetHost}:${targetPort}`,
      headers: proxy.username
        ? { 'Proxy-Authorization': 'Basic ' + Buffer.from(`${decodeURIComponent(proxy.username)}:${decodeURIComponent(proxy.password || '')}`).toString('base64') }
        : {},
    });
    let done = false;
    const finish = (err, sock) => { if (!done) { done = true; callback(err, sock); } };
    req.setTimeout(10000, () => { req.destroy(); finish(new Error('proxy_timeout')); });
    req.on('error', err => finish(err));
    req.on('connect', (res, socket, head) => {
      if (res.statusCode !== 200) {
        socket.destroy();
        return finish(new Error(`proxy_http_${res.statusCode}`));
      }
      if (head?.length) socket.unshift(head);
      const tlsSocket = tls.connect({ socket, servername: targetHost });
      tlsSocket.once('error', err => finish(err));
      finish(null, tlsSocket);
    });
    req.end();
  };
  return agent;
}

async function httpRequest(rawUrl, { method = 'GET', headers = {}, body = null, timeoutMs = 12000 } = {}) {
  const url = new URL(rawUrl);
  const proxyUrl = await detectProxy();
  const port = Number(url.port) || 443;
  const agent = proxyUrl ? createProxyAgent(proxyUrl, url.hostname, port) : undefined;
  const payload = body == null ? null : (typeof body === 'string' || Buffer.isBuffer(body) ? body : Buffer.from(body));
  const reqHeaders = {
    'User-Agent': USER_AGENT,
    ...headers,
    ...(payload != null ? { 'Content-Length': Buffer.byteLength(payload) } : {}),
  };
  return new Promise((resolve, reject) => {
    const req = https.request({
      protocol: url.protocol,
      hostname: url.hostname,
      port,
      path: url.pathname + url.search,
      method,
      headers: reqHeaders,
      agent,
      timeout: timeoutMs,
    }, res => {
      const chunks = [];
      let total = 0;
      res.on('data', chunk => {
        total += chunk.length;
        if (total > MAX_RESPONSE_BYTES) {
          req.destroy();
          return reject(new Error('response_too_large'));
        }
        chunks.push(chunk);
      });
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        resolve({ status: res.statusCode || 0, text });
      });
      res.on('error', err => reject(err));
    });
    req.setTimeout(timeoutMs, () => { req.destroy(new Error('timeout')); });
    req.on('error', err => reject(err));
    if (payload != null) req.write(payload);
    req.end();
  });
}

class AuthError extends Error {
  constructor(message) { super(message); this.isAuth = true; }
}

function parseJsonBody(text) {
  try { return JSON.parse(text); } catch { throw new Error('Antigravity 返回了不支持的响应格式'); }
}

async function tokenRequest(params) {
  const form = new URLSearchParams(params).toString();
  let res;
  try {
    res = await httpRequest(TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form,
      timeoutMs: 12000,
    });
  } catch {
    throw new Error('无法连接 Google 授权接口，请检查网络或代理');
  }
  if (res.status < 200 || res.status >= 300) {
    let code = null;
    try { code = JSON.parse(res.text)?.error || null; } catch { /* ignore */ }
    if (code === 'invalid_grant') throw new AuthError('Google 授权已过期或被撤销，请点击「重新授权」');
    if (code) throw new Error(`Google 授权接口拒绝请求（${code}）`);
    throw new Error(`Google 授权接口返回 HTTP ${res.status}`);
  }
  const data = parseJsonBody(res.text);
  if (!data?.access_token || typeof data.access_token !== 'string' || !Number.isFinite(data.expires_in)) {
    throw new Error('Google 授权响应不完整');
  }
  return data;
}

function applyToken(account, tok) {
  account.access_token = tok.access_token;
  account.expires_at = nowSec() + tok.expires_in;
  if (typeof tok.refresh_token === 'string' && tok.refresh_token) {
    account.refresh_token = tok.refresh_token;
  }
}

async function refreshAccessToken(account, client) {
  const tok = await tokenRequest({
    client_id: client.clientId,
    client_secret: client.clientSecret,
    refresh_token: account.refresh_token,
    grant_type: 'refresh_token',
  });
  applyToken(account, tok);
}

async function cloudRpc(account, client, rpc, body) {
  let renewed = false;
  let lastError = 'Antigravity 接口暂不可用';
  for (const host of HOSTS) {
    while (true) {
      let res;
      try {
        res = await httpRequest(`${host}/v1internal:${rpc}`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${account.access_token}`,
            'Content-Type': 'application/json',
            requestType: 'agent',
            requestId: 'req-' + randomBase64Url(18),
          },
          body: JSON.stringify(body),
          timeoutMs: 12000,
        });
      } catch {
        lastError = '无法连接 Antigravity 接口，请检查网络或代理';
        break;
      }
      if (res.status === 401 && !renewed) {
        await refreshAccessToken(account, client);
        renewed = true;
        continue;
      }
      if (res.status >= 200 && res.status < 300) {
        return parseJsonBody(res.text);
      }
      lastError = `Antigravity 接口返回 HTTP ${res.status}`;
      if (res.status === 429 || res.status >= 500) break;
      const err = new Error(lastError);
      err.httpStatus = res.status;
      throw err;
    }
  }
  throw new Error(lastError);
}

function projectInfo(value) {
  const rawProject = typeof value?.cloudaicompanionProject === 'string'
    ? value.cloudaicompanionProject
    : value?.cloudaicompanionProject?.id;
  const project = typeof rawProject === 'string' && /^[a-zA-Z0-9_-]{1,256}$/.test(rawProject)
    ? rawProject : null;
  const tier = value?.paidTier?.id || value?.currentTier?.id || '';
  const planMap = {
    'g1-ultra-tier': 'Ultra',
    'ws-ai-ultra-business-tier': 'Ultra',
    'g1-pro-tier': 'Pro',
    'helium-tier': 'Pro',
    'free-tier': 'Free',
  };
  return { project, plan: planMap[tier] || null };
}

function groupShort(displayName) {
  const name = String(displayName || '').trim();
  const stem = name.toLowerCase().endsWith('models')
    ? name.slice(0, -'models'.length).trimEnd()
    : name;
  return stem.replace(/ and /g, '+');
}

function windowLabel(windowName, scope) {
  const base = windowName === '5h' ? '5 小时' : windowName === 'weekly' ? '每周' : windowName;
  return scope ? `${base} · ${scope}` : base;
}

function parseSummaryWindows(value) {
  const data = value?.response || value;
  if (!Array.isArray(data?.groups)) return null;
  const windows = [];
  for (const group of data.groups) {
    const scope = groupShort(group?.displayName || '');
    for (const bucket of group?.buckets || []) {
      if (bucket?.disabled) continue;
      const remaining = bucket?.remainingFraction;
      if (typeof remaining !== 'number' || !Number.isFinite(remaining) || remaining < 0 || remaining > 1) continue;
      const resetsAt = remaining >= 1 ? null : toIso(rfc3339ToUnix(bucket?.resetTime));
      windows.push({
        label: clean(windowLabel(bucket.window || '', scope)),
        remaining: Math.max(0, Math.min(100, remaining * 100)),
        resetAt: resetsAt,
        group: clean(scope),
      });
    }
  }
  return windows;
}

function parseGeminiBuckets(value) {
  const models = value?.models;
  if (!models || typeof models !== 'object') return [];
  const buckets = new Map();
  for (const [id, model] of Object.entries(models).slice(0, 256)) {
    if (!id.startsWith('gemini')) continue;
    const quota = model?.quotaInfo;
    const fraction = quota?.remainingFraction;
    if (typeof fraction !== 'number' || !Number.isFinite(fraction) || fraction < 0 || fraction > 1) continue;
    const resetTime = typeof quota?.resetTime === 'string' ? quota.resetTime : '';
    const key = `${resetTime}|${Math.round(fraction * 1000)}`;
    if (!buckets.has(key)) buckets.set(key, { fraction, resetTime, ids: [], names: [] });
    const entry = buckets.get(key);
    entry.ids.push(id.toLowerCase());
    if (model?.displayName) entry.names.push(String(model.displayName).toLowerCase());
  }
  const list = [...buckets.values()];
  if (!list.length) return [];
  const hasMultiple = list.length > 1;
  return list.map(entry => {
    let label = 'Gemini';
    if (hasMultiple) {
      const tokens = [...entry.ids, ...entry.names];
      const hasPro = tokens.some(t => /(^|[^a-z])(pro|ultra|thinking)([^a-z]|$)/.test(t) && !t.includes('flash'));
      const hasFlash = tokens.some(t => t.includes('flash'));
      if (hasPro && !hasFlash) label = 'Gemini Pro';
      else if (hasFlash && !hasPro) label = 'Gemini Flash';
    }
    return {
      label,
      remaining: Math.max(0, Math.min(100, entry.fraction * 100)),
      resetAt: entry.fraction >= 1 ? null : toIso(rfc3339ToUnix(entry.resetTime)),
      group: hasMultiple ? label : 'Gemini',
    };
  });
}

function parseModelWindows(value, skipGemini = false) {
  const models = value?.models;
  if (!models || typeof models !== 'object') return [];
  const windows = [];
  for (const [id, model] of Object.entries(models).slice(0, 256)) {
    if (!['gemini', 'claude', 'gpt'].some(prefix => id.startsWith(prefix))) continue;
    if (skipGemini && id.startsWith('gemini')) continue;
    if (id.length > 128 || !/^[a-zA-Z0-9._-]+$/.test(id)) continue;
    const quota = model?.quotaInfo;
    const fraction = quota?.remainingFraction;
    if (typeof fraction !== 'number' || !Number.isFinite(fraction) || fraction < 0 || fraction > 1) continue;
    windows.push({
      label: clean(`模型 · ${id}`),
      remaining: Math.max(0, Math.min(100, fraction * 100)),
      resetAt: fraction >= 1 ? null : toIso(rfc3339ToUnix(quota?.resetTime)),
      group: 'Model',
    });
  }
  return windows;
}

function prioritizeGemini(windows) {
  const gemini = [];
  const other = [];
  for (const w of windows) {
    if (/gemini/i.test(w.group || w.label || '')) gemini.push(w);
    else other.push(w);
  }
  return [...gemini, ...other];
}

function normalizeCachedWindow(w) {
  if (!w || typeof w !== 'object') return null;
  const label = clean(String(w.label || ''))
    .replace(/^Session \(5h\)/, '5 小时')
    .replace(/^Weekly\b/, '每周')
    .replace(/^Model · /, '模型 · ');
  const remaining = typeof w.remaining === 'number'
    ? w.remaining
    : typeof w.percent === 'number' ? Math.max(0, 100 - w.percent) : null;
  if (remaining == null || !Number.isFinite(remaining)) return null;
  const resetAt = typeof w.resetAt === 'string' ? w.resetAt
    : typeof w.resets_at === 'number' ? toIso(w.resets_at) : null;
  return { label, remaining: Math.max(0, Math.min(100, remaining)), resetAt, group: clean(w.group || '') };
}

function staleRow(account, id, reason) {
  const cache = account.cache;
  if (!cache || !Number.isFinite(cache.observed_at)) return null;
  const age = nowSec() - cache.observed_at;
  if (age < 0 || age > 86400) return null;
  const nowMs = Date.now();
  const windows = (cache.windows || [])
    .map(normalizeCachedWindow)
    .filter(w => w && (!w.resetAt || Date.parse(w.resetAt) > nowMs));
  if (!windows.length) return null;
  return {
    id,
    identity: null,
    label: clean(account.label || ''),
    plan: clean(account.plan || ''),
    enabled: !account.disabled,
    cached: true,
    observedAt: toIso(cache.observed_at),
    windows,
    issue: reason,
  };
}

function sameCredentialState(a, b) {
  return a.access_token === b.access_token
    && a.refresh_token === b.refresh_token
    && a.expires_at === b.expires_at
    && a.project === b.project
    && a.plan === b.plan
    && a.disabled === b.disabled
    && a.cache?.observed_at === b.cache?.observed_at;
}

let storeQueue = Promise.resolve();
function withStoreLock(fn) {
  const next = storeQueue.then(fn, fn);
  storeQueue = next.catch(() => {});
  return next;
}

async function fetchAccountQuota(account, client) {
  if (account.expires_at <= nowSec() + REFRESH_MARGIN_SECONDS) {
    await refreshAccessToken(account, client);
  }
  const info = await cloudRpc(account, client, 'loadCodeAssist', { metadata: { ideType: 'ANTIGRAVITY' } });
  const { project, plan } = projectInfo(info);
  if (project) account.project = project;
  account.plan = plan;
  const payload = account.project ? { project: account.project } : {};
  let windows = null;
  let source = 'native_oauth_summary';
  try {
    const summary = await cloudRpc(account, client, 'retrieveUserQuotaSummary', payload);
    windows = parseSummaryWindows(summary);
    if (windows == null) throw new Error('Antigravity 额度响应格式暂不支持');
    if (!windows.some(w => /gemini/i.test(w.group || w.label || ''))) {
      try {
        const models = await cloudRpc(account, client, 'fetchAvailableModels', payload);
        const geminiWindows = parseGeminiBuckets(models);
        if (geminiWindows.length) {
          windows = [...geminiWindows, ...windows];
          source = 'native_oauth_summary_and_models';
        }
      } catch { /* non-fatal: keep summary windows if models endpoint fails */ }
    }
  } catch (err) {
    if (err.httpStatus === 404 || err.httpStatus === 501) {
      const models = await cloudRpc(account, client, 'fetchAvailableModels', payload);
      const geminiWindows = parseGeminiBuckets(models);
      const otherWindows = parseModelWindows(models, geminiWindows.length > 0);
      windows = [...geminiWindows, ...otherWindows];
      source = 'native_oauth_models';
    } else {
      throw err;
    }
  }
  windows = prioritizeGemini(windows);
  if (!windows.length) {
    account.cache = null;
    return { windows: [], observedAt: null, issue: 'Google 未返回此账号的可用额度窗口' };
  }
  const observed = nowSec();
  account.cache = {
    windows: windows.map(w => ({ label: w.label, percent: 100 - w.remaining, resets_at: rfc3339ToUnix(w.resetAt), group: w.group })),
    observed_at: observed,
    source,
  };
  return { windows, observedAt: toIso(observed), issue: null };
}

async function readAccounts(dir) {
  return withStoreLock(async () => {
    const store = await loadStore(dir);
    if (!store.accounts.length) return [];
    const client = await loadClientConfig(dir);
    const rows = [];
    let dirty = false;
    for (let i = 0; i < store.accounts.length; i++) {
      const before = structuredClone(store.accounts[i]);
      const account = store.accounts[i];
      const id = rowIdFor(account.id);
      if (account.disabled) {
        rows.push({ id, identity: null, label: clean(account.label || ''), plan: clean(account.plan || ''), enabled: false, cached: false, observedAt: null, windows: [] });
        continue;
      }
      if (!client) {
        rows.push(staleRow(account, id, '尚未配置 Antigravity OAuth 客户端信息') || {
          id, identity: null, label: clean(account.label || ''), plan: clean(account.plan || ''),
          enabled: true, cached: false, observedAt: null, windows: [],
          issue: '尚未配置 Antigravity OAuth 客户端信息',
        });
        continue;
      }
      try {
        const res = await fetchAccountQuota(account, client);
        rows.push({
          id, identity: null, label: clean(account.label || ''), plan: clean(account.plan || ''),
          enabled: true, cached: false, observedAt: res.observedAt, windows: res.windows,
          ...(res.issue ? { issue: res.issue } : {}),
        });
      } catch (err) {
        const message = err?.message || 'Antigravity 额度读取失败';
        if (err?.isAuth) {
          rows.push({
            id, identity: null, label: clean(account.label || ''), plan: clean(account.plan || ''),
            enabled: true, cached: false, observedAt: null, windows: [], issue: message,
          });
        } else {
          rows.push(staleRow(account, id, message) || {
            id, identity: null, label: clean(account.label || ''), plan: clean(account.plan || ''),
            enabled: true, cached: false, observedAt: null, windows: [], issue: message,
          });
        }
      }
      if (!sameCredentialState(before, account)) dirty = true;
    }
    if (dirty) await saveStore(dir, store);
    return rows;
  });
}

async function setAccountEnabled(dir, rowId, enabled) {
  return withStoreLock(async () => {
    const store = await loadStore(dir);
    const target = store.accounts.find(a => rowIdFor(a.id) === rowId);
    if (!target) throw new Error('未找到对应的 Antigravity 账号');
    target.disabled = !enabled;
    await saveStore(dir, store);
    return true;
  });
}

async function removeAccount(dir, rowId) {
  return withStoreLock(async () => {
    const store = await loadStore(dir);
    const before = store.accounts.length;
    store.accounts = store.accounts.filter(a => rowIdFor(a.id) !== rowId);
    if (store.accounts.length === before) throw new Error('未找到对应的 Antigravity 账号');
    await saveStore(dir, store);
    return true;
  });
}

let activeSession = null;
function isConnecting() { return !!activeSession; }

function openBrowser(url) {
  if (process.platform === 'win32') {
    execFile('rundll32.exe', ['url.dll,FileProtocolHandler', url], { windowsHide: true }, () => {});
  } else if (process.platform === 'darwin') {
    execFile('open', [url], () => {});
  } else {
    execFile('xdg-open', [url], () => {});
  }
}

function closeActiveSession() {
  if (!activeSession) return;
  clearTimeout(activeSession.timer);
  try { activeSession.server.close(); } catch { /* ignore */ }
  activeSession = null;
}

async function startConnect(dir, onComplete) {
  const client = await loadClientConfig(dir);
  if (!client) throw new Error('尚未配置 Antigravity OAuth 客户端信息（可通过环境变量或本机 antigravity-oauth-client.dpapi 设置）');
  closeActiveSession();
  const state = randomBase64Url(32);
  const verifier = randomBase64Url(32);
  const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
  const server = http.createServer();
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const addr = server.address();
  const host = `127.0.0.1:${addr.port}`;
  const redirectUri = `http://${host}/callback`;
  const auth = new URL(AUTH_URL);
  auth.searchParams.set('client_id', client.clientId);
  auth.searchParams.set('redirect_uri', redirectUri);
  auth.searchParams.set('response_type', 'code');
  auth.searchParams.set('scope', SCOPES);
  auth.searchParams.set('access_type', 'offline');
  auth.searchParams.set('prompt', 'consent select_account');
  auth.searchParams.set('state', state);
  auth.searchParams.set('code_challenge', challenge);
  auth.searchParams.set('code_challenge_method', 'S256');
  const authUrl = auth.toString();

  const reply = (res, status, message) => {
    const html = `<!doctype html><meta charset="utf-8"><title>CyberBoss 授权</title><body style="font-family:system-ui,sans-serif;padding:2rem"><h2>${message}</h2><p>你可以关闭此页面并返回 CyberBoss 工作台。</p></body>`;
    res.writeHead(status, {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
    });
    res.end(html);
  };

  server.on('request', async (req, res) => {
    try {
      const reqUrl = new URL(req.url || '/', `http://${host}`);
      if (req.headers.host !== host || reqUrl.pathname !== '/callback' || reqUrl.searchParams.get('state') !== state) {
        return reply(res, 400, '授权回调校验未通过');
      }
      if (reqUrl.searchParams.has('error')) {
        closeActiveSession();
        return reply(res, 400, '已取消 Google 授权');
      }
      const code = reqUrl.searchParams.get('code');
      if (!code || code.length > 4096) {
        return reply(res, 400, '未收到有效授权码');
      }
      const tok = await tokenRequest({
        client_id: client.clientId,
        client_secret: client.clientSecret,
        code,
        redirect_uri: redirectUri,
        code_verifier: verifier,
        grant_type: 'authorization_code',
      });
      if (!tok.refresh_token) throw new Error('Google 未返回刷新令牌，请重试授权');
      const userRes = await httpRequest(USERINFO_URL, {
        headers: { Authorization: `Bearer ${tok.access_token}` },
        timeoutMs: 12000,
      });
      if (userRes.status < 200 || userRes.status >= 300) throw new Error('无法读取 Google 账号信息');
      const info = parseJsonBody(userRes.text);
      const subject = String(info?.id || '').trim();
      const email = String(info?.email || '').trim();
      if (!subject || !email) throw new Error('Google 账号信息不完整');
      await withStoreLock(async () => {
        const store = await loadStore(dir);
        const accId = accountIdFor(subject);
        const emailLower = email.toLowerCase();
        const existing = store.accounts.findIndex(a =>
          a.id === accId || a.id === subject || (a.label && a.label.toLowerCase() === emailLower));
        if (existing < 0 && store.accounts.length >= MAX_ACCOUNTS) {
          throw new Error(`最多支持连接 ${MAX_ACCOUNTS} 个 Antigravity 账号`);
        }
        const prev = existing >= 0 ? store.accounts[existing] : null;
        const record = {
          id: accId,
          label: email,
          access_token: tok.access_token,
          refresh_token: tok.refresh_token,
          expires_at: nowSec() + tok.expires_in,
          project: prev?.project || null,
          plan: prev?.plan || null,
          cache: null,
          disabled: false,
        };
        if (existing >= 0) {
          store.accounts[existing] = record;
          // Remove any accidental sibling duplicate with the same email or subject id.
          store.accounts = store.accounts.filter((a, i) =>
            i === existing || (a.id !== accId && a.id !== subject && a.label?.toLowerCase() !== emailLower));
        } else {
          store.accounts.push(record);
        }
        await saveStore(dir, store);
      });
      reply(res, 200, `已完成 ${email} 授权`);
      closeActiveSession();
      if (typeof onComplete === 'function') Promise.resolve().then(onComplete).catch(() => {});
    } catch (err) {
      reply(res, 500, '授权失败：' + (err?.message || '未知错误'));
      closeActiveSession();
    }
  });

  const timer = setTimeout(closeActiveSession, 5 * 60 * 1000);
  activeSession = { server, timer };
  openBrowser(authUrl);
  return { authUrl };
}

module.exports = {
  readAccounts,
  startConnect,
  setAccountEnabled,
  removeAccount,
  isConnecting,
  saveClientConfig,
  loadStore,
  saveStore,
  rowIdFor,
  detectProxy,
  createProxyAgent,
  accountIdFor,
};
