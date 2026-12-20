import React, { useEffect, useRef, useState } from 'react';
import { ArrowUp, LoaderCircle, Mic, Square, Sparkles, X } from 'lucide-react';
import { pageNames } from './WorkspaceNav';
import { api, Button, useWorkbench } from './shared';
import { LinkText } from './LocalLinks';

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

function PanelTurn({ message }) {
  const { state, openMessage, go } = useWorkbench();
  const reply = state.messages.findLast(m => m.replyTo === message.id);
  const run = state.runs.findLast(r => r.queueId === message.id);
  const queued = state.pendingChats.includes(message.id);
  const pending = queued || run?.status === 'running';
  const step = run?.steps?.at(-1);
  const status = run?.status !== 'running' ? '排队中' : step?.status === 'running' && step.name ? '正在处理 · ' + step.name : '正在整理安排…';
  return <div className="panel-chat-turn">
    <p>{message.pageContext?.habitTitle && <strong>{message.pageContext.habitTitle} · </strong>}{message.text}</p>
    <div role="status">
      {reply ? <LinkText text={reply.text}/> : pending ? <><LoaderCircle className="spin" size={14}/> {status}</>
        : run?.error || run?.note || '请在对话中查看执行记录'}
    </div>
    <aside>
      {message.pageContext?.habitTitle && <Button className="text-button" onClick={() => go('habits', message.pageContext.targetId)}>核对记录</Button>}
      <Button className="text-button" onClick={() => openMessage(message.id)}>查看对话</Button>
    </aside>
  </div>;
}

const examples = {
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
  }, [open, explicitTarget, focus?.prompt]);
  if (!open) return null;
  const start = state.messages.findLastIndex(m => m.kind === 'topic') + 1;
  const turns = state.messages.slice(start).filter(m => m.role === 'user' && (
    page === 'overview' ? m.panelDate : m.pageContext?.page === page &&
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
  return <div className="panel-chat" role="region" aria-label="页内 AI 对话">
    {close && <div className="assistant-heading">
      <Sparkles size={16}/><strong>{pageNames.get(page)}{focus?.title && ' · ' + focus.title}</strong>
      {clearFocus && <Button className="text-button" onClick={clearFocus}>切回整页</Button>}
      <Button className="icon-button" aria-label="收起 AI 对话" onClick={close}><X size={16}/></Button>
    </div>}
    {turns.map(message => <PanelTurn key={message.id} message={message}/>)}
    <form onSubmit={send}>
      <textarea ref={input} rows={2} maxLength={50000} aria-label="告诉 AI 你想做什么"
        placeholder={section === 'goals' ? '说说想达成什么，或让我把已有待办按目标整理。'
          : page === 'checklists' && targetId ? '比如：把第一步和第三步勾上，或在末尾加一步。'
          : page === 'music' && targetId ? '帮我把这首歌换成原唱的录音室版。'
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
    </form>
  </div>;
}
