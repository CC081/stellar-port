'use strict';
// 星港中枢 · 实时指标（CPU / 内存 / 负载 / 网络速率），内存环形缓冲，每 3 秒采样一次
const os = require('os');
const fs = require('fs');
const { readTextSafe } = require('./util');

const MAX_POINTS = 240; // 3s × 240 = 12 分钟
const INTERVAL = 3000;
const points = [];
let timer = null;
let prevCpu = cpuTimes();
let prevNet = netBytes();
let prevAt = Date.now();

function cpuTimes() {
  const cpus = os.cpus() || [];
  let idle = 0, total = 0;
  for (const c of cpus) {
    const t = c.times || {};
    for (const v of Object.values(t)) total += v || 0;
    idle += t.idle || 0;
  }
  return { idle, total };
}

function netBytes() {
  const t = readTextSafe('/proc/net/dev', 64 * 1024);
  let rx = 0, tx = 0;
  if (t) {
    for (const line of t.split('\n').slice(2)) {
      const i = line.indexOf(':');
      if (i < 0) continue;
      const name = line.slice(0, i).trim();
      if (!name || name === 'lo') continue;
      const p = line.slice(i + 1).trim().split(/\s+/);
      rx += Number(p[0]) || 0;
      tx += Number(p[8]) || 0;
    }
  }
  return { rx, tx };
}

function memInfo() {
  const t = readTextSafe('/proc/meminfo', 32 * 1024) || '';
  const get = (k) => {
    const m = t.match(new RegExp('^' + k + ':\\s+(\\d+)\\s+kB', 'm'));
    return m ? Number(m[1]) * 1024 : 0;
  };
  let total = get('MemTotal');
  let avail = get('MemAvailable');
  const swapTotal = get('SwapTotal');
  const swapFree = get('SwapFree');
  if (!total) { total = os.totalmem(); avail = os.freemem(); }
  const used = Math.max(0, total - avail);
  return {
    total, used, avail,
    pct: total ? Math.round(used / total * 1000) / 10 : 0,
    swapTotal,
    swapUsed: Math.max(0, swapTotal - swapFree),
  };
}

function takeSample() {
  const now = Date.now();
  const c = cpuTimes();
  const dt = Math.max(1, now - prevAt);
  const dTotal = c.total - prevCpu.total;
  const dIdle = c.idle - prevCpu.idle;
  const cpu = dTotal > 0 ? Math.max(0, Math.min(100, Math.round((1 - dIdle / dTotal) * 1000) / 10)) : 0;
  const n = netBytes();
  const rx = Math.max(0, Math.round((n.rx - prevNet.rx) * 1000 / dt));
  const tx = Math.max(0, Math.round((n.tx - prevNet.tx) * 1000 / dt));
  const m = memInfo();
  const load = os.loadavg()[0] || 0;
  prevCpu = c; prevNet = n; prevAt = now;
  const pt = { t: now, cpu, mem: m.pct, load: Math.round(load * 100) / 100, rx, tx };
  points.push(pt);
  while (points.length > MAX_POINTS) points.shift();
  return pt;
}

function startSampler() {
  if (timer) return;
  takeSample();
  timer = setInterval(() => { try { takeSample(); } catch (_) {} }, INTERVAL);
  if (timer.unref) timer.unref();
}

function getMetrics() {
  const last = points[points.length - 1] || null;
  const mem = memInfo();
  return {
    interval: INTERVAL,
    points: points.slice(),
    latest: last ? Object.assign({}, last, { memUsed: mem.used, memTotal: mem.total }) : null,
    mem,
  };
}

module.exports = { startSampler, getMetrics, takeSample, memInfo };