const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { writeJson } = require('./store');

function stepsOf(input) {
  if (!Array.isArray(input) || input.some(line => typeof line !== 'string')) throw new Error('请逐行填写步骤');
  const steps = input.flatMap(line => line.split(/\r?\n/))
    .map(line => line.trim().replace(/^(?:[-*+]\s+|\d+[.)、](?!\d)\s*)?(?:\[[ xX]\]\s*)?/, '').trim()).filter(Boolean);
  if (!steps.length || steps.length > 200 || steps.some(step => step.length > 1000)) {
    throw new Error('请填写 1～200 个步骤，每步最多 1000 字');
  }
  return steps;
}

// Editing a template keeps ticks on unchanged steps, even after reordering.
function retainedChecks(old, checked, steps) {
  const ticks = new Map();
  old.steps.forEach((text, index) => {
    if (!ticks.has(text)) ticks.set(text, []);
    ticks.get(text).push(checked.includes(index + 1));
  });
  return steps.flatMap((step, index) => ticks.get(step)?.shift() ? [index + 1] : []);
}

class Checklists {
  constructor(dir) {
    this.file = path.join(dir, 'checklists.json');
    this.runs = new Map();
    this.revision = 0;
    this.openRequest = null;
  }
  get records() {
    if (!this.items) {
      const data = fs.existsSync(this.file) ? JSON.parse(fs.readFileSync(this.file, 'utf8')) : { version: 1, items: [] };
      if (data.version !== 1 || !Array.isArray(data.items) || data.items.some(item =>
        typeof item?.id !== 'string' || typeof item.title !== 'string' || !Number.isSafeInteger(item.version)
        || !Array.isArray(item.steps) || !item.steps.length || item.steps.some(step => typeof step !== 'string'))) {
        throw new Error('清单文件格式无效');
      }
      this.items = data.items;
    }
    return this.items;
  }
  get(id) {
    const item = this.records.find(row => row.id === id);
    if (!item) throw new Error('没有找到这份清单');
    return item;
  }
  persist(items) {
    writeJson(this.file, { version: 1, items });
    this.items = items;
  }
  reload(items) {
    for (const [id,run] of this.runs) {
      const old = this.items?.find(row => row.id === id), next = items.find(row => row.id === id);
      if (!old || !next) this.runs.delete(id);
      else if (old.version !== next.version) this.start(id,retainedChecks(old,run.checked,next.steps));
    }
    this.items = items;
    this.revision++;
  }
  view(item) {
    return { ...item, run: this.runs.get(item.id) || null };
  }
  start(id, checked = []) {
    this.runs.set(id, { token: randomUUID(), checked });
  }
  save(args) {
    const old = args.id == null ? null : this.get(args.id);
    if (old && old.version !== args.version) throw new Error('清单已更新，请重新读取后编辑');
    const title = typeof args.title === 'string' && args.title.trim();
    if (!title || title.length > 100) throw new Error('请填写 100 字以内的清单名');
    if (this.records.some(row => row.title === title && row.id !== old?.id)) throw new Error('已有同名清单，可直接打开或编辑');
    if (!old && this.records.length >= 300) throw new Error('最多可保存 300 份清单');
    const item = { id: old?.id || randomUUID(), title, steps: stepsOf(args.steps),
      version: (old?.version || 0) + 1, updatedAt: new Date().toISOString() };
    this.persist([item, ...this.records.filter(row => row.id !== item.id)]);
    const run = this.runs.get(item.id);
    if (run) this.start(item.id, retainedChecks(old, run.checked, item.steps));
    else if (!old) this.start(item.id);
    return item;
  }
  invoke(args, actor, app) {
    const { action, id } = args;
    if (action === 'list') return this.records.map(item => actor === 'user' ? this.view(item) :
      { id: item.id, title: item.title, version: item.version, count: item.steps.length, active: this.runs.has(item.id) });
    if (action === 'get') return this.view(this.get(id));
    const agent = actor === 'agent';
    const focus = agent && require('./page-actions').chatRequest(app).pageContext;
    const selected = focus?.page === 'checklists' && focus.targetId;
    if (selected && id !== selected) throw new Error('当前对话已指定一份清单，请从清单列表管理其他清单');
    const creating = action === 'save' && id == null;
    const item = action === 'save' ? this.save(args) : this.get(id);
    const run = this.runs.get(item.id);
    if (action === 'start') {
      if (!run || run.checked.length === item.steps.length) this.start(id);
    } else if (action === 'remove') {
      if (agent) throw new Error('删除模板请在清单编辑页确认');
      if (args.version !== item.version) throw new Error('清单已更新，请重新打开');
      this.persist(this.records.filter(row => row.id !== id));
      this.runs.delete(id);
    } else if (action !== 'save') {
      if (!run || args.token !== run.token || (selected && focus.section && focus.section !== run.token)) {
        throw new Error('这轮清单已结束或更新，请核对当前步骤');
      }
      if (action === 'restart') this.start(id);
      else if (action === 'finish') this.runs.delete(id);
      else if (action === 'mark') {
        if (typeof args.checked !== 'boolean' || !Array.isArray(args.numbers) || !args.numbers.length ||
            args.numbers.some(n => !Number.isInteger(n) || n < 1 || n > item.steps.length)) throw new Error('请指定有效的步骤编号和勾选状态');
        const checked = new Set(run.checked);
        for (const n of args.numbers) args.checked ? checked.add(n) : checked.delete(n);
        run.checked = [...checked].sort((a, b) => a - b);
      } else throw new Error('未知清单操作');
    }
    this.revision++;
    if (agent && (creating || action === 'start' || action === 'restart')) {
      this.openRequest = { key: randomUUID(), id: item.id };
    }
    return action === 'remove' ? { removed: true } : this.view(item);
  }
}

module.exports = { Checklists };
