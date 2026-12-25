import React, { useLayoutEffect, useRef, useState } from 'react';
import cytoscape from 'cytoscape';
import { forceCollide, forceLink, forceManyBody, forceSimulation, forceX, forceY } from 'd3-force';
import { Minus, Network, Plus } from 'lucide-react';

export const graphColors = {
  goal: '#998bc2', step: '#8ba6c8', task: '#cf8da6', shared: '#d7a365',
  done: '#88b19e', tool: '#8ba6c8', note: '#d7a365', resource:'#77b7b5',
};

const style = [
  { selector: 'node', style: {
    width: 'data(size)', height: 'data(size)', 'background-color': 'data(color)',
    'border-width': 1.2, 'border-color': '#ffffff', 'border-opacity': .72,
    'overlay-color': '#676d9d', 'overlay-padding': 5,
  } },
  { selector: 'edge', style: { width: 1.05, 'line-color': '#7e89b2', opacity: .28, 'curve-style': 'bezier', events: 'no' } },
  { selector: 'edge[status = "suggested"]', style: { 'line-style': 'dashed', 'line-dash-pattern': [4, 3] } },
  { selector: 'node.subdued', style: { opacity: .24 } },
  { selector: 'edge.subdued', style: { opacity: .05 } },
  { selector: 'edge.incident', style: { width: 1.65, 'line-color': '#6677a4', opacity: .72, 'z-index': 2 } },
  { selector: 'node.neighbor', style: { 'z-index': 3 } },
  { selector: 'node.current', style: { 'border-color': '#46557c', 'border-opacity': 1, 'border-width': 2.2,
    'underlay-color': '#9a9ecc', 'underlay-opacity': .22, 'underlay-padding': 6, 'underlay-shape': 'ellipse', 'z-index': 5 } },
];

function elementsFor(view) {
  return {
    nodes: view.nodes.map(({ ref, source, title, tone }) => {
      const degree = view.links.get(ref)?.length || 0;
      const size = (source === 'goal' ? 31 : 21) + Math.min(10, 2 * Math.sqrt(degree));
      return { data: { id: ref, title, degree, size, kind: source, color: graphColors[tone || source] } };
    }),
    edges: view.edges.map(edge => ({ data: { id: 'edge:' + edge.id, source: edge.fromRef, target: edge.toRef, status: edge.status } })),
  };
}

// Start each connected component in its own area so unrelated records stay readable at first paint.
function seedParticles(cy, known, centerRef, linksByRef) {
  const remaining = new Map(cy.nodes().map(node => [node.id(), node]));
  const components = [];
  for (const root of remaining.values()) {
    const nodes = [root];
    remaining.delete(root.id());
    for (let i = 0; i < nodes.length; i++) {
      for (const {node} of linksByRef.get(nodes[i].id()) || []) {
        if (!remaining.has(node.ref)) continue;
        nodes.push(remaining.get(node.ref)); remaining.delete(node.ref);
      }
    }
    nodes.sort((a,b) => Number(b.id() === centerRef) - Number(a.id() === centerRef)
      || b.data('degree') - a.data('degree') || a.id().localeCompare(b.id()));
    components.push({ nodes, size: 80 + Math.sqrt(nodes.length - 1) * 60 });
  }
  components.sort((a,b) => b.size - a.size || a.nodes[0].id().localeCompare(b.nodes[0].id()));
  const area = components.reduce((sum, component) => sum + component.size ** 2, 0);
  const width = Math.sqrt(area * Math.max(0.7, Math.min(2, cy.width() / Math.max(1,cy.height()))));
  let left = 0, top = 0, rowHeight = 0;
  const particles = [];
  for (const { nodes, size } of components) {
    if (left && left + size > width) { top += rowHeight; left = 0; rowHeight = 0; }
    let anchorX = left + size / 2, anchorY = top + size / 2;
    const survivors = nodes.map(node => known.get(node.id())).filter(Boolean);
    if (survivors.length) {
      anchorX = survivors.reduce((sum,p) => sum + p.x, 0) / survivors.length;
      anchorY = survivors.reduce((sum,p) => sum + p.y, 0) / survivors.length;
    }
    nodes.forEach((node, i) => {
      const angle = i * Math.PI * (3 - Math.sqrt(5)), radius = 24 * Math.sqrt(i);
      const start = known.get(node.id());
      particles.push({ id: node.id(), node, anchorX, anchorY, x: start?.x ?? anchorX + radius * Math.cos(angle),
        y: start?.y ?? anchorY + radius * Math.sin(angle) });
    });
    left += size; rowHeight = Math.max(rowHeight, size);
  }
  return particles;
}

