import React, { useEffect, useRef, useState } from 'react';
import { Archive, ArrowUpRight, Check, ChevronRight, GitBranch, Link2, ListFilter, Network, Pencil, Plus,
  RefreshCw, RotateCcw, Search, Sparkles, Target } from 'lucide-react';
import { Button, usePageFocus, useWorkbench } from './shared';
import { AssignTask, ConfirmTask, GoalEditor, StepLinks, useGoalWrite } from './GoalDialogs';
import { completionLabel, useTaskCompletion } from './taskCompletion';
import { priorities } from '../../src/shared/goal-priority';

function Decision({goal}) {
  if ((!goal.priority || goal.priority === 'unset') && !goal.rationale) return null;
  return <div className="goal-decision" data-priority={goal.priority}>
    <strong>{priorities[goal.priority || 'unset']}</strong>{goal.rationale}
  </div>;
}

function organizePrompt(goal) {
  return goal ? '把这个目标拆成有先后顺序、能判断完成的步骤，直接关联能用的已有待办和成果。告诉我下一步做什么，缺的待办先问我。'
    : '请按想达成的结果整理现有待办，直接建立或完善目标和步骤。找出能一起做、能复用成果的事项，让多个目标共用同一条待办。拿不准的留待整理，缺的待办先问我。';
}

export function GoalAI({ goal }) {
  const { assistWith } = useWorkbench();
  return <Button className="goal-ai" onClick={() => assistWith(goal?.id, goal?.title || '全部目标', 'goals', { text: organizePrompt(goal) })}>
    <Sparkles size={15}/>{goal ? 'AI 拆解目标' : 'AI 整理待办'}</Button>;
}

function ReadStatus() {
  const { goalBook: book } = useWorkbench();
  if (book.loading) return <p className="muted" role="status">正在读取目标和待办…</p>;
  if (!book.error) return null;
  return <div className="alert error" role="alert">{book.error} <Button onClick={book.reload}>重新读取</Button></div>;
}

export function GoalLinks({ task, editable = false, omitId }) {
  const { goalBook: book, openGraph } = useWorkbench();
  const [assign, setAssign] = useState(false);
  const links = (book.links.get(task.id) || []).filter(l => l.goal.id !== omitId);
  if (!editable && !links.length) return null;
  return <div className="goal-tags">
    {editable && <><strong>服务于</strong><ReadStatus/></>}
    {links.map(({ goal, step, index }) => <Button key={goal.id} className="goal-tag" title={goal.title + ' · ' + step.title}
      onClick={() => openGraph('goal:' + goal.id + '/' + step.id)}>
      {omitId ? <GitBranch size={13}/> : <Target size={13}/>}
      {omitId && '也推进 '}{goal.title}{editable && ' · ' + (index + 1) + '. ' + step.title}<ChevronRight size={13}/>
    </Button>)}
    {editable && !book.loading && !book.error && <Button className="text-button" onClick={() => setAssign(true)}><Plus size={14}/>加入目标</Button>}
    {assign && <AssignTask task={task} close={() => setAssign(false)}/>}
  </div>;
}

function ActionItem({ task, goalId, assignable = false }) {
  const { openTask } = useWorkbench();
  const { change } = useTaskCompletion();
  const [assign, setAssign] = useState(false);
  if (!task) return <div className="goal-item unavailable">待办已移除或不可见，可在编辑目标时解除关联</div>;
  return <div className={'goal-item' + (task.completed ? ' is-done' : '')}>
    <div className="goal-inline">
      <Button className="goal-check" onClick={() => change(task)} title={completionLabel(task)}
        aria-label={completionLabel(task) + ' · ' + task.title}><Check size={14}/></Button>
      <Button className="goal-item-title" onClick={() => openTask(task.id)}>{task.title}</Button>
      {task.completed ? <small>已完成</small> : task.due?.date && <small>{task.due.date}</small>}
      {assignable && <Button className="text-button" onClick={() => setAssign(true)}><Plus size={14}/>加入目标</Button>}
    </div>
    <GoalLinks task={task} omitId={goalId}/>
    {assign && <AssignTask task={task} close={() => setAssign(false)}/>}
  </div>;
}

