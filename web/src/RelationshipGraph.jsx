import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ArrowUpRight, ChevronRight, Focus, Link2, Search, SlidersHorizontal, X } from 'lucide-react';
import { GoalAI, GoalLinks, GoalMap } from './Goals';
import GraphCanvas, { graphColors } from './GraphCanvas';
import { Connections } from './Search';
import { api, Button, Dialog, useWorkbench, usePageFocus } from './shared';
import { hiddenWorkbenchTaskIds } from '../../src/shared/task-visibility';

const kinds = { goal: '目标', step: '步骤', task: '待办', shared: '共用待办', done: '已完成待办', tool: '工具', note: '笔记', resource:'资源' };
const emptyGraph = { nodes: [], edges: [] };
const isHistorical = node => node.completed || node.archived;

// Shared work has one vertex, even when its incoming edges belong to different goals.
function goalNetwork(plans, byId, memberships) {
  const nodes = new Map(), edges = [];
  function connect(fromRef, toRef, reason) {
    edges.push({ id: fromRef + '/' + toRef, fromRef, toRef, reason, status: 'confirmed' });
  }
  for (const { goal, steps, done } of plans) {
    const root = 'goal:' + goal.id;
    nodes.set(root, { ref: root, source: 'goal', title: goal.title, goal, description: goal.outcome,
      summary: `已完成 ${done} / ${steps.length} 步` });
    for (const step of steps) {
      const ref = 'step:' + step.id;
      const title = `第 ${step.index + 1} 步 · ${step.title}`;
      nodes.set(ref, { ref, source: 'step', title, goal, step, description: step.criterion,
        summary: step.done ? '已完成' : step.taskIds.length ? '进行中' : '仅计划 · 尚未关联待办' });
      connect(root, ref, goal.title);
      for (const id of step.taskIds) {
        const task = byId.get(id);
        if (!task) continue;
        const target = 'task:' + encodeURIComponent(id);
        const tone = task.completed ? 'done' : memberships.get(id)?.length > 1 ? 'shared' : 'task';
        nodes.set(target, { ref: target, source: 'task', id, title: task.title, completed: task.completed, tone });
        connect(ref, target, goal.title);
      }
    }
  }
  return { nodes: [...nodes.values()], edges };
}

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

function Dot({ source }) {
  return <i className="rg-symbol" style={{ backgroundColor: graphColors[source] }} aria-label={kinds[source]}/>;
}

function Kind({ source }) {
  return <span className="rg-kind"><Dot source={source}/>{kinds[source]}</span>;
}

function GraphStats({ view, catalog, goals }) {
  const count = view.nodes.length;
  const values = goals
    ? [[view.nodes.filter(n => n.source === 'task').length, '待办'], [view.edges.length, '图中关系'],
      [view.nodes.filter(n => n.source === 'goal').length, '目标']]
    : [[count === catalog.nodes.length ? count : count + '/' + catalog.nodes.length, '节点'],
      [view.edges.length, '图中关系'], [new Set(view.nodes.map(n => n.source)).size, '类型']];
  return <div className="rg-stats" aria-label="图谱概况">{values.map(([value, label]) =>
    <div key={label}><strong>{value}</strong><span>{label}</span></div>)}</div>;
}

function previewEvents(ref, preview) {
  return { onMouseEnter: () => preview(ref), onMouseLeave: () => preview(null),
    onFocus: () => preview(ref), onBlur: () => preview(null) };
}

function NodeDirectory({ catalog, query, choose }) {
  const [limit, setLimit] = useState(24);
  const results = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase();
    return catalog.nodes.filter(node => !needle || node.title.toLocaleLowerCase().includes(needle))
      .sort((a, b) => catalog.links.get(b.ref).length - catalog.links.get(a.ref).length || a.title.localeCompare(b.title, 'zh-CN'));
  }, [query, catalog]);
  useEffect(() => setLimit(24), [query]);
  return <>
    <div className="rg-side-title"><h2>{query.trim() ? '搜索结果' : '节点目录'}</h2><span>{results.length}</span></div>
    <div className="rg-list">{results.slice(0, limit).map(node => <button type="button" key={node.ref} onClick={() => choose(node.ref)}>
      <Dot source={node.tone || node.source}/><span>{node.title}</span>
      <small aria-label={catalog.links.get(node.ref).length + ' 条关联'}>{catalog.links.get(node.ref).length}</small>
    </button>)}
      {!results.length && <p className="rg-faint">{query.trim() ? '当前范围没有匹配的记录。' : '当前范围没有记录。'}</p>}
      {limit < results.length && <button type="button" className="rg-more" onClick={() => setLimit(count => count + 24)}>显示更多</button>}
    </div>
  </>;
}

