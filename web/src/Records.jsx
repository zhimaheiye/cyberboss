import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Plus, Search, FileText, BookOpen, Network, Pencil, ArrowLeft } from 'lucide-react';
import { AskAbout } from './PageAssistant';
import { useWorkbench, tool, api, Button, Dialog, Form, Field, Empty, localDate } from './shared';
import TaskHistory from './TaskHistory';
import LifeTimeline from './LifeTimeline';
import { LinkText } from './LocalLinks';
import AppReminder from './AppReminder';
import ReflectionForm from './ReflectionForm';
import { reflectionSections, readReflection, reflectionMarkdown, reflectionName } from './reflection-template';

function NoteBody({text,onFollow}) {
  const parts = [], pattern = /(?:```[\s\S]*?(?:```|$))|\[\[([^\]\n]+)\]\]/g;
  let start = 0;
  for (const match of text.matchAll(pattern)) {
    parts.push(<LinkText key={'t'+start} text={text.slice(start,match.index)}/>);
    const [target,label] = (match[1] || '').split('|');
    const name = target.split('#')[0];
    parts.push(name ? <a key={'n'+match.index} href={'/#note='+encodeURIComponent(name.replace(/\.md$/i,'')+'.md')} onClick={event=>{
      if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      event.preventDefault();onFollow(name.replace(/\.md$/i,'')+'.md');
    }}>{label || target}</a> : <React.Fragment key={'c'+match.index}>{match[0]}</React.Fragment>);
    start = match.index + match[0].length;
  }
  return <>{parts}<LinkText text={text.slice(start)}/></>;
}

function ReflectionReading({ values, onFollow }) {
  return <article className="reflection-reading">
    <header>
      {values.date && <time dateTime={values.date}>{values.date}</time>}
      {values.topic && <h3><NoteBody text={values.topic} onFollow={onFollow}/></h3>}
    </header>
    {reflectionSections.map(section => {
      const filled = section.fields.filter(field => values[field.key]?.trim());
      if (!filled.length) return null;
      return <section key={section.title}>
        <h3>{section.title}</h3>
        {filled.map(field => <div key={field.key}>
          {field.label && <h4>{field.label}</h4>}
          <p><NoteBody text={values[field.key]} onFollow={onFollow}/></p>
        </div>)}
      </section>;
    })}
  </article>;
}

export function NoteEditor({ note, close, onSaved }) {
  const { toast, openGraph } = useWorkbench();
  const [current,setCurrent]=useState(note),[mode,setMode]=useState(note.name?'read':note.template==='reflection'?'reflection':'edit'),[removing,setRemoving]=useState(false);
  const reflection=useMemo(()=>readReflection(current.text),[current.text]);
  const [renaming,setRenaming]=useState(false);
  const [trail,setTrail]=useState([]);
  const body=useRef(null), sequence=useRef(0);
  async function follow(name,back=false) {
    const request=++sequence.current;
    try {
      const next=await tool('cb_memory',{action:'read',name});
      if (request!==sequence.current) return;
      setTrail(t=>back?t.slice(0,-1):[...t,current.name]);setCurrent(next);
      body.current?.closest('.dialog-body')?.scrollTo(0,0);
    } catch (error) { if (request===sequence.current) toast('无法打开「'+name+'」：'+error.message,true); }
  }
  async function saved() { onSaved?.(); close(); }
  async function saveReflection(values) {
    const text=reflectionMarkdown(values);
    const result=await tool('cb_memory',current.name
      ? {action:'write',name:current.name,text,expectedText:current.text}
      : {action:'create',name:reflectionName(values),text});
    setCurrent({name:result.name,text});
    setMode('read');
    toast('破立行记录已保存');
    onSaved?.();
  }
  return <Dialog title={current.name || (mode==='reflection'?'写破立行记录':'新的笔记')} onClose={close} wide>
    {mode==='read' ? <><div className="actions note-reading-actions">{trail.length>0&&<Button onClick={()=>follow(trail.at(-1),true)}><ArrowLeft size={15}/>返回上一份笔记</Button>}
      <Button onClick={()=>setMode(reflection?'reflection':'edit')}><Pencil size={15}/>{reflection?'继续填写':'编辑内容'}</Button>
      <Button onClick={()=>{close();openGraph(`note:${encodeURIComponent(current.name)}`);}}><Network size={15}/>在图谱中查看</Button>
      </div><div ref={body} className={reflection?'note-reading-body':'source-text note-reading-body'}>{reflection
        ? <ReflectionReading values={reflection} onFollow={follow}/>
        : <NoteBody text={current.text} onFollow={follow}/>}</div><div className="actions">
      {reflection && <Button className="text-button" onClick={()=>setMode('edit')}>编辑 Markdown 原文</Button>}
      <Button className="text-button" onClick={()=>setRenaming(true)}>重命名</Button><Button className="text-button" onClick={()=>setRemoving(true)}>移到回收站</Button>
    </div><AppReminder source="note" id={current.name}/></> : mode==='reflection'
      ? <ReflectionForm values={reflection || {date:note.date,topic:''}} isNew={!current.name} onSave={saveReflection}/>
      : <Form onSave={async d=>{
      const name=d.get('name').trim().replace(/\.md$/i,'')+'.md',text=d.get('text');
      await tool('cb_memory',{action:'write',name,text,...(current.name?{expectedText:current.text}:{})});
      toast('笔记已保存'); await saved();
    }}><Field label="笔记名称" name="name" defaultValue={current.name||''} readOnly={!!current.name} required maxLength={123}/>
      <Field label="内容"><textarea name="text" defaultValue={current.text||''} rows={16} maxLength={200000}/></Field>
    </Form>}
    {renaming&&<Dialog title="重命名笔记" onClose={()=>setRenaming(false)}><Form onSave={async d=>{
      const result=await api('notes/manage',{action:'rename',name:current.name,newName:d.get('name').trim().replace(/\.md$/i,'')+'.md',expectedText:current.text});
      setCurrent(result);setRenaming(false);onSaved?.();toast('名称已更新');
    }}><Field label="笔记名称" name="name" defaultValue={current.name.replace(/\.md$/i,'')} required maxLength={120}/></Form></Dialog>}
    {removing&&<Dialog title="移到回收站" onClose={()=>setRemoving(false)}><p>笔记会移入本机数据目录的 memory/.trash 文件夹。</p><Button onClick={async()=>{
      await api('notes/manage',{action:'trash',name:current.name,expectedText:current.text});toast('已移到笔记回收站');await saved();
    }}>确认移入</Button></Dialog>}
  </Dialog>;
}

