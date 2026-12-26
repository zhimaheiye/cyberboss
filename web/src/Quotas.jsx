import React, {useEffect, useState} from 'react';
import {Gauge, LoaderCircle, LogIn, Plus, RefreshCw, Settings2, Trash2, X} from 'lucide-react';
import {api, Button, Dialog, Field, Form, fmt, useWorkbench} from './shared';

const percent = n => n > 0 && n < .1 ? '<0.1%' : Number(n.toFixed(1)) + '%';
const amount = w => w.unit ? w.count+' / '+w.total+' '+w.unit : percent(w.remaining);
const timeInput = value => value ? new Date(Date.parse(value)+8*3600000).toISOString().slice(0,16) : '';
const timeLabel = value => timeInput(value).replace('T',' ');
const blank = () => ({label:'', remaining:'', reset:''});
function countdown(at) {
  const mins = Math.max(1,Math.ceil((Date.parse(at)-Date.now())/60000));
  if (mins<60) return mins+' 分钟后';
  if (mins<1440) return Math.floor(mins/60)+' 小时 '+mins%60+' 分钟后';
  return fmt(at);
}

export function useQuotas(active=false, {silent=false}={}) {
  const {state,toast} = useWorkbench();
  const [data,setData] = useState(null), [error,setError] = useState('');
  function receive(next) {
    setData(prev=>prev && prev.revision>next.revision ? prev : next);
    setError('');
  }
  async function update(body) {
    const next = await api('quotas',body);
    receive(next);
    return next;
  }
  useEffect(()=>{
    let live = true;
    const read = ()=>api('quotas').then(next=>{ if(live) receive(next); }).catch(e=>{ if(live) setError(e.message); });
    read();
    const timer = setInterval(()=>{if(!document.hidden) read();}, 60000);
    return ()=>{live=false;clearInterval(timer);};
  },[state.quotaRevision]);
  useEffect(()=>{
    if (!active) return;
    const refresh = ()=>{
      if (!document.hidden) update({action:'refresh',onlyDue:true}).catch(e=>{
        if (silent) setError(e.message);
        else toast(e.message,true);
      });
    };
    refresh();
    const timer = setInterval(refresh,300000);
    document.addEventListener('visibilitychange',refresh);
    return ()=>{clearInterval(timer);document.removeEventListener('visibilitychange',refresh);};
  },[active,silent]);
  return {data,error,update};
}

export function QuotaPicker({selected,change}) {
  const {data,error} = useQuotas();
  const cards = data?.cards || [];
  const missing = selected.filter(id=>!cards.some(c=>c.id===id));
  return <div className="quota-picker" role="group" aria-label="引用 AI 额度">
    <strong>引用 AI 额度</strong>
    <small>可选多个账号。在工具箱的「AI 额度」中刷新账号或新建手动条目。</small>
    {error && <p role="alert">{error}</p>}
    {data && [...cards,...missing.map(id=>({id,name:'已断开的引用 · '+id.slice(-6)}))].map(c=>
      <label className="check" key={c.id}><input type="checkbox" checked={selected.includes(c.id)}
        onChange={e=>change(e.target.checked?[...selected,c.id]:selected.filter(id=>id!==c.id))}/>{c.name}</label>)}
  </div>;
}