function TaskSlice({ items, assignable }) {
  const [limit, setLimit] = useState(24);
  return <div className="goal-slice">
    {items.slice(0, limit).map(t => <ActionItem key={t.id} task={t} assignable={assignable}/>)}
    {items.length > limit && <Button className="text-button" onClick={() => setLimit(limit + 24)}>再看 {Math.min(24, items.length - limit)} 项</Button>}
  </div>;
}

function Progress({ plan }) {
  return <span className="goal-progress">
    <progress aria-label="已完成步骤" value={plan.done} max={plan.steps.length || 1}/>
    {plan.done} / {plan.steps.length} 步
  </span>;
}

function Path({ plan, stepId }) {
  const { goalBook: book, openGraph } = useWorkbench();
  const { goal, steps, next } = plan;
  const [editor, setEditor] = useState(null);
  const [creating, setCreating] = useState(null);
  const anchor = useRef(null);
  useEffect(() => {
    if (!stepId) return;
    const frame = requestAnimationFrame(() => anchor.current?.scrollIntoView({ block: 'center' }));
    return () => cancelAnimationFrame(frame);
  }, [stepId]);
  const write = useGoalWrite();
  function edit(step) { setEditor({ goal, step }); }
  return <section className="goal-path">
    <div className="goal-root">
      <div className="goal-top"><span><Target size={16}/>目标</span><Progress plan={plan}/></div>
      <h2>{goal.title}</h2>
      <Decision goal={goal}/>
      {goal.outcome && <p className="preserve-lines">{goal.outcome}</p>}
      <div className="goal-top">
        <span className="goal-next">{!steps.length ? '还没拆成步骤' : !next ? '关联待办已全部完成' :
          '下一步 · ' + (next.index + 1) + '. ' + next.title}</span>
        <div className="goal-tags">
          <GoalAI goal={goal}/>
          <Button onClick={() => edit()}><Pencil size={14}/>编辑目标与步骤</Button>
          <Button className="icon-button" title="归档目标，保留待办" aria-label="归档目标，保留待办" onClick={async () => {
            await write({ id: goal.id, version: goal.version, archived: true }, '目标已归档，待办保留');
            openGraph('goal:all');
          }}><Archive size={15}/></Button>
        </div>
      </div>
    </div>
    {!!steps.length && <ol className="goal-branches">
      {steps.map(s => <li className={s.done ? 'is-done' : s === next ? 'is-next' : ''} key={s.id}
        ref={s.id === stepId ? anchor : null} aria-current={s.id === stepId ? 'step' : undefined}>
        <div className="goal-step">
          <span className="goal-number">{s.done ? <Check size={15}/> : s.index + 1}</span>
          <div><h3>{s.title}</h3>{s.criterion && <p className="preserve-lines">{s.criterion}</p>}
            <Button className="text-button" onClick={() => edit(s)}><Link2 size={14}/>{s.taskIds.length ? '调整关联' : '关联已有待办'}</Button>
          </div>
        </div>
        <div className="goal-leaves">
          {s.taskIds.map(id => <ActionItem key={id} task={book.byId.get(id)} goalId={goal.id}/>)}
          {!s.taskIds.length && <div className="goal-proposal">
            <span>仅计划 · 还没有待办</span>
            <Button onClick={() => setCreating({ goal, step: s })}><Plus size={14}/>确认新建待办…</Button>
          </div>}
        </div>
      </li>)}
    </ol>}
    {!steps.length && <div className="goal-empty">
      <strong>从已有待办开始，或让 AI 排出实施步骤</strong>
      <p>每一步都可以关联多条待办，也可以直接复用已完成的成果。</p>
      <Button onClick={() => edit()}><Plus size={15}/>添加步骤</Button>
    </div>}
    {editor && (editor.step ? <StepLinks {...editor} close={() => setEditor(null)}/> :
      <GoalEditor goal={editor.goal} close={() => setEditor(null)}/>)}
    {creating && <ConfirmTask {...creating} close={() => setCreating(null)}
      reuse={() => { setEditor(creating); setCreating(null); }}/>}
  </section>;
}

