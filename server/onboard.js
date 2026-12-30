'use strict';
// 星港中枢 · 新服务器引导与隧道一键部署（v4.5.0）
// 支持：检测 cpolar / Cloudflare Tunnel (cloudflared) / Tailscale 状态；
// 按步骤安装、配置 token、启动服务；任何一步失败都回传原因、日志尾部与修正建议。
const fs = require('fs');
const path = require('path');
const dns = require('dns').promises;
const https = require('https');
const net = require('net');
const urlmod = require('url');
const config = require('./config');
const remote = require('./remote');
const sites = require('./sites');
const system = require('./system');
const { run, runShell, httpError, sleep } = require('./util');

const HISTORY_FILE = path.join(config.DATA_DIR, 'onboard-log.json');
const DOMAINS_FILE = path.join(config.DATA_DIR, 'onboard-domains.json');
const RELAYS_FILE = path.join(config.DATA_DIR, 'onboard-panel-relays.json');
const panelRelays = new Map(); // port -> { server, targetPort, sockets, createdAt }：域名发布时可选的本地转发端口
const ACME_ROOT = '/var/www/stellar-acme';
const ACME_SH_HOME = '/root/.acme.sh';
const ACME_SH_BIN = ACME_SH_HOME + '/acme.sh';
const DOMAIN_CONF_PREFIX = 'stellar-domain-';
const CLOUDFLARED_BIN = '/usr/local/bin/cloudflared';
const CLOUDFLARED_CONFIG = '/etc/cloudflared/config.yml';
const QUICK_UNIT = 'stellar-cloudflared-quick.service';
const QUICK_UNIT_PATH = '/etc/systemd/system/' + QUICK_UNIT;