function Editor({card,version,keySource,update,close,onConnect,onRemove}) {
  const manual = card.source==='manual', deepseek = card.source==='deepseek', ag = card.source==='antigravity';
  const [windows,setWindows] = useState(()=>card.windows?.map(w=>({...w,remaining:w.count ?? w.remaining,reset:timeInput(w.resetAt)})) || [{...blank(),label:'可用额度'}]);
  const change = (i,k,v)=>setWindows(old=>old.map((w,j)=>i===j?{...w,[k]:v}:w));
  async function save(fields) {
    await update({action:'save',id:card.id,version,name:fields.get('name'),expiresOn:fields.get('expiresOn'),
      key:fields.get('key'),clearKey:fields.has('clearKey'),
      windows:manual ? windows.map(w=>({...w,remaining:Number(w.remaining),total:Number(w.total)})) : undefined});
    close();
    if (deepseek) await update({action:'refresh',source:'deepseek'});
  }
  const remove = card.id && <Button className="text-button" onClick={async()=>{
    if (await onRemove(card)) close();
  }}>{ag?'删除账号':manual?'删除条目':'移除卡片'}</Button>;
  return <Dialog title={card.name || '新建手动额度'} onClose={close}>
    <Form onSave={save} footer={remove}>
      {ag && <div className="actions">
        <Button onClick={async()=>{await onConnect(); close();}}><LogIn size={15}/>重新授权</Button>
        <Button onClick={async()=>{await update({action:'antigravityToggle',id:card.id,enabled:card.enabled===false}); close();}}>{card.enabled===false?'启用账号':'停用账号'}</Button>
      </div>}
      <Field label={manual?'服务或账号名称':'显示别名'} name="name" defaultValue={card.alias || ''} required={manual} maxLength={100} placeholder={manual?'例如 设计助手 · 个人账号':'留空使用来源名称'}/>
      {deepseek && <>
        <Field label="DeepSeek 官方 API 密钥" name="key" type="password" autoComplete="new-password" maxLength={4096}
          placeholder={keySource?'留空沿用已有密钥':'或设置 DEEPSEEK_API_KEY'}
          hint="仅向官方余额接口查询。输入的密钥由 Windows 当前用户加密保存。"/>
        {keySource==='local' && <label className="check"><input type="checkbox" name="clearKey"/>清除本机密钥，回退到环境变量</label>}
        {keySource==='env' && <small>当前使用环境变量 DEEPSEEK_API_KEY。</small>}
      </>}
      <Field label={deepseek?'赠金到期日':'订阅到期日'} type="date" name="expiresOn" defaultValue={card.expiresOn || ''}
        hint={deepseek?'只用于赠金提醒，不影响充值余额。按北京时间当日零点计算。':
          '手填日期按北京时间当日零点计算。'+(card.subscriptionUntilStale
            ? '本机订阅记录 '+timeLabel(card.subscriptionUntil)+' 已滞后于当前有效订阅，当前未采用；留空显示未知，也可手填当期到期日。'
            : card.subscriptionUntil ? '留空采用本机订阅记录 '+timeLabel(card.subscriptionUntil)+'。' : '留空表示未知。')}/>
      {manual && <>
        {windows.map((w,i)=><div className="quota-window-edit" key={i}>
          <Field label="窗口名称" required maxLength={60} value={w.label} onChange={e=>change(i,'label',e.target.value)}/>
          <Field label="单位" placeholder="默认 %" maxLength={12} value={w.unit || ''} onChange={e=>change(i,'unit',e.target.value)}/>
          <Field label={w.unit?'剩余量':'剩余 %'} required type="number" min="0" max={w.unit?w.total:100} step="any" value={w.remaining} onChange={e=>change(i,'remaining',e.target.value)}/>
          {w.unit && <Field label="总量" required type="number" min="0" step="any" value={w.total ?? ''} onChange={e=>change(i,'total',e.target.value)}/>}
          <Field label="下次重置（北京时间，可留空）" type="datetime-local" value={w.reset} onChange={e=>change(i,'reset',e.target.value)}/>
          {windows.length>1 && <Button className="icon-button" aria-label="移除窗口" onClick={()=>setWindows(old=>old.filter((_,j)=>i!==j))}><X size={15}/></Button>}
        </div>)}
        <Button onClick={()=>setWindows(old=>[...old,blank()])} disabled={windows.length>=20}><Plus size={15}/>增加窗口</Button>
      </>}
    </Form>
  </Dialog>;
}

