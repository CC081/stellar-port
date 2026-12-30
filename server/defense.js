'use strict';
// 星港中枢 · 安全研判助手 + 基础抗攻击加固（请求限速 / 内核抗 SYN Flood / fail2ban / 安全研判）
const fs = require('fs');
const path = require('path');
const http = require('http');
const https = require('https');
const config = require('./config');
const auth = require('./auth');
const security = require('./security');
const { run, httpError, clampInt, isIP } = require('./util');

const CONF_FILE = path.join(config.DATA_DIR, 'defense.json');
const SYSCTL_FILE = process.env.XY_DEFENSE_SYSCTL || '/etc/sysctl.d/99-stellar-defense.conf';
const FAIL2BAN_DROPIN = process.env.XY_FAIL2BAN_DROPIN || '/etc/fail2ban/jail.d/stellar-sshd.local';
const WINDOW_MS = 60 * 1000;
const FLOOD_LIMIT = clampInt(process.env.XY_FLOOD_LIMIT, 60, 200000, 1200);

const DEFAULT_CONF = {
  enabled: true,
  floodGuard: true,
  ai: { baseUrl: '', model: '', apiKey: '' },
  updatedAt: '',
};

const HARDEN_CONF = `# 星港中枢 · 抗攻击基础加固（由安全中心写入，可删除本文件恢复默认）
# 主要作用：开启 SYN Cookie、缩短半连接保留、提高连接队列，缓解 SYN Flood / 小流量连接耗尽
net.ipv4.tcp_syncookies = 1
net.ipv4.tcp_synack_retries = 2
net.ipv4.tcp_max_syn_backlog = 4096
net.core.somaxconn = 4096
net.ipv4.tcp_max_orphans = 65536
net.ipv4.icmp_echo_ignore_broadcasts = 1
net.ipv4.conf.all.rp_filter = 1
net.ipv4.conf.default.rp_filter = 1
net.ipv4.tcp_rfc1337 = 1
net.ipv4.tcp_fin_timeout = 20
net.ipv4.tcp_keepalive_time = 600
net.ipv4.tcp_keepalive_intvl = 60
net.ipv4.tcp_keepalive_probes = 5
`;

let _conf = null, _confMtime = 0;
function cleanText(s, max) { return String(s == null ? '' : s).replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, max || 120); }
function ensureData() { try { fs.mkdirSync(config.DATA_DIR, { recursive: true, mode: 0o700 }); } catch (_) {} }
function load() {
  try {
    const st = fs.statSync(CONF_FILE);
    if (_conf && _confMtime === st.mtimeMs) return _conf;
    const j = JSON.parse(fs.readFileSync(CONF_FILE, 'utf8'));
    _conf = Object.assign({}, DEFAULT_CONF, j && typeof j === 'object' ? j : {});
    _conf.ai = Object.assign({}, DEFAULT_CONF.ai, (_conf.ai && typeof _conf.ai === 'object') ? _conf.ai : {});
    _confMtime = st.mtimeMs;
    return _conf;
  } catch (_) {
    if (_conf) return _conf;
    return JSON.parse(JSON.stringify(DEFAULT_CONF));
  }
}
function saveConf(c) {
  ensureData();
  c.updatedAt = new Date().toISOString();
  const tmp = CONF_FILE + '.tmp-' + process.pid;
  fs.writeFileSync(tmp, JSON.stringify(c, null, 2) + '\n', { mode: 0o600 });
  fs.renameSync(tmp, CONF_FILE);
  try { fs.chmodSync(CONF_FILE, 0o600); } catch (_) {}
  _conf = c; try { _confMtime = fs.statSync(CONF_FILE).mtimeMs; } catch (_) {}
}
function maskKey(k) {
  const s = String(k || '');
  if (!s) return '';
  if (s.length <= 10) return s.slice(0, 2) + '••••';
  return s.slice(0, 4) + '••••••••' + s.slice(-4);
}
function publicConfig() {
  const c = load();
  return {
    enabled: !!c.enabled, floodGuard: !!c.floodGuard,
    ai: { baseUrl: c.ai.baseUrl || '', model: c.ai.model || '', hasKey: !!c.ai.apiKey, apiKeyMasked: maskKey(c.ai.apiKey) },
    updatedAt: c.updatedAt || '',
  };
}
function validBaseUrl(raw) {
  const s = String(raw || '').trim().replace(/\/+$/, '');
  if (!s) return '';
  try { const u = new URL(s); if (u.protocol !== 'http:' && u.protocol !== 'https:') return null; return s; } catch (_) { return null; }
}
function saveConfig(b) {
  const c = load();
  if (b.floodGuard !== undefined) c.floodGuard = !!b.floodGuard;
  if (b.enabled !== undefined) c.enabled = !!b.enabled;
  const ai = Object.assign({}, c.ai || {});
  if (b.aiBaseUrl !== undefined) {
    const v = validBaseUrl(b.aiBaseUrl);
    if (v === null) throw httpError(400, '模型接口地址需要以 http:// 或 https:// 开头');
    ai.baseUrl = v;
  }
  if (b.aiModel !== undefined) ai.model = cleanText(b.aiModel, 80);
  if (b.aiApiKey !== undefined && String(b.aiApiKey).trim()) ai.apiKey = cleanText(b.aiApiKey, 300);
  if (b.clearAiKey) ai.apiKey = '';
  c.ai = ai;
  saveConf(c);
  return { ok: true, message: '安全防护配置已保存', config: publicConfig() };
}

