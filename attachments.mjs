import { randomUUID } from 'node:crypto';
import { isUtf8 } from 'node:buffer';
import { closeSync, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';
import { attachmentLimit, zipFolder } from './attachment-zip.mjs';

export const maxAttachmentBytes = attachmentLimit;
const validId = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\.(png|jpg|gif|webp|txt|zip|bin)$/i;
const png = Buffer.from('89504e470d0a1a0a', 'hex');

export function detectMime(name, bytes) {
  const ext = extname(name).toLowerCase();
  if (ext === '.zip') return 'application/zip';
  if (bytes.length <= 6 * 1024 * 1024) {
    if (bytes.length >= 24 && bytes.subarray(0, png.length).equals(png)) return 'image/png';
    if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return 'image/jpeg';
    if (bytes.length >= 13 && /^GIF8[79]a$/.test(bytes.toString('latin1',0,6))) return 'image/gif';
    if (bytes.toString('latin1',0,4) === 'RIFF' && bytes.toString('latin1',8,15) === 'WEBPVP8') return 'image/webp';
  }
  if (bytes.length <= 64 * 1024 && !['.rar','.7z','.gz','.tar','.pdf','.docx','.pptx','.xlsx'].includes(ext)
      && isUtf8(bytes) && !/[\x00-\x08\x0e-\x1f]/.test(bytes.toString('utf8'))) return 'text/plain';
  return 'application/octet-stream';
}

export function attachmentStore(workspace) {
  const folder = resolve(workspace, 'attachments');
  function checkFolder() {
    const info = lstatSync(folder);
    if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('附件存储路径不是普通目录。');
  }
  const pathFor = (id) => {
    if (typeof id !== 'string' || !validId.test(id)) throw new Error('附件不存在。');
    return join(folder, id);
  };
  const get = id => {
    const file = pathFor(id);
    checkFolder();
    const info = lstatSync(file,{throwIfNoEntry:false});
    if (!info?.isFile() || info.nlink !== 1 || info.size > maxAttachmentBytes) throw new Error('附件不存在、不是普通文件或超出容量上限。');
    const fd = openSync(file,'r');
    try {
      const actual = fstatSync(fd);
      if (actual.ino !== info.ino || actual.dev !== info.dev || actual.size !== info.size) throw new Error('附件已变化，请重新添加。');
      return readFileSync(fd);
    } finally { closeSync(fd); }
  };
  return {
    accept(list, resolveHandoff) {
      if (list === undefined) return [];
      if (!Array.isArray(list) || list.length > 4) throw new Error('每条消息最多添加 4 个附件。');
      let total = 0;
      const decode = (data) => {
        if (typeof data !== 'string' || data.length % 4) throw new Error('附件格式无效。');
        const length = data.length / 4 * 3 - (data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0);
        if (length + total > maxAttachmentBytes) throw new Error('附件合计最多 64 MB。');
        if (!/^[A-Za-z0-9+/]*={0,2}$/.test(data)) throw new Error('附件格式无效。');
        const bytes = Buffer.from(data, 'base64');
        total += bytes.length;
        if (total > maxAttachmentBytes) throw new Error('附件合计最多 64 MB。');
        return bytes;
      };
      const files = list.map(input => {
        if (input?.sourceTask !== undefined) {
          if (!resolveHandoff || input.data !== undefined || input.entries !== undefined) throw new Error('转交附件格式无效。');
          const item = resolveHandoff(input.sourceTask,input.attachmentId);
          const bytes = get(item.id);
          if (bytes.length !== item.size) throw new Error('原附件已变化，请重新添加。');
          if ((total += bytes.length) > maxAttachmentBytes) throw new Error('附件合计最多 64 MB。');
          return { item, bytes, reused:true };
        }
        const { name, data, entries } = input ?? {};
        if (typeof name !== 'string') throw new Error('附件格式无效。');
        const bytes = entries === undefined ? decode(data) : zipFolder(entries, decode);
        const safeName = name.replace(/[\x00-\x1f\/\\]/g, '_').trim().slice(0, 160) || '附件';
        const mime = entries === undefined ? detectMime(name,bytes) : 'application/zip';
        const suffix = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp', 'text/plain': 'txt', 'application/zip': 'zip' }[mime] ?? 'bin';
        return { bytes, item: { id: `${randomUUID()}.${suffix}`, name: safeName, mime, size: bytes.length } };
      });
      if (files.reduce((size, { bytes }) => size + bytes.length, 0) > maxAttachmentBytes) throw new Error('打包后附件合计最多 64 MB。');
      if (!files.length) return [];
      mkdirSync(folder, { recursive: true, mode:0o700 });
      checkFolder();
      const saved = [];
      try {
        for (const { item, bytes, reused } of files) {
          if (reused) continue;
          const path = pathFor(item.id);
          const fd = openSync(path,'wx',0o600);
          saved.push(path);
          try { writeFileSync(fd,bytes); } finally { closeSync(fd); }
        }
      } catch (error) {
        const errors = [error];
        for (const path of saved) try { unlinkSync(path); } catch (cleanupError) { errors.push(cleanupError); }
        if (errors.length > 1) throw new AggregateError(errors,'附件存储失败，部分副本未能清理。');
        throw error;
      }
      return files.map(({ item }) => item);
    },
    get,
    remove(ids) {
      if(!ids.length)return;
      checkFolder();
      const errors=[];
      for(const id of ids){
        try{unlinkSync(pathFor(id))}
        catch(error){if(error.code!=='ENOENT')errors.push(error)}
      }
      if(errors.length)throw new AggregateError(errors,'有 '+errors.length+' 项附件副本清理失败。');
    },
    load(items) {
      if (!Array.isArray(items) || items.length > 4) throw new Error('每次最多读取 4 个附件。');
      let total=0;
      return items.map(item => {
        const bytes = get(item?.id);
        if ((total += bytes.length) > maxAttachmentBytes) throw new Error('附件合计最多 64 MB。');
        return { ...item, size:bytes.length, path:pathFor(item.id), bytes };
      });
    },
  };
}
