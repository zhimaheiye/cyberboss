import React, { useId, useState } from 'react';
import { Button, Field, Form, tool, useWorkbench } from './shared';

export default function AppReminder({source,id}) {
  const {state,refresh,toast} = useWorkbench();
  const options = useId();
  const [editing,setEditing] = useState(false);
  const fg = state.foreground;
  if (!fg?.supported) return null;
  const binding = fg.links.find(link => link.source === source && link.id === id);
  return <section><div className="actions">
    <Button onClick={()=>setEditing(!editing)}>{binding ? '使用 ' + binding.application + ' 时提醒' : '使用某个应用时提醒我'}</Button>
    {binding && <Button onClick={async()=>{
      await tool('cb_foreground',{action:'remove',source,id,key:binding.key});await refresh();setEditing(false);
    }}>取消应用提醒</Button>}
  </div>{editing && <Form submit="保存应用提醒" onSave={async d=>{
    await tool('cb_foreground',{action:'set',source,id,application:d.get('application')});
    await refresh();setEditing(false);toast('应用提醒已保存');
  }}><Field label="应用进程名" hint="可选最近使用的应用，也可以直接填写进程名。">
    <input list={options} name="application" defaultValue={binding?.application || ''} placeholder="例如 Code.exe" required/>
  </Field><datalist id={options}>{fg.recent.map(name=><option key={name} value={name}/>)}</datalist>
  {state.settings.foregroundEnabled === false && <small>前台感知已关闭，可在设置中开启。</small>}
  </Form>}</section>;
}
