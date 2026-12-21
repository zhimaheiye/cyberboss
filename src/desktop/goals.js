const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { writeJson } = require('./store');
const { listTaskPages } = require('./opentodo');
const { workbenchTaskFilter } = require('../shared/task-visibility');
const { chatRequest } = require('./page-actions');
const { currentRun } = require('./run-context');
const { priorities } = require('../shared/goal-priority');

const nameKey = text => text.normalize('NFKC').toLowerCase().replace(/\s+/g, '');

function field(value, label, limit, required = false) {
  if (typeof value !== 'string' || (required && !value.trim()) || value.trim().length > limit) {
    throw new Error(`请填写${limit}字以内的${label}`);
  }
  return value.trim();
}

// Use the same visibility rules as the graph. Never persist a second copy of
// task contents, completion or schedule in the goal plan.
async function taskIndex(app) {
  const visible = workbenchTaskFilter(app.store.data.jobs);
  const index = new Map();
  for await (const page of listTaskPages(app.todo)) {
    for (const task of page) {
      if (!visible(task.completed ? app.taskHistory.decorate(task) : task)) continue;
      const { id, due, recurrence, completed_at } = task;
      index.set(id, { id, title: task.untrusted_text?.title || task.title || '未命名待办',
        completed: !!task.completed, completed_at, due, recurrence });
    }
  }
  return index;
}

function stepsOf(input, previous, tasks) {
  if (!Array.isArray(input) || input.length > 100) throw new Error('每个目标最多可安排 100 步');
  const old = new Map(previous.map(step => [step.id, step]));
  const used = new Set();
  return input.map(row => {
    const title = field(row?.title, '步骤名称', 300, true);
    const before = old.get(row.id);
    if (row.id != null && !before) throw new Error('步骤不存在或重复，请重新读取目标');
    old.delete(row.id);
    const taskIds = row.taskIds ?? before?.taskIds ?? [];
    if (!Array.isArray(taskIds)) throw new Error('请选择已有待办');
    for (const id of taskIds) {
      if (used.has(id)) throw new Error('同一个目标内，每条待办只需关联一次');
      if (!tasks.has(id) && !before?.taskIds.includes(id)) throw new Error('待办不存在或当前不可见，请刷新后选择');
      used.add(id);
    }
    return { id: before?.id || randomUUID(), title,
      criterion: field(row.criterion ?? before?.criterion ?? '', '完成条件', 1000), taskIds,
      // A detached step can later be used for a new task. Do not replay its
      // previous create receipt when that happens.
      ...(!taskIds.length ? { requestId: before?.requestId || randomUUID() } : {}) };
  });
}

