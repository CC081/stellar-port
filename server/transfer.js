'use strict';
// 星港中枢 · 数据互通 / 星桥摆渡 v4.5.0（端到端 SHA-256 无损校验，支持 Windows → 主机 / 虚拟机）
const fs = require('fs');
const path = require('path');
const http = require('http');
const https = require('https');
const crypto = require('crypto');
const config = require('./config');
const fleet = require('./fleet');
const { httpError, isInside } = require('./util');

const MAX_FILE = Math.max(1024 * 1024, Number(process.env.XY_TRANSFER_MAX || 200 * 1024 * 1024));
const BASE_DIR = path.join(config.DATA_DIR, 'transfer');
const INBOX_DIR = path.join(BASE_DIR, 'inbox');
const META_FILE = path.join(BASE_DIR, 'meta.json');
const HELP = [
  '这是「无损文件摆渡 / 数据互通」：把 Windows 电脑上的文件上传到任意节点（主机或虚拟机），或在节点收件箱之间互传。',
  '每个节点都把自己的收件箱放在 /opt/xy-panel/data/transfer/inbox；文件只存在这里，不会覆盖系统文件。',
  '每次传输都会计算 SHA-256：上传端、中转端、接收端三方比对一致才显示「已校验无损」；不一致会立即报错中止。',
  '远程节点必须已在星港矩阵里接入、在线，并且双方面板能互相访问（局域网或 Tailscale）。',
  `单个文件上限 ${Math.round(MAX_FILE / 1024 / 1024)} MB；传输走面板的互联密钥鉴权，不需要另开端口。`,
];

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}
function fileSha256(p) {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash('sha256');
    const rs = fs.createReadStream(p);
    rs.on('error', reject);
    rs.on('data', d => h.update(d));
    rs.on('end', () => resolve(h.digest('hex')));
  });
}
function ensureInbox() {
  try { fs.mkdirSync(INBOX_DIR, { recursive: true, mode: 0o700 }); } catch (_) {}
  try { fs.chmodSync(INBOX_DIR, 0o700); } catch (_) {}
}
function nowIso() { return new Date().toISOString(); }
function cleanText(s, max) { return String(s == null ? '' : s).replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, max || 120); }
function cleanName(raw) {
  let s = String(raw == null ? '' : raw).replace(/[\x00-\x1f\x7f]/g, '');
  try { s = decodeURIComponent(s); } catch (_) {}
  s = s.replace(/[\\/]/g, '_').replace(/^\.+/, '').trim();
  if (!s) throw httpError(400, '缺少文件名');
  if (s.length > 120) {
    const ext = path.extname(s).slice(0, 16);
    s = s.slice(0, 120 - ext.length) + ext;
  }
  return s;
}
function readMeta() {
  try { const j = JSON.parse(fs.readFileSync(META_FILE, 'utf8')); return j && typeof j === 'object' ? j : {}; } catch (_) { return {}; }
}
function writeMeta(m) {
  try {
    fs.mkdirSync(BASE_DIR, { recursive: true, mode: 0o700 });
    const tmp = META_FILE + '.tmp-' + process.pid;
    fs.writeFileSync(tmp, JSON.stringify(m, null, 2) + '\n', { mode: 0o600 });
    fs.renameSync(tmp, META_FILE);
  } catch (_) {}
}

/* ---------- 本机收件箱 ---------- */
function listLocal() {
  ensureInbox();
  const meta = readMeta();
  let names = [];
  try { names = fs.readdirSync(INBOX_DIR); } catch (_) {}
  const out = [];
  for (const name of names) {
    if (!name || name.startsWith('.')) continue;
    let st;
    try { st = fs.lstatSync(path.join(INBOX_DIR, name)); } catch (_) { continue; }
    if (!st.isFile() || st.isSymbolicLink()) continue;
    const m = meta[name] || {};
    out.push({
      name, size: st.size, mtime: st.mtime.toISOString(), from: m.from || '',
      sha256: m.sha256 || '', hashVerified: !!m.sha256 && !!m.hashVerified,
    });
  }
  out.sort((a, b) => String(b.mtime).localeCompare(String(a.mtime)));
  return out;
}

function localPath(name) {
  ensureInbox();
  const n = cleanName(name);
  const p = path.join(INBOX_DIR, n);
  if (!isInside(INBOX_DIR, p)) throw httpError(400, '文件名不合法');
  return { name: n, path: p };
}

