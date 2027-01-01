import React, { useEffect, useState } from 'react';
import { LoaderCircle, Clock3, CircleAlert } from 'lucide-react';
import { api, Badge, Button, useWorkbench } from './shared';

function duration(ms) { if (!Number.isFinite(ms)) return '未知'; const s = Math.max(0, Math.floor(ms/1000)); return s < 60 ? `${s} 秒` : `${Math.floor(s/60)} 分 ${s%60} 秒`; }
function timestamp(value) { return value ? new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'}).format(new Date(value)) : '未记录'; }
const phases = { connecting:'正在连接 Codex',model:'等待 Agent 下一步输出',model_retry:'等待 Codex 服务重试',tool:'正在等待工具返回',browser_wait:'等待另一任务释放浏览器',approval:'等待你的批准或回答',response:'Agent 正在输出',review:'正在复核结果',finished:'本轮已结束' };
export function chatRunStatus(run) {
  if (run.cancelRequested) return '正在停止';
  return ({ connecting:'正在连接', model_retry:'正在重试', browser_wait:'等待浏览器', approval:'等你确认', response:'正在回复', review:'正在复核结果' })[run.progress?.phase] || '正在处理';
}
const reviewLabels = { running:'复核中', pass:'复核通过', revise:'已修订', repairing:'正在修正', rechecked:'已完成补查', uncertain:'证据不足', failed:'复核未完成', cancelled:'复核已停止' };
function ExecutionRoute({ run }) {
  const route = run.routing, review = run.apiReview, fallback = route?.fallback;
  if (!route) return null;
  return <>
    <div className="hint">
      <strong>本轮执行 {route.selected==='magpie'?'Magpie':route.selected==='main-api'?'主 API':'Codex'}{route.model && ' · ' + route.model}
        {fallback && (fallback.to === 'magpie' ? ' → Magpie · ' + fallback.model : fallback.to === 'main-api' ? ' → 主 API' : ' → Codex')}</strong>
      <p>{route.reason}</p>
      {fallback && <p>{fallback.to === 'magpie' ? '网络回退' : '交回主模型'} · {timestamp(fallback.at)} · {fallback.reason}</p>}
      {route.requests>0&&<small>{route.selected==='main-api'?'主 API':'Magpie'} 请求 {route.requests} 次{route.usage?.total_tokens?` · 返回用量 ${route.usage.total_tokens} tokens`:''}</small>}
    </div>
    {review && <div className={['failed','uncertain'].includes(review.status)?'alert error':'hint'}>
      <strong>{reviewLabels[review.status]}</strong>
      {review.tokens>0 && <small> · 复核用量 {review.tokens} tokens</small>}
      {review.at && <small> · {new Date(review.at).toLocaleString('zh-CN')} · {review.model || 'Codex'}</small>}
      {review.reason && <p>{review.reason}</p>}
      {review.status==='rechecked' && <p>补查已结束。具体操作和回读内容见下方步骤。</p>}
      {review.corrections?.map((c,i)=><p key={i}>{c.verified?'回读确认':'未确认'} · {c.kind} · {c.fields.join('、')}</p>)}
    </div>}
  </>;
}
export default function RunProgress({ run, expanded = false, showLatestUpdate = true }) {
  const { connected }=useWorkbench(); const [open,setOpen]=useState(expanded),[detail,setDetail]=useState(null),[error,setError]=useState(''),[now,setNow]=useState(Date.now());
  useEffect(()=>{if(run.status!=='running')return;const timer=setInterval(()=>setNow(Date.now()),1000);return()=>clearInterval(timer);},[run.status]);
  useEffect(()=>{
    if(!open)return;let disposed=false;
    api(`run?id=${encodeURIComponent(run.id)}`).then(data=>{if(!disposed){setDetail(data);setError(data?'':'找不到这条执行记录');}}).catch(e=>{if(!disposed)setError(e.message);});
    return()=>{disposed=true;};
  },[open,run.id,run.updatedAt,run.status,connected]);
  const running=run.status==='running', current=run.steps?.filter(s=>s.status==='running')||[], lastAt=run.progress?.lastEventAt||run.steps?.at(-1)?.at||run.createdAt;
  const elapsed=(running?now:Date.parse(run.finishedAt))-Date.parse(run.createdAt), idle=now-Date.parse(lastAt);
  return <section className="run-progress-panel">
    {running && run.background && <StopBackgroundRun run={run}/>}
    <ExecutionRoute run={run}/>
    {run.steered?.length > 0 && <div className="hint">
      <strong>本轮中途插话 · {run.steered.length} 条</strong>
      {run.steered.map(s => <p key={s.messageId}>
        <small>{timestamp(s.at)} · {s.consumedAt ? '已并入' : '待当前步结束并入'}</small>
        {s.text && <> · {s.text}</>}
      </p>)}
    </div>}
    <div className="run-metrics"><span><Clock3 size={14}/>总用时 {duration(elapsed)}</span>{running&&<span>最近活动 {duration(idle)} 前</span>}{!connected&&running&&<span>连接已断开，状态可能过期</span>}</div>
    {running&&<div className="run-current" role="status"><LoaderCircle size={15} className="spin"/><div><strong>{['approval','browser_wait'].includes(run.progress?.phase)?phases[run.progress.phase]:current.length?`正在执行：${current.map(s=>s.name).join('、')}`:phases[run.progress?.phase]||'执行中（旧版未记录当前步骤）'}</strong>{current.map(s=><p key={s.id}>{s.summary||s.name} · {duration(now-Date.parse(s.startedAt))}</p>)}</div></div>}
    {run.modelRetry && <p className="progress-warning">Codex 重试 {run.modelRetry.count} 次 · {timestamp(run.modelRetry.at)} · {run.modelRetry.detail}</p>}
    {running&&idle>60000&&<p className="progress-warning"><CircleAlert size={14}/>已超过 1 分钟没有新事件；可能在等待工具或模型，不代表已经确认卡死。</p>}
    {showLatestUpdate && run.latestUpdate && <p className="run-latest">{run.latestUpdate}</p>}
    {run.browserCleanup&&<p className="hint">{run.browserCleanup.status==='complete'?'浏览器临时页清理完成，保留必要页面':run.browserCleanup.error||'浏览器临时页清理未完全确认'}</p>}
    {run.verification&&<div className={run.verification.status==='incomplete'?'alert error':'hint'}><strong>{run.verification.status==='incomplete'?'核验未完成':'核验结论'}</strong><p>{run.verification.summary}</p>{run.verification.recovery&&<p>恢复依据：{run.verification.recovery}</p>}{run.retryAt&&<p>本轮安排重试：{new Date(run.retryAt).toLocaleString('zh-CN')}（当前安排以作业卡片为准）</p>}</div>}
    <details open={open} onToggle={e=>setOpen(e.currentTarget.open)}><summary>执行详情 · {run.steps?.length||0} 步{run.omittedSteps?`（更早 ${run.omittedSteps} 步已省略）`:''}</summary>
      {error&&<div className="alert error">{error}</div>}
      {detail?<>{detail.detailSource==='codex-session'&&<p className="hint">从本机 Codex 会话补录工具正文，包含 exec / wait 等调用；原步骤保留。</p>}{detail.detailNote&&<p className="hint">{detail.detailNote}</p>}
        {detail.apiReview?.original&&<details><summary>复核前的答复</summary><pre>{detail.apiReview.original}</pre></details>}
        {detail.networkReview&&<details><summary>历史网络回退记录</summary><p>{detail.networkReview.reason || detail.networkReview.status}</p></details>}
      {detail.memoryRecall&&<details className="hint"><summary>Moraine 记忆 · {{ready:'已查询',offline:'未连接',failed:'召回失败'}[detail.memoryRecall.status]}</summary>
        <small>{timestamp(detail.memoryRecall.at)}</small>{detail.memoryRecall.error&&<p className="alert error">{detail.memoryRecall.error}</p>}
        <p className="preserve-lines">{detail.memoryRecall.text||'本轮没有提供记忆线索。'}</p>
      </details>}
      {detail.checkAttempts?.length>0&&<div className="step-list"><h4>来源核查与替代尝试</h4>{detail.checkAttempts.map(a=><article key={a.id} className="step-detail"><Badge value={a.status}/><strong>{a.method}</strong><small> · {timestamp(a.at)}</small><p>{a.target}</p><pre>{a.detail}</pre></article>)}</div>}
      {detail.verification?.evidence?.length>0&&<details><summary>核验来源</summary><ul>{detail.verification.evidence.map((e,i)=><li key={i}>{e}</li>)}</ul></details>}
      <div className="step-list">{[...(detail.steps||[]),...(detail.toolDetails||[]).map(s=>({...s,id:`raw-${s.id}`,name:`工具正文 · ${s.name}`}))].map((s,i)=><details className="step-detail" key={s.id||`${s.at}-${i}`} open={s.status==='failed'?true:undefined}><summary><Badge value={s.status}/><span className="step-title">{s.name}<small>{s.summary||'旧记录未保存操作参数'}</small></span><small>{timestamp(s.startedAt||s.at)} · {s.startedAt?duration(s.durationMs??(s.status==='running'?now-Date.parse(s.startedAt):NaN)):'耗时未记录'}</small></summary>
        {s.error&&<div className="alert error">{s.error}</div>}{s.transportStatus&&s.transportStatus!==s.status&&<p className="muted">工具调用状态：{s.transportStatus}；返回内容报告失败。</p>}
        {s.input&&<><h4>输入 / 操作内容</h4><pre>{s.input}</pre></>}{s.output&&<><h4>输出 / 返回结果</h4><pre>{s.output}</pre></>}
        {!s.input&&!s.output&&<p className="muted">这一条来自旧版记录，未保存参数和结果，无法从此记录恢复。</p>}
        {s.exitCode!=null&&<p className="muted">退出码：{s.exitCode}</p>}
      </details>)}</div>{detail.updates?.length>0&&<details className="agent-updates"><summary>Agent 的过程说明与输出 · {detail.updates.length} 条</summary>{detail.updates.map(u=><article key={u.id}><small>{timestamp(u.at)} · {u.phase==='commentary'?'过程说明':'输出'}</small><p>{u.text}</p></article>)}</details>}
      <p className="progress-footnote">记录展示操作与工具结果，不包含模型私有推理。敏感字段会遮盖，长内容会截断。执行完成不等于业务操作成功。</p></>:!error&&<p className="muted">正在读取详细记录…</p>}
    </details>
  </section>;
}

export function StopBackgroundRun({ run }) {
  const { refresh, connected } = useWorkbench();
  return <Button disabled={!connected || run.cancelRequested} onClick={async () => {
    try { await api('run/cancel', { id: run.id }); }
    finally { await refresh(); }
  }}>{run.cancelRequested ? '正在终止…' : '终止本次执行'}</Button>;
}
