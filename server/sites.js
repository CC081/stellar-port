'use strict';
// 星港中枢 · 网站与服务（Nginx 站点解析、小缘总管检测、一键接管、systemd 服务控制）
const fs = require('fs');
const path = require('path');
const http = require('http');
const os = require('os');
const config = require('./config');
const { run, readTextSafe, httpError, isInside } = require('./util');
const security = require('./security');

const SERVICE_WHITELIST = ['cloudnest', 'nginx', 'xy-panel'];

async function serviceInfo(name) {
  const base = {
    name, available: true, installed: false, active: false, state: 'unknown', sub: '',
    pid: 0, enabled: false, since: '', unitFile: '', error: '',
  };
  const r = await run(config.SYSTEMCTL, ['show', name, '-p', 'LoadState,ActiveState,SubState,MainPID,UnitFileState,ActiveEnterTimestamp,FragmentPath', '--no-pager'], { timeout: 6000 });
  if (!r.ok) {
    base.available = false;
    base.error = r.missing ? '没有 systemctl（当前环境可能不是 systemd 系统）' : (r.err || 'systemctl 不可用').slice(0, 200);
    return base;
  }
  const map = {};
  for (const line of r.out.split('\n')) {
    const i = line.indexOf('=');
    if (i > 0) map[line.slice(0, i)] = line.slice(i + 1).trim();
  }
  base.installed = !!map.LoadState && !['not-found', 'masked', 'bad-setting', 'error'].includes(map.LoadState);
  base.state = map.ActiveState || 'unknown';
  base.sub = map.SubState || '';
  base.active = base.state === 'active';
  base.pid = Number(map.MainPID) || 0;
  base.enabled = map.UnitFileState === 'enabled';
  base.since = map.ActiveEnterTimestamp || '';
  base.unitFile = map.FragmentPath || '';
  return base;
}

function safeSystemctlPath(name) {
  return `/etc/systemd/system/${name}.service`;
}

async function readUnitPort(name, service) {
  const files = [];
  if (service && service.unitFile) files.push(service.unitFile);
  files.push(safeSystemctlPath(name));
  try {
    const dir = safeSystemctlPath(name) + '.d';
    if (fs.existsSync(dir)) {
      for (const f of fs.readdirSync(dir)) if (f.endsWith('.conf')) files.push(path.join(dir, f));
    }
  } catch (_) {}
  let port = 0;
  for (const f of files) {
    const t = readTextSafe(f, 128 * 1024);
    if (!t) continue;
    const m = t.match(/^Environment=["']?[^\n]*?\bPORT=(\d+)/m) || t.match(/\bPORT=(\d+)/);
    if (m) { port = Number(m[1]); break; }
  }
  return port;
}

function httpGet(url, timeout = 1800) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (r) => { if (!done) { done = true; resolve(r); } };
    try {
      const req = http.get(url, { timeout }, (res) => {
        let body = '';
        res.on('data', d => { if (body.length < 500) body += d; });
        res.on('end', () => finish({ ok: res.statusCode >= 200 && res.statusCode < 400, status: res.statusCode, body: body.slice(0, 300) }));
        res.on('error', (e) => finish({ ok: false, status: 0, error: e.message }));
      });
      req.on('error', (e) => finish({ ok: false, status: 0, error: e.code || e.message }));
      req.on('timeout', () => { req.destroy(); finish({ ok: false, status: 0, error: 'timeout' }); });
    } catch (e) { finish({ ok: false, status: 0, error: e.message }); }
  });
}

// ---------- Nginx 配置解析 ----------
function stripComments(text) {
  return text.split('\n').map(line => {
    let inS = false, inD = false, out = '';
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === "'" && !inD) inS = !inS;
      else if (ch === '"' && !inS) inD = !inD;
      if (ch === '#' && !inS && !inD) break;
      out += ch;
    }
    return out;
  }).join('\n');
}

