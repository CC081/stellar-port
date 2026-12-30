'use strict';
// 星港中枢 公测版 1.2.2 · 整站迁移助手（节点 A 的网站 → 节点 B，文件 + 端口 + 访问网关/隧道）
// 公测版 1.2.2 自动支持：Nginx 静态网站目录、ZIP 部署的静态站点/已构建前端产物。
// 反向代理、Django/数据库、独立 systemd 应用等复杂站点：只输出检查报告与中文原因，不冒险自动搬运。
const fs = require('fs');
const os = require('os');
const path = require('path');
const net = require('net');
const crypto = require('crypto');
const config = require('./config');
const sites = require('./sites');
const pkgdeploy = require('./pkgdeploy');
const { run, httpError } = require('./util');

const BASE_DIR = path.join(config.DATA_DIR, 'sitemigrate');
const APPS_DIR = path.join(BASE_DIR, 'apps');
const TMP_DIR = path.join(BASE_DIR, 'tmp');
const META_FILE = path.join(BASE_DIR, 'migrations.json');
const PORT_MIN = 18000;
const PORT_MAX = 18999;
const MAX_ARCHIVE_BYTES = 120 * 1024 * 1024;
const MAX_UNCOMPRESSED_BYTES = 300 * 1024 * 1024;
const MAX_FILES = 6000;
const DEFAULT_PATH = '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin';
const ALLOWED_ROOT_PREFIXES = ['/var/www', '/srv', '/usr/share/nginx', '/opt/xy-panel/data/pkgdeploy/apps', '/opt'];

let busy = false;

