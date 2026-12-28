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
  if (mins < 1) return '最早一张刚入队';
  if (mins < 60) return `最早一张已等 ${mins} 分钟`;
  return `最早一张已等 ${(mins / 60).toFixed(1)} 小时`;
}

function sourceStatusText(st, isSleep = false) {
  if (!st || st.kind === 'pending') return '等待首次同步';
  if (st.kind === 'partial') return st.lastError || '部分数据无法识别';
  if (st.kind === 'ok' && st.count != null) {
    return isSleep
      ? `近 3 天读取 ${st.count} 条（${fmtTime(st.lastOk)}）`
      : `已同步 ${st.count} 条活动片段（${fmtTime(st.lastOk)}）`;
  }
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
  const [mode, setMode] = useState('review');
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
  const capture = state?.activity?.capture || data?.status?.capture || {};
  const vision = state?.activity?.vision || data?.status?.vision || {};
  const inference = state?.activity?.inference || data?.status?.inference || {};
  const sourceStatus = data?.status?.sources || {};
  const segments = data?.segments || [];
  const review = data?.review || [];
  const highlights = review.filter(g => g.kind !== 'quiet' && g.kind !== 'apps');
  const visible = review.filter(g => g.kind !== 'quiet');
  const raw = mode === 'raw' || !data?.review;
  const rows = raw ? segments.map((seg, index) => ({ index, first: seg.id, count: 1 }))
    : mode === 'focus' ? highlights : visible;
  const indices = new Map(segments.map((s, i) => [s.id, i]));
  const sleep = data?.sleep || [];
  const plans = data?.plans || [];
  const lastUndo = data?.recentUndo?.[data.recentUndo.length - 1];

  return <section className="life-timeline">
    <div className="life-status-bar">
      <div className="life-status-info">
        <span className={`life-badge ${capture.paused ? 'paused' : (capture.running && capture.lastSampleAt) ? 'ok' : 'warn'}`}>
          {capture.paused ? '已暂停' : capture.running ? (capture.lastSampleAt ? '记录中' : '启动中（尚无采样）') : '等待启动'}
        </span>
        {capture.lastSampleAt && <span className="life-meta">最近采样 {fmtTime(capture.lastSampleAt)}</span>}
        {capture.backlog > 0 && <span className="life-meta">本机加密暂存 {capture.backlog} 张待识图 · {backlogLabel(capture.oldestPendingAt)}</span>}
        {!capture.paused && capture.frameMode === 'memory' && <span className="life-meta">可用内存偏低，暂时只记活动线索</span>}
        {!capture.paused && capture.frameMode === 'queue' && <span className="life-meta">先处理已有图片，继续记录切换</span>}
        {inference.state === 'processing' && <span className="life-meta">AI 正在整理相邻活动</span>}
        {inference.state === 'retry' && <span className="life-meta">整段判断稍后重试，已保留原记录</span>}
        {vision.state === 'waiting-gpu' && <span className="life-meta">电脑繁忙，等待空闲补识图</span>}
        {vision.state === 'offline' && <span className="life-meta life-error">识图暂不可用，已延后重试</span>}
        {capture.error && <span className="life-meta life-error">{capture.error}</span>}
        {capture.diskFull && <span className="life-meta life-error">缓存达上限，暂停新截图</span>}
      </div>
      <div className="life-status-actions">
        {capture.currentProcess && capture.currentProcess !== '隐私应用' && <Button className="secondary" onClick={() => setDialog({ kind: 'exclude', app: capture.currentProcess })}>排除 {capture.currentProcess}…</Button>}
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
          {fmtTime(data.range.start, activeDay)} – {data.range.ongoing ? '至今' : fmtTime(data.range.end, activeDay)}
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
      {!!segments.length && data?.review && <>
        <div className="life-review-modes" role="group" aria-label="时间线显示方式">
          {[[ 'review', '精简', visible.length ], [ 'focus', '只看事情', highlights.length ], [ 'raw', '原记录', segments.length ]].map(([id, label, count]) =>
            <button type="button" key={id} aria-pressed={mode === id} onClick={() => setMode(id)}>{label} <small>{count}</small></button>)}
        </div>
        {!raw && <span className="life-meta">{rows.length
          ? '时间表示线索出现的范围，期间可能有空档。点击一段可查看和修改原记录。'
          : visible.length ? '目前只有应用线索，切换到「精简」查看。' : '只记录到设备状态或隐私应用，具体内容未知。可在「原记录」查看。'}</span>}
      </>}
      {loading && !data && <p className="life-meta">正在读取生活时间线…</p>}
      {!loading && !segments.length && <p className="life-meta">这个生活日还没有自动记录的活动。后台运行一段时间后会自动出现在这里，也可以点上方「让 AI 帮我」直接说一句记录日程。</p>}
      {rows.map(group => {
        const index = group.index ?? indices.get(group.first);
        const key = 'review-' + group.first;
        const opened = raw || !!expanded[key];
        const cards = opened && segments.slice(index, index + group.count).map((seg, offset) => {
        const idx = index + offset;
        const nextSeg = segments[idx + 1];
        const isOpen = !!expanded[seg.id];
        return <article key={seg.id} className={`life-seg ${seg.open ? 'is-open' : ''}`}>
          <div className="life-seg-head">
            <time className="life-seg-time">
              {seg.deviceOnly ? '设备线索 · ' + fmtTime(seg.deviceEvents?.[0]?.observedAt || seg.start, activeDay)
                : fmtTime(seg.start, activeDay) + ' – ' + (seg.open ? '进行中' : fmtTime(seg.end, activeDay))}
              {seg.durationMinutes > 0 && !seg.open ? <small>（{seg.durationMinutes} 分钟）</small> : null}
            </time>
            <div className="life-seg-tags">
              {seg.uncertain && <span className="life-tag">待确认</span>}
              {seg.userEdited && <span className="life-tag">已修改</span>}
              {(seg.sources || []).map(src => <span key={src} className="life-tag">{src === 'local' ? (seg.basis?.images ? '本机识图' : seg.basis?.windows ? '窗口线索' : '本机') : src === 'veglia' ? '多设备应用事件' : '口述'}</span>)}
            </div>
          </div>
          <p className="life-seg-text">{seg.text}</p>
          {!!seg.basis?.labels?.length && <p className="life-meta">{seg.basis.labels.join(' · ')}</p>}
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
            {seg.basis?.windows > 0 && <span>这段时间有 {seg.basis.windows} 次窗口采样，记录到 {seg.basis.switches} 次窗口或页面类别变化，已识图 {seg.basis.images} 张。</span>}
            {seg.basis?.visual?.map((v, i) => <span key={i}>{fmtTime(v.at, activeDay)}　{v.topic}{v.actions?.length ? ' · ' + v.actions.join('、') : ''}</span>)}
            {seg.basis?.devices && <span>其他设备只提供应用活动，未读取远程画面。</span>}
            {!!seg.deviceEvents?.length && <div><strong>应用线索</strong>{seg.deviceEvents.map((e, i) =>
              <span key={i} className="life-detail-chip">{fmtTime(e.observedAt || e.start, activeDay)} {e.localApp || e.topic} {e.localSubject}</span>)}</div>}
            {!seg.deviceOnly && (seg.spans || []).length > 0 && <div><strong>设备时段：</strong>{seg.spans.filter(sp => ['local', 'voice'].includes(sp.device)).map((sp, i) => <span key={i} className="life-detail-chip">{sp.device === 'local' ? '本机' : '口述'} {fmtTime(sp.start, activeDay)}–{fmtTime(sp.end, activeDay)}</span>)}</div>}
            {(seg.interludes || []).length > 0 && <div><strong>插曲：</strong>{seg.interludes.map((it, i) => <span key={i} className="life-detail-chip">{it.topic} {fmtTime(it.start, activeDay)}–{fmtTime(it.end, activeDay)}</span>)}</div>}
            {(seg.companions || []).length > 0 && <div><strong>伴随播放：</strong>{seg.companions.map((cp, i) => <span key={i} className="life-detail-chip">{fmtTime(cp.start, activeDay)}–{fmtTime(cp.end, activeDay)}</span>)}</div>}
          </div>}
        </article>;
        });
        if (raw) return cards;
        const start = fmtTime(group.start, activeDay), end = group.open ? '进行中' : fmtTime(group.end, activeDay);
        return <article key={key} className={'life-seg life-review ' + group.kind}>
          <button type="button" className="life-review-toggle" aria-expanded={opened}
            onClick={() => setExpanded(e => ({ ...e, [key]: !e[key] }))}>
            <span className="life-seg-head">
              <span className="life-seg-time">{start}{start !== end && ' – ' + end}</span>
              <span className="life-meta">{group.kind === 'inference' ? 'AI 推测 · 待确认' : group.kind === 'apps' ? '应用线索' : group.kind === 'personal' ? '个人记录' : '自动整理'} · {group.count} 条 {opened ? '收起' : '展开'}</span>
            </span>
            <span className="life-seg-text">{group.text}</span>
            {group.detail && <span className="life-meta">{group.detail}</span>}
            {group.feeling && <span className="life-seg-feeling">我的感受：{group.feeling}</span>}
          </button>
          {cards}
        </article>;
      })}
    </div>

    <details className="life-sources-panel">
      <summary>记录与隐私、AI 判断、多设备与睡眠同步</summary>
      <div className="life-sources-grid">
        <div className="life-source-row">
          <span>主 API 整段判断</span>
          <span className="life-meta">{!inference.enabled ? '已关闭' : !inference.available ? '订阅模式下仅本机记录' : capture.paused ? '已暂停' : '按需整理 · 最多每 10 分钟一次'}</span>
          <Button className="secondary" onClick={() => act({ action: 'activityInference', enabled: !inference.enabled }, inference.enabled ? '已关闭整段判断' : '已允许发送匿名活动线索')}>{inference.enabled ? '关闭' : '允许发送脱敏线索'}</Button>
        </div>
        <p className="life-meta">仅在 API Key 模式下发送活动和设备类别、相对时间、切换、播放与识图标记。不会发送应用名、标题、画面、聊天、感受或修改原文。请求可能产生费用。</p>
        {(capture.excludedApps || []).map(app => <div className="life-source-row" key={app}>
          <span>已排除 {app}</span>
          <Button className="secondary" onClick={() => act({ action: 'restoreApp', app }, '已恢复记录 ' + app)}>恢复记录</Button>
        </div>)}
        <div className="life-source-row">
          <span>多设备活动（Veglia）</span>
          <span className="life-meta">{sourceStatusText(sourceStatus.activity, false)}</span>
          <Button className="secondary" onClick={() => act({ action: 'retrySource', target: 'activity', day: activeDay }, '已重试同步活动')}><RefreshCw size={13}/>重试</Button>
        </div>
        <div className="life-source-row">
          <span>睡眠记录（华为运动健康）</span>
          <span className="life-meta">{sourceStatusText(sourceStatus.sleep, true)}</span>
          <Button className="secondary" onClick={() => act({ action: 'retrySource', target: 'sleep', day: activeDay }, '已重试同步睡眠')}><RefreshCw size={13}/>重试</Button>
        </div>
        <p className="life-meta">本机按需截取前台窗口，使用 Ollama <code>{vision.model || 'qwen3-vl:4b-instruct'}</code> 识图后删除加密图片。切换时截图至少间隔 45 秒，稳定使用时约 3 分钟一次。手机和其他电脑只读取应用事件。本机保留应用名和能辨认的项目或作品名，自动提取的名称不交给整段判断。</p>
      </div>
    </details>

    {dialog?.kind === 'exclude' && <Dialog title={`排除整个 ${dialog.app}？`} onClose={() => setDialog(null)}>
      <p>这个应用的所有窗口都会停止截图和内容识别。浏览器的所有标签页也会一并排除。可在下方“记录与隐私”中恢复。</p>
      <div className="actions">
        <Button className="secondary" onClick={() => setDialog(null)}>取消</Button>
        <Button className="primary" onClick={async () => { await act({ action: 'excludeApp', app: dialog.app }, '已排除 ' + dialog.app); setDialog(null); }}>确认排除</Button>
      </div>
    </Dialog>}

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
