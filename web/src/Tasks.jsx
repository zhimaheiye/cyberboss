import React, { useRef, useState } from 'react';
import { Plus, Search, Check, RotateCcw, ExternalLink, CalendarDays, RefreshCw, History, Compass, Network, Columns3, List, ArrowLeft, Pencil, Bell, Target } from 'lucide-react';
import { GoalBoard, GoalLinks, GoalAI } from './Goals';
import { addToGoal, useGoalWrite } from './GoalDialogs';
import { AskAbout } from './PageAssistant';
import { useWorkbench, api, tool, titleOf, descriptionOf, localDate, Button, Badge, Dialog, Form, Field, openTaskBoard, fmt, labels } from './shared';
import TaskHistory, { completionAuthor } from './TaskHistory';
import { Connections } from './Search';
import { LinkText } from './LocalLinks';
import TaskDateFields from './TaskDateFields';
import AppReminder from './AppReminder';
import { completionLabel, useTaskCompletion } from './taskCompletion';

function TaskEditDialog({ task, close, saved, trashed }) {
  const { refreshTasks, toast } = useWorkbench();
  const [removing, setRemoving] = useState(false);
  const initialDate = task.due?.local_date || task.due?.date || '';
  const initialTime = task.due?.local_time || task.due?.time || '';
  return <Dialog title="编辑待办" onClose={close}><Form footer={<Button onClick={close}>取消</Button>} onSave={async data => {
    const date = data.get('date') || '', time = data.get('time') || '';
    const patch = { title:data.get('title'), description:data.get('description') };
    if (date !== initialDate || time !== initialTime) patch.due = date ? { date, ...(time ? { time, tz:'Asia/Shanghai' } : {}) } : null;
    const event = await api('tasks/edit', { id:task.id, expected:task, patch });
    saved({ ...task, ...event.after, untrusted_text: { ...task.untrusted_text, title: event.after.title, description: event.after.description } });
    await refreshTasks(); toast('待办已保存');
  }}><Field label="标题" name="title" defaultValue={titleOf(task)} required maxLength={300}/><Field label="任务说明 · 背景、目标与完成条件"><textarea name="description" rows={7} placeholder="想解决什么、已有资料、限制，以及做到什么程度算完成…" defaultValue={descriptionOf(task)}/></Field>
    <TaskDateFields initialDate={initialDate} initialTime={initialTime}/>
    {task.recurrence && <p className="muted">周期：{task.recurrence}</p>}</Form>
    <div className="actions"><Button className="text-button" onClick={()=>setRemoving(true)}>移到回收站</Button></div>
    {removing&&<Dialog title="移到回收站" onClose={()=>setRemoving(false)}><p>将「{titleOf(task)}」移到 OpenTodo 回收站，可在完整看板恢复。</p><Button onClick={async()=>{
      await api('tasks/trash',{id:task.id,expected:task});trashed();await refreshTasks();toast('已移到回收站');
    }}>确认移入</Button></Dialog>}
  </Dialog>;
}

function reminderTiming(job) {
  if (job.status !== 'active') return labels[job.status] || job.status;
  const now = Date.now(), next = Date.parse(job.nextRunAt);
  const until = Date.parse(job.activeUntil), start = Date.parse(job.activeFrom), quiet = Date.parse(job.suppressUntil);
  if (until <= now) return '有效期已结束';
  if (quiet > now) return '静默至 ' + fmt(job.suppressUntil);
  if (start > now && !(next >= start)) return fmt(job.activeFrom) + ' 开始生效';
  if (job.schedule?.type === 'manual') return '手动或事件触发';
  if (job.schedule?.type === 'once' && !job.nextRunAt) return '本次定时已结束';
  if (!Number.isFinite(next) || next > until) return '暂无下次排期';
  return (next < now ? '已到点 · ' : '下次 ') + fmt(job.nextRunAt);
}

