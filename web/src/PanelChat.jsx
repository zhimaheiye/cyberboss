import React, { useEffect, useRef, useState } from 'react';
import { ArrowUp, LoaderCircle, Mic, Square } from 'lucide-react';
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
  const { state, openMessage } = useWorkbench();
  const reply = state.messages.findLast(m => m.replyTo === message.id);
  const run = state.runs.findLast(r => r.queueId === message.id);
  const queued = state.pendingChats.includes(message.id);
  const pending = queued || run?.status === 'running';
  const step = run?.steps?.at(-1);
  const status = run?.status !== 'running' ? '排队中' : step?.status === 'running' && step.name ? '正在处理 · ' + step.name : '正在整理安排…';
  return <div className="panel-chat-turn">
    <p>{message.text}</p>
    <div role="status">
      {reply ? <LinkText text={reply.text}/> : pending ? <><LoaderCircle className="spin" size={14}/> {status}</>
        : run?.error || run?.note || '请在对话中查看执行记录'}
    </div>
    <Button className="text-button" onClick={() => openMessage(message.id)}>查看对话</Button>
  </div>;
}

export default function PanelChat({ date, open }) {
  const { state, refresh } = useWorkbench();
  const [value, setValue] = useState('');
  const [listening, setListening] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const input = useRef(null);
  const attempt = useRef(null);
  useEffect(() => {
    if (!open) setListening(false);
  }, [open]);
  if (!open) return null;
  const start = state.messages.findLastIndex(m => m.kind === 'topic') + 1;
  const turns = state.messages.slice(start).filter(m => m.role === 'user' && m.panelDate).slice(-2);
  async function send(event) {
    event.preventDefault();
    const text = value.trim();
    if (!text || listening || sending) return;
    if (attempt.current?.text !== text || attempt.current.panelDate !== date) {
      attempt.current = { text, panelDate: date, requestId: crypto.randomUUID() };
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
  return <div className="panel-chat">
    {turns.map(message => <PanelTurn key={message.id} message={message}/>)}
    <form onSubmit={send}>
      <textarea ref={input} rows={2} autoFocus maxLength={50000} aria-label="告诉 AI 怎么安排"
        placeholder="下午五点吃饭，活动还有六小时结束。体力现在 60，上限 120，每五分钟回一点。"
        value={value} readOnly={listening || sending} onChange={event => setValue(event.target.value)}
        onKeyDown={event => {
          if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
            event.preventDefault();
            event.currentTarget.form.requestSubmit();
          }
        }}/>
      <div className="actions">
        <small>{listening ? '正在听，结束口述后可以修改文字' : '默认日期 ' + date + ' · 发送后直接安排' + (Speech ? '' : ' · 按 Win + H 口述')}</small>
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
