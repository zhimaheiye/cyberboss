const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { writeJson } = require('./store');
const { lifeReview } = require('./life-review');
const { shortName } = require('./activity-names');

const TIMEZONE = 'Asia/Shanghai';
const MAX_IDLE_GAP_MS = 5 * 60 * 1000;
const MAX_INTERLUDE_MS = 10 * 60 * 1000;
const LIFE_DAY_LOOKBACK_MS = 36 * 60 * 60 * 1000;
const DEFAULT_SAMPLE_SPAN_MS = 60 * 1000;

const localDayFmt = new Intl.DateTimeFormat('en-CA', {
  timeZone: TIMEZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

function localDateKey(ts) {
  const ms = typeof ts === 'number' ? ts : Date.parse(ts);
  if (!Number.isFinite(ms)) return localDayFmt.format(Date.now());
  return localDayFmt.format(ms);
}

function dayStartMs(dateKey) {
  return Date.parse(`${dateKey}T00:00:00+08:00`);
}

function readJsonSafe(file, fallback) {
  if (!fs.existsSync(file)) return fallback;
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  require('./data-files').validate('life/' + path.basename(file),data);
  return data;
}

function cleanText(value, limit = 300) {
  return String(value ?? '').trim().slice(0, limit);
}

function toMs(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function unionDuration(spans) {
  if (!Array.isArray(spans) || !spans.length) return 0;
  const sorted = spans
    .map(s => [toMs(s.start), toMs(s.end)])
    .filter(([a, b]) => a !== null && b !== null && b > a)
    .sort((x, y) => x[0] - y[0]);
  if (!sorted.length) return 0;
  let total = 0;
  let [curS, curE] = sorted[0];
  for (let i = 1; i < sorted.length; i++) {
    const [s, e] = sorted[i];
    if (s <= curE) curE = Math.max(curE, e);
    else { total += curE - curS; curS = s; curE = e; }
  }
  return total + (curE - curS);
}

function overlapMs(aStart, aEnd, bStart, bEnd) {
  const s = Math.max(aStart, bStart);
  const e = Math.min(aEnd, bEnd);
  return e > s ? e - s : 0;
}

function similarTopic(a, b) {
  if (!a || !b) return false;
  if (a.activity_type === b.activity_type) return true;
  const ta = String(a.topic || '');
  const tb = String(b.topic || '');
  if (!ta || !tb) return false;
  if (ta === tb || ta.includes(tb) || tb.includes(ta)) return true;
  let shared = 0;
  const setA = new Set(ta.replace(/\s+/g, '').split(''));
  for (const ch of new Set(tb.replace(/\s+/g, '').split(''))) {
    if (setA.has(ch)) shared++;
  }
  return shared >= Math.min(3, Math.ceil(Math.min(setA.size, tb.length) * 0.6));
}

function templateText(activityType, topic, interludes, companions) {
  if (activityType === 'media' && (!topic || topic === '视频播放' || topic === '媒体播放')) {
    return '有媒体在播放，未观察到其他操作。';
  }
  if (activityType === 'private') {
    return '使用了隐私应用。';
  }
  let base = topic ? (/^(用手机|在|使用|浏览)/.test(topic) ? topic : `在${topic}`) : `进行了${activityType || '活动'}`;
  if (interludes && interludes.length) {
    const labels = [...new Set(interludes.map(i => i.topic || i.activity_type).filter(Boolean))].slice(0, 2);
    if (labels.length) base += `，中间${labels.join('、')}`;
  }
  if (companions && companions.length) {
    base += '，旁边有媒体播放';
  }
  return base.endsWith('。') ? base : `${base}。`;
}

function keywordScore(seg, ex) {
  const textA = `${seg.activity_type || ''} ${seg.topic || ''} ${seg.text || ''}`;
  const textB = `${ex.context?.activity_type || ''} ${ex.context?.topic || ''} ${ex.before || ''}`;
  const charsA = new Set(textA.replace(/[\s，。、；：！？,.]/g, '').split(''));
  const charsB = new Set(textB.replace(/[\s，。、；：！？,.]/g, '').split(''));
  let score = 0;
  if (seg.activity_type && seg.activity_type === ex.context?.activity_type) score += 5;
  for (const ch of charsA) if (charsB.has(ch)) score++;
  return score;
}

class LifeLog {
  constructor(app, dir) {
    this.app = app;
    this.dir = path.join(dir, 'life');
    fs.mkdirSync(this.dir, { recursive: true });
    this.segmentsFile = path.join(this.dir, 'segments.json');
    this.obsFile = path.join(this.dir, 'observations.jsonl');
    this.plansFile = path.join(this.dir, 'plans.json');
    this.sleepFile = path.join(this.dir, 'sleep.json');
    this.examplesFile = path.join(this.dir, 'examples.json');
    this.sourcesFile = path.join(this.dir, 'sources.json');
    this.undoFile = path.join(this.dir, 'undo.json');
    this.tombstonesFile = path.join(this.dir, 'tombstones.json');

    this.segments = readJsonSafe(this.segmentsFile, []);
    this.plans = readJsonSafe(this.plansFile, []);
    this.sleepRecords = readJsonSafe(this.sleepFile, []);
    this.examples = readJsonSafe(this.examplesFile, []);
    this.sourcesConfig = readJsonSafe(this.sourcesFile, { excludedApps: [] });
    this.undoEntries = readJsonSafe(this.undoFile, []);
    const editFile = path.join(this.dir,'external-edit.json');
    this.externalEditAt = fs.existsSync(editFile) ? JSON.parse(fs.readFileSync(editFile,'utf8')).at : 0;
    this.tombstones = readJsonSafe(this.tombstonesFile, []);
    this.processedMessages = new Set();
    this._obsCache = null;
  }

  saveSegments() { writeJson(this.segmentsFile, this.segments); }
  savePlans() { writeJson(this.plansFile, this.plans); }
  saveSleep() { writeJson(this.sleepFile, this.sleepRecords); }
  saveExamples() { writeJson(this.examplesFile, this.examples); }
  saveSourcesConfig() { writeJson(this.sourcesFile, this.sourcesConfig); }
  saveUndo() {
    if (this.undoEntries.length > 80) this.undoEntries = this.undoEntries.slice(-80);
    writeJson(this.undoFile, this.undoEntries);
  }
  saveTombstones() {
    if (this.tombstones.length > 300) this.tombstones = this.tombstones.slice(-300);
    writeJson(this.tombstonesFile, this.tombstones);
  }

  getExcludedApps() {
    return Array.isArray(this.sourcesConfig.excludedApps) ? this.sourcesConfig.excludedApps : [];
  }

  excludeApp(name) {
    const clean = String(name || '').trim().replace(/\.exe$/i, '').toLowerCase();
    if (!clean) throw new Error('请填写要排除的应用进程名');
    const list = this.getExcludedApps();
    if (!list.includes(clean)) {
      this.sourcesConfig.excludedApps = [...list, clean];
      this.saveSourcesConfig();
    }
    return this.sourcesConfig.excludedApps;
  }

  removeExcludedApp(name) {
    const clean = String(name || '').trim().replace(/\.exe$/i, '').toLowerCase();
    this.sourcesConfig.excludedApps = this.getExcludedApps().filter(item => item !== clean);
    this.saveSourcesConfig();
    return this.sourcesConfig.excludedApps;
  }

  readObservations() {
    if (this._obsCache) return this._obsCache;
    const list = [];
    if (fs.existsSync(this.obsFile)) {
      const lines = fs.readFileSync(this.obsFile, 'utf8').split(/\r?\n/);
      for (const line of lines) {
        if (!line.trim()) continue;
        list.push(JSON.parse(line));
      }
    }
    this._obsCache = list;
    return list;
  }

  rewriteObservations(list) {
    const { assertCurrent, written } = require('./data-files');
    assertCurrent(this.obsFile);
    const content = list.map(o => JSON.stringify(o)).join('\n') + (list.length ? '\n' : '');
    const tmp = `${this.obsFile}.${crypto.randomUUID()}.tmp`;
    try {
      fs.writeFileSync(tmp, content, { mode:0o600, flag:'wx' });
      assertCurrent(this.obsFile);
      fs.renameSync(tmp, this.obsFile);
      written(this.obsFile);
      this._obsCache = list;
    } finally { fs.rmSync(tmp,{force:true}); }
  }

  appendObservation(partial) {
    const { assertCurrent, written } = require('./data-files');
    assertCurrent(this.obsFile);
    const list = this.readObservations();
    const obs = {
      id: crypto.randomUUID(),
      at: partial.at || new Date().toISOString(),
      endAt: partial.endAt || null,
      kind: partial.kind || 'sample',
      process: partial.process || '',
      ...(partial.localSubject ? { localSubject: partial.localSubject } : {}),
      page: partial.page || '',
      switched: !!partial.switched,
      device: partial.device || 'local',
      private: !!partial.private,
      idleMs: Number(partial.idleMs) || 0,
      media: Array.isArray(partial.media) ? partial.media : [],
      status: partial.status || 'pending-vision',
      frameFile: partial.frameFile || null,
      frameHash: partial.frameHash || null,
      analysis: partial.analysis || null,
      gap: partial.gap || null,
    };
    list.push(obs);
    if (list.length > 20000) list.splice(0, list.length - 20000);
    try {
      fs.appendFileSync(this.obsFile, JSON.stringify(obs) + '\n', 'utf8');
      written(this.obsFile);
    } catch (error) {
      this._obsCache = null;
      throw error;
    }
    return obs;
  }

  updateObservation(id, patch) {
    const list = this.readObservations();
    const idx = list.findIndex(o => o.id === id);
    if (idx === -1) return null;
    list[idx] = { ...list[idx], ...patch };
    this.rewriteObservations(list);
    return list[idx];
  }

  deleteObservation(id) {
    const list = this.readObservations();
    const next = list.filter(o => o.id !== id);
    if (next.length !== list.length) this.rewriteObservations(next);
  }

  pendingVisionStats() {
    const list = this.readObservations();
    const pending = list.filter(o => o.status === 'pending-vision' && o.frameFile);
    const oldest = pending.length ? pending[0].at : null;
    return { count: pending.length, oldestAt: oldest };
  }

  nextPendingVisionObservation() {
    const list = this.readObservations();
    return list.find(o => o.status === 'pending-vision' && o.frameFile) || null;
  }

  isTombstoned(tsMs, kind = 'activity') {
    const ms = toMs(tsMs);
    if (ms === null) return false;
    return this.tombstones.some(t => {
      if (t.kind && t.kind !== kind && t.kind !== 'all') return false;
      const s = toMs(t.start);
      const e = toMs(t.end);
      return s !== null && e !== null && ms >= s && ms <= e;
    });
  }

  hasSleepTombstone(sourceId, start, end) {
    const s = toMs(start);
    const e = toMs(end);
    return this.tombstones.some(t => {
      if (t.kind !== 'sleep') return false;
      if (sourceId && t.sourceId && t.sourceId === sourceId) return true;
      const ts = toMs(t.start);
      const te = toMs(t.end);
      return s !== null && e !== null && ts !== null && te !== null && overlapMs(s, e, ts, te) > 0;
    });
  }

  // ---- Life day calculation (wake-up to next main sleep end) ----

  effectiveKind(s) {
    if (!s) return 'unknown';
    if (s.kind === 'main' || s.kind === 'nap') return s.kind;
    const startMs = toMs(s.start);
    const endMs = toMs(s.end);
    const minutes = Number.isFinite(Number(s.asleepMinutes))
      ? Number(s.asleepMinutes)
      : (startMs !== null && endMs !== null && endMs > startMs ? (endMs - startMs) / 60000 : 0);
    return minutes >= 180 ? 'main' : 'nap';
  }

  mainSleepsSorted() {
    return this.sleepRecords
      .filter(s => this.effectiveKind(s) === 'main' && !s.removed && toMs(s.end) !== null)
      .sort((a, b) => toMs(a.end) - toMs(b.end));
  }

  lifeDayOf(ts) {
    const ms = toMs(ts);
    if (ms === null) return localDateKey(Date.now());
    const mains = this.mainSleepsSorted();
    let latest = null;
    for (const s of mains) {
      const endMs = toMs(s.end);
      if (endMs <= ms) latest = s;
      else break;
    }
    if (latest) {
      const endMs = toMs(latest.end);
      if (ms - endMs <= LIFE_DAY_LOOKBACK_MS) {
        return localDateKey(endMs);
      }
    }
    return localDateKey(ms);
  }

  range(lifeDay) {
    const key = /^\d{4}-\d{2}-\d{2}$/.test(String(lifeDay || '')) ? lifeDay : this.lifeDayOf(Date.now());
    const mains = this.mainSleepsSorted();
    const startSleep = [...mains].reverse().find(s => localDateKey(s.end) === key);
    const nextSleep = startSleep ? mains.find(s => toMs(s.end) > toMs(startSleep.end)) : null;

    if (startSleep) {
      const startMs = toMs(startSleep.end);
      if (nextSleep) {
        return {
          lifeDay: key,
          start: new Date(startMs).toISOString(),
          end: new Date(toMs(nextSleep.end)).toISOString(),
          pending: false,
          ongoing: false,
          hasWakeBoundary: true,
        };
      }
      return {
        lifeDay: key,
        start: new Date(startMs).toISOString(),
        end: new Date(Math.max(Date.now(), startMs)).toISOString(),
        pending: false,
        ongoing: true,
        hasWakeBoundary: true,
      };
    }

    const calStart = dayStartMs(key);
    return {
      lifeDay: key,
      start: new Date(calStart).toISOString(),
      end: new Date(calStart + 24 * 60 * 60 * 1000).toISOString(),
      pending: true,
      ongoing: false,
      hasWakeBoundary: false,
    };
  }

  // ---- Dynamic segmentation ----

  resegment(fromTs = 0) {
    let minTs = Math.max(0, (toMs(fromTs) || 0) - 2 * 60 * 60 * 1000);
    const preserved = [];
    const oldCandidates = [];
    for (const seg of this.segments) {
      const segEnd = toMs(seg.end) ?? Date.now();
      const locked = seg.userEdited || seg.feeling || seg.open || !seg.sources?.includes('local');
      if (locked || segEnd < minTs) {
        preserved.push(seg);
      } else {
        oldCandidates.push(seg);
        minTs = Math.min(minTs, toMs(seg.start) ?? minTs);
      }
    }

    const obs = this.readObservations()
      .filter(o => o.analysis && (toMs(o.at) || 0) >= minTs && !this.isTombstoned(o.at))
      .sort((a, b) => toMs(a.at) - toMs(b.at));

    const generated = [];
    let current = null;
    let lastIdleAt = null;
    let lastActiveMs = 0;

    const closeCurrent = () => {
      if (!current) return;
      generated.push(current);
      if (current.hasPendingInterlude) generated.push(current.hasPendingInterlude);
      current = null;
    };

    for (const o of obs) {
      const sMs = toMs(o.at);
      const eMs = Math.max(sMs + (o.page ? 15_000 : DEFAULT_SAMPLE_SPAN_MS), toMs(o.endAt) || 0);
      const a = o.analysis;

      if (a.activity_type === 'idle' || a.activity_type === 'locked' || (a.interaction === 'none' && !a.media_playing)) {
        if (a.activity_type === 'locked' || a.activity_type === 'idle') closeCurrent();
        if (lastIdleAt === null) lastIdleAt = sMs;
        if (current && sMs - lastActiveMs >= MAX_IDLE_GAP_MS) {
          closeCurrent();
        }
        continue;
      }

      lastIdleAt = null;
      lastActiveMs = eMs;

      // Skip times already covered by user-edited segments.
      if (preserved.some(p => {
        if (!p.userEdited && !p.feeling) return false;
        const ps = toMs(p.start);
        const pe = toMs(p.end);
        return ps !== null && pe !== null && overlapMs(sMs, eMs, ps, pe) > 0;
      })) {
        closeCurrent();
        continue;
      }

      const span = { device: o.device || 'local', start: new Date(sMs).toISOString(), end: new Date(eMs).toISOString() };
      const hasMedia = !!a.media_playing || (Array.isArray(o.media) && o.media.length > 0);
      const isMediaOnly = a.activity_type === 'media' && a.interaction === 'passive';
      if (current && (a.activity_type === 'private') !== (current.activity_type === 'private')) closeCurrent();

      if (!current) {
        current = {
          startMs: sMs,
          endMs: eMs,
          activity_type: a.activity_type,
          topic: a.topic,
          actions: [...(a.actions || [])],
          spans: [span],
          interludes: [],
          companions: hasMedia && !isMediaOnly ? [{ start: span.start, end: span.end, kind: 'media' }] : [],
          sources: new Set([o.device === 'local' ? 'local' : 'veglia']),
          uncertain: a.uncertainty === 'high',
          hasPendingInterlude: null,
        };
        continue;
      }

      const gap = sMs - current.endMs;
      if (gap >= MAX_IDLE_GAP_MS) {
        closeCurrent();
        current = {
          startMs: sMs,
          endMs: eMs,
          activity_type: a.activity_type,
          topic: a.topic,
          actions: [...(a.actions || [])],
          spans: [span],
          interludes: [],
          companions: hasMedia && !isMediaOnly ? [{ start: span.start, end: span.end, kind: 'media' }] : [],
          sources: new Set([o.device === 'local' ? 'local' : 'veglia']),
          uncertain: a.uncertainty === 'high',
          hasPendingInterlude: null,
        };
        continue;
      }

      const matchesMain = similarTopic(current, a);
      if (matchesMain) {
        if (current.hasPendingInterlude) {
          const p = current.hasPendingInterlude;
          if (p.endMs - p.startMs <= MAX_INTERLUDE_MS) {
            current.companions.push(...p.companions);
            current.interludes.push({
              activity_type: p.activity_type,
              topic: p.topic,
              start: new Date(p.startMs).toISOString(),
              end: new Date(p.endMs).toISOString(),
            });
          } else {
            // Interlude lasted too long: split into its own segment.
            current.hasPendingInterlude = null;
            closeCurrent();
            generated.push(p);
            current = {
              startMs: sMs,
              endMs: eMs,
              activity_type: a.activity_type,
              topic: a.topic,
              actions: [...(a.actions || [])],
              spans: [span],
              interludes: [],
              companions: hasMedia && !isMediaOnly ? [{ start: span.start, end: span.end, kind: 'media' }] : [],
              sources: new Set([o.device === 'local' ? 'local' : 'veglia']),
              uncertain: a.uncertainty === 'high',
              hasPendingInterlude: null,
            };
            continue;
          }
          current.hasPendingInterlude = null;
        }
        current.endMs = Math.max(current.endMs, eMs);
        current.spans.push(span);
        current.sources.add(o.device === 'local' ? 'local' : 'veglia');
        if (hasMedia && !isMediaOnly) current.companions.push({ start: span.start, end: span.end, kind: 'media' });
      } else if (isMediaOnly) {
        current.companions.push({ start: span.start, end: span.end, kind: 'media' });
        current.endMs = Math.max(current.endMs, eMs);
      } else if (!current.hasPendingInterlude) {
        current.hasPendingInterlude = {
          startMs: sMs,
          endMs: eMs,
          activity_type: a.activity_type,
          topic: a.topic,
          actions: [...(a.actions || [])],
          spans: [span],
          interludes: [],
          companions: hasMedia ? [{ start: span.start, end: span.end, kind: 'media' }] : [],
          sources: new Set([o.device === 'local' ? 'local' : 'veglia']),
          uncertain: a.uncertainty === 'high',
          hasPendingInterlude: null,
        };
      } else if (similarTopic(current.hasPendingInterlude, a)) {
        const p = current.hasPendingInterlude;
        p.endMs = Math.max(p.endMs, eMs);
        p.spans.push(span);
        if (hasMedia) p.companions.push({ start: span.start, end: span.end, kind: 'media' });
        p.sources.add(o.device === 'local' ? 'local' : 'veglia');
        if (p.endMs - p.startMs > MAX_INTERLUDE_MS) {
          closeCurrent();
        }
      } else {
        const p = current.hasPendingInterlude;
        current.hasPendingInterlude = null;
        closeCurrent();
        if (p.endMs - p.startMs > 0) generated.push(p);
        current = {
          startMs: sMs,
          endMs: eMs,
          activity_type: a.activity_type,
          topic: a.topic,
          actions: [...(a.actions || [])],
          spans: [span],
          interludes: [],
          companions: hasMedia ? [{ start: span.start, end: span.end, kind: 'media' }] : [],
          sources: new Set([o.device === 'local' ? 'local' : 'veglia']),
          uncertain: a.uncertainty === 'high',
          hasPendingInterlude: null,
        };
      }
    }
    if (current?.hasPendingInterlude) {
      const p = current.hasPendingInterlude;
      current.hasPendingInterlude = null;
      closeCurrent();
      generated.push(p);
    } else {
      closeCurrent();
    }

    const usedOldIds = new Set();
    const rebuilt = generated.map(g => {
      // Preserve stable ID from the old segment with the largest time overlap.
      let best = null;
      let bestOv = 0;
      for (const old of oldCandidates) {
        if (usedOldIds.has(old.id)) continue;
        const ov = overlapMs(g.startMs, g.endMs, toMs(old.start) || 0, toMs(old.end) || 0);
        if (ov > bestOv) { bestOv = ov; best = old; }
      }
      if (best) usedOldIds.add(best.id);
      const genText = templateText(g.activity_type, g.topic, g.interludes, g.companions);
      const mergedSpans = mergeAdjacentSpans(g.spans);
      const startIso = new Date(g.startMs).toISOString();
      const endIso = new Date(g.endMs).toISOString();
      return {
        id: best?.id || crypto.randomUUID(),
        start: startIso,
        end: endIso,
        activity_type: g.activity_type,
        topic: g.topic,
        text: best?.userEdited ? best.text : genText,
        generatedText: genText,
        narrativeDone: false,
        ...(best?.interpretation && best.start === startIso ? { interpretation: best.interpretation } : {}),
        feeling: best?.feeling || '',
        userEdited: !!best?.userEdited,
        uncertain: !!g.uncertain,
        spans: mergedSpans,
        interludes: g.interludes,
        companions: mergeAdjacentSpans(g.companions),
        sources: Array.from(g.sources),
        lifeDay: this.lifeDayOf(g.startMs),
      };
    });

    this.segments = [...preserved, ...rebuilt].sort((a, b) => toMs(a.start) - toMs(b.start));
    // Device history arrives independently. Replay it when the local spans
    // underneath it change, including after a late frame is analysed.
    for (const old of oldCandidates) {
      if (!old.sources?.includes('veglia')) continue;
      for (const sp of old.deviceEvents || old.spans || []) {
        if (sp.device && sp.device !== 'local' && sp.device !== 'voice') this.mergeDeviceSpans(sp.device, [sp], false);
      }
    }
    this.segments.sort((a, b) => toMs(a.start) - toMs(b.start));
    this.recomputeLifeDays();
    return this.segments;
  }

  recomputeLifeDays() {
    for (const seg of this.segments) {
      seg.lifeDay = this.lifeDayOf(seg.start);
    }
    this.saveSegments();
  }

  similarExamples(seg, limit = 5) {
    return this.examples
      .map(ex => ({ ex, score: keywordScore(seg, ex) }))
      .filter(item => item.score >= 2)
      .sort((a, b) => b.score - a.score)
      .slice(0, limit)
      .map(item => item.ex);
  }

  // ---- Undo receipts ----

  createReceipt(label, snapshot) {
    const receipt = {
      id: crypto.randomUUID(),
      label,
      at: new Date().toISOString(),
      snapshot,
    };
    this.undoEntries.push(receipt);
    this.saveUndo();
    return receipt;
  }

  snapshotState() {
    return {
      segments: JSON.parse(JSON.stringify(this.segments)),
      plans: JSON.parse(JSON.stringify(this.plans)),
      sleepRecords: JSON.parse(JSON.stringify(this.sleepRecords)),
    };
  }

  undo(receiptId) {
    const idx = receiptId
      ? this.undoEntries.findIndex(r => r.id === receiptId)
      : this.undoEntries.length - 1;
    if (idx === -1) throw new Error('未找到可撤销的记录');
    if (Date.parse(this.undoEntries[idx].at) <= this.externalEditAt)
      throw new Error('这次操作之后有外部修改，无法直接恢复旧快照');
    const [receipt] = this.undoEntries.splice(idx, 1);
    this.segments = receipt.snapshot.segments || [];
    this.plans = receipt.snapshot.plans || [];
    this.sleepRecords = receipt.snapshot.sleepRecords || [];
    this.saveSegments();
    this.savePlans();
    this.saveSleep();
    this.saveUndo();
    this.bumpRevision();
    return { undone: receipt.id, label: receipt.label };
  }

  bumpRevision() {
    this.app.pageRevisions.life = (this.app.pageRevisions.life || 0) + 1;
    this.app.changed();
  }

  // ---- User editing ----

  editText(id, text) {
    const seg = this.segments.find(s => s.id === id);
    if (!seg) throw new Error('未找到该活动时段');
    const after = cleanText(text, 400);
    if (!after) throw new Error('活动描述不能为空');
    const receipt = this.createReceipt('修改活动描述', this.snapshotState());
    const before = seg.generatedText || seg.text;
    seg.text = after;
    seg.userEdited = true;
    this.saveSegments();
    if (before !== after) {
      this.examples.push({
        id: crypto.randomUUID(),
        at: new Date().toISOString(),
        context: { activity_type: seg.activity_type || '', topic: seg.topic || '' },
        before,
        after,
        kind: 'text',
      });
      if (this.examples.length > 200) this.examples = this.examples.slice(-200);
      this.saveExamples();
    }
    this.bumpRevision();
    return { segment: seg, receiptId: receipt.id };
  }

  setFeeling(id, feeling) {
    const seg = this.segments.find(s => s.id === id);
    if (!seg) throw new Error('未找到该活动时段');
    const receipt = this.createReceipt('记录感受', this.snapshotState());
    seg.feeling = cleanText(feeling, 600);
    this.saveSegments();
    this.bumpRevision();
    return { segment: seg, receiptId: receipt.id };
  }

  split(id, at) {
    const idx = this.segments.findIndex(s => s.id === id);
    if (idx === -1) throw new Error('未找到该活动时段');
    const seg = this.segments[idx];
    const startMs = toMs(seg.start);
    const endMs = toMs(seg.end);
    const atMs = toMs(at);
    if (atMs === null || atMs <= startMs || atMs >= endMs) {
      throw new Error('拆分时间必须在时段起止之间');
    }
    const receipt = this.createReceipt('拆分活动时段', this.snapshotState());
    const atIso = new Date(atMs).toISOString();
    const first = {
      ...seg,
      id: seg.id,
      end: atIso,
      deviceEvents: seg.deviceEvents?.filter(e => toMs(e.observedAt || e.start) < atMs)
        .map(e => toMs(e.end) > atMs ? { ...e, end: atIso } : e),
      spans: (seg.spans || []).filter(sp => toMs(sp.start) < atMs).map(sp => ({
        ...sp,
        end: toMs(sp.end) > atMs ? atIso : sp.end,
      })),
      feeling: seg.feeling || '',
      userEdited: true,
    };
    const second = {
      ...seg,
      id: crypto.randomUUID(),
      start: atIso,
      deviceEvents: seg.deviceEvents?.filter(e => e.observedAt ? toMs(e.observedAt) >= atMs : toMs(e.end) > atMs)
        .map(e => toMs(e.start) < atMs ? { ...e, start: atIso } : e),
      spans: (seg.spans || []).filter(sp => toMs(sp.end) > atMs).map(sp => ({
        ...sp,
        start: toMs(sp.start) < atMs ? atIso : sp.start,
      })),
      // Keep original feeling on first segment when attribution is unclear.
      feeling: '',
      userEdited: true,
      lifeDay: this.lifeDayOf(atMs),
    };
    this.segments.splice(idx, 1, first, second);
    this.saveSegments();
    this.bumpRevision();
    return { segments: [first, second], receiptId: receipt.id };
  }

  merge(idA, idB) {
    const idxA = this.segments.findIndex(s => s.id === idA);
    const idxB = this.segments.findIndex(s => s.id === idB);
    if (idxA === -1 || idxB === -1 || idxA === idxB) throw new Error('请选择两条不同的相邻时段');
    const [first, second] = toMs(this.segments[idxA].start) <= toMs(this.segments[idxB].start)
      ? [this.segments[idxA], this.segments[idxB]]
      : [this.segments[idxB], this.segments[idxA]];
    const receipt = this.createReceipt('合并活动时段', this.snapshotState());
    const feeling = [first.feeling, second.feeling].filter(Boolean).join('\n');
    const merged = {
      ...first,
      start: first.start,
      end: toMs(second.end) > toMs(first.end) ? second.end : first.end,
      text: first.text === second.text ? first.text : `${first.text.replace(/。$/, '')}；${second.text}`,
      feeling,
      userEdited: true,
      spans: mergeAdjacentSpans([...(first.spans || []), ...(second.spans || [])]),
      deviceEvents: [...(first.deviceEvents || []), ...(second.deviceEvents || [])],
      interludes: [...(first.interludes || []), ...(second.interludes || [])],
      companions: mergeAdjacentSpans([...(first.companions || []), ...(second.companions || [])]),
      sources: [...new Set([...(first.sources || []), ...(second.sources || [])])],
    };
    this.segments = this.segments.filter(s => s.id !== second.id && s.id !== first.id);
    this.segments.push(merged);
    this.segments.sort((a, b) => toMs(a.start) - toMs(b.start));
    this.saveSegments();
    this.bumpRevision();
    return { segment: merged, receiptId: receipt.id };
  }

  adjust(id, start, end) {
    const seg = this.segments.find(s => s.id === id);
    if (!seg) throw new Error('未找到该活动时段');
    const sMs = toMs(start);
    const eMs = toMs(end);
    if (sMs === null || eMs === null || eMs <= sMs) throw new Error('请填写有效的起止时间');
    const receipt = this.createReceipt('调整活动起止', this.snapshotState());
    seg.start = new Date(sMs).toISOString();
    seg.end = new Date(eMs).toISOString();
    seg.userEdited = true;
    seg.lifeDay = this.lifeDayOf(sMs);
    this.segments.sort((a, b) => toMs(a.start) - toMs(b.start));
    this.saveSegments();
    this.bumpRevision();
    return { segment: seg, receiptId: receipt.id };
  }

  deleteRange(start, end) {
    const sMs = toMs(start);
    const eMs = toMs(end);
    if (sMs === null || eMs === null || eMs <= sMs) throw new Error('请填写有效的删除时段');
    const receipt = this.createReceipt('删除活动时段', this.snapshotState());
    this.tombstones.push({
      id: crypto.randomUUID(),
      kind: 'activity',
      start: new Date(sMs).toISOString(),
      end: new Date(eMs).toISOString(),
    });
    this.saveTombstones();

    this.segments = this.segments.filter(seg => overlapMs(toMs(seg.start) || 0, toMs(seg.end) || 0, sMs, eMs) === 0);
    this.saveSegments();

    const obsList = this.readObservations();
    const kept = [];
    for (const o of obsList) {
      const ts = toMs(o.at) || 0;
      if (ts >= sMs && ts <= eMs) {
        if (o.frameFile && this.app.activityCapture) this.app.activityCapture.deleteFrame(o.frameFile);
      } else {
        kept.push(o);
      }
    }
    if (kept.length !== obsList.length) this.rewriteObservations(kept);
    this.bumpRevision();
    return { deleted: { start: new Date(sMs).toISOString(), end: new Date(eMs).toISOString() }, receiptId: receipt.id };
  }

  removeExample(id) {
    const before = this.examples.length;
    this.examples = this.examples.filter(e => e.id !== id);
    if (this.examples.length !== before) this.saveExamples();
    return { removed: this.examples.length !== before };
  }

  // ---- Sleep & multi-device updates ----

  upsertSleepRecords(records) {
    let changed = false;
    for (const r of records) {
      if (!r || !r.start || !r.end) continue;
      if (this.hasSleepTombstone(r.sourceId, r.start, r.end)) continue;
      const existing = r.sourceId
        ? this.sleepRecords.find(x => x.sourceId === r.sourceId)
        : this.sleepRecords.find(x => x.kind === r.kind && overlapMs(toMs(x.start), toMs(x.end), toMs(r.start), toMs(r.end)) > 0);
      if (existing) {
        if (existing.manual) continue;
        Object.assign(existing, {
          kind: r.kind || existing.kind || 'unknown',
          start: r.start,
          end: r.end,
          asleepMinutes: r.asleepMinutes ?? existing.asleepMinutes ?? null,
          source: r.source || existing.source || 'health',
          updatedAt: new Date().toISOString(),
        });
        changed = true;
      } else {
        this.sleepRecords.push({
          id: crypto.randomUUID(),
          sourceId: r.sourceId || null,
          kind: r.kind || 'unknown',
          start: r.start,
          end: r.end,
          asleepMinutes: r.asleepMinutes ?? null,
          source: r.source || 'health',
          manual: !!r.manual,
          updatedAt: new Date().toISOString(),
        });
        changed = true;
      }
    }
    if (changed) {
      this.sleepRecords.sort((a, b) => toMs(a.start) - toMs(b.start));
      this.saveSleep();
      this.recomputeLifeDays();
      this.bumpRevision();
    }
    return changed;
  }

  mergeDeviceSpans(device, spans, publish = true) {
    if (!spans || !spans.length) return false;
    let touched = false;
    for (const sp of spans) {
      const sMs = toMs(sp.start);
      const eMs = toMs(sp.end);
      if (sMs === null || eMs === null || eMs <= sMs) continue;
      if (this.tombstones.some(t => ['activity','all',undefined].includes(t.kind) &&
        overlapMs(toMs(t.start), toMs(t.end), sMs, eMs))) continue;
      if (this.segments.some(seg => seg.userEdited && overlapMs(toMs(seg.start), toMs(seg.end), sMs, eMs))) continue;
      const event = { device, start: sp.start, end: sp.end, activity_type: sp.activity_type || 'device', topic: sp.topic || '使用其他设备' };
      if (sp.observedAt) event.observedAt = sp.observedAt;
      if (event.activity_type !== 'private') {
        if (sp.localApp) event.localApp = sp.localApp;
        if (sp.localSubject) event.localSubject = sp.localSubject;
      }
      const ovSeg = this.segments.find(seg => !seg.open && !seg.userEdited &&
        (seg.activity_type === 'private') === (event.activity_type === 'private') &&
        overlapMs(toMs(seg.start) || 0, toMs(seg.end) || 0, sMs, eMs) > 0);
      if (ovSeg) {
        const existing = ovSeg.deviceEvents?.find(x => x.device === device && toMs(x.start) === sMs && toMs(x.end) === eMs && x.activity_type === event.activity_type);
        if (existing) {
          for (const key of ['localApp', 'localSubject', 'observedAt']) {
            if (event[key] && !existing[key]) { existing[key] = event[key]; touched = true; }
          }
        } else {
          (ovSeg.deviceEvents ||= []).push(event);
          ovSeg.spans = mergeAdjacentSpans([...(ovSeg.spans || []), { device, start: new Date(sMs).toISOString(), end: new Date(eMs).toISOString() }]);
          if (!ovSeg.sources.includes('veglia')) ovSeg.sources.push('veglia');
          touched = true;
        }
      } else {
        const topic = cleanText(sp.topic || '使用其他设备', 48);
        this.segments.push({
          id: crypto.randomUUID(),
          start: new Date(sMs).toISOString(),
          end: new Date(eMs).toISOString(),
          activity_type: sp.activity_type || 'device',
          topic,
          text: `${topic}。`,
          generatedText: `${topic}。`,
          narrativeDone: true,
          feeling: '',
          userEdited: false,
          uncertain: true,
          deviceEvents: [event],
          spans: [{ device, start: new Date(sMs).toISOString(), end: new Date(eMs).toISOString() }],
          interludes: [],
          companions: [],
          sources: ['veglia'],
          lifeDay: this.lifeDayOf(sMs),
        });
        touched = true;
      }
    }
    if (touched && publish) {
      this.segments.sort((a, b) => toMs(a.start) - toMs(b.start));
      this.saveSegments();
      this.bumpRevision();
    }
    return touched;
  }

  // ---- Natural-language recording ----

  record(entries, messageId = '') {
    if (!Array.isArray(entries) || !entries.length) throw new Error('请提供至少一条记录');
    const receipt = this.createReceipt('自然语言记录日程', this.snapshotState());
    const results = [];

    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i] || {};
      const dedupeKey = messageId ? `${messageId}:${i}` : '';
      if (dedupeKey && this.processedMessages.has(dedupeKey)) {
        results.push({ skipped: true, index: i, reason: '已记录过' });
        continue;
      }
      if (dedupeKey) this.processedMessages.add(dedupeKey);

      const type = entry.type;
      const title = cleanText(entry.title, 200);

      if (type === 'plan') {
        const startIso = entry.start ? new Date(toMs(entry.start)).toISOString() : null;
        if (!title || !startIso) throw new Error('计划需要标题和具体时间');
        const plan = {
          id: crypto.randomUUID(),
          title,
          start: startIso,
          end: entry.end && toMs(entry.end) ? new Date(toMs(entry.end)).toISOString() : null,
          approx: !!entry.approx,
          status: 'planned',
          createdAt: new Date().toISOString(),
        };
        this.plans.push(plan);
        this.savePlans();
        results.push({ type: 'plan', item: plan });
      } else if (type === 'past') {
        const eMs = toMs(entry.end) || Date.now();
        const sMs = toMs(entry.start) || (eMs - 30 * 60 * 1000);
        const startIso = new Date(sMs).toISOString();
        const endIso = new Date(Math.max(eMs, sMs + 60 * 1000)).toISOString();
        const ov = this.segments.find(seg => overlapMs(toMs(seg.start) || 0, toMs(seg.end) || 0, sMs, eMs) > 0);
        if (ov && !entry.forceNew) {
          ov.text = title ? `${title}${entry.approx ? '（约）' : ''}` : ov.text;
          if (entry.feeling) ov.feeling = [ov.feeling, cleanText(entry.feeling, 400)].filter(Boolean).join('\n');
          if (!ov.sources.includes('voice')) ov.sources.push('voice');
          ov.userEdited = true;
          results.push({ type: 'past', merged: true, item: ov });
        } else {
          const seg = {
            id: crypto.randomUUID(),
            start: startIso,
            end: endIso,
            activity_type: 'voice',
            topic: title,
            text: `${title}${entry.approx ? '（约）' : ''}`,
            generatedText: `${title}${entry.approx ? '（约）' : ''}`,
            narrativeDone: true,
            feeling: cleanText(entry.feeling, 400),
            userEdited: true,
            approx: !!entry.approx,
            uncertain: !!entry.approx,
            spans: [{ device: 'voice', start: startIso, end: endIso }],
            interludes: [],
            companions: [],
            sources: ['voice'],
            lifeDay: this.lifeDayOf(sMs),
          };
          this.segments.push(seg);
          results.push({ type: 'past', item: seg });
        }
        this.segments.sort((a, b) => toMs(a.start) - toMs(b.start));
        this.saveSegments();
      } else if (type === 'start') {
        const sMs = toMs(entry.start) || Date.now();
        const startIso = new Date(sMs).toISOString();
        const seg = {
          id: crypto.randomUUID(),
          start: startIso,
          end: startIso,
          open: true,
          activity_type: 'voice',
          topic: title,
          text: `${title}（进行中）`,
          generatedText: `${title}（进行中）`,
          narrativeDone: true,
          feeling: cleanText(entry.feeling, 400),
          userEdited: true,
          spans: [{ device: 'voice', start: startIso, end: startIso }],
          interludes: [],
          companions: [],
          sources: ['voice'],
          lifeDay: this.lifeDayOf(sMs),
        };
        this.segments.push(seg);
        this.saveSegments();
        results.push({ type: 'start', item: seg });
      } else if (type === 'end') {
        const eMs = toMs(entry.end) || Date.now();
        const endIso = new Date(eMs).toISOString();
        const openSeg = entry.matchId
          ? this.segments.find(s => s.id === entry.matchId)
          : [...this.segments].reverse().find(s => s.open);
        if (!openSeg) throw new Error('未找到正在进行的活动');
        openSeg.open = false;
        openSeg.end = endIso;
        openSeg.text = title || openSeg.topic || openSeg.text.replace(/（进行中）$/, '');
        if (entry.feeling) openSeg.feeling = [openSeg.feeling, cleanText(entry.feeling, 400)].filter(Boolean).join('\n');
        openSeg.spans = [{ device: 'voice', start: openSeg.start, end: endIso }];
        this.saveSegments();
        results.push({ type: 'end', item: openSeg });
      } else if (type === 'sleep' || type === 'wake') {
        const sMs = toMs(entry.start);
        const eMs = toMs(entry.end) || (type === 'wake' ? Date.now() : null);
        if (eMs === null) throw new Error('请提供睡眠或起床时间');
        const sleepItem = {
          id: crypto.randomUUID(),
          sourceId: null,
          kind: entry.sleepKind || (type === 'wake' ? 'main' : 'nap'),
          start: sMs !== null ? new Date(sMs).toISOString() : new Date(eMs).toISOString(),
          end: new Date(eMs).toISOString(),
          asleepMinutes: sMs !== null ? Math.round((eMs - sMs) / 60000) : null,
          source: 'voice',
          manual: true,
          wakeOnly: sMs === null,
          updatedAt: new Date().toISOString(),
        };
        this.sleepRecords.push(sleepItem);
        this.sleepRecords.sort((a, b) => toMs(a.start) - toMs(b.start));
        this.saveSleep();
        this.recomputeLifeDays();
        results.push({ type, item: sleepItem });
      } else if (type === 'notSleep') {
        const target = entry.matchId
          ? this.sleepRecords.find(s => s.id === entry.matchId)
          : [...this.sleepRecords].reverse().find(s => {
              const sMs = toMs(entry.start);
              const eMs = toMs(entry.end);
              return sMs !== null && eMs !== null && overlapMs(toMs(s.start), toMs(s.end), sMs, eMs) > 0;
            });
        if (target) {
          target.removed = true;
          this.tombstones.push({
            id: crypto.randomUUID(),
            kind: 'sleep',
            sourceId: target.sourceId || null,
            start: target.start,
            end: target.end,
          });
          this.saveSleep();
          this.saveTombstones();
          this.recomputeLifeDays();
          results.push({ type: 'notSleep', removed: target.id });
        } else if (entry.start && entry.end) {
          this.tombstones.push({
            id: crypto.randomUUID(),
            kind: 'sleep',
            start: new Date(toMs(entry.start)).toISOString(),
            end: new Date(toMs(entry.end)).toISOString(),
          });
          this.saveTombstones();
          results.push({ type: 'notSleep', tombstoned: true });
        }
      }
    }

    this.bumpRevision();
    return { receiptId: receipt.id, results };
  }

  recordFromObserve({ id, text, at }) {
    const clean = cleanText(text, 400);
    if (!clean) return null;
    const obsKey = id ? `obs:${id}` : '';
    if (obsKey && this.segments.some(s => s.observeId === obsKey)) return null;
    const endMs = toMs(at) || Date.now();
    const startMs = endMs - 60 * 1000;
    const startIso = new Date(startMs).toISOString();
    const endIso = new Date(endMs).toISOString();
    const seg = {
      id: crypto.randomUUID(),
      ...(obsKey ? { observeId: obsKey } : {}),
      start: startIso,
      end: endIso,
      activity_type: 'voice',
      topic: clean,
      text: `${clean}（约）`,
      generatedText: `${clean}（约）`,
      narrativeDone: true,
      feeling: '',
      userEdited: true,
      approx: true,
      uncertain: true,
      spans: [{ device: 'voice', start: startIso, end: endIso }],
      interludes: [],
      companions: [],
      sources: ['voice'],
      lifeDay: this.lifeDayOf(startMs),
    };
    this.segments.push(seg);
    this.segments.sort((a, b) => toMs(a.start) - toMs(b.start));
    this.saveSegments();
    this.bumpRevision();
    return seg;
  }

  // ---- View ----

  view(lifeDayParam, local = false) {
    const targetDay = /^\d{4}-\d{2}-\d{2}$/.test(String(lifeDayParam || ''))
      ? lifeDayParam
      : this.lifeDayOf(Date.now());
    const range = this.range(targetDay);
    const rStart = toMs(range.start);
    const rEnd = toMs(range.end);

    const samples = [], samplesById = new Map();
    for (const o of this.readObservations()) {
      if (o.kind !== 'sample' || o.device !== 'local' || o.private) continue;
      const ms = toMs(o.at);
      if (ms >= rStart && ms < rEnd) samples.push({ ms, observation: o });
    }
    samples.sort((a,b) => a.ms - b.ms);
    const segments = this.segments.filter(seg => {
      if (seg.lifeDay === targetDay) return true;
      const s = toMs(seg.start);
      const e = toMs(seg.end);
      return s !== null && e !== null && s >= rStart && s < rEnd;
    }).map(seg => {
      const start = toMs(seg.start), end = toMs(seg.end);
      const basis = { windows: 0, images: 0, switches: 0, devices: !!seg.sources?.includes('veglia') };
      if (seg.sources?.includes('local') && seg.activity_type !== 'private') {
        let left = 0, right = samples.length;
        while (left < right) {
          const mid = (left + right) >>> 1;
          if (samples[mid].ms < start) left = mid + 1;
          else right = mid;
        }
        const relevant = [];
        for (let i = left; i < samples.length && samples[i].ms < end; i++) {
          relevant.push(samples[i]);
          basis.windows++;
          if (samples[i].observation.visionAt) basis.images++;
          if (samples[i].observation.switched) basis.switches++;
        }
        samplesById.set(seg.id, relevant);
        if (local) {
          basis.visual = relevant.filter(({ observation: o }) => o.visionAt && o.analysis?.topic)
            .map(({ observation: o }) => ({ at: o.at, topic: o.analysis.topic, actions: o.analysis.actions }));
        }
      }
      if (local && seg.activity_type !== 'private') {
        const names = new Set();
        for (const { observation: o } of samplesById.get(seg.id) || []) {
          names.add(shortName(o.process));
          names.add(shortName(o.localSubject) || shortName(o.analysis?.localSubject));
        }
        for (const e of seg.deviceEvents || []) {
          if (e.activity_type === 'private') continue;
          names.add(shortName(e.localApp));
          names.add(shortName(e.localSubject));
        }
        basis.labels = [...names].filter(Boolean);
      }
      const deviceOnly = basis.devices && !seg.sources.includes('local') && !seg.userEdited && !seg.sources.includes('voice');
      const timed = seg.spans?.length ? seg.spans.filter(s => !basis.devices || s.device === 'local' || s.device === 'voice') : [seg];
      return {
        ...seg, basis,
        deviceOnly,
        durationMinutes: deviceOnly || !timed.length ? null : Math.round(unionDuration(timed) / 60000),
      };
    });

    const sleep = this.sleepRecords.filter(s => {
      if (s.removed) return false;
      const endMs = toMs(s.end);
      const startMs = toMs(s.start);
      if (endMs === null || startMs === null) return false;
      return (endMs >= rStart && endMs <= rEnd + 60 * 1000) || (startMs >= rStart && startMs < rEnd);
    }).map(s => ({
      ...s,
      rawKind: s.kind || 'unknown',
      kind: this.effectiveKind(s),
    }));

    const plans = this.plans.filter(p => {
      if (p.status === 'cancelled') return false;
      const pMs = toMs(p.start);
      return pMs !== null && pMs >= rStart && pMs < rEnd + 24 * 60 * 60 * 1000;
    }).sort((a, b) => toMs(a.start) - toMs(b.start));

    const capture = this.app.activityCapture?.view() || { running: false, paused: true, backlog: 0, gaps: [], excludedApps: this.getExcludedApps() };
    const vision = this.app.activityVision?.view() || { state: 'idle' };
    const sources = this.app.lifeSources?.view() || { status: {} };

    const interpretations = this.app.activityInference?.visible(segments) || [];
    const review = lifeReview(segments, samplesById, interpretations, local);
    for (const seg of segments) delete seg.interpretation;
    return {
      lifeDay: targetDay,
      range,
      segments,
      review,
      interpretations,
      sleep,
      plans,
      status: { capture, vision, inference: this.app.activityInference?.view(), sources: sources.status },
      bindings: sources.bindings,
      recentUndo: this.undoEntries.slice(-5).map(u => ({ id: u.id, label: u.label, at: u.at })),
    };
  }
}

function mergeAdjacentSpans(spans) {
  if (!Array.isArray(spans) || !spans.length) return [];
  const grouped = {};
  for (const s of spans) {
    const key = s.device || s.kind || 'local';
    if (!grouped[key]) grouped[key] = [];
    const msS = toMs(s.start);
    const msE = toMs(s.end);
    if (msS !== null && msE !== null && msE >= msS) grouped[key].push([msS, msE, s]);
  }
  const out = [];
  for (const [key, list] of Object.entries(grouped)) {
    list.sort((a, b) => a[0] - b[0]);
    let [curS, curE, sample] = list[0];
    for (let i = 1; i < list.length; i++) {
      const [s, e] = list[i];
      if (s <= curE + 90 * 1000) curE = Math.max(curE, e);
      else {
        out.push({ ...sample, start: new Date(curS).toISOString(), end: new Date(curE).toISOString() });
        [curS, curE, sample] = list[i];
      }
    }
    out.push({ ...sample, start: new Date(curS).toISOString(), end: new Date(curE).toISOString() });
  }
  return out.sort((a, b) => toMs(a.start) - toMs(b.start));
}

function lifeTool(app, args = {}, actor = 'agent') {
  return withoutLocalNames(lifeAction(app, args, actor));
}

function withoutLocalNames(result) {
  // Edit and record receipts can also contain complete segments.
  return JSON.parse(JSON.stringify(result, (key, value) =>
    ['localApp', 'localSubject', 'currentProcess', 'excludedApps'].includes(key) ? undefined : value));
}

function lifeAction(app, args, actor) {
  const { action } = args;
  if (action === 'summary') {
    const { lifeDay, range, review, sleep, plans } = app.lifeLog.view(args.day);
    return { lifeDay, range, review: review.filter(row => row.kind !== 'quiet'), sleep, plans };
  }
  if (action === 'list') return app.lifeLog.view(args.day);
  if (action === 'record') {
    const messageId = actor === 'agent' ? (require('./page-actions').chatRequest(app)?.id || '') : '';
    return app.lifeLog.record(args.entries, messageId);
  }
  if (action === 'edit') {
    const op = args.op;
    if (op === 'editText') return app.lifeLog.editText(args.id, args.text);
    if (op === 'setFeeling') return app.lifeLog.setFeeling(args.id, args.feeling);
    if (op === 'split') return app.lifeLog.split(args.id, args.at);
    if (op === 'merge') return app.lifeLog.merge(args.id, args.otherId);
    if (op === 'adjust') return app.lifeLog.adjust(args.id, args.start, args.end);
    if (op === 'deleteRange') return app.lifeLog.deleteRange(args.start, args.end);
    if (op === 'removeExample') return app.lifeLog.removeExample(args.id);
    throw new Error('未知时间线编辑操作');
  }
  if (action === 'undo') return app.lifeLog.undo(args.receiptId);
  throw new Error('未知生活时间线操作');
}

module.exports = { LifeLog, lifeTool, localDateKey, withoutLocalNames };
