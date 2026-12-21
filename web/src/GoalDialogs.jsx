import React, { useState } from 'react';
import { ArrowDown, ArrowUp, Link2, Plus, X } from 'lucide-react';
import { Button, Dialog, Field, Form, titleOf, tool, useWorkbench } from './shared';
import { priorities } from '../../src/shared/goal-priority';

export function useGoalWrite() {
  const { goalBook, refresh, toast } = useWorkbench();
  return async (args, message) => {
    try {
      const result = await tool('cb_goals', { action: 'save', ...args });
      toast(message || '目标已保存');
      return result;
    } finally {
      goalBook.reload();
      void refresh();
    }
  };
}

function TaskPicker({ step, others, apply, close, direct = false }) {
  const { goalBook: book } = useWorkbench();
  const [query, setQuery] = useState('');
  const [history, setHistory] = useState(false);
  const [selected, setSelected] = useState(step.taskIds);
  const [limit, setLimit] = useState(40);
  const results = book.tasks.filter(t => !others.has(t.id) && (history || !t.completed || step.taskIds.includes(t.id))
    && t.title.toLowerCase().includes(query.trim().toLowerCase()));
  return <Dialog title="关联已有待办" onClose={close}>
    <div className="goal-picker">
      {step.title && <strong>{step.title}</strong>}
      <input type="search" placeholder="搜索待办标题" aria-label="搜索待办标题" value={query}
        onChange={e => { setQuery(e.target.value); setLimit(40); }}/>
      <label className="check"><input type="checkbox" checked={history} onChange={e => setHistory(e.target.checked)}/>包含已完成的成果</label>
      <div className="goal-options">{results.slice(0, limit).map(t => <label key={t.id}>
        <input type="checkbox" checked={selected.includes(t.id)} onChange={e =>
          setSelected(e.target.checked ? [...selected, t.id] : selected.filter(id => id !== t.id))}/>
        <span>{t.completed && '已完成 · '}{t.title}
          <small>{book.links.get(t.id)?.map(l => l.goal.title).join(' / ') || t.due?.date}</small></span>
      </label>)}
        {!results.length && <p className="muted">没有可选的待办，其他步骤已关联的待办会自动排除。</p>}
        {results.length > limit && <Button className="text-button" onClick={() => setLimit(limit + 40)}>显示更多</Button>}
      </div>
      <div className="actions"><Button onClick={close}>取消</Button>
        <Button className="primary" onClick={() => apply(selected)}>{direct ? '保存关联' : '选好'} · {selected.length} 项</Button></div>
    </div>
  </Dialog>;
}

const blank = () => ({ key: crypto.randomUUID(), title: '', criterion: '', taskIds: [] });

export function StepLinks({ goal, step, close }) {
  const write = useGoalWrite();
  const others = new Set(goal.steps.filter(s => s.id !== step.id).flatMap(s => s.taskIds));
  return <TaskPicker step={step} others={others} direct close={close} apply={async taskIds => {
    await write({ id: goal.id, version: goal.version,
      steps: goal.steps.map(s => s.id === step.id ? { ...s, taskIds } : s) }, '已保存关联，原待办保留');
    close();
  }}/>;
}

export function GoalEditor({ goal, close, saved }) {
  const { goalBook: book } = useWorkbench();
  const write = useGoalWrite();
  const [steps, setSteps] = useState(() => (goal?.steps || []).map(step => ({ ...step, key: step.id })));
  const [picking, setPicking] = useState(null);
  const picked = steps.find(s => s.key === picking);
  function update(step, patch) {
    setSteps(rows => rows.map(s => s.key === step.key ? { ...s, ...patch } : s));
  }
  function move(index, offset) {
    const copy = [...steps];
    copy.splice(index + offset, 0, ...copy.splice(index, 1));
    setSteps(copy);
  }
  return <Dialog title={goal ? '编辑目标与步骤' : '新建目标'} onClose={close} wide>
    <Form className="goal-form" submit="保存目标" footer={<Button onClick={close}>取消</Button>} onSave={async data => {
      const item = await write({ id: goal?.id, version: goal?.version, title: data.get('title'), outcome: data.get('outcome'),
        priority:data.get('priority'), rationale:data.get('rationale'),
        steps: steps.map(({ key, ...step }) => step) });
      close(); saved?.(item);
    }}>
      <Field label="想达成什么？" name="title" defaultValue={goal?.title} required maxLength={160} placeholder="写下一个具体结果"/>
      <Field label="怎样算达成？"><textarea name="outcome" rows={2} defaultValue={goal?.outcome} maxLength={2000} placeholder="可填写交付物、范围或验收条件"/></Field>
      <Field label="这段时间的优先级"><select name="priority" defaultValue={goal?.priority || 'unset'}>
        {Object.entries(priorities).map(([key,label])=><option value={key} key={key}>{label}</option>)}
      </select></Field>
      <Field label="取舍理由与复看条件"><textarea name="rationale" rows={2} maxLength={500} defaultValue={goal?.rationale}
        placeholder="为什么这样安排？出现什么变化时需要换一种做法？"/></Field>
      <div><h3>实施步骤</h3><p className="muted">可先保存目标，让 AI 帮你拆解。移除步骤或解除关联会保留原待办。</p></div>
      {steps.map((step, index) => <div className="goal-edit-step" key={step.key}>
        <div className="goal-inline">
          <strong>{index + 1}</strong>
          <input placeholder="这一步做什么" required aria-label={`步骤 ${index + 1}`} maxLength={300}
            value={step.title} onChange={e => update(step, { title: e.target.value })}/>
          <Button className="icon-button" title="上移" disabled={!index} onClick={() => move(index, -1)}><ArrowUp size={15}/></Button>
          <Button className="icon-button" title="下移" disabled={index === steps.length - 1} onClick={() => move(index, 1)}><ArrowDown size={15}/></Button>
          <Button className="icon-button" title="移除步骤" onClick={() => setSteps(steps.filter(s => s !== step))}><X size={16}/></Button>
        </div>
        <textarea rows={2} aria-label={`第 ${index + 1} 步的完成条件`} placeholder="完成条件或这一步能复用的成果" maxLength={1000}
          value={step.criterion} onChange={e => update(step, { criterion: e.target.value })}/>
        <div className="goal-tags">{step.taskIds.map(id => <Button key={id} className="goal-tag" title="解除关联"
          onClick={() => update(step, { taskIds: step.taskIds.filter(t => t !== id) })}>
          {book.byId.get(id)?.title || '待办不可见'}<X size={13}/></Button>)}
          <Button className="text-button" onClick={() => setPicking(step.key)}><Link2 size={15}/>关联已有待办</Button>
        </div>
      </div>)}
      <Button onClick={() => setSteps([...steps, blank()])}><Plus size={15}/>添加步骤</Button>
      {steps.some(s => !s.taskIds.length) && <small>没有关联待办的步骤仅保存为计划。保存后可逐项确认新建。</small>}
    </Form>
    {picked && <TaskPicker step={picked} others={new Set(steps.filter(s => s !== picked).flatMap(s => s.taskIds))}
      close={() => setPicking(null)} apply={taskIds => { update(picked, { taskIds }); setPicking(null); }}/>}
  </Dialog>;
}

