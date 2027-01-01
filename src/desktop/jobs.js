const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const YAML = require("yaml");
const { RRule } = require("rrule");

const KINDS = ["reminder", "watch", "operation", "opportunity"];
const STATUSES = ["draft", "active", "paused", "blocked", "done"];
function nextRun(job, after = new Date()) {
  const s = job.schedule || {};
  if (s.type === "manual" || !s.type) return null;
  if (s.type === "once") {
    if (!Number.isFinite(Date.parse(s.at))) throw new Error("一次性任务需要有效日期");
    return new Date(s.at).toISOString();
  }
  if (s.type !== "recurring") throw new Error("未知调度类型");
  const zone = job.timezone || "Asia/Shanghai";
  new Intl.DateTimeFormat("en", { timeZone: zone }).format();
  const date = s.startDate || new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(job.createdAt));
  const [y, m, d] = date.split("-").map(Number);
  const [h, minute] = String(s.time || "09:00").split(":").map(Number);
  if (!y || !m || !d || !Number.isInteger(h) || h < 0 || h > 23 || !Number.isInteger(minute) || minute < 0 || minute > 59) throw new Error("调度日期或时间无效");
  const invalidRule = "周期规则（RRULE）参数无效，请检查日期、月份或星期写法";
  let opts;
  try {
    opts = RRule.parseString(String(s.rrule || ""));
  } catch (cause) {
    throw new Error(invalidRule, { cause });
  }
  const invalidMonthDay = day => !Number.isInteger(day) || day === 0 || Math.abs(day) > 31;
  const values = value => value == null ? [] : [].concat(value);
  if ((Array.isArray(opts.byweekday) && opts.byweekday.some(day => day == null))
    || values(opts.bymonthday).some(invalidMonthDay)
    || values(opts.bynmonthday).some(invalidMonthDay)
    || values(opts.bymonth).some(month => !Number.isInteger(month) || month < 1 || month > 12)) {
    throw new Error(invalidRule);
  }
  if (opts.interval != null && (!Number.isInteger(opts.interval) || opts.interval < 1 || opts.interval > 10000)) throw new Error("周期间隔必须为 1～10000 的整数");
  if (opts.freq == null || opts.freq === RRule.SECONDLY || (opts.freq === RRule.MINUTELY && (opts.interval || 1) < 10)) throw new Error("检查间隔至少 10 分钟；请提供有效 RRULE");
  const activeFrom = Date.parse(job.activeFrom);
  const searchAfter = activeFrom > after.getTime() ? new Date(activeFrom - 1) : after;
  try {
    const rule = new RRule({ ...opts, dtstart: new Date(Date.UTC(y, m - 1, d, h, minute)), tzid: zone });
    const occurrence = rule.after(searchAfter, false);
    if (!occurrence || occurrence.getTime() > Date.parse(job.activeUntil)) return null;
    return occurrence.toISOString();
  } catch (cause) {
    throw new Error(invalidRule, { cause });
  }
}

