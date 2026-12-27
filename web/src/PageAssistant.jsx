import React, { useEffect, useRef, useState } from 'react';
import { ArrowUp, LoaderCircle, Mic, Square, Sparkles, X } from 'lucide-react';
import { pageNames } from './WorkspaceNav';
import { api, Button, useWorkbench } from './shared';
import { LinkText } from './LocalLinks';
import { chatRunStatus } from './RunProgress';

const Speech = window.SpeechRecognition || window.webkitSpeechRecognition;

function Dictation({ input, value, onChange, listening, setListening, onError }) {
  const active = useRef(null);
  useEffect(() => () => {
    const recognition = active.current;
    active.current = null;
    recognition?.abort();
  }, []);
  function toggle() {
    if (active.current) {
      active.current.stop();
      return;
    }
    let recognition;
    try {
      recognition = new Speech();
    } catch {
      onError('浏览器无法启动语音输入，点输入框后可按 Win + H 口述。');
      return;
    }
    recognition.lang = 'zh-CN';
    recognition.interimResults = true;
    recognition.continuous = true;
    const start = input.current.selectionStart;
    const end = input.current.selectionEnd;
    recognition.onresult = event => {
      if (active.current !== recognition) return;
      const transcript = Array.from(event.results, result => result[0].transcript).join('');
      onChange(value.slice(0, start) + transcript + value.slice(end));
    };
    function finish(event) {
      if (active.current !== recognition) return;
      active.current = null;
      setListening(false);
      if (event?.error) {
        const reason = event.error === 'not-allowed' ? '没有麦克风权限' : '浏览器语音输入暂时不可用';
        onError(reason + '，也可以点输入框后按 Win + H 口述。');
      }
      input.current?.focus();
    }
    recognition.onerror = recognition.onend = finish;
    onError('');
    active.current = recognition;
    setListening(true);
    try {
      recognition.start();
    } catch {
      finish({ error: 'unavailable' });
    }
  }
  return <Button className="text-button" onClick={toggle}>
    {listening ? <><Square size={14}/>结束口述</> : <><Mic size={15}/>口述</>}
  </Button>;
}

function PanelTurn({ message, replyOverride }) {
  const { state, openMessage, go, connected, refresh } = useWorkbench();
  const reply = replyOverride || state.messages.findLast(m => m.replyTo === message.id || m.steeredFrom?.includes(message.id));
  const run = message.steeredIntoRunId
    ? state.runs.find(r => r.id === message.steeredIntoRunId)
    : state.runs.findLast(r => r.queueId === message.id);
  const queued = state.pendingChats.includes(message.id);
  const steered = !!message.steeredIntoRunId;
  const steerEntry = steered ? run?.steered?.find(s => s.messageId === message.id) : null;
  const activeRun = state.runs.findLast(r => r.status === 'running' && !r.background);
  const activeRequest = activeRun && state.messages.find(m => m.id === activeRun.queueId);
  const canSteer = queued && !!activeRun && !activeRun.cancelRequested && connected
    && !activeRequest?.pageContext?.goalMode && !activeRequest?.decisionMatrixId
    && !message.pageContext?.goalMode && !message.decisionMatrixId;
  const pending = queued || run?.status === 'running';
  const status = queued ? '排队中'
    : steered && run?.status === 'running' ? (steerEntry?.consumedAt ? '已插话 · ' + chatRunStatus(run) : '即将插话')
    : pending && chatRunStatus(run);
  return <div className="panel-chat-turn">
    <p>{message.pageContext?.habitTitle && <strong>{message.pageContext.habitTitle} · </strong>}{message.text}</p>
    <div role="status">
      {reply ? <LinkText text={reply.text}/> : pending ? <><LoaderCircle className="spin" size={14}/> {status}</>
        : run?.error || run?.note || '请在对话中查看执行记录'}
    </div>
    <aside>
      {canSteer && <Button className="text-button" title="不中断当前回复，立即插话并入本轮处理" onClick={async () => {
        await api('chat/steer', { id: message.id });
        await refresh();
      }}>立即发送</Button>}
      {message.pageContext?.habitTitle && <Button className="text-button" onClick={() => go('habits', message.pageContext.targetId)}>核对记录</Button>}
      <Button className="text-button" onClick={() => openMessage(message.id)}>查看对话</Button>
    </aside>
  </div>;
}