/* ---------- 面板层请求限速（轻量抗刷） ---------- */
const floodMap = new Map();
function floodCheck(req, pathname) {
  if (pathname === '/api/health') return { ok: true };
  const c = load();
  if (!c.enabled || !c.floodGuard) return { ok: true };
  const ip = auth.clientIp(req) || 'unknown';
  const now = Date.now();
  let rec = floodMap.get(ip);
  if (!rec || now - rec.start >= WINDOW_MS) { rec = { start: now, count: 0 }; floodMap.set(ip, rec); }
  rec.count += 1;
  if (floodMap.size > 8000) {
    for (const [k, v] of floodMap) if (now - v.start >= WINDOW_MS) floodMap.delete(k);
  }
  if (rec.count > FLOOD_LIMIT) return { ok: false, retryAfter: Math.max(1, Math.ceil((rec.start + WINDOW_MS - now) / 1000)) };
  return { ok: true };
}
function floodStats() {
  const now = Date.now();
  let active = 0;
  for (const v of floodMap.values()) if (now - v.start < WINDOW_MS) active += 1;
  return { windowSec: 60, limit: FLOOD_LIMIT, activeIps: active };
}

/* ---------- 系统抗攻击状态与加固 ---------- */
function readSysctl(rel) {
  try { return fs.readFileSync('/proc/sys/' + rel, 'utf8').trim(); } catch (_) { return ''; }
}
function whichSync(bin) {
  if (!bin) return '';
  if (bin.includes('/')) return fs.existsSync(bin) ? bin : '';
  for (const d of ['/usr/bin', '/usr/local/bin', '/bin', '/usr/sbin', '/usr/local/sbin']) {
    const p = path.join(d, bin); if (fs.existsSync(p)) return p;
  }
  return '';
}
function isRoot() { return typeof process.getuid === 'function' && process.getuid() === 0; }
function sysctlSnapshot() {
  const vals = {
    tcp_syncookies: readSysctl('net/ipv4/tcp_syncookies'),
    tcp_synack_retries: readSysctl('net/ipv4/tcp_synack_retries'),
    tcp_max_syn_backlog: readSysctl('net/ipv4/tcp_max_syn_backlog'),
    somaxconn: readSysctl('net/core/somaxconn'),
    icmp_echo_ignore_broadcasts: readSysctl('net/ipv4/icmp_echo_ignore_broadcasts'),
    rp_filter: readSysctl('net/ipv4/conf/all/rp_filter'),
  };
  const hardened = vals.tcp_syncookies === '1' && Number(vals.tcp_synack_retries || 9) <= 3 && Number(vals.tcp_max_syn_backlog || 0) >= 2048;
  return { vals, hardened, file: SYSCTL_FILE, fileExists: fs.existsSync(SYSCTL_FILE) };
}
async function fail2banStatus() {
  const client = whichSync('fail2ban-client');
  let active = false, state = 'not-installed';
  if (client) {
    const r = await run(config.SYSTEMCTL, ['is-active', 'fail2ban'], { timeout: 4000 }).catch(() => ({ ok: false }));
    active = r.ok && /^active/im.test(String(r.out || '').trim());
    state = active ? 'active' : (r.ok ? String(r.out || '').trim() || 'inactive' : 'inactive');
  }
  return { installed: !!client, active, state, dropin: FAIL2BAN_DROPIN, dropinExists: fs.existsSync(FAIL2BAN_DROPIN) };
}
async function status() {
  const [f2b, ufw] = await Promise.all([fail2banStatus(), security.ufwStatus().catch(() => ({ available: false, active: false }))]);
  const sys = sysctlSnapshot();
  return {
    ok: true, root: isRoot(),
    flood: floodStats(),
    sysctl: sys,
    fail2ban: f2b,
    ufw: { available: !!ufw.available, active: !!ufw.active },
    config: publicConfig(),
    generatedAt: new Date().toISOString(),
  };
}

