'use strict';
// 星港中枢 v4.4.0 · 应用访问网关与一键部署
// 主服务器监听 0.0.0.0:网关端口（40000–59999 按节点分段 + 原端口 % 5000，自动分配不冲突），Windows 本机浏览器可直接打开：
//   - 本机应用：转发到 127.0.0.1:原端口
//   - 虚拟机应用：转发到 127.0.0.1:隧道端口（60000 + 原端口 % 5000，虚拟机 SSH 反向隧道负责监听）
// 公网方式：默认关闭，可开启后优先使用 cpolar 已映射的域名，或填写自定义公网域名。
const fs = require('fs');
const net = require('net');
const path = require('path');
const config = require('./config');
const { run, httpError } = require('./util');

const GATEWAY_BASE = 40000;
const GATEWAY_SPAN = 5000;
const TUNNEL_BASE = 60000;
const UNIT_FILE = '/etc/systemd/system/stellar-main-tunnel.service';
const gateways = new Map(); // `${nodeId}:${port}` -> { server, sockets:Set, gatewayPort, targetPort, nodeId, port }
let tunnelTimer = null;
let tunnelCache = new Map(); // nodeId -> {at, tunnels}
let booted = false;

const sleep = (ms) => new Promise(r => setTimeout(r, ms));
function nowIso() { return new Date().toISOString(); }
function portNo(v) { const n = Number(v); return Number.isInteger(n) && n > 0 && n < 65536 ? n : 0; }
function tunnelPort(port) { return TUNNEL_BASE + (Number(port) % GATEWAY_SPAN); }
function deployAppId(nodeId, port) { return `deploy:${nodeId}:${port}`; }

function loadFleet() { return require('./fleet').loadFleet(); }
function saveFleet(f) { require('./fleet').saveFleet(f); }
function getAccess(f) {
  const a = (f && f.access && typeof f.access === 'object') ? f.access : {};
  return {
    mode: a.mode === 'public' ? 'public' : 'local',
    publicEnabled: !!a.publicEnabled,
    publicBase: String(a.publicBase || '').trim(),
    deployed: Array.isArray(a.deployed) ? a.deployed.filter(d => d && d.nodeId && portNo(d.port)) : [],
  };
}
// 每个节点使用一段独立的网关端口：主机 40000–44999，虚拟机 1 号 45000–49999，虚拟机 2 号 50000–54999，以此类推
function nodeBase(f, nodeId) {
  if (!nodeId || nodeId === 'local') return GATEWAY_BASE;
  const idx = Math.max(0, (f.nodes || []).findIndex(n => n && n.id === nodeId));
  return GATEWAY_BASE + (Math.min(idx, 3) + 1) * GATEWAY_SPAN;
}
function computeGatewayPort(f, nodeId, port) {
  const base = nodeBase(f, nodeId);
  return base + (Number(port) % GATEWAY_SPAN);
}
function storedGatewayPort(f, nodeId, port) {
  const d = getAccess(f).deployed.find(x => x.nodeId === nodeId && portNo(x.port) === portNo(port));
  return d && portNo(d.gatewayPort) ? Number(d.gatewayPort) : 0;
}
function getNode(f, nodeId) {
  if (!nodeId || nodeId === 'local') {
    return {
      id: 'local', name: (f.localNode && f.localNode.name) || '主机 · 本机', role: 'host', roleLabel: '物理主机',
      panelUrl: `http://127.0.0.1:${config.PORT}`, remoteKey: f.remoteKey || '', kind: 'local',
    };
  }
  return (f.nodes || []).find(n => n.id === nodeId) || null;
}
function mainHost() {
  try {
    const fleet = require('./fleet');
    const system = require('./system');
    return fleet.primaryIp(system.hostInfo());
  } catch (_) { return '127.0.0.1'; }
}
function isValidPublicBase(s) {
  const v = String(s || '').trim();
  if (!v) return true;
  const withProto = /^https?:\/\//i.test(v) ? v : 'http://' + v;
  try { const u = new URL(withProto); return !!(u.hostname && /^[A-Za-z0-9.\-:]+$/.test(u.host) && !/\s/.test(v)); } catch (_) { return false; }
}

