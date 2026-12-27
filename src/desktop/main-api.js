const fs = require('fs');
const path = require('path');
const { writeJson } = require('./store');
const { normalizeEndpoint, request, complete } = require('./openai-client');

const defaults = () => ({ version: 0, mode: 'codex', endpoint: '', apiKey: '', model: '', maxRounds: 12, maxTokens: 4096 });

class MainApi {
  constructor(store, changed, app = null) {
    this.store = store;
    this.app = app;
    this.file = path.join(store.dir, 'main-api', 'settings.json');
    this.changed = changed;
    this.catalog = [];
    this.catalogEndpoint = '';
    store.data.mainApiMode = this.config().mode;
  }
  config() {
    const raw = fs.existsSync(this.file) ? { ...defaults(), ...JSON.parse(fs.readFileSync(this.file, 'utf8')) } : defaults();
    return { ...raw, enabled: raw.mode === 'api' };
  }
  view() {
    const { apiKey, enabled, ...config } = this.config();
    return { ...config, hasKey: !!apiKey,
      models: config.endpoint && config.endpoint === this.catalogEndpoint ? this.catalog : [] };
  }
  draft(input = {}) {
    const old = this.config();
    const mode = input.mode === undefined ? old.mode : String(input.mode).trim();
    const endpoint = input.endpoint === undefined ? old.endpoint
      : String(input.endpoint).trim() ? normalizeEndpoint(input.endpoint) : '';
    const typedKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';
    return { ...old, mode, endpoint,
      apiKey: typedKey || (input.clearKey ? '' : endpoint === old.endpoint ? old.apiKey : '') };
  }
  save(input) {
    const old = this.config();
    if (Number(input.version) !== old.version) throw new Error('主 API 配置已更新，请重新打开设置');
    if (!['codex', 'api'].includes(input.mode)) throw new Error('主 API 方式无效');
    const d = this.draft(input);
    const c = {
      version: old.version + 1, mode: d.mode, endpoint: d.endpoint, apiKey: d.apiKey,
      model: String(input.model ?? d.model).trim().slice(0, 200),
      maxRounds: Number(input.maxRounds ?? d.maxRounds),
      maxTokens: Number(input.maxTokens ?? d.maxTokens),
    };
    if (!Number.isInteger(c.maxRounds) || c.maxRounds < 1 || c.maxRounds > 30) throw new Error('每轮最多模型请求次数为 1～30');
    if (!Number.isInteger(c.maxTokens) || c.maxTokens < 256 || c.maxTokens > 16384) throw new Error('单次输出上限为 256～16384 tokens');
    if (c.apiKey.length > 8000) throw new Error('密钥过长');
    if (c.mode === 'api') {
      if (!c.endpoint) throw new Error('请填写接口地址');
      if (!c.model) throw new Error('请拉取并选择模型，或填写模型 ID');
    }
    if (this.app?.agent?.active && (c.mode !== old.mode || c.endpoint !== old.endpoint
      || c.model !== old.model || c.apiKey !== old.apiKey)) {
      throw new Error('请等待当前执行结束或先停止，再切换主 API');
    }
    writeJson(this.file, c);
    this.app?.activityInference?.cancel();
    this.store.data.mainApiMode = c.mode;
    if (this.catalogEndpoint && this.catalogEndpoint !== c.endpoint) { this.catalog = []; this.catalogEndpoint = ''; }
    this.changed();
    return this.view();
  }
  async models(input) {
    const c = { ...this.draft(input), enabled: true };
    if (!c.endpoint) throw new Error('请填写接口地址');
    const result = await request('主 API', 'models', null, c);
    if (!Array.isArray(result?.data)) throw new Error('主 API 模型列表格式无效');
    const models = [...new Map(result.data.filter(m => typeof m.id === 'string').map(m => [m.id, {
      id: m.id, name: String(m.display_name || m.name || m.id), tools: m.tool_call ?? null,
    }])).values()];
    this.catalog = models;
    this.catalogEndpoint = c.endpoint;
    this.changed();
    return { endpoint: c.endpoint, models };
  }
  complete(messages, tools, c = this.config(), signal) {
    return complete('主 API', messages, tools, { ...c, enabled: c.mode === 'api' }, signal);
  }
}

module.exports = { MainApi };
