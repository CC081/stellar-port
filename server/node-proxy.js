'use strict';
// 星港中枢 · 节点 API 代理（v4.3.0）
// 主面板登录后，把当前选中节点的 API 请求通过互联密钥转发给该节点自身面板，
// 让「本地总览 / 监控 / 网站 / 数据库 / 服务 / 安全 / 文件 ...」看到的都是所选节点的数据。
const http = require('http');
const https = require('https');
const { URL } = require('url');

function forward(node, method, apiPath, rawQuery, inHeaders, body, timeoutMs) {
  return new Promise((resolve, reject) => {
    let base;
    try { base = new URL(String(node.panelUrl || '')); } catch (_) { return reject(Object.assign(new Error('节点面板地址无效'), { status: 400 })); }
    if (!node.remoteKey) return reject(Object.assign(new Error('该节点缺少互联密钥，请重新接入'), { status: 400 }));
    const basePath = (base.pathname || '').replace(/\/+$/, '');
    const fullPath = basePath + '/api/node-agent' + apiPath + (rawQuery ? '?' + rawQuery : '');
    const mod = base.protocol === 'https:' ? https : http;
    const headers = {
      'X-Fleet-Key': node.remoteKey,
      'X-XY': '1',
      'Accept': 'application/json, text/plain, */*',
    };
    const ct = inHeaders && inHeaders['content-type'];
    if (ct) headers['Content-Type'] = ct;
    if (body && body.length) headers['Content-Length'] = body.length;
    let waitMs = Number(timeoutMs) > 0 ? Number(timeoutMs) : 45000;
    const hdrWait = Number(inHeaders && inHeaders['x-xy-timeout']);
    if (Number.isFinite(hdrWait) && hdrWait > 0) waitMs = Math.max(5000, Math.min(295000, hdrWait));
    const req = mod.request({
      protocol: base.protocol,
      hostname: base.hostname,
      port: base.port || (base.protocol === 'https:' ? 443 : 80),
      method: method || 'GET',
      path: fullPath,
      headers,
      timeout: waitMs,
    }, (res) => {
      const chunks = [];
      let size = 0;
      res.on('data', (c) => { size += c.length; if (size <= 160 * 1024 * 1024) chunks.push(c); });
      res.on('end', () => resolve({
        status: res.statusCode || 502,
        contentType: res.headers['content-type'] || 'application/json; charset=utf-8',
        disposition: res.headers['content-disposition'] || '',
        body: Buffer.concat(chunks),
      }));
    });
    req.on('timeout', () => { const e = new Error('节点响应超时'); e.status = 504; req.destroy(e); });
    req.on('error', (err) => {
      if (err && err.status === 504) return reject(err);
      const e = new Error('无法连接节点面板：' + (err.message || err));
      e.status = 502;
      reject(e);
    });
    if (body && body.length) req.write(body);
    req.end();
  });
}

module.exports = { forward };