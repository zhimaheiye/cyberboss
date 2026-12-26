import React, { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, Search, X } from 'lucide-react';
import { api, Button, Form, Field, Badge, useWorkbench } from './shared';

const MAX_VISIBLE_MODELS = 80;

export function MagpieModelField({ model, onChange, models = [], allowDefault = false, defaultModel = '', label }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const rootRef = useRef(null);
  const inputRef = useRef(null);

  useEffect(() => {
    if (!open) return;
    inputRef.current?.focus();
    const onPointerDown = event => {
      if (rootRef.current && !rootRef.current.contains(event.target)) setOpen(false);
    };
    const onKeyDown = event => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const trimmed = query.trim();
  const tokens = trimmed ? trimmed.toLowerCase().split(/\s+/) : [];
  const matched = tokens.length
    ? models.filter(m => {
        const haystack = `${m.id} ${m.name || ''}`.toLowerCase();
        return tokens.every(t => haystack.includes(t));
      })
    : models;
  const visible = matched.slice(0, MAX_VISIBLE_MODELS);
  const exactMatch = trimmed && models.some(m => m.id === trimmed);
  const fieldLabel = label || (allowDefault ? '此事项的 Magpie 模型' : '默认 Magpie 模型');
  const defaultText = `沿用默认模型${defaultModel ? ` · ${defaultModel}` : ''}`;

  const pick = value => {
    onChange(value);
    setQuery('');
    setOpen(false);
  };

  return <div className="field model-picker" ref={rootRef}>
    <span>{fieldLabel}</span>
    <button
      type="button"
      className={`model-picker-trigger${open ? ' is-open' : ''}${model ? '' : ' is-placeholder'}`}
      aria-expanded={open}
      aria-haspopup="listbox"
      onClick={() => setOpen(v => !v)}
    >
      <span className="model-picker-value">{model || (allowDefault ? defaultText : '选择或搜索模型…')}</span>
      {models.length > 0 && <small className="model-picker-count">{models.length}</small>}
      <ChevronDown size={15} className="model-picker-chevron" />
    </button>
    {open && <div className="model-picker-panel">
      <div className="model-picker-search">
        <Search size={14} />
        <input
          ref={inputRef}
          type="text"
          value={query}
          maxLength={200}
          placeholder="搜索模型 ID 或名称，或直接输入自定义 ID…"
          aria-label={`搜索${fieldLabel}`}
          onChange={e => setQuery(e.target.value)}
          onKeyDown={e => {
            if (e.key === 'Enter') {
              e.preventDefault();
              if (visible.length === 1) pick(visible[0].id);
              else if (trimmed && !exactMatch) pick(trimmed);
            }
          }}
        />
        {query && <button type="button" className="icon-button model-picker-clear" aria-label="清空搜索" onClick={() => { setQuery(''); inputRef.current?.focus(); }}><X size={13} /></button>}
      </div>
      <div className="model-picker-list" role="listbox" aria-label={fieldLabel}>
        {allowDefault && !trimmed && <button type="button" role="option" aria-selected={!model} className={`model-picker-option${!model ? ' is-selected' : ''}`} onClick={() => pick('')}>
          <span className="model-picker-option-text"><strong>{defaultText}</strong></span>
          {!model && <Check size={14} />}
        </button>}
        {trimmed && !exactMatch && <button type="button" role="option" aria-selected={model === trimmed} className={`model-picker-option is-custom${model === trimmed ? ' is-selected' : ''}`} onClick={() => pick(trimmed)}>
          <span className="model-picker-option-text"><strong>{trimmed}</strong><small>使用自定义模型 ID</small></span>
          {model === trimmed && <Check size={14} />}
        </button>}
        {visible.map(m => {
          const selected = model === m.id;
          return <button key={m.id} type="button" role="option" aria-selected={selected} className={`model-picker-option${selected ? ' is-selected' : ''}`} onClick={() => pick(m.id)}>
            <span className="model-picker-option-text">
              <strong>{m.id}</strong>
              {m.name && m.name !== m.id && <small>{m.name}</small>}
            </span>
            {selected && <Check size={14} />}
          </button>;
        })}
        {matched.length > MAX_VISIBLE_MODELS && <div className="model-picker-hint">已显示前 {MAX_VISIBLE_MODELS} / {matched.length} 个匹配项，继续输入关键词可进一步筛选</div>}
        {!visible.length && !trimmed && <div className="model-picker-hint">点击上方「拉取模型」获取列表，或直接在此输入模型 ID</div>}
        {!visible.length && trimmed && exactMatch === false && <div className="model-picker-hint">未在已拉取列表中找到匹配项，可直接点击上方条目使用该 ID</div>}
      </div>
    </div>}
  </div>;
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
