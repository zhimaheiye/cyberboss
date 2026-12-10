import React, { useEffect, useRef, useState } from 'react';
import { api, Button, useWorkbench } from './shared';
import { evaluateMatrix, criterionLabel, optionLabel, validWeight } from './decision-matrix';
import { LinkText } from './LocalLinks';

function analysisInput(matrix) {
  const evaluation = evaluateMatrix(matrix);
  return JSON.stringify({
    决策: matrix.title.trim() || null,
    选项顺序: matrix.options.map(optionLabel),
    评价角度: matrix.criteria.map((criterion, i) => ({
      名称: criterionLabel(criterion, i), 权重: criterion.weight,
      按选项顺序评分: matrix.options.map(option => matrix.scores[criterion.id]?.[option.id] ?? null),
    })),
    按选项顺序的结果: evaluation.options.map(option => ({ 总分: option.total, 名次: option.rank })),
  });
}

const instructions = [
  '请用中文分析我这张决策加权表。分数从 0 到 10，越高越符合我的期待；总分是各项得分的加权平均。null 表示尚未填写。',
  '结合我填的具体分数和权重，说明哪些角度拉开或抵消了差距，以及各选项实际要取舍什么。遇到并列就说明并列，表格不完整时指出最值得补充的信息。',
  '根据表里的信息给出简短分析，保留我给出的权重和评分。这是一次对话分析，直接回复即可。',
].join('\n');

function Analysis({ matrix, active }) {
  const { state, openMessage, connected } = useWorkbench();
  const [record, setRecord] = useState(null), [ready, setReady] = useState(false);
  const [error, setError] = useState(''), [revision, setRevision] = useState(0);
  const attempt = useRef(null);
  const input = analysisInput(matrix);
  const prompt = instructions + '\n\n' + input;
  const latest = state.messages.findLast(message => message.decisionMatrixId === matrix.id);
  const id = latest?.id || record?.requestId;
  const run = id && state.runs.findLast(item => item.queueId === id);
  const reply = id && state.messages.findLast(message => message.replyTo === id);
  // The app already streams queue/run updates. Read this matrix's full result on
  // relevant changes, including on return after the chat has left that window.
  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    api('decision-analysis?matrixId=' + encodeURIComponent(matrix.id), undefined, { signal: controller.signal })
      .then(data => {
        if (controller.signal.aborted) return;
        if (data && attempt.current?.id === data.requestId) attempt.current = null;
        setRecord(data); setReady(true); setError('');
      })
      .catch(err => { if (!controller.signal.aborted) setError(err.message); });
    return () => controller.abort();
  }, [matrix.id, active, latest?.id, run?.status, reply?.id, connected, revision]);

  async function submit() {
    if (attempt.current?.prompt !== prompt) attempt.current = { prompt, id: crypto.randomUUID() };
    const requestId = attempt.current.id;
    const result = await api('chat', { text: prompt, requestId, decisionMatrixId: matrix.id });
    attempt.current = null;
    if (result.id === requestId) setRecord({ requestId, prompt, status: 'queued' });
    setRevision(n => n + 1);
  }
  const hasInput = matrix.title.trim() || [...matrix.options, ...matrix.criteria].some(item => item.label.trim())
    || Object.values(matrix.scores).some(row => Object.values(row).some(Number.isFinite));
  const pending = record?.status === 'queued' || record?.status === 'running';
  const stale = record && !record.prompt.endsWith('\n\n' + input);
  return <section className="panel matrix-analysis">
    <h3>AI 分析</h3>
    <div className="actions">
      <Button disabled={!ready || !hasInput || pending || matrix.criteria.some(item => item.weight != null && !validWeight(item.weight))} onClick={submit}>
        {record?.status === 'queued' ? '分析已排队' : record?.status === 'running' ? '正在分析…' : record ? '重新分析' : '分析这张表'}
      </Button>
      {record && <Button className="text-button" onClick={() => openMessage(record.messageId || record.requestId)}>在对话中查看</Button>}
    </div>
    {!hasInput && <p className="hint">写下要决定的事、选项或评分后，就可以开始分析。</p>}
    {error && <div className="alert error" role="alert">{error} <Button onClick={() => setRevision(n => n + 1)}>重新读取</Button></div>}
    {stale && <p className="hint">评分表已修改，本次分析使用提交时的内容。</p>}
    {record?.error && <p role="status" className="alert error">{record.error}</p>}
    {record?.status === 'completed' && <div className="preserve-lines"><LinkText text={record.text}/></div>}
  </section>;
}

export default function DecisionMatrixAnalysis({ matrix, active = true }) {
  return <Analysis key={matrix.id} matrix={matrix} active={active}/>;
}