function createCanvas(container, callbacks, showZoom, showPreview) {
  const cy = cytoscape({ container, elements: [], style, layout: { name: 'preset' },
    minZoom: 0.025, maxZoom: 4, boxSelectionEnabled: false, autounselectify: true });
  const media = window.matchMedia('(prefers-reduced-motion: reduce)');
  let simulation, particles = new Map(), topology, scope, globalSnapshot, grabbed, moved = false;
  let cameraUntouched = true, active = true, paused = false, hovered, preview, selected, highlighted;
  let lastTap, zoomFrame;

  function fit() {
    if (!active || !container.clientWidth || !container.clientHeight || !cy.nodes().length) return;
    cy.fit(cy.elements(), 38);
    if (cy.zoom() > 1.35) { cy.zoom(1.35); cy.center(); }
  }
  function paint() {
    cy.nodes().positions(node => {
      const point = particles.get(node.id());
      return node.grabbed() ? false : { x: point.x, y: point.y };
    });
  }
  function resume() {
    if (!active || !simulation || particles.size < 2 || paused || (selected && !grabbed) || document.hidden || simulation.alpha() <= simulation.alphaMin()) return;
    if (media.matches) {
      simulation.stop().tick(particles.size > 600 ? 24 : 60).alpha(0);
      paint();
      if (cameraUntouched) fit();
    } else simulation.restart();
  }
  function highlight(force = false) {
    const ref = [preview, hovered, selected].find(id => id && cy.hasElementWithId(id));
    showPreview(ref ? cy.getElementById(ref).data('title') : '');
    if (!force && ref === highlighted) return;
    highlighted = ref;
    cy.batch(() => {
      cy.elements().removeClass('subdued current neighbor incident');
      if (!ref) return;
      const node = cy.getElementById(ref);
      let group = node.closedNeighborhood();
      // Follow the path through the step, without crossing into a sibling
      // task or another goal via a shared result.
      if (node.data('kind') === 'goal') group = group.union(node.successors());
      if (node.data('kind') === 'task' && group.nodes('[kind = "step"]').length) {
        group = group.union(node.predecessors());
      }
      cy.elements().difference(group).addClass('subdued');
      group.nodes().addClass('neighbor'); group.edges().addClass('incident');
      node.addClass('current');
    });
  }
  function positions() { return new Map(cy.nodes().map(node => [node.id(), { ...node.position() }])); }
  function update(view, centerRef) {
    const elements = elementsFor(view);
    const key = JSON.stringify([elements.nodes.map(n => n.data.id).sort(), elements.edges.map(e =>
      JSON.stringify([e.data.id, e.data.source, e.data.target])).sort()]);
    if (topology === key && scope === centerRef) {
      cy.json({ elements }); highlight(true); return;
    }
    simulation?.stop();
    const old = positions(), entering = !!centerRef && scope !== centerRef;
    if (entering && !scope) globalSnapshot = old.size ? { key: topology, positions: old, pan: {...cy.pan()}, zoom: cy.zoom() } : null;
    const leavingLocal = !centerRef && !!scope;
    const restoring = leavingLocal && globalSnapshot;
    const known = entering ? new Map() : restoring?.positions || old;
    cameraUntouched = !restoring && (entering || leavingLocal || !old.size || cameraUntouched);
    grabbed = null; moved = false; hovered = null;
    cy.json({ elements });
    const nodes = seedParticles(cy, known, centerRef, view.links);
    particles = new Map(nodes.map(point => [point.id, point]));
    // d3-force mutates its own particles and links. The source records stay in React.
    const links = elements.edges.map(({ data }) => ({ source: data.source, target: data.target }));
    const spring = forceLink(links).id(point => point.id).distance(82);
    simulation = forceSimulation(nodes).stop().alphaDecay(0.055).alphaMin(0.014).velocityDecay(0.4)
      .force('link', spring)
      .force('charge', forceManyBody().strength(-160).distanceMax(320))
      .force('collision', forceCollide(point => point.node.data('size') / 2 + 11))
      .force('x', forceX(point => point.anchorX).strength(0.024))
      .force('y', forceY(point => point.anchorY).strength(0.024))
      .on('tick', paint).on('end', () => { if (cameraUntouched) fit(); });
    const exactRestore = restoring && restoring.key === key;
    simulation.alpha(exactRestore ? 0 : known.size ? 0.26 : 0.82);
    if (!known.size && nodes.length > 1) simulation.tick(5);
    paint();
    if (restoring) cy.viewport({ zoom: restoring.zoom, pan: restoring.pan });
    else if (cameraUntouched) fit();
    topology = key; scope = centerRef;
    highlight(true);
    if (nodes.length > 1) resume();
  }
  function release() {
    if (!grabbed) return;
    grabbed.fx = grabbed.fy = null;
    grabbed = null;
    if (moved) {
      simulation.alpha(Math.max(0.24, simulation.alpha())); resume();
    }
    moved = false;
  }
  cy.on('grab', 'node', event => {
    release();
    grabbed = particles.get(event.target.id());
    if (!grabbed) return;
    const {x,y} = event.target.position();
    grabbed.fx = grabbed.x = x; grabbed.fy = grabbed.y = y;
    cameraUntouched = false;
  });
  cy.on('drag', 'node', event => {
    if (!grabbed || grabbed.id !== event.target.id()) return;
    const {x,y} = event.target.position();
    grabbed.fx = grabbed.x = x; grabbed.fy = grabbed.y = y;
    moved = true;
    simulation.alpha(Math.max(0.36, simulation.alpha()));
    if (!media.matches) resume();
  });
  cy.on('free', 'node', release);
  cy.on('dragpan scrollzoom pinchzoom', () => { cameraUntouched = false; });
  cy.on('mouseover mouseout', 'node', event => {
    hovered = event.type === 'mouseover' ? event.target.id() : null;
    if (hovered) cameraUntouched = false;
    container.style.cursor = hovered ? 'pointer' : ''; highlight();
  });
  // Cytoscape reports a dbltap for two taps within its interval even across different targets.
  cy.on('tap', event => {
    const ref = event.target === cy ? null : event.target.isNode() ? event.target.id() : undefined;
    const same = ref && lastTap?.ref === ref && performance.now() - lastTap.at <= cy.multiClickDebounceTime();
    lastTap = ref ? { ref, at: performance.now(), same } : null;
    if (ref !== undefined) callbacks.current.onSelect(ref);
    if (ref) { cameraUntouched = false; simulation?.stop(); }
  });
  cy.on('dbltap', 'node', event => {
    if (lastTap?.same && lastTap.ref === event.target.id()) callbacks.current.onOpenNode?.(lastTap.ref);
    lastTap = null;
  });
  cy.on('zoom', () => {
    if (!zoomFrame) zoomFrame = requestAnimationFrame(() => { zoomFrame = null; showZoom(cy.zoom()); });
  });
  function visibility() {
    if (document.hidden) { simulation?.stop(); release(); hovered = null; highlight(); }
    else resume();
  }
  const syncMotion = () => { simulation?.stop(); resume(); };
  media.addEventListener('change', syncMotion);
  document.addEventListener('visibilitychange', visibility);
  function resize() {
    if (!active || !container.clientWidth || !container.clientHeight) return;
    cy.resize();
    if (cameraUntouched) fit();
    else if (selected && cy.hasElementWithId(selected)) {
      const point = cy.getElementById(selected).renderedPosition();
      const offset = (x, limit) => Math.max(32, Math.min(x, limit - 32)) - x;
      const x = offset(point.x, cy.width()), y = offset(point.y, cy.height());
      if (x || y) cy.panBy({ x, y });
    }
  }
  const observer = new ResizeObserver(resize);
  observer.observe(container);
  return {
    update,
    setActive(value) {
      active = value;
      if (active) { resize(); resume(); }
      else { simulation?.stop(); release(); hovered = null; highlight(); }
    },
    mark(ref, previewRef) {
      const previous = selected;
      selected = ref; preview = previewRef;
      if (ref) simulation?.stop();
      else if (previous) resume();
      if (previewRef) cameraUntouched = false;
      highlight();
    },
    center(ref) {
      const node = cy.getElementById(ref);
      if (!node.length) return false;
      cameraUntouched = false; simulation?.stop(); cy.zoom(Math.max(0.95, cy.zoom())); cy.center(node);
      return true;
    },
    pause(value) { paused = value; if (paused) simulation?.stop(); else resume(); },
    fit() { cameraUntouched = false; fit(); },
    zoomBy(factor) { cameraUntouched = false; cy.zoom({ level: cy.zoom() * factor, renderedPosition: { x: cy.width()/2, y: cy.height()/2 } }); },
    panBy(delta) { cameraUntouched = false; cy.panBy(delta); },
    destroy() {
      simulation?.stop(); observer.disconnect(); media.removeEventListener('change', syncMotion);
      document.removeEventListener('visibilitychange', visibility); cancelAnimationFrame(zoomFrame); cy.destroy();
    },
  };
}