async function applyHardening() {
  try {
    fs.mkdirSync(path.dirname(SYSCTL_FILE), { recursive: true });
    fs.writeFileSync(SYSCTL_FILE, HARDEN_CONF, { mode: 0o644 });
  } catch (e) {
    throw httpError(400, '写入内核加固配置失败（需要面板服务以 root 运行）：' + (e.code || e.message || e));
  }
  let sysctl = whichSync('sysctl') || 'sysctl';
  const r = await run(sysctl, ['-p', SYSCTL_FILE], { timeout: 12000, maxBuffer: 1024 * 1024 });
  const st = await status();
  const output = ((r.out || '') + '\n' + (r.err || '')).trim().slice(-1200);
  return {
    ok: r.ok && st.sysctl.hardened,
    message: r.ok ? (st.sysctl.hardened ? '抗攻击内核参数已生效：SYN Cookie / 半连接队列 / ICMP 限制已加固' : '参数已写入，但部分系统未生效；请查看输出') : '应用内核参数失败：' + (output || 'sysctl 执行失败'),
    output, status: st,
  };
}

async function installFail2ban() {
  if (!isRoot()) throw httpError(400, '面板服务当前不是 root，无法自动安装 fail2ban。请在服务器终端执行：sudo apt-get update && sudo apt-get install -y fail2ban && sudo systemctl enable --now fail2ban');
  const apt = whichSync('apt-get');
  if (!apt) throw httpError(400, '没有找到 apt-get，无法自动安装 fail2ban');
  let output = '';
  const cur = await fail2banStatus();
  if (!cur.installed) {
    const up = await run(apt, ['update'], { timeout: 160000, maxBuffer: 8 * 1024 * 1024 });
    output += ((up.out || '') + '\n' + (up.err || '')).trim() + '\n';
    const ins = await run(apt, ['install', '-y', '--no-install-recommends', 'fail2ban'], { timeout: 240000, maxBuffer: 8 * 1024 * 1024, env: { DEBIAN_FRONTEND: 'noninteractive' } });
    output += ((ins.out || '') + '\n' + (ins.err || '')).trim();
    if (!ins.ok && !whichSync('fail2ban-client')) {
      const st = await status();
      return { ok: false, message: '安装 fail2ban 失败', output: output.slice(-1800), status: st };
    }
  }
  try {
    fs.mkdirSync(path.dirname(FAIL2BAN_DROPIN), { recursive: true });
    fs.writeFileSync(FAIL2BAN_DROPIN, '[sshd]\nenabled = true\nport = ssh\nmaxretry = 5\nfindtime = 10m\nbantime = 1h\n# 由星港中枢写入：SSH 10 分钟内失败 5 次封禁 1 小时\n', { mode: 0o644 });
  } catch (e) {
    output += '\n写入 fail2ban 规则失败：' + (e.message || e);
  }
  const en = await run(config.SYSTEMCTL, ['enable', '--now', 'fail2ban'], { timeout: 15000 });
  output += '\n' + ((en.out || '') + '\n' + (en.err || '')).trim();
  // 让刚写入的 SSH 规则立即生效（已在运行时也要 restart 一次）
  const rs = await run(config.SYSTEMCTL, ['restart', 'fail2ban'], { timeout: 20000 });
  output += '\n' + ((rs.out || '') + '\n' + (rs.err || '')).trim();
  const st = await status();
  return {
    ok: !!st.fail2ban.active,
    message: st.fail2ban.active ? 'fail2ban 已启用：SSH 暴力破解会自动封禁来源 IP' : 'fail2ban 已安装但未处于运行状态，请查看输出',
    output: output.trim().slice(-1800), status: st,
  };
}

