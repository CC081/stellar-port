'use strict';
/* 星港中枢 · 局域网设备扫描（仅扫描本机所在局域网 / Wi-Fi 网段）
 * 做法：读取本机网卡与路由 → 并发 ping 当前网段 → 读取 ARP/邻居表 → 结合 DHCP 租约与反向域名解析设备名称。
 * 不访问公网、不登录路由器、不猜测密码；只读取在线设备 IP / MAC / 可获取的设备名称。
 */
const fs = require('fs');
const path = require('path');
const dns = require('dns').promises;
const os = require('os');
const { run } = require('./util');

const CACHE = { at: 0, data: null };
const VIRTUAL_IFACE = /^(lo|docker|br-|virbr|veth|tailscale|zt|wg|tun|tap|vmnet|vboxnet|kube|cni|flannel|podman)/i;

function nowIso() { return new Date().toISOString(); }
function ipToInt(ip) {
  const p = String(ip || '').split('.').map(Number);
  if (p.length !== 4 || p.some(n => !Number.isInteger(n) || n < 0 || n > 255)) return null;
  return (((p[0] << 24) >>> 0) + (p[1] << 16) + (p[2] << 8) + p[3]) >>> 0;
}
function intToIp(n) {
  n = Number(n) >>> 0;
  return [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.');
}
function isPrivateIp(ip) {
  const n = ipToInt(ip);
  if (n == null) return false;
  const a = n >>> 24, b = (n >>> 16) & 255;
  if (a === 10) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  return false;
}
function normalizeMac(m) {
  const s = String(m || '').trim().toLowerCase();
  if (!/^[0-9a-f]{2}(:[0-9a-f]{2}){5}$/.test(s)) return '';
  if (s === '00:00:00:00:00:00' || s === 'ff:ff:ff:ff:ff:ff') return '';
  return s;
}
function cleanHostname(raw) {
  let s = String(raw || '').trim();
  if (!s) return '';
  s = s.replace(/^"+|"+$/g, '').replace(/\.(local|lan|home|internal|localdomain)\.?$/i, '');
  if (!s || s.length > 60) return '';
  if (/in-addr\.arpa|localhost|^ip6-|^\d+\.\d+\.\d+\.\d+$/.test(s)) return '';
  if (!/^[A-Za-z0-9\u4e00-\u9fa5][A-Za-z0-9\u4e00-\u9fa5._-]*$/.test(s)) return '';
  return s;
}
function isRandomMac(mac) {
  const s = String(mac || '');
  if (!/^[0-9a-f]{2}(:[0-9a-f]{2}){5}$/i.test(s)) return false;
  const first = parseInt(s.slice(0, 2), 16);
  // 本地管理位为 1、组播位为 0：手机 / 平板的随机 Wi-Fi MAC 通常长这样（个别电脑也会随机化，仅作推测）
  return !!(first & 0x02) && !(first & 0x01);
}
function guessKind(name) {
  const s = String(name || '').toLowerCase();
  if (/(iphone|ipad|ipod|android|redmi|xiaomi|mi-?note|mi\s|huawei|honor|oppo|vivo|realme|oneplus|meizu|samsung|galaxy|pixel|motorola|nokia|phone|mobile|手机|红米|小米|华为|荣耀|一加|平板)/.test(s)) return 'phone';
  if (/(pc|win-?dows|laptop|desktop|macbook|imac|thinkpad|lenovo|dell|hp-|asus|acer|msi|surface|电脑|笔记本)/.test(s)) return 'pc';
  return '';
}

async function readInterfaces() {
  const r = await run('ip', ['-o', '-4', 'addr', 'show', 'scope', 'global'], { timeout: 4000 });
  if (!r.ok) return [];
  const list = [];
  for (const line of String(r.out || '').split('\n')) {
    const m = line.match(/^\d+:\s+(\S+)\s+inet\s+(\d+\.\d+\.\d+\.\d+)\/(\d+)/);
    if (!m) continue;
    const name = m[1].replace(/@.*$/, '');
    const ip = m[2], prefix = Number(m[3]);
    if (VIRTUAL_IFACE.test(name)) continue;
    if (!ip || /^127\./.test(ip) || /^169\.254\./.test(ip)) continue;
    list.push({ name, ip, prefix });
  }
  return list;
}
async function readGateways() {
  const r = await run('ip', ['-4', 'route', 'show', 'default'], { timeout: 4000 });
  const map = {};
  if (!r.ok) return map;
  for (const line of String(r.out || '').split('\n')) {
    const m = line.match(/^default\s+via\s+(\d+\.\d+\.\d+\.\d+)\s+dev\s+(\S+)/);
    if (m) map[m[2]] = m[1];
  }
  return map;
}
async function readArpNeighbors() {
  const out = new Map();
  const r = await run('ip', ['neigh', 'show'], { timeout: 4000 });
  if (r.ok) {
    for (const line of String(r.out || '').split('\n')) {
      const m = line.match(/^(\d+\.\d+\.\d+\.\d+)\s+dev\s+(\S+)(?:\s+lladdr\s+([0-9a-f:]+))?\s+(\S+)/i);
      if (!m) continue;
      const ip = m[1];
      const mac = normalizeMac(m[3] || '');
      const state = String(m[4] || '').toUpperCase();
      if (!mac && state !== 'FAILED') continue;
      const prev = out.get(ip) || { ip, mac: '', state: '' };
      if (mac) prev.mac = mac;
      prev.state = state;
      out.set(ip, prev);
    }
  }
  // 兼容较老的系统：/proc/net/arp
  try {
    const txt = fs.readFileSync('/proc/net/arp', 'utf8').split('\n').slice(1);
    for (const line of txt) {
      const p = line.trim().split(/\s+/);
      if (p.length < 4) continue;
      const ip = p[0], mac = normalizeMac(p[3]);
      const flags = String(p[2] || '').toLowerCase();
      if (!mac || flags === '0x0') continue;
      if (!out.has(ip)) out.set(ip, { ip, mac, state: 'REACHABLE' });
      else if (!out.get(ip).mac) out.get(ip).mac = mac;
    }
  } catch (_) {}
  return out;
}
function parseDhcpdLeases(text, leases, active) {
  const re = /lease\s+(\d+\.\d+\.\d+\.\d+)\s*\{([\s\S]*?)\}/g;
  let m;
  while ((m = re.exec(text))) {
    const ip = m[1], body = m[2];
    const macM = body.match(/hardware\s+ethernet\s+([0-9a-f:]{17})/i);
    const nameM = body.match(/client-hostname\s+"([^"]+)"/i);
    const stateM = body.match(/binding\s+state\s+(\S+)\s*;/i);
    const endsM = body.match(/ends\s+\d+\s+(\S+)\s+(\S+)\s*;/i);
    if (stateM && /free|abandoned|expired/i.test(stateM[1])) continue;
    if (endsM) {
      const t = Date.parse(endsM[1] + ' ' + endsM[2]);
      if (Number.isFinite(t) && t < Date.now()) continue;
    }
    const mac = normalizeMac(macM && macM[1]);
    const name = cleanHostname(nameM && nameM[1]);
    const prev = leases.get(ip) || {};
    leases.set(ip, Object.assign(prev, { mac: mac || prev.mac || '', name: name || prev.name || '', source: 'DHCP 租约' }));
    active.add(ip);
  }
}
function readLeases() {
  const leases = new Map();
  const active = new Set();
  const files = [
    '/var/lib/misc/dnsmasq.leases',
    '/var/lib/NetworkManager/dnsmasq.leases',
    '/var/lib/dhcp/dhcpd.leases',
    '/var/lib/dhcpd/dhcpd.leases',
  ];
  try {
    for (const f of fs.readdirSync('/var/lib/NetworkManager')) {
      if (/^dnsmasq.*\.leases$/.test(f)) files.push(path.join('/var/lib/NetworkManager', f));
    }
  } catch (_) {}
  for (const f of files) {
    let txt = '';
    try { txt = fs.readFileSync(f, 'utf8'); } catch (_) { continue; }
    if (!txt) continue;
    if (f.endsWith('dhcpd.leases')) { parseDhcpdLeases(txt, leases, active); continue; }
    for (const line of txt.split('\n')) {
      const p = line.trim().split(/\s+/);
      if (p.length < 4) continue;
      const expiry = Number(p[0]) || 0;
      const mac = normalizeMac(p[1]);
      const ip = p[2];
      if (ipToInt(ip) == null) continue;
      if (expiry > 0 && expiry * 1000 < Date.now()) continue;
      const name = cleanHostname(p[3] === '*' ? '' : p[3]);
      const prev = leases.get(ip) || {};
      leases.set(ip, Object.assign(prev, { mac: mac || prev.mac || '', name: name || prev.name || '', source: 'DHCP 租约' }));
      active.add(ip);
    }
  }
  return { leases, active };
}
function readHostsFile() {
  const map = {};
  try {
    const lines = fs.readFileSync('/etc/hosts', 'utf8').split('\n');
    for (const line of lines) {
      const s = line.replace(/#.*$/, '').trim();
      if (!s) continue;
      const p = s.split(/\s+/);
      if (p.length < 2 || ipToInt(p[0]) == null) continue;
      for (const n of p.slice(1)) {
        const nm = cleanHostname(n);
        if (nm && !map[p[0]]) map[p[0]] = nm;
      }
    }
  } catch (_) {}
  return map;
}
async function resolveName(ip) {
  let name = '';
  // 1) 反向 DNS
  try {
    const r = await Promise.race([
      dns.reverse(ip),
      new Promise(resolve => setTimeout(() => resolve([]), 850)),
    ]);
    if (Array.isArray(r) && r[0]) name = cleanHostname(String(r[0]).split('.')[0]);
  } catch (_) {}
  if (name) return { name, source: '反向域名' };
  // 2) 系统 NSS 解析（部分系统能通过 mDNS / LLMNR 解析手机或电脑名）
  const g = await run('getent', ['hosts', ip], { timeout: 900 });
  if (g.ok && g.out) {
    const line = String(g.out).trim().split('\n')[0] || '';
    const parts = line.trim().split(/\s+/);
    if (parts.length >= 2) {
      for (const part of parts.slice(1)) {
        const nm = cleanHostname(part);
        if (nm) return { name: nm, source: '主机名解析' };
      }
    }
  }
  return { name: '', source: '' };
}
async function pingSweep(ips) {
  const ok = new Set();
  if (!ips.length) return ok;
  const probe = await run('ping', ['-c', '1', '-W', '1', '-n', ips[0]], { timeout: 1600 });
  if (probe.missing) return { ok, missing: true };
  let idx = 0;
  const conc = Math.min(64, ips.length);
  async function worker() {
    while (idx < ips.length) {
      const ip = ips[idx++];
      const r = await run('ping', ['-c', '1', '-W', '1', '-n', ip], { timeout: 1600 });
      if (r.ok) ok.add(ip);
    }
  }
  await Promise.all(Array.from({ length: conc }, worker));
  return { ok, missing: false };
}

async function scan(opts = {}) {
  if (!opts.force && CACHE.data && Date.now() - CACHE.at < 6000) {
    return Object.assign({}, CACHE.data, { cached: true });
  }
  const started = Date.now();
  const ifaces = await readInterfaces();
  if (!ifaces.length) {
    return { ok: false, error: '没有找到可用的局域网网卡（需要 Ubuntu 主机上有 Wi-Fi 或网线网卡）。', time: nowIso(), devices: [] };
  }
  const gateways = await readGateways();
  const hostname = os.hostname();
  const targets = [];
  const subnets = [];
  const selfIps = new Set();
  const gatewayIps = new Set();
  for (const it of ifaces) {
    if (it.prefix >= 31) continue;
    selfIps.add(it.ip);
    const own = ipToInt(it.ip);
    // 网段太大（小于 /24）时只扫描本机所在的 /24，避免一次扫几万台设备
    const scanPrefix = it.prefix < 24 ? 24 : it.prefix;
    const mask = scanPrefix === 0 ? 0 : (0xFFFFFFFF << (32 - scanPrefix)) >>> 0;
    const network = (own & mask) >>> 0;
    const broadcast = (network | (~mask >>> 0)) >>> 0;
    const first = (network + 1) >>> 0, last = (broadcast - 1) >>> 0;
    const gw = gateways[it.name] || (first === own ? intToIp((own + 1) >>> 0) : intToIp(first));
    if (gw && ipToInt(gw) != null) gatewayIps.add(gw);
    const subnet = { iface: it.name, ip: it.ip, prefix: it.prefix, scanPrefix, cidr: intToIp(network) + '/' + scanPrefix, gateway: gw || '', first: intToIp(first), last: intToIp(last) };
    subnets.push(subnet);
    if (scanPrefix >= 30) {
      for (let n = first; n <= last && n !== 0; n++) { const ip = intToIp(n); if (!targets.includes(ip)) targets.push(ip); }
    } else {
      for (let n = first; n <= last && targets.length < 512; n++) { const ip = intToIp(n); if (!targets.includes(ip)) targets.push(ip); }
    }
  }
  // 只扫描私网网段，排除本机地址
  const targetIps = targets.filter(ip => ipToInt(ip) != null && ip !== '0.0.0.0' && !ip.startsWith('127.') && isPrivateIp(ip) && !selfIps.has(ip));
  const pingRes = await pingSweep(targetIps);
  const pingOk = pingRes.ok;
  const arp = await readArpNeighbors();
  const leaseData = readLeases();
  const hostsMap = readHostsFile();
  const now = Date.now();
  const activeIps = new Set();
  for (const ip of selfIps) activeIps.add(ip);
  for (const ip of pingOk) activeIps.add(ip);
  // 只有当前 ARP 邻居为有效状态（且属于正在扫描的私网网段）才算在线；STALE 仅作为补充不单独算在线
  for (const [ip, info] of arp) {
    if (!targetIps.includes(ip)) continue;
    if (['REACHABLE', 'DELAY', 'PROBE', 'PERMANENT', 'NOARP'].includes(String(info.state || '').toUpperCase())) activeIps.add(ip);
  }
  for (const ip of activeIps) {
    if (!selfIps.has(ip) && !isPrivateIp(ip)) activeIps.delete(ip);
    if (!selfIps.has(ip) && !targetIps.includes(ip)) activeIps.delete(ip);
  }
  // 解析名称（只查已发现的在线设备）
  const nameMap = {};
  await Promise.all(Array.from(activeIps).filter(ip => !selfIps.has(ip)).map(async (ip) => {
    const lease = leaseData.leases.get(ip);
    if (lease && lease.name) { nameMap[ip] = { name: lease.name, source: 'DHCP 租约' }; return; }
    if (hostsMap[ip]) { nameMap[ip] = { name: hostsMap[ip], source: '本机 hosts' }; return; }
    const r = await resolveName(ip);
    if (r.name) nameMap[ip] = r;
  }));
  const devices = Array.from(activeIps).map(ip => {
    const n = Number(ipToInt(ip));
    const lease = leaseData.leases.get(ip) || {};
    const arpInfo = arp.get(ip) || {};
    const mac = normalizeMac(arpInfo.mac || lease.mac || '');
    const nameInfo = selfIps.has(ip) ? { name: hostname, source: '本机' } : (nameMap[ip] || { name: '', source: '' });
    const name = cleanHostname(nameInfo.name || '') || '';
    const isSelf = selfIps.has(ip);
    const isGateway = gatewayIps.has(ip);
    const gk = guessKind(name);
    const macRandom = isRandomMac(mac);
    const likelyPhone = !isSelf && !isGateway && !gk && !name && macRandom;
    const kind = isSelf ? 'self' : (isGateway ? 'gateway' : (gk || (likelyPhone ? 'phone-guess' : 'device')));
    const kindLabel = isSelf ? '本机（这台主机）' : (isGateway ? '路由器 / 网关' : (gk === 'phone' ? '手机 / 平板' : (gk === 'pc' ? '电脑' : (likelyPhone ? '可能手机 / 平板' : '局域网设备'))));
    const displayName = name || (isSelf ? hostname : (isGateway ? '路由器 / 网关' : '未获取名称'));
    const sources = [];
    if (isSelf) sources.push('本机');
    else {
      if (nameInfo.source) sources.push(nameInfo.source);
      if (mac) sources.push('ARP 邻居表');
      if (lease.name || lease.mac) sources.push('DHCP / 租约');
      if (pingOk.has(ip)) sources.push('Ping 有响应');
      if (likelyPhone) sources.push('随机 MAC');
    }
    return {
      ip, mac, name, displayName, kind, kindLabel, isSelf, isGateway, isPhone: gk === 'phone', likelyPhone, macRandom,
      online: true,
      source: sources.length ? Array.from(new Set(sources)).join(' + ') : 'ARP 邻居表',
      nameSource: isSelf ? '本机' : (name ? (nameInfo.source || '局域网解析') : '未广播名称'),
    };
  });
  const order = { self: 0, gateway: 1, phone: 2, 'phone-guess': 3, pc: 4, device: 5 };
  devices.sort((a, b) => (order[a.kind] - order[b.kind]) || (ipToInt(a.ip) - ipToInt(b.ip)));
  const phoneCount = devices.filter(d => d.isPhone).length;
  const result = {
    ok: true,
    time: nowIso(),
    elapsedMs: Date.now() - started,
    hostname,
    subnets, interfaces: ifaces,
    scanned: targetIps.length,
    found: devices.length,
    phoneCount,
    pingAvailable: !pingRes.missing,
    devices,
    note: pingRes.missing
      ? '主机上找不到 ping 命令，这次只读取了系统已有的 ARP 邻居表；安装 iputils-ping 后可主动扫描整个网段。'
      : '只扫描当前主机所连的局域网 / Wi-Fi 网段，设备需和主机在同一网络。手机名称只有设备主动广播主机名、路由器分配 DHCP 名称或能反查到域名时才会显示；扫不到名称不影响使用，列表会直接显示 IP 并写「未获取名称」，可以拿 IP 对照手机 WLAN 设置里的 IP；随机 MAC 的设备会标成「可能手机 / 平板」（仅作推测，个别电脑也会随机化 MAC）。',
  };
  CACHE.at = Date.now(); CACHE.data = result;
  return result;
}

module.exports = { scan };