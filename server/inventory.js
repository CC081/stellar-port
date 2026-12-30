'use strict';
// 星港中枢 · 单机应用与网络清单（v4.3.0）
// 只读采集当前服务器的真实数据：网卡 / IP、监听端口、端口对应的应用与访问地址、
// 运行中的应用服务、Docker 容器。主面板会通过节点代理向远程节点请求同一份清单。
const fs = require('fs');
const os = require('os');
const path = require('path');
const config = require('./config');
const { run } = require('./util');
const security = require('./security');
const system = require('./system');
const sites = require('./sites');
const metrics = require('./metrics');

const WEB_PORTS = new Set([80, 443, 3000, 3001, 3002, 5000, 5173, 7860, 8000, 8008, 8080, 8081, 8088, 8090, 8443, 8787, 8888, 9000, 9090, 11434]);

// 已知应用 / 服务名称（unit 或进程名 → 人话名称）
const KNOWN_UNITS = {
  'cloudnest.service': '小缘总管',
  'myhub.service': 'CalmQuay · MyHub',
  'site_total.service': '站点统计服务',
  'xy-panel.service': '星港中枢控制台',
  'nginx.service': 'Nginx 网站服务',
  'apache2.service': 'Apache 网站服务',
  'ollama.service': 'Ollama 本地大模型',
  'redis-server.service': 'Redis 缓存',
  'mysql.service': 'MySQL 数据库',
  'mariadb.service': 'MariaDB 数据库',
  'postgresql.service': 'PostgreSQL 数据库',
  'mongod.service': 'MongoDB 数据库',
  'docker.service': 'Docker 容器服务',
  'containerd.service': 'containerd 容器运行时',
  'ssh.service': 'SSH 远程登录',
  'sshd.service': 'SSH 远程登录',
  'cpolar.service': 'cpolar 公网隧道',
  'tailscaled.service': 'Tailscale 私有网络',
  'cloudflared-quick.service': 'Cloudflare 隧道 · 80 站点',
  'cloudflared-myhub.service': 'Cloudflare 隧道 · MyHub',
  'chess-tunnel.service': 'Cloudflare 隧道 · 中国象棋',
  'chess.service': '中国象棋服务',
  'ecommerce.service': '电商站点后端（Django）',
  'php8.3-fpm.service': 'PHP 8.3 FastCGI',
  'fail2ban.service': 'Fail2Ban 防暴力破解',
};
const KNOWN_PROCS = {
  sshd: 'SSH 远程登录', 'sshd-session': 'SSH 远程登录', sshd_session: 'SSH 远程登录',
  nginx: 'Nginx 网站服务', apache2: 'Apache 网站服务',
  redis_server: 'Redis 缓存', 'redis-server': 'Redis 缓存',
  mysqld: 'MySQL 数据库', mariadbd: 'MariaDB 数据库', postgres: 'PostgreSQL 数据库', mongod: 'MongoDB 数据库',
  ollama: 'Ollama 本地大模型', vllm: 'vLLM 模型服务',
  'docker-proxy': 'Docker 容器端口', dockerd: 'Docker 容器服务', containerd: 'containerd 容器运行时',
  cloudflared: 'Cloudflare 隧道', cpolar: 'cpolar 公网隧道', tailscaled: 'Tailscale 私有网络',
  'systemd-resolve': '系统 DNS 解析', cupsd: 'CUPS 打印服务',
  gunicorn: 'Gunicorn Python 应用', uvicorn: 'Uvicorn Python 应用', java: 'Java 应用',
  php: 'PHP 应用', 'php-fpm8.3': 'PHP-FPM', 'php-fpm': 'PHP 应用',
  node: 'Node.js 应用', python: 'Python 应用', python3: 'Python 应用',
  smbd: 'Samba 文件共享', 'smbd-session': 'Samba 文件共享',
};
const SYSTEM_UNIT_RE = /^(systemd-|dbus|polkit|accounts-daemon|avahi|bluetooth|colord|cups|gdm|ModemManager|NetworkManager|power-profiles|rsyslog|rtkit|switcheroo|snapd|unattended|udisks|upower|wpa_supplicant|thermald|kerneloops|irqbalance|packagekit|open-vm-tools|multipathd|smartmontools|chrony|apport|apparmor|auditd|secureboot|qemu-guest-agent|serial-getty|getty|user@|run-user|session-|init\.scope|e2scrub|cron\.service|atd\.service|rc-local|rescue|emergency|sysinit|basic|ssh\.service|sshd\.service)/i;

