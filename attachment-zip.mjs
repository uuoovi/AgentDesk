import { crc32, inflateRawSync } from 'node:zlib';
import { isUtf8 } from 'node:buffer';

export const attachmentLimit = 64 * 1024 * 1024;
export const entryLimit = 5000;
const reserved = /^(?:con|prn|aux|nul|conin\$|conout\$|clock\$|com[0-9¹²³]|lpt[0-9¹²³]) *(?:\.|$)/i;

// Use Windows path rules even when validating on another platform. Never let
// two different archive names address the same file or one of its parents.
export function safeRelative(value) {
  if (typeof value !== 'string' || !value || value.length > 1000 || !value.isWellFormed()) return false;
  const parts = value.split('/');
  return parts.length <= 32 && parts.every(part => part && part.length <= 255
    && !/[\\:<>"|?*\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]|[. ]$/.test(part)
    && !reserved.test(part));
}

function pathIndex() {
  const nodes = new Map();
  return (path, directory) => {
    if (!safeRelative(path)) throw new Error('文件夹或 ZIP 包含不安全路径或 Windows 保留名。');
    const parts = path.split('/');
    let key = '';
    for (const [index, part] of parts.entries()) {
      key += '/' + part.normalize('NFC').toUpperCase();
      const last = index === parts.length - 1;
      const prior = nodes.get(key);
      if (prior && (!prior.directory || (last && (prior.explicit || !directory)))) {
        throw new Error('文件夹或 ZIP 包含重复路径或文件与目录重名。');
      }
      if (!prior || last) nodes.set(key, {directory: !last || directory, explicit: last});
      if (nodes.size > entryLimit * 2) throw new Error('文件夹或 ZIP 包含过多隐式目录。');
    }
  };
}

// Create a ZIP with UTF-8 names and stored entries. Imported archives are kept as-is.
export function zipFolder(entries, decode) {
  if (!Array.isArray(entries) || entries.length < 1 || entries.length > 2000) throw new Error('文件夹最多可包含 2000 个文件和子目录。');
  const files = [];
  const directory = [];
  const register = pathIndex();
  let offset = 0;
  let size = 0;
  for (const entry of entries) {
    const {path, data} = entry ?? {};
    const isDirectory = typeof path === 'string' && path.endsWith('/');
    const normalized = isDirectory ? path.slice(0, -1) : path;
    register(normalized, isDirectory);
    if (isDirectory && data !== undefined && data !== '') throw new Error('目录条目不能包含文件内容。');
    const name = Buffer.from(path);
    const bytes = isDirectory && data === undefined ? Buffer.alloc(0) : decode(data);
    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50);
    header.writeUInt16LE(20, 4);
    header.writeUInt16LE(0x800, 6);
    header.writeUInt16LE(33, 12); // DOS date 1980-01-01
    header.writeUInt32LE(crc32(bytes), 14);
    header.writeUInt32LE(bytes.length, 18);
    header.writeUInt32LE(bytes.length, 22);
    header.writeUInt16LE(name.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50);
    central.writeUInt16LE(20, 4);
    header.copy(central, 6, 4, 30);
    if (isDirectory) central.writeUInt32LE(0x10, 38);
    central.writeUInt32LE(offset, 42);
    files.push(header, name, bytes);
    directory.push(central, name);
    offset += header.length + name.length + bytes.length;
    size += central.length + name.length;
    if (offset + size + 22 > attachmentLimit) throw new Error('打包后附件最多 64 MB。');
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(size, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...files, ...directory, end]);
}

function decodeName(raw, utf8) {
  try {
    return new TextDecoder(utf8 || isUtf8(raw) ? 'utf-8' : 'gb18030', {fatal:true,ignoreBOM:true}).decode(raw);
  } catch (error) {
    throw new Error('ZIP 文件名编码无效，请使用 UTF-8 重新压缩。', {cause:error});
  }
}

