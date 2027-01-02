const fs=require('node:fs');
const path=require('node:path');
const {randomUUID}=require('node:crypto');
const {writeJson}=require('./store');
const rules=require('../shared/resource-rules');
const {date,number,text,fields,timeRules,poolRule,evaluate}=rules;

const kinds=['resource','subscription','account'];
const evidenceTypes=['acquired','activated','firstUse','renewed','reading','spend','status','pause','resume','revoke','restore','checked'];
const capabilities={
  version:1,
  entity:{kind:kinds,title:'required string',description:'optional text',provider:'optional text',tags:'string[]',attributes:'string values by field name',billing:'optional {amount,currency}; only recorded cost, no payment',relatedIds:'existing resource/subscription/account IDs',toolIds:'existing toolbox IDs',quotaIds:'existing quota card IDs (identity bound at save)',archived:'boolean'},
  time:{offsetMinutes:'default 480; fixed UTC offset, for recurring windows and calendar arithmetic',startAt:'ISO timestamp with timezone',expiresAt:'ISO timestamp with timezone',duration:{anchor:['acquired','activated','firstUse','startAt'],count:'positive integer',unit:['minute','hour','day','week','month','year']},claimWindow:{startDay:'0 Sunday to 6 Saturday',startTime:'HH:mm',endDay:'0-6',endTime:'HH:mm'},useWindow:'same structure as claimWindow',requireClaim:'boolean: a claim is a real acquired observation, never automatic',renewAt:'ISO timestamp',renewEvery:{count:'positive integer',unit:['minute','hour','day','week','month','year']},checkAt:'ISO timestamp',graceMinutes:'nonnegative integer'},
  quantity:{pools:'array; zero or more',pool:{id:'stable unique ASCII key',label:'string',unit:'string',mode:rules.poolModes,total:'optional or required for reset/refill/rolling; percent fixed at 100',lowThreshold:'optional positive number; triggers notice/homepage alert when remaining < lowThreshold (numeric pools only)',group:'same group = alternatives, different groups = all must be usable; omit for independent',anchorAt:'reset anchor ISO',interval:'positive {count,unit}',amount:'refill quantity per interval'},observations:'reading calibrates a pool; spend records actual consumption (rolling requires reading=total to establish baseline); status records available/unavailable for mode:status pools with optional recoverAt ISO timestamp'},
  view:{title:'string',kind:kinds,query:'text filter',status:'derived availability',expiresWithinDays:'number',minPercent:'number 0-100',unusedDays:'minimum days since known use',lowOnly:'optional boolean; only resources with any pool below lowThreshold',sort:['expiry','remaining','title','updated']},
  usage:'Call schema, then list/get. Save only the fields being changed plus the current version. Omit unknown dimensions; record facts using observe and a stable requestId, not invented observations. Manual facts and external quota snapshots are separate. This tool does not pay, claim, activate, use credentials or change model routing.'
};
const stringArray=(value,label)=>{
  if(!Array.isArray(value)||value.length>100)throw new Error(label+'须为最多 100 项的数组');
  return [...new Set(value.map(v=>text(v,label,200)).filter(Boolean))];
};
function quotaBindings(quotas){
  const raw=quotas.load(), view=quotas.view();
  const identity=new Map();
  for(const {rows=[]} of Object.values(raw.readings))for(const r of rows)if(r.identity)identity.set(r.id,r.identity);
  return view.cards.map(card=>({id:card.id,name:card.name,source:card.source,identity:identity.get(card.id)||null,card}));
}
function safeCard(c){if(!c)return null;const {id,name,source,windows,balances,observedAt,status,deadline,expiresAt}=c;
  return {id,name,source,windows,balances,observedAt,status,deadline,expiresAt};}