function nowIso() { return new Date().toISOString(); }
function cleanText(s, max) {
  return String(s == null ? '' : s).replace(/[\x00-\x1f\x7f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max || 160);
}
function safeName(s, fallback) {
  const t = cleanText(s, 60);
  return t || fallback || '迁移站点';
}
function randHex(n) { return crypto.randomBytes(n || 4).toString('hex'); }
function ensureDir(p) { fs.mkdirSync(p, { recursive: true, mode: 0o700 }); }
function existsFile(p) { try { return fs.statSync(p).isFile(); } catch (_) { return false; } }
function existsDir(p) { try { return fs.statSync(p).isDirectory(); } catch (_) { return false; } }
function safeRm(p) { try { fs.rmSync(p, { recursive: true, force: true }); } catch (_) {} }
function sha256(buf) { return crypto.createHash('sha256').update(buf).digest('hex'); }
function shortTail(s, n) { const t = String(s || '').trim(); const max = n || 1500; return t.length > max ? '…' + t.slice(-max) : t; }

function runCmd(cmd, args, opts) {
  opts = opts || {};
  return run(cmd, args, {
    timeout: opts.timeout || 60000,
    maxBuffer: 8 * 1024 * 1024,
    cwd: opts.cwd || '/',
    env: Object.assign({ PATH: DEFAULT_PATH, HOME: process.env.HOME || '/root', TERM: 'dumb' }, opts.env || {}),
  });
}
function binPath(name) {
  if (!name) return '';
  if (name.includes('/')) return existsFile(name) ? name : '';
  for (const d of ['/usr/local/sbin', '/usr/local/bin', '/usr/sbin', '/usr/bin', '/sbin', '/bin']) {
    const p = path.join(d, name);
    if (existsFile(p)) return p;
  }
  return '';
}
function isPortFree(port) {
  return new Promise((resolve) => {
    const s = net.createServer();
    s.once('error', () => resolve(false));
    s.once('listening', () => s.close(() => resolve(true)));
    try { s.listen(port, '127.0.0.1'); } catch (_) { resolve(false); }
  });
}
function portListening(port, timeoutMs) {
  return new Promise((resolve) => {
    const sock = net.connect({ host: '127.0.0.1', port });
    let done = false;
    const finish = (v) => { if (done) return; done = true; try { sock.destroy(); } catch (_) {} resolve(v); };
    sock.setTimeout(timeoutMs || 600);
    sock.once('connect', () => finish(true));
    sock.once('timeout', () => finish(false));
    sock.once('error', () => finish(false));
  });
}
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
async function waitForPort(port, timeoutMs) {
  const end = Date.now() + (timeoutMs || 18000);
  while (Date.now() < end) {
    if (await portListening(port, 600)) return true;
    await sleep(450);
  }
  return false;
}

function loadMeta() {
  try {
    const j = JSON.parse(fs.readFileSync(META_FILE, 'utf8'));
    if (j && Array.isArray(j.migrations)) return j;
  } catch (_) {}
  return { migrations: [] };
}
function saveMeta(m) {
  ensureDir(BASE_DIR);
  const tmp = META_FILE + '.tmp-' + process.pid;
  fs.writeFileSync(tmp, JSON.stringify(m, null, 2) + '\n', { mode: 0o600 });
  fs.renameSync(tmp, META_FILE);
}

function safeRealRoot(rawRoot) {
  let real = '';
  try { real = fs.realpathSync(String(rawRoot || '')); } catch (_) { return ''; }
  if (!real || real === '/' || real === '/opt' || real === '/var/www' || real === '/opt/xy-panel') return '';
  if (!existsDir(real)) return '';
  const ok = ALLOWED_ROOT_PREFIXES.some(pre => real === pre || real.startsWith(pre + '/'));
  return ok ? real : '';
}

// 找 ZIP 部署的静态站点目录：优先读取 systemd 单元里 ExecStart 的 pkg-static-server.js 参数，其次尝试 app/dist/build/out
function findStaticDirForPkg(d) {
  const appDir = String(d.appDir || '');
  if (!appDir || !existsDir(appDir)) return '';
  let unitFile = '';
  try { unitFile = fs.readFileSync('/etc/systemd/system/' + String(d.unit || ''), 'utf8'); } catch (_) {}
  const m = /pkg-static-server\.js\s+(\S+)\s+\d+/.exec(unitFile);
  if (m && m[1]) {
    try {
      const p = path.resolve(m[1]);
      if ((p === path.resolve(appDir) || p.startsWith(path.resolve(appDir) + path.sep)) && existsFile(path.join(p, 'index.html'))) return p;
    } catch (_) {}
  }
  for (const sub of ['', 'dist', 'build', 'out']) {
    const p = sub ? path.join(appDir, sub) : appDir;
    if (existsFile(path.join(p, 'index.html'))) return p;
  }
  return '';
}

async function listSites() {
  const [cat, ov] = await Promise.all([
    sites.catalog().catch(() => ({ websites: [] })),
    pkgdeploy.overview().catch(() => ({ deployments: [] })),
  ]);
  const out = [];
  const seenRoots = new Set();
  for (const w of (cat.websites || [])) {
    if (!w || !w.id) continue;
    const base = {
      key: 'nginx:' + w.id, source: 'nginx', sourceId: w.id,
      name: cleanText(w.title && w.title !== 'default' ? w.title : w.name, 60) || w.name || 'Nginx 网站',
      title: cleanText(w.name || w.title || '', 80),
      typeLabel: w.typeLabel || w.type || '网站', port: Number(w.port) || 0,
      status: w.status || '', statusLabel: w.statusLabel || '',
      url: w.url || '', file: w.file || '', root: w.root || '',
    };
    if (w.source === 'nginx' && w.type === 'static') {
      const real = safeRealRoot(w.root);
      if (real) {
        const k = 'root:' + real;
        if (!seenRoots.has(k)) {
          seenRoots.add(k);
          out.push(Object.assign(base, { kind: 'nginx-static', supported: true, root: real, reason: '', desc: 'Nginx 静态网站 · 整站文件打包迁移' }));
        }
      } else {
        out.push(Object.assign(base, { supported: false, kind: 'nginx-static', reason: w.rootExists ? ('网站目录 ' + (w.root || '') + ' 不在允许的静态目录范围（/var/www、/srv、/opt 等）内，或包含不安全路径，暂不能自动打包。') : '识别到 Nginx 静态站点配置，但网站目录不存在或已被删除。' }));
      }
      continue;
    }
    if (w.source === 'nginx') {
      out.push(Object.assign(base, {
        supported: false, kind: w.proxyPort ? 'nginx-proxy' : 'nginx-other',
        reason: w.proxyPort
          ? `反向代理网站（后端 127.0.0.1:${w.proxyPort}）：整站还依赖后端程序、进程服务、数据库、环境变量和 Nginx 自定义规则，公测版 1.2.2 不会冒险自动搬运；请把后端应用（ZIP 包）部署到目标节点后再手动改反向代理。`
          : '这个 Nginx 站点不是纯静态目录（可能用了自定义转发/重写/SSL 配置），公测版 1.2.2 仅自动迁移静态网站。',
      }));
      continue;
    }
    if (w.source === 'app') {
      const isUp = !!(w.proxyPort || (w.port && w.port >= 17000));
      out.push(Object.assign(base, {
        supported: false, kind: 'standalone-app',
        reason: `独立应用网站（端口 ${w.port || '未知'}）：应用代码目录、数据目录和数据库不在 Nginx 静态目录里，不能只靠拷网页文件迁移。如果你有它的 ZIP 包，可到「ZIP 包 · 一键部署」重新上传到目标节点。`,
      }));
    }
  }
  // ZIP 部署记录（静态/已构建前端）加入候选
  for (const d of (ov.deployments || [])) {
    if (!d || !d.id) continue;
    const base = {
      key: 'pkg:' + d.id, source: 'pkg', sourceId: d.id,
      name: cleanText(d.name, 60) || 'ZIP 部署应用', title: cleanText(d.typeLabel || d.type || '', 60),
      typeLabel: 'ZIP 部署 · ' + (d.typeLabel || d.type || ''), port: Number(d.port) || 0,
      status: d.active && d.listening ? 'online' : 'offline', url: '', file: d.unit || '', root: d.appDir || '',
    };
    if (d.type === 'static' || d.type === 'frontend') {
      const sd = findStaticDirForPkg(d);
      const real = sd ? safeRealRoot(sd) : '';
      if (real) {
        const k = 'root:' + real;
        if (!seenRoots.has(k)) {
          seenRoots.add(k);
          out.push(Object.assign(base, { supported: true, kind: 'pkg-static', root: real, reason: '', desc: `ZIP 部署的静态网站（${d.typeLabel || d.type}）· 整站文件打包迁移` }));
        }
      } else {
        out.push(Object.assign(base, { supported: false, kind: 'pkg-static', reason: '这是 ZIP 部署的静态站点，但应用目录不存在、未找到 index.html，或目录不在允许的迁移范围内。' }));
      }
    } else {
      out.push(Object.assign(base, {
        supported: false, kind: 'pkg-runtime',
        reason: `ZIP 部署的 ${d.typeLabel || d.type || '动态应用'} 依赖 node_modules / Python venv / PHP 等运行环境，公测版 1.2.2 暂不整站打包迁移；把原始 ZIP 包在目标节点再「ZIP 包 · 一键部署」即可一键复现（包含同样的程序与端口）。`,
      }));
    }
  }
  out.sort((a, b) => (Number(b.supported) - Number(a.supported)) || String(a.name).localeCompare(String(b.name), 'zh-Hans-CN'));
  return { ok: true, hostname: config.HOSTNAME_OVERRIDE || os.hostname(), sites: out, count: out.length, limits: limitsInfo() };
}

function limitsInfo() {
  return { archiveMB: Math.round(MAX_ARCHIVE_BYTES / 1024 / 1024), uncompressedMB: Math.round(MAX_UNCOMPRESSED_BYTES / 1024 / 1024), files: MAX_FILES, portRange: [PORT_MIN, PORT_MAX] };
}

function scanDirectory(root) {
  let files = 0, bytes = 0, symlinks = [], emptyDirs = 0;
  const stack = [root];
  while (stack.length) {
    const dir = stack.pop();
    let ents = [];
    try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { throw httpError(500, '读取网站目录失败：' + (e.message || e)); }
    if (!ents.length && dir !== root) emptyDirs++;
    for (const e of ents) {
      const p = path.join(dir, e.name);
      let st;
      try { st = fs.lstatSync(p); } catch (_) { continue; }
      if (st.isSymbolicLink()) { symlinks.push(path.relative(root, p).replace(/\\/g, '/')); continue; }
      if (st.isDirectory()) { stack.push(p); continue; }
      if (!st.isFile()) continue;
      files++; bytes += st.size;
      if (files > MAX_FILES) throw httpError(400, `网站文件数超过自动迁移上限（最多 ${MAX_FILES} 个）`);
      if (bytes > MAX_UNCOMPRESSED_BYTES) throw httpError(400, `网站未压缩体积超过自动迁移上限（最多 ${Math.round(MAX_UNCOMPRESSED_BYTES / 1024 / 1024)}MB）`);
    }
  }
  return { files, bytes, symlinks, emptyDirs };
}

function findCandidate(list, sourceKey) {
  const key = String(sourceKey || '').trim();
  return (list.sites || []).find(s => s.key === key) || null;
}

async function inspect(sourceKey) {
  const list = await listSites();
  const c = findCandidate(list, sourceKey);
  if (!c) throw httpError(404, '找不到要迁移的网站（源网站列表可能已变化，请刷新后重试）');
  if (!c.supported) {
    return {
      ok: true, supported: false, source: c, reason: c.reason || '该网站暂不支持自动整站迁移',
      plan: [], warnings: ['只有纯静态网站（Nginx 静态目录、ZIP 部署的静态站点/已构建前端）会被自动打包迁移；动态后端与数据库请手动处理，避免把正在运行的服务搬坏。'],
      limits: limitsInfo(),
    };
  }
  const root = safeRealRoot(c.root);
  if (!root) throw httpError(400, '网站目录不存在或不在允许的静态目录范围内，无法迁移');
  let scan;
  try { scan = scanDirectory(root); } catch (e) { throw httpError(e.status || 500, e.message || '扫描网站目录失败'); }
  const warnings = [];
  if (scan.symlinks.length) {
    return {
      ok: true, supported: false, source: c,
      reason: `网站目录里有 ${scan.symlinks.length} 个符号链接（例如 ${scan.symlinks.slice(0, 3).join('、')}）。为了保证迁移后 100% 无损，公测版 1.2.2 不会自动跳过或复制链接目标；请先把链接换成真实文件/目录后再试。`,
      plan: [], warnings: ['符号链接可能指向网站目录之外的文件，直接打包可能漏文件或泄露系统文件，因此这里直接停止。'], limits: limitsInfo(),
    };
  }
  if (!scan.files) {
    return {
      ok: true, supported: false, source: c, reason: '网站目录是空的，没有可迁移的文件。',
      plan: [], warnings: [], limits: limitsInfo(),
    };
  }
  if (!existsFile(path.join(root, 'index.html'))) warnings.push('网站根目录没有 index.html：目标节点仍会按原文件托管，但打开首页可能 404（如果原站依赖 Nginx index/rewrite 规则，请迁移后手动补配置）。');
  if (c.status === 'offline') warnings.push('源网站当前状态是离线/未运行；文件仍可打包迁移，但部分页面可能原本就打不开。');
  return {
    ok: true, supported: true, source: c, root,
    stats: { files: scan.files, bytes: scan.bytes, symlinks: 0, archiveMB: Math.round(MAX_ARCHIVE_BYTES / 1024 / 1024), uncompressedMB: Math.round(MAX_UNCOMPRESSED_BYTES / 1024 / 1024), maxFiles: MAX_FILES },
    plan: [
      '在源节点把网站目录安全打包为 tar.gz（拒绝符号链接，计算 SHA-256）',
      '经主面板中转并校验 SHA-256，无损送到目标节点',
      '目标节点安全解压（拒绝 .. 路径穿越与符号链接）到独立目录 data/sitemigrate/apps/',
      `自动分配空闲内部端口（${PORT_MIN}–${PORT_MAX}），创建并启动 systemd 服务 stellar-site-<编号>.service`,
      '在主面板注册访问网关（目标节点为虚拟机时自动同步 SSH 端口隧道），生成新的可访问网址',
    ],
    warnings, limits: limitsInfo(),
  };
}

async function exportArchive(sourceKey) {
  const info = await inspect(sourceKey);
  if (!info.supported) throw httpError(400, info.reason || '该网站暂不支持自动迁移');
  const root = info.root;
  ensureDir(TMP_DIR);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'xy-site-export-'));
  const archive = path.join(tmp, 'site.tar.gz');
  try {
    const tarBin = binPath('tar');
    if (!tarBin) throw httpError(500, '服务器没有 tar 命令，无法打包网站');
    // 用 tar -czf ... -C root . 打包；--exclude 不需要，前面已扫描并拒绝符号链接
    const tr = await runCmd(tarBin, ['-czf', archive, '-C', root, '.'], { timeout: 120000 });
    if (!tr.ok || !existsFile(archive)) throw httpError(500, '打包网站失败：' + shortTail(tr.err || tr.out, 300));
    const st = fs.statSync(archive);
    if (st.size > MAX_ARCHIVE_BYTES) throw httpError(413, `网站打包后约 ${Math.round(st.size / 1024 / 1024)}MB，超过整站迁移上限 ${Math.round(MAX_ARCHIVE_BYTES / 1024 / 1024)}MB；请先精简目录里的媒体/缓存文件后再试。`);
    const buf = fs.readFileSync(archive);
    return { buffer: buf, filename: safeName(info.source.name, 'site').replace(/[^\w\u4e00-\u9fa5.-]+/g, '_') + '-site.tar.gz', source: info.source, stats: info.stats, sha256: sha256(buf) };
  } finally {
    safeRm(tmp);
  }
}

