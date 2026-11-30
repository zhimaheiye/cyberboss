import React, { useEffect, useMemo, useRef, useState } from 'react';
import cytoscape from 'cytoscape';
import { ArrowLeft, ArrowUpRight, ChevronRight, Focus, Maximize, Minus, Network, Plus, Search } from 'lucide-react';
import { api, Button, useWorkbench } from './shared';
import { hiddenWorkbenchTaskIds } from '../../src/shared/task-visibility';

const kinds = { task: '待办', tool: '工具', note: '笔记' };
const pageSize = 24;

const graphStyle = [
  { selector: 'node', style: {
    'width': 'data(size)', 'height': 'data(size)', 'background-color': '#537f69',
    'border-width': 2, 'border-color': '#ffffff', 'label': 'data(label)',
    'font-family': '"Segoe UI", "Microsoft YaHei", sans-serif', 'font-size': 11,
    'color': '#35463e', 'text-valign': 'bottom', 'text-margin-y': 5,
    'text-outline-width': 2, 'text-outline-color': '#fafbf8', 'min-zoomed-font-size': 8,
  } },
  { selector: 'node[kind = "tool"]', style: { shape: 'round-rectangle', 'background-color': '#557c9b' } },
  { selector: 'node[kind = "note"]', style: { shape: 'diamond', 'background-color': '#af7c44' } },
  { selector: 'node[degree >= 4]', style: { 'font-size': 14, 'font-weight': 'bold' } },
  { selector: 'edge', style: { width: 1.4, 'line-color': '#b7c9c0', 'curve-style': 'bezier' } },
  { selector: 'edge[status = "suggested"]', style: { 'line-style': 'dashed', 'line-color': '#a58b79' } },
  { selector: '.subdued', style: { opacity: 0.28, 'text-opacity': 0 } },
  { selector: 'edge.incident', style: { width: 2.5, 'line-color': '#568475', 'z-index': 2 } },
  { selector: 'node.current', style: { 'border-width': 3, 'border-color': '#263e34', 'font-size': 15, 'font-weight': 'bold', 'min-zoomed-font-size': 0, 'z-index': 5 } },
];

function indexRecords(data, includeNotes) {
  const nodes = data.nodes.filter(node => includeNotes || node.source !== 'note');
  const byRef = new Map(nodes.map(node => [node.ref, node]));
  const links = new Map(nodes.map(node => [node.ref, []]));
  const edges = data.edges.filter(edge => byRef.has(edge.fromRef) && byRef.has(edge.toRef));
  for (const edge of edges) {
    links.get(edge.fromRef).push({ node: byRef.get(edge.toRef), edge });
    if (edge.fromRef !== edge.toRef) links.get(edge.toRef).push({ node: byRef.get(edge.fromRef), edge });
  }
  return { nodes, edges, byRef, links };
}

function frameGraph(cy) {
  if (!cy?.nodes().length) return;
  cy.fit(cy.elements(), 38);
  if (cy.zoom() > 1.35) { cy.zoom(1.35); cy.center(); }
}

function arrange(cy, localRef) {
  if (!cy.nodes().length) return;
  const opts = localRef ? {
    name: 'concentric', concentric: node => node.id() === localRef ? 2 : 1,
    levelWidth: () => 1, minNodeSpacing: 26, nodeDimensionsIncludeLabels: true,
  } : !cy.edges().length ? {
    name: 'grid', nodeDimensionsIncludeLabels: true, avoidOverlapPadding: 20,
  } : cy.nodes().length > 350 ? {
    name: 'breadthfirst', circle: true, spacingFactor: 1.15, nodeDimensionsIncludeLabels: true,
  } : {
    name: 'cose', randomize: true, componentSpacing: 90, idealEdgeLength: 90,
    nodeRepulsion: 9500, nodeOverlap: 16, numIter: 260, initialTemp: 140, coolingFactor: 0.975, nodeDimensionsIncludeLabels: true,
  };
  cy.layout({ ...opts, animate: false, fit: false }).run();
  frameGraph(cy);
}

