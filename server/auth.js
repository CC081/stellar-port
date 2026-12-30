'use strict';
// 星港中枢 · 登录与账号（scrypt 密码哈希 + 会话 Cookie + 登录限速 + 登录审计）
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const config = require('./config');

const PANEL_FILE = path.join(config.DATA_DIR, 'panel.json');
const SESSIONS_FILE = path.join(config.DATA_DIR, 'sessions.json');
const AUDIT_FILE = path.join(config.DATA_DIR, 'audit.log');
const SESSION_TTL = 24 * 3600 * 1000; // 24 小时

function ensureDir() {
  try { fs.mkdirSync(config.DATA_DIR, { recursive: true, mode: 0o700 }); } catch (_) {}
}

function hashPassword(password, saltHex) {
  const salt = saltHex || crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(password), Buffer.from(salt, 'hex'), 64).toString('hex');
  return { salt, hash };
}

function verifyPassword(password, salt, hash) {
  try {
    const got = crypto.scryptSync(String(password), Buffer.from(salt, 'hex'), 64);
    const want = Buffer.from(hash, 'hex');
    return got.length === want.length && crypto.timingSafeEqual(got, want);
  } catch (_) { return false; }
}

function loadPanel() {
  try {
    const j = JSON.parse(fs.readFileSync(PANEL_FILE, 'utf8'));
    if (j && j.user && j.salt && j.hash) return j;
  } catch (_) {}
  return null;
}

function savePanel(obj) {
  ensureDir();
  fs.writeFileSync(PANEL_FILE, JSON.stringify(obj, null, 2) + '\n', { mode: 0o600 });
  try { fs.chmodSync(PANEL_FILE, 0o600); } catch (_) {}
}

/** 首次初始化账号；已存在时除非 force 否则不改 */
function initAccount(user, password, force = false) {
  const existing = loadPanel();
  if (existing && !force) return { created: false, user: existing.user };
  const u = String(user || 'admin').trim() || 'admin';
  const p = String(password || '');
  if (p.length < 6) throw new Error('密码至少 6 位');
  const { salt, hash } = hashPassword(p);
  const now = new Date().toISOString();
  savePanel({ user: u, salt, hash, createdAt: existing ? existing.createdAt || now : now, updatedAt: now });
  try {
    fs.writeFileSync(path.join(config.DATA_DIR, 'initial-password.txt'),
      `星港中枢 · 初始登录信息\n地址: http://<服务器IP>:${config.PORT}\n用户名: ${u}\n初始密码: ${p}\n生成时间: ${now}\n登录后请到「设置」里修改密码，并删除本文件。\n`,
      { mode: 0o600 });
  } catch (_) {}
  return { created: true, user: u, password: p };
}

function verifyLogin(user, password) {
  const p = loadPanel();
  if (!p) return { ok: false, reason: '尚未初始化账号，请在服务器执行：sudo node server/setup.js --init' };
  if (String(user || '').trim() !== p.user) {
    // 仍然做一次哈希，减少用户名枚举的时序差异
    verifyPassword(password, p.salt, p.hash);
    return { ok: false, reason: '用户名或密码不正确' };
  }
  if (!verifyPassword(password, p.salt, p.hash)) return { ok: false, reason: '用户名或密码不正确' };
  return { ok: true, user: p.user };
}

function initialPasswordPath() { return path.join(config.DATA_DIR, 'initial-password.txt'); }
function removeInitialPasswordFile() {
  try { fs.unlinkSync(initialPasswordPath()); } catch (_) {}
}
function validateNewPassword(newPass, oldPass) {
  const p = String(newPass || '');
  if (p.length < 8) return { ok: false, message: '新密码至少 8 位' };
  if (p.length > 128) return { ok: false, message: '新密码最多 128 位' };
  if (oldPass !== undefined && p === String(oldPass)) return { ok: false, message: '新密码不能和原密码相同' };
  return { ok: true, password: p };
}
function changePassword(user, oldPass, newPass) {
  const p = loadPanel();
  if (!p) return { ok: false, message: '账号尚未初始化' };
  if (!verifyPassword(oldPass, p.salt, p.hash)) return { ok: false, message: '原密码不正确' };
  const v = validateNewPassword(newPass, oldPass);
  if (!v.ok) return v;
  const { salt, hash } = hashPassword(v.password);
  p.salt = salt; p.hash = hash; p.updatedAt = new Date().toISOString();
  savePanel(p);
  removeInitialPasswordFile();
  // 让其他会话失效，保留当前会话
  for (const [k, s] of sessions) {
    if (k !== currentKeepToken) sessions.delete(k);
  }
  persistSessions();
  return { ok: true, user: p.user };
}

