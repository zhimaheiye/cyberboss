const fs = require('fs');
const path = require('path');
const { workbenchTaskFilter } = require('../shared/task-visibility');
const { listTaskPages } = require('./opentodo');
const { sourceRef } = require('./search-sources');

async function readRelationshipGraph(app) {
  const nodes = new Map();
  const edges = [];
  const issues = [];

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
    issues.push({ source: 'tool', message: '工具和关联暂时无法读取。' + error.message });
  }

  try {
    const entries = await fs.promises.readdir(path.join(app.store.dir, 'memory'), { withFileTypes: true });
    for (const entry of entries) {
      if (entry.isFile() && entry.name.endsWith('.md')) addNode('note', entry.name, entry.name);
    }
  } catch (error) {
    issues.push({ source: 'note', message: '笔记目录暂时无法读取。' + error.message });
  }

  const visible = workbenchTaskFilter(app.store.data.jobs);
  try {
    for await (const page of listTaskPages(app.todo)) {
      for (const task of page) {
        if (visible(task.completed ? app.taskHistory.decorate(task) : task)) {
          addNode('task', task.id, task.untrusted_text?.title || task.title, { completed: !!task.completed });
        }
      }
    }
  } catch (error) {
    issues.push({ source: 'task', message: '待办列表未能完整加载。' + error.message });
  }

  try {
    const resources=app.resources.load().items;
    for(const resource of resources) addNode('resource',resource.id,resource.title,{archived:!!resource.archived});
    const added=new Set();
    for(const item of resources) for(const target of [
      ...item.toolIds.map(id=>sourceRef('tool',id)),...item.relatedIds.map(id=>sourceRef('resource',id))]){
      const fromRef=sourceRef('resource',item.id), key=[fromRef,target].sort().join('|');
      if(added.has(key)||!nodes.has(target))continue;
      added.add(key);edges.push({id:'resource:'+key,fromRef,toRef:target,status:'confirmed',reason:'资源记录中的关联'});
    }
  } catch(error){issues.push({source:'resource',message:'资源暂时无法读取。'+error.message});}
  for (const { id, fromRef, toRef, status, reason } of links) {
    if (status !== 'confirmed' && status !== 'suggested') continue;
    if (nodes.has(fromRef) && nodes.has(toRef)) {
      edges.push({ id, fromRef, toRef, status, reason });
    }
  }
  return { nodes: [...nodes.values()], edges, issues, warnings: issues.map(issue => issue.message) };
}

module.exports = { readRelationshipGraph };