function NodeDetail({ node, neighbors, choose, preview, showDirectory, center, enterLocal, manage, goals, openNode }) {
  return <>
    <button className="rg-back" type="button" onClick={showDirectory}><ArrowLeft size={15}/>节点目录</button>
    <div className="rg-detail-heading">
      <div className="rg-meta"><Kind source={node.tone || node.source}/>{node.archived && <small>已归档</small>}{node.completed && !node.tone && <small>已完成</small>}<small>{node.summary}</small></div>
      <h2>{node.title}</h2>
      {node.description && <p className="preserve-lines">{node.description}</p>}
      {node.source === 'task' && <GoalLinks task={node}/>}
      <div className="rg-detail-actions">
        <Button onClick={() => openNode(node.ref)}>{node.goal ? '查看目标路径' : '打开原记录'}<ArrowUpRight size={14}/></Button>
        {node.goal && <GoalAI goal={node.goal}/>}
        {!goals && center !== node.ref && neighbors.length > 0 && <Button onClick={() => enterLocal(node.ref)}><Focus size={14}/>以此为中心</Button>}
        {!goals && <Button onClick={() => manage(node)}><Link2 size={14}/>管理关联</Button>}
      </div>
    </div>
    <div className="rg-side-title"><h3>直接关联</h3><span>{neighbors.length}</span></div>
    <div className="rg-list rg-neighbors">{neighbors.map(({ node: other, edge }) => <button type="button" key={edge.id}
      {...previewEvents(other.ref, preview)} onClick={() => choose(other.ref)}>
      <span className="rg-neighbor-heading"><Kind source={other.tone || other.source}/><small>{goals ? other.summary : edge.status === 'suggested' ? 'AI 建议' : '已确认'}</small></span>
      <strong>{other.title}</strong>{edge.reason && <span className="rg-reason">{edge.reason}</span>}<ChevronRight className="rg-chevron" size={15}/>
    </button>)}
      {!neighbors.length && <p className="rg-faint">当前范围内没有直接关联。</p>}
    </div>
  </>;
}

export default function RelationshipGraph({ entry, active, obscured }) {
  const { openGraph, goalBook: book } = useWorkbench();
  const [browse, setBrowse] = useState(false);
  const [filters, setFilters] = useState(false);
  const [fromNetwork, setFromNetwork] = useState(false);
  const ref = entry?.ref || (book.current.length ? 'map:all' : 'network');
  const paths = ref.startsWith('goal:');
  const goals = ref.startsWith('map:');
  const id = ref.slice(ref.indexOf(':') + 1).split('/')[0];
  const scope = paths || goals ? book.current.find(p => p.goal.id === id)?.goal.id || 'all' : 'network';
  const target = scope === 'network' ? 'all' : scope;
  const tab = paths ? '目标路径' : browse ? '浏览' : '图谱';
  useEffect(() => { setBrowse(false); setFilters(false); }, [active]);
  useEffect(() => {
    if (!active || !paths || id !== 'all') setFromNetwork(false);
  }, [active, paths, id]);
  useEffect(() => {
    if (!entry?.ref?.startsWith('map:') && entry?.ref !== 'network') setBrowse(false);
    setFilters(false);
  }, [entry]);
  function switchTab(name) {
    if (name === '目标路径') {
      if (!paths) {
        setFromNetwork(scope === 'network');
        openGraph('goal:' + target);
      }
      return;
    }
    if (paths) {
      // The path directory uses "all" for both graph scopes. An explicit goal takes precedence.
      const network = !book.current.length || (fromNetwork && id === 'all');
      openGraph(network ? 'network' : 'map:' + target);
    }
    setBrowse(name === '浏览');
  }
  const graphActive = active && !paths && (!!entry?.ref || !book.loading);
  return <div className="relationship-graph" hidden={!active}>
    <div className="goal-top goal-switch">
      <select aria-label="图谱范围" value={scope} onChange={e => openGraph(e.target.value === 'network' ? 'network' :
        (paths ? 'goal:' : 'map:') + e.target.value)}>
        <option value="network">待办与工具</option>
        <option value="all">全部目标</option>
        {book.current.map(({goal}) => <option key={goal.id} value={goal.id}>{goal.title}</option>)}
      </select>
      <div className="segmented" role="group" aria-label="图谱视图">
        {['图谱','浏览','目标路径'].map(name => <button type="button" key={name} aria-pressed={name === tab}
          className={name === tab ? 'selected' : ''} onClick={() => switchTab(name)}>{name}</button>)}
      </div>
      <div className="rg-actions">
        {!paths && !goals && <Button className="text-button" aria-expanded={filters} onClick={() => setFilters(!filters)}><SlidersHorizontal size={15}/>筛选</Button>}
        <GoalAI/>
      </div>
    </div>
    {active && paths && <GoalMap selection={ref.slice(5) || 'all'}/>}
    {active && !paths && !graphActive && <p role="status">正在读取图谱…</p>}
    <NetworkView key={goals ? target : 'network'} active={graphActive} entry={entry} obscured={obscured}
      scope={paths && fromNetwork ? 'network' : scope} browse={browse} setBrowse={setBrowse} filters={filters}/>
  </div>;
}

