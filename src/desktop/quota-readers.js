const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const {execFile} = require('node:child_process');
const {promisify} = require('node:util');
const {CodexRpcClient} = require('../adapters/runtime/codex/rpc-client');
const antigravityOAuth = require('./antigravity-oauth');

const hash = text => crypto.createHash('sha256').update(text).digest('hex').slice(0, 24);
const clean = value => typeof value === 'string' ? value.trim().slice(0, 140) : '';
const timestamp = seconds => Number.isFinite(seconds) && seconds > 0 && seconds < 253402300800
  ? new Date(seconds * 1000).toISOString() : null;
function usage(label, used, reset) {
  if (!Number.isFinite(used) || used < 0) throw new Error();
  return {label, remaining:Math.max(0, 100 - used), resetAt:timestamp(reset)};
}

// The CLI may have no file-backed session. Only use matching subscription metadata,
// never token expiry, as a display hint. No login material leaves this function.
function subscription(account) {
  try {
    const file = path.join(process.env.CODEX_HOME || path.join(os.homedir(), '.codex'), 'auth.json');
    const jwt = JSON.parse(fs.readFileSync(file, 'utf8')).tokens.id_token;
    const claims = JSON.parse(Buffer.from(jwt.split('.')[1], 'base64url').toString('utf8'));
    const meta = claims['https://api.openai.com/auth'];
    if (!account.email || claims.email !== account.email || meta.chatgpt_plan_type !== account.planType) return null;
    const until = meta.chatgpt_subscription_active_until;
    if (typeof until === 'string' && /^\d{4}-\d\d-\d\dT/.test(until)) return new Date(until).toISOString();
    return timestamp(until);
  } catch { return null; }
}
function duration(minutes) {
  if (!Number.isFinite(minutes) || minutes <= 0) return '使用窗口';
  if (minutes % 1440 === 0) return minutes / 1440 + ' 天';
  if (minutes % 60 === 0) return minutes / 60 + ' 小时';
  return minutes + ' 分钟';
}
async function codex(config) {
  const env = {...process.env};
  delete env.DEEPSEEK_API_KEY;
  const rpc = new CodexRpcClient({codexCommand:config.codexCommand, mcpServerConfig:[], env});
  try {
    await rpc.connect();
    await rpc.initialize();
    const account = (await rpc.sendRequest('account/read', {refreshToken:false})).result?.account;
    if (account?.type !== 'chatgpt') throw new Error();
    const result = (await rpc.sendRequest('account/rateLimits/read', {})).result;
    const limits = result.rateLimitsByLimitId?.codex || result.rateLimits;
    const windows = [limits.primary, limits.secondary].filter(Boolean).map(w =>
      usage(duration(w.windowDurationMins), w.usedPercent, w.resetsAt));
    if (!windows.length) throw new Error();
    return [{id:'codex', identity:account.email?hash(account.email):null, plan:clean(account.planType),
      subscriptionUntil:subscription(account), windows, observedAt:new Date().toISOString()}];
  } finally { await rpc.close(); }
}

// Keep the key out of arguments, model context, error text and returned snapshots.
function protectKey(value, decrypt = false) {
  const script = [
    "$ErrorActionPreference='Stop'",
    'Add-Type -AssemblyName System.Security',
    '$data=[Convert]::FromBase64String([Console]::In.ReadToEnd())',
    '$bytes=[Security.Cryptography.ProtectedData]::' + (decrypt ? 'Unprotect' : 'Protect') +
      '($data,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser)',
    '[Console]::Out.Write([Convert]::ToBase64String($bytes))'
  ].join(';');
  return new Promise((resolve,reject) => {
    const fail = () => reject(new Error('无法使用 Windows 当前用户保护密钥，可改用 DEEPSEEK_API_KEY 环境变量'));
    const child = execFile('powershell.exe', ['-NoProfile','-NonInteractive','-Command',script],
      {windowsHide:true,timeout:12000}, (error,output) => {
        if (error || !output.trim()) return fail();
        resolve(decrypt ? Buffer.from(output.trim(),'base64').toString('utf8') : output.trim());
      });
    child.stdin.on('error', fail);
    child.stdin.end(decrypt ? value : Buffer.from(value).toString('base64'));
  });
}

async function deepseek(keyBlob) {
  const key = keyBlob ? await protectKey(keyBlob,true) : process.env.DEEPSEEK_API_KEY;
  if (!key) throw new Error();
  const response = await fetch('https://api.deepseek.com/user/balance', {
    headers:{Authorization:'Bearer ' + key}, redirect:'error', signal:AbortSignal.timeout(15000)
  });
  if (!response.ok) throw new Error();
  const data = await response.json();
  function amount(value) {
    if (typeof value !== 'string' || !/^-?\d+(\.\d+)?$/.test(value) || !Number.isFinite(Number(value))) throw new Error();
    return value;
  }
  const balances = data.balance_infos.map(b => ({currency:clean(b.currency), total:amount(b.total_balance),
    granted:amount(b.granted_balance), paid:amount(b.topped_up_balance)}));
  if (!balances.length || typeof data.is_available !== 'boolean') throw new Error();
  return [{id:'deepseek', available:data.is_available, balances, observedAt:new Date().toISOString()}];
}

async function deck(source) {
  const helper = process.env.CYBERBOSS_QUOTA_READER || path.resolve(__dirname,
    '../../../ai-quota-deck/src-tauri/target/release/examples/cyberboss_quota.exe');
  const env = {...process.env};
  delete env.DEEPSEEK_API_KEY;
  const {stdout} = await promisify(execFile)(helper,[source],{windowsHide:true,timeout:120000,env});
  return JSON.parse(stdout).map(row => {
    const id = source === 'gemini' ? source : source + '-' + hash(row.id);
    const windows = (row.windows || []).map(w => {
      const label = source === 'custom' ? clean(w.label) : clean(w.label)
        .replace(/^Session \(5h\)/,'5 小时').replace(/^Weekly\b/,'每周').replace(/^Model · /,'模型 · ');
      return {...usage(label,w.percent,w.resets_at), group:clean(w.group)};
    });
    return {id, identity:source==='gemini'&&row.id&&row.id!=='gemini'?hash(row.id):null, label:clean(row.label), plan:clean(row.plan), enabled:row.enabled !== false,
      cached:!!row.cached, observedAt:timestamp(row.observed), windows};
  });
}
module.exports = {
  codex,
  deepseek,
  deck,
  protectKey,
  antigravity: dir => antigravityOAuth.readAccounts(dir),
  antigravityOAuth,
};
