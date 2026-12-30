'use strict';
// 星港中枢 · Docker 管理（查看 / 安装 / 导入镜像 tar / 创建容器 / 启停删除）
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const config = require('./config');
const { run, httpError } = require('./util');

const MAX_IMPORT = Math.max(8 * 1024 * 1024, Number(process.env.XY_DOCKER_MAX_IMPORT || 400 * 1024 * 1024));
const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;
const IMAGE_RE = /^[A-Za-z0-9][A-Za-z0-9_.\-/:@]{0,200}$/;
const PORT_RE = /^(\d{1,5}):(\d{1,5})(\/(?:tcp|udp))?$/;
const VOL_RE = /^(\/[A-Za-z0-9_./@+-]+):(\/[A-Za-z0-9_./@+-]+)(?::(ro|rw))?$/;
const ENV_KEY_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;

function isRoot() { return typeof process.getuid === 'function' && process.getuid() === 0; }
function whichSync(bin) {
  if (bin.includes('/')) return fs.existsSync(bin) ? bin : '';
  for (const d of ['/usr/bin', '/usr/local/bin', '/bin', '/usr/sbin', '/usr/local/sbin']) { const p = path.join(d, bin); if (fs.existsSync(p)) return p; }
  return '';
}
function tail(s, n = 1600) { s = String(s || '').trim(); return s.length > n ? s.slice(-n) : s; }
function validName(name) { return NAME_RE.test(String(name || '')); }

async function overview() {
  const v = await run('docker', ['version', '--format', '{{.Server.Version}}'], { timeout: 5000 });
  if (v.missing) {
    return { installed: false, running: false, version: '', containers: [], images: [], importMax: MAX_IMPORT, note: '还没有安装 Docker。可以在本页点「一键安装 Docker」，或以后在终端执行 apt install -y docker.io' };
  }
  if (!v.ok) {
    return { installed: true, running: false, version: '', containers: [], images: [], importMax: MAX_IMPORT, note: 'Docker 已安装但守护进程没在运行：' + (v.err || '').split('\n')[0] };
  }
  const [ps, imgs] = await Promise.all([
    run('docker', ['ps', '-a', '--format', '{{json .}}'], { timeout: 8000 }),
    run('docker', ['images', '--format', '{{json .}}'], { timeout: 8000 }),
  ]);
  const containers = [], images = [];
  if (ps.ok) {
    for (const line of ps.out.split('\n')) {
      if (!line.trim()) continue;
      try {
        const j = JSON.parse(line);
        containers.push({
          name: j.Names || '', image: j.Image || '', status: j.Status || '', state: j.State || '',
          ports: j.Ports || '', runningFor: j.RunningFor || '',
        });
      } catch (_) {}
    }
  }
  if (imgs.ok) {
    for (const line of imgs.out.split('\n')) {
      if (!line.trim()) continue;
      try {
        const j = JSON.parse(line);
        if (!j.Repository || j.Repository === '<none>') continue;
        images.push({ repo: j.Repository || '', tag: j.Tag || 'latest', id: String(j.ID || '').slice(0, 19), size: j.Size || '', created: j.CreatedSince || '' });
      } catch (_) {}
    }
  }
  return {
    installed: true, running: true, version: (v.out || '').trim(), containers, images, importMax: MAX_IMPORT,
    note: containers.length ? '' : 'Docker 运行正常，目前没有容器。',
  };
}

