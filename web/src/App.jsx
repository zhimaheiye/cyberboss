import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import Procrastination from './Procrastination';
import { createRoot } from 'react-dom/client';
import { Bell, ArrowUpRight, Menu, X, CircleAlert, Wind, Search, Sparkles } from 'lucide-react';
import PageAssistant from './PageAssistant';
import Checklists from './Checklists';
import Music from './Music';
import WorkspaceNav, { pageNames } from './WorkspaceNav';
import Overview from './Overview';
import RelationshipGraph from './RelationshipGraph';
import { useGoalBook } from './goalBook';
import { workbenchTaskFilter } from '../../src/shared/task-visibility.js';
import Chat from './Chat';
import Tasks, { TaskEditor } from './Tasks';
import Habits from './Habits';
import Resources from './Resources';
import Jobs, { JobEditor, Acknowledge } from './Jobs';
import { Memory, Timeline, NoteEditor } from './Records';
import ReminderActions, { directReminderTask } from './ReminderActions';
import ReminderInbox from './ReminderInbox';
import { LinkText } from './LocalLinks';
import Settings from './Settings';
import Breathing, { breathingPreferences } from './Breathing';
import AnswerBook from './AnswerBook';
import Wishes from './Wishes';
import DecisionGuide from './DecisionGuide';
import Toolbox, { ToolDetails } from './Toolbox';
import { SearchDialog, SourceViewer } from './Search';
import RunProgress from './RunProgress';
import { Workbench, api, tool, Button, Dialog, fmt, titleOf } from './shared';
import { setupNotifications, notificationLabel, enableNotifications, deliverNotifications } from './notifications';

