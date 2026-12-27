const fs = require('node:fs');
const path = require('node:path');
const net = require('node:net');
const {catalog,duplicates} = require('../src/desktop/data-catalog');
const {batch,recover,rollback} = require('../src/desktop/data-batch');
const {backup,verify,restore} = require('../src/desktop/data-backup');
const {acquire} = require('../src/desktop/data-lock');
const dir = path.resolve(process.env.CYBERBOSS_DESKTOP_DIR || path.join(__dirname,'../data/desktop'));
const [command = 'schema',arg,token,...extra] = process.argv.slice(2);

function offline(port) {
  return new Promise((resolve,reject) => {
    const socket = net.connect({host:'127.0.0.1',port});
    const busy = () => { socket.destroy(); reject(new Error('端口 ' + port + ' 仍在使用，请退出工作台和托管服务后操作')); };
    socket.setTimeout(1500,busy);
    socket.once('connect',busy);
    socket.once('error',err => err.code === 'ECONNREFUSED' ? resolve() : reject(err));
  });
}
async function main() {
  if (command === 'schema') return catalog(dir);
  if (command === 'verify') return {files:verify(arg).files.length,verified:true};
  if (command === 'restore') return restore(arg,token);
  if (!fs.existsSync(path.join(dir,'desktop.json'))) throw new Error('请指定已使用的 CYBERBOSS_DESKTOP_DIR');
  if (command === 'duplicates') return duplicates(dir);
  const count = {preview:1,apply:2,backup:1,rollback:1,recover:0};
  if (!Object.hasOwn(count,command) || extra.length || [arg,token].filter(Boolean).length !== count[command])
    throw new Error('参数无效，请用 npm run data -- schema 查看命令');
  const plan = ['preview','apply'].includes(command) && JSON.parse(fs.readFileSync(arg,'utf8').replace(/^\uFEFF/,''));
  if (command === 'preview') return batch(dir,plan);
  const release = acquire(dir,command);
  try {
    // Pre-lock versions of the workbench may still be running.
    const endpoint = path.join(dir,'endpoint.json');
    const url = fs.existsSync(endpoint) && JSON.parse(fs.readFileSync(endpoint,'utf8')).url;
    await offline(Number(url ? new URL(url).port : process.env.CYBERBOSS_DESKTOP_PORT || 4317));
    await offline(Number(process.env.CYBERBOSS_OPENTODO_PORT || 4319));
    if (command === 'backup') { await offline(4790); return backup(dir,arg); }
    if (command === 'recover') return recover(dir);
    if (command === 'rollback') return rollback(dir,arg);
    return await batch(dir,plan,token);
  } finally { release(); }
}
main().then(result => console.log(JSON.stringify(result,null,2))).catch(err => {
  console.error(err instanceof SyntaxError ? 'JSON 解析失败，请检查计划或原文件。' : err.message);
  process.exitCode = 1;
});
