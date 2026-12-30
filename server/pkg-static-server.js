'use strict';
// 星港中枢 v4.6.0 · ZIP 部署静态站点托管进程
// 用法：node pkg-static-server.js <站点目录> <端口> [host]
// 只监听 127.0.0.1，由星港中枢访问网关对外提供入口；支持 SPA 兜底与基础安全头。
const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(process.argv[2] || '');
const PORT = Number(process.argv[3] || 0);
const HOST = process.argv[4] || '127.0.0.1';
if (!ROOT || !fs.existsSync(ROOT) || !fs.statSync(ROOT).isDirectory() || !Number.isInteger(PORT) || PORT <= 0) {
  console.error('usage: node pkg-static-server.js <dir> <port> [host]');
  process.exit(2);
}

const MIME = {
  '.html': 'text/html; charset=utf-8', '.htm': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8', '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.map': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8', '.md': 'text/markdown; charset=utf-8', '.xml': 'application/xml; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.webp': 'image/webp', '.ico': 'image/x-icon', '.avif': 'image/avif',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.otf': 'font/otf', '.eot': 'application/vnd.ms-fontobject',
  '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.mp4': 'video/mp4', '.webm': 'video/webm',
  '.pdf': 'application/pdf', '.wasm': 'application/wasm', '.zip': 'application/zip',
};

function inside(root, target) {
  const r = path.resolve(root);
  const t = path.resolve(target);
  return t === r || t.startsWith(r + path.sep);
}

function denyHidden(rel) {
  return String(rel || '').split(/[\\/]+/).some(seg => seg.startsWith('.') && seg !== '.well-known');
}

function sendText(res, status, text, extra) {
  res.writeHead(status, Object.assign({
    'Content-Type': 'text/plain; charset=utf-8',
    'X-Content-Type-Options': 'nosniff',
  }, extra || {}));
  res.end(text);
}

const INDEX = path.join(ROOT, 'index.html');

const server = http.createServer((req, res) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') return sendText(res, 405, 'Method Not Allowed');
  let rel = '/';
  try { rel = decodeURIComponent((req.url || '/').split('?')[0]); } catch (_) { return sendText(res, 400, 'Bad Request'); }
  if (rel.includes('\0')) return sendText(res, 400, 'Bad Request');
  let file = path.resolve(ROOT, '.' + (rel.startsWith('/') ? rel : '/' + rel));
  if (!inside(ROOT, file) || denyHidden(path.relative(ROOT, file))) return sendText(res, 403, 'Forbidden');
  let st = null;
  try { st = fs.statSync(file); } catch (_) {}
  if (st && st.isDirectory()) {
    file = path.join(file, 'index.html');
    try { st = fs.statSync(file); } catch (_) { st = null; }
  }
  if (!st || !st.isFile()) {
    // SPA 兜底：无扩展名的前端路由都回 index.html
    if (!path.extname(rel)) {
      try { const ist = fs.statSync(INDEX); if (ist.isFile()) { file = INDEX; st = ist; } } catch (_) {}
    }
  }
  if (!st || !st.isFile()) return sendText(res, 404, '404 Not Found');
  const ext = path.extname(file).toLowerCase();
  const isHtml = ext === '.html' || ext === '.htm';
  res.writeHead(200, {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Content-Length': st.size,
    'Cache-Control': isHtml ? 'no-cache' : 'public, max-age=3600',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
  });
  if (req.method === 'HEAD') return res.end();
  fs.createReadStream(file).on('error', () => { try { res.destroy(); } catch (_) {} }).pipe(res);
});

server.on('error', (e) => { console.error('[pkg-static] ' + (e && e.message || e)); process.exit(1); });
server.listen(PORT, HOST, () => { console.log(`[pkg-static] serving ${ROOT} at http://${HOST}:${PORT}`); });
function stop() {
  try { server.close(() => process.exit(0)); } catch (_) { process.exit(0); }
  setTimeout(() => process.exit(0), 1500).unref();
}
process.on('SIGTERM', stop);
process.on('SIGINT', stop);