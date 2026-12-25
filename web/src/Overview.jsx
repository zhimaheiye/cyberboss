import React, { useState } from 'react';
import ControlPanel from './ControlPanel';
import { ArrowUpRight, Bell, Check, CircleAlert, Compass, MessagesSquare, Workflow } from 'lucide-react';
import ReminderActions from './ReminderActions';
import StudyLauncher from './StudyLauncher';
import { ResourceOverview } from './Resources';
import { useWorkbench, Button, Badge, Empty, fmt, localDate, titleOf } from './shared';
import { completionLabel, useTaskCompletion } from './taskCompletion';

export default function Overview() {
  const { state, tasks, taskLoading, taskError, go, ask, readReminder, openInbox, openJob, openTask, openGuide } = useWorkbench();
  const { change } = useTaskCompletion();
  const pending = tasks.filter(task => !task.completed);
  const [date, setDate] = useState('');
  const [today, setToday] = useState(() => localDate());
  const byDueDate = (task) => [task.due?.local_date || task.due?.date || '9999', task.due?.local_time || task.due?.time || '24:00'].join(' ');
  const other = pending.filter(task => (task.due?.local_date || task.due?.date) !== (date || today));
  const upcoming = other.sort((a, b) => byDueDate(a).localeCompare(byDueDate(b))).slice(0, 6);
  const unread = state.inbox.recentUnread;
  const active = state.jobs.filter(job => job.status === 'active');
  const attention = state.jobs.filter(job => job.status !== 'done' && (['draft', 'blocked'].includes(job.status) || state.work?.[job.id]?.needsUser || state.work?.[job.id]?.subscriptionErrors?.length));
  const counts = [
    ['未完成待办', taskError ? '—' : taskLoading && !tasks.length ? '…' : pending.length, () => go('tasks')],
    ['Agent 跟进中', active.length, () => go('jobs')],
    ['待你处理', attention.length, () => go('jobs')],
    ['未读提醒', state.inbox.unread, openInbox],
  ];
  return <div className="overview-layout">
    <ControlPanel date={date} setDate={setDate} onDayChange={setToday}/>
    <div className="overview-metrics">{counts.map(([label, count, open]) =>
      <button key={label} onClick={open}><span>{label}</span><strong>{count}</strong><ArrowUpRight size={15}/></button>
    )}</div>
    <div className="overview-columns">
      <div className="overview-stack">
        <StudyLauncher/>
        <ResourceOverview/>
        <section className="panel">
          <div className="section-heading"><h2>其他待办</h2><Button className="text-button" onClick={() => go('tasks')}>全部待办<ArrowUpRight size={14}/></Button></div>
          {taskError && <p className="alert error">{taskError}</p>}
          {upcoming.map(task => {
            const date = task.due?.local_date || task.due?.date;
            const dateLabel = date === today ? '今天' : date ? date : '未安排日期';
            return <div key={task.id} className="overview-task">
              <Button className="task-check" title={completionLabel(task)} aria-label={`${completionLabel(task)} · ${titleOf(task)}`} onClick={() => change(task)}><Check size={15}/></Button>
              <Button className="overview-row" onClick={() => openTask(task.id)}><span>{titleOf(task)}<small className={date && date < today ? 'due-past' : ''}>{date && date < today ? '已逾期 · ' : ''}{dateLabel} {task.due?.local_time || task.due?.time}</small></span></Button>
            </div>;
          })}
          {!upcoming.length && !taskError && <Empty title={taskLoading ? '正在读取待办…' : '没有其他待办'}/>}
        </section>
        {attention.length > 0 && <section className="panel"><div className="section-heading"><h2>待你处理</h2><Badge>{attention.length}</Badge></div>
          {attention.map(job => <Button key={job.id} className="overview-row" onClick={() => openJob(job.id)}><CircleAlert size={17}/><span>{job.title}<small>{job.blocker?.nextAction || state.work?.[job.id]?.waitingFor || state.work?.[job.id]?.subscriptionErrors?.[0] || job.lastError || '待接管'}</small></span><ArrowUpRight size={14}/></Button>)}
        </section>}
      </div>
      <div className="overview-stack">
        <section className="panel"><div className="section-heading"><h2>提醒箱</h2><Button className="text-button" onClick={openInbox}>查看全部<ArrowUpRight size={14}/></Button></div>
          {unread.length ? unread.map(message => <article className="overview-reminder" key={message.id}>
            <Button className="overview-notice" onClick={() => readReminder(message)}><Bell size={15}/><span>{message.text.slice(0, 160)}<small>{fmt(message.createdAt)}</small></span></Button>
            <ReminderActions message={message}/>
          </article>) : <p className="overview-empty">没有未读提醒</p>}
        </section>
        <section className="panel"><div className="section-heading"><h2>Agent 正在跟进</h2><Button className="text-button" onClick={() => go('jobs')}>管理<ArrowUpRight size={14}/></Button></div>
          {active.length ? active.slice(0, 6).map(job => <Button className="overview-row" key={job.id} onClick={() => openJob(job.id)}><Workflow size={16}/><span>{job.title}<small>{state.work?.[job.id]?.nextStep || state.work?.[job.id]?.summary || (job.nextRunAt ? `下次 ${fmt(job.nextRunAt)}` : '等待触发')}</small></span><Badge value={job.kind}/></Button>) : <p className="overview-empty">暂无跟进中的事项</p>}
        </section>
        <div className="overview-shortcuts"><Button onClick={() => ask('看看最近还有什么没做的事情，结合我的待办和托管事项。')}><MessagesSquare size={16}/>聊聊今天的安排</Button><Button onClick={() => openGuide(null)}><Compass size={16}/>拖延速查</Button></div>
      </div>
    </div>
  </div>;
}
