'use strict';
// 星港中枢 · 可视化文件管理器（v4.5.0）：Ubuntu 全盘 / 云巢 / 备份 / Nginx + 重命名 / 移动 / 复制 + 强删除保护
const fs = require('fs');
const path = require('path');
const os = require('os');
const config = require('./config');
const { httpError, safeJoin, isInside } = require('./util');

const ROOTS = {
  system: { label: 'Ubuntu 根目录', path: '/' },
  cloudnest: { label: '小缘总管', path: config.CLOUDNEST_DIR },
  backups: { label: '备份目录', path: config.BACKUP_DIR },
  nginx: { label: 'Nginx 配置', path: config.NGINX_CONF_ROOT },
};
const ROOT_ORDER = ['system', 'cloudnest', 'backups', 'nginx'];
const MAX_EDIT = 1024 * 1024;
const MAX_UPLOAD = 100 * 1024 * 1024;

function resolvePath(root, rel) {
  const t = safeJoin(root, rel == null ? '' : rel);
  if (!t) throw httpError(400, '路径不合法：不能超出当前目录根范围');
  return t;
}

// 伪文件系统只读；关键系统顶层目录与面板自身目录禁止删除/移动/覆盖
const READONLY_TOPS = new Set(['proc', 'sys', 'dev', 'run']);
const PROTECTED_TOPS = new Set([
  'bin', 'boot', 'dev', 'etc', 'home', 'lib', 'lib32', 'lib64', 'lost+found', 'media', 'mnt',
  'opt', 'proc', 'root', 'run', 'sbin', 'srv', 'sys', 'tmp', 'usr', 'var',
]);
const PROTECTED_PATHS = new Set(['/opt/xy-panel', '/opt/xy-panel/data', '/opt/xy-panel/server', '/opt/xy-panel/deploy']);

function rootDef(key) {
  const r = ROOTS[key];
  if (!r) throw httpError(404, '未知的目录根：' + key);
  return r;
}

function ensureRealRoot(root) {
  try { return fs.realpathSync(root); } catch (_) { return path.resolve(root); }
}

function topSeg(abs) {
  const p = path.resolve(abs);
  if (p === path.parse(p).root) return '';
  return p.split(path.sep).filter(Boolean)[0] || '';
}

function isReadonlyPath(abs) {
  return READONLY_TOPS.has(topSeg(abs));
}

function isProtectedPath(abs) {
  const p = path.resolve(abs);
  if (p === '/') return true;
  const parts = p.split(path.sep).filter(Boolean);
  if (parts.length === 1 && PROTECTED_TOPS.has(parts[0])) return true;
  return PROTECTED_PATHS.has(p);
}

function assertMutable(abs, action) {
  if (isReadonlyPath(abs)) throw httpError(403, `${path.resolve(abs)} 位于 /${topSeg(abs)} 只读系统区，不能${action || '修改'}`);
  if (isProtectedPath(abs)) throw httpError(403, `受保护的系统关键位置，不能${action || '修改'}：${path.resolve(abs)}（其子目录和具体文件可以管理）`);
}

function rethrowFs(e, fallback) {
  if (e && e.status) throw e;
  const code = e && e.code;
  if (code === 'ENOENT') throw httpError(404, fallback || '文件或目录不存在');
  if (code === 'EACCES' || code === 'EPERM') throw httpError(403, '没有权限执行该操作（需要 root 或文件所有者权限）');
  if (code === 'EEXIST') throw httpError(409, '目标已存在');
  if (code === 'ENOTEMPTY') throw httpError(409, '目录不是空的，无法覆盖');
  if (code === 'EISDIR') throw httpError(400, '目标是目录，不能按文件操作');
  if (code === 'ENOTDIR') throw httpError(400, '路径中的某一级不是目录');
  if (code === 'EXDEV') throw httpError(400, '不支持跨设备操作');
  throw httpError(500, (fallback || '文件操作失败') + '：' + (e && e.message ? e.message : String(e)));
}

