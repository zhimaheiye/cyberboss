import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AssistantRuntimeProvider, useExternalStoreRuntime, useAuiState, ThreadPrimitive, MessagePrimitive, ComposerPrimitive, ActionBarPrimitive, AttachmentPrimitive, MessageNotSentError } from '@assistant-ui/react';
import { MarkdownTextPrimitive } from '@assistant-ui/react-markdown';
import remarkGfm from 'remark-gfm';
import RunProgress, { chatRunStatus } from './RunProgress';
import { pageNames } from './WorkspaceNav';
import ReminderActions from './ReminderActions';
import MessageSave from './MessageSave';
import ImageMaterialActions from './ImageMaterialActions';
import { safeHref, WorkspaceLink, remarkWorkspaceLinks } from './LocalLinks';
import { ArrowUp, ArrowDown, Paperclip, Square, Copy, X, Sparkles, Bell, LoaderCircle, ChevronRight, ListChecks } from 'lucide-react';
import { api, Button, Dialog, Form, Field, fmt, labels, useWorkbench, Empty } from './shared';

const OpenRun = React.createContext(null);

function readImage(file) { return new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.onerror = () => reject(new Error('图片读取失败')); reader.readAsDataURL(file); }); }
function createAttachmentAdapter(toast) { return {
  accept: 'image/png,image/jpeg,image/webp',
  async add({ file }) {
    try {
      if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) throw new Error('请使用 PNG、JPEG 或 WebP 图片');
      if (file.size > 8 * 1024 * 1024) throw new Error('每张图片最多 8 MB');
      return { id: crypto.randomUUID(), type: 'image', name: file.name, file, contentType: file.type,
        content: [{ type: 'image', image: await readImage(file) }], status: { type: 'requires-action', reason: 'composer-send' } };
    } catch (error) { toast(error.message, true); throw error; }
  },
  async send(attachment) { return { ...attachment, status: { type: 'complete' } }; },
  async remove() {},
}; }
function convertMessage(message) {
  return { id: message.id, role: message.role === 'system' ? 'assistant' : message.role,
    content: [{ type: 'text', text: message.text || '' }], createdAt: new Date(message.createdAt),
    ...(message.role !== 'user' ? { status: message.streaming ? { type: 'running' } : { type: 'complete', reason: 'stop' } } : {}),
    attachments: message.role === 'user' ? (message.images || []).filter(i=>!i.expiredAt).map(image => ({ id: image.id, name: image.name, type: 'image', status: { type: 'complete' }, content: [{ type: 'image', image: `/api/chat-image?id=${encodeURIComponent(image.id)}` }] })) : [],
    metadata: { custom: { kind: message.kind, delivery: message.delivery, streaming: message.streaming, runId:message.runId, queued:message.queued, canSteer:message.canSteer } },
  };
}
function ImageAttachment({ removable = false }) {
  const attachment = useAuiState(s => s.attachment);
  const url = attachment.content?.find(part => part.type === 'image')?.image;
  return <AttachmentPrimitive.Root className="attachment">
    {url && <a href={url} target="_blank" rel="noreferrer"><img src={url} alt={attachment.name}/></a>}
    <span>{attachment.name}</span>{removable && <AttachmentPrimitive.Remove className="attachment-remove" aria-label="移除图片"><X size={14}/></AttachmentPrimitive.Remove>}
  </AttachmentPrimitive.Root>;
}
const DraftAttachment = () => <ImageAttachment removable/>;
const Markdown = () => <MarkdownTextPrimitive className="markdown" smooth={false} remarkPlugins={[remarkGfm, remarkWorkspaceLinks]} urlTransform={safeHref} components={{ img: () => null, a: ({ node, ...props }) => <WorkspaceLink {...props}/> }}/>;
function QueueSend({ runtime }) {
  const canSend = useAuiState(s=>s.composer.canSend);
  return <button type="button" className="send-button" disabled={!canSend} aria-label="加入发送队列" title="加入发送队列" onClick={()=>runtime.thread.composer.send()}><ArrowUp size={20}/></button>;
}
function Message() {
  const message = useAuiState(s => s.message);
  const {state, refresh, toast}=useWorkbench();
  const openRun = React.useContext(OpenRun);
  // The thread already shows one live status below the messages.
  if (message.metadata.isOptimistic) return null;
  const original=state.messages.find(m=>m.id===message.id);
  const user = message.role === 'user', meta = message.metadata.custom || {};
  const notice = ['proactive','reminder'].includes(meta.kind);
  const name = { proactive:'主动消息', reminder:'到点提醒', error:'运行提示' }[meta.kind];
  if(meta.kind==='topic')return <MessagePrimitive.Root className="topic-divider" id={`message-${message.id}`}>新话题 · {fmt(message.createdAt)}</MessagePrimitive.Root>;
  return <MessagePrimitive.Root className={`chat-message ${user ? 'from-user' : 'from-agent'} ${meta.kind || ''}`} id={`message-${message.id}`}>
    <div className="message-content">
      {name && <div className="message-meta">{notice && <Bell size={14}/>}<strong>{name}</strong><time>{fmt(message.createdAt)}</time></div>}
      <div className="message-bubble">
        {original?.pageContext && <small className="message-context">{original.pageContext.page === 'checklists' ? '清单革命' : pageNames.get(original.pageContext.page)}{original.pageContext.habitTitle && ' · ' + original.pageContext.habitTitle}</small>}
        <MessagePrimitive.Parts components={{ Text: Markdown }}/><div className="attachments"><MessagePrimitive.Attachments components={{ Attachment: ImageAttachment }}/></div>
      </div>
      {user && original?.images?.length>0 && <ImageMaterialActions message={original}/>}
      {original && notice && <ReminderActions message={original}/>}
      {!meta.streaming && <div className="message-actions">
        {meta.delivery && <small className="delivery">{meta.delivery}</small>}
        {meta.queued && meta.canSteer && <Button className="text-button steer-button" title="不中断当前回复，立即插话并入本轮处理" onClick={async () => {
          const res = await api('chat/steer', { id: message.id });
          await refresh();
          if (res?.alreadyRunning) toast('这条消息已开始回复');
        }}><ArrowUp size={13}/>立即发送</Button>}
        <ActionBarPrimitive.Root><ActionBarPrimitive.Copy className="icon-button" title="复制消息" aria-label="复制消息"><Copy size={15}/></ActionBarPrimitive.Copy></ActionBarPrimitive.Root>
        {original && (original.text || original.images?.some(i=>!i.expiredAt)) && <MessageSave message={original}/>}
        {meta.runId && <button type="button" className="icon-button" onClick={()=>openRun(meta.runId)} aria-haspopup="dialog" title="查看执行详情" aria-label="查看执行详情"><ListChecks size={16}/></button>}
        {!name && <time>{fmt(message.createdAt)}</time>}
      </div>}
    </div>
  </MessagePrimitive.Root>;
}
function Approval({ approval }) {
  const { refresh } = useWorkbench();
  return <div className="approval"><h3>这一步需要你处理</h3><pre>{approval.command || approval.reason || approval.params?.message || approval.method}</pre>
    {approval.method === 'item/tool/requestUserInput' ? <Form submit="提交回答" onSave={async data => {
      const answers = Object.fromEntries((approval.params.questions || []).map(q => [q.id, { answers: [data.get(q.id)] }]));
      await api('approval', { id: approval.requestId, answers }); await refresh();
    }}>{(approval.params.questions || []).map(q => <Field key={q.id} label={q.question}>
      <input name={q.id} list={`answers-${q.id}`} required/><datalist id={`answers-${q.id}`}>{(q.options || []).map(o => <option key={o.label} value={o.label}/>)}</datalist></Field>)}</Form>
      : <div className="actions"><Button className="primary" onClick={async () => { await api('approval', { id: approval.requestId, accept:true }); await refresh(); }}>允许这一次</Button><Button onClick={async () => { await api('approval', { id: approval.requestId, accept:false }); await refresh(); }}>拒绝</Button></div>}
  </div>;
}
export default function Chat({ active }) {
  const { state, connected, refresh, toast, draft, clearDraft, messageFocus } = useWorkbench();
  const [sending, setSending] = useState(false), [stopping, setStopping] = useState(false);
  const [filter,setFilter]=useState('all');
  const [detailId,setDetailId]=useState(null);
  const detail = detailId && state.runs.find(r=>r.id===detailId);
  useEffect(()=>{ if(!active) setDetailId(null); },[active]);
  useEffect(()=>{
    if(!messageFocus)return;
    setFilter('all');
    let inner;const frame=requestAnimationFrame(()=>{inner=requestAnimationFrame(()=>document.getElementById(`message-${messageFocus.id}`)?.scrollIntoView({block:'center',behavior:'smooth'}));});
    return()=>{cancelAnimationFrame(frame);if(inner)cancelAnimationFrame(inner);};
  },[messageFocus]);
  const submitted = useRef(null);
  const activeRun = state.runs.findLast(r => r.status === 'running' && !r.background);
  const running = sending || state.pendingChats.length > 0 || (state.agent.busy && !state.agent.background);
  const messages = useMemo(() => {
    const runs = new Map(state.runs.filter(r=>!r.background && r.status!=='running').map(r=>[r.queueId,r]));
    const replied = new Set(state.messages.map(m=>m.replyTo).filter(Boolean));
    const activeRequest = activeRun && state.messages.find(m => m.id === activeRun.queueId);
    const turnSteerable = !!activeRun && !activeRun.cancelRequested && !stopping && connected
      && !activeRequest?.pageContext?.goalMode && !activeRequest?.decisionMatrixId;
    const items = state.messages.filter(m=>filter==='all'||(filter==='notices'?['proactive','reminder'].includes(m.kind):!['proactive','reminder'].includes(m.kind))).map(message => {
      // Keep failed or interrupted turns inspectable even when there was no reply.
      const queued = state.pendingChats.includes(message.id);
      const canSteer = queued && turnSteerable && !message.pageContext?.goalMode && !message.decisionMatrixId;
      const steeredRun = message.steeredIntoRunId ? state.runs.find(r => r.id === message.steeredIntoRunId) : null;
      const steerEntry = steeredRun?.steered?.find(s => s.messageId === message.id);
      const run = runs.get(message.replyTo || message.id);
      const showRun = run && (message.replyTo || !replied.has(message.id));
      let delivery = '';
      if (queued) delivery = '排队中';
      else if (message.steeredIntoRunId) {
        delivery = steeredRun?.status === 'running'
          ? (steerEntry?.consumedAt ? '已插话' : '即将插话')
          : steeredRun && steeredRun.status !== 'completed'
            ? `已插话 · ${labels[steeredRun.status] || steeredRun.status}`
            : '已插话';
      } else if (run && run.status !== 'completed' && showRun) delivery = labels[run.status] || run.status;
      const runId = message.steeredIntoRunId
        ? (steeredRun && !['running', 'completed'].includes(steeredRun.status) ? steeredRun.id : undefined)
        : (showRun ? run.id : undefined);
      return { ...message, delivery, queued, canSteer, runId };
    });
    const text = state.agent.text || activeRun?.latestUpdate;
    if (filter!=='notices' && text && state.agent.busy && !state.agent.background) items.push({ id:`stream-${state.agent.startedAt}`, role:'assistant', text, createdAt:state.agent.startedAt, streaming:true });
    return items;
  }, [state.messages, state.runs, state.pendingChats, state.agent, activeRun, filter, stopping, connected]);
  const adapter = useMemo(() => createAttachmentAdapter(toast), [toast]);
  const runtime = useExternalStoreRuntime({ messages, convertMessage, isRunning:running, isSendDisabled:!connected || sending || stopping,
    adapters:{ attachments:adapter },
    onNew:async message => {
      const images = (message.attachments || []).map(a => ({ name:a.name, data:a.content.find(p => p.type === 'image')?.image?.split(',')[1] }));
      const payload = { text:message.content.filter(p => p.type === 'text').map(p => p.text).join('\n'), images };
      if (images.length > 4 || (message.attachments || []).reduce((n,a) => n + (a.file?.size || 0),0) > 20*1024*1024) {
        toast('每次最多 4 张图片，总计不超过 20 MB', true); throw new MessageNotSentError('图片超出限制');
      }
      const signature = JSON.stringify(payload);
      if (submitted.current?.signature !== signature) submitted.current = { signature, requestId:crypto.randomUUID() };
      setSending(true);
      try {
        await api('chat', { ...payload, requestId:submitted.current.requestId });
        submitted.current = null;
      } catch (error) {
        setSending(false); toast(`${error.message}。内容已保留，可重试发送。`, true); throw new MessageNotSentError(error.message);
      }
      // A refresh failure after accepted POST must never restore and resend a successful message.
      try { await refresh(); } finally { setSending(false); }
    },
    onCancel:async () => { setStopping(true); try { await api('chat/cancel', {}); await refresh(); } catch(error) { toast(error.message,true); } finally { setStopping(false); } },
  });
  useEffect(() => { if (draft) { setFilter('all');runtime.thread.composer.setText(draft); clearDraft(); } }, [draft, runtime, clearDraft]);
  return <div className="chat-page" hidden={!active}>
    <AssistantRuntimeProvider runtime={runtime}><ThreadPrimitive.Root className="thread">
      <div className="chat-topbar">
        <select aria-label="消息范围" value={filter} onChange={e=>setFilter(e.target.value)}><option value="all">全部消息</option><option value="chat">只看对话</option><option value="notices">只看提醒</option></select>
        <Button disabled={running} onClick={async()=>{await api('chat/new-topic',{});setFilter('chat');await refresh();toast('已开启新话题');}}>新话题</Button></div>
      <ThreadPrimitive.Viewport className="thread-viewport">
        {!messages.length && (filter==='notices' ? <Empty title="暂无提醒"/> : <div className="chat-welcome"><div className="welcome-icon"><Sparkles size={28}/></div><h2>和工作台对话</h2><div className="suggestions">{['看看最近还有什么没做的事','帮我安排接下来的一小时','帮我记住一件事'].map(text => <button key={text} className="secondary" onClick={() => runtime.thread.composer.setText(text)}>{text}</button>)}</div></div>)}
        <OpenRun.Provider value={setDetailId}><ThreadPrimitive.Messages components={{ UserMessage:Message, AssistantMessage:Message, SystemMessage:Message }}/></OpenRun.Provider>
        {filter!=='notices' && (activeRun
          ? <button type="button" className="text-button chat-progress" onClick={()=>setDetailId(activeRun.id)} aria-haspopup="dialog" title="查看执行详情">
              <LoaderCircle size={15} className="spin"/><span role="status">{chatRunStatus(activeRun)}</span><ChevronRight size={14}/>
            </button>
          : sending && <p className="chat-progress" role="status"><LoaderCircle size={15} className="spin"/>正在发送…</p>)}
        {state.agent.approvals.map(a => <Approval key={a.requestId} approval={a}/>)}
      </ThreadPrimitive.Viewport>
      <div className="composer-dock"><ThreadPrimitive.ScrollToBottom className="scroll-latest secondary" aria-label="回到最新消息"><ArrowDown size={16}/>最新消息</ThreadPrimitive.ScrollToBottom>
        <ComposerPrimitive.Root className="composer"><ComposerPrimitive.AttachmentDropzone className="composer-dropzone">
          <div className="attachments"><ComposerPrimitive.Attachments components={{ Attachment:DraftAttachment }}/></div>
          <ComposerPrimitive.Input className="composer-input" placeholder={running?'可以继续发送，默认排队，可点「立即发送」插话…':'发消息，或粘贴、拖入截图…'} title="Enter 发送 · Shift+Enter 换行" aria-label="消息内容" rows={1} maxRows={8} maxLength={50000} submitMode="enter"
            onKeyDown={e=>{if(running&&e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent.isComposing&&e.keyCode!==229){e.preventDefault();runtime.thread.composer.send();}}}/>
          <div className="composer-actions"><ComposerPrimitive.AddAttachment className="icon-button" title="添加 PNG、JPEG 或 WebP 图片" aria-label="添加图片"><Paperclip size={19}/></ComposerPrimitive.AddAttachment><span className="spacer"/>
            {running && <ComposerPrimitive.Cancel className="secondary" disabled={sending || stopping} aria-label="停止回复和排队消息" title="停止回复和排队消息">{stopping ? <LoaderCircle size={18} className="spin"/> : <Square size={16}/>}停止</ComposerPrimitive.Cancel>}
            {running ? <QueueSend runtime={runtime}/> : <ComposerPrimitive.Send className="send-button" aria-label="发送消息" title="发送消息"><ArrowUp size={20}/></ComposerPrimitive.Send>}
          </div>
        </ComposerPrimitive.AttachmentDropzone></ComposerPrimitive.Root>
        {!connected && <p className="composer-caption">本机服务未连接，草稿保留在当前页面</p>}
      </div>
    </ThreadPrimitive.Root></AssistantRuntimeProvider>
    {detail && <Dialog title="执行详情" wide onClose={()=>setDetailId(null)}>
      {(detail.error || detail.note) && <p>{detail.error || detail.note}</p>}
      <RunProgress run={detail} expanded/>
    </Dialog>}
  </div>;
}