export default function GraphCanvas({ view, selectedRef, previewRef, onSelect, onOpenNode, focus, localRef, active = true }) {
  const surface = useRef(null), canvas = useRef(null), callbacks = useRef(null);
  const appliedFocus = useRef(null);
  const [zoom,setZoom] = useState(1), [paused,setPaused] = useState(false), [previewTitle,setPreviewTitle] = useState('');
  callbacks.current = { onSelect, onOpenNode };
  useLayoutEffect(() => {
    canvas.current = createCanvas(surface.current, callbacks, setZoom, setPreviewTitle);
    return () => { canvas.current.destroy(); canvas.current = null; };
  }, []);
  useLayoutEffect(() => { canvas.current.setActive(active); }, [active]);
  useLayoutEffect(() => { if (active) canvas.current.update(view,localRef); }, [view,localRef,active]);
  useLayoutEffect(() => { canvas.current.mark(selectedRef,previewRef); }, [selectedRef,previewRef]);
  useLayoutEffect(() => {
    if (active && focus && focus !== appliedFocus.current && canvas.current.center(focus.ref)) appliedFocus.current = focus;
  }, [focus,active,view]);
  useLayoutEffect(() => { canvas.current.pause(paused); }, [paused]);
  function keyboard(event) {
    const steps = { ArrowUp:{x:0,y:50}, ArrowDown:{x:0,y:-50}, ArrowLeft:{x:50,y:0}, ArrowRight:{x:-50,y:0} };
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    if (steps[event.key]) canvas.current.panBy(steps[event.key]);
    else if (['+','='].includes(event.key)) canvas.current.zoomBy(1.3);
    else if (event.key === '-') canvas.current.zoomBy(1/1.3);
    else if (event.key === 'Home') canvas.current.fit();
    else if (event.key === 'Enter' && selectedRef && onOpenNode) onOpenNode(selectedRef);
    else return;
    event.preventDefault();
  }
  return <div className="rg-stage">
    <div className="rg-canvas" ref={surface} tabIndex={0} role="group" aria-label="关系图。方向键平移，加减号缩放，Home 适应视野。可在节点目录查找记录。" onKeyDown={keyboard}/>
    {previewTitle && <div className="rg-hover-label" role="status">{previewTitle}</div>}
    {!view.nodes.length && <div className="rg-empty"><Network size={28}/><strong>当前范围还没有关联</strong><span>可以切换范围，或在「浏览」里查找记录。</span></div>}
    <div className="rg-camera" role="group" aria-label="画布控制">
      <button type="button" aria-label="放大" title="放大" onClick={() => canvas.current.zoomBy(1.3)}><Plus size={16}/></button>
      <button type="button" aria-label="缩小" title="缩小" onClick={() => canvas.current.zoomBy(1/1.3)}><Minus size={16}/></button>
      <button type="button" title={'适应视野 · 当前 ' + Math.round(zoom * 100) + '%'} onClick={() => canvas.current.fit()}>适应</button>
      <button type="button" className="rg-motion" aria-pressed={paused} onClick={() => setPaused(!paused)}>{paused ? '继续布局' : '暂停布局'}</button>
    </div>
  </div>;
}
