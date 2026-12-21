import { useEffect, useMemo, useState } from 'react';
import { api } from './shared';
import { hiddenWorkbenchTaskIds } from '../../src/shared/task-visibility';
import { priorityRank } from '../../src/shared/goal-priority';

function indexBook({ goals, tasks, error }) {
  const byId = new Map(tasks.map(task => [task.id, task]));
  const links = new Map();
  const plans = goals.map(goal => {
    const steps = goal.steps.map((step, index) => {
      if (!goal.archived) for (const id of step.taskIds) {
        if (!links.has(id)) links.set(id, []);
        links.get(id).push({ goal, step, index });
      }
      const done = step.taskIds.length > 0 && step.taskIds.every(id => byId.get(id)?.completed);
      return { ...step, index, done };
    });
    return { goal, steps, done: steps.filter(s => s.done).length, next: steps.find(s => !s.done) };
  });
  const current = plans.filter(p => !p.goal.archived).sort((a,b)=>priorityRank(a.goal)-priorityRank(b.goal));
  const archived = plans.filter(p => p.goal.archived);
  const shared = tasks.filter(t => links.get(t.id)?.length > 1)
    .sort((a, b) => Number(a.completed) - Number(b.completed) || links.get(b.id).length - links.get(a.id).length);
  const loose = tasks.filter(t => !t.completed && !links.has(t.id));
  return { current, archived, byId, links, shared, loose, tasks, error };
}

const empty = { goals: [], tasks: [] };

export function useGoalBook(state, active) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const visibility = JSON.stringify([...hiddenWorkbenchTaskIds(state?.jobs || [])].sort());
  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    api('tool', { name: 'cb_goals', args: { action: 'list' } }, { signal: controller.signal })
      .then(result => {
        if (!controller.signal.aborted) { setData(result); setError(''); }
      }).catch(err => { if (!controller.signal.aborted) setError(err.message); });
    return () => controller.abort();
  }, [active, state?.goalRevision, state?.taskRevision, visibility, attempt]);
  const book = useMemo(() => indexBook(data || empty), [data]);
  return { ...book, error: error || book.error, loading: !data && !error, reload: () => setAttempt(n => n + 1) };
}
