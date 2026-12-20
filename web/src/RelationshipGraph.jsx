import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ArrowUpRight, ChevronRight, Focus, Link2, Network, Search, Target } from 'lucide-react';
import { GoalAI, GoalLinks, GoalMap } from './Goals';
import GraphCanvas from './GraphCanvas';
import { Connections } from './Search';
import { api, Button, Dialog, useWorkbench, usePageFocus } from './shared';
import { hiddenWorkbenchTaskIds } from '../../src/shared/task-visibility';

const kinds = { task: '待办', tool: '工具', note: '笔记' };
const emptyGraph = { nodes: [], edges: [] };
const isHistorical = node => node.completed || node.archived;

function indexRecords(data, { notes, history, suggestions, revealedRef }) {
  const nodes = data.nodes.filter(node =>
    (notes || node.source !== 'note') && (history || !isHistorical(node) || node.ref === revealedRef));
  const byRef = new Map(nodes.map(node => [node.ref, node]));
  const links = new Map(nodes.map(node => [node.ref, []]));
  const edges = data.edges.filter(edge => (suggestions || edge.status === 'confirmed') &&
    byRef.has(edge.fromRef) && byRef.has(edge.toRef));
  for (const edge of edges) {
    links.get(edge.fromRef).push({ node: byRef.get(edge.toRef), edge });
    if (edge.fromRef !== edge.toRef) links.get(edge.toRef).push({ node: byRef.get(edge.fromRef), edge });
  }
  return { nodes, edges, byRef, links };
}

function project(catalog, center, depth, isolates, transientRef) {
  let nearby;
  if (center) {
    nearby = new Set([center.ref]);
    let frontier = [center.ref];
    for (let hop = 0; hop < depth; hop++) {
      const next = [];
      for (const ref of frontier) {
        for (const { node } of catalog.links.get(ref)) {
          if (!nearby.has(node.ref)) { nearby.add(node.ref); next.push(node.ref); }
        }
      }
      frontier = next;
    }
  }
  const nodes = catalog.nodes.filter(node => nearby ? nearby.has(node.ref) :
    isolates || catalog.links.get(node.ref).length || node.ref === transientRef);
  const edges = nearby ? catalog.edges.filter(edge => nearby.has(edge.fromRef) && nearby.has(edge.toRef)) : catalog.edges;
  return { nodes, edges, links: catalog.links, transientRef };
}

function Kind({ source }) {
  return <span className="rg-kind"><i className={'rg-symbol rg-' + source} aria-hidden="true"/>{kinds[source]}</span>;
}

function previewEvents(ref, preview) {
  return { onMouseEnter: () => preview(ref), onMouseLeave: () => preview(null),
    onFocus: () => preview(ref), onBlur: () => preview(null) };
}

function NodeDirectory({ catalog, query, choose, preview }) {
  const [limit, setLimit] = useState(24);
  const results = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase();
    return catalog.nodes.filter(node => !needle || node.title.toLocaleLowerCase().includes(needle))
      .sort((a, b) => catalog.links.get(b.ref).length - catalog.links.get(a.ref).length || a.title.localeCompare(b.title, 'zh-CN'));
  }, [query, catalog]);
  useEffect(() => setLimit(24), [query]);
  return <>
    <div className="rg-side-title"><h2>{query.trim() ? '搜索结果' : '节点目录'}</h2><span>{results.length}</span></div>
    <div className="rg-list">{results.slice(0, limit).map(node => <button type="button" key={node.ref}
      {...previewEvents(node.ref, preview)} onClick={() => choose(node.ref)}>
      <i aria-label={kinds[node.source]} className={'rg-symbol rg-' + node.source}/><span>{node.title}</span>
      <small aria-label={catalog.links.get(node.ref).length + ' 条关联'}>{catalog.links.get(node.ref).length}</small>
    </button>)}
      {!results.length && <p className="rg-faint">{query.trim() ? '当前范围没有匹配的记录。' : '当前范围没有记录。'}</p>}
      {limit < results.length && <button type="button" className="rg-more" onClick={() => setLimit(count => count + 24)}>显示更多</button>}
    </div>
  </>;
}

