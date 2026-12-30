'use strict';
// 星港中枢 · 配置（全部路径可用环境变量覆盖，方便在测试机上跑）
const path = require('path');
const os = require('os');

const ROOT = path.resolve(__dirname, '..');
const APP_DIR = process.env.XY_APP_DIR || ROOT;
const DATA_DIR = process.env.XY_DATA_DIR || path.join(APP_DIR, 'data');
const CLOUDNEST_DIR = process.env.XY_CLOUDNEST_DIR || '/opt/cloudnest';
const BACKUP_DIR = process.env.XY_BACKUP_DIR || '/var/backups/cloudnest';
const NGINX_LOG_DIR = process.env.XY_NGINX_LOG_DIR || '/var/log/nginx';

function splitDirs(s) {
  return String(s || '').split(':').map(x => x.trim()).filter(Boolean);
}

let version = '5.2.2-beta.1';
try { version = require('../package.json').version || version; } catch (_) {}
const VERSION_LABEL = '公测版 1.2.2';
const COPYRIGHT = '小缘专属';

module.exports = {
  VERSION: VERSION_LABEL,
  SEMVER: version,
  COPYRIGHT,
  ROOT,
  APP_DIR,
  DATA_DIR,
  PORT: Number(process.env.XY_PORT || process.env.PORT || 8787),
  BIND: process.env.XY_BIND || '0.0.0.0',
  CLOUDNEST_DIR,
  CLOUDNEST_DATA: process.env.XY_CLOUDNEST_DATA || path.join(CLOUDNEST_DIR, 'data'),
  BACKUP_DIR,
  NGINX_SITES_DIRS: splitDirs(process.env.XY_NGINX_SITES_DIRS || '/etc/nginx/sites-enabled:/etc/nginx/conf.d'),
  NGINX_ENABLED_DIR: process.env.XY_NGINX_ENABLED_DIR || '/etc/nginx/sites-enabled',
  NGINX_AVAILABLE_DIR: process.env.XY_NGINX_AVAILABLE_DIR || '/etc/nginx/sites-available',
  NGINX_CONF_ROOT: process.env.XY_NGINX_CONF_ROOT || '/etc/nginx',
  NGINX_BIN: process.env.XY_NGINX_BIN || 'nginx',
  NGINX_LOG_DIR,
  NGINX_ACCESS_LOG: process.env.XY_NGINX_ACCESS_LOG || path.join(NGINX_LOG_DIR, 'cloudnest.access.log'),
  NGINX_ERROR_LOG: process.env.XY_NGINX_ERROR_LOG || path.join(NGINX_LOG_DIR, 'cloudnest.error.log'),
  NGINX_FALLBACK_ACCESS_LOG: process.env.XY_NGINX_FALLBACK_ACCESS_LOG || path.join(NGINX_LOG_DIR, 'access.log'),
  NGINX_FALLBACK_ERROR_LOG: process.env.XY_NGINX_FALLBACK_ERROR_LOG || path.join(NGINX_LOG_DIR, 'error.log'),
  DENY_FILE: process.env.XY_DENY_FILE || '/etc/nginx/conf.d/xy-panel-deny.conf',
  CRON_FILE: process.env.XY_CRON_FILE || '/etc/cron.d/xy-panel',
  SSL_LIVE_DIR: process.env.XY_SSL_LIVE_DIR || '/etc/letsencrypt/live',
  SSL_CERTBOT: process.env.XY_SSL_CERTBOT || 'certbot',
  SYSTEMCTL: process.env.XY_SYSTEMCTL || 'systemctl',
  JOURNALCTL: process.env.XY_JOURNALCTL || 'journalctl',
  SS_BIN: process.env.XY_SS_BIN || 'ss',
  UFW_BIN: process.env.XY_UFW_BIN || 'ufw',
  DF_BIN: process.env.XY_DF_BIN || 'df',
  PS_BIN: process.env.XY_PS_BIN || 'ps',
  LAST_BIN: process.env.XY_LAST_BIN || 'last',
  HOSTNAME_OVERRIDE: process.env.XY_HOSTNAME || os.hostname(),
};