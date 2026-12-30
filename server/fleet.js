'use strict';
// 星港中枢 · 多节点 / 多站点矩阵（自动发现本机服务 + 自定义节点与应用 + 远程节点互联）
const fs = require('fs');
const path = require('path');
const http = require('http');
const https = require('https');
const crypto = require('crypto');
const config = require('./config');
const system = require('./system');
const sites = require('./sites');
const security = require('./security');
const metrics = require('./metrics');
const { run, httpError, readTextSafe } = require('./util');

const FLEET_FILE = process.env.XY_FLEET_FILE || path.join(config.DATA_DIR, 'fleet.json');
const PALETTE = ['#ff8a3d', '#e3b45c', '#8fb573', '#5aa6a0', '#5b93d6', '#d9775f', '#c97b8e', '#9a8f7e'];
const DEF_COLOR = '#ff8a3d';
const LEGACY_COLORS = { '#8b5cf6': '#ff8a3d', '#22d3ee': '#ff8a3d', '#34d399': '#8fb573', '#f59e0b': '#e3b45c', '#fb7185': '#d9775f', '#60a5fa': '#5b93d6', '#f472b6': '#c97b8e', '#a3e635': '#8fb573', '#c4b5fd': '#ffbf8a', '#7c5cff': '#ff8a3d', '#6366f1': '#ff8a3d', '#a78bfa': '#ffbf8a', '#b39dff': '#ffbf8a', '#8f86ff': '#ffbf8a', '#f0abfc': '#c97b8e', '#67e8f9': '#ff8a3d', '#7dd3fc': '#5b93d6', '#93c5fd': '#5b93d6' };
const KINDS = { website: '网站', service: '服务', panel: '面板', other: '其他', db: '数据库' };

let cache = { at: 0, data: null };

