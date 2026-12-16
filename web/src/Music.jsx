import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowUpRight, Disc3, Link2, Pencil, Play, Plus, Search, SkipBack, SkipForward, Square } from 'lucide-react';
import { Button, Dialog, Empty, Field, Form, tool, useWorkbench } from './shared';
import { AskAbout } from './PageAssistant';

const invoke = args => tool('cb_music', args);
const videoUrl = song => song?.bvid ? 'https://www.bilibili.com/video/' + song.bvid + '/' + (song.page > 1 ? '?p=' + song.page : '') : '';

function SongEditor({ song, linkOnly, close, saved }) {
  const [title, setTitle] = useState(song?.title || '');
  const [artist, setArtist] = useState(song?.artist || '');
  const [link, setLink] = useState(videoUrl(song));
  const [keyword, setKeyword] = useState('');
  const [results, setResults] = useState(null);
  const [confirm, setConfirm] = useState(false);
  const linkInput = useRef(null);
  useEffect(()=>{
    if (linkOnly) {
      linkInput.current.focus();
      linkInput.current.select();
    }
  }, [linkOnly]);
  const identity = song ? { id:song.id, version:song.version } : {};

  async function search() {
    const query = keyword.trim() || [title, artist].join(' ').trim();
    if (!query) throw new Error('请先输入歌名或搜索词');
    setResults(null);
    setResults(await invoke({ action:'search', query }));
  }
  async function save(fields) {
    const changes = linkOnly ? {} : { title, artist, group:fields.get('group'), note:fields.get('note') };
    const updated = await invoke({ action:'save', ...identity, ...changes, link });
    saved(updated);
  }
  return <Dialog title={linkOnly ? '换链接 · ' + title : song ? '编辑歌曲' : '添加歌曲'} onClose={close}>
    <Form onSave={save} submit={linkOnly ? '保存链接' : '保存歌曲'}>
      {!linkOnly && <div className="field-pair">
        <Field label="歌名"><input required autoFocus value={title} maxLength={160} onChange={e=>setTitle(e.target.value)}/></Field>
        <Field label="歌手 / 版本"><input value={artist} maxLength={160} onChange={e=>setArtist(e.target.value)}/></Field>
      </div>}
      <Field label="B 站链接或 BV 号" hint={!linkOnly && '可以先保存歌名，之后再补链接。'}>
        <input ref={linkInput} value={link} required={linkOnly}
          placeholder="粘贴视频网址、分享短链或 BV 号" maxLength={4096} onChange={e=>setLink(e.target.value)}/>
      </Field>
      <div className="music-lookup">
        <div className="music-query">
          <input aria-label="B 站搜索词" value={keyword} maxLength={160} placeholder={[title,artist].filter(Boolean).join(' ') || '歌名、歌手或歌词'}
            onChange={e=>setKeyword(e.target.value)} onKeyDown={e=>{
              if (e.key==='Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); e.currentTarget.nextElementSibling.click(); }
            }}/>
          <Button onClick={search}><Search size={15}/>搜 B 站</Button>
        </div>
        {results?.length===0 && <p role="status">没有匹配的视频，试试其他关键词。</p>}
        {results?.map(video=><div key={video.bvid} className="music-result">
          <a href={videoUrl(video)} target="_blank" rel="noreferrer">{video.title}<small>{video.author} · {video.duration}</small></a>
          <Button onClick={()=>setLink(video.bvid)} disabled={link.includes(video.bvid)}>{link.includes(video.bvid) ? '已选' : '选用'}</Button>
        </div>)}
      </div>
      {!linkOnly && <>
        <Field label="分组" name="group" maxLength={80} defaultValue={song?.group || ''}/>
        <Field label="备注"><textarea name="note" rows={2} maxLength={1200} defaultValue={song?.note || ''}/></Field>
      </>}
    </Form>
    {song && !linkOnly && <div className="actions">
      {confirm ? <><Button onClick={async()=>{await invoke({action:'remove', ...identity});saved(null);}}>确认从歌单移除</Button>
        <Button onClick={()=>setConfirm(false)}>取消</Button></> : <Button className="text-button" onClick={()=>setConfirm(true)}>移除歌曲</Button>}
    </div>}
  </Dialog>;
}

export default function Music({ active }) {
  const { state, go, toast } = useWorkbench();
  const [songs, setSongs] = useState(null);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  const [query, setQuery] = useState('');
  const [group, setGroup] = useState('');
  const [playing, setPlaying] = useState(null);
  const [editor, setEditor] = useState(null);
  const player = useRef(null);
  const loaded = active || !!playing;
  useEffect(()=>{
    if (!loaded) return;
    let current = true;
    invoke({action:'list'}).then(items=>{
      if (!current) return;
      setError('');
      setSongs(items);
      setPlaying(id=>items.some(song=>song.id===id && song.bvid) ? id : null);
      setGroup(name=>items.some(song=>song.group===name) ? name : '');
    }).catch(err=>{ if (current) setError(err.message); });
    return ()=>{ current=false; };
  }, [loaded, state.pageRevisions?.music, reload]);
  useEffect(()=>{ if (!active) setEditor(null); }, [active]);
  if (!loaded) return null;
  const all = songs || [];
  const groups = [...new Set(all.map(song=>song.group).filter(Boolean))];
  const visible = all.filter(song=>(!group || song.group===group) &&
    [song.title,song.artist,song.note].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
  const queue = visible.filter(song=>song.bvid);
  const current = all.find(song=>song.id===playing) || queue[0];
  function choose(song) {
    if (!song.bvid) return setEditor({song,linkOnly:true});
    setPlaying(song.id);
    if (window.matchMedia('(max-width:1000px)').matches) player.current?.scrollIntoView({block:'nearest'});
  }
  function skip(delta) {
    const index = queue.indexOf(current);
    const next = index<0 ? (delta>0 ? 0 : queue.length-1) : (index+delta+queue.length)%queue.length;
    setPlaying(queue[next].id);
  }
  function saved(song) {
    if (!editor.song) { setQuery(''); setGroup(''); }
    setEditor(null);
    setReload(n=>n+1);
    toast(song ? '已保存《' + song.title + '》' : '已从歌单移除');
  }
  return <>
    {!active && playing && current && createPortal(<div className="music-mini">
      <Button className="text-button" onClick={()=>go('music')}><Disc3 size={16}/><span>{current.title}</span></Button>
      <Button className="icon-button" aria-label="停止播放" onClick={()=>setPlaying(null)}><Square size={15}/></Button>
    </div>, document.body)}
    <section hidden={!active} className="music-room">
      <div className="music-library">
        <div className="music-filters">
          <input type="search" value={query} aria-label="搜索歌单" placeholder="搜歌名、歌手或备注" onChange={e=>setQuery(e.target.value)}/>
          <select aria-label="分组" value={group} onChange={e=>setGroup(e.target.value)}>
            <option value="">全部 · {all.length}</option>{groups.map(name=><option key={name}>{name}</option>)}
          </select>
          <Button className="primary" onClick={()=>setEditor({})}><Plus size={16}/>加歌</Button>
        </div>
        {error && <div className="alert error">{error} <Button onClick={()=>setReload(n=>n+1)}>重新读取</Button></div>}
        {!songs && !error && <p role="status">正在读取歌单…</p>}
        {songs && !visible.length && <Empty title={all.length ? '没有匹配的歌曲' : '歌单还是空的'}/>}
        {visible.map(song=><article key={song.id} className={'music-row'+(song.id===playing?' selected':'')}>
          <Button className="music-track" onClick={()=>choose(song)}>
            {song.id===playing ? <Disc3 size={18}/> : song.bvid ? <Play size={16}/> : <Link2 size={16}/>}
            <span><strong>{song.title}</strong><small>{song.artist || song.group}</small></span>
          </Button>
          <Button className="text-button" aria-label={'更换播放链接 · '+song.title} onClick={()=>setEditor({song,linkOnly:true})}>
            {song.bvid ? '换链接' : '补链接'}
          </Button>
          <Button className="icon-button" aria-label={'编辑 · '+song.title} onClick={()=>setEditor({song})}><Pencil size={15}/></Button>
          <AskAbout id={song.id} title={song.title}/>
        </article>)}
      </div>
      {current && <aside className="music-player panel" ref={player}>
        {playing ? <iframe title={'播放 · '+current.title} allow="autoplay; fullscreen; picture-in-picture" allowFullScreen
          src={'https://player.bilibili.com/player.html?bvid='+current.bvid+'&page='+current.page+'&autoplay=1&danmaku=0'}/>
          : <button className="music-sleeve" onClick={()=>setPlaying(current.id)} aria-label={'播放 · '+current.title}>
            <span className="music-disc"><Play size={24} fill="currentColor"/></span>
          </button>}
        <div className="music-caption">
          <h2>{current.title}</h2><p>{[current.artist,current.group].filter(Boolean).join(' · ')}</p>
          {current.note && <p className="preserve-lines">{current.note}</p>}
          <div className="actions">
            <Button className="icon-button" aria-label="上一首" disabled={!queue.length} onClick={()=>skip(-1)}><SkipBack size={17}/></Button>
            <Button className="primary" onClick={()=>setPlaying(playing ? null : current.id)}>
              {playing ? <><Square size={14}/>停止</> : <><Play size={15}/>播放</>}
            </Button>
            <Button className="icon-button" aria-label="下一首" disabled={!queue.length} onClick={()=>skip(1)}><SkipForward size={17}/></Button>
            <Button className="text-button" onClick={()=>setEditor({song:current,linkOnly:true})}>换链接</Button>
            <a href={videoUrl(current)} target="_blank" rel="noreferrer">去 B 站<ArrowUpRight size={15}/></a>
          </div>
        </div>
      </aside>}
      {active && editor && <SongEditor {...editor} close={()=>setEditor(null)} saved={saved}/>}
    </section>
  </>;
}