function trimNull(s) { return String(s == null ? '' : s).replace(/\0/g, '').trim(); }
function readSmall(file) { try { return trimNull(fs.readFileSync(file, 'utf8')); } catch (_) { return ''; } }
function shortDesc(s) {
  const t = trimNull(s).replace(/\s+/g, ' ');
  return t.length > 56 ? t.slice(0, 55) + '…' : t;
}
function ipCidr4(mask) {
  if (!/^\d+\.\d+\.\d+\.\d+$/.test(String(mask || ''))) return '';
  let n = String(mask).split('.').reduce((a, b) => (a << 8) + Number(b), 0) >>> 0;
  let c = 0; while (n) { c += n & 1; n >>>= 1; }
  return c;
}
function isLoopbackAddr(a) { return /^127\./.test(String(a || '')) || a === '::1' || a === 'localhost'; }
function isWildcardAddr(a) { return a === '0.0.0.0' || a === '*' || a === '::' || a === '[::]'; }

function classifyIface(name, hasDevice, virt) {
  if (name === 'lo') return { type: 'loopback', label: '本机回环' };
  if (/^tailscale/i.test(name)) return { type: 'tailscale', label: 'Tailscale 私有网络' };
  if (/^(docker|br-|veth)/i.test(name)) return { type: 'docker', label: 'Docker 虚拟网桥' };
  if (/^(tun|tap|wg|utun|zt)/i.test(name)) return { type: 'vpn', label: 'VPN / 隧道网卡' };
  if (/^(virbr|vmnet|vboxnet)/i.test(name)) return { type: 'vm-bridge', label: '虚拟化网桥' };
  if (virt && virt.virtualized && /^(ens|enp|eth)/i.test(name)) return { type: 'vm-nic', label: '虚拟机网卡' };
  if (hasDevice) return { type: 'ethernet', label: '物理网卡' };
  return { type: 'virtual', label: '虚拟网卡' };
}

function getNetwork() {
  let virt = { virtualized: false };
  try { virt = system.virtInfo(); } catch (_) {}
  const ifs = os.networkInterfaces();
  let sysNames = [];
  try { sysNames = fs.readdirSync('/sys/class/net'); } catch (_) {}
  const names = Array.from(new Set([...Object.keys(ifs), ...sysNames]));
  const out = [];
  for (const name of names) {
    const sysDir = path.join('/sys/class/net', name);
    const entries = ifs[name] || [];
    const hasDevice = fs.existsSync(path.join(sysDir, 'device'));
    const cls = classifyIface(name, hasDevice, virt);
    const ips = [];
    for (const a of entries) {
      if (!a || !a.address) continue;
      const family = (a.family === 'IPv4' || a.family === 4) ? 'IPv4' : 'IPv6';
      const internal = !!a.internal || isLoopbackAddr(a.address);
      let cidr = '';
      if (family === 'IPv4') { const p = ipCidr4(a.netmask); cidr = p ? a.address + '/' + p : a.address; }
      ips.push({ family, address: a.address, netmask: a.netmask || '', cidr, mac: a.mac || '', internal });
    }
    const ipv4 = ips.filter(x => x.family === 'IPv4');
    const ipv6 = ips.filter(x => x.family === 'IPv6' && !/^fe80:/i.test(x.address));
    const mac = readSmall(path.join(sysDir, 'address')) || (ips[0] && ips[0].mac) || '';
    const rawState = readSmall(path.join(sysDir, 'operstate')).toLowerCase();
    const stateLabel = rawState === 'up' ? '已启用' : rawState === 'down' ? '未连接' : rawState === 'unknown' ? '已就绪' : (rawState || '未知');
    const speedRaw = Number(readSmall(path.join(sysDir, 'speed')));
    const speed = speedRaw > 0 ? speedRaw : 0;
    const mtu = Number(readSmall(path.join(sysDir, 'mtu'))) || 0;
    const up = rawState === 'up' || rawState === 'unknown';
    out.push({
      name, type: cls.type, typeLabel: cls.label, mac, state: rawState || 'unknown', stateLabel, up,
      mtu, speed, ips, ipv4, ipv6,
      primaryIp: (ipv4.find(x => !x.internal) || {}).address || '',
    });
  }
  const rank = (n) => n.type === 'loopback' ? 9 : (!n.primaryIp ? 5 : n.type === 'tailscale' ? 4 : n.type === 'ethernet' || n.type === 'vm-nic' ? 0 : 2);
  out.sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
  return out;
}

