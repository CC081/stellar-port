'use strict';
// 公测版 1.2.2：安全中心 · 流量查看与访问/攻击溯源
// 数据来源：面板自身访问记录（data/traffic/panel-access.log）+ Nginx 访问日志（只读）
const fs = require('fs');
const path = require('path');
const dns = require('dns');
const config = require('./config');
const { isIP } = require('./util');

const TRAFFIC_DIR = path.join(config.DATA_DIR, 'traffic');
const PANEL_LOG = path.join(TRAFFIC_DIR, 'panel-access.log');
const TRUSTED_FILE = path.join(TRAFFIC_DIR, 'trusted-ips.json');
const LOOPBACK_IP = '127.0.0.1';
const MAX_LOG_BYTES = 2 * 1024 * 1024;
const RANGE_MS = { '1h': 3600e3, '6h': 6 * 3600e3, '24h': 24 * 3600e3, '7d': 7 * 24 * 3600e3 };
const RANGE_LABEL = { '1h': '最近 1 小时', '6h': '最近 6 小时', '24h': '最近 24 小时', '7d': '最近 7 天' };
const STATIC_RE = /\.(?:js|css|png|jpe?g|gif|svg|ico|webp|woff2?|ttf|map|wasm)$/i;
const rdnsCache = new Map();

function normIp(ip) {
  let s = String(ip || '').trim();
  if (!s) return '';
  if (s.startsWith('::ffff:')) s = s.slice(7);
  if (s === '::1') s = '127.0.0.1';
  return s.slice(0, 64);
}
function clientIp(req) {
  const xff = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  const real = String(req.headers['x-real-ip'] || '').trim();
  return normIp(xff || real || (req.socket && req.socket.remoteAddress) || '');
}
function isPrivateIp(ip) {
  return !ip || ip === '127.0.0.1' || ip === 'localhost' || /^10\./.test(ip) || /^192\.168\./.test(ip) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(ip) || /^169\.254\./.test(ip) || /^fc|^fd|^fe80/i.test(ip);
}

function ensureDir() { try { fs.mkdirSync(TRAFFIC_DIR, { recursive: true }); } catch (_) {} }

// ---- 公测版 1.2.2 · 授信来源：授信后的 IP 不再计入疑似攻击 / 异常来源 ----
function readTrustedIps() {
  try {
    const raw = JSON.parse(fs.readFileSync(TRUSTED_FILE, 'utf8'));
    const arr = Array.isArray(raw) ? raw : (raw && Array.isArray(raw.ips) ? raw.ips : []);
    const out = [];
    for (const item of arr) {
      const v = normIp(typeof item === 'string' ? item : (item && item.ip));
      if (v && isIP(v) && v !== LOOPBACK_IP && !out.includes(v)) out.push(v);
    }
    return out;
  } catch (_) { return []; }
}
function writeTrustedIps(list) {
  ensureDir();
  const clean = [];
  for (const item of (Array.isArray(list) ? list : [])) {
    const v = normIp(item);
    if (v && isIP(v) && v !== LOOPBACK_IP && !clean.includes(v)) clean.push(v);
  }
  const tmp = TRUSTED_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(clean, null, 2) + '\n', { mode: 0o600 });
  fs.renameSync(tmp, TRUSTED_FILE);
  return clean;
}
function trustIp(ip) {
  const v = normIp(ip);
  if (!v || !isIP(v)) return { ok: false, message: 'IP 格式不正确' };
  if (v === LOOPBACK_IP) return { ok: true, message: '本机回环地址已自动授信', trusted: readTrustedIps() };
  const before = readTrustedIps();
  if (before.includes(v)) return { ok: true, message: `${v} 已经在授信名单中`, trusted: before };
  try {
    const after = writeTrustedIps(before.concat([v]));
    return { ok: true, message: `已授信 ${v}，不再计为疑似攻击 / 异常来源`, trusted: after };
  } catch (e) { return { ok: false, message: '保存授信名单失败：' + (e.message || e) }; }
}
function untrustIp(ip) {
  const v = normIp(ip);
  if (!v || !isIP(v)) return { ok: false, message: 'IP 格式不正确' };
  if (v === LOOPBACK_IP) return { ok: false, message: '本机回环地址固定授信，不能取消' };
  const before = readTrustedIps();
  if (!before.includes(v)) return { ok: true, message: `${v} 不在授信名单中`, trusted: before };
  try {
    const after = writeTrustedIps(before.filter(x => x !== v));
    return { ok: true, message: `已取消授信 ${v}，命中特征时会重新计入可疑来源`, trusted: after };
  } catch (e) { return { ok: false, message: '保存授信名单失败：' + (e.message || e) }; }
}

