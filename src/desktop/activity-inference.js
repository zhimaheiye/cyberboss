const { createHash } = require('node:crypto');
const { assertCurrent } = require('./data-files');
const { clueFor } = require('./activity-clues');

const MINUTE = 60_000;
const prompt = [
  '根据相邻活动块的匿名观察，辨认一段连贯的日常活动。每块按顺序编号，从0开始。每条观察有相对秒数、类别、设备类别、播放、切换、是否识图、是否看见共看、影视线索。',
  '输出 JSON {"groups":[{"first":0,"last":1,"text":"一句中文描述"}]}，下标含两端。可只选一块，最多三组。没有值得补充的判断返回 {"groups":[]}。',
  '按目的归组，保留不相关的转场。观察回到原页面、来回切换、播放与互动的同时性。频繁切换本身不能证明在娱乐；开发工具与教程之间切换可能在对照资料。',
  '仅当角色互动与视频页面反复交替且有视频播放线索（videoPlaying）或明确共看（together）时，可说可能在和角色一起看视频。playing 也可能是背景音乐。有影视证据才能说电影。普通聊天不能推为角色，不把播放等同于观看。',
  '每句不超过55字，写出推断及依据，避免罗列。禁止具体名称、账号、内容原文、心情、效率、臆测回复或完成。只输出 JSON。',
].join('\n');

function eligible(s) {
  return s && !s.open && !s.userEdited && !s.feeling && !s.sources?.includes('voice') &&
    s.activity_type !== 'private' && !s.interludes?.some(i => i.activity_type === 'private') &&
    Date.parse(s.end) > Date.parse(s.start);
}

function signature(parts, through = parts.at(-1)?.end) {
  // The final segment can keep growing while the request is in flight.
  // Bind the answer to the original interval, never extend its claim.
  const cutoff = Date.parse(through);
  const before = list => list?.filter(e => Date.parse(e.start) < cutoff)
    .map(e => [e.start, Math.min(Date.parse(e.end), cutoff), e.topic, e.activity_type, e.device]);
  return createHash('sha256').update(JSON.stringify(parts.map((s, i) =>
    [s.id, s.start, i === parts.length - 1 ? Math.min(Date.parse(s.end), cutoff) : s.end,
      s.topic, s.activity_type, before(s.interludes), before(s.companions), before(s.deviceEvents)]))).digest('hex');
}

// Build a new object from a closed vocabulary. No spread of a stored row,
// local model response, correction, device ID or absolute timestamp here.
function evidence(parts, observations) {
  const base = Date.parse(parts[0].start);
  const blocks = parts.map((s, index) => {
    const start = Date.parse(s.start), end = Date.parse(s.end);
    const events = [];
    function add(at, o) {
      const c = clueFor(o);
      if (!c || !Number.isFinite(at)) return;
      events.push({ sec: Math.max(0, Math.round((at - base) / 1000)),
        label: c.label, device: c.device, playing: c.playing, switched: c.switched,
        visual: c.visual, together: c.together, film: c.film, videoPlaying: c.videoPlaying });
    }
    for (const o of observations) {
      const at = Date.parse(o.at);
      if (at >= start && at < end && o.analysis) add(at, o);
    }
    for (const ev of s.deviceEvents || []) add(Date.parse(ev.start), { device: ev.device, analysis: ev });
    if (!events.length) add(start, { device: s.sources?.includes('local') ? 'local' : 'other',
      analysis: { activity_type: s.activity_type, topic: s.topic } });
    events.sort((a,b) => a.sec - b.sec);
    const runs = [];
    for (const ev of events) {
      const last = runs.at(-1);
      if (last && !ev.switched && last.label === ev.label && last.device === ev.device && last.playing === ev.playing) {
        last.until = ev.sec;
        last.visual ||= ev.visual;
        last.videoPlaying ||= ev.videoPlaying;
        last.together ||= ev.together;
        last.film ||= ev.film;
      } else runs.push(ev);
    }
    return { index, seconds: Math.round((end - start) / 1000), events: runs.slice(-32) };
  });
  return blocks;
}

function interesting(blocks) {
  const events = blocks.flatMap(b => b.events);
  const kinds = new Set(events.map(e => e.label));
  return events.some(e => e.together) || events.filter(e => e.switched).length >= 3 ||
    (kinds.size >= 2 && events.length >= 3) || (kinds.has('角色互动') && (kinds.has('影视页面') || kinds.has('视频页面')));
}

function safeText(text, blocks) {
  if (typeof text !== 'string' || !/^[\p{Script=Han}，。、！？（）“” ]{4,80}$/u.test(text)) return '';
  const events = blocks.flatMap(b => b.events);
  const labels = events.map(e => e.label);
  if (/电影|影片|观影/.test(text) && !events.some(e => e.film)) return '';
  if (/角色/.test(text) && !labels.includes('角色互动') && !events.some(e => e.together)) return '';
  if (/一起|共同|共看|陪伴|同步看/.test(text) && !events.some(e => e.together)) {
    const pair = labels.filter(l => ['角色互动', '视频页面', '影视页面'].includes(l)).map(l => l === '角色互动');
    if (!events.some(e => e.videoPlaying) || pair.filter((v,i) => i && pair[i-1] !== v).length < 2) return '';
  }
  if (/娱乐|玩耍|消遣|休闲/.test(text) && !labels.some(l => ['角色互动','游戏','视频页面','影视页面','娱乐','音乐'].includes(l))) return '';
  return text.trim();
}