function primaryIpFromNetwork(net) {
  const pick = (re) => ((net || []).find(n => re.test(n.name) && n.primaryIp) || {}).primaryIp || '';
  const all = [];
  for (const n of net || []) for (const a of n.ipv4 || []) if (!a.internal) all.push({ ip: a.address, type: n.type });
  const fromList = (re) => all.find(x => re.test(x.ip));
  const x = (fromList(/^192\.168\./) || fromList(/^10\./) || fromList(/^172\.(1[6-9]|2\d|3[01])\./) || all[0] || { ip: '' });
  return x.ip || pick(/^en|^eth/) || (net && net.find(n => n.primaryIp) || {}).primaryIp || '127.0.0.1';
}

function unitFromPid(pid) {
  if (!pid) return '';
  const cg = readSmall(`/proc/${pid}/cgroup`);
  if (cg) {
    const ms = [...cg.matchAll(/\/([A-Za-z0-9_.@-]+\.service)(?:\/|$)/g)];
    if (ms.length) return ms[ms.length - 1][1];
  }
  return '';
}

function customUnitSet() {
  const set = new Set();
  try {
    for (const f of fs.readdirSync('/etc/systemd/system')) if (f.endsWith('.service')) set.add(f);
  } catch (_) {}
  try {
    for (const f of fs.readdirSync('/usr/local/lib/systemd/system')) if (f.endsWith('.service')) set.add(f);
  } catch (_) {}
  return set;
}

async function listDockerContainers() {
  const r = await run('docker', ['ps', '--format', '{{.Names}}\t{{.Image}}\t{{.Ports}}\t{{.Status}}'], { timeout: 3500 }).catch(() => ({ ok: false }));
  if (!r || !r.ok) return [];
  const out = [];
  for (const line of String(r.out || '').split('\n')) {
    const p = line.split('\t').map(x => x.trim());
    if (!p[0]) continue;
    const hostPorts = [];
    const mappings = [];
    const re = /(?:[\d.]+|\[[0-9a-f:]+\]|\*)?:(\d+)->(\d+)\/(tcp|udp)/gi;
    let m;
    while ((m = re.exec(p[2] || ''))) {
      hostPorts.push(Number(m[1]));
      mappings.push(`${m[1]}→${m[2]}/${m[3]}`);
    }
    out.push({ name: p[0], image: p[1] || '', ports: Array.from(new Set(hostPorts)), mappings, status: p[3] || '', running: /^Up/i.test(p[3] || '') });
  }
  return out;
}

async function collectSites() {
  let list = [];
  try { list = await sites.listSites(); } catch (_) {}
  const byPort = {};
  for (const s of list || []) {
    const dom = (s.domains || []).find(d => d && d !== '_' && !/^\d+\.\d+\.\d+\.\d+$/.test(d) && !/^localhost$/i.test(d)) || '';
    if (!dom) continue;
    const url = (s.ssl ? 'https://' : 'http://') + dom;
    const mark = (port) => { if (port && !byPort[port]) byPort[port] = { url, domain: dom, site: s.name || s.file || dom, file: s.file || '' }; };
    for (const p of s.ports || []) mark(Number(p.port));
    for (const m of String(s.proxy || '').matchAll(/:(\d{1,5})(?:\/|$)/g)) mark(Number(m[1]));
  }
  return { list, byPort };
}