function homeDir() {
  if (process.env.XY_HOME_DIR) return process.env.XY_HOME_DIR;
  try {
    for (const d of fs.readdirSync('/home').sort()) {
      if (d === 'lost+found' || d.startsWith('.')) continue;
      const h = '/home/' + d;
      if (fs.statSync(h).isDirectory()) return h;
    }
  } catch (_) {}
  return os.homedir();
}

function shortcuts() {
  const cands = [
    { label: '家目录', path: homeDir() },
    { label: '网站目录 /var/www', path: '/var/www' },
    { label: '应用目录 /opt', path: '/opt' },
    { label: 'Nginx 配置', path: config.NGINX_CONF_ROOT },
    { label: '系统配置 /etc', path: '/etc' },
    { label: '日志 /var/log', path: '/var/log' },
    { label: '临时目录 /tmp', path: '/tmp' },
    { label: '文件收件箱', path: path.join(config.DATA_DIR, 'transfer', 'inbox') },
  ];
  return cands.filter(x => { try { return fs.existsSync(x.path); } catch (_) { return false; } });
}

function listRoots() {
  const list = ROOT_ORDER.map(key => {
    const d = rootDef(key);
    let ok = false, writable = false;
    try { fs.accessSync(d.path, fs.constants.R_OK); ok = true; } catch (_) {}
    try { fs.accessSync(d.path, fs.constants.W_OK); writable = true; } catch (_) {}
    return {
      key, label: d.label, path: d.path, ok, writable,
      shortcuts: key === 'system' ? shortcuts() : [],
    };
  });
  return list;
}

// ---------- 目录与文件读取 ----------
function listDir(key, rel) {
  const def = rootDef(key);
  const rootReal = ensureRealRoot(def.path);
  const abs = resolvePath(def.path, rel || '');
  assertReadable(abs);
  let st;
  try { st = fs.statSync(abs); } catch (e) { rethrowFs(e); }
  if (!st.isDirectory()) throw httpError(400, '这不是一个目录');
  let names = [];
  try { names = fs.readdirSync(abs); } catch (e) { rethrowFs(e, '读取目录失败'); }
  const entries = [];
  for (const name of names) {
    const full = path.join(abs, name);
    let s;
    try { s = fs.lstatSync(full); } catch (_) { continue; }
    let target = '';
    try { if (s.isSymbolicLink()) target = fs.readlinkSync(full); } catch (_) {}
    entries.push({
      name, path: full, rel: toRel(def.path, full),
      dir: s.isDirectory(), file: s.isFile(), link: s.isSymbolicLink(), linkTarget: target,
      size: s.isDirectory() ? 0 : s.size, mtime: s.mtimeMs,
      readonly: isReadonlyPath(full) || isProtectedPath(full), mode: s.mode & 0o777,
      hidden: name.startsWith('.'),
    });
  }
  entries.sort((a, b) => (Number(b.dir) - Number(a.dir)) || a.name.localeCompare(b.name, 'zh-CN'));
  return {
    ok: true, root: key, rootLabel: def.label, rootPath: def.path,
    path: abs, rel: toRel(def.path, abs), parent: abs === rootReal ? null : toRel(def.path, path.dirname(abs)),
    ancestors: buildAncestors(def.path, abs), entries,
    readonly: isReadonlyPath(abs), protected: isProtectedPath(abs),
    writable: !isReadonlyPath(abs) && !isProtectedPath(abs),
  };
}

function assertReadable(abs) {
  // 面板以 root 运行，可读全盘；仅屏蔽内核虚拟文件系统里的超大/易卡死伪文件
  const base = path.basename(abs);
  if (path.resolve(abs) === '/proc/kcore') throw httpError(403, '该文件属于内核伪文件系统，不支持读取');
  if (base === 'kcore' && abs.startsWith('/proc/')) throw httpError(403, '该文件属于内核伪文件系统，不支持读取');
}

