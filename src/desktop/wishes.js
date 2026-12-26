const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { writeJson } = require('./store');

class WishConflict extends Error {}

function text(value, label, limit, optional = false) {
  if (value == null && optional) return '';
  if (typeof value !== 'string' || value.trim().length > limit || (!optional && !value.trim())) {
    throw new Error(`${label}${optional ? '' : '不能为空，'}最多 ${limit} 字`);
  }
  return value.trim();
}

function day(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new Error('请输入有效的日期');
  const timestamp = Date.parse(value + 'T00:00:00Z');
  if (!Number.isFinite(timestamp) || new Date(timestamp).toISOString().slice(0, 10) !== value) {
    throw new Error('请输入有效的日期');
  }
  return value;
}

function minutesOf(value) {
  if (value == null || value === '') return null;
  if (!Number.isSafeInteger(value) || value <= 0) throw new Error('时长请输入正整数分钟');
  return value;
}

function isActive(focus, today) {
  return !focus.endedAt && focus.start <= today && today <= focus.end;
}

function find(items, id, label) {
  const item = items.find(entry => entry.id === id);
  if (!item) throw new Error(`${label}已不存在，请刷新页面`);
  return item;
}

class Wishes {
  constructor(dir) {
    this.file = path.join(dir, 'wishes.json');
    this.calendar = new Intl.DateTimeFormat('sv-SE', {
      timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
    });
  }

  read() {
    let saved;
    try { saved = JSON.parse(fs.readFileSync(this.file, 'utf8')); }
    catch (error) {
      if (error.code === 'ENOENT') return { version: 1, revision: 0, focuses: [], wishes: [], drawnId: null };
      throw error;
    }
    if (saved?.version !== 1 || !Number.isSafeInteger(saved.revision) || saved.revision < 0 ||
        !Array.isArray(saved.focuses) || !Array.isArray(saved.wishes) ||
        (saved.drawnId !== null && !saved.wishes.some(wish => wish.id === saved.drawnId && !wish.redeemedAt))) {
      throw new Error('愿望寄存处数据格式无法读取，请保留本机文件后检查');
    }
    return saved;
  }

  view(data = this.read(), today = this.calendar.format(new Date())) {
    const focuses = data.focuses.map(focus => ({ ...focus, active: isActive(focus, today) }));
    const activeIds = new Set(focuses.filter(focus => focus.active).map(focus => focus.id));
    return {
      revision: data.revision, today, focuses,
      wishes: data.wishes.map(wish => ({ ...wish, locked: activeIds.has(wish.focusId) })),
      drawnId: data.drawnId,
    };
  }