async function install() {
  if (!isRoot()) throw httpError(400, '面板服务当前不是 root，无法自动安装 Docker。请在终端执行：sudo apt-get update && sudo apt-get install -y docker.io');
  const apt = whichSync('apt-get');
  if (!apt) throw httpError(400, '没有找到 apt-get，无法自动安装 Docker');
  const cur = await overview();
  if (cur.installed && cur.running) return { ok: true, message: 'Docker 已经安装并在运行，无需重复安装', output: '', overview: cur };
  let out = '';
  if (!cur.installed) {
    const up = await run(apt, ['update'], { timeout: 160000, maxBuffer: 8 * 1024 * 1024 });
    out += tail((up.out || '') + '\n' + (up.err || ''), 1200) + '\n';
    const ins = await run(apt, ['install', '-y', '--no-install-recommends', 'docker.io'], { timeout: 300000, maxBuffer: 8 * 1024 * 1024, env: { DEBIAN_FRONTEND: 'noninteractive' } });
    out += tail((ins.out || '') + '\n' + (ins.err || ''), 1800);
    if (!ins.ok) return { ok: false, message: '安装 Docker 失败，请查看输出', output: tail(out), overview: await overview() };
  }
  const en = await run(config.SYSTEMCTL, ['enable', '--now', 'docker'], { timeout: 15000 });
  out += '\n' + tail((en.out || '') + '\n' + (en.err || ''), 400);
  const ov = await overview();
  return { ok: !!(ov.installed && ov.running), message: ov.installed && ov.running ? 'Docker 已安装并启动' : 'Docker 安装完成，但守护进程未能启动，请查看输出', output: tail(out), overview: ov };
}

function parseImageRef(s) {
  const v = String(s || '').trim();
  if (!IMAGE_RE.test(v)) return null;
  return v;
}

async function importImage(filename, buf) {
  const ov = await overview();
  if (!ov.installed || !ov.running) throw httpError(400, 'Docker 还没安装或没有运行，请先点「一键安装 Docker」');
  const data = Buffer.isBuffer(buf) ? buf : Buffer.from(buf || '');
  if (!data.length) throw httpError(400, '上传的镜像文件是空的');
  if (data.length > MAX_IMPORT) throw httpError(413, `镜像文件超过上限（${Math.round(MAX_IMPORT / 1024 / 1024)} MB）`);
  const dir = path.join(config.DATA_DIR, 'docker-import'); try { fs.mkdirSync(dir, { recursive: true, mode: 0o700 }); } catch (_) {}
  const tmp = path.join(dir, 'import-' + process.pid + '-' + crypto.randomBytes(4).toString('hex') + '.tar');
  fs.writeFileSync(tmp, data, { mode: 0o600 });
  try {
    const r = await run('docker', ['load', '-i', tmp], { timeout: 240000, maxBuffer: 8 * 1024 * 1024 });
    const out = ((r.out || '') + '\n' + (r.err || '')).trim();
    const loaded = [];
    for (const line of String(r.out || '').split('\n')) {
      const m = /^Loaded image(?: ID)?:\s*(.+)$/i.exec(line.trim());
      if (m) loaded.push(m[1].trim());
    }
    if (!r.ok) return { ok: false, message: '导入镜像失败：' + tail(out, 500), output: tail(out), loaded, overview: await overview() };
    return { ok: true, message: loaded.length ? `镜像导入成功：${loaded.join('、')}` : '镜像 tar 已载入 Docker', output: tail(out), loaded, filename: String(filename || '').slice(0, 120), overview: await overview() };
  } finally {
    try { fs.unlinkSync(tmp); } catch (_) {}
  }
}