function nowIso() { return new Date().toISOString(); }
function rid(prefix) { return prefix + '_' + Date.now().toString(36) + crypto.randomBytes(3).toString('hex'); }
function cleanColor(c, fallback) { return /^#[0-9a-fA-F]{3,8}$/.test(String(c || '')) ? String(c) : (fallback || DEF_COLOR); }
function cleanText(s, max) { return String(s == null ? '' : s).trim().slice(0, max || 120); }
function validUrl(u) {
  const s = String(u || '').trim();
  if (!s) return '';
  try { const x = new URL(s); if (x.protocol !== 'http:' && x.protocol !== 'https:') return null; return x.toString().replace(/\/$/, ''); } catch (_) { return null; }
}

function migratePalette(f) {
  let dirty = false;
  const fix = (obj, key) => {
    if (!obj || typeof obj !== 'object') return;
    const c = obj[key];
    if (c && LEGACY_COLORS[String(c).toLowerCase()]) { obj[key] = LEGACY_COLORS[String(c).toLowerCase()]; dirty = true; }
  };
  fix(f.localNode, 'color');
  if (Array.isArray(f.nodes)) f.nodes.forEach(n => fix(n, 'color'));
  if (Array.isArray(f.apps)) f.apps.forEach(a => fix(a, 'color'));
  if (f.overrides && typeof f.overrides === 'object') Object.keys(f.overrides).forEach(k => fix(f.overrides[k], 'color'));
  return dirty;
}

function defaultFleet() {
  return { version: 1, localNode: { name: '', desc: '家中主力 Ubuntu 服务器', color: DEF_COLOR }, nodes: [], apps: [], overrides: {}, remoteKey: crypto.randomBytes(16).toString('hex'), createdAt: nowIso() };
}

function loadFleet() {
  let j = null, dirty = false;
  try { j = JSON.parse(fs.readFileSync(FLEET_FILE, 'utf8')); } catch (_) { dirty = true; }
  const base = defaultFleet();
  const f = Object.assign(base, j && typeof j === 'object' ? j : {});
  if (!f.localNode || typeof f.localNode !== 'object') { f.localNode = base.localNode; dirty = true; }
  if (!Array.isArray(f.nodes)) { f.nodes = []; dirty = true; }
  if (!Array.isArray(f.apps)) { f.apps = []; dirty = true; }
  if (!f.overrides || typeof f.overrides !== 'object') { f.overrides = {}; dirty = true; }
  if (!f.remoteKey) { f.remoteKey = crypto.randomBytes(16).toString('hex'); dirty = true; }
  if (migratePalette(f)) dirty = true;
  if (dirty || !j) { try { saveFleet(f); } catch (_) {} }
  return f;
}

function saveFleet(f) {
  try { fs.mkdirSync(path.dirname(FLEET_FILE), { recursive: true, mode: 0o700 }); } catch (_) {}
  const tmp = FLEET_FILE + '.tmp-' + process.pid;
  fs.writeFileSync(tmp, JSON.stringify(f, null, 2) + '\n', { mode: 0o600 });
  fs.renameSync(tmp, FLEET_FILE);
  try { fs.chmodSync(FLEET_FILE, 0o600); } catch (_) {}
  cache = { at: 0, data: null };
}

function primaryIp(host) {
  const ips = (host && host.ips) || [];
  const pick = ips.find(x => /^192\.168\./.test(x.ip)) || ips.find(x => /^10\./.test(x.ip)) || ips.find(x => /^172\.(1[6-9]|2\d|3[01])\./.test(x.ip) && !/^172\.17\./.test(x.ip)) || ips.find(x => !/^172\.17\./.test(x.ip));
  return pick ? pick.ip : '127.0.0.1';
}

function publicIPv6() {
  const out = [];
  try {
    for (const arr of Object.values(require('os').networkInterfaces())) {
      for (const a of arr || []) {
        if (a && a.family === 'IPv6' && !a.internal && /^2[0-9a-f]{3}:/i.test(a.address)) out.push(a.address);
      }
    }
  } catch (_) {}
  return out;
}

// ---------- HTTP 探测 / 拉取远程节点 ----------
function httpRequest(url, opts = {}) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (r) => { if (!done) { done = true; resolve(r); } };
    let u;
    try { u = new URL(url); } catch (e) { finish({ ok: false, error: 'bad url' }); return; }
    const mod = u.protocol === 'https:' ? https : http;
    const timeout = opts.timeout || 1300;
    let req;
    try {
      req = mod.request(u, { method: opts.method || 'GET', headers: Object.assign({ 'User-Agent': 'StellarPort/2.0', Accept: 'application/json,text/html,*/*' }, opts.headers || {}), timeout, rejectUnauthorized: false }, (res) => {
        let body = '';
        res.on('data', d => { if (body.length < (opts.maxBody || 4000)) body += d; });
        res.on('end', () => {
          let json = null;
          try { json = JSON.parse(body); } catch (_) {}
          finish({ ok: res.statusCode >= 200 && res.statusCode < 400, status: res.statusCode, body, json });
        });
        res.on('error', e => finish({ ok: false, status: 0, error: e.message }));
      });
      req.on('error', (e) => finish({ ok: false, status: 0, error: e.code || e.message }));
      req.on('timeout', () => { req.destroy(); finish({ ok: false, status: 0, error: 'timeout' }); });
      req.end();
    } catch (e) { finish({ ok: false, status: 0, error: e.message }); }
  });
}

async function probeApp(url) {
  if (!url) return { status: 'unknown', latencyMs: 0 };
  const t0 = Date.now();
  const r = await httpRequest(url, { timeout: 1200, maxBody: 100 });
  return { status: r.ok ? 'online' : 'offline', latencyMs: Date.now() - t0, httpStatus: r.status || 0, error: r.ok ? '' : (r.error || ('HTTP ' + r.status)) };
}