  update(input) {
    const data = this.read(), now = new Date(), today = this.calendar.format(now);
    if (!Number.isSafeInteger(input?.revision) || input.revision < 0) throw new Error('愿望寄存处版本无效');
    if (input.revision !== data.revision) throw new WishConflict('愿望寄存处已在其他页面更新，请刷新后再操作');

    switch (input.action) {
      case 'saveFocus': {
        const previous = input.id == null ? null : find(data.focuses, input.id, '生活重心');
        if (previous && !isActive(previous, today)) throw new Error('这段生活重心已结束');
        if (data.focuses.some(focus => focus !== previous && isActive(focus, today))) {
          throw new Error('请先结束当前生活重心');
        }
        const title = text(input.title, '生活重心', 200), start = day(input.start), end = day(input.end);
        if (start > today || end < today) throw new Error('生活重心的起止日期需要包含今天');
        if (previous) Object.assign(previous, { title, start, end });
        else data.focuses.unshift({ id: crypto.randomUUID(), title, start, end });
        break;
      }
      case 'endFocus': {
        const focus = find(data.focuses, input.id, '生活重心');
        if (!isActive(focus, today)) throw new Error('这段生活重心已结束');
        focus.endedAt = now.toISOString();
        break;
      }
      case 'saveWish': {
        const previous = input.id == null ? null : find(data.wishes, input.id, '愿望');
        if (previous?.redeemedAt) throw new Error('已兑现的愿望仅供回顾');
        if (previous?.id === data.drawnId) throw new Error('请先放回或兑现抽中的愿望');
        const focusId = input.focusId ?? null;
        if (focusId !== null) {
          const focus = find(data.focuses, focusId, '生活重心');
          if (previous?.focusId !== focusId && !isActive(focus, today)) throw new Error('请选择当前进行中的生活重心');
        }
        const fields = {
          title: text(input.title, '愿望', 200),
          category: text(input.category, '类别', 100, true),
          scene: text(input.scene, '场景', 100, true),
          device: text(input.device, '设备', 100, true),
          minutes: minutesOf(input.minutes), focusId,
        };
        if (previous) Object.assign(previous, fields);
        else data.wishes.unshift({ id: crypto.randomUUID(), ...fields, createdAt: now.toISOString() });
        break;
      }
      case 'deleteWish': {
        const wish = find(data.wishes, input.id, '愿望');
        if (wish.redeemedAt) throw new Error('已兑现的愿望仅供回顾');
        if (wish.id === data.drawnId) throw new Error('请先放回或兑现抽中的愿望');
        data.wishes = data.wishes.filter(item => item.id !== wish.id);
        break;
      }
      case 'draw': {
        if (data.drawnId !== null) throw new Error('请先放回或兑现当前抽中的愿望');
        const category = text(input.category, '类别', 100, true);
        const scene = text(input.scene, '场景', 100, true);
        const device = text(input.device, '设备', 100, true);
        const minutes = minutesOf(input.minutes);
        const eligible = this.view(data, today).wishes.filter(wish => !wish.locked && !wish.redeemedAt &&
          (!category || wish.category === category) && (!scene || wish.scene === scene) && (!device || wish.device === device) &&
          (minutes === null || wish.minutes !== null && wish.minutes <= minutes));
        if (!eligible.length) throw new Error('没有符合当前条件的可兑现愿望');
        data.drawnId = eligible[crypto.randomInt(eligible.length)].id;
        break;
      }
      case 'putBack':
      case 'redeem': {
        if (data.drawnId === null || input.id !== data.drawnId) throw new Error('这条愿望已不在本次抽取中，请刷新页面');
        const wish = find(data.wishes, data.drawnId, '愿望');
        if (input.action === 'redeem') wish.redeemedAt = now.toISOString();
        data.drawnId = null;
        break;
      }
      default: throw new Error('未知愿望寄存处操作');
    }
    data.revision++;
    writeJson(this.file, data);
    return this.view(data, today);
  }
}

function wishTool(app, args = {}, actor = 'agent') {
  const focus = actor === 'agent' && require('./page-actions').chatRequest(app).pageContext;
  const { action } = args;
  if (action === 'list') return app.wishes.view();
  if (!['saveFocus', 'endFocus', 'saveWish', 'deleteWish', 'draw', 'putBack', 'redeem'].includes(action)) {
    throw new Error('未知愿望寄存处操作');
  }
  if (focus?.page === 'wishes' && focus.targetId && ['saveWish', 'deleteWish'].includes(action) && args.id !== focus.targetId) {
    throw new Error('当前对话已指定一条愿望，请切回整页后操作其他记录');
  }
  const current = app.wishes.view();
  const input = { action, revision: args.revision, ...(args.id !== undefined ? { id: args.id } : {}) };
  if (action === 'saveFocus') {
    const prev = args.id != null ? current.focuses.find(f => f.id === args.id) : null;
    input.title = args.title !== undefined ? args.title : prev?.title;
    input.start = args.start !== undefined ? args.start : (prev ? prev.start : current.today);
    input.end = args.end !== undefined ? args.end : prev?.end;
  } else if (action === 'saveWish') {
    const prev = args.id != null ? current.wishes.find(w => w.id === args.id) : null;
    input.title = args.title !== undefined ? args.title : prev?.title;
    input.category = args.category !== undefined ? args.category : prev?.category;
    input.scene = args.scene !== undefined ? args.scene : prev?.scene;
    input.device = args.device !== undefined ? args.device : prev?.device;
    const rawMinutes = args.minutes !== undefined ? args.minutes : prev?.minutes;
    input.minutes = rawMinutes === 0 ? null : rawMinutes;
    const rawFocusId = args.focusId !== undefined ? args.focusId : prev?.focusId;
    input.focusId = rawFocusId === '' ? null : rawFocusId;
  } else if (action === 'draw') {
    input.category = args.category;
    input.scene = args.scene;
    input.device = args.device;
    input.minutes = args.minutes === 0 ? null : args.minutes;
  }
  const view = app.wishes.update(input);
  app.pageRevisions.wish = (app.pageRevisions.wish || 0) + 1;
  return view;
}

module.exports = { Wishes, WishConflict, wishTool };