const copy=v=>structuredClone(v);
function matches(record,filter,now=Date.now()){
  if(filter.kind&&record.kind!==filter.kind)return false;
  if(filter.status&&record.state.availability!==filter.status)return false;
  if(filter.query&&!JSON.stringify([record.title,record.description,record.provider,record.tags]).toLowerCase().includes(filter.query.toLowerCase()))return false;
  if(filter.expiresWithinDays!=null){
    const end=Date.parse(record.state.expiresAt);
    if(!Number.isFinite(end)||end<now||end>now+filter.expiresWithinDays*86400000)return false;
  }
  if(filter.minPercent!=null&&!record.state.pools.some(p=>p.known&&p.total&&p.remaining/p.total*100>=filter.minPercent)&&
     !record.quotas.some(q=>q.card&&!q.card.status&&q.card.windows?.some(w=>w.remaining>=filter.minPercent)))return false;
  if(filter.unusedDays!=null){
    const used=record.events.findLast(e=>['spend','firstUse'].includes(e.type));
    if(!used||now-Date.parse(used.at)<filter.unusedDays*86400000)return false;
  }
  if(filter.lowOnly&&!record.state.pools.some(p=>p.low))return false;
  return true;
}
class Resources{
  constructor(dir,quotas,toolbox,changed){this.file=path.join(dir,'resources.json');this.quotas=quotas;this.toolbox=toolbox;this.changed=changed;this.revision=0;}
  load(){
    if(!fs.existsSync(this.file))return {version:1,items:[],views:[],templates:[]};
    const data=JSON.parse(fs.readFileSync(this.file,'utf8'));
    if(data.version!==1||!Array.isArray(data.items)||!Array.isArray(data.views)||!Array.isArray(data.templates))throw new Error('资源文件格式无效，原文件已保留');
    return data;
  }
  persist(data){writeJson(this.file,data);this.revision++;this.changed();}
  quotaCatalog(){
    try{return {items:quotaBindings(this.quotas),error:null};}catch(e){return {items:[],error:e.message};}
  }
  decorate(item,catalog=this.quotaCatalog(),now=Date.now()){
    const {quotaBindings:bound=[],...result}=copy(item), state=evaluate(item,now);
    const quotas=bound.map(ref=>{
      const current=catalog.items.find(c=>c.id===ref.id);
      const requiresIdentity=['codex','gemini','deepseek'].includes(ref.source);
      const valid=current&&current.source===ref.source&&(!requiresIdentity||ref.identity&&current.identity===ref.identity);
      return {id:ref.id,source:ref.source,name:current?.name||ref.id,valid:!!valid,reason:catalog.error||(!current?'额度来源未读到':!valid?'账号关联待核对':''),
        card:valid?safeCard(current.card):null};
    });
    if(state.availability==='available'&&bound.length&&quotas.every(q=>!q.valid||!q.card||q.card.status))state.availability='unknown';
    return {...result,quotaIds:bound.map(b=>b.id),state,quotas};
  }
  view(args={}){
    const data=this.load(),catalog=this.quotaCatalog(),now=Date.now(),filter=args.filter||{};
    let items=data.items.map(i=>this.decorate(i,catalog,now)).filter(i=>(args.includeArchived||!i.archived)&&(!args.toolId||i.toolIds.includes(args.toolId))&&matches(i,filter,now));
    if(filter.sort==='title')items.sort((a,b)=>a.title.localeCompare(b.title,'zh'));
    else if(filter.sort==='updated')items.sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt));
    else if(filter.sort==='remaining'){const pct=i=>Math.max(-1,...i.state.pools.filter(p=>p.known&&p.total).map(p=>p.remaining/p.total));items.sort((a,b)=>pct(b)-pct(a));}
    else items.sort((a,b)=>(Date.parse(a.state.next?.at)||Infinity)-(Date.parse(b.state.next?.at)||Infinity)||a.title.localeCompare(b.title,'zh'));
    return {revision:this.revision,items,views:data.views,templates:data.templates,quotaError:catalog.error,
      quotaChoices:catalog.items.map(({id,name,source})=>({id,name,source}))};
  }
  get(data,id){const item=data.items.find(i=>i.id===id);if(!item)throw new Error('未找到资源');return item;}
  check(item,version){if(item.version!==version)throw new Error('资源已更新，请重新读取后操作');}
  save(args,actor){
    const data=this.load(), old=args.id?this.get(data,args.id):null,input=fields(args.item,['kind','title','description','provider','tags','attributes','relatedIds','toolIds','quotaIds','archived','time','pools','rebindQuota','billing'],'资源');
    if(old)this.check(old,args.version);
    else if(args.requestId&&data.items.some(i=>i.requestId===args.requestId))return this.decorate(data.items.find(i=>i.requestId===args.requestId));
    const merged={...old,...input}, title=text(merged.title,'资源名称');
    if(!title||!kinds.includes(merged.kind||'resource'))throw new Error('请填写有效的名称和对象类型');
    const relatedIds=stringArray(merged.relatedIds||[],'关联资源'),toolIds=stringArray(merged.toolIds||[],'关联工具');
    if(relatedIds.some(id=>id===old?.id||!data.items.some(i=>i.id===id)))throw new Error('关联资源不存在或指向自身');
    if(input.toolIds!==undefined){const available=new Set(this.toolbox.load().tools.map(t=>t.id));if(toolIds.some(id=>!available.has(id)))throw new Error('关联工具已变化，请重新读取');}
    const attributes={};
    for(const [key,val] of Object.entries(fields(merged.attributes||{},Object.keys(merged.attributes||{}),'自定义属性'))){
      if(!key||key.length>100||['__proto__','prototype','constructor'].includes(key)||Object.keys(attributes).length>=50)throw new Error('自定义属性名称无效');
      attributes[key]=text(val,'自定义属性',2000);
    }
    let quotaRefs=old?.quotaBindings||[];
    if(input.quotaIds!==undefined){
      const ids=stringArray(input.quotaIds,'额度引用'),catalog=this.quotaCatalog();
      quotaRefs=ids.map(id=>{
        const previous=quotaRefs.find(q=>q.id===id);
        if(previous&&!input.rebindQuota)return previous;
        const found=catalog.items.find(q=>q.id===id);
        if(!found)throw new Error('额度来源不存在，请先读取额度');
        if(input.rebindQuota&&actor!=='user')throw new Error('重新绑定账号须由用户在资源页确认');
        return {id,source:found.source,identity:found.identity};
      });
    }
    if(!Array.isArray(merged.pools||[])||(merged.pools||[]).length>30)throw new Error('最多支持 30 个额度池');
    const pools=(merged.pools||[]).map(poolRule);
    if(new Set(pools.map(p=>p.id)).size!==pools.length)throw new Error('额度编号不能重复');
    for(const p of pools){
      const before=old?.pools.find(q=>q.id===p.id);
      if(before&&old.events.some(e=>e.poolId===p.id)&& (before.mode!==p.mode||before.unit!==p.unit))
        throw new Error('已有读数的额度不能改变单位或模式，请保留原编号历史并新建额度池');
    }
    const billing=merged.billing==null?null:fields(merged.billing,['amount','currency'],'费用');
    const billingValue=billing?{amount:number(billing.amount,'费用'),currency:text(billing.currency,'币种',12)}:null;
    if(billingValue&&!billingValue.currency)throw new Error('请填写币种');
    const now=new Date().toISOString();
    const item={id:old?.id||randomUUID(),version:(old?.version||0)+1,kind:merged.kind||'resource',title,
      provider:text(merged.provider||'','平台'),description:text(merged.description||'','说明',10000),tags:stringArray(merged.tags||[],'标签'),attributes,
      relatedIds,toolIds,billing:billingValue,quotaBindings:quotaRefs,archived:merged.archived===true,time:timeRules(input.time===null?{}:{...(old?.time||{}),...(input.time||{})}),pools,
      events:old?.events||[],createdAt:old?.createdAt||now,updatedAt:now,requestId:old?.requestId||args.requestId||null};
    if(old)data.items[data.items.indexOf(old)]=item;else data.items.push(item);
    this.persist(data);return this.decorate(item);
  }
  observe(args,actor){
    const data=this.load(),item=this.get(data,args.id);
    const input=fields(args.event,['type','at','poolId','value','status','recoverAt','note','source','requestId','amount','currency'],'事实记录');
    if(input.requestId&&item.events.some(e=>e.requestId===input.requestId))return this.decorate(item);
    this.check(item,args.version);
    if(!evidenceTypes.includes(input.type))throw new Error('事实类型无效');
    const at=date(input.at||new Date().toISOString());
    if(Date.parse(at)>Date.now()+60000)throw new Error('未来事实不能提前登记；可先保存时间规则');
    const event={id:randomUUID(),type:input.type,at,recordedAt:new Date().toISOString(),source:text(input.source||actor,'依据',200),note:text(input.note||'','说明',2000),requestId:input.requestId||null};
    if(['reading','spend'].includes(event.type)){
      const pool=item.pools.find(p=>p.id===input.poolId);
      if(!pool||['unlimited','status'].includes(pool.mode))throw new Error('此额度池不支持数量记录');
      event.poolId=pool.id;
      event.value=number(input.value,'数量',{min:event.type==='spend'?Number.EPSILON:0,max:event.type==='reading'?pool.total??1e15:1e15});
      if(event.type==='spend'&&item.archived)throw new Error('已归档资源不可记新使用');
      if(event.type==='reading'&&pool.mode==='rolling'&&event.value!==pool.total)throw new Error('滚动额度请在确认窗口内无消耗时登记满额基线，之后记录实际用量');
    }
    if(event.type==='status'){
      const pool=item.pools.find(p=>p.id===input.poolId);
      if(!pool||pool.mode!=='status')throw new Error('此额度池不支持可用状态记录');
      if(!['available','unavailable'].includes(input.status))throw new Error('请选择可用或暂不可用状态');
      event.poolId=pool.id;
      event.status=input.status;
      if(event.status==='unavailable'&&input.recoverAt!=null&&input.recoverAt!=='')event.recoverAt=date(input.recoverAt,'预计恢复时间');
    }
    if(input.amount!==undefined||input.currency!==undefined){
      if(!['acquired','renewed'].includes(event.type))throw new Error('仅领取或续费可以登记实际费用');
      event.amount=number(input.amount,'实际费用');event.currency=text(input.currency,'实际币种',12);
      if(!event.currency)throw new Error('请填写实际币种');
    }
    item.events.push(event);item.version++;item.updatedAt=event.recordedAt;
    this.persist(data);return this.decorate(item);
  }
  savePreset(args,template){
    const data=this.load(),list=template?data.templates:data.views,old=args.id?list.find(v=>v.id===args.id):null;
    if(args.id&&!old)throw new Error('预设不存在');
    if(old)this.check(old,args.version);
    const {title}=args.item||{};if(!text(title,'名称'))throw new Error('请填写名称');
    let value;
    if(template){
      const definition=fields(args.item.definition,['kind','provider','description','tags','attributes','time','pools','billing'],'模板定义');
      if(definition.kind!==undefined&&!kinds.includes(definition.kind))throw new Error('类型无效');
      value={definition:{...definition,time:timeRules(definition.time||{}),pools:(definition.pools||[]).map(poolRule)}};
    }else{
      const f=fields(args.item.filter||{},['kind','query','status','expiresWithinDays','minPercent','unusedDays','lowOnly','sort'],'筛选');
      if(f.kind&&!kinds.includes(f.kind))throw new Error('对象类型无效');
      if(f.sort&&!capabilities.view.sort.includes(f.sort))throw new Error('排序方式无效');
      if(f.query!==undefined)text(f.query,'筛选关键词');
      if(f.lowOnly!==undefined&&typeof f.lowOnly!=='boolean')throw new Error('lowOnly 须为布尔值');
      for(const key of ['expiresWithinDays','minPercent','unusedDays'])if(f[key]!=null)number(f[key],key,{max:key==='minPercent'?100:36500});
      value={filter:f};
    }
    const item={id:old?.id||randomUUID(),title,version:(old?.version||0)+1,...value};
    if(old)list[list.indexOf(old)]=item;else list.push(item);
    this.persist(data);return item;
  }
  // Only existing, explicitly enabled event subscribers get a transition.
  // The baseline lives locally; starting the application does not invent an event.
  tick(app){
    const subscribers=app.store.data.workSubscriptions.filter(s=>s.enabled&&s.kind==='event'&&s.target.startsWith('resource:'));
    if(!subscribers.length)return;
    const file=path.join(path.dirname(this.file),'resource-event-state.json');
    const prev=fs.existsSync(file)?JSON.parse(fs.readFileSync(file,'utf8')):{};
    const next={...prev};
    for(const id of new Set(subscribers.map(s=>s.target.slice('resource:'.length)))){
      const item=this.load().items.find(i=>i.id===id);
      if(!item||item.archived)continue;
      const record=this.decorate(item), status=record.state.availability;
      const signature=JSON.stringify([status,record.state.notice,record.quotas.map(q=>[q.id,q.valid,q.card?.status||''])]);
      if(prev[id]?.signature===signature)continue;
      const sequence=(prev[id]?.sequence||0)+1;
      if(prev[id])app.work.emit({source:'resource:'+id,key:'transition:'+sequence,data:{id,from:prev[id].status,to:status,notice:record.state.notice}},'system');
      next[id]={status,signature,sequence};
    }
    if(JSON.stringify(prev)!==JSON.stringify(next))writeJson(file,next);
  }
  async invoke(args,actor='agent',app){
    if(args.action==='schema')return capabilities;
    if(args.action==='list'||args.action==='overview'){
      if(actor==='agent')await this.quotas.refreshDue(undefined,{waitMs:15000});
      return this.view(args);
    }
    const data=this.load();
    if(args.action==='get'){
      const item=this.get(data,args.id);
      if(actor==='agent'){
        const sourcesToRefresh=(item.quotaBindings||[]).map(b=>b.source).filter(s=>s&&s!=='manual');
        if(sourcesToRefresh.length)await this.quotas.refreshDue(sourcesToRefresh,{waitMs:15000});
      }
      return this.decorate(item);
    }
    if(args.action==='opportunities'){
      if(actor==='agent')await this.quotas.refreshDue(undefined,{waitMs:15000});
      const items=this.view(args).items.filter(i=>i.state.availability==='available');
      return {items:items.map(i=>({id:i.id,title:i.title,toolIds:i.toolIds,relatedIds:i.relatedIds,next:i.state.next})),note:'按当前定义与已知事实筛选；用 cb_recall 获取任务与证据，未核实上游或自动消耗额度。'};
    }
    if(args.action==='history')return {events:this.get(data,args.id).events.slice().reverse()};
    if(actor==='agent'){
      const request=require('./page-actions').chatRequest(app);
      if(request.pageContext?.page==='resources'&&request.pageContext.targetId&&request.pageContext.targetId!==args.id)
        throw new Error('当前对话已指定资源，请从整页操作其他记录');
    }
    if(args.action==='save')return this.save(args,actor);
    if(args.action==='observe')return this.observe(args,actor);
    if(args.action==='archive')return this.save({...args,item:{archived:args.archived!==false}},actor);
    if(args.action==='saveView'||args.action==='saveTemplate')return this.savePreset(args,args.action==='saveTemplate');
    throw new Error('未知资源操作');
  }
}
module.exports={Resources,capabilities};
