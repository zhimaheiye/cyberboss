import React, { useEffect, useRef, useState } from 'react';
import { RefreshCw, ExternalLink, ShieldCheck, MonitorCog, Folder } from 'lucide-react';
import { useWorkbench, usePageFocus, api, Button, Form, Field, Badge, fmt } from './shared';
import RetrievalSettings from './RetrievalSettings';
import RetentionSettings from './RetentionSettings';
import PromptPreferences from './PromptPreferences';
import MainApiSettings from './MainApiSettings';

const sections = [
  ['codex','主 API 与唤醒'], ['preferences','工作偏好'],
  ['retrieval','检索与记忆'], ['desktop','通知与浏览器'], ['data','本机数据'],
];

export default function Settings() {
  const {state,refresh,toast,notificationStatus,enablePush}=useWorkbench();
  const [section,setSection]=useState('codex');
  const [dataGuide,setDataGuide]=useState('');
  usePageFocus(true, section);
  const [model,setModel]=useState(state.settings.model||''),[custom,setCustom]=useState(false),[authUrl,setAuthUrl]=useState('');
  const [draft,setDraft]=useState(state.settings), previous=useRef(state.settings);
  const activeMode=state.mainApi?.mode||'codex';
  const [provider,setProvider]=useState(activeMode);
  useEffect(()=>{setProvider(activeMode);},[activeMode]);
  useEffect(()=>{
    const changed=Object.fromEntries(Object.entries(state.settings).filter(([key,value])=>value!==previous.current[key]));
    if('model' in changed)setModel(changed.model);
    setDraft(current=>({...current,...changed}));previous.current=state.settings;
  },[state.settings]);
  const models=state.agent.models||[];const known=!model||models.some(m=>(m.model||m.id)===model);
  const maintenance=state.maintenance, status=maintenance?.status;
  async function switchToCodex() {
    const current = await api('main-api');
    await api('main-api', { ...current, action: 'save', mode: 'codex' });
    await refresh();
  }
  async function login() {
    const tab=window.open('about:blank','cyberboss-login');
    if(tab)tab.opener=null;
    try {
      const result=await api('login',{}),url=new URL(result.authUrl);
      if(url.protocol!=='https:')throw new Error('登录地址异常');
      setAuthUrl(url.href);if(tab)tab.location=url.href;
    } catch(error) { tab?.close();throw error; }
  }
  async function openMemory() {
    const tab=window.open('about:blank','cyberboss-moraine');
    if(tab)tab.opener=null;
    try {
      const {token}=await api('moraine',{action:'access'});
      await navigator.clipboard.writeText(token);
      if(tab)tab.location=state.moraine.url;
      toast('访问令牌已复制；如需登录，可直接粘贴');
    } catch(error) { tab?.close();throw error; }
  }
  return <div className="settings-workspace">
    <div className="workspace-sections" role="group" aria-label="设置分类">
      {sections.map(([id,label])=><button key={id} type="button" aria-pressed={section===id} aria-controls={`settings-${id}`} onClick={()=>setSection(id)}>{label}</button>)}
    </div>
    <div className="settings-category" id="settings-codex" hidden={section!=='codex'}>
    <section className="panel"><div className="section-heading"><h2>主 API 与工作节奏</h2><Badge value={activeMode==='api'?'running':'active'}>{activeMode==='api'?'当前生效：API Key 接口':'当前生效：Codex 订阅'}</Badge></div>
    <div className="workspace-sections" role="group" aria-label="主 API 方式" style={{justifySelf:'start',marginBottom:14}}>
      <button type="button" aria-pressed={provider==='codex'} onClick={()=>setProvider('codex')}>Codex 订阅</button>
      <button type="button" aria-pressed={provider==='api'} onClick={()=>setProvider('api')}>API Key + 接口地址</button>
    </div>
    {provider==='api' && activeMode!=='api' && <p className="hint">当前仍使用本机 Codex 订阅。请在下方接口卡片点击「保存并切换到 API 接口」。本卡片只保存复核与工作节奏设置。</p>}
    {provider==='codex' && activeMode==='api' && <div className="alert settings-switch-banner" role="status">
      <span>当前实际生效的仍是 API Key 接口。可直接点击右侧按钮立即切回，或点下方「保存并切回 Codex 订阅」一并保存设置。</span>
      <Button className="primary" onClick={async()=>{await switchToCodex();toast('已切回 Codex 订阅，下次执行生效');}}>立即切回 Codex 订阅</Button>
    </div>}
    <Form submit={provider==='codex' && activeMode==='api' ? '保存并切回 Codex 订阅' : provider==='api' ? '保存复核与工作节奏' : '保存设置'} onSave={async d=>{
    if (provider==='codex' && activeMode==='api') await switchToCodex();
    await api('settings',{...draft,model,checkinMinutes:Number(draft.checkinMinutes)});await refresh();
    toast(provider==='codex' && activeMode==='api' ? '已切回 Codex 订阅并保存设置，下次执行生效' : '设置已保存');
  }}>{provider==='codex'&&<><Field label="Codex 模型"><div className="input-action"><select value={custom||!known?'__custom__':model} onChange={e=>{setCustom(e.target.value==='__custom__');if(e.target.value!=='__custom__')setModel(e.target.value);}}><option value="">沿用 Codex 默认模型</option>{models.map(m=>{const id=m.model||m.id;return <option key={id} value={id}>{id}{m.displayName&&m.displayName!==id?` · ${m.displayName}`:''}{m.isDefault?'（默认）':''}</option>;})}<option value="__custom__">手动填写模型 ID…</option></select><Button onClick={async()=>{const result=await api('models',{});await refresh();toast(`已拉取 ${result.models.length} 个模型`);}}><RefreshCw size={16}/>拉取模型</Button></div></Field>
    {(custom||!known)&&<Field label="模型 ID"><input value={model} onChange={e=>setModel(e.target.value)} placeholder="填写模型 ID"/></Field>}</>}
    <Field label="API 任务结束后复核" hint="使用 API Key 接口时，每次拟好答复后沿用本轮模型额外请求一次。需要查证或纠错时会继续消耗本轮请求额度。">
      <select value={draft.apiReview || 'off'} onChange={e=>setDraft({...draft,apiReview:e.target.value})}>
        <option value="off">关闭</option><option value="check">核对结果并修订回复</option><option value="repair">同时自动修正可核实的写入错误</option>
      </select>
    </Field>
    {draft.apiReview==='repair' && <p className="hint">对照原始要求与工具回执。发现错误时，在原授权内查证、修正或撤销。更改记录和未解决的问题可在执行详情查看。</p>}
    <label className="switch-row"><span><strong>自然唤醒</strong><small>Agent 定期看看是否有值得跟进的事情</small></span><input type="checkbox" role="switch" checked={!!draft.checkinEnabled} onChange={e=>setDraft({...draft,checkinEnabled:e.target.checked})}/></label>
    <Field label="唤醒间隔（分钟）" type="number" min="10" max="1440" value={draft.checkinMinutes} onChange={e=>setDraft({...draft,checkinMinutes:e.target.value})} required/>
    {state.foreground?.supported && <><label className="switch-row"><span><strong>感知前台应用</strong><small>匹配应用提醒；自然唤醒时可根据当前进程名查找相关事项。</small></span><input type="checkbox" role="switch" checked={draft.foregroundEnabled !== false} onChange={e=>setDraft({...draft,foregroundEnabled:e.target.checked})}/></label>
      {state.foreground.error && <p className="alert error">应用感知 · {state.foreground.error}</p>}</>}
    <div className="field-pair"><Field label="免打扰开始" type="time" value={draft.quietStart} onChange={e=>setDraft({...draft,quietStart:e.target.value})}/><Field label="结束" type="time" value={draft.quietEnd} onChange={e=>setDraft({...draft,quietEnd:e.target.value})}/></div><p className="hint">明确设置的到点提醒不受免打扰影响。电脑关机期间不执行，重新启动后合并检查。</p></Form></section>
    {provider==='api' ? <MainApiSettings/> : <section className="panel"><h2>Codex 账户</h2><p>使用本机 Codex 的官方 ChatGPT 订阅登录。</p><Button onClick={login}>打开官方登录</Button>{authUrl&&<a className="login-link" href={authUrl} target="_blank" rel="noreferrer">继续登录 <ExternalLink size={15}/></a>}</section>}
    </div>
    <div className="settings-category" id="settings-desktop" hidden={section!=='desktop'}>
    <section className="panel"><h2>桌面通知</h2><p>桌面通知默认启用，首次使用时需要在浏览器中允许通知。</p><Button onClick={()=>enablePush(true)}>{notificationStatus}</Button><p className="hint">可在地址栏的网站权限中允许通知。保持页面运行也能接收提醒。</p></section>
    <section className="panel settings-wide"><div className="section-heading"><h2><MonitorCog size={20}/>浏览器技能维护</h2><Badge value={status?.extension_connected?'active':'draft'}>{status?.extension_connected?'扩展已连接':status?.running?'等待扩展连接':'尚未连接或未检查'}</Badge></div>
      <label className="switch-row"><span><strong><ShieldCheck size={16}/>已预先授权自动维护</strong><small>发现 Kimi 更新就升级；Agent 需要浏览器能力时可启动或重启守护进程。</small></span><input type="checkbox" role="switch" checked={!!maintenance?.policy.enabled} disabled={maintenance?.busy} onChange={async e=>{try{await api('maintenance',{action:'set_policy',enabled:e.target.checked});await refresh();}catch(error){toast(error.message,true);}}}/></label>
      <p className="hint">授权范围为 Kimi 技能、守护进程及原浏览器连接恢复。连接正常时直接复用；断连时先等待并排查，不能仅凭未连接就要求你操作。每次维护都会留记录，可随时关闭。</p>
      <div className="actions"><Button disabled={maintenance?.busy||state.agent.busy} onClick={async()=>{await api('maintenance',{action:'check'});await refresh();}}>检查并处理更新</Button><Button disabled={maintenance?.busy||!maintenance?.policy.enabled||state.agent.busy} onClick={async()=>{await api('maintenance',{action:'prepare_browser'});await refresh();}}>准备 / 恢复浏览器</Button><Button disabled={maintenance?.busy} onClick={async()=>{await api('maintenance',{action:'diagnose'});await refresh();}}>查看连接诊断</Button><small>版本 {status?.version||'—'} · 上次检查 {fmt(maintenance?.checkedAt)}</small></div>
      <div className="maintenance-records">{maintenance?.records.length?maintenance.records.slice().reverse().map(r=><details key={r.id}><summary><Badge value={r.status}/><span>{r.action==='prepare_browser'?'浏览器准备':r.action==='diagnose'?'连接诊断':'检查更新'}</span><small>{fmt(r.createdAt)}</small></summary><p>{r.error||r.note||'正在处理…'}</p><pre>{r.steps.map(s=>`${s.at?fmt(s.at)+' ':''}${s.command}\n${s.output}`).join('\n\n')}</pre>{r.browserHost&&<details><summary>本机浏览器诊断</summary><pre>{JSON.stringify(r.browserHost,null,2)}</pre></details>}{r.recovery?.state==='needs_diagnosis'&&<p className="hint">仍需 Agent 继续排查；当前连接状态不能证明需要人工处理。</p>}</details>):<p className="muted">工作台触发的维护记录会显示在这里。</p>}</div>
    </section>
    </div>
    <div className="settings-category" id="settings-retrieval" hidden={section!=='retrieval'}>
    <RetrievalSettings/>
    {state.moraine && <section className="panel"><div className="section-heading"><h2>Moraine 长期记忆</h2>
      <Badge>{{ ready:'运行中', starting:'正在启动', missing:'待安装', offline:'离线' }[state.moraine.status]}</Badge></div>
      <p>Codex 在聊天和后台任务中召回相关记忆。你可以在记忆库中查看来源、修订内容和审阅候选。</p>
      {state.moraine.error && <p className="alert error">{state.moraine.error}</p>}
      {state.moraine.status === 'ready' ? <div className="actions">
        <a className="secondary" href={state.moraine.url} target="_blank" rel="noreferrer">打开记忆库 <ExternalLink size={15}/></a>
        <Button onClick={openMemory}>复制令牌并打开</Button>
      </div> : state.moraine.status === 'missing' ? <p className="hint">在项目目录运行 <code>npm run moraine:install</code> 后重新启动工作台。</p>
      : <Button disabled={state.moraine.status === 'starting'} onClick={async()=>{await api('moraine',{action:'start'});await refresh();}}>启动记忆库</Button>}
      <small>{state.moraine.dir}</small>
    </section>}
    </div>
    <div className="settings-category" id="settings-preferences" hidden={section!=='preferences'}><PromptPreferences/></div>
    <div className="settings-category" id="settings-data" hidden={section!=='data'}>
    <RetentionSettings/>
    <section className="panel"><h2><Folder size={19}/>本机数据</h2>
      <dl><dt>数据目录</dt><dd>{state.stateDir}</dd><dt>笔记文件</dt><dd>{state.memoryDir}</dd>
        <dt>长期记忆</dt><dd>{state.moraine?.dir}</dd><dt>下次自然唤醒</dt><dd>{fmt(state.nextCheckinAt)}</dd></dl>
      <p className="hint">工作台每 3 秒检查笔记和常用数据文件的变化。外部 Agent 可先读数据目录里的 CYBERBOSS-DATA.md。批量应用、备份前请退出工作台和托管服务。</p>
      <div className="actions">
        <Button className="secondary" onClick={async()=>{const result=await api('data-refresh',{});await refresh();toast(result.error||'已重新检查本机数据',!!result.error);}}><RefreshCw size={15}/>检查外部修改</Button>
        <Button className="secondary" onClick={async()=>setDataGuide(dataGuide?'':(await api('data-guide')).text)}>{dataGuide?'收起说明':'数据目录与迁移说明'}</Button>
      </div>
      {dataGuide&&<pre style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere',lineHeight:1.7}}>{dataGuide}</pre>}
    </section>
    </div>
  </div>;
}
