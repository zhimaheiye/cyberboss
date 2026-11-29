import React, { useState } from 'react';
import { Button, Dialog, Field, Form, tool, useWorkbench } from './shared';

export default function ImageMaterialActions({message}) {
  const {refresh,toast} = useWorkbench();
  const [selected,setSelected] = useState(null);
  return <>
    {message.images.map((image,index)=><div className="actions" key={image.id}>
      <small>图 {index+1} · {image.expiredAt?'临时原图已清理':image.retention==='material'?'已存为素材':image.retention==='temporary'?'临时图片':'聊天附件'}</small>
      {!image.expiredAt && image.retention!=='material' && <Button className="text-button" onClick={()=>setSelected(image)}>留作素材</Button>}
    </div>)}
    {selected && <Dialog title="留作图片素材" onClose={()=>setSelected(null)}><Form submit="保存素材" onSave={async fields=>{
      const title=fields.get('title').trim();
      await tool('cb_chat_image',{action:'keep',imageId:selected.id,messageId:message.id,title,
        description:fields.get('description').trim() || title,useWhen:fields.get('useWhen'),application:fields.get('application')});
      await refresh();setSelected(null);toast('原图与用途已保存到笔记');
    }}><Field label="素材名称" name="title" required maxLength={80} defaultValue={selected.name.replace(/\.[^.]+$/,'')}/>
      <Field label="什么时候用得上" name="useWhen" required/>
      <Field label="图中要点（可选）" name="description"/>
      <Field label="相关桌面应用（可选）" name="application" placeholder="进程名，例如 Code.exe"/>
    </Form></Dialog>}
  </>;
}
