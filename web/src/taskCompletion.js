import { api, tool, useWorkbench } from './shared';

export const completionLabel = task => task.completed ? '重新打开' : task.recurrence ? '完成本期' : '标记完成';

export function useTaskCompletion() {
  const { refreshTasks, toast } = useWorkbench();
  async function change(task, onApplied) {
    const name = task.completed ? 'reopen_tasks' : 'complete_tasks';
    try {
      const result = await tool('opentodo_' + name, {
        ids: [task.id], ...(task.completed ? {} : { timezone: 'Asia/Shanghai' }),
        expected_task_state: { completed: !!task.completed, completedAt: task.completed_at || null,
          date: task.due?.date || null, time: task.due?.time || null, tz: task.due?.tz || null,
          recurrence: task.recurrence || null },
        completion_evidence: task.completed ? '用户在工作台重新打开待办' : '用户在工作台确认本次完成',
      });
      const receipt = result.results?.find(item => item.id === task.id);
      const accepted = task.completed ? ['reopened', 'already_open'] : ['completed', 'occurrence_completed', 'already_completed'];
      if (!accepted.includes(receipt?.status)) {
        throw new Error('未取得这项待办的状态回执，请查看当前待办和完成记录。');
      }
      const message = receipt.status === 'occurrence_completed'
        ? '本期已完成' + (receipt.next_due ? ' · 下期 ' + receipt.next_due : '')
        : task.completed ? '待办已重新打开' : '待办已完成';
      toast(message);
      onApplied?.();
    } finally {
      await refreshTasks();
    }
  }
  async function confirm(task, onApplied) {
    await api('tasks/confirm', { taskId: task.id, eventId: task.completionRecord?.id || null, completedAt: task.completed_at });
    toast('已记录你的确认'); onApplied?.(); await refreshTasks();
  }
  return { change, confirm };
}
