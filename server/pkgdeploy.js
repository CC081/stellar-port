'use strict';
// 星港中枢 · ZIP 包自动识别与一键部署
// 支持自动识别并部署：静态网站、已构建前端产物(dist/build)、Vite/React/Vue 前端源码构建、
// Node.js 后端、Flask / FastAPI、PHP 单入口。Docker Compose / Django / Next.js 等只识别不自动执行。
// 安全：限制上传 120MB / 解压 500MB / 5000 个文件，拒绝路径穿越与符号链接，部署目录全部在 data/pkgdeploy 下。
const fs = require('fs');
const os = require('os');
const path = require('path');
const net = require('net');
const http = require('http');
const crypto = require('crypto');
const config = require('./config');
const { run, httpError } = require('./util');

const BASE_DIR = path.join(config.DATA_DIR, 'pkgdeploy');
const UPLOAD_DIR = path.join(BASE_DIR, 'uploads');
const APPS_DIR = path.join(BASE_DIR, 'apps');
const META_FILE = path.join(BASE_DIR, 'deployments.json');
const MAX_UPLOAD = 120 * 1024 * 1024;
const MAX_EXTRACT_BYTES = 500 * 1024 * 1024;
const MAX_FILES = 5000;
const PORT_MIN = 17000;
const PORT_MAX = 17999;
const DEFAULT_PATH = '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin';
const JUNK_NAMES = new Set(['__MACOSX', '.DS_Store', 'Thumbs.db', '.git']);
const SUPPORTED_DESC = [
  { key: 'static', label: '静态网站 / HTML / 已构建 dist、build', auto: true },
  { key: 'frontend', label: 'Vite / React / Vue 前端源码（自动 npm install + build 后托管）', auto: true },
  { key: 'node', label: 'Node.js 后端（Express / Koa / Fastify / 原生 http，自动 npm install + systemd）', auto: true },
  { key: 'python', label: 'Python Flask / FastAPI（自动 venv + pip install）', auto: true },
  { key: 'php', label: 'PHP 单入口站点（服务器已装 php-cli 时）', auto: true },
];

let busy = false;
let envCache = null;
let envCacheAt = 0;
let envBusy = false;
const ENV_CACHE_FILE = path.join(BASE_DIR, 'env-cache.json');
const ENV_CACHE_TTL_MS = 20 * 60 * 1000; // 公测版 1.2.2：内存 + 落盘缓存 20 分钟，避免每次打开 ZIP 页都重新探测
const ENV_INSTALLERS = {
  unzip: { label: '解压 unzip', pkgs: ['unzip'] },
  php: { label: 'PHP CLI', pkgs: ['php-cli'] },
  node: { label: 'Node.js', pkgs: ['nodejs', 'npm'] },
  npm: { label: 'npm', pkgs: ['npm'] },
  git: { label: 'Git', pkgs: ['git'] },
  go: { label: 'Go 语言', pkgs: ['golang-go'] },
  java: { label: 'Java 运行环境', pkgs: ['default-jre-headless'] },
  ruby: { label: 'Ruby', pkgs: ['ruby'] },
  composer: { label: 'Composer', pkgs: ['php-cli', 'composer'] },
  gcc: { label: 'GCC 编译器', pkgs: ['gcc'] },
  make: { label: 'Make 构建工具', pkgs: ['make'] },
  sqlite3: { label: 'SQLite', pkgs: ['sqlite3'] },
  nginx: { label: 'Nginx', pkgs: ['nginx'] },
  'python-venv': { label: 'Python venv（虚拟环境）', special: 'venv' },
};

// v4.7.1：根据 ZIP 项目类型列出「当前包真正需要的运行环境」，供页面标出本包需要、区分未安装/已安装，并在部署前自动补装
function buildRequirements(type, env) {
  env = env || {};
  const list = [];
  const add = (id, label, ok, install, detail) => list.push({ id, label, ok: !!ok, required: true, install: ok ? '' : (install || ''), detail: detail || '' });
  if (!['static', 'node', 'frontend', 'python', 'php'].includes(type)) return list;
  add('unzip', '解压 unzip', !!(env.unzip && env.unzip.installed), 'unzip', (env.unzip && env.unzip.version) || '未安装');
  add('systemd', 'systemd 常驻服务', !!env.systemctl, '', env.systemctl ? '可用' : '不可用');
  if (type === 'static' || type === 'node' || type === 'frontend') {
    add('node', 'Node.js', !!(env.node && env.node.installed), 'node', (env.node && env.node.version) || '未安装');
  }
  if (type === 'node' || type === 'frontend') {
    const nodeOk = !!(env.node && env.node.installed);
    add('npm', 'npm', !!(env.npm && env.npm.installed), nodeOk ? 'npm' : 'node', (env.npm && env.npm.version) ? ('v' + env.npm.version) : '未安装');
  }
  if (type === 'python') {
    add('python', 'Python 3', !!(env.python && env.python.installed), '', (env.python && env.python.version) || '未安装');
    add('python-venv', 'Python venv（虚拟环境）', !!(env.python && env.python.installed && env.python.venv), 'python-venv', (env.python && env.python.venv) ? 'venv 可用' : 'venv 缺失');
  }
  if (type === 'php') add('php', 'PHP CLI', !!(env.php && env.php.installed), 'php', (env.php && env.php.version) || '未安装');
  return list;
}

function nowIso() { return new Date().toISOString(); }
function cleanText(s, max) { return String(s == null ? '' : s).replace(/[\x00-\x1f\x7f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max || 160); }
function safeName(s, fallback) {
  const t = cleanText(s, 60);
  return t || fallback || 'ZIP 部署应用';
}
function shortTail(s, n) {
  const t = String(s || '').trim();
  const max = n || 2000;
  return t.length > max ? '…' + t.slice(-max) : t;
}
function ensureDir(p) { fs.mkdirSync(p, { recursive: true, mode: 0o700 }); }
function randHex(n) { return crypto.randomBytes(n || 4).toString('hex'); }
function existsFile(p) { try { return fs.statSync(p).isFile(); } catch (_) { return false; } }
function existsDir(p) { try { return fs.statSync(p).isDirectory(); } catch (_) { return false; } }
function safeRm(p) { try { fs.rmSync(p, { recursive: true, force: true }); } catch (_) {} }

function binPath(name) {
  if (!name) return '';
  if (name.includes('/')) return existsFile(name) ? name : '';
  const dirs = ['/usr/local/sbin', '/usr/local/bin', '/usr/sbin', '/usr/bin', '/sbin', '/bin'];
  for (const d of dirs) { const p = path.join(d, name); if (existsFile(p)) return p; }
  return '';
}

function runCmd(cmd, args, opts) {
  opts = opts || {};
  return run(cmd, args, {
    timeout: opts.timeout || 60000,
    maxBuffer: 8 * 1024 * 1024,
    cwd: opts.cwd || '/',
    env: Object.assign({ PATH: DEFAULT_PATH, HOME: process.env.HOME || '/root', TERM: 'dumb' }, opts.env || {}),
  });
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
    sock.setTimeout(timeoutMs || 700);
    sock.once('connect', () => finish(true));
    sock.once('timeout', () => finish(false));
    sock.once('error', () => finish(false));
  });
}

const sleep = (ms) => new Promise(r => setTimeout(r, ms));
async function waitForPort(port, timeoutMs) {
  const end = Date.now() + (timeoutMs || 15000);
  while (Date.now() < end) {
    if (await portListening(port, 600)) return true;
    await sleep(450);
  }
  return false;
}

// ---------- 运行环境 ----------
// 公测版 1.2.2：快速探测（只 import venv/ensurepip，不真的创建临时虚拟环境，通常 0.1–0.5 秒）
// 之前每次都真实建 venv，主机要 4.6 秒、虚拟机要 5 秒，导致 ZIP 页首次打开很慢；真正部署 Python 时仍会完整建 venv 并自动补装 venv 包。
async function pythonVenvWorks(pyBin) {
  if (!pyBin) return false;
  try {
    const r = await runCmd(pyBin, ['-c', 'import venv, ensurepip; print("OK")'], { timeout: 4500 });
    return !!r.ok && /OK/.test(String(r.out || ''));
  } catch (_) { return false; }
}

