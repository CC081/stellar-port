'use strict';
// 星港中枢 · 网页终端（v4.5.0：任意目录 + cd 持久化，可选择主机 / 虚拟机节点）
const fs = require('fs');
const os = require('os');
const path = require('path');
const config = require('./config');
const { runShell, httpError } = require('./util');

let HOME_DIR = '/root';
try { for (const d of fs.readdirSync('/home').sort()) { if (d === 'lost+found' || d.startsWith('.')) continue; const h = '/home/' + d; if (fs.statSync(h).isDirectory()) { HOME_DIR = h; break; } } } catch (_) {}
if (process.env.HOME && process.env.HOME !== '/root' && fs.existsSync(process.env.HOME)) HOME_DIR = process.env.HOME;

const CWD_CHOICES = [
  { key: 'home', label: '家目录（' + HOME_DIR + '）', path: HOME_DIR },
  { key: 'root', label: '系统根目录（/）', path: '/' },
  { key: 'www', label: '网站目录（/var/www）', path: '/var/www' },
  { key: 'cloudnest', label: '小缘总管', path: config.CLOUDNEST_DIR },
  { key: 'nginx', label: 'Nginx 配置', path: config.NGINX_CONF_ROOT },
  { key: 'opt', label: '应用目录（/opt）', path: '/opt' },
  { key: 'log', label: '系统日志（/var/log）', path: '/var/log' },
  { key: 'panel', label: '星港中枢', path: '/opt/xy-panel' },
  { key: 'tmp', label: '临时目录（/tmp）', path: '/tmp' },
];

function usable(p) {
  try { if (!fs.statSync(p).isDirectory()) return false; fs.readdirSync(p); return true; } catch (_) { return false; }
}

function normalizeCwd(raw, fallback) {
  const s = String(raw == null ? '' : raw).trim();
  if (s) {
    const byKey = CWD_CHOICES.find(x => x.key === s);
    if (byKey && usable(byKey.path)) return byKey.path;
    if (path.isAbsolute(s) && usable(s)) return path.resolve(s);
    if (s.startsWith('~')) {
      const p = path.resolve(HOME_DIR, s.replace(/^~\/?/, ''));
      if (usable(p)) return p;
    }
  }
  if (fallback && usable(fallback)) return fallback;
  for (const p of [HOME_DIR, '/', '/tmp', config.CLOUDNEST_DIR]) if (usable(p)) return p;
  return '/';
}

function expandTarget(raw, cwd, prevCwd) {
  let s = String(raw || '').trim();
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) s = s.slice(1, -1);
  if (!s || s === '~') return HOME_DIR;
  if (s === '-') return prevCwd || cwd;
  if (s.startsWith('~/')) return path.resolve(HOME_DIR, s.slice(2));
  if (s.startsWith('~')) return path.resolve('/', s.slice(1)); // ~user 形式按 /user 查找，校验时自然失败
  s = s.replace(/^\$HOME(?=\/|$)/, HOME_DIR).replace(/^\$\{HOME\}(?=\/|$)/, HOME_DIR);
  return path.isAbsolute(s) ? path.resolve(s) : path.resolve(cwd, s);
}

// 解析纯 cd / cd X && 命令 / cd X ; 命令，返回新的持久目录
function parseCd(cmd, cwd, prevCwd) {
  const c = cmd.trim();
  let m = c.match(/^cd(?:\s+([\s\S]+))?$/);
  let rest = '';
  let rawTarget = '';
  if (m) {
    rawTarget = (m[1] || '').trim();
    // 纯 cd 后面不能跟多个参数之外的 shell 操作符；带 && ; | > 的交给通用分支
    if (/[;&|><]/.test(rawTarget.replace(/"[^"]*"|'[^']*'/g, ''))) m = null;
  }
  if (!m) {
    const m2 = c.match(/^cd\s+(?:"([^"]+)"|'([^']+)'|([^\s;&|<>]+))\s*(?:&&|;)\s*([\s\S]+)$/);
    if (!m2) return null;
    rawTarget = m2[1] || m2[2] || m2[3] || '';
    rest = (m2[4] || '').trim();
  }
  const target = expandTarget(rawTarget, cwd, prevCwd);
  if (!usable(target)) return { error: `cd: 没有那个目录或无权访问: ${target}`, target, cwd };
  return { target, rest };
}

function hostInfo() {
  return { hostname: os.hostname(), platform: os.platform(), release: os.release(), home: HOME_DIR, defaultCwd: normalizeCwd('') };
}

async function execCommand(cmd, cwdRaw, opts) {
  const o = opts || {};
  const c = String(cmd == null ? '' : cmd);
  if (!c.trim()) throw httpError(400, '请输入命令');
  if (c.length > 8000) throw httpError(400, '命令太长（最多 8000 字符）');
  if (c.includes('\0')) throw httpError(400, '命令里有非法字符');
  const started = Date.now();
  let cwd = normalizeCwd(cwdRaw, o.prevCwd);

  // 1) cd 持久化：cd 目录、cd 目录 && 命令
  if (/^\s*cd(?:\s|$)/.test(c)) {
    const cd = parseCd(c, cwd, o.prevCwd);
    if (cd && cd.error) {
      return { success: false, code: 1, out: '', err: cd.error, timedOut: false, cwd, ms: Date.now() - started, echo: c, host: os.hostname() };
    }
    if (cd) {
      cwd = cd.target;
      if (!cd.rest) {
        return { success: true, code: 0, out: '', err: '', timedOut: false, cwd, ms: Date.now() - started, echo: c, cd: true, host: os.hostname() };
      }
      const r0 = await runShell(cd.rest, { cwd, timeout: 20000 });
      return {
        success: r0.ok, code: r0.code, out: r0.out, err: r0.err, timedOut: !!r0.timedOut,
        cwd, ms: Date.now() - started, echo: c, cd: true, host: os.hostname(),
      };
    }
  }

  const r = await runShell(c, { cwd, timeout: 20000 });
  return {
    success: r.ok, code: r.code, out: r.out, err: r.err, timedOut: !!r.timedOut,
    cwd, ms: Date.now() - started, echo: c, host: os.hostname(),
  };
}

module.exports = { execCommand, normalizeCwd, hostInfo, CWD_CHOICES, HOME_DIR };