function Archived() {
  const { goalBook: book } = useWorkbench();
  const write = useGoalWrite();
  if (!book.archived.length) return null;
  return <details className="goal-archived"><summary>已归档目标 · {book.archived.length}</summary>
    {book.archived.map(({ goal }) => <div key={goal.id} className="goal-top"><span>{goal.title}</span>
      <Button className="text-button" onClick={() => write({ id: goal.id, version: goal.version, archived: false }, '已恢复目标')}>
        <RotateCcw size={14}/>恢复</Button></div>)}</details>;
}

function Welcome({ create }) {
  return <div className="goal-empty">
    <Target size={30}/><h2>想把哪些事情一起推进？</h2>
    <p>可以让 AI 直接整理已有待办，也可以选「循环追问」，从一件想做的事聊起。<br/>新增待办前由你确认。</p>
    <div className="goal-tags"><GoalAI/><Button onClick={create}><Plus size={14}/>新建目标</Button></div>
  </div>;
}

function filterFor(query) {
  const q = query.trim().toLowerCase();
  return text => !q || text?.toLowerCase().includes(q);
}
function matches(plan, match, book) {
  return match(plan.goal.title) || match(plan.goal.outcome) || plan.steps.some(s =>
    match(s.title) || match(s.criterion) || s.taskIds.some(id => match(book.byId.get(id)?.title)));
}

export function GoalBoard({ query }) {
  const { goalBook: book, openGraph } = useWorkbench();
  const [create, setCreate] = useState(false);
  if (book.error || book.loading) return <ReadStatus/>;
  const match = filterFor(query);
  const plans = book.current.filter(p => matches(p, match, book));
  const searching = !!query.trim();
  const featured = searching ? book.tasks.filter(t => book.links.has(t.id) && match(t.title)) :
    book.shared.filter(t => !t.completed);
  const loose = book.loose.filter(t => match(t.title));
  const pending = plans.flatMap(({ goal, steps }) => steps.filter(s => !s.taskIds.length).map(step => ({ goal, step })));
  return <div className="goal-board">
    {book.current.length ? <div className="goal-top">
      <h2>{plans.length} 个目标</h2>
      <div className="goal-tags"><Button onClick={() => openGraph('map:all')}><Network size={15}/>查看目标图谱</Button>
        <GoalAI/><Button onClick={() => setCreate(true)}><Plus size={15}/>新建目标</Button></div>
    </div> : <Welcome create={() => setCreate(true)}/>}
    {!!featured.length && <section className="goal-common">
      <h3><GitBranch size={16}/>{searching ? '已归入目标的匹配待办' : '做一次，推进多个目标'} <small>{featured.length} 条</small></h3>
      <TaskSlice items={featured} assignable/>
    </section>}
    {!!pending.length && <details className="goal-pending">
      <summary>{pending.length} 个步骤还没有待办 · 关联已有或确认新建</summary>
      {pending.map(({goal, step}) => <Button key={step.id} className="text-button"
        onClick={() => openGraph('goal:' + goal.id + '/' + step.id)}>
        <span>{goal.title} · {step.index + 1}. {step.title}</span><ChevronRight size={15}/>
      </Button>)}
    </details>}
    <div className="goal-grid">{plans.map(p => {
      const { goal, next } = p;
      const action = next?.taskIds.map(id => book.byId.get(id)).find(t => t && !t.completed);
      return <article key={goal.id}>
        <div className="goal-top">
          <Button className="goal-title" onClick={() => openGraph('map:' + goal.id)}>{goal.title}<ArrowUpRight size={15}/></Button>
          <Progress plan={p}/>
        </div>
        {goal.outcome && <p className="line-clamp muted">{goal.outcome}</p>}
        <Decision goal={goal}/>
        <div className="goal-advance">
          <small>{goal.priority==='later' ? '暂放 · 保留原进度' : !p.steps.length ? '待拆解' : next ? '下一步 · ' + (next.index + 1) : '关联待办已全部完成'}</small>
          {next && <strong>{next.title}</strong>}
          {action ? featured.includes(action) ? <small>{searching ? '见上方匹配待办' : '共用待办'} · {action.title}</small> :
            <ActionItem task={action} goalId={goal.id}/> : next && <small>{next.taskIds.length ? '请核对不可见的待办' : '待关联或确认新建'}</small>}
        </div>
        <div className="goal-top"><GoalAI goal={goal}/><Button className="text-button" onClick={() => openGraph('goal:' + goal.id)}>
          全部步骤<ChevronRight size={14}/></Button></div>
      </article>;
    })}</div>
    {!plans.length && !loose.length && query && <p className="muted">没有匹配的目标或待办。</p>}
    {!!loose.length && <section className="goal-loose">
      <h3>待整理 <small>{loose.length} 条未归入目标的待办</small></h3>
      <TaskSlice items={loose} assignable/>
    </section>}
    <Archived/>
    {create && <GoalEditor close={() => setCreate(false)} saved={g => openGraph('goal:' + g.id)}/>}
  </div>;
}

