const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const { writeJson } = require('./store');

function targets(values) {
  if (!Array.isArray(values)) throw new Error('学习资料列表无效');
  const result = [];
  for (const value of values) {
    if (typeof value !== 'string') throw new Error('请填写文件路径或网页地址');
    const text = value.trim().replace(/^"(.*)"$/, '$1');
    if (!text) continue;
    if (/^https?:\/\//i.test(text)) {
      result.push(new URL(text).href);
    } else {
      if (!/^[a-z]:[\\/]/i.test(text) || /[<>:"|?*\x00-\x1f]/.test(text.slice(2)) ||
          !/\.(docx?|wps|rtf|xlsx?|et|pptx?|dps|pdf)$/i.test(text)) throw new Error('请填写本机 WPS 文档的完整路径，或 http(s) 网页地址');
      result.push(path.win32.normalize(text));
    }
  }
  return [...new Set(result)];
}

function windows(action, items = []) {
  if (process.platform !== 'win32') throw new Error('学习启动器需要 Windows 桌面');
  const script = fs.readFileSync(path.join(__dirname,'study-launcher.ps1'),'utf8');
  const encoded = Buffer.from(script,'utf16le').toString('base64');
  const exe = path.join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe');
  return new Promise((resolve,reject) => {
    const child = execFile(exe,['-NoProfile','-NonInteractive','-STA','-EncodedCommand',encoded],
      {windowsHide:true,encoding:'utf8'},(err,out) => {
        if (err) return reject(new Error('Windows 学习启动器未返回结果'));
        try { resolve(JSON.parse(out)); } catch { reject(new Error('无法读取 Windows 启动结果')); }
      });
    child.stdin.on('error', () => {}); // Early process exit is reported by execFile.
    child.stdin.end(JSON.stringify({action,items}));
  });
}

async function studyLauncher(dir, action, body = {}) {
  const file = path.join(dir,'study-launcher.json');
  if (action === 'pick') return windows('pick');
  const current = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file,'utf8')) : {version:0,items:[]};
  if (action === 'read') return current;
  if (current.version !== body.version) throw new Error('学习资料已修改，请重新读取');
  if (action === 'save') {
    const next = {version:current.version + 1,items:targets(body.items)};
    writeJson(file,next);
    return next;
  }
  return windows('open',targets(current.items));
}
module.exports = { studyLauncher };
