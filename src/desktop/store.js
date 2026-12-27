const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { assertCurrent, written } = require('./data-files');

function writeJson(file, value) {
  assertCurrent(file);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.${crypto.randomUUID()}.tmp`;
  const text = JSON.stringify(value, null, 2) + "\n";
  try {
    fs.writeFileSync(temp, text, { mode: 0o600, flag:'wx' });
    assertCurrent(file);
    fs.renameSync(temp, file);
    written(file,text);
  } finally { fs.rmSync(temp,{force:true}); }
}

function createNote(dir, name, text) {
  const stem = Array.from(name.slice(0, -3));
  for (let number = 1; ; number++) {
    const suffix = number === 1 ? '' : ` (${number})`;
    const candidate = stem.slice(0, 120 - suffix.length).join('') + suffix + '.md';
    const file = path.join(dir, candidate);
    let fd;
    try {
      fd = fs.openSync(file, 'wx', 0o600);
    } catch (error) {
      if (error.code === 'EEXIST') continue;
      throw error;
    }
    try {
      try {
        fs.writeFileSync(fd, text, 'utf8');
      } finally {
        fs.closeSync(fd);
      }
    } catch (error) {
      fs.rmSync(file, {force:true});
      throw error;
    }
    return candidate;
  }
}

function finishUserStoppedRun(run, job) {
  run.status = 'cancelled';
  run.finishedAt = new Date().toISOString();
  run.note = '用户终止了本次后台执行';
  run.notificationDecision = { requested: null, outcome: 'cancelled', reason: run.note, at: run.finishedAt };
  require('./run-progress').finishProgress(run, 'cancelled');
  if (job?.verificationRetry) { delete job.verificationRetry; job.version++; }
}

class DesktopStore {
  constructor(dir) {
    this.dir = dir;
    this.noteRevision = 0;
    this.file = path.join(dir, "desktop.json");
    fs.mkdirSync(path.join(dir, "memory"), { recursive: true });
    this.data = fs.existsSync(this.file) ? JSON.parse(fs.readFileSync(this.file, "utf8")) : {
      version: 1, jobs: [], runs: [], messages: [], observations: [], subscriptions: [],
      settings: { model: "", checkinEnabled: true, checkinMinutes: 30, quietStart: "23:30", quietEnd: "08:00" },
    };
    this.data.apiToken ||= crypto.randomBytes(32).toString("hex");
    this.data.settings.apiReview ??= 'repair';
    // Never automatically replay a possibly side-effecting interrupted run.
    for (const run of this.data.runs.filter(r => r.status === "running")) {
      if (run.userStoppedAt) {
        finishUserStoppedRun(run, this.data.jobs.find(j => j.id === run.jobId));
        continue;
      }
      run.status = "interrupted";
      run.error = "进程退出，执行结果尚未确认；请检查记录后再运行。";
      require("./run-progress").finishProgress(run);
      const job = this.data.jobs.find(j => j.id === run.jobId);
      if (job?.kind === 'watch' && job.status === 'active') {
        run.verification = { status: 'incomplete', summary: '进程退出，信息核验中断；稍后重新查询', evidence: [] };
        require('./verification').deferVerification(job, run);
        job.lastError = run.verification.summary;
      } else if (job) { if (job.status === "active") job.status = "blocked"; job.lastError = run.error; }
    }
    this.save();
  }
  save() {
    try { writeJson(this.file, this.data); }
    catch (error) {
      // Preserve in-flight updates if an offline-only edit collides with a live run.
      try { writeJson(path.join(this.dir,'conflicts',this.recoveryName ||= 'desktop-' + crypto.randomUUID() + '.json'),this.data); }
      catch { /* Report the original write error. */ }
      throw error;
    }
  }
  add(collection, value) {
    const record = { id: crypto.randomUUID(), createdAt: new Date().toISOString(), ...value };
    this.data[collection].push(record);
    this.save();
    return record;
  }
  memory(args) {
    const dir = path.join(this.dir, "memory");
    if (args.action === "list" || args.action === "search") {
      const query = String(args.query || "").toLocaleLowerCase();
      let skip = Math.max(0,Math.trunc(Number(args.offset) || 0));
      const items = [];
      for (const name of fs.readdirSync(dir).filter(n=>n.endsWith('.md')).sort()) {
        if (!query && skip > 0) { skip--; continue; }
        const text = fs.readFileSync(path.join(dir, name), "utf8");
        const at = text.toLocaleLowerCase().indexOf(query);
        if (at < 0 && !name.toLocaleLowerCase().includes(query)) continue;
        if (skip > 0) { skip--; continue; }
        items.push({name,preview:text.slice(Math.max(0,at-80),Math.max(0,at-80)+800)});
        if (items.length === 100) break;
      }
      return items;
    }
    const name = String(args.name || "");
    if (!/^[^<>:"/\\|?*\x00-\x1f]{1,120}\.md$/u.test(name) || name.includes("..")) throw new Error("记忆文件名必须是普通的 .md 文件名");
    const file = path.join(dir, name);
    if (args.action === "read") return { name, text: fs.readFileSync(file, "utf8") };
    if (args.action === 'rename' || args.action === 'trash') {
      if (args.expectedText !== fs.readFileSync(file, 'utf8')) throw new Error('笔记已变化，请重新读取后操作');
      if (args.action === 'rename') {
        const newName = String(args.newName || '');
        if (!/^[^<>:"/\\|?*\x00-\x1f]{1,120}\.md$/u.test(newName) || newName.includes('..')) throw new Error('请填写有效的 .md 文件名');
        if (newName === name) return { name, text:args.expectedText };
        const target = path.join(dir, newName);
        if (fs.existsSync(target)) throw new Error('同名笔记已存在');
        fs.renameSync(file, target);
        this.noteRevision++;
        return { name:newName, text:args.expectedText };
      }
      const trashDir = path.join(dir, '.trash');
      fs.mkdirSync(trashDir, { recursive:true });
      fs.renameSync(file, path.join(trashDir, crypto.randomUUID() + '-' + name));
      this.noteRevision++;
      return { name, trashed:true };
    }
    if (args.action !== "write" && args.action !== "create") throw new Error("未知记忆操作");
    const text = String(args.text || "");
    if (text.length > 200000) throw new Error("单份记忆最多 20 万字");
    if (args.action === 'create') {
      const savedName = createNote(dir, name, text);
      this.noteRevision++;
      return { name:savedName, saved:true };
    }
    const exists = fs.existsSync(file);
    if (!exists && args.expectedText != null && args.expectedText !== '') throw new Error('原笔记已被移动或删除，请重新读取后保存');
    if (exists && args.expectedText !== fs.readFileSync(file, "utf8")) throw new Error("记忆已存在或已变化，请重新读取再保存");
    const temp = `${file}.${crypto.randomUUID()}.tmp`;
    try {
      fs.writeFileSync(temp,text,{mode:0o600,flag:'wx'});
      if (exists) {
        if (args.expectedText !== fs.readFileSync(file,'utf8')) throw new Error('笔记已变化，请重新读取后保存');
        fs.renameSync(temp,file);
      } else fs.linkSync(temp,file);
    } finally { fs.rmSync(temp,{force:true}); }
    this.noteRevision++;
    return { name, saved: true };
  }
}
module.exports = { DesktopStore, writeJson, finishUserStoppedRun };
