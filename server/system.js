'use strict';
// 星港中枢 · 系统基础信息（OS / 磁盘 / 网络 / 进程）
const fs = require('fs');
const os = require('os');
const { execFileSync } = require('child_process');
const config = require('./config');
const { run, readTextSafe, humanBytes, clampInt } = require('./util');

function roleFromVirt(virt, product) {
  const v = String(virt || '').replace(/\0/g, '').trim().toLowerCase();
  const p = String(product || '').replace(/\0/g, '').trim();
  const pl = p.toLowerCase();
  const virtualized = !!(v && v !== 'none') || /vmware|virtualbox|innotek|qemu|kvm|virtual machine|virtual platform|hyper-?v|bochs|parallels|xen|openstack|bhyve/.test(pl);
  return {
    kind: virtualized ? 'vm' : 'host',
    label: virtualized ? '虚拟机' : '物理主机',
    virtualized,
    virt: v || 'none',
    product: p,
  };
}

// 自动识别当前面板跑在物理主机还是虚拟机里（DMI 产品名 + systemd-detect-virt）
function virtInfo() {
  let product = '';
  try {
    // 部分内核的 sysfs DMI 文件 size 显示为 4096 且尾部补 NUL，直接从头读再清理
    product = fs.readFileSync('/sys/class/dmi/id/product_name').toString('utf8').replace(/\0/g, '').trim().slice(0, 120);
  } catch (_) {}
  let virt = '';
  try {
    virt = execFileSync('systemd-detect-virt', [], { timeout: 1500, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch (e) {
    if (e && e.stdout) virt = String(e.stdout).trim();
  }
  return roleFromVirt(virt, product);
}

function osName() {
  const t = readTextSafe('/etc/os-release', 16 * 1024);
  if (!t) return 'Linux';
  const m = t.match(/^PRETTY_NAME="?([^"\n]+)"?/m);
  return m ? m[1] : 'Linux';
}

function hostInfo() {
  const ifs = os.networkInterfaces();
  const ips = [];
  for (const [name, arr] of Object.entries(ifs)) {
    for (const a of arr || []) {
      if (a && a.family === 'IPv4' && !a.internal) ips.push({ iface: name, ip: a.address, mac: a.mac });
    }
  }
  const v = virtInfo();
  return {
    hostname: config.HOSTNAME_OVERRIDE || os.hostname(),
    os: osName(),
    kernel: os.release(),
    arch: os.arch(),
    node: process.version,
    cores: os.cpus().length,
    cpuModel: (os.cpus()[0] && os.cpus()[0].model) || '',
    uptime: Math.round(os.uptime()),
    time: new Date().toISOString(),
    timezone: (() => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone; } catch (_) { return ''; } })(),
    ips,
    role: v.kind,
    roleLabel: v.label,
    virtualized: v.virtualized,
    virt: v.virt,
    product: v.product,
  };
}

const SKIP_FS = new Set([
  'tmpfs', 'devtmpfs', 'squashfs', 'proc', 'sysfs', 'cgroup', 'cgroup2', 'nsfs', 'tracefs', 'debugfs',
  'securityfs', 'pstore', 'autofs', 'mqueue', 'hugetlbfs', 'fusectl', 'configfs', 'bpf', 'ramfs', 'devpts', 'rpc_pipefs', 'efivarfs',
]);

async function disks() {
  const r = await run(config.DF_BIN, ['-PT', '-k'], { timeout: 5000 });
  if (!r.ok) return [];
  const out = [];
  const seen = new Set();
  for (const line of r.out.split('\n').slice(1)) {
    const p = line.trim().split(/\s+/);
    if (p.length < 7) continue;
    const [fsName, fstype, kb, usedKb, availKb, cap, ...rest] = p;
    const mount = rest.join(' ');
    if (seen.has(mount)) continue;
    if (mount === '/') {
      // 根分区永远保留
    } else if (SKIP_FS.has(fstype) || mount.startsWith('/snap') || mount.startsWith('/proc') || mount.startsWith('/sys') || mount.startsWith('/dev')) {
      continue;
    }
    const size = Number(kb) * 1024;
    if (!Number.isFinite(size) || size <= 0) continue;
    const used = Number(usedKb) * 1024;
    const avail = Number(availKb) * 1024;
    seen.add(mount);
    out.push({
      fs: fsName, type: fstype, mount,
      size, used, avail,
      pct: Math.min(100, Math.round((Number(String(cap).replace('%', '')) || (used / size * 100)) * 10) / 10),
    });
  }
  // 根分区排最前，其余按容量从大到小
  out.sort((a, b) => (a.mount === '/' ? -1 : b.mount === '/' ? 1 : b.size - a.size));
  return out;
}

async function topProcesses(limit = 12) {
  const n = clampInt(limit, 1, 30, 12);
  const r = await run(config.PS_BIN, ['-eo', 'pid,comm,%cpu,%mem,rss', '--sort=-%cpu'], { timeout: 5000 });
  if (!r.ok) return [];
  const rows = [];
  for (const line of r.out.split('\n').slice(1)) {
    const m = line.trim().match(/^(\d+)\s+(\S+)\s+([\d.]+)\s+([\d.]+)\s+(\d+)$/);
    if (!m) continue;
    rows.push({ pid: Number(m[1]), name: m[2], cpu: Number(m[3]), mem: Number(m[4]), rss: Number(m[5]) * 1024 });
    if (rows.length >= n) break;
  }
  return rows;
}

module.exports = { hostInfo, disks, topProcesses, osName, virtInfo, roleFromVirt };