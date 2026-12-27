const fs = require('node:fs');
const path = require('node:path');
const { isDeepStrictEqual: equal } = require('node:util');

// A writer may have read an earlier generation before awaiting an external service.
// Check the baseline again immediately before replacing the destination.
const guards = new Map();
function stamp(file) {
  const s = fs.statSync(file, { bigint:true, throwIfNoEntry:false });
  return s ? [s.ino,s.size,s.mtimeNs,s.ctimeNs].join('/') : '';
}
function assertCurrent(file) {
  const entry = guards.get(file);
  if (entry && (entry.error || stamp(file) !== entry.stamp))
    throw new Error(entry.name + ' 已被外部修改，本次保存已拦截。请重新读取后再操作。');
}
function written(file, text) {
  const entry = guards.get(file);
  if (entry) {
    entry.stamp = stamp(file);
    entry.text = text;
  }
}

const collections = {
  'goals.json':['items'], 'checklists.json':['items'], 'habits.json':['habits'],
  'toolbox.json':['tools','links'], 'music.json':['items'],
  'resources.json':['items','templates','views'], 'decision-guide/matrices.json':['items'],
};
const pages = {
  'music.json':'music', 'wishes.json':'wish', 'answer-book/library.json':'sentence',
  'decision-guide/guide.json':'scenario', 'decision-guide/matrices.json':'matrix',
  'procrastination/playbook.json':'reason',
};
const life = { segments:'segments', plans:'plans', sleep:'sleepRecords', examples:'examples',
  tombstones:'tombstones', undo:'undoEntries', sources:'sourcesConfig' };
function requireShape(ok) {
  if (!ok) throw new Error('文件结构或记录 ID 无效');
}
function validate(name, data) {
  requireShape(data && typeof data === 'object');
  const keys = collections[name] || [];
  if (keys.length && name !== 'habits.json') requireShape(data.version === 1);
  for (const key of keys) {
    const rows = data[key], ids = new Set();
    requireShape(Array.isArray(rows));
    for (const r of rows) {
      requireShape(typeof r?.id === 'string' && r.id && !ids.has(r.id));
      ids.add(r.id);
      requireShape(Number.isSafeInteger(name.endsWith('matrices.json') ? r.revision : r.version));
      if (key !== 'links' && !name.endsWith('matrices.json')) requireShape(typeof r.title === 'string' && r.title.trim());
      if (name === 'goals.json') requireShape(Array.isArray(r.steps) && r.steps.every(s =>
        typeof s.id === 'string' && typeof s.title === 'string' && Array.isArray(s.taskIds)));
      if (name === 'checklists.json') requireShape(Array.isArray(r.steps) && r.steps.length && r.steps.every(s => typeof s === 'string'));
      if (key === 'habits') requireShape(Array.isArray(r.plans) && r.plans.length && r.entries && Array.isArray(r.pauses));
      if (key === 'tools') requireShape(Array.isArray(r.tags) && typeof r.updatedAt === 'string');
      if (key === 'links') requireShape(typeof r.fromRef === 'string' && typeof r.toRef === 'string');
      if (name === 'resources.json' && key === 'items') requireShape([r.toolIds,r.relatedIds,r.pools,r.events].every(Array.isArray));
    }
  }
  if (name === 'habits.json' || name === 'wishes.json') requireShape(Number.isSafeInteger(data.revision));
  if (name === 'foreground-links.json') requireShape(Array.isArray(data) && data.every(l => typeof l?.application === 'string'));
  if (name.startsWith('life/')) {
    if (name === 'life/sources.json') {
      requireShape(!Array.isArray(data) && (!data.excludedApps || Array.isArray(data.excludedApps)));
      requireShape(data.activityInference === undefined || typeof data.activityInference === 'boolean');
      if (data.activityLabels !== undefined) requireShape(data.activityLabels && typeof data.activityLabels === 'object'
        && !Array.isArray(data.activityLabels) && Object.values(data.activityLabels).every(list =>
          Array.isArray(list) && list.every(word => typeof word === 'string' && word.trim())));
    }
    else requireShape(Array.isArray(data) && data.every(r => r && typeof r === 'object'));
    if (['life/segments.json','life/sleep.json','life/plans.json'].includes(name))
      requireShape(data.every(r => r.id && Number.isFinite(Date.parse(r.start))));
  }
}