function decodeMeta(raw) {
  try {
    const s = Buffer.from(String(raw || ''), 'base64url').toString('utf8');
    const j = JSON.parse(s);
    return j && typeof j === 'object' ? j : {};
  } catch (_) { return {}; }
}
function encodeMeta(obj) {
  return Buffer.from(JSON.stringify(obj || {}), 'utf8').toString('base64url');
}

function safeTarEntries(stdout) {
  const lines = String(stdout || '').split('\n').map(s => s.replace(/\r$/, '')).filter(Boolean);
  if (lines.length > MAX_FILES + 1000) throw httpError(400, `压缩包条目超过上限（最多 ${MAX_FILES + 1000} 条）`);
  for (const name of lines) {
    const norm = name.replace(/\\/g, '/');
    if (!norm || norm.startsWith('/') || /^[A-Za-z]:/.test(norm)) throw httpError(400, '迁移包包含绝对路径条目，已拒绝：' + name.slice(0, 120));
    const segs = norm.split('/');
    if (segs.some(s => s === '..')) throw httpError(400, '迁移包包含 .. 路径穿越条目，已拒绝：' + name.slice(0, 120));
    if (/\0/.test(norm)) throw httpError(400, '迁移包包含非法文件名');
  }
  return lines;
}

async function walkExtracted(root) {
  let files = 0, bytes = 0;
  const stack = [root];
  while (stack.length) {
    const dir = stack.pop();
    let ents = [];
    try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch (_) { continue; }
    for (const e of ents) {
      const p = path.join(dir, e.name);
      let st;
      try { st = fs.lstatSync(p); } catch (_) { continue; }
      if (st.isSymbolicLink()) throw httpError(400, '迁移包解压后包含符号链接，已拒绝');
      if (st.isDirectory()) { stack.push(p); continue; }
      if (!st.isFile()) continue;
      files++; bytes += st.size;
      if (files > MAX_FILES) throw httpError(400, `迁移包解压后文件数超过上限（最多 ${MAX_FILES} 个）`);
      if (bytes > MAX_UNCOMPRESSED_BYTES) throw httpError(400, `迁移包解压后体积超过上限（最多 ${Math.round(MAX_UNCOMPRESSED_BYTES / 1024 / 1024)}MB）`);
    }
  }
  return { files, bytes };
}

