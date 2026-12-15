import React, { useEffect, useState } from 'react';
import { BatteryCharging, Bell, Check, ChevronLeft, ChevronRight, Plus, Sparkles, SquareCheck, Timer } from 'lucide-react';
import { Button, useWorkbench, titleOf } from './shared';
import { completionLabel, useTaskCompletion } from './taskCompletion';
import { dateTime, day, recoveryAt, timestamp } from './panel-time';
import { PanelTimers, TimerEditor } from './PanelTimers';
import CreateTask from './CreateTask';
import PageAssistant from './PageAssistant';

function timelineRows(date, tasks, jobs, items, now) {
  const rows = [];
  const start = timestamp(date + 'T00:00');
  const inDay = at => at >= start && at < start + day;
  for (const task of tasks) {
    const due = task.due;
    if (task.completed || (due?.local_date || due?.date) !== date) continue;
    const time = due.local_time || due.time;
    const parsed = time ? timestamp(date + 'T' + time) : NaN;
    const at = Number.isFinite(parsed) ? parsed : null;
    rows.push({ key: 'task-' + task.id, task, at, title: titleOf(task) });
  }
  for (const job of jobs) {
    const at = Date.parse(job.nextRunAt);
    if (job.kind !== 'reminder' || job.status !== 'active' || !inDay(at)) continue;
    if (at < Date.parse(job.suppressUntil) || at < Date.parse(job.activeFrom) || at > Date.parse(job.activeUntil)) continue;
    const paired = job.taskId && rows.find(row => row.task?.id === job.taskId && row.at === at && !row.job);
    if (paired) paired.job = job;
    else rows.push({ key: 'job-' + job.id, job, at, title: job.title });
  }
  for (const item of items) {
    if (item.kind === 'check') continue;
    const countdown = item.kind === 'countdown';
    const at = countdown ? item.end : recoveryAt(item, now).fullAt;
    if (at != null && inDay(at)) rows.push({ key: item.id, item, at, title: item.title + (countdown ? ' · 结束' : ' · 回满') });
  }
  if (inDay(now)) rows.push({ key: 'now', at: now, current: true });
  return rows.sort((a, b) => (a.at ?? -1) - (b.at ?? -1));
}

function Schedule({ date, items, now, edit }) {
  const { tasks, taskLoading, taskError, state, editJob, openTask } = useWorkbench();
  const { change } = useTaskCompletion();
  const rows = timelineRows(date, tasks, state.jobs, items, now);
  const [showPast, setShowPast] = useState(false);
  const [showAllDay, setShowAllDay] = useState(false);
  const allDayCount = rows.filter(row => row.at === null).length;
  const current = rows.findIndex(row => row.current);
  const previous = rows.filter(row => row.at && row.at < now && !row.task);
  const collapse = current >= 0 && previous.length > 2;
  return <>
    {taskError && <small role="alert">待办读取失败 · {taskError}</small>}
    {collapse && <Button className="text-button" onClick={() => setShowPast(!showPast)}>
      {showPast ? '收起' : '展开'}已过时间的提醒和计时 · {previous.length}
    </Button>}
    <ol className="focus-line">
      {rows.map((row, index) => {
        if (index === 4 && allDayCount > 4 && !showAllDay) {
          return <li key="more"><span/><Button className="focus-title" onClick={() => setShowAllDay(true)}>
            展开另外 {allDayCount - 4} 项全天安排
          </Button></li>;
        }
        if (index > 4 && row.at === null && !showAllDay) return null;
        if (collapse && !showPast && previous.includes(row)) return null;
        const time = row.at ? dateTime(row.at).slice(11, 16) : '全天';
        if (row.current) return <li key={row.key} className="focus-now"><time>{time}</time><span>现在</span></li>;
        const open = () => {
          if (row.task) return openTask(row.task.id);
          if (row.job) return editJob(row.job);
          edit(row.item);
        };
        const past = row.at && row.at < now;
        return <li key={row.key} className={past ? 'focus-past' : ''}>
          <time>{time}</time>
          <div className="focus-content">
            {row.task && <Button className="task-check" aria-label={completionLabel(row.task) + ' · ' + row.title}
              onClick={() => change(row.task)}><Check size={14}/></Button>}
            <Button className="focus-title" onClick={open}>{row.job && <Bell size={14} aria-label="提醒"/>}
              {row.item && (row.item.kind === 'countdown' ? <Timer size={14}/> : <BatteryCharging size={15}/>)}
              <span>{row.title}</span>
            </Button>
          </div>
        </li>;
      })}
    </ol>
    {!rows.some(row => !row.current) && <p className="muted">{taskLoading ? '正在读取待办…' : '这天还没有安排'}</p>}
  </>;
}

