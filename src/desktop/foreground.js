const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const { createInterface } = require('readline');
const { randomUUID } = require('crypto');
const { writeJson } = require('./store');

function appName(value) {
  const name = String(value || '').trim().replace(/\.exe$/i, '').toLowerCase();
  if (!name || name.length > 240 || /[<>:"/\\|?*\x00-\x1f]/.test(name)) throw new Error('请填写应用进程名，例如 Code.exe');
  return name;
}
const dayInBeijing = new Intl.DateTimeFormat('en-CA', { timeZone:'Asia/Shanghai' });
class Foreground {
  constructor(app) {
    this.app = app;
    this.file = path.join(app.store.dir, 'foreground-links.json');
    this.links = fs.existsSync(this.file) ? JSON.parse(fs.readFileSync(this.file, 'utf8')) : [];
    this.recent = [];
    this.current = '';
    this.error = '';
    this.sequence = 0;
  }
  get enabled() { return process.platform === 'win32' && this.app.store.data.settings.foregroundEnabled !== false && !this.app.stopped; }
  view() {
    return { supported:process.platform === 'win32', current:this.current, recent:this.recent, error:this.error, links:this.links };
  }
  sync() {
    if (!this.enabled) { this.stop(); return; }
    if (this.child || this.retry) return;
    const script = fs.readFileSync(path.join(__dirname,'foreground.ps1'),'utf8');
    const child = spawn('powershell.exe', ['-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(script,'utf16le').toString('base64')], {
      windowsHide:true, stdio:['ignore','pipe','pipe'], env:{...process.env,CYBERBOSS_WATCH_PARENT:String(process.pid)}
    });
    this.child = child;
    let diagnostic = '';
    child.stderr.on('data', bytes => { diagnostic = (diagnostic + bytes.toString()).slice(-500); });
    createInterface({input:child.stdout}).on('line', line => {
      if (this.child !== child) return;
      const name = line.trim().toLowerCase();
      this.seenAt = Date.now();
      if (this.current !== name) {
        this.current = name;
        this.sequence++;
        if (name) this.recent = [name,...this.recent.filter(item => item !== name)].slice(0,12);
        this.app.changed();
      }
      if (name && (this.processed !== this.sequence || this.day !== dayInBeijing.format(Date.now()))) this.process(name);
    });
    const exited = reason => {
      if (this.child !== child) return;
      this.child = null; this.current = ''; this.sequence++;
      this.error = reason; this.app.changed();
      if (this.enabled) this.retry = setTimeout(() => { this.retry = null; this.sync(); }, 30000);
    };
    child.on('error', error => exited(error.message));
    child.on('close', code => exited(diagnostic.trim() || '前台应用读取已退出 (' + code + ')'));
  }
  stop() {
    clearTimeout(this.retry); this.retry = null;
    const child = this.child; this.child = null; child?.kill();
    this.sequence++; this.current = ''; this.recent = []; this.error = '';
  }
  save(links) {
    writeJson(this.file, links); this.links = links; this.sequence++; this.app.changed();
  }
  move(source, id, newId) {
    if (!this.links.some(link => link.source === source && link.id === id)) return;
    this.save(this.links.flatMap(link => link.source !== source || link.id !== id ? [link] : newId ? [{...link,id:newId}] : []));
  }
  async target(source,id) {
    if (source === 'note') return this.app.store.memory({action:'read',name:id}).name.replace(/\.md$/i,'');
    const {task} = await this.app.todo.call('get_task',{id,timezone:'Asia/Shanghai'});
    if (!task) throw new Error('未找到待办');
    return !task.completed && !task.deleted_at && (task.untrusted_text?.title || task.title || '待办');
  }
  async invoke({action,source,id,application,key,once}) {
    if (action === 'list') return this.view();
    if (!['note','task'].includes(source) || typeof id !== 'string' || !id) throw new Error('请选择笔记或待办');
    if (action === 'remove') {
      if (key && !this.links.some(link => link.source === source && link.id === id && link.key === key)) throw new Error('应用提醒已更改，请重新打开');
      if (key) this.save(this.links.filter(link => link.key !== key));
      else this.move(source,id,null);
      return {removed:true};
    }
    if (action !== 'set') throw new Error('未知应用提醒操作');
    const name = appName(application);
    if (!await this.target(source,id)) throw new Error('该待办已结束');
    const existing = this.links.find(link => link.source === source && link.id === id && link.application === name);
    if (existing && (once === undefined || Boolean(existing.once) === once)) return {saved:true};
    this.save([...this.links.filter(link => link !== existing),{source,id,application:name,key:randomUUID(),once:once === true}]);
    return {saved:true};
  }
  async process(name) {
    if (this.busy) return;
    this.busy = true;
    const seq = this.sequence, day = dayInBeijing.format(Date.now());
    try {
      const source = 'foreground:' + name;
      const {store,work,notifications} = this.app;
      const matching = store.data.workSubscriptions.filter(s => s.enabled && s.kind === 'event' && s.target === source);
      for (const {jobId} of matching) {
        const job = store.data.jobs.find(j => j.id === jobId);
        if (job?.status === 'active' && !(Date.parse(job.suppressUntil) > Date.now() || Date.parse(job.activeUntil) < Date.now() || Date.parse(job.activeFrom) > Date.now()))
          work.emit({jobId,source,key:day,data:{application:name}}, 'source');
      }
      const relevant = this.links.filter(link => link.application === name);
      const seen = new Set();
      if (relevant.length) for (const message of store.data.messages) {
        for (const item of message.foregroundItems || []) if (item.once || message.foregroundDay === day) seen.add(item.key);
      }
      const items = [];
      let error = '';
      for (const link of relevant.filter(l => !seen.has(l.key))) {
        try {
          const title = await this.target(link.source, link.id);
          if (title) items.push({...link,title});
        } catch (e) { error = e.message; }
      }
      if (seq !== this.sequence || !this.enabled) return;
      if (items.length) {
        const materialImages = require('./image-materials').imagesForNotes(store,items.filter(i=>i.source==='note').map(i=>i.id));
        notifications.add(name + ' · ' + items.map(i => i.title).join('、'), 'proactive',
          {foregroundDay:day, foregroundItems:items, ...(materialImages.length ? {materialImages} : {})});
        for (const item of items) seen.add(item.key);
      }
      if (relevant.some(link => link.once && seen.has(link.key))) this.save(this.links.filter(link => !link.once || !seen.has(link.key)));
      if (this.error !== error) { this.error = error; this.app.changed(); }
      if (!error) { this.processed = seq; this.day = day; }
    } catch (e) { this.error = e.message; this.app.changed(); }
    finally {
      this.busy = false;
      if (seq !== this.sequence && this.enabled && this.current) void this.process(this.current);
    }
  }
}
module.exports = { Foreground, appName };