function TaskReminders({ task }) {
  const { state, editJob } = useWorkbench();
  const jobs = state.jobs.filter(job => job.kind === 'reminder' && job.taskId === task.id);
  const current = [], past = [];
  for (const job of jobs) {
    const ended = job.status === 'done' || Date.parse(job.activeUntil) <= Date.now()
      || (job.status === 'active' && job.schedule?.type === 'once' && !job.nextRunAt);
    (ended ? past : current).push(job);
  }
  function add() {
    const date = task.due?.local_date || task.due?.date, time = task.due?.local_time || task.due?.time || '09:00';
    const due = date ? Date.parse(`${date}T${time}+08:00`) : NaN;
    const now = Date.now(), hour = 3600000;
    const at = new Date(due > now ? due : (Math.floor(now / hour) + 1) * hour).toISOString();
    editJob({ taskId:task.id, kind:'reminder', title:titleOf(task), notificationText:titleOf(task),
      status:'active', timezone:'Asia/Shanghai',
      onlyIfTaskOpen:!(task.recurrence || task.series_id || task.occurrence_date || task.habit), schedule:{type:'once', at} });
  }
  const row = job => <li key={job.id}><Button className="task-reminder-row" onClick={() => editJob(job)}
    aria-label={`编辑提醒 · ${job.title}`}><strong>{job.title}</strong><small>{reminderTiming(job)}</small><Pencil size={14}/></Button></li>;
  if (task.completed && !jobs.length) return null;
  return <section className="task-reminders" aria-label="到点提醒">
    <div className="section-heading"><h3>到点提醒</h3>{!task.completed && <Button onClick={add}><Plus size={15}/>添加到点提醒</Button>}</div>
    {current.length > 0 && <ul>{current.map(row)}</ul>}
    {past.length > 0 && <details><summary>已结束的排期 · {past.length}</summary><ul>{past.map(row)}</ul></details>}
  </section>;
}