async function pickPort(meta) {
  const used = new Set((meta.migrations || []).map(m => Number(m.port)).filter(Boolean));
  // 公测版 1.2.2 修复：虚拟机访问隧道的端口算法是 60000 + (端口 % 5000)，
  // 例如本机已有 3000 → 63000，18000 也会落到 63000 导致 SSH 反向隧道冲突、网关 502。
  // 这里把当前节点已有网站/应用/迁移占用的「隧道键」全部避开，再挑空闲内部端口。
  const reservedMod = new Set();
  const addMod = (p) => { p = Number(p); if (Number.isInteger(p) && p > 0 && p < 65536) reservedMod.add(p % 5000); };
  (meta.migrations || []).forEach(m => addMod(m.port));
  try {
    const cat = await sites.catalog();
    for (const w of (cat.websites || [])) addMod(w.port);
  } catch (_) {}
  try {
    const ov = await pkgdeploy.overview();
    for (const d of (ov.deployments || [])) addMod(d.port);
  } catch (_) {}
  for (let p = PORT_MIN; p <= PORT_MAX; p++) {
    if (used.has(p)) continue;
    if (reservedMod.has(p % 5000)) continue;
    if (await isPortFree(p)) return p;
  }
  throw httpError(500, `没有可用的内部端口（${PORT_MIN}–${PORT_MAX} 已用完，或都会与已有应用的隧道端口冲突）`);
}