// Validate *all* headers before inflating anything. Keep only offsets until
// each selected entry is read, so inflated data stays within the caller's quota.
export function inspectZip(bytes, { maxBytes = attachmentLimit, maxEntries = entryLimit, stripCurrent=false } = {}) {
  if (!Buffer.isBuffer(bytes) || bytes.length > attachmentLimit) throw new Error('ZIP 数据无效或超过 64 MB。');
  let end = bytes.length - 22;
  const minimum = Math.max(0, bytes.length - 65557);
  while (end >= minimum && (bytes.readUInt32LE(end) !== 0x06054b50 || end + 22 + bytes.readUInt16LE(end+20) !== bytes.length)) end--;
  if (end < minimum) throw new Error('未找到有效的 ZIP 目录，请检查文件是否完整。');
  const count = bytes.readUInt16LE(end+10);
  const directory = bytes.readUInt32LE(end+16);
  if (bytes.readUInt32LE(end+4) || bytes.readUInt16LE(end+8) !== count || count === 65535 || directory === 0xffffffff) {
    throw new Error('暂不支持分卷 ZIP 或 ZIP64，请改用普通 ZIP。');
  }
  if (count > maxEntries) throw new Error('ZIP 条目合计超过安全上限。');
  if (directory + bytes.readUInt32LE(end+12) !== end || directory + count*46 > end) throw new Error('ZIP 中央目录范围无效。');
  const register = pathIndex(), entries = [], ranges = [];
  let offset = directory, total = 0;
  for (let n=0; n<count; n++) {
    if (offset+46 > end || bytes.readUInt32LE(offset) !== 0x02014b50) throw new Error('ZIP 中央目录已损坏。');
    const flags = bytes.readUInt16LE(offset+8), method = bytes.readUInt16LE(offset+10);
    const crc = bytes.readUInt32LE(offset+16), packed = bytes.readUInt32LE(offset+20), size = bytes.readUInt32LE(offset+24);
    const length = bytes.readUInt16LE(offset+28), extra = bytes.readUInt16LE(offset+30), comment = bytes.readUInt16LE(offset+32);
    const attrs = bytes.readUInt32LE(offset+38), local = bytes.readUInt32LE(offset+42);
    const next = offset+46+length+extra+comment;
    if (next > end || bytes.readUInt16LE(offset+34) || local+30 > directory || bytes.readUInt32LE(local) !== 0x04034b50) {
      throw new Error('ZIP 文件条目边界或本地文件头无效。');
    }
    if (flags & 0x2041) throw new Error('暂不支持加密 ZIP，请先解密。');
    if (flags & ~0x080e || ![0,8].includes(method)) throw new Error('ZIP 使用了不支持的压缩方式。');
    const raw = bytes.subarray(offset+46,offset+46+length);
    if (bytes.readUInt16LE(local+6) !== flags || bytes.readUInt16LE(local+8) !== method
        || bytes.readUInt16LE(local+26) !== length || !raw.equals(bytes.subarray(local+30,local+30+length))) {
      throw new Error('ZIP 本地文件头与中央目录不一致。');
    }
    const name = decodeName(raw, flags & 0x800);
    const type = (attrs >>> 16) & 0xf000;
    if (![0,0x4000,0x8000].includes(type) || attrs & 0x400) throw new Error('ZIP 不允许符号链接或特殊文件。');
    const folder = name.endsWith('/') || Boolean(attrs & 0x10) || type === 0x4000;
    const relative=stripCurrent?name.replace(/^(?:\.\/)+/,''):name;
    const path = relative.endsWith('/') ? relative.slice(0,-1) : relative;
    const rootMarker=stripCurrent&&folder&&/^(?:\.\/)+$/.test(name);
    if(!rootMarker)register(path,folder);
    if (folder && size) throw new Error('ZIP 目录不能携带文件内容。');
    const start = local+30+length+bytes.readUInt16LE(local+28);
    let finish = start+packed;
    if (finish > directory || (method === 0 && size !== packed)) throw new Error('ZIP 数据范围或存储长度无效。');
    if ((total += size) > maxBytes) throw new Error('ZIP 解压内容合计超过容量上限。');
    if (size > 1024 * 1024 && size > packed * 300) throw new Error('ZIP 压缩率过高，已拒绝解压。');
    let check = local+14;
    if (flags & 8) {
      check = finish;
      if (bytes.readUInt32LE(check) === 0x08074b50) check += 4;
      finish = check+12;
    }
    if (finish > directory || bytes.readUInt32LE(check)!==crc || bytes.readUInt32LE(check+4)!==packed || bytes.readUInt32LE(check+8)!==size) {
      throw new Error('ZIP 的 CRC 或文件长度记录不一致。');
    }
    ranges.push([local,finish]);
    if(!rootMarker)entries.push({path,directory:folder,size,read() {
      const source = bytes.subarray(start,start+packed);
      let result = source;
      if (method === 8) {
        try {
          const {buffer,engine} = inflateRawSync(source,{maxOutputLength:Math.max(size,1),info:true});
          if (engine.bytesWritten !== packed) throw new Error('多余压缩数据');
          result = buffer;
        } catch (error) { throw new Error('ZIP 解压失败，数据损坏或实际内容超出声明大小。',{cause:error}); }
      }
      if (result.length !== size || crc32(result) !== crc) throw new Error('ZIP 内容长度或 CRC 校验失败。');
      return result;
    }});
    offset = next;
  }
  if (offset !== end) throw new Error('ZIP 目录记录数不一致。');
  ranges.sort((a,b)=>a[0]-b[0]);
  if (ranges.some(([start],i)=>i && start<ranges[i-1][1])) throw new Error('ZIP 文件数据范围重叠。');
  return {entries,total};
}

export function zipNames(bytes) {
  return inspectZip(bytes).entries.slice(0,32).map(entry=>entry.path+(entry.directory?'/':''));
}
