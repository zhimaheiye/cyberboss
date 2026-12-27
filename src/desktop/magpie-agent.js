const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { withRun } = require('./run-context');
const { recordEvent, finishProgress, preview } = require('./run-progress');
const { readChatImage } = require('./chat-images');
const { stillEligible } = require('./network-fallback');
// Use the existing workbench tools; Codex-only MCP plugins stay with Codex.
const TOOLS = new Set(['cb_work','cb_verification','cb_browser','cb_maintenance','cb_skills','cb_observe','cb_task_history','cb_toolbox']);
const CHAT_TOOLS = new Set(['cb_jobs','cb_panel','cb_workspace','cb_habits','cb_music','cb_wishes','cb_life','cb_checklists','cb_goals','cb_foreground','cb_chat_image']);

function readOnlyCall(tool, args) {
  return /^opentodo_(list|get|search|today)_/.test(tool) || tool === 'cb_task_history' || tool === 'cb_verification'
    || ['cb_work', 'cb_skills'].includes(tool) && args.action === 'read'
    || tool === 'cb_toolbox' && ['list','get','related','quotas'].includes(args.action)
    || tool === 'cb_goals' && ['list','get','tasks','dialogue'].includes(args.action)
    || tool === 'cb_wishes' && args.action === 'list'
    || tool === 'cb_life' && args.action === 'list'
    || tool === 'cb_observe' && args.action === 'list';
}

async function userContent(app, run, text) {
  const { messages, jobs } = app.store.data;
  const context = { now: new Date().toISOString(), timezone: 'Asia/Shanghai', mode: run.background ? 'background' : 'chat',
    currentRun: { id: run.id, jobId: run.jobId, kind: jobs.find(j => j.id === run.jobId)?.kind } };
  let images = [];
  if (run.jobId) {
    context.progress = app.work.state(run.jobId);
    context.inputEvents = run.inputEvents || [];
    context.reusableSkill = app.skills.read(run.jobId);
  } else if (run.background) {
    context.activeJobs = jobs.filter(j => j.status === 'active' && !(Date.parse(j.suppressUntil) > Date.now()))
      .map(({ id, title, contexts, nextRunAt, lastNotifiedAt }) => ({ id, title, contexts, nextRunAt, lastNotifiedAt }));
  } else {
    const index = messages.findIndex(m => m.id === run.queueId);
    const request = messages[index];
    if (!request) throw new Error('没有找到当前聊天消息，未发送给模型接口');
    if (request.panelDate) context.controlPanel = { selectedDate: request.panelDate, sentAt: request.createdAt, requestId: request.id };
    if (request.pageContext) context.pageContext = { ...request.pageContext, sentAt: request.createdAt };
    context.recentMessages = messages.slice(0, index).filter(m => m.kind === 'chat' && (m.topicId || null) === (request.topicId || null))
      .slice(-6).map(m => ({ role: m.role, text: preview(m.text, 3000), pageContext: m.pageContext }));
    if (request.pageContext?.goalMode) {
      context.goalDialogue = require('./goal-dialogue').dialogueContext(messages,request,app.goals);
      context.recentMessages = [];
    }
    images = request.images || [];
    context.currentImages = images.map(({ id, name }) => ({ id, name }));
  }
  const input = text + '\n\n上下文数据：' + JSON.stringify(context);
  if (!images.length) return input;
  const parts = [{ type: 'text', text: input }];
  for (const image of images) {
    const { type, bytes } = await readChatImage(app.store.dir, image.id);
    parts.push({ type: 'image_url', image_url: { url: 'data:' + type + ';base64,' + bytes.toString('base64') } });
  }
  return parts;
}

