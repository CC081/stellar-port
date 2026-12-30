'use strict';
// 星港中枢 · 日志（小缘总管 journal / Nginx 访问 / Nginx 错误）
const fs = require('fs');
const config = require('./config');
const { run, tailText } = require('./util');

function tailLines(text, n) {
  if (!text) return '';
  const lines = text.split('\n');
  return lines.slice(-n).join('\n');
}

function pickLog(primary, fallback) {
  for (const f of [primary, fallback]) {
    try { if (fs.statSync(f).isFile()) return f; } catch (_) {}
  }
  return null;
}

async function getLogs(source, lines = 200) {
  const n = Math.max(20, Math.min(1000, Number(lines) || 200));
  if (source === 'cloudnest') {
    const r = await run(config.JOURNALCTL, ['-u', 'cloudnest', '-n', String(n), '--no-pager', '-o', 'short-iso'], { timeout: 8000 });
    if (!r.ok) return { ok: false, source, label: '小缘总管（journalctl）', text: r.err || '读取日志失败', note: '需要 systemd 环境' };
    return { ok: true, source, label: '小缘总管（journalctl）', text: r.out || '（暂无日志）', note: '' };
  }
  if (source === 'nginx_access' || source === 'nginx_error') {
    const isAcc = source === 'nginx_access';
    const file = isAcc ? pickLog(config.NGINX_ACCESS_LOG, config.NGINX_FALLBACK_ACCESS_LOG)
      : pickLog(config.NGINX_ERROR_LOG, config.NGINX_FALLBACK_ERROR_LOG);
    const label = isAcc ? 'Nginx 访问日志' : 'Nginx 错误日志';
    if (!file) return { ok: false, source, label, text: `日志文件不存在：\n${isAcc ? config.NGINX_ACCESS_LOG : config.NGINX_ERROR_LOG}`, note: '' };
    const t = tailText(file, 1024 * 1024);
    let mtime = '';
    try { mtime = fs.statSync(file).mtime.toISOString(); } catch (_) {}
    return { ok: true, source, label, file, mtime, text: tailLines(t || '', n), note: '' };
  }
  return { ok: false, source, label: '未知日志', text: '不支持的日志来源', note: '' };
}

module.exports = { getLogs };