function pythonCandidates() {
  const arr = [binPath('python3'), binPath('python3.14'), binPath('python3.13'), binPath('python3.12'), binPath('python3.11'), binPath('python3.10')].filter(Boolean);
  return [...new Set(arr)];
}
async function findWorkingPython() {
  for (const p of pythonCandidates()) {
    if (await pythonVenvWorks(p)) return p;
  }
  return '';
}
async function ensurePythonVenv() {
  let working = await findWorkingPython();
  if (working) return { ok: true, installed: false, bin: working, message: 'python3-venv 可用' };
  const apt = binPath('apt-get');
  if (!apt) return { ok: false, error: '缺少 python3-venv，而且服务器没有 apt-get' };
  const logs = [];
  await runCmd(apt, ['update'], { timeout: 100000 });
  // 某些 Ubuntu 26.04 预发布机器默认 python3 是 3.14 但 apt 源里只有 3.12 的 venv 包，因此逐个尝试并重新挑选可用解释器
  const pkgs = ['python3-venv'];
  for (const p of pythonCandidates()) {
    const vr = await runCmd(p, ['-c', 'import sys;print("python%d.%d-venv" % (sys.version_info.major, sys.version_info.minor))'], { timeout: 4000 });
    const pkg = String(vr.out || '').trim();
    if (/^python\d+\.\d+-venv$/.test(pkg) && !pkgs.includes(pkg)) pkgs.push(pkg);
  }
  const tried = [];
  for (const pkg of pkgs) {
    const r = await runCmd(apt, ['install', '-y', '--no-install-recommends', pkg], { timeout: 200000, env: { DEBIAN_FRONTEND: 'noninteractive' } });
    tried.push(`${pkg}: ${shortTail(((r.err || '') + ' ' + (r.out || '')).trim(), 260)}`);
    logs.push(`apt install ${pkg} rc=${r.code}: ${shortTail((r.out || '') + '\n' + (r.err || ''), 400)}`);
    working = await findWorkingPython();
    if (working) return { ok: true, installed: true, bin: working, message: `已自动安装 ${pkg}（使用 ${working}）`, log: logs.join('\n') };
  }
  return { ok: false, error: shortTail(tried.join('；') || '未找到可安装的 python3-venv 包', 500), log: logs.join('\n') };
}

function loadDiskEnvCache() {
  try {
    const j = JSON.parse(fs.readFileSync(ENV_CACHE_FILE, 'utf8'));
    if (j && j.at && Date.now() - Number(j.at) < ENV_CACHE_TTL_MS && j.env) return { at: Number(j.at), env: j.env };
  } catch (_) {}
  return null;
}
function saveDiskEnvCache(env) {
  try {
    ensureDir(BASE_DIR);
    const tmp = ENV_CACHE_FILE + '.tmp-' + process.pid;
    fs.writeFileSync(tmp, JSON.stringify({ at: Date.now(), env }, null, 2) + '\n', { mode: 0o600 });
    fs.renameSync(tmp, ENV_CACHE_FILE);
  } catch (_) {}
}
function clearEnvCache() {
  envCache = null; envCacheAt = 0;
  try { fs.rmSync(ENV_CACHE_FILE, { force: true }); } catch (_) {}
}

async function envInfo(force) {
  if (!force) {
    if (envCache && Date.now() - envCacheAt < ENV_CACHE_TTL_MS) return envCache;
    const disk = loadDiskEnvCache();
    if (disk) { envCache = disk.env; envCacheAt = disk.at; return envCache; }
  }
  const workingPy = await findWorkingPython();
  const pyDefault = binPath('python3');
  const pyUse = workingPy || pyDefault;
  const v = (r) => String(((r && (r.out || '')) || (r && r.err) || '')).split('\n')[0].trim().slice(0, 100);
  const probe = (name, args, timeout) => {
    const bin = binPath(name);
    if (!bin) return Promise.resolve({ installed: false, bin: '', version: '' });
    return runCmd(bin, args, { timeout: timeout || 3000 }).then(r => ({ installed: true, bin, version: v(r) }), () => ({ installed: true, bin, version: '' }));
  };
  const [nodeV, npmV, pyV, phpV, dockerV, unzipV, gitV, goV, javaV, rubyV, composerV, gccV, makeV, sqliteV, nginxV] = await Promise.all([
    binPath('node') ? runCmd(binPath('node'), ['-v'], { timeout: 3000 }) : Promise.resolve({ ok: false, out: '' }),
    binPath('npm') ? runCmd(binPath('npm'), ['-v'], { timeout: 5000 }) : Promise.resolve({ ok: false, out: '' }),
    pyUse ? runCmd(pyUse, ['--version'], { timeout: 3000 }) : Promise.resolve({ ok: false, out: '', err: '' }),
    binPath('php') ? runCmd(binPath('php'), ['-v'], { timeout: 3000 }) : Promise.resolve({ ok: false }),
    binPath('docker') ? runCmd(binPath('docker'), ['--version'], { timeout: 3000 }) : Promise.resolve({ ok: false }),
    binPath('unzip') ? runCmd(binPath('unzip'), ['-v'], { timeout: 3000 }) : Promise.resolve({ ok: false }),
    probe('git', ['--version']),
    probe('go', ['version']),
    probe('java', ['-version']),
    probe('ruby', ['--version']),
    probe('composer', ['--version']),
    probe('gcc', ['--version']),
    probe('make', ['--version']),
    probe('sqlite3', ['--version']),
    probe('nginx', ['-v']),
  ]);
  const firstLine = (r) => String((r && (r.out || r.err)) || '').split('\n')[0].trim().slice(0, 100);
  envCache = {
    systemctl: !!binPath('systemctl'),
    unzip: { installed: !!binPath('unzip'), bin: binPath('unzip'), version: firstLine(unzipV) },
    node: { installed: !!binPath('node'), bin: binPath('node'), version: nodeV.ok ? String(nodeV.out).trim() : '' },
    npm: { installed: !!binPath('npm'), bin: binPath('npm'), version: npmV.ok ? String(npmV.out).trim() : '' },
    python: { installed: !!pyDefault, bin: pyUse || '', defaultBin: pyDefault || '', version: firstLine(pyV), venv: !!workingPy, venvBin: workingPy || '' },
    php: { installed: !!binPath('php'), bin: binPath('php'), version: firstLine(phpV) },
    docker: { installed: !!binPath('docker'), bin: binPath('docker'), version: firstLine(dockerV) },
    git: gitV,
    go: goV,
    java: Object.assign({}, javaV, { version: (javaV.version || '').replace(/^openjdk version\s*/i, 'OpenJDK ') }),
    ruby: rubyV,
    composer: composerV,
    gcc: gccV,
    make: makeV,
    sqlite3: sqliteV,
    nginx: Object.assign({}, nginxV, { version: (nginxV.version || '').replace(/^nginx version:\s*/i, 'nginx ') }),
    limits: { uploadMB: Math.round(MAX_UPLOAD / 1024 / 1024), extractMB: Math.round(MAX_EXTRACT_BYTES / 1024 / 1024), files: MAX_FILES, portRange: [PORT_MIN, PORT_MAX] },
    supported: SUPPORTED_DESC,
    installable: Object.keys(ENV_INSTALLERS),
    cachedAt: new Date().toISOString(),
  };
  envCacheAt = Date.now();
  saveDiskEnvCache(envCache);
  return envCache;
}