function NodeDetail({ node, neighbors, choose, preview, showDirectory, center, enterLocal, manage }) {
  const { openSource } = useWorkbench();
  return <>
    <button className="rg-back" type="button" onClick={showDirectory}><ArrowLeft size={15}/>节点目录</button>
    <div className="rg-detail-heading">
      <div className="rg-meta"><Kind source={node.source}/>{node.archived && <small>已归档</small>}{node.completed && <small>已完成</small>}</div>
      <h2>{node.title}</h2>
      {node.source === 'task' && <GoalLinks task={node}/>}
      <div className="rg-detail-actions">
        <Button onClick={() => openSource(node)}>打开原记录<ArrowUpRight size={14}/></Button>
        {center !== node.ref && neighbors.length > 0 && <Button onClick={() => enterLocal(node.ref)}><Focus size={14}/>以此为中心</Button>}
        <Button onClick={() => manage(node)}><Link2 size={14}/>管理关联</Button>
      </div>
    </div>
    <div className="rg-side-title"><h3>直接关联</h3><span>{neighbors.length}</span></div>
    <div className="rg-list rg-neighbors">{neighbors.map(({ node: other, edge }) => <button type="button" key={edge.id}
      {...previewEvents(other.ref, preview)} onClick={() => choose(other.ref)}>
      <span className="rg-neighbor-heading"><Kind source={other.source}/><small>{edge.status === 'suggested' ? 'AI 建议' : '已确认'}</small></span>
      <strong>{other.title}</strong>{edge.reason && <span className="rg-reason">{edge.reason}</span>}<ChevronRight className="rg-chevron" size={15}/>
    </button>)}
      {!neighbors.length && <p className="rg-faint">当前范围内没有直接关联。</p>}
    </div>
  </>;
}

export default function RelationshipGraph({ entry, active, obscured }) {
  const { openGraph } = useWorkbench();
  const goals = !entry?.ref || entry.ref.startsWith('goal:');
  return <div className="relationship-graph" hidden={!active}>
    <div className="goal-top goal-switch">
      <div className="segmented" role="group" aria-label="图谱视图">
        <button type="button" aria-pressed={goals} className={goals ? 'selected' : ''} onClick={() => openGraph('goal:all')}><Target size={15}/>目标路径</button>
        <button type="button" aria-pressed={!goals} className={!goals ? 'selected' : ''} onClick={() => openGraph('network')}><Network size={15}/>关联全图</button>
      </div>
      <GoalAI/>
    </div>
    {active && goals && <GoalMap selection={entry?.ref?.slice(5) || 'all'}/>}
    <NetworkView active={active && !goals} entry={goals ? null : entry} obscured={obscured}/>
  </div>;
}