class MagpieAgent {
  constructor(app, { main = false } = {}) { this.app = app; this.main = main; this.active = null; this.approvals = []; }
  view() { return { busy: !!this.active, background: !!this.active?.background, startedAt: this.active?.startedAt,
    text: this.active?.text || '', approvals: [], models: [] }; }
  cancel() { if (this.active) { this.active.run.cancelRequested = true; this.active.controller.abort(); } }
  async run(text, { run, model, config, main = this.main } = {}) {
    if (this.active) throw new Error(`${main ? '主 API' : 'Magpie'} 正在执行另一项工作`);
    const app = this.app, label = main ? '主 API' : 'Magpie';
    const c = { ...(config || (main ? app.mainApi.config() : app.magpie.config())), ...(model ? { model } : {}) };
    const client = main ? app.mainApi : app.magpie;
    const controller = new AbortController();
    const chat = !run.background, takeover = run.routing?.fallback?.to === 'magpie';
    this.active = { run, background: !chat, startedAt: new Date().toISOString(), controller, text: '', main };
    const ensureActive = () => {
      if (controller.signal.aborted || run.cancelRequested) throw new Error(`${label} 执行已停止或达到时限`);
      if (takeover ? !stillEligible(app, run) : run.jobId && app.jobs.list().find(j => j.id === run.jobId)?.status !== 'active') {
        throw new Error('任务状态或授权范围已变化，' + label + ' 停止继续执行');
      }
    };
    run.progress = { phase: 'model', lastEventAt: this.active.startedAt };
    app.changed();
    const timer = setTimeout(() => controller.abort(), (main ? 15 : 8) * 60000);
    try {
      const dialogue = chat && app.store.data.messages.find(m=>m.id===run.queueId)?.pageContext?.goalMode;
      const allTools = app.tools.listTools();
      const catalog = dialogue ? allTools.filter(t => t.name === 'cb_goals')
        : main ? allTools.filter(t => t.name !== 'cb_delegate')
        : allTools.filter(t => (TOOLS.has(t.name) || t.name.startsWith('opentodo_') || chat && CHAT_TOOLS.has(t.name))
          && (run.jobId || !['cb_work','cb_verification','cb_skills'].includes(t.name)));
      let instructions = fs.readFileSync(path.resolve(__dirname, '../../templates/desktop-instructions.md'), 'utf8');
      if (main) instructions = instructions.replace(
        '使用当前电脑上的 Codex 官方订阅，以及当前 Codex 已配置的本地／局域网 MCP。',
        '当前主 API 由用户在设置页配置的 OpenAI 兼容接口，仅可使用本次提供的 function tools；没有通用命令行、本地文件、Codex 独有 MCP 或 Moraine 记忆工具。');
      if (dialogue) instructions += require('./goal-dialogue').instructions();
      const kimiPath = path.join(os.homedir(), '.codex', 'skills', 'kimi-webbridge', 'SKILL.md');
      const browserGuide = fs.existsSync(kimiPath) ? fs.readFileSync(kimiPath, 'utf8') : '';
      const seenCalls = new Set();
      const mode = chat ? '这是手动聊天。直接用自然语言答复，说明已做的事、已确认的结果与能力缺口，不输出后台 JSON。'
        : '这是后台执行，只输出指定的 JSON。无法完成时返回 {"action":"handoff","reason":"具体缺口及已执行动作"}。';
      const scopeNote = main
        ? '本轮通过主 API（OpenAI 兼容接口）执行。仅可使用提供的 function tools，无法使用通用命令、本地文件、Codex 的其他 MCP 或委派。不得改变模型配置、自动恢复事项或超出本次授权。不编造执行结果。模板中关于 Codex 订阅、Moraine 记忆工具、cb_delegate 与网络回退复核的说明不适用于本轮。'
        : '本轮通过 Magpie API 执行。仅可使用提供的 function tools，无法使用通用命令、本地文件、Codex 的其他 MCP 或委派。不得改变模型配置、自动恢复事项或超出本次授权。不编造执行结果。';
      const restriction = main ? ''
        : `${run.jobId ? '仅限当前事项。cb_work 仅开放 read/report。' : ''}工具箱仅开放 list/get/related。`;
      const messages = [{ role: 'system', content: `${instructions}\n\n${scopeNote}${restriction}当前浏览器技能参考：\n${browserGuide}\n${takeover ? 'Codex 因网络故障未执行，本轮仅由你接手，不能再次转交。后续复核不会代为执行。' : ''}${mode}` },
        { role: 'user', content: await userContent(app, run, text) }];
      for (let round = 0; round < c.maxRounds; round++) {
        ensureActive();
        run.progress = { phase: 'model', lastEventAt: new Date().toISOString() }; run.updatedAt = run.progress.lastEventAt;
        run.routing.requests = round + 1; app.store.save(); app.changed();
        const result = await client.complete(messages, catalog, c, controller.signal);
        ensureActive();
        for (const key of ['prompt_tokens', 'completion_tokens', 'total_tokens']) {
          const n = result.usage[key]; if (Number.isFinite(n)) { run.routing.usage ||= {}; run.routing.usage[key] = (run.routing.usage[key] || 0) + n; }
        }
        const message = result.message, calls = message.tool_calls || [];
        if (!Array.isArray(calls) || calls.length > 30) throw new Error(`${label} 返回的工具调用数量或格式无效`);
        if (!calls.length) {
          if (typeof message.content !== 'string' || !message.content.trim()) throw new Error(`${label} 未返回结论`);
          const content = message.content.trim();
          this.active.text = content;
          if (takeover) recordEvent(run, 'item/completed', { item: { id: crypto.randomUUID(), type: 'agentMessage', text: content, phase: 'final' } });
          if (chat) return content;
          const reply = content.replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/, '$1');
          let action; try { action = JSON.parse(reply); } catch { throw new Error(`${label} 最终回复不是任务结果 JSON`); }
          if (action.action === 'handoff') throw new Error((takeover ? '副 API 未完成，本轮不再转交：' : `${label} 请求交接：`) + preview(action.reason || '需要主 Agent 的工具或判断', 2000));
          if (!['silent','send_message','retry'].includes(action.action) || action.action === 'send_message' && !action.message?.trim()) throw new Error(`${label} 返回了无效的任务结论`);
          if (!takeover) recordEvent(run, 'item/completed', { item: { id: crypto.randomUUID(), type: 'agentMessage', text: reply, phase: 'final' } });
          return reply;
        }
        // Some providers require their transient reasoning field alongside tool calls.
        // Keep it only in this request loop; do not persist or display it.
        messages.push({ role: 'assistant', content: message.content || null, tool_calls: calls,
          ...(typeof message.reasoning_content === 'string' ? { reasoning_content: message.reasoning_content } : {}) });
        for (const call of calls) {
          ensureActive();
          if (!call.id || seenCalls.has(call.id)) throw new Error(`${label} 工具调用 ID 缺失或重复，该调用未执行`);
          seenCalls.add(call.id);
          const item = { id: crypto.randomUUID(), type: 'mcpToolCall', server: `${label} → 工作台`, tool: call.function?.name, arguments: {} };
          let output;
          try {
            if (!call.id || call.type !== 'function' || !catalog.some(t => t.name === item.tool)) throw new Error(`此工具不在 ${label} 执行能力内，请交回主 Agent`);
            item.arguments = JSON.parse(call.function.arguments || '{}');
            if (!item.arguments || typeof item.arguments !== 'object' || Array.isArray(item.arguments)) throw new Error('工具参数必须是对象');
            if (!main && (
              item.tool === 'cb_work' && !['read','report'].includes(item.arguments.action)
              || item.tool === 'cb_toolbox' && !['list','get','related','quotas'].includes(item.arguments.action)
              || item.tool === 'cb_browser' && !browserGuide
              || takeover && item.tool === 'cb_skills' && item.arguments.action !== 'read'
              || takeover && ['cb_skills','cb_work'].includes(item.tool) && item.arguments.jobId && item.arguments.jobId !== run.jobId
            )) throw new Error('此步骤需要主 Agent 处理');
            if (takeover && !readOnlyCall(item.tool, item.arguments)) run.magpieEffectPossible = true;
            recordEvent(run, 'item/started', { item }); app.store.save(); app.changed();
            output = await withRun(run, () => app.tools.invokeTool(item.tool, item.arguments, 'agent'));
            recordEvent(run, 'item/completed', { item: { ...item, result: output, status: 'completed' } });
          } catch (error) {
            output = { isError: true, error: error.message };
            recordEvent(run, 'item/completed', { item: { ...item, result: output, error: error.message, status: 'failed' } });
          }
          if (item.tool?.startsWith('opentodo_') && !/^opentodo_(list|get|search|today)_/.test(item.tool)) { app.taskRevision++; app.retrieval.sources.invalidateTasks(); }
          app.store.save(); app.changed();
          messages.push({ role: 'tool', tool_call_id: call.id, content: preview(output, 24000) });
        }
      }
      throw new Error(`${label} 已达到 ${c.maxRounds} 次模型请求上限，任务尚未结束`);
    } finally { clearTimeout(timer); finishProgress(run); this.active = null; app.store.save(); app.changed(); }
  }
}
module.exports = { MagpieAgent };
