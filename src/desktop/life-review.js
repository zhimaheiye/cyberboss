const { shortName } = require('./activity-names');

const MINUTE = 60_000;
const generic = /^(?:使用(?:手机|电脑|其他电脑|其他设备|隐私应用)|隐私应用|进行活动)[。]?$/;
const appOnly = /^(?:使用.+(?:工具|应用|页面)|浏览(?:网页|影视页面|视频页面)|用手机打开.+|在另一台电脑使用.+)。?$/;
const background = /^(?:explorer|shellexperiencehost|startmenuexperiencehost|searchhost|systemui|com\.android\.systemui|系统桌面|桌面|启动器|系统界面|锁屏|主屏幕)$/i;

function add(map, text, at, weight = 1, last = at) {
  if (typeof text !== 'string' || !text || !Number.isFinite(at)) return;
  const item = map.get(text);
  if (item) {
    item.weight += weight;
    item.at = Math.min(item.at, at);
    item.last = Math.max(item.last, last);
  } else map.set(text, { text, at, last, weight });
}

function top(map, limit) {
  return [...map.values()].sort((a, b) => b.weight - a.weight || a.at - b.at)
    .slice(0, limit).sort((a, b) => a.at - b.at).map(item => item.text);
}

// Build read-only evidence from all observations, including images processed
// after the first window sample and remote events attached to a local segment.
function clues(seg, samples, local) {
  const topics = new Map(), apps = new Map(), subjects = new Set(), steps = new Map();
  const start = Date.parse(seg.start);
  function app(name, at, device = '') {
    if (name && !background.test(name)) add(apps, device + name, at);
  }
  function topic(text, at, subject, weight = 1) {
    if (subject) subjects.add(subject);
    if (!text || (generic.test(text) && !subject)) return;
    const label = subject && (generic.test(text) || appOnly.test(text)) ? subject
      : subject && !text.includes(subject) ? subject + ' · ' + text : text;
    add(topics, label, at, weight);
  }
  for (const { ms, observation: o } of samples) {
    const a = o.analysis || {};
    if (a.activity_type === 'private' || a.interaction === 'none') continue;
    const subject = local && (shortName(o.localSubject) || shortName(a.localSubject));
    const name = local && shortName(o.process);
    if (subject) subjects.add(subject);
    if (name) app(name, ms);
    if (o.visionAt && a.topic && !generic.test(a.topic) && !appOnly.test(a.topic)) {
      topic(a.topic, ms, subject, a.uncertainty === 'high' ? 1 : 3);
      if (local && Array.isArray(a.actions)) {
        for (const action of a.actions) {
          if (typeof action === 'string' && action.length >= 4 && !a.topic.includes(action) &&
            !/^(?:点击|滚动|切换窗口|滑动)/.test(action)) add(steps, action, ms);
        }
      }
    } else if (subject) topic(a.topic || '前台窗口', ms, subject);
    else if (a.topic && !generic.test(a.topic) && (!name || ['角色互动', '视频页面', '影视页面', '学习', '写作', '阅读'].includes(o.page))) app(a.topic, ms);
  }
  if (!samples.length && seg.sources?.includes('local')) {
    if (appOnly.test(seg.topic)) app(seg.topic, start);
    else topic(seg.topic || seg.text, start);
  }
  for (const it of seg.interludes || []) {
    if (it.activity_type === 'private' || generic.test(it.topic)) continue;
    if (appOnly.test(it.topic)) app(it.topic, Date.parse(it.start));
    else if (!samples.length) topic(it.topic, Date.parse(it.start));
  }
  const events = seg.deviceEvents?.length ? seg.deviceEvents : seg.sources?.includes('veglia') ? [seg] : [];
  for (const event of events) {
    if (event.activity_type === 'private') continue;
    const name = local && shortName(event.localApp);
    const subject = local && shortName(event.localSubject);
    const at = Date.parse(event.observedAt || event.start) || start;
    if (name) app(name, at, event.device === 'phone' || /^(?:用手机|使用手机)/.test(event.topic) ? '手机 · ' : '其他电脑 · ');
    else if (!generic.test(event.topic)) app(event.topic, at);
    if (subject) topic(event.topic, at, subject);
  }
  if (seg.companions?.length) add(apps, '有媒体播放', start);
  return { topics, apps, subjects, steps };
}

