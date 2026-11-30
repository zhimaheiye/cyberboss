import React, { useRef, useState } from 'react';
import { Plus, Search, Check, RotateCcw, ExternalLink, MessageSquare, CalendarDays, RefreshCw, History, Compass, Network, Columns3, List } from 'lucide-react';
import { useWorkbench, api, tool, titleOf, descriptionOf, localDate, Button, Badge, Dialog, Form, Field, openTaskBoard, fmt } from './shared';
import TaskHistory, { completionAuthor } from './TaskHistory';
import { Connections } from './Search';
import { LinkText } from './LocalLinks';
import TaskDateFields from './TaskDateFields';
import AppReminder from './AppReminder';

export function TaskEditor({ task, close }) {
  const { refreshTasks, toast, openGuide, openGraph } = useWorkbench();
  const [removing, setRemoving] = useState(false);
  function showGraph(event) {
    const fields = new FormData(event.currentTarget.form);
    const original = { title:titleOf(task), description:descriptionOf(task), date:task.due?.date || '', time:task.due?.time || '' };
    const changed = Object.entries(original).some(([key, value]) => (fields.get(key) || '') !== value);
    if (changed && !window.confirm('待办有未保存的修改。放弃这些修改并打开关系图谱？')) return;
    close();
    openGraph(`task:${encodeURIComponent(task.id)}`);
  }
  return <Dialog title="编辑待办" onClose={close}><Form footer={<Button onClick={showGraph}><Network size={15}/>在图谱中查看</Button>} onSave={async data => {
    const date = data.get('date'), time = data.get('time');
    await api('tasks/edit', { id:task.id, expected:task, patch:{ title:data.get('title'), description:data.get('description'),
      due:date ? { date, ...(time ? { time, tz:'Asia/Shanghai' } : {}) } : null } });
    await refreshTasks(); toast('待办已保存'); close();
  }}><Field label="标题" name="title" defaultValue={titleOf(task)} required maxLength={300}/><Field label="任务说明 · 背景、目标与完成条件"><textarea name="description" rows={7} placeholder="想解决什么、已有资料、限制，以及做到什么程度算完成…" defaultValue={descriptionOf(task)}/></Field>
    <TaskDateFields initialDate={task.due?.date} initialTime={task.due?.time}/>
    {task.recurrence && <p className="muted">周期：{task.recurrence}</p>}</Form>
    <div className="actions">
      {!task.completed && <Button onClick={() => { close(); openGuide(task); }}><Compass size={16}/>卡住了，看看怎么办</Button>}
      <Button onClick={()=>setRemoving(true)}>移到回收站</Button>
    </div>
    {removing&&<Dialog title="移到回收站" onClose={()=>setRemoving(false)}><p>将「{titleOf(task)}」移到 OpenTodo 回收站，可在完整看板恢复。</p><Button onClick={async()=>{
      await api('tasks/trash',{id:task.id,expected:task});close();await refreshTasks();toast('已移到回收站');
    }}>确认移入</Button></Dialog>}
    <AppReminder source="task" id={task.id}/>
    <Connections sourceRef={`task:${encodeURIComponent(task.id)}`} title={titleOf(task)} onChat={close}/><h3>完成与更正记录</h3><TaskHistory taskId={task.id}/></Dialog>;
}
export default function Tasks() {
  const { tasks, hiddenTaskCount, taskError, taskLoading, includeCompleted, setIncludeCompleted, refreshTasks, go } = useWorkbench();
  const [query, setQuery] = useState(''), [editing,setEditing] = useState(null), [view,setView] = useState('board'), [createKey,setCreateKey]=useState(0);
  const [reviewAI, setReviewAI] = useState(false), [historyTask, setHistoryTask] = useState(null);
  const creation = useRef(null);
  const today = localDate();
  const filtered = tasks.filter(t => `${titleOf(t)} ${descriptionOf(t)}`.toLowerCase().includes(query.trim().toLowerCase())
    && (!reviewAI || t.completed && t.completionRecord?.actor === 'agent'));
  const groups = [
    ['today', '今天', filtered.filter(t => !t.completed && t.due?.date === today)],
    ['overdue', '已逾期', filtered.filter(t => !t.completed && t.due?.date && t.due.date < today)],
    ['upcoming', '之后与待安排', filtered.filter(t => !t.completed && (!t.due?.date || t.due.date > today))],
    ...(includeCompleted ? [['done', '已经完成', filtered.filter(t => t.completed)]] : []),
  ].filter(([id]) => !reviewAI || id === 'done');
  return <div className="collection-view tasks-view">
    <Form key={createKey} className="quick-create task-composer" submit={<><Plus size={16}/>添加待办</>} onSave={async data => {
      const item = { title:data.get('title'), description:data.get('description')||'', ...(data.get('date') ? { due:{ date:data.get('date'),...(data.get('time')?{time:data.get('time'),tz:'Asia/Shanghai'}:{}) } } : {}) };
      const signature=JSON.stringify(item); if (creation.current?.signature !== signature) creation.current={ signature,id:crypto.randomUUID() };
      await tool('opentodo_create_tasks',{ items:[item],client_request_id:creation.current.id }); creation.current=null; setCreateKey(k=>k+1); await refreshTasks();
    }}><input name="title" aria-label="新待办标题" placeholder="添加一件想做的事…" required maxLength={300}/><details><summary>日期与说明</summary><TaskDateFields initialDate={localDate()}/><Field label="说明"><textarea name="description" rows={3} maxLength={20000}/></Field></details></Form>
    <div className="collection-bar">
      <div className="search-input"><Search size={16}/><input type="search" aria-label="搜索待办" placeholder="搜索标题或说明" value={query} onChange={e => setQuery(e.target.value)}/></div>
      <label className="check"><input type="checkbox" checked={includeCompleted} onChange={e => {setIncludeCompleted(e.target.checked);if(!e.target.checked)setReviewAI(false);}}/>包含已完成</label>
      <label className="check"><input type="checkbox" checked={reviewAI} onChange={e=>{setReviewAI(e.target.checked);if(e.target.checked)setIncludeCompleted(true);}}/>核查 AI 完成</label>
      <div className="collection-bar-end"><div className="segmented" role="group" aria-label="待办视图">{[['board','看板',Columns3],['list','列表',List]].map(([id,label,Icon])=><button key={id} type="button" aria-pressed={view===id} className={view===id?'selected':''} onClick={()=>setView(id)}><Icon size={14}/>{label}</button>)}</div>
      <Button className="icon-button" onClick={refreshTasks} disabled={taskLoading} title="刷新待办" aria-label="刷新待办"><RefreshCw size={16}/></Button></div>
    </div>
    <div className="task-collection-links">
      <span role="status">{taskLoading?'正在读取待办…':taskError?'':`${filtered.length} 项待办`}</span>
      <Button className="text-button" onClick={openTaskBoard}><ExternalLink size={14}/>完整看板与日历</Button>
      <Button className="text-button" onClick={()=>go('jobs')}>查看托管事项{hiddenTaskCount > 0 ? `（${hiddenTaskCount} 条关联待办已隐藏）` : ''}</Button>
    </div>
    {taskError && <div className="alert error" role="alert">{taskError}</div>}
    {(!taskLoading || tasks.length>0) && <div className={view==='board'?'task-board':'task-list'}>{groups.map(([id,label,items])=>
      <TaskGroup key={id} id={id} label={label} items={items} edit={setEditing} history={setHistoryTask}/>
    )}</div>}
    {editing&&<TaskEditor task={editing} close={()=>setEditing(null)}/>}{historyTask&&<Dialog title={`完成与更正 · ${titleOf(historyTask)}`} onClose={()=>setHistoryTask(null)} wide><TaskHistory taskId={historyTask.id}/></Dialog>}</div>;
}