// ---------- 自动发现本机服务 / 网站 ----------
async function discoverLocalApps(local, ip, doProbe = true) {
  const out = [];
  const hostPorts = [];
  const [cloud, svcMyhub, svcSiteTotal, svcApache, listens, siteList] = await Promise.all([
    sites.detectCloudnest().catch(() => null),
    sites.serviceInfo('myhub').catch(() => null),
    sites.serviceInfo('site_total').catch(() => null),
    sites.serviceInfo('apache2').catch(() => null),
    security.listeningPorts().catch(() => []),
    sites.listSites().catch(() => []),
  ]);
  let unitMyhubPort = 0;
  if (svcMyhub && svcMyhub.installed) { try { unitMyhubPort = await sites.readUnitPort('myhub', svcMyhub); } catch (_) {} }
  const listening = (port) => listens.some(x => x.port === port);
  const procOn = (port) => { const e = listens.find(x => x.port === port); return e ? e.process : ''; };
  const add = (o) => out.push(Object.assign({ nodeId: 'local', source: 'auto', kind: 'service', icon: '', color: DEF_COLOR, desc: '', url: '', port: 0, service: '', status: 'unknown', latencyMs: 0 }, o));

  const cleanDomain = (arr) => (arr || []).find(d => d && d !== '_' && !/^\d+\.\d+\.\d+\.\d+$/.test(d) && !/^localhost$/i.test(d)) || '';
  const siteUrlForPort = (port) => {
    for (const s of siteList || []) {
      const proxyHit = s.proxy && new RegExp(':' + port + '(?:/|$)').test(String(s.proxy));
      const cloudHit = sites.isCloudnestSite(s, port);
      if (!proxyHit && !cloudHit) continue;
      const dom = cleanDomain(s.domains);
      if (dom) return (s.ssl ? 'https://' : 'http://') + dom;
    }
    return '';
  };
  // 1) 小缘总管
  if ((cloud && cloud.service && (cloud.service.installed || cloud.service.listening)) || listening(3001)) {
    const port = (cloud && cloud.service && cloud.service.port) || 3001;
    const active = !!(cloud && cloud.service && (cloud.service.active || cloud.service.listening));
    add({ id: 'auto:cloudnest', name: '小缘总管', desc: '软件库 · 商城 · 统一后台（前台 /，后台 /admin）', icon: '缘', color: DEF_COLOR, kind: 'website', service: 'cloudnest', port, url: `http://${ip}:${port}`, localUrl: `http://127.0.0.1:${port}`, publicUrl: siteUrlForPort(port), adminPath: '/admin', status: active ? 'online' : 'offline', active });
  }
  // 2) MyHub / CalmQuay
  const myhubPort = unitMyhubPort || 3000;
  if ((svcMyhub && svcMyhub.installed) || listening(myhubPort)) {
    const active = !!((svcMyhub && svcMyhub.active) || listening(myhubPort));
    add({ id: 'auto:myhub', name: 'CalmQuay · MyHub', desc: '个人主页与 MyHub 站点', icon: 'C', color: DEF_COLOR, kind: 'website', service: 'myhub', port: myhubPort, url: `http://${ip}:${myhubPort}`, localUrl: `http://127.0.0.1:${myhubPort}`, publicUrl: siteUrlForPort(myhubPort), adminPath: '', status: active ? 'online' : 'offline', active });
  }
  // 3) site_total 服务
  if (svcSiteTotal && svcSiteTotal.installed) {
    add({ id: 'auto:site_total', name: '站点统计 · site_total', desc: '访问统计与站点汇总服务', icon: 'Σ', color: DEF_COLOR, kind: 'service', service: 'site_total', status: svcSiteTotal.active ? 'online' : 'offline', active: !!svcSiteTotal.active });
  }
  // 4) Nginx 站点清单（去掉小缘总管重复项）
  const seenDomains = new Set();
  for (const s of siteList || []) {
    if (sites.isCloudnestSite(s, cloud && cloud.service ? cloud.service.port : 3001)) continue;
    const dom = (s.domains || []).filter(d => d && d !== '_' && !/^\d+\.\d+\.\d+\.\d+$/.test(d));
    if (!dom.length) continue;
    const d0 = dom[0];
    if (seenDomains.has(d0)) continue;
    seenDomains.add(d0);
    const nginxOn = !!(cloud && cloud.nginx && cloud.nginx.active);
    add({ id: 'auto:site:' + d0, name: d0, desc: 'Nginx 站点 · ' + ((s.ports || []).map(p => p.port).join('/') || '80') + (s.proxy ? ' · 反向代理' : s.root ? ' · 静态目录' : ''), icon: 'N', color: DEF_COLOR, kind: 'website', service: 'nginx', port: (s.ports && s.ports[0] && s.ports[0].port) || 80, url: (s.ssl ? 'https://' : 'http://') + d0, localUrl: '', status: nginxOn ? 'online' : 'offline', active: nginxOn, note: nginxOn ? '' : 'Nginx 服务当前未运行' });
  }
  // 5) Apache 80 端口兜底
  const p80 = procOn(80) || (svcApache && svcApache.active ? 'apache2' : '');
  if (p80 && !seenDomains.size && listening(80)) {
    add({ id: 'auto:apache80', name: '主机 Web 入口 · 80', desc: 'Apache2 正在响应 80 端口', icon: 'A', color: DEF_COLOR, kind: 'website', service: 'apache2', port: 80, url: `http://${ip}`, localUrl: 'http://127.0.0.1:80', status: 'online', active: true });
  }
  // 6) 星港中枢控制台自身
  add({ id: 'auto:panel', name: '星港中枢控制台', desc: '多节点矩阵 · 服务器运维总台', icon: '★', color: DEF_COLOR, kind: 'panel', service: 'xy-panel', port: config.PORT, url: `http://${ip}:${config.PORT}`, localUrl: `http://127.0.0.1:${config.PORT}`, status: 'online', active: true });

  if (doProbe) {
    await Promise.all(out.map(async (a) => {
      if (a.localUrl) {
        const r = await probeApp(a.localUrl);
        // 服务已确认在监听时，以探测结果为准；探测失败但端口在监听也视为在线（可能是非 HTTP 服务）
        if (r.status === 'online' || !a.active) { a.status = r.status; a.latencyMs = r.latencyMs; a.httpStatus = r.httpStatus || 0; }
        else { a.status = a.active ? 'online' : 'offline'; }
      } else if (a.active === false) a.status = 'offline';
      else if (a.status === 'unknown') a.status = a.active ? 'online' : 'offline';
    }));
  } else {
    for (const a of out) if (a.status === 'unknown') a.status = a.active ? 'online' : 'offline';
  }
  return out;
}

