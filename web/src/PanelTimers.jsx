import React, { useRef, useState } from 'react';
import { BatteryCharging, Check, Pencil, Timer, X } from 'lucide-react';
import { api, Button, Dialog, Field, Form, useWorkbench } from './shared';
import { clockNow, dateTime, minute, recoveryAt, remaining, spendRecovery, timestamp, when } from './panel-time';
import TimerPriorityList from './TimerPriorityList';

function CountdownFields({ item }) {
  const [relative, setRelative] = useState(!item.end);
  const [hours, setHours] = useState(6);
  const [minutes, setMinutes] = useState(0);
  return <>
    <div className="segmented">
      <Button className={relative ? 'selected' : ''} onClick={() => setRelative(true)}>从现在起</Button>
      <Button className={!relative ? 'selected' : ''} onClick={() => setRelative(false)}>指定结束时间</Button>
    </div>
    {relative ? <>
      <div className="field-pair">
        <Field label="小时" name="hours" type="number" min="0" max="87600" value={hours} onChange={e => setHours(e.target.value)}/>
        <Field label="分钟" name="minutes" type="number" min="0" max="59" value={minutes} onChange={e => setMinutes(e.target.value)}/>
      </div>
      <div className="actions">{[30, 60, 180, 360, 1440].map(duration =>
        <Button key={duration} onClick={() => { setHours(Math.floor(duration / 60)); setMinutes(duration % 60); }}>
          {duration < 60 ? '30 分钟' : duration / 60 + ' 小时'}
        </Button>)}</div>
    </> : <Field label="结束时间（北京时间）" name="end" type="datetime-local" step="1" required
      defaultValue={dateTime(item.end ?? Date.now() + 360 * minute)}/>}
  </>;
}

function RecoveryFields({ item, initial }) {
  return <>
    <div className="field-pair">
      <Field label="当前值" name="value" type="number" required min="0" max="1000000" defaultValue={initial?.value}/>
      <Field label="上限" name="cap" type="number" required min="1" max="1000000" defaultValue={item.cap}/>
    </div>
    <div className="field-pair">
      <Field label="恢复间隔（分钟）" name="interval" type="number" required min="1" max="10080" defaultValue={item.interval ?? 5}/>
      <Field label="每次恢复量" name="amount" type="number" required min="1" max="1000000" defaultValue={item.amount ?? 1}/>
    </div>
    <Field label="离下一次恢复还有多少秒（选填）" name="seconds" type="number" min="1"
      placeholder="例如 2 分 30 秒填 150" hint={initial ? '只修改名称时保留原有计时。校准数值时，留空会从保存时起算一个完整间隔。' : '留空会从保存时起算一个完整间隔。'}/>
  </>;
}

function readRecovery(fields, item, initial) {
  const value = Number(fields.get('value'));
  const cap = Number(fields.get('cap'));
  const amount = Number(fields.get('amount'));
  const interval = Number(fields.get('interval'));
  const seconds = Number(fields.get('seconds'));
  if (seconds > interval * 60) throw new Error('距离下次恢复的秒数超过了恢复间隔');
  if (initial && !seconds && value === initial.value && cap === item.cap && amount === item.amount && interval === item.interval) {
    return item;
  }
  return { ...item, value, cap, amount, interval, base: clockNow(), delay: seconds ? seconds * 1000 : interval * minute };
}

