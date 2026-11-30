import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Compass } from 'lucide-react';
import Procrastination from './Procrastination';
import { createRoot } from 'react-dom/client';
import { LayoutDashboard, CheckSquare, Workflow, MessagesSquare, BookOpen, History, Settings2, Bell, ArrowUpRight, Menu, X, Sparkles, CircleAlert, Wind, GitBranch, Wrench, Search } from 'lucide-react';
import Chat from './Chat';
import Tasks, { TaskEditor } from './Tasks';
import Jobs, { JobEditor, Acknowledge } from './Jobs';
import { Memory, Timeline, NoteEditor } from './Records';
import ReminderActions from './ReminderActions';
import Settings from './Settings';
import Breathing, { breathingPreferences } from './Breathing';
import AnswerBook from './AnswerBook';
import DecisionGuide from './DecisionGuide';
import Toolbox from './Toolbox';
import { SearchDialog, SourceViewer } from './Search';
import RunProgress from './RunProgress';
import { Workbench, useWorkbench, api, tool, Button, Badge, Dialog, Empty, fmt, titleOf } from './shared';
import { setupNotifications, notificationLabel, enableNotifications, deliverNotifications } from './notifications';

const navigation=[['overview','今天',LayoutDashboard],['chat','对话与提醒',MessagesSquare],['tasks','待办事项',CheckSquare],['tools','工具箱',Wrench],['jobs','交给 Agent',Workflow],['start-guide','拖延速查',Compass],['decisions','减少决策',GitBranch],['memory','笔记',BookOpen],['timeline','生活时间线',History],['answer-book','答案之书',Sparkles],['settings','设置',Settings2]];
function Overview() {
  const {state,tasks,taskLoading,taskError,go,ask,openMessage,openJob,openTask,openGuide,refreshTasks,toast}=useWorkbench();const active=state.jobs.filter(j=>j.status==='active'), notices=state.messages.filter(m=>m.unread).slice(-3).reverse();
  const attention=state.jobs.filter(j=>j.status!=='done'&&(j.status==='blocked'||state.work?.[j.id]?.needsUser||state.work?.[j.id]?.subscriptionErrors?.length));
  return <><section className="welcome"><div><span className="eyebrow">你的生活工作台</span><h2>把心思留给眼前，<br/>其余的，一起记着。</h2><p>待办、提醒与记忆都在这里。你可以亲手安排，也可以交给 Agent。</p><Button className="primary" onClick={()=>ask('看看最近还有什么没做的事情，结合我的待办和托管事项。')}>聊聊今天的安排<ArrowUpRight size={17}/></Button> <Button onClick={()=>openGuide(null)}>拖延速查</Button></div><div className="welcome-orbit" aria-hidden="true"><span/><Sparkles size={45}/><span/></div></section>
    <div className="stats">{[['未完成待办',taskError?'—':taskLoading?'…':tasks.filter(t=>!t.completed).length,'tasks'],['正在跟进',active.length,'jobs'],['待接管 / 需处理',state.jobs.filter(j=>['draft','blocked'].includes(j.status)).length,'jobs'],['未读提醒',state.messages.filter(m=>m.unread).length,'chat']].map(([label,value,page])=><button key={label} className="stat" onClick={()=>go(page)}><span>{label}</span><strong>{value}</strong><ArrowUpRight size={17}/></button>)}</div>
    {notices.length>0&&<section className="panel"><div className="section-heading"><h2>有几件事想告诉你</h2><Badge>{notices.length} 条待看</Badge></div>{notices.map(m=><article className="overview-reminder" key={m.id}><Button className="overview-notice" onClick={()=>openMessage(m.id)}><Bell size={17}/><span>{m.text.slice(0,180)}</span><small>{fmt(m.createdAt)}</small><ArrowUpRight size={16}/></Button><ReminderActions message={m}/></article>)}</section>}
    <div className="two-cols"><section className="panel"><div className="section-heading"><h2>近期事项</h2><Button className="text-button" onClick={()=>go('tasks')}>全部待办 <ArrowUpRight size={15}/></Button></div>{taskError?<div className="alert error">{taskError}</div>:tasks.filter(t=>!t.completed).length?tasks.filter(t=>!t.completed).slice(0,6).map(t=><div className="overview-task" key={t.id}><Button className="task-check" aria-label="完成本次" onClick={async()=>{await tool('opentodo_complete_tasks',{ids:[t.id],timezone:'Asia/Shanghai',completion_evidence:'用户在首页确认本次完成'});await refreshTasks();toast(t.recurrence?'本期已完成':'已完成');}}><CheckSquare size={17}/></Button><Button className="overview-row" onClick={()=>openTask(t.id)}><span>{titleOf(t)}<small>{t.due?.date||'未安排日期'}</small></span></Button></div>):<Empty title={taskLoading?'正在读取…':'暂时没有待办'}>从一件小事开始就好。</Empty>}</section><section className="panel"><div className="section-heading"><h2>Agent 正在跟进</h2><Button className="text-button" onClick={()=>go('jobs')}>管理 <ArrowUpRight size={15}/></Button></div>{active.length?active.slice(0,6).map(j=><Button className="overview-row" key={j.id} onClick={()=>openJob(j.id)}><Workflow size={17}/><span>{j.title}<small>{state.work?.[j.id]?.nextStep||state.work?.[j.id]?.summary||(j.nextRunAt?`下次 ${fmt(j.nextRunAt)}`:'等待合适时机')}</small></span><Badge value={j.kind}/></Button>):<Empty title="这里会持续跟进你的安排">周期提醒与信息监控，都可以交给 Agent。</Empty>}</section></div>
    {attention.length>0&&<section className="panel"><div className="section-heading"><h2>需要跟进的事项</h2><Badge>{attention.length}</Badge></div>{attention.map(j=><Button key={j.id} className="overview-row" onClick={()=>openJob(j.id)}><CircleAlert size={17}/><span>{j.title}<small>{j.blocker?.nextAction||state.work?.[j.id]?.waitingFor||state.work?.[j.id]?.subscriptionErrors?.[0]||j.lastError}</small></span><ArrowUpRight size={16}/></Button>)}</section>}
  </>;
}
class ErrorBoundary extends React.Component {
  state={error:null};
  static getDerivedStateFromError(error){return {error};}
  render(){return this.state.error?<div className="startup"><h1>工作台遇到一个界面错误</h1><p>本机数据仍由后台保存。</p><pre>{this.state.error.message}</pre><button onClick={()=>location.reload()}>重新打开</button></div>:this.props.children;}
}
function App() {
  const [state,setState]=useState(null),[connected,setConnected]=useState(false),[connectionError,setConnectionError]=useState(''),[page,setPage]=useState('overview'),[mobile,setMobile]=useState(false);
  const [tasks,setTasks]=useState([]),[taskLoading,setTaskLoading]=useState(false),[taskError,setTaskError]=useState(''),[includeCompleted,setIncludeCompleted]=useState(false);
  const [draft,setDraft]=useState(''),[notice,setNotice]=useState(null),[historyMessage,setHistoryMessage]=useState(null),[notificationStatus,setNotificationStatus]=useState(notificationLabel());
  const [breathing, setBreathing] = useState(null), [breathingReminders, setBreathingReminders] = useState(null);
  const [searching, setSearching] = useState(false);
  const [selectedJob,setSelectedJob]=useState(null);
  const [guideEntry,setGuideEntry]=useState(null);
  const [editingJob,editJob]=useState(null),[ackJob,acknowledgeJob]=useState(null),[editingTask,setEditingTask]=useState(null);
  const [editingNote,setEditingNote]=useState(null),[selectedTool,setSelectedTool]=useState(null),[sourceView,setSourceView]=useState(null),[selectedRun,setSelectedRun]=useState(null);
  const [searchState,setSearchState]=useState(null);
  const [messageFocus,setMessageFocus]=useState(null),[noteRevision,setNoteRevision]=useState(0);
  useEffect(()=>{
    const shortcut=e=>{if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k'){e.preventDefault();setSearching(true);}};
    window.addEventListener('keydown',shortcut);
    return()=>window.removeEventListener('keydown',shortcut);
  },[]);
  const snapshot=useRef(null), timer=useRef(), refreshFlight=useRef(null), taskSequence=useRef(0), refreshVersion=useRef(0);
  const toast=useCallback((text,error=false)=>{setNotice({text,error});clearTimeout(timer.current);timer.current=setTimeout(()=>setNotice(null),8000);},[]);
  const refresh=useCallback(async()=>{
    // Coalesce streaming events, but request one fresh snapshot after any event
    // that arrived while a read was in flight.
    refreshVersion.current++;
    if(refreshFlight.current)return refreshFlight.current;
    refreshFlight.current=(async()=>{let version;do{version=refreshVersion.current;try{const next=await api('state');snapshot.current=next;setState(next);setConnected(true);setConnectionError('');deliverNotifications(next);}catch(error){setConnected(false);setConnectionError(error.message);break;}}while(version!==refreshVersion.current);})();
    try{await refreshFlight.current;}finally{refreshFlight.current=null;}
  },[]);
  const refreshTasks=useCallback(async()=>{
    const sequence=++taskSequence.current;setTaskLoading(true);
    try{let cursor,all=[];do{const result=await tool('opentodo_list_tasks',{view:'all',include_completed:includeCompleted,timezone:'Asia/Shanghai',limit:200,...(cursor?{cursor}:{})});all.push(...(result.tasks||[]));cursor=result.next_cursor;}while(cursor&&all.length<2000);
      if(sequence===taskSequence.current){setTasks(all);setTaskError(cursor?'当前显示前 2000 条，更多事项请到完整看板查看。':'');}
    }catch(error){if(sequence===taskSequence.current)setTaskError(error.message);}finally{if(sequence===taskSequence.current)setTaskLoading(false);}
  },[includeCompleted]);
  const go=useCallback(name=>{if(navigation.some(n=>n[0]===name)){setPage(name);setMobile(false);history.replaceState(null,'',`/#${name}`);}},[]);
  const openGuide=useCallback(task=>{
    setGuideEntry({ key:crypto.randomUUID(), task });
    go('start-guide');
  },[go]);
  const ask=useCallback(text=>{setDraft(text);go('chat');},[go]);
  const openJob=useCallback(id=>{setSelectedJob(id);go('jobs');},[go]);
  const openTask=useCallback(async id=>{const {task}=await tool('opentodo_get_task',{id,timezone:'Asia/Shanghai'});setEditingTask(task);},[]);
  const openNote=useCallback(async name=>{setEditingNote(await tool('cb_memory',{action:'read',name}));},[]);
  const clearDraft=useCallback(()=>setDraft(''),[]);
  const openMessage=useCallback(async id=>{
    go('chat');const message=snapshot.current?.messages.find(m=>m.id===id)||await api(`message?id=${encodeURIComponent(id)}`);
    if(!message){toast('未找到这条消息',true);return;}await api('read',{id});await refresh();
    if(snapshot.current?.messages.some(m=>m.id===id))setMessageFocus({id,at:Date.now()});
    else setHistoryMessage({...message,unread:false});
  },[go,refresh,toast]);
  const openSource=useCallback(async doc=>{
    if(doc.source==='task') return openTask(doc.id);
    if(doc.source==='job') return openJob(doc.id);
    if(doc.source==='chat') return openMessage(doc.id);
    if(doc.source==='note') return openNote(doc.id);
    if(doc.source==='tool'){setSelectedTool(doc.id);go('tools');return;}
    if(doc.source==='run'){setSelectedRun(await api(`run?id=${encodeURIComponent(doc.id)}`));return;}
    go(doc.page);setSourceView(doc.ref);
  },[openTask,openJob,openNote,openMessage,go]);
  const enablePush=useCallback(async(ask=false)=>{const label=await enableNotifications(snapshot.current?.pushPublicKey,ask);setNotificationStatus(label);if(snapshot.current)deliverNotifications(snapshot.current);},[]);
  useEffect(()=>{
    void refresh();const events=new EventSource('/api/events');events.onmessage=()=>void refresh();events.onerror=()=>setConnected(false);
    const onVisible=()=>{if(!document.hidden)void refresh();};document.addEventListener('visibilitychange',onVisible);
    void setupNotifications().then(()=>enablePush()).catch(error=>setNotificationStatus(`提醒未就绪：${error.message}`));
    const gesture=e=>{if(!e.isTrusted||(e.type==='keydown'&&e.key!=='Enter')||snapshot.current?.breathing?.active||e.target.closest?.('.breathing-entry, .breathing-dialog'))return;if(window.Notification?.permission==='default')void enablePush(true).catch(error=>toast(error.message,true));document.removeEventListener('click',gesture);document.removeEventListener('keydown',gesture);};
    document.addEventListener('click',gesture);document.addEventListener('keydown',gesture);
    return()=>{events.close();document.removeEventListener('visibilitychange',onVisible);document.removeEventListener('click',gesture);document.removeEventListener('keydown',gesture);clearTimeout(timer.current);};
  },[refresh,enablePush,toast]);
  useEffect(()=>{if(state)void refreshTasks();},[state?.taskRevision,refreshTasks]);
  useEffect(()=>{if(state?.pushPublicKey)void enablePush().catch(error=>toast(error.message,true));},[state?.pushPublicKey,enablePush,toast]);
  const hasState=!!state;
  async function startBreathing(event) {
    const returnFocus = event.currentTarget;
    const id = crypto.randomUUID(), options = breathingPreferences();
    try {
      await api('breathing', { action: 'start', id, ...options }, { signal: AbortSignal.timeout(6000) });
    } catch (error) {
      if (!error.status) {
        void api('breathing', { action: 'finish', id }, { keepalive: true, signal: AbortSignal.timeout(6000) }).catch(() => {});
      }
      throw error;
    }
    setMobile(false);
    setBreathing({ id, options, returnFocus });
    void refresh();
  }
  async function showBreathingReminders() {
    const result = await api('breathing/reminders');
    if (result.messages.length) {
      setBreathing(null);
      setBreathingReminders(result);
    } else await refresh();
  }
  async function dismissBreathingReminders() {
    await api('breathing', { action: 'dismiss', sessions: breathingReminders.sessions });
    setBreathingReminders(null);
    await refresh();
  }
  useEffect(()=>{
    if(!hasState)return;
    const hash=()=>{const params=new URLSearchParams(location.hash.slice(1)),id=params.get('message'),note=params.get('note');
      if(note){setPage('memory');void openNote(note).catch(e=>toast(e.message,true));}
      else if(id)void openMessage(id).catch(e=>toast(e.message,true));else{const name=location.hash.slice(1);if(navigation.some(n=>n[0]===name))setPage(name);}};
    hash();window.addEventListener('hashchange',hash);return()=>window.removeEventListener('hashchange',hash);
  },[hasState,openMessage,openNote,toast]);
  if(!state)return <div className="startup"><img src="/icon.svg" alt=""/><h1>CyberBoss</h1><p>{connectionError||'正在连接你的本地工作台…'}</p>{connectionError&&<button onClick={()=>void refresh()}>重新连接</button>}</div>;
  const humanTaskIds = new Set(state.jobs.filter(job => job.todoVisibility === 'show').map(job => job.taskId));
  const hiddenTaskIds = new Set(state.jobs.filter(job => job.taskId && !humanTaskIds.has(job.taskId) && (job.todoVisibility === 'hide'
    || job.todoVisibility !== 'show' && ['watch', 'operation'].includes(job.kind) && job.schedule?.type === 'recurring')).map(job => job.taskId));
  const visibleTasks = tasks.filter(task => !hiddenTaskIds.has(task.id) && !hiddenTaskIds.has(task.completionRecord?.taskId));
  const value={state,connected,refresh,tasks:visibleTasks,hiddenTaskCount:tasks.length-visibleTasks.length,taskLoading,taskError,includeCompleted,setIncludeCompleted,refreshTasks,go,ask,draft,clearDraft,toast,openMessage,enablePush,notificationStatus,selectedJob,setSelectedJob,openJob,editJob,acknowledgeJob,openTask,openGuide,openNote,openSource,selectedTool,setSelectedTool,messageFocus,noteRevision};
  const unread=state.messages.filter(m=>m.unread).length;
  return <Workbench.Provider value={value}><div className="app-shell"><aside className={`sidebar ${mobile?'mobile-open':''}`}><a className="brand" href="#overview"><img src="/icon.svg" alt=""/><span>CyberBoss<small>生活工作台</small></span></a><div className="nav-caption">工作空间</div><nav aria-label="工作台导航">{navigation.map(([id,label,Icon])=><button key={id} className={page===id?'active':''} aria-current={page===id?'page':undefined} onClick={()=>go(id)}><Icon size={19}/><span>{label}</span>{id==='chat'&&unread>0&&<b>{unread}</b>}</button>)}</nav><div className="sidebar-foot"><span><i className={`status-dot ${connected?'':'offline'}`}/>{connected?'已连接这台电脑':'连接中断，正在重连'}</span><small>本地保存 · 由你掌控</small></div></aside>
    {mobile&&<button className="sidebar-backdrop" onClick={()=>setMobile(false)} aria-label="收起导航"/>}<main className={page==='chat'?'main chat-main':'main'}><header className="page-header"><div className="header-heading"><button className="icon-button mobile-menu" onClick={()=>setMobile(!mobile)} aria-label="打开导航"><Menu size={21}/></button><div><div className="eyebrow">{new Intl.DateTimeFormat('zh-CN',{month:'long',day:'numeric',weekday:'long',timeZone:'Asia/Shanghai'}).format(new Date())}</div><h1>{navigation.find(n=>n[0]===page)?.[1]}</h1></div></div><div className="header-actions"><Button className="secondary" onClick={() => setSearching(true)} aria-label="搜索整个工作台" title="搜索整个工作台"><Search size={17}/></Button><Button className="secondary breathing-entry" onClick={startBreathing} aria-label="缓一缓" title="缓一缓"><Wind size={17}/>缓一缓</Button><span className="agent-status"><i className={`status-dot ${state.agent.busy?'working':''}`}/>{state.agent.approvals.length?'等待处理':state.agent.busy?state.agent.background?'后台检查中':'正在回复':'Agent 待命'}</span><Button className="notification-button secondary" onClick={()=>enablePush(true)} title={notificationStatus}><Bell size={16}/><span>{notificationStatus}</span></Button></div></header>
      {(!connected||state.error||state.taskService.error)&&<div className="global-alert" role="status"><CircleAlert size={18}/><span>{[!connected&&(connectionError||'连接中断，正在尝试重连。当前草稿不会清空。'),state.error,state.taskService.error].filter(Boolean).join(' · ')}</span></div>}
      {!breathing && !state.breathing?.active && state.breathing?.reminderCount > 0 && <div className="breathing-summary">
        <Button onClick={showBreathingReminders}><Bell size={16}/>练习期间有 {state.breathing.reminderCount} 条提醒<ArrowUpRight size={15}/></Button>
      </div>}
      {state.agent.approvals.length>0&&page!=='chat'&&<div className="global-alert" role="status"><CircleAlert size={18}/><span>有 {state.agent.approvals.length} 项请求等待你处理</span><Button onClick={()=>go('chat')}>查看并处理</Button></div>}<Chat active={page==='chat'}/><div className="page-content" hidden={page==='chat'}><Procrastination key={guideEntry?.key||'general'} entry={guideEntry} active={page==='start-guide'} startBreathing={startBreathing}/><DecisionGuide active={page==='decisions'}/>{page==='overview'&&<Overview/>}{page==='tasks'&&<Tasks/>}{page==='tools'&&<Toolbox/>}{page==='jobs'&&<Jobs/>}{page==='memory'&&<Memory/>}{page==='timeline'&&<Timeline/>}{page==='answer-book'&&<AnswerBook/>}{page==='settings'&&<Settings/>}</div>
    </main></div>{notice&&<div className={`toast ${notice.error?'error':''}`} role="status"><span>{notice.text}</span><button className="icon-button" aria-label="关闭提示" onClick={()=>setNotice(null)}><X size={16}/></button></div>}
    {historyMessage&&<Dialog title="历史消息" onClose={()=>setHistoryMessage(null)} wide><small>{fmt(historyMessage.createdAt)}</small><p className="preserve-lines">{historyMessage.text}</p><div className="attachments">{historyMessage.images?.some(i=>i.expiredAt)&&<small>临时图片已按保留策略清理</small>}{(historyMessage.images||[]).filter(i=>!i.expiredAt).map(image=><a key={image.id} href={`/api/chat-image?id=${encodeURIComponent(image.id)}`} target="_blank" rel="noreferrer"><img src={`/api/chat-image?id=${encodeURIComponent(image.id)}`} alt={image.name}/></a>)}</div><ReminderActions message={state.messages.find(m=>m.id===historyMessage.id)||historyMessage} onNavigate={()=>setHistoryMessage(null)}/></Dialog>}
    {editingJob&&<JobEditor job={editingJob} close={()=>editJob(null)}/>}
    {ackJob&&<Acknowledge job={state.jobs.find(j=>j.id===ackJob.id)||ackJob} close={()=>acknowledgeJob(null)}/>}
    {editingTask&&<TaskEditor task={editingTask} close={()=>setEditingTask(null)}/>}
    {editingNote&&<NoteEditor key={editingNote.name} note={editingNote} close={()=>setEditingNote(null)} onSaved={()=>setNoteRevision(n=>n+1)}/>}
    {sourceView&&<SourceViewer sourceRef={sourceView} close={()=>setSourceView(null)} standalone/>}
    {selectedRun&&<Dialog title="执行记录" onClose={()=>setSelectedRun(null)} wide><RunProgress run={selectedRun} expanded/></Dialog>}
    {searching && <SearchDialog close={() => setSearching(false)} savedState={searchState} onRemember={setSearchState}/>}
    {breathingReminders && <Dialog title="练习期间的提醒" onClose={() => setBreathingReminders(null)} wide>
      {breathingReminders.messages.map(message => <Button key={message.id} className="overview-notice" onClick={async () => {
        setBreathingReminders(null);
        await openMessage(message.id);
      }}><Bell size={16}/><span>{message.text}</span><small>{fmt(message.createdAt)}</small></Button>)}
      <div className="actions"><Button onClick={dismissBreathingReminders}>收起汇总</Button></div>
    </Dialog>}
    {breathing && <Breathing session={breathing} onClose={() => setBreathing(null)} onShowReminders={showBreathingReminders}/>}
  </Workbench.Provider>;
}
createRoot(document.getElementById('root')).render(<ErrorBoundary><App/></ErrorBoundary>);
