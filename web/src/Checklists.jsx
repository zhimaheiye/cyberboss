import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft, Check, ChevronRight, GripHorizontal, ListChecks, Pencil, Plus, RotateCcw, Sparkles, X } from 'lucide-react';
import { Button, Field, Form, tool, useWorkbench } from './shared';
import { LinkText } from './LocalLinks';
import PageAssistant from './PageAssistant';

const invoke = input => tool('cb_checklists', input);
const unfinished = item => item?.run && item.run.checked.length < item.steps.length;

function Editor({ draft, save, remove, back }) {
  const [confirm, setConfirm] = useState(false);
  return <Form submit={draft.id ? '保存修改' : '保存并开始'} onSave={fields => save({
    action: 'save', id: draft.id, version: draft.version, title: fields.get('title'),
    steps: fields.get('steps').split('\n'),
  })} footer={<Button className="text-button" onClick={back}>取消</Button>}>
    <Field label="清单名称" name="title" defaultValue={draft.title} placeholder="例如 出门前" required maxLength={100} autoFocus/>
    <Field label="步骤" hint="每行一步。可直接粘贴 Markdown 清单，用 [[清单名]] 打开另一份清单。">
      <textarea name="steps" defaultValue={draft.steps?.join('\n')} rows={8} required
        placeholder={'带上钥匙\n检查门窗\n拿好要寄的包裹'}/>
    </Field>
    {draft.id && (confirm ? <div className="actions">
      <span>删除模板和本轮进度？</span>
      <Button onClick={() => setConfirm(false)}>保留</Button>
      <Button className="text-button checklist-danger" onClick={() => remove(draft)}>确认删除</Button>
    </div> : <Button className="text-button checklist-danger" onClick={() => setConfirm(true)}>删除模板</Button>)}
  </Form>;
}

function StepText({ text, follow }) {
  return text.split(/(\[\[[^\]\n]+\]\])/g).map((part, i) => {
    if (!part.startsWith('[[') || !part.endsWith(']]')) return <LinkText key={i} text={part}/>;
    const [name, alias] = part.slice(2, -2).split('|');
    return <Button key={i} className="checklist-link" onClick={() => follow(name.trim())}>{alias || name}</Button>;
  });
}

function Run({ item, change, follow, finish }) {
  const { run, steps } = item;
  const count = run.checked.length;
  const complete = count === steps.length;
  const [confirm, setConfirm] = useState(false);
  const { toast } = useWorkbench();
  return <>
    <div className="checklist-progress">
      <progress max={steps.length} value={count} aria-label="本次进度"/>
      <small role="status">{complete ? '全部完成' : count + ' / ' + steps.length}</small>
    </div>
    <ul className="checklist-steps">
      {steps.map((text, i) => {
        const done = run.checked.includes(i + 1);
        return <li key={i} className={done ? 'is-checked' : ''} onClick={event => {
          if (!event.target.closest('a,button,input')) event.currentTarget.querySelector('input').click();
        }}>
          <input type="checkbox" aria-label={text} checked={done} onChange={event => {
            setConfirm(false);
            change('mark', { numbers: [i + 1], checked: event.target.checked }).catch(error => toast(error.message, true));
          }}/>
          <span><StepText text={text} follow={follow}/></span>
        </li>;
      })}
    </ul>
    <div className="checklist-footer">
      {confirm ? <>
        <small>清空本次勾选？</small>
        <Button className="text-button" onClick={() => setConfirm(false)}>取消</Button>
        <Button onClick={() => change('restart')}>重新开始</Button>
      </> : <>
        <Button className="text-button" disabled={!count} onClick={() => complete ? change('restart') : setConfirm(true)}>
          <RotateCcw size={14}/>{complete ? '再来一次' : '重新开始'}
        </Button>
        <Button className={complete ? 'primary' : 'secondary'} onClick={finish}>
          {complete && <Check size={15}/>}{complete ? '完成并收起' : '结束本次'}
        </Button>
      </>}
    </div>
  </>;
}

function Library({ items, start, edit, create }) {
  const [query, setQuery] = useState('');
  const visible = items.filter(item => item.title.toLowerCase().includes(query.trim().toLowerCase()));
  return <>
    {items.length > 5 && <input type="search" aria-label="查找清单" placeholder="查找清单" value={query} onChange={e => setQuery(e.target.value)}/>}
    {!items.length && <p className="checklist-empty">把常做的事写成几步，做完一项勾一项。下次打开，从第一步开始。</p>}
    {!visible.length && !!items.length && <small>没找到匹配的清单</small>}
    {visible.map(item => <div className="checklist-row" key={item.id}>
      <Button className="checklist-pick" onClick={() => start(item.id)}>
        <span>{item.title}</span><small>{unfinished(item) ? '继续 · ' + item.run.checked.length + '/' + item.steps.length : item.steps.length + ' 步'}</small>
        <ChevronRight size={15}/>
      </Button>
      <Button className="icon-button" aria-label={'编辑 ' + item.title} onClick={() => edit(item)}><Pencil size={15}/></Button>
    </div>)}
    <Button className="primary" onClick={create}><Plus size={16}/>新建清单</Button>
  </>;
}

