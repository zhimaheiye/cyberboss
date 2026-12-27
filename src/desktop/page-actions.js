const { currentRun } = require('./run-context');

const pages = new Set(['overview', 'tasks', 'habits', 'jobs', 'timeline', 'tools', 'memory',
  'graph', 'start-guide', 'decisions', 'answer-book', 'settings', 'checklists', 'music', 'resources', 'wishes']);

// Only keep navigation identifiers. Fetch actual data from the owning service.
function pageContext(input) {
  if (!pages.has(input?.page)) throw new Error('未知工作台页面');
  const context = { page: input.page };
  if (input.section) {
    if (typeof input.section !== 'string' || !/^[a-zA-Z0-9_-]{1,60}$/.test(input.section)) throw new Error('页面分区无效');
    context.section = input.section;
  }
  if (input.targetId) {
    if (typeof input.targetId !== 'string' || input.targetId.length > 1024) throw new Error('页面记录编号无效');
    context.targetId = input.targetId;
  }
  require('./goal-dialogue').parseDialogue(input,context);
  return context;
}

function chatRequest(app) {
  const run = currentRun(app.store);
  const runMessages = run && !run.background ? [
    app.store.data.messages.find(m => m.id === run.queueId && m.role === 'user'),
    ...(run.steered || []).map(s => app.store.data.messages.find(m => m.id === s.messageId && m.role === 'user')),
  ].filter(Boolean) : [];
  const message = runMessages.findLast(m => m.pageContext) || runMessages[0];
  if (!message) throw new Error('请从工作台对话发起这项操作');
  return message;
}

function habitTool(app, args) {
  const { habits } = app;
  const { action, id } = args;
  if (action === 'list') {
    const view = habits.view();
    if (id) {
      const selected = view.habits.find(habit => habit.id === id);
      if (!selected) throw new Error('未找到这项习惯');
      return { ...view, habits: [selected] };
    }
    return { ...view, habits: view.habits.map(({ description, current, ...habit }) => ({
      ...habit, current: { start: current.start, end: current.end, status: current.entry?.status ?? null, version: current.version }
    })) };
  }
  if (action === 'period') return habits.period(id, args.date);
  if (action === 'history') return habits.history(id, args.before);
  const { pageContext: focus } = chatRequest(app);
  if (focus?.page === 'habits' && focus.targetId && focus.targetId !== id) {
    throw new Error('当前对话已指定一项习惯，切回整页后可以操作其他习惯');
  }
  if (action === 'range') return habits.range(args);
  if (action === 'checkin') {
    const { start } = habits.period(id, args.date);
    habits.checkin({ ...args, start });
    return { ...habits.period(id, start), revision: habits.revision };
  }
  if (action === 'save') {
    if (id === undefined && habits.records.some(item => item.title === args.title?.trim())) {
      throw new Error('已有同名习惯，请先查看已有记录');
    }
    const { title, description, frequency, archived, version } = args;
    const saved = habits.save({ id, title, description, frequency, archived, version });
    return { ...saved, revision: habits.revision };
  }
  throw new Error('未知习惯操作');
}

// These pages each own a separate file and validation rules. Edit one record at
// a time, then signal the relevant view to reload its saved data.
async function workspaceTool(app, args) {
  chatRequest(app);
  const { resource, action, id, item, revision } = args;
  if (resource === 'schedule') {
    const { checkinEnabled, checkinMinutes, quietStart, quietEnd } = app.store.data.settings;
    const current = { checkinEnabled, checkinMinutes, quietStart, quietEnd };
    if (action === 'list') return current;
    if (action !== 'save' || !item || !Object.keys(item).length ||
        Object.keys(item).some(key => !Object.hasOwn(current, key))) throw new Error('仅支持设置自然唤醒和免打扰时间');
    if (item.checkinEnabled !== undefined && typeof item.checkinEnabled !== 'boolean') throw new Error('请明确是否启用自然唤醒');
    if (item.checkinMinutes !== undefined && !Number.isInteger(item.checkinMinutes)) throw new Error('请输入唤醒间隔的分钟数');
    for (const key of ['quietStart', 'quietEnd']) {
      if (item[key] !== undefined && typeof item[key] !== 'string') throw new Error('请使用 HH:mm 或空字符串');
    }
    app.settings(item);
    return { ...current, ...item };
  }
  let result;
  if (resource === 'sentence') {
    if (action === 'list') {
      const matches = app.answerBook.read().entries.filter(entry =>
        (!id || entry.id === id) && (!args.query || entry.text.includes(args.query)));
      return { total: matches.length, entries: matches.slice(0, 40) };
    }
    if (!['add', 'edit', 'toggle'].includes(action)) throw new Error('未知句库操作');
    result = await app.answerBook.update({ action, id, text: item?.text,
      expectedText: item?.expectedText, enabled: item?.enabled });
  } else {
    let data, items;
    if (resource === 'matrix') {
      data = app.decisionMatrices.view();
      items = data.items;
    } else if (resource === 'scenario') {
      data = app.decisionGuide.read();
      items = data.scenarios;
    } else if (resource === 'reason') {
      data = app.procrastination.book();
      items = data.reasons;
    } else throw new Error('不支持的工作台记录');
    const previous = items.find(record => record.id === id);
    if (id && !previous) throw new Error('找不到指定记录，请重新读取');
    if (action === 'list') return { revision: data.revision, items: id ? [previous]
      : items.map(({ id, title, revision }) => ({ id, title, revision })) };
    if (action !== 'save' || !item || typeof item !== 'object' || Array.isArray(item)) throw new Error('请提供要保存的记录');
    if (!id && (typeof item.id !== 'string' || !item.id || items.some(record => record.id === item.id))) throw new Error('新记录需要独立编号，修改时请指定原编号');
    const next = { ...previous, ...item, id: previous?.id ?? item.id };
    if (resource === 'matrix') {
      result = app.decisionMatrices.save({ matrix: next, revision });
    } else {
      const updated = previous ? items.map(record => record === previous ? next : record) : [...items, next];
      const saved = resource === 'scenario'
        ? app.decisionGuide.save({ revision, scenarios: updated })
        : app.procrastination.save({ revision, reasons: updated });
      result = { revision: saved.revision, item: (saved.scenarios || saved.reasons).find(record => record.id === next.id) };
    }
  }
  app.pageRevisions[resource] = (app.pageRevisions[resource] || 0) + 1;
  return result;
}

module.exports = { pageContext, chatRequest, habitTool, workspaceTool };
