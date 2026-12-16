const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { writeJson } = require('./store');
const { chatRequest } = require('./page-actions');

const execute = promisify(execFile);
const bvPattern = /^BV[0-9A-Za-z]{10}$/;

function field(value, limit) {
  if (typeof value !== 'string' || value.length > limit) throw new Error('请检查文字内容和长度');
  return value.trim();
}

async function videoLink(value) {
  const text = field(value, 4096);
  if (!text || bvPattern.test(text)) return { bvid: text, page: 1 };
  const link = text.match(/https?:\/\/(?:b23\.tv|(?:www\.|m\.|player\.)?bilibili\.com)\/[^\s<>"，。】]+/i);
  if (!link) throw new Error('请粘贴 B 站视频链接或 BV 号');
  let url = new URL(link[0]);
  if (url.hostname === 'b23.tv') {
    url.protocol = 'https:';
    const response = await fetch(url, { redirect:'manual', signal:AbortSignal.timeout(8000) });
    await response.body?.cancel();
    const location = response.headers.get('location');
    if (!location) throw new Error('短链接解析失败，请粘贴视频页网址或 BV 号');
    url = new URL(location, url);
  }
  const player = url.hostname === 'player.bilibili.com';
  const bvid = player ? url.searchParams.get('bvid') : url.pathname.match(/^\/video\/(BV[0-9A-Za-z]{10})(?:\/|$)/)?.[1];
  if (!/^(?:(?:www|m|player)\.)?bilibili\.com$/.test(url.hostname) || !bvPattern.test(bvid)) {
    throw new Error('未找到 BV 号，请使用 B 站视频页的分享链接');
  }
  const page = Number(url.searchParams.get(player ? 'page' : 'p') || 1);
  if (!Number.isSafeInteger(page) || page < 1) throw new Error('视频分集编号无效');
  return { bvid, page };
}

// Use the local MCP's read-only search function without changing the user's MCP settings.
async function searchVideos(dir, keyword) {
  const file = path.join(dir, 'music-search.json');
  if (!fs.existsSync(file)) throw new Error('尚未配置本机 B 站搜索，请粘贴视频链接或 BV 号');
  const { directory } = JSON.parse(fs.readFileSync(file, 'utf8'));
  const script = [
    'import asyncio, json, sys, html',
    'from mcp_server import bili_search',
    'data = json.loads(asyncio.run(bili_search(sys.argv[1], 8)))',
    'print(json.dumps([dict(bvid=v["bvid"], title=html.unescape(v["title"]), author=v["author"], duration=v["duration"]) for v in data["videos"]]))',
  ].join('\n');
  try {
    const { stdout } = await execute('python', ['-X', 'utf8', '-c', script, keyword], {
      cwd:directory, windowsHide:true, timeout:25000,
    });
    return JSON.parse(stdout).filter(video => bvPattern.test(video.bvid));
  } catch {
    throw new Error('本机 B 站搜索暂时不可用，请稍后重试或直接粘贴链接');
  }
}

async function musicTool(app, args, actor) {
  const dir = app.store.dir;
  const file = path.join(dir, 'music.json');
  const focus = actor === 'agent' && chatRequest(app).pageContext;
  const { action, id } = args;
  if (action === 'search') {
    const keyword = field(args.query, 321);
    if (!keyword) throw new Error('请输入歌名或歌手');
    return searchVideos(dir, keyword);
  }
  if (!['list','save','remove'].includes(action)) throw new Error('未知歌曲操作');
  if (action !== 'list' && focus?.page === 'music' && focus.targetId && focus.targetId !== id) {
    throw new Error('当前对话指定了另一首歌，请切回整页再操作');
  }
  // Resolve short links before reading the latest version. Read, compare and write synchronously.
  const video = action === 'save' && args.link !== undefined ? await videoLink(args.link) : null;
  const data = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : { version:1, items:[] };
  if (data.version !== 1 || !Array.isArray(data.items)) throw new Error('歌单文件格式无效');
  const { items } = data;
  if (action === 'list') {
    const query = (args.query || '').trim().toLowerCase();
    return items.filter(song => (!id || song.id === id) &&
      (!query || [song.title,song.artist,song.group,song.note].join(' ').toLowerCase().includes(query)));
  }
  const old = items.find(song => song.id === id);
  if (id != null && (!old || args.version !== old.version)) throw new Error('这首歌已更新或移除，请重新打开后编辑');
  let result;
  if (action === 'remove') {
    if (actor !== 'user' || !old) throw new Error('请在播放馆中确认移除歌曲');
    data.items = items.filter(song => song.id !== id);
    result = { removed:true };
  } else {
    const song = {
      id:old?.id ?? randomUUID(), version:(old?.version || 0) + 1,
      title:field(args.title ?? old?.title ?? '', 160),
      artist:field(args.artist ?? old?.artist ?? '', 160),
      group:field(args.group ?? old?.group ?? '', 80),
      note:field(args.note ?? old?.note ?? '', 1200),
      bvid:old?.bvid || '', page:old?.page || 1, ...video,
    };
    if (!song.title) throw new Error('请填写歌名');
    const duplicate = items.find(row => row.id !== id && (song.bvid
      ? row.bvid === song.bvid && row.page === song.page
      : !row.bvid && row.title === song.title && row.artist === song.artist));
    if (duplicate) throw new Error('歌单中已有《' + duplicate.title + '》的这条记录');
    if (old) items[items.indexOf(old)] = song;
    else items.unshift(song);
    result = song;
  }
  writeJson(file, data);
  app.pageRevisions.music = (app.pageRevisions.music || 0) + 1;
  return result;
}

module.exports = { musicTool };