function nowIso() { return new Date().toISOString(); }
function clean(s, max) { return String(s == null ? '' : s).replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, max || 200); }
function maskSecrets(text) {
  return String(text || '')
    .replace(/(--token[ =]+)(\S+)/gi, '$1••••••••')
    .replace(/(authtoken\s*:\s*)[^\s'"]+(.*)$/gmi, '$1••••••••$2')
    .replace(/\beyJ[A-Za-z0-9._\-]{16,}\b/g, '••••••••');
}
function tail(s, n) {
  const t = maskSecrets(String(s || '').trim());
  const max = n || 1400;
  return t.length > max ? '…' + t.slice(-max) : t;
}
function pushStep(steps, key, label, ok, detail, extra) {
  const item = Object.assign({ key, label, ok: !!ok, detail: detail || '' }, extra || {});
  steps.push(item);
  return item;
}
function have(bin) {
  if (!bin) return '';
  try { return fs.existsSync(bin) ? bin : ''; } catch (_) { return ''; }
}
async function which(bin) {
  const r = await run('/bin/bash', ['-lc', `command -v ${bin} 2>/dev/null || true`], { timeout: 3000 });
  return ((r.out || '').split('\n')[0] || '').trim();
}
async function readUnit(unit) {
  const cands = [`/etc/systemd/system/${unit}`, `/lib/systemd/system/${unit}`, `/usr/lib/systemd/system/${unit}`];
  for (const p of cands) {
    try { const s = fs.readFileSync(p, 'utf8'); if (s) return { path: p, text: s }; } catch (_) {}
  }
  return { path: '', text: '' };
}
async function journal(unit, lines) {
  const r = await run(config.JOURNALCTL || 'journalctl', ['-u', unit, '-n', String(lines || 40), '--no-pager', '-o', 'cat'], { timeout: 6000 }).catch(() => ({ ok: false, out: '' }));
  return (r.out || '').slice(-8000);
}

/* ================= 状态检测 ================= */
async function cloudflaredInfo() {
  const binPath = (await which('cloudflared')) || have(CLOUDFLARED_BIN) || have('/usr/bin/cloudflared');
  let version = '';
  if (binPath) {
    const v = await run(binPath, ['--version'], { timeout: 4000 }).catch(() => ({ ok: false }));
    if (v.ok) version = (v.out || v.err || '').split('\n')[0].trim().slice(0, 80);
  }
  const unitNames = new Set(['cloudflared.service', QUICK_UNIT]);
  for (const dir of ['/etc/systemd/system']) {
    try {
      for (const f of fs.readdirSync(dir)) {
        if (/^cloudflared.*\.service$/.test(f) || f === QUICK_UNIT) unitNames.add(f);
      }
    } catch (_) {}
  }
  const units = [];
  for (const u of unitNames) {
    const info = await sites.serviceInfo(u).catch(() => null);
    const txt = await readUnit(u);
    const installed = !!(info && info.installed) || !!txt.path;
    const active = !!(info && info.active);
    const quick = u === QUICK_UNIT || /tunnel\s+--no-autoupdate\s+--url\s+/.test(txt.text) || (/--url\s+http:\/\/127\.0\.0\.1:\d+/.test(txt.text) && !/--token/.test(txt.text));
    units.push({
      unit: u, installed, active, enabled: !!(info && info.enabled), state: (info && info.state) || (installed ? 'unknown' : 'not-installed'),
      quick, tokenConfigured: /--token\s+\S+/.test(txt.text), unitFile: txt.path,
      description: /^Description=(.+)$/m.exec(txt.text)?.[1] || '',
    });
  }
  const activeUnit = units.find(u => u.active) || null;
  const main = units.find(u => u.unit === 'cloudflared.service') || null;
  let hasConfig = false, configHosts = [];
  try {
    const t = fs.readFileSync(CLOUDFLARED_CONFIG, 'utf8');
    hasConfig = t.trim().length > 0;
    configHosts = Array.from(t.matchAll(/hostname:\s*([^\s#]+)/g)).map(m => m[1]).slice(0, 12);
  } catch (_) {}
  const hasCred = ['/etc/cloudflared/cert.pem', '/root/.cloudflared/cert.pem'].some(p => have(p));
  const logTail = activeUnit ? await journal(activeUnit.unit, 30) : '';
  const quickUrl = Array.from(logTail.matchAll(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/gi)).map(m => m[0]).pop() || '';
  return {
    installed: !!binPath, binPath: binPath || '', version,
    active: !!activeUnit, activeUnit: activeUnit ? activeUnit.unit : '',
    service: main || units[0] || null, units, hasConfig, configPath: CLOUDFLARED_CONFIG, configHosts, hasCred,
    quickUrl, logTail: tail(logTail, 900),
    dashboardUrl: 'https://one.dash.cloudflare.com/',
  };
}

async function cpolarStatus() {
  try {
    const info = await remote.cpolarInfo();
    return Object.assign({}, info, {
      ok: !!info.installed,
      active: !!(info.service && info.service.active),
      publicUrlForPanel: (info.tunnels || []).filter(t => String(t.addr || '').endsWith(':' + config.PORT)).map(t => t.hostname ? 'https://' + t.hostname : '')[0] || '',
    });
  } catch (e) {
    return { installed: false, active: false, service: { active: false, state: 'unknown' }, error: e.message || String(e), tunnels: [], hasToken: false };
  }
}

async function tailscaleStatus() {
  try { return await remote.tailscaleInfo(); }
  catch (e) { return { installed: false, running: false, state: 'error', ips: [], error: e.message || String(e), hints: [] }; }
}

function readHistory() {
  try { const j = JSON.parse(fs.readFileSync(HISTORY_FILE, 'utf8')); return Array.isArray(j) ? j : []; } catch (_) { return []; }
}
function saveHistory(entry) {
  try {
    fs.mkdirSync(config.DATA_DIR, { recursive: true });
    const arr = readHistory().concat([entry]).slice(-30);
    fs.writeFileSync(HISTORY_FILE, JSON.stringify(arr, null, 2) + '\n', { mode: 0o600 });
  } catch (_) {}
}

async function status() {
  const [cpolar, cloudflared, tailscale] = await Promise.all([cpolarStatus(), cloudflaredInfo(), tailscaleStatus()]);
  const host = system.hostInfo();
  const ip = (host.ips || []).map(x => x.ip || x).find(ip => ip && !/^127\./.test(ip) && !/^172\.17\./.test(ip)) || '';
  return {
    ok: true, time: nowIso(),
    host: { hostname: host.hostname || '', os: host.os || '', arch: process.arch, ip, panelPort: config.PORT, panelUrl: ip ? `http://${ip}:${config.PORT}` : '' },
    tools: { cpolar, cloudflared, tailscale },
    domains: listDomains(),
    panelPorts: { current: config.PORT, relays: Array.from(panelRelays.keys()).sort((a, b) => a - b) },
    history: readHistory().slice(-6).reverse(),
  };
}

/* ================= 部署：cpolar ================= */
async function deployCpolar(opts, steps, errors) {
  const token = clean(opts.token, 400);
  pushStep(steps, 'check', '1. 检查 cpolar 安装状态', true, '开始检测本机 cpolar 与配置…');
  let st = await cpolarStatus();
  if (st.installed) {
    pushStep(steps, 'installed', '2. 安装程序', true, `已安装：${st.binPath || '/usr/local/bin/cpolar'}，服务状态：${(st.service && st.service.state) || 'unknown'}`);
  } else {
    pushStep(steps, 'install-start', '2. 自动安装 cpolar', true, '正在执行 cpolar 官方安装脚本，通常需要 20–60 秒…');
    const r = await runShell('curl -fsSL https://www.cpolar.com/static/downloads/install-release-cpolar.sh | bash', { timeout: 180000, env: { DEBIAN_FRONTEND: 'noninteractive' } });
    const out = tail((r.out || '') + '\n' + (r.err || ''), 1200);
    if (!r.ok) {
      pushStep(steps, 'install', '2. 自动安装 cpolar', false, `安装脚本执行失败（退出码 ${r.code}）：${out || '无输出'}`);
      errors.push('cpolar 安装失败：' + (out || '安装脚本无输出，请检查服务器外网与 DNS'));
      errors.push('修正建议：确认服务器能访问 https://www.cpolar.com；也可以手动运行：curl -fsSL https://www.cpolar.com/static/downloads/install-release-cpolar.sh | sudo bash');
      return;
    }
    await sleep(800);
    st = await cpolarStatus();
    if (!st.installed) {
      pushStep(steps, 'install-verify', '2. 自动安装 cpolar', false, '安装脚本已执行，但仍找不到 cpolar 或 systemd 服务。输出：' + out);
      errors.push('cpolar 安装后未检测到程序或服务，请用终端执行 cpolar version 与 systemctl status cpolar 排查');
      return;
    }
    pushStep(steps, 'installed', '2. 自动安装 cpolar', true, `安装完成：${st.binPath || '/usr/local/bin/cpolar'}`);
  }

  // token 校验：有填入就先验证格式，避免写坏配置
  if (token && !/^[A-Za-z0-9._\-]{10,300}$/.test(token)) {
    pushStep(steps, 'token-format', '3. 校验 authtoken 格式', false, 'authtoken 格式不对：应为字母、数字、点、下划线、短横线组成的一串，建议直接从 cpolar 后台整段复制');
    errors.push('authtoken 格式不正确，未写入 cpolar 配置');
    errors.push('修正建议：打开 https://dashboard.cpolar.com/auth 复制 authtoken（不要带空格或引号），粘贴后重新点击一键部署');
    return;
  }
  if (token) {
    try {
      const res = await remote.setCpolarToken(token);
      pushStep(steps, 'token', '3. 写入 authtoken 并重启 cpolar', !!res.ok, res.message + (res.backup ? `（旧配置已备份：${res.backup}）` : ''), { logTail: res.logTail || [] });
      if (!res.ok) {
        errors.push('cpolar 写入 token 后仍未连接成功：' + res.message);
        if (res.authError) errors.push('日志提示认证失败：请确认 authtoken 是 cpolar 后台最新的一条（https://dashboard.cpolar.com/auth），不要误填密码或邮箱');
        if (res.logTail && res.logTail.length) errors.push('cpolar 最近日志：' + res.logTail.slice(-4).join(' | '));
      }
    } catch (e) {
      pushStep(steps, 'token', '3. 写入 authtoken 并重启 cpolar', false, e.message || String(e));
      errors.push('写入 cpolar authtoken 失败：' + (e.message || e));
    }
  } else {
    if (!st.hasToken) {
      pushStep(steps, 'token', '3. 检查 authtoken', false, `配置文件 ${st.configPath || '/usr/local/etc/cpolar/cpolar.yml'} 里还没有 authtoken`);
      errors.push('还缺 cpolar authtoken：请先到 https://dashboard.cpolar.com/auth 复制 authtoken，粘贴到上方输入框再点一键部署');
      errors.push(`也可以手动编辑 ${st.configPath || '/usr/local/etc/cpolar/cpolar.yml'}，在文件中加入一行：authtoken: 你的token`);
      return;
    }
    pushStep(steps, 'token', '3. 检查 authtoken', true, `已存在 authtoken（${st.tokenMasked || '已配置'}），无需重复填写`);
  }

  // 启动 / 启用服务
  const en = await run(config.SYSTEMCTL || 'systemctl', ['enable', 'cpolar'], { timeout: 15000 }).catch(() => ({ ok: false, err: 'systemctl 不可用' }));
  pushStep(steps, 'enable', '4. 设置开机自启', en.ok, en.ok ? '已执行 systemctl enable cpolar' : `启用失败：${tail((en.err || en.out || ''), 500)}`);
  const rp = await run(config.SYSTEMCTL || 'systemctl', ['restart', 'cpolar'], { timeout: 25000 }).catch(e => ({ ok: false, err: e.message || String(e) }));
  pushStep(steps, 'restart', '5. 启动 / 重启 cpolar 服务', rp.ok, rp.ok ? 'systemctl restart cpolar 已执行' : `启动失败：${tail((rp.err || rp.out || ''), 800)}`);
  if (!rp.ok) {
    errors.push('cpolar 服务启动失败：' + tail((rp.err || rp.out || ''), 500));
    errors.push('修正建议：在终端执行 journalctl -u cpolar -n 80 --no-pager 查看原因；常见为配置文件语法错误或端口被占用');
  }
  await sleep(3800);
  const now = await cpolarStatus();
  const active = !!(now.service && now.service.active);
  const tunnels = now.tunnels || [];
  if (active && !now.authError) {
    const tunnelText = tunnels.length
      ? tunnels.map(t => `${t.name}: ${t.proto || 'http'} ${t.addr || ''}${t.hostname ? ' → https://' + t.hostname : ''}`).join('；')
      : '服务在线，但 cpolar.yml 里还没有隧道定义；请到 cpolar 后台或配置文件中添加指向 127.0.0.1:' + config.PORT + ' 的隧道';
    pushStep(steps, 'verify', '6. 确认隧道在线', true, tunnelText);
  } else {
    const logs = now.logTail || [];
    pushStep(steps, 'verify', '6. 确认隧道在线', false, now.authError
      ? 'cpolar 提示认证失败，服务未正常连通。日志：' + (logs.slice(-4).join(' | ') || '无')
      : `服务当前状态：${(now.service && now.service.state) || 'unknown'}。日志：${logs.slice(-4).join(' | ') || '无'}`);
    if (now.authError) errors.push('cpolar 认证失败：authtoken 无效或已过期，请到 https://dashboard.cpolar.com/auth 重新复制后再次部署');
    else if (active) errors.push('cpolar 已启动，但隧道尚未注册成功：请检查 cpolar.yml 的 tunnels 配置是否包含指向 127.0.0.1:' + config.PORT + ' 的隧道');
    else errors.push('cpolar 服务未在运行：请查看 journalctl -u cpolar -n 80 的报错');
  }
  return { ok: steps.every(s => s.ok), publicUrl: now.publicUrlForPanel || '', status: now };
}

/* ================= 部署：cloudflared ================= */
async function ensureCloudflared(steps, errors) {
  let st = await cloudflaredInfo();
  if (st.installed) {
    pushStep(steps, 'installed', '2. 安装程序', true, `已安装：${st.binPath}${st.version ? '（' + st.version + '）' : ''}`);
    return st;
  }
  pushStep(steps, 'install-start', '2. 下载安装 cloudflared', true, '正在从 Cloudflare 官方地址下载二进制到 /usr/local/bin/cloudflared…');
  const arch = process.arch === 'arm64' ? 'arm64' : (process.arch === 'x64' ? 'amd64' : '');
  if (!arch) {
    pushStep(steps, 'arch', '2. 下载安装 cloudflared', false, `不支持的 CPU 架构：${process.arch}`);
    errors.push('当前 CPU 架构不受官方二进制自动安装支持，请手动安装 cloudflared 后重试');
    return st;
  }
  const url = `https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-${arch}`;
  let r = await runShell(`curl -fL --retry 2 --connect-timeout 15 --max-time 150 -o ${CLOUDFLARED_BIN} '${url}' && chmod +x ${CLOUDFLARED_BIN}`, { timeout: 180000 });
  const out1 = tail((r.out || '') + '\n' + (r.err || ''), 700);
  if (!r.ok) {
    pushStep(steps, 'install-dl', '2. 下载 cloudflared 二进制', false, `GitHub 下载失败（退出码 ${r.code}）：${out1 || '无输出'}；尝试改用 Cloudflare 官方 apt 源…`);
    const aptCmd = 'mkdir -p --mode=0755 /usr/share/keyrings && curl -fsSL https://pkg.cloudflare.com/cloudflare-public-v2.gpg -o /usr/share/keyrings/cloudflare-public-v2.gpg && echo "deb [signed-by=/usr/share/keyrings/cloudflare-public-v2.gpg] https://pkg.cloudflare.com/cloudflared any main" > /etc/apt/sources.list.d/cloudflared.list && DEBIAN_FRONTEND=noninteractive apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y cloudflared';
    const r2 = await runShell(aptCmd, { timeout: 240000, env: { DEBIAN_FRONTEND: 'noninteractive' } });
    const out2 = tail((r2.out || '') + '\n' + (r2.err || ''), 900);
    if (!r2.ok) {
      pushStep(steps, 'install-apt', '2. 改用 apt 源安装', false, `apt 安装也失败（退出码 ${r2.code}）：${out2 || '无输出'}`);
      errors.push('cloudflared 下载与 apt 安装均失败：' + (out2 || out1 || '无输出'));
      errors.push('修正建议：确认服务器能访问 GitHub 与 https://pkg.cloudflare.com（检查 DNS、代理或防火墙）；也可以手动下载 cloudflared-linux-amd64 到 /usr/local/bin/cloudflared 并 chmod +x 后再试');
      return st;
    }
    pushStep(steps, 'install-apt', '2. 改用 apt 源安装', true, 'apt 安装完成');
  } else {
    pushStep(steps, 'install-dl', '2. 下载安装 cloudflared', true, `已下载到 ${CLOUDFLARED_BIN}`);
  }
  st = await cloudflaredInfo();
  if (!st.installed) {
    pushStep(steps, 'install-verify', '2. 验证 cloudflared', false, '安装命令已执行，但仍找不到可用的 cloudflared 可执行文件');
    errors.push('安装后未找到 cloudflared，请检查 /usr/local/bin/cloudflared 是否存在并有执行权限');
  } else {
    pushStep(steps, 'install-verify', '2. 验证 cloudflared', true, `${st.binPath}${st.version ? ' · ' + st.version : ''}`);
  }
  return st;
}

function cloudflaredGuideStep(steps, errors, message) {
  pushStep(steps, 'need-token', '3. 需要 Cloudflare Tunnel Token', false, message || '尚未填写 Tunnel Token，无法把本机注册为 Cloudflare 命名隧道', {
    guide: [
      '打开 Cloudflare 控制台：https://one.dash.cloudflare.com/ → Networks（网络）→ Tunnels（隧道）',
      '点 Create a tunnel（创建隧道）→ 选择 Cloudflared → 起个名字（例如 stellar-port）→ 保存',
      '在安装页复制带 --token 的那一串 token（eyJ... 开头的一整段）；不需要手动运行它给的命令',
      '进入隧道 → Public Hostname（公共主机名）→ 添加：域名填你的域名，Service 填 http://127.0.0.1:' + config.PORT + '（面板端口）',
      '把 token 粘贴回本页上方输入框，再点「一键部署 Cloudflare Tunnel」',
    ],
  });
  errors.push(message || '缺少 Cloudflare Tunnel Token');
  errors.push('修正建议：按上方 5 步从 Cloudflare Zero Trust 复制 Tunnel Token 后重试；如果只是临时测试、没有自己的域名，勾选「没有域名，使用临时试用隧道」再点一键部署');
}

async function deployCloudflared(opts, steps, errors) {
  const token = clean(opts.token, 1500);
  const quick = !!opts.quick;
  pushStep(steps, 'check', '1. 检查 cloudflared 安装状态', true, '开始检测本机 cloudflared、systemd 服务与配置…');
  let st = await ensureCloudflared(steps, errors);
  if (!st.installed) return { ok: false, publicUrl: '', status: st };

  if (token) {
    if (!/^[A-Za-z0-9+/=_-]{20,1200}$/.test(token)) {
      pushStep(steps, 'token-format', '3. 校验 Tunnel Token 格式', false, 'Token 格式不对：应是以 eyJ 开头的长串（可含字母、数字、+ / = _ -），请从 Cloudflare 控制台整段复制，不要带 --token 或引号');
      errors.push('Cloudflare Tunnel Token 格式不正确，未执行安装');
      errors.push('修正建议：在 Cloudflare 控制台复制 Tunnel token（eyJ... 一整串）后粘贴重试');
      return { ok: false, publicUrl: '', status: st };
    }
    pushStep(steps, 'token-format', '3. 校验 Tunnel Token 格式', true, `格式正确（${token.length} 个字符）`);
    const cfBin = st.binPath || CLOUDFLARED_BIN;
    const inst = await runShell(`'${cfBin.replace(/'/g, '')}' service install '${token.replace(/'/g, '')}'`, { timeout: 60000 }).catch(e => ({ ok: false, code: 1, err: e.message || String(e), out: '' }));
    const instOut = tail((inst.out || '') + '\n' + (inst.err || ''), 1200);
    if (!inst.ok) {
      pushStep(steps, 'service-install', '4. 安装 Cloudflare 系统服务', false, `cloudflared service install 失败（退出码 ${inst.code}）：${instOut || '无输出'}`);
      errors.push('Cloudflare 系统服务安装失败：' + (instOut || '无输出'));
      errors.push('修正建议：确认 token 来自正确的 Tunnel（Cloudflare Zero Trust → Networks → Tunnels）；如果之前装过旧服务，可先在终端执行 systemctl disable --now cloudflared 后再重试');
      return { ok: false, publicUrl: '', status: await cloudflaredInfo() };
    }
    pushStep(steps, 'service-install', '4. 安装 Cloudflare 系统服务', true, 'cloudflared service install 已执行');
    const en = await run(config.SYSTEMCTL || 'systemctl', ['enable', 'cloudflared'], { timeout: 15000 }).catch(() => ({ ok: false, err: 'systemctl 不可用' }));
    pushStep(steps, 'enable', '5. 设置开机自启', en.ok, en.ok ? '已执行 systemctl enable cloudflared' : `启用失败：${tail(en.err || en.out || '', 400)}`);
    const rp = await run(config.SYSTEMCTL || 'systemctl', ['restart', 'cloudflared'], { timeout: 25000 }).catch(e => ({ ok: false, err: e.message || String(e) }));
    pushStep(steps, 'restart', '6. 启动 cloudflared 服务', rp.ok, rp.ok ? 'systemctl restart cloudflared 已执行' : `启动失败：${tail(rp.err || rp.out || '', 800)}`);
    if (!rp.ok) {
      errors.push('cloudflared 服务启动失败：' + tail(rp.err || rp.out || '', 500));
      errors.push('修正建议：运行 journalctl -u cloudflared -n 80 --no-pager 查看具体报错');
    }
    await sleep(4500);
    const after = await cloudflaredInfo();
    const active = after.active;
    const logTail = after.logTail || '';
    pushStep(steps, 'verify', '7. 确认隧道已连接', active,
      active ? 'cloudflared 服务正在运行；请到 Cloudflare 控制台 → Tunnels 查看连接状态，Public Hostname 指向 http://127.0.0.1:' + config.PORT : `cloudflared 服务未运行（当前状态：${(after.service && after.service.state) || 'unknown'}）。最近日志：${logTail || '暂无'}`);
    if (!active) {
      errors.push('cloudflared 安装成功但服务没有运行：' + (logTail || '无日志'));
      errors.push('修正建议：确认 Tunnel Token 属于当前账号的 Cloudflared 类型隧道且未删除；检查服务器能否访问 Cloudflare 边缘（443 出站）；必要时重启：systemctl restart cloudflared');
    } else {
      const hosts = after.configHosts || [];
      const publicUrl = hosts.length ? `https://${hosts[0]}` : '';
      return { ok: true, publicUrl, status: after };
    }
    return { ok: false, publicUrl: '', status: after };
  }

  // 已有可用服务（无 token 但之前装好并运行）
  if (!quick) {
    if (st.active) {
      pushStep(steps, 'already', '3. 检查现有 Cloudflare 服务', true, `已有服务在线：${st.activeUnit}（${st.quick ? '临时试用隧道' : '命名隧道'}）${st.quickUrl ? ' · ' + st.quickUrl : ''}`);
      return { ok: true, publicUrl: st.quickUrl || (st.configHosts && st.configHosts[0] ? 'https://' + st.configHosts[0] : ''), status: st };
    }
    cloudflaredGuideStep(steps, errors, '尚未填写 Cloudflare Tunnel Token');
    return { ok: false, needToken: true, publicUrl: '', status: st };
  }

  // 临时试用隧道：无需域名 / Token，生成 https://xxx.trycloudflare.com
  pushStep(steps, 'quick', '3. 临时试用隧道（trycloudflare）', true, '未填 Token，按你的选择创建临时公网隧道（重启后地址会变化）…');
  const cfQuickBin = st.binPath || CLOUDFLARED_BIN;
  const unitText = `[Unit]
Description=Stellar Port Cloudflare Quick Tunnel
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
ExecStart=${cfQuickBin} tunnel --no-autoupdate --url http://127.0.0.1:${config.PORT}
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
`;
  try {
    fs.writeFileSync(QUICK_UNIT_PATH, unitText, { mode: 0o644 });
    pushStep(steps, 'quick-unit', '4. 写入 systemd 服务', true, `已写入 ${QUICK_UNIT_PATH}`);
  } catch (e) {
    pushStep(steps, 'quick-unit', '4. 写入 systemd 服务', false, '写入失败：' + (e.message || e));
    errors.push('写入 ' + QUICK_UNIT_PATH + ' 失败：' + (e.message || e));
    return { ok: false, publicUrl: '', status: st };
  }
  const dr = await run(config.SYSTEMCTL || 'systemctl', ['daemon-reload'], { timeout: 15000 }).catch(e => ({ ok: false, err: e.message }));
  const en = await run(config.SYSTEMCTL || 'systemctl', ['enable', QUICK_UNIT], { timeout: 15000 }).catch(e => ({ ok: false, err: e.message }));
  const rp = await run(config.SYSTEMCTL || 'systemctl', ['restart', QUICK_UNIT], { timeout: 25000 }).catch(e => ({ ok: false, err: e.message, out: '' }));
  pushStep(steps, 'quick-start', '5. 启动临时隧道服务', !!rp.ok, rp.ok ? `已启动 ${QUICK_UNIT}` : `启动失败：${tail(rp.err || rp.out || '', 700)}`);
  await sleep(5000);
  const after = await cloudflaredInfo();
  const logTail = await journal(QUICK_UNIT, 60);
  const url = Array.from(logTail.matchAll(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/gi)).map(m => m[0]).pop() || '';
  const alive = after.units.some(u => u.unit === QUICK_UNIT && u.active);
  if (alive && url) {
    pushStep(steps, 'verify', '6. 获取临时公网地址', true, `临时地址：${url}（每次重启服务都会变化；建议尽快换成带 Token 的正式隧道或 cpolar）`);
  } else {
    pushStep(steps, 'verify', '6. 获取临时公网地址', false, alive ? '服务已启动，但 5 秒内还没在日志里拿到 trycloudflare 地址；请稍等后刷新状态查看日志' : `服务未运行。最近日志：${tail(logTail, 900) || '暂无'}`);
    errors.push(alive ? '临时隧道启动中，尚未拿到公网地址：请稍后点刷新状态，或点开日志确认 Cloudflare 是否可达' : '临时隧道服务启动失败：' + (tail(logTail, 500) || '无日志'));
    errors.push('修正建议：确认服务器能访问 Cloudflare 443 端口（curl -I https://cloudflare.com）；若网络受限请改用 cpolar');
  }
  return { ok: alive && !!url, quick: true, publicUrl: url, status: after };
}

/* ================= 部署：tailscale ================= */
async function deployTailscale(opts, steps, errors) {
  pushStep(steps, 'check', '1. 检查 Tailscale 状态', true, '开始检测本机 Tailscale 安装与登录状态…');
  let st = await tailscaleStatus();
  if (!st.installed) {
    pushStep(steps, 'install-start', '2. 自动安装 Tailscale', true, '正在执行 Tailscale 官方安装脚本…');
    const r = await runShell('curl -fsSL https://tailscale.com/install.sh | sh', { timeout: 180000, env: { DEBIAN_FRONTEND: 'noninteractive' } });
    const out = tail((r.out || '') + '\n' + (r.err || ''), 1000);
    if (!r.ok) {
      pushStep(steps, 'install', '2. 自动安装 Tailscale', false, `安装失败（退出码 ${r.code}）：${out || '无输出'}`);
      errors.push('Tailscale 安装失败：' + (out || '无输出'));
      errors.push('修正建议：检查服务器能否访问 https://tailscale.com 与软件源；也可以手动运行：curl -fsSL https://tailscale.com/install.sh | sudo sh');
      return { ok: false };
    }
    st = await tailscaleStatus();
    pushStep(steps, 'installed', '2. 自动安装 Tailscale', !!st.installed, st.installed ? `安装完成${st.version ? '（' + st.version + '）' : ''}` : '安装脚本已运行，但仍检测不到 tailscale');
    if (!st.installed) { errors.push('安装后仍未检测到 tailscale，请用终端执行 tailscale version 排查'); return { ok: false }; }
  } else {
    pushStep(steps, 'installed', '2. 安装状态', true, `已安装${st.version ? ' · ' + st.version : ''}，当前状态：${st.state}`);
  }
  if (st.running) {
    pushStep(steps, 'up', '3. 登录状态', true, `已登录并在线，Tailscale IP：${(st.ips || []).join(', ') || '未获取到'}`);
    return { ok: true, ips: st.ips || [], status: st };
  }
  pushStep(steps, 'up-start', '3. 连接 Tailscale 网络', true, '正在执行 tailscale up（最多等待 20 秒）…');
  const up = await run('tailscale', ['up', '--timeout=15s'], { timeout: 22000 }).catch(e => ({ ok: false, out: '', err: e.message || String(e), code: 1 }));
  const upOut = tail((up.out || '') + '\n' + (up.err || ''), 1200);
  await sleep(1500);
  st = await tailscaleStatus();
  if (st.running) {
    pushStep(steps, 'up', '3. 连接 Tailscale 网络', true, `连接成功，Tailscale IP：${(st.ips || []).join(', ') || '已获取'}`);
    return { ok: true, ips: st.ips || [], status: st };
  }
  const loginUrl = (String(upOut).match(/https:\/\/login\.tailscale\.com\/[a-zA-Z0-9/_-]+/) || [])[0] || '';
  pushStep(steps, 'up', '3. 连接 Tailscale 网络', false, loginUrl ? `需要先登录授权：${loginUrl}` : `连接未完成：${upOut || '无输出'}`, { loginUrl });
  if (loginUrl) {
    errors.push('这台服务器还没有登录 Tailscale：打开授权链接完成登录后，再点一次一键部署即可');
    errors.push('授权链接：' + loginUrl);
  } else {
    errors.push('tailscale up 未成功：' + (upOut || '无输出'));
    errors.push('修正建议：在终端执行 sudo tailscale up 查看具体提示；若提示需要 root 权限或 tailscaled 未启动，先执行 sudo systemctl enable --now tailscaled 再重试');
  }
  return { ok: false, needLogin: !!loginUrl, loginUrl, status: st };
}

/* ================= 公测版 1.2.2：已有个人域名一键部署（Nginx / Apache 自动识别） ================= */
function loadDomainsDb() {
  try {
    const j = JSON.parse(fs.readFileSync(DOMAINS_FILE, 'utf8'));
    return (j && Array.isArray(j.domains)) ? j : { domains: [] };
  } catch (_) { return { domains: [] }; }
}
function saveDomainsDb(db) {
  fs.mkdirSync(config.DATA_DIR, { recursive: true });
  fs.writeFileSync(DOMAINS_FILE, JSON.stringify(db, null, 2) + '\n', { mode: 0o600 });
}
function saveDomainRecord(rec) {
  const db = loadDomainsDb();
  db.domains = (db.domains || []).filter(x => x.domain !== rec.domain).concat([rec]);
  saveDomainsDb(db);
}
function listDomains() {
  const db = loadDomainsDb();
  return (db.domains || []).map(d => Object.assign({}, d, {
    confOk: !!(d.confPath && fs.existsSync(d.confPath)),
    enabledOk: !!(d.enabledPath && fs.existsSync(d.enabledPath)),
    port: Number(d.port) || (d.target === 'panel' ? config.PORT : 0),
    panelPort: d.target === 'panel' ? config.PORT : 0,
    relay: !!(d.target === 'panel' && d.port && Number(d.port) !== Number(config.PORT)),
  })).sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
}

function normalizeDomain(raw) {
  let s = clean(raw, 260).toLowerCase();
  s = s.replace(/^https?:\/\//i, '').replace(/\/.*$/, '').replace(/:\d+$/, '').replace(/\.$/, '');
  if (!s) throw httpError(400, '请填写你的个人域名，例如 panel.example.com');
  if (/\s|[\/@?#]/.test(s)) throw httpError(400, '域名格式不正确：只填域名本身，不要带 http://、路径、空格或参数');
  if (s.includes(':')) throw httpError(400, '这里请填域名（例如 panel.example.com），不要填 IPv6 地址');
  try { s = urlmod.domainToASCII(s) || s; } catch (_) { throw httpError(400, '域名格式不正确：包含无法识别的字符'); }
  s = s.toLowerCase().replace(/\.$/, '');
  if (s.length > 253) throw httpError(400, '域名太长（超过 253 个字符）');
  const labels = s.split('.');
  if (labels.length < 2) throw httpError(400, '域名格式不正确：需要是完整域名（例如 panel.example.com）');
  for (const lb of labels) {
    if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(lb)) throw httpError(400, '域名格式不正确：每一段只能由字母、数字、短横线组成，且不能以短横线开头或结尾');
  }
  if (/^\d+$/.test(labels[labels.length - 1])) throw httpError(400, '域名格式不正确：这里需要填域名，不能填 IP 地址');
  if (s === 'localhost' || s === 'localhost.localdomain' || /\.local$/.test(s)) throw httpError(400, '不能使用 localhost 或 .local 域名，请填写你自己的公网/局域网可解析域名');
  return s;
}

function normalizeIp(v) {
  let s = String(v == null ? '' : v).trim().toLowerCase().replace(/^\[|\]$/g, '');
  const z = s.indexOf('%');
  if (z > 0) s = s.slice(0, z);
  if (s.startsWith('::ffff:') && net.isIP(s.slice(7)) === 4) s = s.slice(7);
  if (net.isIP(s) !== 6) return net.isIP(s) ? s : '';
  try { return new urlmod.URL('http://[' + s + ']/').hostname.replace(/^\[|\]$/g, ''); } catch (_) { return s; }
}

function collectServerIps(host) {
  const out = new Set();
  const add = (raw) => {
    const ip = normalizeIp(raw);
    if (!ip) return;
    if (ip === '::1' || /^127\./.test(ip) || /^169\.254\./.test(ip) || /^fe80:/.test(ip)) return;
    // 排除 Tailscale 100.64.0.0/10：个人域名通常不会解析到私有星链地址
    if (/^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(ip)) return;
    out.add(ip);
  };
  for (const x of ((host && host.ips) || [])) add(typeof x === 'string' ? x : (x && x.ip) || '');
  return Array.from(out);
}

let _pubIpCache = { at: 0, ips: [] };
function httpsText(u, ms) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => { if (!done) { done = true; resolve(v); } };
    let req = null;
    try {
      req = https.get(u, { timeout: ms, headers: { 'User-Agent': 'stellar-port/4.9' } }, (res) => {
        let d = '';
        res.setEncoding('utf8');
        res.on('data', (c) => { d += c; if (d.length > 200) { try { req.destroy(); } catch (_) {} } });
        res.on('end', () => finish(d.trim()));
        res.on('error', () => finish(''));
      });
    } catch (_) { return finish(''); }
    req.on('timeout', () => { try { req.destroy(); } catch (_) {} finish(''); });
    req.on('error', () => finish(''));
    const tm = setTimeout(() => { try { req.destroy(); } catch (_) {} finish(''); }, ms + 400);
    if (tm && tm.unref) tm.unref();
  });
}
async function detectPublicIps() {
  if (Date.now() - _pubIpCache.at < 300000) return _pubIpCache.ips.slice();
  const urls = [
    'https://api64.ipify.org', 'https://ipinfo.io/ip', 'https://ifconfig.me/ip',
    'https://v6.ident.me', 'https://ipv4.icanhazip.com',
  ];
  const texts = await Promise.all(urls.map(u => httpsText(u, 3800)));
  const ips = [];
  for (const t of texts) {
    const line = String(t || '').split(/\s+/)[0] || '';
    const ip = normalizeIp(line);
    if (ip && !ips.includes(ip)) ips.push(ip);
  }
  _pubIpCache = { at: ips.length ? Date.now() : Date.now() - 240000, ips };
  return ips.slice();
}

async function resolveDomainIps(domain) {
  const tasks = [
    dns.resolve4(domain).then(x => ({ ok: true, ips: x })).catch(e => ({ ok: false, err: e })),
    dns.resolve6(domain).then(x => ({ ok: true, ips: x })).catch(e => ({ ok: false, err: e })),
  ];
  const res = await Promise.race([Promise.all(tasks), sleep(8000).then(() => null)]);
  if (!res) return { ips: [], error: 'DNS 查询超时' };
  const ips = [];
  const errs = [];
  for (const r of res) {
    if (r.ok && Array.isArray(r.ips)) {
      for (const raw of r.ips) { const ip = normalizeIp(raw); if (ip && !ips.includes(ip)) ips.push(ip); }
    } else if (r.err) errs.push(r.err.code || r.err.message || '查询失败');
  }
  return { ips, error: ips.length ? '' : (errs.join(' / ') || '未查询到 A / AAAA 记录') };
}

async function port80Owner() {
  const r = await run('/bin/bash', ['-lc', 'ss -ltnp 2>/dev/null || true'], { timeout: 5000 }).catch(() => ({ out: '' }));
  const lines = String(r.out || '').split('\n').filter(l => /:80\s/.test(l));
  return { lines, text: lines.join('\n') };
}

function domainSitePaths(wsType, domain) {
  const siteId = DOMAIN_CONF_PREFIX + domain;
  if (wsType === 'apache') {
    return { siteId, confPath: `/etc/apache2/sites-available/${siteId}.conf`, enabledPath: `/etc/apache2/sites-enabled/${siteId}.conf` };
  }
  return {
    siteId,
    confPath: path.join(config.NGINX_AVAILABLE_DIR, siteId + '.conf'),
    enabledPath: path.join(config.NGINX_ENABLED_DIR, siteId + '.conf'),
  };
}

async function testWebServer(ws) {
  if (ws.type === 'nginx') return run(ws.bin, ['-t'], { timeout: 15000 });
  return run(ws.bin, ['configtest'], { timeout: 15000 });
}
async function reloadWebServer(ws) {
  if (ws.type === 'nginx') {
    let r = await run(config.SYSTEMCTL || 'systemctl', ['reload', 'nginx'], { timeout: 15000 }).catch(e => ({ ok: false, err: e.message || String(e), out: '' }));
    if (!r.ok) r = await run(config.SYSTEMCTL || 'systemctl', ['restart', 'nginx'], { timeout: 20000 }).catch(e => ({ ok: false, err: e.message || String(e), out: '' }));
    return r;
  }
  return runShell('systemctl reload apache2 2>&1 || apache2ctl graceful 2>&1', { timeout: 20000 }).catch(e => ({ ok: false, err: e.message || String(e), out: '' }));
}
async function enableSite(ws) {
  if (ws.type === 'nginx') {
    fs.mkdirSync(path.dirname(ws.enabledPath), { recursive: true });
    try { fs.unlinkSync(ws.enabledPath); } catch (_) {}
    try { fs.symlinkSync(ws.confPath, ws.enabledPath); } catch (_) { fs.copyFileSync(ws.confPath, ws.enabledPath); }
    return { ok: true, out: '' };
  }
  return runShell(`a2ensite ${ws.siteId}.conf 2>&1`, { timeout: 15000 }).catch(e => ({ ok: false, out: e.message || String(e) }));
}
async function disableSite(ws, removeConf) {
  if (ws.type === 'nginx') {
    try { fs.unlinkSync(ws.enabledPath); } catch (_) {}
    if (removeConf) { try { fs.unlinkSync(ws.confPath); } catch (_) {} }
    return;
  }
  await runShell(`a2dissite ${ws.siteId}.conf 2>&1 || true`, { timeout: 15000 }).catch(() => null);
  try { fs.unlinkSync(ws.enabledPath); } catch (_) {}
  if (removeConf) {
    try { fs.unlinkSync(ws.confPath); } catch (_) {}
    await runShell(`rm -f /etc/apache2/sites-available/${ws.siteId}.conf 2>/dev/null || true`, { timeout: 8000 }).catch(() => null);
  }
}
async function revertSite(ws, prevContent, prevEnabled) {
  try {
    if (prevContent != null) {
      fs.writeFileSync(ws.confPath, prevContent, { mode: 0o644 });
      if (prevEnabled) await enableSite(ws); else await disableSite(ws, false);
    } else {
      await disableSite(ws, true);
    }
    await reloadWebServer(ws);
  } catch (_) {}
}
async function applySiteConfig(ws, content) {
  let prevContent = null;
  try { prevContent = fs.readFileSync(ws.confPath, 'utf8'); } catch (_) {}
  const prevEnabled = fs.existsSync(ws.enabledPath);
  fs.mkdirSync(path.dirname(ws.confPath), { recursive: true });
  fs.writeFileSync(ws.confPath, content, { mode: 0o644 });
  const en = await enableSite(ws);
  if (!en.ok) {
    await revertSite(ws, prevContent, prevEnabled);
    return { ok: false, step: '启用站点', output: tail((en.out || '') + (en.err || ''), 500) };
  }
  const t = await testWebServer(ws);
  if (!t.ok) {
    const out = tail(((t.out || '') + '\n' + (t.err || '')).trim(), 600);
    await revertSite(ws, prevContent, prevEnabled);
    return { ok: false, step: (ws.type === 'nginx' ? 'nginx -t 配置检测' : 'apache2ctl configtest 配置检测'), output: out || '配置检测未通过' };
  }
  const rel = await reloadWebServer(ws);
  if (!rel.ok) {
    const out = tail(((rel.out || '') + '\n' + (rel.err || '')).trim(), 600);
    await revertSite(ws, prevContent, prevEnabled);
    return { ok: false, step: '重载 Web 服务器', output: out || '重载失败' };
  }
  return { ok: true, prevContent, prevEnabled };
}

async function ensureWebServer(steps, errors) {
  const own = await port80Owner();
  let type = 'nginx';
  if (own.lines.length) {
    if (/apache2|httpd/i.test(own.text)) type = 'apache';
    else if (/\bnginx\b/i.test(own.text)) type = 'nginx';
    else {
      pushStep(steps, 'webserver', '3. 检查 80 端口和 Web 服务器', false, '80 端口被其他程序占用：' + tail(own.text, 220));
      errors.push('服务器的 80 端口已被其他程序占用（' + tail(own.text, 160) + '），无法让域名直接访问。');
      errors.push('修正建议：先停掉占用 80 端口的程序，或把它的端口改掉，再回来重新点「一键部署到我的域名」。');
      return null;
    }
  }
  if (type === 'apache') {
    let bin = (await which('apache2ctl')) || (await which('apachectl'));
    if (!bin) {
      pushStep(steps, 'webserver', '3. 检查 Apache', false, '80 端口由 Apache 占用，但找不到 apache2ctl');
      errors.push('检测到 Apache 在运行但找不到 apache2ctl，请确认 Apache 安装完整。');
      return null;
    }
    await runShell('a2enmod proxy proxy_http proxy_wstunnel rewrite headers ssl 2>&1 || true', { timeout: 30000 });
    const ws = Object.assign({ type: 'apache', bin }, domainSitePaths('apache', 'placeholder'));
    const t0 = await run(bin, ['configtest'], { timeout: 15000 });
    if (!t0.ok) {
      pushStep(steps, 'webserver', '3. 检查 Apache', false, 'Apache 现有配置检测未通过：' + tail(((t0.out || '') + (t0.err || '')), 400));
      errors.push('Apache 当前配置本身没有通过 configtest，请先在服务器执行 sudo apache2ctl configtest 修复后再部署域名。');
      return null;
    }
    pushStep(steps, 'webserver', '3. 准备 Web 服务器（Apache 反向代理）', true, '80 端口由 Apache 使用：会新增独立域名虚拟主机，不改动已有网站；已启用反向代理、WebSocket 与 SSL 所需模块');
    return ws;
  }
  // Nginx（已占用 80，或 80 空闲时启用）
  let bin = await which('nginx');
  if (!bin) {
    pushStep(steps, 'webserver-install', '3. 安装 Nginx', true, '未检测到 Nginx，正在通过 apt 安装…');
    const r = await runShell('apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq nginx', { timeout: 240000, env: { DEBIAN_FRONTEND: 'noninteractive' } });
    bin = await which('nginx');
    if (!bin) {
      const out = tail(((r.out || '') + '\n' + (r.err || '')), 500);
      pushStep(steps, 'webserver-install', '3. 安装 Nginx', false, out || 'apt 安装未成功');
      errors.push('Nginx 安装失败：' + (out || 'apt-get 未安装成功') + '；修正建议：确认服务器能访问 apt 软件源后重试。');
      return null;
    }
  }
  const ws = Object.assign({ type: 'nginx', bin }, domainSitePaths('nginx', 'placeholder'));
  const t0 = await run(bin, ['-t'], { timeout: 15000 });
  if (!t0.ok) {
    pushStep(steps, 'webserver', '3. 检查 Nginx', false, 'Nginx 现有配置检测未通过：' + tail(((t0.out || '') + (t0.err || '')), 400));
    errors.push('Nginx 当前配置本身没有通过 nginx -t，请先在服务器执行 sudo nginx -t 查看并修复已有站点配置后再部署域名。');
    return null;
  }
  if (!own.lines.length) {
    const st = await run(config.SYSTEMCTL || 'systemctl', ['enable', '--now', 'nginx'], { timeout: 30000 }).catch(e => ({ ok: false, err: e.message || String(e), out: '' }));
    if (!st.ok) {
      const j = await journal('nginx', 40);
      pushStep(steps, 'webserver-start', '3. 启动 Nginx', false, tail(((st.err || st.out || '') + '\n' + j), 500));
      errors.push('Nginx 已安装但启动失败：' + tail(((st.err || st.out || j)), 400));
      errors.push('修正建议：执行 journalctl -u nginx -n 50 --no-pager 查看原因；常见为 80 端口冲突或已有站点配置有误。');
      return null;
    }
    pushStep(steps, 'webserver', '3. 准备 Web 服务器（Nginx 反向代理）', true, '80 端口空闲：已启动 Nginx，将新增独立域名站点');
  } else {
    pushStep(steps, 'webserver', '3. 准备 Web 服务器（Nginx 反向代理）', true, 'Nginx 正在使用 80 端口：将新增独立域名站点，不改动已有站点');
  }
  return ws;
}

function nginxHttpBlock(domain, upstream, port, ipv6) {
  const lp6 = ipv6 ? '\n    listen [::]:80;' : '';
  return `    location ^~ /.well-known/acme-challenge/ {
        root ${ACME_ROOT};
        default_type text/plain;
        try_files $uri =404;
    }

    location / {
        proxy_pass ${upstream};
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto http;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection $http_connection;
        proxy_read_timeout 600s;
        proxy_send_timeout 600s;
        proxy_buffering off;
        proxy_request_buffering off;
    }
`;
}
function nginxConfig(domain, upstream, port, httpsOn, ipv6) {
  const lp6 = ipv6 ? '\n    listen [::]:80;' : '';
  const h6 = ipv6 ? '\n    listen [::]:443 ssl http2;' : '';
  if (!httpsOn) {
    return `# Managed by Stellar Port 公测版 1.2.2 — 已有个人域名一键部署\nserver {\n    listen 80;${lp6}\n    server_name ${domain};\n    client_max_body_size 0;\n\n${nginxHttpBlock(domain, upstream, port, ipv6)}}\n`;
  }
  return `# Managed by Stellar Port 公测版 1.2.2 — 已有个人域名一键部署\nserver {\n    listen 80;${lp6}\n    server_name ${domain};\n    client_max_body_size 0;\n\n    location ^~ /.well-known/acme-challenge/ {\n        root ${ACME_ROOT};\n        default_type text/plain;\n        try_files $uri =404;\n    }\n\n    location / {\n        return 301 https://$host$request_uri;\n    }\n}\n\nserver {\n    listen 443 ssl http2;${h6}\n    server_name ${domain};\n    client_max_body_size 0;\n    ssl_certificate /etc/letsencrypt/live/${domain}/fullchain.pem;\n    ssl_certificate_key /etc/letsencrypt/live/${domain}/privkey.pem;\n    ssl_protocols TLSv1.2 TLSv1.3;\n    ssl_prefer_server_ciphers off;\n\n    location / {\n        proxy_pass ${upstream};\n        proxy_http_version 1.1;\n        proxy_set_header Host $host;\n        proxy_set_header X-Real-IP $remote_addr;\n        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;\n        proxy_set_header X-Forwarded-Proto https;\n        proxy_set_header Upgrade $http_upgrade;\n        proxy_set_header Connection $http_connection;\n        proxy_read_timeout 600s;\n        proxy_send_timeout 600s;\n        proxy_buffering off;\n        proxy_request_buffering off;\n    }\n}\n`;
}
function apacheProxyBlock(upstream, port, proto) {
  return `    ProxyPreserveHost On
    ProxyRequests Off
    ProxyTimeout 600

    Alias /.well-known/acme-challenge/ ${ACME_ROOT}/
    <Directory "${ACME_ROOT}">
        Options None
        AllowOverride None
        Require all granted
    </Directory>
    ProxyPass /.well-known/acme-challenge/ !

    RewriteEngine On
    RewriteCond %{HTTP:Upgrade} =websocket [NC]
    RewriteRule ^/(.*)$ ws://127.0.0.1:${port}/$1 [P,L]

    ProxyPass / ${upstream}/ retry=0 timeout=600
    ProxyPassReverse / ${upstream}/
    RequestHeader set X-Forwarded-Proto "${proto}"
`;
}
function apacheConfig(domain, upstream, port, httpsOn) {
  const safeDomain = domain.replace(/[^a-z0-9.-]/gi, '_');
  const logs = `    ErrorLog \${APACHE_LOG_DIR}/stellar-domain-${safeDomain}-error.log\n    CustomLog \${APACHE_LOG_DIR}/stellar-domain-${safeDomain}-access.log combined`;
  if (!httpsOn) {
    return `# Managed by Stellar Port 公测版 1.2.2 — 已有个人域名一键部署\n<VirtualHost *:80>\n    ServerName ${domain}\n${apacheProxyBlock(upstream, port, 'http')}\n${logs}\n</VirtualHost>\n`;
  }
  return `# Managed by Stellar Port 公测版 1.2.2 — 已有个人域名一键部署\n<VirtualHost *:80>\n    ServerName ${domain}\n    Alias /.well-known/acme-challenge/ ${ACME_ROOT}/\n    <Directory "${ACME_ROOT}">\n        Options None\n        AllowOverride None\n        Require all granted\n    </Directory>\n    RewriteEngine On\n    RewriteCond %{REQUEST_URI} !^\\.well-known/acme-challenge/ [NC]\n    RewriteRule ^ https://\${HTTP_HOST}\${REQUEST_URI} [R=301,L]\n${logs}\n</VirtualHost>\n\n<VirtualHost *:443>\n    ServerName ${domain}\n    SSLEngine on\n    SSLCertificateFile /etc/letsencrypt/live/${domain}/fullchain.pem\n    SSLCertificateKeyFile /etc/letsencrypt/live/${domain}/privkey.pem\n    SSLProtocol all -SSLv3 -TLSv1 -TLSv1.1\n${apacheProxyBlock(upstream, port, 'https')}\n${logs}\n</VirtualHost>\n`;
}

async function certbotUsable(bin) {
  try {
    const v = await run(bin, ['--version'], { timeout: 10000 });
    const text = ((v.out || '') + '\n' + (v.err || '')).trim();
    return !!v.ok && /certbot/i.test(text) && !/Traceback|Error|error:/i.test(text);
  } catch (_) { return false; }
}

function writeAcmeCron() {
  // 写入系统级每日续期定时任务（acme.sh 单文件安装默认不会自动装 cron）
  try {
    fs.writeFileSync('/etc/cron.d/stellar-acme',
      'SHELL=/bin/sh\nPATH=/usr/local/sbin:/usr/local/bin:/sbin:/bin:/usr/sbin:/usr/bin\n' +
      '17 3 * * * root "' + ACME_SH_BIN + '" --cron --home "' + ACME_SH_HOME + '" >/dev/null 2>&1\n',
      { mode: 0o644 });
  } catch (_) {}
}

async function ensureAcmeSh() {
  try { if (fs.existsSync(ACME_SH_BIN)) { writeAcmeCron(); return ACME_SH_BIN; } } catch (_) {}
  const urls = [
    'https://raw.githubusercontent.com/acmesh-official/acme.sh/master/acme.sh',
    'https://gitee.com/neilpang/acme.sh/raw/master/acme.sh',
  ];
  for (const u of urls) {
    const cmd = `mkdir -p ${ACME_SH_HOME} && rm -f ${ACME_SH_BIN}.tmp && curl -fsSL --max-time 30 -o ${ACME_SH_BIN}.tmp ${u} && [ -s ${ACME_SH_BIN}.tmp ] && grep -q 'acme.sh' ${ACME_SH_BIN}.tmp && chmod +x ${ACME_SH_BIN}.tmp && mv -f ${ACME_SH_BIN}.tmp ${ACME_SH_BIN}`;
    const r = await runShell(cmd, { timeout: 45000 }).catch(() => ({ ok: false }));
    if (r.ok) {
      writeAcmeCron();
      return ACME_SH_BIN;
    }
  }
  return '';
}

function certErrorText(s) {
  const lines = maskSecrets(String(s || '')).replace(/\r/g, '').split('\n').map(x => x.trim()).filter(Boolean);
  const useful = lines.filter(l => !/Please add '--debug'|How-to-debug|See: https?:\/\/|^\s*\[/i.test(l));
  const base = useful.length ? useful : lines;
  const key = base.filter(l => /Invalid status|Verification error|DNS problem|no valid|Timeout|timed out|challenge|Failed|Error|错误|无法/i.test(l));
  const pick = (key.length ? key.slice(-2) : base.slice(-2)).join(' ')
    .replace(/\[[^\]]*\]\s*/g, '').replace(/See: https?:\/\/\S+/g, '').trim();
  return pick.slice(-420);
}

async function issueCertificate(domain, email, steps) {
  const fullchain = `/etc/letsencrypt/live/${domain}/fullchain.pem`;
  const privkey = `/etc/letsencrypt/live/${domain}/privkey.pem`;
  const label = '7. 申请 Let\'s Encrypt 免费 HTTPS 证书';
  // 首选：系统里能正常运行的 certbot（多数服务器直接可用）
  let certBot = await which('certbot');
  if (certBot && await certbotUsable(certBot)) {
    const args = ['certonly', '--webroot', '-w', ACME_ROOT, '-d', domain, '--non-interactive', '--agree-tos', '--no-eff-email', '--keep-until-expiring'];
    if (email) args.push('--email', email); else args.push('--register-unsafely-without-email');
    const cr = await run(certBot, args, { timeout: 180000 });
    if (!cr.ok || !fs.existsSync(fullchain) || !fs.existsSync(privkey)) {
      throw new Error(certErrorText((cr.out || '') + '\n' + (cr.err || '')) || 'certbot 未返回成功');
    }
    return { fullchain, privkey, tool: 'certbot' };
  }
  // certbot 缺失或系统 Python 环境异常（如 apt 版 certbot 导入 josepy 报错）→ 改用纯 shell 的 acme.sh
  const acme = await ensureAcmeSh();
  if (acme) {
    if (email) {
      await run(acme, ['--register-account', '--server', 'letsencrypt', '--home', ACME_SH_HOME, '-m', email], { timeout: 30000 }).catch(() => null);
    }
    const ir = await run(acme, ['--issue', '--server', 'letsencrypt', '--home', ACME_SH_HOME, '-d', domain, '-w', ACME_ROOT], { timeout: 180000 });
    if (!ir.ok) {
      throw new Error(certErrorText((ir.out || '') + '\n' + (ir.err || '')) || 'acme.sh 未返回成功');
    }
    await runShell(`mkdir -p /etc/letsencrypt/live/${domain}`, { timeout: 10000 });
    const ins = await run(acme, ['--install-cert', '--home', ACME_SH_HOME, '-d', domain, '--fullchain-file', fullchain, '--key-file', privkey, '--reloadcmd', 'systemctl reload nginx 2>/dev/null || systemctl reload apache2 2>/dev/null || true'], { timeout: 30000 });
    if (!ins.ok || !fs.existsSync(fullchain) || !fs.existsSync(privkey)) {
      throw new Error(tail(((ins.out || '') + '\n' + (ins.err || '')).trim(), 420) || 'acme.sh 安装证书失败');
    }
    return { fullchain, privkey, tool: 'acme.sh' };
  }
  // acme.sh 也下载不了：最后尝试 apt 安装 certbot 并确认可运行
  if (!certBot) {
    pushStep(steps, 'certbot-install', '安装 Certbot（Let\'s Encrypt）', true, '首次启用自动 HTTPS，正在通过 apt 安装 certbot…');
    await runShell('apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq certbot', { timeout: 240000, env: { DEBIAN_FRONTEND: 'noninteractive' } });
    certBot = await which('certbot');
  }
  if (!certBot) throw new Error('证书工具不可用：certbot 未安装，acme.sh 也无法下载（请检查服务器网络）');
  if (!(await certbotUsable(certBot))) {
    const v = await run(certBot, ['--version'], { timeout: 8000 }).catch(() => ({ out: '', err: '' }));
    throw new Error('系统 certbot 无法运行：' + tail(((v.out || '') + '\n' + (v.err || '')).trim(), 300));
  }
  return issueCertificate(domain, email, steps);
}

async function curlProbe(args) {
  const r = await run('curl', ['-sS', '-o', '/dev/null', '-w', '%{http_code}', '--max-time', '12'].concat(args), { timeout: 18000 }).catch(e => ({ ok: false, out: '', err: e.message || String(e) }));
  const raw = String(r.out || '').trim();
  const code = /^\d{3}$/.test(raw) ? raw : '000';
  const ok = !!r.ok && code !== '000' && !/^50[234]$/.test(code);
  return { ok, code, detail: tail((r.out || '') + ' ' + (r.err || ''), 220) };
}

/* ================= 公测版 1.2.2：域名发布端口（可选自定义 / 自动选空闲端口并转发到面板） ================= */
function readRelayDb() {
  try {
    const j = JSON.parse(fs.readFileSync(RELAYS_FILE, 'utf8'));
    return (j && Array.isArray(j.relays)) ? j.relays : [];
  } catch (_) { return []; }
}
function saveRelayDb() {
  try {
    fs.mkdirSync(config.DATA_DIR, { recursive: true });
    const relays = Array.from(panelRelays.keys()).map(port => ({ port, targetPort: config.PORT }));
    fs.writeFileSync(RELAYS_FILE, JSON.stringify({ relays }, null, 2) + '\n', { mode: 0o600 });
  } catch (_) {}
}
function probeTcpPort(port, host) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => { if (done) return; done = true; resolve(v); };
    let sock = null;
    try { sock = net.connect({ host: host || '127.0.0.1', port }); } catch (_) { return finish(false); }
    sock.setTimeout(450);
    sock.once('connect', () => { try { sock.destroy(); } catch (_) {} finish(true); });
    sock.once('timeout', () => { try { sock.destroy(); } catch (_) {} finish(false); });
    sock.once('error', () => finish(false));
  });
}
function canListenPanelPort(port) {
  return new Promise((resolve) => {
    let done = false;
    const srv = net.createServer();
    const finish = (v) => { if (done) return; done = true; try { srv.close(); } catch (_) {} resolve(v); };
    srv.once('error', () => finish(false));
    srv.listen({ host: '127.0.0.1', port, exclusive: true }, () => finish(true));
  });
}
function normalizePanelPort(raw) {
  const s = clean(raw, 10);
  if (!s) return null;
  if (!/^\d{2,5}$/.test(s)) throw httpError(400, '端口格式不正确：请填写 1024–65535 的数字，或留空由系统自动选择空闲端口');
  const n = Number(s);
  if (!Number.isInteger(n) || n < 1024 || n > 65535) throw httpError(400, '端口范围是 1024–65535，请不要填 80 / 443 等系统端口');
  return n;
}
async function findFreePanelPort(exclude) {
  const cur = Number(config.PORT) || 8787;
  const skip = new Set([80, 443, cur].concat(Array.isArray(exclude) ? exclude : (exclude ? [exclude] : [])));
  const cands = [];
  for (let p = Math.max(1024, cur + 1); p <= Math.min(65535, cur + 100); p++) cands.push(p);
  for (let p = 18000; p <= 18999; p++) cands.push(p);
  for (let p = 20000; p <= 20100; p++) cands.push(p);
  for (let p = 9000; p <= 9100; p++) cands.push(p);
  for (const p of cands) {
    if (skip.has(p) || panelRelays.has(p)) continue;
    if (await canListenPanelPort(p)) return p;
  }
  throw httpError(500, '没有找到可用的空闲端口，请手动填写一个 1024–65535 的空闲端口');
}
async function startPanelRelay(port, targetPort) {
  if (port === targetPort) return { port, relay: false };
  if (panelRelays.has(port)) {
    const ex = panelRelays.get(port);
    if (Number(ex.targetPort) === Number(targetPort)) return { port, relay: true };
    throw httpError(400, `端口 ${port} 已被本面板上另一个转发占用，请换一个端口`);
  }
  if (!(await canListenPanelPort(port))) {
    throw httpError(400, `端口 ${port} 已被占用，请换一个端口，或留空由系统自动选择空闲端口。`);
  }
  const entry = { port, targetPort, sockets: new Set(), createdAt: nowIso() };
  const srv = net.createServer((client) => {
    const up = net.connect({ host: '127.0.0.1', port: targetPort });
    entry.sockets.add(client); entry.sockets.add(up);
    const closeBoth = () => {
      try { client.destroy(); } catch (_) {}
      try { up.destroy(); } catch (_) {}
      entry.sockets.delete(client); entry.sockets.delete(up);
    };
    client.on('error', closeBoth); up.on('error', closeBoth);
    client.on('close', () => { entry.sockets.delete(client); try { up.destroy(); } catch (_) {} });
    up.on('close', () => { entry.sockets.delete(up); try { client.destroy(); } catch (_) {} });
    client.pipe(up); up.pipe(client);
  });
  await new Promise((resolve, reject) => {
    srv.once('error', (e) => reject(httpError(400, `无法监听端口 ${port}：${e.code || e.message || e}`)));
    srv.listen(port, '127.0.0.1', resolve);
  });
  srv.on('error', () => {});
  entry.server = srv;
  panelRelays.set(port, entry);
  saveRelayDb();
  return { port, relay: true };
}
function closePanelRelay(port) {
  const p = Number(port);
  const entry = panelRelays.get(p);
  if (!entry) return;
  try { for (const s of entry.sockets) { try { s.destroy(); } catch (_) {} } } catch (_) {}
  try { entry.server.close(); } catch (_) {}
  panelRelays.delete(p);
  saveRelayDb();
}
function restorePanelRelays() {
  const saved = readRelayDb();
  if (!saved.length) return;
  (async () => {
    for (const r of saved) {
      const port = Number(r && r.port);
      if (!Number.isInteger(port) || port < 1024 || port > 65535 || port === Number(config.PORT)) continue;
      try { await startPanelRelay(port, config.PORT); } catch (_) {}
    }
  })();
}
async function resolvePanelPort(raw) {
  const cur = Number(config.PORT) || 8787;
  const requested = normalizePanelPort(raw);
  if (requested == null) {
    const port = await findFreePanelPort([cur]);
    return { port, mode: 'auto', relay: port !== cur, targetPort: cur };
  }
  if (requested === cur) return { port: cur, mode: 'current', relay: false, targetPort: cur };
  if (panelRelays.has(requested)) return { port: requested, mode: 'custom', relay: true, targetPort: cur };
  if (!(await canListenPanelPort(requested))) {
    let suggestion = 0;
    try { suggestion = await findFreePanelPort([cur, requested]); } catch (_) {}
    const err = httpError(400, `端口 ${requested} 已被占用，请换一个端口，或留空由系统自动选择空闲端口。${suggestion ? '（可用建议：' + suggestion + '）' : ''}`);
    err.suggestedPort = suggestion || 0;
    throw err;
  }
  return { port: requested, mode: 'custom', relay: true, targetPort: cur };
}
async function suggestPanelPort() {
  const port = await findFreePanelPort([Number(config.PORT) || 8787]);
  return { ok: true, current: Number(config.PORT) || 8787, port, free: true, usable: true, message: `已选择空闲端口 ${port}（会转发到当前面板端口 ${config.PORT}）` };
}
async function checkPanelPort(raw) {
  const cur = Number(config.PORT) || 8787;
  const requested = normalizePanelPort(raw);
  if (requested == null) return suggestPanelPort();
  if (requested === cur) return { ok: true, current: cur, port: cur, free: false, usable: true, message: `${cur} 是当前面板正在使用的端口，可以直接使用` };
  if (panelRelays.has(requested)) return { ok: true, current: cur, port: requested, free: false, usable: true, message: `${requested} 已由本面板转发到 ${cur}，可以直接使用` };
  if (await canListenPanelPort(requested)) return { ok: true, current: cur, port: requested, free: true, usable: true, message: `端口 ${requested} 当前空闲，部署时会自动转发到面板 ${cur} 端口` };
  let suggestion = 0;
  try { suggestion = await findFreePanelPort([cur, requested]); } catch (_) {}
  return { ok: true, current: cur, port: requested, free: false, usable: false, suggestedPort: suggestion, message: `端口 ${requested} 已被占用${suggestion ? '，可改用空闲端口 ' + suggestion : ''}` };
}
restorePanelRelays();

async function deployDomain(opts, steps, errors, warnings) {
  const o = opts || {};
  let domain = '';
  try { domain = normalizeDomain(o.domain); }
  catch (e) {
    pushStep(steps, 'input', '1. 校验 Domain 格式', false, e.message || String(e));
    errors.push((e && e.message) || '域名格式不正确');
    errors.push('修正建议：填写完整域名，例如 panel.example.com（不要带 http:// 或路径）；域名需要提前在域名服务商处解析到这台服务器。');
    return { ok: false };
  }
  const email = clean(o.email, 160);
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    pushStep(steps, 'input', '1. 校验输入内容', false, '证书邮箱格式不正确：' + email);
    errors.push('证书邮箱格式不正确（例如 name@example.com）；也可以留空不填邮箱。');
    return { ok: false };
  }
  const sslWanted = o.ssl !== false && o.ssl !== 'false' && o.ssl !== 0;
  const appId = clean(o.appId, 80);
  let upstream = `http://127.0.0.1:${config.PORT}`;
  let target = 'panel';
  let appName = '';
  let upstreamPort = config.PORT;
  let panelPortInfo = null;
  if (appId && appId !== 'panel') {
    let rec = null;
    try { rec = require('./pkgdeploy').getDeployment(appId); } catch (_) {}
    if (!rec) {
      pushStep(steps, 'input', '1. 校验要发布的内容', false, '找不到 ZIP 部署记录：' + appId);
      errors.push('你选择要发布到域名的 ZIP 应用不存在（可能已被删除）；请重新选择「星港中枢面板」或先在「ZIP 包 · 一键部署」部署网站。');
      return { ok: false };
    }
    target = 'app';
    appName = rec.name || appId;
    upstreamPort = Number(rec.port);
    if (!upstreamPort) {
      pushStep(steps, 'input', '1. 校验要发布的内容', false, '这个 ZIP 部署没有可用端口');
      errors.push('这个 ZIP 应用没有可用端口，请重新部署一次。');
      return { ok: false };
    }
    upstream = `http://127.0.0.1:${upstreamPort}`;
  }
  if (target === 'panel') {
    try { panelPortInfo = await resolvePanelPort(o.port); }
    catch (e) {
      const msg = (e && e.message) || String(e);
      pushStep(steps, 'input', '1. 校验面板端口', false, msg);
      errors.push(msg);
      errors.push('修正建议：把「面板本机端口」留空会自动挑一个未被占用的空闲端口；想固定端口就填 1024–65535 的空闲端口，不能和现有程序冲突。');
      return { ok: false };
    }
    upstreamPort = panelPortInfo.port;
    upstream = `http://127.0.0.1:${upstreamPort}`;
  }
  const targetDesc = target === 'app' ? `ZIP 应用「${appName}」（端口 ${upstreamPort}）`
    : (panelPortInfo && panelPortInfo.relay
      ? `星港中枢面板（本机端口 ${upstreamPort}，${panelPortInfo.mode === 'auto' ? '自动选空闲端口' : '自定义端口'} → 转发到当前面板 ${config.PORT} 端口）`
      : `星港中枢面板（端口 ${upstreamPort}）`);
  pushStep(steps, 'input', '1. 校验域名与发布目标', true, `域名：${domain} → ${targetDesc}${sslWanted ? '；将尝试自动 HTTPS' : '；仅 HTTP'}`);

  // 2) DNS 检查（只保留一条最终结果步骤）
  const dnsRes = await resolveDomainIps(domain);
  const host = system.hostInfo();
  const localIps = collectServerIps(host);
  const pubIps = await detectPublicIps();
  const serverIps = Array.from(new Set(localIps.concat(pubIps)));
  if (!dnsRes.ips.length) {
    const hintIps = serverIps.slice(0, 4).join(' / ') || '服务器公网 IP';
    pushStep(steps, 'dns', '2. 检查域名解析', false, `查询不到 ${domain} 的 A/AAAA 记录（${dnsRes.error || '无解析'}）`);
    errors.push(`域名 ${domain} 还没有解析记录。请到域名服务商添加 A 记录指向 ${hintIps}${serverIps.some(x => x.includes(':')) ? '（或用 AAAA 指向服务器的公网 IPv6）' : ''}，等 DNS 生效后再点一次一键部署。`);
    errors.push('修正建议：在终端执行 dig +short A ' + domain + ' 确认返回服务器 IP；如果使用了 Cloudflare 代理（小黄云），请改为仅 DNS（灰云），否则证书签发与本机比对都会失败。');
    return { ok: false };
  }
  const resolvedMatch = dnsRes.ips.filter(ip => serverIps.includes(ip));
  const privateResolved = dnsRes.ips.filter(ip => /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|127\.)/.test(ip));
  if (!resolvedMatch.length) {
    pushStep(steps, 'dns', '2. 检查域名解析', false, `域名当前解析到 ${dnsRes.ips.join(', ')}；本机检测到的地址是 ${serverIps.slice(0, 6).join(', ') || '未知'}`);
    const hint = pubIps.filter(ip => net.isIP(ip) === 4)[0] || pubIps[0] || localIps.filter(ip => !/^(10\.|192\.168\.|172\.)/.test(ip))[0] || localIps[0] || '服务器公网 IP';
    errors.push(`域名 ${domain} 指向 ${dnsRes.ips.join(', ')}，不是这台服务器。请把 A 记录改成 ${hint}${pubIps.some(x => x.includes(':')) ? '（或 AAAA 记录指向 ' + pubIps.filter(x => x.includes(':'))[0] + '）' : ''}，等待 1–10 分钟生效后再重试。`);
    errors.push(privateResolved.length ? '当前解析到的是内网地址，只有同一局域网能打开，公网用户和 Let\'s Encrypt 无法访问。' : '如果用了 Cloudflare 代理（小黄云），请先关闭代理改为仅 DNS（灰云）；如果域名刚修改解析，请稍等几分钟再试。');
    return { ok: false };
  }
  pushStep(steps, 'dns', '2. 检查域名解析', true, `域名解析到 ${resolvedMatch.join(', ')}，与本机地址匹配${pubIps.length ? '（本机公网 IP：' + pubIps.slice(0, 2).join(' / ') + '）' : ''}`);

  // 3) Web 服务器
  const ws = await ensureWebServer(steps, errors);
  if (!ws) return { ok: false };
  Object.assign(ws, domainSitePaths(ws.type, domain));
  try { fs.mkdirSync(ACME_ROOT, { recursive: true, mode: 0o755 }); } catch (_) {}

  // 4) 防火墙
  try {
    const uf = await run(config.UFW_BIN || 'ufw', ['status'], { timeout: 5000 }).catch(() => ({ out: '' }));
    const uft = String(uf.out || '');
    if (/Status:\s*active|状态：\s*激活|状态:\s*激活/i.test(uft)) {
      await run(config.UFW_BIN || 'ufw', ['allow', '80/tcp'], { timeout: 8000 }).catch(() => null);
      if (sslWanted) await run(config.UFW_BIN || 'ufw', ['allow', '443/tcp'], { timeout: 8000 }).catch(() => null);
      pushStep(steps, 'firewall', '4. 防火墙放行 80 / 443', true, 'UFW 已启用：已放行 80/tcp' + (sslWanted ? '、443/tcp' : '') + '（未改动其他规则）');
    } else {
      pushStep(steps, 'firewall', '4. 防火墙检查', true, 'UFW 未启用，跳过放行步骤（如果云服务器有安全组，请确认已放行 80、443）');
    }
  } catch (_) {}

  // 4.5) 需要时开本机转发端口（把空闲端口转发到当前面板端口）
  let relayNew = false;
  if (target === 'panel' && panelPortInfo && panelPortInfo.relay) {
    const existed = panelRelays.has(upstreamPort);
    try {
      await startPanelRelay(upstreamPort, config.PORT);
      relayNew = !existed;
    } catch (e) {
      const msg = (e && e.message) || String(e);
      pushStep(steps, 'port', '4.5 准备本机转发端口', false, msg);
      errors.push('准备面板本机转发端口失败：' + msg);
      errors.push('修正建议：换一个空闲端口，或把「面板本机端口」留空让系统自动选择空闲端口。');
      return { ok: false };
    }
  }

  // 5) 写入 HTTP 反向代理配置
  const ipv6Ok = fs.existsSync('/proc/net/if_inet6');
  const httpContent = ws.type === 'nginx'
    ? nginxConfig(domain, upstream, upstreamPort, false, ipv6Ok)
    : apacheConfig(domain, upstream, upstreamPort, false);
  const ap1 = await applySiteConfig(ws, httpContent);
  if (!ap1.ok) {
    pushStep(steps, 'config', '5. 写入域名反向代理配置', false, `${ap1.step}失败：${ap1.output}`);
    errors.push(`写入 ${ws.type === 'nginx' ? 'Nginx' : 'Apache'} 域名配置失败（${ap1.step}）：${ap1.output}`);
    errors.push('已自动恢复部署前的 Web 服务器配置；请先修复已有站点配置或端口占用，再重试。');
    if (relayNew) closePanelRelay(upstreamPort);
    return { ok: false };
  }
  pushStep(steps, 'config', '5. 写入域名反向代理配置', true, `已写入并启用 ${ws.confPath}（${ws.type === 'nginx' ? 'Nginx' : 'Apache'}），反向代理到 ${upstream}`);

  // 6) 本机验证 HTTP
  let httpsOn = false;
  let verifyHttpOk = true;
  let httpProbeCode = '';
  const curlBin = await which('curl');
  if (curlBin) {
    const probe = await curlProbe(['--resolve', `${domain}:80:127.0.0.1`, `http://${domain}/`]);
    verifyHttpOk = probe.ok;
    httpProbeCode = probe.code;
    if (probe.ok) pushStep(steps, 'verify-http', '6. 本机验证域名访问', true, `http://${domain} 经本机 Web 服务器返回 HTTP ${probe.code}，反代已生效`);
    else {
      pushStep(steps, 'verify-http', '6. 本机验证域名访问', false, `本机经域名访问返回 HTTP ${probe.code}（期望正常响应）`);
    }
  } else {
    pushStep(steps, 'verify-http', '6. 本机验证域名访问', true, '服务器没有 curl，跳过本机探测（配置已重载，请直接在浏览器打开域名验证）');
  }
  if (!verifyHttpOk) {
    await revertSite(ws, ap1.prevContent, ap1.prevEnabled);
    errors.push(`域名配置已写入并重载，但本机验证 http://${domain} 未通过（HTTP ${httpProbeCode || '000'}）：${upstream} 可能没有在运行，或 80 端口/反代配置异常。`);
    errors.push('已自动恢复部署前的 Web 服务器配置。请确认要发布的服务正在运行（星港中枢或 ZIP 应用）后重试。');
    if (relayNew) closePanelRelay(upstreamPort);
    return { ok: false };
  }

  // 7) 自动 HTTPS（Let's Encrypt）；失败时保留 HTTP 并给出提醒，不算整体失败
  let sslError = '';
  if (sslWanted) {
    try {
      const cert = await issueCertificate(domain, email, steps);
      const httpsContent = ws.type === 'nginx'
        ? nginxConfig(domain, upstream, upstreamPort, true, ipv6Ok)
        : apacheConfig(domain, upstream, upstreamPort, true);
      const ap2 = await applySiteConfig(ws, httpsContent);
      if (!ap2.ok) throw new Error(`HTTPS 配置生效失败（${ap2.step}）：${ap2.output}`);
      let verifyHttps = true;
      if (curlBin) {
        const p2 = await curlProbe(['-k', '--resolve', `${domain}:443:127.0.0.1`, `https://${domain}/`]);
        verifyHttps = p2.ok;
        if (!p2.ok) throw new Error(`HTTPS 本机验证返回 HTTP ${p2.code}`);
      }
      if (!verifyHttps) throw new Error('HTTPS 本机验证未通过');
      httpsOn = true;
      pushStep(steps, 'ssl', '7. 申请 Let\'s Encrypt 免费 HTTPS 证书', true, `HTTPS 已启用：https://${domain}（证书自动续期由 ${cert.tool === 'acme.sh' ? 'acme.sh 每日定时任务' : 'certbot 定时任务'}处理）`);
    } catch (e) {
      sslError = tail(e.message || String(e), 420);
      // 如果已经切到 HTTPS 但验证失败，恢复到 HTTP 配置
      if (!httpsOn) {
        const back = await applySiteConfig(ws, httpContent);
        if (!back.ok) sslError += '；恢复 HTTP 配置也失败：' + back.output;
      }
      pushStep(steps, 'ssl', '7. 申请 Let\'s Encrypt 免费 HTTPS 证书', false, sslError + '（HTTP 域名已可用，已保留 HTTP 访问）');
      warnings.push('自动 HTTPS 本次没有成功：' + sslError + '。HTTP 访问已部署好；常见原因是域名指向的是内网 IP / 服务器没有公网 80 端口 / 路由器未做端口转发 / Cloudflare 小黄云未关。修复后重新点一次「一键部署到我的域名」会自动重试签发证书。');
    }
  }

  // 8) 保存记录
  const scheme = httpsOn ? 'https' : 'http';
  const rec = {
    domain, target, appId: target === 'app' ? appId : '', appName,
    upstream, server: ws.type, confPath: ws.confPath, enabledPath: ws.enabledPath,
    https: httpsOn, scheme, url: `${scheme}://${domain}`,
    port: upstreamPort, panelPort: target === 'panel' ? config.PORT : upstreamPort,
    relay: !!(target === 'panel' && Number(upstreamPort) !== Number(config.PORT)),
    sslWarning: sslError || '', createdAt: nowIso(), createdBy: clean(o.user || '', 60),
  };
  try { saveDomainRecord(rec); } catch (e) { warnings.push('域名记录保存失败：' + (e.message || e) + '（站点配置已生效，不影响访问）'); }

  const recStepNo = sslWanted ? '8.' : '7.';
  const donePortNote = target === 'panel'
    ? (Number(upstreamPort) === Number(config.PORT) ? `本机端口 ${upstreamPort}` : `本机端口 ${upstreamPort} → 面板 ${config.PORT}`)
    : `端口 ${upstreamPort}`;
  pushStep(steps, 'done', recStepNo + ' 保存域名部署记录', true, `访问地址：${rec.url}（${target === 'app' ? 'ZIP 应用「' + appName + '」' : '星港中枢面板'}，${donePortNote}；${ws.type === 'nginx' ? 'Nginx' : 'Apache'} 反向代理）`);
  return { ok: true, publicUrl: rec.url, https: httpsOn, domain, target, appId: rec.appId, appName, server: ws.type, warnings };
}

