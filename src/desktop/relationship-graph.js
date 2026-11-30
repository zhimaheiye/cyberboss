const fs = require('fs');
const path = require('path');
const { workbenchTaskFilter } = require('../shared/task-visibility');
const { listTaskPages } = require('./opentodo');
const { sourceRef } = require('./search-sources');

async function readRelationshipGraph(app) {
  const nodes = new Map();
  const edges = [];
  const warnings = [];
  const hiddenRefs = new Set();
  const unavailable = new Set();

  function addNode(source, id, title, flags) {
    const ref = sourceRef(source, id);
    nodes.set(ref, { ref, source, id: String(id), title: title || '未命名记录', ...flags });
  }

  let links = [];
  try {
    const toolbox = app.toolbox.load();
    for (const tool of toolbox.tools) {
      addNode('tool', tool.id, tool.title, { archived: !!tool.archived });
    }
    links = toolbox.links;
  } catch (error) {
    warnings.push('工具和关联暂时无法读取。' + error.message);
    unavailable.add('tool');
  }

  try {
    const entries = await fs.promises.readdir(path.join(app.store.dir, 'memory'), { withFileTypes: true });
    for (const entry of entries) {
      if (entry.isFile() && entry.name.endsWith('.md')) addNode('note', entry.name, entry.name);
    }
  } catch (error) {
    warnings.push('笔记目录暂时无法读取。' + error.message);
    unavailable.add('note');
  }

  const visible = workbenchTaskFilter(app.store.data.jobs);
  try {
    for await (const page of listTaskPages(app.todo)) {
      for (const task of page) {
        if (visible(task.completed ? app.taskHistory.decorate(task) : task)) {
          addNode('task', task.id, task.untrusted_text?.title || task.title, { completed: !!task.completed });
        } else {
          hiddenRefs.add(sourceRef('task', task.id));
        }
      }
    }
  } catch (error) {
    warnings.push('待办列表未能完整加载。' + error.message);
    unavailable.add('task');
  }

  let missingLinks = 0;
  for (const { id, fromRef, toRef, status, reason } of links) {
    if (status !== 'confirmed' && status !== 'suggested') continue;
    const refs = [fromRef, toRef];
    if (!refs.every(ref => /^(task|tool|note):/.test(ref)) || refs.some(ref => hiddenRefs.has(ref))) continue;
    if (nodes.has(fromRef) && nodes.has(toRef)) {
      edges.push({ id, fromRef, toRef, status, reason });
    } else if (refs.some(ref => !nodes.has(ref) && !unavailable.has(ref.split(':', 1)[0]))) {
      missingLinks++;
    }
  }
  if (missingLinks) warnings.push(`${missingLinks} 条关联的原记录已不在当前列表中，暂未显示。`);
  return { nodes: [...nodes.values()], edges, warnings };
}

module.exports = { readRelationshipGraph };
