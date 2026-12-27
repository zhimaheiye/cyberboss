import React, { useCallback, useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, Pause, Play, RefreshCw, Scissors, Merge, Trash2, Undo2, Pencil, MessageSquare } from 'lucide-react';
import { api, Button, Dialog, Field, Form, useWorkbench } from './shared';

const TZ = 'Asia/Shanghai';
const dateFmt = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' });
const timeFmt = new Intl.DateTimeFormat('zh-CN', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false });

function fmtTime(iso, baseDay) {
  if (!iso) return '—';
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return '—';
  const d = dateFmt.format(ms);
  const t = timeFmt.format(ms);
  if (baseDay && d !== baseDay) {
    return d > baseDay ? `次日 ${t}` : `${d.slice(5)} ${t}`;
  }
  return t;
}

function fmtDateTimeLocal(iso) {
  if (!iso) return '';
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return '';
  const d = dateFmt.format(ms);
  const t = timeFmt.format(ms);
  return `${d}T${t}`;
}

function parseLocalInput(val) {
  if (!val) return null;
  if (/[zZ]|[+-]\d{2}:\d{2}$/.test(val)) return val;
  return `${val}:00+08:00`;
}

function shiftDay(day, delta) {
  const ms = Date.parse(`${day}T12:00:00+08:00`);
  if (!Number.isFinite(ms)) return day;
  return dateFmt.format(ms + delta * 86400000);
}

function backlogLabel(oldestAt) {
  if (!oldestAt) return '';
  const mins = Math.max(0, Math.round((Date.now() - Date.parse(oldestAt)) / 60000));
  if (mins < 60) return `积压 ${mins} 分钟`;
  return `积压 ${(mins / 60).toFixed(1)} 小时`;
}

function sourceStatusText(st) {
  if (!st || st.kind === 'unbound') return '未绑定';
  if (st.kind === 'ok') return st.lastOk ? `正常（${fmtTime(st.lastOk)}）` : '正常';
  if (st.kind === 'empty') return st.lastOk ? `已连上，暂无数据（${fmtTime(st.lastOk)}）` : '暂无数据';
  if (st.kind === 'auth') return st.lastError || '鉴权失败';
  if (st.kind === 'missing-tool') return st.lastError || '缺少必需工具';
  return st.lastError || '离线或连接失败';
}

