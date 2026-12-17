import React, { useId, useState } from 'react';
import { ChevronDown, ChevronLeft, ChevronRight, Pencil, Timer } from 'lucide-react';
import { dateTime, day, remaining, timestamp, when } from './panel-time';

const localDay = ms => timestamp(dateTime(ms).slice(0, 10) + 'T00:00');
const time = ms => dateTime(ms).slice(11);
const date = ms => dateTime(ms).slice(0, 10);

// Clip each bar to its own Beijing calendar day, including short overnight timers.
function DayHours({ start, now, end }) {
  const from = Math.max(start, now);
  const to = Math.min(start + day, end);
  const label = start === localDay(now) ? '今天' : start === localDay(now) + day ? '明天' : date(start).slice(5);
  return <div className="countdown-hours">
    <div>
      <b>{label}</b>
      <span>{from === now ? '现在 ' : ''}{time(from)} – {to === start + day ? '24:00' : time(to)}</span>
    </div>
    <div className="countdown-track" aria-hidden="true">
      <i style={{ left: (from - start) / day * 100 + '%', right: (start + day - to) / day * 100 + '%' }}/>
    </div>
    <div className="countdown-ticks" aria-hidden="true">
      {['00', '06', '12', '18', '24'].map(hour => <span key={hour}>{hour}</span>)}
    </div>
  </div>;
}

function RangeCalendar({ today, last, now, end }) {
  const [selected, select] = useState(null);
  const chosen = Math.max(today, Math.min(selected ?? today, last));
  const month = date(chosen).slice(0, 7);
  const first = timestamp(month + '-01T00:00');
  // Compute the month length and Monday-based offset independently of host timezone.
  const [year, number] = month.split('-').map(Number);
  const days = new Date(Date.UTC(year, number, 0)).getUTCDate();
  const offset = (new Date(Date.UTC(year, number - 1, 1)).getUTCDay() + 6) % 7;
  const next = first + days * day;
  return <>
    <div className="countdown-month">
      <button type="button" className="icon-button" aria-label="上个月" disabled={first <= today}
        onClick={() => select(first - day)}><ChevronLeft size={16}/></button>
      <b>{year} 年 {number} 月</b>
      <button type="button" className="icon-button" aria-label="下个月" disabled={next > last}
        onClick={() => select(next)}><ChevronRight size={16}/></button>
    </div>
    <div className="countdown-grid">
      {Array.from('一二三四五六日', name => <small key={name}>{name}</small>)}
      {Array.from({ length: offset }, (_, i) => <span aria-hidden="true" key={'blank' + i}/>)}
      {Array.from({ length: days }, (_, i) => {
        const value = first + i * day;
        if (value < today || value > last) return <span key={value}>{i + 1}</span>;
        return <button key={value} type="button" aria-label={date(value) + (value === last ? '，最后一天' : '')}
          aria-current={value === today ? 'date' : undefined} aria-pressed={value === chosen}
          className={value === last ? 'last-day' : ''} onClick={() => select(value)}>{i + 1}</button>;
      })}
    </div>
    <div className="countdown-jumps">
      <button type="button" className="text-button" onClick={() => select(today)}>今天</button>
      <small>点日期查看时段</small>
      <button type="button" className="text-button" onClick={() => select(last)}>最后一天</button>
    </div>
    <DayHours start={chosen} now={now} end={end}/>
  </>;
}

export default function CountdownCard({ item, now, edit }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const { title, end } = item;
  const today = localDay(now);
  // At exactly 00:00 the new day contains no remaining time.
  const last = localDay(end - 1);
  return <>
    <button type="button" className="panel-countdown" aria-expanded={open} aria-controls={id}
      onClick={() => setOpen(value => !value)}>
      <Timer size={16}/><span>{title}<small>{when(end, now, true)} 结束</small></span>
      <strong>{remaining(end - now)}</strong>
      <ChevronDown size={15} aria-hidden="true"/>
    </button>
    <div id={id} className="countdown-range" hidden={!open}>
      {open && <>
        <div className="countdown-cutoff">
          <div><small>截止时间 · 北京时间</small><b>{date(end)} {time(end)}</b></div>
          <button type="button" className="text-button" onClick={() => edit(item)}><Pencil size={14}/>编辑</button>
        </div>
        {end - now >= day
          ? <RangeCalendar today={today} last={last} now={now} end={end}/>
          : <>
              <DayHours start={today} now={now} end={end}/>
              {last > today && <DayHours start={last} now={now} end={end}/>}
            </>}
      </>}
    </div>
  </>;
}
