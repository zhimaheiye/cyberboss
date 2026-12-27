const fs = require('node:fs');
const path = require('node:path');
const { randomUUID, createHash } = require('node:crypto');
const { writeJson } = require('./store');
const { installation } = require('./moraine');

function inside(dir, file) {
  const rel = path.relative(dir,file);
  return !rel || (rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel));
}
function fileHash(file) {
  const hash = createHash('sha256');
  const fd = fs.openSync(file,'r'), buffer = Buffer.allocUnsafe(1024 * 1024);
  try {
    let n;
    while ((n = fs.readSync(fd,buffer,0,buffer.length,null))) hash.update(buffer.subarray(0,n));
    return hash.digest('hex');
  } finally { fs.closeSync(fd); }
}
function inventory(dir, exclude = () => false, prefix = '', rows = []) {
  for (const item of fs.readdirSync(path.join(dir,prefix),{withFileTypes:true})) {
    const name = prefix + item.name;
    if (exclude(name)) continue;
    if (item.isSymbolicLink() || /[\\:]/.test(item.name)) throw new Error('请单独处理链接或特殊路径 ' + name);
    if (item.isDirectory()) inventory(dir,exclude,name + '/',rows);
    else if (item.isFile()) rows.push(name);
    else throw new Error('无法备份特殊文件 ' + name);
  }
  return rows.sort();
}
function newFolder(target, roots) {
  if (!target) throw new Error('请指定一个新目录');
  target = path.resolve(target);
  if (fs.existsSync(target)) throw new Error('目标已存在，拒绝覆盖');
  let parent = path.dirname(target);
  while (!fs.existsSync(parent)) {
    if (parent === path.dirname(parent)) throw new Error('目标盘不可用');
    parent = path.dirname(parent);
  }
  const canonical = path.resolve(fs.realpathSync(parent),path.relative(parent,target));
  for (const root of roots) {
    if (fs.existsSync(root) && inside(fs.realpathSync(root),canonical)) throw new Error('目标目录不能位于源目录内');
  }
  fs.mkdirSync(path.dirname(canonical),{recursive:true});
  const temp = canonical + '.partial-' + randomUUID();
  fs.mkdirSync(temp,{mode:0o700});
  return {temp, finish() {
    if (fs.existsSync(canonical)) throw new Error('目标已出现，保留暂存目录');
    fs.renameSync(temp,canonical);
    return canonical;
  } };
}
function copy(source,dest) {
  fs.mkdirSync(path.dirname(dest),{recursive:true,mode:0o700});
  fs.copyFileSync(source,dest,fs.constants.COPYFILE_EXCL);
  if (process.platform !== 'win32') fs.chmodSync(dest,0o600);
}
function backup(dir,target) {
  const memory = installation().dir;
  if (inside(memory,dir)) throw new Error('长期记忆目录不能包含整个工作台目录，请检查路径');
  const stage = newFolder(target,[dir,memory]);
  const roots = {desktop:dir};
  if (fs.existsSync(memory)) roots.moraine = memory;
  const exclude = (root,name) => {
    if (root === 'moraine') return ['venv','.venv','__pycache__'].includes(name);
    if (path.relative(memory,path.join(dir,name)) === '') return true;
    // Activity screenshots and their encryption key have a short, local-only lifetime.
    return ['endpoint.json','.cyberboss-owner','life/frames','life/frame.key'].includes(name) || name.startsWith('.cyberboss-owner.')
      || /^\.batch-stage-/.test(name) || /\.tmp$/.test(name);
  };
  const list = () => Object.entries(roots).flatMap(([root,base]) =>
    inventory(base,n => exclude(root,n)).map(name => ({root,name})));
  const files = list();
  if (!files.some(f => f.root === 'desktop' && f.name === 'desktop.json')) throw new Error('缺少工作台主数据');
  const manifest = {format:'cyberboss-private',version:1,createdAt:new Date().toISOString(),files:[]};
  for (const {root,name} of files) {
    const src = path.join(roots[root],name), dest = path.join(stage.temp,root,name);
    copy(src,dest);
    manifest.files.push({root,name,bytes:fs.statSync(dest).size,sha256:fileHash(dest)});
  }
  // Includes SQLite WAL and SHM when present. Detect a writer or a partial copy.
  if (JSON.stringify(list()) !== JSON.stringify(files) ||
      manifest.files.some(f => fileHash(path.join(roots[f.root],f.name)) !== f.sha256))
    throw new Error('文件在备份期间有变化，未发布备份。请确认所有写入服务均已退出');
  writeJson(path.join(stage.temp,'manifest.json'),manifest);
  return {backup:stage.finish(),files:files.length,private:true};
}
function verify(folder) {
  if (!folder) throw new Error('请指定备份目录');
  const names = new Set(inventory(folder));
  if (!names.delete('manifest.json')) throw new Error('缺少备份清单');
  const manifest = JSON.parse(fs.readFileSync(path.join(folder,'manifest.json'),'utf8'));
  if (manifest.format !== 'cyberboss-private' || manifest.version !== 1 ||
      !Array.isArray(manifest.files) || !names.has('desktop/desktop.json')) throw new Error('备份格式无效');
  for (const f of manifest.files) {
    // Match the physical inventory exactly; never follow manifest-supplied paths.
    if (!['desktop','moraine'].includes(f.root) || typeof f.name !== 'string' || !names.delete(f.root + '/' + f.name))
      throw new Error('清单中存在缺失、重复或非法路径');
    const file = path.join(folder,f.root,f.name);
    if (fs.statSync(file).size !== f.bytes || fileHash(file) !== f.sha256) throw new Error('文件校验失败 ' + f.name);
  }
  if (names.size) throw new Error('备份含未登记文件');
  return manifest;
}
function restore(folder,target) {
  const manifest = verify(folder);
  const stage = newFolder(target,[folder]);
  for (const f of manifest.files) {
    const file = path.join(stage.temp,f.root,f.name);
    copy(path.join(folder,f.root,f.name),file);
    if (fileHash(file) !== f.sha256) throw new Error('恢复校验失败 ' + f.name);
  }
  const restored = stage.finish();
  return {restored,files:manifest.files.length,env:{
    CYBERBOSS_DESKTOP_DIR:path.join(restored,'desktop'),CYBERBOSS_MORAINE_DIR:path.join(restored,'moraine'),
  },next:'切换前关闭旧实例。按需重新安装 Moraine 环境，检查凭据、绝对路径与调度。'};
}
module.exports = {backup,verify,restore,fileHash};
