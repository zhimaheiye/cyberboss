import React from 'react';
import { ArrowUpRight, Copy } from 'lucide-react';
import { Button, useWorkbench } from './shared';
import { safeHref, WorkspaceLink } from './LocalLinks';

export default function ToolEntry({ item }) {
  const { toast } = useWorkbench();
  const locator = item.locator?.trim();
  if (!locator) return null;

  const isLink = /^(?:(?:https?|obsidian):\/\/|workbench-page:)/i.test(locator) && safeHref(locator);
  if (isLink) {
    const label = /^obsidian:/i.test(locator) ? '打开笔记' : /^workbench-page:/i.test(locator) ? '打开本机网页' : '打开网页';
    return <WorkspaceLink href={locator} className="tool-entry-link" title={locator} aria-label={item.title ? label + ' · ' + item.title : label}>
      {label}<ArrowUpRight size={14} aria-hidden="true"/>
    </WorkspaceLink>;
  }
  return <Button className="tool-entry-copy text-button" title={locator} aria-label={item.title ? '复制入口 · ' + item.title : '复制入口'} onClick={async () => {
    await navigator.clipboard.writeText(locator);
    toast('工具入口已复制');
  }}><Copy size={14} aria-hidden="true"/>复制入口</Button>;
}
