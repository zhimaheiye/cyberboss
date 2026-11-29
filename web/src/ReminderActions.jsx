import React from 'react';
import { Button, api, tool, useWorkbench } from './shared';
import HandledToday from './HandledToday';

export default function ReminderActions({ message, onNavigate }) {
  const { state, refresh, openJob, openSource } = useWorkbench();
  return <div className="actions">
    {message.materialImages?.map(image=><a className="secondary" key={image.id} href={'/api/chat-image?id='+encodeURIComponent(image.id)} target="_blank" rel="noreferrer">查看原图 · {image.name}</a>)}
    {message.foregroundItems?.map(item=>{
      const binding=state.foreground?.links.find(link=>link.key===item.key);
      return <React.Fragment key={item.key}><Button onClick={async()=>{await openSource(binding || item);onNavigate?.();}}>
        {item.source==='note'?'打开笔记':'打开待办'} · {binding?.source==='note'?binding.id.replace(/\.md$/i,''):item.title}
      </Button>{binding && <Button onClick={async()=>{await tool('cb_foreground',{action:'remove',source:binding.source,id:binding.id,key:item.key});await refresh();}}>结束这条应用提醒</Button>}</React.Fragment>;
    })}
    {message.unread && <Button onClick={async () => { await api('read', { id:message.id }); await refresh(); }}>知道了</Button>}
    {!message.jobException && !message.verificationException && message.jobId && <HandledToday jobId={message.jobId} messageDate={message.createdAt}/>}
    {message.jobId && <Button onClick={() => { openJob(message.jobId); onNavigate?.(); }}>查看事项</Button>}
  </div>;
}