// ---------- 采集 ----------
async function getInventory(node) {
  if (!node || node.id === 'local') return require('./inventory').overview();
  const nodeProxy = require('./node-proxy');
  const r = await Promise.race([
    nodeProxy.forward(node, 'GET', '/inventory', '', {}, null),
    sleep(12000).then(() => { throw httpError(504, '读取节点清单超时，请确认虚拟机在线且面板已升级'); }),
  ]);
  let j = null; try { j = JSON.parse(r.body.toString('utf8')); } catch (_) {}
  if (r.status !== 200 || !j || !j.ok) throw httpError(502, (j && j.error) || `读取节点清单失败（HTTP ${r.status}）`);
  return j;
}

async function getTunnels(nodeId, force) {
  if (nodeId !== 'local') {
    const hit = tunnelCache.get(nodeId);
    if (!force && hit && Date.now() - hit.at < 30000) return hit.tunnels;
  }
  let tunnels = [];
  try {
    if (nodeId === 'local') {
      const o = await require('./remote').overview();
      tunnels = Array.isArray(o.tunnels) ? o.tunnels : [];
    } else {
      const f = loadFleet(); const node = getNode(f, nodeId);
      if (node) {
        const nodeProxy = require('./node-proxy');
        const r = await Promise.race([
          nodeProxy.forward(node, 'GET', '/remote-access', '', {}, null),
          sleep(3500).then(() => null),
        ]);
        if (r && r.status === 200) { const j = JSON.parse(r.body.toString('utf8')); tunnels = Array.isArray(j.tunnels) ? j.tunnels : []; }
      }
    }
  } catch (_) { tunnels = []; }
  tunnelCache.set(nodeId, { at: Date.now(), tunnels });
  return tunnels;
}

