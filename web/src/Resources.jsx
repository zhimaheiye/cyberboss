import React,{useEffect,useState} from 'react';
import {LoaderCircle,Plus,RefreshCw,Clock,Wallet,Search,LogIn} from 'lucide-react';
import {api,tool,Button,Dialog,Form,Field,Empty,Badge,fmt,useWorkbench} from './shared';
import {AskAbout} from './PageAssistant';
import {Connections} from './Search';
import {useQuotas,QuotaTabs} from './Quotas';

const kinds={resource:'资源',subscription:'订阅与购买',account:'支付账户'};
const statuses={available:'可用',scheduled:'等待生效／使用窗口',waitingActivation:'等待计时事件',canClaim:'可以领取',notClaimed:'尚未领取',grace:'宽限期',expired:'已到期',paused:'已暂停',revoked:'不可用',exhausted:'部分必要额度已用完',unknown:'额度待确认',archived:'已归档'};
const modes={fixed:'固定额度',balance:'消耗型余额',percent:'仅知百分比',unlimited:'无限量',reset:'周期重置',refill:'累积恢复',rolling:'滚动窗口',status:'状态型（可用／冷却，无进度条）'};
const periods={minute:'分',hour:'小时',day:'天',week:'周',month:'月',year:'年'};
const obsLabels={acquired:'已领取／购买',activated:'已激活',firstUse:'首次使用',renewed:'已续费',reading:'校准剩余量',spend:'登记实际使用',status:'更新可用状态',pause:'已暂停',resume:'已恢复',revoke:'已失效',restore:'已恢复资格',checked:'已核对'};
const localInput=v=>v?new Date(Date.parse(v)+8*3600000).toISOString().slice(0,16):'';
const timestamp=v=>v?new Date(v+':00+08:00').toISOString():null;
const readNum=v=>v===''||v==null?null:Number(v);
const formatQty=n=>typeof n==='number'&&Number.isFinite(n)?(Number.isInteger(n)?String(n):String(Number(n.toFixed(3)))):String(n??'');
const dateText=v=>v?new Intl.DateTimeFormat('zh-CN',{year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',timeZone:'Asia/Shanghai',hourCycle:'h23'}).format(new Date(v)):'—';
const emptyWindow=()=>({startDay:5,startTime:'20:00',endDay:6,endTime:'00:00'});
const newPool=()=>({id:crypto.randomUUID(),mode:'balance',label:'',unit:'',total:null,lowThreshold:null,group:'',interval:{count:1,unit:'day'},amount:1,anchorAt:null});
const newItem=()=>({kind:'resource',title:'',provider:'',description:'',tags:[],attributes:{},relatedIds:[],toolIds:[],quotaIds:[],time:{offsetMinutes:480},pools:[]});
const saveCall=args=>api('resources',args);

function Choice({label,value,onChange,options}){
  return <Field label={label}><select value={value??''} onChange={e=>onChange(e.target.value)}>
    {Object.entries(options).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></Field>;
}
function Duration({value,onChange}){
  return <div className="field-pair"><Field label="间隔"><input type="number" min="1" step="1" required value={value.count??''} onChange={e=>onChange({...value,count:readNum(e.target.value)})}/></Field>
    <Choice label="单位" value={value.unit} onChange={unit=>onChange({...value,unit})} options={periods}/></div>;
}
function DateTime({label,value,onChange}){
  return <Field label={label}><input type="datetime-local" value={localInput(value)} onChange={e=>onChange(timestamp(e.target.value))}/></Field>;
}
function WindowRule({label,value,onChange}){
  const days=['周日','周一','周二','周三','周四','周五','周六'];
  return <div className="panel resource-rule"><label className="check"><input type="checkbox" checked={!!value} onChange={e=>onChange(e.target.checked?emptyWindow():null)}/>{label}</label>
    {value&&<>{['start','end'].map((k,i)=><div key={k} className="field-pair">
      <Choice label={i?'结束星期':'开始星期'} value={value[k+'Day']} onChange={v=>onChange({...value,[k+'Day']:Number(v)})} options={Object.fromEntries(days.map((d,j)=>[j,d]))}/>
      <Field label={i?'结束时间':'开始时间'}><input type="time" required value={value[k+'Time']} onChange={e=>onChange({...value,[k+'Time']:e.target.value})}/></Field>
    </div>)}</>}
  </div>;
}
function PoolEditor({pool,change,remove}){
  const set=(k,v)=>change({...pool,[k]:v});
  return <div className="panel resource-rule">
    <div className="section-heading"><strong>额度池</strong><Button className="text-button" onClick={remove}>移除</Button></div>
    <Field label="名称"><input required value={pool.label} onChange={e=>set('label',e.target.value)}/></Field>
    <Choice label="数量机制" value={pool.mode} options={modes} onChange={v=>set('mode',v)}/>
    {!['unlimited','status'].includes(pool.mode)&&<div className="field-pair">
      <Field label="单位（如次、小时、元）"><input value={pool.unit} onChange={e=>set('unit',e.target.value)}/></Field>
      {!['percent'].includes(pool.mode)&&<Field label="总量／上限（未知可空）"><input type="number" min="0.000001" step="any" value={pool.total??''} onChange={e=>set('total',readNum(e.target.value))}/></Field>}
    </div>}
    {!['unlimited','status'].includes(pool.mode)&&<Field label={pool.mode==='percent'?'低余量提醒线（%，低于此值提醒，可空）':'低余量提醒线（低于此值提醒，可空）'}><input type="number" min="0" max={pool.mode==='percent'?'100':undefined} step="any" value={pool.lowThreshold??''} onChange={e=>set('lowThreshold',readNum(e.target.value))}/></Field>}
    {['reset','refill','rolling'].includes(pool.mode)&&<Duration value={pool.interval||{count:1,unit:'day'}} onChange={v=>set('interval',v)}/>}
    {pool.mode==='reset'&&<DateTime label="首个重置起点" value={pool.anchorAt} onChange={v=>set('anchorAt',v)}/>}
    {pool.mode==='refill'&&<Field label="每次恢复量"><input required type="number" min="0.000001" step="any" value={pool.amount??''} onChange={e=>set('amount',readNum(e.target.value))}/></Field>}
    <Field label="替代组（可空）" hint="同组任意一个池可用即可；不同组须同时可用。"><input value={pool.group===pool.id?'':pool.group||''} onChange={e=>set('group',e.target.value)}/></Field>
  </div>;
}
function Editor({item,data,close,saved}){
  const [draft,setDraft]=useState(()=>({...newItem(),...item}));
  const [tools,setTools]=useState([]),[toolError,setToolError]=useState('');
  const [attributes,setAttributes]=useState(()=>Object.entries(item.attributes||{}));
  const [template,setTemplate]=useState('');
  const [rebind,setRebind]=useState(false);
  const [requestId]=useState(()=>crypto.randomUUID());
  useEffect(()=>{let active=true; (async()=>{let offset=0,all=[];do{const r=await tool('cb_toolbox',{action:'list',offset,includeArchived:true});all.push(...r.items);offset=r.nextOffset;}while(offset!==null);if(active)setTools(all);})().catch(e=>{if(active)setToolError(e.message);});return()=>{active=false;};},[]);
  const set=(k,v)=>setDraft(o=>({...o,[k]:v}));
  const setTime=(k,v)=>setDraft(o=>({...o,time:{...o.time,[k]:v}}));
  function toggles(key,records){
    const ids=draft[key]||[],missing=ids.filter(id=>!records.some(r=>r.id===id));
    return [...records,...missing.map(id=>({id,title:'原有引用 '+id.slice(-6)}))].map(r=><label className="check" key={r.id}><input type="checkbox" checked={ids.includes(r.id)} onChange={e=>set(key,e.target.checked?[...ids,r.id]:ids.filter(id=>id!==r.id))}/>{r.title||r.name}</label>);
  }
  return <Dialog title={item.id?'编辑个人资源':'新增个人资源'} onClose={close} wide><Form onSave={async()=>{
    const invalid=attributes.some(([k])=>!k.trim())||new Set(attributes.map(([k])=>k.trim())).size!==attributes.length;
    if(invalid)throw new Error('自定义属性名称不能为空或重复');
    const pools=draft.pools.map(({id,label,mode,unit,total,lowThreshold,group,anchorAt,interval,amount})=>({id,label,mode,unit:['unlimited','status'].includes(mode)?'':unit,group:group||id,
      ...(!['percent','unlimited','status'].includes(mode)&&total!=null?{total}:{}),
      ...(!['unlimited','status'].includes(mode)&&lowThreshold!=null&&lowThreshold>0?{lowThreshold}:{}),
      ...(['reset','refill','rolling'].includes(mode)?{interval}:{}),...(mode==='reset'?{anchorAt}:{}),...(mode==='refill'?{amount}:{})}));
    const {kind,title,provider,description,tags,time,quotaIds,relatedIds,toolIds,billing}=draft;
    const result=await saveCall({action:'save',id:item.id,version:item.version,requestId,item:{kind,title,provider,description,tags,time,pools,quotaIds,relatedIds,toolIds,billing:billing?.amount!=null?billing:null,attributes:Object.fromEntries(attributes.map(([k,v])=>[k.trim(),v])),...(rebind?{rebindQuota:true}:{})}});
    await saved(result);close();
  }}>
    {!item.id&&data.templates.length>0&&<Choice label="套用资源模板" value={template} options={{'':'不使用',...Object.fromEntries(data.templates.map(t=>[t.id,t.title]))}} onChange={v=>{setTemplate(v);const t=data.templates.find(t=>t.id===v);if(t){setDraft(o=>({...o,...t.definition,title:o.title}));setAttributes(Object.entries(t.definition.attributes||{}));}}}/>}
    <Choice label="对象类型" value={draft.kind} options={kinds} onChange={v=>set('kind',v)}/>
    <Field label="名称"><input required value={draft.title} onChange={e=>set('title',e.target.value)}/></Field>
    <Field label="平台／来源"><input value={draft.provider} onChange={e=>set('provider',e.target.value)}/></Field>
    <Field label="用途、限制、备注"><textarea rows={3} value={draft.description} onChange={e=>set('description',e.target.value)}/></Field>
    <Field label="标签（逗号分隔）"><input value={draft.tags.join('，')} onChange={e=>set('tags',e.target.value.split(/[,，]/))}/></Field>
    <h3>费用（可选）</h3><div className="field-pair">
      <Field label="购买／每期金额"><input type="number" min="0" step="any" value={draft.billing?.amount??''} onChange={e=>set('billing',{...draft.billing,amount:readNum(e.target.value)})}/></Field>
      <Field label="币种"><input value={draft.billing?.currency||''} onChange={e=>set('billing',{...draft.billing,currency:e.target.value})}/></Field>
    </div>
    <h3>时间规则</h3><small>固定日期按北京时间录入，重复窗口使用下方 UTC 偏移。未设置的字段不限制资源。领取和激活到「登记事实」记录。</small>
    <div className="field-pair"><DateTime label="生效时间" value={draft.time.startAt} onChange={v=>setTime('startAt',v)}/><DateTime label="到期时间" value={draft.time.expiresAt} onChange={v=>setTime('expiresAt',v)}/></div>
    <label className="check"><input type="checkbox" checked={!!draft.time.duration} onChange={e=>setTime('duration',e.target.checked?{anchor:'acquired',count:1,unit:'week'}:null)}/>相对有效期</label>
    {draft.time.duration&&<><Choice label="从何时开始计时" value={draft.time.duration.anchor} options={{acquired:'领取或购买',activated:'激活',firstUse:'首次使用',startAt:'指定生效时间'}} onChange={anchor=>setTime('duration',{...draft.time.duration,anchor})}/><Duration value={draft.time.duration} onChange={v=>setTime('duration',v)}/></>}
    <label className="check"><input type="checkbox" checked={!!draft.time.requireClaim} onChange={e=>setTime('requireClaim',e.target.checked)}/>需要实际领取</label>
    <WindowRule label="每周领取窗口" value={draft.time.claimWindow} onChange={v=>setTime('claimWindow',v)}/>
    <WindowRule label="每周使用窗口" value={draft.time.useWindow} onChange={v=>setTime('useWindow',v)}/>
    <Field label="重复窗口时区（UTC 偏移分钟，东八区=480）"><input type="number" step="1" min="-720" max="840" value={draft.time.offsetMinutes??480} onChange={e=>setTime('offsetMinutes',Number(e.target.value))}/></Field>
    <DateTime label="续费检查时间" value={draft.time.renewAt} onChange={v=>{setDraft(o=>({...o,time:{...o.time,renewAt:v,...(!v?{renewEvery:null}:{})}}));}}/>
    {draft.time.renewAt&&<><label className="check"><input type="checkbox" checked={!!draft.time.renewEvery} onChange={e=>setTime('renewEvery',e.target.checked?{count:1,unit:'month'}:null)}/>重复续费周期</label>{draft.time.renewEvery&&<Duration value={draft.time.renewEvery} onChange={v=>setTime('renewEvery',v)}/>}</>}
    <DateTime label="状态检查时间" value={draft.time.checkAt} onChange={v=>setTime('checkAt',v)}/>
    <Field label="宽限期（分钟，可空）"><input type="number" min="0" step="1" value={draft.time.graceMinutes??''} onChange={e=>setTime('graceMinutes',readNum(e.target.value))}/></Field>
    <div className="section-heading"><h3>数量规则</h3><Button onClick={()=>set('pools',[...draft.pools,newPool()])}><Plus size={15}/>额度池</Button></div>
    {draft.pools.map(p=><PoolEditor key={p.id} pool={p} change={v=>set('pools',draft.pools.map(q=>q.id===p.id?v:q))} remove={()=>set('pools',draft.pools.filter(q=>q.id!==p.id))}/>)}
    <small>没有数量限制可以不添加额度池。剩余量请在保存之后登记实际读数。</small>
    <h3>关联现有额度（不复制读数）</h3>{data.quotaError&&<p className="alert error">{data.quotaError}</p>}{toggles('quotaIds',data.quotaChoices)}
    {!!item.quotas?.some(q=>!q.valid)&&<label className="check"><input type="checkbox" checked={rebind} onChange={e=>setRebind(e.target.checked)}/>我已核对当前额度账号，确认重新绑定所选额度</label>}
    <h3>相关资源、订阅或支付账户</h3>{toggles('relatedIds',data.items.filter(r=>r.id!==item.id))}
    <h3>相关工具</h3>{toolError&&<p className="alert error">{toolError}</p>}{toggles('toolIds',tools)}
    <div className="section-heading"><h3>自定义属性</h3><Button onClick={()=>setAttributes([...attributes,['','']])}>添加字段</Button></div>
    {attributes.map(([k,v],i)=><div className="field-pair" key={i}><Field label="字段名"><input value={k} onChange={e=>setAttributes(attributes.map((a,j)=>j===i?[e.target.value,v]:a))}/></Field><Field label="内容"><input value={v} onChange={e=>setAttributes(attributes.map((a,j)=>j===i?[k,e.target.value]:a))}/></Field><Button className="text-button" onClick={()=>setAttributes(attributes.filter((a,j)=>j!==i))}>移除</Button></div>)}
  </Form></Dialog>;
}
const formatPct=n=>typeof n==='number'&&Number.isFinite(n)?(n>0&&n<0.1?'<0.1%':Number(n.toFixed(1))+'%'):'—';
const shortTime=v=>v?new Intl.DateTimeFormat('zh-CN',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',timeZone:'Asia/Shanghai',hourCycle:'h23'}).format(new Date(v)):'';
const statusTone=a=>a==='available'?'active':['expired','revoked','exhausted'].includes(a)?'blocked':['scheduled','waitingActivation','canClaim','notClaimed','grace','unknown'].includes(a)?'running':'';
function formatStatusPool(p){
  if(!p.known)return '待确认';
  if(p.status==='available')return p.recovered?'现在可用（预计已恢复）':'现在可用';
  return '暂不可用';
}
function formatEventTitle(e,pools){
  if(e.type==='status'){
    const label=pools?.find(p=>p.id===e.poolId)?.label||e.poolId||'';
    const st=e.status==='available'?'现在可用':('暂不可用'+(e.recoverAt?'（预计恢复：'+dateText(e.recoverAt)+'）':''));
    return [obsLabels.status,label,st].filter(Boolean).join(' · ');
  }
  return [obsLabels[e.type]||e.type,e.value??'',e.amount!=null?e.amount+' '+e.currency:''].filter(v=>v!=='').join(' ');
}
function RecordFact({item,initial,close,saved}){
  const numericPools=item.pools.filter(p=>!['unlimited','status'].includes(p.mode));
  const statusPools=item.pools.filter(p=>p.mode==='status');
  const allowedObs=Object.fromEntries(Object.entries(obsLabels).filter(([k])=>{
    if(['reading','spend'].includes(k))return numericPools.length>0;
    if(k==='status')return statusPools.length>0;
    return true;
  }));
  const defaultType=initial?.type&&allowedObs[initial.type]?initial.type:(numericPools.length?'reading':statusPools.length?'status':'acquired');
  const defaultPool=initial?.poolId||(defaultType==='status'?statusPools[0]?.id:numericPools[0]?.id)||'';
  const currentPoolState=item.state?.pools?.find(p=>p.id===defaultPool);
  const [type,setType]=useState(defaultType),[poolId,setPool]=useState(defaultPool);
  const [poolStatus,setPoolStatus]=useState(()=>currentPoolState?.status==='unavailable'?'available':'unavailable');
  const [recoverAt,setRecoverAt]=useState('');
  const [at,setAt]=useState(new Date().toISOString()),[requestId]=useState(()=>crypto.randomUUID());
  const quantity=['reading','spend'].includes(type);
  const isStatus=type==='status';
  const changeType=next=>{
    setType(next);
    if(next==='status'&&!statusPools.some(p=>p.id===poolId))setPool(statusPools[0]?.id||'');
    if(['reading','spend'].includes(next)&&!numericPools.some(p=>p.id===poolId))setPool(numericPools[0]?.id||'');
  };
  return <Dialog title={'登记事实 · '+item.title} onClose={close}><Form onSave={async f=>{
    const event={type,at:at||undefined,note:f.get('note'),requestId,
      ...(f.get('amount')?{amount:Number(f.get('amount')),currency:f.get('currency')}:{}),
      ...(quantity?{poolId,value:Number(f.get('value'))}:{}),
      ...(isStatus?{poolId,status:poolStatus,...(poolStatus==='unavailable'&&recoverAt?{recoverAt}:{})}:{})};
    await saved(await saveCall({action:'observe',id:item.id,version:item.version,event}));close();
  }}>
    <Choice label="实际发生的事项" value={type} onChange={changeType} options={allowedObs}/>
    {quantity&&<><Choice label="额度池" value={poolId} onChange={setPool} options={Object.fromEntries(numericPools.map(p=>[p.id,p.label]))}/><Field label={type==='reading'?'实际剩余数量':'实际消耗数量'} name="value" type="number" min="0" step="any" required/></>}
    {isStatus&&<>
      <Choice label="额度池" value={poolId} onChange={setPool} options={Object.fromEntries(statusPools.map(p=>[p.id,p.label]))}/>
      <Choice label="当前状态" value={poolStatus} onChange={setPoolStatus} options={{available:'现在可用',unavailable:'现在不能用'}}/>
      {poolStatus==='unavailable'&&<DateTime label="预计恢复时间（可留空）" value={recoverAt} onChange={setRecoverAt}/>}
    </>}
    {['acquired','renewed'].includes(type)&&<div className="field-pair"><Field label="实际费用（可空）" name="amount" type="number" min="0" step="any"/><Field label="币种" name="currency" defaultValue={item.billing?.currency||''}/></div>}
    <DateTime label="发生时间" value={at} onChange={setAt}/><Field label="记录依据或备注"><textarea name="note" rows={3}/></Field>
  </Form></Dialog>;
}
function ResourcesCard({item,click,onQuickStatus,onQuickStep,steppingIds=[],onReauth,onRefreshQuota,refreshing=[],expanded=false,hideAsk=false}){
  const state=item.state;
  return <article className="panel resource-card">
    <div className="resource-card-head">
      <div className="resource-card-title">
        <strong>{item.title}</strong>
        <small>{kinds[item.kind]}{item.provider?' · '+item.provider:''}</small>
      </div>
      <Badge value={statusTone(state.availability)}>{statuses[state.availability]||state.availability}</Badge>
    </div>
    {item.description&&<p className={expanded?'resource-desc':'resource-desc line-clamp'}>{item.description}</p>}
    {(item.billing||state.next||state.expiresAt)&&<div className="resource-meta">
      {item.billing&&<span>费用 {item.billing.amount} {item.billing.currency}</span>}
      {state.next&&<span className="resource-meta-item"><Clock size={13}/>{state.next.label} · {dateText(state.next.at)}</span>}
      {state.expiresAt&&<span>到期 {dateText(state.expiresAt)}</span>}
    </div>}
    {state.pools.length>0&&<div className="resource-entitlements">
      {state.pools.map(p=>{
        if(p.mode==='status'){
          const tone=!p.known?'is-unknown':p.status==='available'?'is-ok':'is-warn';
          return <div key={p.id} className="resource-entitlement">
            <div className="entitlement-row">
              <span className="entitlement-label">{p.label}</span>
              <div className="entitlement-right">
                <strong className={'entitlement-value '+tone}>{formatStatusPool(p)}</strong>
                {onQuickStatus&&<Button className="text-button entitlement-action" onClick={()=>onQuickStatus(item,p)}>更新状态</Button>}
              </div>
            </div>
            {(p.status==='unavailable'||p.observedAt)&&<small className="entitlement-meta">
              {p.status==='unavailable'?(p.nextAt?'预计恢复：'+dateText(p.nextAt):'恢复时间未知'):''}
              {p.status==='unavailable'&&p.observedAt?' · ':''}
              {p.observedAt?'最近登记：'+fmt(p.observedAt):''}
            </small>}
          </div>;
        }
        const valueText=p.unlimited?'不限量':p.known?formatQty(p.remaining)+(p.total!=null?' / '+formatQty(p.total):'')+(p.unit?' '+p.unit:''):'尚无读数';
        const valueCls='entitlement-value '+(p.unlimited?'is-ok':!p.known?'is-unknown':p.low?'is-warn':'');
        const canStep=onQuickStep&&!item.archived&&['balance','fixed','reset','refill','rolling'].includes(p.mode);
        const busy=steppingIds.includes(item.id);
        const canMinus=!busy&&p.known&&p.remaining>0;
        const canPlus=p.mode!=='rolling'&&!busy&&(!p.known||p.total==null||p.remaining<p.total);
        const thresholdMeta=p.lowThreshold!=null?('提醒线 < '+formatQty(p.lowThreshold)+(p.unit?' '+p.unit:p.mode==='percent'?'%':'')):null;
        return <div key={p.id} className="resource-entitlement">
          <div className="entitlement-row">
            <span className="entitlement-label">{p.label}</span>
            {canStep?<div className="entitlement-right">
              <Button className="secondary entitlement-step" disabled={!canMinus} aria-label={'减少 '+p.label} title="快捷 -1" onClick={()=>onQuickStep(item,p,-1)}>−</Button>
              <strong className={valueCls}>{valueText}</strong>
              {p.mode!=='rolling'&&<Button className="secondary entitlement-step" disabled={!canPlus} aria-label={'增加 '+p.label} title="快捷 +1" onClick={()=>onQuickStep(item,p,1)}>+</Button>}
            </div>:<strong className={valueCls}>{valueText}</strong>}
          </div>
          {(thresholdMeta||p.nextAt||p.observedAt||p.derived)&&<small className="entitlement-meta">
            {[thresholdMeta,p.nextAt&&('下次变化：'+dateText(p.nextAt)),p.observedAt&&('最近登记：'+fmt(p.observedAt)),p.derived&&'按规则与事实计算'].filter(Boolean).join(' · ')}
          </small>}
        </div>;
      })}
    </div>}
    {item.quotas.map(q=>{
      const source=q.source||q.card?.source;
      const issue=q.reason||q.card?.status;
      const isAg=source==='antigravity';
      const isRefreshing=source&&refreshing.includes(source);
      return <div key={q.id} className="resource-quota">
        <div className="resource-quota-head">
          <span className="resource-quota-name">{q.name}</span>
          {source&&source!=='manual'&&onRefreshQuota&&<Button className="icon-button" disabled={isRefreshing} aria-label={'刷新 '+q.name} title="刷新此额度来源" onClick={()=>onRefreshQuota(source)}><RefreshCw size={14} className={isRefreshing?'spin':''}/></Button>}
        </div>
        {issue&&<div className="resource-quota-alert">
          <span>{issue}</span>
          {isAg&&onReauth&&<Button className="secondary" onClick={onReauth}><LogIn size={14}/>重新授权</Button>}
        </div>}
        {q.card?.windows?.length>0&&<div className="resource-quota-windows">
          {q.card.windows.map((w,i)=><div key={i} className="resource-quota-win">
            <div className="resource-quota-win-row">
              <span>{w.label}</span>
              <b>{w.count!=null&&w.unit?`${w.count} ${w.unit}`:`剩余 ${formatPct(w.remaining)}`}</b>
            </div>
            {typeof w.remaining==='number'&&<progress value={w.remaining} max="100" aria-label={w.label+'剩余比例'}/>}
            {w.resetAt&&<small>{shortTime(w.resetAt)} 重置</small>}
          </div>)}
        </div>}
        {q.card?.balances?.map((b,i)=><div key={i} className="resource-quota-win-row"><span>账户余额</span><b>{b.currency} {b.total}</b></div>)}
        {q.card?.observedAt&&<small className="resource-quota-time">读取于 {fmt(q.card.observedAt)}</small>}
      </div>;
    })}
    {state.notice.map(n=><div className="resource-quota-alert" role="status" key={n}><span>{n}</span></div>)}
    {!hideAsk&&<div className="resource-card-foot"><Button onClick={click}>详情</Button><AskAbout id={item.id} title={item.title}/></div>}
  </article>;
}
function Details({item,data,close,edit,observe,onQuickStatus,onQuickStep,steppingIds,onReauth,onRefreshQuota,refreshing,saved}){
  const {openGraph,openTool,assistWith}=useWorkbench();
  const [name,setName]=useState('');
  return <Dialog title={item.title} onClose={close} wide>
    <ResourcesCard item={item} click={edit} onQuickStatus={onQuickStatus} onQuickStep={onQuickStep} steppingIds={steppingIds} onReauth={onReauth} onRefreshQuota={onRefreshQuota} refreshing={refreshing} expanded hideAsk/>
    <div className="actions"><Button onClick={()=>{close();assistWith(item.id,item.title);}}>让 AI 处理</Button><Button onClick={edit}>编辑定义</Button><Button onClick={observe}>登记事实</Button>
      <Button onClick={async()=>saved(await saveCall({action:'archive',id:item.id,version:item.version,archived:!item.archived}))}>{item.archived?'恢复':'归档'}</Button></div>
    <h3>关联</h3>{item.relatedIds.map(id=><p key={id}>{data.items.find(x=>x.id===id)?.title||id}</p>)}{item.toolIds.map(id=><Button key={id} onClick={()=>{close();return openTool(id);}}>打开关联工具 · {id.slice(-6)}</Button>)}<Connections sourceRef={'resource:'+encodeURIComponent(item.id)} title={item.title}/><Button onClick={()=>{close();openGraph('resource:'+encodeURIComponent(item.id));}}>关系图谱</Button>
    {Object.entries(item.attributes).map(([k,v])=><p key={k}>{k}：{v}</p>)}
    <h3>变化历史</h3>{!item.events.length&&<p>尚未登记事实。</p>}{item.events.slice().reverse().map(e=><div className="resource-event" key={e.id}><strong>{formatEventTitle(e,item.pools)}</strong><small>{dateText(e.at)} · {e.source}</small><p>{e.note}</p></div>)}
    <h3>保存为模板</h3><input aria-label="模板名称" value={name} onChange={e=>setName(e.target.value)} placeholder="不包含事实或关联的模板名称"/><Button onClick={async()=>{
      const {kind,provider,description,tags,attributes,pools,time,billing}=item;
      await saveCall({action:'saveTemplate',item:{title:name,definition:{kind,provider,description,tags,attributes,pools,time,billing}}});await saved(item);setName('');
    }}>保存定义模板</Button>
  </Dialog>;
}
export default function Resources({entry,closeEntry}){
  const {state,refresh,toast,go}=useWorkbench();
  const [data,setData]=useState(null),[error,setError]=useState(''),[tab,setTab]=useState('overview'),[query,setQuery]=useState(''),[includeArchived,setArchived]=useState(false);
  const [dialog,setDialog]=useState(null),[selected,setSelected]=useState(null),[filter,setFilter]=useState({}),[viewName,setViewName]=useState('');
  const [steppingIds,setSteppingIds]=useState([]);
  const quotas=useQuotas(true);
  useEffect(()=>{let live=true;const load=()=>api('resources').then(r=>{if(live){setData(r);setError('');}}).catch(e=>{if(live)setError(e.message);});load();const timer=setInterval(load,60000);return()=>{live=false;clearInterval(timer);};},[state.resourceRevision,state.quotaRevision,state.toolboxRevision]);
  useEffect(()=>{if(entry)setSelected(entry);},[entry]);
  if(!data)return <div className="panel">{error?<p className="alert error">{error}</p>:<p>正在读取个人资源…</p>}</div>;
  const active=data.items.filter(i=>(includeArchived||!i.archived)&&(!query||[i.title,i.provider,i.description,...i.tags].join(' ').toLowerCase().includes(query.toLowerCase())));
  const filtered=active.filter(i=>(!filter.kind||i.kind===filter.kind)&&(!filter.status||i.state.availability===filter.status)&&
    (!filter.query||[i.title,i.provider,i.description,...i.tags].join(' ').toLowerCase().includes(filter.query.toLowerCase()))&&
    (filter.expiresWithinDays==null||Date.parse(i.state.expiresAt)>=Date.now()&&Date.parse(i.state.expiresAt)<=Date.now()+filter.expiresWithinDays*86400000)&&
    (filter.minPercent==null||i.state.pools.some(p=>p.known&&p.total&&p.remaining/p.total*100>=filter.minPercent)||i.quotas.some(q=>q.card&&!q.card.status&&q.card.windows?.some(w=>w.remaining>=filter.minPercent)))&&
    (filter.unusedDays==null||(() => {const e=i.events.findLast(e=>['spend','firstUse'].includes(e.type));return e&&Date.now()-Date.parse(e.at)>=filter.unusedDays*86400000;})())&&
    (!filter.lowOnly||i.state.pools.some(p=>p.low)));
  const pct=i=>Math.max(-1,...i.state.pools.filter(p=>p.known&&p.total).map(p=>p.remaining/p.total));
  if(filter.sort==='remaining')filtered.sort((a,b)=>pct(b)-pct(a));
  else if(filter.sort==='title')filtered.sort((a,b)=>a.title.localeCompare(b.title,'zh'));
  else if(filter.sort==='updated')filtered.sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt));
  const items=(tab==='overview'?active:tab==='filtered'?filtered:active.filter(i=>i.kind===tab));
  const item=data.items.find(i=>i.id===selected);
  const saved=async result=>{setData(await api('resources'));await refresh();toast('已保存资源记录');if(result?.id)setSelected(result.id);};
  const close=()=>{setSelected(null);if(entry)closeEntry();};
  const tabs={overview:'总览',resource:'资源库',subscription:'订阅',account:'支付账户',filtered:'自定义视图',history:'动态',quotas:'已有 AI 额度'};
  const refreshing=quotas.data?.refreshing||[];
  const reauthAntigravity=async()=>{
    try{await quotas.update({action:'antigravityConnect'});toast('已打开浏览器，请完成 Google 授权');}
    catch(e){toast(e.message,true);}
  };
  const refreshQuotaSource=async source=>{
    try{await quotas.update({action:'refresh',source});}
    catch(e){toast(e.message,true);}
  };
  const quickStep=async(rec,pool,delta)=>{
    if(steppingIds.includes(rec.id))return;
    let event;
    if(delta<0){
      if(!pool.known||pool.remaining<=0)return;
      const step=Math.round(Math.min(1,pool.remaining)*1000)/1000;
      event={type:'spend',poolId:pool.id,value:step,note:'快捷 -'+formatQty(step),requestId:crypto.randomUUID()};
    }else{
      if(pool.mode==='rolling')return;
      const base=pool.known?pool.remaining:0;
      const rawNext=Math.round((base+1)*1000)/1000;
      const next=pool.total!=null?Math.min(pool.total,rawNext):rawNext;
      if(pool.known&&next<=base)return;
      event={type:'reading',poolId:pool.id,value:next,note:'快捷 +1',requestId:crypto.randomUUID()};
    }
    setSteppingIds(ids=>[...ids,rec.id]);
    try{
      await saveCall({action:'observe',id:rec.id,version:rec.version,event});
      setData(await api('resources'));
      await refresh();
      toast(`${pool.label} ${delta<0?'已 -'+formatQty(event.value):'已更新为 '+formatQty(event.value)}`);
    }catch(e){
      toast(e.message,true);
    }finally{
      setSteppingIds(ids=>ids.filter(id=>id!==rec.id));
    }
  };
  const availableCount=active.filter(i=>i.state.availability==='available').length;
  const attentionCount=active.filter(i=>i.state.availability!=='available'||i.state.notice.length||i.quotas.some(q=>!q.valid||q.card?.status)).length;
  return <section className="resource-center">
    <div className="resource-toolbar">
      <div className="workspace-sections" role="tablist" aria-label="资源视图">{Object.entries(tabs).map(([k,label])=><Button key={k} aria-pressed={tab===k} onClick={()=>setTab(k)}>{label}</Button>)}</div>
      <div className="actions">
        {tab!=='quotas'&&<Button disabled={!!refreshing.length||!quotas.data} onClick={()=>quotas.update({action:'refresh'}).catch(e=>toast(e.message,true))}>{refreshing.length?<><LoaderCircle size={15} className="spin"/>刷新中</>:<><RefreshCw size={15}/>刷新额度</>}</Button>}
        <Button className="primary" onClick={()=>setDialog({edit:{...newItem(),kind:kinds[tab]?tab:'resource'}})}><Plus size={16}/>新增</Button>
      </div>
    </div>
    {error&&<p className="alert error">{error}</p>}
    {tab==='quotas'?<><QuotaTabs open change={v=>setTab(v?'quotas':'overview')} quotas={quotas}/>
      <div><Button onClick={()=>go('tools')}>在工具箱管理完整额度卡片</Button></div></>:<>
      <div className="collection-bar">
        <label className="search-input"><Search size={15}/><input value={query} onChange={e=>setQuery(e.target.value)} placeholder="搜索名称、标签、平台"/></label>
        <label className="check"><input type="checkbox" checked={includeArchived} onChange={e=>setArchived(e.target.checked)}/>显示已归档</label>
        {tab==='overview'&&<div className="resource-stats"><Badge>共 {active.length} 项</Badge><Badge value="active">可用 {availableCount} 项</Badge>{attentionCount>0&&<Badge value="running">需关注 {attentionCount} 项</Badge>}</div>}
      </div>
      {tab==='filtered'&&<div className="panel resource-filter-panel">
        <div className="field-pair">
          <Choice label="已保存视图" value="" options={{'':'选择视图',...Object.fromEntries(data.views.map(v=>[v.id,v.title]))}} onChange={id=>{const v=data.views.find(x=>x.id===id);if(v){setFilter(v.filter);setQuery(v.filter.query||'');setViewName(v.title);}}}/>
          <Choice label="排序" value={filter.sort||'expiry'} options={{expiry:'近期时间变化',remaining:'剩余百分比',title:'名称',updated:'最近更新'}} onChange={sort=>setFilter(o=>({...o,sort}))}/>
        </div>
        <div className="field-pair">
          <Choice label="类别" value={filter.kind||''} options={{'':'不限',...kinds}} onChange={kind=>setFilter(o=>({...o,kind}))}/>
          <Choice label="状态" value={filter.status||''} options={{'':'不限',...statuses}} onChange={status=>setFilter(o=>({...o,status}))}/>
        </div>
        <div className="resource-filter-nums">{Object.entries({expiresWithinDays:'未来几天到期',minPercent:'最低剩余百分比',unusedDays:'未用天数下限'}).map(([k,label])=><Field key={k} label={label}><input type="number" min="0" max={k==='minPercent'?100:36500} value={filter[k]??''} onChange={e=>setFilter(o=>({...o,[k]:readNum(e.target.value)}))}/></Field>)}</div>
        <label className="check"><input type="checkbox" checked={!!filter.lowOnly} onChange={e=>setFilter(o=>({...o,lowOnly:e.target.checked?true:undefined}))}/>仅显示低于提醒线</label>
        <div className="input-action"><input value={viewName} onChange={e=>setViewName(e.target.value)} placeholder="输入视图名称以保存"/><Button onClick={async()=>{const {lowOnly,...restFilter}=filter;await saveCall({action:'saveView',item:{title:viewName,filter:{...restFilter,...(lowOnly?{lowOnly:true}:{}),query}}});setData(await api('resources'));toast('已保存视图');}}>保存视图</Button></div>
      </div>}
      {tab==='history'?active.flatMap(i=>i.events.map(e=>({...e,title:i.title,resourceId:i.id,pools:i.pools}))).sort((a,b)=>b.at.localeCompare(a.at)).map(e=><article className="panel resource-event" key={e.id}><Button className="text-button" onClick={()=>setSelected(e.resourceId)}>{e.title}</Button><strong>{formatEventTitle(e,e.pools)}</strong><small>{dateText(e.at)} · {e.source}</small><p>{e.note}</p></article>):<div className="resource-grid">{items.map(i=><ResourcesCard key={i.id} item={i} click={()=>setSelected(i.id)} onQuickStatus={(rec,pool)=>setDialog({observe:rec,initial:{type:'status',poolId:pool.id}})} onQuickStep={quickStep} steppingIds={steppingIds} onReauth={reauthAntigravity} onRefreshQuota={refreshQuotaSource} refreshing={refreshing}/>)}</div>}
      {!items.length&&tab!=='history'&&<Empty>通过页面右上角「让 AI 帮我」直接口述资源，或点新增手动录入。</Empty>}
    </>}
    {selected&&item&&!dialog&&<Details key={item.id} item={item} data={data} close={close} edit={()=>setDialog({edit:item})} observe={()=>setDialog({observe:item})} onQuickStatus={(rec,pool)=>setDialog({observe:rec,initial:{type:'status',poolId:pool.id}})} onQuickStep={quickStep} steppingIds={steppingIds} onReauth={reauthAntigravity} onRefreshQuota={refreshQuotaSource} refreshing={refreshing} saved={saved}/>}
    {dialog?.edit&&<Editor key={dialog.edit.id||'new'} item={dialog.edit} data={data} close={()=>setDialog(null)} saved={saved}/>}
    {dialog?.observe&&<RecordFact key={dialog.observe.id+(dialog.initial?.poolId||'')} item={dialog.observe} initial={dialog.initial} close={()=>setDialog(null)} saved={saved}/>}
  </section>;
}

// Small read-only projections use the resource's single authoritative record.
function useResourceProjection(toolId){
  const {state}=useWorkbench();
  const [items,setItems]=useState([]),[error,setError]=useState('');
  useEffect(()=>{let live=true;const read=()=>tool('cb_resources',{action:'list',...(toolId?{toolId}:{}),includeArchived:false}).then(data=>{if(live){setItems(data.items);setError('');}}).catch(e=>{if(live)setError(e.message);});
    read();const timer=setInterval(read,60000);return()=>{live=false;clearInterval(timer);};},[toolId,state.resourceRevision,state.quotaRevision]);
  return {items,error};
}
export function ToolResourceLinks({toolId,onLeave}){
  const {go}=useWorkbench(),{items,error}=useResourceProjection(toolId);
  if(error)return <small>关联资源暂时无法读取：{error}</small>;
  if(!items.length)return null;
  return <div><h3>关联个人资源</h3>{items.map(i=><Button className="text-button" key={i.id} onClick={()=>{onLeave?.();go('resources',i.id);}}>{i.title} · {statuses[i.state.availability]}</Button>)}</div>;
}
export function ResourceOverview(){
  const {go}=useWorkbench(),{items,error}=useResourceProjection();
  useQuotas(true,{silent:true});
  const priority=items.filter(i=>i.state.notice.length||i.state.availability!=='available'||i.state.next||i.quotas.some(q=>!q.valid||q.card?.status)).slice(0,4);
  if(!priority.length&&!error)return null;
  return <section className="panel"><div className="section-heading"><h2>个人资源</h2><Button className="text-button" onClick={()=>go('resources')}>查看全部</Button></div>
    {error&&<small>资源暂时无法读取：{error}</small>}
    {priority.map(i=><Button className="overview-row" key={i.id} onClick={()=>go('resources',i.id)}><Wallet size={16}/><span>{i.title}<small>{i.state.notice[0]||statuses[i.state.availability]}{i.state.next?' · '+i.state.next.label+' '+fmt(i.state.next.at):''}</small></span></Button>)}
  </section>;
}
