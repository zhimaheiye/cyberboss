// Resource rules are definitions, observations are facts. Evaluation never
// changes either, renews a subscription or assumes a successful claim.
const MINUTE = 60000;
const DAY = 1440 * MINUTE;
const units = { minute: MINUTE, hour:60*MINUTE, day:DAY, week:7*DAY };
const own = (v,k) => Object.prototype.hasOwnProperty.call(v,k);
const fmtQty = n => Number.isInteger(n) ? String(n) : String(Number(n.toFixed(3)));
function requireObject(v, label) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error(label + '格式无效');
  return v;
}
function fields(v, allowed, label) {
  requireObject(v,label);
  if (Object.keys(v).some(k => !allowed.includes(k))) throw new Error(label + '包含未知字段');
  return v;
}
function number(v,label,{min=0,max=1e15,integer=false}={}) {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max || (integer && !Number.isSafeInteger(v))) throw new Error(label + '数值无效');
  return v;
}
function text(v,label,max=200) {
  if (typeof v !== 'string' || v.length > max) throw new Error(label + '格式或长度无效');
  return v.trim();
}
function date(v,label='日期') {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/.test(v) ||
      !Number.isFinite(Date.parse(v)) || new Date(v.slice(0,10)+'T00:00:00Z').toISOString().slice(0,10) !== v.slice(0,10))
    throw new Error(label + '须为带时区的有效 ISO 日期时间');
  return new Date(v).toISOString();
}
function span(v) {
  fields(v,['count','unit'],'时长');
  if (!own(units,v.unit) && !['month','year'].includes(v.unit)) throw new Error('时长单位无效');
  return {count:number(v.count,'时长',{min:1,max:100000,integer:true}),unit:v.unit};
}
// Calendar month/year calculations retain the anchor's day, clamped to the
// last day of the destination month. The workbook's wall clock is Beijing.
function add(at, duration, times=1, offset=480) {
  if (own(units,duration.unit)) return at+units[duration.unit]*duration.count*times;
  const d = new Date(at+offset*MINUTE), day=d.getUTCDate();
  d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth()+duration.count*times*(duration.unit==='year'?12:1));
  const end = new Date(d.valueOf()); end.setUTCMonth(end.getUTCMonth()+1,0);
  d.setUTCDate(Math.min(day,end.getUTCDate()));
  return d.valueOf()-offset*MINUTE;
}
function period(at, interval, now, offset=480) {
  if(now<at) return {start:at,end:at,index:-1};
  let i;
  if(own(units,interval.unit)) i=Math.floor((now-at)/(interval.count*units[interval.unit]));
  else {
    const a=new Date(at+offset*MINUTE), n=new Date(now+offset*MINUTE);
    i=Math.max(0,Math.floor(((n.getUTCFullYear()-a.getUTCFullYear())*12+n.getUTCMonth()-a.getUTCMonth()) /
      (interval.count*(interval.unit==='year'?12:1))));
    if(add(at,interval,i,offset)>now)i--;
  }
  return {start:add(at,interval,i,offset),end:add(at,interval,i+1,offset),index:i};
}
const iso = n => Number.isFinite(n) ? new Date(n).toISOString() : null;
function windowRule(v) {
  fields(v,['startDay','startTime','endDay','endTime'],'每周窗口');
  const day=k=>number(v[k],k,{max:6,integer:true});
  const time=k=>{if(typeof v[k]!=='string'||!/^([01]\d|2[0-3]):[0-5]\d$/.test(v[k]))throw new Error('窗口时间须为 HH:mm');return v[k];};
  const w={startDay:day('startDay'),startTime:time('startTime'),endDay:day('endDay'),endTime:time('endTime')};
  if(w.startDay===w.endDay&&w.startTime===w.endTime)throw new Error('窗口起止不能相同');
  return w;
}
function weekly(w,now,offset=480) {
  const local=now+offset*MINUTE, midnight=Math.floor(local/DAY)*DAY;
  const sunday=midnight-new Date(midnight).getUTCDay()*DAY;
  const mins=t=>Number(t.slice(0,2))*60+Number(t.slice(3));
  const start=w.startDay*DAY+mins(w.startTime)*MINUTE;
  let end=w.endDay*DAY+mins(w.endTime)*MINUTE;
  if(end<=start)end+=7*DAY;
  let s=sunday+start-offset*MINUTE, e=sunday+end-offset*MINUTE;
  if(s>now){s-=7*DAY;e-=7*DAY;}
  return {start:s,end:e,active:now>=s&&now<e,next:s+7*DAY};
}
function timeRules(input={}) {
  fields(input,['offsetMinutes','startAt','expiresAt','duration','claimWindow','useWindow','requireClaim','renewAt','renewEvery','checkAt','graceMinutes'],'时间规则');
  const out={offsetMinutes:input.offsetMinutes===undefined?480:number(input.offsetMinutes,'时区偏移',{min:-720,max:840,integer:true})};
  for(const key of ['startAt','expiresAt','renewAt','checkAt']) if(input[key]!=null&&input[key]!=='')out[key]=date(input[key],key);
  if(out.startAt&&out.expiresAt&&out.startAt>=out.expiresAt)throw new Error('到期时间须晚于生效时间');
  if(input.duration!=null){
    fields(input.duration,['anchor','count','unit'],'相对有效期');
    if(!['acquired','activated','firstUse','startAt'].includes(input.duration.anchor))throw new Error('请选择有效期的计时依据');
    out.duration={anchor:input.duration.anchor,...span({count:input.duration.count,unit:input.duration.unit})};
    if(out.duration.anchor==='startAt'&&!out.startAt)throw new Error('请填写固定计时起点');
  }
  for(const key of ['claimWindow','useWindow'])if(input[key]!=null)out[key]=windowRule(input[key]);
  if(input.requireClaim!==undefined&&typeof input.requireClaim!=='boolean')throw new Error('领取要求须为布尔值');
  if(input.requireClaim)out.requireClaim=true;
  if(input.renewEvery!=null){if(!out.renewAt)throw new Error('重复续费需要首个续费时间');out.renewEvery=span(input.renewEvery);}
  if(input.graceMinutes!=null)out.graceMinutes=number(input.graceMinutes,'宽限期',{integer:true,max:525600});
  return out;
}
const poolModes=['fixed','balance','percent','unlimited','reset','refill','rolling','status'];
function poolRule(v) {
  fields(v,['id','label','unit','mode','total','group','anchorAt','interval','amount','lowThreshold'],'数量规则');
  const id=text(v.id,'额度编号',80),label=text(v.label,'额度名称'),unit=text(v.unit||'','单位',40);
  if(!/^[\w-]+$/.test(id)||!label||!poolModes.includes(v.mode))throw new Error('额度编号、名称或模式无效');
  const out={id,label,unit:['unlimited','status'].includes(v.mode)?'':unit,mode:v.mode,group:text(v.group||id,'替代组',80)};
  if(v.mode==='status'||v.mode==='unlimited'){if(v.lowThreshold!=null)throw new Error('此额度池不支持低余量提醒线');return out;}
  if(v.mode==='percent')out.total=100;
  else if(v.total!=null)out.total=number(v.total,'额度总量',{min:Number.EPSILON});
  if(['reset','rolling','refill'].includes(v.mode)&&out.total==null)throw new Error('此恢复方式需要总量或上限');
  if(['reset','refill','rolling'].includes(v.mode))out.interval=span(v.interval);
  if(v.mode==='rolling'&&!own(units,out.interval.unit))throw new Error('滚动窗口使用分钟、小时、天或周');
  if(v.mode==='reset')out.anchorAt=date(v.anchorAt,'首个重置起点');
  if(v.mode==='refill')out.amount=number(v.amount,'每次恢复量',{min:Number.EPSILON});
  if(v.lowThreshold!=null)out.lowThreshold=number(v.lowThreshold,'低余量提醒线',{min:Number.EPSILON,...(v.mode==='percent'?{max:100}:{})});
  return out;
}
function poolState(pool, events, now, offset) {
  const observations=events.filter(e=>e.poolId===pool.id&&e.at<=iso(now));
  const last=observations.findLast(e=>e.type==='reading');
  const since=last?Date.parse(last.at):null;
  const spends=observations.filter(e=>e.type==='spend');
  let value=last?.value??null, next=null, known=last!=null;
  if(pool.mode==='unlimited')return {...pool,remaining:null,known:true,unlimited:true,low:false,nextAt:null};
  if(pool.mode==='status'){
    const lastStatus=observations.findLast(e=>e.type==='status');
    if(!lastStatus)return {...pool,remaining:null,known:false,low:false,status:'unknown',available:null,nextAt:null,observedAt:null,recoverAt:null,recovered:false,derived:false};
    if(lastStatus.status==='available')return {...pool,remaining:null,known:true,low:false,status:'available',available:true,nextAt:null,observedAt:lastStatus.at,recoverAt:null,recovered:false,derived:false};
    const recoverMs=lastStatus.recoverAt?Date.parse(lastStatus.recoverAt):NaN;
    if(Number.isFinite(recoverMs)&&recoverMs<=now)return {...pool,remaining:null,known:true,low:false,status:'available',available:true,nextAt:null,observedAt:lastStatus.at,recoverAt:lastStatus.recoverAt,recovered:true,derived:true};
    return {...pool,remaining:null,known:true,low:false,status:'unavailable',available:false,nextAt:Number.isFinite(recoverMs)?iso(recoverMs):null,observedAt:lastStatus.at,recoverAt:Number.isFinite(recoverMs)?iso(recoverMs):null,recovered:false,derived:false};
  }
  if(pool.mode==='rolling') {
    // A rolling limit is exact only after explicit zero-usage baseline. Do
    // not fabricate unobserved usage from absence of log entries.
    const width=units[pool.interval.unit]*pool.interval.count, boundary=now-width;
    known=!!last&&last.value===pool.total&&since<=now;
    if(known){
      const active=spends.filter(e=>Date.parse(e.at)>boundary&&observations.indexOf(e)>observations.indexOf(last));
      value=pool.total-active.reduce((sum,e)=>sum+e.value,0);
      if(active.length)next=Date.parse(active[0].at)+width;
    } else value=null;
  } else if(pool.mode==='reset'){
    const cycle=period(Date.parse(pool.anchorAt),pool.interval,now,offset);
    next=cycle.end;
    if(cycle.index>=0 && (since===null||since<cycle.start)){value=pool.total;known=true;}
    const base=cycle.index>=0?Math.max(cycle.start,since??-Infinity):since;
    if(known)value-=spends.filter(e=>Date.parse(e.at)>=base&&(!last||observations.indexOf(e)>observations.indexOf(last)||since<cycle.start)).reduce((sum,e)=>sum+e.value,0);
  } else if(known) {
    const changes=spends.filter(e=>e.at>last.at || e.at===last.at&&observations.indexOf(e)>observations.indexOf(last));
    if(pool.mode==='refill'){
      let cursor=since;
      const recover=until=>{
        const p=period(since,pool.interval,until,offset), old=period(since,pool.interval,cursor,offset);
        value=Math.min(pool.total,value+Math.max(0,p.index-old.index)*pool.amount);cursor=until;
      };
      for(const e of changes){recover(Date.parse(e.at));value=Math.max(0,value-e.value);}
      recover(now);
      if(value<pool.total)next=period(since,pool.interval,now,offset).end;
    }else value-=changes.reduce((sum,e)=>sum+e.value,0);
  }
  const remaining=known?Math.max(0,Math.min(pool.total??Infinity,value)):null;
  const low=remaining!=null&&pool.lowThreshold!=null&&remaining<pool.lowThreshold;
  return {...pool,remaining,known,low,nextAt:iso(next),observedAt:last?.at??null,derived:['reset','refill','rolling'].includes(pool.mode)};
}
function evaluate(record,now=Date.now()){
  const t=record.time||{offsetMinutes:480}, offset=t.offsetMinutes??480;
  const events=(record.events||[]).filter(e=>Date.parse(e.at)<=now).sort((a,b)=>a.at.localeCompare(b.at));
  const latest=type=>events.findLast(e=>e.type===type);
  const deadlines=[], notice=[];
  let start=t.startAt?Date.parse(t.startAt):null, end=t.expiresAt?Date.parse(t.expiresAt):null;
  let availability='available';
  const nextEvent=(at,label)=>{if(at!=null&&at>now&&Number.isFinite(at))deadlines.push({at:iso(at),label});};
  const use=t.useWindow&&weekly(t.useWindow,now,offset),claim=t.claimWindow&&weekly(t.claimWindow,now,offset);
  if(use){nextEvent(use.active?use.end:use.next,use.active?'使用窗口结束':'使用窗口开启');}
  if(claim){nextEvent(claim.active?claim.end:claim.next,claim.active?'领取窗口结束':'领取窗口开启');}
  const acquired=latest('acquired');
  if(t.requireClaim){
    let claimStart=null,claimEnd=null;
    if(claim){
      // Find the claim window associated with the current/next use window;
      // the claim window can precede midnight or cross the week boundary.
      const reference=use?(use.active?use.start:use.next):now;
      const relevant=weekly(t.claimWindow,reference,offset);
      claimStart=relevant.start;claimEnd=relevant.end;
    }
    const valid=acquired&&(!claim||(Date.parse(acquired.at)>=claimStart&&Date.parse(acquired.at)<claimEnd));
    if(!valid)availability=claim?.active?'canClaim':'notClaimed';
  }
  if(t.duration){
    const anchor=t.duration.anchor==='startAt'?t.startAt:latest(t.duration.anchor)?.at;
    if(anchor){
      const at=Date.parse(anchor);start=start==null?at:Math.max(start,at);
      const relativeEnd=add(at,t.duration,1,offset);end=end==null?relativeEnd:Math.min(end,relativeEnd);
    } else if(availability==='available')availability='waitingActivation';
  }
  if(availability==='available'&&(start!=null&&now<start||use&&!use.active))availability='scheduled';
  if(end!=null&&now>=end)availability=t.graceMinutes&&now<end+t.graceMinutes*MINUTE?'grace':'expired';
  nextEvent(start,'生效');nextEvent(end,'到期');if(end!=null&&t.graceMinutes)nextEvent(end+t.graceMinutes*MINUTE,'宽限期结束');
  const lifecycle=events.findLast(e=>['pause','resume','revoke','restore'].includes(e.type));
  if(lifecycle?.type==='pause')availability='paused';
  if(lifecycle?.type==='revoke')availability='revoked';
  if(record.archived)availability='archived';
  if(t.renewAt){const first=Date.parse(t.renewAt), renewal=latest('renewed');
    const next=renewal&&t.renewEvery?add(Date.parse(renewal.at),t.renewEvery,1,offset):first;
    if(next<=now)notice.push('续费日期已到，请核对实际续费');else nextEvent(next,'续费检查');
  }
  if(t.checkAt){const when=Date.parse(t.checkAt);if(when<=now)notice.push('已到状态检查时间');else nextEvent(when,'状态检查');}
  const pools=(record.pools||[]).map(p=>poolState(p,events,now,offset));
  for(const p of pools){
    if(p.low){
      const unitSuffix=p.unit?' '+p.unit:(p.mode==='percent'?'%':'');
      notice.push(`${p.label} 低于提醒线（剩余 ${fmtQty(p.remaining)}${unitSuffix}，提醒线 ${fmtQty(p.lowThreshold)}${unitSuffix}）`);
    }
  }
  const poolUsable=p=>p.mode==='status'?(p.known&&p.available===true):(p.known&&(p.unlimited||p.remaining>0));
  const poolExhausted=p=>p.mode==='status'?(p.known&&p.available===false):(p.known&&!p.unlimited&&p.remaining<=0);
  const groups=new Map();
  for(const p of pools){if(!groups.has(p.group))groups.set(p.group,[]);groups.get(p.group).push(p);nextEvent(Date.parse(p.nextAt),(p.mode==='status'?'额度恢复 · ':'额度变化 · ')+p.label);}
  if(availability==='available'&&[...groups.values()].some(g=>g.every(poolExhausted)))availability='exhausted';
  else if(availability==='available'&&[...groups.values()].some(g=>!g.some(poolUsable)))availability='unknown';
  deadlines.sort((a,b)=>a.at.localeCompare(b.at));
  return {availability,startsAt:iso(start),expiresAt:iso(end),next:deadlines[0]||null,deadlines,notice,pools,claimOpen:!!claim?.active,useOpen:!!use?.active};
}
module.exports={date,number,text,fields,span,timeRules,poolRule,poolModes,evaluate,add};
