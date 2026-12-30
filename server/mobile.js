'use strict';
/* 星港中枢 · 手机接入登记（公测版 1.2.2）
 * 星港中枢手机端（公测版 1.2.2 及以上）登录并打开面板后，会通过本机桥接把只读设备信息
 * （型号、Android 版本、局域网 IP、电量、网络、APP 版本等）上报到主主机，用于：
 *   1) 主主机首页「我的设备 → 已接入的手机」显示手机信息与在线状态；
 *   2) 局域网扫描把扫描到的 IP 和已登记手机对应起来，扫不到设备名也能显示手机与 IP。
 * 只保存白名单字段，不保存 IMEI / 序列号 / 手机号 / 通讯录 / 短信 / 指纹等隐私数据。
 */
const fs = require('fs');
const path = require('path');
const net = require('net');
const crypto = require('crypto');
const { EventEmitter } = require('events');
const config = require('./config');

const FILE = process.env.XY_MOBILE_FILE || path.join(config.DATA_DIR, 'mobile-devices.json');
const ONLINE_MS = 35 * 1000; // 手机端每 8 秒上报一次，35 秒没上报视为离线（APP 关闭 / 手机熄屏断网）
const bus = new EventEmitter();
bus.setMaxListeners(60);
const onlineState = new Map();

function nowIso() { return new Date().toISOString(); }
function cleanText(s, max) {
  return String(s == null ? '' : s).replace(/[\u0000-\u001f\u007f<>]/g, ' ').trim().slice(0, max || 80);
}
function clampNum(v, min, max) {
  if (v === '' || v == null) return null;
  const n = Number(v);
  if (!Number.isFinite(n)) return null;
  return Math.round(Math.max(min, Math.min(max, n)));
}
function boolVal(v) { return v === true || v === 1 || v === '1' || v === 'true'; }
function cleanId(raw) {
  const s = cleanText(raw, 80);
  return /^[A-Za-z0-9_-]{6,80}$/.test(s) ? s : '';
}
function isLoopback(ip) {
  const s = String(ip || '');
  return s === '::1' || /^127\./.test(s) || s === '0.0.0.0';
}
function cleanIp(raw) {
  let s = cleanText(raw, 64);
  if (!s) return '';
  if (/^::ffff:/i.test(s)) s = s.slice(7);
  return net.isIP(s) ? s : '';
}
function parseIpList(raw) {
  const out = [];
  const parts = Array.isArray(raw) ? raw : String(raw == null ? '' : raw).split(/[\s,;]+/);
  for (const p of parts) {
    const ip = cleanIp(p);
    if (ip && net.isIP(ip) === 4 && !out.includes(ip)) out.push(ip);
    if (out.length >= 8) break;
  }
  return out;
}
function safeHostUrl(raw) {
  const s = cleanText(raw, 200);
  if (!s) return '';
  try {
    const u = new URL(s);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
    return (u.protocol + '//' + u.host).slice(0, 120);
  } catch (_) { return ''; }
}
function pickIp(remoteIp, localIps) {
  // 优先用手机自己上报的 IPv4（就是当前 Wi-Fi / 局域网的 IP，方便和局域网扫描对应），没有再用连接来源 IP
  const r = cleanIp(remoteIp);
  return (localIps && localIps[0]) || r || '';
}
function ipToInt(ip) {
  const p = String(ip || '').split('.').map(Number);
  if (p.length !== 4 || p.some(n => !Number.isInteger(n) || n < 0 || n > 255)) return 0;
  return (((p[0] << 24) >>> 0) + (p[1] << 16) + (p[2] << 8) + p[3]) >>> 0;
}

function load() {
  try {
    const j = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    if (j && Array.isArray(j.devices)) return j;
  } catch (_) {}
  return { version: 1, devices: [] };
}
function save(data) {
  try { fs.mkdirSync(path.dirname(FILE), { recursive: true, mode: 0o700 }); } catch (_) {}
  const tmp = FILE + '.tmp-' + process.pid;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n', { mode: 0o600 });
  fs.renameSync(tmp, FILE);
}