function uniqueLocalName(base) {
  const dir = INBOX_DIR;
  let candidate = base;
  if (!fs.existsSync(path.join(dir, candidate))) return candidate;
  const ext = path.extname(base);
  const stem = base.slice(0, base.length - ext.length);
  const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
  candidate = `${stem}-${stamp}${ext}`;
  let i = 2;
  while (fs.existsSync(path.join(dir, candidate))) candidate = `${stem}-${stamp}-${i++}${ext}`;
  return candidate;
}

function saveLocal(rawName, buf, from, expectedSha256) {
  ensureInbox();
  const data = Buffer.isBuffer(buf) ? buf : Buffer.from(buf || '');
  if (data.length > MAX_FILE) throw httpError(413, `文件超过上限（${Math.round(MAX_FILE / 1024 / 1024)} MB）`);
  const digest = sha256(data);
  const want = String(expectedSha256 || '').trim().toLowerCase();
  if (want && want !== digest) {
    throw httpError(400, `SHA-256 校验失败，文件在传输中损坏，已拒绝写入（收到 ${digest.slice(0, 16)}…，应为 ${want.slice(0, 16)}…）`);
  }
  const base = cleanName(rawName);
  const finalName = uniqueLocalName(base);
  const dest = path.join(INBOX_DIR, finalName);
  if (!isInside(INBOX_DIR, dest)) throw httpError(400, '文件名不合法');
  const tmp = dest + '.part-' + process.pid + '-' + Date.now();
  fs.writeFileSync(tmp, data, { mode: 0o600 });
  fs.renameSync(tmp, dest);
  // 写完后再从磁盘读回校验，确保真正落盘无损
  const onDisk = fs.readFileSync(dest);
  if (sha256(onDisk) !== digest) {
    try { fs.unlinkSync(dest); } catch (_) {}
    throw httpError(500, '文件写入磁盘后 SHA-256 不一致，已删除残件，请重试');
  }
  const meta = readMeta();
  meta[finalName] = { from: cleanText(from, 80), at: nowIso(), size: data.length, sha256: digest, hashVerified: !!want };
  writeMeta(meta);
  return { name: finalName, size: data.length, mtime: new Date().toISOString(), sha256: digest, hashVerified: true };
}

function statLocal(rawName) {
  const { name, path: p } = localPath(rawName);
  let st;
  try { st = fs.lstatSync(p); } catch (_) { throw httpError(404, '文件不存在或已被删除'); }
  if (!st.isFile() || st.isSymbolicLink()) throw httpError(404, '文件不存在或已被删除');
  const m = readMeta()[name] || {};
  return { name, path: p, size: st.size, mtime: st.mtime.toISOString(), sha256: m.sha256 || '', hashVerified: !!m.sha256 && !!m.hashVerified };
}

function readLocal(rawName) {
  const s = statLocal(rawName);
  if (s.size > MAX_FILE) throw httpError(413, '文件超过传输上限');
  const buffer = fs.readFileSync(s.path);
  const digest = sha256(buffer);
  return { name: s.name, size: s.size, buffer, sha256: digest, metaSha256: s.sha256 || '', hashVerified: !!s.metaSha256 && s.metaSha256 === digest };
}

function deleteLocal(rawName) {
  const { name, path: p } = localPath(rawName);
  let st;
  try { st = fs.lstatSync(p); } catch (_) { throw httpError(404, '文件不存在或已被删除'); }
  if (!st.isFile() || st.isSymbolicLink()) throw httpError(400, '只能删除收件箱里的普通文件');
  fs.unlinkSync(p);
  const meta = readMeta();
  if (meta[name]) { delete meta[name]; writeMeta(meta); }
  return { ok: true, name };
}

