// Only short, structured labels belong in the local timeline. Never use the
// full window title, notification text, chat peer or a path as a fallback.
function shortName(value) {
  if (typeof value !== 'string') return '';
  const name = value.trim();
  if (!/^[\p{L}\p{N} ._+&·()（）《》【】—-]{1,40}$/u.test(name) ||
      /\d{6}|https?|www\.|密码|密钥|验证码|支付|钱包|登录|账号|银行卡|token|password|secret|api[ _-]?key|^(?:null|undefined|unknown|未知|无|none)$/i.test(name)) return '';
  return name;
}

function windowSubject(processName, title, page) {
  if (/^(code|code - insiders|cursor|windsurf|vscodium|antigravity)$/i.test(processName)) {
    const parts = title.split(/\s+[-—]\s+/);
    if (parts.length >= 3 && /^(Visual Studio Code(?: - Insiders)?|Cursor|Windsurf|VSCodium|Antigravity)$/i.test(parts.at(-1))) {
      return shortName(parts.at(-2));
    }
  }
  if (['阅读', '影视页面', '视频页面', '音乐', '游戏'].includes(page)) {
    return shortName(title.match(/《[^《》]{1,36}》/)?.[0]);
  }
  return '';
}

module.exports = { shortName, windowSubject };
