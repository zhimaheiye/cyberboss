const fs = require('fs');
const path = require('path');
const { imagePath } = require('./chat-images');
const { currentRun } = require('./run-context');
const { appName } = require('./foreground');

function linkedImages(text) {
  return [...String(text || '').matchAll(/\/api\/chat-image\?id=([a-f0-9-]{36}\.(?:png|jpg|webp))\b/g)].map(match => match[1]);
}

function pinNoteImages(store, name, text) {
  const ids = new Set(linkedImages(text));
  if (!ids.size) return;
  let changed = false;
  for (const message of store.data.messages) {
    for (const image of message.images || []) {
      if (ids.has(image.id) && !image.expiredAt && image.retention !== 'material') {
        Object.assign(image,{retention:'material',noteName:name,reviewedAt:new Date().toISOString()}); changed = true;
      }
    }
  }
  if (changed) store.save();
}

function imagesForNotes(store, names) {
  const images = new Map();
  for (const name of new Set(names)) {
    try {
      for (const id of linkedImages(store.memory({action:'read',name}).text)) {
        if (fs.existsSync(imagePath(store.dir,id))) images.set(id, {id,name:name.replace(/\.md$/i,'')});
      }
    } catch { /* A removed or renamed note must not prevent delivery of the text. */ }
  }
  return [...images.values()];
}

async function classifyImage(app, args, actor) {
  const {store} = app;
  const run = actor === 'agent' ? currentRun(store) : null;
  const runMessages = run && !run.background ? [
    store.data.messages.find(m => m.id === run.queueId),
    ...(run.steered || []).map(s => store.data.messages.find(m => m.id === s.messageId)),
  ].filter(Boolean) : [];
  const current = runMessages[0] || null;
  if (actor === 'agent' && !current) throw new Error('图片分类需要用户对话回合');
  const message = args.messageId
    ? store.data.messages.find(m => m.id === args.messageId && m.role === 'user')
    : (runMessages.findLast(m => m.images?.some(i => i.id === args.imageId)) || current);
  if (current && message && (message.topicId || null)!==(current.topicId || null)) throw new Error('请选择这个话题中的图片');
  if (args.action === 'temporary' && (!current || !runMessages.includes(message))) throw new Error('仅可将本轮收到的图片标记为临时');
  const image = message?.images?.find(i => i.id === args.imageId);
  if (!image || image.expiredAt) throw new Error('请选择本轮用户消息中的可用图片');
  if (args.action === 'temporary') {
    if (image.retention !== 'material' && image.retention !== 'temporary') {
      Object.assign(image,{retention:'temporary',reviewedAt:new Date().toISOString()}); store.save();
    }
    return {retention:image.retention};
  }
  if (args.action !== 'keep') throw new Error('未知图片保存操作');
  const title = String(args.title || '').trim().replace(/[<>:"/\\|?*\x00-\x1f]/g,' ').replace(/\.{2,}/g,' ').slice(0,80);
  const description = String(args.description || '').trim(), useWhen = String(args.useWhen || '').trim();
  if (!title || !description || !useWhen) throw new Error('请提供素材名称、图中可检索的信息和具体使用场景');
  const application = args.application && appName(args.application);
  fs.accessSync(imagePath(store.dir,image.id));
  const name = image.noteName || `${title}（${image.id.slice(0,8)}）.md`;
  if (!image.noteName) {
    const body = [description, '使用场景：' + useWhen, application && '相关应用：' + application,
      '/api/chat-image?id=' + image.id].filter(Boolean).join('\n\n');
    try { store.memory({action:'write',name,text:body}); }
    catch (error) {
      // A retry after a note write must not overwrite edits or create another note.
      if (!fs.existsSync(path.join(store.dir,'memory',name)) || store.memory({action:'read',name}).text !== body) throw error;
    }
    Object.assign(image,{retention:'material',noteName:name,reviewedAt:new Date().toISOString(),reviewedBy:actor}); store.save();
  }
  if (application) await app.foreground.invoke({action:'set',source:'note',id:name,application});
  return {retention:'material',note:name,application};
}

function temporaryCandidates(app, cutoff) {
  const {store} = app;
  const candidates = store.data.messages.filter(m=>m.role==='user').flatMap(m=>m.images || [])
    .filter(i=>i.retention==='temporary' && !i.expiredAt && Date.parse(i.reviewedAt)<cutoff);
  if (!candidates.length) return [];
  const protectedIds = new Set();
  function protect(text) { for (const id of linkedImages(text)) protectedIds.add(id); }
  for (const m of store.data.messages) {
    protect(m.text);
    for (const image of m.materialImages || []) protectedIds.add(image.id);
    for (const image of m.images || []) if (image.retention !== 'temporary') protectedIds.add(image.id);
  }
  protect(JSON.stringify(store.data.jobs));
  protect(JSON.stringify(app.toolbox.load()));
  const notes = path.join(store.dir,'memory');
  for (const dir of [notes,path.join(notes,'.trash')]) {
    if (!fs.existsSync(dir)) continue;
    for (const file of fs.readdirSync(dir,{withFileTypes:true})) {
      if (file.isFile() && file.name.endsWith('.md')) protect(fs.readFileSync(path.join(dir,file.name),'utf8'));
    }
  }
  return candidates.filter(i=>!protectedIds.has(i.id));
}

function expireImages(dir, candidates, at) {
  for (const image of candidates) {
    fs.rmSync(imagePath(dir,image.id),{force:true});
    image.expiredAt = at;
  }
}
module.exports = { classifyImage, imagesForNotes, temporaryCandidates, expireImages, pinNoteImages };