class Goals {
  constructor(dir) {
    this.file = path.join(dir, 'goals.json');
    this.revision = 0;
    this.planning = new WeakSet();
    this.creating = new Map();
  }
  get records() {
    if (!this.items) {
      const data = fs.existsSync(this.file) ? JSON.parse(fs.readFileSync(this.file, 'utf8')) : { version: 1, items: [] };
      if (data.version !== 1 || !Array.isArray(data.items) || data.items.some(g =>
        typeof g?.id !== 'string' || typeof g.title !== 'string' || !Number.isSafeInteger(g.version)
        || !Array.isArray(g.steps) || g.steps.some(s => typeof s?.title !== 'string' ||
          typeof s.id !== 'string' || !Array.isArray(s.taskIds)))) throw new Error('目标文件格式无效');
      this.items = data.items;
    }
    return this.items;
  }
  get(id) {
    const item = this.records.find(g => g.id === id);
    if (!item) throw new Error('找不到这个目标，请刷新后重试');
    return item;
  }
  editable(id, version) {
    const goal = this.get(id);
    if (goal.version !== version) throw new Error('目标已更新，请重新打开再编辑');
    if (this.creating.has(id)) throw new Error('此目标正在创建待办，请稍后操作');
    return goal;
  }
  persist(goal, actor) {
    const item = { ...goal, version: goal.version + 1, updatedAt: new Date().toISOString(), actor };
    const items = goal.version ? this.records.map(g => g.id === goal.id ? item : g) : [...this.records, item];
    writeJson(this.file, { version: 1, items });
    this.items = items;
    this.revision++;
    return item;
  }
  save(args, actor, tasks) {
    const old = args.id == null ? null : this.editable(args.id, args.version);
    const title = field(args.title ?? old?.title, '目标名称', 160, true);
    if (this.records.some(g => g.id !== old?.id && nameKey(g.title) === nameKey(title))) {
      throw new Error('已有同名目标，请编辑原目标或从归档恢复');
    }
    if (args.archived !== undefined && (actor !== 'user' || !old || typeof args.archived !== 'boolean')) {
      throw new Error('请在工作台归档或恢复目标');
    }
    if (old?.archived && args.archived !== false) throw new Error('目标已归档，请先恢复');
    const priority = args.priority ?? old?.priority ?? 'unset';
    if (typeof priority !== 'string' || !Object.hasOwn(priorities,priority)) throw new Error('目标优先级无效');
    return this.persist({ id: old?.id || randomUUID(), version: old?.version || 0, title,
      priority, rationale:field(args.rationale ?? old?.rationale ?? '', '取舍理由与复看条件', 500),
      outcome: field(args.outcome ?? old?.outcome ?? '', '目标完成条件', 2000),
      steps: stepsOf(args.steps ?? old?.steps ?? [], old?.steps || [], tasks),
      archived: args.archived ?? old?.archived ?? false }, actor);
  }
  async createTask(args, app) {
    const goal = this.editable(args.id, args.version);
    const step = goal.steps.find(s => s.id === args.stepId);
    if (goal.archived || !step || step.taskIds.length) throw new Error('仅能为还没有待办的步骤创建，请刷新目标');
    const title = field(args.title, '待办标题', 300, true);
    const description = field(args.description ?? '', '待办说明', 20000);
    if ([...this.creating.values()].includes(nameKey(title))) throw new Error('同名待办正在创建，请稍后关联');
    // Protect the plan and pending title through the read and both writes.
    this.creating.set(goal.id, nameKey(title));
    let dispatched = false;
    try {
      const tasks = await taskIndex(app);
      if ([...tasks.values()].some(t => !t.completed && nameKey(t.title) === nameKey(title))) {
        throw new Error('已有同名未完成待办，请关联已有待办，或用更具体的标题区分');
      }
      dispatched = true;
      const result = await app.taskHistory.call('create_tasks', {
        items: [{ title, description }], client_request_id: step.requestId
      }, 'user');
      const receipt = result.results?.[0];
      if (receipt?.status !== 'created' || !receipt.id) throw new Error('未收到创建成功的回执');
      const linked = { id: step.id, title: step.title, criterion: step.criterion, taskIds: [receipt.id] };
      return this.persist({ ...goal, steps: goal.steps.map(s => s === step ? linked : s) }, 'user');
    } catch (error) {
      if (!dispatched) throw error;
      throw new Error('待办可能已创建，请先刷新查找并关联，避免重复创建。' + error.message);
    } finally {
      this.creating.delete(goal.id);
      if (dispatched) {
        app.taskRevision++;
        app.retrieval.sources.invalidateTasks();
        app.changed();
      }
    }
  }
  restrictsTasks(store) {
    const run = currentRun(store);
    if (!run || run.background) return false;
    return this.planning.has(run) || store.data.messages.find(m => m.id === run.queueId)?.pageContext?.section === 'goals';
  }
  async invoke(args, actor, app) {
    const { action, id } = args;
    const agent = actor === 'agent';
    const focus = agent && chatRequest(app).pageContext;
    if (agent) this.planning.add(currentRun(app.store));
    if (agent && action === 'dialogue')
      return require('./goal-dialogue').earlierAnswers(app.store.data.messages,chatRequest(app),args.offset);
    if (action === 'get') return this.view(this.get(id));
    if (action === 'list') {
      if (agent) return this.records.map(({ id, title, outcome, archived, version, steps, priority, rationale }) =>
        ({ id, title, outcome, archived, version, priority, rationale, stepCount: steps.length }));
      let tasks = [], error = '';
      try { tasks = [...(await taskIndex(app)).values()]; }
      catch (err) { error = '待办读取失败，进度暂不可用。' + err.message; }
      return { goals: this.records.map(goal => this.view(goal)), tasks, error };
    }
    if (action === 'tasks') {
      const offset = args.offset ?? 0;
      if (!Number.isSafeInteger(offset) || offset < 0) throw new Error('请指定有效的分页位置');
      const all = [...(await taskIndex(app)).values()].filter(t => args.includeCompleted || !t.completed);
      const tasks = all.slice(offset, offset + 50).map(t => ({ id: t.id, title: t.title, completed: t.completed, due:t.due?.date,
        goals: this.records.filter(g => !g.archived && g.steps.some(s => s.taskIds.includes(t.id))).map(g => g.id) }));
      return { tasks, total: all.length, nextOffset: offset + tasks.length < all.length ? offset + tasks.length : null };
    }
    if (action === 'createTask' && !agent) return this.view(await this.createTask(args, app));
    if (action !== 'save') throw new Error('请在工作台确认新建待办');
    if (focus?.section === 'goals' && focus.targetId && focus.targetId !== id) {
      throw new Error('当前只整理指定目标，请从全部目标操作其他目标');
    }
    if (args.steps !== undefined && !Array.isArray(args.steps)) throw new Error('步骤列表格式无效');
    const tasks = args.steps?.some(s => s?.taskIds?.length) ? await taskIndex(app) : new Map();
    if (agent) chatRequest(app);
    return this.view(this.save(args, actor, tasks));
  }
  view(goal) {
    return { ...goal, steps: goal.steps.map(({ requestId, ...step }) => step) };
  }
}

module.exports = { Goals };
