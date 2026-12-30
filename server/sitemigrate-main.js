'use strict';
// 星港中枢 v4.7.0 · 整站迁移主控（主面板 A → B 调度：检查 → 拉包 → 推送 → 启动 → 注册网关/隧道）
const crypto = require('crypto');
const config = require('./config');
const fleet = require('./fleet');
const transfer = require('./transfer');
const access = require('./access');
const sitemigrate = require('./sitemigrate');
const { httpError } = require('./util');

const MAX_ARCHIVE = sitemigrate.MAX_ARCHIVE_BYTES;
let running = false;

function sha256(buf) { return crypto.createHash('sha256').update(buf).digest('hex'); }
function mainHost() { return config.HOSTNAME_OVERRIDE || ''; }
function nodesAll() {
  const f = fleet.loadFleet();
  const out = [{ id: 'local', name: '本机（主控服务器）', local: true, kind: 'local' }];
  for (const n of (f.nodes || [])) out.push(Object.assign({ local: false }, n));
  return out;
}
function nodeById(id) {
  id = String(id || 'local');
  return nodesAll().find(n => n.id === id) || null;
}
function agentGet(node, sub, opts) {
  return transfer.requestNode(node, '/api/node-agent' + sub, opts || { timeout: 30000, maxBytes: 12 * 1024 * 1024 });
}
function agentPost(node, sub, body, contentType, opts) {
  const headers = Object.assign({ 'Content-Type': contentType || 'application/json', 'X-XY': '1' }, (opts && opts.headers) || {});
  return transfer.requestNode(node, '/api/node-agent' + sub, Object.assign({ method: 'POST', headers, body: Buffer.isBuffer(body) ? body : Buffer.from(JSON.stringify(body || {}), 'utf8') }, opts || {}));
}

async function nodeSites(node) {
  if (node.local) return await sitemigrate.listSites();
  const r = await agentGet(node, '/sitemigrate/sites', { timeout: 25000, maxBytes: 8 * 1024 * 1024 });
  if (!r.ok || !r.json || !r.json.ok) throw new Error(r.error || (r.json && r.json.error) || '节点未响应');
  return r.json;
}

async function options() {
  const nodes = nodesAll();
  const results = await Promise.all(nodes.map(async (node) => {
    try {
      const r = await nodeSites(node);
      return { nodeId: node.id, nodeName: node.name || node.id, local: !!node.local, online: true, hostname: r.hostname || '', sites: r.sites || [], limits: r.limits || sitemigrate.limitsInfo() };
    } catch (e) {
      return { nodeId: node.id, nodeName: node.name || node.id, local: !!node.local, online: false, error: String((e && e.message) || e), sites: [] };
    }
  }));
  return { ok: true, nodes: results, limits: sitemigrate.limitsInfo(), portRange: [sitemigrate.PORT_MIN, sitemigrate.PORT_MAX] };
}

async function inspectSource(fromNodeId, sourceKey) {
  const node = nodeById(fromNodeId);
  if (!node) throw httpError(404, '源节点不存在');
  let r;
  if (node.local) r = await sitemigrate.inspect(sourceKey);
  else {
    const resp = await agentGet(node, '/sitemigrate/inspect?sourceKey=' + encodeURIComponent(String(sourceKey || '')), { timeout: 45000, maxBytes: 4 * 1024 * 1024 });
    if (!resp.ok || !resp.json || !resp.json.ok) throw httpError(resp.status || 502, (resp.json && (resp.json.error || resp.json.message)) || resp.error || '源节点检查失败');
    r = resp.json;
  }
  return { ok: true, fromNodeId: node.id, fromNodeName: node.name || node.id, ...r };
}

