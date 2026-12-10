import React from 'react';
import { Plus, X } from 'lucide-react';
import { Field } from './shared';
import {
  MAX_OPTIONS, MAX_CRITERIA, newOption, newCriterion, evaluateMatrix, optionLabel, criterionLabel, validWeight,
} from './decision-matrix';

const grades = Array.from({ length: 11 }, (_, i) => i);
const sizes = Array.from({ length: MAX_OPTIONS - 1 }, (_, i) => i + 2);
const formatTotal = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 4 });

function RemoveButton({ label, onClick }) {
  return <button type="button" className="icon-button matrix-remove" aria-label={label} title={label}
    onClick={onClick}><X size={14}/></button>;
}

export default function DecisionMatrixTable({ matrix, onChange, disabled = false }) {
  const { options, criteria, scores } = matrix;
  const result = evaluateMatrix(matrix);
  function resizeOptions(next) {
    const kept = new Set(next.map(option => option.id));
    const removed = options.filter(option => !kept.has(option.id));
    const hasScores = option => criteria.some(c => scores[c.id]?.[option.id] != null);
    if (removed.some(o => o.label.trim() || hasScores(o)) &&
        !window.confirm('移除所选的 ' + removed.length + ' 个选项及其评分？')) return;
    const nextScores = Object.fromEntries(Object.entries(scores).map(([key, row]) =>
      [key, Object.fromEntries(Object.entries(row).filter(([id]) => kept.has(id)))]));
    onChange({ ...matrix, options: next, scores: nextScores });
  }

  function setSize(size) {
    const next = options.slice(0, size);
    while (next.length < size) next.push(newOption());
    resizeOptions(next);
  }
  function patchCriterion(id, patch) {
    onChange({ ...matrix, criteria: criteria.map(c => c.id === id ? { ...c, ...patch } : c) });
  }
  function removeCriterion(item, label) {
    const hasData = item.label.trim() || item.weight !== 1 || Object.keys(scores[item.id] || {}).length > 0;
    if (hasData && !window.confirm('移除「' + label + '」及这一行的评分？')) return;
    const nextScores = { ...scores };
    delete nextScores[item.id];
    onChange({ ...matrix, criteria: criteria.filter(c => c.id !== item.id), scores: nextScores });
  }
  function changeScore(criterionId, optionId, value) {
    const row = { ...scores[criterionId] };
    if (value === '') delete row[optionId];
    else row[optionId] = Number(value);
    onChange({ ...matrix, scores: { ...scores, [criterionId]: row } });
  }

  return <fieldset className="matrix-fields" disabled={disabled} aria-label="决策评分表">
    <div className="matrix-setup">
      <Field label="要做的决策"><input value={matrix.title} maxLength={120} placeholder="我想比较什么？"
        onChange={e => onChange({ ...matrix, title: e.target.value })}/></Field>
      <Field label="选项数量"><select value={options.length} onChange={e => setSize(Number(e.target.value))}>
        {sizes.map(size => <option key={size} value={size}>{size} 个</option>)}
      </select></Field>
    </div>
    <p className="matrix-hint">权重填 1–100 的整数，越大表示越重要。给每个选项打 0–10 分，越高表示越符合你的期待。</p>
    <div className="matrix-scroll" tabIndex={0} role="region" aria-label="选项与评价角度评分表">
      <table className="matrix-table">
        <thead><tr>
          <th scope="col">评价角度</th><th scope="col">权重</th>
          {options.map((opt, i) => <th key={opt.id} scope="col">
            <div className="matrix-name">
              <input aria-label={'选项 ' + (i + 1) + ' 的名称'} placeholder={optionLabel(opt, i)} value={opt.label}
                maxLength={120} onChange={e => onChange({ ...matrix, options: options.map(o =>
                  o.id === opt.id ? { ...o, label: e.target.value } : o) })}/>
              {options.length > 2 && <RemoveButton label={'移除' + optionLabel(opt, i)}
                onClick={() => resizeOptions(options.filter(o => o.id !== opt.id))}/>}
            </div>
          </th>)}
        </tr></thead>
        <tbody>{criteria.map((c, i) => {
          const label = criterionLabel(c, i);
          return <tr key={c.id}>
            <th scope="row"><div className="matrix-name">
              <input value={c.label} maxLength={120} aria-label={'评价角度 ' + (i + 1) + ' 的名称'}
                placeholder={label} onChange={e => patchCriterion(c.id, { label: e.target.value })}/>
              {criteria.length > 1 && <RemoveButton label={'移除' + label} onClick={() => removeCriterion(c, label)}/>}
            </div></th>
            <td><input className="matrix-weight" type="number" min="1" max="100" step="1" placeholder="未填"
              aria-label={label + '的权重'} aria-invalid={c.weight != null && !validWeight(c.weight)}
              value={c.weight ?? ''} onChange={e => patchCriterion(c.id, { weight: Number.isFinite(e.target.valueAsNumber) ? e.target.valueAsNumber : null })}/>
              {c.weight != null && !validWeight(c.weight) && <small>请填 1–100 的整数</small>}
            </td>
            {options.map((o, j) => <td key={o.id}>
              <select aria-label={optionLabel(o, j) + '在' + label + '的分数'} value={scores[c.id]?.[o.id] ?? ''}
                onChange={e => changeScore(c.id, o.id, e.target.value)}>
                <option value="">未填</option>{grades.map(grade => <option key={grade}>{grade}</option>)}
              </select>
            </td>)}
          </tr>;
        })}</tbody>
        <tfoot><tr>
          <th scope="row" colSpan={2}>加权总分 <small>满分 10</small></th>
          {result.options.map(o => <td key={o.id} className={o.rank === 1 ? 'matrix-leading' : ''}>
            <strong>{o.total === null ? '—' : formatTotal.format(o.total)}</strong>
            {o.rank !== null && <small>{o.tied ? '并列第 ' : '第 '}{o.rank} 名</small>}
          </td>)}
        </tr></tfoot>
      </table>
    </div>
    <div className="matrix-controls">
      <button type="button" className="secondary" disabled={criteria.length >= MAX_CRITERIA}
        onClick={() => onChange({ ...matrix, criteria: [...criteria, newCriterion()] })}><Plus size={15}/>添加角度</button>
      <span aria-live="polite">{result.complete ? '总分 = 各项（分数 × 权重）之和 ÷ 权重之和' : '还需填写' +
        [result.missingWeights && result.missingWeights + ' 个权重', result.missingScores && result.missingScores + ' 个分数']
          .filter(Boolean).join('、') + '后排名'}</span>
    </div>
  </fieldset>;
}
