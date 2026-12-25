const { DesktopAgent } = require('./agent');
const { MagpieAgent } = require('./magpie-agent');
const { assessVerification } = require('./verification');
const { stillEligible } = require('./network-fallback');
const { preview } = require('./run-progress');
// One interactive lane and one background lane. Jobs retain separate threads.
class AgentPool {
  constructor(options) {
    this.chat = new DesktopAgent({ ...options, lane: 'chat' });
    this.background = new DesktopAgent({ ...options, lane: 'background' });
    this.app = options.app; this.magpie = new MagpieAgent(this.app);
    this.magpieChat = new MagpieAgent(this.app);
    this.main = new MagpieAgent(this.app, { main: true });
    this.mainChat = new MagpieAgent(this.app, { main: true });
  }
  get active() { return this.chat.active || this.magpieChat.active || this.background.active || this.magpie.active
    || this.mainChat.active || this.main.active; }
  set toolNames(names) { this.chat.toolNames = names; this.background.toolNames = names; }
  hasJob(id) { return [this.chat, this.background, this.magpie, this.main].some(a => a.active?.run?.jobId === id); }
  async run(text, options) {
    const run = options.run, job = this.app.jobs.list().find(j => j.id === run?.jobId), config = this.app.magpie.config();
    const mainConfig = this.app.mainApi.config(), apiMode = mainConfig.mode === 'api';
    const policy = job?.executor || 'codex', skill = job ? this.app.skills.describe(job.id) : null;
    const useMagpie = !!job && config.enabled && (policy === 'magpie' || policy === 'auto' && skill?.status === 'ready');
    const primary = apiMode ? 'main-api' : 'codex';
    const primaryLabel = apiMode ? '主 API' : 'Codex';
    const reason = !job ? (apiMode ? '主 API 使用 API Key 接口，聊天与自然唤醒由主 Agent 处理' : '聊天与自然唤醒由主 Agent 处理')
      : !config.enabled && policy !== 'codex' ? `Magpie 未启用，使用 ${primaryLabel}`
      : policy === 'codex' ? `事项指定主 Agent（当前为 ${primaryLabel}）`
      : policy === 'magpie' ? '事项指定 Magpie'
      : skill?.status === 'ready' ? '自动分配：当前事项有已验证且可复用的技能'
      : `自动分配：技能尚未就绪或需要复核，使用 ${primaryLabel}`;
    run.routing = { policy, selected: useMagpie ? 'magpie' : primary, reason,
      model: useMagpie ? job.magpieModel || config.model : apiMode ? mainConfig.model : this.app.store.data.settings.model || '',
      at: new Date().toISOString() };
    this.app.store.save(); this.app.changed();
    if (useMagpie) {
      try {
        const reply = await this.magpie.run(text, { ...options, model: job.magpieModel });
        const action = JSON.parse(reply), verification = assessVerification(run, job, action);
        if (config.fallback && (verification?.status === 'incomplete' || action.learningOutcome === 'uncertain')) throw new Error(verification?.summary || 'Magpie 报告结果仍不确定');
        return reply;
      } catch (error) {
        if (run.cancelRequested || job.status !== 'active' || !config.fallback) throw error;
        run.routing.fallback = { to: primary, reason: error.message, at: new Date().toISOString() };
        this.app.store.save(); this.app.changed();
        text += `\n\nMagpie 交接（本轮已执行，不得从头重复操作）：${JSON.stringify({ reason: error.message,
          steps: run.steps || [], attempts: run.checkAttempts || [], progress: this.app.work.state(job.id) })}\n先读取现状核对已发生的动作与不确定结果；沿用当前任务授权，补完缺口。不要重做已经完成的提交／领取／完成标记。`;
      }
    }
    if (apiMode) {
      return await (options.background ? this.main : this.mainChat).run(text, { ...options, main: true, config: mainConfig });
    }
    try {
      return await (options.background ? this.background : this.chat).run(text, options);
    } catch (error) {
      // No Magpie → Codex → Magpie loop. A changed endpoint or a newly
      // enabled switch is only eligible for the next run.
      if (useMagpie || !run.codexNetworkFailure || !config.enabled || !config.networkFallback ||
          !stillEligible(this.app, run) || this.app.magpie.config().version !== config.version) throw error;
      const model = config.networkModel || config.model;
      if (!model) throw error;
      run.routing.fallback = { to: 'magpie', model, ...run.codexNetworkFailure };
      run.fallbackRequest = preview(text, 60000);
      run.networkReview = { status: 'pending' };
      this.app.store.save(); this.app.changed();
      const worker = options.background ? this.magpie : this.magpieChat;
      return worker.run(text, { ...options, model, config });
    }
  }
  resolveRun(lane) {
    if (['chat', 'background'].includes(lane)) {
      const active = this[lane].active, run = active?.run;
      if (!run || run.cancelRequested || run.reviewTargets) throw new Error('当前执行不接受工作台工具调用');
      active.executionSeen = true;
      return run;
    }
    const active = [this.chat.active, this.background.active, this.magpie.active, this.magpieChat.active].filter(Boolean);
    if (active.length > 1) throw new Error('并发执行时须通过工作台 MCP 调用工具，或提供 X-Cyberboss-Lane 请求头');
    if (active[0]?.run?.reviewTargets || active[0]?.run?.cancelRequested || this.magpie.active || this.magpieChat.active) throw new Error('请通过当前执行所属的工作台工具调用');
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
    const worker = [this.magpie, this.main, this.background].find(agent => agent.active?.run?.id === id);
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
  cancelChat() {
    return this.magpieChat.active ? this.magpieChat.cancel()
      : this.mainChat.active ? this.mainChat.cancel() : this.chat.cancel();
  }
  cancel() { return Promise.all([this.chat.cancel(), this.background.cancel(), this.magpie.cancel(), this.magpieChat.cancel(),
    this.main.cancel(), this.mainChat.cancel()]); }
  view() {
    const foreground = this.magpieChat.active ? this.magpieChat.view()
      : this.mainChat.active ? this.mainChat.view() : this.chat.view();
    const background = this.magpie.active ? this.magpie.view()
      : this.main.active ? this.main.view() : this.background.view();
    const apiMode = this.app.mainApi.config().mode === 'api';
    return { ...(foreground.busy ? foreground : background), busy: foreground.busy || background.busy,
      background: !foreground.busy && background.busy,
      models: apiMode ? (this.app.mainApi.view().models || []) : (this.chat.models.length ? this.chat.models : this.background.models),
      provider: apiMode ? 'api' : 'codex',
      approvals: ['chat', 'background'].flatMap(lane => this[lane].approvals.map(a => ({ ...a, lane,
        jobId: this[lane].active?.run?.jobId, requestId: `${lane}:${a.requestId}` }))),
      workers: ['chat', 'background'].map(lane => {
        const secondary = lane === 'background' ? this.magpie : this.magpieChat;
        const primaryApi = lane === 'background' ? this.main : this.mainChat;
        const agent = secondary.active ? secondary : primaryApi.active ? primaryApi : this[lane];
        return { lane, busy: !!agent.active, runId: agent.active?.run?.id, jobId: agent.active?.run?.jobId };
      }) };
  }
}
module.exports = { AgentPool };
