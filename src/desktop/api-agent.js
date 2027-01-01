const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const net = require('net');
const { withRun } = require('./run-context');
const { recordEvent, finishProgress, preview } = require('./run-progress');
const { readChatImage } = require('./chat-images');
const { reviewResult, rememberWrite, eligible, repairTools } = require('./api-review');
const { prepareUndo, reminderUndo, undoTool } = require('./review-undo');

const API_BROWSER_BLOCKED = new Set(['evaluate', 'cdp', 'attach_tab', 'list_browser_tabs', 'upload']);
function apiBrowserCatalog(tool) {
  if (tool.name !== 'cb_browser') return tool;
  return { ...tool, description: tool.description + ' API Key restricted browser: task-owned tabs only; public HTTP(S) navigation; no upload/evaluate/CDP/attach_tab; screenshot and PDF are stored inside the workbench.',
    inputSchema: { ...tool.inputSchema, properties: { ...tool.inputSchema.properties,
      action: { enum: tool.inputSchema.properties.action.enum.filter(action => !API_BROWSER_BLOCKED.has(action)) } } } };
}
function publicBrowserUrl(raw) {
  let url;
  try { url = new URL(String(raw || '')); } catch { throw new Error('请提供完整的公开 HTTP(S) 网页地址'); }
  const host=url.hostname.toLowerCase();
  const hostname=host.startsWith('[')?host.slice(1,-1):host.endsWith('.')?host.slice(0,-1):host;
  const local = hostname === 'localhost' || hostname.endsWith('.localhost') || hostname.endsWith('.local')
    || !hostname.includes('.') || net.isIP(hostname) !== 0;
  if (!['http:', 'https:'].includes(url.protocol) || local || url.username || url.password) {
    throw new Error('API Key 浏览器只能导航公开 HTTP(S) 域名，不访问本机文件、IP 地址、内部主机或带凭据的 URL');
  }
  return url.href;
}
function constrainApiBrowser(app,run,args) {
  if(API_BROWSER_BLOCKED.has(args.action)) throw new Error('该浏览器操作超出 API Key 工作台的文件边界');
  const input={...args,args:{...(args.args||{})},session:'cyberboss-api-'+String(run.id).replace(/[^a-zA-Z0-9_-]/g,'')};
  if(['navigate','find_tab'].includes(input.action)) input.args.url=publicBrowserUrl(input.args.url);
  if(input.action==='navigate')input.args.newTab=true;
  // Select pages through the task's own URL/session, never through caller-supplied tab IDs.
  for(const key of ['tabId','tab_id','tab_id_','targetId','target_id'])delete input.args[key];
  for(const key of ['path','file','files','filename','filePath','outputPath','downloadPath']) delete input.args[key];
  if(['screenshot','save_as_pdf'].includes(input.action)){
    const dir=path.join(app.store.dir,'browser-artifacts'); fs.mkdirSync(dir,{recursive:true});
    const ext=input.action==='save_as_pdf'?'pdf':input.args.format==='jpeg'?'jpg':'png';
    input.args.path=path.join(dir,crypto.randomUUID()+'.'+ext);
  }
  return input;
}