/** 手机端上报 / 心跳：有则更新，无则登记 */
function report(body, meta) {
  const b = body && typeof body === 'object' ? body : {};
  const m = meta || {};
  const data = load();
  const now = Date.now();
  const id = cleanId(b.deviceId) || ('m_' + crypto.randomBytes(10).toString('hex'));
  const prev = data.devices.find(d => d.id === id) || null;
  const wasOnline = !!prev && (now - (Date.parse(prev.lastSeenAt) || 0) <= ONLINE_MS);
  const localIps = parseIpList(b.ipv4 !== undefined ? b.ipv4 : (b.localIps !== undefined ? b.localIps : b.localIp));
  const remoteIp = cleanIp(m.ip);
  const model = cleanText(b.model || b.deviceModel, 60);
  const brand = cleanText(b.brand || b.manufacturer, 40);
  const name = cleanText(b.name, 40) || model || 'Android 手机';
  const rec = {
    id,
    platform: 'android',
    name,
    brand,
    model,
    android: cleanText(b.android, 40) || (b.sdk ? ('Android API ' + String(clampNum(b.sdk, 0, 999) || '')) : ''),
    sdk: clampNum(b.sdk, 0, 999),
    appVersion: cleanText(b.appVersion, 30),
    network: cleanText(b.network, 16),
    ip: pickIp(remoteIp, localIps),
    localIps,
    batteryLevel: clampNum(b.batteryLevel, 0, 100),
    batteryCharging: boolVal(b.batteryCharging),
    storageTotal: clampNum(b.storageTotal, 0, 1e15),
    storageFree: clampNum(b.storageFree, 0, 1e15),
    memTotal: clampNum(b.memTotal, 0, 1e15),
    memAvail: clampNum(b.memAvail, 0, 1e15),
    screenWidth: clampNum(b.screenWidth, 0, 10000),
    screenHeight: clampNum(b.screenHeight, 0, 10000),
    hostUrl: safeHostUrl(b.hostUrl),
    userName: cleanText(m.user, 60),
    firstSeenAt: prev && prev.firstSeenAt ? prev.firstSeenAt : nowIso(),
    lastSeenAt: nowIso(),
    reports: prev ? (Number(prev.reports) || 0) + 1 : 1,
  };
  if (prev) Object.assign(prev, rec);
  else data.devices.push(rec);
  // 最多保留 30 台，避免长期使用后文件无限增长（在线和最近上报的优先保留）
  if (data.devices.length > 30) {
    data.devices.sort((a, b2) => (Date.parse(b2.lastSeenAt) || 0) - (Date.parse(a.lastSeenAt) || 0));
    data.devices = data.devices.slice(0, 30);
  }
  save(data);
  const one = listDevices().devices.find(d => d.id === id) || Object.assign({}, rec, { online: true, status: 'online', statusLabel: '在线' });
  const isNew = !prev;
  onlineState.set(id, true);
  // 实时推送给在线的电脑端：首次接入 / 从离线恢复为 online，其余心跳为 heartbeat
  try { bus.emit('change', { type: wasOnline ? 'heartbeat' : 'online', device: one, isNew }); } catch (_) {}
  return { device: one, isNew };
}

function listDevices(opts) {
  const now = opts && Number.isFinite(opts.now) ? opts.now : Date.now();
  const data = load();
  const devices = data.devices.map(d => {
    const last = Date.parse(d.lastSeenAt) || 0;
    const online = now - last <= ONLINE_MS;
    return Object.assign({}, d, { online, status: online ? 'online' : 'offline', statusLabel: online ? '在线' : '离线' });
  }).sort((a, b) => ((b.online ? 1 : 0) - (a.online ? 1 : 0)) || ((Date.parse(b.lastSeenAt) || 0) - (Date.parse(a.lastSeenAt) || 0)));
  return { devices, total: devices.length, online: devices.filter(d => d.online).length };
}

function remove(id) {
  const key = cleanText(id, 80);
  if (!key) return { ok: false, error: '缺少手机编号' };
  const data = load();
  const before = data.devices.length;
  data.devices = data.devices.filter(d => d.id !== key);
  if (data.devices.length === before) return { ok: false, error: '手机记录不存在' };
  save(data);
  onlineState.delete(key);
  try { bus.emit('change', { type: 'removed', id: key }); } catch (_) {}
  return { ok: true, message: '已移除这台手机的接入记录（手机下次登录时会重新上报）' };
}

