const { isDeepStrictEqual } = require('node:util');

function integer(value, min, max, label) {
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw new Error(`${label}应为 ${min}～${max} 的整数`);
  }
  return value;
}

function panelItem(input) {
  const title = typeof input.title === 'string' && input.title.trim();
  if (!title || title.length > 120) throw new Error('请填写 120 字以内的名称');
  const { id, kind } = input;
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

function updatePanel(store, { action, item, revision }) {
  if (typeof item?.id !== 'string' || !/^[a-f0-9-]{36}$/i.test(item.id)) throw new Error('计时记录编号无效');
  const previous = store.data.panelItems || [];
  const old = previous.find(entry => entry.id === item.id);
  const removing = action === 'remove';
  if (!removing && action !== 'save') throw new Error('未知的面板操作');
  if (removing && !old) return;
  const next = removing ? null : { ...panelItem(item), revision: revision + 1 };
  if (old && isDeepStrictEqual(old, next)) return old;
  if (revision !== (old?.revision ?? 0)) throw new Error('记录已在其他页面更新，请重新打开后再修改');
  if (old && next && old.kind !== next.kind) throw new Error('计时类型已变化');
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

module.exports = { updatePanel };
