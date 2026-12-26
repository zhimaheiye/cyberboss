import React, { useEffect, useState } from 'react';
import { api, Button, Form, Field, Badge, useWorkbench } from './shared';
import { MagpieModelField } from './MagpieSettings';

export default function MainApiSettings() {
  const { refresh, toast } = useWorkbench();
  const [c, setC] = useState(null), [error, setError] = useState('');
  const [secret, setSecret] = useState(''), [clearKey, setClearKey] = useState(false), [models, setModels] = useState([]);
  useEffect(() => { let alive = true; api('main-api').then(v => { if (alive) { setC(v); setModels(v.models); } })
    .catch(e => { if (alive) setError(e.message); }); return () => { alive = false; }; }, []);
  const set = (key, value) => setC(old => ({ ...old, [key]: value }));
  if (error) return <section className="panel settings-wide"><h2>主 API · API Key + 接口地址</h2><p className="alert error">{error}</p></section>;
  if (!c) return null;
  return <section className="panel settings-wide">
    <div className="section-heading"><h2>主 API · API Key + 接口地址</h2><Badge value={c.mode === 'api' ? 'active' : ''}>{c.mode === 'api' ? '当前使用' : '未启用'}</Badge></div>
    <p>兼容 OpenAI 的 <code>/models</code> 与 <code>/chat/completions</code>（含 function tools）。切换后，聊天、自然唤醒与默认托管事项的主 Agent 都走这里；带图聊天需要模型支持图片输入。</p>
    <Form submit="保存并切换到 API 接口" onSave={async () => {
      const next = await api('main-api', { ...c, mode: 'api', action: 'save', apiKey: secret, clearKey });
      setC(next); setModels(next.models); setSecret(''); setClearKey(false); await refresh();
      toast('主 API 已切换到 API Key 接口，下次执行生效');
    }}>
      <Field label="接口地址" hint="例如 https://api.openai.com/v1、https://openrouter.ai/api/v1、https://api.deepseek.com/v1 或 http://127.0.0.1:11434/v1">
        <input type="url" value={c.endpoint} placeholder="https://api.example.com/v1" onChange={e => { set('endpoint', e.target.value); setModels([]); }} required />
      </Field>
      <Field label={c.hasKey ? 'API Key（已保存，留空保留）' : 'API Key（本机服务无需鉴权时留空）'} hint={c.hasKey ? '更换密钥直接输入新值即可覆盖，无需勾选「清除密钥」；更换接口地址时需重新填写。' : undefined}>
        <input type="password" autoComplete="new-password" value={secret} onChange={e => { const v = e.target.value; setSecret(v); if (v) setClearKey(false); }} />
      </Field>
      {c.hasKey && <label className="check"><input type="checkbox" checked={clearKey} onChange={e => { const checked = e.target.checked; setClearKey(checked); if (checked) setSecret(''); }} />清除密钥</label>}
      <div className="actions"><Button onClick={async () => {
        const result = await api('main-api', { action: 'models', endpoint: c.endpoint, apiKey: secret, clearKey });
        setModels(result.models); toast(`已拉取 ${result.models.length} 个模型`);
      }}>拉取模型</Button><small>使用上方填写的地址和密钥，仅读取模型目录；不调用生成模型。</small></div>
      <MagpieModelField label="主模型" model={c.model} onChange={v => set('model', v)} models={models} />
      <div className="field-pair">
        <Field label="每轮最多模型请求几次"><input type="number" min="1" max="30" value={c.maxRounds} onChange={e => set('maxRounds', Number(e.target.value))} /></Field>
        <Field label="单次输出上限（tokens）"><input type="number" min="256" max="16384" value={c.maxTokens} onChange={e => set('maxTokens', Number(e.target.value))} /></Field>
      </div>
      <p className="hint">任务材料、图片和工具结果会发送到所选模型，可能产生费用。API Key 只保存在本机数据目录，不会回显、不放入模型上下文，错误与工具日志会遮盖密钥。主 API 使用工作台提供的 function tools，不含通用命令行、Codex 的其他 MCP 或 Moraine 记忆工具。</p>
      {c.mode === 'api' && <div className="form-section">
        <Button onClick={async () => {
          const next = await api('main-api', { ...c, action: 'save', mode: 'codex' });
          setC(next); setModels(next.models); setSecret(''); setClearKey(false); await refresh();
          toast('已切回 Codex 订阅，下次执行生效');
        }}>切回 Codex 订阅</Button>
        <small>切回时保留已填的接口、密钥与模型，方便再次切换。</small>
      </div>}
    </Form>
  </section>;
}