function GraphCanvas({ view, selectedRef, onSelect, focus, localRef }) {
  const surface = useRef(null), instance = useRef(null), previous = useRef(null), globalView = useRef(null);
  const selectHandler = useRef(onSelect);
  selectHandler.current = onSelect;
  const [zoom, setZoom] = useState(1);

  useEffect(() => {
    const cy = cytoscape({ container: surface.current, elements: [], style: graphStyle,
      minZoom: 0.025, maxZoom: 4, boxSelectionEnabled: false, autounselectify: true });
    instance.current = cy;
    cy.on('tap', 'node', event => selectHandler.current(event.target.id()));
    cy.on('tap', event => { if (event.target === cy) selectHandler.current(null); });
    const onCursor = event => { surface.current.style.cursor = event.type === 'mouseover' ? 'pointer' : ''; };
    cy.on('mouseover mouseout', 'node', onCursor);
    let frame;
    cy.on('zoom', () => {
      if (frame !== undefined) return;
      frame = requestAnimationFrame(() => { frame = undefined; setZoom(cy.zoom()); });
    });
    const observer = new ResizeObserver(() => cy.resize());
    observer.observe(surface.current);
    return () => {
      observer.disconnect(); cancelAnimationFrame(frame); cy.destroy();
      instance.current = null; previous.current = null;
    };
  }, []);

  useEffect(() => {
    const cy = instance.current;
    const nodes = view.nodes.map(node => {
      const title = Array.from(node.title);
      const degree = view.links.get(node.ref).length;
      return { data: { id: node.ref, kind: node.source, degree, size: 18 + Math.min(20, degree * 2),
        label: title.length > 13 ? title.slice(0, 13).join('') + '…' : node.title } };
    });
    const edges = view.edges.map(edge => ({ data: { id: 'edge:' + edge.id, source: edge.fromRef, target: edge.toRef, status: edge.status } }));
    // The backend may refresh titles and state while the user is exploring. Keep dragged positions and the camera.
    const topology = JSON.stringify([localRef, nodes.filter(n => n.data.id !== view.transientRef).map(n => n.data.id),
      edges.map(e => [e.data.id, e.data.source, e.data.target])]);
    if (localRef && previous.current && !previous.current.localRef) {
      globalView.current = { topology: previous.current.topology, zoom: cy.zoom(), pan: { ...cy.pan() },
        positions: new Map(cy.nodes().map(n => [n.id(), { ...n.position() }])) };
    }
    const newIsolate = view.transientRef && !cy.hasElementWithId(view.transientRef);
    const bounds = newIsolate && cy.nodes().length ? cy.nodes().boundingBox() : null;
    cy.json({ elements: { nodes, edges } });
    if (previous.current?.topology !== topology) {
      const saved = !localRef && previous.current?.localRef && globalView.current;
      if (saved && saved.topology === topology) {
        cy.nodes().positions(node => saved.positions.get(node.id()) || node.position());
        cy.viewport({ zoom: saved.zoom, pan: saved.pan });
      } else arrange(cy, localRef);
    } else if (newIsolate && bounds) {
      cy.getElementById(view.transientRef).position({ x: bounds.x2 + 70, y: (bounds.y1 + bounds.y2) / 2 });
    }
    previous.current = { topology, localRef };
  }, [view, localRef]);

  useEffect(() => {
    const cy = instance.current, node = selectedRef && cy.getElementById(selectedRef);
    cy.batch(() => {
      cy.elements().removeClass('current incident subdued');
      if (!node?.length) return;
      cy.elements().difference(node.closedNeighborhood()).addClass('subdued');
      node.connectedEdges().addClass('incident');
      node.addClass('current');
    });
  }, [selectedRef, view]);

  useEffect(() => {
    if (!focus) return;
    const cy = instance.current, node = cy.getElementById(focus.ref);
    if (node.length) { cy.zoom(Math.max(1, cy.zoom())); cy.center(node); }
  }, [focus]);

  function zoomBy(factor) {
    const cy = instance.current;
    cy.zoom({ level: cy.zoom() * factor, renderedPosition: { x: cy.width() / 2, y: cy.height() / 2 } });
  }
  function keyboard(event) {
    const cy = instance.current;
    const steps = { ArrowUp: { x: 0, y: 50 }, ArrowDown: { x: 0, y: -50 },
      ArrowLeft: { x: 50, y: 0 }, ArrowRight: { x: -50, y: 0 } };
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    if (steps[event.key]) cy.panBy(steps[event.key]);
    else if (['+', '='].includes(event.key)) zoomBy(1.3);
    else if (event.key === '-') zoomBy(1 / 1.3);
    else if (event.key === 'Home') frameGraph(cy);
    else return;
    event.preventDefault();
  }
  return <div className="rg-stage">
    <div className="rg-canvas" ref={surface} tabIndex={0} role="group" aria-label="关系图。方向键平移，加减号缩放，Home 键居中。可在节点目录选择记录。" onKeyDown={keyboard}/>
    {!view.nodes.length && <div className="rg-empty"><Network size={28}/><strong>当前范围还没有关联</strong><span>从节点目录选择记录，或展开未关联条目。</span></div>}
    <div className="rg-camera" role="group" aria-label="画布视野">
      <button type="button" aria-label="缩小" title="缩小" onClick={() => zoomBy(1 / 1.3)}><Minus size={16}/></button>
      <output aria-label="当前缩放">{Math.round(zoom * 100)}%</output>
      <button type="button" aria-label="放大" title="放大" onClick={() => zoomBy(1.3)}><Plus size={16}/></button>
      <button type="button" aria-label="适应视野" title="适应视野" onClick={() => frameGraph(instance.current)}><Maximize size={16}/></button>
    </div>
  </div>;
}

