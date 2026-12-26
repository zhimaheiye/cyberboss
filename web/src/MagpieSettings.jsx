import React, { useEffect, useState } from 'react';
import { api, Button, Form, Field, Badge, useWorkbench } from './shared';
export function MagpieModelField({ model, onChange, models = [], allowDefault = false, defaultModel = '', label }) {
  const [manual,setManual] = useState(false);
  return <Field label={label || (allowDefault ? '此事项的 Magpie 模型' : '默认 Magpie 模型')}>
    <select value={manual ? '__manual__' : model} onChange={e=>{if(e.target.value==='__manual__')setManual(true);else{setManual(false);onChange(e.target.value);}}}>
      <option value="">{allowDefault ? `沿用默认模型${defaultModel ? ` · ${defaultModel}` : ''}` : '请选择模型'}</option>
      {model && !models.some(m=>m.id===model) && <option value={model}>{model}</option>}
      {models.map(m=><option key={m.id} value={m.id}>{m.name || m.id}</option>)}
      <option value="__manual__">手动填写模型 ID…</option>
    </select>
    {manual && <input aria-label="Magpie 模型 ID" value={model} onChange={e=>onChange(e.target.value)} maxLength={200} placeholder="模型 ID"/>}
  </Field>;
}
export default function MagpieSettings() {
  const { refresh,toast }=useWorkbench(), [c,setC]=useState(null), [error,setError]=useState(''), [secret,setSecret]=useState(''), [clearKey,setClearKey]=useState(false), [models,setModels]=useState([]);
  useEffect(()=>{let alive=true;api('magpie').then(v=>{if(alive){setC(v);setModels(v.models);}}).catch(e=>{if(alive)setError(e.message);});return()=>{alive=false;};},[]);
  const set=(key,value)=>setC(old=>({...old,[key]:value}));
  return <section className="panel settings-wide"><div className="section-heading"><h2>Magpie · 低成本模型</h2><Badge>{c?.enabled?'已启用':'尚未启用'}</Badge></div>
    <p>主对话和自然唤醒优先使用「主 API 与唤醒」中选定的方式（Codex 订阅或 API Key 接口），托管事项可单独选择执行方式。</p>
    {error&&<p className="alert error">{error}</p>}{c&&<Form submit="保存 Magpie 设置" onSave={async()=>{
      const next=await api('magpie',{...c,action:'save',apiKey:secret,clearKey});setC(next);setSecret('');setClearKey(false);await refresh();toast('Magpie 设置已保存，下次执行生效');
    }}>
      <label className="switch-row"><span><strong>启用 Magpie</strong><small>允许选定事项及主 Agent 的文本委派使用该接口</small></span><input type="checkbox" role="switch" checked={c.enabled} onChange={e=>set('enabled',e.target.checked)}/></label>
      <Field label="Magpie 服务地址"><input type="url" value={c.endpoint} onChange={e=>{set('endpoint',e.target.value);setModels([]);}} required/></Field>
      <Field label={c.hasKey?'API Key（已保存，留空保留）':'API Key（本机服务无需鉴权时留空）'} hint={c.hasKey?'更换密钥直接输入新值即可覆盖，无需勾选「清除密钥」；更换接口地址时需重新填写。':undefined}><input type="password" autoComplete="new-password" value={secret} onChange={e=>{const v=e.target.value;setSecret(v);if(v)setClearKey(false);}}/></Field>
      {c.hasKey&&<label className="check"><input type="checkbox" checked={clearKey} onChange={e=>{const checked=e.target.checked;setClearKey(checked);if(checked)setSecret('');}}/>清除密钥</label>}
      <div className="actions"><Button onClick={async()=>{const result=await api('magpie',{action:'models',endpoint:c.endpoint,apiKey:secret,clearKey});setModels(result.models);toast(`已拉取 ${result.models.length} 个 Magpie 模型`);}}>拉取模型</Button><small>使用上方填写的地址和密钥；此操作不调用模型</small></div>
      <MagpieModelField model={c.model} onChange={v=>set('model',v)} models={models}/>
      <div className="field-pair"><Field label="每轮最多请求 Magpie 几次"><input type="number" min="1" max="20" value={c.maxRounds} onChange={e=>set('maxRounds',Number(e.target.value))}/></Field><Field label="单次输出上限（tokens）"><input type="number" min="256" max="16384" value={c.maxTokens} onChange={e=>set('maxTokens',Number(e.target.value))}/></Field></div>
      <label className="check"><input type="checkbox" checked={c.fallback} onChange={e=>set('fallback',e.target.checked)}/>由 Magpie 先执行的事项失败、能力不足或核验未完成时，交回主 Agent</label>
      <div className="form-section">
        <label className="switch-row"><span><strong>Codex 网络故障时用副 API 接手</strong><small>仅主 API 为 Codex 订阅时生效；确认网络故障且 Codex 尚未执行时切换一次。重连中、已动手、结果未知和手动停止都不切换。</small></span>
          <input type="checkbox" role="switch" checked={!!c.networkFallback} onChange={e=>set('networkFallback',e.target.checked)}/></label>
        {c.networkFallback&&<>
          <MagpieModelField label="网络回退模型" model={c.networkModel || ''} onChange={v=>set('networkModel',v)} models={models} allowDefault defaultModel={c.model}/>
          {!c.enabled&&<p className="progress-warning">启用 Magpie 后网络回退才会生效。</p>}
          <p className="hint">适用于聊天、托管事项和自然唤醒。上面的接口会收到本轮材料、相关对话、当前附件图片和工具结果，可能产生费用。请选支持工具调用的模型，带图聊天还需要图片能力。</p>
          <p className="hint">副 API 只能用工作台提供的工具。Codex 下次成功运行后会单独复核接手记录，结论保存在原执行详情中。复核消耗 Codex 用量，不重复执行原任务。</p>
        </>}
      </div>
      <p className="hint">保存后，在「交给 Agent → 编辑」选择执行方式。自动模式仅在技能可复用时使用 Magpie，其余交给主 Agent。模型价格与路由由 Magpie 管理。任务材料和工具结果会发送到所选模型；密钥只保存在本机数据目录。</p>
    </Form>}
  </section>;
}