function notificationAllowed(job, now = Date.now()) {
  if (!job.lastNotifiedAt) return true;
  const mode = job.notificationCadence || (job.minimumGapMinutes === 1440 ? 'daily' : 'interval');
  if (mode === 'daily') {
    const day = new Intl.DateTimeFormat('en-CA', { timeZone: job.timezone || 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' });
    return day.format(new Date(now)) !== day.format(new Date(job.lastNotifiedAt));
  }
  return now - Date.parse(job.lastNotifiedAt) >= job.minimumGapMinutes * 60000;
}

class JobService {
  constructor(store) {
    this.store = store;
    let migrated = false;
    for (const job of this.list()) {
      if(job.browserMode===undefined&&job.instructions?.startsWith('[后台只读：不打开浏览器]')){job.browserMode='none';migrated=true;}
      if (job.executor === 'magpie' && job.kind !== 'reminder') { job.executor = 'external'; migrated = true; }
      if (job.executor !== 'external' && job.executor !== 'main') { job.executor = 'main'; migrated = true; }
      if (job.executor === 'external' && this.trackOnly(job)) migrated = true;
      if ('magpieModel' in job) { delete job.magpieModel; migrated = true; }
    }
    if ('magpieEnabled' in store.data) { delete store.data.magpieEnabled; migrated = true; }
    if (migrated) this.store.save();
  }
  list() { return this.store.data.jobs; }
  trackOnly(job) {
    let changed = false;
    if (job.nextRunAt !== null) { job.nextRunAt = null; changed = true; }
    if ('verificationRetry' in job) { delete job.verificationRetry; changed = true; }
    for (const event of this.store.data.workEvents || []) {
      if (event.jobId === job.id && event.delivery === 'pending') { event.delivery = 'recorded'; changed = true; }
    }
    for (const sub of this.store.data.workSubscriptions || []) {
      if (sub.jobId === job.id && 'fingerprint' in sub) { delete sub.fingerprint; changed = true; }
    }
    return changed;
  }
  save(input, actor = 'agent') {
    const existing = input.id ? this.list().find(j => j.id === input.id) : null;
    const previousStatus = existing?.status;
    if (input.id && !existing) throw new Error("任务不存在");
    if (existing && input.version !== existing.version) throw new Error("任务已经被更新，请刷新后再保存");
    const createdAt = existing?.createdAt || new Date().toISOString();
    const job = { ...existing, id: existing?.id || crypto.randomUUID(), createdAt,
      title: String(input.title ?? existing?.title ?? "").trim(),
      kind: input.kind ?? existing?.kind ?? "watch", status: input.status ?? existing?.status ?? "draft",
      instructions: String(input.instructions ?? existing?.instructions ?? ""),
      notificationText: String(input.notificationText ?? existing?.notificationText ?? ""),
      timezone: input.timezone ?? existing?.timezone ?? "Asia/Shanghai",
      schedule: input.schedule ?? existing?.schedule ?? { type: "manual" },
      suppressUntil: input.suppressUntil ?? existing?.suppressUntil ?? "",
      activeFrom: input.activeFrom ?? existing?.activeFrom ?? "",
      activeUntil: input.activeUntil ?? existing?.activeUntil ?? "",
      minimumGapMinutes: Number(input.minimumGapMinutes ?? existing?.minimumGapMinutes ?? 1440),
      notificationCadence: input.notificationCadence ?? existing?.notificationCadence ?? ((input.minimumGapMinutes ?? existing?.minimumGapMinutes ?? 1440) == 1440 ? 'daily' : 'interval'),
      contexts: String(input.contexts ?? existing?.contexts ?? ""),
      browserMode: input.browserMode ?? existing?.browserMode ?? 'allowed',
      blocker: (input.status ?? existing?.status) === 'blocked' ? input.blocker ?? existing?.blocker ?? null : null,
      taskId: String(input.taskId ?? existing?.taskId ?? ""),
      todoVisibility: input.todoVisibility ?? existing?.todoVisibility ?? 'auto',
      executor: input.executor ?? existing?.executor ?? 'main',
      externalAgent: String(input.externalAgent ?? existing?.externalAgent ?? '').trim().slice(0, 200),
      acknowledgedValues: existing?.acknowledgedValues || [], version: (existing?.version || 0) + 1,
    };
    if (!job.title || job.title.length > 300 || job.instructions.length > 50000) throw new Error("请填写标题，执行说明最多 5 万字");
    if (!KINDS.includes(job.kind) || !STATUSES.includes(job.status)) throw new Error("任务类型或状态不正确");
    if(!['allowed','none'].includes(job.browserMode))throw Error('无效浏览器权限');
    if(actor==='agent'&&job.browserMode!==(existing?.browserMode??'allowed'))throw Error('浏览器权限仅由用户设置');
    if (input.onlyIfTaskOpen !== undefined && typeof input.onlyIfTaskOpen !== 'boolean') throw new Error('仅在待办未完成时提醒的设置无效');
    job.onlyIfTaskOpen = job.kind === 'reminder' && job.schedule?.type === 'once' && !!job.taskId.trim()
      && (input.onlyIfTaskOpen ?? (job.taskId === existing?.taskId && existing?.onlyIfTaskOpen === true));
    if (!['auto', 'show', 'hide'].includes(job.todoVisibility)) throw new Error('待办显示方式无效');
    if (['codex','auto'].includes(job.executor)) job.executor = 'main';
    if (!['main','external'].includes(job.executor)) throw new Error('请选择主 API 或外部 Agent 跟踪');
    if (job.kind === 'reminder') job.executor = 'main';
    if (actor === 'agent' && (job.executor !== (existing?.executor || 'main') || job.externalAgent !== (existing?.externalAgent || ''))) throw new Error('执行归属请在事项编辑中选择');
    if (existing && job.executor !== existing.executor && this.store.data.runs.some(r => r.jobId === job.id && r.status === 'running')) throw new Error('事项正在执行，请在结束后切换归属');
    if (!Number.isFinite(job.minimumGapMinutes) || job.minimumGapMinutes < 0) throw new Error("提醒间隔无效");
    if (!['daily', 'interval'].includes(job.notificationCadence)) throw new Error("提醒频率无效");
    if (job.suppressUntil && !Number.isFinite(Date.parse(job.suppressUntil))) throw new Error("静默日期无效");
    for (const key of ["activeFrom", "activeUntil"]) if (job[key] && !Number.isFinite(Date.parse(job[key]))) throw new Error("有效窗口日期无效");
    const calculated = nextRun(job);
    const changed = !existing || JSON.stringify(existing.schedule) !== JSON.stringify(job.schedule)
      || existing.timezone !== job.timezone || existing.status !== job.status
      || existing.activeFrom !== job.activeFrom || existing.activeUntil !== job.activeUntil;
    job.nextRunAt = job.executor === 'external' ? null : changed || existing.executor !== job.executor ? calculated : existing.nextRunAt;
    if (existing?.verificationRetry && (job.executor === 'external' || job.kind !== 'watch' || job.status === 'done')) {
      delete job.verificationRetry; delete existing.verificationRetry;
    }
    if (job.executor === 'external') this.trackOnly(job);
    if (existing) Object.assign(existing, job); else this.list().push(job);
    if (existing && previousStatus !== job.status) {
      this.store.data.taskEvents ||= [];
      this.store.add('taskEvents', { action: 'job_status_changed', jobId: job.id, title: job.title, actor,
        previousStatus, status: job.status, evidence: job.status === 'blocked' ? job.blocker?.evidence || '' : '' });
    }
    this.store.save();
    return job;
  }
  acknowledge({ id, value, until, note, scope }, actor = 'agent') {
    const job = this.list().find(j => j.id === id);
    if (!job) throw new Error("任务不存在");
    const defaultNote = actor === 'user' ? '用户确认已处理' : 'Agent 判定本次已处理';
    note = String(note || (scope === 'today' ? '今天已做，今天不再提醒' : defaultNote));
    if (scope === 'today') {
      if (actor !== 'user' || job.status !== 'active' || !(job.schedule.type === 'recurring' || job.kind === 'watch') || value || until) {
        throw new Error('今天已做适用于启用中的周期事项或监控');
      }
      const beijingOffset = 8 * 60 * 60 * 1000;
      const beijingClock = new Date(Date.now() + beijingOffset);
      const midnight = beijingClock.setUTCHours(24, 0, 0, 0) - beijingOffset;
      const endOfToday = new Date(midnight).toISOString();
      if (job.handledTodayUntil === endOfToday && Date.parse(job.suppressUntil) >= midnight) return job;
      until = Date.parse(job.suppressUntil) > midnight ? job.suppressUntil : endOfToday;
      const previousSuppressUntil = job.suppressUntil || '';
      if (job.schedule.type === 'recurring' && Date.parse(job.nextRunAt) < Date.parse(until)) {
        // Include an occurrence scheduled exactly at the first unsuppressed midnight.
        job.nextRunAt = nextRun(job, new Date(Date.parse(until) - 1));
      }
      job.todayAcknowledgement = { previousSuppressUntil, until };
      job.handledTodayUntil = endOfToday;
      job.suppressUntil = until;
    } else if (value) {
      if (!job.acknowledgedValues.some(v => v.value === value)) job.acknowledgedValues.push({ value, note, actor, at: new Date().toISOString() });
    } else if (until) {
      if (!Number.isFinite(Date.parse(until)) || Date.parse(until) <= Date.now()) throw new Error("本期完成需要未来的下一周期开始时间");
      job.suppressUntil = new Date(until).toISOString();
    } else if (job.schedule.type === "recurring" || job.kind === "watch") {
      throw new Error("长期任务请指定已处理的具体值或下期开始时间；不会把整个监控误标完成");
    } else job.status = "done";
    job.version++;
    for (const message of this.store.data.messages.filter(m => m.jobId === id && m.unread)) {
      if (scope === 'today' && (message.jobException || message.verificationException)) continue;
      message.unread = false; message.resolvedAt = new Date().toISOString(); message.pushStatus = "cancelled";
    }
    this.store.add("runs", { jobId: id, status: "acknowledged", actor, note, value, until });
    this.store.data.taskEvents ||= [];
    this.store.add('taskEvents', { action: 'job_acknowledged', jobId: id, title: job.title, actor, evidence: note, value, until });
    return job;
  }
  undoToday({ id, version }) {
    const job = this.list().find(j => j.id === id);
    if (!job || job.version !== version) throw new Error('事项已变化，请刷新后再操作');
    if (!(Date.parse(job.handledTodayUntil) > Date.now())) throw new Error('当天确认已到期');
    const previous = job.todayAcknowledgement;
    if (job.suppressUntil === (previous?.until || job.handledTodayUntil)) {
      const restored = previous?.previousSuppressUntil || '';
      const after = Math.max(Date.now(), Date.parse(restored) - 1 || 0);
      const next = job.schedule.type === 'recurring' ? nextRun(job, new Date(after)) : job.nextRunAt;
      job.suppressUntil = restored;
      job.nextRunAt = next;
    }
    delete job.handledTodayUntil;
    delete job.todayAcknowledgement;
    job.version++;
    this.store.add('taskEvents', { action: 'job_acknowledgement_undone', jobId: id, title: job.title,
      actor: 'user', evidence: '撤销今天已做，恢复后续提醒', until: job.suppressUntil });
    return job;
  }
  importHub(root) {
    const results = [];
    for (const [relative, key] of [["reminders/reminders.yaml", "reminders"], ["automations/jobs.yaml", "jobs"]]) {
      const filename = path.join(root, relative);
      const doc = YAML.parse(fs.readFileSync(filename, "utf8"));
      for (const source of doc[key] || []) {
        const sourceKey = `personal-hub:${key}:${source.id}`;
        if (this.list().some(j => j.sourceKey === sourceKey)) { results.push({ title: source.title, skipped: true }); continue; }
        const rawSchedule = source.fallback?.schedule || source.schedule || { type: "manual" };
        const schedule = { ...rawSchedule, time: rawSchedule.time || `09:${String(rawSchedule.minute || 0).padStart(2, "0")}` };
        if (schedule.type === "none") schedule.type = "manual";
        if (schedule.type === "once" && typeof schedule.at === "string" && !/(Z|[+-]\d{2}:\d{2})$/i.test(schedule.at)) {
          const zone = source.timezone || rawSchedule.timezone || doc.defaults?.timezone || "Asia/Shanghai";
          if (zone === "Asia/Shanghai") schedule.at += "+08:00";
          else schedule.type = "manual"; // Preserve the original ambiguous value in sourceDefinition.
        }
        if (source.fallback?.enabled === false) schedule.type = "manual";
        const kind = key === "jobs" ? "operation" : /监控|检查/.test(source.title) ? "watch" : "reminder";
        const job = this.save({ title: source.title, kind, notificationText: source.fallback?.message || source.title, status: ["paused", "blocked", "done"].includes(source.status) ? source.status : "draft",
          instructions: ['外部任务仅一次性导入，当前工作台定义和状态为准。原资料中的外部路径、读写或同步要求不是当前授权；先在工作台内核对后启用，只通过工作台工具保存状态、核销和进展。', source.context, source.fallback?.message, source.execution?.description, source.execution?.safety_notes].filter(Boolean).join("\n\n"),
          contexts: (source.proactive?.contexts || []).join("\n"), schedule,
          timezone: source.timezone || doc.defaults?.timezone || "Asia/Shanghai", suppressUntil: source.suppress_until || "",
          activeFrom: source.proactive?.active_from || "", activeUntil: source.proactive?.active_until || (source.expires_on ? `${source.expires_on}T23:59:59+08:00` : ""),
          minimumGapMinutes: durationMinutes(source.proactive?.minimum_gap) });
        const saved = this.list().find(j => j.id === job.id);
        Object.assign(saved, { sourceKey, sourceFile: filename, sourceStatus: source.status, sourceDefinition: source,
          acknowledgedValues: (source.tracking?.acknowledged_values || []).flatMap(item=>{const value=typeof item==='string'?item:item?.value;return typeof value==='string'&&value.trim()?[{value,note:typeof item==='object'?String(item.note||'历史确认'):'历史确认',actor:'imported',at:typeof item==='object'?item.acknowledged_at||null:null}]:[];}),
          importNote: "一次性导入；原路径与原始定义仅供所有者追溯。启用后由工作台独立维护，禁止自动读写源仓库。" });
        this.store.save();
        results.push({ id: job.id, title: job.title, status: job.status });
      }
    }
    return results;
  }
}
function durationMinutes(value) {
  const match = /^(\d+)\s*(m|h|d)$/.exec(String(value || ""));
  return match ? Number(match[1]) * ({ m: 1, h: 60, d: 1440 }[match[2]]) : 1440;
}
module.exports = { JobService, nextRun, notificationAllowed };
