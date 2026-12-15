import React, { useEffect, useState } from 'react';
import { Plus, Save } from 'lucide-react';
import { api, Button, fmt, useWorkbench, usePageFocus } from './shared';
import DecisionMatrixTable from './DecisionMatrixTable';
import DecisionMatrixAnalysis from './DecisionMatrixAnalysis';
import { newMatrix } from './decision-matrix';

export default function DecisionMatrices({ active, focus }) {
  const [entries, setEntries] = useState(null);
  const [selected, setSelected] = useState('');
  const [loadError, setLoadError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [saving, setSaving] = useState(false);
  const loaded = entries !== null;
  const { state } = useWorkbench();
  const entry = entries?.find(item => item.matrix.id === selected);
  usePageFocus(active, 'matrix', entry?.matrix.revision ? selected : undefined,
    entry?.dirty ? '评分表有未保存的修改' : entry?.matrix.title || '决策加权');

  useEffect(() => {
    if (!active || saving) return;
    let current = true;
    setLoadError('');
    api('decision-matrices').then(({ items }) => {
      if (!current) return;
      const initial = items.length ? items : [newMatrix()];
      setEntries(list => {
        if (!list) return initial.map(matrix => ({ matrix, dirty: !matrix.revision }));
        const saved = new Map(items.map(matrix => [matrix.id, matrix]));
        const merged = list.map(entry => {
          const next = saved.get(entry.matrix.id);
          saved.delete(entry.matrix.id);
          if (!next || next.revision <= entry.matrix.revision) return entry;
          if (entry.dirty) return { ...entry, conflict: next, error: '已保存版本已更新，当前草稿已保留。' };
          return { matrix: next };
        });
        return [...Array.from(saved.values(), matrix => ({ matrix })), ...merged];
      });
      setSelected(id => id || initial[0].id);
    }).catch(error => { if (current) setLoadError(error.message); });
    return () => { current = false; };
  }, [active, saving, attempt, state.pageRevisions?.matrix]);

  useEffect(() => {
    if (!loaded || !focus) return;
    setEntries(list => {
      const existing = list.find(item => item.matrix.id === focus.id);
      if (!existing) return [{ matrix: focus }, ...list];
      if (existing.dirty || existing.matrix.revision >= focus.revision) return list;
      return list.map(item => item === existing ? { matrix: focus } : item);
    });
    setSelected(focus.id);
  }, [loaded, focus]);

  if (!loaded) return <div hidden={!active}>
    {loadError ? <div className="alert error" role="alert">{loadError}
      <Button onClick={() => setAttempt(value => value + 1)}>重新读取评分表</Button>
    </div> : <p className="hint" role="status">正在读取评分表…</p>}
  </div>;
  if (!entry) return null;
  const { matrix } = entry;

  function replaceEntry(id, patch) {
    setEntries(list => list.map(item => item.matrix.id === id ? { ...item, ...patch } : item));
  }
  function addMatrix() {
    const fresh = newMatrix();
    setEntries(list => [{ matrix: fresh, dirty: true }, ...list]);
    setSelected(fresh.id);
  }
  async function save(value = matrix) {
    if (saving) return;
    setSaving(true);
    try {
      const saved = await api('decision-matrices', { matrix: value, revision: value.revision });
      replaceEntry(value.id, { matrix: saved, dirty: false, error: '', conflict: null });
    } catch (error) {
      replaceEntry(value.id, { error: error.message });
      if (error.status === 409) {
        const { items } = await api('decision-matrices');
        replaceEntry(value.id, { conflict: items.find(item => item.id === value.id) });
      }
    } finally {
      setSaving(false);
    }
  }
  function saveCopy() {
    const copy = { ...matrix, id: crypto.randomUUID(), revision: 0 };
    setEntries(list => [{ matrix: copy, dirty: true }, ...list.map(item => item.matrix.id === selected ? { matrix: entry.conflict } : item)]);
    setSelected(copy.id);
    return save(copy);
  }
  return <div className="collection-view" hidden={!active}>
    {loadError && <div className="alert error" role="alert">{loadError}<Button onClick={() => setAttempt(n => n+1)}>重新读取</Button></div>}
    <div className="collection-bar">
      <label>评分表　<select value={selected} disabled={saving} onChange={event => setSelected(event.target.value)}>
        {entries.map(({ matrix: item, dirty }, index) => <option key={item.id} value={item.id}>
          {item.title.trim() || item.options.map(option => option.label.trim()).filter(Boolean).join(' / ') || '未命名评分表 ' + (index + 1)}{dirty ? ' · 未保存' : ''}
        </option>)}
      </select></label>
      <div className="collection-bar-end">
        <Button onClick={addMatrix} disabled={saving}><Plus size={15}/>新建评分表</Button>
        <Button className="primary" disabled={saving || !entry.dirty || !!entry.conflict} onClick={() => save()}><Save size={15}/>保存评分表</Button>
      </div>
    </div>
    <small className="muted" role="status">{saving ? '正在保存…' : entry.dirty ? '当前填写尚未保存' : '已保存到本机 · ' + fmt(matrix.updatedAt)}</small>
    {entry.error && <div className="alert error" role="alert">{entry.error}
      {entry.conflict && <div className="actions">
        <Button disabled={saving} onClick={saveCopy}>将当前填写另存为新表</Button>
        <Button disabled={saving} onClick={() => replaceEntry(selected, { matrix: entry.conflict, dirty: false, conflict: null, error: '' })}>放弃本页修改，载入已保存版本</Button>
      </div>}
    </div>}
    <DecisionMatrixTable key={selected} matrix={matrix} disabled={saving} onChange={next => replaceEntry(selected, { matrix: next, dirty: true, error: entry.conflict ? entry.error : '' })}/>
    <DecisionMatrixAnalysis matrix={matrix} active={active}/>
  </div>;
}
