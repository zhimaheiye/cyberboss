import React from 'react';
import { ArrowUpRight } from 'lucide-react';
import { Button, api, tool, titleOf, useWorkbench } from './shared';
import HandledToday from './HandledToday';
import { hiddenWorkbenchTaskIds } from '../../src/shared/task-visibility';

export function reminderTargets(message, state) {
  const targets = new Map();
  for (const item of message.foregroundItems || []) {
    const binding = state.foreground?.links?.find(link => link.key === item.key);
    const { source, id } = binding || item;
    if (!id || !['note', 'task'].includes(source)) continue;
    const title = source === 'note' ? id.replace(/\.md$/i, '') : item.title;
    targets.set(source + ':' + id, { source, id, title, binding });
  }
  for (const item of message.linkedTasks || []) {
    if (item.id && !targets.has('task:' + item.id)) targets.set('task:' + item.id, { source: 'task', ...item });
  }
  if (message.jobId) {
    // Older messages have no snapshot of the task that was linked at delivery.
    const currentOnly = !Object.hasOwn(message, 'jobTaskId');
    const id = currentOnly ? state.jobs.find(job => job.id === message.jobId)?.taskId : message.jobTaskId;
    if (id && !targets.has('task:' + id)) targets.set('task:' + id, { source: 'task', id, currentOnly });
  }
  return [...targets.values()];
}

export function directReminderTask(message, state) {
  if (message.jobException || message.verificationException || message.materialImages?.length || message.partialTaskLinks) return null;
  const targets = reminderTargets(message, state);
  const target = targets[0];
  return targets.length === 1 && target.source === 'task' && !target.currentOnly &&
    !hiddenWorkbenchTaskIds(state.jobs).has(target.id) ? target.id : null;
}

export default function ReminderActions({ message, onNavigate }) {
  const { state, tasks, refresh, openJob, openTask, openSource } = useWorkbench();
  const job = message.jobId && state.jobs.find(item => item.id === message.jobId);
  async function markRead() {
    if (!message.unread) return;
    await api('read', { id: message.id });
    await refresh();
  }
  async function openTarget(target) {
    if (target.source === 'task') { if (!await openTask(target.id, { reminder: message })) return; }
    else await openSource(target);
    await markRead();
  }
  const targets = reminderTargets(message, state);
  return <div className="actions reminder-actions">
    {targets.map(target => {
      const task = !target.title && target.source === 'task' && tasks.find(item => item.id === target.id);
      const title = target.title || (task && titleOf(task));
      return <React.Fragment key={target.source + ':' + target.id}>
        <Button onClick={() => openTarget(target)}><ArrowUpRight size={15}/>
          {target.currentOnly ? '打开事项当前关联的待办' : target.source === 'note' ? '打开笔记' : '打开待办'}{title && ' · ' + title}
        </Button>
        {target.binding && <Button onClick={async () => {
          const { source, id, key } = target.binding;
          await tool('cb_foreground', { action:'remove', source, id, key });
          await refresh();
        }}>结束这条应用提醒</Button>}
      </React.Fragment>;
    })}
    {message.materialImages?.map(image => <a className="secondary" key={image.id} href={'/api/chat-image?id=' + encodeURIComponent(image.id)} target="_blank" rel="noreferrer">查看原图 · {image.name}</a>)}
    {!message.jobException && !message.verificationException && job && <HandledToday jobId={job.id} messageDate={message.createdAt}/>}
    {job && <Button onClick={async () => { openJob(job.id); onNavigate?.(); await markRead(); }}>查看托管事项</Button>}
    {message.unread && <Button className="text-button" onClick={markRead}>标为已读</Button>}
  </div>;
}