function Kind({ source }) {
  return <span className="rg-kind"><i className={'rg-symbol rg-' + source} aria-hidden="true"/>{kinds[source]}</span>;
}

function NodeDirectory({ catalog, onChoose, query, setQuery }) {
  const [limit, setLimit] = useState(pageSize);
  const results = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase();
    return catalog.nodes.filter(node => !needle || node.title.toLocaleLowerCase().includes(needle))
      .sort((a, b) => catalog.links.get(b.ref).length - catalog.links.get(a.ref).length || a.title.localeCompare(b.title, 'zh-CN'));
  }, [query, catalog]);
  useEffect(() => setLimit(pageSize), [query, catalog]);
  return <>
    <div className="rg-side-title"><h2>节点目录</h2><span>{results.length}</span></div>
    <label className="rg-search"><Search size={16}/><input type="search" aria-label="按名称查找节点" placeholder="按名称查找…" value={query} onChange={event => setQuery(event.target.value)}/></label>
    <div className="rg-list">{results.slice(0, limit).map(node => <button type="button" key={node.ref} onClick={() => onChoose(node.ref)}>
      <i aria-label={kinds[node.source]} className={'rg-symbol rg-' + node.source}/><span>{node.title}</span><small aria-label={catalog.links.get(node.ref).length + ' 条关联'}>{catalog.links.get(node.ref).length}</small>
    </button>)}
      {!results.length && <p className="rg-faint">没有找到记录。</p>}
      {limit < results.length && <button type="button" className="rg-more" onClick={() => setLimit(count => count + pageSize)}>显示更多</button>}
    </div>
  </>;
}

function NodeDetail({ node, neighbors, onChoose, onBack, onLocal, local }) {
  const { openSource } = useWorkbench();
  return <>
    <button className="rg-back" type="button" onClick={onBack}><ArrowLeft size={15}/>节点目录</button>
    <div className="rg-detail-heading">
      <div className="rg-meta"><Kind source={node.source}/>{node.archived && <small>已归档</small>}{node.completed && <small>已完成</small>}</div>
      <h2>{node.title}</h2>
      <div className="rg-detail-actions"><Button onClick={() => openSource(node)}>打开原记录<ArrowUpRight size={14}/></Button>
        {!local && neighbors.length > 0 && <button className="secondary" type="button" onClick={onLocal}><Focus size={14}/>局部图</button>}</div>
    </div>
    <div className="rg-side-title"><h3>直接关联</h3><span>{neighbors.length}</span></div>
    <div className="rg-list rg-neighbors">{neighbors.map(({ node: other, edge }) => <button type="button" key={edge.id} onClick={() => onChoose(other.ref)}>
      <span className="rg-neighbor-heading"><Kind source={other.source}/><small>{edge.status === 'suggested' ? 'AI 建议' : '已确认'}</small></span>
      <strong>{other.title}</strong>{edge.reason && <span className="rg-reason">{edge.reason}</span>}<ChevronRight className="rg-chevron" size={15}/>
    </button>)}
      {!neighbors.length && <p className="rg-faint">当前范围内没有直接关联。</p>}
    </div>
  </>;
}

const emptyGraph = { nodes: [], edges: [], warnings: [] };