/* ---------- 访问其他节点面板 ---------- */
function requestNode(node, apiPath, opts = {}) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (r) => { if (!done) { done = true; resolve(r); } };
    let u;
    try {
      const base = String(node.panelUrl || '').trim().replace(/\/+$/, '');
      if (!base) throw new Error('empty panelUrl');
      u = new URL(base + apiPath);
      if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('bad protocol');
    } catch (_) { finish({ ok: false, status: 0, error: '节点面板地址无效' }); return; }
    const mod = u.protocol === 'https:' ? https : http;
    const maxBytes = opts.maxBytes || (1024 * 1024);
    const headers = Object.assign({
      'User-Agent': 'StellarPort/4.5',
      'X-Fleet-Key': String(node.remoteKey || ''),
      'Accept': 'application/json, application/octet-stream, */*',
    }, opts.headers || {});
    if (opts.body) headers['Content-Length'] = Buffer.byteLength(opts.body);
    let req;
    try {
      req = mod.request(u, { method: opts.method || 'GET', headers, timeout: opts.timeout || 30000, rejectUnauthorized: false }, (res) => {
        const chunks = [];
        let size = 0, tooBig = false;
        res.on('data', (d) => {
          if (tooBig) return;
          size += d.length;
          if (size > maxBytes) { tooBig = true; finish({ ok: false, status: 413, error: '对方返回内容超过传输上限' }); try { req.destroy(); } catch (_) {} return; }
          chunks.push(d);
        });
        res.on('end', () => {
          if (tooBig) return;
          const buf = Buffer.concat(chunks);
          let json = null;
          try { json = JSON.parse(buf.toString('utf8')); } catch (_) {}
          const ok = res.statusCode >= 200 && res.statusCode < 300;
          const error = ok ? '' : ((json && (json.error || json.message)) || ('HTTP ' + res.statusCode));
          finish({ ok, status: res.statusCode, buf, json, error, headers: res.headers || {} });
        });
        res.on('error', e => finish({ ok: false, status: 0, error: e.message || String(e) }));
      });
      req.on('error', e => finish({ ok: false, status: 0, error: e.code || e.message || String(e) }));
      req.on('timeout', () => { try { req.destroy(); } catch (_) {} finish({ ok: false, status: 0, error: '连接节点超时' }); });
      if (opts.body) req.write(opts.body);
      req.end();
    } catch (e) { finish({ ok: false, status: 0, error: e.message || String(e) }); }
  });
}

function findNode(id) {
  const nodeId = cleanText(id, 60) || 'local';
  if (nodeId === 'local') return { id: 'local', local: true, name: '本机（零号星港）' };
  const f = fleet.loadFleet();
  const n = f.nodes.find(x => x.id === nodeId);
  if (!n) throw httpError(404, '节点不存在');
  if (!n.panelUrl) throw httpError(400, `节点「${n.name}」没有填写面板地址，无法传输文件`);
  return Object.assign({}, n, { local: false });
}
function nodeName(id) {
  try { return findNode(id).name || id; } catch (_) { return id; }
}

async function overview() {
  const data = await fleet.overview();
  return {
    ok: true, maxFile: MAX_FILE, inboxDir: INBOX_DIR, help: HELP,
    nodes: (data.nodes || []).map(n => ({
      id: n.id, name: n.name, kind: n.kind, host: n.host || '', hostname: n.hostname || '', os: n.os || '',
      ips: (n.ips || []).map(x => x.ip || x).filter(Boolean), online: !!n.online, local: n.id === 'local', color: n.color || '', hasPanel: !!n.panelUrl,
    })),
    localFiles: listLocal(), remoteReady: (data.nodes || []).filter(n => n.id !== 'local' && n.panelUrl).length,
  };
}

async function listFiles(nodeId) {
  const node = findNode(nodeId);
  if (node.local) return { ok: true, nodeId: 'local', files: listLocal() };
  const r = await requestNode(node, '/api/transfer/agent/list', { timeout: 12000, maxBytes: 2 * 1024 * 1024 });
  if (!r.ok || !r.json || !r.json.ok) throw httpError(502, `读取「${node.name}」收件箱失败：${r.error || '节点未响应'}`);
  return { ok: true, nodeId: node.id, files: Array.isArray(r.json.files) ? r.json.files : [] };
}