// 公测版 1.2.2：一键补装缺失运行环境（仅限白名单里的系统包，固定使用 apt-get，不接受任意包名）
async function installEnv(body) {
  const id = String((body && body.id) || '');
  const item = ENV_INSTALLERS[id];
  if (!item) throw httpError(400, '不支持自动安装这个组件；目前只支持：' + Object.keys(ENV_INSTALLERS).join('、'));
  if (id === 'python-venv') {
    if (envBusy) throw httpError(409, '已有一个环境安装任务在进行，请稍候');
    envBusy = true;
    try {
      const r = await ensurePythonVenv();
      const env = await envInfo(true);
      return { ok: !!r.ok, id, label: item.label, message: r.ok ? (r.message || 'python3-venv 已就绪') : (r.error || '安装失败'), log: r.log || '', env };
    } finally { envBusy = false; }
  }
  const apt = binPath('apt-get');
  if (!apt) throw httpError(400, '服务器没有 apt-get，无法自动安装，请用系统包管理器手动安装：' + item.pkgs.join(' '));
  if (envBusy) throw httpError(409, '已有一个环境安装任务在进行，请稍候');
  envBusy = true;
  const started = Date.now();
  try {
    const up = await runCmd(apt, ['update'], { timeout: 120000, env: { DEBIAN_FRONTEND: 'noninteractive' } });
    const ins = await runCmd(apt, ['install', '-y', '--no-install-recommends'].concat(item.pkgs), { timeout: 280000, env: { DEBIAN_FRONTEND: 'noninteractive' } });
    const env = await envInfo(true);
    const log = shortTail([(up.out || '') + '\n' + (up.err || ''), (ins.out || '') + '\n' + (ins.err || '')].join('\n---\n').trim(), 3000);
    return {
      ok: !!ins.ok, id, label: item.label, packages: item.pkgs, durationMs: Date.now() - started,
      message: ins.ok ? `已安装 ${item.label}（${item.pkgs.join('、')}）` : `安装 ${item.label} 失败：${shortTail((ins.err || ins.out || 'apt-get 返回失败'), 300)}`,
      log, env,
    };
  } finally { envBusy = false; }
}

// ---------- 元数据 ----------
function loadMeta() {
  try {
    const j = JSON.parse(fs.readFileSync(META_FILE, 'utf8'));
    if (Array.isArray(j)) return { deployments: j };
    if (j && Array.isArray(j.deployments)) return j;
  } catch (_) {}
  return { deployments: [] };
}
function saveMeta(m) {
  ensureDir(BASE_DIR);
  const tmp = META_FILE + '.tmp-' + process.pid;
  fs.writeFileSync(tmp, JSON.stringify(m, null, 2) + '\n', { mode: 0o600 });
  fs.renameSync(tmp, META_FILE);
}

function cleanupOldUploads() {
  try {
    ensureDir(UPLOAD_DIR);
    for (const name of fs.readdirSync(UPLOAD_DIR)) {
      const p = path.join(UPLOAD_DIR, name);
      try { const st = fs.statSync(p); if (Date.now() - st.mtimeMs > 24 * 3600 * 1000) safeRm(p); } catch (_) {}
    }
  } catch (_) {}
}

// ---------- 压缩包安全检查与解压 ----------
async function ensureUnzip() {
  if (binPath('unzip')) return binPath('unzip');
  const apt = binPath('apt-get');
  if (!apt) throw httpError(400, '服务器未安装 unzip，也没有 apt-get，无法解压 ZIP');
  await runCmd(apt, ['update'], { timeout: 90000 });
  const r = await runCmd(apt, ['install', '-y', '--no-install-recommends', 'unzip'], { timeout: 120000, env: { DEBIAN_FRONTEND: 'noninteractive' } });
  const bin = binPath('unzip');
  if (!r.ok || !bin) throw httpError(500, '自动安装 unzip 失败，请先在服务器终端执行：sudo apt-get install -y unzip');
  return bin;
}

function safeZipEntries(stdout) {
  const list = String(stdout || '').split('\n').map(s => s.replace(/\r$/, '')).filter(Boolean);
  for (const name of list) {
    const norm = name.replace(/\\/g, '/');
    if (!norm || norm.startsWith('/') || /^[A-Za-z]:/.test(norm)) throw httpError(400, '压缩包包含绝对路径条目，已拒绝：' + name.slice(0, 120));
    const segs = norm.split('/');
    if (segs.some(s => s === '..')) throw httpError(400, '压缩包包含 .. 路径穿越条目，已拒绝：' + name.slice(0, 120));
    if (/\0/.test(norm)) throw httpError(400, '压缩包包含非法文件名');
  }
  return list;
}

function walkExtracted(root) {
  let files = 0, total = 0;
  const stack = [root];
  while (stack.length) {
    const dir = stack.pop();
    let ents = [];
    try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch (_) { continue; }
    for (const e of ents) {
      if (JUNK_NAMES.has(e.name)) continue;
      const p = path.join(dir, e.name);
      let st;
      try { st = fs.lstatSync(p); } catch (_) { continue; }
      if (st.isSymbolicLink()) throw httpError(400, '压缩包内包含符号链接（可能是恶意链接），已拒绝部署');
      if (st.isDirectory()) stack.push(p);
      else if (st.isFile()) {
        files += 1; total += st.size;
        if (files > MAX_FILES) throw httpError(400, `压缩包解压后文件数超过上限（最多 ${MAX_FILES} 个）`);
        if (total > MAX_EXTRACT_BYTES) throw httpError(400, `压缩包解压后体积超过上限（最多 ${Math.round(MAX_EXTRACT_BYTES / 1024 / 1024)}MB）`);
      }
    }
  }
  return { files, total };
}

function chooseProjectRoot(extractDir) {
  let cur = extractDir;
  let prefix = '';
  for (let depth = 0; depth < 3; depth++) {
    let ents = [];
    try { ents = fs.readdirSync(cur, { withFileTypes: true }).filter(e => !JUNK_NAMES.has(e.name)); } catch (_) { break; }
    if (ents.length === 1 && ents[0].isDirectory()) {
      const only = path.join(cur, ents[0].name);
      cur = only;
      prefix = prefix ? prefix + '/' + ents[0].name : ents[0].name;
    } else break;
  }
  return { root: cur, rel: prefix };
}

function readSmall(file, maxBytes) {
  try {
    const st = fs.statSync(file);
    if (!st.isFile()) return '';
    const len = Math.min(st.size, maxBytes || 300 * 1024);
    const fd = fs.openSync(file, 'r');
    try { const buf = Buffer.alloc(len); fs.readSync(fd, buf, 0, len, 0); return buf.toString('utf8'); } finally { fs.closeSync(fd); }
  } catch (_) { return ''; }
}

function parseJsonFile(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (_) { return null; }
}

function findPrebuilt(root, namesLower) {
  for (const d of ['dist', 'build', 'out']) {
    if (existsFile(path.join(root, d, 'index.html'))) return d;
  }
  return '';
}