/** 主面板通过互联密钥远程重置本节点密码：不需要旧密码，清空本节点所有会话，并删除初始密码明文文件 */
function setPassword(newPass) {
  const p = loadPanel();
  if (!p) return { ok: false, message: '账号尚未初始化' };
  const v = validateNewPassword(newPass);
  if (!v.ok) return v;
  if (verifyPassword(v.password, p.salt, p.hash)) return { ok: false, message: '新密码不能和原密码相同' };
  const { salt, hash } = hashPassword(v.password);
  p.salt = salt; p.hash = hash; p.updatedAt = new Date().toISOString();
  savePanel(p);
  removeInitialPasswordFile();
  loadSessions();
  sessions.clear();
  persistSessions();
  return { ok: true, user: p.user };
}

function accountInfo() {
  const p = loadPanel();
  if (!p) return { user: '', updatedAt: '', hasInitialPassword: false };
  return {
    user: p.user,
    createdAt: p.createdAt || '',
    updatedAt: p.updatedAt || p.createdAt || '',
    hasInitialPassword: fs.existsSync(initialPasswordPath()),
  };
}
let currentKeepToken = null;

// ---------- 会话（内存 + 落盘，重启面板不用重新登录） ----------
const sessions = new Map();
let loaded = false;

function loadSessions() {
  if (loaded) return;
  loaded = true;
  try {
    const arr = JSON.parse(fs.readFileSync(SESSIONS_FILE, 'utf8'));
    if (Array.isArray(arr)) {
      for (const s of arr) {
        if (s && s.t && s.exp > Date.now()) sessions.set(s.t, s);
      }
    }
  } catch (_) {}
}

function persistSessions() {
  ensureDir();
  try {
    fs.writeFileSync(SESSIONS_FILE, JSON.stringify([...sessions.values()]), { mode: 0o600 });
    fs.chmodSync(SESSIONS_FILE, 0o600);
  } catch (_) {}
}

function createSession(user, ip) {
  loadSessions();
  const t = crypto.randomBytes(32).toString('hex');
  const s = { t, user, ip: ip || '', created: Date.now(), exp: Date.now() + SESSION_TTL };
  sessions.set(t, s);
  persistSessions();
  return s;
}

function getSession(token) {
  loadSessions();
  if (!token) return null;
  const s = sessions.get(token);
  if (!s) return null;
  if (s.exp <= Date.now()) { sessions.delete(token); persistSessions(); return null; }
  return s;
}

function destroySession(token) {
  loadSessions();
  if (!token) return;
  if (sessions.delete(token)) persistSessions();
}

// ---------- 登录限速（同一 IP 连续 5 次失败锁 10 分钟） ----------
const attempts = new Map();
function clientIp(req) {
  // 面板直连时用 socket 地址；不信任可伪造的 X-Forwarded-For（除非以后放到反向代理后面）
  const a = (req.socket && req.socket.remoteAddress) || '';
  return a.replace(/^::ffff:/, '');
}
function checkLock(ip) {
  const a = attempts.get(ip);
  if (!a) return { locked: false, remainSec: 0 };
  if (a.until && a.until > Date.now()) return { locked: true, remainSec: Math.ceil((a.until - Date.now()) / 1000) };
  return { locked: false, remainSec: 0 };
}
function recordFail(ip) {
  const a = attempts.get(ip) || { fails: 0, until: 0, first: Date.now() };
  if (Date.now() - a.first > 10 * 60 * 1000) { a.fails = 0; a.first = Date.now(); }
  a.fails += 1;
  if (a.fails >= 5) { a.until = Date.now() + 10 * 60 * 1000; a.fails = 0; }
  attempts.set(ip, a);
}
function recordSuccess(ip) { attempts.delete(ip); }

// ---------- 登录审计 ----------
function audit(action, req, ok, extra) {
  ensureDir();
  const rec = {
    t: new Date().toISOString(),
    ip: req ? clientIp(req) : '',
    action: action || 'login',
    ok: !!ok,
  };
  if (extra && typeof extra === 'object') Object.assign(rec, extra);
  try { fs.appendFileSync(AUDIT_FILE, JSON.stringify(rec) + '\n', { mode: 0o600 }); } catch (_) {}
}
function listAudit(limit = 30) {
  try {
    const lines = fs.readFileSync(AUDIT_FILE, 'utf8').trim().split('\n').filter(Boolean);
    return lines.slice(-limit).reverse().map(l => { try { return JSON.parse(l); } catch (_) { return null; } }).filter(Boolean);
  } catch (_) { return []; }
}

function parseCookies(req) {
  const h = req.headers.cookie || '';
  const out = {};
  for (const part of h.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

module.exports = {
  PANEL_FILE, hashPassword, verifyPassword, initAccount, loadPanel, verifyLogin, changePassword,
  setPassword, accountInfo, removeInitialPasswordFile,
  createSession, getSession, destroySession, clientIp, checkLock, recordFail, recordSuccess,
  audit, listAudit, parseCookies,
  setKeepToken(t) { currentKeepToken = t; },
};