/** 记录一次面板访问（响应结束时调用；不记录查询串，避免把 token 写进日志） */
function recordPanel(req, res, pathname) {
  try {
    if (!pathname || pathname === '/api/health') return;
    if (STATIC_RE.test(pathname)) return;
    const rec = {
      t: new Date().toISOString(),
      ip: clientIp(req),
      method: req.method || 'GET',
      path: String(pathname || '/').slice(0, 240),
      status: res.statusCode || 0,
      ms: Math.max(0, Math.round(Number(res.getHeader('X-Response-Time') || 0) || 0)),
      ua: String(req.headers['user-agent'] || '').slice(0, 180),
      source: 'panel',
    };
    ensureDir();
    try {
      const st = fs.statSync(PANEL_LOG);
      if (st.size > MAX_LOG_BYTES) {
        try { fs.renameSync(PANEL_LOG, PANEL_LOG + '.1'); } catch (_) { try { fs.unlinkSync(PANEL_LOG); } catch (_) {} }
      }
    } catch (_) {}
    fs.appendFile(PANEL_LOG, JSON.stringify(rec) + '\n', () => {});
  } catch (_) {}
}

function readTail(file, maxBytes) {
  try {
    const st = fs.statSync(file);
    if (!st.isFile() || st.size <= 0) return '';
    const len = Math.min(maxBytes || 512 * 1024, st.size);
    const fd = fs.openSync(file, 'r');
    const buf = Buffer.alloc(len);
    fs.readSync(fd, buf, 0, len, st.size - len);
    fs.closeSync(fd);
    return buf.toString('utf8');
  } catch (_) { return ''; }
}

function parsePanelLogs(now, since) {
  const out = [];
  const lines = readTail(PANEL_LOG, 700 * 1024).split('\n');
  for (const line of lines) {
    if (!line.trim()) continue;
    try {
      const r = JSON.parse(line);
      const ms = Date.parse(r.t || '');
      if (!ms || (since && ms < since) || ms > now + 60e3) continue;
      out.push({
        t: ms, time: r.t, ip: normIp(r.ip), method: r.method || 'GET',
        path: r.path || '/', status: Number(r.status || 0), bytes: 0,
        ua: r.ua || '', source: 'panel',
      });
    } catch (_) {}
  }
  return out;
}

const MONTHS = { Jan: 0, Feb: 1, Mar: 2, Apr: 3, May: 4, Jun: 5, Jul: 6, Aug: 7, Sep: 8, Oct: 9, Nov: 10, Dec: 11 };
function parseNginxTime(s) {
  const m = /^(\d{2})\/(\w{3})\/(\d{4}):(\d{2}):(\d{2}):(\d{2}) ([+-])(\d{2})(\d{2})$/.exec(String(s || '').trim());
  if (!m || MONTHS[m[2]] == null) return 0;
  const utc = Date.UTC(+m[3], MONTHS[m[2]], +m[1], +m[4], +m[5], +m[6]);
  const off = (+m[8] * 60 + +m[9]) * 60e3 * (m[7] === '-' ? -1 : 1);
  return utc - off;
}

