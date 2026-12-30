import { randomUUID } from 'node:crypto';
import {privatePath} from './material-privacy.mjs';
import { lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';

const limit = 128 * 1024;
const transientRename = new Set(['EBUSY','EPERM','EACCES']);
// This operation is synchronous to preserve the surrounding compare-and-commit.
// Bound the entire contention backoff to 120 ms and recheck both files each time.
const delays = [15,35,70];
const pause = new Int32Array(new SharedArrayBuffer(4));
function replaceChecked(parent, target, previous, expected, temporary, replacement) {
  const staged = lstatSync(temporary);
  for (let attempt = 0; ; attempt++) {
    if (realpathSync(parent) !== parent)
      throw new Error('目标目录发生变化，本次编辑未提交。');
    for (const [path, initial, bytes] of [[target, previous, expected], [temporary, staged, replacement]]) {
      const now = lstatSync(path, { throwIfNoEntry: false });
      if (!now?.isFile() || now.isSymbolicLink() || now.nlink !== 1 || now.dev !== initial.dev ||
          now.ino !== initial.ino || now.size !== bytes.length || !readFileSync(path).equals(bytes))
        throw new Error('文件正在变化，本次编辑未提交。');
    }
    try { renameSync(temporary, target); return; }
    catch (error) {
      if (!transientRename.has(error.code)) throw error;
      if (attempt >= delays.length) throw new Error('文件被占用或没有替换权限，未提交。请检查文件占用和写权限。', {cause:error});
      Atomics.wait(pause, 0, 0, delays[attempt]);
    }
  }
}

export function applyProjectEdit(workspace, edit) {
  if (!workspace || !edit || typeof edit.path !== 'string' || !edit.path || isAbsolute(edit.path)||privatePath(edit.path)
      || /[<>:"|?*\u0000-\u001f]/.test(edit.path) || edit.path.split(/[\\/]/).some((part) => !part || /[. ]$/.test(part)
        || /^(?:\.git|\.ssh|\.aws|\.env(?:\..*)?|credentials?|secrets?|id_rsa|[^\\/]+\.(?:pem|pfx|key))(?:\.json)?$/i.test(part)
        || /^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(part))
      || typeof edit.after !== 'string' || (edit.before !== null && typeof edit.before !== 'string')) {
    throw new Error('需要所选项目内的相对路径，以及准确的原文和新内容。');
  }
  const replacement = Buffer.from(edit.after, 'utf8');
  if (replacement.length > limit || edit.after.includes('\0')) throw new Error('内置编辑只支持不超过 128 KB 的文本。');
  const root = realpathSync(workspace);
  const requested = resolve(root, edit.path);
  const targetDir = dirname(requested);
  if (edit.before === null) {
    const relDir = relative(root, targetDir);
    if (isAbsolute(relDir) || relDir === '..' || relDir.startsWith(`..${sep}`) || relDir.toLowerCase().split(sep).includes('.git')) {
      throw new Error('编辑路径超出所选项目。');
    }
    if (relDir && relDir !== '.') {
      let cur = root;
      for (const part of relDir.split(sep)) {
        cur = join(cur, part);
        const stat = lstatSync(cur, { throwIfNoEntry: false });
        if (!stat) mkdirSync(cur);
        else if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('目标父路径不是普通目录。');
      }
    }
  }
  const parent = realpathSync(targetDir);
  const location = relative(root, parent);
  if (isAbsolute(location) || location === '..' || location.startsWith(`..${sep}`) || location.toLowerCase().split(sep).includes('.git')) {
    throw new Error('编辑路径超出所选项目。');
  }
  const target = join(parent, basename(requested));
  const previous = lstatSync(target, { throwIfNoEntry: false });
  if (edit.before === null) {
    if (previous) throw new Error('文件已存在，不能作为新文件创建。');
    writeFileSync(target, replacement, { flag: 'wx' });
  } else {
    if (!previous?.isFile() || previous.isSymbolicLink() || previous.nlink>1 || previous.size > limit) throw new Error('仅支持项目里的小型普通文本文件。');
    const expected = Buffer.from(edit.before, 'utf8');
    if (!readFileSync(target).equals(expected)) throw new Error('原文不匹配，磁盘文件未改动。请重新读取或核对原文。');
    const temporary = join(parent, `.agent-desk-${randomUUID()}.tmp`);
    writeFileSync(temporary, replacement, { flag: 'wx', mode: previous.mode & 0o777 });
    try { replaceChecked(parent, target, previous, expected, temporary, replacement); }
    finally {
      if (realpathSync(parent) !== parent) throw new Error('暂存目录发生变化，已停止清理。');
      try { unlinkSync(temporary); } catch (error) { if(error.code!=='ENOENT')throw error; }
    }
  }
  if (statSync(target).size !== replacement.length || !readFileSync(target).equals(replacement)) throw new Error('写入后的文件内容未通过回读验收。');
  return relative(root, target);
}