function applyOverride(app, ov) {
  if (!ov) return app;
  const r = Object.assign({}, app);
  if (ov.name) r.name = ov.name;
  if (ov.desc != null && ov.desc !== '') r.desc = ov.desc;
  if (ov.color) r.color = ov.color;
  if (ov.icon) r.icon = ov.icon;
  if (ov.url) r.url = ov.url;
  if (ov.frontUrl) r.frontUrl = ov.frontUrl;
  if (ov.adminUrl) r.adminUrl = ov.adminUrl;
  if (ov.kind) r.kind = ov.kind;
  if (ov.hidden) r.hidden = true;
  if (ov.pinned) r.pinned = true;
  r.overridden = true;
  return r;
}

// ---------- 汇总视图 ----------
async function overview(opts = {}) {
  const f = loadFleet();
  const host = system.hostInfo();
  const ip = primaryIp(host);
  const localName = cleanText(f.localNode.name, 40) || ('零号星港 · ' + host.hostname);
  const localNode = {
    id: 'local', name: localName, kind: 'local', isLocal: true,
    host: ip, hostname: host.hostname, os: host.os, desc: f.localNode.desc || '家中主力服务器', color: cleanColor(f.localNode.color, DEF_COLOR),
    status: 'online', online: true, ips: host.ips || [], uptime: host.uptime, version: config.VERSION,
    role: host.role || 'host', roleLabel: host.roleLabel || '物理主机', virtualized: !!host.virtualized,
    virt: host.virt || 'none', product: host.product || '',
  };
  const nodes = [localNode];
  const apps = [];
  // v4.4.0：已经被「一键部署」接管的应用，矩阵里只保留部署后的本机可访问入口，避免同一个端口出现两张卡
  const deployedPortsByNode = new Map();
  for (const da of (f.apps || [])) {
    if (!da || !da.deployed) continue;
    const nid = da.nodeId || 'local';
    const dp = Number(da.localPort || da.port) || 0;
    if (!dp) continue;
    if (!deployedPortsByNode.has(nid)) deployedPortsByNode.set(nid, new Set());
    deployedPortsByNode.get(nid).add(dp);
  }
  const localApps = await discoverLocalApps(localNode, ip, true);
  for (const raw of localApps) {
    const a = applyOverride(raw, f.overrides[raw.id]);
    if (a.kind && KINDS[a.kind]) a.kindLabel = KINDS[a.kind];
    if (deployedPortsByNode.get('local') && deployedPortsByNode.get('local').has(Number(a.port))) continue;
    if (!a.hidden) apps.push(a);
  }
  // 自定义应用
  for (const raw of f.apps) {
    const a = Object.assign({ source: 'manual', nodeId: 'local', kind: 'website', icon: '', color: DEF_COLOR, desc: '', url: '', status: 'unknown', latencyMs: 0 }, raw);
    if (!a.nodeId) a.nodeId = 'local';
    if (!a.url && a.service) { a.url = `http://${ip}${a.port ? ':' + a.port : ''}`; }
    if (a.url && a.nodeId === 'local') a.localUrl = a.url; // 从本机去探测
    if (a.url) {
      let probeTarget = a.url;
      if (/^https?:\/\/192\.168\.|^https?:\/\/10\./.test(probeTarget)) {
        try { const u = new URL(probeTarget); u.hostname = '127.0.0.1'; probeTarget = u.toString(); } catch (_) {}
      }
      const pr = await probeApp(probeTarget);
      a.status = pr.status; a.latencyMs = pr.latencyMs;
    } else a.status = a.active ? 'online' : 'offline';
    a.kindLabel = KINDS[a.kind] || '应用';
    apps.push(a);
  }
  // 远程 / 局域网节点
  const seenIds = new Set(['local']);
  for (const n of f.nodes) {
    if (!n || !n.id || seenIds.has(n.id)) continue;
    seenIds.add(n.id);
    const node = Object.assign({ id: n.id, name: '未命名节点', kind: 'lan', host: '', desc: '', color: DEF_COLOR, panelUrl: '', remoteKey: '', status: 'unknown', online: false }, n);
    node.isLocal = false;
    node.color = cleanColor(node.color, DEF_COLOR);
    // 兼容旧数据：没有角色字段时按主机名/机型做一次兜底推断，在线探测后会以目标机上报为准
    if (node.role !== 'host' && node.role !== 'vm') {
      const looksVm = /vmware|virtual platform|virtualbox|qemu|kvm|innotek/i.test(String(node.hostname || '') + ' ' + String(node.product || ''));
      const g = system.roleFromVirt(node.virt || '', looksVm ? 'VMware Virtual Platform' : (node.product || ''));
      node.role = g.kind; node.roleLabel = g.label;
    }
    node.roleLabel = node.roleLabel || (node.role === 'vm' ? '虚拟机' : '物理主机');
    if (node.panelUrl) {
      const r = await httpRequest(node.panelUrl.replace(/\/$/, '') + '/api/fleet/summary', { timeout: 2200, headers: { 'X-Fleet-Key': node.remoteKey || '' }, maxBody: 200000 });
      if (r.ok && r.json && r.json.ok) {
        const s = r.json;
        node.online = true; node.status = 'online';
        node.hostname = (s.host && s.host.hostname) || node.hostname || node.host;
        node.os = (s.host && s.host.os) || node.os || '';
        node.ips = (s.host && Array.isArray(s.host.ips)) ? s.host.ips : (node.ips || []);
        if (s.role && (s.role.kind === 'host' || s.role.kind === 'vm')) {
          node.role = s.role.kind;
          node.roleLabel = s.role.label || (node.role === 'vm' ? '虚拟机' : '物理主机');
          node.virtualized = !!s.role.virtualized;
          node.virt = s.role.virt || node.virt || '';
          node.product = s.role.product || node.product || '';
        } else if (s.host && (s.host.role === 'host' || s.host.role === 'vm')) {
          node.role = s.host.role;
          node.roleLabel = s.host.roleLabel || (node.role === 'vm' ? '虚拟机' : '物理主机');
          node.virtualized = !!s.host.virtualized;
          node.product = s.host.product || node.product || '';
        }
        if (!node.host && node.ips.length) node.host = primaryIp(s.host || { ips: node.ips });
        node.uptime = s.host && s.host.uptime;
        node.version = s.version || '';
        node.panelPort = (s.panel && s.panel.port) || node.panelPort || 8787;
        node.latencyMs = 0;
        node.summaryAt = s.time || nowIso();
        node.remoteKeyOk = true;
        node.stats = s.metrics ? { cpu: s.metrics.latest && s.metrics.latest.cpu, mem: s.metrics.latest && s.metrics.latest.mem } : null;
        for (const ra of (s.apps || [])) {
          if (ra.hidden) continue;
          if (deployedPortsByNode.get(node.id) && deployedPortsByNode.get(node.id).has(Number(ra.port))) continue;
          apps.push(Object.assign({}, ra, { id: `remote:${node.id}:${ra.id}`, nodeId: node.id, source: 'remote', status: ra.status === 'offline' ? 'offline' : (ra.status || 'online'), kindLabel: KINDS[ra.kind] || '应用' }));
        }
      } else {
        node.status = 'offline'; node.online = false;
        node.remoteKeyOk = false;
        node.error = r.status === 401 || r.status === 403 ? '互联密钥不匹配' : (r.error || ('HTTP ' + r.status));
      }
    } else {
      // 没有面板地址：看手动接入的网站能否探测到
      const nodeApps = apps.filter(a => a.nodeId === node.id);
      if (nodeApps.some(a => a.status === 'online')) { node.status = 'online'; node.online = true; }
      else if (nodeApps.length) { node.status = 'offline'; node.online = false; }
      else { node.status = 'unknown'; node.online = false; node.error = '尚未接入网站'; }
    }
    nodes.push(node);
  }
  // 计算每个节点统计
  for (const n of nodes) {
    const list = apps.filter(a => a.nodeId === n.id);
    n.appCount = list.length;
    n.onlineCount = list.filter(a => a.status === 'online').length;
    n.apps = list.map(a => ({ id: a.id, name: a.name, kind: a.kind, status: a.status }));
  }
  const data = {
    ok: true, brand: '星港中枢', version: config.VERSION, time: nowIso(),
    host: { hostname: host.hostname, os: host.os, ips: host.ips, ipv6: publicIPv6(), uptime: host.uptime, ip, role: host.role, roleLabel: host.roleLabel, virtualized: host.virtualized, product: host.product },
    metrics: (() => { const m = metrics.getMetrics(); return { latest: m.latest, mem: m.mem }; })(),
    localNode, nodes, apps,
    phones: (() => { try { return require('./mobile').listDevices().devices; } catch (_) { return []; } })(),
    remoteKey: f.remoteKey,
    kinds: KINDS,
    counts: { nodes: nodes.length, apps: apps.length, online: apps.filter(a => a.status === 'online').length, phones: (() => { try { return require('./mobile').listDevices().total; } catch (_) { return 0; } })() },
  };
  cache = { at: Date.now(), data };
  return data;
}

