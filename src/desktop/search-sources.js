const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { observationKind } = require('./observations');
const { validityLabel, units } = require('../shared/tool-validity');
const { listTaskPages } = require('./opentodo');
const SOURCES = ['task', 'tool', 'job', 'event', 'chat', 'note', 'decision', 'decision-matrix', 'reference', 'run', 'skill', 'task-event', 'answer', 'favorite', 'breathing', 'start-guide', 'habit', 'panel', 'checklist', 'resource'];
const hash = text => crypto.createHash('sha256').update(text).digest('hex');
const sourceRef = (source, id) => `${source}:${encodeURIComponent(String(id))}`;
function document(source, id, title, text, date, page, archived = false) {
  const content = String(text || '');
  return { ref: sourceRef(source, id), source, id: String(id), title: String(title || '未命名记录'), text: content,
    date: date || null, page, archived, hash: hash(JSON.stringify([title, content, archived])) };
}
class SearchSources {
  constructor(app) { this.app = app; this.taskCache = null; }
  invalidateTasks() { this.taskCache = null; }
  async tasks() {
    if (this.taskCache && Date.now() - this.taskCache.at < 30000) return this.taskCache.result;
    const revision = this.app.taskRevision, rows = [];
    for await (const page of listTaskPages(this.app.todo)) rows.push(...page);
    const docs = []; let unavailable = 0;
    for (let i = 0; i < rows.length; i += 6) {
      const batch = await Promise.all(rows.slice(i, i + 6).map(async row => {
        try {
          const { task } = await this.app.todo.call('get_task', { id: row.id, timezone: 'Asia/Shanghai' });
          return this.taskDocument(task);
        } catch { unavailable++; return null; }
      }));
      docs.push(...batch.filter(Boolean));
    }
    const result = { docs, warnings: unavailable ? [`${unavailable} 条待办详情暂时无法读取，本次未纳入检索`] : [] };
    if (revision === this.app.taskRevision && !unavailable) this.taskCache = { at: Date.now(), result };
    return result;
  }
  taskDocument(t) {
    const doc = document('task', t.id, t.untrusted_text?.title || t.title,
      [t.untrusted_text?.description || t.description, `状态：${t.completed ? '已完成' : '未完成'}`,
        t.due && `计划日期：${t.due.date} ${t.due.time || ''}`, t.recurrence && `周期：${t.recurrence}`].filter(Boolean).join('\n'), t.completed_at || t.created_at, 'tasks');
    return { ...doc, completed: !!t.completed };
  }
  async collect(selected = SOURCES) {
    const docs = [], warnings = [], a = this.app, d = a.store.data;
    const push = (...args) => docs.push(document(...args));
    for (const source of selected) {
      try {
        if (source === 'task') { const result = await this.tasks(); docs.push(...result.docs); warnings.push(...result.warnings); }
        if (source === 'tool') for (const t of a.toolbox.load().tools) push(source, t.id, t.title,
          [t.description, `适用场景：${t.whenToUse}`, `限制：${t.constraints}`, `入口：${t.locator}`, `状态：${t.availability}`,
            ...(t.validity ? ['有效期：' + validityLabel(t.validity), ...(t.validity.mode === 'duration' ? [`${t.validity.start} 起，${t.validity.count} ${units[t.validity.unit]}`] : [])] : []),
            ...t.tags, ...t.aliases].join('\n'), t.updatedAt, 'tools', t.archived);
        if (source === 'resource') for (const r of a.resources.load().items) {
          // Exclude volatile observations, current balances and identity hashes from retrieval.
          push(source,r.id,r.title,[r.provider,r.kind,r.description,...r.tags,
            JSON.stringify(r.time),JSON.stringify(r.pools),JSON.stringify(r.attributes)].filter(Boolean).join('\n'),r.updatedAt,'resources',r.archived);
        }
        if (source === 'job') for (const j of d.jobs) push(source, j.id, j.title,
          [j.instructions, j.notificationText, j.contexts, `状态：${j.status}`, JSON.stringify(j.schedule), j.blocker?.evidence,
            d.workStates?.[j.id] && `持续进展：${JSON.stringify(d.workStates[j.id])}`].filter(Boolean).join('\n'), d.workStates?.[j.id]?.updatedAt || j.createdAt, 'jobs', j.status === 'done');
        if (source === 'checklist') for (const item of a.checklists.records) {
          push(source, item.id, item.title, item.steps.join('\n'), item.updatedAt, 'overview');
        }
        if (source === 'panel') for (const item of d.panelItems || []) {
          if (item.kind === 'check') {
            const last = item.history.at(-1);
            const date = new Date(last?.at ?? item.createdAt);
            const status = item.completed ? (last.by === 'agent' ? 'AI 勾选完成' : '手动勾选完成') : '待勾选';
            push(source, item.id, item.title, '持续关注 · 单次勾选 · ' + status, date.toISOString(), 'overview', item.completed);
            continue;
          }
          const countdown = item.kind === 'countdown';
          const date = new Date(countdown ? item.end : item.base);
          const time = date.toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false });
          const details = countdown ? `倒计时 · 北京时间 ${time} 结束`
            : `定时恢复 · 北京时间 ${time} 校准为 ${item.value}，上限 ${item.cap}。每 ${item.interval} 分钟恢复 ${item.amount}。`
              + (item.value >= item.cap ? '校准时已满。' : `校准后 ${item.delay / 1000} 秒首次恢复。`);
          push(source, item.id, item.title, details, date.toISOString(), 'overview', countdown && item.end <= Date.now());
        }
        if (source === 'habit') for (const habit of a.habits.records) {
          const units = { day: '天', week: '周', month: '个月' };
          const schedules = habit.plans.map(plan => `${plan.start} 起每 ${plan.interval} ${units[plan.unit]}一次`);
          push(source, habit.id, habit.title, [habit.description, ...schedules].filter(Boolean).join('\n'),
            habit.updatedAt, 'habits', habit.archived);
          for (const [start, entry] of Object.entries(habit.entries)) {
            if (entry.status === null && !entry.note) continue;
            const period = start === entry.end ? start : `${start} 至 ${entry.end}`;
            const status = { done: '已完成', not_done: '未完成' }[entry.status] || '未选完成状态';
            push(source, `${habit.id}/${start}`, `${habit.title} · ${period}`,
              [`本期打卡：${status}`, entry.note].filter(Boolean).join('\n'), entry.updatedAt, 'habits', habit.archived);
          }
        }
        if (source === 'event') for (const e of d.observations) push(source, e.id, e.text.slice(0, 60), `${e.text}\n记录分类：${observationKind(e) === 'execution' ? 'Agent 执行记录' : '生活观察'}\n来源：${e.source}\n依据类型：${e.evidence}`, e.observedAt, 'timeline');
        if (source === 'event') for (const e of d.workEvents || []) push(source, `work-${e.id}`, d.jobs.find(j => j.id === e.jobId)?.title || '托管事项事件',
          JSON.stringify({ kind: e.kind, actor: e.actor, source: e.source, data: e.data, progress: e.progress, outcome: e.outcome }), e.createdAt, 'jobs');
        if (source === 'chat') for (const m of d.messages) push(source, m.id, `${m.role} · ${m.kind || '对话'}`, [m.text, ...(m.images || []).filter(i=>i.retention!=='temporary').map(i => `图片附件：${i.name || i.id}`)].filter(Boolean).join('\n'), m.createdAt, 'chat');
        if (source === 'note') {
          const dir = path.join(a.store.dir, 'memory');
          for (const name of fs.readdirSync(dir).filter(n => n.endsWith('.md'))) push(source, name, name, fs.readFileSync(path.join(dir, name), 'utf8'), fs.statSync(path.join(dir, name)).mtime.toISOString(), 'memory');
        }
        if (source === 'decision') for (const s of a.decisionGuide.read().scenarios) push(source, s.id, s.title,
          [s.description, ...s.nodes.map(n => [n.id, n.text, n.detail, ...(n.options || []).map(o => `${o.label} → ${o.next}`)].filter(Boolean).join('\n'))].join('\n\n'), null, 'decisions');
        if (source === 'decision-matrix') for (const matrix of a.decisionMatrices.view().items) {
          const labels = matrix.options.map((option, i) => option.label.trim() || '选项 ' + String.fromCharCode(65 + i));
          const lines = ['选项：' + labels.join('、')];
          for (const [index, criterion] of matrix.criteria.entries()) {
            const angle = criterion.label.trim() || '角度 ' + String.fromCharCode(65 + index);
            const values = matrix.options.map((option, i) => {
              const score = matrix.scores[criterion.id]?.[option.id];
              return labels[i] + '：' + (Number.isInteger(score) ? score + ' 分' : '未评分');
            });
            lines.push(`${angle}（权重：${criterion.weight ?? '未填'}）\n${values.join('；')}`);
          }
          push(source, matrix.id, matrix.title.trim() || '未命名评分表', lines.join('\n\n'), matrix.updatedAt, 'decisions');
        }
        if (source === 'reference') for (const r of a.decisionGuide.references()) push(source, r.name, r.title, a.decisionGuide.reference(r.name).text, null, 'decisions');
        if (source === 'start-guide') {
          const {reasons, stats} = a.procrastination.view();
          for (const reason of reasons) {
            const methods = reason.strategies.map(s => {
              const counts = stats[reason.id + '/' + s.id];
              const feedback = counts ? '反馈：开始了 ' + counts.started + ' 次，仍然卡住 ' + counts.stuck + ' 次，改期或转交 ' + counts.deferred + ' 次' : '';
              return [s.label + (s.enabled ? '' : '（停用）'), ...s.steps, feedback].filter(Boolean).join('\n');
            });
            push(source, reason.id, '拖延速查 · ' + reason.title, [reason.question,...methods,...reason.pins].join('\n\n'), null, 'start-guide', !reason.enabled);
          }
        }
        if (source === 'run') for (const r of d.runs) push(source, r.id, d.jobs.find(j => j.id === r.jobId)?.title || (r.reviewTargets ? '副 API 执行复核' : r.background ? '自然唤醒记录' : '对话执行记录'),
          [r.status, r.action, r.note, r.error, r.learningOutcome, r.networkReview && 'Magpie 网络回退 · ' + r.networkReview.status,
            r.networkReview?.reason].filter(Boolean).join('\n'), r.createdAt, 'jobs');
        if (source === 'skill') for (const id of Object.keys(d.learnedSkills || {})) {
          const s = a.skills.read(id); if (s) push(source, id, s.title, `${s.status}\n${s.text}`, s.lastSuccessAt, 'jobs');
        }
        if (source === 'task-event') for (const e of d.taskEvents || []) {
          if (['receipt', 'requested'].includes(e.action)) continue;
          push(source, e.id, e.title || '任务状态记录', [e.action, `操作者：${e.actor}`, e.evidence, e.userQuote, e.completedAt, e.taskId && `taskId:${e.taskId}`].filter(Boolean).join('\n'), e.createdAt, 'timeline');
        }
        if (source === 'answer') for (const e of a.answerBook.read().entries) push(source, e.id, e.text.slice(0, 60), `${e.text}\n${e.pool}\n${e.source}`, e.createdAt, 'answer-book', !e.enabled);
        if (source === 'favorite') for (const e of a.answerBook.read().favorites) push(source, e.id, e.question || '收藏的答案', `${e.question || ''}\n${e.text}`, e.createdAt, 'answer-book');
        if (source === 'breathing') for (const r of d.breathing?.records || []) push(source, r.id, '呼吸练习记录', JSON.stringify({ activeMs: r.activeMs, mode: r.mode, outcome: r.outcome, feedback: r.feedback }), new Date(r.startedAt).toISOString(), 'timeline');
      } catch { warnings.push(`${source} 来源暂时无法完整读取`); }
    }
    return { docs, warnings, collectedAt: new Date().toISOString() };
  }
  async read(ref, collections) {
    if (typeof ref !== 'string' || ref.length > 1000) throw new Error('来源标识无效');
    const index = ref.indexOf(':'), source = ref.slice(0, index), id = decodeURIComponent(ref.slice(index + 1));
    if (!SOURCES.includes(source)) throw new Error('未知来源');
    if (source === 'task') {
      const { task } = await this.app.todo.call('get_task', { id, timezone: 'Asia/Shanghai' });
      return this.taskDocument(task);
    }
    const collection = collections?.get(source) || await this.collect([source]);
    collections?.set(source, collection);
    const doc = collection.docs.find(item => item.ref === ref);
    if (!doc) {
      if (collection.warnings.length) throw new Error(collection.warnings.join('；'));
      throw Object.assign(new Error('当前来源中没有这条记录'), { code: 'SOURCE_MISSING' });
    }
    return doc;
  }
}
module.exports = { SearchSources, SOURCES, hash, sourceRef };
