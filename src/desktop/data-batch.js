const fs = require('node:fs');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const { writeJson, DesktopStore } = require('./store');
const { fileHash } = require('./data-backup');
const { validate } = require('./data-files');

const files = ['desktop.json','foreground-links.json','toolbox.json','resources.json','goals.json',
  'habits.json','music.json','checklists.json','answer-book/library.json','wishes.json',
  'decision-guide/guide.json','decision-guide/matrices.json'];
const read = file => JSON.parse(fs.readFileSync(file,'utf8'));
function note(name) {
  if (typeof name !== 'string' || !/^[^<>:"/\\|?*\x00-\x1f]{1,120}\.md$/u.test(name) ||
      name.includes('..') || /^(con|prn|aux|nul|com\d|lpt\d)\./i.test(name)) throw new Error('请指定普通 .md 文件名');
  return 'memory/' + name;
}
function safe(root,name) {
  if (!files.includes(name) && !(name.startsWith('memory/') && name === note(name.slice(7))))
    throw new Error('不支持该文件');
  let p = root;
  for (const part of name.split('/')) {
    p = path.join(p,part);
    if (fs.lstatSync(p,{throwIfNoEntry:false})?.isSymbolicLink()) throw new Error('批处理不会跟随链接');
  }
  return p;
}
function hash(file) { return fs.existsSync(file) ? fileHash(file) : null; }
function copy(src,dest) {
  fs.mkdirSync(path.dirname(dest),{recursive:true,mode:0o700});
  fs.copyFileSync(src,dest,fs.constants.COPYFILE_EXCL);
}
function replace(root,name,source,expected,desired) {
  const file = safe(root,name);
  if (desired === null) {
    if (hash(file) !== expected) throw new Error('文件正在变化 ' + name);
    fs.unlinkSync(file);
    return;
  }
  const tmp = file + '.' + randomUUID() + '.tmp';
  try {
    copy(source,tmp);
    if (hash(tmp) !== desired || hash(file) !== expected) throw new Error('文件正在变化 ' + name);
    fs.renameSync(tmp,file);
  } finally { fs.rmSync(tmp,{force:true}); }
}
function journalDir(dir,id) {
  if (!/^[a-f0-9-]{36}$/.test(id)) throw new Error('批次编号无效');
  const root = path.join(dir,'.changes');
  if (fs.lstatSync(root,{throwIfNoEntry:false})?.isSymbolicLink()) throw new Error('批次目录不能为链接');
  const dest = path.join(root,id);
  if (fs.lstatSync(dest,{throwIfNoEntry:false})?.isSymbolicLink()) throw new Error('批次不能为链接');
  return dest;
}
function rollback(dir,id,pending = false) {
  const folder = journalDir(dir,id), marker = path.join(dir,'.batch-pending.json');
  const {changes} = read(path.join(folder,'changes.json'));
  for (const {name,before,after} of changes) {
    const current = hash(safe(dir,name));
    if (current !== after && !(pending && current === before)) throw new Error('文件已有其他修改，停止回退 ' + name);
    if (before !== null && hash(safe(folder,name)) !== before) throw new Error('原件校验失败 ' + name);
  }
  if (!pending) writeJson(marker,{id});
  for (const {name,before,after} of [...changes].reverse()) {
    if (hash(safe(dir,name)) === before) continue;
    replace(dir,name,safe(folder,name),after,before);
  }
  fs.unlinkSync(marker);
  return {rolledBack:id};
}
function recover(dir) { return rollback(dir,read(path.join(dir,'.batch-pending.json')).id,true); }
function commit(dir,stage,changes) {
  const id = randomUUID(), folder = journalDir(dir,id);
  for (const {name,before} of changes) {
    if (before === null) continue;
    const backup = safe(folder,name);
    copy(safe(dir,name),backup);
    if (hash(backup) !== before) throw new Error('原件已变更 ' + name);
  }
  writeJson(path.join(folder,'changes.json'),{id,changes});
  const marker = path.join(dir,'.batch-pending.json');
  writeJson(marker,{id});
  try {
    for (const {name,before,after} of changes) replace(dir,name,safe(stage,name),before,after);
  } catch (error) {
    try { recover(dir); } catch { throw new Error('批次中断，请保留 .changes 并运行 recover 核对 ' + id); }
    throw error;
  }
  fs.unlinkSync(marker);
  return id;
}

function remap(ctx,kind,from,to,title) {
  const oldRef = kind + ':' + encodeURIComponent(from), newRef = kind + ':' + encodeURIComponent(to);
  const book = ctx.toolbox.load(), now = new Date().toISOString();
  let changed = false;
  for (const link of book.links) {
    if (![link.fromRef,link.toRef].includes(oldRef)) continue;
    if ([link.fromRef,link.toRef].includes(newRef)) throw new Error('合并产生自关联，请先处理 ' + link.id);
    const side = link.fromRef === oldRef ? 'from' : 'to';
    link[side + 'Ref'] = newRef;
    link[side + 'Title'] = title;
    if (book.links.some(other => other !== link && [other.fromRef,other.toRef].includes(link.fromRef) &&
      [other.fromRef,other.toRef].includes(link.toRef))) throw new Error('合并产生重复关联，请先处理 ' + link.id);
    link.version++; link.updatedAt = now;
    (link.history ||= []).push({at:now,actor:'agent',status:link.status,oldRef,newRef});
    changed = true;
    ctx.refs++;
  }
  if (changed) ctx.toolbox.save(book);
  for (const s of ctx.store.data.workSubscriptions || []) {
    if (s.kind === 'reference' && s.target === oldRef) s.target = newRef;
    else if (kind === 'note' && s.kind === 'file' && path.resolve(s.target) === path.join(ctx.original,'memory',from))
      s.target = path.join(ctx.original,'memory',to);
    else continue;
    s.version++; ctx.refs++; ctx.dirty = true;
  }
  if (kind === 'note') {
    const file = path.join(ctx.store.dir,'foreground-links.json');
    const rows = fs.existsSync(file) ? read(file) : [];
    let moved = false;
    for (const r of rows) if (r.source === 'note' && r.id === from) { r.id = to; moved = true; ctx.refs++; }
    if (moved) writeJson(file,rows);
    for (const m of ctx.store.data.messages) for (const image of m.images || []) {
      if (image.noteName === from) { image.noteName = to; ctx.dirty = true; ctx.refs++; }
    }
  } else {
    const data = ctx.resources.load();
    let moved = false;
    for (const item of data.items) if (item.toolIds.includes(from)) {
      item.toolIds = [...new Set(item.toolIds.map(id => id === from ? to : id))];
      item.version++; item.updatedAt = now; ctx.refs++; moved = true;
    }
    if (moved) ctx.resources.persist(data);
  }
}
async function mergeTools(ctx,op) {
  const {tools} = ctx.toolbox.load();
  const old = tools.find(t => t.id === op.from), keep = tools.find(t => t.id === op.to);
  if (!old || !keep || old === keep || old.archived || keep.archived ||
      old.version !== op.fromVersion || keep.version !== op.toVersion) throw new Error('请核对两个未归档工具及其版本');
  const union = key => [...new Set([...(keep[key] || []),...(old[key] || [])])];
  const aliases = [...new Set([...union('aliases'),old.title])].filter(a => a !== keep.title);
  if (aliases.length > 30 || union('tags').length > 30) throw new Error('合并后标签或别名过多');
  await ctx.toolbox.invoke({action:'save',tool:{id:keep.id,version:keep.version,aliases,
    tags:union('tags'),quotaIds:union('quotaIds')}});
  await ctx.toolbox.invoke({action:'save',tool:{id:old.id,version:old.version,archived:true}});
  remap(ctx,'tool',old.id,keep.id,keep.title);
}
function editNote(ctx,op) {
  const {store} = ctx;
  const readText = name => store.memory({action:'read',name}).text;
  const write = (name,text,expectedText) => {
    if (typeof text !== 'string') throw new Error('缺少笔记正文');
    store.memory({action:'write',name,text,expectedText});
    require('./image-materials').pinNoteImages(store,name,text);
  };
  if (op.op === 'note.write') {
    write(op.name,op.text,op.expectedText);
    return;
  }
  if (op.from.toLowerCase() === op.to.toLowerCase()) throw new Error('请指定不同的笔记');
  const text = readText(op.from);
  if (op.op === 'note.rename') store.memory({action:'rename',name:op.from,newName:op.to,expectedText:text});
  else {
    const target = readText(op.to);
    if (text !== target) {
      if (op.op === 'note.dedupe') throw new Error('两份笔记正文不同');
      write(op.to,target + '\n\n' + text,target);
    }
    fs.unlinkSync(safe(store.dir,note(op.from)));
  }
  remap(ctx,'note',op.from,op.to,op.to);
}
async function execute(ctx,op) {
  const args = op.input || {};
  switch (op.op) {
    case 'note.write': case 'note.rename': case 'note.merge': case 'note.dedupe': return editNote(ctx,op);
    case 'tool.merge': return mergeTools(ctx,op);
    case 'tool.save': return ctx.toolbox.invoke({action:'save',tool:args});
    case 'resource.save': return ctx.resources.save(args,'agent');
    case 'resource.observe': return ctx.resources.observe(args,'agent');
    case 'habit.save': return ctx.habits.save(args);
    case 'habit.checkin': return ctx.habits.checkin(args);
    case 'habit.range': return ctx.habits.range(args);
    case 'goal.save': return ctx.goals.save(args,'agent',new Map());
    case 'checklist.save': return ctx.checklists.save(args);
    case 'music.save':
      if (/b23\.tv/i.test(args.link || '')) throw new Error('离线整理请使用 BV 号或完整链接');
      return require('./music').musicTool(ctx,{...args,action:'save'},'offline');
    case 'answer.import': return ctx.answers.importRows(args.rows,args.pool);
    case 'scenario.save': return ctx.guide.save(args);
    case 'matrix.save': return ctx.matrices.save(args);
    default: throw new Error('不支持的操作 ' + op.op);
  }
}

async function batch(dir,plan,approval) {
  if (plan?.version !== 1 || !Array.isArray(plan.operations) || !plan.operations.length) throw new Error('请提供 version=1 和 operations 数组');
  // Only stage the domains this plan can read or change. An unrelated chat
  // message must not invalidate a habit import or require copying credentials.
  const domains = {
    tool:['toolbox.json'], resource:['resources.json','toolbox.json'], habit:['habits.json'],
    goal:['goals.json'], checklist:['checklists.json'], music:['music.json'],
    answer:['answer-book/library.json'], scenario:['decision-guide/guide.json'], matrix:['decision-guide/matrices.json'],
  };
  const names = new Set();
  const actions = require('./data-catalog').catalog(dir).actions;
  for (const op of plan.operations) {
    if (!Object.hasOwn(actions,op?.op)) throw new Error('不支持的批处理操作');
    for (const name of domains[op.op.split('.')[0]] || []) names.add(name);
    if (op.op.startsWith('note.')) {
      names.add('desktop.json');
      if (op.op === 'note.write') names.add(note(op.name));
      else {
        names.add('toolbox.json'); names.add('foreground-links.json');
        names.add(note(op.from)); names.add(note(op.to));
      }
    }
    if (op.op === 'tool.merge') { names.add('desktop.json'); names.add('resources.json'); }
  }
  if (new Set([...names].map(n => n.toLowerCase())).size !== names.size) throw new Error('同名笔记大小写冲突');
  const baseline = [...names].map(name => ({name,before:hash(safe(dir,name))}));
  const quotas = new (require('./quotas').Quotas)(dir,{},()=>{});
  const quotaHash = () => names.has('toolbox.json') ? hash(quotas.file) : null;
  const quotaVersion = quotaHash();
  const fingerprint = createHash('sha256').update(JSON.stringify([dir,plan,baseline,quotaVersion])).digest('hex');
  if (approval !== undefined && approval !== fingerprint) throw new Error('预览编号不符或数据已变动，请重新预览');
  const stage = fs.mkdtempSync(path.join(dir,'.batch-stage-'));
  try {
    for (const {name,before} of baseline) if (before !== null) {
      const dest = safe(stage,name);
      copy(safe(dir,name),dest);
      if (hash(dest) !== before) throw new Error('文件正在变化 ' + name);
      if (name.endsWith('.json')) validate(name,read(dest));
    }
    fs.mkdirSync(path.join(stage,'memory'),{recursive:true});
    // Use the normal note API without DesktopStore's startup/recovery side effects.
    const store = {dir:stage,data:names.has('desktop.json') ? read(path.join(stage,'desktop.json')) : {},noteRevision:0,
      memory:DesktopStore.prototype.memory,save(){ctx.dirty = true;}};
    const toolbox = new (require('./toolbox').Toolbox)(store,quotas);
    const ctx = {store,toolbox,original:dir,refs:0,dirty:false,pageRevisions:{},
      resources:new (require('./resources').Resources)(stage,quotas,toolbox,()=>{}),
      goals:new (require('./goals').Goals)(stage), habits:new (require('./habits').Habits)(stage),
      checklists:new (require('./checklists').Checklists)(stage), answers:new (require('./answer-book').AnswerBook)(stage),
      guide:new (require('./decision-guide').DecisionGuide)(stage), matrices:new (require('./decision-matrices').DecisionMatrices)(stage)};
    const receipts = [];
    for (const [i,op] of plan.operations.entries()) {
      try {
        const result = await execute(ctx,op);
        receipts.push({op:op.op,id:result?.id,version:result?.version,added:result?.added,skipped:result?.skipped});
      } catch (error) { throw new Error('第 ' + (i+1) + ' 项未执行完成，' + error.message); }
    }
    if (ctx.dirty) writeJson(path.join(stage,'desktop.json'),store.data);
    const changes = baseline.map(row => ({...row,after:hash(safe(stage,row.name))})).filter(r => r.before !== r.after);
    const summary = {files:changes.map(r => r.name),references:ctx.refs,operations:plan.operations.length};
    if (baseline.some(r => hash(safe(dir,r.name)) !== r.before) || quotaVersion !== quotaHash())
      throw new Error('源数据发生变化，请重新预览');
    if (approval === undefined) return {...summary,preview:fingerprint};
    return {...summary,receipts,batch:changes.length ? commit(dir,stage,changes) : null};
  } finally {
    if (path.dirname(stage) === dir && path.basename(stage).startsWith('.batch-stage-'))
      fs.rmSync(stage,{recursive:true,force:true});
  }
}
module.exports = {batch,recover,rollback};
