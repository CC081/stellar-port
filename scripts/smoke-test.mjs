#!/usr/bin/env node
// 星港中枢 · 本地冒烟测试（不需要 systemd / Nginx，用临时数据目录拉起服务验证核心链路）
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 18999;
const BASE = `http://127.0.0.1:${PORT}`;
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'xy-panel-smoke-'));
const env = {
  ...process.env, NODE_NO_WARNINGS: '1', XY_PORT: String(PORT), XY_BIND: '127.0.0.1',
  XY_DATA_DIR: path.join(TMP, 'data'), XY_CLOUDNEST_DIR: path.join(TMP, 'cloudnest'),
  XY_CLOUDNEST_DATA: path.join(TMP, 'cloudnest/data'), XY_BACKUP_DIR: path.join(TMP, 'backups'),
  XY_NGINX_SITES_DIRS: path.join(TMP, 'nginx/empty'), XY_NGINX_CONF_ROOT: path.join(TMP, 'nginx'),
  XY_NGINX_ACCESS_LOG: path.join(TMP, 'nginx/none.log'), XY_NGINX_ERROR_LOG: path.join(TMP, 'nginx/none.err'),
  XY_DENY_FILE: path.join(TMP, 'nginx/deny.conf'), XY_CRON_FILE: path.join(TMP, 'cron/xy-panel'),
  XY_SSL_LIVE_DIR: path.join(TMP, 'ssl'),
};
fs.mkdirSync(env.XY_DATA_DIR, { recursive: true });
fs.mkdirSync(env.XY_CLOUDNEST_DIR, { recursive: true });
fs.writeFileSync(path.join(env.XY_CLOUDNEST_DIR, 'package.json'), '{"name":"cloudnest","version":"2.6.0"}\n');
fs.writeFileSync(path.join(TMP, 'outside-secret.txt'), 'TOP-SECRET');

let pass = 0, fail = 0;
const check = (name, ok, extra = '') => { if (ok) { pass++; console.log('  PASS  ' + name + (extra ? '  (' + extra + ')' : '')); } else { fail++; console.log('  FAIL  ' + name + '  ' + extra); } };

