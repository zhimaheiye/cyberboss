import React, { useCallback, useEffect, useRef, useState } from 'react';
import { CalendarDays, CalendarRange, Check, History, Pencil, Plus } from 'lucide-react';
import { api, Button, Dialog, Empty, Field, Form, fmt, localDate, useWorkbench, usePageFocus } from './shared';
import { AskAbout } from './PageAssistant';

const units = { day: '天', week: '周', month: '月' };
function frequencyText({ unit, interval }) {
  return interval === 1 ? {day:'每天一次', week:'每周一次', month:'每月一次'}[unit] : '每 ' + interval + ' ' + units[unit] + '一次';
}
function periodText(period) {
  return period.start === period.end ? period.start : period.start + ' 至 ' + period.end;
}
function Status({ entry }) {
  const text = entry?.status === 'done' ? '已完成' : entry?.status === 'not_done' ? '未完成' : entry?.note ? '仅记心得' : '未记录';
  return <span className={'habit-status ' + (entry?.status || 'unmarked')}>{text}</span>;
}

function useHabitRead(route, revision) {
  const [result, setResult] = useState(null), [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const reload = useCallback(() => setAttempt(n => n + 1), []);
  useEffect(() => {
    const controller = new AbortController();
    setError('');
    api(route, undefined, {signal:controller.signal}).then(data => {
      if (!controller.signal.aborted) setResult({route, data});
    }).catch(err => { if (!controller.signal.aborted) setError(err.message); });
    return () => controller.abort();
  }, [route, revision, attempt]);
  return { data: result?.route === route ? result.data : null, error, reload };
}

function ReadError({ error, retry }) {
  return <div className="alert error" role="alert">{error} <Button onClick={retry}>重新读取</Button></div>;
}

function HabitSettings({ habit, close, saved }) {
  const requestId = useRef(null);
  const frequency = habit?.pendingFrequency || habit?.frequency || { unit:'day', interval:1 };
  const [unit, setUnit] = useState(frequency.unit), [interval, setIntervalValue] = useState(String(frequency.interval));
  return <Dialog title={habit ? '编辑习惯' : '新建习惯'} onClose={close}>
    <Form submit={habit ? '保存修改' : '创建习惯'} onSave={async fields => {
      const setup = { title:fields.get('title').trim(), description:fields.get('description'), frequency:{unit, interval:Number(interval)} };
      if (!setup.title) throw new Error('请填写习惯名称');
      if (!requestId.current) requestId.current = crypto.randomUUID();
      await saved('habits/save', { ...setup, ...(habit ? {id:habit.id, version:habit.version} : {requestId:requestId.current}) });
      close();
    }}>
      <Field label="习惯名称" name="title" defaultValue={habit?.title || ''} maxLength={120} required autoFocus/>
      <fieldset className="habit-frequency">
        <legend>打卡频率</legend>
        <div className="habit-frequency-fields">
          <span>每</span>
          <input type="number" value={interval} onChange={event => setIntervalValue(event.target.value)} aria-label="周期间隔" min="1" max="99" step="1" required/>
          <select value={unit} onChange={event => setUnit(event.target.value)} aria-label="周期单位">
            {Object.entries(units).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
          <span>一次</span>
        </div>
      </fieldset>
      {habit?.current && (unit !== habit.frequency.unit || Number(interval) !== habit.frequency.interval) &&
        <p className="hint">本期到 {habit.current.end}，新频率从下期起生效。</p>}
      <Field label="习惯说明（可选）">
        <textarea name="description" defaultValue={habit?.description || ''} rows={3} maxLength={2000}/>
      </Field>
    </Form>
    {habit && <div className="habit-settings-footer"><Button className="text-button" onClick={async () => {
      await saved('habits/save', {id:habit.id, version:habit.version, archived:!habit.archived});
      close();
    }}>{habit.archived ? '恢复到当前习惯' : '归档习惯'}</Button></div>}
  </Dialog>;
}

function EntryEditor({ habit, period, save, close }) {
  const [status, setStatus] = useState(period.entry?.status || '');
  const [note, setNote] = useState(period.entry?.note || '');
  return <Dialog title={habit.title} onClose={close}>
    <p className="habit-period"><CalendarDays size={15}/>{periodText(period)}</p>
    {habit.archived
      ? <><Status entry={period.entry}/>{period.entry?.note && <p className="habit-full-note">{period.entry.note}</p>}</>
      : <Form submit="保存记录" onSave={async () => {
        await save(habit, period, status || null, note);
        close();
      }}>
        <fieldset className="habit-state-select">
          <legend>完成情况</legend>
          {[['done','已完成'],['not_done','未完成'],['','不标记']].map(([value,label]) =>
            <label key={label}><input type="radio" name="status" checked={status === value} onChange={() => setStatus(value)}/>{label}</label>)}
        </fieldset>
        <Field label="心得与过程（可选）">
          <textarea rows={5} maxLength={6000} value={note} onChange={event => setNote(event.target.value)}/>
        </Field>
        {period.entry && <small>上次记录于 {fmt(period.entry.updatedAt)}。选择「不标记」可撤销完成状态。</small>}
      </Form>}
  </Dialog>;
}

function PeriodRow({ period, open, current, archived }) {
  return <li className="habit-history-row">
    <div className="habit-row-head"><strong>{current && '本期 · '}{periodText(period)}</strong><Status entry={period.entry}/></div>
    {period.entry?.note && <p className="habit-full-note">{period.entry.note}</p>}
    <div className="habit-row-actions">{period.entry && <small>记录于 {fmt(period.entry.updatedAt)}</small>}
      {!archived && <Button className="text-button" onClick={() => open(period)}>{period.entry ? '修改记录' : '填写记录'}</Button>}
    </div>
  </li>;
}

function HabitHistory({ habit, today, revision, open, close }) {
  const [pages, setPages] = useState([]), [date, setDate] = useState('');
  const active = useRef(false);
  useEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  const before = pages.at(-1) || '';
  const route = 'habits/history?' + new URLSearchParams({id:habit.id, before});
  const { data, error, reload } = useHabitRead(route, revision + ':' + today + ':' + habit.current?.start);
  return <Dialog title={habit.title + ' · 打卡记录'} onClose={close} wide>
    <div className="habit-journal">
      <div className="habit-date-search">
        <Field label="按日期查看"><input type="date" value={date} max={today} onChange={event => setDate(event.target.value)}/></Field>
        <Button disabled={!date || date > today} onClick={async () => {
          const period = await api('habits/period?' + new URLSearchParams({id:habit.id, date}));
          if (active.current) open(period);
        }}>查看该期</Button>
      </div>
      <ul className="habit-history">
        {!before && habit.current && <PeriodRow period={habit.current} open={open} current archived={habit.archived}/>}
        {data?.items.map(period => <PeriodRow key={period.start} period={period} open={open} archived={habit.archived}/>)}
      </ul>
      {error && <ReadError error={error} retry={reload}/>}
      {!data && !error && <p role="status">正在读取历史记录…</p>}
      {data && !data.items.length && !before && !habit.current && <Empty title="还没有打卡记录"/>}
      {(before || data?.next) && <nav className="actions" aria-label="打卡记录翻页">
        {before && <Button onClick={() => setPages(values => values.slice(0,-1))}>较新的周期</Button>}
        {data?.next && <Button onClick={() => setPages(values => [...values,data.next])}>更早的周期</Button>}
      </nav>}
    </div>
  </Dialog>;
}

function RangeEditor({ habit, today, revision, save, close }) {
  const [from, setFrom] = useState('');
  const [to, setTo] = useState(today);
  return <Dialog title={habit.title + ' · 批量补卡'} onClose={close}>
    <Form submit="保存打卡" onSave={async fields => {
      await save('habits/range', { id: habit.id, from, to, revision,
        status: fields.get('status') || null, onlyMissing: fields.has('onlyMissing') });
      close();
    }}>
      <div className="field-pair">
        <Field label="开始日期" type="date" required min={habit.firstStart} max={to || today}
          value={from} onChange={e => setFrom(e.target.value)}/>
        <Field label="结束日期" type="date" required min={from || habit.firstStart} max={today}
          value={to} onChange={e => setTo(e.target.value)}/>
      </div>
      <Field label="完成情况"><select name="status">
        <option value="done">已完成</option><option value="not_done">未完成</option>
      </select></Field>
      <label className="check"><input type="checkbox" name="onlyMissing"/>只补没有标记的周期</label>
      <p className="hint">包含起止两天所在的周期，每期只记一次。保留已有心得，跳过归档期间。{from && to && from <= to &&
        <strong> 将{from === to ? '记录当天' : '更新 ' + from + ' 至 ' + to}。</strong>}</p>
    </Form>
  </Dialog>;
}

function HabitCard({ habit, complete, write, settings, history, range }) {
  const period = habit.current;
  return <article className="habit-card">
    <div className="habit-card-heading"><h2>{habit.title}</h2>
      <div className="actions">
        <AskAbout id={habit.id} title={habit.title} label="让 AI 记录"/>
        <Button className="icon-button" title="编辑习惯" aria-label={'编辑习惯 · ' + habit.title} onClick={settings}><Pencil size={16}/></Button>
      </div>
    </div>
    <p className="habit-schedule">{frequencyText(habit.frequency)}{habit.pendingFrequency && ' · ' + habit.pendingFrequency.start + ' 起' + frequencyText(habit.pendingFrequency)}</p>
    {habit.description && <p className="habit-description">{habit.description}</p>}
    {!habit.archived && period && <div className="habit-current">
      <div className="habit-period"><CalendarDays size={15}/><span>{periodText(period)}</span><Status entry={period.entry}/></div>
      {period.entry?.note && <p className="habit-note-preview">{period.entry.note}</p>}
    </div>}
    <div className="habit-card-actions">
      {!habit.archived && period && <>
        {period.entry?.status !== 'done' && <Button className="primary" onClick={() => complete('done')}><Check size={16}/>打卡完成</Button>}
        {period.entry?.status !== 'not_done' && <Button onClick={() => complete('not_done')}>记为未完成</Button>}
        <Button className="text-button" onClick={() => write(period)}>{period.entry ? '修改记录' : '写心得'}</Button>
        <Button className="text-button" onClick={range}><CalendarRange size={15}/>批量补卡</Button>
      </>}
      <Button className="text-button" onClick={history}><History size={15}/>历史记录</Button>
    </div>
  </article>;
}

export default function Habits({ entry, onCloseEntry }) {
  const {state, toast} = useWorkbench();
  const [archived, setArchived] = useState(false), [settings, setSettings] = useState(null);
  const [batch, setBatch] = useState(null);
  usePageFocus(true, archived ? 'archived' : 'active');
  const [journalId, setJournalId] = useState(''), [editor, setEditor] = useState(null);
  const [changes, setChanges] = useState(0);
  const revision = [state.habitsRevision, changes].join(':');
  const { data, error, reload } = useHabitRead('habits', revision);
  const processedEntry = useRef(''), lastEntry = useRef(''), keepJournal = useRef(false);
  const entryId = entry?.id || '', entryStart = entry?.start || '';
  const habits = data?.habits;
  const journal = habits?.find(habit => habit.id === journalId);
  const currentEditorHabit = habits?.find(habit => habit.id === editor?.id);

  useEffect(() => {
    const visible = () => { if (!document.hidden) reload(); };
    const nextDay = Date.parse(localDate() + 'T00:00:00+08:00') + 86400000;
    const timer = setTimeout(reload, Math.max(100, nextDay - Date.now() + 100));
    document.addEventListener('visibilitychange', visible);
    return () => { clearTimeout(timer); document.removeEventListener('visibilitychange', visible); };
  }, [data?.today, reload]);

  useEffect(() => {
    const key = entryId ? entryId + ':' + entryStart : '';
    if (lastEntry.current !== key) {
      lastEntry.current = key;
      processedEntry.current = '';
      setEditor(null);
      setSettings(null);
      if (key || !keepJournal.current) setJournalId('');
      keepJournal.current = false;
    }
    if (!key || !habits || processedEntry.current === key) return;
    const habit = habits.find(item => item.id === entryId);
    if (!habit) { processedEntry.current = key; toast('没有找到这个习惯', true); onCloseEntry?.(); return; }
    setArchived(habit.archived);
    setJournalId(habit.id);
    if (!entryStart) { processedEntry.current = key; return; }
    const controller = new AbortController();
    api('habits/period?' + new URLSearchParams({id:habit.id, date:entryStart}), undefined, {signal:controller.signal}).then(period => {
      if (!controller.signal.aborted) { processedEntry.current = key; setEditor({id:habit.id, period}); }
    }).catch(err => {
      if (!controller.signal.aborted) { processedEntry.current = key; toast(err.message, true); keepJournal.current = true; onCloseEntry?.(); }
    });
    return () => controller.abort();
  }, [entryId, entryStart, habits, onCloseEntry, toast]);

  function closeJournal() { setJournalId(''); if (entry) onCloseEntry?.(); }
  function closeEditor() {
    setEditor(null);
    if (entryStart) { keepJournal.current = true; onCloseEntry?.(); }
  }
  async function save(route, body) {
    let result;
    try { result = await api(route, body); }
    finally { setChanges(value => value + 1); }
    if (route === 'habits/range') {
      toast('已更新 ' + result.changed + ' 期，未变 ' + result.unchanged + ' 期' +
        (result.paused ? '，跳过归档 ' + result.paused + ' 期' : ''));
      return;
    }
    if (route === 'habits/save' && (!body.id || body.archived === false)) setArchived(false);
    toast(route === 'habits/checkin' ? '打卡记录已保存' : '习惯已保存');
  }
  function savePeriod(habit, period, status, note) {
    return save('habits/checkin', {id:habit.id, start:period.start, status, note, version:period.version});
  }
  const shown = (habits || []).filter(habit => habit.archived === archived);
  return <div className="collection-view habits-view">
    <div className="collection-bar">
      <div className="segmented" role="group" aria-label="习惯范围">
        {[[false,'当前习惯'],[true,'已归档']].map(([value,label]) => <button type="button" key={label} aria-pressed={archived === value}
          className={archived === value ? 'selected' : ''} onClick={() => setArchived(value)}>{label}</button>)}
      </div>
      <Button className="primary collection-create" onClick={() => setSettings({})}><Plus size={16}/>新建习惯</Button>
    </div>
    {error && <ReadError error={error} retry={reload}/>}
    {!data && !error && <p role="status">正在读取习惯…</p>}
    {data && !shown.length && <Empty title={archived ? '没有归档的习惯' : '还没有习惯'}>{archived ? '归档后的习惯可以在这里查看记录或恢复。' : '新建一个习惯，选择打卡频率。'}</Empty>}
    <div className="habit-grid">{shown.map(habit => <HabitCard key={habit.id} habit={habit}
      settings={() => setSettings({habit})} history={() => setJournalId(habit.id)}
      range={() => setBatch({ habit, today: data.today, revision: data.revision })}
      write={period => setEditor({id:habit.id, period})}
      complete={async status => {
        if (localDate() > habit.current.end) { reload(); throw new Error('已经进入下一个周期，正在更新本期记录。'); }
        await savePeriod(habit, habit.current, status, habit.current.entry?.note || '');
      }}/>)}</div>
    {settings && <HabitSettings habit={settings.habit} saved={save} close={() => setSettings(null)}/>}
    {batch && <RangeEditor {...batch} save={save} close={() => setBatch(null)}/>}
    {journal && <HabitHistory key={journal.id} habit={journal} today={data.today} revision={revision}
      open={period => setEditor({id:journal.id, period})} close={closeJournal}/>}
    {editor && currentEditorHabit && <EntryEditor key={editor.id + ':' + editor.period.start} habit={currentEditorHabit}
      period={editor.period} save={savePeriod} close={closeEditor}/>}
  </div>;
}
