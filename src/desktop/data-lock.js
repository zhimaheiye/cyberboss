const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

// Cooperating desktop servers and offline writers must never own the same data root.
function acquire(dir, mode) {
  fs.mkdirSync(dir,{recursive:true});
  const file = path.join(dir,'.cyberboss-owner');
  const owner = JSON.stringify({pid:process.pid, mode, nonce:randomUUID()});
  const tmp = file + '.' + randomUUID();
  fs.writeFileSync(tmp,owner,{flag:'wx',mode:0o600});
  try {
    try { fs.linkSync(tmp,file); }
    catch (error) {
      if (error.code !== 'EEXIST') throw error;
      const prior = fs.readFileSync(file,'utf8');
      const pid = JSON.parse(prior).pid;
      if (!Number.isSafeInteger(pid) || pid < 1) throw new Error('数据目录锁无效，请核对占用进程');
      try { process.kill(pid,0); throw new Error('数据目录正在使用，请先退出工作台及其他写入进程'); }
      catch (err) { if (err.code !== 'ESRCH') throw err; }
      if (fs.readFileSync(file,'utf8') !== prior) throw new Error('数据目录占用已变化');
      fs.unlinkSync(file);
      fs.linkSync(tmp,file);
    }
  } finally { fs.unlinkSync(tmp); }
  function release() {
    process.off('exit',release);
    try { if (fs.readFileSync(file,'utf8') === owner) fs.unlinkSync(file); } catch {}
  }
  process.once('exit',release);
  if (mode !== 'recover' && fs.existsSync(path.join(dir,'.batch-pending.json'))) {
    release();
    throw new Error('上次批处理未结束，请先运行 npm run data -- recover');
  }
  return release;
}
module.exports = { acquire };
