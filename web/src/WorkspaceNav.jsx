import React, { useEffect, useRef } from 'react';
import { LayoutDashboard, CheckSquare, CalendarCheck, Workflow, MessagesSquare, BookOpen, History, Settings2, Sparkles, Compass, GitBranch, Wrench, Network, Search, Music2, Wallet, X } from 'lucide-react';

const groups = [
  ['日常', [
    ['overview', '今天', LayoutDashboard], ['tasks', '待办事项', CheckSquare], ['resources', '个人资源中心', Wallet], ['habits', '习惯打卡', CalendarCheck],
    ['chat', '对话', MessagesSquare], ['jobs', '交给 Agent', Workflow], ['timeline', '生活时间线', History],
  ]],
  ['资料', [
    ['tools', '工具箱', Wrench], ['memory', '笔记', BookOpen], ['graph', '关系图谱', Network],
  ]],
  ['随手用', [
    ['wishes', '愿望寄存处', () => <span className="wish-mark" aria-hidden="true">愿</span>],
    ['music', '音乐播放馆', Music2],
    ['start-guide', '拖延速查', Compass], ['decisions', '减少决策', GitBranch], ['answer-book', '答案之书', Sparkles],
  ]],
];
const settings = ['settings', '设置', Settings2];
export const pageNames = new Map([...groups.flatMap(([, pages]) => pages), settings].map(([id, label]) => [id, label]));

function NavContents({ page, go, search, connected, onClose }) {
  function navLink([id, label, Icon]) {
    return <a key={id} href={`#${id}`} aria-current={page === id ? 'page' : undefined} onClick={event => {
      if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      go(id);
    }}><Icon size={17}/><span>{label}</span></a>;
  }
  return <>
    <div className="nav-brand"><a href="#overview" aria-label="CyberBoss 工作台首页" onClick={event=>{
      if(event.ctrlKey||event.metaKey||event.shiftKey||event.altKey)return;
      event.preventDefault();go('overview');
    }}><img src="/icon.svg" alt=""/><span>CyberBoss<small>个人工作台</small></span></a>
      {onClose && <button className="icon-button" onClick={onClose} aria-label="收起导航"><X size={19}/></button>}
    </div>
    <button className="workspace-search" onClick={search}><Search size={16}/>搜索工作台<kbd>Ctrl K</kbd></button>
    <nav aria-label="工作台导航" className="workspace-nav">
      {groups.map(([label, pages]) => <div className="nav-group" key={label}><h2>{label}</h2>{pages.map(navLink)}</div>)}
    </nav>
    <footer className="nav-footer">{navLink(settings)}<div><i className={`status-dot ${connected ? '' : 'offline'}`}/>{connected ? '本机已连接' : '正在重新连接'}</div></footer>
  </>;
}

export default function WorkspaceNav({ mobile, closeMobile, ...props }) {
  const drawer = useRef(null);
  useEffect(() => {
    const el = drawer.current;
    if (mobile) el.showModal(); else if (el.open) el.close();
  }, [mobile]);
  useEffect(() => {
    const desktop = window.matchMedia('(min-width:721px)');
    const closeOnDesktop = event => { if (event.matches) closeMobile(); };
    desktop.addEventListener('change', closeOnDesktop);
    return () => desktop.removeEventListener('change', closeOnDesktop);
  }, [closeMobile]);
  return <>
    <aside className="workspace-rail"><NavContents {...props}/></aside>
    <dialog ref={drawer} className="workspace-drawer" aria-label="工作台导航" onCancel={closeMobile}
      onClick={event => { if (event.target === drawer.current) closeMobile(); }}>
      <div className="workspace-rail"><NavContents {...props} onClose={closeMobile}/></div>
    </dialog>
  </>;
}