export function TaskEditor({ task, onSaved, close, reminder, reminderReturnLabel = '返回提醒', originTool, onLeave = close }) {
  const { state, openGuide, openGraph } = useWorkbench();
  const { change, confirm } = useTaskCompletion();
  const [editing, setEditing] = useState(false), [historyOpen, setHistoryOpen] = useState(false);
  const title = titleOf(task), description = descriptionOf(task), ref = `task:${encodeURIComponent(task.id)}`;
  const due = [task.due?.local_date || task.due?.date, task.due?.local_time || task.due?.time].filter(Boolean).join(' ');
  const completeText = reminder && task.recurrence
    ? (due ? '完成 ' + due + ' 这期' : '完成当前一期')
    : completionLabel(task);
  return <Dialog title={title} onClose={close} wide>
    <div className="task-detail">
      {(originTool || reminder) && <Button className="text-button task-origin" onClick={close}>
        <ArrowLeft size={15}/>{originTool ? '返回工具 · ' + originTool.title : reminderReturnLabel}</Button>}
      <div className="task-detail-status">
        <Badge>{task.completed ? completionAuthor(task.completionRecord) : '待完成'}</Badge>
        {due && <span><CalendarDays size={15}/>{task.recurrence && !task.completed ? '当前期 · ' : ''}{due}</span>}
        {task.recurrence && <span>周期 · {task.recurrence}</span>}
        {task.completed_at && <time dateTime={task.completed_at}>完成于 {fmt(task.completed_at)}</time>}
      </div>
      {description && <p className="task-description"><LinkText text={description}/></p>}
      <div className="actions task-detail-actions">
        {!task.completed && <Button className="primary" onClick={() => change(task, close)}><Check size={16}/>{completeText}</Button>}
        {task.completed && task.completionRecord?.actor !== 'user' && <Button className="primary" onClick={() => confirm(task, close)}><Check size={16}/>我确认已完成</Button>}
        {task.completed && <Button onClick={() => change(task, close)}><RotateCcw size={15}/>重新打开</Button>}
        <Button onClick={() => setEditing(true)}><Pencil size={15}/>编辑待办</Button>
      </div>
      {reminder && <details className="task-reminder-original"><summary><Bell size={14}/>提醒原文 <small>{fmt(reminder.createdAt)}</small></summary>
        <p className="preserve-lines"><LinkText text={reminder.text}/></p></details>}
      <GoalLinks task={task} editable/>
      <Connections sourceRef={ref} title={title} onChat={onLeave}/>
      <TaskReminders task={task}/>
      <div className="actions task-detail-links">
        <Button className="text-button" onClick={() => { onLeave(); openGraph(ref); }}><Network size={15}/>在图谱中查看</Button>
        {!task.completed && <Button className="text-button" onClick={() => { onLeave(); openGuide(task); }}><Compass size={15}/>卡住了，看看怎么办</Button>}
      </div>
      {state.foreground?.supported && <details className="task-detail-history"><summary>按使用中的应用提醒</summary><AppReminder source="task" id={task.id}/></details>}
      <details className="task-detail-history" onToggle={event=>setHistoryOpen(event.currentTarget.open)}>
        <summary>完成与更正记录</summary>{historyOpen && <TaskHistory taskId={task.id}/>}
      </details>
    </div>
    {editing && <TaskEditDialog task={task} close={()=>setEditing(false)} saved={updated=>{onSaved(updated);setEditing(false);}} trashed={close}/>}
  </Dialog>;
}
export default function Tasks() {
  const { tasks, goalBook, hiddenTaskCount, taskError, taskLoading, includeCompleted, setIncludeCompleted, refreshTasks, go, openTask, toast } = useWorkbench();
  const writeGoal = useGoalWrite();
  const [query, setQuery] = useState(''), [view,setView] = useState('goals'), [createKey,setCreateKey]=useState(0);
  const byGoal = view === 'goals';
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
      const [goalId, stepId] = (data.get('destination') || '').split('/');
      const goal = goalBook.current.find(p => p.goal.id === goalId)?.goal;
      const result = await tool('opentodo_create_tasks',{ items:[item],client_request_id:creation.current.id });
      creation.current=null; setCreateKey(k=>k+1);
      if (goal) {
        const receipt = result.results?.[0];
        try {
          if (receipt?.status !== 'created' || !receipt.id) throw new Error('没有收到创建成功回执，请先查找这条待办');
          await writeGoal(addToGoal(goal, stepId, receipt.id, item.title), '待办已加入「' + goal.title + '」');
        } catch (error) {
          toast('未能关联目标，请先查看待办，避免重复添加。' + error.message, true);
        }
      }
      await refreshTasks();
    }}><input name="title" aria-label="新待办标题" placeholder="添加一件想做的事…" required maxLength={300}/>
      <details><summary>目标、日期与说明</summary>
        {!!goalBook.current.length && <Field label="加入目标"><select name="destination" defaultValue="">
          <option value="">暂不归类</option>
          {goalBook.current.map(({goal}) => <optgroup key={goal.id} label={goal.title}>
            <option value={goal.id}>{goal.title} · 新增一步</option>
            {goal.steps.map((s,i) => <option key={s.id} value={goal.id + '/' + s.id}>{goal.title} · {i + 1}. {s.title}</option>)}
          </optgroup>)}
        </select></Field>}
        <TaskDateFields initialDate={localDate()}/><Field label="说明"><textarea name="description" rows={3} maxLength={20000}/></Field>
      </details></Form>
    <div className="collection-bar">
      <div className="search-input"><Search size={16}/><input type="search" aria-label="搜索待办" placeholder={byGoal ? '搜索目标、步骤或待办' : '搜索标题或说明'} value={query} onChange={e => setQuery(e.target.value)}/></div>
      {!byGoal && <><label className="check"><input type="checkbox" checked={includeCompleted} onChange={e => {setIncludeCompleted(e.target.checked);if(!e.target.checked)setReviewAI(false);}}/>包含已完成</label>
      <label className="check"><input type="checkbox" checked={reviewAI} onChange={e=>{setReviewAI(e.target.checked);if(e.target.checked)setIncludeCompleted(true);}}/>核查 AI 完成</label></>}
      <div className="collection-bar-end"><div className="segmented" role="group" aria-label="待办视图">{[['goals','按目标',Target],['board','看板',Columns3],['list','列表',List]].map(([id,label,Icon])=><button key={id} type="button" aria-pressed={view===id} className={view===id?'selected':''} onClick={()=>setView(id)}><Icon size={14}/>{label}</button>)}</div>
      <Button className="icon-button" onClick={() => { goalBook.reload(); return refreshTasks(); }} disabled={taskLoading} title="刷新待办" aria-label="刷新待办"><RefreshCw size={16}/></Button></div>
    </div>
    <div className="task-collection-links">
      <span role="status">{byGoal ? (goalBook.error || goalBook.loading ? '' : `${goalBook.tasks.filter(t => !t.completed).length} 项未完成 · ${goalBook.loose.length} 项待整理`) : taskLoading?'正在读取待办…':taskError?'':`${filtered.length} 项待办`}</span>
      {!byGoal && <GoalAI/>}
      <Button className="text-button" onClick={openTaskBoard}><ExternalLink size={14}/>完整看板与日历</Button>
      <Button className="text-button" onClick={()=>go('jobs')}>查看托管事项{hiddenTaskCount > 0 ? `（${hiddenTaskCount} 条关联待办已隐藏）` : ''}</Button>
    </div>
    {!byGoal && taskError && <div className="alert error" role="alert">{taskError}</div>}
    {byGoal ? <GoalBoard query={query}/> : (!taskLoading || tasks.length>0) && <div className={view==='board'?'task-board':'task-list'}>{groups.map(([id,label,items])=>
      <TaskGroup key={id} id={id} label={label} items={items} open={openTask} history={setHistoryTask}/>
    )}</div>}
    {historyTask&&<Dialog title={`完成与更正 · ${titleOf(historyTask)}`} onClose={()=>setHistoryTask(null)} wide><TaskHistory taskId={historyTask.id}/></Dialog>}</div>;
}