function nginxLogFiles() {
  const dirs = new Set();
  if (config.NGINX_LOG_DIR) dirs.add(config.NGINX_LOG_DIR);
  dirs.add('/var/log/nginx');
  const files = [];
  for (const d of dirs) {
    try {
      for (const f of fs.readdirSync(d)) {
        if (/access.*\.log$/i.test(f) && !/\.gz$/i.test(f)) {
          const p = path.join(d, f);
          if (!files.includes(p)) files.push(p);
        }
      }
    } catch (_) {}
  }
  return files;
}

function parseNginxLogs(now, since) {
  const out = [];
  const seen = new Set();
  const re = /^(\S+)\s+\S+\s+\S+\s+\[([^\]]+)\]\s+"([^"]*)"\s+(\d{3})\s+(\d+|-)(?:\s+"([^"]*)"\s+"([^"]*)")?/;
  for (const file of nginxLogFiles()) {
    const lines = readTail(file, 700 * 1024).split('\n');
    for (const line of lines) {
      const m = re.exec(line);
      if (!m) continue;
      const ms = parseNginxTime(m[2]);
      if (!ms || (since && ms < since) || ms > now + 60e3) continue;
      const reqLine = m[3] || '';
      const parts = reqLine.split(' ');
      const method = parts[0] || 'GET';
      let p = parts[1] || '/';
      try { p = decodeURIComponent(p); } catch (_) {}
      const ua = (m[7] || '').slice(0, 180);
      const ip = normIp(m[1]);
      const key = [ms, ip, reqLine, m[4], m[5]].join('|');
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({
        t: ms, time: new Date(ms).toISOString(), ip, method,
        path: String(p).slice(0, 300), status: Number(m[4] || 0),
        bytes: m[5] === '-' ? 0 : Number(m[5] || 0),
        ua, source: 'nginx', file: path.basename(file),
      });
    }
  }
  return out;
}

