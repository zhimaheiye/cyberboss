import React, { useId, useState } from 'react';
import { Button, Field, Form, tool, useWorkbench } from './shared';

export default function AppReminder({source,id}) {
  const {state,refresh,toast} = useWorkbench();
  const options = useId();
  const [editing,setEditing] = useState(false);
  const fg = state.foreground;
  if (!fg?.supported) return null;
  const bindings = fg.links.filter(link => link.source === source && link.id === id);
  return <section><div className="actions">
    <Button onClick={()=>setEditing(!editing)}>添加应用提醒</Button>
    {bindings.map(binding => <span key={binding.key}>{binding.application} · {binding.once ? '一次' : '每天首次'}
      <Button onClick={async()=>{
        await tool('cb_foreground',{action:'remove',source,id,key:binding.key});await refresh();
      }} aria-label={'取消 ' + binding.application + ' 提醒'}>取消</Button></span>)}
  </div>{editing && <Form submit="保存应用提醒" onSave={async d=>{
    await tool('cb_foreground',{action:'set',source,id,application:d.get('application'),once:d.has('once')});
    await refresh();setEditing(false);toast('应用提醒已保存');
  }}><Field label="应用进程名" hint="可选最近使用的应用，也可以直接填写进程名。">
    <input list={options} name="application" placeholder="例如 Code.exe" required/>
  </Field><datalist id={options}>{fg.recent.map(name=><option key={name} value={name}/>)}</datalist>
    <label className="check"><input type="checkbox" name="once" defaultChecked/>只提醒一次</label>
  {state.settings.foregroundEnabled === false && <small>前台感知已关闭，可在设置中开启。</small>}
  </Form>}</section>;
}
