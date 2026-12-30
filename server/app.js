'use strict';
// 星港中枢 · 主服务（HTTP API + 静态页面，零第三方依赖）
const http = require('http');
const fs = require('fs');
const path = require('path');
const config = require('./config');
const auth = require('./auth');
const metrics = require('./metrics');
const system = require('./system');
const sites = require('./sites');
const security = require('./security');
const db = require('./db');
const files = require('./files');
const logs = require('./logs');
const ssl = require('./ssl');
const terminal = require('./terminal');
const cron = require('./cron');
const docker = require('./docker');
const fleet = require('./fleet');
const inventory = require('./inventory');
const nodeProxy = require('./node-proxy');
const access = require('./access');
const join = require('./join');
const remote = require('./remote');
const defense = require('./defense');
const transfer = require('./transfer');
const traffic = require('./traffic');
const onboard = require('./onboard');
const pkgdeploy = require('./pkgdeploy');
const sitemigrate = require('./sitemigrate');
const sitemigrateMain = require('./sitemigrate-main');
const lanscan = require('./lanscan');
const mobile = require('./mobile');
const { run, httpError, isInside } = require('./util');

const PUBLIC_DIR = path.join(config.ROOT, 'public');
const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.webmanifest': 'application/manifest+json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8', '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.wasm': 'application/wasm', '.map': 'application/json; charset=utf-8',
};

function baseHeaders(extra) {
  return Object.assign({
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'same-origin',
  }, extra || {});
}

function sendJson(res, status, obj) {
  if (res.headersSent) return;
  const s = JSON.stringify(obj);
  res.writeHead(status, baseHeaders({
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(s),
  }));
  res.end(s);
}

function readBody(req, max) {
  return new Promise((resolve, reject) => {
    const cl = Number(req.headers['content-length'] || 0);
    if (cl && cl > max) { reject(httpError(413, '请求体过大（上限 ' + Math.round(max / 1024 / 1024) + 'MB）')); return; }
    let size = 0, failed = false;
    const chunks = [];
    req.on('data', c => {
      if (failed) return;
      size += c.length;
      if (size > max) { failed = true; reject(httpError(413, '请求体过大（上限 ' + Math.round(max / 1024 / 1024) + 'MB）')); return; }
      chunks.push(c);
    });
    req.on('end', () => { if (!failed) resolve(Buffer.concat(chunks)); });
    req.on('error', e => { if (!failed) { failed = true; reject(e); } });
    req.on('aborted', () => { if (!failed) { failed = true; reject(httpError(400, '连接中断')); } });
  });
}

async function readJson(req, max = 2 * 1024 * 1024) {
  const buf = await readBody(req, max);
  if (!buf.length) return {};
  try {
    const j = JSON.parse(buf.toString('utf8'));
    if (j === null || typeof j !== 'object') throw new Error('not object');
    return j;
  } catch (_) { throw httpError(400, '请求内容不是合法的 JSON'); }
}

function clientIp(req) { return auth.clientIp(req); }

// ---------- 静态资源 ----------
function serveStatic(req, res, pathname) {
  if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); res.end(); return; }
  let rel;
  try { rel = decodeURIComponent(pathname); } catch (_) { res.writeHead(400); res.end('bad path'); return; }
  if (rel === '/') rel = '/index.html';
  let file = path.normalize(path.join(PUBLIC_DIR, rel));
  if (!isInside(PUBLIC_DIR, file)) { res.writeHead(403); res.end('forbidden'); return; }
  let st = null;
  try { st = fs.statSync(file); } catch (_) {}
  if (!st || !st.isFile()) {
    // SPA 兜底：无扩展名的路径都返回 index.html
    if (!path.extname(rel)) {
      file = path.join(PUBLIC_DIR, 'index.html');
      try { st = fs.statSync(file); } catch (_) { st = null; }
    }
  }
  if (!st || !st.isFile()) { res.writeHead(404, baseHeaders({ 'Content-Type': 'text/plain; charset=utf-8' })); res.end('404 Not Found'); return; }
  const ext = path.extname(file).toLowerCase();
  const headers = baseHeaders({
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Cache-Control': ext === '.html' ? 'no-store' : 'no-cache',
    'Content-Length': st.size,
  });
  if (ext === '.html') {
    headers['Content-Security-Policy'] = "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'";
  }
  res.writeHead(200, headers);
  if (req.method === 'HEAD') { res.end(); return; }
  fs.createReadStream(file).pipe(res);
}