function GoalInterview({page,targetId,start}) {
  const {state,refresh} = useWorkbench();
  const [previous,setPrevious] = useState(null);
  const [session,setSession] = useState('');
  const [value,setValue] = useState('');
  const [listening,setListening] = useState(false);
  const [sending,setSending] = useState(false);
  const [error,setError] = useState('');
  const attempt = useRef(null), input = useRef(null);
  useEffect(()=>{
    const controller = new AbortController();
    api('goal-dialogue?targetId='+encodeURIComponent(targetId || ''),undefined,{signal:controller.signal})
      .then(setPrevious).catch(e=>{
        if (!controller.signal.aborted) {setPrevious([]);setError('暂时无法恢复更早的追问。'+e.message);}
      });
    input.current?.focus({preventScroll:true});
    input.current?.scrollIntoView({block:'nearest'});
    return ()=>controller.abort();
  },[targetId]);
  const recent = state.messages.slice(start);
  // Keep the live chat in chronological order when its last turns overlap the saved page.
  const liveIds = new Set(recent.map(m=>m.id));
  const records = new Map((previous || []).filter(row=>!liveIds.has(row.message.id)).map(row=>[row.message.id,row]));
  for (const m of recent) {
    if (m.role==='user' && m.pageContext?.goalSession && (m.pageContext.targetId || '')===(targetId || ''))
      records.set(m.id,{message:m});
    if (m.role==='assistant' && records.has(m.replyTo)) records.set(m.replyTo,{...records.get(m.replyTo),reply:m});
  }
  const rows = [...records.values()];
  const current = session || rows.at(-1)?.message.pageContext.goalSession;
  const turns = rows.filter(row=>row.message.pageContext.goalSession===current);
  const last = turns.at(-1);
  const lastId = last?.message.id;
  const pending = last && !last.reply && (state.pendingChats.includes(lastId) ||
    state.runs.some(run=>run.queueId===lastId && run.status==='running'));
  const busy = sending || listening || !!pending || previous===null;
  const recap = last?.message.pageContext.goalMode==='recap' && last.reply;
  const draft = value.trim();
  async function send(goalMode,text) {
    if (busy || !text) return;
    const goalSession = current || crypto.randomUUID();
    if (!current) setSession(goalSession);
    const pageContext = {page,section:'goals',targetId,goalMode,goalSession,
      ...(goalMode==='apply'?{recapId:recap.id}:{})};
    const old = attempt.current;
    if (!old || old.text!==text || old.pageContext.goalSession!==goalSession ||
        old.pageContext.goalMode!==goalMode || old.pageContext.recapId!==pageContext.recapId) {
      attempt.current = {text,pageContext,requestId:crypto.randomUUID()};
    }
    setSending(true);setError('');
    try {
      await api('chat',attempt.current);
      attempt.current = null;setValue('');
      await refresh();
    } catch(e) { setError(e.message); }
    finally { setSending(false);input.current?.focus({preventScroll:true}); }
  }
  return <div className="goal-interview">
    <div className="goal-top">
      <small>一次只问一件事 · 追问和小结都不会修改目标或待办</small>
      {last && <Button className="text-button" disabled={busy || !!draft} onClick={()=>{
        setSession(crypto.randomUUID());setError('');attempt.current=null;
      }}>重新开始</Button>}
    </div>
    {previous===null ? <small>正在读取上次的追问…</small> : !last ? <>
      <strong>{targetId?'这个目标值得现在投入多少精力？':'最近有哪些事情在争用你的时间？'}</strong>
      <p>可以直接从已有记录开始，也可以说一件想做的事。AI 会跟着你的回答找出目的，再比较做法和代价。</p>
      <details><summary>可选的背景信息</summary>
        <p>我处在___阶段，平时主要在___。最近必须顾及___，能自由安排的时间和精力有___。我一直想做___，但担心___。曾经有一次___，它影响了我现在的选择。</p>
        <small>年龄、身份和经历只说愿意分享的部分，也可以等聊到时再补充。</small>
      </details>
    </> : <>
      {turns.length>1 && <details><summary>回看前面的问答</summary>
        <div className="goal-transcript">{turns.slice(0,-1).map(row=>
          <PanelTurn key={row.message.id} message={row.message} replyOverride={row.reply}/>)}</div>
      </details>}
      <PanelTurn message={last.message} replyOverride={last.reply}/>
    </>}
    {last?.reply && <div className="goal-tags">
      {recap ? <Button className="primary" disabled={busy || !!draft}
        onClick={()=>send('apply','请按这份小结中已确定的取舍整理目标、优先级和步骤，保留未确定的部分。')}>按小结整理目标</Button>
        : <Button disabled={busy || !!draft} onClick={()=>send('recap','先停在这里，给我一份阶段小结，列出优先级和建议怎么落实。')}>阶段小结</Button>}
      {['比较优先级','再找一种做法','往上追问目的','跳过这一题'].map(label=>
        <Button className="text-button" key={label} disabled={busy || !!draft} onClick={()=>send('ask',label)}>{label}</Button>)}
    </div>}
    <form onSubmit={event=>{
      event.preventDefault();
      if (draft || !last) send('ask',draft || '从我现有的目标和待办开始，一次问我一个问题。');
    }}>
      <textarea ref={input} rows={2} maxLength={50000} aria-label="回答目标追问" value={value}
        placeholder={recap?'如果有不认同的地方，直接修改或继续回答…':last?'说说你的想法，或补充一段相关经历…':'写下最近想做的事，或直接点「开始追问」'}
        readOnly={listening || sending} onChange={e=>setValue(e.target.value)}
        onKeyDown={e=>{
          if (e.key==='Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();e.currentTarget.form.requestSubmit();
          }
        }}/>
      <div className="actions">
        <small>{listening?'正在听，结束口述后可以修改文字':recap?'点击整理后会写入目标，新增待办仍需逐条确认':'问答保留在当前话题，收起后可以继续'}</small>
        {Speech && !sending && <Dictation input={input} value={value} onChange={setValue} listening={listening}
          setListening={setListening} onError={setError}/>}
        <button type="submit" disabled={busy || (!!last && !draft)}><ArrowUp size={15}/>{last?'继续追问':'开始追问'}</button>
      </div>
      {error && <p className="alert error" role="alert">{error}</p>}
    </form>
  </div>;
}