export function ConfirmTask({ goal, step, close, reuse }) {
  const { goalBook: book } = useWorkbench();
  const write = useGoalWrite();
  const [title, setTitle] = useState(step.title);
  const normalize = s => s.normalize('NFKC').toLowerCase().replace(/\s+/g, '');
  const match = book.tasks.find(t => !t.completed && normalize(t.title) === normalize(title));
  return <Dialog title="确认新建待办" onClose={close}>
    <Form submit="确认创建并关联" footer={<Button onClick={close}>取消</Button>} onSave={async data => {
      await write({ action: 'createTask', id: goal.id, version: goal.version, stepId: step.id,
        title, description: data.get('description') }, '待办已创建并关联');
      close();
    }}>
      <p className="hint">将为「{goal.title}」创建一条未排期的待办。</p>
      <Field label="待办标题" required maxLength={300} name="title" value={title} onChange={e => setTitle(e.target.value)}/>
      <Field label="说明"><textarea rows={3} name="description" maxLength={20000} defaultValue={step.criterion}/></Field>
      {match && <p className="alert">已有同名待办「{match.title}」，请复用或修改标题。</p>}
      <Button onClick={reuse}><Link2 size={16}/>改用已有待办</Button>
    </Form>
  </Dialog>;
}

export function addToGoal(goal, stepId, taskId, title) {
  const steps = goal?.steps || [];
  if (stepId && !steps.some(s => s.id === stepId)) throw new Error('步骤已变化，请重新选择');
  return { id: goal?.id, version: goal?.version,
    steps: stepId ? steps.map(s => s.id === stepId ? { ...s, taskIds: [...s.taskIds, taskId] } : s)
      : [...steps, { title, taskIds: [taskId] }] };
}

export function AssignTask({ task, close }) {
  const { goalBook: book } = useWorkbench();
  const write = useGoalWrite();
  const choices = book.current.filter(p => !p.steps.some(s => s.taskIds.includes(task.id)));
  const [id, setId] = useState(choices[0]?.goal.id || '');
  const goal = choices.find(p => p.goal.id === id)?.goal;
  const [stepId, setStepId] = useState('');
  return <Dialog title="加入目标" onClose={close}>
    <Form submit="保存归属" footer={<Button onClick={close}>取消</Button>} onSave={async data => {
      if (id && !goal) throw new Error('目标已变化，请重新选择');
      await write({ ...addToGoal(goal, stepId, task.id, data.get('step')), title: goal?.title || data.get('title') }, '已加入目标');
      close();
    }}>
      <p className="hint">{titleOf(task)}</p>
      <Field label="这件事还能推进哪个目标？"><select value={id} onChange={e => { setId(e.target.value); setStepId(''); }}>
        {choices.map(p => <option key={p.goal.id} value={p.goal.id}>{p.goal.title}</option>)}
        <option value="">新建目标…</option>
      </select></Field>
      {!id && <Field required label="目标名称" name="title" maxLength={160}/>}
      {!!goal?.steps.length && <Field label="加入哪一步？"><select value={stepId} onChange={e => setStepId(e.target.value)}>
        <option value="">新增一步</option>
        {goal.steps.map((s, i) => <option key={s.id} value={s.id}>{i + 1}. {s.title}</option>)}
      </select></Field>}
      {!stepId && <Field required name="step" label="步骤名称" maxLength={300} defaultValue={titleOf(task)}/>}
    </Form>
  </Dialog>;
}