class ActivityInference {
  constructor(app) {
    this.app = app;
    this.log = app.lifeLog;
    this.state = 'idle';
    this.nextAt = 0;
    this.checked = new Set();
  }
  start() {
    this.timer = setInterval(() => this.tick().catch(() => this.defer()), MINUTE);
  }
  stop() { clearInterval(this.timer); this.cancel(); }
  cancel() {
    this.controller?.abort();
    this.state = 'idle';
  }
  defer() {
    this.state = 'retry';
    this.nextAt = Date.now() + 15 * MINUTE;
    this.app.changed();
  }
  view() {
    return { enabled: this.log.sourcesConfig.activityInference === true,
      available: this.app.store.data.mainApiMode === 'api', state: this.state };
  }
  visible(segments) {
    const result = [];
    for (let i = 0; i < segments.length; i++) {
      const entry = segments[i].interpretation;
      if (!entry || !Number.isInteger(entry.count) || entry.count < 1 || entry.count > 12) continue;
      const parts = segments.slice(i, i + entry.count);
      if (parts.length !== entry.count || !parts.every(eligible) || !Number.isFinite(Date.parse(entry.through)) ||
          entry.key !== signature(parts, entry.through)) continue;
      result.push({ first: parts[0].id, last: parts.at(-1).id, count: parts.length,
        start: parts[0].start, end: entry.through, text: entry.text });
      i += entry.count - 1;
    }
    return result;
  }
  candidate() {
    const now = Date.now(), cutoff = now - 90 * MINUTE;
    const recent = this.log.segments.filter(s => Date.parse(s.end) >= cutoff && Date.parse(s.start) <= now);
    const covered = new Set();
    for (const group of this.visible(recent)) {
      const i = recent.findIndex(s => s.id === group.first);
      if (Date.parse(recent[i + group.count - 1].end) - Date.parse(group.end) >= 5 * MINUTE) continue;
      for (const s of recent.slice(i, i + group.count)) covered.add(s.id);
    }
    const excluded = this.log.getExcludedApps();
    const observations = this.log.readObservations().filter(o => Date.parse(o.at) >= cutoff &&
      !excluded.includes(o.process) && !this.log.isTombstoned(o.at));
    const parts = [];
    for (let i = recent.length - 1; i >= -1; i--) {
      const s = recent[i];
      const valid = eligible(s) && !covered.has(s.id);
      if (parts.length && (!valid || parts.length >= 12 || s.lifeDay !== parts[0].lifeDay ||
          Date.parse(parts[0].start) - Date.parse(s.end) > 90_000 ||
          Date.parse(parts.at(-1).end) - Date.parse(s.start) > 30 * MINUTE)) {
        const key = signature(parts);
        if (!this.checked.has(key) && Date.parse(parts.at(-1).end) - Date.parse(parts[0].start) >= 2 * MINUTE) {
          const blocks = evidence(parts, observations);
          if (interesting(blocks)) return { parts, blocks, key, through: parts.at(-1).end };
        }
        parts.length = 0;
      }
      if (valid) parts.unshift(s);
    }
    return null;
  }
  async tick() {
    const app = this.app, log = this.log;
    if (this.controller || app.stopped || app.activityCapture.paused || Date.now() < this.nextAt ||
        !this.view().enabled || !this.view().available || app.agent.main.active || app.agent.mainChat.active) return;
    const config = app.mainApi.config();
    if (config.mode !== 'api' || !config.model || !config.endpoint) return;
    const batch = this.candidate();
    if (!batch) return;
    for (const file of [log.sourcesFile, log.obsFile, log.segmentsFile]) assertCurrent(file);
    const ctrl = this.controller = new AbortController();
    this.state = 'processing';
    this.nextAt = Date.now() + 10 * MINUTE;
    app.changed();
    try {
      const { message } = await app.mainApi.complete([
        { role: 'system', content: prompt },
        { role: 'user', content: JSON.stringify(batch.blocks) },
      ], [], { ...config, maxTokens: Math.min(config.maxTokens, 800) }, ctrl.signal);
      if (ctrl.signal.aborted || app.stopped || app.activityCapture.paused || !this.view().enabled) return;
      this.state = 'idle';
      const data = JSON.parse(String(message.content || '').trim().replace(/^```(?:json)?\s*|\s*```$/gi, ''));
      if (!Array.isArray(data.groups)) throw new Error('invalid response');
      // A late response cannot move to another interval or overwrite edits.
      const index = log.segments.findIndex(s => s.id === batch.parts[0].id);
      const parts = log.segments.slice(index, index + batch.parts.length);
      if (index < 0 || !parts.every(eligible) || signature(parts, batch.through) !== batch.key ||
          app.mainApi.config().version !== config.version) return;
      for (const file of [log.sourcesFile, log.obsFile, log.segmentsFile]) assertCurrent(file);
      let lastEnd = -1;
      const next = log.segments.slice();
      for (const group of data.groups.slice(0,3)) {
        const { first, last } = group || {};
        if (!Number.isInteger(first) || !Number.isInteger(last) || first <= lastEnd || last < first || last >= parts.length) continue;
        const blocks = batch.blocks.slice(first, last+1);
        const text = safeText(group.text, blocks);
        if (!text || !interesting(blocks)) continue;
        const subset = parts.slice(first, last+1);
        const through = last === parts.length - 1 ? batch.through : subset.at(-1).end;
        next[index+first] = { ...parts[first], interpretation: { key: signature(subset, through), through, count: subset.length, text } };
        lastEnd = last;
      }
      if (lastEnd >= 0) {
        require('./store').writeJson(log.segmentsFile, next);
        log.segments = next;
        log.bumpRevision();
      }
      if (this.checked.size >= 100) this.checked.clear();
      this.checked.add(batch.key);
    } catch {
      if (!ctrl.signal.aborted) this.defer();
    } finally {
      this.controller = null;
      app.changed();
    }
  }
}

module.exports = { ActivityInference };
