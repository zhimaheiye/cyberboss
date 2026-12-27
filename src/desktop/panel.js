const { isDeepStrictEqual } = require('node:util');
const { randomUUID } = require('node:crypto');
const { recoveryAt, spendRecovery } = require('../shared/recovery');
const { currentRun } = require('./run-context');

function integer(value, min, max, label) {
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw new Error(`${label}应为 ${min}～${max} 的整数`);
  }
  return value;
}

function panelItem(input, old, actor) {
  const title = typeof input.title === 'string' && input.title.trim();
  if (!title || title.length > 120) throw new Error('请填写 120 字以内的名称');
  const { id, kind } = input;
  if (kind === 'check') {
    const completed = input.completed === undefined ? old?.completed ?? false : input.completed;
    if (typeof completed !== 'boolean') throw new Error('请指定是否已完成');
    const createdAt = old?.createdAt ?? Date.now();
    const history = old?.history ?? [];
    // Rebuild from the stored record so edits and repeated saves keep the original timestamps.
    return { id, kind, title, createdAt, completed,
      history: completed === (old?.completed ?? false) ? history : [...history, { at: Date.now(), by: actor, completed }] };
  }
  const maxTime = Date.parse('9999-12-31T23:59:59+08:00');
  if (kind === 'countdown') {
    return { id, kind, title, end: integer(input.end, 1, maxTime, '结束时间') };
  }
  if (kind !== 'recovery') throw new Error('未知的计时类型');
  const interval = integer(input.interval, 1, 10080, '恢复间隔（分钟）');
  const amount = integer(input.amount, 1, 1000000, '每次恢复量');
  const cap = integer(input.cap, 1, 1000000, '上限');
  const value = integer(input.value, 0, 1000000, '当前值');
  const base = integer(input.base, 1, Date.now() + 60000, '校准时间');
  const delay = integer(input.delay, 1, interval * 60000, '下次恢复间隔（毫秒）');
  const ticks = Math.ceil((cap - value) / amount);
  if (ticks > 0 && base + delay + (ticks - 1) * interval * 60000 > maxTime) {
    throw new Error('回满时间超出日期范围，请检查恢复间隔和上限');
  }
  return { id, kind, title, interval, amount, cap, value, base, delay };
}

function orderedPanelItems(data) {
  const items = data.panelItems || [];
  // Keep the original presentation up to the first manual move.
  if (data.panelManualOrder) return items;
  return [...items].sort((a, b) => {
    if (a.kind !== b.kind) return Number(b.kind === 'countdown') - Number(a.kind === 'countdown');
    return a.kind === 'countdown' ? a.end - b.end : 0;
  });
}

function isActive(item, now) {
  return item.kind === 'countdown' ? item.end > now : !item.completed;
}

function moveTimer(store, { id, position, previousIds }) {
  const { data } = store;
  const now = Date.now();
  const items = orderedPanelItems(data);
  const active = item => isActive(item, now);
  const cards = items.filter(active);
  const from = cards.findIndex(item => item.id === id);
  if (from < 0) throw new Error('这张卡片已结束或被移除');
  const ids = cards.map(item => item.id);
  if (!isDeepStrictEqual(ids, previousIds)) throw new Error('持续关注列表已变化，请按最新顺序重新调整');
  const to = integer(position, 1, cards.length, '位置') - 1;
  if (from === to) return { ids };
  const [card] = cards.splice(from, 1);
  cards.splice(to, 0, card);

  // Move current records, never copies supplied by the browser. A drag does
  // not change meter calibration or invalidate an open timer editor.
  let index = 0;
  const original = data.panelItems;
  const manual = data.panelManualOrder;
  data.panelItems = items.map(item => active(item) ? cards[index++] : item);
  data.panelManualOrder = true;
  try {
    store.save();
  } catch (error) {
    data.panelItems = original;
    data.panelManualOrder = manual;
    throw error;
  }
  return { ids: cards.map(item => item.id) };
}

function updatePanel(store, input, actor = 'user') {
  if (input.action === 'move') return moveTimer(store, input);
  const { action, item, revision } = input;
  if (typeof item?.id !== 'string' || !/^[a-f0-9-]{36}$/i.test(item.id)) throw new Error('卡片编号无效');
  const previous = store.data.panelItems || [];
  const old = previous.find(entry => entry.id === item.id);
  const removing = action === 'remove';
  if (!removing && action !== 'save') throw new Error('未知的面板操作');
  if (removing && !old) return;
  if (old && !removing && old.kind !== item.kind) throw new Error('卡片类型已变化');
  const next = removing ? null : { ...panelItem(item, old, actor), revision: revision + 1 };
  if (old && isDeepStrictEqual(old, next)) return old;
  if (revision !== (old?.revision ?? 0)) throw new Error('记录已在其他页面更新，请重新打开后再修改');
  const items = previous.slice();
  if (!old) items.push(next);
  else if (removing) items.splice(items.indexOf(old), 1);
  else items[items.indexOf(old)] = next;
  store.data.panelItems = items;
  try {
    store.save();
  } catch (error) {
    store.data.panelItems = previous;
    throw error;
  }
  return next;
}