export default function ControlPanel({ date, setDate, onDayChange }) {
  const { state } = useWorkbench();
  const [now, setNow] = useState(Date.now);
  const [editing, setEditing] = useState(null);
  const [chatOpen, setChatOpen] = useState(false);
  const items = state.panelItems || [];
  useEffect(() => {
    const update = () => setNow(Date.now());
    const timer = setInterval(update, 1000);
    document.addEventListener('visibilitychange', update);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', update); };
  }, []);
  const today = dateTime(now).slice(0, 10);
  useEffect(() => { onDayChange(today); }, [today, onDayChange]);
  const selected = date || today;
  const tomorrow = dateTime(now + day).slice(0, 10);
  function choose(value) {
    setDate(value === today ? '' : value);
  }
  function move(days) {
    choose(dateTime(timestamp(selected + 'T00:00') + days * day).slice(0, 10));
  }
  function start(kind) {
    setEditing({ id: crypto.randomUUID(), kind, title: '' });
  }
  return <section className="panel focus-panel" aria-label="控制面板">
    <div className="section-heading">
      <h2>控制面板</h2>
      <div className="actions">
        <Button className={chatOpen ? 'primary' : 'secondary'} aria-expanded={chatOpen} onClick={() => setChatOpen(open => !open)}>
          <Sparkles size={15}/>让 AI 安排
        </Button>
        <Button className="primary" onClick={() => start('task')}><Plus size={15}/>添加安排</Button>
        <Button onClick={() => start('check')}><SquareCheck size={15}/>单次勾选</Button>
        <Button onClick={() => start('countdown')}><Timer size={15}/>倒计时</Button>
        <Button onClick={() => start('recovery')}><BatteryCharging size={16}/>定时恢复</Button>
      </div>
    </div>
    <PageAssistant open={chatOpen} date={selected}/>
    <div className={items.length ? 'focus-columns' : ''}>
      <div className="focus-agenda">
        <div className="focus-dates">
          <div className="segmented">
            <Button className={selected === today ? 'selected' : ''} onClick={() => choose(today)}>今天</Button>
            <Button className={selected === tomorrow ? 'selected' : ''} onClick={() => choose(tomorrow)}>明天</Button>
          </div>
          <div className="focus-calendar">
            <Button className="icon-button" aria-label="前一天" disabled={selected === '0001-01-01'} onClick={() => move(-1)}><ChevronLeft size={16}/></Button>
            <input type="date" value={selected} max="9999-12-31" aria-label="时间轴日期" onChange={e => { if (e.target.validity.valid) choose(e.target.value); }}/>
            <Button className="icon-button" aria-label="后一天" disabled={selected === '9999-12-31'} onClick={() => move(1)}><ChevronRight size={16}/></Button>
          </div>
        </div>
        <Schedule key={selected} date={selected} items={items} now={now} edit={setEditing}/>
      </div>
      {items.length > 0 && <PanelTimers items={items} now={now} edit={setEditing}/>}
    </div>
    {editing?.kind === 'task' ? <CreateTask quick date={selected} close={() => setEditing(null)}
      onCreated={task => choose(task.due.date)}/> : editing && <TimerEditor item={editing} close={() => setEditing(null)}/>}
  </section>;
}