function extractServerBlocks(text) {
  const blocks = [];
  const re = /\bserver\s*\{/g;
  let m;
  while ((m = re.exec(text))) {
    const start = m.index + m[0].length;
    let depth = 1, i = start;
    while (i < text.length && depth > 0) {
      if (text[i] === '{') depth++;
      else if (text[i] === '}') depth--;
      i++;
    }
    if (depth === 0) blocks.push(text.slice(start, i - 1));
  }
  return blocks;
}

function parseSiteBlock(block, file) {
  const domains = [];
  const snRe = /\bserver_name\s+([^;]+);/g;
  let m;
  while ((m = snRe.exec(block))) {
    for (const d of m[1].trim().split(/\s+/)) {
      if (d && d !== '_' && d !== '""' && d !== "''" && !domains.includes(d)) domains.push(d);
    }
  }
  const ports = [];
  const listenRe = /\blisten\s+([^;]+);/g;
  while ((m = listenRe.exec(block))) {
    const tok = m[1].trim().split(/\s+/);
    const first = tok[0] || '';
    let port = 0;
    const pm = first.match(/:(\d+)$/);
    if (pm) port = Number(pm[1]);
    else if (/^\d+$/.test(first)) port = Number(first);
    if (!port) continue;
    const ssl = /\bssl\b/.test(m[1]) || port === 443 || tok.includes('ssl');
    const ent = ports.find(p => p.port === port);
    if (ent) { if (ssl) ent.ssl = true; }
    else ports.push({ port, ssl });
  }
  if (!ports.length) ports.push({ port: 80, ssl: false });
  const proxyM = block.match(/\bproxy_pass\s+([^;]+);/);
  const rootM = block.match(/\broot\s+([^;]+);/);
  const certM = block.match(/\bssl_certificate\s+([^;]+);/);
  const bodyM = block.match(/\bclient_max_body_size\s+([^;]+);/);
  const proxy = proxyM ? proxyM[1].trim() : '';
  const root = rootM ? rootM[1].trim() : '';
  const ssl = ports.some(p => p.ssl) || !!certM;
  return {
    domains,
    ports,
    proxy,
    root,
    cert: certM ? certM[1].trim() : '',
    clientMaxBodySize: bodyM ? bodyM[1].trim() : '',
    ssl,
    type: proxy ? 'proxy' : (root ? 'static' : 'other'),
    name: domains[0] || path.basename(file).replace(/\.conf$/, ''),
  };
}

async function listSites() {
  const files = [];
  const seen = new Set();
  for (const dir of config.NGINX_SITES_DIRS) {
    let names = [];
    try { names = fs.readdirSync(dir); } catch (_) { continue; }
    for (const n of names) {
      if (n.startsWith('.') || /(~|\.bak|\.disabled|\.old|\.swp)$/.test(n)) continue;
      const p = path.join(dir, n);
      let real = '';
      try {
        real = fs.realpathSync(p);
        const st = fs.statSync(real);
        if (!st.isFile()) continue;
      } catch (_) { continue; }
      if (seen.has(real)) continue;
      const text = readTextSafe(real, 512 * 1024);
      if (text == null || !/\bserver\s*\{/.test(text)) continue;
      seen.add(real);
      const cleaned = stripComments(text);
      const blocks = extractServerBlocks(cleaned);
      for (const b of blocks) {
        const info = parseSiteBlock(b, real);
        files.push(Object.assign(info, { id: real + '#' + files.length, file: real, link: p }));
      }
    }
  }
  return files;
}

function isCloudnestSite(site, port) {
  const p = String(site.proxy || '');
  if (port && (p.includes('127.0.0.1:' + port) || p.includes('localhost:' + port))) return true;
  if (/cloudnest/i.test(path.basename(site.file || ''))) return true;
  if (/cloudnest/i.test(site.link || '')) return true;
  return false;
}

async function detectCloudnest() {
  const svc = await serviceInfo('cloudnest');
  const unitPort = await readUnitPort('cloudnest', svc);
  const port = unitPort || 3001;
  let ports = [];
  try { ports = await security.listeningPorts(); } catch (_) {}
  const listeners = ports.filter(p => p.port === port);
  const health = await httpGet(`http://127.0.0.1:${port}/api/health`, 1600);
  const sites = await listSites();
  const site = sites.find(s => isCloudnestSite(s, port)) || null;
  const nginxSvc = await serviceInfo('nginx');
  let dirExists = false;
  try { dirExists = fs.statSync(config.CLOUDNEST_DIR).isDirectory(); } catch (_) {}
  return {
    service: Object.assign({}, svc, {
      port,
      listening: listeners.length > 0,
      listenerPid: listeners[0] ? listeners[0].pid : 0,
      health,
    }),
    site,
    siteCount: sites.length,
    nginx: nginxSvc,
    cloudnestDir: config.CLOUDNEST_DIR,
    dirExists,
    dataDirExists: (() => { try { return fs.statSync(config.CLOUDNEST_DATA).isDirectory(); } catch (_) { return false; } })(),
    checkedAt: new Date().toISOString(),
  };
}

// ---------- 一键接管：检测 → 必要时启动 cloudnest → 检查/补建 Nginx 反代 ----------
function cloudnestNginxTemplate(port) {
  return `# 星港中枢面板 · 自动生成（小缘总管反向代理）
server {
    listen 80;
    listen [::]:80;
    server_name _;

    client_max_body_size 0;
    client_body_timeout 600s;
    proxy_request_buffering off;

    access_log /var/log/nginx/cloudnest.access.log;
    error_log  /var/log/nginx/cloudnest.error.log;

    location / {
        proxy_pass http://127.0.0.1:${port};
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 600s;
        proxy_send_timeout 600s;
    }
}
`;
}

async function takeover() {
  const steps = [];
  const record = (key, label, ok, detail, extra) => steps.push(Object.assign({ key, label, ok: !!ok, detail: detail || '' }, extra || {}));

  // 1) 服务
  let svc = await serviceInfo('cloudnest');
  if (!svc.available) {
    record('service', '检查小缘总管服务（cloudnest）', false, '当前系统没有可用的 systemctl：' + (svc.error || ''));
    return { ok: false, steps, message: '系统没有 systemd，无法接管服务' };
  }
  if (!svc.installed) {
    record('service', '检查小缘总管服务（cloudnest）', false, '未找到 cloudnest 服务。请先安装/升级小缘总管 2.6.0 再试');
    return { ok: false, steps, message: '未找到小缘总管服务，先安装小缘总管 2.6.0 后再点「一键接管」' };
  }
  record('service', '检查小缘总管服务（cloudnest）', true, svc.active ? `已安装并正在运行（PID ${svc.pid || '-'}）` : `已安装，当前状态：${svc.state}`);

  // 2) 没启动就尝试启动
  if (!svc.active) {
    const st = await run(config.SYSTEMCTL, ['start', 'cloudnest'], { timeout: 20000 });
    await new Promise(r => setTimeout(r, 1200));
    svc = await serviceInfo('cloudnest');
    record('start', '启动小缘总管', svc.active, svc.active ? '已启动' : ('启动失败：' + ((st.err || st.out || '').trim().slice(0, 200) || `当前状态 ${svc.state}`)));
  }

  // 3) 端口 & 健康检查
  const port = (await readUnitPort('cloudnest', svc)) || 3001;
  const health = await httpGet(`http://127.0.0.1:${port}/api/health`, 3000);
  record('health', `健康检查（127.0.0.1:${port}/api/health）`, health.ok, health.ok ? `返回 HTTP ${health.status}` : ('无法访问：' + (health.error || ('HTTP ' + health.status)) + '，请看服务日志'));

  // 4) Nginx 站点
  let sites = await listSites();
  let site = sites.find(s => isCloudnestSite(s, port)) || null;
  if (site) {
    record('site', '检查 Nginx 反向代理站点', true, `已存在：${site.file} → ${site.proxy || '静态'}（域名：${site.domains.join(', ') || '未命名'}）`);
  } else {
    const t = await security.nginxTest();
    if (t.missing) {
      record('site', '检查 Nginx 反向代理站点', false, '未找到 nginx 命令，无法自动创建站点；请确认 Nginx 已安装');
    } else {
      const avail = path.join(config.NGINX_AVAILABLE_DIR, 'cloudnest');
      const enabled = path.join(config.NGINX_ENABLED_DIR, 'cloudnest');
      let createdAvail = false, createdLink = false;
      try {
        fs.mkdirSync(config.NGINX_AVAILABLE_DIR, { recursive: true });
        fs.mkdirSync(config.NGINX_ENABLED_DIR, { recursive: true });
        if (!fs.existsSync(avail)) {
          fs.writeFileSync(avail, cloudnestNginxTemplate(port), { mode: 0o644 });
          createdAvail = true;
        }
        let needLink = true;
        try { if (fs.existsSync(enabled)) needLink = false; } catch (_) {}
        if (needLink) {
          fs.symlinkSync(avail, enabled);
          createdLink = true;
        }
        const test2 = await security.nginxTest();
        if (!test2.ok) {
          if (createdLink) { try { fs.unlinkSync(enabled); } catch (_) {} }
          if (createdAvail) { try { fs.unlinkSync(avail); } catch (_) {} }
          record('site', '检查 Nginx 反向代理站点', false, '自动创建后 nginx -t 未通过，已回滚：' + (test2.output || '').slice(0, 300));
        } else {
          const rel = await security.nginxReload();
          if (!rel.ok) {
            record('site', '检查 Nginx 反向代理站点', false, '站点文件已创建，但重载 Nginx 失败：' + (rel.output || rel.message).slice(0, 300));
          } else {
            sites = await listSites();
            site = sites.find(s => isCloudnestSite(s, port)) || null;
            record('site', '自动创建 Nginx 反向代理站点', true, `已写入 ${avail} 并重载 Nginx（→ http://127.0.0.1:${port}）`);
          }
        }
      } catch (e) {
        if (createdLink) { try { fs.unlinkSync(enabled); } catch (_) {} }
        if (createdAvail) { try { fs.unlinkSync(avail); } catch (_) {} }
        record('site', '检查 Nginx 反向代理站点', false, '创建站点失败：' + (e.message || e));
      }
    }
  }

  const ok = steps.every(s => s.ok);
  const summary = {
    at: new Date().toISOString(),
    ok, port, service: svc.state,
    siteFile: site ? site.file : null,
    siteDomains: site ? site.domains : [],
    health: health.ok,
  };
  try {
    fs.mkdirSync(config.DATA_DIR, { recursive: true });
    fs.writeFileSync(path.join(config.DATA_DIR, 'takeover.json'), JSON.stringify(summary, null, 2) + '\n', { mode: 0o600 });
  } catch (_) {}
  return { ok, steps, summary, message: ok ? '接管完成' : '部分步骤未通过，请按提示处理' };
}

// ---------- 服务控制 ----------
async function serviceAction(name, action) {
  if (!SERVICE_WHITELIST.includes(name)) throw httpError(400, '不支持的服务');
  const map = {
    cloudnest: ['start', 'stop', 'restart'],
    nginx: ['start', 'stop', 'restart', 'reload'],
    'xy-panel': [],
  };
  if (!map[name].includes(action)) throw httpError(400, '不支持的操作');
  if (name === 'xy-panel') throw httpError(400, '面板服务请在服务器终端用 systemctl 操作');
  const r = await run(config.SYSTEMCTL, [action, name], { timeout: 25000 });
  const output = ((r.out || '') + '\n' + (r.err || '')).trim();
  return { ok: r.ok, message: r.ok ? `已执行：${action} ${name}` : `执行失败：${action} ${name}`, output: output.slice(0, 2000) };
}

async function serviceLogs(name, lines = 200) {
  if (!SERVICE_WHITELIST.includes(name)) throw httpError(400, '不支持的服务');
  const n = Math.max(20, Math.min(1000, Number(lines) || 200));
  const r = await run(config.JOURNALCTL, ['-u', name, '-n', String(n), '--no-pager', '-o', 'short-iso'], { timeout: 8000 });
  if (!r.ok) return { ok: false, name, text: r.err || '读取日志失败' };
  return { ok: true, name, text: r.out || '（暂无日志）' };
}

async function listManagedServices() {
  const out = [];
  for (const name of SERVICE_WHITELIST) {
    const info = await serviceInfo(name);
    let port = 0;
    if (name === 'cloudnest') port = await readUnitPort(name, info);
    if (name === 'nginx') { try { const s = await listSites(); const p = s[0] && s[0].ports[0]; port = p ? p.port : 80; } catch (_) { port = 80; } }
    if (name === 'xy-panel') port = config.PORT;
    out.push(Object.assign(info, { port }));
  }
  return out;
}

// ---------- v4.5.0 全量网站盘点：网站 / Web 服务器 / 非网站应用 / 未接入站点目录 ----------
const KIND_CATEGORY = {
  panel: '管理面板', db: '数据库', cache: '缓存', ai: '模型服务', docker: '容器',
  tunnel: '隧道 / 公网', remote: '远程访问', service: '后台服务', website: '网站',
};
const SITE_SCAN_BASES = ['/var/www', '/srv', '/opt', '/home'];
const SITE_SCAN_SKIP = new Set(['node_modules', '.git', 'vendor', 'dist', 'build', '.cache', '.npm', '.local', '.config',
  'xy-panel', 'cloudnest', 'containerd', 'docker', 'lost+found', '__pycache__', '.venv', 'venv', 'backups', 'snap']);

function scanLooseSiteDirs() {
  const found = [];
  let visited = 0;
  function hasIndex(abs) {
    for (const n of ['index.html', 'index.htm', 'index.php']) {
      try { if (fs.statSync(path.join(abs, n)).isFile()) return n; } catch (_) {}
    }
    return '';
  }
  function walk(abs, depth, base) {
    if (visited > 900 || found.length >= 24) return;
    let ents = [];
    try { ents = fs.readdirSync(abs, { withFileTypes: true }); } catch (_) { return; }
    visited++;
    const idx = hasIndex(abs);
    if (idx && depth >= 0) { found.push({ path: abs, index: idx, depth }); return; }
    if (depth >= 2) return;
    for (const e of ents) {
      if (!e.isDirectory() || e.isSymbolicLink()) continue;
      if (e.name.startsWith('.') || SITE_SCAN_SKIP.has(e.name) || /^xy-panel-backup/.test(e.name)) continue;
      walk(path.join(abs, e.name), depth + 1, base);
    }
  }
  for (const base of SITE_SCAN_BASES) {
    try { if (fs.statSync(base).isDirectory()) walk(base, 0, base); } catch (_) {}
  }
  return found.slice(0, 20);
}

async function apacheSiteNames() {
  const dirs = ['/etc/apache2/sites-enabled', '/etc/httpd/sites-enabled', '/etc/httpd/conf.d'];
  const names = [];
  for (const d of dirs) {
    let list = [];
    try { list = fs.readdirSync(d); } catch (_) { continue; }
    for (const n of list) {
      if (n.startsWith('.') || /~$/.test(n)) continue;
      names.push({ name: n.replace(/\.conf$/, ''), path: path.join(d, n) });
    }
  }
  return { dirs: dirs.filter(d => { try { return fs.statSync(d).isDirectory(); } catch (_) { return false; } }), names };
}

async function catalog() {
  let inv = null;
  try { inv = await require('./inventory').overview(); } catch (e) { inv = { apps: [], appServices: [], ip: '', ports: [] }; }
  const sites = await listSites();
  const ip = inv.ip || inv.host?.ip || '';
  const apps = Array.isArray(inv.apps) ? inv.apps : [];
  const appServices = Array.isArray(inv.appServices) ? inv.appServices : [];
  const nginxSvc = await serviceInfo('nginx');
  const isWebServerApp = (a) => /^(nginx|apache2?|httpd|caddy)$/i.test(String(a.unit || ''))
    || /^(Apache|Nginx|Caddy)\b/i.test(String(a.name || ''))
    || /(Apache|Nginx|Caddy).*(网站服务|Web ?服务|Web ?服务器)/i.test(String(a.name || ''));

  function portFromProxy(p) {
    const m = String(p || '').match(/(?:127\.0\.0\.1|localhost|0\.0\.0\.0|\[::1\]):(\d+)/);
    return m ? Number(m[1]) : 0;
  }
  const websiteEntries = sites.map((s, i) => {
    const proxyPort = portFromProxy(s.proxy);
    const app = apps.find(a => proxyPort && Array.isArray(a.ports) && a.ports.includes(proxyPort)) || null;
    const domain = (s.domains || []).find(d => d && d !== '_' && !/^localhost$/i.test(d) && !/^\d+\.\d+\.\d+\.\d+$/.test(d) && !/^[0-9a-f:]+$/i.test(d));
    const port = (s.ports && s.ports[0] && s.ports[0].port) || 80;
    let url = '';
    if (domain) url = `${s.ssl ? 'https' : 'http'}://${domain}${(s.ssl && port === 443) || (!s.ssl && port === 80) ? '' : ':' + port}`;
    else if (ip) url = `${s.ssl ? 'https' : 'http'}://${ip}${(s.ssl && port === 443) || (!s.ssl && port === 80) ? '' : ':' + port}`;
    return {
      id: 'site-' + i, kind: 'website', source: 'nginx', name: s.name, title: app ? app.name : (s.domains && s.domains[0]) || s.name,
      domains: s.domains || [], ports: s.ports || [], port, ssl: !!s.ssl, type: s.type,
      typeLabel: s.type === 'proxy' ? '反向代理网站' : (s.type === 'static' ? '静态网站' : '其他站点'),
      proxy: s.proxy || '', proxyPort, root: s.root || '', rootExists: s.root ? (() => { try { return fs.statSync(s.root).isDirectory(); } catch (_) { return false; } })() : false,
      file: s.file, link: s.link || '', url, status: app ? app.status : (nginxSvc.active ? 'online' : 'offline'), statusLabel: app ? '' : (nginxSvc.active ? 'Nginx 运行中' : 'Nginx 未运行，需启动 nginx'),
      appId: app ? app.id : '', appName: app ? app.name : '', appKind: app ? app.kind : '',
      adminUrl: app && app.adminUrl ? app.adminUrl : '',
    };
  });
  // 没有 Nginx 站点对应的独立网站应用
  const knownWebsiteApps = new Set(websiteEntries.map(w => w.appId).filter(Boolean));
  for (const a of apps) {
    if (a.kind !== 'website' || knownWebsiteApps.has(a.id)) continue;
    if (isWebServerApp(a)) continue; // Nginx / Apache / Caddy 本身放在「Web 服务器」区，不当成网站
    websiteEntries.push({
      id: 'app-' + a.id, kind: 'website', source: 'app', name: a.name, title: a.name, domains: [], ports: a.ports || [],
      port: a.port || (a.ports && a.ports[0]) || 0, ssl: false, type: 'app', typeLabel: '独立网站 / 应用',
      proxy: '', proxyPort: 0, root: '', rootExists: false, file: '', link: '', url: a.url || a.directUrl || '',
      status: a.status, appId: a.id, appName: a.name, appKind: a.kind, adminUrl: a.adminUrl || '',
    });
  }

  const linkedPaths = new Set(websiteEntries.map(w => w.root).filter(Boolean).map(p => path.resolve(p)));
  const linkedPorts = new Set(websiteEntries.map(w => w.proxyPort).filter(Boolean));
  for (const a of apps) {
    if (a.kind === 'website' && !knownWebsiteApps.has(a.id)) continue;
    if (a.kind === 'website' && (a.ports || []).some(p => linkedPorts.has(p))) {
      // 已通过 Nginx 站点展示，但把应用信息合并为别名
      const w = websiteEntries.find(x => x.appId === a.id);
      if (w && !w.adminUrl && a.adminUrl) w.adminUrl = a.adminUrl;
    }
  }

  const others = [];
  const coveredUnits = new Set();
  for (const a of apps) {
    if (a.kind === 'website') continue;
    if (a.unit) coveredUnits.add(String(a.unit).replace(/\.service$/, ''));
    others.push({
      id: 'app-' + a.id, source: 'app', name: a.name, kind: a.kind || 'service',
      category: KIND_CATEGORY[a.kind] || '后台服务', unit: a.unit || '', port: a.port || (a.ports && a.ports[0]) || 0,
      ports: a.ports || [], url: a.url || a.directUrl || '', adminUrl: a.adminUrl || '', desc: a.desc || '',
      status: a.status, container: a.container || '', exposure: a.exposure || '', exposureLabel: a.exposureLabel || '',
    });
  }
  for (const s of appServices) {
    const unit = String(s.unit || s.name || '').replace(/\.service$/, '');
    if (!unit || coveredUnits.has(unit) || /^xy-panel$/i.test(unit)) continue;
    if (apps.some(a => a.unit && String(a.unit).replace(/\.service$/, '') === unit)) continue;
    others.push({
      id: 'svc-' + unit, source: 'systemd', name: s.name || unit, kind: 'service', category: '系统/后台服务',
      unit, port: (s.ports && s.ports[0]) || 0, ports: s.ports || [], url: '', adminUrl: '', desc: s.desc || '',
      status: s.active ? 'online' : 'offline',
    });
  }
  // 补充：实际在监听但未被归类的端口，提醒“这是什么”
  const listening = Array.isArray(inv.ports) ? inv.ports : [];
  const knownPorts = new Set([...linkedPorts, ...others.flatMap(o => [o.port, ...(o.ports || [])]), ...websiteEntries.flatMap(w => w.ports.map(p => p.port))]);
  const unknownListeners = listening.filter(p => p.port && !knownPorts.has(p.port) && !/^127\./.test(p.address || '') && p.address !== '::1')
    .map(p => ({ port: p.port, address: p.address || '', process: p.process || p.proc || '', note: '已在监听但未被归类，可在终端用 ss -ltnp 核验' }));
  const looseDirectories = scanLooseSiteDirs().filter(d => !linkedPaths.has(path.resolve(d.path)));

  const apache = await apacheSiteNames();
  const apacheSvc = await serviceInfo('apache2');
  const webServers = [{
    id: 'nginx', name: 'Nginx', installed: !!nginxSvc.installed, active: !!nginxSvc.active, state: nginxSvc.state || '',
    unit: 'nginx', version: '', sites: websiteEntries.filter(w => w.source === 'nginx').length,
    configDirs: config.NGINX_SITES_DIRS, note: '已解析 server 块，站点见上方网站清单',
  }];
  if (apacheSvc.installed || apache.names.length) {
    webServers.push({
      id: 'apache2', name: 'Apache2', installed: !!apacheSvc.installed, active: !!apacheSvc.active, state: apacheSvc.state || '',
      unit: 'apache2', sites: apache.names.length, configDirs: apache.dirs,
      siteNames: apache.names.map(x => x.name), note: '已识别启用的站点名称；配置细节请点文件管理进入 /etc/apache2',
    });
  }
  const caddyConf = ['/etc/caddy/Caddyfile'].find(p => { try { return fs.statSync(p).isFile(); } catch (_) { return false; } });
  const caddySvc = await serviceInfo('caddy');
  if (caddySvc.installed || caddyConf) {
    webServers.push({ id: 'caddy', name: 'Caddy', installed: !!caddySvc.installed, active: !!caddySvc.active, state: caddySvc.state || '', unit: 'caddy', sites: 0, configDirs: caddyConf ? [caddyConf] : [], note: '检测到 Caddy；站点明细可打开配置文件查看' });
  }

  return {
    ok: true, time: new Date().toISOString(), host: { hostname: os.hostname(), ip },
    summary: {
      websites: websiteEntries.length, nginxSites: websiteEntries.filter(w => w.source === 'nginx').length,
      standaloneWebsites: websiteEntries.filter(w => w.source === 'app').length,
      webServers: webServers.filter(s => s.installed).length, others: others.length,
      runningOthers: others.filter(o => o.status === 'online').length,
      looseDirectories: looseDirectories.length, unknownListeners: unknownListeners.length,
    },
    websites: websiteEntries, webServers, others, looseDirectories, unknownListeners,
    notes: [
      '「网站」= Nginx/Apache 中配置的站点，以及识别为网站类的独立应用；打开地址、配置文件和所属应用都在这里。',
      '「其他应用」= 数据库、缓存、模型服务、隧道、面板、后台服务，它们不是网站页面，但可在应用清单里启停。',
      '「未接入目录」= /var/www、/srv、/opt、家目录中发现含 index.html 或 index.php、但还没被任何站点引用的目录。',
    ],
  };
}

module.exports = {
  listSites, detectCloudnest, takeover, serviceInfo, serviceAction, serviceLogs,
  listManagedServices, readUnitPort, httpGet, isCloudnestSite, catalog,
};