function validateRunBody(b) {
  const image = parseImageRef(b.image);
  if (!image) throw httpError(400, '镜像名不合法（例如 nginx:latest 或仓库地址/镜像:标签）');
  const name = String(b.name || '').trim();
  if (!validName(name)) throw httpError(400, '容器名只能包含字母、数字、下划线、点和短横线，且以字母数字开头（最多 64 位）');
  const args = ['run', '-d', '--name', name, '--restart', 'unless-stopped'];
  const portsRaw = Array.isArray(b.ports) ? b.ports.join(',') : String(b.ports || '');
  for (const p of portsRaw.split(/[,\s]+/).filter(Boolean).slice(0, 20)) {
    const m = PORT_RE.exec(p);
    if (!m) throw httpError(400, '端口映射格式不对，应为 宿主机端口:容器端口，例如 8080:80');
    const hp = Number(m[1]), cp = Number(m[2]);
    if (hp < 1 || hp > 65535 || cp < 1 || cp > 65535) throw httpError(400, '端口需要在 1–65535 之间');
    args.push('-p', p);
  }
  const volsRaw = Array.isArray(b.volumes) ? b.volumes.join(',') : String(b.volumes || '');
  for (const v of volsRaw.split(/[,\n]+/).map(x => x.trim()).filter(Boolean).slice(0, 20)) {
    const m = VOL_RE.exec(v);
    if (!m || m[1].includes('..') || m[2].includes('..') || m[1] === '/' || m[2] === '/') throw httpError(400, '数据卷格式不对，应为 /宿主机绝对路径:/容器路径（可加 :ro），不能包含 ..，例如 /srv/app-data:/data');
    args.push('-v', v);
  }
  const envRaw = Array.isArray(b.env) ? b.env.join('\n') : String(b.env || '');
  for (const line of envRaw.split(/\r?\n/).map(x => x.trim()).filter(Boolean).slice(0, 30)) {
    const i = line.indexOf('=');
    if (i <= 0) throw httpError(400, '环境变量每行写 名称=值，例如 TZ=Asia/Shanghai');
    const k = line.slice(0, i), val = line.slice(i + 1);
    if (!ENV_KEY_RE.test(k) || val.length > 500 || /[\x00\r\n]/.test(val)) throw httpError(400, '环境变量名称或值不合法：' + k.slice(0, 24));
    args.push('-e', line);
  }
  if (image.startsWith('-')) throw httpError(400, '镜像名不合法');
  args.push(image);
  return { args, name, image };
}

async function createContainer(b) {
  const ov = await overview();
  if (!ov.installed || !ov.running) throw httpError(400, 'Docker 还没安装或没有运行');
  const { args, name, image } = validateRunBody(b || {});
  const inspect = await run('docker', ['container', 'inspect', name], { timeout: 5000 });
  if (inspect.ok) throw httpError(409, `容器名「${name}」已存在，请换一个名字或先删除旧容器`);
  const r = await run('docker', args, { timeout: 90000, maxBuffer: 4 * 1024 * 1024 });
  const out = ((r.out || '') + '\n' + (r.err || '')).trim();
  if (!r.ok) return { ok: false, message: '创建容器失败：' + tail(out, 500), output: tail(out), overview: await overview() };
  return { ok: true, message: `容器「${name}」已创建并启动`, containerId: (r.out || '').trim().slice(0, 20), image, output: tail(out), overview: await overview() };
}

async function containerAction(name, action) {
  const n = String(name || '').trim();
  if (!validName(n)) throw httpError(400, '容器名不合法');
  const map = { start: ['start', n], stop: ['stop', n], restart: ['restart', n], rm: ['rm', '-f', n] };
  if (!map[action]) throw httpError(400, '不支持的容器操作');
  const ov = await overview();
  if (!ov.installed || !ov.running) throw httpError(400, 'Docker 没在运行');
  if (action === 'rm') {
    const ins = await run('docker', ['container', 'inspect', n], { timeout: 5000 });
    if (!ins.ok) throw httpError(404, '容器不存在：' + n);
  }
  const r = await run('docker', map[action], { timeout: 30000, maxBuffer: 2 * 1024 * 1024 });
  const out = ((r.out || '') + '\n' + (r.err || '')).trim();
  const labels = { start: '启动', stop: '停止', restart: '重启', rm: '删除' };
  if (!r.ok) return { ok: false, message: `${labels[action]}容器失败：` + tail(out, 300), output: tail(out), overview: await overview() };
  return { ok: true, message: `已${labels[action]}容器「${n}」`, output: tail(out), overview: await overview() };
}

module.exports = { overview, install, importImage, createContainer, containerAction, MAX_IMPORT };