// ---------- API ----------
async function handleApi(req, res, pathname, query) {
  const method = req.method || 'GET';

  // 健康检查（公开，供安装脚本探测）
  if (pathname === '/api/health' && method === 'GET') {
    return sendJson(res, 200, { ok: true, name: 'stellar-port', brand: '星港中枢', version: config.VERSION, copyright: config.COPYRIGHT, time: new Date().toISOString() });
  }

  // 写操作统一要求自定义请求头（跨站表单无法带上），并校验 Origin
  if (!['GET', 'HEAD'].includes(method)) {
    if (req.headers['x-xy'] !== '1') throw httpError(403, '缺少请求标识');
    const origin = req.headers.origin;
    if (origin) {
      let ok = false;
      try { ok = new URL(origin).host === req.headers.host; } catch (_) {}
      if (!ok) throw httpError(403, '来源校验未通过');
    }
  }

  // ---- 登录相关 ----
  if (pathname === '/api/auth/login' && method === 'POST') {
    const ip = clientIp(req);
    const lock = auth.checkLock(ip);
    if (lock.locked) {
      auth.audit('login', req, false, { reason: 'locked' });
      return sendJson(res, 429, { ok: false, error: `尝试次数太多，请 ${lock.remainSec} 秒后再试` });
    }
    const body = await readJson(req);
    const r = auth.verifyLogin(body.user, body.password);
    if (!r.ok) {
      auth.recordFail(ip);
      auth.audit('login', req, false, { user: String(body.user || '').slice(0, 40) });
      return sendJson(res, 401, { ok: false, error: r.reason || '用户名或密码不正确' });
    }
    auth.recordSuccess(ip);
    const sess = auth.createSession(r.user, ip);
    auth.audit('login', req, true, { user: r.user });
    res.setHeader('Set-Cookie', `xy_sid=${sess.t}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${24 * 3600}`);
    return sendJson(res, 200, { ok: true, user: r.user, version: config.VERSION, copyright: config.COPYRIGHT });
  }

  // ---- 节点互联摘要（给另一台星港中枢拉取，用互联密钥鉴权） ----
  if (pathname === '/api/fleet/summary' && method === 'GET') {
    const expect = fleet.loadFleet().remoteKey || '';
    const got = String(req.headers['x-fleet-key'] || query.get('key') || '');
    if (!expect || got !== expect) return sendJson(res, 403, { ok: false, error: '互联密钥不正确' });
    return sendJson(res, 200, await fleet.summary());
  }

  // ---- 节点代理端点（v4.3.0）：主面板用互联密钥调用本节点 API，让总览/服务/文件等界面读取所选节点的真实数据 ----
  let isAgent = false;
  if (pathname.startsWith('/api/node-agent/')) {
    const expectKey = fleet.loadFleet().remoteKey || '';
    const gotKey = String(req.headers['x-fleet-key'] || '');
    if (!expectKey || gotKey !== expectKey) return sendJson(res, 403, { ok: false, error: '互联密钥不正确' });
    const sub = '/api' + pathname.slice('/api/node-agent'.length);
    const agentAuthAllowed = new Set(['/api/auth/account-info', '/api/auth/node-password']);
    if (!sub.startsWith('/api/') || sub.startsWith('/api/node-agent') ||
        (sub.startsWith('/api/auth') && !agentAuthAllowed.has(sub)) ||
        sub.startsWith('/api/fleet/join') || sub.includes('..') || sub.includes('//')) {
      return sendJson(res, 403, { ok: false, error: '该接口不通过节点代理开放' });
    }
    pathname = sub;
    isAgent = true;
  }

  // ---- 一键连接：公开端点（仅凭一次性加入码访问，必须在会话检查之前） ----
  if (pathname === '/api/join/install.sh' && method === 'GET') {
    try {
      const rec = join.validToken(join.loadTokens(), query.get('token'));
      const script = join.buildInstallScript(rec);
      res.writeHead(200, baseHeaders({ 'Content-Type': 'text/x-shellscript; charset=utf-8', 'Cache-Control': 'no-store' }));
      res.end(script);
    } catch (e) {
      const status = e.status || 404;
      res.writeHead(status, baseHeaders({ 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }));
      res.end('星港中枢一键连接：' + (e.message || '连接码无效或已过期'));
    }
    return;
  }
  if (pathname === '/api/join/package.tar.gz' && method === 'GET') {
    try {
      join.validToken(join.loadTokens(), query.get('token'));
      const file = join.packagePath();
      const st = fs.statSync(file);
      res.writeHead(200, baseHeaders({ 'Content-Type': 'application/gzip', 'Content-Length': st.size, 'Cache-Control': 'no-store' }));
      fs.createReadStream(file).pipe(res);
    } catch (e) {
      const status = e.status || 404;
      res.writeHead(status, baseHeaders({ 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }));
      res.end('星港中枢一键连接：' + (e.message || '连接码无效或已过期'));
    }
    return;
  }
  if (pathname === '/api/join/register' && method === 'POST') {
    const b = await readJson(req);
    const r = join.registerNode(b);
    auth.audit('fleet_join_register', req, true, { detail: String(b.token || '').slice(0, 8) + '…' });
    return sendJson(res, 200, r);
  }

  // ---- 数据互通：节点间代理端点（用互联密钥鉴权，必须在会话检查之前） ----
  if (pathname.startsWith('/api/transfer/agent/')) {
    const expectKey = fleet.loadFleet().remoteKey || '';
    const gotKey = String(req.headers['x-fleet-key'] || '');
    if (!expectKey || gotKey !== expectKey) return sendJson(res, 403, { ok: false, error: '互联密钥不正确' });
    if (pathname === '/api/transfer/agent/list' && method === 'GET') {
      return sendJson(res, 200, { ok: true, files: transfer.listLocal() });
    }
    if (pathname === '/api/transfer/agent/push' && method === 'POST') {
      const name = query.get('name') || '';
      const expected = String(req.headers['x-content-sha256'] || '').trim().toLowerCase();
      const buf = await readBody(req, transfer.MAX_FILE);
      const saved = transfer.saveLocal(name, buf, '来自互联节点', expected);
      auth.audit('transfer_agent_push', req, true, { detail: String(saved.name || '').slice(0, 80) });
      return sendJson(res, 200, Object.assign({ ok: true }, saved));
    }
    if (pathname === '/api/transfer/agent/pull' && method === 'GET') {
      const info = transfer.statLocal(query.get('name') || '');
      let digest = info.sha256 || '';
      if (!digest) { try { digest = await transfer.fileSha256(info.path); } catch (_) {} }
      const h = { 'Content-Type': 'application/octet-stream', 'Content-Length': info.size, 'Cache-Control': 'no-store' };
      if (digest) h['X-Content-Sha256'] = digest;
      res.writeHead(200, baseHeaders(h));
      fs.createReadStream(info.path).pipe(res);
      return;
    }
    if (pathname === '/api/transfer/agent/delete' && method === 'POST') {
      const b = await readJson(req);
      const r = transfer.deleteLocal(b.name || '');
      auth.audit('transfer_agent_delete', req, true, { detail: String(b.name || '').slice(0, 80) });
      return sendJson(res, 200, r);
    }
    throw httpError(404, '接口不存在');
  }

  // ---- 会话检查 ----
  const cookies = auth.parseCookies(req);
  const token = cookies.xy_sid || '';
  let sess = auth.getSession(token);
  if (!sess && isAgent) sess = { user: 'fleet-main', agent: true };

  if (pathname === '/api/auth/me' && method === 'GET') {
    if (!sess) return sendJson(res, 401, { ok: false, error: '未登录' });
    return sendJson(res, 200, {
      ok: true, user: sess.user, version: config.VERSION,
      panel: { port: config.PORT, bind: config.BIND },
      defaultPasswordFile: fs.existsSync(path.join(config.DATA_DIR, 'initial-password.txt')),
    });
  }

  if (!sess) return sendJson(res, 401, { ok: false, error: '请先登录' });

  // ---- 公测版 1.2.2：手机上线 / 离线实时推送（SSE） ----
  if (pathname === '/api/mobile/events' && method === 'GET') {
    res.writeHead(200, baseHeaders({
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      'Connection': 'keep-alive',
      'X-Accel-Buffering': 'no',
    }));
    try { res.write(': connected\n\n'); } catch (_) {}
    let alive = true;
    const sendEvent = (evt) => {
      if (!alive) return;
      try { res.write('event: mobile\ndata: ' + JSON.stringify(evt) + '\n\n'); } catch (_) {}
    };
    const onMobileEvent = (evt) => sendEvent(evt);
    mobile.bus.on('change', onMobileEvent);
    const ping = setInterval(() => {
      if (!alive) return;
      try { res.write(': ping\n\n'); } catch (_) {}
    }, 25000);
    if (ping.unref) ping.unref();
    const end = () => {
      if (!alive) return;
      alive = false;
      clearInterval(ping);
      mobile.bus.removeListener('change', onMobileEvent);
    };
    req.on('close', end);
    res.on('close', end);
    res.on('error', end);
    return;
  }

  // ---- 节点账号信息 / 远程重置节点密码（仅主面板用互联密钥调用，v4.4.1） ----
  if (isAgent && pathname === '/api/auth/account-info' && method === 'GET') {
    return sendJson(res, 200, Object.assign({ ok: true }, auth.accountInfo()));
  }
  if (isAgent && pathname === '/api/auth/node-password' && method === 'POST') {
    const b = await readJson(req);
    const r = auth.setPassword(b.newPassword);
    if (!r.ok) return sendJson(res, 400, { ok: false, error: r.message });
    auth.audit('node_password_reset', req, true, { user: r.user, actor: 'fleet-main' });
    return sendJson(res, 200, { ok: true, user: r.user, message: '节点面板密码已重置，该节点其他已登录设备需要重新登录' });
  }

  if (pathname === '/api/auth/logout' && method === 'POST') {
    auth.destroySession(token);
    auth.audit('logout', req, true, { user: sess.user });
    res.setHeader('Set-Cookie', 'xy_sid=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0');
    return sendJson(res, 200, { ok: true });
  }

  if (pathname === '/api/auth/password' && method === 'POST') {
    const b = await readJson(req);
    auth.setKeepToken(token);
    const r = auth.changePassword(sess.user, b.oldPassword, b.newPassword);
    if (!r.ok) return sendJson(res, 400, { ok: false, error: r.message });
    auth.audit('password', req, true, { user: sess.user });
    return sendJson(res, 200, { ok: true, message: '主机面板密码已修改，初始密码明文文件已自动删除，其他已登录设备需要重新登录' });
  }

  // ---- 应用访问网关：虚拟机侧接收主面板下发的端口转发清单（仅节点代理调用） ----
  if (pathname === '/api/access/tunnel-sync' && method === 'POST') {
    if (!isAgent) return sendJson(res, 403, { ok: false, error: '该接口只供主面板通过节点代理调用' });
    const b = await readJson(req);
    const r = access.localSyncTunnel(Array.isArray(b.ports) ? b.ports : []);
    return sendJson(res, r.ok ? 200 : 500, r);
  }

  // ---- 概览 ----
  if (pathname === '/api/overview' && method === 'GET') {
    const [host, diskList, cloud, services, backupList] = await Promise.all([
      Promise.resolve(system.hostInfo()),
      system.disks(),
      sites.detectCloudnest(),
      sites.listManagedServices(),
      Promise.resolve(db.listBackups(5)),
    ]);
    const m = metrics.getMetrics();
    let takeoverRecord = null;
    try { takeoverRecord = JSON.parse(fs.readFileSync(path.join(config.DATA_DIR, 'takeover.json'), 'utf8')); } catch (_) {}
    return sendJson(res, 200, {
      ok: true, host, disks: diskList,
      metrics: { latest: m.latest, mem: m.mem, interval: m.interval },
      cloudnest: cloud, services, backups: backupList, takeoverRecord,
      version: config.VERSION, panel: { port: config.PORT, bind: config.BIND },
    });
  }

  if (pathname === '/api/metrics' && method === 'GET') {
    return sendJson(res, 200, Object.assign({ ok: true }, metrics.getMetrics()));
  }
  if (pathname === '/api/inventory' && method === 'GET') {
    return sendJson(res, 200, await inventory.overview());
  }
  if (pathname === '/api/mobile/report' && method === 'POST') {
    const b = await readJson(req);
    const r = mobile.report(b, { ip: clientIp(req), user: sess.user });
    if (r.isNew) auth.audit('mobile_join', req, true, { detail: String(r.device && r.device.name || 'Android 手机').slice(0, 40) });
    return sendJson(res, 200, { ok: true, device: r.device, isNew: r.isNew });
  }
  if (pathname === '/api/mobile/devices' && method === 'GET') {
    return sendJson(res, 200, Object.assign({ ok: true }, mobile.listDevices()));
  }
  if (pathname === '/api/mobile/remove' && method === 'POST') {
    const b = await readJson(req);
    const r = mobile.remove(b.id);
    if (!r.ok) return sendJson(res, 404, r);
    auth.audit('mobile_remove', req, true, { detail: String(b.id || '').slice(0, 20) });
    return sendJson(res, 200, r);
  }
  if (pathname === '/api/lan/scan' && method === 'GET') {
    const force = query.get('force') === '1';
    try {
      const raw = await lanscan.scan({ force });
      const result = Object.assign({}, raw, { devices: Array.isArray(raw.devices) ? raw.devices.map(d => Object.assign({}, d)) : [] });
      try { mobile.mergeIntoLanScan(result); } catch (_) {}
      // 网卡扫描不可用时，只要还有已接入手机的心跳记录，也照样展示出来
      if (result.ok === false && Array.isArray(result.devices) && result.devices.some(d => d.registeredPhone)) {
        result.warning = raw.error || '没有找到可用的局域网网卡，当前只显示已接入的手机';
        result.error = '';
        result.partial = true;
        result.ok = true;
      }
      return sendJson(res, 200, result);
    } catch (e) {
      return sendJson(res, 200, { ok: false, error: e.message || '局域网扫描失败', devices: [] });
    }
  }
  if (pathname === '/api/processes' && method === 'GET') {
    return sendJson(res, 200, { ok: true, processes: await system.topProcesses(12) });
  }

  // ---- 网站与接管 ----
  if (pathname === '/api/sites' && method === 'GET') {
    const [list, nginxSvc, cloud] = await Promise.all([sites.listSites(), sites.serviceInfo('nginx'), sites.detectCloudnest()]);
    return sendJson(res, 200, { ok: true, sites: list, nginx: nginxSvc, cloudnest: cloud });
  }
  if (pathname === '/api/sites/detect' && method === 'GET') {
    return sendJson(res, 200, Object.assign({ ok: true }, await sites.detectCloudnest()));
  }
  if (pathname === '/api/sites/catalog' && method === 'GET') {
    return sendJson(res, 200, await sites.catalog());
  }
  if (pathname === '/api/sites/takeover' && method === 'POST') {
    const r = await sites.takeover();
    auth.audit('takeover', req, !!r.ok, { user: sess.user });
    return sendJson(res, 200, Object.assign({ ok: true }, r));
  }
  if (pathname === '/api/sites/nginx' && method === 'POST') {
    const b = await readJson(req);
    if (b.action === 'test') {
      const t = await security.nginxTest();
      return sendJson(res, 200, { ok: true, passed: t.ok, output: t.output });
    }
    if (b.action === 'reload') {
      const r = await security.nginxReload();
      return sendJson(res, 200, { ok: !!r.ok, passed: !!r.ok, message: r.message, output: r.output });
    }
    throw httpError(400, '不支持的 Nginx 操作');
  }
  if (pathname === '/api/sites/config' && method === 'GET') {
    const f = query.get('file') || '';
    try {
      const nginxRoot = fs.realpathSync(config.NGINX_CONF_ROOT);
      const real = fs.realpathSync(f);
      if (!isInside(nginxRoot, real) || !fs.statSync(real).isFile()) throw new Error('bad');
      const content = fs.readFileSync(real, 'utf8');
      return sendJson(res, 200, { ok: true, file: real, content });
    } catch (_) { throw httpError(403, '只能查看 Nginx 配置目录里的文件'); }
  }

  // ---- 星港矩阵（多节点 / 多站点） ----
  if (pathname === '/api/fleet/join/create' && method === 'POST') {
    const b = await readJson(req);
    const r = join.createToken(b, sess.user);
    auth.audit('fleet_join_create', req, true, { user: sess.user, detail: String(r.name || '').slice(0, 60) });
    return sendJson(res, 200, r);
  }
  if (pathname === '/api/fleet' && method === 'GET') {
    return sendJson(res, 200, await fleet.overview());
  }
  if (pathname === '/api/fleet/self-urls' && method === 'GET') {
    return sendJson(res, 200, await onboard.panelAddresses());
  }
  if (pathname === '/api/fleet/nodes/save' && method === 'POST') {
    const b = await readJson(req);
    const r = fleet.saveNode(b);
    auth.audit('fleet_node_save', req, true, { user: sess.user, detail: String(b.name || b.id || '').slice(0, 60) });
    return sendJson(res, 200, r);
  }
  if (pathname === '/api/fleet/nodes/delete' && method === 'POST') {
    const b = await readJson(req);
    const r = fleet.deleteNode(String(b.id || ''));
    auth.audit('fleet_node_delete', req, true, { user: sess.user, detail: String(b.id || '') });
    return sendJson(res, 200, r);
  }
  if (pathname === '/api/fleet/apps/save' && method === 'POST') {
    const b = await readJson(req);
    const r = fleet.saveApp(b);
    auth.audit('fleet_app_save', req, true, { user: sess.user, detail: String(b.name || b.id || '').slice(0, 60) });
    return sendJson(res, 200, r);
  }
  if (pathname === '/api/fleet/apps/delete' && method === 'POST') {
    const b = await readJson(req);
    const id = String(b.id || '');
    const before = (fleet.loadFleet().apps || []).find(a => a.id === id) || null;
    const r = fleet.deleteApp(id);
    if (before && before.deployed) await access.afterAppDeleted(before);
    auth.audit('fleet_app_delete', req, true, { user: sess.user, detail: id });
    return sendJson(res, 200, r);
  }
  if (pathname === '/api/fleet/apps/reset-hidden' && method === 'POST') {
    return sendJson(res, 200, fleet.resetHidden());
  }

  // ---- 统一密码管理（v4.4.1）：查看主机与远程节点的面板账号状态，并由主面板直接重置远程节点密码 ----
  if (pathname === '/api/fleet/password-info' && method === 'GET') {
    const fl = fleet.loadFleet();
    const li = auth.accountInfo();
    const nodes = await Promise.all((fl.nodes || []).map(async (n) => {
      const base = { id: n.id, name: n.name || '未命名节点', role: n.role || '', host: n.host || '', kind: n.kind || '' };
      if (!n.panelUrl || !n.remoteKey) return Object.assign(base, { online: false, user: '', hasInitialPassword: false, error: '未配置面板地址或互联密钥' });
      try {
        const r = await nodeProxy.forward(n, 'GET', '/auth/account-info', '', {}, null, 6000);
        let j = {};
        try { j = JSON.parse(r.body.toString('utf8')); } catch (_) {}
        if (r.status !== 200 || !j.ok) return Object.assign(base, { online: false, user: '', hasInitialPassword: false, error: j.error || ('节点返回 HTTP ' + r.status) });
        return Object.assign(base, { online: true, user: j.user || '', updatedAt: j.updatedAt || '', hasInitialPassword: !!j.hasInitialPassword, error: '' });
      } catch (e) {
        return Object.assign(base, { online: false, user: '', hasInitialPassword: false, error: e.message || '无法连接节点' });
      }
    }));
    return sendJson(res, 200, {
      ok: true,
      local: { id: 'local', name: fl.localNode && fl.localNode.name ? fl.localNode.name : '主机', role: 'host', user: li.user, updatedAt: li.updatedAt || '', hasInitialPassword: !!li.hasInitialPassword },
      nodes,
    });
  }
  if (pathname === '/api/fleet/node-password' && method === 'POST') {
    const b = await readJson(req);
    const nodeId = String(b.nodeId || '');
    const newPassword = String(b.newPassword || '');
    if (newPassword.length < 8) return sendJson(res, 400, { ok: false, error: '新密码至少 8 位' });
    if (newPassword.length > 128) return sendJson(res, 400, { ok: false, error: '新密码最多 128 位' });
    const fl = fleet.loadFleet();
    const node = (fl.nodes || []).find(n => n.id === nodeId);
    if (!node) return sendJson(res, 404, { ok: false, error: '节点不存在；主机（主面板）请使用主机密码表单修改' });
    if (!node.panelUrl || !node.remoteKey) return sendJson(res, 400, { ok: false, error: '这个节点还没有配置面板地址或互联密钥，暂时不能远程改密' });
    try {
      const r = await nodeProxy.forward(node, 'POST', '/auth/node-password', '', { 'content-type': 'application/json' }, Buffer.from(JSON.stringify({ newPassword })), 12000);
      let j = {};
      try { j = JSON.parse(r.body.toString('utf8')); } catch (_) {}
      if (r.status !== 200 || !j.ok) return sendJson(res, r.status === 200 ? 502 : r.status, { ok: false, error: j.error || ('节点返回 HTTP ' + r.status) });
      auth.audit('fleet_node_password', req, true, { user: sess.user, detail: `${node.name || nodeId} / ${j.user || ''}` });
      return sendJson(res, 200, {
        ok: true, nodeId, nodeName: node.name || nodeId, user: j.user || '',
        message: `「${node.name || '节点'}」面板密码已修改，初始密码明文文件已删除，该节点其他已登录设备需要重新登录`,
      });
    } catch (e) {
      return sendJson(res, e.status || 502, { ok: false, error: e.message || '远程节点密码修改失败' });
    }
  }

  // ---- 主面板 → 所选节点的 API 透传（v4.3.0，仅登录后可访问） ----
  if (pathname.startsWith('/api/node-proxy/')) {
    const rest = pathname.slice('/api/node-proxy/'.length);
    const ix = rest.indexOf('/');
    let nodeId = '';
    try { nodeId = decodeURIComponent(ix < 0 ? rest : rest.slice(0, ix)); } catch (_) { throw httpError(400, '节点 ID 无效'); }
    const apiSub = '/' + (ix < 0 ? '' : rest.slice(ix + 1));
    if (!nodeId || !/^\/[A-Za-z0-9_\-\/]+$/.test(apiSub) || apiSub.includes('..')) throw httpError(400, '代理路径无效');
    if (apiSub.startsWith('/api/node-agent') || apiSub.startsWith('/api/auth') || apiSub.startsWith('/api/fleet/join')) throw httpError(403, '该接口不通过节点代理');
    const fl = fleet.loadFleet();
    const node = (fl.nodes || []).find(n => n.id === nodeId);
    if (!node) throw httpError(404, '节点不存在');
    if (!node.panelUrl || !node.remoteKey) throw httpError(400, '这个节点还没有配置面板地址或互联密钥，暂时无法读取它的数据');
    const rawQuery = (req.url || '').includes('?') ? req.url.slice(req.url.indexOf('?') + 1) : '';
    let bodyBuf = null;
    if (!['GET', 'HEAD'].includes(method)) {
      const chunks = []; let size = 0; const max = 150 * 1024 * 1024;
      await new Promise((resolve, reject) => {
        req.on('data', (c) => { size += c.length; if (size > max) { reject(httpError(413, '请求体过大（上限 150MB）')); req.destroy(); return; } chunks.push(c); });
        req.on('end', resolve);
        req.on('error', reject);
      });
      bodyBuf = Buffer.concat(chunks);
    }
    try {
      const r = await nodeProxy.forward(node, method, apiSub, rawQuery, req.headers, bodyBuf);
      const oh = { 'Content-Type': r.contentType, 'Content-Length': r.body.length, 'Cache-Control': 'no-store' };
      if (r.disposition) oh['Content-Disposition'] = r.disposition;
      res.writeHead(r.status, baseHeaders(oh));
      return res.end(r.body);
    } catch (e) {
      return sendJson(res, e.status || 502, { ok: false, error: e.message || '节点请求失败' });
    }
  }

  // ---- 应用访问网关与一键部署（v4.4.0） ----
  if (pathname === '/api/access' && method === 'GET') {
    return sendJson(res, 200, await access.describe());
  }
  if (pathname === '/api/access/settings' && method === 'POST') {
    const b = await readJson(req);
    const r = access.saveSettings(b);
    auth.audit('access_settings', req, true, { user: sess.user, detail: JSON.stringify({ mode: r.settings.mode, publicEnabled: r.settings.publicEnabled }) });
    return sendJson(res, 200, r);
  }
  if (pathname === '/api/access/deploy' && method === 'POST') {
    const b = await readJson(req);
    const r = await access.deploy(String(b.nodeId || 'local'));
    auth.audit('access_deploy', req, !!r.ok, { user: sess.user, detail: `${b.nodeId || 'local'} ${r.count || 0} 项` });
    return sendJson(res, 200, r);
  }
  if (pathname === '/api/access/undeploy' && method === 'POST') {
    const b = await readJson(req);
    const r = await access.undeploy(String(b.nodeId || 'local'), b.port);
    auth.audit('access_undeploy', req, true, { user: sess.user, detail: `${b.nodeId || 'local'}:${b.port}` });
    return sendJson(res, 200, r);
  }
  if (pathname === '/api/access/cleanup' && method === 'POST') {
    const r = await access.cleanup();
    auth.audit('access_cleanup', req, true, { user: sess.user });
    return sendJson(res, 200, r);
  }
  // v4.6.0：ZIP 部署成功后，由主面板登记该应用的访问网关（节点页面通过此接口回主面板登记）
  if (pathname === '/api/access/register-pkg' && method === 'POST') {
    const b = await readJson(req, 16 * 1024);
    const nodeId = String(b.nodeId || 'local');
    const r = await access.registerDeployment(nodeId, {
      port: b.port, name: b.name, service: b.service, pkgId: b.pkgId, desc: b.desc, icon: b.icon,
    });
    auth.audit('access_register_pkg', req, true, { user: sess.user, detail: `${nodeId}:${b.port} ${b.name || ''}` });
    return sendJson(res, 200, Object.assign({ ok: true }, r));
  }

  // ---- ZIP 包自动识别与一键部署 ----
  if (pathname === '/api/pkgdeploy' && method === 'GET') {
    return sendJson(res, 200, await pkgdeploy.overview());
  }
  if (pathname === '/api/pkgdeploy/analyze' && method === 'POST') {
    const buf = await readBody(req, pkgdeploy.MAX_UPLOAD + 1024 * 1024);
    const r = await pkgdeploy.analyzeBuffer(buf, query.get('filename') || 'package.zip', sess.user);
    auth.audit('pkg_analyze', req, true, { user: sess.user, detail: `${r.filename} → ${r.type} (${r.size} bytes)` });
    return sendJson(res, 200, r);
  }
  if (pathname === '/api/pkgdeploy/deploy' && method === 'POST') {
    const b = await readJson(req, 16 * 1024);
    const r = await pkgdeploy.deploy(b, sess);
    auth.audit('pkg_deploy', req, !!r.ok, { user: sess.user, detail: `${b.name || ''} ${r.ok ? r.id + ' :' + r.port : (r.error || 'failed')}`.slice(0, 300) });
    return sendJson(res, 200, r);
  }
  if (pathname === '/api/pkgdeploy/logs' && method === 'GET') {
    return sendJson(res, 200, await pkgdeploy.getLogs(query.get('id') || ''));
  }
  if (pathname === '/api/pkgdeploy/remove' && method === 'POST') {
    const b = await readJson(req, 16 * 1024);
    const r = await pkgdeploy.remove(b);
    auth.audit('pkg_remove', req, true, { user: sess.user, detail: `${r.id} ${r.name}` });
    return sendJson(res, 200, r);
  }
  // v4.7.0：补装缺失运行环境（仅白名单 apt 包，固定 apt-get）
  if (pathname === '/api/pkgdeploy/env-install' && method === 'POST') {
    const b = await readJson(req, 16 * 1024);
    const r = await pkgdeploy.installEnv(b);
    auth.audit('pkg_env_install', req, !!r.ok, { user: sess.user, detail: `${b.id || ''} ${r.ok ? 'ok' : (r.message || 'failed')}`.slice(0, 200) });
    return sendJson(res, 200, r);
  }

  // ---- 整站迁移 v4.7.0 · 节点本地端点（可被节点代理 / 互联密钥调用） ----
  if (pathname === '/api/sitemigrate/sites' && method === 'GET') {
    return sendJson(res, 200, await sitemigrate.listSites());
  }
  if (pathname === '/api/sitemigrate/inspect' && method === 'GET') {
    return sendJson(res, 200, await sitemigrate.inspect(query.get('sourceKey') || ''));
  }
  if (pathname === '/api/sitemigrate/export' && method === 'GET') {
    const ex = await sitemigrate.exportArchive(query.get('sourceKey') || '');
    res.writeHead(200, baseHeaders({
      'Content-Type': 'application/gzip', 'Content-Length': ex.buffer.length,
      'Content-Disposition': `attachment; filename="${encodeURIComponent(ex.filename)}"`,
      'X-Site-Sha256': ex.sha256, 'Cache-Control': 'no-store',
    }));
    return res.end(ex.buffer);
  }
  if (pathname === '/api/sitemigrate/import' && method === 'POST') {
    const buf = await readBody(req, sitemigrate.MAX_ARCHIVE_BYTES + 2 * 1024 * 1024);
    const r = await sitemigrate.importArchive(buf, query, sess);
    auth.audit('site_import', req, !!r.ok, { user: sess.user, detail: `${r.name || ''} ${r.ok ? r.id : (r.error || 'failed')}`.slice(0, 200) });
    return sendJson(res, r.ok ? 200 : (r.status || 500), r);
  }
  if (pathname === '/api/sitemigrate/migrations' && method === 'GET') {
    return sendJson(res, 200, await sitemigrate.overview());
  }
  if (pathname === '/api/sitemigrate/logs' && method === 'GET') {
    return sendJson(res, 200, await sitemigrate.getLogs(query.get('id') || ''));
  }
  if (pathname === '/api/sitemigrate/remove' && method === 'POST') {
    const b = await readJson(req, 16 * 1024);
    const r = await sitemigrate.remove(b);
    auth.audit('site_remove', req, true, { user: sess.user, detail: `${r.id} ${r.name}` });
    return sendJson(res, 200, r);
  }

  // ---- 整站迁移 v4.7.0 · 主控端点（登录用户：选项 / 检查 / 执行 / 汇总 / 日志 / 删除） ----
  if (pathname === '/api/sitemigrate/options' && method === 'GET') {
    return sendJson(res, 200, await sitemigrateMain.options());
  }
  if (pathname === '/api/sitemigrate/analyze' && method === 'GET') {
    return sendJson(res, 200, await sitemigrateMain.inspectSource(query.get('fromNodeId') || 'local', query.get('sourceKey') || ''));
  }
  if (pathname === '/api/sitemigrate/run' && method === 'POST') {
    const b = await readJson(req, 16 * 1024);
    const r = await sitemigrateMain.runMigration(b, sess);
    auth.audit('site_migrate', req, !!r.ok, { user: sess.user, detail: `${b.fromNodeId || 'local'}:${b.sourceKey || ''} -> ${b.toNodeId || ''} ${r.ok ? r.id : (r.error || 'failed')}`.slice(0, 300) });
    return sendJson(res, r.ok ? 200 : (r.status || 500), r);
  }
  if (pathname === '/api/sitemigrate/all' && method === 'GET') {
    return sendJson(res, 200, await sitemigrateMain.overviewAll());
  }
  if (pathname === '/api/sitemigrate/logs-all' && method === 'GET') {
    return sendJson(res, 200, await sitemigrateMain.logsAll(query.get('nodeId') || 'local', query.get('id') || ''));
  }
  if (pathname === '/api/sitemigrate/delete' && method === 'POST') {
    const b = await readJson(req, 16 * 1024);
    const r = await sitemigrateMain.removeMigration(b);
    auth.audit('site_migrate_remove', req, true, { user: sess.user, detail: `${b.nodeId || 'local'} ${b.id || ''}` });
    return sendJson(res, 200, r);
  }

  // ---- 外网通道 ----
  if (pathname === '/api/remote-access' && method === 'GET') {
    return sendJson(res, 200, await remote.overview());
  }
  if (pathname === '/api/remote-access/cpolar-token' && method === 'POST') {
    const b = await readJson(req);
    const r = await remote.setCpolarToken(b.token);
    auth.audit('cpolar_token', req, !!r.ok, { user: sess.user });
    return sendJson(res, 200, r);
  }

  // ---- 新服务器引导与隧道一键部署（v4.5.0） ----
  if (pathname === '/api/onboard' && method === 'GET') {
    return sendJson(res, 200, await onboard.status());
  }
  if (pathname === '/api/onboard/panel-port' && method === 'POST') {
    const b = await readJson(req, 8 * 1024);
    try {
      const r = (b.mode === 'auto' || !String(b.port || '').trim())
        ? await onboard.suggestPanelPort()
        : await onboard.checkPanelPort(b.port);
      return sendJson(res, 200, r);
    } catch (e) {
      return sendJson(res, 400, { ok: false, message: (e && e.message) || String(e), error: (e && e.message) || String(e), suggestedPort: (e && e.suggestedPort) || 0 });
    }
  }
  if (pathname === '/api/onboard/deploy' && method === 'POST') {
    const b = await readJson(req, 64 * 1024);
    const r = await onboard.deploy(b.kind, { token: b.token || '', quick: !!b.quick, domain: b.domain || '', email: b.email || '', appId: b.appId || '', port: b.port == null ? '' : String(b.port), ssl: b.ssl !== false }, sess.user);
    auth.audit('onboard_deploy', req, !!r.ok, { user: sess.user, detail: `${b.kind || ''}${b.kind === 'domain' && b.domain ? ' ' + String(b.domain).slice(0, 80) : ''}${r.ok ? '' : ' failed'}` });
    return sendJson(res, 200, r);
  }
  if (pathname === '/api/onboard/domain/remove' && method === 'POST') {
    const b = await readJson(req, 16 * 1024);
    const r = await onboard.removeDomain(b.domain || '', sess.user);
    auth.audit('onboard_domain_remove', req, !!r.ok, { user: sess.user, detail: String(b.domain || '').slice(0, 80) });
    return sendJson(res, 200, r);
  }

  // ---- 应用清单：启停 / 重启（仅限自动识别到的应用服务） ----
  if (pathname === '/api/apps/action' && method === 'POST') {
    const b = await readJson(req);
    const unit = String(b.unit || '').trim().replace(/\.service$/, '');
    const action = String(b.action || '').trim();
    if (!/^[A-Za-z0-9_.@-]{2,80}$/.test(unit)) throw httpError(400, '应用服务名不合法');
    if (!['start', 'stop', 'restart'].includes(action)) throw httpError(400, '只支持启动 / 停止 / 重启');
    if (/^(xy-panel|ssh|sshd|ufw|systemd|network|NetworkManager|dbus|cron|rsyslog|getty|serial-getty|snapd|unattended|apparmor|polkit|tailscaled?)/i.test(unit)) {
      throw httpError(403, '核心系统服务受保护，不能在这里启停：' + unit);
    }
    const inv = await inventory.overview();
    const found = (inv.apps || []).some(a => String(a.unit || '').replace(/\.service$/, '') === unit)
      || (inv.appServices || []).some(s => String(s.unit || s.name || '').replace(/\.service$/, '') === unit);
    if (!found) throw httpError(404, '没有在当前节点的应用清单里找到这个服务：' + unit);
    const rr = await run(config.SYSTEMCTL || 'systemctl', [action, unit], { timeout: 30000 });
    const output = ((rr.out || '') + '\n' + (rr.err || '')).trim().slice(0, 1500);
    auth.audit('app_action', req, !!rr.ok, { user: sess.user, detail: `${action} ${unit}` });
    return sendJson(res, 200, { ok: !!rr.ok, unit, action, message: rr.ok ? `已执行：${action} ${unit}` : `执行失败：${action} ${unit}（${output || '无输出'}）`, output });
  }

  // ---- 服务 ----
  if (pathname === '/api/services' && method === 'GET') {
    return sendJson(res, 200, { ok: true, services: await sites.listManagedServices() });
  }
  if (pathname === '/api/services/action' && method === 'POST') {
    const b = await readJson(req);
    const r = await sites.serviceAction(b.name, b.action);
    auth.audit('service', req, !!r.ok, { user: sess.user, detail: `${b.action} ${b.name}` });
    return sendJson(res, 200, r);
  }
  if (pathname === '/api/services/logs' && method === 'GET') {
    const r = await sites.serviceLogs(query.get('name') || '', query.get('lines') || 200);
    return sendJson(res, 200, Object.assign({ ok: true }, r));
  }

  // ---- 数据库 ----
  if (pathname === '/api/db' && method === 'GET') {
    const mysql = await run('mysql', ['--version'], { timeout: 3000 });
    return sendJson(res, 200, {
      ok: true,
      databases: db.listDatabases(),
      backups: db.listBackups(20),
      mysql: { installed: !mysql.missing && mysql.ok, version: ((mysql.out || '').trim().split('\n')[0] || '').slice(0, 120) },
      dataDir: config.CLOUDNEST_DATA,
      backupDir: config.BACKUP_DIR,
    });
  }
  if (pathname === '/api/db/backup' && method === 'POST') {
    const b = await readJson(req);
    const r = await db.backupDatabase(String(b.name || ''));
    auth.audit('db_backup', req, true, { user: sess.user, detail: b.name });
    return sendJson(res, 200, r);
  }
  if (pathname === '/api/db/backup-all' && method === 'POST') {
    const r = await db.fullBackup();
    auth.audit('full_backup', req, !!r.ok, { user: sess.user });
    return sendJson(res, 200, r);
  }

  // ---- Docker ----
  if (pathname === '/api/docker' && method === 'GET') {
    return sendJson(res, 200, Object.assign({ ok: true }, await docker.overview()));
  }
  if (pathname === '/api/docker/install' && method === 'POST') {
    const r = await docker.install();
    auth.audit('docker_install', req, !!r.ok, { user: sess.user });
    return sendJson(res, 200, r);
  }
  if (pathname === '/api/docker/import' && method === 'POST') {
    const name = query.get('name') || 'image.tar';
    const buf = await readBody(req, docker.MAX_IMPORT);
    const r = await docker.importImage(name, buf);
    auth.audit('docker_import', req, !!r.ok, { user: sess.user, detail: String(name).slice(0, 80) });
    return sendJson(res, 200, r);
  }
  if (pathname === '/api/docker/run' && method === 'POST') {
    const b = await readJson(req);
    const r = await docker.createContainer(b);
    auth.audit('docker_run', req, !!r.ok, { user: sess.user, detail: `${b.name || ''} ← ${b.image || ''}`.slice(0, 120) });
    return sendJson(res, 200, r);
  }
  if (pathname === '/api/docker/action' && method === 'POST') {
    const b = await readJson(req);
    const r = await docker.containerAction(b.name, b.action);
    auth.audit('docker_action', req, !!r.ok, { user: sess.user, detail: `${b.action || ''} ${b.name || ''}` });
    return sendJson(res, 200, r);
  }

  // ---- 安全中心 / WAF ----
  if (pathname === '/api/security' && method === 'GET') {
    return sendJson(res, 200, Object.assign({ ok: true }, await security.securityOverview()));
  }
  if (pathname === '/api/security/traffic' && method === 'GET') {
    return sendJson(res, 200, await traffic.overview({ range: query.get('range') || '24h' }));
  }
  if (pathname === '/api/security/block' && method === 'POST') {
    const b = await readJson(req);
    const r = await security.blockIp(b.ip);
    if (r && r.ok) {
      const t = traffic.untrustIp(b.ip);
      if (t && t.ok && !/不在授信名单/.test(t.message || '')) r.message = (r.message || '已封禁') + '，并已取消授信';
    }
    auth.audit('block_ip', req, !!r.ok, { user: sess.user, detail: String(b.ip || '') });
    return sendJson(res, 200, r);
  }
  if (pathname === '/api/security/unblock' && method === 'POST') {
    const b = await readJson(req);
    const r = await security.unblockIp(b.ip);
    auth.audit('unblock_ip', req, !!r.ok, { user: sess.user, detail: String(b.ip || '') });
    return sendJson(res, 200, r);
  }
  // 公测版 1.2.2：授信 / 取消授信（授信后不再判为疑似攻击，封禁与授信互斥）
  if (pathname === '/api/security/trust' && method === 'POST') {
    const b = await readJson(req);
    let r = traffic.trustIp(b.ip);
    if (r && r.ok) {
      const ub = await security.unblockIp(b.ip);
      if (ub && ub.ok) {
        if (/^已解封/.test(ub.message || '')) r.message = (r.message || '已授信') + '，并已从封禁名单解封';
      } else {
        r.ok = false;
        r.message = (r.message || '已授信') + '；但从封禁名单解封失败：' + ((ub && ub.message) || '未知错误');
      }
    }
    auth.audit('trust_ip', req, !!r.ok, { user: sess.user, detail: String(b.ip || '') });
    return sendJson(res, 200, r);
  }
  if (pathname === '/api/security/untrust' && method === 'POST') {
    const b = await readJson(req);
    const r = traffic.untrustIp(b.ip);
    auth.audit('untrust_ip', req, !!r.ok, { user: sess.user, detail: String(b.ip || '') });
    return sendJson(res, 200, r);
  }
  if (pathname === '/api/waf' && method === 'GET') {
    return sendJson(res, 200, Object.assign({ ok: true }, security.webLogSummary(5000)));
  }

  // ---- 安全防护：安全研判助手 + 抗攻击加固 ----
  if (pathname === '/api/defense' && method === 'GET') {
    return sendJson(res, 200, { ok: true, config: defense.publicConfig(), status: await defense.status() });
  }
  if (pathname === '/api/defense/config' && method === 'POST') {
    const b = await readJson(req);
    const r = defense.saveConfig(b);
    auth.audit('defense_config', req, true, { user: sess.user });
    return sendJson(res, 200, r);
  }
  if (pathname === '/api/defense/harden' && method === 'POST') {
    const r = await defense.applyHardening();
    auth.audit('defense_harden', req, !!r.ok, { user: sess.user });
    return sendJson(res, 200, r);
  }
  if (pathname === '/api/defense/fail2ban' && method === 'POST') {
    const r = await defense.installFail2ban();
    auth.audit('defense_fail2ban', req, !!r.ok, { user: sess.user });
    return sendJson(res, 200, r);
  }
  if (pathname === '/api/defense/ai-check' && method === 'POST') {
    const r = await defense.aiAnalyze();
    auth.audit('defense_ai_check', req, true, { user: sess.user, detail: 'risk=' + r.risk });
    return sendJson(res, 200, r);
  }

  // ---- 数据互通（星桥摆渡：本地 ↔ 节点 / 节点 ↔ 节点，经中枢中转） ----
  if (pathname === '/api/transfer' && method === 'GET') {
    return sendJson(res, 200, await transfer.overview());
  }
  if (pathname === '/api/transfer/files' && method === 'GET') {
    return sendJson(res, 200, await transfer.listFiles(query.get('nodeId') || 'local'));
  }
  if (pathname === '/api/transfer/upload' && method === 'POST') {
    const nodeId = query.get('nodeId') || 'local';
    const name = query.get('name') || '';
    const expected = String(req.headers['x-content-sha256'] || '').trim().toLowerCase();
    const buf = await readBody(req, transfer.MAX_FILE);
    const r = await transfer.pushBuffer(nodeId, name, buf, '从控制电脑上传', expected);
    auth.audit('transfer_upload', req, true, { user: sess.user, detail: `${nodeId}:${String(name).slice(0, 80)}` });
    return sendJson(res, 200, Object.assign({ ok: true }, r));
  }
  if (pathname === '/api/transfer/relay' && method === 'POST') {
    const b = await readJson(req);
    const r = await transfer.relay(b.fromNodeId || 'local', b.toNodeId, b.name || '');
    auth.audit('transfer_relay', req, true, { user: sess.user, detail: `${b.fromNodeId || 'local'}→${b.toNodeId}:${String(b.name || '').slice(0, 60)}` });
    return sendJson(res, 200, r);
  }
  if (pathname === '/api/transfer/download' && method === 'GET') {
    const nodeId = query.get('nodeId') || 'local';
    const name = query.get('name') || '';
    const encoded = encodeURIComponent(String(name).slice(0, 120)).replace(/['()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase());
    const headers = (size) => baseHeaders({
      'Content-Type': 'application/octet-stream', 'Content-Length': size,
      'Content-Disposition': `attachment; filename="download"; filename*=UTF-8''${encoded}`, 'Cache-Control': 'no-store',
    });
    if (nodeId === 'local') {
      const info = transfer.statLocal(name);
      res.writeHead(200, headers(info.size));
      fs.createReadStream(info.path).pipe(res);
    } else {
      const f = await transfer.pullBuffer(nodeId, name);
      res.writeHead(200, headers(f.buffer.length));
      res.end(f.buffer);
    }
    return;
  }
  if (pathname === '/api/transfer/delete' && method === 'POST') {
    const b = await readJson(req);
    const r = await transfer.deleteFile(b.nodeId || 'local', b.name || '');
    auth.audit('transfer_delete', req, true, { user: sess.user, detail: `${b.nodeId || 'local'}:${String(b.name || '').slice(0, 80)}` });
    return sendJson(res, 200, r);
  }

  // ---- 日志 ----
  if (pathname === '/api/logs' && method === 'GET') {
    const r = await logs.getLogs(query.get('source') || 'cloudnest', query.get('lines') || 200);
    return sendJson(res, 200, Object.assign({ ok: true }, r));
  }

  // ---- 文件 ----
  if (pathname === '/api/files/roots' && method === 'GET') {
    return sendJson(res, 200, { ok: true, roots: files.listRoots() });
  }
  if (pathname === '/api/files' && method === 'GET') {
    return sendJson(res, 200, Object.assign({ ok: true }, files.listDir(query.get('root') || 'system', query.get('path') || '')));
  }
  if (pathname === '/api/files/read' && method === 'GET') {
    return sendJson(res, 200, Object.assign({ ok: true }, files.readFile(query.get('root') || 'system', query.get('path') || '')));
  }
  if (pathname === '/api/files/save' && method === 'POST') {
    const b = await readJson(req);
    const r = files.saveFile(b.root || 'system', String(b.path || ''), b.content);
    auth.audit('file_save', req, true, { user: sess.user, detail: `${b.root}:${b.path}` });
    return sendJson(res, 200, r);
  }
  if (pathname === '/api/files/mkdir' && method === 'POST') {
    const b = await readJson(req);
    return sendJson(res, 200, files.mkdir(b.root || 'system', String(b.path || '')));
  }
  if (pathname === '/api/files/delete' && method === 'POST') {
    const b = await readJson(req);
    const r = files.deletePath(b.root || 'system', String(b.path || ''), b.confirm);
    auth.audit('file_delete', req, true, { user: sess.user, detail: `${b.root}:${b.path}` });
    return sendJson(res, 200, r);
  }
  if (pathname === '/api/files/rename' && method === 'POST') {
    const b = await readJson(req);
    const r = files.renamePath(b.root || 'system', String(b.from || ''), String(b.to || ''));
    auth.audit('file_rename', req, true, { user: sess.user, detail: `${b.root}:${b.from} -> ${b.to}` });
    return sendJson(res, 200, r);
  }
  if (pathname === '/api/files/copy' && method === 'POST') {
    const b = await readJson(req);
    const r = files.copyPath(b.root || 'system', String(b.from || ''), String(b.to || ''));
    auth.audit('file_copy', req, true, { user: sess.user, detail: `${b.root}:${b.from} -> ${b.to}` });
    return sendJson(res, 200, r);
  }
  if (pathname === '/api/files/download' && method === 'GET') {
    const info = files.statDownload(query.get('root') || 'cloudnest', query.get('path') || '');
    const encoded = encodeURIComponent(info.name).replace(/['()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase());
    res.writeHead(200, baseHeaders({
      'Content-Type': 'application/octet-stream',
      'Content-Length': info.size,
      'Content-Disposition': `attachment; filename="download"; filename*=UTF-8''${encoded}`,
      'Cache-Control': 'no-store',
    }));
    fs.createReadStream(info.real).pipe(res);
    return;
  }
  if (pathname === '/api/files/upload' && method === 'POST') {
    const root = query.get('root') || 'cloudnest';
    const dir = query.get('dir') || '';
    const name = query.get('name') || '';
    const buf = await readBody(req, files.MAX_UPLOAD);
    const rel = [String(dir || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, ''), name].filter(Boolean).join('/');
    const r = files.saveUpload(root, rel, buf);
    auth.audit('file_upload', req, true, { user: sess.user, detail: `${root}:${dir}/${name}` });
    return sendJson(res, 200, r);
  }

  // ---- SSL ----
  if (pathname === '/api/ssl' && method === 'GET') {
    return sendJson(res, 200, Object.assign({ ok: true }, await ssl.getOverview()));
  }

  // ---- 终端 ----
  if (pathname === '/api/terminal' && method === 'GET') {
    return sendJson(res, 200, {
      ok: true,
      cwds: terminal.CWD_CHOICES.filter(c => { try { return fs.statSync(c.path).isDirectory(); } catch (_) { return false; } }),
      host: terminal.hostInfo(),
    });
  }
  if (pathname === '/api/terminal' && method === 'POST') {
    const b = await readJson(req, 64 * 1024);
    const r = await terminal.execCommand(b.cmd, b.cwd, { prevCwd: b.prevCwd });
    auth.audit('terminal', req, true, { user: sess.user, detail: String(b.cmd || '').slice(0, 120) });
    return sendJson(res, 200, Object.assign({ ok: true }, r));
  }

  // ---- 任务计划 ----
  if (pathname === '/api/cron' && method === 'GET') {
    return sendJson(res, 200, Object.assign({ ok: true }, cron.listJobs()));
  }
  if (pathname === '/api/cron/save' && method === 'POST') {
    const b = await readJson(req);
    return sendJson(res, 200, cron.saveJob(b));
  }
  if (pathname === '/api/cron/delete' && method === 'POST') {
    const b = await readJson(req);
    return sendJson(res, 200, cron.deleteJob(b.id));
  }
  if (pathname === '/api/cron/toggle' && method === 'POST') {
    const b = await readJson(req);
    return sendJson(res, 200, cron.toggleJob(b.id, !!b.enabled));
  }
  if (pathname === '/api/cron/preset' && method === 'POST') {
    const b = await readJson(req);
    return sendJson(res, 200, cron.addPreset(b.key));
  }

  // ---- 设置 ----
  if (pathname === '/api/settings' && method === 'GET') {
    return sendJson(res, 200, {
      ok: true,
      version: config.VERSION,
      node: process.version,
      port: config.PORT,
      bind: config.BIND,
      appDir: config.APP_DIR,
      dataDir: config.DATA_DIR,
      paths: {
        cloudnest: config.CLOUDNEST_DIR,
        cloudnestData: config.CLOUDNEST_DATA,
        nginx: config.NGINX_CONF_ROOT,
        nginxLog: config.NGINX_LOG_DIR,
        backups: config.BACKUP_DIR,
        cronFile: config.CRON_FILE,
        denyFile: config.DENY_FILE,
        transferInbox: transfer.INBOX_DIR,
      },
      defaultPasswordFile: fs.existsSync(path.join(config.DATA_DIR, 'initial-password.txt')),
      initialPasswordFile: path.join(config.DATA_DIR, 'initial-password.txt'),
      remoteKey: fleet.loadFleet().remoteKey || '',
      audit: auth.listAudit(30),
      user: sess.user,
      startedAt: new Date(Date.now() - process.uptime() * 1000).toISOString(),
    });
  }

  throw httpError(404, '接口不存在');
}

const server = http.createServer(async (req, res) => {
  let u;
  try { u = new URL(req.url, 'http://localhost'); } catch (_) { res.writeHead(400); res.end(); return; }
  const pathname = u.pathname;
  res.on('finish', () => { try { traffic.recordPanel(req, res, pathname); } catch (_) {} });
  // 轻量抗刷限速（按 IP，每分钟上限可在安全中心配置开关）
  try {
    const flood = defense.floodCheck(req, pathname);
    if (flood.ok === false) {
      if (pathname === '/api' || pathname.startsWith('/api/')) {
        res.setHeader('Retry-After', String(flood.retryAfter || 30));
        sendJson(res, 429, { ok: false, error: `请求太频繁，已临时限速，请 ${flood.retryAfter} 秒后再试` });
      } else {
        res.writeHead(429, baseHeaders({ 'Content-Type': 'text/plain; charset=utf-8', 'Retry-After': String(flood.retryAfter || 30) }));
        res.end('Too Many Requests');
      }
      return;
    }
  } catch (_) {}
  if (pathname === '/api' || pathname.startsWith('/api/')) {
    try {
      await handleApi(req, res, pathname, u.searchParams);
    } catch (e) {
      const status = e && e.status ? e.status : 500;
      if (status >= 500) console.error('[xy-panel] ' + pathname + ' 出错:', e && e.stack ? e.stack : e);
      if (!res.headersSent) sendJson(res, status, { ok: false, error: (e && e.message) || '服务器内部错误' });
      else try { res.end(); } catch (_) {}
    }
    return;
  }
  try { serveStatic(req, res, pathname); }
  catch (e) { try { res.writeHead(500); res.end('error'); } catch (_) {} }
});

metrics.startSampler();

server.on('error', (e) => {
  console.error('[xy-panel] HTTP 服务错误：' + (e && e.message ? e.message : e));
  process.exit(1);
});

// 启动时即生成 data/fleet.json（含互联密钥），保证一键连接脚本安装后能立即读到
try { fleet.loadFleet(); } catch (_) {}

server.listen(config.PORT, config.BIND, () => {
  console.log(`[xy-panel] 星港中枢 v${config.VERSION} 已启动：http://${config.BIND}:${config.PORT}`);
  console.log(`[xy-panel] 数据目录：${config.DATA_DIR}`);
  // v4.4.0：恢复上次一键部署过的本机访问网关（40000+ 端口段）
  access.restore().catch((e) => console.error('[xy-panel] access.restore:', e && e.message ? e.message : e));
});

function shutdown() {
  try { server.close(() => process.exit(0)); } catch (_) { process.exit(0); }
  setTimeout(() => process.exit(0), 1500).unref();
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);