export default function Checklists({ request }) {
  const { state, toast, openNote } = useWorkbench();
  const [open, setOpen] = useState(false), [id, setId] = useState('');
  const [items, setItems] = useState(null), [error, setError] = useState('');
  const [draft, setDraft] = useState(null), [ai, setAI] = useState(false);
  const [position, setPosition] = useState(null);
  const panel = useRef(null), drag = useRef(null), sequence = useRef(0);
  const lastAI = useRef(state.checklistOpen?.key);
  const item = items?.find(row => row.id === id && row.run);
  const load = useCallback(async () => {
    const ticket = ++sequence.current;
    try {
      const next = await invoke({ action: 'list' });
      if (ticket === sequence.current) { setItems(next); setError(''); }
    } catch (err) {
      if (ticket === sequence.current) setError(err.message);
    }
  }, []);
  useEffect(() => { if (open) void load(); }, [open, state.checklistRevision, load]);
  const start = useCallback(async id => {
    const next = await invoke({ action: 'start', id });
    setId(next.id); setAI(false); setOpen(true);
    await load();
  }, [load]);
  useEffect(() => {
    if (request) void start(request.id).catch(err => toast(err.message, true));
  }, [request, start, toast]);
  useEffect(() => {
    const signal = state.checklistOpen;
    if (!signal || lastAI.current === signal.key) return;
    lastAI.current = signal.key;
    setId(signal.id); setOpen(true); void load();
  }, [state.checklistOpen, load]);
  const resume = !!draft || !!unfinished(item);
  const toggle = useCallback(() => {
    if (!open && !resume) setId('');
    setOpen(visible => !visible);
  }, [open, resume]);
  useEffect(() => {
    const shortcut = event => {
      if (event.repeat || event.defaultPrevented || event.isComposing || document.querySelector('dialog[open]')) return;
      if (event.key === 'Escape' && open) setOpen(false);
      if (event.altKey && event.shiftKey && event.code === 'KeyL') {
        event.preventDefault();
        toggle();
      }
    };
    window.addEventListener('keydown', shortcut);
    return () => window.removeEventListener('keydown', shortcut);
  }, [open, toggle]);
  useEffect(() => {
    if (!ai) panel.current?.querySelector('.checklist-body')?.scrollTo(0, 0);
  }, [item?.run.token, draft, ai]);
  function back() {
    if (draft) setDraft(null);
    else { setId(''); setAI(false); }
  }
  async function save(input) {
    const saved = await invoke(input);
    setDraft(null); setId(saved.run ? saved.id : ''); await load();
  }
  async function change(action, args) {
    if (action === 'mark') {
      sequence.current++;
      setItems(rows => rows.map(row => {
        if (row.run?.token !== item.run.token) return row;
        const checked = new Set(row.run.checked);
        for (const n of args.numbers) args.checked ? checked.add(n) : checked.delete(n);
        return { ...row, run: { ...row.run, checked: [...checked] } };
      }));
    }
    try {
      await invoke({ action, id: item.id, token: item.run.token, ...args });
    } finally {
      await load();
    }
  }
  async function finish() {
    await change('finish');
    setId(''); setOpen(false); setAI(false);
  }
  function follow(name) {
    const target = items.find(row => row.title === name);
    return target ? start(target.id) : openNote(name.replace(/\.md$/i, '') + '.md');
  }
  const title = draft ? draft.id ? '编辑清单' : '新建清单' : item?.title || '清单革命';
  return <>
    <Button className={'checklist-entry ' + (open ? 'primary' : 'secondary')} onClick={toggle}
      aria-label="清单革命" aria-keyshortcuts="Alt+Shift+L" aria-expanded={open} title="清单革命 · Alt + Shift + L">
      <ListChecks size={17}/><span>清单{!open && unfinished(item) && ' · ' + item.run.checked.length + '/' + item.steps.length}</span>
    </Button>
    {createPortal(<aside hidden={!open} className="checklist-dock" aria-label="清单革命" ref={panel}
      style={position ? { '--dock-x': position.x + 'px', '--dock-y': position.y + 'px' } : undefined}>
      <div className="checklist-heading">
        {(draft || item) && <Button className="icon-button" aria-label="返回" onClick={back}><ArrowLeft size={17}/></Button>}
        <div className="checklist-handle" title="拖动清单" onPointerDown={e => {
          if (e.button !== 0) return;
          const rect = panel.current.getBoundingClientRect();
          drag.current = { x: e.clientX - rect.left, y: e.clientY - rect.top };
          e.currentTarget.setPointerCapture(e.pointerId);
        }} onPointerMove={e => {
          if (!drag.current || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
          setPosition({ x: e.clientX - drag.current.x, y: e.clientY - drag.current.y });
        }} onLostPointerCapture={() => { drag.current = null; }}>
          <GripHorizontal size={15}/><h2 title={title}>{title}</h2>
        </div>
        {!draft && <Button className={(item ? 'icon-button' : 'text-button') + (ai ? ' is-active' : '')} aria-label="让 AI 管理清单" title="让 AI 管理清单"
          aria-expanded={ai} onClick={() => setAI(value => !value)}><Sparkles size={16}/>{!item && '让 AI 整理'}</Button>}
        {item && !draft && <Button className="icon-button" aria-label="编辑清单" onClick={() => setDraft(item)}><Pencil size={15}/></Button>}
        <Button className="icon-button" title="收起清单" aria-label="收起清单" onClick={toggle}><X size={17}/></Button>
      </div>
      <div className="checklist-body">
        <PageAssistant page="checklists" open={open && ai && !draft} focus={{ targetId:item?.id, section:item?.run.token }}/>
        {error && <p className="alert error">{error} <Button onClick={load}>重新读取</Button></p>}
        {draft ? <Editor draft={draft} save={save} remove={row => save({ action:'remove', id:row.id, version:row.version })} back={back}/>
          : item ? <Run key={item.run.token} item={item} change={change} follow={follow} finish={finish}/>
          : items ? <Library items={items} start={start} edit={setDraft} create={() => setDraft({})}/>
          : !error && <small>正在读取清单…</small>}
      </div>
    </aside>, document.body)}
  </>;
}