async function removeDomain(raw, user) {
  let domain;
  try { domain = normalizeDomain(raw); } catch (e) { throw e; }
  const db = loadDomainsDb();
  const rec = (db.domains || []).find(x => x.domain === domain);
  if (!rec) throw httpError(404, '没有找到这个域名的部署记录');
  const type = rec.server === 'apache' ? 'apache' : 'nginx';
  const ws = Object.assign({ siteId: DOMAIN_CONF_PREFIX + domain, type }, domainSitePaths(type, domain));
  ws.confPath = rec.confPath || ws.confPath;
  ws.enabledPath = rec.enabledPath || ws.enabledPath;
  if (type === 'apache') {
    let bin = (await which('apache2ctl')) || (await which('apachectl')) || '/usr/sbin/apache2ctl';
    ws.bin = bin;
  } else {
    ws.bin = (await which('nginx')) || 'nginx';
  }
  await disableSite(ws, true);
  let out = '';
  if (type === 'nginx') {
    if (await which('nginx')) {
      const t = await testWebServer(ws);
      if (t.ok) await reloadWebServer(ws);
      else { out = tail(((t.out || '') + (t.err || '')), 300); await run(config.SYSTEMCTL || 'systemctl', ['reload', 'nginx'], { timeout: 10000 }).catch(() => null); }
    }
  } else if (await which('apache2ctl')) {
    const t = await testWebServer(ws);
    if (t.ok) await reloadWebServer(ws);
    else out = tail(((t.out || '') + (t.err || '')), 300);
  }
  db.domains = (db.domains || []).filter(x => x.domain !== domain);
  saveDomainsDb(db);
  if (rec.target === 'panel' && Number(rec.port) && Number(rec.port) !== Number(config.PORT)) {
    const stillUsed = (db.domains || []).some(x => x.target === 'panel' && Number(x.port) === Number(rec.port));
    if (!stillUsed) closePanelRelay(Number(rec.port));
  }
  return { ok: true, domain, message: `已移除域名站点 ${domain}（Web 服务器配置已删除并重载，Let's Encrypt 证书文件保留在 /etc/letsencrypt/live/${domain}）`, warning: out };
}

