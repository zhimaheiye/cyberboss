const { preview } = require('./run-progress');

function normalizeEndpoint(value, fallback = 'http://127.0.0.1:3425/v1') {
  const url = new URL(String(value || fallback).trim());
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw new Error('请填写不含凭据、参数的 HTTP(S) 地址');
  }
  url.pathname = url.pathname.replace(/\/+$/, '').replace(/\/(chat\/completions|models)$/, '');
  if (url.hostname.toLowerCase() === 'openrouter.ai' && ['', '/', '/v1', '/api'].includes(url.pathname)) {
    url.pathname = '/api/v1';
  } else if (!url.pathname || url.pathname === '/') {
    url.pathname = '/v1';
  }
  return url.href.replace(/\/+$/, '');
}

async function request(label, route, body, c, signal) {
  let response;
  try {
    response = await fetch(`${c.endpoint}/${route}`, {
      method: body ? 'POST' : 'GET', redirect: 'error',
      headers: { 'Content-Type': 'application/json', ...(c.apiKey ? { Authorization: `Bearer ${c.apiKey}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(body ? 120000 : 15000)]) : AbortSignal.timeout(body ? 120000 : 15000),
    });
  } catch {
    throw new Error(signal?.aborted ? `${label} 请求已停止` : `${label} 连接失败或超时，请检查服务地址与运行状态`);
  }
  let result;
  try { result = await response.json(); } catch {
    throw new Error(response.status === 404
      ? `${label} HTTP 404：未返回有效 JSON（请检查接口路径，例如 OpenRouter 需使用 /api/v1）`
      : `${label} HTTP ${response.status}：未返回有效 JSON`);
  }
  if (!response.ok || result?.error) {
    let detail = String(result?.error?.message || (typeof result?.error === 'string' ? result.error : '')
      || (response.status === 401 || response.status === 403 ? '请检查密钥和接口权限'
        : response.status === 429 ? '额度或请求频率受限' : '接口请求未成功'));
    if (c.apiKey) detail = detail.split(c.apiKey).join('[密钥已隐藏]');
    throw new Error(`${label} HTTP ${response.status}：${preview(detail, 1200)}`);
  }
  return result;
}

async function complete(label, messages, tools, c, signal) {
  if (!c.enabled || !c.model) throw new Error(`${label} 尚未启用或未选择模型，请到设置页配置`);
  const result = await request(label, 'chat/completions', {
    model: c.model, messages, stream: false, max_tokens: c.maxTokens,
    ...(tools?.length ? {
      tools: tools.map(t => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.inputSchema } })),
      tool_choice: 'auto', parallel_tool_calls: false,
    } : {}),
  }, c, signal);
  const choice = result?.choices?.[0];
  if (!choice?.message) throw new Error(`${label} 未返回模型消息`);
  if (choice.finish_reason === 'length') throw new Error(`${label} 输出达到本次上限，内容不完整`);
  return { message: choice.message, usage: result.usage || {} };
}

module.exports = { normalizeEndpoint, request, complete };
