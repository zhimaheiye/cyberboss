import React, { useEffect, useState } from 'react';
import { api, Button, Dialog, Empty, fmt, useWorkbench } from './shared';
import ReminderActions from './ReminderActions';

export default function ReminderInbox({ close, openText }) {
  const { state, refresh } = useWorkbench();
  const [unreadOnly, setUnreadOnly] = useState(false), [pages, setPages] = useState([]);
  const [result, setResult] = useState(null), [error, setError] = useState(''), [attempt, setAttempt] = useState(0);
  const before = pages.at(-1) || '';
  const route = 'inbox?unread=' + Number(unreadOnly) + '&before=' + encodeURIComponent(before);
  useEffect(() => {
    const controller = new AbortController();
    setError('');
    api(route, undefined, {signal:controller.signal}).then(page => {
      if (controller.signal.aborted) return;
      if (before && (page.cursorExpired || !page.items.length)) {
        setPages(previous => previous.slice(0, -1)); return;
      }
      setResult({...page, route});
    }).catch(e => { if (!controller.signal.aborted) setError(e.message); });
    return () => controller.abort();
  }, [route, before, attempt, state.inbox.total, state.inbox.unread, state.inbox.recentUnread[0]?.id]);

  const page = result?.route === route ? result : null;
  return <Dialog title="提醒箱" onClose={close} className="reminder-inbox" wide>
    <div className="inbox-toolbar"><div className="segmented" role="group" aria-label="提醒范围">
      {[[false,'全部'],[true,'未读']].map(([value,label]) => <button key={label} type="button" aria-pressed={value === unreadOnly}
        className={value === unreadOnly ? 'selected' : ''} onClick={() => { setUnreadOnly(value); setPages([]); }}>{label}{value ? ' · ' + state.inbox.unread : ''}</button>)}
    </div><Button className="text-button" disabled={!state.inbox.unread} onClick={async () => {
      await api('read-all',{before:new Date().toISOString()}); await refresh();
    }}>全部标为已读</Button></div>
    {error && <div className="alert error" role="alert">{error} <Button onClick={() => setAttempt(n => n + 1)}>重新读取</Button></div>}
    {!page && !error && <p role="status">正在读取提醒…</p>}
    {page?.items.map(item => {
      const message = state.messages.find(m => m.id === item.id) || item;
      return <article className="inbox-item" key={message.id}>
        <Button className={message.unread ? 'notice unread' : 'notice'} onClick={() => openText(message)}>
          <small>{fmt(message.createdAt)} · {message.unread ? '未读' : '已读'}{message.pushStatus === 'failed' ? ' · 桌面推送失败' : ''}</small>
          <span>{message.text.slice(0, 220)}</span>
        </Button>
        <ReminderActions message={message} onNavigate={close}/>
      </article>;
    })}
    {page && !page.items.length && <Empty title={unreadOnly ? '没有未读提醒' : '还没有提醒'}/>}
    {(before || page?.next) && <nav className="actions" aria-label="提醒翻页">
      {before && <Button onClick={() => setPages(path => path.slice(0, -1))}>较新的提醒</Button>}
      {page?.next && <Button onClick={() => setPages(path => [...path, page.next])}>更早的提醒</Button>}
    </nav>}
  </Dialog>;
}