function suggestDisplayName(filename, pkg, rootDir) {
  let base = String(filename || '').replace(/\.zip$/i, '').trim();
  base = base.replace(/[-_.](main|master|release|latest)$/i, '').replace(/[-_.]v?\d+(?:\.\d+){1,3}$/i, '');
  if (pkg && pkg.name) {
    const n = String(pkg.name).replace(/^@[^/]+\//, '').trim();
    if (n && n.length <= 40) return cleanText(n, 40);
  }
  if (base) return cleanText(base, 40) || 'ZIP 部署应用';
  const rd = path.basename(rootDir || '');
  if (rd && rd !== 'src' && rd !== 'extract') return cleanText(rd, 40);
  return 'ZIP 部署应用';
}

// ---------- 项目类型识别 ----------
function detectProject(root, filename, env) {
  const names = fs.readdirSync(root);
  const lower = new Set(names.map(n => n.toLowerCase()));
  const hasFile = (n) => names.includes(n);
  const warnings = [];
  const clues = [];
  const pkg = hasFile('package.json') ? parseJsonFile(path.join(root, 'package.json')) : null;
  const suggestedName = suggestDisplayName(filename, pkg, root);
  let type = '', typeLabel = '', supported = false, reason = '', summary = '', runtimeLabel = '', entry = '', plan = [];
  const details = {};

  const baseWarn = '部署会以服务器权限在 systemd 服务中运行包内代码，请只部署你信任的来源（如官方 GitHub 仓库）。';
  const composeFile = ['docker-compose.yml', 'docker-compose.yaml', 'compose.yml', 'compose.yaml'].find(n => lower.has(n));
  const pyMain = ['app.py', 'main.py', 'server.py', 'application.py', 'wsgi.py'].find(n => hasFile(n));
  let pyCode = '';
  if (pyMain) pyCode = readSmall(path.join(root, pyMain), 400 * 1024);
  let fastApiVar = '', flaskVar = '';
  if (pyCode) {
    const fm = pyCode.match(/([A-Za-z_]\w*)\s*=\s*FastAPI\s*\(/); if (fm) fastApiVar = fm[1];
    const flm = pyCode.match(/([A-Za-z_]\w*)\s*=\s*Flask\s*\(/); if (flm) flaskVar = flm[1];
  }
  const hasPyReq = hasFile('requirements.txt');
  const hasIndexPhp = hasFile('index.php');
  const prebuilt = findPrebuilt(root, lower);
  const hasRootIndex = hasFile('index.html');
  const rootHtmlFiles = names.filter(n => /\.(html?|xhtml)$/i.test(n));

  const pkgScripts = (pkg && pkg.scripts && typeof pkg.scripts === 'object') ? pkg.scripts : {};
  const deps = new Set(pkg && pkg.dependencies ? Object.keys(pkg.dependencies).map(x => x.toLowerCase()) : []);
  const devDeps = new Set(pkg && pkg.devDependencies ? Object.keys(pkg.devDependencies).map(x => x.toLowerCase()) : []);
  const allDeps = new Set([...deps, ...devDeps]);
  const buildScript = String(pkgScripts.build || '');
  const startScript = String(pkgScripts.start || '');
  const serverEntry = ['server.js', 'app.js', 'index.js', 'main.js', 'server.mjs', 'app.mjs', 'main.mjs'].find(n => hasFile(n)) || '';
  let mainEntry = '';
  if (pkg && pkg.main) {
    const m = String(pkg.main).replace(/^\.\//, '');
    if (existsFile(path.join(root, m))) mainEntry = m;
  }
  const webFramework = ['express', 'koa', 'fastify', 'hapi', '@hapi/hapi', 'hono', 'restify', 'socket.io'].some(d => allDeps.has(d));
  const isNext = allDeps.has('next') || allDeps.has('nuxt') || allDeps.has('nuxt3');
  const isNest = allDeps.has('@nestjs/core');
  const isDjango = hasFile('manage.py') && !fastApiVar && !flaskVar;

  if (composeFile) {
    type = 'compose'; typeLabel = 'Docker Compose'; supported = false;
    reason = `检测到 ${composeFile}：可以识别为 Docker Compose 项目，但 公测版 1.2.2 不会自动执行 docker compose（端口、数据卷、环境变量和数据库依赖因项目而异，自动启动容易冲突）。可到「Docker」页或终端手动部署。`;
    summary = 'Docker Compose 项目（仅识别）';
    clues.push(composeFile);
  } else if (pkg) {
    clues.push('package.json');
    if (buildScript) clues.push('scripts.build: ' + cleanText(buildScript, 80));
    if (startScript) clues.push('scripts.start: ' + cleanText(startScript, 80));
    if (isNext) {
      type = 'next'; typeLabel = 'Next.js / Nuxt'; supported = false;
      reason = '检测到 Next.js / Nuxt 全栈项目：需要专门的构建与常驻启动配置，公测版 1.2.2 暂不支持自动部署；可到终端手动 npm install && npm run build 后配置进程。';
      summary = 'Next.js / Nuxt 项目（仅识别）';
    } else if (isNest) {
      type = 'nest'; typeLabel = 'NestJS'; supported = false;
      reason = '检测到 NestJS 项目：需要先编译 TypeScript 再启动，公测版 1.2.2 暂不支持自动部署；可到终端手动构建。';
      summary = 'NestJS 项目（仅识别）';
    } else if (webFramework || (startScript && serverEntry && !buildScript) || (startScript && serverEntry && webFramework)) {
      type = 'node'; typeLabel = 'Node.js 后端'; supported = !!env.systemctl;
      runtimeLabel = `Node ${env.node?.version || ''} / npm ${env.npm?.version || ''}`.trim();
      entry = mainEntry || serverEntry || 'npm start';
      details.startMode = (startScript && !mainEntry) || (startScript && serverEntry) ? 'npm-start' : 'node-entry';
      details.entry = mainEntry || serverEntry || '';
      details.startScript = startScript;
      const code = readSmall(path.join(root, mainEntry || serverEntry || 'server.js'), 300 * 1024);
      const usesPortEnv = /process\.env\.PORT|import\.meta\.env\.PORT|Deno\.env\.get\(['"]PORT/i.test(code);
      const hardPort = /\.listen\s*\(\s*(\d{2,5})\b/.exec(code);
      if (!usesPortEnv) warnings.push(`入口代码里没有发现 process.env.PORT${hardPort ? `（代码里写了 .listen(${hardPort[1]})）` : ''}：应用可能写死端口而不监听系统分配的端口，部署后若启动失败请把监听端口改成 process.env.PORT 或 0.0.0.0 以外的 127.0.0.1:process.env.PORT。`);
      if (buildScript) warnings.push('项目同时包含 build 脚本，公测版 1.2.2 的 Node 模式只执行 npm install --omit=dev 后 npm start，不会先 build；若启动报缺编译产物请改用前端/手动方式。');
      plan = ['安全解压并复制到独立应用目录', 'npm install --omit=dev', `启动服务：${details.startMode === 'npm-start' ? 'npm start' : 'node ' + details.entry}`, '接入面板访问网关'];
      summary = `Node.js 后端（入口 ${entry}）`;
      if (!supported) reason = '服务器没有 systemd（systemctl），无法常驻托管。';
    } else if (prebuilt && !startScript) {
      type = 'static'; typeLabel = '静态网站（已构建）'; supported = !!env.systemctl;
      runtimeLabel = 'Node 静态托管';
      entry = prebuilt + '/index.html'; details.staticDir = prebuilt;
      warnings.push(`检测到已构建好的 ${prebuilt}/index.html，将直接作为静态站托管，跳过 npm install / build。`);
      plan = ['安全解压并复制到独立应用目录', `直接托管 ${prebuilt}/ 静态产物`, '启动静态托管服务并接入面板访问网关'];
      summary = `静态网站（使用现成 ${prebuilt}/ 构建产物）`;
      if (!supported) reason = '服务器没有 systemd（systemctl），无法常驻托管。';
    } else if (buildScript) {
      type = 'frontend'; typeLabel = '前端工程（自动构建）'; supported = !!env.systemctl;
      runtimeLabel = `Node ${env.node?.version || ''} / npm ${env.npm?.version || ''}`.trim();
      entry = buildScript;
      details.buildScript = buildScript;
      details.outputGuess = (allDeps.has('react-scripts') || /react-scripts/.test(buildScript)) ? 'build' : 'dist';
      warnings.push('会自动执行 npm install 与 npm run build，再托管 dist/build/out 里的 index.html；依赖下载视网络与项目大小可能需要 1–3 分钟。');
      if (allDeps.has('next') || allDeps.has('nuxt')) warnings.push('注意：Next/Nuxt 不在自动构建支持范围。');
      plan = ['安全解压并复制到独立应用目录', 'npm install（含开发依赖）', `npm run build（${cleanText(buildScript, 60)}）`, '托管构建产物并接入面板访问网关'];
      summary = `前端工程（npm run build → 静态托管）`;
      if (!supported) reason = '服务器没有 systemd（systemctl），无法常驻托管。';
    } else if (prebuilt) {
      type = 'static'; typeLabel = '静态网站（已构建）'; supported = !!env.systemctl;
      runtimeLabel = 'Node 静态托管';
      entry = prebuilt + '/index.html'; details.staticDir = prebuilt;
      plan = ['安全解压并复制到独立应用目录', `直接托管 ${prebuilt}/ 静态产物`, '启动静态托管服务并接入面板访问网关'];
      summary = `静态网站（使用现成 ${prebuilt}/ 构建产物）`;
      if (!supported) reason = '服务器没有 systemd（systemctl），无法常驻托管。';
    } else if (startScript) {
      type = 'node'; typeLabel = 'Node.js 后端'; supported = !!env.systemctl;
      runtimeLabel = `Node ${env.node?.version || ''} / npm ${env.npm?.version || ''}`.trim();
      entry = 'npm start'; details.startMode = 'npm-start'; details.startScript = startScript;
      warnings.push('入口代码里没有发现 process.env.PORT：若启动后没有监听系统分配端口，请把代码里的监听端口改成 process.env.PORT。');
      plan = ['安全解压并复制到独立应用目录', 'npm install --omit=dev', '启动服务：npm start', '接入面板访问网关'];
      summary = 'Node.js 后端（npm start）';
      if (!supported) reason = '服务器没有 systemd（systemctl），无法常驻托管。';
    } else if (mainEntry) {
      type = 'node'; typeLabel = 'Node.js 后端'; supported = !!env.systemctl;
      runtimeLabel = `Node ${env.node?.version || ''}`.trim();
      entry = mainEntry; details.startMode = 'node-entry'; details.entry = mainEntry;
      warnings.push('入口代码里没有发现 process.env.PORT：若启动后没有监听系统分配端口，请把代码里的监听端口改成 process.env.PORT。');
      plan = ['安全解压并复制到独立应用目录', 'npm install --omit=dev（如有依赖）', `启动服务：node ${mainEntry}`, '接入面板访问网关'];
      summary = `Node.js 后端（node ${mainEntry}）`;
      if (!supported) reason = '服务器没有 systemd（systemctl），无法常驻托管。';
    } else {
      type = 'unknown'; typeLabel = '未知项目'; supported = false;
      reason = '检测到 package.json，但里面没有可用的 start / build 脚本，也没有识别到 server.js / app.js / index.js 入口。';
      summary = 'package.json 项目（无法自动识别入口）';
    }
  } else if (pyMain && (fastApiVar || flaskVar) && hasPyReq) {
    clues.push(pyMain);
    if (fastApiVar) clues.push('FastAPI 变量: ' + fastApiVar);
    if (flaskVar) clues.push('Flask 变量: ' + flaskVar);
    runtimeLabel = `Python ${env.python?.version || ''}`.trim();
    entry = pyMain;
    type = 'python';
    if (fastApiVar) {
      typeLabel = 'Python FastAPI';
      details.pythonMode = 'fastapi'; details.module = path.basename(pyMain, '.py'); details.appVar = fastApiVar;
      plan = ['安全解压并复制到独立应用目录', 'python3 -m venv venv', 'pip install -r requirements.txt（FastAPI 会补装 uvicorn）', `启动：uvicorn ${details.module}:${fastApiVar}`, '接入面板访问网关'];
      summary = `FastAPI 项目（${details.module}:${fastApiVar}）`;
    } else {
      typeLabel = 'Python Flask';
      details.pythonMode = 'flask'; details.module = path.basename(pyMain, '.py'); details.appVar = flaskVar;
      plan = ['安全解压并复制到独立应用目录', 'python3 -m venv venv', 'pip install -r requirements.txt', `启动：flask --app ${details.module}:${flaskVar} run`, '接入面板访问网关'];
      summary = `Flask 项目（${details.module}:${flaskVar}）`;
      warnings.push('Flask 默认使用内置开发服务器，仅适合个人/测试用途；公开访问请后续改用 gunicorn/waitress。');
    }
    supported = !!(env.systemctl && env.python && env.python.installed);
    if (!supported) reason = !env.systemctl ? '服务器没有 systemd（systemctl），无法常驻托管。' : '服务器缺少 python3，请先安装 python3 后再试。';
  } else if (isDjango) {
    type = 'django'; typeLabel = 'Django'; supported = false;
    reason = '检测到 Django（manage.py）：需要数据库迁移、静态文件与 WSGI 配置，公测版 1.2.2 暂不支持自动部署。';
    summary = 'Django 项目（仅识别）'; clues.push('manage.py');
  } else if (hasIndexPhp) {
    type = 'php'; typeLabel = 'PHP 站点'; supported = !!env.systemctl;
    runtimeLabel = env.php && env.php.installed ? (env.php.version || 'PHP') : 'PHP 未安装（部署前自动补装）';
    entry = 'index.php'; details.phpMode = 'builtin';
    if (!supported) reason = '服务器没有 systemd（systemctl），无法常驻托管。';
    if (hasFile('.htaccess')) warnings.push('检测到 .htaccess：PHP 内置服务器不会读取 Apache 重写规则，伪静态/自定义路由可能异常。');
    plan = ['安全解压并复制到独立应用目录', '检查 php 命令', `启动：php -S 127.0.0.1:<自动端口> -t 应用目录`, '接入面板访问网关'];
    summary = 'PHP 单入口站点（PHP 内置服务器）';
    clues.push('index.php');
  } else if (existsFile(path.join(root, 'composer.json'))) {
    type = 'composer'; typeLabel = 'PHP Composer 项目'; supported = false;
    reason = '检测到 composer.json 但没有根目录 index.php：Composer/Laravel 项目通常需要 Nginx/PHP-FPM 与数据库配置，公测版 1.2.2 暂不支持自动部署。';
    summary = 'PHP Composer 项目（仅识别）'; clues.push('composer.json');
  } else if (hasRootIndex || rootHtmlFiles.length || prebuilt) {
    type = 'static'; typeLabel = '静态网站'; supported = !!env.systemctl;
    runtimeLabel = 'Node 静态托管';
    entry = prebuilt ? prebuilt + '/index.html' : (hasRootIndex ? 'index.html' : rootHtmlFiles[0]);
    details.staticDir = prebuilt || '.';
    if (!hasRootIndex && prebuilt) warnings.push(`根目录没有 index.html，将使用 ${prebuilt}/index.html 作为首页。`);
    if (!hasRootIndex && !prebuilt) warnings.push('根目录没有 index.html，打开后可能显示 404；请确认压缩包内是否有首页文件。');
    plan = ['安全解压并复制到独立应用目录', '启动 Node 静态托管服务（支持 SPA 路由兜底）', '接入面板访问网关'];
    summary = prebuilt ? `静态网站（${prebuilt}/index.html）` : '静态网站（index.html）';
    clues.push(prebuilt ? prebuilt + '/index.html' : (hasRootIndex ? 'index.html' : rootHtmlFiles[0]));
    if (!supported) reason = '服务器没有 systemd（systemctl），无法常驻托管。';
  } else {
    type = 'unknown'; typeLabel = '未识别'; supported = false;
    reason = '没识别到可自动部署的项目类型。目前支持：静态 HTML、已构建的 dist/build、Vite/React/Vue 前端源码、Node.js 后端、Flask/FastAPI、PHP 单入口。';
    summary = '未识别出可自动部署的项目';
  }

  if (hasFile('.env.example') || hasFile('.env.sample') || hasFile('.env.template')) {
    warnings.push('检测到 .env.example / .env.sample：应用可能需要环境变量或数据库配置，一键部署不会自动填写；缺失时请查看部署日志，再在应用目录里配置 .env 后重启服务。');
  }
  const requirements = buildRequirements(type, env);
  if (supported) {
    const missingReq = requirements.filter(r => r.required && !r.ok);
    const autoOnes = missingReq.filter(r => r.install);
    const manualOnes = missingReq.filter(r => !r.install);
    if (autoOnes.length) warnings.push(`当前 ZIP 所需运行环境缺少：${autoOnes.map(r => r.label).join('、')}。一键部署时会先在目标节点自动安装（约 10–60 秒），也可以现在就在页面「未安装」框里提前点安装。`);
    if (manualOnes.length) warnings.push(`服务器缺少无法自动安装的运行环境：${manualOnes.map(r => r.label).join('、')}，请先在目标节点手动处理。`);
  }
  const allWarnings = [baseWarn].concat(warnings);
  return {
    type, typeLabel, supported, reason, summary, runtimeLabel, entry,
    suggestedName, plan, warnings: allWarnings, clues,
    requirements, details,
  };
}

// ---------- 分析上传 ----------
async function analyzeBuffer(buf, rawFilename, user) {
  try {
    ensureDir(BASE_DIR); ensureDir(UPLOAD_DIR); ensureDir(APPS_DIR);
    cleanupOldUploads();
  } catch (e) { throw httpError(500, '无法创建部署数据目录：' + (e.message || e)); }
  if (!Buffer.isBuffer(buf) || !buf.length) throw httpError(400, '上传内容为空，请选择一个 ZIP 文件');
  if (buf.length > MAX_UPLOAD) throw httpError(413, `ZIP 文件太大（上限 ${Math.round(MAX_UPLOAD / 1024 / 1024)}MB）`);
  if (buf[0] !== 0x50 || buf[1] !== 0x4b) throw httpError(400, '这不是有效的 ZIP 文件（请确认上传的是 .zip 压缩包）');
  const filename = cleanText(path.basename(String(rawFilename || 'package.zip')), 120) || 'package.zip';
  if (!/\.zip$/i.test(filename)) throw httpError(400, '只支持 .zip 压缩包');
  const env = await envInfo();
  const unzip = await ensureUnzip();
  const uploadId = 'u-' + Date.now().toString(36) + '-' + randHex(4);
  const dir = path.join(UPLOAD_DIR, uploadId);
  const zipPath = path.join(dir, 'package.zip');
  const extractDir = path.join(dir, 'src');
  try {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(zipPath, buf, { mode: 0o600 });
    const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
    const listRes = await runCmd(unzip, ['-Z1', zipPath], { timeout: 30000 });
    if (!listRes.ok) throw httpError(400, 'ZIP 无法读取或已损坏：' + shortTail(listRes.err || listRes.out, 200));
    const entries = safeZipEntries(listRes.out);
    if (!entries.length) throw httpError(400, 'ZIP 是空的');
    // 解压前先用 zipinfo 模式检查符号链接条目（lrwxrwxrwx），避免恶意链接在解压时被利用
    const infoRes = await runCmd(unzip, ['-Z', zipPath], { timeout: 30000 });
    if (infoRes.ok && /^l[rwx-]{9}/m.test(String(infoRes.out || ''))) {
      throw httpError(400, '压缩包内包含符号链接（可能是恶意链接），已拒绝解压部署');
    }
    const lres = await runCmd(unzip, ['-l', zipPath], { timeout: 30000 });
    let uncompressed = 0;
    for (const line of String(lres.out || '').split('\n')) {
      const m = /^\s*(\d+)\s+\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}\s+/.exec(line);
      if (m) uncompressed += Number(m[1]) || 0;
    }
    if (uncompressed > MAX_EXTRACT_BYTES) throw httpError(400, `ZIP 解压后约 ${Math.round(uncompressed / 1024 / 1024)}MB，超过上限 ${Math.round(MAX_EXTRACT_BYTES / 1024 / 1024)}MB`);
    fs.mkdirSync(extractDir, { recursive: true, mode: 0o700 });
    const ex = await runCmd(unzip, ['-qq', '-o', zipPath, '-d', extractDir], { timeout: 90000 });
    if (!ex.ok) throw httpError(400, '解压 ZIP 失败（可能加密或损坏）：' + shortTail(ex.err || ex.out, 240));
    const walked = walkExtracted(extractDir);
    if (!walked.files) throw httpError(400, 'ZIP 里没有可用文件');
    const proj = chooseProjectRoot(extractDir);
    const report = detectProject(proj.root, filename, env);
    const top = fs.readdirSync(proj.root, { withFileTypes: true }).filter(e => !JUNK_NAMES.has(e.name)).slice(0, 24).map(e => {
      let size = 0;
      if (e.isFile()) { try { size = fs.statSync(path.join(proj.root, e.name)).size; } catch (_) {} }
      return { name: e.name, dir: e.isDirectory(), size };
    });
    const analysis = Object.assign({
      uploadId, filename, size: buf.length, sha256, createdAt: nowIso(), user: user || '',
      projectRootRel: proj.rel, totalFiles: walked.files, totalBytes: walked.total,
      previewFiles: top, rootLabel: proj.rel || '压缩包根目录',
    }, report);
    fs.writeFileSync(path.join(dir, 'analysis.json'), JSON.stringify(analysis, null, 2) + '\n', { mode: 0o600 });
    try { fs.chmodSync(dir, 0o700); } catch (_) {}
    return Object.assign({ ok: true }, analysis);
  } catch (e) {
    safeRm(dir);
    if (e && e.status) throw e;
    throw httpError(500, '分析 ZIP 失败：' + (e.message || e));
  }
}

function loadAnalysis(uploadId) {
  const id = String(uploadId || '');
  if (!/^u-[a-z0-9]+-[a-f0-9]+$/.test(id)) throw httpError(400, '上传编号无效，请重新上传 ZIP');
  const dir = path.join(UPLOAD_DIR, id);
  let a;
  try { a = JSON.parse(fs.readFileSync(path.join(dir, 'analysis.json'), 'utf8')); } catch (_) { throw httpError(404, '找不到这次上传的分析结果（可能已过期），请重新上传 ZIP'); }
  if (!a || a.uploadId !== id) throw httpError(404, '分析记录无效，请重新上传 ZIP');
  return { dir, analysis: a, extractDir: path.join(dir, 'src'), projectRoot: path.resolve(path.join(dir, 'src'), a.projectRootRel || '') };
}

// ---------- 复制项目 ----------
function copyProject(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  fs.cpSync(src, dst, {
    recursive: true, dereference: true, errorOnExist: false, force: true,
    filter: (p) => {
      const base = path.basename(p);
      if (JUNK_NAMES.has(base)) return false;
      if (base === 'node_modules' || base === '.venv' || base === 'venv') return false;
      try { if (fs.lstatSync(p).isSymbolicLink()) return false; } catch (_) {}
      return true;
    },
  });
}

async function pickPort(meta) {
  const used = new Set((meta.deployments || []).map(d => Number(d.port)).filter(Boolean));
  for (let p = PORT_MIN; p <= PORT_MAX; p++) {
    if (used.has(p)) continue;
    if (await isPortFree(p)) return p;
  }
  throw httpError(500, '没有可用的内部端口（17000–17999 已用完）');
}

function unitNameFor(id) { return `stellar-${id}.service`; }
async function journalLogs(unit, lines) {
  const r = await runCmd(config.JOURNALCTL || 'journalctl', ['-u', unit, '-n', String(lines || 80), '--no-pager', '-o', 'cat'], { timeout: 7000 });
  return shortTail(r.out || r.err || '', 6000);
}
async function serviceActive(unit) {
  try {
    const r = await runCmd(config.SYSTEMCTL || 'systemctl', ['is-active', unit], { timeout: 4000 });
    return /^active/im.test(String(r.out || '').trim());
  } catch (_) { return false; }
}

function unitText(opts) {
  const desc = String(opts.name || '').replace(/%/g, '%%').replace(/[\r\n]/g, ' ').slice(0, 100);
  return `# 由星港中枢 公测版 1.2.2 ZIP 一键部署生成\n[Unit]
Description=Stellar Port ZIP Deploy: ${desc}
After=network.target

[Service]
Type=simple
WorkingDirectory=${opts.workingDir}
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

function tailLogsText(text, n) {
  const t = String(text || '').trim();
  const max = n || 2500;
  return t.length > max ? '…' + t.slice(-max) : t;
}

async function deploy(body, sess) {
  if (busy) throw httpError(409, '当前服务器已有 ZIP 部署任务正在进行，请等待完成后再试');
  busy = true;
  const started = Date.now();
  let workDir = '', unit = '', unitFile = '', pkgId = '', port = 0, registeredName = '';
  const steps = [];
  const logLines = [];
  let analysis = null;
  const addLog = (s) => { logLines.push(`[${new Date().toISOString()}] ${s}`); };
  const pushStep = (key, label, ok, detail, ms) => { steps.push({ key, label, ok: !!ok, detail: detail || '', ms: ms || 0 }); };
  const cleanup = async () => {
    try { if (unit) { await runCmd(config.SYSTEMCTL || 'systemctl', ['stop', unit], { timeout: 12000 }); await runCmd(config.SYSTEMCTL || 'systemctl', ['disable', unit], { timeout: 12000 }); } } catch (_) {}
    try { if (unitFile) fs.rmSync(unitFile, { force: true }); } catch (_) {}
    try { await runCmd(config.SYSTEMCTL || 'systemctl', ['daemon-reload'], { timeout: 8000 }); } catch (_) {}
    try { if (workDir && path.resolve(workDir).startsWith(path.resolve(APPS_DIR) + path.sep)) safeRm(workDir); } catch (_) {}
  };
  try {
    const loaded = loadAnalysis(body && body.uploadId);
    analysis = loaded.analysis;
    if (!analysis.supported) throw httpError(400, analysis.reason || '这个 ZIP 暂不支持自动部署');
    let env = await envInfo(true);
    if (!env.systemctl) throw httpError(500, '服务器没有 systemctl，无法创建常驻服务');
    // v4.7.1：识别出当前 ZIP 需要的运行环境后，部署前自动把缺失的可安装组件补装到目标节点
    for (let guard = 0; guard < 4; guard++) {
      const curReq = buildRequirements(analysis.type, env);
      const missing = curReq.find(r => r.required && !r.ok && r.install);
      if (!missing) break;
      let installId = missing.install;
      if (missing.id === 'npm' && !(env.node && env.node.installed)) installId = 'node';
      if (missing.id === 'python-venv') installId = 'python-venv';
      if (!installId || !ENV_INSTALLERS[installId]) break;
      const stE = Date.now();
      addLog(`缺少运行环境 ${missing.label}，开始自动安装（${installId}）…`);
      const ir = await installEnv({ id: installId });
      addLog(`自动安装 ${missing.label} → ${ir.ok ? '成功' : '失败'}：${ir.message || ''}\n${shortTail(ir.log || '', 1200)}`);
      pushStep('env-' + missing.id, `自动补装运行环境：${missing.label}`, !!ir.ok, ir.ok ? (ir.message || '已安装') : shortTail(ir.message || '安装失败', 900), Date.now() - stE);
      if (!ir.ok) throw new Error(`自动安装 ${missing.label} 失败：${ir.message || '请检查目标节点是否可以访问 apt 软件源'}`);
      env = await envInfo(true);
    }
    const nodeBin = binPath('node');
    if ((analysis.type === 'static' || analysis.type === 'frontend' || analysis.type === 'node') && !nodeBin) throw new Error('服务器缺少 Node.js，且自动安装未成功，无法托管应用');
    if (analysis.type === 'php' && (!env.php || !env.php.installed)) throw new Error('服务器缺少 PHP CLI，且自动安装未成功，无法启动 PHP 站点');

    const name = safeName(body && body.name, analysis.suggestedName);
    registeredName = name;
    const meta0 = loadMeta();
    port = await pickPort(meta0);
    pkgId = 'pkg-' + Date.now().toString(36) + '-' + randHex(3);
    unit = unitNameFor(pkgId);
    unitFile = '/etc/systemd/system/' + unit;
    workDir = path.join(APPS_DIR, pkgId);
    const appDir = path.join(workDir, 'app');
    const staticScript = path.join(__dirname, 'pkg-static-server.js');
    addLog(`部署开始：${name}（${analysis.typeLabel}）`);
    fs.mkdirSync(workDir, { recursive: true, mode: 0o700 });

    // 1) 复制项目
    let t0 = Date.now();
    copyProject(loaded.projectRoot, appDir);
    addLog('项目已复制到独立应用目录：' + appDir);
    pushStep('copy', '安全解压并复制项目', true, `共复制 ${analysis.totalFiles} 个文件`, Date.now() - t0);

    let execStart = '';
    let desc = '';
    let workingDir = appDir;
    let typeForMeta = analysis.type;

    const runStep = async (key, label, cmd, args, opts) => {
      const st = Date.now();
      const r = await runCmd(cmd, args, opts);
      const elapsed = Date.now() - st;
      const tail = shortTail(((r.out || '') + '\n' + (r.err || '')).trim(), 1800);
      addLog(`${label} → ${r.ok ? '成功' : '失败'}：${cmd} ${args.join(' ')}\n${tail}`);
      pushStep(key, label, r.ok, tail || (r.ok ? '完成' : '命令失败'), elapsed);
      if (!r.ok) throw new Error(`${label}失败${r.timedOut ? '（执行超时）' : ''}：${shortTail(tail, 500) || '请查看日志'}`);
      return r;
    };

    if (analysis.type === 'static') {
      const sub = (analysis.details && analysis.details.staticDir) || '.';
      const siteDir = sub === '.' ? appDir : path.join(appDir, sub);
      execStart = `${nodeBin} ${staticScript} ${siteDir} ${port} 127.0.0.1`;
      desc = `静态网站 · ${analysis.typeLabel}`;
    } else if (analysis.type === 'frontend') {
      if (!env.npm || !env.npm.installed) throw new Error('服务器缺少 npm，无法构建前端工程');
      await runStep('npm-install', 'npm install（含开发依赖）', env.npm.bin, ['install', '--no-audit', '--no-fund', '--loglevel=error'], { cwd: appDir, timeout: 200000, env: { PATH: DEFAULT_PATH, npm_config_cache: path.join(workDir, '.npm-cache') } });
      await runStep('npm-build', 'npm run build 构建前端', env.npm.bin, ['run', 'build'], { cwd: appDir, timeout: 150000, env: { PATH: DEFAULT_PATH, NODE_ENV: 'production', CI: '' } });
      const cands = ['dist', 'build', 'out'];
      let outDir = '';
      for (const d of cands) { if (existsFile(path.join(appDir, d, 'index.html'))) { outDir = d; break; } }
      if (!outDir) {
        // 有些项目输出到 dist/app、build/web 等，向下找两层
        for (const d of cands) {
          const base = path.join(appDir, d);
          if (!existsDir(base)) continue;
          const stack = [base]; let guard = 0;
          while (stack.length && guard < 60) {
            const cur = stack.pop(); guard++;
            if (existsFile(path.join(cur, 'index.html'))) { outDir = path.relative(appDir, cur).replace(/\\/g, '/'); break; }
            try { for (const e of fs.readdirSync(cur, { withFileTypes: true })) if (e.isDirectory()) stack.push(path.join(cur, e.name)); } catch (_) {}
          }
          if (outDir) break;
        }
      }
      if (!outDir) throw new Error('npm run build 执行完成，但没有在 dist / build / out 里找到 index.html，无法托管静态产物');
      const siteDir = path.join(appDir, outDir);
      execStart = `${nodeBin} ${staticScript} ${siteDir} ${port} 127.0.0.1`;
      desc = `前端工程构建 · 输出 ${outDir}/`;
      addLog('构建产物目录：' + outDir);
    } else if (analysis.type === 'node') {
      const hasDeps = (() => {
        try { const p = parseJsonFile(path.join(appDir, 'package.json')); return !!(p && ((p.dependencies && Object.keys(p.dependencies).length) || existsFile(path.join(appDir, 'package-lock.json')))); } catch (_) { return false; }
      })();
      if (env.npm && env.npm.installed) {
        await runStep('npm-install', 'npm install --omit=dev', env.npm.bin, ['install', '--omit=dev', '--no-audit', '--no-fund', '--loglevel=error'], { cwd: appDir, timeout: 200000, env: { PATH: DEFAULT_PATH, npm_config_cache: path.join(workDir, '.npm-cache') } });
      } else if (hasDeps) throw new Error('服务器缺少 npm，无法安装项目依赖');
      const d = analysis.details || {};
      if (d.startMode === 'npm-start' && env.npm && env.npm.installed) execStart = `${env.npm.bin} start`;
      else {
        const ent = d.entry || 'server.js';
        if (!existsFile(path.join(appDir, ent))) throw new Error('找不到 Node 入口文件：' + ent);
        execStart = `${nodeBin} ${ent}`;
      }
      desc = `Node.js 后端 · ${analysis.entry || 'npm start'}`;
    } else if (analysis.type === 'python') {
      if (!env.python || !env.python.installed) throw new Error('服务器缺少 python3，无法创建虚拟环境');
      let pyBin = env.python.bin || env.python.defaultBin || binPath('python3');
      if (!env.python.venv) {
        const stV = Date.now();
        addLog('未检测到可用的 python3-venv，尝试自动安装对应版本的 venv 包 …');
        const vr = await ensurePythonVenv();
        addLog('python3-venv 自动安装：' + (vr.ok ? vr.message : ('失败 ' + vr.error)));
        pushStep('venv-pkg', '自动安装 python3-venv', vr.ok, vr.ok ? vr.message : shortTail(vr.error, 700), Date.now() - stV);
        if (!vr.ok) throw new Error('服务器缺少可用的 python3-venv，自动安装失败：' + (vr.error || '未知原因') + '。请在终端手动执行 sudo apt-get install -y python3-venv 后再试');
        pyBin = vr.bin;
        env.python.venv = true; env.python.bin = pyBin; env.python.venvBin = pyBin;
        env.python.version = ''; clearEnvCache();
      }
      if (!pyBin) throw new Error('找不到可用的 python3 解释器');
      const venv = path.join(workDir, 'venv');
      await runStep('venv', '创建 Python 虚拟环境', pyBin, ['-m', 'venv', venv], { cwd: appDir, timeout: 60000 });
      const pipBin = path.join(venv, 'bin', 'pip');
      const pyVenv = path.join(venv, 'bin', 'python');
      if (existsFile(path.join(appDir, 'requirements.txt'))) {
        await runStep('pip', 'pip install -r requirements.txt', pipBin, ['install', '--disable-pip-version-check', '--no-input', '-r', 'requirements.txt'], { cwd: appDir, timeout: 200000, env: { PATH: DEFAULT_PATH, PIP_DISABLE_PIP_VERSION_CHECK: '1' } });
      }
      const d = analysis.details || {};
      if (d.pythonMode === 'fastapi') {
        const chk = await runCmd(pyVenv, ['-c', 'import uvicorn'], { timeout: 8000 });
        if (!chk.ok) await runStep('pip-uvicorn', '补装 uvicorn', pipBin, ['install', '--disable-pip-version-check', '--no-input', 'uvicorn'], { cwd: appDir, timeout: 120000 });
        execStart = `${pyVenv} -m uvicorn ${d.module}:${d.appVar} --host 127.0.0.1 --port ${port}`;
        desc = `FastAPI · ${d.module}:${d.appVar}`;
      } else {
        execStart = `${pyVenv} -m flask --app ${d.module}:${d.appVar} run --host 127.0.0.1 --port ${port}`;
        desc = `Flask · ${d.module}:${d.appVar}`;
      }
    } else if (analysis.type === 'php') {
      if (!env.php || !env.php.installed) throw new Error('服务器没有安装 PHP CLI（php 命令），请先执行 sudo apt-get install -y php-cli 后再部署');
      execStart = `${env.php.bin} -S 127.0.0.1:${port} -t ${appDir}`;
      desc = 'PHP 站点 · PHP 内置服务器';
    } else {
      throw new Error('暂不支持自动部署该类型：' + analysis.type);
    }

    // 2) 写 systemd 服务并启动
    t0 = Date.now();
    fs.writeFileSync(unitFile, unitText({ name, port, workingDir, execStart }), { mode: 0o644 });
    addLog('已写入 systemd 服务：' + unitFile);
    const dr = await runCmd(config.SYSTEMCTL || 'systemctl', ['daemon-reload'], { timeout: 15000 });
    const en = await runCmd(config.SYSTEMCTL || 'systemctl', ['enable', '--now', unit], { timeout: 30000 });
    if (!en.ok) {
      const j = await journalLogs(unit, 40);
      addLog('启动服务失败：' + (en.err || en.out) + '\n' + j);
      throw new Error('启动服务失败：' + shortTail((en.err || en.out || j), 500));
    }
    const up = await waitForPort(port, 18000);
    const active = await serviceActive(unit);
    if (!up || !active) {
      const j = await journalLogs(unit, 60);
      addLog('服务未就绪，日志：\n' + j);
      pushStep('start', '启动并监听端口', false, shortTail(j, 1200), Date.now() - t0);
      throw new Error(`服务已创建但应用没有监听 127.0.0.1:${port}（${active ? 'systemd 显示 active，可能是应用写死端口或启动缓慢' : 'systemd 未处于 active'}）。日志：${shortTail(j, 500)}`);
    }
    pushStep('start', '写入 systemd 服务并启动', true, `服务 ${unit} 正在运行，监听 127.0.0.1:${port}`, Date.now() - t0);

    // 3) 记录元数据
    const meta = loadMeta();
    const record = {
      id: pkgId, name, type: typeForMeta, typeLabel: analysis.typeLabel,
      summary: analysis.summary, filename: analysis.filename, size: analysis.size, sha256: analysis.sha256,
      port, unit, service: unit, appDir, workDir,
      desc, entry: analysis.entry || '', createdAt: nowIso(), createdBy: (sess && sess.user) || '',
      durationMs: Date.now() - started,
    };
    meta.deployments = (meta.deployments || []).filter(d => d.id !== pkgId).concat([record]);
    saveMeta(meta);
    // 成功后清理上传临时目录
    try { safeRm(loaded.dir); } catch (_) {}
    return {
      ok: true, id: pkgId, name, type: analysis.type, typeLabel: analysis.typeLabel,
      port, unit, active: true, listening: true, durationMs: Date.now() - started,
      desc, steps, logs: tailLogsText(logLines.join('\n'), 4000), warnings: analysis.warnings || [],
      message: `「${name}」已部署并启动（端口 ${port}），正在接入面板访问网关`,
    };
  } catch (e) {
    const msg = (e && e.status && e.message) ? e.message : ('部署失败：' + ((e && e.message) || e));
    if (!steps.length || steps[steps.length - 1].ok !== false) pushStep('error', '部署中止', false, msg, Date.now() - started);
    addLog('部署失败：' + msg);
    let logs = '';
    if (unit) { try { logs = await journalLogs(unit, 50); } catch (_) {} }
    await cleanup();
    const status = e && e.status ? e.status : 500;
    return {
      ok: false, error: msg, status, name: registeredName || analysis?.suggestedName || '',
      steps, logs: tailLogsText(logLines.join('\n') + (logs ? '\n--- 服务日志 ---\n' + logs : ''), 6000),
      warnings: (analysis && analysis.warnings) || [], durationMs: Date.now() - started,
    };
  } finally {
    busy = false;
  }
}

// ---------- 列表 / 日志 / 删除 ----------
async function overview() {
  cleanupOldUploads();
  const env = await envInfo();
  const meta = loadMeta();
  const deployments = [];
  for (const d of (meta.deployments || [])) {
    const active = await serviceActive(d.unit || '');
    const listening = d.port ? await portListening(Number(d.port), 500) : false;
    deployments.push(Object.assign({}, d, { active, listening }));
  }
  deployments.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
  return { ok: true, hostname: config.HOSTNAME_OVERRIDE, env, deployments, supported: SUPPORTED_DESC, limits: env.limits, busy };
}

function getDeployment(id) {
  const meta = loadMeta();
  return (meta.deployments || []).find(x => x.id === String(id || '')) || null;
}

async function getLogs(id) {
  const meta = loadMeta();
  const d = (meta.deployments || []).find(x => x.id === String(id || ''));
  if (!d) throw httpError(404, '找不到这个部署记录');
  const unit = d.unit || unitNameFor(d.id);
  const logs = await journalLogs(unit, 120);
  return { ok: true, id: d.id, name: d.name, unit, active: await serviceActive(unit), listening: d.port ? await portListening(Number(d.port), 500) : false, logs: logs || '（还没有日志输出）' };
}

async function remove(body) {
  const id = String((body && body.id) || '');
  if (!/^pkg-[a-z0-9]+-[a-f0-9]+$/.test(id)) throw httpError(400, '部署编号无效');
  if (String((body && body.confirm) || '').trim() !== '删除') throw httpError(400, '需要输入「删除」两个字确认，防止误删');
  const meta = loadMeta();
  const d = (meta.deployments || []).find(x => x.id === id);
  if (!d) throw httpError(404, '找不到这个部署记录');
  const unit = d.unit || unitNameFor(id);
  const steps = [];
  const sr = await runCmd(config.SYSTEMCTL || 'systemctl', ['stop', unit], { timeout: 15000 });
  steps.push({ key: 'stop', label: '停止服务', ok: sr.ok, detail: shortTail(sr.err || sr.out, 300) });
  const dr = await runCmd(config.SYSTEMCTL || 'systemctl', ['disable', unit], { timeout: 15000 });
  steps.push({ key: 'disable', label: '取消开机自启', ok: dr.ok, detail: shortTail(dr.err || dr.out, 300) });
  try { fs.rmSync('/etc/systemd/system/' + unit, { force: true }); } catch (_) {}
  await runCmd(config.SYSTEMCTL || 'systemctl', ['daemon-reload'], { timeout: 10000 });
  const wd = path.resolve(String(d.workDir || ''));
  if (wd && wd.startsWith(path.resolve(APPS_DIR) + path.sep)) safeRm(wd);
  meta.deployments = (meta.deployments || []).filter(x => x.id !== id);
  saveMeta(meta);
  return { ok: true, id, name: d.name, port: d.port, unit, steps, message: `已停止并删除部署「${d.name}」` };
}

module.exports = {
  MAX_UPLOAD, PORT_MIN, PORT_MAX, BASE_DIR, APPS_DIR, UPLOAD_DIR, META_FILE,
  analyzeBuffer, deploy, overview, getLogs, getDeployment, remove, envInfo, installEnv, ENV_INSTALLERS, clearEnvCache, buildRequirements,
};