export function RelationshipGraph({ initialRef = null }) {
  const { state, noteRevision } = useWorkbench();
  const visibility = JSON.stringify([...hiddenWorkbenchTaskIds(state.jobs)].sort());
  const [data, setData] = useState(null), [error, setError] = useState(''), [attempt, setAttempt] = useState(0);
  const [notes, setNotes] = useState(Boolean(initialRef?.startsWith('note:'))), [isolates, setIsolates] = useState(false);
  const [selected, setSelected] = useState(initialRef), [scope, setScope] = useState(null), [query, setQuery] = useState('');
  const [focus, setFocus] = useState(initialRef ? { ref: initialRef } : null);
  useEffect(() => {
    const controller = new AbortController();
    api('graph', undefined, { signal: controller.signal }).then(result => {
      if (!controller.signal.aborted) { setData(result); setError(''); }
    }).catch(err => { if (!controller.signal.aborted) setError(err.message); });
    return () => controller.abort();
  }, [state.toolboxRevision, state.taskRevision, noteRevision, visibility, attempt]);
  useEffect(() => {
    setScope(null); setSelected(initialRef); setFocus(initialRef ? { ref: initialRef } : null);
    if (initialRef?.startsWith('note:')) setNotes(true);
  }, [initialRef]);

  const catalog = useMemo(() => indexRecords(data || emptyGraph, notes), [data, notes]);
  const active = catalog.byRef.get(selected), local = catalog.byRef.get(scope);
  const isolatedSelection = active && !catalog.links.get(active.ref).length ? active.ref : null;
  const view = useMemo(() => {
    const nearby = local && new Set([local.ref, ...catalog.links.get(local.ref).map(({ node }) => node.ref)]);
    const nodes = catalog.nodes.filter(node => nearby ? nearby.has(node.ref) : isolates || catalog.links.get(node.ref).length || node.ref === isolatedSelection);
    const edges = nearby ? catalog.edges.filter(edge => nearby.has(edge.fromRef) && nearby.has(edge.toRef)) : catalog.edges;
    return { nodes, edges, links: catalog.links, transientRef: !isolates && !local ? isolatedSelection : null };
  }, [catalog, isolates, local, isolatedSelection]);

  function select(ref, center = false) {
    setSelected(ref); setFocus(ref && center ? { ref } : null);
    if (ref && scope && !view.nodes.some(node => node.ref === ref)) setScope(null);
  }
  return <section className="relationship-graph" aria-label="待办和工具关系图谱">
    {error && <div className="rg-warning" role="alert">{error}<button className="secondary" type="button" onClick={() => setAttempt(n => n + 1)}>重新加载</button></div>}
    {data?.warnings?.length > 0 && <div className="rg-warning" role="status"><div>{data.warnings.map(warning => <p key={warning}>{warning}</p>)}</div>
      <button className="secondary" type="button" onClick={() => setAttempt(n => n + 1)}>重新读取</button></div>}
    {data && initialRef && initialRef === selected && !active && <p className="rg-warning" role="status">当前图谱中找不到这条记录。</p>}
    {!data && !error && <p role="status" className="rg-faint">正在读取待办、工具与关联…</p>}
    {data && <div className="rg-workspace">
      <div className="rg-toolbar">
        <div className="rg-scope"><Network size={18}/><strong>{local ? '局部图谱' : '全局图谱'}</strong>
          {local && <button className="rg-back" type="button" onClick={() => { setScope(null); setFocus(null); }}>返回全图</button>}</div>
        <div className="rg-options">
          <label><input type="checkbox" checked={notes} onChange={e => {
            setNotes(e.target.checked);
            if (!e.target.checked && active?.source === 'note') select(null);
            if (!e.target.checked && local?.source === 'note') setScope(null);
          }}/><span>包含笔记</span></label>
          <label><input type="checkbox" checked={isolates} disabled={Boolean(local)} onChange={e => setIsolates(e.target.checked)}/><span>显示未关联条目</span></label>
        </div>
      </div>
      <div className="rg-content">
        <div className="rg-map">
          <GraphCanvas view={view} selectedRef={active?.ref} focus={focus} localRef={local?.ref} onSelect={ref => select(ref)}/>
          <div className="rg-caption"><span>{view.nodes.length} 个节点 · {view.edges.length} 条关联</span><span className="rg-key">
            <Kind source="task"/><Kind source="tool"/>{notes && <Kind source="note"/>}
            {view.edges.some(edge => edge.status === 'confirmed') && <span className="rg-kind"><i className="rg-line"/>已确认</span>}
            {view.edges.some(edge => edge.status === 'suggested') && <span className="rg-kind"><i className="rg-dash"/>AI 建议</span>}
          </span></div>
        </div>
        <aside className="rg-sidebar" aria-label="图谱记录">{active ?
          <NodeDetail node={active} neighbors={catalog.links.get(active.ref)} onChoose={ref => select(ref, true)} onBack={() => select(null)}
            onLocal={() => { setScope(active.ref); setFocus(null); }} local={scope === active.ref}/> :
          <NodeDirectory catalog={catalog} onChoose={ref => select(ref, true)} query={query} setQuery={setQuery}/>}
        </aside>
      </div>
    </div>}
  </section>;
}

export default RelationshipGraph;