function NetworkView({ entry, active, obscured }) {
  const { state, noteRevision, openSource, toast } = useWorkbench();
  const visibility = JSON.stringify([...hiddenWorkbenchTaskIds(state.jobs)].sort());
  const [data, setData] = useState(null), [error, setError] = useState(''), [attempt, setAttempt] = useState(0), [loading, setLoading] = useState(false);
  const [notes, setNotes] = useState(false), [isolates, setIsolates] = useState(false);
  const [history, setHistory] = useState(false), [suggestions, setSuggestions] = useState(true);
  const [revealedRef, setRevealedRef] = useState(null);
  const [selected, setSelected] = useState(null), [trail, setTrail] = useState([]), [depth, setDepth] = useState(1);
  const [query, setQuery] = useState(''), [preview, setPreview] = useState(null), [focus, setFocus] = useState(null);
  const [managed, setManaged] = useState(null);
  const appliedEntry = useRef(null);
  const readForEntry = useRef(null);
  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    setLoading(true);
    api('graph', undefined, { signal: controller.signal }).then(result => {
      if (!controller.signal.aborted) { readForEntry.current = entry; setData(result); setError(''); }
    }).catch(err => { if (!controller.signal.aborted) setError(err.message); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [active, entry, state.toolboxRevision, state.taskRevision, noteRevision, visibility, attempt]);
  useEffect(() => {
    if (!active || !entry || appliedEntry.current === entry || !data) return;
    if (!entry.ref || entry.ref === 'network') {
      setTrail([]); setSelected(null); setFocus(null); setQuery(''); setPreview(null); setRevealedRef(null);
      appliedEntry.current = entry; return;
    }
    const node = data.nodes.find(n => n.ref === entry.ref);
    if (!node) {
      if (readForEntry.current !== entry || loading || error || data.issues?.some(i => i.source === entry.ref.split(':')[0])) return;
      setTrail([]); setSelected(null); setRevealedRef(null); setQuery(''); setPreview(null); setFocus(null);
      toast('这条记录已不在当前图谱中');
    } else {
      if (node.source === 'note') setNotes(true);
      setRevealedRef(isHistorical(node) ? node.ref : null);
      setTrail([node.ref]); setSelected(node.ref); setFocus(null); setQuery(''); setPreview(null);
    }
    appliedEntry.current = entry;
  }, [entry, data, active, loading, error, toast]);
  const catalog = useMemo(() => indexRecords(data || emptyGraph, { notes, history, suggestions, revealedRef }),
    [data, notes, history, suggestions, revealedRef]);
  const node = catalog.byRef.get(selected);
  usePageFocus(active, node?.source, node?.ref, node?.title);
  const liveTrail = useMemo(() => trail.filter(ref => catalog.byRef.has(ref)), [catalog, trail]);
  const center = catalog.byRef.get(liveTrail.at(-1));
  const transientRef = !center && !isolates && node && !catalog.links.get(node.ref).length ? node.ref : null;
  const view = useMemo(() => project(catalog, center, depth, isolates, transientRef), [catalog, center, depth, isolates, transientRef]);
  const seekingNote = entry?.ref.startsWith('note:') && appliedEntry.current !== entry;
  const issues = (data?.issues || []).filter(issue => issue.source !== 'note' || notes || seekingNote);
  const retry = () => setAttempt(count => count + 1);

  function select(ref, moveCamera = false) {
    setQuery(''); setPreview(null); setSelected(ref); setFocus(ref && moveCamera ? { ref } : null);
  }
  function enterLocal(ref) {
    const earlier = liveTrail.indexOf(ref);
    setTrail(earlier === -1 ? [...liveTrail, ref] : liveTrail.slice(0, earlier + 1));
    select(ref);
  }
  function choose(ref) {
    if (center) enterLocal(ref); else select(ref, true);
  }
  function returnToGlobal() {
    setTrail([]); setRevealedRef(null); select(null);
  }
  function openNode(ref) {
    const target = catalog.byRef.get(ref);
    if (target) openSource(target).catch(err => toast(err.message, true));
  }
  return <section className="relationship-graph" hidden={!active} aria-label="待办和工具关系图谱">
    {(error || issues.length > 0) && <div className="rg-warning" role="status">
      <div>{error || issues.map(issue => <p key={issue.source}>{issue.message}</p>)}</div>
      <button className="secondary" disabled={loading} type="button" onClick={retry}>{loading ? '读取中…' : '重新读取'}</button>
    </div>}
    {!data && !error && <p role="status" className="rg-faint">正在读取图谱…</p>}
    {data && <div className="rg-workspace">
      <div className="rg-toolbar">
        <div className="rg-scope"><Network size={18}/>{center ? <>
          <button className="rg-back" type="button" onClick={returnToGlobal}>全图</button><ChevronRight size={14}/>
          <strong title={center.title}>{center.title}</strong>
          <select value={depth} aria-label="局部图的关联层数" onChange={e => setDepth(Number(e.target.value))}>
            <option value={1}>一层关联</option><option value={2}>两层关联</option>
          </select>
        </> : <strong>全图</strong>}</div>
        <div className="rg-options">
          <label><input type="checkbox" checked={notes} onChange={e => setNotes(e.target.checked)}/>笔记</label>
          <label><input type="checkbox" checked={history} onChange={e => { setRevealedRef(null); setHistory(e.target.checked); }}/>已完成与归档</label>
          <label><input type="checkbox" checked={suggestions} onChange={e => setSuggestions(e.target.checked)}/>AI 建议</label>
          <label><input type="checkbox" checked={isolates} disabled={!!center} onChange={e => setIsolates(e.target.checked)}/>独立节点</label>
        </div>
      </div>
      <div className="rg-content">
        <div className="rg-map">
          <GraphCanvas view={view} selectedRef={node?.ref} previewRef={preview} focus={focus} localRef={center?.ref}
            active={active && !managed && !obscured} onSelect={ref => select(ref)} onOpenNode={openNode}/>
          <div className="rg-caption"><span>{view.nodes.length} 个节点 · {view.edges.length} 条关联</span><span className="rg-key">
            <Kind source="task"/><Kind source="tool"/>{notes && <Kind source="note"/>}
            {view.edges.some(edge => edge.status === 'confirmed') && <span className="rg-kind"><i className="rg-line"/>已确认</span>}
            {view.edges.some(edge => edge.status === 'suggested') && <span className="rg-kind"><i className="rg-dash"/>AI 建议</span>}
          </span></div>
        </div>
        <aside className="rg-sidebar" aria-label="图谱记录">
          <label className="rg-search"><Search size={16}/><input type="search" aria-label="按名称查找图谱记录" placeholder={notes ? '查找待办、工具或笔记' : '查找待办或工具'} value={query} onChange={e => { setQuery(e.target.value); setPreview(null); }}/></label>
          {liveTrail.length > 1 && <button className="rg-back" type="button" onClick={() => enterLocal(liveTrail.at(-2))}><ArrowLeft size={14}/>上一张局部图</button>}
          {node && !query.trim() ? <NodeDetail node={node} neighbors={catalog.links.get(node.ref)} choose={choose} preview={setPreview}
            showDirectory={() => select(null)} center={center?.ref} enterLocal={enterLocal} manage={setManaged}/> :
          <NodeDirectory catalog={catalog} query={query} choose={choose} preview={setPreview}/>}
        </aside>
      </div>
    </div>}
    {active && managed && <Dialog title={managed.title} onClose={() => setManaged(null)} wide>
      <Connections sourceRef={managed.ref} title={managed.title} onChat={() => setManaged(null)}/>
    </Dialog>}
  </section>;
}