function unitNameFor(id) { return `stellar-site-${id}.service`; }
async function serviceActive(unit) {
  try {
    const r = await runCmd(config.SYSTEMCTL || 'systemctl', ['is-active', unit], { timeout: 4000 });
    return /^active/im.test(String(r.out || '').trim());
  } catch (_) { return false; }
}
async function journalLogs(unit, lines) {
  const r = await runCmd(config.JOURNALCTL || 'journalctl', ['-u', unit, '-n', String(lines || 60), '--no-pager', '-o', 'cat'], { timeout: 7000 });
  return shortTail(r.out || r.err || '', 4000);
}
function unitText(opts) {
  const desc = String(opts.name || '').replace(/%/g, '%%').replace(/[\r\n]/g, ' ').slice(0, 100);
  return `# 由星港中枢 公测版 1.2.2 整站迁移助手生成
[Unit]
Description=Stellar Port Site Migration: ${desc}
After=network.target

[Service]
Type=simple
WorkingDirectory=${opts.siteDir}
Environment=PORT=${opts.port}
Environment=HOST=127.0.0.1
Environment=NODE_ENV=production
Environment=HOME=/root
Environment=PATH=${DEFAULT_PATH}
ExecStart=${opts.execStart}
Restart=on-failure
RestartSec=3
LimitNOFILE=65535

[Install]
WantedBy=multi-user.target
`;
}