const examples = {
  resources: '帮我登记一个领取后六小时到期的 API，或把长期资源和每月额度关联起来。',
  wishes: '帮我把这几个想做的奖励寄存下来，或按我说的设定这段时间的生活重心。',
  music: '帮我把这几首歌加入播放馆，每首找一个 B 站完整版。',
  checklists: '帮我做一张出门清单，先检查门窗，再带上钥匙和包裹。',
  overview: '下午五点吃饭，活动还有六小时结束。体力现在 60，上限 120，每五分钟回一点。',
  habits: '把阅读从本月 1 号到昨天全部标为完成，保留心得。',
  tasks: '把今天剩下的待办整理一下，列出需要优先处理的几件事。',
  jobs: '帮我看看哪些提醒最近没有正常运行。',
  tools: '帮我找出快到期的工具。',
  memory: '帮我新建一篇笔记，记下这次的想法。',
  graph: '找出相关的待办和工具，告诉我它们有什么联系。',
  timeline: '帮我把刚才的学习经历记到时间线。',
  decisions: '帮我建一张评分表，比较这几个方案。',
  'answer-book': '把这句话加入我的句子池。',
  'start-guide': '帮我把手头的任务拆成今天能完成的部分。',
  settings: '帮我看看这个设置怎么用。',
};

export function AskAbout({ id, title, label }) {
  const { assistWith } = useWorkbench();
  return <Button className={(label ? 'text-button' : 'icon-button') + ' ask-about'} aria-label={(label || '让 AI 处理') + ' · ' + title}
    title="让 AI 处理这条记录" onClick={() => assistWith(id, title)}><Sparkles size={16}/>{label}</Button>;
}