export function TimerEditor({ item, close }) {
  const { refresh, toast } = useWorkbench();
  const isMeter = item.kind === 'recovery';
  const isCheck = item.kind === 'check';
  const [initial] = useState(() => isMeter && item.revision ? recoveryAt(item, Date.now()) : null);
  const [removing, setRemoving] = useState(false);
  const lastSave = useRef(null);
  async function save(fields) {
    const title = fields.get('title').trim();
    if (!title) throw new Error('请填写名称');
    // Reuse the original absolute time when retrying a lost save response.
    const signature = JSON.stringify([...fields]);
    if (lastSave.current?.signature !== signature) {
      let next;
      if (isCheck) {
        next = { id: item.id, kind: 'check' };
      } else if (isMeter) {
        next = readRecovery(fields, item, initial);
      } else {
        const now = clockNow();
        const end = fields.has('end') ? timestamp(fields.get('end'))
          : now + (Number(fields.get('hours')) * 60 + Number(fields.get('minutes'))) * minute;
        if (!(end > now) && end !== item.end) throw new Error('请选择未来的结束时间或填写时长');
        next = { ...item, end };
      }
      lastSave.current = { signature, item: { ...next, title } };
    }
    await api('panel', { action: 'save', item: lastSave.current.item, revision: item.revision ?? 0 });
    await refresh();
    close();
    if (isCheck && !item.revision) toast('已加入持续关注');
  }
  const label = isCheck ? '单次勾选' : isMeter ? '定时恢复' : '倒计时';
  return <Dialog title={(item.revision ? '编辑' : '添加') + label} onClose={close}>
    <Form onSave={save} submit={item.revision ? '保存' : isCheck ? '加入持续关注' : '开始计时'}>
      <Field label="名称" name="title" defaultValue={item.title} required maxLength={120} autoFocus
        placeholder={isCheck ? '例如 确认软件更新完成' : isMeter ? '例如 游戏体力' : '例如 活动结束'}/>
      {!isCheck && (isMeter ? <RecoveryFields item={item} initial={initial}/> : <CountdownFields item={item}/>)}
    </Form>
    {isCheck && item.history?.length > 0 && <details>
      <summary>勾选记录 · {item.history.length}</summary>
      {item.history.slice().reverse().map((event, index) => <p key={index}>
        {dateTime(event.at).replace('T', ' ')} · {event.by === 'agent' ? 'AI' : '手动'}{event.completed ? '勾选完成' : '恢复'}
      </p>)}
    </details>}
    {item.revision && <div className="actions panel-remove">
      {removing ? <><Button onClick={async () => {
        await api('panel', { action: 'remove', item: { id: item.id }, revision: item.revision });
        await refresh();
        close();
      }}>确认移除「{item.title}」</Button><Button onClick={() => setRemoving(false)}>取消</Button></>
        : <Button className="text-button" onClick={() => setRemoving(true)}><X size={14}/>{isCheck ? '移除卡片' : '移除计时'}</Button>}
    </div>}
  </Dialog>;
}

function Recovery({ item, now, edit, deadlines }) {
  const [forecast, setForecast] = useState('');
  const [spending, setSpending] = useState(null);
  const deduction = useRef(null);
  const { refresh } = useWorkbench();
  const { value, next, fullAt } = recoveryAt(item, now);
  const at = timestamp(forecast);
  async function spend(fields) {
    const cost = Number(fields.get('cost'));
    if (deduction.current?.cost !== cost) {
      deduction.current = { cost, item: spendRecovery(spending, cost, clockNow()) };
    }
    await api('panel', { action: 'save', revision: spending.revision, item: deduction.current.item });
    await refresh();
    setSpending(null);
  }
  return <article className="panel-meter">
    <div className="meter-title">
      <BatteryCharging size={17}/><strong>{item.title}</strong>
      <Button disabled={!value} onClick={() => { deduction.current = null; setSpending(item); }}>记消耗</Button>
      <Button className="text-button" onClick={() => edit(item)}>校准 / 编辑</Button>
    </div>
    <div className="meter-value">
      <b>{value} <small>/ {item.cap}</small></b>
      <small>{next ? remaining(next - now) + ' 后 +' + Math.min(item.amount, item.cap - value) : '已满'}</small>
    </div>
    <progress aria-label={item.title + '恢复进度'} max={item.cap} value={Math.min(value, item.cap)}/>
    <div className="meter-value">
      <small>每 {item.interval} 分钟 +{item.amount}</small>
      {next && <strong>{when(fullAt, now, true)} 回满</strong>}
    </div>
    <details>
      <summary>查看指定时间的数值</summary>
      <div className="actions">
        {[1, 3, 6].map(hours => <Button key={hours} onClick={() => setForecast(dateTime(Date.now() + hours * 60 * minute))}>{hours} 小时后</Button>)}
      </div>
      {deadlines.length > 0 && <select aria-label="按活动结束时间预估" value=""
        onChange={e => setForecast(e.target.value)}>
        <option value="" disabled>选择一个活动的结束时间</option>
        {deadlines.map(timer => <option key={timer.id} value={dateTime(timer.end)}>
          {timer.title} · {when(timer.end, now, true)}
        </option>)}
      </select>}
      <input type="datetime-local" aria-label={item.title + '预计时间（北京时间）'} step="1" value={forecast}
        min={dateTime(item.base)} onChange={e => setForecast(e.target.value)}/>
      {Number.isFinite(at) && <p role="status">{at < item.base ? '请选择本次校准之后的时间'
        : '预计 ' + recoveryAt(item, at).value + ' / ' + item.cap}</p>}
    </details>
    {spending && <Dialog title={'记消耗 · ' + spending.title} onClose={() => setSpending(null)}>
      <Form submit="扣除" onSave={spend}>
        <Field label={'消耗量（当前 ' + value + '）'} name="cost" type="number" required min="1" autoFocus/>
      </Form>
    </Dialog>}
  </article>;
}

