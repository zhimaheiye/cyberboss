import React, { useEffect, useRef, useState } from 'react';
import { GripVertical } from 'lucide-react';
import { api, useWorkbench } from './shared';

// Measure the unmoving slots. The cards inside them can move freely, even
// when a compact countdown crosses an expanded recovery forecast.
function preview({ list, from, grab, y }) {
  const slots = Array.from(list.children, node => node.getBoundingClientRect());
  const origin = slots[from];
  const offset = Math.max(slots[0].top - origin.top, Math.min(y - grab - origin.top, slots.at(-1).bottom - origin.bottom));
  let to = from;
  if (offset < 0) {
    while (to > 0 && origin.top + offset < slots[to - 1].top + slots[to - 1].height / 2) to--;
  } else {
    while (to < slots.length - 1 && origin.bottom + offset > slots[to + 1].top + slots[to + 1].height / 2) to++;
  }
  return { from, to, offset, height: origin.height };
}

function shift(index, drag) {
  if (!drag) return 0;
  if (index === drag.from) return drag.offset;
  if (index > drag.from && index <= drag.to) return -drag.height;
  if (index < drag.from && index >= drag.to) return drag.height;
  return 0;
}

export default function TimerPriorityList({ items, children }) {
  const { refresh, toast } = useWorkbench();
  const session = useRef(null), suppressClick = useRef(false);
  const [drag, setDrag] = useState(null);
  const [pending, setPending] = useState(null);
  const [menu, setMenu] = useState('');
  const [announcement, setAnnouncement] = useState('');
  const ids = items.map(item => item.id);
  const order = ids.join(',');
  const byId = new Map(items.map(item => [item.id, item]));
  const visible = pending?.original === order ? pending.ids.map(id => byId.get(id)) : items;

  function cancel() {
    if (!session.current) return;
    cancelAnimationFrame(session.current.frame);
    session.current = null;
    setDrag(null);
  }
  useEffect(() => {
    const escape = event => {
      if (event.key === 'Escape') { cancel(); setMenu(''); }
    };
    window.addEventListener('keydown', escape);
    window.addEventListener('blur', cancel);
    return () => {
      window.removeEventListener('keydown', escape);
      window.removeEventListener('blur', cancel);
      cancel();
    };
  }, [order]);

  async function move(from, to) {
    if (pending || from === to || to < 0 || to >= ids.length) return;
    const next = ids.slice();
    const [id] = next.splice(from, 1);
    next.splice(to, 0, id);
    setMenu('');
    setPending({ original: order, ids: next });
    try {
      await api('panel', { action: 'move', id, position: to + 1, previousIds: ids });
      setAnnouncement(items[from].title + ' 已移至第 ' + (to + 1) + ' 位');
    } catch (error) {
      toast(error.message, true);
    } finally {
      await refresh();
      setPending(null);
    }
  }

  function begin(event, from) {
    if (!event.isPrimary || event.button !== 0 || session.current || pending) return;
    const handle = event.currentTarget;
    const slot = handle.closest('li');
    handle.setPointerCapture(event.pointerId);
    suppressClick.current = false;
    session.current = { pointer: event.pointerId, list: slot.parentElement, from,
      grab: event.clientY - slot.getBoundingClientRect().top, start: event.clientY, y: event.clientY, order };
  }

  function track(event) {
    const s = session.current;
    if (!s || s.pointer !== event.pointerId) return;
    s.y = event.clientY;
    if (!s.moving && Math.abs(s.y - s.start) < 4) return;
    s.moving = true;
    suppressClick.current = true;
    if (s.frame) return;
    const draw = () => {
      if (session.current !== s) return;
      s.frame = null;
      if (s.list.children.length !== ids.length) return cancel();
      const bounds = s.list.getBoundingClientRect();
      const speed = s.y < 56 && bounds.top < 0 ? -12 :
        s.y > window.innerHeight - 56 && bounds.bottom > window.innerHeight ? 12 : 0;
      if (speed) {
        window.scrollBy(0, speed);
        s.frame = requestAnimationFrame(draw);
      }
      setDrag(preview(s));
    };
    s.frame = requestAnimationFrame(draw);
  }
  function drop(event) {
    const s = session.current;
    if (!s || s.pointer !== event.pointerId) return;
    cancel();
    if (s.moving && s.order === order) {
      s.y = event.clientY;
      void move(s.from, preview(s).to);
    }
  }

  const last = visible.length - 1;
  return <>
    <div className="timer-heading"><h3>持续关注</h3>
      {last > 0 && <small>{pending ? '正在保存…' : drag ? '移至第 ' + (drag.to + 1) + ' 位' : '拖动调整优先级'}</small>}
    </div>
    <ol className={'timer-stack' + (drag ? ' sorting' : '')} aria-label="持续关注优先级">
      {visible.map((item, index) => <li key={item.id}>
        <div className={'timer-card' + (drag?.from === index ? ' lifted' : '')}
          style={drag ? { transform: 'translateY(' + shift(index, drag) + 'px)' } : undefined}>
          {last > 0 && <button type="button" className="timer-grip" aria-expanded={menu === item.id}
            aria-label={'调整优先级 · ' + item.title + '，第 ' + (index + 1) + ' 位'} aria-disabled={!!pending}
            title="拖动排序，点击选择位置，或按 ↑ ↓ 移动"
            onPointerDown={event => begin(event, index)} onPointerMove={track} onPointerUp={drop}
            onLostPointerCapture={cancel} onPointerCancel={cancel}
            onClick={event => {
              if (!pending && (!event.detail || !suppressClick.current)) setMenu(menu === item.id ? '' : item.id);
            }}
            onKeyDown={event => {
              const target = { ArrowUp: index - 1, ArrowDown: index + 1, Home: 0, End: last }[event.key];
              if (target !== undefined && !session.current) {
                event.preventDefault();
                void move(index, target);
              }
            }}><GripVertical size={17}/></button>}
          <div className="timer-body">{children(item)}</div>
          {last > 0 && menu === item.id && <div className="timer-moves">
            {[[0,'置顶'],[index - 1,'上移'],[index + 1,'下移'],[last,'置底']].map(([to, label]) =>
              <button type="button" className="text-button" key={label} disabled={!!pending || to < 0 || to > last || to === index}
                onClick={() => move(index, to)}>{label}</button>)}
          </div>}
        </div>
      </li>)}
    </ol>
    <span className="timer-announcement" role="status">{announcement}</span>
  </>;
}
