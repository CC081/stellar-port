'use strict';
// 星港中枢 · 安全中心 + WAF 轻量版（端口 / SSH / 防火墙 / Nginx 日志分析 / 封禁 IP）
const fs = require('fs');
const path = require('path');
const config = require('./config');
const { run, readTextSafe, tailText, isIP } = require('./util');

// ---------- 监听端口 ----------
async function listeningPorts() {
  let r = await run(config.SS_BIN, ['-ltnp'], { timeout: 5000 });
  if (!r.ok) {
    const r2 = await run(config.SS_BIN, ['-ltn'], { timeout: 5000 });
    if (!r2.ok) return [];
    r = r2;
  }
  const out = [];
  for (const line of r.out.split('\n').slice(1)) {
    const p = line.trim().split(/\s+/);
    if (p.length < 5) continue;
    const local = p[3];
    const idx = local.lastIndexOf(':');
    if (idx < 0) continue;
    const port = Number(local.slice(idx + 1));
    if (!Number.isFinite(port)) continue;
    let addr = local.slice(0, idx).replace(/^\[|\]$/g, '');
    let proc = '';
    let pid = 0;
    const rest = p.slice(5).join(' ');
    const m = rest.match(/users:\(\("([^"]+)",pid=(\d+)/);
    if (m) { proc = m[1]; pid = Number(m[2]); }
    out.push({ proto: 'tcp', addr, port, process: proc, pid });
  }
  // 按端口升序
  out.sort((a, b) => a.port - b.port || String(a.addr).localeCompare(String(b.addr)));
  return out;
}

// ---------- SSH 登录记录 / 失败尝试 ----------
async function sshLogins(limit = 10) {
  const r = await run(config.LAST_BIN, ['-n', String(limit), '-w'], { timeout: 5000 });
  if (!r.ok) return { available: false, lines: [] };
  const lines = r.out.split('\n')
    .map(s => s.trim())
    .filter(s => s && !/^wtmp begins/i.test(s) && !/^reboot/i.test(s));
  return { available: true, lines };
}

async function sshFailed() {
  let text = '';
  let source = 'none';
  const r = await run(config.JOURNALCTL, ['-u', 'ssh', '-u', 'sshd', '--since', '7 days ago', '--no-pager', '-n', '1000'], { timeout: 8000 });
  if (r.ok && r.out && r.out.trim()) {
    text = r.out; source = 'journalctl';
  } else {
    const a = tailText('/var/log/auth.log', 512 * 1024);
    if (a) { text = a; source = 'auth.log'; }
  }
  let count = 0;
  const byIp = new Map();
  for (const line of text.split('\n')) {
    if (!/Failed password|Invalid user|authentication failure/i.test(line)) continue;
    if (!/Failed password|Invalid user/i.test(line)) continue;
    count += 1;
    const m = line.match(/from\s+([0-9a-fA-F:.]+)/);
    if (m) byIp.set(m[1], (byIp.get(m[1]) || 0) + 1);
  }
  const top = [...byIp.entries()].map(([ip, c]) => ({ ip, count: c })).sort((a, b) => b.count - a.count).slice(0, 10);
  return { source, count, top };
}

// ---------- 防火墙 ----------
async function ufwStatus() {
  const r = await run(config.UFW_BIN, ['status', 'verbose'], { timeout: 5000 });
  if (r.missing) return { available: false, active: false, text: '' };
  if (!r.ok) return { available: true, active: false, text: (r.err || r.out || '').trim() };
  const text = r.out.trim();
  const active = /^Status:\s*active/im.test(text) && !/^Status:\s*inactive/im.test(text);
  return { available: true, active, text };
}

// ---------- 封禁 IP（写 Nginx deny 文件） ----------
function readBlocked() {
  try {
    const t = fs.readFileSync(config.DENY_FILE, 'utf8');
    const list = [];
    const re = /^\s*deny\s+([^;]+);/gm;
    let m;
    while ((m = re.exec(t))) list.push(m[1].trim());
    return list;
  } catch (_) { return []; }
}

function writeBlocked(list) {
  const dir = path.dirname(config.DENY_FILE);
  fs.mkdirSync(dir, { recursive: true });
  const body = `# 星港中枢 · 封禁 IP 名单（由面板维护，请勿手改格式）\n# updated: ${new Date().toISOString()}\n` +
    [...new Set(list)].map(ip => `deny ${ip};`).join('\n') + (list.length ? '\n' : '');
  fs.writeFileSync(config.DENY_FILE, body, { mode: 0o644 });
}

async function nginxTest() {
  const r = await run(config.NGINX_BIN, ['-t'], { timeout: 8000 });
  return { ok: r.ok, missing: !!r.missing, output: ((r.out || '') + '\n' + (r.err || '')).trim() };
}

async function nginxReload() {
  const t = await nginxTest();
  if (!t.ok) return { ok: false, message: 'Nginx 配置检查未通过', output: t.output };
  let r = await run(config.SYSTEMCTL, ['reload', 'nginx'], { timeout: 10000 });
  if (!r.ok) r = await run(config.NGINX_BIN, ['-s', 'reload'], { timeout: 8000 });
  return { ok: r.ok, message: r.ok ? 'Nginx 已重载' : '重载 Nginx 失败', output: ((r.out || '') + '\n' + (r.err || '')).trim() };
}

async function blockIp(ip) {
  const v = String(ip || '').trim();
  if (!isIP(v)) return { ok: false, message: 'IP 格式不正确' };
  const before = readBlocked();
  if (before.includes(v)) return { ok: true, message: '该 IP 已在封禁名单中', blocked: before };
  const after = [...before, v];
  try {
    writeBlocked(after);
    const t = await nginxTest();
    if (!t.ok) {
      writeBlocked(before);
      return { ok: false, message: 'Nginx 配置检查未通过，已撤销写入：' + t.output.slice(0, 300) };
    }
    const rel = await nginxReload();
    if (!rel.ok) return { ok: false, message: '已写入名单，但重载 Nginx 失败：' + (rel.output || rel.message), blocked: after };
    return { ok: true, message: `已封禁 ${v} 并重载 Nginx`, blocked: after };
  } catch (e) {
    return { ok: false, message: '写入失败：' + (e.message || e) };
  }
}

async function unblockIp(ip) {
  const v = String(ip || '').trim();
  if (!isIP(v)) return { ok: false, message: 'IP 格式不正确' };
  const before = readBlocked();
  if (!before.includes(v)) return { ok: true, message: '该 IP 不在封禁名单里', blocked: before };
  const after = before.filter(x => x !== v);
  try {
    writeBlocked(after);
    const rel = await nginxReload();
    if (!rel.ok) return { ok: false, message: '已从名单移除，但重载 Nginx 失败：' + (rel.output || rel.message), blocked: after };
    return { ok: true, message: `已解封 ${v}`, blocked: after };
  } catch (e) {
    return { ok: false, message: '写入失败：' + (e.message || e) };
  }
}

// ---------- 访问日志分析（WAF 轻量版） ----------
function pickAccessLog() {
  for (const f of [config.NGINX_ACCESS_LOG, config.NGINX_FALLBACK_ACCESS_LOG]) {
    try { if (fs.statSync(f).isFile()) return f; } catch (_) {}
  }
  return null;
}

function webLogSummary(limitLines = 5000) {
  const file = pickAccessLog();
  if (!file) {
    return { available: false, file: config.NGINX_ACCESS_LOG, total: 0, classes: { s2: 0, s3: 0, s4: 0, s5: 0 }, errorRate: 0, topIps: [], topErrors: [], blocked: readBlocked() };
  }
  const text = tailText(file, 1024 * 1024) || '';
  const lines = text.split('\n').filter(Boolean).slice(-limitLines);
  const classes = { s2: 0, s3: 0, s4: 0, s5: 0 };
  const ipMap = new Map();
  const errMap = new Map();
  let total = 0, parsed = 0;
  const re = /^(\S+) \S+ \S+ \[([^\]]+)\] "([^"]*)" (\d{3}) (\d+|-)/;
  for (const line of lines) {
    const m = line.match(re);
    if (!m) continue;
    parsed += 1;
    const ip = m[1];
    const status = Number(m[4]);
    total += 1;
    if (status >= 200 && status < 300) classes.s2 += 1;
    else if (status < 400) classes.s3 += 1;
    else if (status < 500) classes.s4 += 1;
    else classes.s5 += 1;
    ipMap.set(ip, (ipMap.get(ip) || 0) + 1);
    if (status >= 400) {
      const req = m[3].split(' ');
      const p = (req[1] || '/').split('?')[0].slice(0, 160);
      const key = `${status} ${p}`;
      errMap.set(key, (errMap.get(key) || 0) + 1);
    }
  }
  const blocked = readBlocked();
  const topIps = [...ipMap.entries()].map(([ip, count]) => ({ ip, count, blocked: blocked.includes(ip) }))
    .sort((a, b) => b.count - a.count).slice(0, 12);
  const topErrors = [...errMap.entries()].map(([k, count]) => {
    const sp = k.indexOf(' ');
    return { status: Number(k.slice(0, sp)), path: k.slice(sp + 1), count };
  }).sort((a, b) => b.count - a.count).slice(0, 12);
  const errCount = classes.s4 + classes.s5;
  let mtime = null;
  try { mtime = fs.statSync(file).mtime.toISOString(); } catch (_) {}
  return {
    available: true, file, mtime, parsed, lines: lines.length, total, classes,
    errorRate: total ? Math.round(errCount / total * 1000) / 10 : 0,
    topIps, topErrors, blocked,
  };
}

async function securityOverview() {
  const [ports, ufw, failed, logins] = await Promise.all([listeningPorts(), ufwStatus(), sshFailed(), sshLogins(10)]);
  return {
    ports, ufw, failed, logins,
    blocked: readBlocked(),
    denyFile: config.DENY_FILE,
    generatedAt: new Date().toISOString(),
  };
}

module.exports = {
  listeningPorts, sshLogins, sshFailed, ufwStatus, readBlocked, blockIp, unblockIp,
  nginxTest, nginxReload, webLogSummary, securityOverview,
};