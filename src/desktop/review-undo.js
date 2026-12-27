const { isDeepStrictEqual: same } = require('node:util');
const { writeJson } = require('./store');
const { updatePanel } = require('./panel');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { currentRun } = require('./run-context');

function captureRange(app, args) {
  const life = app.lifeLog, capture = app.activityCapture;
  const from = Date.parse(args.start), until = Date.parse(args.end);
  const removed = structuredClone(life.readObservations().filter(o => Date.parse(o.at) >= from && Date.parse(o.at) <= until));
  const frames = new Map();
  let size = 0, missing = false;
  for (const { frameFile } of removed) {
    if (!frameFile || !capture || frames.has(frameFile)) continue;
    const file = path.join(capture.framesDir, path.basename(frameFile));
    try {
      size += fs.statSync(file).size;
      if (size > 32 * 1024 * 1024) { missing = true; continue; }
      frames.set(frameFile, { file, bytes: fs.readFileSync(file) });
    } catch { missing = true; }
  }
  return () => {
    if (!removed.length) return;
    const live = life.readObservations(), ids = new Set(removed.map(o => o.id));
    unchanged(!live.some(o => ids.has(o.id)));
    for (const { file, bytes } of frames.values()) {
      if (!fs.existsSync(file)) fs.writeFileSync(file, bytes, { flag: 'wx', mode: 0o600 });
      unchanged(fs.readFileSync(file).equals(bytes));
    }
    life.rewriteObservations([...live, ...removed].sort((a,b) => Date.parse(a.at) - Date.parse(b.at)));
    if (missing) return '已恢复时段与观测，部分原始采集帧缺失或超出本轮快照容量。';
  };
}

// A reminder ID alone is not enough to reconstruct its task or schedule.
async function reminderUndo(app, args, taskByReminder) {
  if (!Array.isArray(args.ids) || !args.ids.length || args.ids.length > 50) return;
  const taskIds = [...new Set(args.ids.map(id => taskByReminder.get(id)))];
  if (taskIds.includes(undefined)) return;
  async function read() {
    const rows = [];
    for (const id of taskIds) {
      const { task } = await app.tools.invokeTool('opentodo_get_task', { id, timezone: 'Asia/Shanghai' }, 'agent');
      unchanged(task?.id === id && Array.isArray(task.reminders));
      for (const row of task.reminders) rows.push({ ...row, task_id:id });
    }
    return rows;
  }
  const original = await read();
  const removed = original.filter(r => args.ids.includes(r.id));
  if (removed.length !== args.ids.length) return;
  function item(r) {
    const { kind, task_id, at, offset_minutes } = r;
    if (kind === 'absolute' && at?.date && at?.time) return { task_id, kind, at };
    if (['relative','deadline'].includes(kind) && Number.isInteger(offset_minutes)) return { task_id, kind, offset_minutes };
  }
  const items = removed.map(item);
  if (items.includes(undefined)) return;
  const remaining = original.filter(r => !args.ids.includes(r.id));
  return result => {
    if (!result || result.isError || result.ok === false || result.success === false) return;
    return async guard => {
      unchanged(same(await read(), remaining));
      guard();
      await app.tools.invokeTool('opentodo_add_reminders', { client_request_id: randomUUID(), items }, 'agent');
      app.taskRevision++;
      app.retrieval.sources.invalidateTasks();
      const restored = (await read()).filter(r => !remaining.some(k => k.id === r.id)).map(item);
      for (const expected of items) {
        const i = restored.findIndex(row => same(row, expected));
        unchanged(i >= 0);
        restored.splice(i, 1);
      }
      return '已按原任务与时间重建并回读提醒，提醒编号可能变化。';
    };
  };
}

// A receipt belongs to one successful invocation in the current worker. Keep
// private snapshots in memory only. The model receives a handle, never a file.
function unchanged(ok) {
  if (!ok) throw new Error('记录已变化或回执不完整，无法确认撤销');
}

