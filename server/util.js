'use strict';
const { execFile } = require('child_process');
const fs = require('fs');
const path = require('path');
const net = require('net');

/** 运行外部命令（不经过 shell，参数可控），永不 reject */
function run(cmd, args = [], opts = {}) {
  const timeout = opts.timeout || 8000;
  const maxBuffer = opts.maxBuffer || 4 * 1024 * 1024;
  return new Promise((resolve) => {
    let done = false;
    const finish = (r) => { if (!done) { done = true; resolve(r); } };
    try {
      const child = execFile(cmd, args, {
        timeout,
        maxBuffer,
        cwd: opts.cwd || '/',
        env: Object.assign({}, process.env, { LC_ALL: 'C', LANG: 'C', TERM: 'dumb' }, opts.env || {}),
        windowsHide: true,
      }, (err, stdout, stderr) => {
        const out = String(stdout || '');
        const errOut = String(stderr || '');
        if (err) {
          const missing = err.code === 'ENOENT';
          finish({
            ok: false, missing, code: typeof err.code === 'number' ? err.code : 127,
            out, err: missing ? `未安装或找不到命令：${cmd}` : (errOut || err.message || '').trim(),
            timedOut: err.killed === true || err.signal === 'SIGTERM',
          });
        } else {
          finish({ ok: true, missing: false, code: 0, out, err: errOut, timedOut: false });
        }
      });
      if (opts.stdin && child.stdin) {
        child.stdin.on('error', () => {});
        child.stdin.end(String(opts.stdin));
      }
    } catch (e) {
      finish({ ok: false, missing: e.code === 'ENOENT', code: 127, out: '', err: String(e.message || e), timedOut: false });
    }
  });
}

/** 通过 bash -lc 跑一条命令（仅用于「终端」页面，登录后可用的管理功能） */
function runShell(cmd, opts = {}) {
  return new Promise((resolve) => {
    try {
      execFile('/bin/bash', ['-lc', cmd], {
        timeout: opts.timeout || 20000,
        maxBuffer: opts.maxBuffer || 2 * 1024 * 1024,
        cwd: opts.cwd || '/root',
        env: Object.assign({}, process.env, { HOME: process.env.HOME || '/root', TERM: 'dumb', LC_ALL: 'C.UTF-8', LANG: 'C.UTF-8' }, opts.env || {}),
        windowsHide: true,
      }, (err, stdout, stderr) => {
        let code = 0;
        if (err) code = typeof err.code === 'number' ? err.code : (err.killed ? 124 : 126);
        let out = String(stdout || '');
        let e = String(stderr || '');
        if (err && typeof err.code !== 'number' && !e) e = String(err.message || '命令无法执行');
        const max = 120 * 1024;
        if (out.length > max) out = out.slice(0, max) + '\n…（输出过长，已截断）';
        if (e.length > max) e = e.slice(0, max) + '\n…（输出过长，已截断）';
        resolve({ ok: code === 0, code, out, err: e, timedOut: !!(err && err.killed) });
      });
    } catch (e) {
      resolve({ ok: false, code: 127, out: '', err: String(e.message || e), timedOut: false });
    }
  });
}

function readTextSafe(file, maxBytes = 512 * 1024) {
  try {
    const st = fs.statSync(file);
    if (!st.isFile()) return null;
    if (st.size > maxBytes * 8) {
      // 只读最后 maxBytes 字节给日志类文件
      const fd = fs.openSync(file, 'r');
      try {
        const len = Math.min(maxBytes, st.size);
        const buf = Buffer.alloc(len);
        fs.readSync(fd, buf, 0, len, st.size - len);
        return buf.toString('utf8');
      } finally { fs.closeSync(fd); }
    }
    return fs.readFileSync(file, 'utf8');
  } catch (_) { return null; }
}

/** 只读文件末尾 maxBytes 字节 */
function tailText(file, maxBytes = 256 * 1024) {
  try {
    const st = fs.statSync(file);
    if (!st.isFile()) return null;
    const len = Math.min(maxBytes, st.size);
    const buf = Buffer.alloc(len);
    const fd = fs.openSync(file, 'r');
    try { fs.readSync(fd, buf, 0, len, st.size - len); } finally { fs.closeSync(fd); }
    let s = buf.toString('utf8');
    if (len < st.size) {
      const i = s.indexOf('\n');
      if (i >= 0) s = s.slice(i + 1);
    }
    return s;
  } catch (_) { return null; }
}

const SIZE_UNITS = ['B', 'KB', 'MB', 'GB', 'TB'];
function humanBytes(n) {
  let v = Number(n) || 0;
  let i = 0;
  while (v >= 1024 && i < SIZE_UNITS.length - 1) { v /= 1024; i++; }
  return (i === 0 ? v : v.toFixed(v >= 100 ? 0 : 1)) + ' ' + SIZE_UNITS[i];
}

function isIP(s) {
  return net.isIP(String(s || '').trim()) !== 0;
}

/** 判断 target 是否在 root 内部（含 root 本身）；root 与 target 都应为绝对路径 */
function isInside(root, target) {
  const r = path.resolve(root);
  const t = path.resolve(target);
  if (r === path.parse(r).root) return true; // 根目录 / 包含全盘
  return t === r || t.startsWith(r + path.sep);
}

/** 把用户传来的相对路径安全拼到 root 下（不处理 symlink 逃逸，调用方按需 realpath 校验） */
function safeJoin(root, rel) {
  const r = path.resolve(root);
  const s = String(rel == null ? '' : rel).replace(/\\/g, '/').replace(/^\/+/, '');
  const t = path.resolve(r, s);
  if (!isInside(r, t)) return null;
  return t;
}

function httpError(status, message) {
  const e = new Error(message);
  e.status = status;
  return e;
}

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

function parseBool(v, dflt = false) {
  if (v == null) return dflt;
  const s = String(v).toLowerCase();
  return s === '1' || s === 'true' || s === 'yes' || s === 'on';
}

function clampInt(v, lo, hi, dflt) {
  const n = Number(v);
  if (!Number.isFinite(n)) return dflt;
  return Math.max(lo, Math.min(hi, Math.trunc(n)));
}

module.exports = { run, runShell, readTextSafe, tailText, humanBytes, isIP, isInside, safeJoin, httpError, sleep, parseBool, clampInt };