function getCached() { return cache; }

// ---------- 远程面板摘要（供其他星港中枢互联） ----------
async function summary() {
  const f = loadFleet();
  const host = system.hostInfo();
  const ip = primaryIp(host);
  let apps = [];
  try { apps = await discoverLocalApps(null, ip, false); } catch (_) {}
  const m = metrics.getMetrics();
  return {
    ok: true, name: cleanText(f.localNode.name, 40) || ('零号星港 · ' + host.hostname), version: config.VERSION, time: nowIso(),
    host: { hostname: host.hostname, os: host.os, ips: host.ips, uptime: host.uptime, role: host.role, roleLabel: host.roleLabel, virtualized: host.virtualized, product: host.product },
    role: { kind: host.role || 'host', label: host.roleLabel || '物理主机', virtualized: !!host.virtualized, virt: host.virt || 'none', product: host.product || '' },
    metrics: { latest: m.latest, mem: m.mem },
    panel: { port: config.PORT },
    apps: apps.filter(a => !a.hidden).map(a => Object.assign({}, a, { localUrl: undefined })),
  };
}

// ---------- 节点 / 应用 增删改 ----------
function cleanIps(list) {
  const out = [];
  for (const x of Array.isArray(list) ? list : []) {
    const ip = cleanText(x && typeof x === 'object' ? x.ip : x, 64).replace(/[^0-9a-fA-F:.]/g, '');
    if (ip && !out.includes(ip)) out.push(ip);
    if (out.length >= 16) break;
  }
  return out;
}

