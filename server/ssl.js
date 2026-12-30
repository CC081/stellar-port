'use strict';
// 星港中枢 · SSL 证书检测（Let's Encrypt / 任意 cert.pem + Nginx 站点 SSL 状态）
const fs = require('fs');
const path = require('path');
const config = require('./config');
const { run, httpError } = require('./util');
const sitesMod = require('./sites');

function parseOpensslDate(s) {
  if (!s) return '';
  const d = new Date(s.trim());
  return isNaN(d.getTime()) ? '' : d.toISOString();
}

async function inspectCert(certPath) {
  const r = await run('openssl', ['x509', '-in', certPath, '-noout', '-subject', '-issuer', '-enddate', '-startdate'], { timeout: 5000 });
  if (!r.ok) return { error: (r.err || 'openssl 读取失败').slice(0, 200) };
  const out = r.out;
  const pick = (label) => {
    const m = out.match(new RegExp('^' + label + '=(.*)$', 'm'));
    return m ? m[1].trim() : '';
  };
  const notAfter = pick('notAfter');
  const notBefore = pick('notBefore');
  const end = new Date(notAfter);
  const daysLeft = isNaN(end.getTime()) ? null : Math.ceil((end.getTime() - Date.now()) / 86400000);
  return {
    subject: pick('subject').replace(/^subject=\s*/i, ''),
    issuer: pick('issuer').replace(/^issuer=\s*/i, ''),
    notBefore: parseOpensslDate(notBefore),
    notAfter: parseOpensslDate(notAfter),
    daysLeft,
    expired: daysLeft != null && daysLeft < 0,
  };
}

async function listCerts() {
  const dir = config.SSL_LIVE_DIR;
  let names = [];
  try { names = fs.readdirSync(dir); } catch (_) { return []; }
  const items = [];
  for (const name of names) {
    const certPath = path.join(dir, name, 'cert.pem');
    let st = null;
    try { st = fs.statSync(certPath); } catch (_) { continue; }
    if (!st.isFile()) continue;
    let real = certPath;
    try { real = fs.realpathSync(certPath); } catch (_) {}
    const info = await inspectCert(certPath);
    items.push(Object.assign({
      domain: name, certPath, realPath: real, mtime: st.mtime.toISOString(),
    }, info));
  }
  items.sort((a, b) => a.domain.localeCompare(b.domain));
  return items;
}

async function getOverview() {
  const [certs, sites] = await Promise.all([listCerts(), sitesMod.listSites().catch(() => [])]);
  const cb = await run(config.SSL_CERTBOT, ['--version'], { timeout: 5000 });
  const certbot = {
    installed: !cb.missing && (cb.ok || /certbot/i.test((cb.out || '') + (cb.err || ''))),
    version: ((cb.out || cb.err || '').trim().split('\n')[0] || '').slice(0, 120),
  };
  const siteList = sites.map(s => ({
    name: s.name, domains: s.domains, file: s.file, ssl: s.ssl, cert: s.cert,
    ports: s.ports, type: s.type, proxy: s.proxy,
  }));
  return {
    liveDir: config.SSL_LIVE_DIR,
    liveExists: (() => { try { return fs.statSync(config.SSL_LIVE_DIR).isDirectory(); } catch (_) { return false; } })(),
    certs, certbot, sites: siteList,
    generatedAt: new Date().toISOString(),
  };
}

module.exports = { getOverview, listCerts };