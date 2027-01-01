const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { isReady } = require('./maintenance');
const ACTIONS = ['navigate','find_tab','snapshot','find','read_page','wait','send_keys','mouse_click','click','fill','evaluate','screenshot','save_as_pdf','list_tabs','list_browser_tabs','attach_tab','close_tab','close_session','mark_tab','network','upload','cdp'];
class BrowserBridge {
  constructor(store, maintenance, changed = () => {}) { this.store = store; this.maintenance = maintenance; this.changed = changed; this.waiters = new Set(); this.tail = Promise.resolve(); this.backgroundSessions = new Map(); }
  async acquire() {
    const run = require('./run-context').currentRun(this.store);
    if (!run) throw new Error('浏览器操作需要当前执行上下文');
    if(run.background&&this.store.data.jobs.find(j=>j.id===run.jobId)?.browserMode==='none')
      throw Error('该只读作业禁止打开浏览器；使用 cb_public_read 或现有后台查询工具');
    const deadline = Date.now() + 8 * 60000;
    while (this.owner && this.owner !== run.id) {
      if (run.cancelRequested || run.status !== 'running') throw new Error('等待浏览器时执行已结束');
      if (Date.now() >= deadline) throw new Error('浏览器仍由另一任务使用，本次动作尚未发送');
      if (run.progress?.phase !== 'browser_wait') {
        run.progress = { phase: 'browser_wait', lastEventAt: new Date().toISOString() }; this.store.save(); this.changed();
      }
      await new Promise(resolve => {
        const wake = () => { clearTimeout(timer); this.waiters.delete(wake); resolve(); };
        const timer = setTimeout(wake, 1000); this.waiters.add(wake);
      });
    }
    if (run.cancelRequested || run.status !== 'running') throw new Error('本次执行已结束');
    this.owner = run.id;
    if (run.progress?.phase === 'browser_wait') { run.progress = { phase: 'tool', lastEventAt: new Date().toISOString() }; this.changed(); }
    return run;
  }
  async release(id) {
    if (this.owner !== id) return;
    await this.tail;
    const state=this.backgroundSessions.get(id);
    const run=this.store.data.runs.find(row=>row.id===id);
    try{
      if(state?.session&&!state.closeAttempted&&state.lifecycle&&!state.keepOnFailure&&run){
        // Failed reads have no unsaved document. Preserve uncertain action pages on failure;
        // normal session cleanup leaves marked deliverables/handoffs and borrowed tabs alone.
        if(!state.possibleWrite||run.status==='completed'&&run.verification?.status!=='incomplete'&&run.action!=='handoff'){
          state.closeAttempted=true;
          try{const result=await this.dispatch({action:'close_session',session:state.session},{cleanup:true});const data=result.data??{};const partial=Array.isArray(data.failedTabs)?data.failedTabs.length>0:!!data.failedTabs;run.browserCleanup={status:partial?'partial':'complete',closed:data.closed??null,remainingCount:Array.isArray(data.remainingTabIds)?data.remainingTabIds.length:null,at:new Date().toISOString()};}
          catch(error){run.browserCleanup={status:'unconfirmed',error:error.message,at:new Date().toISOString()};}
          this.store.save();this.changed();
        }
      }
    }catch(error){
      if(run){run.browserCleanup={status:'unconfirmed',error:error.message,at:new Date().toISOString()};try{this.store.save();this.changed();}catch{}}
    }finally{
      this.backgroundSessions.delete(id);
      if (this.owner === id) { this.owner = null; for (const wake of [...this.waiters]) wake(); }
    }
  }
  async maintain(action) {
    if (!['check', 'prepare_browser', 'diagnose'].includes(action)) return this.maintenance.invoke(action);
    const run = await this.acquire();
    const result = this.tail.then(() => {
      if (run.cancelRequested || run.status !== 'running') throw new Error('本次执行已结束，维护尚未开始');
      return this.maintenance.invoke(action);
    });
    this.tail = result.catch(() => {}); return result;
  }
  command(input) {
    // Acquire before joining the command queue: a waiting lane must not block its owner.
    return this.acquire().then(run => {
      const result = this.tail.then(() => {
        if (run.cancelRequested || run.status !== 'running') throw new Error('本次执行已结束，浏览器动作未发送');
        return this.dispatch(input,{run});
      });
      this.tail = result.catch(() => {}); return result;
    });
  }
  async dispatch({ action, args = {}, session }, {run,cleanup=false} = {}) {
    if (!ACTIONS.includes(action)) throw new Error('不支持的 Kimi 浏览器动作');
    if (!run?.background&&!/^[a-zA-Z0-9_-]{1,100}$/.test(session || '')) throw new Error('请提供稳定的任务 session 名称');
    if(run?.background&&['attach_tab','list_browser_tabs'].includes(action))throw Error('后台作业只允许使用本轮自己创建的页面');
    // A cached five-second startup snapshot used to reject healthy connections
    // indefinitely. Refresh before dispatch; recovery cannot replay this action.
    if (this.maintenance.pending) await this.maintenance.pending;
    let status = await this.maintenance.readStatus();
    if (!isReady(status)) {
      if(cleanup)throw Error('浏览器已断开，未为清理重新启动或连接');
      const recovery = await this.maintenance.invoke('prepare_browser');
      status = recovery.status;
      if (!recovery.ready) {
        const error = new Error('浏览器连接仍待诊断；本次动作尚未发送。请按 cb_maintenance diagnose 的证据继续排查，不能据此要求用户启用扩展或永久阻塞任务');
        error.code = 'BROWSER_NOT_READY'; throw error;
      }
    }
    if(cleanup&&!status.new_session&&Number(status.capabilities?.tab_lifecycle)!==1)throw Error('当前连接不支持安全的会话清理');
    let state;
    if(run?.background){
      state=this.backgroundSessions.get(run.id);
      if(!state){state={session:typeof status.new_session==='string'&&status.new_session?status.new_session:'cyberboss-run-'+run.id,lifecycle:!!status.new_session||Number(status.capabilities?.tab_lifecycle)===1};this.backgroundSessions.set(run.id,state);}
      if(state.closeAttempted)throw Error('本轮浏览器会话已收尾，不再复用');
      session=state.session;
      args={...args};
      // Never let a background navigation reuse a user-owned tab.
      if(action==='navigate'){args.newTab=true;for(const key of ['tabId','tab_id','targetId','target_id'])delete args[key];}
      if(action==='close_session'){args={};state.closeAttempted=true;}
      if(['click','mouse_click','fill','send_keys','evaluate','cdp','upload'].includes(action))state.possibleWrite=true;
    }
    const port = Number(status.port);
    if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('Kimi 监听端口无效，请重新准备浏览器');
    const body = JSON.stringify({ action, args, session });
    if (Buffer.byteLength(body, 'utf8') > 256000) throw new Error('单次浏览器请求过大');
    const dir = path.join(this.store.dir, 'browser-requests'); fs.mkdirSync(dir, { recursive:true });
    const file = path.join(dir, `request-${crypto.randomUUID()}.json`);
    // Kimi's Windows file-body requirement is preserved; UTF-8 never goes
    // through a shell argument, and no model/file-patch round trip is needed.
    fs.writeFileSync(file, body, { encoding:'utf8', flag:'wx', mode:0o600 });
    this.maintenance.browserBusy = (this.maintenance.browserBusy || 0) + 1;
    try {
      const response = await fetch(`http://127.0.0.1:${port}/command`, { method:'POST', redirect:'error',
        headers:{ 'Content-Type':'application/json' }, body:fs.readFileSync(file), signal:AbortSignal.timeout(90000) });
      const result = await response.json();
      if (!response.ok || result?.ok !== true) throw new Error(`Kimi ${action}: ${result?.error?.message || result?.error?.code || `HTTP ${response.status}`}`);
      if(state&&action==='mark_tab'&&result.data?.managed===false)state.keepOnFailure=true;
      return result;
    } catch (error) {
      if(state&&action==='mark_tab')state.keepOnFailure=true;
      // Never automatically retry a possibly side-effecting click/fill/etc.
      if (error.name === 'TimeoutError') throw new Error(`Kimi ${action} 超时，结果未确认；未自动重试，请先读取页面核对`);
      throw error;
    } finally { this.maintenance.browserBusy--; fs.rmSync(file, { force:true }); }
  }
}
module.exports = { BrowserBridge, ACTIONS };