const child = spawn(process.execPath, ['server/app.js'], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
let log = '';
child.stdout.on('data', d => { log += d; });
child.stderr.on('data', d => { log += d; });

async function waitHealth() {
  for (let i = 0; i < 60; i++) {
    try { const r = await fetch(BASE + '/api/health'); if (r.ok) return true; } catch (_) {}
    await new Promise(r => setTimeout(r, 150));
  }
  return false;
}

try {
  check('服务启动 /api/health', await waitHealth());
  // 初始化账号
  const { execFileSync } = await import('node:child_process');
  const out = execFileSync(process.execPath, ['server/setup.js', '--init', '--user', 'admin', '--password', 'SmokeTest123', '--json'], { cwd: ROOT, env, encoding: 'utf8' });
  const acc = JSON.parse(out.trim().split('\n').pop());
  check('setup.js 初始化账号', acc.created === true && acc.user === 'admin');
  // 未登录拦截
  let r = await fetch(BASE + '/api/sites');
  check('未登录访问 API 返回 401', r.status === 401);
  // 缺少 X-XY 拦截
  r = await fetch(BASE + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ user: 'admin', password: 'SmokeTest123' }) });
  check('写请求缺少 X-XY 返回 403', r.status === 403);
  // 错误密码
  const H = { 'Content-Type': 'application/json', 'X-XY': '1', Origin: BASE };
  r = await fetch(BASE + '/api/auth/login', { method: 'POST', headers: H, body: JSON.stringify({ user: 'admin', password: 'wrong-pass' }) });
  check('错误密码登录被拒绝', r.status === 401);
  // 正确登录
  r = await fetch(BASE + '/api/auth/login', { method: 'POST', headers: H, body: JSON.stringify({ user: 'admin', password: 'SmokeTest123' }) });
  const cookie = (r.headers.get('set-cookie') || '').split(';')[0];
  check('正确密码登录成功', r.ok && cookie.startsWith('xy_sid='));
  const G = { headers: { Cookie: cookie } };
  // 核心接口
  const ov = await (await fetch(BASE + '/api/overview', G)).json();
  check('GET /api/overview', ov.ok === true && !!ov.host && !!ov.services);
  const st = await (await fetch(BASE + '/api/sites', G)).json();
  check('GET /api/sites', st.ok === true && Array.isArray(st.sites) && !!st.cloudnest);
  const flt = await (await fetch(BASE + '/api/fleet', G)).json();
  check('GET /api/fleet 星港矩阵', flt.ok === true && Array.isArray(flt.nodes) && Array.isArray(flt.apps) && !!flt.remoteKey);
  const rem = await (await fetch(BASE + '/api/remote-access', G)).json();
  check('GET /api/remote-access 外网通道', rem.ok === true && !!rem.panel && !!rem.cpolar && !!rem.tailscale);
  const sumNo = await fetch(BASE + '/api/fleet/summary');
  check('互联摘要未携带密钥被拒绝', sumNo.status === 403);
  const sumOk = await (await fetch(BASE + '/api/fleet/summary', { headers: { 'X-Fleet-Key': flt.remoteKey } })).json();
  check('GET /api/fleet/summary 携带正确密钥', sumOk.ok === true && !!sumOk.host && Array.isArray(sumOk.apps));
  const ns = await (await fetch(BASE + '/api/fleet/nodes/save', { method: 'POST', headers: { ...H, Cookie: cookie }, body: JSON.stringify({ name: '冒烟二号星港', kind: 'lan', host: '10.0.0.2' }) })).json();
  check('POST /api/fleet/nodes/save 接入节点', ns.ok === true && !!ns.node && !!ns.node.id, ns.ok ? '' : JSON.stringify(ns));
  const nd = await (await fetch(BASE + '/api/fleet/nodes/delete', { method: 'POST', headers: { ...H, Cookie: cookie }, body: JSON.stringify({ id: ns.node.id }) })).json();
  check('POST /api/fleet/nodes/delete 移除节点', nd.ok === true);
  // 一键连接：生成命令 → 下载脚本 / 安装包 → 自动注册节点
  const jc = await (await fetch(BASE + '/api/fleet/join/create', { method: 'POST', headers: { ...H, Cookie: cookie }, body: JSON.stringify({ host: '10.0.0.9', name: '冒烟一键节点', kind: 'lan', port: 8787, panelBase: BASE, username: 'joiner' }) })).json();
  check('POST /api/fleet/join/create 生成一键命令', jc.ok === true && typeof jc.command === 'string' && jc.command.includes('/api/join/install.sh?token=') && !!jc.token, jc.ok ? '' : JSON.stringify(jc));
  const jScript = await fetch(BASE + '/api/join/install.sh?token=' + encodeURIComponent(jc.token));
  const jScriptText = await jScript.text();
  check('GET /api/join/install.sh 返回脚本', jScript.ok === true && jScriptText.includes('deploy/install.sh') && jScriptText.includes('/api/join/register'));
  const jPkg = await fetch(BASE + '/api/join/package.tar.gz?token=' + encodeURIComponent(jc.token));
  const jPkgBuf = new Uint8Array(await jPkg.arrayBuffer());
  check('GET /api/join/package.tar.gz 返回安装包', jPkg.ok === true && jPkgBuf.length > 1000 && jPkgBuf[0] === 0x1f && jPkgBuf[1] === 0x8b);
  const jr = await (await fetch(BASE + '/api/join/register', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-XY': '1' }, body: JSON.stringify({ token: jc.token, remoteKey: 'smoke-remote-key-1234567890123456', host: '10.0.0.9', panelUrl: 'http://10.0.0.9:8787' }) })).json();
  check('POST /api/join/register 自动接入节点', jr.ok === true && jr.node && jr.node.name === '冒烟一键节点' && jr.panelUrl === 'http://10.0.0.9:8787', jr.ok ? '' : JSON.stringify(jr));
  const jbad = await fetch(BASE + '/api/join/install.sh?token=invalid-token');
  check('无效连接码被拒绝', jbad.status === 404);
  const metrics = await (await fetch(BASE + '/api/metrics', G)).json();
  check('GET /api/metrics', metrics.ok === true && !!metrics.mem);
  const sec = await (await fetch(BASE + '/api/security', G)).json();
  check('GET /api/security', sec.ok === true && Array.isArray(sec.ports));
  const term = await (await fetch(BASE + '/api/terminal', { method: 'POST', headers: { ...H, Cookie: cookie }, body: JSON.stringify({ cmd: 'echo xy-smoke-ok', cwd: 'tmp' }) })).json();
  check('POST /api/terminal 执行命令', term.ok === true && term.success === true && String(term.out).includes('xy-smoke-ok'));
  const t1 = await fetch(BASE + '/api/files?root=cloudnest&path=..', G);
  check('文件列表路径逃逸被拦截', t1.status === 403, 'HTTP ' + t1.status);
  const t2 = await fetch(BASE + '/api/files/read?root=cloudnest&path=..%2Foutside-secret.txt', G);
  check('文件读取路径逃逸被拦截', t2.status === 403, 'HTTP ' + t2.status);
  const fl = await (await fetch(BASE + '/api/files?root=cloudnest&path=', G)).json();
  check('文件列表读取正常', fl.ok === true && fl.entries.some(e => e.name === 'package.json'));
  // ===== v4.0.0 新能力 =====
  const appSave = await (await fetch(BASE + '/api/fleet/apps/save', { method: 'POST', headers: { ...H, Cookie: cookie }, body: JSON.stringify({ name: '冒烟站点', url: 'http://10.0.0.5:3001', adminUrl: 'http://10.0.0.5:3001/admin', kind: 'website' }) })).json();
  check('POST /api/fleet/apps/save 保存前台/后台地址', appSave.ok === true && appSave.app && appSave.app.adminUrl === 'http://10.0.0.5:3001/admin', appSave.ok ? '' : JSON.stringify(appSave));
  const jcAuto = await (await fetch(BASE + '/api/fleet/join/create', { method: 'POST', headers: { ...H, Cookie: cookie }, body: JSON.stringify({ name: '自动识别节点', kind: 'vm', port: 8787, panelBase: BASE }) })).json();
  check('一键连接支持留空 IP 自动识别', jcAuto.ok === true && jcAuto.autoHost === true && typeof jcAuto.command === 'string', jcAuto.ok ? '' : JSON.stringify(jcAuto));
  const jrAuto = await (await fetch(BASE + '/api/join/register', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-XY': '1' }, body: JSON.stringify({ token: jcAuto.token, remoteKey: 'smoke-auto-key-1234567890123456', hostname: 'vm-auto', ips: ['192.168.10.38', '100.64.1.2'], panelUrl: 'http://192.168.10.38:8787' }) })).json();
  check('自动注册上报主机名与 IP（优先 Tailscale）', jrAuto.ok === true && jrAuto.host === '100.64.1.2' && jrAuto.hostname === 'vm-auto' && Array.isArray(jrAuto.ips) && jrAuto.ips.length === 2, jrAuto.ok ? '' : JSON.stringify(jrAuto));
  const fl2 = await (await fetch(BASE + '/api/fleet', G)).json();
  const autoNode = (fl2.nodes || []).find(n => n.id === jrAuto.nodeId);
  check('节点保存自动识别信息', !!autoNode && autoNode.hostname === 'vm-auto' && Array.isArray(autoNode.ips) && autoNode.ips.length === 2, autoNode ? JSON.stringify({ host: autoNode.host, hostname: autoNode.hostname }) : 'missing');
  // 数据互通
  const tr = await (await fetch(BASE + '/api/transfer', G)).json();
  check('GET /api/transfer 数据互通概览', tr.ok === true && Array.isArray(tr.nodes) && tr.maxFile > 0 && !!tr.inboxDir);
  const trUpload = await (await fetch(BASE + '/api/transfer/upload?nodeId=local&name=smoke.txt', { method: 'POST', headers: { 'Content-Type': 'application/octet-stream', 'X-XY': '1', Cookie: cookie }, body: 'smoke-transfer-data' })).json();
  check('POST /api/transfer/upload 上传到本机收件箱', trUpload.ok === true && trUpload.name === 'smoke.txt', trUpload.ok ? '' : JSON.stringify(trUpload));
  const trList = await (await fetch(BASE + '/api/transfer/files?nodeId=local', G)).json();
  check('GET /api/transfer/files 列出本机收件箱', trList.ok === true && (trList.files || []).some(f => f.name === 'smoke.txt'));
  const trDl = await fetch(BASE + '/api/transfer/download?nodeId=local&name=smoke.txt', G);
  check('GET /api/transfer/download 下载收件箱文件', trDl.ok && (await trDl.text()) === 'smoke-transfer-data');
  const trAgentNo = await fetch(BASE + '/api/transfer/agent/list');
  check('节点摆渡接口未带互联密钥被拒绝', trAgentNo.status === 403);
  const trAgentOk = await (await fetch(BASE + '/api/transfer/agent/list', { headers: { 'X-Fleet-Key': flt.remoteKey } })).json();
  check('节点摆渡接口携带密钥可读收件箱', trAgentOk.ok === true && Array.isArray(trAgentOk.files));
  const trDel = await (await fetch(BASE + '/api/transfer/delete', { method: 'POST', headers: { ...H, Cookie: cookie }, body: JSON.stringify({ nodeId: 'local', name: 'smoke.txt' }) })).json();
  check('POST /api/transfer/delete 删除收件箱文件', trDel.ok === true);
  // 安全防护
  const def = await (await fetch(BASE + '/api/defense', G)).json();
  check('GET /api/defense 安全防护状态', def.ok === true && !!def.config && !!def.status && def.status.flood && def.status.sysctl && def.status.fail2ban, def.ok ? '' : JSON.stringify(def));
  const defSave = await (await fetch(BASE + '/api/defense/config', { method: 'POST', headers: { ...H, Cookie: cookie }, body: JSON.stringify({ aiBaseUrl: 'https://api.example.com/v1', aiModel: 'demo-model', aiApiKey: 'sk-smoke-secret-123456' }) })).json();
  check('POST /api/defense/config 保存 AI 配置并脱敏', defSave.ok === true && defSave.config.ai.hasKey === true && !String(defSave.config.ai.apiKeyMasked).includes('secret'), defSave.ok ? '' : JSON.stringify(defSave));
  const defClear = await (await fetch(BASE + '/api/defense/config', { method: 'POST', headers: { ...H, Cookie: cookie }, body: JSON.stringify({ clearAiKey: true }) })).json();
  check('POST /api/defense/config 可清除 AI Key', defClear.ok === true && defClear.config.ai.hasKey === false);
  // Docker 管理
  const dk = await (await fetch(BASE + '/api/docker', G)).json();
  check('GET /api/docker 返回安装状态/镜像/容器', dk.ok === true && typeof dk.installed === 'boolean' && Array.isArray(dk.images) && Array.isArray(dk.containers));
  const dkBad = await fetch(BASE + '/api/docker/run', { method: 'POST', headers: { ...H, Cookie: cookie }, body: JSON.stringify({ image: 'bad image!', name: 'x', ports: [], volumes: [], env: '' }) });
  check('POST /api/docker/run 拒绝非法镜像名', dkBad.status === 400);
  // ===== 公测版 1.2.1 手机接入主主机 =====
  const mobileNo = await fetch(BASE + '/api/mobile/devices');
  check('未登录不能读取已接入手机', mobileNo.status === 401);
  const phoneBody = {
    deviceId: 'phone-smoke0123456789', name: 'Smoke 的手机', brand: 'OnePlus', model: 'OnePlus Ace 3',
    android: 'Android 14', sdk: 34, appVersion: '公测版 1.2.2', ipv4: '192.168.77.88', network: 'wifi',
    batteryLevel: 83, batteryCharging: false, screenWidth: 1240, screenHeight: 2772,
    // 不应被保存的隐私字段，用于确认白名单过滤
    imei: '860000000000000', serial: 'SN-SECRET', phoneNumber: '13800000000',
  };
  const mob1 = await (await fetch(BASE + '/api/mobile/report', { method: 'POST', headers: { ...H, Cookie: cookie }, body: JSON.stringify(phoneBody) })).json();
  check('POST /api/mobile/report 首次上报登记手机', mob1.ok === true && mob1.isNew === true && mob1.device && mob1.device.online === true, mob1.ok ? '' : JSON.stringify(mob1));
  check('手机上报只存白名单字段（不保存 IMEI/序列号/手机号）', mob1.device && !('imei' in mob1.device) && !('serial' in mob1.device) && !('phoneNumber' in mob1.device) && mob1.device.model === 'OnePlus Ace 3');
  const mobList = await (await fetch(BASE + '/api/mobile/devices', G)).json();
  check('GET /api/mobile/devices 返回在线手机', mobList.ok === true && mobList.total === 1 && mobList.online === 1 && mobList.devices[0].ip === '192.168.77.88');
  const mob2 = await (await fetch(BASE + '/api/mobile/report', { method: 'POST', headers: { ...H, Cookie: cookie }, body: JSON.stringify({ ...phoneBody, batteryLevel: 82 }) })).json();
  check('同一设备心跳更新记录不重复登记', mob2.ok === true && mob2.isNew === false && mob2.device.reports === 2 && mob2.device.batteryLevel === 82);
  const fltPhone = await (await fetch(BASE + '/api/fleet', G)).json();
  check('GET /api/fleet 含已接入手机列表与计数', fltPhone.ok === true && Array.isArray(fltPhone.phones) && fltPhone.phones.length === 1 && fltPhone.counts && fltPhone.counts.phones === 1);
  const lanScan = await (await fetch(BASE + '/api/lan/scan', G)).json();
  const lanHit = Array.isArray(lanScan.devices) ? lanScan.devices.find(d => d.ip === '192.168.77.88') : null;
  check('GET /api/lan/scan 合并已接入手机（在线心跳也直接显示）', lanScan.ok === true && !!lanHit && lanHit.registeredPhone === true && lanHit.kind === 'phone' && lanHit.name === 'Smoke 的手机', lanScan.ok ? '' : JSON.stringify(lanScan).slice(0, 200));
  const mobileRemoveBad = await fetch(BASE + '/api/mobile/remove', { method: 'POST', headers: { ...H, Cookie: cookie }, body: JSON.stringify({ id: 'phone-not-exist' }) });
  check('POST /api/mobile/remove 不存在的手机返回 404', mobileRemoveBad.status === 404);
  const mobileRemove = await (await fetch(BASE + '/api/mobile/remove', { method: 'POST', headers: { ...H, Cookie: cookie }, body: JSON.stringify({ id: 'phone-smoke0123456789' }) })).json();
  check('POST /api/mobile/remove 移除手机记录', mobileRemove.ok === true);
  const mobAfter = await (await fetch(BASE + '/api/mobile/devices', G)).json();
  check('移除后手机列表为空', mobAfter.ok === true && mobAfter.total === 0);
  // ===== 公测版 1.2.2 流量查看 / SSE 实时推送 / 屏幕共享已彻底删除 =====
  const t121TrNo = await fetch(BASE + '/api/security/traffic');
  check('未登录不能读取安全中心流量', t121TrNo.status === 401);
  // 本机回环（127.0.0.1）固定授信；用外部测试 IP 的 X-Forwarded-For 验证扫描器识别
  await fetch(BASE + '/api/defense', { headers: { 'User-Agent': 'sqlmap/1.8 smoke', 'X-Forwarded-For': '203.0.113.88' } });
  await new Promise(r => setTimeout(r, 250));
  const t121Tr = await (await fetch(BASE + '/api/security/traffic?range=24h', G)).json();
  check('GET /api/security/traffic 返回流量统计/可疑来源/最近访问', t121Tr.ok === true && typeof t121Tr.total === 'number' && Array.isArray(t121Tr.suspects) && Array.isArray(t121Tr.recent) && typeof t121Tr.traceNote === 'string' && Array.isArray(t121Tr.sources), t121Tr.ok ? '' : JSON.stringify(t121Tr).slice(0, 200));
  check('流量查看能识别扫描器 UA 攻击特征', Array.isArray(t121Tr.suspects) && t121Tr.suspects.some(s => s.ip === '203.0.113.88' && (s.attackCount || 0) > 0) && t121Tr.attacksCount > 0, JSON.stringify({ attacksCount: t121Tr.attacksCount, suspects: (t121Tr.suspects || []).length, recent: (t121Tr.recent || []).length }));
  check('流量接口提供雷达光点来源列表 topIps', Array.isArray(t121Tr.topIps) && t121Tr.topIps.length > 0 && t121Tr.topIps.some(x => x.ip && Number(x.count || 0) > 0));
  check('本机回环自动授信，不计入可疑来源', Array.isArray(t121Tr.trustedIps) && t121Tr.trustedIps.some(x => x.ip === '127.0.0.1' && x.builtin === true) && !(t121Tr.suspects || []).some(s => s.ip === '127.0.0.1'), JSON.stringify({ trusted: t121Tr.trustedList, suspects: (t121Tr.suspects || []).map(s => s.ip) }));
  // 信任 / 取消信任 API
  const tTrust = await (await fetch(BASE + '/api/security/trust', { method: 'POST', headers: { ...H, Cookie: cookie }, body: JSON.stringify({ ip: '203.0.113.88' }) })).json();
  check('POST /api/security/trust 授信测试来源', tTrust.ok === true && Array.isArray(tTrust.trusted) && tTrust.trusted.includes('203.0.113.88'), JSON.stringify(tTrust).slice(0, 200));
  const tAfterTrust = await (await fetch(BASE + '/api/security/traffic?range=24h', G)).json();
  check('授信后移出可疑来源、出现在已授信来源且攻击计数清零', !(tAfterTrust.suspects || []).some(s => s.ip === '203.0.113.88') && (tAfterTrust.trustedIps || []).some(x => x.ip === '203.0.113.88' && !x.builtin) && tAfterTrust.attacksCount === 0 && tAfterTrust.suspiciousIpsCount === 0, JSON.stringify({ suspects: (tAfterTrust.suspects || []).map(s => s.ip), trusted: (tAfterTrust.trustedIps || []).map(x => x.ip), attacksCount: tAfterTrust.attacksCount }));
  const tUntrust = await (await fetch(BASE + '/api/security/untrust', { method: 'POST', headers: { ...H, Cookie: cookie }, body: JSON.stringify({ ip: '203.0.113.88' }) })).json();
  const tAfterUntrust = await (await fetch(BASE + '/api/security/traffic?range=24h', G)).json();
  check('POST /api/security/untrust 取消授信后重新计入可疑来源', tUntrust.ok === true && (tAfterUntrust.suspects || []).some(s => s.ip === '203.0.113.88' && s.trusted === false) && !(tAfterUntrust.trustedIps || []).some(x => x.ip === '203.0.113.88'), JSON.stringify({ suspects: (tAfterUntrust.suspects || []).map(s => s.ip), trusted: (tAfterUntrust.trustedIps || []).map(x => x.ip) }));
  const tBadIp = await (await fetch(BASE + '/api/security/trust', { method: 'POST', headers: { ...H, Cookie: cookie }, body: JSON.stringify({ ip: 'not-an-ip' }) })).json();
  const tBadLoop = await (await fetch(BASE + '/api/security/untrust', { method: 'POST', headers: { ...H, Cookie: cookie }, body: JSON.stringify({ ip: '127.0.0.1' }) })).json();
  check('非法 IP 授信被拒绝，本机回环不可取消授信', tBadIp.ok === false && tBadLoop.ok === false, JSON.stringify({ badIp: tBadIp.message, loop: tBadLoop.message }));
  // 屏幕共享已彻底删除：接口与页面均不可用
  const scrOldApi = await fetch(BASE + '/api/screen', G);
  check('旧屏幕共享接口 /api/screen 已删除（404）', scrOldApi.status === 404, 'status=' + scrOldApi.status);
  const scrOldPage = await fetch(BASE + '/screen-room.html');
  check('旧屏幕共享页面 /screen-room.html 已删除（404）', scrOldPage.status === 404, 'status=' + scrOldPage.status);
  const scrOldStatic = await fetch(BASE + '/js/screen-room.js');
  check('旧 screen-room.js 静态文件已删除（404）', scrOldStatic.status === 404, 'status=' + scrOldStatic.status);
  const scrOldJoin = await fetch(BASE + '/api/screen/join', { method: 'POST', headers: { ...H, Cookie: cookie }, body: JSON.stringify({ code: '000000' }) });
  check('旧加入房间接口 /api/screen/join 已删除（404）', scrOldJoin.status === 404, 'status=' + scrOldJoin.status);
  // SSE 实时推送：未登录 401
  const sseNo = await fetch(BASE + '/api/mobile/events');
  check('未登录不能连接手机实时通道 /api/mobile/events', sseNo.status === 401);
  // SSE 登录后可连接，并在手机上报时收到 online 事件
  const ac = new AbortController();
  const sseRes = await fetch(BASE + '/api/mobile/events', { headers: { Cookie: cookie }, signal: ac.signal });
  const reader = sseRes.body.getReader();
  const dec = new TextDecoder();
  let sseBuf = dec.decode((await reader.read()).value || new Uint8Array());
  check('登录后可连接手机实时通道（SSE）', sseRes.ok && sseBuf.includes(': connected'), 'status=' + sseRes.status);
  const ssePhone = { deviceId: 'phone-smoke-sse-0123456789', name: 'SSE 测试手机', brand: 'Test', model: 'SSE Phone', android: 'Android 14', sdk: 34, appVersion: '公测版 1.2.2', ipv4: '192.168.77.99', network: 'wifi', batteryLevel: 66 };
  const sseReport = await (await fetch(BASE + '/api/mobile/report', { method: 'POST', headers: { ...H, Cookie: cookie }, body: JSON.stringify(ssePhone) })).json();
  for (let i = 0; i < 6 && !sseBuf.includes('event: mobile'); i++) {
    const rr = await Promise.race([reader.read(), new Promise(res => setTimeout(() => res({ done: true, value: null }), 500))]);
    if (rr.value) sseBuf += dec.decode(rr.value);
  }
  check('手机上报后 SSE 立刻推送 online 事件', sseReport.ok === true && sseBuf.includes('event: mobile') && sseBuf.includes('"type":"online"') && sseBuf.includes('SSE 测试手机'), sseBuf.slice(0, 300));
  const sseRemove = await (await fetch(BASE + '/api/mobile/remove', { method: 'POST', headers: { ...H, Cookie: cookie }, body: JSON.stringify({ id: ssePhone.deviceId }) })).json();
  for (let i = 0; i < 6 && !sseBuf.includes('"type":"removed"'); i++) {
    const rr = await Promise.race([reader.read(), new Promise(res => setTimeout(() => res({ done: true, value: null }), 500))]);
    if (rr.value) sseBuf += dec.decode(rr.value);
  }
  check('移除手机后 SSE 推送 removed 事件', sseRemove.ok === true && sseBuf.includes('"type":"removed"'), sseBuf.slice(0, 400));
  try { ac.abort(); } catch (_) {}
  // 静态页面
  const html = await (await fetch(BASE + '/')).text();
  check('首页 HTML 包含面板脚本', html.includes('/js/panel.js') && html.includes('/js/pages.js'));
  const js = await fetch(BASE + '/js/pages.js');
  check('静态资源 /js/pages.js 可访问', js.ok);
} catch (e) {
  fail++;
  console.log('  FAIL  冒烟异常: ' + (e.message || e));
  console.log(log.slice(-800));
} finally {
  child.kill('SIGKILL');
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (_) {}
}
console.log(`\n星港中枢冒烟测试：通过 ${pass} 项，失败 ${fail} 项`);
process.exit(fail ? 1 : 0);