/* ---------- 安全研判（OpenAI 兼容 /chat/completions） ---------- */
function postJson(url, headers, bodyObj, timeout = 35000, maxBytes = 2 * 1024 * 1024) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => { if (!done) { done = true; resolve(v); } };
    let u;
    try { u = new URL(url); if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('bad protocol'); }
    catch (_) { finish({ ok: false, status: 0, error: '模型接口地址格式不正确' }); return; }
    const mod = u.protocol === 'https:' ? https : http;
    const payload = Buffer.from(JSON.stringify(bodyObj), 'utf8');
    const req = mod.request(u, {
      method: 'POST', timeout, rejectUnauthorized: false,
      headers: Object.assign({ 'Content-Type': 'application/json', 'Content-Length': payload.length, 'Accept': 'application/json', 'User-Agent': 'StellarPort/4.0' }, headers || {}),
    }, (res) => {
      const chunks = []; let size = 0, tooBig = false;
      res.on('data', d => {
        if (tooBig) return;
        size += d.length;
        if (size > maxBytes) { tooBig = true; finish({ ok: false, status: 413, error: '模型返回内容过大' }); try { req.destroy(); } catch (_) {} return; }
        chunks.push(d);
      });
      res.on('end', () => {
        if (tooBig) return;
        const text = Buffer.concat(chunks).toString('utf8');
        let json = null; try { json = JSON.parse(text); } catch (_) {}
        const ok = res.statusCode >= 200 && res.statusCode < 300;
        finish({ ok, status: res.statusCode, text, json, error: ok ? '' : (json && json.error ? (json.error.message || JSON.stringify(json.error)) : ('HTTP ' + res.statusCode)) });
      });
      res.on('error', e => finish({ ok: false, status: 0, error: e.message || String(e) }));
    });
    req.on('error', e => finish({ ok: false, status: 0, error: e.code || e.message || String(e) }));
    req.on('timeout', () => { try { req.destroy(); } catch (_) {} finish({ ok: false, status: 0, error: '请求模型接口超时' }); });
    req.write(payload); req.end();
  });
}
function aiEndpoint(baseUrl) {
  const b = String(baseUrl || '').replace(/\/+$/, '');
  if (/\/chat\/completions$/i.test(b)) return b;
  return b + '/chat/completions';
}
function cleanList(v, maxItems = 10, maxLen = 300) {
  if (!Array.isArray(v)) return [];
  return v.map(x => cleanText(typeof x === 'string' ? x : JSON.stringify(x), maxLen)).filter(Boolean).slice(0, maxItems);
}
async function aiAnalyze() {
  const c = load();
  const ai = c.ai || {};
  if (!ai.baseUrl || !ai.model || !ai.apiKey) throw httpError(400, '还没有配置模型接口：请先填写接口地址、模型名和 API Key 并保存');
  const [sec, waf] = await Promise.all([security.securityOverview(), Promise.resolve(security.webLogSummary(5000))]);
  const st = await status();
  const failedTop = ((sec.failed && sec.failed.top) || []).slice(0, 10);
  const wafIps = (waf.topIps || []).slice(0, 12);
  const observedIps = [...new Set([...failedTop.map(x => x.ip), ...wafIps.map(x => x.ip), ...(sec.blocked || [])])].filter(ip => isIP(ip));
  const snapshot = {
    host: config.HOSTNAME_OVERRIDE || '', generatedAt: new Date().toISOString(),
    ufw: { available: !!sec.ufw.available, active: !!sec.ufw.active },
    sshFailed: { count7d: sec.failed ? sec.failed.count : 0, top: failedTop },
    blockedIps: (sec.blocked || []).slice(0, 30),
    listeningPorts: (sec.ports || []).slice(0, 30).map(p => ({ addr: p.addr, port: p.port, process: p.process || '' })),
    waf: { total: waf.total || 0, errorRate: waf.errorRate || 0, classes: waf.classes || {}, topIps: wafIps, topErrors: (waf.topErrors || []).slice(0, 10) },
    hardening: { sysctlHardened: st.sysctl.hardened, sysctl: st.sysctl.vals, fail2banActive: st.fail2ban.active, floodGuard: st.config.floodGuard, flood: st.flood },
    recentAudit: auth.listAudit(25).map(a => ({ t: a.t, ip: a.ip, action: a.action, ok: a.ok })).slice(0, 20),
  };
  const sysPrompt = `你是服务器安全运维助手。只能根据提供的安全快照做研判，不要编造未出现的事实或 IP。
请严格输出 JSON（不要 Markdown、不要代码块），结构：
{"risk":"低|中|高","summary":"一句话结论","findings":["发现1","发现2"],"suggestions":["建议1","建议2"],"blockIps":["只从快照中出现过的可疑 IP 里挑选"]}
blockIps 只能包含快照里实际出现过的 IP，最多 8 个；没有就返回空数组。建议要具体、可执行、用中文。`;
  const body = {
    model: ai.model, stream: false, temperature: 0.2,
    messages: [{ role: 'system', content: sysPrompt }, { role: 'user', content: JSON.stringify(snapshot) }],
  };
  const r = await postJson(aiEndpoint(ai.baseUrl), { Authorization: 'Bearer ' + ai.apiKey }, body);
  if (!r.ok) {
    let msg = r.error || '模型接口调用失败';
    if (r.status === 401 || r.status === 403) msg = '模型接口拒绝认证（HTTP ' + r.status + '）：请检查 API Key 是否有效、是否有该模型权限';
    else if (r.status === 404) msg = '模型接口地址不对（HTTP 404）：Base URL 通常是 …/v1 或 …/v4，不要写到 /chat/completions 以外的路径';
    else if (r.status === 429) msg = '模型接口提示限流或免费额度用尽（HTTP 429），请稍后再试或换一个模型';
    throw httpError(502, msg);
  }
  const content = r.json && r.json.choices && r.json.choices[0] && r.json.choices[0].message && r.json.choices[0].message.content;
  const raw = typeof content === 'string' ? content : '';
  if (!raw.trim()) throw httpError(502, '模型返回了空内容，请检查模型名是否可用');
  let parsed = null;
  const text = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/i, '').trim();
  try { parsed = JSON.parse(text); } catch (_) {
    const m = text.match(/\{[\s\S]*\}/);
    if (m) { try { parsed = JSON.parse(m[0]); } catch (_) {} }
  }
  let risk = '中', summary = '', findings = [], suggestions = [], blockIps = [];
  if (parsed && typeof parsed === 'object') {
    if (['低', '中', '高'].includes(String(parsed.risk))) risk = String(parsed.risk);
    summary = cleanText(parsed.summary, 500);
    findings = cleanList(parsed.findings, 12, 300);
    suggestions = cleanList(parsed.suggestions, 12, 320);
    blockIps = cleanList(parsed.blockIps, 8, 60).filter(ip => isIP(ip) && observedIps.includes(ip));
  }
  if (!summary && !findings.length && !suggestions.length) {
    summary = cleanText(raw, 1200);
  }
  // 即使模型漏掉明显风险，也给出可操作的基础建议
  if (!suggestions.length) suggestions = ['检查 UFW 是否只放行必要端口（网站 80/443、面板 8787、SSH）', '保持登录密码强度，并定期查看 WAF 里请求量异常高的 IP'];
  return {
    ok: true, model: ai.model, risk, summary, findings, suggestions, blockIps,
    observedIps: observedIps.slice(0, 20), analyzedAt: new Date().toISOString(),
    snapshot: { totalRequests: waf.total || 0, errorRate: waf.errorRate || 0, sshFailed: sec.failed ? sec.failed.count : 0, blocked: (sec.blocked || []).length },
  };
}

module.exports = {
  CONF_FILE, SYSCTL_FILE, load, publicConfig, saveConfig, floodCheck, status,
  applyHardening, installFail2ban, aiAnalyze, maskKey,
};