function describeTimer(item, now) {
  const { id, title, revision, kind } = item;
  const summary = { id, title, revision, kind };
  if (kind === 'check') {
    const last = item.history.at(-1);
    return { ...summary, createdAt: new Date(item.createdAt).toISOString(), completed: item.completed,
      completedAt: item.completed ? new Date(last.at).toISOString() : null, completedBy: item.completed ? last.by : null };
  }
  if (kind === 'countdown') return { ...summary, endsAt: new Date(item.end).toISOString(), ended: item.end <= now };
  const { value, next, fullAt } = recoveryAt(item, now);
  return { ...summary, value, cap: item.cap, intervalMinutes: item.interval, amount: item.amount,
    nextAt: next && new Date(next).toISOString(), fullAt: fullAt && new Date(fullAt).toISOString() };
}

function countdownEnd(args, base) {
  if (args.durationMinutes != null && args.endsAt != null) throw new Error('请选择时长或结束时间其中一项');
  if (args.durationMinutes != null) return base + integer(args.durationMinutes, 1, 87600 * 60 + 59, '倒计时分钟数') * 60000;
  if (typeof args.endsAt !== 'string' || !/(Z|[+-]\d\d:\d\d)$/i.test(args.endsAt)) {
    throw new Error('请提供带时区的结束时间，或从发送时起计算的分钟数');
  }
  const end = Date.parse(args.endsAt);
  if (!(end > base)) throw new Error('结束时间应晚于消息发送时间');
  return end;
}

function panelTool(store, args) {
  const items = orderedPanelItems(store.data);
  const now = Date.now();
  if (args.action === 'list') {
    let position = 0;
    return items.map(item => {
      const timer = describeTimer(item, now);
      return { ...timer, position: isActive(item, now) ? ++position : null };
    });
  }
  const run = currentRun(store);
  const runMessages = run && !run.background ? [
    store.data.messages.find(m => m.id === run.queueId && m.role === 'user'),
    ...(run.steered || []).map(s => store.data.messages.find(m => m.id === s.messageId && m.role === 'user')),
  ].filter(Boolean) : [];
  const message = runMessages.at(-1);
  if (!message || run.background) throw new Error('请在工作台对话中设置控制面板卡片');
  if (args.action === 'move') return moveTimer(store, args);
  const base = Math.floor(Date.parse(message.createdAt) / 1000) * 1000;
  const old = args.id ? items.find(item => item.id === args.id) : null;
  if (args.id && !old) throw new Error('卡片已不存在，请重新读取');
  const title = (args.action === 'spend' ? old?.title || '' : args.title ?? old?.title ?? '').trim();
  const kind = args.action === 'spend' ? 'recovery' : args.action;
  if (!['countdown', 'recovery', 'check'].includes(kind)) throw new Error('未知的卡片操作');
  const previous = run.panelChanges?.find(change => change.id === args.id || (!args.id && change.kind === kind && change.title === title));
  if (previous) {
    const saved = items.find(item => item.id === previous.id);
    if (!saved) throw new Error('本轮已写入的卡片随后被移除');
    return { saved: false, reason: '本轮已写入该卡片一次，本次调用未再次修改。请核对当前状态。', current: describeTimer(saved, now) };
  }
  if (old && (old.kind !== kind || old.revision !== args.revision)) throw new Error('卡片类型或版本有变化，请重新读取');
  if (old?.base > base) throw new Error('该计时在消息发送后已校准，请先核对当前值');
  if (!old && items.some(item => item.kind === kind && item.title === title && isActive(item, base))) {
    throw new Error('已有同名卡片，请读取后用 id 和 revision 更新');
  }
  const id = old?.id || randomUUID();
  let item;
  if (kind === 'check') {
    if (!old && args.completed === true) throw new Error('勾选前请先读取卡片的 id 和 revision');
    item = { id, title, kind, completed: args.completed };
  } else if (args.action === 'spend') {
    if (!old) throw new Error('请先读取要扣除的恢复计时');
    item = spendRecovery(old, args.cost, base);
  } else if (kind === 'countdown') {
    item = { id, title, kind, end: countdownEnd(args, base) };
  } else {
    const interval = integer(args.intervalMinutes ?? old?.interval, 1, 10080, '恢复间隔（分钟）');
    const delay = args.nextSeconds == null ? interval * 60000 : integer(args.nextSeconds, 1, interval * 60, '下次恢复秒数') * 1000;
    item = { id, title, kind, base, delay, interval, value: args.value, cap: args.cap ?? old?.cap, amount: args.amount ?? old?.amount ?? 1 };
  }
  // Store the receipt together with the timer so a repeated call during
  // this turn cannot double-spend or create a second copy.
  const changes = run.panelChanges ||= [];
  changes.push({ id, kind, title });
  try {
    const saved = updatePanel(store, { action: 'save', item, revision: old?.revision ?? 0 }, 'agent');
    return { saved: true, current: describeTimer(saved, now) };
  } catch (error) {
    changes.pop();
    throw error;
  }
}

module.exports = { updatePanel, panelTool, orderedPanelItems };