async function runMigration(body, sess) {
  const fromId = String((body && body.fromNodeId) || 'local');
  const toId = String((body && body.toNodeId) || '');
  const sourceKey = String((body && body.sourceKey) || '');
  if (!toId) throw httpError(400, '请选择要迁移到哪台目标节点');
  if (fromId === toId) throw httpError(400, '源节点和目标节点不能是同一台机器');
  const fromNode = nodeById(fromId), toNode = nodeById(toId);
  if (!fromNode) throw httpError(404, '源节点不存在');
  if (!toNode) throw httpError(404, '目标节点不存在');
  if (running) throw httpError(409, '当前已有整站迁移任务正在进行，请等它完成后再试');
  running = true;
  const started = Date.now();
  const steps = [];
  const addStep = (key, label, ok, detail, ms) => steps.push({ key, label, ok: !!ok, detail: detail || '', ms: ms || 0 });
  let targetResult = null, port = 0;
  try {
    // 1) 源节点检查
    let t0 = Date.now();
    const info = await inspectSource(fromId, sourceKey);
    if (!info.supported) throw httpError(400, info.reason || '该网站暂不支持自动整站迁移');
    const s = info.source || {};
    const name = String((body && body.name) || s.name || '迁移站点').trim().slice(0, 60) || s.name || '迁移站点';
    addStep('inspect', `检查源网站「${s.name || name}」`, true, `${s.typeLabel || s.kind || '静态网站'} · ${info.stats.files} 个文件 / ${(info.stats.bytes / 1024 / 1024).toFixed(2)}MB · 来自「${fromNode.name || fromNode.id}」`, Date.now() - t0);

    // 2) 拉取打包文件
    t0 = Date.now();
    let archive = null, srcSha = '';
    if (fromNode.local) {
      const ex = await sitemigrate.exportArchive(sourceKey);
      archive = ex.buffer; srcSha = ex.sha256;
    } else {
      const resp = await transfer.requestNode(fromNode, '/api/node-agent/sitemigrate/export?sourceKey=' + encodeURIComponent(sourceKey), { timeout: 180000, maxBytes: MAX_ARCHIVE + 4 * 1024 * 1024 });
      if (!resp.ok) throw httpError(resp.status || 502, '从源节点拉取打包文件失败：' + (resp.error || (resp.json && resp.json.error) || '节点未响应'));
      archive = resp.buf;
      srcSha = String((resp.headers && resp.headers['x-site-sha256']) || '').trim().toLowerCase() || sha256(archive);
    }
    if (!archive || !archive.length) throw httpError(502, '源节点返回的打包文件为空');
    if (archive.length > MAX_ARCHIVE) throw httpError(413, `打包后文件 ${(archive.length / 1024 / 1024).toFixed(1)}MB 超过整站迁移上限 ${Math.round(MAX_ARCHIVE / 1024 / 1024)}MB`);
    const actualSha = sha256(archive);
    if (srcSha && actualSha !== srcSha) throw httpError(502, '从源节点拉取的打包文件 SHA-256 不一致，传输可能损坏，已中止');
    srcSha = actualSha;
    addStep('export', '源节点打包并经主面板拉取', true, `tar.gz ${(archive.length / 1024 / 1024).toFixed(2)}MB · SHA-256 ${srcSha.slice(0, 16)}… 已校验`, Date.now() - t0);

    // 3) 推送到目标节点并解压启动
    t0 = Date.now();
    const metaObj = {
      kind: s.kind || 'static', sourceKind: s.kind || 'migrated-static', sourceKey: s.key || sourceKey,
      sourceNodeId: fromNode.id, sourceNodeName: fromNode.name || fromNode.id,
      sourceSite: s.name || name, sourceTypeLabel: s.typeLabel || '', sha256: srcSha,
    };
    const meta = sitemigrate.encodeMeta(metaObj);
    if (toNode.local) {
      targetResult = await sitemigrate.importArchive(archive, new URLSearchParams({ name, meta }), sess);
    } else {
      const resp = await agentPost(toNode, '/sitemigrate/import?name=' + encodeURIComponent(name) + '&meta=' + encodeURIComponent(meta), archive, 'application/gzip', {
        timeout: 180000 + Math.ceil(archive.length / 1024 / 1024) * 500, maxBytes: 4 * 1024 * 1024,
      });
      if (!resp.ok) throw httpError(resp.status || 502, '推送到目标节点失败：' + (resp.error || (resp.json && resp.json.error) || '节点未响应'));
      targetResult = resp.json || {};
    }
    if (!targetResult || !targetResult.ok) {
      const errMsg = (targetResult && targetResult.error) || '目标节点迁移失败';
      const te = httpError((targetResult && targetResult.status) || 500, errMsg);
      te.data = targetResult;
      throw te;
    }
    port = Number(targetResult.port) || 0;
    for (const st of (targetResult.steps || [])) steps.push(st);
    addStep('transfer', `无损推送到「${toNode.name || toNode.id}」`, true, `已解压并启动迁移站点，内部端口 ${port}`, Date.now() - t0);

    // 4) 注册访问网关（虚拟机目标自动同步 SSH 隧道）
    t0 = Date.now();
    let gw = null, gwError = '';
    try {
      gw = await access.registerDeployment(toNode.id, {
        port, name: targetResult.name || name, service: targetResult.unit || '', pkgId: targetResult.id || '',
        desc: `整站迁移 · 来自「${fromNode.name || fromNode.id}」· ${s.name || name}`.slice(0, 160),
        icon: (targetResult.name || name || '站').slice(0, 1),
      });
      addStep('gateway', '注册访问网关' + (toNode.id !== 'local' ? '并同步虚拟机隧道' : ''), true, `新访问地址 ${gw.localUrl}（网关端口 ${gw.gatewayPort}，隧道映射端口 ${gw.tunnelPort}）`, Date.now() - t0);
    } catch (e) {
      gwError = (e && e.message) || String(e);
      addStep('gateway', '注册访问网关', false, gwError, Date.now() - t0);
    }
    return {
      ok: true, id: targetResult.id, name: targetResult.name || name,
      fromNodeId: fromNode.id, fromNodeName: fromNode.name || fromNode.id,
      toNodeId: toNode.id, toNodeName: toNode.name || toNode.id,
      source: s, port, unit: targetResult.unit || '', files: info.stats.files, totalBytes: info.stats.bytes,
      archiveBytes: archive.length, sha256: srcSha,
      gateway: gw, gwError, steps, warnings: info.warnings || [],
      durationMs: Date.now() - started,
      message: gw
        ? `整站迁移完成：「${name}」已从「${fromNode.name || fromNode.id}」迁到「${toNode.name || toNode.id}」，访问地址 ${gw.localUrl}`
        : `站点已迁移并启动在「${toNode.name || toNode.id}」（内部端口 ${port}），但接入访问网关失败：${gwError}`,
    };
  } catch (e) {
    const status = e && e.status ? e.status : 500;
    const msg = (e && e.message) || String(e);
    if (e && e.data && e.data.steps) {
      // importArchive 已经返回了目标节点的详细步骤，保留并补充失败标记
      return { ok: false, error: msg, status, steps: steps.concat(e.data.steps || []), logs: e.data.logs || '', durationMs: Date.now() - started };
    }
    addStep('error', '整站迁移中止', false, msg, Date.now() - started);
    return { ok: false, error: msg, status, steps, durationMs: Date.now() - started };
  } finally {
    running = false;
  }
}