function NetworkView({ entry, active, obscured, scope, browse, setBrowse, filters }) {
  const { state, noteRevision, openSource, toast, goalBook: book, openGraph } = useWorkbench();
  const goals = scope !== 'network';
  const plans = useMemo(() => !goals ? [] : scope === 'all' ? book.current : book.current.filter(p => p.goal.id === scope),
    [scope, goals, book.current]);
  const goalData = useMemo(() => goals ? goalNetwork(plans, book.byId, book.links) : null, [goals, plans, book.byId, book.links]);
  const visibility = JSON.stringify([...hiddenWorkbenchTaskIds(state.jobs)].sort());
  const [records, setData] = useState(null), [error, setError] = useState(''), [attempt, setAttempt] = useState(0), [loading, setLoading] = useState(false);
  const data = goalData || records;
  const [notes, setNotes] = useState(false), [isolates, setIsolates] = useState(false);
  const [history, setHistory] = useState(false), [suggestions, setSuggestions] = useState(true);
  const [revealedRef, setRevealedRef] = useState(null);
  const [selected, setSelected] = useState(null), [trail, setTrail] = useState([]), [depth, setDepth] = useState(1);
  const [query, setQuery] = useState(''), [preview, setPreview] = useState(null), [focus, setFocus] = useState(null);
  const [managed, setManaged] = useState(null);
  const appliedEntry = useRef(null);
  const readForEntry = useRef(null);
  useEffect(() => {
    if (!active || goals) return;
    const controller = new AbortController();
    setLoading(true);
    api('graph', undefined, { signal: controller.signal }).then(result => {
      if (!controller.signal.aborted) { readForEntry.current = entry; setData(result); setError(''); }
    }).catch(err => { if (!controller.signal.aborted) setError(err.message); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [active, goals, entry, state.toolboxRevision, state.taskRevision, noteRevision, visibility, attempt]);
  useEffect(() => {
    if (!active || goals || !entry || appliedEntry.current === entry || !data) return;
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
  }, [entry, goals, data, active, loading, error, toast]);
  const catalog = useMemo(() => indexRecords(data || emptyGraph, { notes, history: goals || history, suggestions, revealedRef }),
    [data, goals, notes, history, suggestions, revealedRef]);
  const node = catalog.byRef.get(selected);
  const focusedGoal = node?.goal || (scope !== 'all' && plans[0]?.goal);
  usePageFocus(active, goals ? 'goals' : node?.source, goals ? focusedGoal?.id : node?.ref,
    goals ? focusedGoal?.title || '全部目标' : node?.title);
  const liveTrail = useMemo(() => trail.filter(ref => catalog.byRef.has(ref)), [catalog, trail]);
  const center = catalog.byRef.get(liveTrail.at(-1));
  const transientRef = !goals && !center && !isolates && node && !catalog.links.get(node.ref).length ? node.ref : null;
  const view = useMemo(() => project(catalog, center, depth, goals || isolates, transientRef), [catalog, center, depth, goals, isolates, transientRef]);
  const tones = new Set(view.nodes.map(n => n.tone || n.source));
  const seekingNote = entry?.ref.startsWith('note:') && appliedEntry.current !== entry;
  const issues = (data?.issues || []).filter(issue => issue.source !== 'note' || notes || seekingNote);
  const retry = () => setAttempt(count => count + 1);
  const details = useRef(null);
  useEffect(() => {
    if (active && node && !browse && details.current) {
      details.current.scrollTop = 0;
      if (window.matchMedia('(max-width: 760px)').matches) {
        details.current.scrollIntoView({ block: 'nearest' });
      }
    }
  }, [active, node?.ref, browse]);

  function select(ref, moveCamera = false) {
    setQuery(''); setPreview(null); setSelected(ref); setFocus(ref && moveCamera ? { ref } : null);
  }
  function enterLocal(ref) {
    const earlier = liveTrail.indexOf(ref);
    setTrail(earlier === -1 ? [...liveTrail, ref] : liveTrail.slice(0, earlier + 1));
    select(ref);
  }
  function choose(ref) {
    setBrowse(false);
    if (center) enterLocal(ref); else select(ref, true);
  }
  function returnToGlobal() {
    setTrail([]); setRevealedRef(null); select(null);
  }
  function openNode(ref) {
    const target = catalog.byRef.get(ref);
    if (target?.goal) return openGraph('goal:' + target.goal.id + (target.step ? '/' + target.step.id : ''));
    if (target) openSource(target).catch(err => toast(err.message, true));
  }
  if (goals && (book.loading || book.error)) return active && <div className="rg-warning" role="status">
    {book.error || '正在读取目标…'}{book.error && <Button onClick={book.reload}>重试</Button>}</div>;
  if (goals && !plans.length) return active && <div className="goal-empty"><h2>还没有进行中的目标</h2>
    <p>可以在目标路径中新建目标，或让 AI 整理已有待办。</p><Button onClick={() => openGraph('goal:all')}>打开目标路径</Button></div>;
  return <section className="rg-network" hidden={!active} aria-label="任务关系图谱">
    {(error || issues.length > 0) && <div className="rg-warning" role="status">
      <div>{error || issues.map(issue => <p key={issue.source}>{issue.message}</p>)}</div>
      <button className="secondary" disabled={loading} type="button" onClick={retry}>{loading ? '读取中…' : '重新读取'}</button>
    </div>}
    {!data && !error && <p role="status" className="rg-faint">正在读取图谱…</p>}
    {data && <div className="rg-workspace">
      {!goals && (filters || center) && <div className="rg-toolbar">
        {center && <div className="rg-scope">
          <button className="rg-back" type="button" onClick={returnToGlobal}>全图</button><ChevronRight size={14}/>
          <strong title={center.title}>{center.title}</strong>
          <select value={depth} aria-label="局部图的关联层数" onChange={e => setDepth(Number(e.target.value))}>
            <option value={1}>一层关联</option><option value={2}>两层关联</option>
          </select>
          {liveTrail.length > 1 && <button className="rg-back" type="button" onClick={() => enterLocal(liveTrail.at(-2))}><ArrowLeft size={14}/>上一层</button>}
        </div>}
        {filters && <div className="rg-options">
          <label><input type="checkbox" checked={notes} onChange={e => setNotes(e.target.checked)}/>笔记</label>
          <label><input type="checkbox" checked={history} onChange={e => { setRevealedRef(null); setHistory(e.target.checked); }}/>已完成与归档</label>
          <label><input type="checkbox" checked={suggestions} onChange={e => setSuggestions(e.target.checked)}/>AI 建议</label>
          <label><input type="checkbox" checked={isolates} disabled={!!center} onChange={e => setIsolates(e.target.checked)}/>独立节点</label>
        </div>}
      </div>}
      {!browse && <GraphStats view={view} catalog={catalog} goals={goals}/>}
      <div className={'rg-content' + (browse ? ' is-browsing' : node ? ' has-detail' : '')}>
        <div className="rg-map" hidden={browse}>
          <GraphCanvas view={view} selectedRef={node?.ref} previewRef={preview} focus={focus} localRef={center?.ref}
            active={active && !browse && !managed && !obscured} onSelect={ref => select(ref)} onOpenNode={openNode}/>
          <div className="rg-caption"><span className="rg-key">
            {Object.keys(kinds).filter(k => tones.has(k)).map(k => <Kind key={k} source={k}/>)}
            {!goals && view.edges.some(edge => edge.status === 'confirmed') && <span className="rg-kind"><i className="rg-line"/>已确认</span>}
            {!goals && view.edges.some(edge => edge.status === 'suggested') && <span className="rg-kind"><i className="rg-dash"/>AI 建议</span>}
          </span></div>
        </div>
        {browse ? <aside className="rg-sidebar" aria-label="浏览图谱记录">
          <label className="rg-search"><Search size={16}/><input type="search" aria-label="按名称查找图谱记录"
            placeholder={goals ? '查找目标、步骤或待办' : notes ? '查找待办、工具或笔记' : '查找待办或工具'}
            value={query} onChange={e => setQuery(e.target.value)}/></label>
          <NodeDirectory catalog={catalog} query={query} choose={choose}/>
        </aside> : node && <aside className="rg-sidebar" ref={details} aria-label="选中节点详情">
          <button type="button" className="icon-button rg-dismiss" aria-label="关闭详情" onClick={() => select(null)}><X size={17}/></button>
          <NodeDetail node={node} neighbors={catalog.links.get(node.ref)} choose={choose} preview={setPreview} goals={goals} openNode={openNode}
            showDirectory={() => { select(null); setBrowse(true); }} center={center?.ref} enterLocal={enterLocal} manage={setManaged}/>
        </aside>}
      </div>
    </div>}
    {active && managed && <Dialog title={managed.title} onClose={() => setManaged(null)} wide>
      <Connections sourceRef={managed.ref} title={managed.title} onChat={() => setManaged(null)}/>
    </Dialog>}
  </section>;
}