async function userContent(app, run, text) {
  const { messages, jobs } = app.store.data;
  const context = { now: new Date().toISOString(), timezone: 'Asia/Shanghai', mode: run.background ? 'background' : 'chat',
    currentRun: { id: run.id, jobId: run.jobId, kind: jobs.find(j => j.id === run.jobId)?.kind } };
  let images = [];
  if (run.jobId) {
    context.progress = app.work.state(run.jobId);
    context.inputEvents = run.inputEvents || [];
    const reusable=app.skills.describe(run.jobId);
    context.reusableSkill = reusable?.status==='ready' ? app.skills.read(run.jobId) : reusable ? {status:reusable.status, note:'历史技能仅供追溯，当前定义需重新核验，不把旧步骤作为执行依据'} : null;
  } else if (run.background) {
    context.activeJobs = jobs.filter(j => j.status === 'active' && j.executor !== 'external' && !(Date.parse(j.suppressUntil) > Date.now()))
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

async function steerUserContent(app, message) {
  const images = message.images || [];
  const extra = {};
  if (message.panelDate) extra.controlPanel = { selectedDate: message.panelDate, sentAt: message.createdAt, requestId: message.id };
  if (message.pageContext) extra.pageContext = { ...message.pageContext, sentAt: message.createdAt };
  if (images.length) extra.currentImages = images.map(({ id, name }) => ({ id, name }));
  const body = message.text || (images.length ? '请查看我补充发来的图片。' : '');
  const text = '【用户中途插话补充，请结合以下最新要求调整当前处理与回复】\n' + body
    + (Object.keys(extra).length ? '\n\n补充上下文数据：' + JSON.stringify(extra) : '');
  if (!images.length) return text;
  const parts = [{ type: 'text', text }];
  for (const image of images) {
    const { type, bytes } = await readChatImage(app.store.dir, image.id);
    parts.push({ type: 'image_url', image_url: { url: 'data:' + type + ';base64,' + bytes.toString('base64') } });
  }
  return parts;
}

class ApiAgent {
  constructor(app) { this.app = app; this.active = null; this.approvals = []; }
  view() { return { busy: !!this.active, background: !!this.active?.background, startedAt: this.active?.startedAt,
    text: this.active?.text || '', approvals: [], models: [] }; }
  cancel() { if (this.active) { this.active.run.cancelRequested = true; this.active.controller.abort(); } }
  async steer(message) {
    const active = this.active;
    if (!active || active.background || active.finalizing || active.run?.cancelRequested) {
      throw new Error('当前回复即将结束或已停止，排队消息将自动按序处理');
    }
    const content = await steerUserContent(this.app, message);
    if (this.active !== active || active.finalizing || active.run?.cancelRequested) {
      throw new Error('当前回复已接近完成，排队消息将自动接续处理');
    }
    const now = new Date().toISOString();
    const record = {
      messageId: message.id,
      at: now,
      consumedAt: null,
      mode: 'api_mid_turn',
      text: preview(message.text || (message.images?.length ? '[图片]' : ''), 400),
    };
    active.run.steered ||= [];
    if (!active.run.steered.some(item => item.messageId === message.id)) {
      active.run.steered.push(record);
    }
    active.pendingSteers.push({ id: message.id, content, record });
    return { mode: 'api_mid_turn', consumedAt: null, record };
  }
  async run(text, { run, config } = {}) {
    if (this.active) throw new Error('主 API 正在执行另一项工作');
    const app = this.app, label = '主 API', client = app.mainApi, c = config || client.config();
    const reviewMode = app.store.data.settings.apiReview || 'off';
    const writes = new Map(), undos = new Map(), callsMade = [], taskByReminder = new Map();
    let repair = null;
    const controller = new AbortController();
    const chat = !run.background;
    this.active = { run, background: !chat, startedAt: new Date().toISOString(), controller, text: '', pendingSteers: [], finalizing: false };
    const ensureActive = () => {
      if (controller.signal.aborted || run.cancelRequested) throw new Error(`${label} 执行已停止或达到时限`);
      if (repair ? !eligible(app, run, reviewMode) : run.jobId && app.jobs.list().find(j => j.id === run.jobId)?.status !== 'active') {
        throw new Error('任务状态或授权范围已变化，' + label + ' 停止继续执行');
      }
    };
    run.progress = { phase: 'model', lastEventAt: this.active.startedAt };
    app.changed();
    const timer = setTimeout(() => controller.abort(), 15 * 60000);
    try {
      const dialogue = chat && app.store.data.messages.find(m=>m.id===run.queueId)?.pageContext?.goalMode;
      const noBrowser=run.background&&app.jobs.list().find(j=>j.id===run.jobId)?.browserMode==='none';
      const allTools = app.tools.listTools().filter(t=>!noBrowser||!['cb_browser','cb_maintenance'].includes(t.name)).map(apiBrowserCatalog);
      const catalog = dialogue ? allTools.filter(t => t.name === 'cb_goals') : allTools;
      let instructions = fs.readFileSync(path.resolve(__dirname, '../../templates/desktop-instructions.md'), 'utf8');
      instructions = instructions.replace(
        '使用当前电脑上的 Codex 官方订阅，以及当前 Codex 已配置的本地／局域网 MCP。',
        '当前主 API 由用户在设置页配置的 OpenAI 兼容接口，仅可使用本次提供的 function tools；没有通用命令行、本地文件、Codex 独有 MCP 或 Moraine 记忆工具。');
      if (dialogue) instructions += require('./goal-dialogue').instructions();
      const kimiPath = path.join(os.homedir(), '.codex', 'skills', 'kimi-webbridge', 'SKILL.md');
      const browserGuide = fs.existsSync(kimiPath) ? fs.readFileSync(kimiPath, 'utf8') : '';
      const seenCalls = new Set();
      const mode = chat ? '这是手动聊天。直接用自然语言答复，说明已做的事、已确认的结果与能力缺口，不输出后台 JSON。'
        : '这是后台执行，只输出指定的 JSON。无法完成时返回 {"action":"handoff","reason":"具体缺口及已执行动作"}。';
      const messages = [{ role: 'system', content: `${instructions}\n\n当前浏览器技能参考：\n${browserGuide}\n${mode}` },
        { role: 'user', content: await userContent(app, run, text) }];
      let maxRounds = c.maxRounds;
      const drainSteers = () => {
        if (!chat || !this.active?.pendingSteers.length) return false;
        const batch = this.active.pendingSteers.splice(0);
        const now = new Date().toISOString();
        for (const item of batch) {
          messages.push({ role: 'user', content: item.content });
          item.record.consumedAt = now;
        }
        maxRounds = Math.min(c.maxRounds + 8, maxRounds + 2);
        app.store.save();
        app.changed();
        return true;
      };
      for (let round = 0; round < maxRounds; round++) {
        ensureActive();
        run.progress = { phase: 'model', lastEventAt: new Date().toISOString() }; run.updatedAt = run.progress.lastEventAt;
        run.routing.requests = round + 1; app.store.save(); app.changed();
        const available = repair ? repair.tools : catalog;
        const result = await client.complete(messages, available, c, controller.signal);
        ensureActive();
        for (const key of ['prompt_tokens', 'completion_tokens', 'total_tokens']) {
          const n = result.usage[key]; if (Number.isFinite(n)) { run.routing.usage ||= {}; run.routing.usage[key] = (run.routing.usage[key] || 0) + n; }
        }
        const message = result.message, calls = message.tool_calls || [];
        if (!Array.isArray(calls) || calls.length > 30) throw new Error(`${label} 返回的工具调用数量或格式无效`);
        if (!calls.length) {
          if (chat && this.active.pendingSteers.length) {
            if (typeof message.content === 'string' && message.content.trim()) {
              messages.push({ role: 'assistant', content: message.content.trim() });
            }
            repair = null;
            if (run.apiReview) delete run.apiReview;
            drainSteers();
            continue;
          }
          if (typeof message.content !== 'string' || !message.content.trim()) throw new Error(`${label} 未返回结论`);
          let content = message.content.trim();
          if (!repair) {
            const reviewed = await reviewResult({ app, run, client, config: c, signal: controller.signal, ensureActive,
              mode: reviewMode, text, input: messages[1].content, content, writes, undos, catalog });
            if (typeof reviewed === 'string') content = reviewed;
            else if (round + 1 < maxRounds) {
              repair = repairTools(reviewed, catalog, callsMade, undos, undoTool, ensureActive);
              messages.push({ role: 'assistant', content }, { role: 'user', content: repair.prompt });
              continue;
            } else {
              run.apiReview.status = 'uncertain';
              if (chat) content += '\n\n复核发现待处理问题，本轮请求额度已用完。' + run.apiReview.reason;
            }
          } else {
            run.apiReview.status = repair.finish();
            run.apiReview.at = new Date().toISOString();
            if (chat && run.apiReview.status === 'uncertain') content += '\n\n复核未能确认修正结果，请查看执行详情。';
          }
          ensureActive();
          if (chat && this.active.pendingSteers.length) {
            messages.push({ role: 'assistant', content });
            repair = null;
            delete run.apiReview;
            drainSteers();
            continue;
          }
          if (chat) this.active.finalizing = true;
          this.active.text = content;
          if (chat) return content;
          const reply = content.replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/, '$1');
          let action; try { action = JSON.parse(reply); } catch { throw new Error(`${label} 最终回复不是任务结果 JSON`); }
          if (action.action === 'handoff') throw new Error(label + ' 未完成：' + preview(action.reason || '工具或权限不足', 2000));
          if (!['silent','send_message','retry'].includes(action.action) || action.action === 'send_message' && !action.message?.trim()) throw new Error(`${label} 返回了无效的任务结论`);
          recordEvent(run, 'item/completed', { item: { id: crypto.randomUUID(), type: 'agentMessage', text: reply, phase: 'final' } });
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
          const item = { id: crypto.randomUUID(), type: 'mcpToolCall', server: repair ? '复核补查' : '主 API → 工作台', tool: call.function?.name, arguments: {} };
          let output;
          try {
            const definition = available.find(t => t.name === item.tool);
            if (call.type !== 'function' || !definition) throw new Error('此工具不在本轮授权范围内');
            item.arguments = JSON.parse(call.function.arguments || '{}');
            if (!item.arguments || typeof item.arguments !== 'object' || Array.isArray(item.arguments)) throw new Error('工具参数必须是对象');
            const actions = definition.inputSchema.properties?.action?.enum;
            if (actions && !actions.includes(item.arguments.action)) throw new Error('未开放此操作');
            if(item.tool==='cb_browser') item.arguments=constrainApiBrowser(app,run,item.arguments);
            repair?.before(item.tool, item.arguments);
            let capture;
            if (!repair && reviewMode === 'repair') {
              capture = item.tool === 'opentodo_remove_reminders'
                ? await withRun(run, () => reminderUndo(app, item.arguments, taskByReminder))
                : prepareUndo(app, item.tool, item.arguments);
              ensureActive();
            }
            const callRecord = { tool: item.tool, args: structuredClone(item.arguments) };
            callsMade.push(callRecord);
            recordEvent(run, 'item/started', { item }); app.store.save(); app.changed();
            output = await withRun(run, () => item.tool === undoTool.name
              ? repair.undo(item.arguments.receipt) : app.tools.invokeTool(item.tool, item.arguments, 'agent'));
            recordEvent(run, 'item/completed', { item: { ...item, result: output, status: 'completed' } });
            if (item.tool === 'opentodo_get_task' && Array.isArray(output?.task?.reminders)) {
              for (const row of output.task.reminders) taskByReminder.set(row.id, output.task.id);
            }
            callRecord.ok = output != null && !output.isError && output.ok !== false && output.success !== false;
            if (callRecord.ok) callRecord.ids = [output.id, output.name, output.current?.id, ...(Array.isArray(output.results) ? output.results.map(r => r?.id) : [])].filter(Boolean);
            if (capture && callRecord.ok) {
              const undo = capture(output);
              if (undo) undos.set(item.id, { undo, tool: item.tool, action: item.arguments.action });
            }
            if (repair) repair.after(item.tool, item.arguments, output);
            else if (reviewMode === 'repair') rememberWrite(writes, item.tool, item.arguments, output);
          } catch (error) {
            repair?.failed();
            output = { isError: true, error: error.message };
            recordEvent(run, 'item/completed', { item: { ...item, result: output, error: error.message, status: 'failed' } });
          }
          if (item.tool?.startsWith('opentodo_') && !/^opentodo_(list|get|search|today)_/.test(item.tool)) { app.taskRevision++; app.retrieval.sources.invalidateTasks(); }
          app.store.save(); app.changed();
          messages.push({ role: 'tool', tool_call_id: call.id, content: preview(output, 24000) });
        }
        drainSteers();
      }
      throw new Error(`${label} 已达到 ${maxRounds} 次模型请求上限，任务尚未结束`);
    } finally {
      if (run.apiReview?.status === 'repairing') run.apiReview.status = run.cancelRequested ? 'cancelled' : 'failed';
      clearTimeout(timer); finishProgress(run); this.active = null; app.store.save(); app.changed();
    }
  }
}
module.exports = { ApiAgent };