function SingleCheck({ item, now, edit }) {
  const { refresh, toast } = useWorkbench();
  const { id, title, kind, revision, completed } = item;
  const last = item.history.at(-1);
  async function toggle() {
    try {
      await api('panel', { action: 'save', revision, item: { id, kind, title, completed: !completed } });
      toast(completed ? '已恢复到持续关注' : '已完成，可在列表下方恢复');
    } finally {
      await refresh();
    }
  }
  return <div className={'panel-check' + (completed ? ' completed' : '')}>
    <Button className="task-check" role="checkbox" aria-checked={completed} aria-label={title}
      title={completed ? '恢复到持续关注' : '勾选完成'} onClick={toggle}><Check size={14}/></Button>
    <div>
      <strong>{title}</strong>
      <small>{completed ? when(last.at, now) + (last.by === 'agent' ? ' AI 勾选完成' : ' 手动完成')
        : when(item.createdAt, now) + ' 添加'}</small>
    </div>
    {completed && <Button className="text-button" onClick={toggle}>恢复</Button>}
    <Button className="icon-button" aria-label={'编辑 · ' + title} onClick={() => edit(item)}><Pencil size={15}/></Button>
  </div>;
}

function CompletedChecks({ items, now, edit }) {
  const [expanded, setExpanded] = useState(false);
  const done = React.useMemo(() => items.filter(item => item.kind === 'check' && item.completed)
    .sort((a, b) => b.history.at(-1).at - a.history.at(-1).at), [items]);
  if (!done.length) return null;
  return <details onToggle={event => setExpanded(event.currentTarget.open)}>
    <summary>已完成的单次勾选 · {done.length}</summary>
    {expanded && done.map(item => <SingleCheck key={item.id} item={item} now={now} edit={edit}/>)}
  </details>;
}

export function PanelTimers({ items, now, edit }) {
  const cards = items.filter(item => item.kind === 'countdown' ? item.end > now : !item.completed);
  const timers = items.filter(item => item.kind === 'countdown').sort((a, b) => a.end - b.end);
  const active = timers.filter(item => item.end > now);
  const expired = timers.filter(item => item.end <= now);
  return <aside className="panel-timers" aria-label="持续关注">
    <TimerPriorityList items={cards}>{item => item.kind === 'check'
      ? <SingleCheck item={item} now={now} edit={edit}/>
      : item.kind === 'recovery'
      ? <Recovery item={item} now={now} edit={edit} deadlines={active}/>
      : <button className="panel-countdown" onClick={() => edit(item)}>
          <Timer size={16}/><span>{item.title}<small>{when(item.end, now, true)} 结束</small></span>
          <strong>{remaining(item.end - now)}</strong>
        </button>}
    </TimerPriorityList>
    <CompletedChecks items={items} now={now} edit={edit}/>
    {expired.length > 0 && <details><summary>已结束的倒计时 · {expired.length}</summary>
      {expired.reverse().map(item => <button key={item.id} className="panel-countdown" onClick={() => edit(item)}>
        <Pencil size={14}/><span>{item.title}</span><small>{when(item.end, now)}</small>
      </button>)}
    </details>}
  </aside>;
}