export function Memory() {
  const {noteRevision}=useWorkbench();const [items,setItems]=useState([]),[query,setQuery]=useState(''),[editing,setEditing]=useState(null),[loading,setLoading]=useState(true),[error,setError]=useState('');
  const [more,setMore]=useState(false),[activeQuery,setActiveQuery]=useState('');
  const requests=useRef(0);
  async function load(q=query.trim(),offset=0) {
    const request=++requests.current;
    setLoading(true);setError('');
    try {
      const page=await tool('cb_memory',{action:q?'search':'list',query:q,offset});
      if(request!==requests.current)return;
      setItems(prev=>offset?[...prev,...page]:page);setMore(page.length===100);setActiveQuery(q);
    }catch(e){if(request===requests.current)setError(e.message);}finally{if(request===requests.current)setLoading(false);}
  }
  useEffect(()=>{void load(activeQuery);return ()=>{requests.current++;};},[noteRevision]);
  return <div className="collection-view">
    <div className="collection-bar"><form className="collection-search" onSubmit={e=>{e.preventDefault();void load();}}>
      <div className="search-input"><Search size={16}/><input type="search" aria-label="搜索笔记" placeholder="搜索文件名或正文" value={query} onChange={e=>setQuery(e.target.value)}/></div>
      <button className="secondary">查找</button></form>
      <div className="collection-bar-end">
        <Button onClick={()=>setEditing({template:'reflection',date:localDate()})}><BookOpen size={16}/>写破立行记录</Button>
        <Button className="primary" onClick={()=>setEditing({})}><Plus size={16}/>写笔记</Button>
      </div>
    </div>
    {error&&<div role="alert" className="alert error">{error}</div>}
    <p className="collection-caption" role="status">{loading?'正在读取笔记…':error?'':`${more?'已显示 ':''}${items.length} 份笔记`}</p>
    {items.length>0 && <ul className="collection-list" aria-label="笔记" aria-busy={loading}>{items.map(item=>{
      const title=item.name.replace(/\.md$/i,'');
      const lines=item.preview.trim().split(/\r?\n/);
      if(lines[0]?.replace(/^#+\s*/, '').trim()===title)lines.shift();
      const isReflectionStart=lines[0]?.startsWith('日期：') && lines[2]?.startsWith('书 / 播客 / 主题：') && lines[4]==='## 本次我想记录的核心触动';
      const preview=isReflectionStart
        ? lines.filter(line=>line.startsWith('> ')).map(line=>line.slice(2)).join(' ')
        : lines.join(' ').trim();
      return <li className="collection-row" key={item.name}>
        <span className="collection-symbol note-symbol" aria-hidden="true"><FileText size={17}/></span>
        <div className="collection-main"><h3><Button className="collection-title" onClick={async()=>setEditing(await tool('cb_memory',{action:'read',name:item.name}))}>{title}</Button></h3>
          {preview && <p className="collection-preview"><LinkText text={preview}/></p>}
        </div><AskAbout id={item.name} title={title}/>
      </li>;
    })}</ul>}
    {!loading&&!error&&!items.length && <Empty title={activeQuery?'没有匹配的笔记':'还没有笔记'}>{activeQuery?'可以试试文件名或正文里的另一个词。':'用「写笔记」保存内容，也可以在对话中请 Agent 记录。'}</Empty>}
    {more && <Button className="collection-more secondary" disabled={loading} onClick={()=>load(activeQuery,items.length)}>继续浏览笔记</Button>}
    {editing&&<NoteEditor note={editing} close={()=>setEditing(null)} onSaved={()=>load(activeQuery)}/>}
  </div>;
}
export function Timeline() {
  const {refresh}=useWorkbench();const [adding,setAdding]=useState(false);
  return <><div className="page-toolbar"><p>自动记录的日常活动、睡眠与计划，以及任务的完成与更正，按时间保留。</p><Button className="primary" onClick={()=>setAdding(true)}><Plus size={16}/>记下一刻</Button></div><LifeTimeline/><TaskHistory timeline/>
    {adding&&<Dialog title="记下一刻" onClose={()=>setAdding(false)}><Form onSave={async d=>{await tool('cb_observe',{action:'append',text:d.get('text'),source:d.get('source'),evidence:'user'});await refresh();setAdding(false);}}><Field label="发生了什么"><textarea name="text" rows={6} required/></Field><Field label="来源" name="source" defaultValue="用户手动记录" required/></Form></Dialog>}
  </>;
}