function Reading({card}) {
  const grant = card.source==='deepseek';
  return <>
    {card.status && <div className="quota-warning">{card.status}{card.observedAt?' · 以下为上次读数':''}</div>}
    {card.balances?.map(b=><div key={b.currency} className="quota-balance">
      <strong>{b.total} {b.currency}</strong><small>赠金 {b.granted}　充值 {b.paid}</small>
    </div>)}
    {card.windows.map((w,i)=><div className="quota-window" key={i}>
      <div><span>{w.label}</span><b>剩余 {amount(w)}</b></div>
      <progress value={w.remaining} max="100" aria-label={w.label+'剩余百分比'}/>
      <small>{w.resetAt ? timeLabel(w.resetAt)+' 重置'+(Date.parse(w.resetAt)>Date.now()?' · '+countdown(w.resetAt):'') : '重置时间未知'}{!card.status && !w.usable?' · 本组暂不可用':''}</small>
    </div>)}
    <div className="quota-expiry">{grant?'赠金':'订阅'}{card.expired?'已到期':'到期'} · {card.expiresOn || timeLabel(card.expiresAt) || '未知'}
      {card.expiresOn?'（手填）':card.subscriptionUntilStale?'（本机记录已滞后，可点设置手填）':card.subscriptionUntil?'（本机记录）':''}</div>
    {card.observedAt && <small>{['manual','custom'].includes(card.source)?'手动记录':'读取于'} {timeLabel(card.observedAt)}</small>}
  </>;
}

export function QuotaSummary({ids,data}) {
  if (!ids?.length || !data) return null;
  const item = data.cards.find(c=>ids.includes(c.id));
  if (!item) return <small>额度引用已断开</small>;
  const balance = item.balances?.[0];
  const value = balance ? balance.total+' '+balance.currency : item.windows.filter(w=>w.usable).slice(0,2).map(amount).join(' · ');
  return <small>{item.name} · {item.status || '剩余 '+value}{ids.length>1?' 等 '+ids.length+' 项':''}</small>;
}

export function ToolQuotas({ids}) {
  const {data,error,update} = useQuotas(true);
  if (!data) return <small>{error || '正在读取额度…'}</small>;
  const cards = data.cards.filter(c=>ids.includes(c.id));
  return <details className="quota-details" open>
    <summary>关联的 AI 额度 · {cards.length}</summary>
    {error && <p role="alert">{error}</p>}
    {cards.length<ids.length && <small>部分引用已断开，请刷新额度或编辑工具。</small>}
    <div className="quota-grid">{cards.map(c=><article key={c.id} className="quota-card" data-source={c.source}>
      <div className="quota-line"><strong>{c.name}</strong>
        {c.source!=='manual' && <Button className="icon-button" aria-label="刷新此来源" onClick={()=>update({action:'refresh',source:c.source})}><RefreshCw size={15}/></Button>}
      </div><Reading card={c}/>
    </article>)}</div>
  </details>;
}