/* ================= 统一入口 ================= */
async function deploy(kind, opts, user) {
  const k = clean(kind, 30).toLowerCase();
  if (!['cpolar', 'cloudflared', 'tailscale', 'domain'].includes(k)) throw httpError(400, '不支持的部署类型：' + k);
  const o = opts || {};
  const steps = [], errors = [], warnings = [];
  let res;
  try {
    if (k === 'cpolar') res = await deployCpolar(o, steps, errors);
    else if (k === 'cloudflared') res = await deployCloudflared(o, steps, errors);
    else if (k === 'tailscale') res = await deployTailscale(o, steps, errors);
    else res = await deployDomain(Object.assign({}, o, { user: user || '' }), steps, errors, warnings);
  } catch (e) {
    pushStep(steps, 'exception', '执行过程出现异常', false, e.message || String(e));
    errors.push('部署过程异常：' + (e.message || String(e)));
    res = { ok: false, error: e.message || String(e) };
  }
  // 补一条最新状态，方便页面立即刷新
  let latest = null;
  try { latest = await status(); } catch (_) {}
  const ok = !!res.ok && errors.length === 0;
  const title = k === 'cpolar' ? 'cpolar 隧道' : (k === 'cloudflared' ? 'Cloudflare Tunnel' : (k === 'tailscale' ? 'Tailscale' : '个人域名'));
  const allWarnings = (warnings || []).concat(Array.isArray(res.warnings) ? res.warnings : []);
  const uniqWarnings = Array.from(new Set(allWarnings.filter(Boolean)));
  const message = ok
    ? `${title} 部署完成${res.publicUrl ? '，访问地址：' + res.publicUrl : ''}${uniqWarnings.length ? '（有 ' + uniqWarnings.length + ' 条提醒）' : ''}`
    : `${title} 部署未完全成功，请按报错与修正提示处理`;
  saveHistory({ at: nowIso(), kind: k, user: user || '', ok, message, publicUrl: res.publicUrl || '', steps: steps.map(s => ({ key: s.key, label: s.label, ok: s.ok })) });
  return Object.assign({}, res, {
    ok, kind: k, steps, errors, warnings: uniqWarnings, message, publicUrl: res.publicUrl || '',
    host: latest ? latest.host : null, latest,
  });
}