function saveNode(b) {
  const f = loadFleet();
  const id = cleanText(b.id, 40);
  const name = cleanText(b.name, 40);
  if (!name) throw httpError(400, '请填写节点名称');
  const kind = ['local', 'lan', 'remote', 'cloud'].includes(b.kind) ? b.kind : 'lan';
  const host = cleanText(b.host, 100);
  const desc = cleanText(b.desc, 160);
  const color = cleanColor(b.color, DEF_COLOR);
  const panelUrlRaw = cleanText(b.panelUrl, 200);
  const panelUrl = panelUrlRaw ? validUrl(panelUrlRaw) : '';
  if (panelUrl === null) throw httpError(400, '面板地址需要以 http:// 或 https:// 开头');
  const remoteKey = cleanText(b.remoteKey, 100);
  if (id === 'local' || kind === 'local') {
    f.localNode = { name, desc, color };
    saveFleet(f);
    return { ok: true, id: 'local', message: '主节点信息已更新' };
  }
  const metaPatch = {};
  if (b.hostname) metaPatch.hostname = cleanText(b.hostname, 100);
  if (Array.isArray(b.ips)) metaPatch.ips = cleanIps(b.ips);
  if (b.os) metaPatch.os = cleanText(b.os, 80);
  if (b.role && (b.role === 'host' || b.role === 'vm')) {
    metaPatch.role = b.role;
    metaPatch.roleLabel = b.roleLabel ? cleanText(b.roleLabel, 20) : (b.role === 'vm' ? '虚拟机' : '物理主机');
  }
  if (b.virt) metaPatch.virt = cleanText(b.virt, 40);
  if (b.product) metaPatch.product = cleanText(b.product, 120);
  let node = f.nodes.find(x => x.id === id);
  if (node) {
    Object.assign(node, { name, kind, host: host || node.host || '', desc, color, panelUrl, remoteKey, updatedAt: nowIso() }, metaPatch);
  } else {
    node = Object.assign({ id: rid('n'), name, kind, host, desc, color, panelUrl, remoteKey, createdAt: nowIso() }, metaPatch);
    f.nodes.push(node);
  }
  saveFleet(f);
  return { ok: true, id: node.id, node, message: '节点已接入矩阵' };
}