export function QuotaTabs({open,change,quotas}) {
  const {toast} = useWorkbench();
  const {data,error,update} = quotas;
  const [editing,setEditing] = useState(null);
  const first = !error && data?.cards.find(c=>c.deadline);
  const refreshing = data?.refreshing || [];
  async function connectAntigravity() {
    try {
      await update({action:'antigravityConnect'});
      toast('已打开浏览器，请完成 Google 授权');
    } catch (e) { toast(e.message,true); }
  }
  async function removeCard(c) {
    const isAg = c.source === 'antigravity', isManual = c.source === 'manual';
    const prompt = isAg
      ? `删除账号「${c.name}」？`
      : isManual
        ? `删除手动额度「${c.name}」？`
        : `移除额度卡片「${c.name}」？（可在页面底部恢复显示）`;
    if (!window.confirm(prompt)) return false;
    try {
      await update({action:'remove',id:c.id,version:data.version});
      toast(isAg ? '已删除账号' : isManual ? '已删除条目' : '已移除卡片');
      return true;
    } catch (e) {
      if (/被引用|解除/.test(e.message || '')) {
        if (!window.confirm('此额度仍在资源中心或工具箱中被引用，是否同时解除关联并移除？')) return false;
        try {
          await update({action:'remove',id:c.id,version:data.version,forceUnbind:true});
          toast(isAg ? '已解除关联并删除账号' : isManual ? '已解除关联并删除条目' : '已解除关联并移除卡片');
          return true;
        } catch (err) { toast(err.message,true); return false; }
      }
      toast(e.message,true);
      return false;
    }
  }
  return <>
    <div className="quota-line quota-nav">
      <div className="quota-tabs">
        <Button aria-pressed={!open} onClick={()=>change(false)}>全部工具</Button>
        <Button aria-pressed={open} onClick={()=>change(true)}><Gauge size={16}/>AI 额度</Button>
      </div>
      {first && <Button className="text-button quota-pick" onClick={()=>change(true)}>优先用 {first.name} · {first.deadline.window && first.deadline.window+' 窗口 '}{countdown(first.deadline.at)}{first.deadline.reason}</Button>}
      {open && <div className="actions">
        <Button disabled={!!refreshing.length} onClick={()=>update({action:'refresh'})}>{refreshing.length ? <><LoaderCircle size={15} className="spin"/>正在刷新 {refreshing.length} 项</> : <><RefreshCw size={15}/>刷新全部</>}</Button>
        <Button onClick={connectAntigravity}><LogIn size={15}/>连接 Antigravity</Button>
        <Button className="primary" disabled={!data} onClick={()=>setEditing({source:'manual',version:data.version})}><Plus size={15}/>手动添加</Button>
      </div>}
    </div>
    {open && <>
      <p className="collection-caption">按可用额度最近的到期或重置时间排序 · 北京时间 · 此页打开时每 5 分钟刷新</p>
      {error && <p role="alert" className="alert error">{error}</p>}
      {!data && !error && <p>正在读取额度…</p>}
      <div className="quota-grid">{data?.cards.map(c=>
        <article key={c.id} className="quota-card" data-source={c.source}>
          <div className="quota-card-head">
            <div className="quota-card-title">
              <strong>{c.name}</strong>
              <small>{[({codex:'Codex',deepseek:'DeepSeek',antigravity:'Antigravity',gemini:'Gemini 网页',manual:'手动',custom:'Quota Deck · 手动'})[c.source],c.plan].filter(Boolean).join(' · ')}</small>
            </div>
            <div className="actions">
              {c.source!=='manual' && <Button disabled={refreshing.includes(c.source)} className="icon-button" title="刷新同一来源的所有账号" aria-label={'刷新 '+c.name} onClick={()=>update({action:'refresh',source:c.source})}><RefreshCw size={15} className={refreshing.includes(c.source)?'spin':''}/></Button>}
              <Button className="icon-button" title="额度设置" aria-label={'设置 '+c.name} onClick={()=>setEditing({...c,version:data.version})}><Settings2 size={16}/></Button>
              <Button className="icon-button" title={c.source==='antigravity'?'删除账号':c.source==='manual'?'删除条目':'移除卡片'} aria-label={'删除 '+c.name} onClick={()=>removeCard(c)}><Trash2 size={15}/></Button>
            </div>
          </div>
          <Reading card={c}/>
          {c.source==='deepseek' && !data.keySource && <Button onClick={()=>setEditing({...c,version:data.version})}>配置密钥</Button>}
          {c.source==='antigravity' && c.status && c.enabled!==false && <Button onClick={connectAntigravity}><LogIn size={15}/>重新授权</Button>}
        </article>)}
        {data?.notices.map(n=><article className="quota-card" key={n.source} data-source={n.source}>
          <strong>{n.source==='antigravity'?'Antigravity · 多账号':'Quota Deck · 手动'}</strong>
          <p>{n.message}</p>
          <div className="actions">
            {n.source==='antigravity' && <Button className="primary" onClick={connectAntigravity}><LogIn size={15}/>连接 Antigravity 账号</Button>}
            <Button onClick={()=>update({action:'refresh',source:n.source})}>重新读取</Button>
          </div>
        </article>)}
      </div>
      {data?.hiddenCards?.length > 0 && <div className="quota-hidden-bar">
        <small>已隐藏 {data.hiddenCards.length} 项额度：</small>
        {data.hiddenCards.map(h=><Button key={h.id} className="text-button" onClick={()=>update({action:'restore',id:h.id}).then(()=>toast(`已恢复「${h.name}」`)).catch(e=>toast(e.message,true))}>恢复 {h.name}</Button>)}
      </div>}
      {editing && <Editor card={editing} version={editing.version} update={update} keySource={data.keySource} onConnect={connectAntigravity} onRemove={removeCard} close={()=>setEditing(null)}/>}
    </>}
  </>;
}