// ---------- v4.9.1：本机面板地址汇总（给「我的设备 / 添加新设备」直接展示与分享） ----------
function isIPv4(s) { return /^\d{1,3}(\.\d{1,3}){3}$/.test(String(s || '')); }
function isTailscaleIp(s) { return /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(String(s || '')); }
function isDockerIp(s) { return /^172\.(1[7-9]|2\d|3[01])\./.test(String(s || '')); }
async function panelAddresses() {
  const [ts, cp, cf] = await Promise.all([
    tailscaleStatus().catch(e => ({ installed: false, running: false, ips: [], error: e.message || String(e) })),
    cpolarStatus().catch(e => ({ installed: false, active: false, tunnels: [], publicUrlForPanel: '', error: e.message || String(e) })),
    cloudflaredInfo().catch(e => ({ active: false, quickUrl: '', configHosts: [], error: e.message || String(e) })),
  ]);
  const host = system.hostInfo();
  const port = config.PORT;
  const rawIps = (host.ips || []).map(x => typeof x === 'string' ? x : (x && x.ip) || '').filter(isIPv4);
  const tsIps = (ts.ips || []).map(x => String(x || '')).filter(s => isIPv4(s) || /^[0-9a-f:]+$/i.test(s));
  const lanIps = Array.from(new Set(rawIps.concat(tsIps).filter(ip => isIPv4(ip) && !/^127\./.test(ip) && !/^169\.254\./.test(ip) && !isTailscaleIp(ip) && !isDockerIp(ip))));
  const ts4 = Array.from(new Set(rawIps.concat(tsIps).filter(ip => isIPv4(ip) && isTailscaleIp(ip))));
  const ts6 = Array.from(new Set(tsIps.filter(ip => ip.includes(':') && !ip.startsWith('fe80'))));
  const lan = lanIps.map(ip => `http://${ip}:${port}`);
  const tailscale = ts4.map(ip => `http://${ip}:${port}`).concat(ts6.map(ip => `http://[${ip}]:${port}`));
  const pub = [];
  const pushOwn = (label, url) => {
    const u = String(url || '').trim().replace(/\/+$/, '');
    if (!/^https?:\/\/[^\s]+$/i.test(u)) return;
    if (!pub.some(x => x.url === u)) pub.push({ label, url: u });
  };
  const pushPub = pushOwn;
  for (const d of listDomains()) {
    if (d.target === 'panel' && d.enabledOk && d.url) pushOwn(d.https ? '我的域名 · HTTPS' : '我的域名 · HTTP', d.url);
  }
  pushPub('cpolar 公网', cp.publicUrlForPanel || '');
  if (cf.active) {
    if (cf.quickUrl) pushPub('Cloudflare 临时公网', cf.quickUrl);
    for (const h of (cf.configHosts || [])) pushPub('Cloudflare 公网', 'https://' + h);
  }
  const recommended = (pub[0] && pub[0].url) || tailscale[0] || lan[0] || '';
  return {
    ok: true, time: nowIso(), hostname: host.hostname || '', port,
    lan, tailscale, public: pub, recommended,
    tailscaleState: ts.running ? 'connected' : (ts.installed ? (ts.state || 'stopped') : 'not-installed'),
    cpolarActive: !!(cp.service && cp.service.active),
    cloudflaredActive: !!(cf.active),
    hint: '地址来自你自己配置的个人域名 / cpolar / Cloudflare 隧道；Tailscale 需手机与主机登录同一账号；局域网地址只适合同一 Wi-Fi。',
  };
}

module.exports = { status, deploy, cloudflaredInfo, cpolarStatus, tailscaleStatus, panelAddresses, listDomains, removeDomain, normalizeDomain, suggestPanelPort, checkPanelPort, startPanelRelay, closePanelRelay };