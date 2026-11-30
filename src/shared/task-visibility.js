function hiddenWorkbenchTaskIds(jobs) {
  const shown = new Set(jobs.filter(job => job.todoVisibility === 'show').map(job => job.taskId));
  const hidden = new Set();
  for (const job of jobs) {
    if (!job.taskId || shown.has(job.taskId)) continue;
    const routine = ['watch', 'operation'].includes(job.kind) && job.schedule?.type === 'recurring';
    if (job.todoVisibility === 'hide' || routine) hidden.add(job.taskId);
  }
  return hidden;
}

function workbenchTaskFilter(jobs) {
  const hidden = hiddenWorkbenchTaskIds(jobs);
  return task => !hidden.has(task.id) && !hidden.has(task.completionRecord?.taskId);
}

module.exports = { workbenchTaskFilter, hiddenWorkbenchTaskIds };