async function overviewAll() {
  const nodes = nodesAll();
  const migrations = [];
  const errors = [];
  await Promise.all(nodes.map(async (node) => {
    try {
      let r;
      if (node.local) r = await sitemigrate.overview();
      else {
        const resp = await agentGet(node, '/sitemigrate/migrations', { timeout: 25000, maxBytes: 4 * 1024 * 1024 });
        if (!resp.ok || !resp.json || !resp.json.ok) throw new Error(resp.error || (resp.json && resp.json.error) || '节点未响应');
        r = resp.json;
      }
      for (const m of (r.migrations || [])) migrations.push(Object.assign({}, m, { nodeId: node.id, nodeName: node.name || node.id, local: !!node.local }));
    } catch (e) {
      if (!node.local) errors.push({ nodeId: node.id, nodeName: node.name || node.id, error: String((e && e.message) || e) });
    }
  }));
  let rows = [];
  try { rows = (await access.describe()).rows || []; } catch (_) {}
  const byKey = new Map();
  for (const r of rows) byKey.set(`${r.nodeId}:${r.port}`, r);
  for (const m of migrations) {
    const g = byKey.get(`${m.nodeId}:${m.port}`) || null;
    m.gateway = g ? { gatewayPort: g.gatewayPort, localUrl: g.localUrl, publicUrl: g.publicUrl, activeUrl: g.activeUrl, listening: g.listening, tunnelPort: g.tunnelPort } : null;
  }
  migrations.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
  return { ok: true, migrations, errors, limits: sitemigrate.limitsInfo(), nodes: nodes.map(n => ({ id: n.id, name: n.name || n.id, local: !!n.local })) };
}

async function logsAll(nodeId, id) {
  const node = nodeById(nodeId);
  if (!node) throw httpError(404, '节点不存在');
  if (node.local) return await sitemigrate.getLogs(id);
  const resp = await agentGet(node, '/sitemigrate/logs?id=' + encodeURIComponent(String(id || '')), { timeout: 15000, maxBytes: 1024 * 1024 });
  if (!resp.ok || !resp.json || !resp.json.ok) throw httpError(resp.status || 502, (resp.json && (resp.json.error || resp.json.message)) || resp.error || '读取日志失败');
  return resp.json;
}

async function removeMigration(body) {
  const nodeId = String((body && body.nodeId) || 'local');
  const id = String((body && body.id) || '');
  const confirm = String((body && body.confirm) || '').trim();
  if (confirm !== '删除') throw httpError(400, '需要输入「删除」两个字确认，防止误删');
  const node = nodeById(nodeId);
  if (!node) throw httpError(404, '节点不存在');
  let r;
  if (node.local) r = await sitemigrate.remove({ id, confirm });
  else {
    const resp = await agentPost(node, '/sitemigrate/remove', { id, confirm }, 'application/json', { timeout: 30000, maxBytes: 2 * 1024 * 1024 });
    if (!resp.ok || !resp.json || !resp.json.ok) throw httpError(resp.status || 502, (resp.json && (resp.json.error || resp.json.message)) || resp.error || '删除失败');
    r = resp.json;
  }
  let gwCleanup = '', gwWarn = '';
  try {
    await access.undeploy(nodeId, r.port);
    gwCleanup = `已移除访问网关（原端口 ${r.port}）`;
  } catch (e) {
    const msg = String((e && e.message) || e);
    if (!/没有|未找到|不存在|尚未部署|未部署/.test(msg)) gwWarn = '网关清理提示：' + msg;
  }
  return { ok: true, id: r.id, name: r.name, port: r.port, unit: r.unit, nodeId: node.id, nodeName: node.name || node.id, message: `已停止并删除迁移站点「${r.name}」，服务单元、应用目录与访问网关已清理；删除后不可恢复。`, gwCleanup, gwWarn };
}

module.exports = { options, inspectSource, runMigration, overviewAll, logsAll, removeMigration, nodesAll };