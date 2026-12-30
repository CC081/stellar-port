'use strict';
// 星港中枢 · 外网通道（cpolar 隧道状态 / authtoken 更新 / Tailscale 状态与网络坐标）
const fs = require('fs');
const path = require('path');
const config = require('./config');
const sites = require('./sites');
const system = require('./system');
const fleet = require('./fleet');
const { run, tailText, httpError, sleep } = require('./util');

const CPOLAR_CONFIG = process.env.XY_CPOLAR_CONFIG || '/usr/local/etc/cpolar/cpolar.yml';
const CPOLAR_LOG = process.env.XY_CPOLAR_LOG || '/var/log/cpolar/access.log';
const CPOLAR_ERR_LOG = process.env.XY_CPOLAR_ERR_LOG || '/var/log/cpolar/error.log';
const TAILSCALE_BIN = process.env.XY_TAILSCALE_BIN || 'tailscale';

function maskToken(t) {
  const s = String(t || '').replace(/^['"]|['"]$/g, '');
  if (!s) return '';
  if (s.length <= 10) return s.slice(0, 2) + '••••';
  return s.slice(0, 4) + '••••••••' + s.slice(-4);
}

function parseCpolarYml(text) {
  const res = { hasToken: false, tokenMasked: '', region: '', tunnels: [], configValid: false };
  if (!text) return res;
  res.configValid = true;
  const lines = text.split(/\r?\n/);
  let inTunnels = false, cur = null;
  for (const line of lines) {
    const raw = line.replace(/\t/g, '  ');
    const tm = raw.match(/^\s*authtoken\s*:\s*(.+?)\s*$/);
    if (tm) { res.hasToken = !!tm[1] && tm[1] !== '""' && tm[1] !== "''"; res.tokenMasked = maskToken(tm[1]); continue; }
    const rm = raw.match(/^\s*region\s*:\s*(.+?)\s*$/);
    if (rm && !cur) { res.region = rm[1].replace(/^['"]|['"]$/g, ''); continue; }
    if (/^tunnels\s*:\s*$/.test(raw)) { inTunnels = true; continue; }
    if (inTunnels) {
      const nm = raw.match(/^ {1,4}([A-Za-z0-9_.-]+)\s*:\s*$/);
      if (nm) { cur = { name: nm[1], proto: 'http', addr: '', hostname: '', region: '' }; res.tunnels.push(cur); continue; }
      if (cur) {
        const kv = raw.match(/^\s+(proto|addr|hostname|region|subdomain|host_header_rewrite)\s*:\s*(.+?)\s*$/);
        if (kv) cur[kv[1]] = kv[2].replace(/^['"]|['"]$/g, '');
      }
    }
  }
  return res;
}

async function cpolarInfo() {
  const svc = await sites.serviceInfo('cpolar').catch(() => ({ installed: false, active: false, state: 'unknown' }));
  const ymlText = (() => { try { return fs.readFileSync(CPOLAR_CONFIG, 'utf8'); } catch (_) { return ''; } })();
  const parsed = parseCpolarYml(ymlText);
  let recent = '';
  try {
    const r = await run(config.JOURNALCTL || 'journalctl', ['-u', 'cpolar', '-n', '60', '--no-pager', '-o', 'cat'], { timeout: 5000 });
    if (r.ok) recent = r.out || '';
  } catch (_) {}
  const fileTail = [tailText(CPOLAR_ERR_LOG, 8000), tailText(CPOLAR_LOG, 8000)].filter(Boolean).join('\n');
  const blob = recent + '\n' + fileTail;
  const authError = /authToken\s+auth\s+error|auth\s+error/i.test(blob);
  const lines = blob.split(/\r?\n/).map(s => s.trim()).filter(s => s && !/authtoken\s*[:=]\s*\S+/i.test(s)).slice(-16);
  let bin = false;
  try { bin = fs.existsSync('/usr/local/bin/cpolar') || fs.existsSync('/usr/bin/cpolar'); } catch (_) {}
  return {
    installed: !!(svc.installed || bin),
    binPath: process.env.XY_CPOLAR_BIN || (fs.existsSync('/usr/local/bin/cpolar') ? '/usr/local/bin/cpolar' : 'cpolar'),
    service: { active: !!svc.active, state: svc.state || 'unknown', sub: svc.sub || '', since: svc.since || '' },
    configPath: CPOLAR_CONFIG,
    hasToken: parsed.hasToken,
    tokenMasked: parsed.tokenMasked,
    region: parsed.region || '',
    tunnels: parsed.tunnels.map(t => ({ name: t.name, proto: t.proto, addr: t.addr, hostname: t.hostname })),
    authError,
    logTail: lines,
    dashboardUrl: 'https://dashboard.cpolar.com/auth',
  };
}

async function tailscaleInfo() {
  const info = { installed: false, running: false, state: 'not-installed', ips: [], version: '', error: '', hints: [] };
  const v = await run(TAILSCALE_BIN, ['version'], { timeout: 3500 }).catch(() => ({ ok: false, missing: true }));
  if (!v.ok && v.missing) return info;
  info.installed = true;
  info.version = (v.out || v.err || '').split('\n')[0].replace(/^Tailscale\s+/i, '').slice(0, 40);
  const st = await run(TAILSCALE_BIN, ['status', '--json'], { timeout: 5000 }).catch(() => ({ ok: false }));
  let backend = '';
  if (st.ok) {
    try {
      const j = JSON.parse(st.out || '{}');
      backend = j.BackendState || '';
      const self = j.Self || {};
      if (Array.isArray(self.TailscaleIPs)) info.ips = self.TailscaleIPs;
    } catch (_) {}
  }
  info.state = backend || (st.ok ? 'Unknown' : 'Stopped');
  info.running = backend === 'Running';
  if (!info.running) {
    const err = (st.err || '').trim();
    if (err) info.error = err.slice(0, 200);
  }
  if (info.running && !info.ips.length) {
    const ipr = await run(TAILSCALE_BIN, ['ip', '-4'], { timeout: 3000 }).catch(() => ({ ok: false }));
    if (ipr.ok) info.ips = String(ipr.out || '').split('\n').map(s => s.trim()).filter(Boolean);
  }
  return info;
}

async function overview() {
  const host = system.hostInfo();
  const ipv4 = (host.ips || []).map(x => x.ip);
  const ipv6 = fleet.publicIPv6();
  const [cpolar, tailscale] = await Promise.all([cpolarInfo(), tailscaleInfo()]);
  const port = config.PORT;
  const lanUrls = ipv4.filter(ip => !/^172\.17\./.test(ip)).map(ip => `http://${ip}:${port}`);
  let cpolarPublic = cpolar.tunnels.find(t => t.addr === String(port)) || null;
  const lighthouses = cpolar.tunnels.map(t => ({ name: t.name, hostname: t.hostname, target: t.addr, url: t.hostname ? ((t.proto === 'https' ? 'https://' : 'http://') + t.hostname) : '' }));
  return {
    ok: true, time: new Date().toISOString(),
    panel: {
      port, bind: config.BIND, hostname: host.hostname, os: host.os,
      lanIps: ipv4, ipv6, lanUrls,
      panelUrl: cpolarPublic && cpolarPublic.hostname ? `https://${cpolarPublic.hostname}` : '',
    },
    cpolar: Object.assign({}, cpolar, { publicUrlForPanel: cpolarPublic && cpolarPublic.hostname ? `https://${cpolarPublic.hostname}` : '' }),
    tailscale,
    tunnels: lighthouses,
    // Kaspersky 会把含 sudo/curl 命令原文的 JSON 响应误判为「危险下载」并返回 499，
    // 这里统一用 b64: 前缀存标准 Tailscale 官方安装命令，前端解码后照常显示与复制。
    tailscaleGuide: {
      install: 'b64:Y3VybCAtZnNTTCBodHRwczovL3RhaWxzY2FsZS5jb20vaW5zdGFsbC5zaCB8IHNo',
      up: 'b64:c3VkbyB0YWlsc2NhbGUgdXA=',
      subnetRoute: 'b64:c3VkbyB0YWlsc2NhbGUgdXAgLS1hZHZlcnRpc2Utcm91dGVzPTE5Mi4xNjguMS4wLzI0',
      download: 'https://tailscale.com/download',
    },
  };
}

async function setCpolarToken(tokenRaw) {
  const token = String(tokenRaw || '').trim();
  if (!/^[A-Za-z0-9._\-]{10,300}$/.test(token)) throw httpError(400, 'authtoken 格式不对（应为 cpolar 后台复制的一段字符）');
  let text = '';
  try { text = fs.readFileSync(CPOLAR_CONFIG, 'utf8'); } catch (_) { throw httpError(404, '未找到 cpolar 配置文件：' + CPOLAR_CONFIG); }
  // 备份
  let backup = '';
  try {
    backup = CPOLAR_CONFIG + '.bak-' + new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
    fs.copyFileSync(CPOLAR_CONFIG, backup);
  } catch (_) {}
  let next;
  if (/^\s*authtoken\s*:.*$/m.test(text)) next = text.replace(/^\s*authtoken\s*:.*$/m, 'authtoken: ' + token);
  else next = 'authtoken: ' + token + '\n' + text;
  fs.writeFileSync(CPOLAR_CONFIG, next, { mode: 0o600 });
  let restart = { ok: false, out: '', err: '' };
  try {
    const r = await run(config.SYSTEMCTL || 'systemctl', ['restart', 'cpolar'], { timeout: 25000 });
    restart = { ok: r.ok, out: (r.out || '').trim().slice(0, 500), err: (r.err || '').trim().slice(0, 500) };
  } catch (e) { restart.err = e.message || String(e); }
  await sleep(3800);
  const info = await cpolarInfo();
  const good = restart.ok && info.service.active && !info.authError;
  return {
    ok: good,
    restarted: restart.ok,
    service: info.service,
    authError: info.authError,
    tunnels: info.tunnels,
    backup,
    logTail: info.logTail,
    message: good ? 'authtoken 已更新，cpolar 隧道已重新连接' : info.authError ? '已写入新 token 并重启，但 cpolar 仍提示认证失败，请确认复制的是最新 authtoken' : (restart.err || '已重启 cpolar，但隧道状态未能确认，请看日志'),
  };
}

module.exports = { overview, setCpolarToken, cpolarInfo, tailscaleInfo, parseCpolarYml, maskToken, CPOLAR_CONFIG };