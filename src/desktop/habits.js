const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { writeJson } = require('./store');

const DAY = 86400000;
const calendar = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
});
const today = () => calendar.format(new Date());
const stamp = value => Date.parse(value + 'T00:00:00Z');
const dayString = timestamp => new Date(timestamp).toISOString().slice(0, 10);
const shiftDay = (day, count) => dayString(stamp(day) + count * DAY);
const sameFrequency = (a, b) => a.unit === b.unit && a.interval === b.interval;

class HabitConflict extends Error {}

function validDay(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
      !Number.isFinite(stamp(value)) || dayString(stamp(value)) !== value) throw new Error('请输入有效的日期');
  return value;
}

function text(value, label, limit) {
  if (typeof value !== 'string' || value.length > limit) throw new Error(label + '最多 ' + limit + ' 字');
  return value.trim();
}

function frequencyOf(input) {
  if (!input || !['day', 'week', 'month'].includes(input.unit) ||
      !Number.isInteger(input.interval) || input.interval < 1 || input.interval > 99) {
    throw new Error('请选择每 1 至 99 天、周或月一次');
  }
  return { unit: input.unit, interval: input.interval };
}

function alignedStart(day, unit) {
  if (unit === 'month') return day.slice(0, 7) + '-01';
  if (unit === 'week') return shiftDay(day, -((new Date(stamp(day)).getUTCDay() + 6) % 7));
  return day;
}

function monthIndex(day) { return Number(day.slice(0, 4)) * 12 + Number(day.slice(5, 7)) - 1; }
function firstOfMonth(index) { return dayString(Date.UTC(Math.floor(index / 12), index % 12, 1)); }

// Recalculate from the plan anchor, so a closed workbench need not generate missed periods.
function boundsAt(plan, day) {
  const anchor = alignedStart(plan.start, plan.unit);
  let start, next;
  if (plan.unit === 'month') {
    const base = monthIndex(anchor);
    const month = base + Math.floor((monthIndex(day) - base) / plan.interval) * plan.interval;
    start = firstOfMonth(month);
    next = firstOfMonth(month + plan.interval);
  } else {
    const days = (plan.unit === 'week' ? 7 : 1) * plan.interval;
    const block = Math.floor((stamp(day) - stamp(anchor)) / (days * DAY));
    start = shiftDay(anchor, block * days);
    next = shiftDay(start, days);
  }
  // When changing units mid-week or mid-month, the first new period starts after the old one ends.
  return { start: start < plan.start ? plan.start : start, end: shiftDay(next, -1) };
}

function planAt(habit, day) {
  return habit.plans.findLast(plan => plan.start <= day);
}

function periodAt(habit, day) {
  const plan = planAt(habit, day);
  if (!plan) throw new Error('该日期早于习惯的第一期');
  const { start, end } = boundsAt(plan, day);
  const stored = habit.entries[start];
  const entry = stored && (stored.status || stored.note) ? stored : null;
  return { start, end, entry, version: stored?.version || 0 };
}

// An archiving day and a restoring day were both available for recording.
function pauseCovering(habit, period) {
  return habit.pauses.find(pause => pause.after < period.start && period.end < pause.before);
}

function summary(habit, day) {
  const effectiveDay = habit.archived ? habit.archivedOn : day;
  const plan = planAt(habit, effectiveDay);
  return {
    id: habit.id, title: habit.title, description: habit.description, archived: habit.archived,
    createdAt: habit.createdAt, updatedAt: habit.updatedAt, version: habit.version,
    frequency: { unit: plan.unit, interval: plan.interval },
    pendingFrequency: habit.plans.find(item => item.start > effectiveDay) || null,
    current: periodAt(habit, effectiveDay),
  };
}

