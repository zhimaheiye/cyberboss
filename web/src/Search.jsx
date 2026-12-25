import React, { useEffect, useRef, useState } from 'react';
import { Search, Link2, Plus } from 'lucide-react';
import { useWorkbench, tool, Button, Dialog, Field, Form, Empty, Badge, fmt, titleOf } from './shared';
import { LinkText } from './LocalLinks';
import ToolEntry from './ToolEntry';
import { validityLabel } from '../../src/shared/tool-validity';
export const sourceNames = { task: '待办', tool: '工具', resource:'个人资源', job: '托管事项', event: '时间线事件', chat: '对话与提醒', note: '笔记',
  'start-guide':'拖延速查', habit: '习惯打卡', 'decision-matrix': '决策加权', panel: '持续关注', checklist: '清单革命',
  decision: '决策分支', reference: '参考笔记', run: '执行摘要', skill: '任务技能', 'task-event': '任务状态记录', answer: '答案句库', favorite: '答案收藏', breathing: '呼吸记录' };

export function SourceViewer({ sourceRef, close, onNavigate, standalone = false }) {
  const { openSource } = useWorkbench(), [doc, setDoc] = useState(null), [error, setError] = useState('');
  useEffect(() => { let alive = true; setDoc(null); setError(''); tool('cb_recall', { action: 'read', ref: sourceRef }).then(d => { if (alive) setDoc(d); }).catch(e => { if (alive) setError(e.message); }); return () => { alive = false; }; }, [sourceRef]);
  return <Dialog title={doc?.title || '读取原记录'} onClose={close} wide>{!doc && !error && <p role="status">正在读取原文…</p>}{error && <p className="alert error">{error}</p>}{doc && <>
    <div className="section-heading"><Badge>{sourceNames[doc.source]}</Badge><small>{fmt(doc.date)}</small></div>
    <div className="source-text"><LinkText text={doc.text}/></div>{doc.nextOffset !== null && <Button onClick={async () => {
      const next = await tool('cb_recall', { action: 'read', ref: sourceRef, offset: doc.nextOffset });
      if (next.hash !== doc.hash) throw new Error('原文已更新，请关闭后重新打开');
      setDoc({ ...next, text: doc.text + next.text });
    }}>继续读取</Button>}
    {!standalone&&<div className="actions"><Button onClick={async () => {
      const inPlace = ['task','tool','note'].includes(doc.source);
      if (!inPlace) onNavigate?.();
      await openSource(doc); close();
    }}>打开这条记录</Button></div>}
    <Connections sourceRef={doc.ref} title={doc.title} onChat={() => { close(); onNavigate?.(); }}/>
  </>}</Dialog>;
}
export function SearchDialog({ close, choose, initialQuery = '', initialSource = '', onNavigate, savedState, onRemember, lockedSource }) {
  const {openSource, tasks, taskLoading}=useWorkbench();
  const [query, setQuery] = useState(savedState?.query || initialQuery), [source, setSource] = useState(lockedSource || savedState?.source || initialSource), [archived, setArchived] = useState(savedState?.archived || false);
  const [result, setResult] = useState(savedState?.result || null), [viewing, setViewing] = useState(null), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const [lastQuery, setLastQuery] = useState(savedState?.lastQuery || null);
  const [toolChoices, setToolChoices] = useState(null);
  const sequence = useRef(0);
  const isPicker = !!choose;
  useEffect(() => {
    if (!isPicker || source !== 'tool') return;
    let here = true;
    setToolChoices(null);
    tool('cb_toolbox',{action:'list', includeArchived:archived}).then(data => {
      if (here) setToolChoices(data.items);
    }).catch(e => { if (here) {setToolChoices([]);setError(e.message);} });
    return () => { here = false; };
  }, [isPicker, source, archived]);
  function resetResults() {
    sequence.current++;setBusy(false);setResult(null);setLastQuery(null);setError('');
  }
  useEffect(()=>{onRemember?.({query,source,archived,result,lastQuery});},[query,source,archived,result,lastQuery,onRemember]);
  async function search(offset = 0) {
    const request = ++sequence.current;
    setBusy(true); setError('');
    const args = offset ? lastQuery : { action: 'search', query, ...(source ? { sources: [source] } : {}), includeArchived: archived };
    try {
      const next = await tool('cb_recall', { ...args, offset });
      if (request !== sequence.current) return;
      setResult(previous => ({ ...next, items: offset ? [...previous.items, ...next.items] : next.items })); setLastQuery(args);
    } catch (e) { if (request === sequence.current) setError(e.message); } finally { if (request === sequence.current) setBusy(false); }
  }
  const choosingTask = choose && source === 'task', choosingTool = choose && source === 'tool';
  const needle = query.trim().toLocaleLowerCase();
  const choices = choosingTask ? tasks.filter(task => !task.completed).map(task => ({id:task.id, title:titleOf(task), hint:task.due?.date}))
    : choosingTool ? (toolChoices || []).map(item => ({id:item.id,title:item.title,hint:item.archived?'已归档':''})) : [];
  const visibleChoices = choices.filter(item => item.title.toLocaleLowerCase().includes(needle)).slice(0, 12);
  return <Dialog title={lockedSource === 'task' ? '选择关联待办' : choose ? '查找要关联的内容' : '搜索整个工作台'} onClose={close} wide><form className="filter-bar" onSubmit={e => { e.preventDefault(); if (!busy) void search(); }}>
    <div className="search-input"><Search size={17}/><input autoFocus aria-label="检索内容" value={query} onChange={e => setQuery(e.target.value)} placeholder="描述你想解决的事，或输入关键词…" maxLength={2000} required/></div>
    {!lockedSource && <select aria-label="来源" value={source} onChange={e => {setSource(e.target.value);resetResults();}}><option value="">所有来源</option>{Object.entries(sourceNames).map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select>}
    <button disabled={busy}>{busy ? '检索中…' : '搜索'}</button>
  </form>
    {!choosingTask && <label className="check">
      <input type="checkbox" checked={archived} onChange={e => {setArchived(e.target.checked);resetResults();}} />
      包含归档 / 停用内容
    </label>}
    {error && <p className="alert error">{error}</p>}{result && <><p className="hint">{result.mode === 'hybrid' ? '关键词 + 向量' : '关键词'} · {result.total} 条结果</p>
      {result.warnings.map((warning, i) => <p className="hint" key={i}>{warning}</p>)}<div className="search-results">{result.items.map((item, i) => <article className="panel" key={`${item.ref}:${i}`}>
        <div className="section-heading"><Badge>{sourceNames[item.source]}</Badge><small>{item.completed && '已完成 · '}{fmt(item.date)}</small></div><h3>{item.title}</h3><p className="source-excerpt">{item.snippet}</p>
        {item.matchedTerms.length > 0 && <small>匹配：{item.matchedTerms.join('、')}</small>}<div className="actions"><Button onClick={() => setViewing(item.ref)}>查看原文</Button>{choose ? <Button onClick={() => choose(item)}><Link2 size={15}/>关联这条</Button> : <Button onClick={async()=>{await openSource(item);close();onNavigate?.();}}>打开这条记录</Button>}</div>
      </article>)}</div>{!result.items.length && <Empty title="没有找到匹配内容">可以换一种描述，或使用工具的能力、用途和别名搜索。</Empty>}
      {result.nextOffset !== null && <Button disabled={busy} onClick={() => search(result.nextOffset)}>更多结果</Button>}</>}
    {!result && !busy && (choosingTask || choosingTool ? <div className="task-choice-list">{visibleChoices.map(item => <Button key={item.id} onClick={() =>
      choose({source, id:item.id, title:item.title, ref:source+':'+encodeURIComponent(item.id)})}>{item.title}<small>{item.hint}</small></Button>)}
      {!visibleChoices.length && !error && <p className="hint">{(choosingTask ? taskLoading : toolChoices === null) ? '正在读取…' : '可以输入关键词搜索全部记录。'}</p>}</div>
      : <p className="hint">搜索现有待办、工具、事件、对话、笔记及其他工作台内容。结果可继续读取原文。</p>)}
    {viewing && <SourceViewer sourceRef={viewing} close={() => setViewing(null)} onNavigate={() => { close(); onNavigate?.(); }}/>}
  </Dialog>;
}

const pastStates = new Set(['completed', 'archived', 'missing']);
const endpointLabels = { completed: '已完成', archived: '已归档', missing: '不在当前来源中', unavailable: '暂时无法读取' };
const decisionLabels = { suggested: 'AI 关联建议', confirmed: '已确认关联', dismissed: '已忽略' };

function ConnectionCard({ link, sourceRef, onRead, onReview, onRecheck }) {
  const { openTask, openTool } = useWorkbench();
  const forward = sourceRef === link.fromRef;
  const otherRef = forward ? link.toRef : link.fromRef;
  const otherTitle = link.relatedTitle || (forward ? link.toTitle : link.fromTitle);
  const kind = otherRef.split(':', 1)[0];
  const ownState = forward ? link.fromState : link.toState;
  const otherState = forward ? link.toState : link.fromState;
  const bothCurrent = ownState === 'available' && otherState === 'available';
  const canReview = [ownState, otherState].every(state => state === 'available' || state === 'completed');
  const notes = [ownState && endpointLabels[ownState] && '本记录' + endpointLabels[ownState],
    otherState && endpointLabels[otherState] && '关联记录' + endpointLabels[otherState]].filter(Boolean);
  if (bothCurrent && link.stale) notes.push('原内容已更新，关联依据待核对');
  const readable = otherState !== 'missing' && otherState !== 'unavailable';
  const directEntry = link.relatedTool && bothCurrent && link.status === 'confirmed' && link.relatedTool.availability !== 'unavailable';
  function openRecord() {
    if (kind === 'task' || kind === 'tool') {
      const id = decodeURIComponent(otherRef.slice(kind.length + 1));
      return kind === 'task' ? openTask(id, {fromRef:sourceRef}) : openTool(id, {fromRef:sourceRef});
    }
    return onRead(otherRef);
  }
  return <article className="connection-card">
    <div className="section-heading"><strong>{otherTitle}</strong><Badge>{decisionLabels[link.status]}</Badge></div>
    {notes.length > 0 && <small>{notes.join(' · ')}</small>}
    <p className="preserve-lines">{link.reason}</p>
    <div className="actions">
      {link.relatedTool?.validity && <small>{validityLabel(link.relatedTool.validity)}</small>}
      {directEntry && <ToolEntry item={link.relatedTool}/>}
      {readable && <Button onClick={openRecord}>{kind === 'task' ? '打开待办' : kind === 'tool' ? '工具详情' : '查看原文'}</Button>}
      {link.status === 'suggested' && canReview && !link.stale && <Button onClick={() => onReview(link, 'confirmed')}>确认关联</Button>}
      {canReview && link.stale && link.status !== 'dismissed' && <Button onClick={() => onRecheck({ref:otherRef, title:otherTitle, reason:link.reason, version:link.version})}>核对依据</Button>}
    </div>
    <details className="connection-history"><summary>关联记录与管理</summary>
      <small>{fmt(link.updatedAt)} · {link.proposedBy === 'agent' ? 'Agent 提出' : '你建立的关联'}</small>
      {link.status !== 'dismissed' && <Button className="text-button" onClick={() => onReview(link, 'dismissed')}>忽略关联</Button>}
      {link.history?.map((entry, index) =>
      <p key={index}><small>{fmt(entry.at)} · {entry.actor === 'agent' ? 'Agent' : '你'} · {{ suggested:'提出建议', confirmed:'确认关联', dismissed:'忽略关联' }[entry.status]}</small>
        {entry.reason && <span>{entry.reason}</span>}</p>)}</details>
  </article>;
}

export function Connections({ sourceRef, title, onChat }) {
  const { state, ask, toast } = useWorkbench(), [data, setData] = useState(null), [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0), [reading, setReading] = useState(false);
  const [searching, setSearching] = useState(false), [candidate, setCandidate] = useState(null), [viewing, setViewing] = useState(null);
  const reload = () => setAttempt(value => value + 1);
  useEffect(() => {
    let alive = true;
    setReading(true); setError('');
    tool('cb_toolbox', { action:'related', ref:sourceRef }).then(result => {
      if (alive) setData({sourceRef, links:result.links});
    }).catch(e => { if (alive) setError(e.message); }).finally(() => { if (alive) setReading(false); });
    return () => { alive = false; };
  }, [sourceRef, state.toolboxRevision, state.taskRevision, state.noteRevision, attempt]);

  const links = data?.sourceRef === sourceRef ? data.links : [];
  const current = [], suggested = [], historical = [], dismissed = [];
  for (const link of links) {
    if (link.status === 'dismissed') dismissed.push(link);
    else if (pastStates.has(link.fromState) || pastStates.has(link.toState)) historical.push(link);
    else if (link.status === 'suggested') suggested.push(link);
    else current.push(link);
  }
  const preferred = sourceRef.startsWith('task:') ? 'tool:' : sourceRef.startsWith('tool:') ? 'task:' : null;
  const preferredFirst = link => preferred && (link.fromRef === sourceRef ? link.toRef : link.fromRef).startsWith(preferred) ? 1 : 0;
  if (preferred) current.sort((a,b) => preferredFirst(b) - preferredFirst(a));
  async function review(link, status) {
    await tool('cb_toolbox', {action:'review', id:link.id, version:link.version, status});
    reload();
  }
  async function recheck(info) {
    const [from, to] = await Promise.all([sourceRef, info.ref].map(ref => tool('cb_recall', {action:'read', ref})));
    setCandidate({...info, from, to});
  }
  const cards = items => items.map(link => <ConnectionCard key={link.id} link={link} sourceRef={sourceRef} onRead={setViewing} onReview={review} onRecheck={recheck}/>);
  const retry = <Button disabled={reading} onClick={reload}>{reading ? '正在读取…' : '重新读取'}</Button>;
  function readFailure(items) {
    const causes = new Set();
    for (const link of items) {
      if (link.fromState === 'unavailable') causes.add(link.fromError || '');
      if (link.toState === 'unavailable') causes.add(link.toError || '');
    }
    if (!causes.size) return null;
    const messages = [...causes].filter(Boolean);
    return <div className="hint" role="status">部分关联的原记录暂时读不到。 {retry}
      {messages.length > 0 && <details><summary>读取详情</summary>{messages.map(message => <p key={message}>{message}</p>)}</details>}
    </div>;
  }
  return <section className="connections"><div className="section-heading"><h3>{preferred === 'task:' ? '相关待办与资料' : '相关工具与资料'}</h3><Button onClick={() => setSearching(true)}><Plus size={15}/>关联内容</Button></div>
    {error ? <div className="alert error" role="alert">{error} {retry}</div> : readFailure(current)}
    {cards(current)}
    {suggested.length > 0 && <details><summary>AI 建议的关联 · {suggested.length}</summary>{readFailure(suggested)}{cards(suggested)}</details>}
    {!error && !reading && data?.sourceRef === sourceRef && !links.length && <p className="hint">还没有关联。</p>}
    {reading && data?.sourceRef !== sourceRef && <p role="status" className="muted">正在读取关联…</p>}
    {historical.length > 0 && <details><summary>历史关联 · {historical.length}</summary>{readFailure(historical)}{cards(historical)}</details>}
    {dismissed.length > 0 && <details><summary>已忽略的关联 · {dismissed.length}</summary>{readFailure(dismissed)}{cards(dismissed)}</details>}
    <Button className="text-button" onClick={() => { onChat?.(); ask(`请读取 ${sourceRef}「${title}」，结合它的具体需求，用 cb_recall 跨来源检索可用工具、相关事件、对话和笔记。阅读原文后说明联系和限制，用 cb_toolbox 保存有依据的关联建议；如果已有可推进的授权任务，请继续完成相应工作。`); }}>让 Agent 查找关联</Button>
    {searching && <SearchDialog initialSource={preferred?.slice(0,-1)} initialQuery={preferred ? '' : title} close={() => setSearching(false)} onNavigate={onChat} choose={item => { setCandidate(item); setSearching(false); }}/>}
    {candidate && <Dialog title={`关联到「${candidate.title}」`} onClose={() => setCandidate(null)}>{candidate.from && <div>
      {[candidate.from,candidate.to].map(doc=><details key={doc.ref}><summary>{doc.title}</summary><p className="source-excerpt"><LinkText text={doc.text}/></p>
        {doc.nextOffset != null && <Button onClick={()=>setViewing(doc.ref)}>查看完整原文</Button>}</details>)}
    </div>}<Form onSave={async fields => {
      const [from, to] = candidate.from ? [candidate.from, candidate.to] : await Promise.all([tool('cb_recall', { action: 'read', ref: sourceRef }), tool('cb_recall', { action: 'read', ref: candidate.ref })]);
      let version = candidate.version;
      if (version == null) {
        const latest = await tool('cb_toolbox', { action:'related', ref:sourceRef });
        version = latest.links.find(l => l.fromRef === candidate.ref || l.toRef === candidate.ref)?.version;
      }
      await tool('cb_toolbox', { action:'link', fromRef:from.ref, toRef:to.ref, fromHash:from.hash, toHash:to.hash, reason:fields.get('reason'), version });
      setCandidate(null); reload(); toast('关联已保存');
    }}><Field label="有什么联系 / 怎么用"><textarea name="reason" rows={4} maxLength={6000} defaultValue={candidate.reason || ''} required/></Field></Form></Dialog>}
    {viewing && <SourceViewer sourceRef={viewing} close={() => setViewing(null)} onNavigate={onChat}/>}
  </section>;
}