function classifyApp(row) {
  const hay = [(row.process || ''), (row.unit || ''), (row.desc || ''), (row.name || '')].join(' ').toLowerCase();
  if (/xy-panel/.test(hay)) return { kind: 'panel', kindLabel: '管理面板' };
  if (row.siteHit) return { kind: 'website', kindLabel: '网站 / Web 应用' };
  if (/ollama|vllm|大模型|模型服务/.test(hay)) return { kind: 'ai', kindLabel: '模型服务' };
  if (/mysql|mariadb|postgres|mongodb|数据库/.test(hay)) return { kind: 'db', kindLabel: '数据库' };
  if (/redis|memcache|缓存/.test(hay)) return { kind: 'cache', kindLabel: '缓存服务' };
  if (/cloudflared|cloudflare|cpolar|tailscale|隧道/.test(hay)) return { kind: 'tunnel', kindLabel: '网络隧道' };
  if (/sshd|ssh 远程/.test(hay)) return { kind: 'remote', kindLabel: '远程管理' };
  if (/docker|container/.test(hay)) return { kind: 'docker', kindLabel: 'Docker 容器' };
  if (/nginx|apache|node|python|gunicorn|uvicorn|php|web|网站|http/.test(hay)) return { kind: 'website', kindLabel: '网站 / Web 应用' };
  return { kind: 'service', kindLabel: '后台服务' };
}