export function GoalMap({ selection: path }) {
  const [selection, stepId] = path.split('/');
  const { goalBook: book, openGraph } = useWorkbench();
  const [create, setCreate] = useState(false);
  const [query, setQuery] = useState('');
  const shared = selection === 'shared', loose = selection === 'loose';
  const plan = shared || loose ? null : selection === 'all' ? book.current[0] : book.current.find(p => p.goal.id === selection);
  const choose = id => { setQuery(''); openGraph('goal:' + id); };
  usePageFocus(true, 'goals', plan?.goal.id, plan?.goal.title || '全部目标');
  if (book.error || book.loading) return <ReadStatus/>;
  const match = filterFor(query);
  const directory = book.current.filter(p => matches(p, match, book));
  const items = (shared ? book.shared : book.loose).filter(t => match(t.title));
  return <div className="goal-map">
    <aside className="goal-directory">
      <div className="goal-top"><h2>目标 · {book.current.length}</h2>
        <Button className="text-button" onClick={() => setCreate(true)}><Plus size={15}/>新建</Button>
        <Button className="icon-button" title="刷新目标" onClick={book.reload}><RefreshCw size={14}/></Button></div>
      <label className="rg-search"><Search size={15}/><input type="search" aria-label="查找目标或待办" placeholder="查找目标或待办"
        value={query} onChange={e => setQuery(e.target.value)}/></label>
      <div className="goal-list">
        <Button className={shared ? 'selected' : ''} onClick={() => choose('shared')}><GitBranch size={16}/>共用待办<small>{book.shared.length}</small></Button>
        <Button className={loose ? 'selected' : ''} onClick={() => choose('loose')}><ListFilter size={16}/>待整理<small>{book.loose.length}</small></Button>
        {directory.map(p => <Button key={p.goal.id} className={p === plan ? 'selected' : ''} onClick={() => choose(p.goal.id)}>
          <Target size={16}/><span>{p.goal.title}</span><small>{p.done}/{p.steps.length}</small></Button>)}
        {query && !directory.length && <p className="muted">未找到相关目标</p>}
      </div>
      <Archived/>
    </aside>
    <div className="goal-paper" key={selection}>
      {shared || loose ? <section className="goal-common">
        <h2>{shared ? '共用待办' : '待整理'}</h2>
        <p className="muted">{shared ? '每条待办只列一次。点目标名查看它在对应路径中的位置。' : '这些未完成待办还没有归入进行中的目标。'}</p>
        {items.length ? <TaskSlice items={items} assignable/> : <p className="muted">{query ? '没有匹配的待办' : '暂无事项'}</p>}
      </section> : plan ? <Path key={plan.goal.id} plan={plan} stepId={stepId}/> : !book.current.length || selection === 'all'
        ? <Welcome create={() => setCreate(true)}/> : <p>此目标已归档或不存在，请在目录里重新选择。</p>}
    </div>
    {create && <GoalEditor close={() => setCreate(false)} saved={g => choose(g.id)}/>}
  </div>;
}