function deleteNode(id) {
  const f = loadFleet();
  if (!id || id === 'local') throw httpError(400, '主节点不能删除');
  const idx = f.nodes.findIndex(x => x.id === id);
  if (idx < 0) throw httpError(404, '节点不存在');
  f.nodes.splice(idx, 1);
  f.apps = f.apps.filter(a => a.nodeId !== id);
  if (f.access && Array.isArray(f.access.deployed)) f.access.deployed = f.access.deployed.filter(d => d.nodeId !== id);
  saveFleet(f);
  return { ok: true, message: '节点已移除（它的手动应用也一并移除）' };
}

function saveApp(b) {
  const f = loadFleet();
  const id = cleanText(b.id, 80);
  const name = cleanText(b.name, 40);
  if (!name) throw httpError(400, '请填写应用名称');
  const frontRaw = cleanText(b.frontUrl !== undefined ? b.frontUrl : b.url, 300);
  const adminRaw = cleanText(b.adminUrl, 300);
  const front = frontRaw ? validUrl(frontRaw) : '';
  if (front === null) throw httpError(400, '前台/访问地址需要以 http:// 或 https:// 开头');
  const admin = adminRaw ? validUrl(adminRaw) : '';
  if (admin === null) throw httpError(400, '后台管理地址需要以 http:// 或 https:// 开头');
  const kind = KINDS[b.kind] ? b.kind : 'website';
  const icon = cleanText(b.icon, 4);
  const color = cleanColor(b.color, DEF_COLOR);
  const desc = cleanText(b.desc, 160);
  const port = Number(b.port) > 0 && Number(b.port) < 65536 ? Math.trunc(Number(b.port)) : 0;
  // 自动发现应用的个性化覆盖
  if (id.startsWith('auto:')) {
    const prev = f.overrides[id] || {};
    const next = Object.assign({}, prev, { name, desc, color, icon, kind });
    delete next.hidden;
    delete next.url;
    if (front) next.frontUrl = front; else delete next.frontUrl;
    if (admin) next.adminUrl = admin; else delete next.adminUrl;
    f.overrides[id] = next;
    saveFleet(f);
    return { ok: true, id, message: '已保存自定义外观与前后台地址' };
  }
  if (id.startsWith('remote:')) throw httpError(400, '远程节点同步来的应用请在对应面板修改');
  const nodeId = cleanText(b.nodeId, 40) || 'local';
  if (nodeId !== 'local' && !f.nodes.some(n => n.id === nodeId)) throw httpError(404, '目标节点不存在');
  let app = f.apps.find(x => x.id === id);
  if (app) {
    Object.assign(app, { nodeId, name, url: front, adminUrl: admin, kind, icon, color, desc, port, updatedAt: nowIso() });
  } else {
    app = { id: rid('a'), nodeId, name, url: front, adminUrl: admin, kind, icon, color, desc, port, createdAt: nowIso() };
    f.apps.push(app);
  }
  saveFleet(f);
  return { ok: true, id: app.id, app, message: '应用已接入访问网关' };
}