async function overview() {
  const host = system.hostInfo();
  const network = getNetwork();
  const ip = primaryIpFromNetwork(network);

  const [rawPorts, siteInfo, svcRes, docker] = await Promise.all([
    security.listeningPorts().catch(() => []),
    collectSites(),
    run(config.SYSTEMCTL || 'systemctl', ['list-units', '--type=service', '--state=running', '--no-pager', '--no-legend', '--plain'], { timeout: 6000 }).catch(() => ({ ok: false, out: '' })),
    listDockerContainers(),
  ]);

  // 解析 systemd 正在运行的服务
  const svcDesc = {};
  const svcList = [];
  for (const line of String(svcRes.out || '').split('\n')) {
    const t = line.trim().replace(/^●\s*/, '');
    if (!t) continue;
    const m = t.match(/^(\S+\.service)\s+(\S+)\s+(\S+)\s+(\S+)\s*(.*)$/);
    if (!m) continue;
    const unit = m[1], desc = trimNull(m[5]);
    svcDesc[unit] = desc;
    svcList.push({ unit, load: m[2], active: m[3], sub: m[4], desc });
  }
  const customUnits = customUnitSet();

  // 组合同一端口的多个监听地址
  const map = new Map();
  for (const p of rawPorts || []) {
    const port = Number(p.port);
    if (!port) continue;
    let e = map.get(port);
    if (!e) { e = { port, addrs: [], process: '', pids: [], pid: 0, procs: [] }; map.set(port, e); }
    if (p.addr && !e.addrs.includes(p.addr)) e.addrs.push(p.addr);
    if (p.process && !e.procs.includes(p.process)) e.procs.push(p.process);
    if (p.process && !e.process) e.process = p.process;
    if (p.pid && !e.pids.includes(p.pid)) e.pids.push(p.pid);
    if (p.pid && !e.pid) e.pid = p.pid;
  }

  // v4.4.0：星港中枢自己的访问网关（node 监听 40000–64999 段）和虚拟机 SSH 隧道（sshd 60000 段）不是业务应用，从清单里剔除
  const gwPorts = new Set();
  try {
    const ff = require('./fleet').loadFleet();
    for (const d of ((ff.access && ff.access.deployed) || [])) { const g = Number(d.gatewayPort) || 0; if (g) gwPorts.add(g); }
  } catch (_) {}
  for (const [port, e] of Array.from(map.entries())) {
    const proc = String(e.process || '');
    if (gwPorts.has(port) && /node/i.test(proc)) { map.delete(port); continue; }
    if (port >= 60000 && port <= 64999 && /sshd|ssh/i.test(proc)) { map.delete(port); continue; }
  }

  // 端口 → unit / 备注
  // pid → unit 缓存，兼容同一 unit 多进程（gunicorn、nginx worker 等）
  const unitByPid = {};
  const unitFor = (pid) => { if (!(pid in unitByPid)) unitByPid[pid] = unitFromPid(pid); return unitByPid[pid]; };

  const dockerByPort = {};
  for (const c of docker || []) for (const pt of c.ports || []) if (!dockerByPort[pt]) dockerByPort[pt] = c;

  const ports = [];
  for (const e of Array.from(map.values()).sort((a, b) => a.port - b.port)) {
    let unit = '';
    for (const pid of e.pids) { const u = unitFor(pid); if (u) { unit = u; break; } }
    if (!unit) unit = '';
    let desc = svcDesc[unit] || '';
    const proc = e.process || '';
    const siteHit = siteInfo.byPort[e.port] || null;
    const container = dockerByPort[e.port] || null;
    if (container && /docker-proxy/i.test(proc)) desc = 'Docker 容器 · ' + container.image + ' · 容器名 ' + container.name;
    if (/nginx/i.test(proc) || unit === 'nginx.service') {
      const siteNames = (siteInfo.list || []).map(s => s.name).filter(Boolean);
      if (siteNames.length) desc = '托管站点：' + siteNames.join('、');
    }
    let name = KNOWN_UNITS[unit] || KNOWN_PROCS[proc] || (desc ? shortDesc(desc) : '') || proc || '未知服务';
    if (container && /docker-proxy/i.test(proc)) {
      name = /ollama/i.test(container.image + ' ' + container.name) ? 'Ollama 本地大模型' : container.name + '（' + container.image + '）';
    }
    if (unit === 'xy-panel.service' || (proc === 'node' && e.port === config.PORT)) name = '星港中枢控制台';
    if (unit === 'myhub.service') name = 'CalmQuay · MyHub';
    if (unit === 'chess.service') name = '中国象棋服务';
    if (unit === 'ecommerce.service') name = '电商站点后端（Django）';

    const addrs = Array.from(new Set(e.addrs));
    const wildcard = addrs.some(isWildcardAddr);
    const allLoop = addrs.length > 0 && addrs.every(isLoopbackAddr);
    const exposure = wildcard ? 'all' : allLoop ? 'loopback' : 'specific';
    const exposureLabel = exposure === 'all' ? '所有网卡可访问' : exposure === 'loopback' ? '仅本机 127.0.0.1' : '指定地址';
    const listenText = wildcard ? '0.0.0.0 / [::]' : addrs.join('、') || '-';

    const hay = [proc, unit, desc, name].join(' ').toLowerCase();
    const webLike = !!siteHit || WEB_PORTS.has(e.port) || /nginx|apache|node|python|gunicorn|uvicorn|php|ollama|http/.test(hay);
    const isTunnelMetric = /^(4040|4042|4044|6060|9200|20241|20242|20243)$/.test(String(e.port)) && /cpolar|cloudflared/.test(hay);
    const directUrl = webLike && exposure !== 'loopback' && !isTunnelMetric
      ? ((e.port === 443 ? 'https://' : 'http://') + ip + ((e.port === 80 || e.port === 443) ? '' : ':' + e.port))
      : '';
    let url = siteHit ? siteHit.url : '';
    if (!url && webLike && exposure !== 'loopback' && !isTunnelMetric) url = directUrl;
    if (/^https?:\/\/(127\.|localhost)/i.test(url)) url = '';
    let adminUrl = '';
    if (unit === 'cloudnest.service' && url) adminUrl = url.replace(/\/+$/, '') + '/admin';
    else if (unit === 'cloudnest.service' && directUrl) adminUrl = directUrl + '/admin';

    const row = {
      port: e.port, proto: 'tcp', addrs, listenText, exposure, exposureLabel,
      pid: e.pid || 0, pids: e.pids, process: proc || '-', procs: e.procs,
      unit, desc: shortDesc(desc),
      name, site: siteHit ? (siteHit.domain || siteHit.site) : '',
      url, directUrl: directUrl && directUrl !== url ? directUrl : '', adminUrl,
      webLike, tunnelInternal: isTunnelMetric,
      container: container ? { name: container.name, image: container.image, status: container.status } : null,
      ...classifyApp({ siteHit, process: proc, unit, desc, name }),
    };
    ports.push(row);
  }

  // 应用清单：以「有访问网址 / 站点 / 模型 / 数据库 / 缓存 / 已知应用服务 / 容器」的端口为主
  const apps = [];
  const seenAppKey = new Set();
  for (const r of ports) {
    const meaningful = r.url || r.site || r.webLike || ['ai', 'db', 'cache', 'panel', 'website'].includes(r.kind)
      || (r.container && !r.tunnelInternal)
      || /^(cloudnest|myhub|site_total|chess|ecommerce|ollama)\.service$/.test(r.unit || '');
    if (!meaningful || r.kind === 'remote') continue;
    // 跳过仅本机的 tunnel 内部管理端口 / 明显系统端口
    if (r.tunnelInternal) continue;
    if (/^(systemd-resolve|cupsd)$/.test(r.process) || ['53', '631', '33060'].includes(String(r.port))) continue;
    const key = r.container ? ('docker:' + r.container.name) : ('port:' + r.port);
    if (seenAppKey.has(key)) continue;
    seenAppKey.add(key);
    apps.push({
      id: key, name: r.name, kind: r.kind, kindLabel: r.kindLabel,
      port: r.port, ports: [r.port], url: r.url, directUrl: r.directUrl, adminUrl: r.adminUrl,
      unit: r.unit, process: r.process, site: r.site,
      exposure: r.exposure, exposureLabel: r.exposureLabel,
      container: r.container, status: 'online',
      desc: r.desc || r.site || '',
    });
  }
  // 没有发布端口的 Docker 容器也列出来（只读，显示容器状态）
  for (const c of docker || []) {
    if (apps.some(a => a.container && a.container.name === c.name)) continue;
    const hs = c.ports || [];
    apps.push({
      id: 'docker:' + c.name, name: c.name, kind: 'docker', kindLabel: 'Docker 容器',
      port: hs[0] || 0, ports: hs, url: '', directUrl: '', adminUrl: '', unit: '', process: 'docker',
      site: '', exposure: hs.length ? 'all' : 'none', exposureLabel: hs.length ? '映射端口' : '无对外端口',
      container: { name: c.name, image: c.image, status: c.status }, status: c.running ? 'online' : 'offline',
      desc: c.image + (c.mappings && c.mappings.length ? ' · ' + c.mappings.join(', ') : ''),
    });
  }
  apps.sort((a, b) => (Number(!!b.url) - Number(!!a.url)) || (a.port || 99999) - (b.port || 99999) || a.name.localeCompare(b.name));

  // 正在运行的服务（区分应用服务 / 系统基础服务）
  const portByUnit = {};
  for (const r of ports) if (r.unit) { (portByUnit[r.unit] || (portByUnit[r.unit] = [])).push(r.port); }
  const appUnits = new Set([
    'cloudnest.service', 'myhub.service', 'site_total.service', 'nginx.service', 'apache2.service', 'xy-panel.service',
    'ollama.service', 'redis-server.service', 'mysql.service', 'mariadb.service', 'postgresql.service', 'mongod.service',
    'docker.service', 'cpolar.service', 'tailscaled.service', 'chess.service', 'chess-tunnel.service', 'ecommerce.service',
    'cloudflared-quick.service', 'cloudflared-myhub.service', 'php8.3-fpm.service', 'fail2ban.service',
  ]);
  const services = svcList.map(s => {
    const isApp = appUnits.has(s.unit) || customUnits.has(s.unit) || !!portByUnit[s.unit] || /cloudflared|chess|ecommerce|ollama|myhub|cloudnest|site_total/i.test(s.unit);
    const friendly = KNOWN_UNITS[s.unit] || shortDesc(s.desc) || s.unit.replace(/\.service$/, '');
    const sys = SYSTEM_UNIT_RE.test(s.unit) && !appUnits.has(s.unit) && !customUnits.has(s.unit) && !portByUnit[s.unit];
    return {
      unit: s.unit, name: friendly, desc: shortDesc(s.desc), active: s.active === 'active',
      app: isApp && !sys, system: !isApp || sys,
      ports: Array.from(new Set(portByUnit[s.unit] || [])),
    };
  }).sort((a, b) => (Number(b.app) - Number(a.app)) || a.unit.localeCompare(b.unit));
  const appServices = services.filter(x => x.app && !x.system);
  const systemServices = services.filter(x => !x.app || x.system);

  const m = metrics.getMetrics();
  let disks = [];
  try { disks = await system.disks(); } catch (_) {}
  const exposedPorts = ports.filter(r => r.exposure !== 'loopback').length;
  return {
    ok: true, time: new Date().toISOString(), version: config.VERSION,
    host, metrics: m, disks,
    network, ip,
    ports, apps, services, appServices, systemServices,
    summary: {
      adapters: network.length,
      ipv4: network.reduce((n, x) => n + (x.ipv4 || []).filter(a => !a.internal).length, 0),
      ports: ports.length,
      exposedPorts,
      apps: apps.length,
      appServices: appServices.length,
      runningServices: services.length,
    },
  };
}

module.exports = { overview, getNetwork, primaryIpFromNetwork, KNOWN_UNITS, KNOWN_PROCS, WEB_PORTS };