function buildAncestors(root, abs) {
  const r = path.resolve(root), p = path.resolve(abs);
  if (!isInside(r, p)) return [];
  const chain = [];
  if (r === '/') {
    chain.push({ label: '/', path: '/' });
    const segs = p.split(path.sep).filter(Boolean);
    let cur = '';
    for (const s of segs) { cur += '/' + s; chain.push({ label: s, path: cur }); }
    return chain;
  }
  chain.push({ label: path.basename(r) || r, path: r });
  const rel = path.relative(r, p);
  if (!rel) return chain;
  let cur = r;
  for (const s of rel.split(path.sep)) { cur = path.join(cur, s); chain.push({ label: s, path: cur }); }
  return chain;
}

function toRel(root, abs) {
  const r = path.resolve(root), p = path.resolve(abs);
  if (r === p) return '';
  const rel = path.relative(r, p);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return '';
  return rel.split(path.sep).join('/');
}

function statDownload(key, rel) {
  const def = rootDef(key);
  const abs = resolvePath(def.path, rel || '');
  assertReadable(abs);
  let st;
  try { st = fs.lstatSync(abs); } catch (e) { rethrowFs(e); }
  if (st.isDirectory()) throw httpError(400, '目录不支持直接下载，请打包或进入目录下载单个文件');
  if (st.isSymbolicLink()) {
    try { st = fs.statSync(abs); } catch (e) { rethrowFs(e, '符号链接目标不存在'); }
  }
  if (!st.isFile()) throw httpError(400, '只能下载普通文件');
  return { name: path.basename(abs), real: abs, size: st.size };
}

function readFile(key, rel) {
  const def = rootDef(key);
  const abs = resolvePath(def.path, rel || '');
  assertReadable(abs);
  let st;
  try { st = fs.statSync(abs); } catch (e) { rethrowFs(e); }
  if (st.isDirectory()) throw httpError(400, '这是目录，不能当文本文件打开');
  if (st.size > MAX_EDIT) throw httpError(413, `文件超过 ${Math.round(MAX_EDIT / 1024)} KB，请下载或用终端编辑`);
  let buf;
  try { buf = fs.readFileSync(abs); } catch (e) { rethrowFs(e, '读取文件失败'); }
  const bin = buf.subarray(0, 8000).includes(0);
  return {
    ok: true, root: key, path: abs, rel: toRel(def.path, abs), size: st.size,
    mtime: st.mtimeMs, binary: bin, editable: !bin && !isReadonlyPath(abs),
    content: bin ? '' : buf.toString('utf8'), readonly: isReadonlyPath(abs),
  };
}

function saveFile(key, rel, content) {
  const def = rootDef(key);
  const abs = resolvePath(def.path, rel || '');
  if (!rel) throw httpError(400, '缺少文件路径');
  assertMutable(abs, '保存');
  const s = String(content == null ? '' : content);
  if (Buffer.byteLength(s, 'utf8') > MAX_EDIT) throw httpError(413, '文件内容超过 1 MB，不支持在面板里保存');
  try {
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, s, 'utf8');
  } catch (e) { rethrowFs(e, '保存文件失败'); }
  return { ok: true, path: abs, size: Buffer.byteLength(s, 'utf8') };
}

function mkdir(key, rel) {
  const def = rootDef(key);
  const abs = resolvePath(def.path, rel || '');
  if (!rel) throw httpError(400, '缺少目录名称');
  assertMutable(abs, '新建目录');
  try { fs.mkdirSync(abs, { recursive: true }); } catch (e) { rethrowFs(e, '新建目录失败'); }
  return { ok: true, path: abs };
}

function saveUpload(key, rel, buf) {
  const def = rootDef(key);
  const abs = resolvePath(def.path, rel || '');
  if (!rel) throw httpError(400, '缺少上传路径');
  if (!Buffer.isBuffer(buf)) throw httpError(400, '上传内容为空');
  if (buf.length > MAX_UPLOAD) throw httpError(413, '单个文件不能超过 100 MB，大文件请用「数据互通」无损摆渡');
  assertMutable(abs, '上传');
  try {
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, buf, { mode: 0o644 });
  } catch (e) { rethrowFs(e, '上传失败'); }
  return { ok: true, path: abs, size: buf.length };
}