function loadBodyBuffer(reqBuf) {
  if (!Buffer.isBuffer(reqBuf) || !reqBuf.length) throw httpError(400, '迁移包内容为空');
  if (reqBuf.length > MAX_ARCHIVE_BYTES + 1024 * 1024) throw httpError(413, `迁移包超过上限（最多 ${Math.round(MAX_ARCHIVE_BYTES / 1024 / 1024)}MB）`);
  if (reqBuf.length < 10 || reqBuf[0] !== 0x1f || reqBuf[1] !== 0x8b) throw httpError(400, '迁移包不是有效的 tar.gz 文件');
  return reqBuf;
}

async function importArchive(buf, queryParams, sess) {
  if (busy) throw httpError(409, '目标节点上已有整站迁移任务正在进行，请等它完成后再试');
  busy = true;
  const started = Date.now();
  const steps = [];
  const addStep = (key, label, ok, detail, ms) => steps.push({ key, label, ok: !!ok, detail: detail || '', ms: ms || 0 });
  let workDir = '', siteDir = '', unit = '', unitFile = '', migId = '', port = 0;
  const cleanup = async () => {
    try { if (unit) { await runCmd(config.SYSTEMCTL || 'systemctl', ['stop', unit], { timeout: 12000 }); await runCmd(config.SYSTEMCTL || 'systemctl', ['disable', unit], { timeout: 12000 }); } } catch (_) {}
    try { if (unitFile) fs.rmSync(unitFile, { force: true }); } catch (_) {}
    try { await runCmd(config.SYSTEMCTL || 'systemctl', ['daemon-reload'], { timeout: 8000 }); } catch (_) {}
    try { if (workDir && path.resolve(workDir).startsWith(path.resolve(APPS_DIR) + path.sep)) safeRm(workDir); } catch (_) {}
  };
  try {
    const data = loadBodyBuffer(buf);
    const meta = decodeMeta(queryParams.get ? queryParams.get('meta') : queryParams.meta);
    const name = safeName(queryParams.get ? queryParams.get('name') : queryParams.name, meta.sourceSite || '迁移站点');
    const systemctl = config.SYSTEMCTL || 'systemctl';
    if (!binPath('systemctl')) throw httpError(500, '目标节点没有 systemd（systemctl），无法常驻托管迁移站点');
    const nodeBin = binPath('node');
    if (!nodeBin) throw httpError(500, '目标节点没有 Node.js，无法启动静态托管服务');
    const tarBin = binPath('tar');
    if (!tarBin) throw httpError(500, '目标节点没有 tar，无法解压迁移包');
    const staticScript = path.join(__dirname, 'pkg-static-server.js');
    if (!existsFile(staticScript)) throw httpError(500, '目标节点缺少 pkg-static-server.js，请确认星港中枢 公测版 1.2.2 已完整部署');

    ensureDir(APPS_DIR); ensureDir(TMP_DIR);
    const meta0 = loadMeta();
    port = await pickPort(meta0);
    migId = 'mig-' + Date.now().toString(36) + '-' + randHex(3);
    unit = unitNameFor(migId);
    unitFile = '/etc/systemd/system/' + unit;
    workDir = path.join(APPS_DIR, migId);
    siteDir = path.join(workDir, 'site');
    ensureDir(workDir);
    const tarFile = path.join(workDir, 'site.tar.gz');
    fs.writeFileSync(tarFile, data, { mode: 0o600 });

    // 1) 校验并安全解压
    let t0 = Date.now();
    const lr = await runCmd(tarBin, ['-tzf', tarFile], { timeout: 40000 });
    if (!lr.ok) throw httpError(400, '迁移包无法读取或已损坏：' + shortTail(lr.err || lr.out, 200));
    const entries = safeTarEntries(lr.out);
    if (!entries.length) throw httpError(400, '迁移包是空的');
    const vr = await runCmd(tarBin, ['-tvzf', tarFile], { timeout: 40000 });
    if (vr.ok && /^[lh]/m.test(String(vr.out || ''))) throw httpError(400, '迁移包包含符号链接/硬链接，已拒绝解压');
    ensureDir(siteDir);
    const ex = await runCmd(tarBin, ['-xzf', tarFile, '-C', siteDir, '--no-same-owner', '--no-same-permissions'], { timeout: 120000 });
    if (!ex.ok) throw httpError(400, '解压迁移包失败：' + shortTail(ex.err || ex.out, 300));
    const walked = await walkExtracted(siteDir);
    if (!walked.files) throw httpError(400, '迁移包里没有可用文件');
    addStep('extract', '校验并安全解压迁移包', true, `解压 ${walked.files} 个文件 / ${(walked.bytes / 1024 / 1024).toFixed(2)}MB（拒绝路径穿越与符号链接）`, Date.now() - t0);
    try { fs.rmSync(tarFile, { force: true }); } catch (_) {}

    // 2) 写 systemd 服务并启动
    t0 = Date.now();
    const execStart = `${nodeBin} ${staticScript} ${siteDir} ${port} 127.0.0.1`;
    fs.writeFileSync(unitFile, unitText({ name, port, siteDir, execStart }), { mode: 0o644 });
    await runCmd(systemctl, ['daemon-reload'], { timeout: 15000 });
    const en = await runCmd(systemctl, ['enable', '--now', unit], { timeout: 30000 });
    if (!en.ok) {
      const j = await journalLogs(unit, 40);
      throw new Error('启动迁移站点服务失败：' + shortTail((en.err || en.out || j), 400));
    }
    const up = await waitForPort(port, 18000);
    const active = await serviceActive(unit);
    if (!up || !active) {
      const j = await journalLogs(unit, 60);
      throw new Error(`服务未就绪（${active ? 'systemd 已 active 但端口未监听' : 'systemd 未 active'}）：${shortTail(j, 500)}`);
    }
    addStep('start', '创建 systemd 服务并启动', true, `${unit} 已运行，监听 127.0.0.1:${port}`, Date.now() - t0);

    // 3) 记录
    const meta2 = loadMeta();
    const record = {
      id: migId, name, kind: meta.kind || 'static', sourceKind: meta.sourceKind || 'migrated-static',
      sourceKey: cleanText(meta.sourceKey || '', 120), sourceNodeId: cleanText(meta.sourceNodeId || 'local', 80),
      sourceNodeName: cleanText(meta.sourceNodeName || '', 80), sourceSite: cleanText(meta.sourceSite || '', 120),
      sourceTypeLabel: cleanText(meta.sourceTypeLabel || '', 120),
      port, unit, service: unit, siteDir, workDir,
      archiveBytes: data.length, sha256: meta.sha256 || sha256(data), fileCount: walked.files, totalBytes: walked.bytes,
      createdAt: nowIso(), createdBy: (sess && sess.user) || '', durationMs: Date.now() - started,
    };
    meta2.migrations = (meta2.migrations || []).filter(m => m.id !== migId).concat([record]);
    saveMeta(meta2);
    return {
      ok: true, id: migId, name, port, unit, active: true, listening: true, durationMs: Date.now() - started,
      files: walked.files, totalBytes: walked.bytes, archiveBytes: data.length, steps,
      message: `「${name}」已迁移到本节点并启动（内部端口 ${port}）`,
    };
  } catch (e) {
    const msg = (e && e.status && e.message) ? e.message : ('整站迁移失败：' + ((e && e.message) || e));
    if (!steps.length || steps[steps.length - 1].ok !== false) addStep('error', '迁移中止', false, msg, Date.now() - started);
    let logs = '';
    if (unit) { try { logs = await journalLogs(unit, 50); } catch (_) {} }
    await cleanup();
    const status = e && e.status ? e.status : 500;
    return { ok: false, error: msg, status, steps, logs: shortTail(logs, 3000), durationMs: Date.now() - started };
  } finally {
    busy = false;
  }
}

