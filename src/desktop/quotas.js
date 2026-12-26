const path = require('node:path');
const fs = require('node:fs');
const {randomUUID} = require('node:crypto');
const readers = require('./quota-readers');
const {writeJson} = require('./store');
const {toolValidity} = require('../shared/tool-validity');

const sources = {
  codex:'ChatGPT · Codex', deepseek:'DeepSeek 官方 API', antigravity:'Antigravity',
  gemini:'Gemini 网页', custom:'Deck 手动条目'
};
const failure = {
  codex:'未取得额度，请确认本机 Codex 已用 ChatGPT 登录',
  deepseek:'余额查询失败，请检查官方 API 密钥和网络',
  antigravity:'Antigravity 额度读取失败，请检查账号授权或网络连接',
  gemini:'请在装有 Quota Deck 扩展的浏览器中打开 Gemini 并刷新页面',
  custom:'无法读取 Quota Deck 手动条目'
};
const multiple = new Set(['antigravity','custom']);
const minute = 60000;
function text(value, max) {
  if (typeof value !== 'string' || value.trim().length > max) throw new Error('名称格式或长度不正确');
  return value.trim();
}
function manual(input, id) {
  if (!input.name || !Array.isArray(input.windows) || !input.windows.length || input.windows.length > 20)
    throw new Error('请填写账号名称和 1 至 20 个额度窗口');
  const windows = input.windows.map(w => {
    const label = text(w.label,60);
    const unit = text(w.unit || '',12);
    const total = unit ? w.total : 100;
    if (!label || !Number.isFinite(total) || total <= 0 || !Number.isFinite(w.remaining) || w.remaining < 0 || w.remaining > total)
      throw new Error('请填写窗口名称，剩余量须在 0 和总量之间');
    let resetAt = null;
    if (w.reset) {
      if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(w.reset)) throw new Error('请检查重置时间');
      resetAt = new Date(w.reset + ':00+08:00').toISOString();
    }
    return {label, remaining:w.remaining/total*100, resetAt,
      ...(unit ? {unit, total, count:w.remaining} : {})};
  });
  return {id, windows, observedAt:new Date().toISOString()};
}

// Short and long limits in a pool must both be usable. Legacy model rows
// have a generic "Model" group but represent separate model limits.
function usableWindows(source,windows,now) {
  const pool = w => source !== 'antigravity' ? 'default' : w.group && w.group !== 'Model' ? w.group : w.label;
  const blocked = new Set(windows.filter(w=>w.remaining <= 0 || Date.parse(w.resetAt) <= now).map(pool));
  return windows.filter(w=>!blocked.has(pool(w)));
}

function describe(source, row, settings, error, now) {
  const {identity, label, ...reading} = row;
  const name = settings.name || [sources[source],label].filter(Boolean).join(' · ');
  const expiresOn = settings.expiresOn || '';
  const grant = source === 'deepseek';
  const windows = row.windows || [];
  const observedMs = Date.parse(row.observedAt);
  const subMs = Date.parse(row.subscriptionUntil);
  const subscriptionUntilStale = !expiresOn && Number.isFinite(subMs) && subMs <= now
    && Number.isFinite(observedMs) && observedMs > subMs && windows.length > 0;
  const expiresAt = expiresOn ? expiresOn + 'T00:00:00+08:00' : (subscriptionUntilStale ? null : row.subscriptionUntil || null);
  const expired = !!expiresAt && Date.parse(expiresAt) <= now;
  const usable = usableWindows(source,windows,now);
  const overdue = windows.some(w => Date.parse(w.resetAt) <= now);
  const outdated = !['manual','custom'].includes(source) && now - observedMs > (source === 'gemini' ? 5 : 15)*minute;
  const status = row.enabled === false ? '已停用' : error || (!row.observedAt ? '尚未刷新' :
    row.cached || outdated ? '快照已过时' : overdue && !usable.length ? '已过重置时间，请更新' :
    !grant && expired ? '已到期' : row.available === false ? '账户不可用' :
    grant ? (row.balances.some(b => Number(b.total)>0) ? '' : '余额已用完') :
    usable.length ? '' : '额度已用完');
  const deadlines = [];
  if (!status) {
    if (expiresAt && !expired && (!grant || row.balances.some(b => Number(b.granted)>0)))
      deadlines.push({at:expiresAt, reason:grant?'赠金到期':'订阅到期'});
    for (const w of usable) if (w.resetAt)
      deadlines.push({at:w.resetAt, window:w.label, reason:'重置'});
  }
  deadlines.sort((a,b)=>Date.parse(a.at)-Date.parse(b.at));
  return {...reading, source, name, alias:settings.name || '', expiresOn, expiresAt, expired, subscriptionUntilStale,
    status, windows:windows.map(w=>({...w,usable:!status && usable.includes(w)})), deadline:deadlines[0] || null};
}