/** 把已登记手机合并进局域网扫描结果：同 IP 补全名称和类型；在线手机即使没被 ARP/Ping 扫到也补进列表 */
function mergeIntoLanScan(result) {
  if (!result || !Array.isArray(result.devices)) return result;
  const phones = listDevices().devices;
  if (!phones.length) return result;
  const list = result.devices;
  const order = { self: 0, gateway: 1, phone: 2, 'phone-guess': 3, pc: 4, device: 5 };
  let registered = 0;
  for (const p of phones) {
    const ips = new Set([cleanIp(p.ip), ...(p.localIps || []).map(cleanIp)].filter(Boolean));
    if (!ips.size) continue;
    let hit = list.find(d => ips.has(cleanIp(d.ip)));
    if (hit) {
      registered++;
      const wasUnknown = !hit.name;
      if (wasUnknown && p.name) { hit.name = p.name; hit.displayName = p.name; hit.nameSource = '星港手机端上报'; }
      if (hit.kind !== 'self' && hit.kind !== 'gateway') { hit.kind = 'phone'; hit.kindLabel = '手机 / 平板（已接入）'; hit.isPhone = true; }
      hit.registeredPhone = true;
      hit.phoneId = p.id;
      hit.phoneName = p.name;
      hit.phoneModel = p.model;
      hit.android = p.android;
      hit.batteryLevel = p.batteryLevel;
      hit.batteryCharging = p.batteryCharging;
      hit.appVersion = p.appVersion;
      if (!hit.source || hit.source === 'ARP 邻居表') hit.source = '星港手机端上报 + ' + (hit.source || 'ARP 邻居表');
      continue;
    }
    if (!p.online) continue;
    const ip = cleanIp(p.ip) || (p.localIps || []).map(cleanIp).filter(Boolean)[0] || '';
    if (!ip) continue;
    registered++;
    list.push({
      ip, mac: '', name: p.name || p.model || '已接入手机', displayName: p.name || p.model || '已接入手机',
      kind: 'phone', kindLabel: '手机 / 平板（已接入）', isSelf: false, isGateway: false, isPhone: true, likelyPhone: false, macRandom: false,
      online: true, source: '星港手机端在线上报（心跳）', nameSource: '星港手机端上报', registeredPhone: true,
      phoneId: p.id, phoneName: p.name, phoneModel: p.model, android: p.android, batteryLevel: p.batteryLevel,
      batteryCharging: p.batteryCharging, appVersion: p.appVersion,
    });
  }
  list.sort((a, b) => (order[a.kind] - order[b.kind]) || (ipToInt(a.ip) - ipToInt(b.ip)));
  result.found = list.length;
  result.phoneCount = list.filter(d => d.isPhone).length;
  result.registeredPhoneCount = registered;
  if (registered) {
    result.note = String(result.note || '') + ' 已接入的星港中枢手机端会通过心跳上报型号和 IP，即使路由器没有分配设备名也能直接显示。';
  }
  return result;
}

// 每 4 秒检查一次是否有人从在线变成离线；掉线也第一时间推给电脑端，不用等首页轮询
let sweepInit = false;
const sweepTimer = setInterval(() => {
  try {
    const devices = listDevices().devices;
    const seen = new Set();
    for (const d of devices) {
      seen.add(d.id);
      if (onlineState.has(d.id) && onlineState.get(d.id) !== d.online) {
        onlineState.set(d.id, d.online);
        bus.emit('change', { type: d.online ? 'online' : 'offline', device: d, isNew: false });
      } else {
        onlineState.set(d.id, d.online);
      }
    }
    for (const id of Array.from(onlineState.keys())) if (!seen.has(id)) onlineState.delete(id);
    sweepInit = true;
  } catch (_) {}
}, 4000);
if (sweepTimer.unref) sweepTimer.unref();

module.exports = { FILE, ONLINE_MS, bus, report, listDevices, remove, mergeIntoLanScan };