// Raw edits often leave old versions unchanged. Advance only affected records
// so an editor opened before the import cannot save over the new content.
function advanceVersions(name, before, data) {
  if (!before || equal(before,data)) return false;
  let dirty = false;
  function bump(old, row, field) {
    if (old && !equal(old,row) && Number.isSafeInteger(old[field]) && row[field] <= old[field]) {
      row[field] = old[field] + 1;
      dirty = true;
    }
  }
  for (const key of collections[name] || []) {
    const old = new Map((Array.isArray(before[key]) ? before[key] : []).filter(Boolean).map(r => [r.id,r]));
    for (const row of data[key]) {
      const previous = old.get(row.id);
      if (key === 'habits' && previous)
        for (const [date,entry] of Object.entries(row.entries)) bump(previous.entries?.[date],entry,'version');
      bump(previous,row,name.endsWith('matrices.json') ? 'revision' : 'version');
    }
  }
  if (['habits.json','wishes.json','decision-guide/guide.json','procrastination/playbook.json'].includes(name))
    bump(before,data,'revision');
  if (name === 'quotas.json') bump(before,data,'version');
  return dirty;
}

function mergeDesktop(app, before, next) {
  const current = app.store.data;
  // Active runs, authentication and scheduling retain object identities and
  // must never be swapped out from under a running worker.
  const updates = [];
  for (const key of new Set([...Object.keys(before), ...Object.keys(next)])) {
    if (equal(before[key],next[key])) continue;
    if (!['observations','panelItems','panelManualOrder'].includes(key) || !equal(current[key],before[key]))
      throw new Error('涉及运行状态或并发修改，请停服合并');
    if (key === 'panelManualOrder') requireShape(typeof next[key] === 'boolean');
    else requireShape(Array.isArray(next[key]) && next[key].every(r => r && typeof r.id === 'string'));
    updates.push(key);
  }
  for (const key of updates) current[key] = next[key];
}

