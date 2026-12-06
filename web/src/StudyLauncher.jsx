import React, { useEffect, useState } from 'react';
import { api, Button, Dialog, Field, Form, useWorkbench } from './shared';

export default function StudyLauncher() {
  const {toast} = useWorkbench();
  const [group,setGroup] = useState(null), [draft,setDraft] = useState(null);
  const [failures,setFailures] = useState([]), [error,setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    api('study-launcher',undefined,{signal:controller.signal}).then(setGroup).catch(e=>{
      if (!controller.signal.aborted) setError(e.message);
    });
    return () => controller.abort();
  },[]);
  async function configure() {
    const current = await api('study-launcher');
    setError(''); setGroup(current);
    setDraft({version:current.version,text:current.items.join('\n')});
  }
  async function launch() {
    const current = await api('study-launcher');
    setGroup(current); setError(''); setFailures([]);
    if (!current.items.length) { setDraft({version:current.version,text:''}); return; }
    const {results} = await api('study-launcher',{action:'open',version:current.version});
    const failed = results.filter(row=>!row.ok);
    setFailures(failed);
    toast('已发出 ' + (results.length-failed.length) + ' 项打开请求' + (failed.length ? '，有 ' + failed.length + ' 项失败' : ''), !!failed.length);
  }
  return <section className="panel">
    <div className="section-heading"><h2>学习资料</h2><Button className="text-button" onClick={configure}>编辑清单</Button></div>
    <div className="actions"><Button className="primary" onClick={launch}>开始学习</Button>
      <small>{group?.items.length ? group.items.length + ' 项资料' : '选择 WPS 文档，添加对话链接'}</small></div>
    {error && <p className="alert error">{error}</p>}
    {failures.map(row=><p key={row.target} className="alert error">{row.target} · {row.error}</p>)}
    {draft && <Dialog title="学习启动清单" onClose={()=>setDraft(null)} wide>
      <Form submit="保存清单" onSave={async()=>{
        const saved = await api('study-launcher',{action:'save',version:draft.version,items:draft.text.split(/\r?\n/)});
        setGroup(saved);setDraft(null);setFailures([]);toast('学习清单已保存');
      }}>
        <Field label="文档路径或网页链接" hint="每行一项。粘贴具体 AI 对话的网址，下次就能打开同一条对话。">
          <textarea rows={6} value={draft.text} onChange={event=>setDraft({...draft,text:event.target.value})}/>
        </Field>
        <Button onClick={async()=>{
          const {items} = await api('study-launcher',{action:'pick'});
          setDraft(previous=>previous && {...previous,text:[previous.text.trimEnd(),...items].filter(Boolean).join('\n')});
        }}>选择本地文档…</Button>
      </Form>
    </Dialog>}
  </section>;
}