async function overview() {
  const meta = loadMeta();
  const migrations = [];
  for (const m of (meta.migrations || [])) {
    const active = await serviceActive(m.unit || '');
    const listening = m.port ? await portListening(Number(m.port), 500) : false;
    migrations.push(Object.assign({}, m, { active, listening }));
  }
  migrations.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
  return { ok: true, migrations, limits: limitsInfo(), busy };
}

async function getLogs(id) {
  const meta = loadMeta();
  const m = (meta.migrations || []).find(x => x.id === String(id || ''));
  if (!m) throw httpError(404, '找不到这个迁移记录');
  const unit = m.unit || unitNameFor(m.id);
  const logs = await journalLogs(unit, 120);
  return { ok: true, id: m.id, name: m.name, unit, active: await serviceActive(unit), listening: m.port ? await portListening(Number(m.port), 500) : false, logs: logs || '（还没有日志输出）' };
}

async function remove(body) {
  const id = String((body && body.id) || '');
  if (!/^mig-[a-z0-9]+-[a-f0-9]+$/.test(id)) throw httpError(400, '迁移编号无效');
  if (String((body && body.confirm) || '').trim() !== '删除') throw httpError(400, '需要输入「删除」两个字确认，防止误删');
  const meta = loadMeta();
  const m = (meta.migrations || []).find(x => x.id === id);
  if (!m) throw httpError(404, '找不到这个迁移记录');
  const unit = m.unit || unitNameFor(id);
  const steps = [];
  const sr = await runCmd(config.SYSTEMCTL || 'systemctl', ['stop', unit], { timeout: 15000 });
  steps.push({ key: 'stop', label: '停止服务', ok: sr.ok, detail: shortTail(sr.err || sr.out, 300) });
  const dr = await runCmd(config.SYSTEMCTL || 'systemctl', ['disable', unit], { timeout: 15000 });
  steps.push({ key: 'disable', label: '取消开机自启', ok: dr.ok, detail: shortTail(dr.err || dr.out, 300) });
  try { fs.rmSync('/etc/systemd/system/' + unit, { force: true }); } catch (_) {}
  await runCmd(config.SYSTEMCTL || 'systemctl', ['daemon-reload'], { timeout: 10000 });
  const wd = path.resolve(String(m.workDir || ''));
  if (wd && wd.startsWith(path.resolve(APPS_DIR) + path.sep)) safeRm(wd);
  meta.migrations = (meta.migrations || []).filter(x => x.id !== id);
  saveMeta(meta);
  return { ok: true, id, name: m.name, port: m.port, unit, steps, message: `已停止并删除迁移站点「${m.name}」` };
}

module.exports = {
  BASE_DIR, APPS_DIR, PORT_MIN, PORT_MAX, MAX_ARCHIVE_BYTES, MAX_UNCOMPRESSED_BYTES, MAX_FILES,
  listSites, inspect, exportArchive, importArchive, overview, getLogs, remove, limitsInfo,
  encodeMeta, decodeMeta,
};