function prepareUndo(app, tool, args) {
  if (tool === 'cb_wishes' && args.action !== 'list') {
    const before = app.wishes.read();
    return result => {
      const after = app.wishes.read();
      if (result.revision !== before.revision + 1 || result.revision !== after.revision) return;
      return () => {
        unchanged(same(app.wishes.read(), after));
        const restored = { ...before, revision: after.revision + 1 };
        writeJson(app.wishes.file, restored);
        app.pageRevisions.wish = (app.pageRevisions.wish || 0) + 1;
        unchanged(same(app.wishes.read(), restored));
      };
    };
  }
  if (tool === 'cb_foreground' && ['remove','set'].includes(args.action)) {
    const { foreground } = app;
    const matches = x => x.id === args.id && x.source === args.source;
    const before = foreground.links.filter(matches);
    return () => {
      const after = foreground.links.filter(matches);
      if (same(before, after)) return;
      return () => {
        unchanged(same(foreground.links.filter(matches), after));
        foreground.save([...foreground.links.filter(x => !matches(x)), ...before]);
        unchanged(same(foreground.links.filter(matches), before));
      };
    };
  }
  if (tool === 'cb_panel' && !['list','move'].includes(args.action)) {
    const { store } = app;
    const find = id => store.data.panelItems?.find(x => x.id === id);
    const before = structuredClone(find(args.id));
    return result => {
      if (!result.saved) return;
      const id = result.current.id, after = structuredClone(find(id));
      if (!after || after.revision !== (before?.revision || 0) + 1) return;
      return () => {
        unchanged(same(find(id), after));
        updatePanel(store, { action: before ? 'save' : 'remove', item: before || { id }, revision: after.revision }, 'agent');
        unchanged(before ? find(id)?.revision === after.revision + 1 : !find(id));
        const run = currentRun(store);
        if (run?.panelChanges) run.panelChanges = run.panelChanges.filter(c => c.id !== id);
      };
    };
  }
  if (tool === 'cb_checklists' && ['mark','restart','start','finish'].includes(args.action)) {
    const { checklists } = app, { id } = args;
    const before = structuredClone(checklists.runs.get(id));
    return () => {
      const after = structuredClone(checklists.runs.get(id)), revision = checklists.revision;
      if (same(before, after)) return;
      return () => {
        unchanged(checklists.revision === revision && same(checklists.runs.get(id), after));
        if (before) checklists.runs.set(id, before); else checklists.runs.delete(id);
        checklists.revision++;
        unchanged(same(checklists.runs.get(id), before));
      };
    };
  }
  if (tool === 'cb_life' && ['record','edit'].includes(args.action)) {
    const life = app.lifeLog;
    const restoreRange = args.op === 'deleteRange' && captureRange(app, args);
    const examples = structuredClone(life.examples), tombstones = structuredClone(life.tombstones);
    return result => {
      const revision = app.pageRevisions.life, after = life.snapshotState();
      const currentExamples = structuredClone(life.examples), currentTombs = structuredClone(life.tombstones);
      if (!result.receiptId && !result.removed) return;
      return () => {
        unchanged(app.pageRevisions.life === revision && same(life.snapshotState(), after)
          && same(life.examples, currentExamples) && same(life.tombstones, currentTombs));
        if (result.receiptId) {
          const receipt = life.undoEntries.at(-1);
          unchanged(receipt?.id === result.receiptId);
          life.undo(result.receiptId);
          unchanged(same(life.snapshotState(), receipt.snapshot));
        }
        if (!same(examples, currentExamples)) { life.examples = examples; life.saveExamples(); }
        if (!same(tombstones, currentTombs)) { life.tombstones = tombstones; life.saveTombstones(); }
        if (restoreRange) return restoreRange();
      };
    };
  }
}

const undoTool = { name: 'review_undo', description: '撤销本轮中一个已确认的错误操作，按提供的回执编号执行，先撤销较晚的操作。不会重做原动作。',
  inputSchema: { type: 'object', required: ['receipt'], properties: { receipt: { type: 'string' } }, additionalProperties: false } };

module.exports = { prepareUndo, reminderUndo, undoTool };