/** 轻量规则：识别常见扫描、注入、爆破特征 */
function detectAttacks(r) {
  const rawPath = String(r.path || '');
  let p = rawPath.toLowerCase();
  try { p = decodeURIComponent(p); } catch (_) {}
  const ua = String(r.ua || '').toLowerCase();
  const hit = [];
  if (/(?:union\s+(?:all\s+)?select|or\s+1\s*=\s*1|information_schema|sleep\s*\(|benchmark\s*\(|waitfor\s+delay)/i.test(p)) hit.push('SQL 注入');
  if (/(?:<script|javascript:|onerror\s*=|onload\s*=|%3cscript)/i.test(p)) hit.push('XSS 跨站脚本');
  if (/(?:\.\.\/|%2e%2e|%252e%252e|\/etc\/passwd|\/proc\/self\/environ|win\.ini)/i.test(p)) hit.push('目录穿越');
  if (/(?:\.env(?:$|[?/])|\.git(?:\/|$)|wp-login\.php|wp-admin|wp-config\.php|xmlrpc\.php|phpmyadmin|\.aws\/credentials|id_rsa|config\.json\.bak)/i.test(p)) hit.push('敏感路径扫描');
  if (/(?:;\s*(?:wget|curl|bash|sh|whoami|id|cat)\b|\|\s*(?:whoami|id|cat|bash)\b|\$\([^)]*\)|`[^`]+`)/i.test(p)) hit.push('命令注入');
  if (/(?:sqlmap|nikto|nmap|masscan|acunetix|nuclei|dirbuster|gobuster|wpscan|nessus|openvas)/i.test(ua)) hit.push('扫描器 UA');
  if (/(?:\(\s*\)\s*\{\s*:\s*;\s*\}\s*;|jndi:ldap:|jndi:rmi:)/i.test(p + ' ' + ua)) hit.push('高危探测');
  if (/\/api\/auth\/login|login|signin|\/api\/login/i.test(p) && [401, 403].includes(r.status)) hit.push('登录失败');
  return hit;
}

function isBlocked(ip, blockedList) {
  return blockedList.some(x => x.ip === ip || (x.raw && x.raw.includes(ip)));
}

function rdns(ip) {
  if (!ip || isPrivateIp(ip)) return Promise.resolve('');
  const now = Date.now();
  const c = rdnsCache.get(ip);
  if (c && c.until > now) return Promise.resolve(c.name);
  return new Promise(resolve => {
    let done = false;
    const timer = setTimeout(() => { if (!done) { done = true; resolve(''); } }, 450);
    dns.reverse(ip, (err, names) => {
      if (done) return;
      done = true; clearTimeout(timer);
      const name = !err && names && names.length ? String(names[0]).slice(0, 120) : '';
      rdnsCache.set(ip, { name, until: now + 10 * 60e3 });
      resolve(name);
    });
  });
}

async function overview(opts) {
  opts = opts || {};
  const rangeKey = RANGE_MS[opts.range] ? opts.range : '24h';
  const now = Date.now();
  const since = now - RANGE_MS[rangeKey];
  const panel = parsePanelLogs(now, since);
  const nginx = parseNginxLogs(now, since);
  const all = panel.concat(nginx).sort((a, b) => a.t - b.t);
  let blockedList = [];
  try {
    const cf = config.DENY_FILE;
    if (cf && fs.existsSync(cf)) {
      blockedList = fs.readFileSync(cf, 'utf8').split(/\r?\n/).filter(x => x && !x.startsWith('#')).map(x => ({ ip: normIp(x.split(/\s+/)[0]), raw: x }));
    }
  } catch (_) {}

  // 授信名单：本机回环始终授信 + 手动授信名单
  const storedTrusted = readTrustedIps();
  const trustedSet = new Set(storedTrusted);
  const isTrusted = (ip) => ip === LOOPBACK_IP || trustedSet.has(ip);

  let totalBytes = 0, errors = 0, attacksCount = 0;
  const byIp = new Map();
  const recent = [];
  for (const r of all) {
    const trusted = isTrusted(r.ip);
    const types = trusted ? [] : detectAttacks(r);
    r.trusted = trusted;
    r.attacks = types;
    totalBytes += r.bytes || 0;
    if (r.status >= 400) errors++;
    if (types.length) attacksCount++;
    let a = byIp.get(r.ip);
    if (!a) {
      a = { ip: r.ip, count: 0, errors: 0, bytes: 0, attackCount: 0, attacks: {}, lastAt: r.t, firstAt: r.t, lastPath: r.path, lastMethod: r.method, lastStatus: r.status, lastUa: r.ua, sources: new Set() };
      byIp.set(r.ip, a);
    }
    a.count++;
    if (r.status >= 400) a.errors++;
    a.bytes += r.bytes || 0;
    a.lastAt = r.t;
    a.lastPath = r.path; a.lastMethod = r.method; a.lastStatus = r.status; a.lastUa = r.ua;
    a.sources.add(r.source);
    if (types.length) {
      a.attackCount++;
      for (const t of types) a.attacks[t] = (a.attacks[t] || 0) + 1;
    }
  }
  // 聚合统计：请求多、4xx 多、登录失败多也归为异常；已授信来源不判异常
  const ips = [];
  for (const a of byIp.values()) {
    const trusted = isTrusted(a.ip);
    const types = Object.keys(a.attacks).sort((x, y) => a.attacks[y] - a.attacks[x]);
    const loginFail = a.attacks['登录失败'] || 0;
    const suspicious = !trusted && (types.length > 0 || a.errors >= 12 || a.count >= 300 || loginFail >= 5);
    ips.push({
      ip: a.ip, count: a.count, errors: a.errors, bytes: a.bytes,
      lastAt: new Date(a.lastAt).toISOString(),
      lastPath: a.lastPath, lastMethod: a.lastMethod, lastStatus: a.lastStatus,
      ua: a.lastUa, attackCount: a.attackCount, attacks: types,
      suspicious, trusted, blocked: isBlocked(a.ip, blockedList),
      sources: [...a.sources],
    });
  }
  ips.sort((x, y) => (y.attackCount - x.attackCount) || (y.errors - x.errors) || (y.count - x.count));

  const suspects = ips.filter(x => x.suspicious).slice(0, 12);
  const topIps = ips.slice(0, 24);
  // 已授信来源列表（固定回环 + 手动授信；当前范围没有访问也保留，便于取消信任）
  const ipStat = new Map(ips.map(x => [x.ip, x]));
  const trustedIps = [];
  const loopStat = ipStat.get(LOOPBACK_IP);
  if (loopStat) trustedIps.push(Object.assign({}, loopStat, { trusted: true, builtin: true, note: '本机回环 · 自动授信' }));
  for (const ip of storedTrusted) {
    const st = ipStat.get(ip);
    trustedIps.push(st ? Object.assign({}, st, { trusted: true, builtin: false, note: '手动授信 · 不计入疑似攻击' }) : {
      ip, count: 0, errors: 0, bytes: 0, lastAt: '', lastPath: '', lastMethod: '', lastStatus: 0, ua: '',
      attackCount: 0, attacks: [], suspicious: false, trusted: true, builtin: false,
      blocked: isBlocked(ip, blockedList), sources: [], rdns: '', note: '手动授信 · 不计入疑似攻击',
    });
  }
  // 对可疑来源做反向 DNS（尽力而为，450ms 超时，不阻塞主流程太久）
  await Promise.all(suspects.map(async x => { x.rdns = await rdns(x.ip); }));
  for (const x of topIps) if (!x.rdns && x.suspicious) x.rdns = '';

  const recentOut = all.slice(-80).reverse().map(r => ({
    time: r.time, ip: r.ip, method: r.method, path: r.path, status: r.status,
    bytes: r.bytes || 0, source: r.source, ua: r.ua, trusted: !!r.trusted, attacks: r.attacks || [],
  }));

  const latest = all.length ? all[all.length - 1].time : '';
  const sources = [
    { key: 'panel', name: '面板访问记录', count: panel.length, tail: panel.length ? new Date(panel[panel.length - 1].t).toISOString() : '' },
    { key: 'nginx', name: 'Nginx 访问日志', count: nginx.length, files: nginxLogFiles().map(f => path.basename(f)) },
  ];
  return {
    ok: true,
    generatedAt: new Date().toISOString(),
    window: rangeKey, windowLabel: RANGE_LABEL[rangeKey], since: new Date(since).toISOString(),
    total: all.length, uniqueIps: IpsCount(byIp), bytes: totalBytes,
    errors, errorRate: all.length ? Math.round(errors / all.length * 1000) / 10 : 0,
    attacksCount, suspiciousIpsCount: suspects.length,
    trustedIps, trustedCount: trustedIps.filter(x => x.trusted).length, trustedList: storedTrusted,
    throughput: all.length ? Math.round(totalBytes / Math.max(1, Math.min(RANGE_MS[rangeKey], now - all[0].t) / 1000)) : 0,
    topIps, suspects, recent: recentOut,
    sources,
    latest,
    traceNote: '直接访问时显示的是 TCP 来源公网 IP（局域网/内网为内网 IP）；如果经过 cpolar、Cloudflare 等隧道或反向代理，日志里可能是代理 IP，需要代理正确传递 X-Forwarded-For 才能看到真实访客。IP 只能定位到网络出口，无法仅凭 IP 查到具体个人，运营商级 NAT 需要运营商配合。',
    panelLog: PANEL_LOG,
  };
}
function IpsCount(m) { return m.size; }

module.exports = { recordPanel, clientIp, detectAttacks, overview, readTrustedIps, trustIp, untrustIp, PANEL_LOG, TRUSTED_FILE };