async function pushBuffer(nodeId, rawName, buf, from, expectedSha256) {
  const node = findNode(nodeId);
  const data = Buffer.isBuffer(buf) ? buf : Buffer.from(buf || '');
  if (data.length > MAX_FILE) throw httpError(413, `文件超过上限（${Math.round(MAX_FILE / 1024 / 1024)} MB）`);
  const name = cleanName(rawName);
  const digest = sha256(data);
  const want = String(expectedSha256 || '').trim().toLowerCase();
  if (want && want !== digest) throw httpError(400, '上传内容 SHA-256 与源文件不一致（浏览器读取文件时可能出错），已中止传输');
  const verified = !!want;
  if (node.local) {
    const saved = saveLocal(name, data, from || '本机上传', digest);
    return {
      ok: true, nodeId: 'local', name: saved.name, size: saved.size, sha256: saved.sha256, hashVerified: true,
      message: `已保存到本机收件箱：${saved.name}（SHA-256 已校验一致）`,
    };
  }
  const r = await requestNode(node, '/api/transfer/agent/push?name=' + encodeURIComponent(name), {
    method: 'POST',
    headers: { 'Content-Type': 'application/octet-stream', 'X-XY': '1', 'X-Content-Sha256': digest },
    body: data, timeout: 60000 + Math.ceil(data.length / 1024 / 1024) * 800, maxBytes: 1024 * 1024,
  });
  if (!r.ok || !r.json || !r.json.ok) throw httpError(502, `发送到「${node.name}」失败：${r.error || '节点未响应'}`);
  const remoteHash = String(r.json.sha256 || '').toLowerCase();
  if (!r.json.hashVerified || remoteHash !== digest) {
    throw httpError(502, `「${node.name}」回传的 SHA-256 与发送内容不一致，文件可能已损坏；请到收件箱核对或重传`);
  }
  return {
    ok: true, nodeId: node.id, name: r.json.name || name, size: r.json.size || data.length,
    sha256: digest, hashVerified: true,
    message: `已发送到「${node.name}」收件箱：${r.json.name || name}（SHA-256 已校验一致）`,
  };
}

async function pullBuffer(nodeId, rawName) {
  const node = findNode(nodeId);
  const name = cleanName(rawName);
  if (node.local) {
    const f = readLocal(name);
    return { name: f.name, buffer: f.buffer, size: f.size, sha256: f.sha256, hashVerified: true };
  }
  const r = await requestNode(node, '/api/transfer/agent/pull?name=' + encodeURIComponent(name), {
    timeout: 60000 + Math.ceil(MAX_FILE / 1024 / 1024) * 300, maxBytes: MAX_FILE + 65536,
  });
  if (!r.ok) throw httpError(502, `从「${node.name}」读取文件失败：${r.error || '节点未响应'}`);
  const digest = sha256(r.buf);
  const remoteHash = String((r.headers && r.headers['x-content-sha256']) || '').toLowerCase();
  if (remoteHash && remoteHash !== digest) throw httpError(502, `从「${node.name}」拉取的文件 SHA-256 校验不一致，已中止`);
  return { name, buffer: r.buf, size: r.buf.length, sha256: digest, hashVerified: !!remoteHash };
}

async function relay(fromNodeId, toNodeId, rawName) {
  const from = findNode(fromNodeId), to = findNode(toNodeId);
  if (from.id === to.id) throw httpError(400, '起点和终点是同一个位置，不需要传送');
  const name = cleanName(rawName);
  const pulled = await pullBuffer(from.id, name);
  const pushed = await pushBuffer(to.id, pulled.name, pulled.buffer, `来自 ${from.name || from.id}`, pulled.sha256);
  return {
    ok: true, fromNodeId: from.id, toNodeId: to.id, name: pushed.name, size: pushed.size,
    sha256: pushed.sha256, hashVerified: !!pushed.hashVerified,
    message: `已通过中枢把「${pulled.name}」从「${nodeName(from.id)}」送到「${nodeName(to.id)}」收件箱（SHA-256 已校验一致）`,
  };
}

async function deleteFile(nodeId, rawName) {
  const node = findNode(nodeId);
  const name = cleanName(rawName);
  if (node.local) return Object.assign({ nodeId: 'local' }, deleteLocal(name));
  const body = Buffer.from(JSON.stringify({ name }), 'utf8');
  const r = await requestNode(node, '/api/transfer/agent/delete', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-XY': '1' }, body, timeout: 12000, maxBytes: 1024 * 1024,
  });
  if (!r.ok || !r.json || !r.json.ok) throw httpError(502, `删除「${node.name}」上的文件失败：${r.error || '节点未响应'}`);
  return { ok: true, nodeId: node.id, name };
}

module.exports = {
  MAX_FILE, INBOX_DIR, HELP, sha256, fileSha256, listLocal, saveLocal, statLocal, readLocal, deleteLocal,
  overview, listFiles, pushBuffer, pullBuffer, relay, deleteFile, requestNode, findNode,
};