function compatible(group, next, start) {
  if (!group || start - group.end > 8 * MINUTE) return false;
  if (!group.deviceOnly && !next.topics.size && !next.apps.size) return false;
  if (!group.topics.size && !group.apps.size && next.topics.size) return false;
  const sameSubject = [...next.subjects].some(s => group.subjects.has(s));
  if (next.subjects.size && group.subjects.size && !sameSubject) return false;
  if (sameSubject || [...next.topics.keys()].some(t => group.topics.has(t))) return true;
  // Keep adjacent switches together, but don't make a whole day one paragraph.
  if (start - group.start >= 45 * MINUTE) return false;
  if (!next.topics.size) return !group.topics.size || start - group.lastTopicEnd <= 2 * MINUTE;
  if (!group.topics.size) return start - group.start <= 2 * MINUTE;
  if (start - group.lastTopicEnd > 3 * MINUTE || group.topics.size >= 3) return false;
  return [...next.apps.keys()].some(a => group.apps.has(a));
}

function describe(group) {
  // A project name repeated at every window sample should never displace a
  // more informative, less frequent description of work in that project.
  const candidates = new Map(group.topics);
  for (const name of group.subjects) {
    if ([...candidates.keys()].some(t => t !== name && t.includes(name))) candidates.delete(name);
  }
  const topics = top(candidates, 3);
  const steps = top(group.steps, 4).filter(step => !topics.some(t => t.includes(step) || step.includes(t)));
  const apps = top(group.apps, 4).filter(a => !topics.some(t => t.includes(a)));
  const subject = group.subjects.size === 1 ? [...group.subjects][0] : '';
  const text = topics.length ? topics.map((t, i) => i && subject && topics[0].startsWith(subject + ' · ') &&
    t.startsWith(subject + ' · ') ? t.slice(subject.length + 3) : t).join(' → ') : apps.join('、');
  const times = [...group.apps.values(), ...group.topics.values()];
  const points = group.deviceOnly && times.length;
  return {
    first: group.first, count: group.count,
    start: new Date(points ? Math.min(...times.map(t => t.at)) : group.start).toISOString(),
    end: new Date(points ? Math.max(...times.map(t => t.last)) : group.end).toISOString(),
    kind: topics.length ? 'activity' : apps.length ? 'apps' : 'quiet',
    text, detail: topics.length ? [...steps.slice(0, topics.length === 1 ? 2 : 0), ...apps.slice(0, 3)].join(' · ') : '',
  };
}

// Each row covers consecutive original IDs. Never merge, retime, or delete
// evidence here. A gap between observations is not measured activity time.
function lifeReview(segments, samplesById, interpretations, local) {
  const rows = [], inferred = new Map(interpretations.map(g => [g.first, g]));
  let group;
  function finish() {
    if (group) rows.push(describe(group));
    group = null;
  }
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i], ai = inferred.get(seg.id);
    if (seg.open || seg.userEdited || seg.feeling || seg.sources?.includes('voice')) {
      finish();
      const point = seg.deviceOnly && (seg.deviceEvents?.[0]?.observedAt || seg.start);
      rows.push({ kind: 'personal', first: seg.id, count: 1, start: point || seg.start, end: point || seg.end,
        text: seg.text, feeling: seg.feeling, open: seg.open, detail: seg.userEdited ? '' : seg.basis?.labels?.slice(0, 3).join(' · ') });
      continue;
    }
    if (ai) {
      finish();
      const labels = segments.slice(i, i + ai.count).flatMap(s => s.basis?.labels || []);
      rows.push({ ...ai, kind: 'inference', detail: [...new Set(labels)].slice(0, 4).join(' · ') });
      i += ai.count - 1;
      continue;
    }
    const start = Date.parse(seg.start), end = Date.parse(seg.end) || start;
    if (seg.activity_type === 'private') {
      finish();
      rows.push({ kind: 'quiet', first: seg.id, count: 1, start: seg.start, end: seg.end });
      continue;
    }
    const next = clues(seg, samplesById.get(seg.id) || [], local);
    if (!compatible(group, next, start)) {
      finish();
      group = { first: seg.id, count: 0, start, end, lastTopicEnd: 0, deviceOnly: true,
        topics: new Map(), apps: new Map(), steps: new Map(), subjects: new Set() };
    }
    group.count++;
    group.deviceOnly &&= seg.deviceOnly;
    group.end = Math.max(group.end, end);
    if (next.topics.size) group.lastTopicEnd = end;
    for (const s of next.subjects) group.subjects.add(s);
    for (const key of ['topics', 'apps', 'steps']) {
      for (const item of next[key].values()) add(group[key], item.text, item.at, item.weight, item.last);
    }
  }
  finish();
  return rows;
}

module.exports = { lifeReview };
