import React, { useCallback, useEffect, useRef, useState } from 'react';
import Procrastination from './Procrastination';
import { createRoot } from 'react-dom/client';
import { Bell, ArrowUpRight, Menu, X, CircleAlert, Wind, Search } from 'lucide-react';
import WorkspaceNav, { pageNames } from './WorkspaceNav';
import Overview from './Overview';
import RelationshipGraph from './RelationshipGraph';
import { workbenchTaskFilter } from '../../src/shared/task-visibility.js';
import Chat from './Chat';
import Tasks, { TaskEditor } from './Tasks';
import Jobs, { JobEditor, Acknowledge } from './Jobs';
import { Memory, Timeline, NoteEditor } from './Records';
import ReminderActions from './ReminderActions';
import Settings from './Settings';
import Breathing, { breathingPreferences } from './Breathing';
import AnswerBook from './AnswerBook';
import DecisionGuide from './DecisionGuide';
import Toolbox, { ToolDetails } from './Toolbox';
import { SearchDialog, SourceViewer } from './Search';
import RunProgress from './RunProgress';
import { Workbench, api, tool, Button, Dialog, fmt } from './shared';
import { setupNotifications, notificationLabel, enableNotifications, deliverNotifications } from './notifications';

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
  const [messageFocus,setMessageFocus]=useState(null);
  const [graphEntry,setGraphEntry]=useState(null), [graphTool,setGraphTool]=useState(null);
  const [inboxRequest,setInboxRequest]=useState(0);
  const closeMobile=useCallback(()=>setMobile(false),[]);
  useEffect(()=>{
    const shortcut=e=>{if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k'){e.preventDefault();closeMobile();setSearching(true);}};
    window.addEventListener('keydown',shortcut);
    return()=>window.removeEventListener('keydown',shortcut);
  },[closeMobile]);
  useEffect(()=>{window.scrollTo(0,0);},[page]);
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
  const go=useCallback((name, focusRef='')=>{
    if(!pageNames.has(name))return;
    const hash=name==='graph' && focusRef ? '#graph='+encodeURIComponent(focusRef) : '#'+name;
    if(location.hash!==hash)history.pushState(null,'',hash);
    if(name==='graph' && focusRef)setGraphEntry({ref:focusRef});
    setPage(name);setMobile(false);
  },[]);
  const openGraph=useCallback(ref=>go('graph',ref),[go]);
  const openInbox=useCallback(()=>{go('chat');setInboxRequest(n=>n+1);},[go]);
  const openSearch=()=>{closeMobile();setSearching(true);};
  const openGuide=useCallback(task=>{
    setGuideEntry({ key:crypto.randomUUID(), task });
    go('start-guide');
  },[go]);
  const ask=useCallback(text=>{setDraft(text);go('chat');},[go]);
  const openJob=useCallback(id=>{setSelectedJob(id);go('jobs');},[go]);
  const openTask=useCallback(async id=>{const {task}=await tool('opentodo_get_task',{id,timezone:'Asia/Shanghai'});setEditingTask(task);},[]);
  const openNote=useCallback(async name=>{setEditingNote(await tool('cb_memory',{action:'read',name}));},[]);
  const clearDraft=useCallback(()=>setDraft(''),[]);
  const openMessage=useCallback(async (id, fromHash=false)=>{
    if(fromHash)setPage('chat');else go('chat');
    const message=snapshot.current?.messages.find(m=>m.id===id)||await api(`message?id=${encodeURIComponent(id)}`);
    if(!message){toast('未找到这条消息',true);return;}await api('read',{id});await refresh();
    if(snapshot.current?.messages.some(m=>m.id===id))setMessageFocus({id,at:Date.now()});
    else setHistoryMessage({...message,unread:false});
  },[go,refresh,toast]);
  const openSource=useCallback(async doc=>{
    if(doc.source==='task') return openTask(doc.id);
    if(doc.source==='job') return openJob(doc.id);
    if(doc.source==='chat') return openMessage(doc.id);
    if(doc.source==='note') return openNote(doc.id);
    if(doc.source==='tool'){
      if(page==='graph')setGraphTool(await tool('cb_toolbox',{action:'get',id:doc.id}));
      else {setSelectedTool(doc.id);go('tools');}
      return;
    }
    if(doc.source==='run'){setSelectedRun(await api(`run?id=${encodeURIComponent(doc.id)}`));return;}
    go(doc.page);setSourceView(doc.ref);
  },[openTask,openJob,openNote,openMessage,go,page]);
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
      setMobile(false);
      if(note){setPage('memory');void openNote(note).catch(e=>toast(e.message,true));}
      else if(id)void openMessage(id,true).catch(e=>toast(e.message,true));
      else if(params.has('graph')){setGraphEntry({ref:params.get('graph')});setPage('graph');}
      else{const name=location.hash.slice(1)||'overview';if(pageNames.has(name))setPage(name);}};
    hash();window.addEventListener('hashchange',hash);return()=>window.removeEventListener('hashchange',hash);
  },[hasState,openMessage,openNote,toast]);
  if(!state)return <div className="startup"><img src="/icon.svg" alt=""/><h1>CyberBoss</h1><p>{connectionError||'正在连接你的本地工作台…'}</p>{connectionError&&<button onClick={()=>void refresh()}>重新连接</button>}</div>;
  const visibleTasks = tasks.filter(workbenchTaskFilter(state.jobs));
  const noteRevision = state.noteRevision;
  const value={state,connected,refresh,tasks:visibleTasks,hiddenTaskCount:tasks.length-visibleTasks.length,taskLoading,taskError,includeCompleted,setIncludeCompleted,refreshTasks,go,ask,draft,clearDraft,toast,openMessage,openInbox,enablePush,notificationStatus,selectedJob,setSelectedJob,openJob,editJob,acknowledgeJob,openTask,openGuide,openNote,openSource,openGraph,selectedTool,setSelectedTool,messageFocus,noteRevision};
  const unread=state.messages.filter(m=>m.unread).length;
  return <Workbench.Provider value={value}><div className="app-shell">
    <WorkspaceNav page={page} go={go} mobile={mobile} closeMobile={closeMobile} search={openSearch} unread={unread} connected={connected}/>
    <main className={page==='chat'?'main chat-main':'main'}><header className="page-header">
      <div className="header-heading"><button className="icon-button mobile-menu" onClick={()=>setMobile(true)} aria-label="打开导航"><Menu size={21}/></button>
        <h1>{pageNames.get(page)}</h1>{page==='overview'&&<span className="header-date">{new Intl.DateTimeFormat('zh-CN',{month:'long',day:'numeric',weekday:'long',timeZone:'Asia/Shanghai'}).format(new Date())}</span>}
      </div>
      <div className="header-actions">
        <span className="agent-status"><i className={`status-dot ${state.agent.busy?'working':''}`}/>{state.agent.approvals.length?'等待处理':state.agent.busy?state.agent.background?'后台检查中':'正在回复':'Agent 待命'}</span>
        <Button className="icon-button mobile-search" onClick={openSearch} aria-label="搜索工作台"><Search size={18}/></Button>
        <Button className="secondary breathing-entry" onClick={startBreathing} aria-label="缓一缓" title="缓一缓"><Wind size={16}/><span>缓一缓</span></Button>
        <Button className="inbox-entry" onClick={openInbox} aria-label={`打开提醒箱，${unread} 条未读`} title="提醒箱"><Bell size={17}/>{unread>0&&<b>{unread}</b>}</Button>
      </div></header>
      {(!connected||state.error||state.taskService.error)&&<div className="global-alert" role="status"><CircleAlert size={18}/><span>{[!connected&&(connectionError||'连接中断，正在尝试重连。当前草稿不会清空。'),state.error,state.taskService.error].filter(Boolean).join(' · ')}</span></div>}
      {!breathing && !state.breathing?.active && state.breathing?.reminderCount > 0 && <div className="breathing-summary">
        <Button onClick={showBreathingReminders}><Bell size={16}/>练习期间有 {state.breathing.reminderCount} 条提醒<ArrowUpRight size={15}/></Button>
      </div>}
      {state.agent.approvals.length>0&&page!=='chat'&&<div className="global-alert" role="status"><CircleAlert size={18}/><span>有 {state.agent.approvals.length} 项请求等待你处理</span><Button onClick={()=>go('chat')}>查看并处理</Button></div>}
      <Chat active={page==='chat'} inboxRequest={inboxRequest}/>
      <div className={`page-content page-${page}`} hidden={page==='chat'}><Procrastination key={guideEntry?.key||'general'} entry={guideEntry} active={page==='start-guide'} startBreathing={startBreathing}/><DecisionGuide active={page==='decisions'}/>{page==='overview'&&<Overview/>}{page==='tasks'&&<Tasks/>}{page==='tools'&&<Toolbox/>}{page==='memory'&&<Memory/>}
        <RelationshipGraph active={page==='graph'} entry={graphEntry} obscured={!!(editingTask || editingNote || graphTool || searching || breathing || mobile)}/>
        {page==='jobs'&&<Jobs/>}{page==='timeline'&&<Timeline/>}{page==='answer-book'&&<AnswerBook/>}{page==='settings'&&<Settings/>}</div>
    </main></div>{notice&&<div className={`toast ${notice.error?'error':''}`} role="status"><span>{notice.text}</span><button className="icon-button" aria-label="关闭提示" onClick={()=>setNotice(null)}><X size={16}/></button></div>}
    {historyMessage&&<Dialog title="历史消息" onClose={()=>setHistoryMessage(null)} wide><small>{fmt(historyMessage.createdAt)}</small><p className="preserve-lines">{historyMessage.text}</p><div className="attachments">{historyMessage.images?.some(i=>i.expiredAt)&&<small>临时图片已按保留策略清理</small>}{(historyMessage.images||[]).filter(i=>!i.expiredAt).map(image=><a key={image.id} href={`/api/chat-image?id=${encodeURIComponent(image.id)}`} target="_blank" rel="noreferrer"><img src={`/api/chat-image?id=${encodeURIComponent(image.id)}`} alt={image.name}/></a>)}</div><ReminderActions message={state.messages.find(m=>m.id===historyMessage.id)||historyMessage} onNavigate={()=>setHistoryMessage(null)}/></Dialog>}
    {editingJob&&<JobEditor job={editingJob} close={()=>editJob(null)}/>}
    {ackJob&&<Acknowledge job={state.jobs.find(j=>j.id===ackJob.id)||ackJob} close={()=>acknowledgeJob(null)}/>}
    {editingTask&&<TaskEditor task={editingTask} close={()=>setEditingTask(null)}/>}
    {graphTool&&<ToolDetails item={graphTool} close={()=>setGraphTool(null)}/>}
    {editingNote&&<NoteEditor key={editingNote.name} note={editingNote} close={()=>setEditingNote(null)} onSaved={refresh}/>}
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