function deleteApp(id) {
  const f = loadFleet();
  if (!id) throw httpError(400, '缺少应用 ID');
  if (id.startsWith('auto:')) {
    f.overrides[id] = Object.assign({}, f.overrides[id] || {}, { hidden: true });
    saveFleet(f);
    return { ok: true, message: '已从矩阵隐藏（可用「恢复隐藏项」找回）' };
  }
  if (id.startsWith('remote:')) throw httpError(400, '远程节点应用请在对应面板操作');
  const before = f.apps.length;
  f.apps = f.apps.filter(a => a.id !== id);
  if (f.apps.length === before) throw httpError(404, '应用不存在');
  saveFleet(f);
  return { ok: true, message: '已从矩阵移除' };
}

function resetHidden() {
  const f = loadFleet();
  let n = 0;
  for (const k of Object.keys(f.overrides)) {
    if (f.overrides[k] && f.overrides[k].hidden) { delete f.overrides[k].hidden; n++; if (!Object.keys(f.overrides[k]).length) delete f.overrides[k]; }
  }
  saveFleet(f);
  return { ok: true, message: n ? `已恢复 ${n} 个隐藏项` : '没有隐藏项需要恢复', count: n };
}

module.exports = {
  FLEET_FILE, loadFleet, saveFleet, overview, summary, saveNode, deleteNode, saveApp, deleteApp, resetHidden,
  probeApp, httpRequest, publicIPv6, primaryIp, KINDS, getCached,
};