export default function PageAssistant({ date, open, page = 'overview', focus, clearFocus, close }) {
  const { state, refresh } = useWorkbench();
  const [value, setValue] = useState('');
  const [listening, setListening] = useState(false);
  const [sending, setSending] = useState(false);
  const [interview, setInterview] = useState(false);
  const [error, setError] = useState('');
  const input = useRef(null);
  const attempt = useRef(null);
  const targetId = focus?.targetId;
  const section = focus?.section;
  const explicitTarget = clearFocus ? targetId : undefined;
  const usedPrompt = useRef(null);
  useEffect(() => {
    if (!focus?.prompt && usedPrompt.current) {
      const old = usedPrompt.current.text;
      setValue(previous => previous === old ? '' : previous);
      usedPrompt.current = null;
    }
    if (open && focus?.prompt && usedPrompt.current !== focus.prompt) {
      const old = usedPrompt.current?.text;
      usedPrompt.current = focus.prompt;
      setValue(previous => !previous || previous === old ? focus.prompt.text : previous);
    }
  }, [open, focus?.prompt]);
  useEffect(() => {
    if (!open) setListening(false);
    else {
      input.current?.focus({ preventScroll: true });
      input.current?.scrollIntoView({ block: 'center' });
    }
  }, [open, explicitTarget, focus?.prompt, interview]);
  if (!open) return null;
  const start = state.messages.findLastIndex(m => m.kind === 'topic') + 1;
  const turns = state.messages.slice(start).filter(m => m.role === 'user' && (
    page === 'overview' ? m.panelDate : m.pageContext?.page === page &&
      !m.pageContext?.goalMode &&
      (section !== 'goals' || m.pageContext.section === 'goals') &&
      (!targetId || m.pageContext.targetId === targetId || (page === 'checklists' && !m.pageContext.targetId))
  )).slice(-2);
  async function send(event) {
    event.preventDefault();
    const text = value.trim();
    if (!text || listening || sending) return;
    if (attempt.current?.text !== text || attempt.current.panelDate !== date ||
        attempt.current.pageContext.targetId !== targetId || attempt.current.pageContext.section !== section) {
      attempt.current = { text, panelDate: date, pageContext: { page, targetId, section }, requestId: crypto.randomUUID() };
    }
    setSending(true);
    setError('');
    try {
      await api('chat', attempt.current);
      attempt.current = null;
      setValue('');
      await refresh();
    } catch (err) {
      setError(err.message);
    } finally {
      setSending(false);
      input.current?.focus();
    }
  }
  const goals = section === 'goals' && ['tasks','graph'].includes(page);
  return <div className="panel-chat" role="region" aria-label="页内 AI 对话">
    {close && <div className="assistant-heading">
      <Sparkles size={16}/><strong>{pageNames.get(page)}{focus?.title && ' · ' + focus.title}</strong>
      {clearFocus && <Button className="text-button" onClick={clearFocus}>切回整页</Button>}
      <Button className="icon-button" aria-label="收起 AI 对话" onClick={close}><X size={16}/></Button>
    </div>}
    {goals && <div className="goal-dialogue-tabs" role="group" aria-label="AI 整理方式">
      <Button aria-pressed={!interview} disabled={listening || sending} onClick={()=>setInterview(false)}>直接整理</Button>
      <Button aria-pressed={interview} disabled={listening || sending} onClick={()=>setInterview(true)}>循环追问</Button>
    </div>}
    {goals && interview ? <GoalInterview key={state.chatTopicId} page={page} targetId={targetId} start={start}/> : <>
    {turns.map(message => <PanelTurn key={message.id} message={message}/>)}
    <form onSubmit={send}>
      <textarea ref={input} rows={2} maxLength={50000} aria-label="告诉 AI 你想做什么"
        placeholder={section === 'goals' ? '说说想达成什么，或让我把已有待办按目标整理。'
          : page === 'checklists' && targetId ? '比如：把第一步和第三步勾上，或在末尾加一步。'
          : page === 'music' && targetId ? '帮我把这首歌换成原唱的录音室版。'
          : page === 'wishes' && targetId ? '比如：给这条愿望加上分类、场景和时长，或改成现在就能抽。'
          : page === 'habits' && targetId ? '把上周一到昨天全部标为完成。' : examples[page]}
        value={value} readOnly={listening || sending} onChange={event => setValue(event.target.value)}
        onKeyDown={event => {
          if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
            event.preventDefault();
            event.currentTarget.form.requestSubmit();
          }
        }}/>
      <div className="actions">
        <small>{listening ? '正在听，结束口述后可以修改文字' :
          (section === 'goals' ? '直接整理目标和归属 · 新增待办由你确认' :
            date ? '默认日期 ' + date + ' · 发送后直接安排' : '按你的要求操作 · 可在这里继续对话') + (Speech ? '' : ' · 按 Win + H 口述')}</small>
        {Speech && !sending && <Dictation input={input} value={value} onChange={setValue} listening={listening}
          setListening={setListening} onError={setError}/>}
        <button type="submit" disabled={!value.trim() || listening || sending}>
          {sending ? <LoaderCircle className="spin" size={15}/> : <ArrowUp size={15}/>}发送
        </button>
      </div>
      {error && <p className="alert error" role="alert">{error}</p>}
    </form></>}
  </div>;
}