function TaskGroup({id,label,items,open,history}) {
  const [limit,setLimit] = useState(20);
  return <section className="task-column" data-group={id}>
    <h2>{label}<span>{items.length}</span></h2>
    {items.slice(0,limit).map(task=><TaskCard key={task.id} task={task} open={open} history={history}/>)}
    {!items.length && <div className="column-empty">暂无事项</div>}
    {items.length > limit && <button type="button" className="collection-more secondary" onClick={()=>setLimit(limit+20)}>展开更多 · 剩余 {items.length-limit} 项</button>}
  </section>;
}

function TaskCard({task,open,history}) {
  const { change, confirm } = useTaskCompletion();
  const title = titleOf(task), description = descriptionOf(task);
  const actionLabel = completionLabel(task);
  return <article className={`task-card ${task.completed?'completed':''}`}>
    <div className="task-card-heading">
      <Button className="task-check" title={actionLabel} aria-label={`${actionLabel} · ${title}`} onClick={() => change(task)}>
        {task.completed?<RotateCcw size={16}/>:<Check size={16}/>}
      </Button>
      <Button className="task-title" onClick={() => open(task.id)}>{title}</Button>
    </div>
    {description && <p className="line-clamp"><LinkText text={description}/></p>}
    <GoalLinks task={task}/>
    {task.completed && <div className="task-completion"><Badge>{completionAuthor(task.completionRecord)}</Badge>
      <small title={task.completed_at}>{fmt(task.completed_at)}</small>
      {task.completionRecord?.actor!=='user' && <Button onClick={()=>confirm(task)}>我确认已完成</Button>}
    </div>}
    <div className="task-card-footer">
      <small><CalendarDays size={13}/>{task.due?.date||'未安排日期'} {task.due?.time||''}{task.recurrence?' · 循环':''}</small>
      <Button className="icon-button" title="完成与更正记录" aria-label={`完成与更正记录 · ${title}`} onClick={()=>history(task)}><History size={15}/></Button>
      <AskAbout id={task.id} title={title}/>
    </div>
  </article>;
}
