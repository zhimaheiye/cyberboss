// Minimal Streamable HTTP MCP client with zero external dependencies.
// Reads JSON or SSE (data: ...) responses and keeps Mcp-Session-Id per client instance.

function parseSseData(text) {
  const events = [];
  const blocks = String(text || '').split(/\r?\n\r?\n/);
  for (const block of blocks) {
    const dataLines = [];
    for (const line of block.split(/\r?\n/)) {
      if (line.startsWith('data:')) {
        dataLines.push(line.slice(5).trimStart());
      }
    }
    if (!dataLines.length) continue;
    const joined = dataLines.join('\n').trim();
    if (!joined || joined === '[DONE]') continue;
    try { events.push(JSON.parse(joined)); } catch {}
  }
  return events;
}

class McpHttpClient {
  constructor({ url, bearer = '', timeoutMs = 15000 }) {
    if (!url) throw new Error('缺少 MCP 服务地址');
    this.url = url;
    this.bearer = bearer;
    this.timeoutMs = timeoutMs;
    this.sessionId = '';
    this.initialized = false;
    this.nextId = 1;
  }

  headers() {
    const h = {
      'Content-Type': 'application/json',
      'Accept': 'application/json, text/event-stream',
    };
    if (this.bearer) h['Authorization'] = `Bearer ${this.bearer}`;
    if (this.sessionId) h['Mcp-Session-Id'] = this.sessionId;
    return h;
  }

  async post(payload, isNotification = false) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const res = await fetch(this.url, {
        method: 'POST',
        redirect: 'error',
        headers: this.headers(),
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
      const sid = res.headers.get('mcp-session-id');
      if (sid) this.sessionId = sid;

      if (res.status === 401 || res.status === 403) {
        const err = new Error(`MCP 鉴权失败 (HTTP ${res.status})`);
        err.kind = 'auth';
        throw err;
      }
      if (!res.ok) {
        const err = new Error(`MCP 请求失败 (HTTP ${res.status})`);
        err.kind = 'offline';
        throw err;
      }
      if (isNotification || res.status === 202) return null;

      const contentType = (res.headers.get('content-type') || '').toLowerCase();
      const raw = await res.text();
      if (!raw.trim()) return null;

      let msg = null;
      if (contentType.includes('text/event-stream')) {
        const events = parseSseData(raw);
        msg = events.find(e => e.id === payload.id) || events[events.length - 1] || null;
      } else {
        msg = JSON.parse(raw);
      }
      if (msg?.error) {
        const err = new Error(msg.error.message || 'MCP 工具返回错误');
        err.kind = 'error';
        err.code = msg.error.code;
        throw err;
      }
      return msg?.result ?? null;
    } catch (err) {
      if (!err.kind) err.kind = 'offline';
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  async initialize() {
    if (this.initialized) return;
    const id = this.nextId++;
    await this.post({
      jsonrpc: '2.0',
      id,
      method: 'initialize',
      params: {
        protocolVersion: '2025-03-26',
        capabilities: {},
        clientInfo: { name: 'cyberboss-life', version: '1.0.0' },
      },
    });
    await this.post({ jsonrpc: '2.0', method: 'notifications/initialized' }, true).catch(() => {});
    this.initialized = true;
  }

  async listTools() {
    await this.initialize();
    const res = await this.post({
      jsonrpc: '2.0',
      id: this.nextId++,
      method: 'tools/list',
      params: {},
    });
    return Array.isArray(res?.tools) ? res.tools : [];
  }

  async callTool(name, args = {}) {
    await this.initialize();
    return this.post({
      jsonrpc: '2.0',
      id: this.nextId++,
      method: 'tools/call',
      params: { name, arguments: args },
    });
  }
}

function extractToolPayload(result) {
  if (!result || result.isError) throw new Error('MCP 工具调用失败，请检查工具参数和授权');
  if (result.structuredContent != null) return result.structuredContent;
  const content = Array.isArray(result.content) ? result.content : [];
  const textItem = content.find(c => c && c.type === 'text' && typeof c.text === 'string');
  if (!textItem) throw new Error('MCP 未返回可读取的数据');
  try {
    const rows = content.filter(c => c?.type === 'text').map(c => JSON.parse(c.text));
    return rows.length === 1 ? rows[0] : rows.flat();
  } catch { throw new Error('MCP 返回了无法解析的文本，请检查工具参数和授权'); }
}

module.exports = { McpHttpClient, extractToolPayload };
