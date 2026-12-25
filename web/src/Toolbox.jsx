import React, { useEffect, useRef, useState } from 'react';
import { Plus, Search, Wrench, Network, ArrowLeft, Pencil } from 'lucide-react';
import { useWorkbench, tool, Button, Dialog, Form, Field, Empty, Badge } from './shared';
import { Connections } from './Search';
import { LinkText } from './LocalLinks';
import ToolEntry from './ToolEntry';
import {useQuotas, QuotaTabs, QuotaPicker, ToolQuotas, QuotaSummary} from './Quotas';
import { AskAbout } from './PageAssistant';
import { ToolResourceLinks } from './Resources';
import { toolValidity, validityLabel, units } from '../../src/shared/tool-validity';
const availability = { unknown: '尚未确认', available: '可用', limited: '有限制', unavailable: '不可用' };
export function ToolEditor({ item, close, onSaved }) {
  const {toast,refresh}=useWorkbench();
  const [quotaIds,setQuotaIds]=useState(item.quotaIds || []);
  const [mode,setMode]=useState(item.validity?.mode || '');
  const [start,setStart]=useState(item.validity?.start || '');
  const [expiry,setExpiry]=useState(item.validity?.expiresOn || '');
  const [count,setCount]=useState(String(item.validity?.count || 1));
  const [unit,setUnit]=useState(item.validity?.unit || 'month');
  const rule = mode === 'fixed' ? {mode, expiresOn:expiry} : mode === 'duration' ? {mode,start,count:Number(count),unit} : null;
  let preview;
  if (mode === 'duration' && start && count) {
    try { preview = '到期日：' + toolValidity(rule).expiresOn; } catch (error) { preview = error.message; }
  }
  return <Dialog title={item.id?'编辑工具':'添加工具'} onClose={close} wide><Form onSave={async fields=>{
    const saved = await tool('cb_toolbox',{action:'save',tool:{...item,title:fields.get('title'),description:fields.get('description'),
      whenToUse:fields.get('whenToUse'),constraints:fields.get('constraints'),locator:fields.get('locator'),quotaIds,
      tags:fields.get('tags'),aliases:fields.get('aliases'),availability:fields.get('availability'),archived:item.archived||false,validity:toolValidity(rule)}});
    close();onSaved?.(saved);await refresh();toast('工具已保存');
  }}>
    <Field label="工具名称" name="title" defaultValue={item.title||''} required maxLength={200}/>
    <Field label="能做什么"><textarea name="description" defaultValue={item.description||''} rows={4} maxLength={20000}/></Field>
    <Field label="什么时候可能用得上"><textarea name="whenToUse" defaultValue={item.whenToUse||''} rows={3} maxLength={6000}/></Field>
    <Field label="限制、费用或使用前提"><textarea name="constraints" defaultValue={item.constraints||''} rows={3} maxLength={6000}/></Field>
    <Field label="入口、路径或调用方式" name="locator" defaultValue={item.locator||''} maxLength={2000}/>
    <div className="field-pair"><Field label="标签（逗号分隔）" name="tags" defaultValue={(item.tags||[]).join('，')}/><Field label="别名" name="aliases" defaultValue={(item.aliases||[]).join('，')}/></div>
    <Field label="可用状态"><select name="availability" defaultValue={item.availability||'unknown'}>{Object.entries(availability).map(([id,label])=><option key={id} value={id}>{label}</option>)}</select></Field>
    <Field label="有效期"><select value={mode} onChange={e=>setMode(e.target.value)}>
      <option value="">未设置</option><option value="fixed">指定到期日</option><option value="duration">按开始日期和时长计算</option>
    </select></Field>
    {mode === 'fixed' && <Field label="到期日"><input type="date" required value={expiry} onChange={e=>setExpiry(e.target.value)}/></Field>}
    {mode === 'duration' && <>
      <Field label="开始日期"><input type="date" required value={start} onChange={e=>setStart(e.target.value)}/></Field>
      <div className="field-pair"><Field label="时长"><input type="number" min="1" step="1" required value={count} onChange={e=>setCount(e.target.value)}/></Field>
        <Field label="单位"><select value={unit} onChange={e=>setUnit(e.target.value)}>{Object.entries(units).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></Field></div>
      {preview && <output aria-live="polite">{preview}</output>}
    </>}
    {mode && <small>到期日当天起显示为已到期，按北京时间计算。</small>}
    <QuotaPicker selected={quotaIds} change={setQuotaIds}/>
  </Form></Dialog>;
}
export function ToolDetails({item, close, onSaved, originTask, onReturnToTask, onLeave = close}) {
  const {ask, toast, refresh, openGraph} = useWorkbench();
  const [editing,setEditing] = useState(false);
  const ref = 'tool:' + encodeURIComponent(item.id);
  if (editing) return <ToolEditor item={item} close={()=>setEditing(false)} onSaved={onSaved}/>;
  function discuss() {
    const prompt = originTask
      ? `关于待办「${originTask.title}」（task:${encodeURIComponent(originTask.id)}），请结合「${item.title}」（${ref}）的说明，看看怎样用这个工具推进这件事。`
      : `我想用「${item.title}」（${ref}）来做一件事。请先读取这个工具的说明。\n`;
    onLeave(); ask(prompt);
  }
  return <Dialog title={item.title} onClose={close} wide>
    {originTask && onReturnToTask && <Button className="text-button tool-return" onClick={onReturnToTask}><ArrowLeft size={14}/>返回待办「{originTask.title}」</Button>}
    <div className="tool-detail-meta"><Badge>{item.archived ? '已归档' : availability[item.availability]}</Badge>
      {item.tags.map(tag=><span key={tag} className="collection-tag">{tag}</span>)}</div>
    {item.validity && <p><strong>有效期</strong>　{validityLabel(item.validity)}
      {item.validity.mode === 'duration' && <small>（{item.validity.start} 起，{item.validity.count} {units[item.validity.unit]}）</small>}</p>}
    <div className="actions tool-use-actions"><ToolEntry item={item}/><Button onClick={discuss}>{originTask ? '和 Agent 讨论这项待办' : '用这个工具聊聊'}</Button></div>
    {!!item.quotaIds?.length && <ToolQuotas ids={item.quotaIds}/>}
    <ToolResourceLinks toolId={item.id} onLeave={onLeave}/>
    {item.description && <p className="source-text"><LinkText text={item.description}/></p>}
    {[['适用场景',item.whenToUse],['限制与前提',item.constraints]].filter(([,value])=>value).map(([label,value])=><div key={label}><h3>{label}</h3><p className="source-text"><LinkText text={value}/></p></div>)}
    <Connections sourceRef={ref} title={item.title} onChat={onLeave}/>
    {(item.locator || item.aliases.length > 0) && <details className="tool-reference"><summary>{item.locator && item.aliases.length ? '入口与别名' : item.locator ? '查看完整入口' : '别名'}</summary>
      {item.locator && <p className="source-text"><LinkText text={item.locator}/></p>}
      {item.aliases.length > 0 && <p>别名 · {item.aliases.join('、')}</p>}
    </details>}
    <div className="actions">
      <Button onClick={()=>{onLeave();openGraph(ref);}}><Network size={15}/>在图谱中查看</Button>
      <Button onClick={()=>setEditing(true)}><Pencil size={14}/>编辑工具</Button>
      <Button className="text-button" onClick={async()=>{
        await tool('cb_toolbox',{action:'save',tool:{...item,archived:!item.archived}});
        close();await refresh();toast(item.archived?'已恢复工具':'已归档工具');
      }}>{item.archived?'恢复工具':'归档工具'}</Button>
    </div>
  </Dialog>;
}

export default function Toolbox() {
  const { state, openTool } = useWorkbench();
  const [showQuotas,setShowQuotas]=useState(false);
  const quotas=useQuotas(showQuotas);
  const [tag,setTag]=useState('');
  const [query, setQuery] = useState(''), [archived, setArchived] = useState(false), [result, setResult] = useState(null), [error, setError] = useState('');
  const [activeQuery,setActiveQuery]=useState(''), [loading,setLoading]=useState(true);
  const requests=useRef(0);
  const [editing, setEditing] = useState(null);
  async function load(offset = 0) {
    const request=++requests.current;
    setLoading(true);setError('');
    try {
      const next=await tool('cb_toolbox',{action:'list',query:activeQuery,tag,includeArchived:archived,offset});
      if (requests.current===request) setResult(old=>({...next,items:offset?[...(old?.items||[]),...next.items]:next.items}));
    } catch (e) {
      if(requests.current===request)setError(e.message);
    } finally {
      if(requests.current===request)setLoading(false);
    }
  }
  useEffect(()=>{void load();return ()=>{requests.current++;};},[state.toolboxRevision,activeQuery,archived,tag]);
  return <div className="collection-view">
    <QuotaTabs open={showQuotas} change={setShowQuotas} quotas={quotas}/>
    {!showQuotas && <>
    <div className="collection-bar"><form className="collection-search" onSubmit={e=>{
      e.preventDefault();const q=query.trim();if(q===activeQuery)void load();else setActiveQuery(q);
    }}><div className="search-input"><Search size={16}/><input type="search" value={query} onChange={e=>setQuery(e.target.value)} placeholder="搜索名称、用途或别名" aria-label="搜索工具"/></div><button className="secondary">查找</button></form>
      <select aria-label="按标签筛选" value={tag} onChange={e=>setTag(e.target.value)}><option value="">所有标签</option>{result?.tags?.map(t=><option key={t} value={t}>{t}</option>)}</select>
      <label className="check"><input type="checkbox" checked={archived} onChange={e=>setArchived(e.target.checked)}/>包含归档</label>
      <Button className="primary collection-create" onClick={()=>setEditing({})}><Plus size={16}/>添加工具</Button>
    </div>
    {error && <p role="alert" className="alert error">{error}</p>}
    <p className="collection-caption" role="status">{loading?'正在读取工具…':result ? `${result.total} 个工具${result.nextOffset!=null ? ` · 已显示 ${result.items.length} 个` : ''}` : ''}</p>
    {result?.items.length>0 && <ul className="collection-list" aria-label="工具" aria-busy={loading}>{result.items.map(item=><li className="collection-row" key={item.id}>
      <span className="collection-symbol tool-symbol" aria-hidden="true"><Wrench size={17}/></span>
      <div className="collection-main"><h3><Button className="collection-title" onClick={()=>openTool(item.id)}>{item.title}</Button></h3>
        {item.description && <p className="collection-preview"><LinkText text={item.description}/></p>}
        {item.tags.length>0 && <div className="collection-tags">{item.tags.map(t=><span key={t} className="collection-tag">{t}</span>)}</div>}
      </div>
      <div className="collection-aside"><span className="availability-label" data-state={item.archived?'archived':item.availability}>{item.archived?'已归档':availability[item.availability]}</span>
        {item.validity && <small>{validityLabel(item.validity)}</small>}
        <QuotaSummary ids={item.quotaIds} data={quotas.data}/>
        <div className="actions"><ToolEntry item={item}/><AskAbout id={item.id} title={item.title}/></div>
      </div>
    </li>)}</ul>}
    {!loading && result && !result.items.length && <Empty title={activeQuery||tag?'没有匹配的工具':'工具箱里还没有工具'}>{activeQuery||tag?'可以调整关键词或标签。':'用「添加工具」记录常用的软件、网站或方法。'}</Empty>}
    {result?.nextOffset!=null && <Button className="collection-more secondary" disabled={loading} onClick={()=>load(result.nextOffset)}>继续浏览工具</Button>}
    {editing && <ToolEditor item={editing} close={() => setEditing(null)} onSaved={() => load()}/>}
    </>}
  </div>;
}