function publicUrlFor(nodeId, port, tunnels, settings, gw) {
  const t = (tunnels || []).find(x => String(x.target) === String(port) && x.hostname);
  if (t) return t.url || ('http://' + t.hostname);
  const base = settings && settings.publicEnabled ? settings.publicBase : '';
  if (base) {
    try {
      const u = new URL(/^https?:\/\//i.test(base) ? base : 'http://' + base);
      u.port = String(portNo(gw) || computeGatewayPort(loadFleet(), nodeId, port));
      return u.toString().replace(/\/$/, '');
    } catch (_) {}
  }
  return '';
}

// ---------- 本地网关 ----------
function openFirewall(port) {
  return (async () => {
    try {
      const st = await run(config.UFW_BIN || 'ufw', ['status'], { timeout: 4000 });
      if (!st.ok || !/Status:\s*active/i.test(st.out || '')) return;
      for (const from of ['192.168.0.0/16', '100.64.0.0/10']) {
        await run(config.UFW_BIN || 'ufw', ['allow', 'from', from, 'to', 'any', 'port', String(port), 'proto', 'tcp', 'comment', 'stellar-gateway'], { timeout: 5000 });
      }
    } catch (_) {}
  })();
}

async function ensureGateway(nodeId, port, gwOverride) {
  port = portNo(port); nodeId = nodeId || 'local';
  if (!port) throw httpError(400, '端口号无效');
  const key = `${nodeId}:${port}`;
  const exist = gateways.get(key);
  if (exist && exist.server && exist.server.listening) return { key, nodeId, port, gatewayPort: exist.gatewayPort, started: false };
  const fNow = loadFleet();
  const gw = portNo(gwOverride) || storedGatewayPort(fNow, nodeId, port) || computeGatewayPort(fNow, nodeId, port);
  const targetPort = nodeId === 'local' ? port : tunnelPort(port);
  const sockets = new Set();
  const server = net.createServer((client) => {
    sockets.add(client);
    client.on('error', () => {});
    client.on('close', () => { sockets.delete(client); });
    const upstream = net.connect({ host: '127.0.0.1', port: targetPort });
    upstream.on('error', () => {
      try {
        if (!client.destroyed) {
          client.end('HTTP/1.1 502 Bad Gateway\r\nContent-Type: text/html; charset=utf-8\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
        }
      } catch (_) {}
      try { client.destroy(); } catch (_) {}
    });
    upstream.on('connect', () => { client.pipe(upstream); upstream.pipe(client); });
    client.on('close', () => { try { upstream.destroy(); } catch (_) {} });
    upstream.on('close', () => { try { client.destroy(); } catch (_) {} });
  });
  await new Promise((resolve, reject) => {
    server.once('error', (e) => reject(httpError(500, `网关端口 ${gw} 启动失败：${e && e.code === 'EADDRINUSE' ? '端口已被占用' : (e.message || e)}`)));
    server.listen(gw, '0.0.0.0', resolve);
  });
  gateways.set(key, { server, sockets, gatewayPort: gw, targetPort, nodeId, port });
  await openFirewall(gw);
  return { key, nodeId, port, gatewayPort: gw, started: true };
}

function closeGateway(nodeId, port) {
  const key = `${nodeId || 'local'}:${portNo(port)}`;
  const g = gateways.get(key);
  if (!g) return false;
  try { for (const s of g.sockets) { try { s.destroy(); } catch (_) {} } } catch (_) {}
  try { g.server.close(); } catch (_) {}
  gateways.delete(key);
  return true;
}
function closeAllGateways() { for (const key of [...gateways.keys()]) { const g = gateways.get(key); if (g) closeGateway(g.nodeId, g.port); } }

// ---------- 虚拟机 SSH 反向隧道 ----------
// 虚拟机反向隧道用的公钥原先把 permitlisten 限制成 18787，v4.4.0 需要放行 127.0.0.1 上的 60000 段隧道端口。
// 只把这一条精确限制改成 127.0.0.1:*（仍然是 restrict、只允许回环转发，不能登录 shell），不动其它公钥。
function ensureTunnelKeyPermit() {
  const keyFiles = ['/root/.ssh/authorized_keys'];
  try { for (const d of fs.readdirSync('/home')) keyFiles.push(`/home/${d}/.ssh/authorized_keys`); } catch (_) {}
  for (const p of keyFiles) {
    try {
      if (!fs.existsSync(p)) continue;
      const s = fs.readFileSync(p, 'utf8');
      if (!s.includes('permitlisten="127.0.0.1:18787"')) continue;
      const next = s.replace(/permitlisten="127\.0\.0\.1:18787"/g, 'permitlisten="127.0.0.1:*"');
      if (next !== s) {
        try { fs.writeFileSync(p + '.bak-v44', s, { mode: 0o600 }); } catch (_) {}
        fs.writeFileSync(p, next, { mode: 0o600 });
        try { fs.chmodSync(p, 0o600); } catch (_) {}
      }
    } catch (_) {}
  }
}

async function syncNodeTunnel(node, ports) {
  if (!node || node.id === 'local') return { ok: true };
  ensureTunnelKeyPermit();
  const nodeProxy = require('./node-proxy');
  const clean = [...new Set((ports || []).map(portNo).filter(Boolean))];
  const r = await nodeProxy.forward(node, 'POST', '/access/tunnel-sync', '', { 'content-type': 'application/json' }, Buffer.from(JSON.stringify({ ports: clean })));
  let j = null; try { j = JSON.parse(r.body.toString('utf8')); } catch (_) {}
  if (r.status >= 300 || !j || j.ok === false) throw httpError(502, (j && j.error) || `节点隧道同步失败（HTTP ${r.status}）`);
  if (j.ok === false || j.ok === undefined) throw httpError(502, (j && j.error) || '节点未确认隧道同步');
  return j;
}

function localSyncTunnel(ports) {
  let text = '';
  try { text = fs.readFileSync(UNIT_FILE, 'utf8'); } catch (_) { return { ok: false, error: '未找到虚拟机反向隧道服务文件 ' + UNIT_FILE }; }
  const m = text.match(/^ExecStart=(.+)$/m);
  if (!m) return { ok: false, error: '隧道服务文件缺少 ExecStart' };
  const tokens = m[1].trim().split(/\s+/);
  const target = tokens.pop();
  if (!target || target.startsWith('-')) return { ok: false, error: '隧道服务文件格式无法识别' };
  const opts = [];
  let panelArg = '127.0.0.1:18787:127.0.0.1:8787';
  for (let i = 0; i < tokens.length; i++) {
    if (tokens[i] === '-R') {
      const arg = tokens[++i] || '';
      if (/^127\.0\.0\.1:18787:/.test(arg)) panelArg = arg; // 主面板固定走 18787，绝不能把 63787 当成主面板转发
      continue;
    }
    opts.push(tokens[i]);
  }
  const clean = [...new Set((ports || []).map(portNo).filter(Boolean))];
  const rArgs = ['-R', panelArg];
  clean.forEach(p => { rArgs.push('-R', `127.0.0.1:${tunnelPort(p)}:127.0.0.1:${p}`); });
  const newExec = [...opts, ...rArgs, target].join(' ');
  const next = text.replace(/^ExecStart=.*$/m, 'ExecStart=' + newExec);
  if (next !== text) {
    try { fs.writeFileSync(UNIT_FILE + '.bak-v44', text, { mode: 0o644 }); } catch (_) {}
    fs.writeFileSync(UNIT_FILE, next, { mode: 0o644 });
  }
  // 异步重载并重启隧道：先让本次 HTTP 响应返回，再由 systemd 重连
  if (tunnelTimer) clearTimeout(tunnelTimer);
  tunnelTimer = setTimeout(() => {
    run('systemctl', ['daemon-reload'], { timeout: 8000 }).then(() => run('systemctl', ['restart', 'stellar-main-tunnel.service'], { timeout: 15000 }));
  }, 1200);
  if (tunnelTimer.unref) tunnelTimer.unref();
  return { ok: true, scheduled: true, forwards: clean.map(p => ({ port: p, tunnelPort: tunnelPort(p) })), changed: next !== text };
}

// ---------- 部署 / 移除 ----------
function pickDeployable(inv) {
  const apps = Array.isArray(inv && inv.apps) ? inv.apps : [];
  const skipKind = new Set(['db', 'cache', 'tunnel', 'remote', 'service']);
  const skipName = /(mysql|mariadb|redis|mongodb|postgres|cpolar|cloudflared|sshd|ssh\b|docker\s*代理|cups|dns|systemd|终端|tty)/i;
  const out = [], seen = new Set();
  for (const a of apps) {
    if (!a) continue;
    const p = portNo(a.port);
    if (!p || seen.has(p)) continue;
    if (a.hidden || a.internalOnly) continue;
    if (!a.url && !a.webLike) continue;
    if (skipKind.has(String(a.kind || '').toLowerCase())) continue;
    if (skipName.test(String(a.name || ''))) continue;
    if (p === 22) continue;
    // 网关 / 隧道自己占用的高位端口不参与部署，避免重复部署出「套娃网关」
    if (p >= 40000 && p <= 64999 && !(p === config.PORT)) continue;
    if (/星港中枢/.test(String(a.name || '')) && p !== config.PORT) continue;
    seen.add(p);
    out.push(a);
  }
  return out.sort((x, y) => portNo(x.port) - portNo(y.port));
}

function cleanAppName(s) {
  return String(s || '应用').replace(/（Docker 容器）\s*$/g, '').replace(/\s*Docker 容器$/i, '').trim().slice(0, 40) || '应用';
}
function adminPathFor(a) {
  if (a.adminUrl) {
    try { const u = new URL(a.adminUrl); if (u.pathname && u.pathname !== '/') return u.pathname; } catch (_) {}
  }
  if (a.adminPath) return a.adminPath.startsWith('/') ? a.adminPath : '/' + a.adminPath;
  if (/cloudnest/i.test(String(a.unit || '')) || /cloudnest|小缘|云端/i.test(String(a.name || ''))) return '/admin';
  return '';
}
function kindFor(a) {
  const k = String(a.kind || '').toLowerCase();
  if (k === 'panel') return 'panel';
  if (k === 'website') return 'website';
  if (k === 'db') return 'db';
  return 'service';
}
function iconFor(a) {
  if (a.icon && String(a.icon).trim()) return String(a.icon).trim().slice(0, 4);
  const n = cleanAppName(a.name);
  if (/myhub|hub/i.test(n)) return 'M';
  if (/棋|chess/i.test(n)) return '棋';
  if (/ollama|模型/i.test(n)) return 'O';
  if (/电商|商城|shop/i.test(n)) return '商';
  if (/nginx|apache|网页|网站/i.test(n)) return '网';
  if (/星港|面板|中枢/i.test(n)) return '星';
  return n.slice(0, 1).toUpperCase();
}

// 在节点自己的网段里给每个端口分一个不冲突的网关端口（优先按公式，冲突则顺延）
function allocateGatewayPorts(f, nodeId, candidates) {
  const base = nodeBase(f, nodeId);
  const beingDeployed = new Set(candidates.map(a => portNo(a.port)));
  const used = new Set();
  for (const d of getAccess(f).deployed) {
    if (d.nodeId === nodeId && beingDeployed.has(portNo(d.port))) continue;
    const g = portNo(d.gatewayPort) || computeGatewayPort(f, d.nodeId, d.port);
    if (g) used.add(g);
  }
  const map = new Map();
  for (const a of candidates) {
    const p = portNo(a.port);
    let gw = computeGatewayPort(f, nodeId, p);
    let guard = 0;
    while (used.has(gw) && guard < GATEWAY_SPAN) { gw = base + ((gw - base + 1) % GATEWAY_SPAN); guard++; }
    used.add(gw); map.set(p, gw);
  }
  return map;
}

async function deploy(nodeId) {
  nodeId = nodeId || 'local';
  const f = loadFleet();
  const node = getNode(f, nodeId);
  if (!node) throw httpError(404, '节点不存在');
  const inv = await getInventory(node);
  const candidates = pickDeployable(inv);
  if (!candidates.length) return { ok: true, nodeId, nodeName: node.name, count: 0, failed: [], apps: [], message: '没有扫描到可以部署的 Web 应用' };

  // 虚拟机：先把需要转发的端口写入 SSH 反向隧道，等隧道重连后再启动网关
  if (nodeId !== 'local') {
    try {
      await syncNodeTunnel(node, candidates.map(a => portNo(a.port)));
      await sleep(4800);
    } catch (e) {
      throw httpError(502, `虚拟机端口转发失败：${e.message || e}`);
    }
  }

  const fAlloc = loadFleet();
  const gwMap = allocateGatewayPorts(fAlloc, nodeId, candidates);
  const started = [], failed = [];
  await Promise.all(candidates.map(async (a) => {
    const p = portNo(a.port);
    try { await ensureGateway(nodeId, p, gwMap.get(p)); started.push(a); }
    catch (e) { failed.push({ port: p, name: cleanAppName(a.name), error: e.message || String(e) }); }
  }));
  started.sort((x, y) => portNo(x.port) - portNo(y.port));

  const host = mainHost();
  const now = nowIso();
  const f2 = loadFleet();
  const oldApps = new Map((f2.apps || []).filter(a => a.deployed && (a.nodeId || 'local') === nodeId).map(a => [a.id, a]));
  f2.apps = (f2.apps || []).filter(a => !(a.deployed && (a.nodeId || 'local') === nodeId));
  const palette = ['#ff8a3d', '#e3b45c', '#8fb573', '#5aa6a0', '#5b93d6', '#d9775f', '#c97b8e', '#9a8f7e'];
  const rows = [];
  started.forEach((a, idx) => {
    const p = portNo(a.port);
    const gw = gwMap.get(p);
    const id = deployAppId(nodeId, p);
    const prev = oldApps.get(id) || {};
    const localUrl = `http://${host}:${gw}`;
    const adminPath = adminPathFor(a);
    const app = {
      id, nodeId,
      name: cleanAppName(a.name),
      url: localUrl,
      adminUrl: adminPath ? localUrl + adminPath : '',
      kind: kindFor(a), icon: iconFor(a), color: a.color || palette[idx % palette.length],
      desc: `一键部署 · ${String(a.desc || a.name || '').slice(0, 80)} · 原端口 ${p}`.slice(0, 160),
      port: p, localPort: p, gatewayPort: gw,
      service: String(a.unit || a.process || '').slice(0, 80),
      deployed: true, deploySource: String(a.kind || ''), deployUrl: String(a.url || ''),
      createdAt: prev.createdAt || now, updatedAt: now,
    };
    f2.apps.push(app);
    rows.push({ id, nodeId, port: p, gatewayPort: gw, name: app.name, localUrl, adminUrl: app.adminUrl, kind: app.kind, service: app.service });
  });
  const keepOther = getAccess(f2).deployed.filter(d => d.nodeId !== nodeId);
  f2.access = Object.assign({}, getAccess(f2), {
    deployed: keepOther.concat(rows.map(r => ({ nodeId, port: r.port, gatewayPort: r.gatewayPort, name: r.name, service: r.service, deployedAt: now }))),
  });
  saveFleet(f2);
  tunnelCache.delete(nodeId);
  return {
    ok: rows.length > 0, nodeId, nodeName: node.name, count: rows.length, failed, apps: rows,
    message: rows.length ? `已为「${node.name}」部署 ${rows.length} 个应用${failed.length ? `，${failed.length} 个失败` : ''}` : '没有成功部署的应用',
  };
}

// v4.6.0：为单个新部署的 ZIP 应用注册网关并写入矩阵/访问与部署清单
async function registerDeployment(nodeId, opts) {
  nodeId = nodeId || 'local';
  opts = opts || {};
  const port = portNo(opts.port);
  if (!port) throw httpError(400, '端口号无效');
  const f0 = loadFleet();
  const node = getNode(f0, nodeId);
  if (!node) throw httpError(404, '节点不存在');
  if (nodeId !== 'local') {
    const existing = getAccess(f0).deployed.filter(d => d.nodeId === nodeId).map(d => portNo(d.port)).filter(Boolean);
    await syncNodeTunnel(node, existing.concat([port]));
    await sleep(4800);
  }
  const fAlloc = loadFleet();
  const gwMap = allocateGatewayPorts(fAlloc, nodeId, [{ port }]);
  const gw = gwMap.get(port);
  await ensureGateway(nodeId, port, gw);
  const host = mainHost();
  const now = nowIso();
  const f2 = loadFleet();
  const id = deployAppId(nodeId, port);
  const prev = (f2.apps || []).find(a => a.id === id) || {};
  const name = cleanAppName(opts.name || 'ZIP 部署应用').slice(0, 60);
  const localUrl = `http://${host}:${gw}`;
  const app = {
    id, nodeId, name, url: localUrl, adminUrl: '', kind: 'website',
    icon: String(opts.icon || name.slice(0, 1) || '包').slice(0, 4), color: opts.color || '#ff8a3d',
    desc: String(opts.desc || ('ZIP 一键部署 · ' + name)).slice(0, 160),
    port, localPort: port, gatewayPort: gw,
    service: String(opts.service || '').slice(0, 100),
    deployed: true, deploySource: 'pkgdeploy', deployUrl: String(opts.appUrl || ''), pkgId: String(opts.pkgId || ''),
    createdAt: prev.createdAt || now, updatedAt: now,
  };
  f2.apps = (f2.apps || []).filter(a => a.id !== id);
  f2.apps.push(app);
  const s = getAccess(f2);
  const keep = s.deployed.filter(d => !(d.nodeId === nodeId && portNo(d.port) === port));
  s.deployed = keep.concat([{ nodeId, port, gatewayPort: gw, name, service: app.service, pkgId: app.pkgId, deployedAt: now }]);
  f2.access = Object.assign({}, s);
  saveFleet(f2);
  tunnelCache.delete(nodeId);
  return { gatewayPort: gw, localUrl, port, nodeId, tunnelPort: tunnelPort(port) };
}

async function removeMeta(nodeId, port, syncTunnel) {
  nodeId = nodeId || 'local'; port = portNo(port);
  closeGateway(nodeId, port);
  const f = loadFleet();
  const s = getAccess(f);
  const remaining = s.deployed.filter(d => !(d.nodeId === nodeId && portNo(d.port) === port));
  f.apps = (f.apps || []).filter(a => !(a.id === deployAppId(nodeId, port) || (a.deployed && (a.nodeId || 'local') === nodeId && portNo(a.localPort || a.port) === port)));
  f.access = Object.assign({}, s, { deployed: remaining });
  saveFleet(f);
  tunnelCache.delete(nodeId);
  let warning = '';
  if (syncTunnel && nodeId !== 'local') {
    const node = getNode(f, nodeId);
    if (node) {
      try {
        await syncNodeTunnel(node, remaining.filter(d => d.nodeId === nodeId).map(d => portNo(d.port)));
        await sleep(2500);
      } catch (e) { warning = '端口转发将在下次同步时更新：' + (e.message || e); }
    }
  }
  return { warning };
}

async function undeploy(nodeId, port) {
  nodeId = nodeId || 'local'; port = portNo(port);
  if (!port) throw httpError(400, '端口号无效');
  const f = loadFleet();
  if (!getNode(f, nodeId)) throw httpError(404, '节点不存在');
  const was = getAccess(f).deployed.some(d => d.nodeId === nodeId && portNo(d.port) === port);
  if (!was) throw httpError(404, '这个应用还没有部署');
  const { warning } = await removeMeta(nodeId, port, true);
  return { ok: true, message: `已移除 ${port} 端口应用的部署${warning ? '（' + warning + '）' : ''}`, warning };
}

async function afterAppDeleted(app) {
  if (!app || !app.deployed) return;
  try { await removeMeta(app.nodeId || 'local', app.localPort || app.port, true); } catch (_) {}
}

async function cleanup() {
  closeAllGateways();
  const f0 = loadFleet();
  const s0 = getAccess(f0);
  const remoteNodes = (f0.nodes || []).filter(n => s0.deployed.some(d => d.nodeId === n.id));
  for (const node of remoteNodes) {
    try { await syncNodeTunnel(node, []); } catch (_) {}
  }
  if (remoteNodes.length) await sleep(2500);
  const f = loadFleet();
  f.apps = (f.apps || []).filter(a => !a.deployed);
  f.access = { mode: 'local', publicEnabled: false, publicBase: '', deployed: [] };
  saveFleet(f);
  tunnelCache = new Map();
  return { ok: true, message: '已清空全部部署、网关与公网访问配置' };
}

function saveSettings(b) {
  const f = loadFleet();
  const s = getAccess(f);
  const next = Object.assign({}, s);
  if (b.mode !== undefined) next.mode = b.mode === 'public' ? 'public' : 'local';
  if (b.publicEnabled !== undefined) {
    if (b.publicEnabled && s.deployed.length === 0) {
      // 允许先开启，实际部署后再检测公网映射
    }
    next.publicEnabled = !!b.publicEnabled;
  }
  if (b.publicBase !== undefined) {
    const v = String(b.publicBase || '').trim().slice(0, 200);
    if (!isValidPublicBase(v)) throw httpError(400, '公网域名格式不正确，例如 panel.example.com 或 https://panel.example.com');
    next.publicBase = v;
  }
  if (next.mode === 'public' && !next.publicEnabled) throw httpError(400, '请先开启「允许公网访问」，再切换到公网方式');
  f.access = Object.assign({}, s, next);
  saveFleet(f);
  tunnelCache = new Map();
  return { ok: true, message: '访问方式已保存', settings: getAccess(f) };
}

// ---------- 汇总 ----------
async function describe() {
  const f = loadFleet();
  const settings = getAccess(f);
  const host = mainHost();
  const nodeIds = ['local'].concat((f.nodes || []).map(n => n.id));
  const deployedNodeIds = [...new Set(settings.deployed.map(d => d.nodeId))];
  const tunnelsByNode = {};
  await Promise.all(deployedNodeIds.map(async (id) => { tunnelsByNode[id] = await getTunnels(id, false); }));
  // 可选公网隧道清单（当前主节点与各远程节点探测到的 cpolar 映射）
  const allTunnels = [];
  await Promise.all(nodeIds.map(async (id) => {
    if (id !== 'local' && !deployedNodeIds.includes(id)) return; // 远程节点没部署过就不去探测，避免离线节点拖慢页面
    const ts = tunnelsByNode[id] || await getTunnels(id, false);
    (ts || []).forEach(t => { if (t.hostname) allTunnels.push({ nodeId: id, target: String(t.target || ''), hostname: t.hostname, url: t.url || ('http://' + t.hostname), name: t.name || '' }); });
  }));

  const gatewaysMap = {};
  const rows = [];
  for (const d of settings.deployed) {
    const port = portNo(d.port); if (!port) continue;
    const gw = portNo(d.gatewayPort) || computeGatewayPort(f, d.nodeId, port);
    const localUrl = `http://${host}:${gw}`;
    const publicUrl = publicUrlFor(d.nodeId, port, tunnelsByNode[d.nodeId] || [], settings, gw);
    const app = (f.apps || []).find(a => a.id === deployAppId(d.nodeId, port)) || null;
    const node = getNode(f, d.nodeId);
    const row = {
      nodeId: d.nodeId, nodeName: node ? node.name : d.nodeId, port, gatewayPort: gw, tunnelPort: tunnelPort(port),
      name: (app && app.name) || d.name || `端口 ${port} 应用`,
      localUrl, publicUrl, activeUrl: settings.mode === 'public' && publicUrl ? publicUrl : localUrl,
      adminUrl: (app && app.adminUrl) || '', appId: app ? app.id : deployAppId(d.nodeId, port),
      service: d.service || (app && app.service) || '', deployedAt: d.deployedAt || '',
      listening: gateways.has(`${d.nodeId}:${port}`),
    };
    rows.push(row);
    const url = settings.mode === 'public' && publicUrl ? publicUrl : localUrl;
    gatewaysMap[`${d.nodeId}:${port}`] = { gatewayPort: gw, localUrl, publicUrl, url, mode: settings.mode, listening: row.listening };
  }
  // 前端地址解析：同一端口返回可用网关
  const byNodePort = {};
  for (const r of rows) {
    const key = `${r.nodeId}:${r.port}`;
    const prev = byNodePort[key];
    if (!prev || r.listening) byNodePort[key] = { localUrl: r.localUrl, publicUrl: r.publicUrl, url: r.activeUrl, gatewayPort: r.gatewayPort, mode: settings.mode };
  }
  return {
    ok: true, time: nowIso(), version: config.VERSION,
    host, settings,
    nodes: [{ id: 'local', name: getNode(f, 'local').name, role: 'host', roleLabel: '物理主机 · 总控' }].concat((f.nodes || []).map(n => ({ id: n.id, name: n.name, role: n.role || 'host', roleLabel: n.roleLabel || (n.role === 'vm' ? '虚拟机' : '物理主机') }))),
    rows, gateways: gatewaysMap, byNodePort,
    tunnels: allTunnels,
    ports: { gatewayBase: GATEWAY_BASE, tunnelBase: TUNNEL_BASE },
  };
}

async function restore() {
  if (booted) return; booted = true;
  try {
    const f = loadFleet();
    const s = getAccess(f);
    for (const d of s.deployed) {
      const node = getNode(f, d.nodeId); if (!node) continue;
      const p = portNo(d.port); if (!p) continue;
      try { await ensureGateway(d.nodeId, p); } catch (e) { console.error(`[access] 恢复网关 ${d.nodeId}:${p} 失败：${e.message || e}`); }
    }
  } catch (e) { console.error('[access] restore:', e.message || e); }
}

module.exports = {
  GATEWAY_BASE, TUNNEL_BASE, tunnelPort, deployAppId,
  describe, deploy, undeploy, cleanup, saveSettings, restore, afterAppDeleted, registerDeployment,
  localSyncTunnel, getTunnels, publicUrlFor, getAccess,
};