class ErrorBoundary extends React.Component {
  state={error:null};
  static getDerivedStateFromError(error){return {error};}
  render(){return this.state.error?<div className="startup"><h1>工作台遇到一个界面错误</h1><p>本机数据仍由后台保存。</p><pre>{this.state.error.message}</pre><button onClick={()=>location.reload()}>重新打开</button></div>:this.props.children;}
}
function Notice({ value, close }) {
  const ref = useRef(null);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element.showPopover) return;
    element.showPopover();
    return () => element.hidePopover();
  }, [value]);
  return <div ref={ref} popover="manual" className={'toast'+(value.error?' error':'')} role="status">
    <span>{value.text}</span><button className="icon-button" aria-label="关闭提示" onClick={close}><X size={16}/></button>
  </div>;
}
function habitEntryFromId(value) {
  if (!value) return null;
  const [id, start] = value.split('/');
  return {id, start};
}
function App() {
  const [state,setState]=useState(null),[connected,setConnected]=useState(false),[connectionError,setConnectionError]=useState(''),[page,setPage]=useState('overview'),[mobile,setMobile]=useState(false);
  const [tasks,setTasks]=useState([]),[taskLoading,setTaskLoading]=useState(false),[taskError,setTaskError]=useState(''),[includeCompleted,setIncludeCompleted]=useState(false);
  const [draft,setDraft]=useState(''),[notice,setNotice]=useState(null),[historyMessage,setHistoryMessage]=useState(null),[notificationStatus,setNotificationStatus]=useState(notificationLabel());
  const [breathing, setBreathing] = useState(null), [breathingReminders, setBreathingReminders] = useState(null);
  const [searching, setSearching] = useState(false);
  const [selectedJob,setSelectedJob]=useState(null);
  const [guideEntry,setGuideEntry]=useState(null);
  const [habitEntry,setHabitEntry]=useState(null);
  const [resourceEntry,setResourceEntry]=useState(null);
  const [matrixEntry,setMatrixEntry]=useState(null);
  const [editingJob,editJob]=useState(null),[ackJob,acknowledgeJob]=useState(null);
  const [editingNote,setEditingNote]=useState(null),[sourceView,setSourceView]=useState(null),[selectedRun,setSelectedRun]=useState(null);
  const [searchState,setSearchState]=useState(null);
  const [messageFocus,setMessageFocus]=useState(null);
  const [graphEntry,setGraphEntry]=useState(null), [records,setRecords]=useState([]);
  const [inbox,setInbox]=useState(false);
  const [checklistRequest, setChecklistRequest] = useState(null);
  const [assistant, setAssistant] = useState(null);
  const [pageFocus, setPageFocus] = useState(null);
  const assistWith = (targetId, title, section, prompt) => setAssistant({ page, targetId, title, section, prompt, open: true });
  const goalBook = useGoalBook(state, !!state && (page === 'graph' || page === 'tasks' || records.some(r => r.source === 'task')));
  useEffect(() => setAssistant(null), [page, graphEntry]);
  const recordRequest=useRef(0), notificationRequest=useRef(0);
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
  const leaveRecords=useCallback(()=>{
    recordRequest.current++; notificationRequest.current++;
    setRecords([]);setInbox(false);setHistoryMessage(null);
  },[]);
  const go=useCallback((name, focusRef='')=>{
    if(!pageNames.has(name))return;
    leaveRecords();
    let hash='#'+name;
    if(name==='graph' && focusRef)hash='#graph='+encodeURIComponent(focusRef);
    if(name==='resources'){setResourceEntry(focusRef||null);if(focusRef)hash='#resource='+encodeURIComponent(focusRef);}
    if(name==='habits'){
      setHabitEntry(habitEntryFromId(focusRef));
      if(focusRef)hash='#habit='+encodeURIComponent(focusRef);
    }
    if(location.hash!==hash)history.pushState(null,'',hash);
    if(name==='graph')setGraphEntry({ref:focusRef});
    setPage(name);setMobile(false);
  },[leaveRecords]);
  const openGraph=useCallback(ref=>go('graph',ref),[go]);
  const closeHabitEntry=useCallback(()=>{
    setHabitEntry(null);
    if(location.hash.startsWith('#habit='))history.replaceState(null,'','#habits');
  },[]);
  const openInbox=useCallback(()=>{setMobile(false);setInbox(true);},[]);
  const openSearch=()=>{closeMobile();setSearching(true);};
  const openGuide=useCallback(task=>{
    setGuideEntry({ key:crypto.randomUUID(), task });
    go('start-guide');
  },[go]);
  const ask=useCallback(text=>{setDraft(text);go('chat');},[go]);
  const openJob=useCallback(id=>{setSelectedJob(id);go('jobs');},[go]);
  const openRecord=useCallback(async (source,id,{reminder,fromRef}={})=>{
    const request=++recordRequest.current;
    const item=source==='task' ? (await tool('opentodo_get_task',{id,timezone:'Asia/Shanghai'})).task
      : await tool('cb_toolbox',{action:'get',id});
    if(request!==recordRequest.current)return false;
    const ref=source+':'+encodeURIComponent(id);
    setRecords(path=>{
      const existing=fromRef ? path.findLastIndex(record=>record.ref===ref) : -1;
      if(existing>=0)return [...path.slice(0,existing),{...path[existing],item}];
      return [...path,{source,ref,item,reminder,fromRef,key:request}];
    });
    return true;
  },[]);
  const openTask=useCallback((id,options)=>openRecord('task',id,options),[openRecord]);
  const openTool=useCallback((id,options)=>openRecord('tool',id,options),[openRecord]);
  const closeRecord=key=>{
    recordRequest.current++;
    setRecords(path=>{const index=path.findIndex(record=>record.key===key);return index<0?path:path.slice(0,index);});
  };
  const updateRecord=(key,item)=>setRecords(path=>path.map(record=>record.key===key?{...record,item}:record));
  const openNote=useCallback(async name=>{setEditingNote(await tool('cb_memory',{action:'read',name}));},[]);
  const clearDraft=useCallback(()=>setDraft(''),[]);
  const markRead=useCallback(async message=>{
    if(message.unread){await api('read',{id:message.id});await refresh();}
  },[refresh]);
  const readReminder=useCallback(async message=>{
    setHistoryMessage(message);await markRead(message);
    setHistoryMessage(current=>current?.id===message.id ? {...current,unread:false}:current);
  },[markRead]);
  const getMessage=useCallback(id=>snapshot.current?.messages.find(m=>m.id===id)||api('message?id='+encodeURIComponent(id)),[]);
  const openMessage=useCallback(async (id, fromHash=false)=>{
    if(fromHash)setPage('chat');else go('chat');
    const message=await getMessage(id);
    if(!message){toast('未找到这条消息',true);return;}await api('read',{id});await refresh();
    if(snapshot.current?.messages.some(m=>m.id===id))setMessageFocus({id,at:Date.now()});
    else setHistoryMessage({...message,unread:false});
  },[getMessage,go,refresh,toast]);
  const openNotification=useCallback(async id=>{
    const request=++notificationRequest.current;
    recordRequest.current++;
    const message=await getMessage(id);
    if(request!==notificationRequest.current)return;
    if(!message){toast('这条提醒已不在本机记录中',true);return;}
    if(!['reminder','proactive'].includes(message.kind))return openMessage(id,true);
    const target=directReminderTask(message,snapshot.current);
    const otherDialog=!!document.querySelector('dialog[open]:not(.reminder-inbox)');
    if(!otherDialog)setInbox(true);
    if(target && !otherDialog){
      try {
        if(!await openTask(target,{reminder:message}))return;
      } catch(error) {
        if(request===notificationRequest.current)await readReminder({...message,openError:error.message});
        return;
      }
      await markRead(message);
    } else await readReminder(message);
  },[getMessage,openMessage,openTask,markRead,readReminder,toast]);
  const openSource=useCallback(async doc=>{
    if(doc.source==='task') return openTask(doc.id);
    if(doc.source==='job') return openJob(doc.id);
    if(doc.source==='chat') return openMessage(doc.id);
    if(doc.source==='note') return openNote(doc.id);
    if(doc.source==='habit') return go('habits',doc.id);
    if(doc.source==='resource')return go('resources',doc.id);
    if(doc.source==='checklist') { setChecklistRequest({id:doc.id}); return; }
    if(doc.source==='decision-matrix'){
      const {items}=await api('decision-matrices');
      const matrix=items.find(item=>item.id===doc.id);
      if(!matrix)throw new Error('找不到这张已保存的评分表');
      setMatrixEntry(matrix);go('decisions');return;
    }
    if(doc.source==='tool')return openTool(doc.id);
    if(doc.source==='run'){setSelectedRun(await api(`run?id=${encodeURIComponent(doc.id)}`));return;}
    go(doc.page);setSourceView(doc.ref);
  },[openTask,openTool,openJob,openNote,openMessage,go]);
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
    const hash=()=>{const params=new URLSearchParams(location.hash.slice(1)),id=params.get('reminder') || params.get('message'),note=params.get('note');
      setMobile(false);
      if(note){setPage('memory');void openNote(note).catch(e=>toast(e.message,true));}
      else if(id)void openNotification(id).catch(e=>toast(e.message,true));
      else if(params.has('resource')){setResourceEntry(params.get('resource'));setPage('resources');}
      else if(params.has('habit')){setHabitEntry(habitEntryFromId(params.get('habit')));setPage('habits');}
      else if(params.has('graph')){setGraphEntry({ref:params.get('graph')});setPage('graph');}
      else{const name=location.hash.slice(1)||'overview';if(pageNames.has(name)){if(name==='habits')setHabitEntry(null);if(name==='resources')setResourceEntry(null);if(name==='graph')setGraphEntry({ref:''});setPage(name);}}};
    const notificationClick=event=>{
      if(event.data?.type!=='open-reminder' || !event.data.id)return;
      event.ports[0]?.postMessage('received');
      void openNotification(event.data.id).catch(e=>toast(e.message,true));
    };
    hash();window.addEventListener('hashchange',hash);navigator.serviceWorker?.addEventListener('message',notificationClick);
    return()=>{window.removeEventListener('hashchange',hash);navigator.serviceWorker?.removeEventListener('message',notificationClick);};
  },[hasState,openNotification,openNote,toast]);
  if(!state)return <div className="startup"><img src="/icon.svg" alt=""/><h1>CyberBoss</h1><p>{connectionError||'正在连接你的本地工作台…'}</p>{connectionError&&<button onClick={()=>void refresh()}>重新连接</button>}</div>;
  const visibleTasks = tasks.filter(workbenchTaskFilter(state.jobs));
  const noteRevision = state.noteRevision;
  const value={state,connected,refresh,tasks:visibleTasks,goalBook,hiddenTaskCount:tasks.length-visibleTasks.length,taskLoading,taskError,includeCompleted,setIncludeCompleted,refreshTasks,go,ask,draft,clearDraft,toast,openMessage,readReminder,openInbox,enablePush,notificationStatus,selectedJob,setSelectedJob,openJob,editJob,acknowledgeJob,openTask,openTool,openGuide,openNote,openSource,openGraph,messageFocus,noteRevision,assistWith,setPageFocus};
  const showAssistant = page !== 'overview' && page !== 'chat' && page !== 'wishes';
  const assistantOpen = assistant?.page === page && assistant.open;
  const assistantFocus = assistant?.targetId || assistant?.section ? assistant : pageFocus;
  let clearFocus = assistant?.targetId ? () => assistWith() : null;
  if (assistantFocus?.section === 'goals') {
    if (assistantFocus.targetId) clearFocus = () => assistWith(undefined, '全部目标', 'goals');
    else if (pageFocus?.section !== 'goals') clearFocus = () => assistWith();
  }
  const toggleAssistant = () => setAssistant({ ...assistant, page, open: !assistantOpen });
  const unread=state.inbox.unread;
  return <Workbench.Provider value={value}><div className="app-shell">
    <WorkspaceNav page={page} go={go} mobile={mobile} closeMobile={closeMobile} search={openSearch} connected={connected}/>
    <main className={page==='chat'?'main chat-main':'main'}><header className="page-header">
      <div className="header-heading"><button className="icon-button mobile-menu" onClick={()=>setMobile(true)} aria-label="打开导航"><Menu size={21}/></button>
        <h1>{pageNames.get(page)}</h1>{page==='overview'&&<span className="header-date">{new Intl.DateTimeFormat('zh-CN',{month:'long',day:'numeric',weekday:'long',timeZone:'Asia/Shanghai'}).format(new Date())}</span>}
      </div>
      <div className="header-actions">
        <span className="agent-status"><i className={`status-dot ${state.agent.busy?'working':''}`}/>{state.agent.approvals.length?'等待处理':state.agent.busy?state.agent.background?'后台检查中':'正在回复':'Agent 待命'}</span>
        <Button className="icon-button mobile-search" onClick={openSearch} aria-label="搜索工作台"><Search size={18}/></Button>
        <Checklists request={checklistRequest}/>
        {showAssistant && <Button className={assistantOpen ? 'primary assistant-entry' : 'secondary assistant-entry'}
          onClick={toggleAssistant} aria-expanded={assistantOpen} aria-label="让 AI 帮我" title="让 AI 帮我">
          <Sparkles size={16}/><span>让 AI 帮我</span>
        </Button>}
        <Button className="secondary breathing-entry" onClick={startBreathing} aria-label="缓一缓" title="缓一缓"><Wind size={16}/><span>缓一缓</span></Button>
        <Button className="inbox-entry" onClick={openInbox} aria-label={`打开提醒箱，${unread} 条未读`} title="提醒箱"><Bell size={17}/>{unread>0&&<b>{unread}</b>}</Button>
      </div></header>
      {(!connected||state.error||state.taskService.error)&&<div className="global-alert" role="status"><CircleAlert size={18}/><span>{[!connected&&(connectionError||'连接中断，正在尝试重连。当前草稿不会清空。'),state.error,state.taskService.error].filter(Boolean).join(' · ')}</span></div>}
      {!breathing && !state.breathing?.active && state.breathing?.reminderCount > 0 && <div className="breathing-summary">
        <Button onClick={showBreathingReminders}><Bell size={16}/>练习期间有 {state.breathing.reminderCount} 条提醒<ArrowUpRight size={15}/></Button>
      </div>}
      {state.agent.approvals.length>0&&page!=='chat'&&<div className="global-alert" role="status"><CircleAlert size={18}/><span>有 {state.agent.approvals.length} 项请求等待你处理</span><Button onClick={()=>go('chat')}>查看并处理</Button></div>}
      <Chat active={page==='chat'}/>
      {showAssistant && <div className="assistant-slot">
        <PageAssistant key={assistantFocus?.section==='goals' ? page+'-goals-'+(assistantFocus.targetId || 'all') : page} page={page} open={assistantOpen} close={toggleAssistant}
          focus={assistantFocus} clearFocus={clearFocus}/>
      </div>}
      <div className={`page-content page-${page}`} hidden={page==='chat'}><Procrastination key={guideEntry?.key||'general'} entry={guideEntry} active={page==='start-guide'} startBreathing={startBreathing}/><DecisionGuide active={page==='decisions'} matrixEntry={matrixEntry}/>{page==='overview'&&<Overview/>}{page==='tasks'&&<Tasks/>}{page==='tools'&&<Toolbox/>}{page==='memory'&&<Memory/>}
        {page==='habits'&&<Habits entry={habitEntry} onCloseEntry={closeHabitEntry}/>}
        {page==='resources'&&<Resources entry={resourceEntry} closeEntry={()=>go('resources')}/>}
        <Music active={page==='music'}/>
        {page==='wishes' && <Wishes/>}
        <RelationshipGraph active={page==='graph'} entry={graphEntry} obscured={!!(records.length || inbox || historyMessage || editingNote || searching || breathing || mobile)}/>
        {page==='jobs'&&<Jobs/>}{page==='timeline'&&<Timeline/>}{page==='answer-book'&&<AnswerBook/>}{page==='settings'&&<Settings/>}</div>
    </main></div>{notice&&<Notice value={notice} close={()=>setNotice(null)}/>}
    {inbox&&<ReminderInbox close={()=>{recordRequest.current++;setInbox(false);}} openText={readReminder}/>}
    {historyMessage&&<Dialog key={historyMessage.id} title={['proactive','reminder'].includes(historyMessage.kind)?'提醒原文':'历史消息'} onClose={()=>setHistoryMessage(null)} wide><small>{fmt(historyMessage.createdAt)}</small>{historyMessage.openError&&<p className="alert error">关联待办暂时无法打开。{historyMessage.openError}</p>}<p className="preserve-lines"><LinkText text={historyMessage.text}/></p><div className="attachments">{historyMessage.images?.some(i=>i.expiredAt)&&<small>临时图片已按保留策略清理</small>}{(historyMessage.images||[]).filter(i=>!i.expiredAt).map(image=><a key={image.id} href={`/api/chat-image?id=${encodeURIComponent(image.id)}`} target="_blank" rel="noreferrer"><img src={`/api/chat-image?id=${encodeURIComponent(image.id)}`} alt={image.name}/></a>)}</div><ReminderActions message={state.messages.find(m=>m.id===historyMessage.id)||historyMessage} onNavigate={()=>setHistoryMessage(null)}/></Dialog>}
    {editingJob&&<JobEditor job={editingJob} close={()=>editJob(null)} taskTitle={records.at(-1)?.source==='task' && editingJob.taskId===records.at(-1).item.id
      ? titleOf(records.at(-1).item) : null}/>}
    {ackJob&&<Acknowledge job={state.jobs.find(j=>j.id===ackJob.id)||ackJob} close={()=>acknowledgeJob(null)}/>}
    {records.map((record,index)=>{
      const parent=records[index-1];
      const linkedParent=parent && record.fromRef===parent.ref ? parent : null;
      const close=()=>closeRecord(record.key);
      return record.source==='task'
        ? <TaskEditor key={record.key} task={record.item} onSaved={item=>updateRecord(record.key,item)} close={close} onLeave={leaveRecords} reminder={record.reminder}
            reminderReturnLabel={historyMessage ? '返回提醒原文' : inbox ? '返回提醒箱' : '返回'+(pageNames.get(page)||'工作台')}
            originTool={linkedParent?.source==='tool' ? linkedParent.item : null}/>
        : <ToolDetails key={record.key} item={record.item} onSaved={item=>updateRecord(record.key,item)} close={close} onLeave={leaveRecords} onReturnToTask={close}
            originTask={linkedParent?.source==='task' ? {id:linkedParent.item.id,title:titleOf(linkedParent.item)} : null}/>;
    })}
    {editingNote&&<NoteEditor key={editingNote.name} note={editingNote} close={()=>setEditingNote(null)} onSaved={refresh}/>}
    {sourceView&&<SourceViewer sourceRef={sourceView} close={()=>setSourceView(null)} standalone/>}
    {selectedRun&&<Dialog title="执行记录" onClose={()=>setSelectedRun(null)} wide><RunProgress run={selectedRun} expanded/></Dialog>}
    {searching && <SearchDialog close={() => setSearching(false)} savedState={searchState} onRemember={setSearchState}/>}
    {breathingReminders && <Dialog title="练习期间的提醒" onClose={() => setBreathingReminders(null)} wide>
      {breathingReminders.messages.map(message => <Button key={message.id} className="overview-notice" onClick={async () => {
        const original=await getMessage(message.id);
        if(!original)throw new Error('这条提醒已不在本机记录中');
        await readReminder(original);
      }}><Bell size={16}/><span>{message.text}</span><small>{fmt(message.createdAt)}</small></Button>)}
      <div className="actions"><Button onClick={dismissBreathingReminders}>收起汇总</Button></div>
    </Dialog>}
    {breathing && <Breathing session={breathing} onClose={() => setBreathing(null)} onShowReminders={showBreathingReminders}/>}
  </Workbench.Provider>;
}
createRoot(document.getElementById('root')).render(<ErrorBoundary><App/></ErrorBoundary>);