function watchData(app) {
  const dir = app.store.dir, entries = [];
  const names = new Set(['desktop.json','foreground-links.json','quotas.json', ...Object.keys(collections),
    ...Object.keys(pages), ...Object.keys(life).map(key => 'life/' + key + '.json'), 'life/observations.jsonl']);
  for (const name of names) {
    const file = path.join(dir,name);
    const entry = { name, file, stamp:stamp(file) };
    if (entry.stamp && !name.endsWith('.jsonl')) entry.text = fs.readFileSync(file,'utf8');
    entries.push(entry);
    guards.set(file,entry);
  }
  function accept(entry, nextStamp) {
    const { file, name } = entry;
    if (!nextStamp) throw new Error('文件已移走，请恢复或停服迁移');
    if (name.endsWith('.jsonl')) {
      const rows = fs.readFileSync(file,'utf8').split(/\r?\n/).filter(s => s.trim()).map(s => JSON.parse(s));
      requireShape(rows.every(row => row?.id && row.at && (!row.frameFile || /^[\w.-]+\.bin$/.test(row.frameFile))));
      app.lifeLog._obsCache = rows;
      app.pageRevisions.life = (app.pageRevisions.life || 0) + 1;
      entry.stamp = nextStamp;
      return;
    }
    const text = fs.readFileSync(file,'utf8');
    const data = JSON.parse(text);
    validate(name,data);
    let before;
    try { before = entry.text && JSON.parse(entry.text); }
    catch { if (name === 'desktop.json') throw new Error('无法核对主文件旧版本'); }
    if (name === 'goals.json' && app.goals.creating.size) throw new Error('正在关联待办，稍后重读');
    if (name === 'habits.json') {
      const check = new (require('./habits').Habits)(dir);
      check.data = data;
      check.view();
    }
    if (name === 'wishes.json') app.wishes.read();
    if (name === 'quotas.json') app.quotas.load();
    if (name === 'answer-book/library.json') app.answerBook.read();
    if (name === 'decision-guide/guide.json') app.decisionGuide.read();
    if (name === 'procrastination/playbook.json') app.procrastination.book();
    if (stamp(file) !== nextStamp) throw new Error('文件仍在写入');
    if (name === 'desktop.json') mergeDesktop(app,before,data);
    let markManual = false;
    const lifeField = name.startsWith('life/') && life[path.basename(file,'.json')];
    if (['segments','plans','sleepRecords'].includes(lifeField) && !equal(before,data)) {
      const prior = new Map((Array.isArray(before) ? before : []).map(r => [r.id,r]));
      for (const r of data) {
        if (equal(prior.get(r.id),r)) continue;
        const field = lifeField === 'segments' ? 'userEdited' : lifeField === 'sleepRecords' ? 'manual' : null;
        if (field && !r[field]) { r[field] = true; markManual = true; }
      }
      app.lifeLog.externalEditAt = Date.now();
      require('./store').writeJson(path.join(app.lifeLog.dir,'external-edit.json'),{at:app.lifeLog.externalEditAt});
    }
    if (markManual || advanceVersions(name,before,data)) {
      entry.error = '';
      entry.stamp = nextStamp;
      try { require('./store').writeJson(file,data); }
      catch (err) { entry.stamp = null; throw err; }
    } else {
      entry.text = text;
      entry.stamp = nextStamp;
    }
    if (name === 'goals.json') { app.goals.items = data.items; app.goals.revision++; }
    if (name === 'habits.json') app.habits.data = data;
    if (name === 'checklists.json') app.checklists.reload(data.items);
    if (name === 'foreground-links.json') { app.foreground.links = data; app.foreground.sequence++; }
    if (name === 'toolbox.json') app.toolbox.revision++;
    if (name === 'resources.json') app.resources.revision++;
    if (name === 'quotas.json') app.quotas.revision++;
    const page = pages[name] || (name.startsWith('life/') && 'life');
    if (page) app.pageRevisions[page] = (app.pageRevisions[page] || 0) + 1;
    if (lifeField) app.lifeLog[lifeField] = data;
    if (lifeField === 'sources') app.activityInference?.cancel();
  }
  let lastNotes, issues = '';
  function scan(notes = true) {
    let changed = false;
    const errors = [];
    for (const entry of entries) {
      try {
        const current = stamp(entry.file);
        if (current !== entry.stamp || entry.error) {
          accept(entry,current);
          changed = true;
        }
        entry.error = '';
      } catch (error) {
        entry.error = entry.name + ' 外部修改未加载，已保护原文件。' +
          (error instanceof SyntaxError ? 'JSON 格式无效' : error.message);
        errors.push(entry.error);
      }
    }
    if (notes) {
      try {
        const folder = path.join(dir,'memory');
        const current = fs.readdirSync(folder).filter(n => n.endsWith('.md')).sort()
          .map(n => [n,stamp(path.join(folder,n))]);
        if (lastNotes && !equal(current,lastNotes)) { app.store.noteRevision++; changed = true; }
        lastNotes = current;
      } catch { errors.push('无法读取笔记目录'); }
    }
    app.store.fileConflict = !!entries[0].error;
    const message = errors.join(' · ');
    if (changed || message !== issues) {
      issues = app.fileError = message;
      app.changed();
    }
  }
  scan();
  const timer = setInterval(scan,3000);
  timer.unref();
  return { scan, close() {
    clearInterval(timer);
    for (const entry of entries) guards.delete(entry.file);
  } };
}
module.exports = { assertCurrent, written, watchData, validate, advanceVersions };