function TaskGroup({id,label,items,edit,history}) {
  const [limit,setLimit] = useState(20);
  return <section className="task-column" data-group={id}>
    <h2>{label}<span>{items.length}</span></h2>
    {items.slice(0,limit).map(task=><TaskCard key={task.id} task={task} edit={edit} history={history}/>)}
    {!items.length && <div className="column-empty">暂无事项</div>}
    {items.length > limit && <button type="button" className="collection-more secondary" onClick={()=>setLimit(limit+20)}>展开更多 · 剩余 {items.length-limit} 项</button>}
  </section>;
}

function TaskCard({task,edit,history}) {
  const {refreshTasks, refresh, ask, toast} = useWorkbench();
  const title = titleOf(task), description = descriptionOf(task);
  const actionLabel = task.completed ? '重新打开' : '完成本次';
  async function changeCompletion() {
    const action = task.completed ? 'opentodo_reopen_tasks' : 'opentodo_complete_tasks';
    await tool(action,{
      ids:[task.id],
      completion_evidence:task.completed?'用户在待办页重新打开':'用户在待办页确认本次完成',
      ...(task.completed?{}:{timezone:'Asia/Shanghai'}),
    });
    await refreshTasks();
    toast(task.recurrence&&!task.completed?'本期已完成，周期继续保留':'待办状态已更新');
  }
  async function confirm() {
    await api('tasks/confirm',{taskId:task.id,eventId:task.completionRecord?.id||null,completedAt:task.completed_at});
    await refresh();await refreshTasks();toast('已记录你的确认');
  }
  async function open() {
    const {task:detail} = await tool('opentodo_get_task',{id:task.id,timezone:'Asia/Shanghai'});
    edit(detail);
  }
  return <article className={`task-card ${task.completed?'completed':''}`}>
    <div className="task-card-heading">
      <Button className="task-check" title={actionLabel} aria-label={`${actionLabel} · ${title}`} onClick={changeCompletion}>
        {task.completed?<RotateCcw size={16}/>:<Check size={16}/>}
      </Button>
      <Button className="task-title" onClick={open}>{title}</Button>
    </div>
    {description && <p className="line-clamp"><LinkText text={description}/></p>}
    {task.completed && <div className="task-completion"><Badge>{completionAuthor(task.completionRecord)}</Badge>
      <small title={task.completed_at}>{fmt(task.completed_at)}</small>
      {task.completionRecord?.actor!=='user' && <Button onClick={confirm}>我确认已完成</Button>}
    </div>}
    <div className="task-card-footer">
      <small><CalendarDays size={13}/>{task.due?.date||'未安排日期'} {task.due?.time||''}{task.recurrence?' · 循环':''}</small>
      <Button className="icon-button" title="完成与更正记录" aria-label={`完成与更正记录 · ${title}`} onClick={()=>history(task)}><History size={15}/></Button>
      <Button className="icon-button" title="聊聊这件事" aria-label={`聊聊这件事 · ${title}`} onClick={()=>ask(`关于待办「${title}」（任务 ID：${task.id}）：`)}><MessageSquare size={15}/></Button>
    </div>
  </article>;
}
