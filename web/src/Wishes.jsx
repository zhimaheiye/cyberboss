import React, { useCallback, useEffect, useRef, useState } from 'react';
import { api, Button, Dialog, Field, Form, localDate, useWorkbench } from './shared';
import { AskAbout } from './PageAssistant';

const tags = { category: '分类', scene: '场景', device: '设备' };
const emptyFilters = { category: '', scene: '', device: '', minutes: '' };

function WishText({ wish }) {
  const labels = [wish.category, wish.scene, wish.device, wish.minutes && wish.minutes + ' 分钟'].filter(Boolean);
  return <div className="wish-text"><strong>{wish.title}</strong>
    {labels.length > 0 && <small>{labels.join(' · ')}</small>}
  </div>;
}

function Editor({ editor, close, change, data, focus, options }) {
  const { action, item = {} } = editor;
  const [title, submit] = {
    saveFocus: [item.id ? '调整生活重心' : '这段时间，想专注什么？', '保存重心'],
    saveWish: [item.id ? '编辑愿望' : '寄存愿望', item.id ? '保存' : '寄存'],
    deleteWish: ['删除愿望？', '确认删除'],
    endFocus: ['提前结束这段时间？', '结束并解锁'],
  }[action];
  async function save(form) {
    const fields = Object.fromEntries(form);
    if (action === 'saveWish') {
      fields.minutes = fields.minutes ? Number(fields.minutes) : null;
      fields.focusId = fields.focusId || (!item.locked ? item.focusId : null) || null;
    }
    await change(action, { id: item.id, ...fields });
    close();
  }
  return <Dialog title={title} onClose={close}>
    <Form onSave={save} submit={submit} footer={<Button onClick={close}>取消</Button>}>
      {action === 'saveFocus' && <>
        <Field label="生活重心" name="title" maxLength={200} placeholder="例如，准备月底的考试" required autoFocus defaultValue={item.title}/>
        <div className="wish-fields">
          <Field label="开始日期" type="date" name="start" required max={data.today} defaultValue={item.start || data.today}/>
          <Field label="结束日期（含当天）" type="date" name="end" required min={data.today} defaultValue={item.end}/>
        </div>
      </>}
      {action === 'saveWish' && <>
        <Field label="给自己的奖励" name="title" maxLength={200} required autoFocus placeholder="例如，去书店挑一本新书" defaultValue={item.title}/>
        {focus && <Field label="什么时候可以抽？">
          <select name="focusId" defaultValue={item.locked ? focus.id : ''}>
            <option value="">现在就可以</option>
            <option value={focus.id}>等「{focus.title}」结束后</option>
          </select>
        </Field>}
        <details open={!!(item.category || item.scene || item.device || item.minutes)}>
          <summary>分类、场景、设备与时长（选填）</summary>
          <div className="wish-fields">
            {Object.entries(tags).map(([key, label]) => <Field key={key} label={label}>
              <input name={key} maxLength={100} list={'wish-' + key} defaultValue={item[key]}/>
              <datalist id={'wish-' + key}>{options[key].map(value => <option key={value} value={value}/>)}</datalist>
            </Field>)}
            <Field label="预计分钟数" name="minutes" type="number" min="1" step="1" defaultValue={item.minutes ?? ''}/>
          </div>
        </details>
      </>}
      {action === 'endFocus' && <p>「{item.title}」会记入往期重心，留到这段时间结束的愿望将立即可以抽取。</p>}
      {action === 'deleteWish' && <p>将从寄存处删除「{item.title}」。</p>}
    </Form>
  </Dialog>;
}

