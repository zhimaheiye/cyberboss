import React, { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, Search, X } from 'lucide-react';
import { Button, Field } from './shared';

const MAX_VISIBLE_MODELS = 80;

export function ApiModelField({ model, onChange, models = [], allowDefault = false, defaultModel = '', label }) {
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
  const fieldLabel = label || '主模型';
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