// ---------- 强删除保护（必须口令确认） ----------
function deletePath(key, rel, confirm) {
  const def = rootDef(key);
  const abs = resolvePath(def.path, rel || '');
  if (!rel) throw httpError(400, '不能删除根目录本身');
  assertMutable(abs, '删除');
  if (String(confirm || '') !== '删除') {
    throw httpError(400, '删除不可恢复：请在确认框里输入「删除」两个字后再执行');
  }
  try {
    const st = fs.lstatSync(abs);
    if (st.isSymbolicLink()) fs.unlinkSync(abs);
    else fs.rmSync(abs, { recursive: true, force: false });
  } catch (e) { rethrowFs(e, '删除失败'); }
  return { ok: true, deleted: abs };
}

// ---------- 重命名 / 移动 / 复制 ----------
function prepareMove(key, fromRel, toRel, actionName) {
  const def = rootDef(key);
  if (!fromRel) throw httpError(400, '不能移动根目录本身');
  const fromAbs = resolvePath(def.path, fromRel);
  const toAbs = resolvePath(def.path, toRel || '');
  if (!toRel) throw httpError(400, '缺少目标路径');
  assertMutable(fromAbs, actionName);
  assertMutable(toAbs, actionName);
  if (fromAbs === toAbs) throw httpError(400, '源路径和目标路径相同');
  let st;
  try { st = fs.lstatSync(fromAbs); } catch (e) { rethrowFs(e); }
  if (st.isDirectory()) {
    const fromCmp = path.resolve(fromAbs) + path.sep;
    if ((path.resolve(toAbs) + path.sep).startsWith(fromCmp)) throw httpError(400, '不能把目录移动到它自己的子目录里');
  }
  let parentSt;
  try { parentSt = fs.statSync(path.dirname(toAbs)); } catch (e) { throw httpError(400, '目标位置不存在：' + path.dirname(toAbs)); }
  if (!parentSt.isDirectory()) throw httpError(400, '目标位置不是目录');
  if (fs.existsSync(toAbs)) throw httpError(409, '目标已存在，请换一个名称或先删除目标：' + toAbs);
  return { fromAbs, toAbs };
}

function renamePath(key, fromRel, toRel) {
  const { fromAbs, toAbs } = prepareMove(key, fromRel, toRel, '移动/重命名');
  try {
    fs.renameSync(fromAbs, toAbs);
  } catch (e) {
    if (e && e.code === 'EXDEV') {
      try {
        fs.cpSync(fromAbs, toAbs, { recursive: true, preserveTimestamps: true, errorOnExist: true, force: false });
        fs.rmSync(fromAbs, { recursive: true, force: true });
      } catch (e2) { rethrowFs(e2, '跨分区移动失败'); }
    } else rethrowFs(e, '重命名/移动失败');
  }
  return { ok: true, from: fromAbs, to: toAbs, action: 'move' };
}

function copyPath(key, fromRel, toRel) {
  const { fromAbs, toAbs } = prepareMove(key, fromRel, toRel, '复制');
  try {
    fs.cpSync(fromAbs, toAbs, { recursive: true, preserveTimestamps: true, errorOnExist: true, force: false });
  } catch (e) { rethrowFs(e, '复制失败'); }
  return { ok: true, from: fromAbs, to: toAbs, action: 'copy' };
}

module.exports = {
  ROOTS, ROOT_ORDER, MAX_EDIT, MAX_UPLOAD,
  listRoots, listDir, readFile, statDownload, saveFile, mkdir, saveUpload,
  deletePath, renamePath, copyPath, isReadonlyPath, isProtectedPath, shortcuts,
};