export default function Wishes() {
  const { state, toast } = useWorkbench();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [editor, setEditor] = useState(null);
  const [filters, setFilters] = useState(emptyFilters);
  const [busy, setBusy] = useState(false);
  const writing = useRef(false), request = useRef(0);
  const load = useCallback(async () => {
    if (writing.current) return;
    const id = ++request.current;
    try {
      const next = await api('wishes');
      if (id === request.current) { setData(next); setError(''); }
    } catch (err) { if (id === request.current) setError(err.message); }
  }, []);
  useEffect(() => {
    if (editor) return;
    load();
    window.addEventListener('focus', load);
    return () => { request.current++; window.removeEventListener('focus', load); };
  }, [load, editor, state.pageRevisions?.wish]);
  useEffect(() => {
    if (editor || !data?.today || busy) return;
    const midnight = Date.parse(data.today + 'T00:00:00+08:00') + 86400000;
    const timer = setTimeout(load, Math.max(1000, midnight - Date.now() + 500));
    return () => clearTimeout(timer);
  }, [load, editor, data?.today, busy]);

  async function change(action, fields) {
    if (writing.current) throw new Error('正在保存，请稍候');
    writing.current = true;
    request.current++;
    setBusy(true);
    try {
      const next = await api('wishes', { action, revision: data.revision, ...fields });
      setData(next);
      setError('');
    } catch (err) {
      if (!editor) setError(err.message);
      throw err;
    } finally { writing.current = false; setBusy(false); }
  }
  if (!data) return error ? <div className="alert error">{error} <Button onClick={load}>重新加载</Button></div> : <p role="status">正在打开愿望寄存处…</p>;
  const focus = data.focuses.find(f => f.active);
  const history = data.focuses.filter(f => !f.active);
  const drawn = data.wishes.find(w => w.id === data.drawnId);
  const wishes = data.wishes.filter(w => !w.redeemedAt && w !== drawn);
  const rewards = data.wishes.filter(w => w.redeemedAt).sort((a,b) => b.redeemedAt.localeCompare(a.redeemedAt));
  const options = Object.fromEntries(Object.keys(tags).map(key => [key, [...new Set(wishes.map(w => w[key]).filter(Boolean))]]));
  const available = wishes.filter(w => !w.locked);
  const count = available.filter(w => Object.keys(tags).every(k => !filters[k] || w[k] === filters[k])
    && (!filters.minutes || w.minutes && w.minutes <= Number(filters.minutes))).length;
  const filtered = Object.values(filters).some(Boolean);
  function edit(action, item) {
    if (writing.current) return;
    request.current++;
    setEditor({ action, item });
  }
  async function resolve(action) {
    await change(action, { id: drawn.id });
    setFilters(emptyFilters);
    toast(action === 'redeem' ? '已记入兑现记录' : '愿望已放回');
  }

  return <div className="wish-page">
    {error && <div className="alert error" role="alert">{error} <Button onClick={load}>刷新记录</Button></div>}
    <section className="panel wish-focus">
      <div><h2>这段时间的生活重心</h2>
        {focus && <><strong>{focus.title}</strong><p>{focus.start} 至 {focus.end}（含当天）</p></>}
      </div>
      <div className="wish-actions">
        {focus ? <><Button onClick={() => edit('saveFocus', focus)}>调整</Button>
          <Button className="text-button" onClick={() => edit('endFocus', focus)}>提前结束</Button></>
          : <Button className="primary" onClick={() => edit('saveFocus')}>设定生活重心</Button>}
      </div>
    </section>
    <div className="wish-columns">
      <section className="panel wish-draw" aria-live="polite">
        <h2>{drawn ? '抽到了' : '奖励自己'}</h2>
        {drawn ? <>
          <WishText wish={drawn}/>
          <div className="wish-actions"><Button disabled={busy} className="primary" onClick={() => resolve('redeem')}>兑现这份奖励</Button>
            <Button disabled={busy} onClick={() => resolve('putBack')}>放回</Button></div>
        </> : <>
          <strong className="wish-count">{count} <small>个愿望可抽</small></strong>
          {available.length > 0 ? <>
            <details open={filtered || undefined} className="wish-filter">
              <summary>按条件抽取</summary>
              <div className="wish-fields">
                {Object.entries(tags).map(([key,label]) => <Field key={key} label={label}>
                  <select value={filters[key]} onChange={e => setFilters({ ...filters, [key]: e.target.value })}>
                    <option value="">不限</option>
                    {[...new Set([...options[key], filters[key]].filter(Boolean))].map(v => <option key={v}>{v}</option>)}
                  </select>
                </Field>)}
                <Field label="最多几分钟" type="number" min="1" placeholder="不限" value={filters.minutes}
                  onChange={e => setFilters({ ...filters, minutes: e.target.value })} hint="限时只抽已填时长的愿望"/>
              </div>
            </details>
            <div className="wish-actions"><Button className="primary" disabled={busy || !count}
              onClick={() => change('draw', { ...filters, minutes: filters.minutes ? Number(filters.minutes) : null })}>抽一个愿望</Button>
              {filtered && <Button className="text-button" onClick={() => setFilters(emptyFilters)}>清空条件</Button>}</div>
          </> : <p>{wishes.length ? '这些愿望留到了本期结束后。' : '先寄存一件想做的事。'}</p>}
        </>}
      </section>
      <section className="panel wish-list">
        <div className="wish-row"><h2>寄存中 · {wishes.length}</h2>
          <Button className="primary" disabled={busy} onClick={() => edit('saveWish')}>寄存愿望</Button></div>
        {!wishes.length && <p>想到喜欢的事，写一句话就能留下来。</p>}
        {wishes.map(w => <article key={w.id} className="wish-row">
          <div><WishText wish={w}/><small>{w.locked ? '本期结束后可抽' : '可抽取'}</small></div>
          <div className="wish-actions"><AskAbout id={w.id} title={w.title}/>
            <Button className="text-button" disabled={busy} onClick={() => edit('saveWish', w)}>编辑</Button>
            <Button className="text-button" disabled={busy} onClick={() => edit('deleteWish', w)}>删除</Button></div>
        </article>)}
      </section>
    </div>
    {!!rewards.length && <details className="panel"><summary>已兑现 · {rewards.length}</summary>
      {rewards.map(w => <div className="wish-row" key={w.id}><WishText wish={w}/><small>{localDate(w.redeemedAt)} 兑现</small></div>)}
    </details>}
    {!!history.length && <details className="panel"><summary>往期重心 · {history.length}</summary>
      {history.map(f => <div className="wish-row" key={f.id}><strong>{f.title}</strong>
        <small>{f.start} 至 {f.endedAt ? localDate(f.endedAt) + '（提前结束）' : f.end}</small></div>)}
    </details>}
    {editor && <Editor editor={editor} data={data} focus={focus} options={options} change={change} close={() => !writing.current && setEditor(null)}/>}
  </div>;
}
