import { closeSync, fstatSync, lstatSync, openSync, opendirSync, readSync, realpathSync } from 'node:fs';
import { basename, isAbsolute, relative, resolve } from 'node:path';
import { safeText } from './events.mjs';
import {privatePath} from './material-privacy.mjs';
import projectSources from './source-guard.js';

const textLimit = 48 * 1024;
const within = (root, path) => {
  const location = relative(root, path);
  return !isAbsolute(location) && location.split(/[\\/]/)[0] !== '..';
};

function list(path) {
  const directory = opendirSync(path);
  const entries = [];
  let exhausted=false;
  try {
    for (let scanned = 0; scanned < 150 && entries.length < 18; scanned++) {
      const entry = directory.readSync();
      if (!entry) {exhausted=true;break;}
      const label=entry.name+(entry.isDirectory()?'/':'');
      if(!entry.name.startsWith('.')&&!entry.isSymbolicLink()&&!privatePath(label))entries.push(label);
    }
  } finally { directory.closeSync(); }
  if(!exhausted)entries.push('…预览不完整，仅展示部分目录项');
  return JSON.stringify(entries);
}

export function sourceMissing(input,checkSource) {
  const prompt=input?.prompt||'';
  if(projectSources.deskReview(input??{}))return false;
  if(projectSources.needsWorkspace(input??{}))return true;
  if(input?.workspace||input?.attachments?.length||!prompt||/[\x60]{3}[\s\S]+[\x60]{3}/i.test(prompt))return false;
  const intent=/检查|分析|审查|核查|审计|复核|排查|找出|查看|读取|修复|审阅|review|audit|inspect|debug|check/i;
  const subject=/(?:当前|本地|这个|现有|我的|我们|本机|已有|这份|本)(?:的)?(?:项目|工程|源码|仓库|代码库|代码)|(?:this|current|existing|local)\s+(?:project|repo(?:sitory)?|codebase)/i;
  const needs=intent.test(prompt)&&(subject.test(prompt)||/构建脚本|项目源码/.test(prompt)&&!/如何|怎么|怎样|教程|示例|举例|新建|从零|假设|通用建议/.test(prompt));
  return needs&&!taskInputs({prompt,messages:[]},undefined,checkSource).sourceCount;
}
// Stage instructions and prior model reports are context, never a file grant.
export function sourceIntent(task) {
  return task.flow?.intent ?? task.sourceIntent ?? task.prompt;
}
export function taskInputs(task,materials,checkSource) {
  const roots = new Map();
  const warnings=[];
  function add(id, path) {
    try {
      if(/^[\\/]{2}/.test(path))throw Error('请先把网络路径里的资料拖入对话');
      const canonical = realpathSync(path);
      const info = lstatSync(canonical);
      if ((!info.isDirectory() && !info.isFile()) || [...roots.values()].some((root) => root.path === canonical)) return;
      if(privatePath(canonical+(info.isDirectory()?'/':''))||info.isFile()&&info.nlink>1)throw Error('受保护的文件');
      if(info.isDirectory()&&resolve(canonical,'..')===canonical)throw Error('不能读取整个磁盘');
      roots.set(id, { path: canonical, directory: info.isDirectory() });
    } catch(error) { warnings.push('无法访问 '+JSON.stringify(basename(path))+' · '+(error.code||error.message)); }
  }
  if (task.workspace) add('project', task.workspace);
  if (materials) add('materials',materials);
  const inputs = [...task.messages.filter(({ kind }) => kind === 'user').map(({ text }) => text).reverse(), sourceIntent(task)];
  let source = 1;
  for (const input of inputs) {
    const named=[...String(input||'').matchAll(/["“`]([^"”`\r\n]+)["”`]/g)].map(m=>m[1]);
    // Bare paths are accepted as an entire line. Do not accidentally grant C:\A from C:\A B\file.
    for(const line of String(input||'').split(/\r?\n/)){
      const candidate=line.trim().replace(/^(?:路径|工程目录|项目目录|文件夹|项目|读取|检查|工作区)\s*[：:]?\s*/,'');
      if(/^[a-z]:[\\/][^"*?<>|]+$/i.test(candidate))named.push(candidate);
      if(/^\\\\[^\\]+\\/.test(candidate))warnings.push('网络目录请先拖入对话或保存到本机。');
    }
    for (const path of named) {
      if (source > 4) break;
      if (!isAbsolute(path) || (process.platform === 'win32' && !/^[a-z]:[\\/]/i.test(path))
          || resolve(path, '..') === resolve(path)) continue;
      const count = roots.size;
      add(`source-${source}`, path);
      if (roots.size !== count) source++;
    }
    if (source > 4) break;
  }
  // Check canonical named paths before listing or sharing any text. Prepared
  // attachments and sandbox projects have already been granted separately.
  for(const [id,root] of roots)if(id.startsWith('source-'))checkSource?.(root.path);
  const listing = [...roots].map(([id, { path, directory }]) => {
    try { return `${id} ${JSON.stringify(basename(path))} ${directory ? list(path) : '（已指定文件）'}`; }
    catch(error) { warnings.push('无法列出 '+id+' · '+(error.code||error.message));roots.delete(id);return ''; }
  }).join('\n').slice(0, 4000);
  const overview=[listing,...warnings.slice(0,4)].filter(Boolean).join('\n');
  return {overview,warnings,sourceCount:roots.size,firstSource:roots.get('source-1'),inspect(request) {
    const root = roots.get(request?.root);
    const path = request?.path;
    if (!root || typeof path !== 'string' || !path || isAbsolute(path) || path.includes(':')
        || (path !== '.' && path.split(/[\\/]/).some((part) => !part || part.startsWith('.') || /[. ]$/.test(part)
          || /^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(part)))) {
      throw new Error('需要已授权的根编号和其中的相对路径。');
    }
    if (!root.directory && path !== '.') throw new Error('此范围仅包含用户指定的文件，请用 "." 读取。');
    const location=root.directory ? resolve(root.path,path) : root.path;
    const entry=lstatSync(location);
    if(entry.isSymbolicLink())throw new Error('内置读取不跟随链接。');
    if(privatePath(path+(entry.isDirectory()?'/':'')))throw new Error('内置读取已排除凭据文件。');
    const target = realpathSync(location);
    if (!within(root.path, target) || relative(root.path, target).split(/[\\/]/).some((part) => part.startsWith('.'))) {
      throw new Error('路径超出了已指定的范围。');
    }
    const info = lstatSync(target);
    if(privatePath(relative(root.path,target)+(info.isDirectory()?'/':'')))throw new Error('内置读取已排除凭据文件。');
    if (info.isDirectory()) return list(target);
    if (!info.isFile() || info.nlink>1 || info.size > textLimit) throw new Error('内置读取仅支持不超过 48 KB 的普通 UTF-8 文本。');
    const file = openSync(target, 'r');
    try {
      const actual=fstatSync(file);
      if (!actual.isFile()||actual.ino!==info.ino||actual.dev!==info.dev) throw new Error('只能读取未被替换的普通文本文件。');
      const bytes = Buffer.alloc(textLimit + 1);
      const length = readSync(file, bytes, 0, bytes.length);
      if (length > textLimit) throw new Error('文件已超出内置读取大小。');
      const contents = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes.subarray(0, length));
      if (contents.includes('\0')) throw new Error('无法读取二进制内容。');
      if(safeText(contents,contents.length+512)!==contents)throw new Error('该文件可能包含凭据，请先提供去敏副本。');
      return contents;
    } finally { closeSync(file); }
  } };
}
