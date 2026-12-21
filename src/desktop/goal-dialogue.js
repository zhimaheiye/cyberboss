const fs = require('node:fs');
const path = require('node:path');
const {currentRun} = require('./run-context');

function parseDialogue(input,context) {
  if (input.goalMode === undefined) return;
  if (context.section !== 'goals' || !['graph','tasks'].includes(context.page) ||
      !['ask','recap','apply'].includes(input.goalMode) || typeof input.goalSession!=='string' || !/^[a-f0-9-]{36}$/i.test(input.goalSession)) {
    throw new Error('目标追问入口无效，请重新打开');
  }
  context.goalMode = input.goalMode;
  context.goalSession = input.goalSession;
  if (input.goalMode === 'apply') {
    if (typeof input.recapId !== 'string' || !input.recapId) throw new Error('请先生成阶段小结');
    context.recapId = input.recapId;
  }
}

function turns(messages,topic,focus) {
  const rows = [], questions = new Map();
  for (const message of messages) {
    if ((message.topicId || null) !== (topic || null)) continue;
    if (message.role === 'assistant' && questions.has(message.replyTo)) {
      questions.get(message.replyTo).reply = message;
    }
    const context = message.pageContext;
    if (message.role !== 'user' || context?.goalSession !== focus.goalSession || context.targetId !== focus.targetId) continue;
    const row = {message, mode:context.goalMode};
    questions.set(message.id,row);
    rows.push(row);
  }
  return rows;
}

function checkSubmission({store,queue},focus) {
  const {messages,chatTopicId} = store.data;
  const last = turns(messages,chatTopicId,focus).at(-1);
  if (last && !last.reply && (store.data.runs.some(r=>r.queueId===last.message.id && r.status==='running') ||
      queue.peekForAccount('desktop').some(entry=>entry.id===last.message.id)))
    throw new Error('请等上一轮追问结束再继续');
  if (focus.goalMode === 'apply' && (last?.mode !== 'recap' || last.reply?.id !== focus.recapId))
    throw new Error('小结已变动，请先查看最新的阶段小结');
  if (focus.goalMode === 'recap' && !last) throw new Error('请先开始追问');
}

function earlierAnswers(messages,request,offset=0) {
  if (!request?.pageContext?.goalSession || !Number.isSafeInteger(offset) || offset<0)
    throw new Error('只能回看当前目标追问的有效页码');
  const rows = turns(messages.slice(0,messages.indexOf(request)),request.topicId,request.pageContext);
  const answers = rows.slice(offset,offset+6).map(({message,reply,mode})=>({
    mode,user:message.text.slice(0,4000),assistant:reply?.text.slice(0,1600)
  }));
  return {answers,nextOffset:offset+answers.length<rows.length ? offset+answers.length : null};
}

function latestDialogue(store,targetId) {
  const {messages,chatTopicId} = store.data;
  const latest = messages.findLast(m=>m.role==='user' && m.pageContext?.goalSession &&
    m.pageContext.targetId === targetId && (m.topicId || null)===(chatTopicId || null));
  if (!latest) return [];
  return turns(messages,chatTopicId,latest.pageContext).slice(-8).map(({message,reply})=>({
    message:{id:message.id,text:message.text,pageContext:message.pageContext},
    reply:reply && {id:reply.id,text:reply.text}
  }));
}

// Supply the same scoped context to both chat engines, including after a model handoff.
function dialogueContext(messages,request,goals) {
  const focus = request.pageContext;
  const rows = turns(messages.slice(0,messages.indexOf(request)),request.topicId,focus);
  const recap = rows.findLast(t=>t.mode==='recap' && t.reply);
  const current = goals.records.filter(g=>!g.archived);
  const selected = current.find(g=>g.id===focus.targetId);
  const ordered = selected ? [selected,...current.filter(g=>g!==selected)] : current;
  return {
    activeCount:current.length,
    goals:ordered.slice(0,25).map(g=>({id:g.id,title:g.title,outcome:g.outcome?.slice(0,300),
      priority:g.priority,rationale:g.rationale,steps:g.steps.slice(0,4).map(s=>s.title)})),
    turnCount:rows.length,
    recap:recap?.reply.text.slice(0,8000),
    exchanges:[...new Set([...rows.slice(0,2),...rows.slice(-12)])].map(t=>({
      mode:t.mode,user:t.message.text.slice(0,1800),assistant:t.reply?.text.slice(0,1800)
    }))
  };
}

function instructions() {
  return '\n\n' + fs.readFileSync(path.resolve(__dirname,'../../templates/goal-dialogue.md'),'utf8');
}

function restrictDialogue(store,name,action) {
  const run = currentRun(store);
  if (!run || run.background) return;
  const focus = store.data.messages.find(m=>m.id===run.queueId)?.pageContext;
  if (!focus?.goalMode) return;
  if (name === 'cb_goals' && (['list','get','tasks','dialogue'].includes(action) || (focus.goalMode==='apply' && action==='save'))) return;
  throw new Error('追问和小结只读取目标与待办，确认小结后才能整理目标');
}

module.exports = {parseDialogue,checkSubmission,latestDialogue,earlierAnswers,dialogueContext,instructions,restrictDialogue};