function unbindQuota(id, tools) {
  const now = new Date().toISOString();
  if (tools?.resources) {
    const resData = tools.resources.load();
    let changed = false;
    for (const item of resData.items) {
      const before = item.quotaBindings?.length || 0;
      if (!before) continue;
      const next = item.quotaBindings.filter(q => q.id !== id);
      if (next.length !== before) {
        item.quotaBindings = next;
        item.version = (item.version || 0) + 1;
        item.updatedAt = now;
        changed = true;
      }
    }
    if (changed) tools.resources.persist(resData);
  }
  if (tools) {
    const tbData = tools.load();
    let changed = false;
    for (const item of tbData.tools) {
      if (!item.quotaIds?.includes(id)) continue;
      item.quotaIds = item.quotaIds.filter(q => q !== id);
      item.version = (item.version || 0) + 1;
      item.updatedAt = now;
      changed = true;
    }
    if (changed) tools.save(tbData);
  }
}

class Quotas {
  constructor(dir, config, changed) {
    this.dir = dir;
    this.file = path.join(dir,'quotas.json');
    this.config = config;
    this.changed = changed;
    this.pending = new Map();
    this.revision = Date.now();
  }
  load() {
    if (!fs.existsSync(this.file)) return {version:0, settings:{}, readings:{}, manual:[], keyBlob:''};
    let state;
    try { state = JSON.parse(fs.readFileSync(this.file,'utf8')); }
    catch { throw new Error('无法读取额度文件，已保留原文件'); }
    if (!state.settings || !state.readings || !Array.isArray(state.manual) || !Number.isInteger(state.version))
      throw new Error('额度文件格式异常，已保留原文件');
    return state;
  }
  write(state) {
    writeJson(this.file,state);
    this.revision++;
    this.changed();
  }
  view() {
    const state = this.load(), now = Date.now(), allCards = [], notices = [];
    const hiddenSet = new Set(Array.isArray(state.hidden) ? state.hidden : []);
    const keySource = state.keyBlob ? 'local' : process.env.DEEPSEEK_API_KEY ? 'env' : '';
    for (const source of Object.keys(sources)) {
      const {rows=[], error, checkedAt} = state.readings[source] || {};
      if (multiple.has(source) && !rows.length) {
        if (source === 'antigravity' || error) notices.push({source, message:error || (checkedAt
          ? '点击「连接 Antigravity 账号」完成 Google 授权后即可获取额度' : '刷新后显示已授权的 Antigravity 账号')});
        continue;
      }
      for (const row of rows.length ? rows : [{id:source}]) {
        const issue = source === 'deepseek' && !keySource ? '请先配置官方 API 密钥' : error || row.issue;
        allCards.push(describe(source,row,state.settings[row.id] || {},issue,now));
      }
    }
    for (const row of state.manual) allCards.push(describe('manual',row,state.settings[row.id] || {},null,now));
    const cards = allCards.filter(c => !hiddenSet.has(c.id));
    const hiddenCards = allCards.filter(c => hiddenSet.has(c.id)).map(({id, name, source}) => ({id, name, source}));
    const order = card => card.deadline ? Date.parse(card.deadline.at) : card.status ? Infinity : Number.MAX_SAFE_INTEGER;
    cards.sort((a,b)=>order(a)-order(b));
    return {cards, hiddenCards, notices, version:state.version, keySource, revision:this.revision,
      refreshing:[...this.pending.keys()],
      antigravityConnecting:readers.antigravityOAuth.isConnecting()};
  }
  summary() {
    return this.view().cards.map(({id,source,alias,windows,balances,observedAt,status,deadline,expiresAt}) =>
      ({id,source,alias,windows,balances,observedAt,status,deadline,expiresAt}));
  }
  async refresh(source, onlyDue) {
    if (!Object.hasOwn(sources,source)) throw new Error('未知额度来源');
    const state = this.load();
    if (this.pending.has(source)) return this.pending.get(source);
    if (onlyDue && Date.now()-Date.parse(state.readings[source]?.checkedAt) < 5*minute - 1000) return;
    if (source === 'gemini' && Array.isArray(state.hidden) && state.hidden.includes('gemini')) return;
    if (source === 'deepseek' && !state.keyBlob && !process.env.DEEPSEEK_API_KEY) return;
    const run = this.read(source,state.keyBlob).finally(()=>{
      if (this.pending.get(source) === run) this.pending.delete(source);
      this.revision++;
      this.changed();
    });
    this.pending.set(source,run);
    this.revision++;
    this.changed();
    return run;
  }
  async refreshDue(selected = Object.keys(sources), { waitMs = 0, force = false } = {}) {
    const targets = [...new Set(selected)].filter(source => Object.hasOwn(sources, source));
    if (!targets.length) return;
    const work = Promise.allSettled(targets.map(source => this.refresh(source, !force)));
    if (waitMs > 0) {
      let timer;
      await Promise.race([work, new Promise(resolve => { timer = setTimeout(resolve, waitMs); })]);
      clearTimeout(timer);
      return;
    }
    await work;
  }
  async read(source,keyBlob) {
    const checkedAt = new Date().toISOString();
    let rows, error;
    try {
      rows = await (source === 'codex' ? readers.codex(this.config) : source === 'deepseek'
        ? readers.deepseek(keyBlob) : source === 'antigravity'
          ? readers.antigravity(this.dir) : readers.deck(source));
    } catch { error = failure[source]; }
    const state = this.load(), old = state.readings[source]?.rows || [];
    if (source === 'deepseek' && keyBlob !== state.keyBlob) return;
    if (source === 'codex' && rows?.[0] && old[0]?.identity && old[0].identity !== rows[0].identity) {
      delete state.settings.codex;
      state.version++;
    }
    // A successful list is authoritative, including removed or disabled accounts.
    if(source==='deepseek'&&!error&&state.keyBlob&&!state.keyIdentity)state.keyIdentity=randomUUID();
    rows = error ? old : rows.map(row => {
      if(source==='deepseek'&&state.keyBlob&&state.keyIdentity)row={...row,identity:state.keyIdentity};
      if (row.enabled === false || row.observedAt && (row.windows?.length || row.balances?.length)) return row;
      return {...(old.find(r=>r.id===row.id) || row), enabled:true, issue:row.issue || failure[source]};
    });
    state.readings[source] = {rows,error,checkedAt};
    this.write(state);
  }
  async update(input,tools) {
    if (input.action === 'refresh') {
      const selected = input.source ? [input.source] : Object.keys(sources);
      await Promise.all(selected.map(source=>this.refresh(source,input.onlyDue === true)));
      return this.view();
    }
    if (input.action === 'antigravityConnect') {
      const {authUrl} = await readers.antigravityOAuth.startConnect(this.dir, () => this.refresh('antigravity', false));
      this.revision++;
      this.changed();
      return {...this.view(), authUrl};
    }
    if (input.action === 'antigravityToggle') {
      await readers.antigravityOAuth.setAccountEnabled(this.dir, input.id, input.enabled === true);
      await this.refresh('antigravity', false);
      return this.view();
    }
    if (input.action === 'restore') {
      const state = this.load();
      const hidden = Array.isArray(state.hidden) ? state.hidden : [];
      state.hidden = input.id ? hidden.filter(h => h !== input.id) : [];
      state.version++;
      this.write(state);
      return this.view();
    }
    if (input.action === 'antigravityRemove' || input.action === 'remove') {
      const id = text(input.id || '', 120);
      const state = this.load();
      if (input.action === 'remove' && input.version !== undefined && state.version !== input.version)
        throw new Error('额度设置已变更，请重新打开');
      const existing = this.view().cards.find(c => c.id === id);
      if (input.id && !existing) throw new Error('额度条目已变化，请重新打开');
      const inResources = !!tools?.resources?.load().items.some(r => r.quotaBindings?.some(q => q.id === id));
      const inTools = !!tools?.load().tools.some(t => t.quotaIds?.includes(id));
      if ((inResources || inTools) && input.forceUnbind !== true) {
        throw new Error('此额度仍在资源中心或工具箱被引用，请先解除引用');
      }
      if (inResources || inTools) unbindQuota(id, tools);
      const source = input.action === 'antigravityRemove' ? 'antigravity' : existing?.source;
      if (source === 'manual') {
        state.manual = state.manual.filter(row => row.id !== id);
        delete state.settings[id];
      } else if (source === 'antigravity') {
        await readers.antigravityOAuth.removeAccount(this.dir, id);
        delete state.settings[id];
        if (state.readings.antigravity?.rows) {
          state.readings.antigravity.rows = state.readings.antigravity.rows.filter(r => r.id !== id);
        }
      } else {
        const hidden = Array.isArray(state.hidden) ? state.hidden : [];
        state.hidden = [...new Set([...hidden, id])];
      }
      state.version++;
      this.write(state);
      return this.view();
    }
    if (input.action !== 'save') throw new Error('未知额度操作');
    const id = input.id || 'manual-' + randomUUID();
    const key = id === 'deepseek' ? text(input.key || '', 4096) : '';
    if (key && /\s/.test(key)) throw new Error('密钥中不能包含空格');
    const protectedKey = key ? await readers.protectKey(key) : '';
    const state = this.load();
    if (state.version !== input.version) throw new Error('额度设置已变更，请重新打开');
    const existing = this.view().cards.find(c=>c.id===id);
    if (input.id && !existing) throw new Error('额度条目已变化，请重新打开');
    const name = text(input.name || '',100);
    const expiresOn = input.expiresOn ? toolValidity({mode:'fixed',expiresOn:input.expiresOn}).expiresOn : '';
    if (!existing || existing.source === 'manual') {
      const entry = manual({...input,name},id);
      state.manual = [...state.manual.filter(row=>row.id!==id),entry];
    }
    state.settings[id] = {name,expiresOn};
    if (id === 'deepseek' && (protectedKey || input.clearKey)) {
      this.pending.delete('deepseek');
      state.keyBlob = protectedKey;
      state.keyIdentity = protectedKey ? randomUUID() : null;
      delete state.readings.deepseek;
    }
    state.version++;
    this.write(state);
    return this.view();
  }
}
module.exports = {Quotas};
