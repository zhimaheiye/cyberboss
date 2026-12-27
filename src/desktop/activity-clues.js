// Only these constants can become outbound activity labels. Never forward a
// local model's text, user-defined label, title, app name or device identifier.
const labels = [
  ['角色互动', /角色互动|角色扮演|虚拟角色|角色聊天|虚拟陪伴/],
  ['影视页面', /电影|电视剧|剧集|番剧|影视/],
  ['视频页面', /视频|哔哩哔哩|bilibili|youtube|netflix|抖音|video|player/i],
  ['音乐', /音乐|听歌|music|spotify|播客/i],
  ['游戏', /游戏|game|steam/i],
  ['开发', /编程|代码|开发|终端|coding|vscode|codex|powershell|^code$|terminal/i],
  ['学习', /学习|课程|做题|复习|教程/],
  ['写作', /撰写|写作|编辑文档|写文章/],
  ['阅读', /阅读|读书|reading|kindle|pdf/i],
  ['通讯', /聊天|沟通|消息|微信|wechat|chat|telegram|discord|^qq$/i],
  ['娱乐', /娱乐|休闲/],
  ['浏览', /浏览|网页|browse|chrome|edge|firefox/i],
  ['媒体', /媒体|media/i],
];
const allowed = new Set(labels.map(([label]) => label));

function classifyPage(app, title, rules = {}) {
  const page = (app + ' ' + title).toLowerCase();
  for (const [label, words] of Object.entries(rules)) {
    if (allowed.has(label) && words.some(w => page.includes(w.toLowerCase()))) {
      if (label === '视频页面' && /电影|电视剧|剧集|番剧|影视/.test(title)) return '影视页面';
      return label;
    }
  }
  return detect(title) || detect(app) || '其他';
}

function detect(value) {
  return labels.find(([label, re]) => label === value || re.test(value))?.[0];
}

function coarseAnalysis(label, playing) {
  const topic = {
    '角色互动': '使用角色互动页面', '视频页面': '浏览视频页面', '影视页面': '浏览影视页面',
    '通讯': '使用通讯应用', '开发': '使用开发工具', '其他': '使用电脑', '浏览': '浏览网页',
  }[label] || '使用' + label + '类应用';
  return { activity_type: label, topic, actions: [], media_playing: playing, interaction: 'active', uncertainty: 'high' };
}

function clueFor(o) {
  const a = o.analysis || {};
  if (o.private || ['private', 'idle', 'locked'].includes(a.activity_type)) return null;
  const page = allowed.has(o.page) ? o.page : null;
  const seen = detect(a.activity_type) || detect(a.topic);
  const label = page && !['浏览', '媒体'].includes(page) ? page : seen || page || '其他';
  return {
    label, device: o.device === 'local' ? '本机' : o.device === 'phone' ? '手机' : '其他设备',
    playing: !!(o.media?.length || a.media_playing),
    videoPlaying: !!(o.visionAt && a.media_playing && ['视频页面','影视页面'].includes(seen)) ||
      (!!o.media?.length && ['视频页面', '影视页面'].includes(page) &&
        o.media.some(m => m.app === o.process || m.app?.startsWith(o.process + '.') || detect(m.app) === '视频页面')),
    switched: !!o.switched, visual: !!o.visionAt,
    together: !!o.visionAt && a.shared_viewing === true,
    film: label === '影视页面' || (!!o.visionAt && /电影|观影/.test(a.topic)),
  };
}

module.exports = { classifyPage, coarseAnalysis, clueFor };