export default function LifeTimeline() {
  const { state, toast } = useWorkbench();
  const [day, setDay] = useState('');
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [expanded, setExpanded] = useState({});
  const [dialog, setDialog] = useState(null); // { kind, seg }

  const rev = state?.pageRevisions?.life || 0;

  const load = useCallback(async targetDay => {
    setLoading(true);
    setError('');
    try {
      const q = targetDay ? `?day=${encodeURIComponent(targetDay)}` : '';
      const res = await api(`life${q}`);
      setData(res);
      if (!targetDay && res?.lifeDay) setDay(res.lifeDay);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(day);
  }, [day, rev, load]);

  async function act(payload, msg) {
    try {
      const res = await api('life', payload);
      if (msg) toast(msg);
      await load(day || data?.lifeDay);
      return res;
    } catch (err) {
      toast(err.message, true);
      throw err;
    }
  }

  const activeDay = day || data?.lifeDay || '';
  const capture = data?.status?.capture || {};
  const vision = data?.status?.vision || {};
  const sourceStatus = data?.status?.sources || {};
  const servers = data?.servers || [];
  const bindings = data?.bindings || {};
  const segments = data?.segments || [];
  const sleep = data?.sleep || [];
  const plans = data?.plans || [];
  const lastUndo = data?.recentUndo?.[data.recentUndo.length - 1];

  return <section className="life-timeline">
    <div className="life-status-bar">
      <div className="life-status-info">
        <span className={`life-badge ${capture.paused ? 'paused' : capture.running ? 'ok' : 'warn'}`}>
          {capture.paused ? '已暂停' : capture.running ? '记录中' : '等待启动'}
        </span>
        {capture.backlog > 0 && <span className="life-meta">待识图 {capture.backlog} 帧 · {backlogLabel(capture.oldestPendingAt)}</span>}
        {vision.state === 'waiting-gpu' && <span className="life-meta">电脑繁忙，等待空闲补识图</span>}
        {vision.state === 'offline' && <span className="life-meta life-error">识图暂不可用，已延后重试</span>}
        {capture.error && <span className="life-meta life-error">{capture.error}</span>}
        {capture.diskFull && <span className="life-meta life-error">缓存达上限，暂停新截图</span>}
      </div>
      <div className="life-status-actions">
        {capture.currentProcess && <Button className="secondary" onClick={() => act({ action: 'excludeApp', app: capture.currentProcess }, `已排除 ${capture.currentProcess}`)}>排除当前应用</Button>}
        {lastUndo && <Button className="secondary" onClick={() => act({ action: 'undo', receiptId: lastUndo.id }, `已撤销：${lastUndo.label}`)}><Undo2 size={14}/>撤销</Button>}
        <Button className="secondary" onClick={() => act({ action: capture.paused ? 'resume' : 'pause', day: activeDay }, capture.paused ? '已恢复记录' : '已暂停记录')}>
          {capture.paused ? <><Play size={14}/>恢复</> : <><Pause size={14}/>暂停</>}
        </Button>
      </div>
    </div>

    <div className="life-day-bar">
      <Button className="icon-button" aria-label="前一个生活日" onClick={() => setDay(shiftDay(activeDay, -1))}><ChevronLeft size={16}/></Button>
      <div className="life-day-heading">
        <strong>{activeDay || '加载中…'}</strong>
        {data?.range && <small>
          {fmtTime(data.range.start, activeDay)} – {fmtTime(data.range.end, activeDay)}
          {data.range.pending ? '（生活日边界待补）' : ''}
        </small>}
      </div>
      <Button className="icon-button" aria-label="下一个生活日" onClick={() => setDay(shiftDay(activeDay, 1))}><ChevronRight size={16}/></Button>
      <Button className="text-button" onClick={() => setDay('')}>回到今天</Button>
    </div>

    {error && <p className="alert">{error}</p>}

    {sleep.length > 0 && <div className="life-sleep-strip">
      {sleep.map(s => <div key={s.id} className="life-sleep-item">
        <strong>{s.kind === 'main' ? '主睡眠' : s.kind === 'nap' ? '小睡' : '睡眠'}</strong>
        <span>{s.wakeOnly ? `起床 ${fmtTime(s.end, activeDay)}` : `${fmtTime(s.start, activeDay)} – ${fmtTime(s.end, activeDay)}`}</span>
        {s.asleepMinutes ? <small>约 {s.asleepMinutes} 分钟</small> : null}
        <small className="life-source-tag">{s.manual ? '口述/手工' : '华为健康'}</small>
      </div>)}
    </div>}

    {plans.length > 0 && <div className="life-plans">
      <h3>计划（不计入实际时长）</h3>
      <ul>
        {plans.map(p => <li key={p.id}>
          <time>{fmtTime(p.start, activeDay)}{p.end ? ` – ${fmtTime(p.end, activeDay)}` : ''}</time>
          <span>{p.title}{p.approx ? '（约）' : ''}</span>
        </li>)}
      </ul>
    </div>}

    <div className="life-segments">
      {loading && !data && <p className="life-meta">正在读取生活时间线…</p>}
      {!loading && !segments.length && <p className="life-meta">这个生活日还没有自动记录的活动。后台运行一段时间后会自动出现在这里，也可以点上方「让 AI 帮我」直接说一句记录日程。</p>}
      {segments.map((seg, idx) => {
        const nextSeg = segments[idx + 1];
        const isOpen = !!expanded[seg.id];
        return <article key={seg.id} className={`life-seg ${seg.open ? 'is-open' : ''}`}>
          <div className="life-seg-head">
            <time className="life-seg-time">
              {fmtTime(seg.start, activeDay)} – {seg.open ? '进行中' : fmtTime(seg.end, activeDay)}
              {seg.durationMinutes > 0 && !seg.open ? <small>（{seg.durationMinutes} 分钟）</small> : null}
            </time>
            <div className="life-seg-tags">
              {seg.uncertain && <span className="life-tag">待确认</span>}
              {seg.userEdited && <span className="life-tag">已修改</span>}
              {(seg.sources || []).map(src => <span key={src} className="life-tag">{src === 'local' ? '本机' : src === 'veglia' ? '多设备' : '口述'}</span>)}
            </div>
          </div>
          <p className="life-seg-text">{seg.text}</p>
          {seg.feeling && <p className="life-seg-feeling">我的感受：{seg.feeling}</p>}
          <div className="life-seg-actions">
            <Button className="text-button" onClick={() => setExpanded(e => ({ ...e, [seg.id]: !e[seg.id] }))}>{isOpen ? '收起明细' : '展开明细'}</Button>
            <Button className="text-button" onClick={() => setDialog({ kind: 'editText', seg })}><Pencil size={13}/>改描述</Button>
            <Button className="text-button" onClick={() => setDialog({ kind: 'feeling', seg })}><MessageSquare size={13}/>我的感受</Button>
            {!seg.open && <Button className="text-button" onClick={() => setDialog({ kind: 'split', seg })}><Scissors size={13}/>拆分</Button>}
            {nextSeg && <Button className="text-button" onClick={() => act({ action: 'merge', id: seg.id, otherId: nextSeg.id }, '已合并相邻时段')}><Merge size={13}/>合并下一段</Button>}
            <Button className="text-button" onClick={() => setDialog({ kind: 'adjust', seg })}>调起止</Button>
            <Button className="text-button" onClick={() => setDialog({ kind: 'delete', seg })}><Trash2 size={13}/>删除</Button>
          </div>
          {isOpen && <div className="life-seg-detail">
            {(seg.spans || []).length > 0 && <div><strong>设备时段：</strong>{seg.spans.map((sp, i) => <span key={i} className="life-detail-chip">{sp.device === 'local' ? '本机' : sp.device === 'voice' ? '口述' : sp.device} {fmtTime(sp.start, activeDay)}–{fmtTime(sp.end, activeDay)}</span>)}</div>}
            {(seg.interludes || []).length > 0 && <div><strong>插曲：</strong>{seg.interludes.map((it, i) => <span key={i} className="life-detail-chip">{it.topic} {fmtTime(it.start, activeDay)}–{fmtTime(it.end, activeDay)}</span>)}</div>}
            {(seg.companions || []).length > 0 && <div><strong>伴随播放：</strong>{seg.companions.map((cp, i) => <span key={i} className="life-detail-chip">{fmtTime(cp.start, activeDay)}–{fmtTime(cp.end, activeDay)}</span>)}</div>}
          </div>}
        </article>;
      })}
    </div>

    <details className="life-sources-panel">
      <summary>多设备与睡眠来源绑定</summary>
      <div className="life-sources-grid">
        <div className="life-source-row">
          <label>多设备活动（Veglia）</label>
          <select value={bindings.activity || ''} onChange={e => act({ action: 'bind', activity: e.target.value, sleep: bindings.sleep }, '已更新活动来源')}>
            <option value="">未绑定</option>
            {servers.map(s => <option key={s.name} value={s.name}>{s.name}{s.enabled ? '' : '（配置中已禁用）'}</option>)}
          </select>
          <span className="life-meta">{sourceStatusText(sourceStatus.activity)}</span>
          <Button className="secondary" onClick={() => act({ action: 'retrySource', target: 'activity', day: activeDay }, '已重试同步活动')}><RefreshCw size={13}/>重试</Button>
        </div>
        <div className="life-source-row">
          <label>睡眠记录（华为健康）</label>
          <select value={bindings.sleep || ''} onChange={e => act({ action: 'bind', activity: bindings.activity, sleep: e.target.value }, '已更新睡眠来源')}>
            <option value="">未绑定</option>
            {servers.map(s => <option key={s.name} value={s.name}>{s.name}{s.enabled ? '' : '（配置中已禁用）'}</option>)}
          </select>
          <span className="life-meta">{sourceStatusText(sourceStatus.sleep)}</span>
          <Button className="secondary" onClick={() => act({ action: 'retrySource', target: 'sleep', day: activeDay }, '已重试同步睡眠')}><RefreshCw size={13}/>重试</Button>
        </div>
        <p className="life-meta">本机识图固定使用 Ollama <code>{vision.model || 'qwen3-vl:4b-instruct'}</code>，识别完成后自动删除加密原帧。MCP 连接清单读取自本机 <code>~/.codex/config.toml</code>，凭据不复制到工作台配置。</p>
      </div>
    </details>

    {dialog?.kind === 'editText' && <Dialog title="修改活动描述" onClose={() => setDialog(null)}>
      <Form onSave={async d => { await act({ action: 'editText', id: dialog.seg.id, text: d.get('text') }, '已保存并记入表达范例'); setDialog(null); }}>
        <Field label="活动描述"><textarea name="text" rows={4} defaultValue={dialog.seg.text} required/></Field>
      </Form>
    </Dialog>}

    {dialog?.kind === 'feeling' && <Dialog title="我的感受" onClose={() => setDialog(null)}>
      <Form onSave={async d => { await act({ action: 'setFeeling', id: dialog.seg.id, feeling: d.get('feeling') }, '已保存感受'); setDialog(null); }}>
        <Field label="原话（AI 不会代写或改写）"><textarea name="feeling" rows={4} defaultValue={dialog.seg.feeling || ''}/></Field>
      </Form>
    </Dialog>}

    {dialog?.kind === 'split' && <Dialog title="拆分活动时段" onClose={() => setDialog(null)}>
      <Form onSave={async d => { await act({ action: 'split', id: dialog.seg.id, at: parseLocalInput(d.get('at')) }, '已拆分为两段'); setDialog(null); }}>
        <Field label="拆分时刻" name="at" type="datetime-local" defaultValue={fmtDateTimeLocal(dialog.seg.start)} required/>
      </Form>
    </Dialog>}

    {dialog?.kind === 'adjust' && <Dialog title="调整起止时间" onClose={() => setDialog(null)}>
      <Form onSave={async d => { await act({ action: 'adjust', id: dialog.seg.id, start: parseLocalInput(d.get('start')), end: parseLocalInput(d.get('end')) }, '已调整起止时间'); setDialog(null); }}>
        <Field label="开始时间" name="start" type="datetime-local" defaultValue={fmtDateTimeLocal(dialog.seg.start)} required/>
        <Field label="结束时间" name="end" type="datetime-local" defaultValue={fmtDateTimeLocal(dialog.seg.end)} required/>
      </Form>
    </Dialog>}

    {dialog?.kind === 'delete' && <Dialog title="删除该时段？" onClose={() => setDialog(null)}>
      <p className="life-meta">将同时删除该时间范围内的观察、待处理帧，并阻止补处理把记录写回来。</p>
      <div className="actions">
        <Button className="secondary" onClick={() => setDialog(null)}>取消</Button>
        <Button className="primary" onClick={async () => { await act({ action: 'deleteRange', start: dialog.seg.start, end: dialog.seg.end }, '已删除该时段'); setDialog(null); }}>确认删除</Button>
      </div>
    </Dialog>}
  </section>;
}
