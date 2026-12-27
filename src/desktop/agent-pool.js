const { DesktopAgent } = require('./agent');
const { ApiAgent } = require('./api-agent');

class AgentPool {
  constructor(options) {
    this.chat = new DesktopAgent({ ...options, lane: 'chat' });
    this.background = new DesktopAgent({ ...options, lane: 'background' });
    this.app = options.app;
    this.main = new ApiAgent(this.app);
    this.mainChat = new ApiAgent(this.app);
  }
  get active() { return this.chat.active || this.background.active || this.mainChat.active || this.main.active; }
  set toolNames(names) { this.chat.toolNames = names; this.background.toolNames = names; }
  hasJob(id) { return [this.background, this.main].some(a => a.active?.run?.jobId === id); }
  async run(text, options) {
    const { run, background } = options, config = this.app.mainApi.config();
    if (run.jobId && this.app.jobs.list().find(j => j.id === run.jobId)?.executor === 'external') throw new Error('外部事项仅跟踪进展');
    const api = config.mode === 'api';
    run.routing = { policy: 'main', selected: api ? 'main-api' : 'codex', reason: '使用当前主 API',
      model: api ? config.model : this.app.store.data.settings.model || '', at: new Date().toISOString() };
    this.app.store.save(); this.app.changed();
    if (api) return (background ? this.main : this.mainChat).run(text, { ...options, config });
    return (background ? this.background : this.chat).run(text, options);
  }
  resolveRun(lane) {
    if (['chat', 'background'].includes(lane)) {
      const active = this[lane].active, run = active?.run;
      if (!run || run.cancelRequested) throw new Error('当前执行不接受工作台工具调用');
      active.executionSeen = true;
      return run;
    }
    const active = [this.chat.active, this.background.active].filter(Boolean);
    if (active.length > 1) throw new Error('并发执行时须通过工作台 MCP 调用工具，或提供 X-Cyberboss-Lane 请求头');
    if (active[0]?.run?.cancelRequested) throw new Error('当前执行已取消');
    if (active.length) active[0].executionSeen = true;
    return active[0]?.run || null;
  }
  async approve(id, accept, answers) {
    const [lane, ...rest] = String(id).split(':');
    if (!['chat', 'background'].includes(lane)) throw new Error('审批请求已失效，请刷新');
    return this[lane].approve(rest.join(':'), accept, answers);
  }
  async login() { if (this.active) throw new Error('请等当前执行结束后登录'); return this.chat.login(); }
  refreshModels() {
    const c = this.app.mainApi.config();
    if (c.mode === 'api') return this.app.mainApi.models(c);
    return this.chat.refreshModels();
  }
  async stopBackgroundRun(id) {
    if (!id) throw new Error('缺少后台执行编号');
    const worker = [this.main, this.background].find(agent => agent.active?.run?.id === id);
    if (!worker || worker.active.run.status !== 'running') throw new Error('这次后台执行已经结束，请刷新执行记录');
    const run = worker.active.run;
    if (!run.userStoppedAt) {
      run.userStoppedAt = new Date().toISOString();
      run.cancelRequested = true;
      this.app.store.save();
      this.app.changed();
      await worker.cancel();
    }
    return { runId: id, requested: true };
  }
  activeChat() {
    if (this.mainChat.active) return { agent: this.mainChat, mode: 'api', run: this.mainChat.active.run };
    if (this.chat.active) return { agent: this.chat, mode: 'codex', run: this.chat.active.run };
    return null;
  }
  async steerChat(message, attachments = []) {
    const active = this.activeChat();
    if (!active) throw new Error('当前没有正在回复的对话');
    if (active.mode === 'api') return this.mainChat.steer(message);
    return this.chat.steer(message, attachments);
  }
  cancelChat() {
    return this.mainChat.active ? this.mainChat.cancel() : this.chat.cancel();
  }
  cancel() { return Promise.all([this.chat.cancel(), this.background.cancel(),
    this.main.cancel(), this.mainChat.cancel()]); }
  view() {
    const foreground = this.mainChat.active ? this.mainChat.view() : this.chat.view();
    const background = this.main.active ? this.main.view() : this.background.view();
    const apiMode = this.app.mainApi.config().mode === 'api';
    return { ...(foreground.busy ? foreground : background), busy: foreground.busy || background.busy,
      background: !foreground.busy && background.busy,
      models: apiMode ? (this.app.mainApi.view().models || []) : (this.chat.models.length ? this.chat.models : this.background.models),
      provider: apiMode ? 'api' : 'codex',
      approvals: ['chat', 'background'].flatMap(lane => this[lane].approvals.map(a => ({ ...a, lane,
        jobId: this[lane].active?.run?.jobId, requestId: `${lane}:${a.requestId}` }))),
      workers: ['chat', 'background'].map(lane => {
        const primaryApi = lane === 'background' ? this.main : this.mainChat;
        const agent = primaryApi.active ? primaryApi : this[lane];
        return { lane, busy: !!agent.active, runId: agent.active?.run?.id, jobId: agent.active?.run?.jobId };
      }) };
  }
}
module.exports = { AgentPool };