class Habits {
  constructor(dir) {
    this.file = path.join(dir, 'habits.json');
    this.data = null;
  }
  get records() {
    if (!this.data) {
      let data;
      try {
        data = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      } catch (error) {
        if (error.code === 'ENOENT') data = { revision: 0, habits: [] };
        else if (error instanceof SyntaxError) throw new Error('习惯打卡数据文件格式无法读取');
        else throw error;
      }
      if (!Array.isArray(data?.habits) || !Number.isSafeInteger(data.revision) || data.revision < 0)
        throw new Error('习惯打卡数据文件格式无法读取');
      this.data = data;
    }
    return this.data.habits;
  }
  get revision() { return this.data?.revision ?? 0; }
  get(id) {
    const habit = this.records.find(item => item.id === id);
    if (!habit) throw new Error('未找到这项习惯');
    return habit;
  }
  view() {
    const day = today();
    return { today: day, habits: this.records.map(item => summary(item, day)) };
  }
  put(habit) {
    const habits = this.records.slice(), index = habits.findIndex(item => item.id === habit.id);
    if (index < 0) habits.push(habit); else habits[index] = habit;
    const next = { revision: this.revision + 1, habits };
    writeJson(this.file, next);
    this.data = next;
  }
  save(input) {
    const day = today(), now = new Date().toISOString();
    const existing = input.id === undefined ? null : this.get(input.id);
    if (!existing && input.requestId !== undefined) {
      if (typeof input.requestId !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(input.requestId))
        throw new Error('新建习惯请求编号无效');
      const saved = this.records.find(item => item.id === input.requestId);
      if (saved) return summary(saved, day);
    }
    if (existing && input.version !== existing.version) throw new HabitConflict('习惯设置已变化，请刷新后再保存');
    const title = text(input.title ?? existing?.title, '习惯名称', 120);
    if (!title) throw new Error('请填写习惯名称');
    const description = text(input.description ?? existing?.description ?? '', '习惯说明', 2000);
    if (input.archived !== undefined && typeof input.archived !== 'boolean') throw new Error('归档状态无效');
    const archived = input.archived ?? existing?.archived ?? false;
    if (!existing) {
      const frequency = frequencyOf(input.frequency);
      const habit = { id: input.requestId || crypto.randomUUID(), title, description, archived, archivedOn: archived ? day : null,
        version: 1, createdAt: now, updatedAt: now, plans: [{ start: alignedStart(day, frequency.unit), ...frequency }],
        entries: {}, pauses: [] };
      this.put(habit);
      return summary(habit, day);
    }
    const effectiveDay = archived && existing.archived ? existing.archivedOn : day;
    let plans = existing.plans;
    if (input.frequency !== undefined) {
      const desired = frequencyOf(input.frequency), selected = plans.at(-1);
      if (!sameFrequency(desired, selected)) {
        const current = planAt(existing, effectiveDay);
        plans = plans.filter(plan => plan.start <= effectiveDay);
        if (!sameFrequency(desired, current)) plans.push({ start: shiftDay(boundsAt(current, effectiveDay).end, 1), ...desired });
      }
    }
    if (title === existing.title && description === existing.description && archived === existing.archived &&
        plans === existing.plans) return summary(existing, day);
    const pauses = existing.archived && !archived && existing.archivedOn < day
      ? [...existing.pauses, { after: existing.archivedOn, before: day }] : existing.pauses;
    const habit = { ...existing, title, description, plans, archived, archivedOn: archived ? existing.archivedOn || day : null,
      pauses, version: existing.version + 1, updatedAt: now };
    this.put(habit);
    return summary(habit, day);
  }
  period(id, date) {
    const habit = this.get(id), day = validDay(date);
    if (day > (habit.archived ? habit.archivedOn : today())) throw new Error('该日超出习惯可记录的日期');
    const period = periodAt(habit, day);
    if (pauseCovering(habit, period)) throw new Error('这段时间习惯已归档');
    return period;
  }
  history(id, before) {
    const habit = this.get(id), cutoff = habit.archived ? habit.archivedOn : today();
    const current = periodAt(habit, cutoff);
    let cursor = before ? validDay(before) : current.start;
    if (cursor > current.start || periodAt(habit, cursor).start !== cursor) throw new Error('历史分页日期无效');
    const items = [];
    while (cursor > habit.plans[0].start) {
      const period = periodAt(habit, shiftDay(cursor, -1)), pause = pauseCovering(habit, period);
      if (pause) { cursor = shiftDay(pause.after, 1); continue; }
      if (items.length === 20) return { items, next: items.at(-1).start };
      items.push(period);
      cursor = period.start;
    }
    return { items, next: null };
  }
  checkin(input) {
    const habit = this.get(input.id), day = today();
    if (habit.archived) throw new Error('习惯已归档，恢复后可继续打卡');
    const start = validDay(input.start);
    if (start > day) throw new Error('未来的周期暂时不能打卡');
    const period = periodAt(habit, start);
    if (start !== period.start || pauseCovering(habit, period)) throw new Error('打卡周期已变化，请重新打开这项习惯');
    if (!['done', 'not_done', null].includes(input.status)) throw new Error('请选择有效的完成状态');
    const note = text(input.note, '本期心得', 6000);
    if (!Number.isSafeInteger(input.version) || input.version < 0) throw new Error('缺少打卡记录版本，请重新打开');
    if ((period.entry?.status ?? null) === input.status && (period.entry?.note || '') === note) return summary(habit, day);
    if (input.version !== period.version) throw new HabitConflict('本期打卡已变化，请刷新后再保存');
    const now = new Date().toISOString();
    const entry = { end: period.end, status: input.status, note, createdAt: period.entry?.createdAt || now,
      updatedAt: now, version: period.version + 1 };
    // A cleared entry keeps its version so an older editor cannot overwrite the clearing.
    const updated = { ...habit, entries: { ...habit.entries, [start]: entry } };
    this.put(updated);
    return summary(updated, day);
  }
}

module.exports = { Habits, HabitConflict };
