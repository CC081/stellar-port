#!/usr/bin/env node
'use strict';
// 星港中枢 · 账号初始化 CLI
// 用法：
//   node server/setup.js --init                 自动生成随机密码（默认用户名 admin）
//   node server/setup.js --init --user root --password 'xxxxxx'
//   node server/setup.js --init --reset --password 'xxxxxx'   强制重设密码（会保留原用户名）
const config = require('./config');
const auth = require('./auth');
const crypto = require('crypto');

function arg(name, dflt) {
  const i = process.argv.indexOf(name);
  if (i >= 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith('--')) return process.argv[i + 1];
  return dflt;
}
function genPassword(len = 12) {
  const chars = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const buf = crypto.randomBytes(len);
  let s = '';
  for (let i = 0; i < len; i++) s += chars[buf[i] % chars.length];
  return s;
}

const doInit = process.argv.includes('--init') || process.argv.includes('--reset') || process.argv.length <= 2;
const reset = process.argv.includes('--reset');
const user = arg('--user', '');
const passArg = arg('--password', '');
const pass = passArg || genPassword(12);
const json = process.argv.includes('--json');

try {
  if (!doInit) {
    console.log('用法: node server/setup.js --init [--user admin] [--password 密码] [--reset] [--json]');
    process.exit(0);
  }
  const existing = auth.loadPanel();
  if (existing && !reset && !passArg && !user) {
    const info = { created: false, user: existing.user };
    if (json) console.log(JSON.stringify(info));
    else console.log(`[setup] 已存在账号 ${existing.user}，未做修改（要重设请加 --reset --password 新密码）`);
    process.exit(0);
  }
  const r = auth.initAccount(user || (existing && existing.user) || 'admin', pass, reset || (!existing));
  const out = { created: r.created, user: r.user, password: r.created ? pass : undefined, dataDir: config.DATA_DIR };
  if (json) console.log(JSON.stringify(out));
  else {
    console.log(`[setup] 账号已就绪：${r.user}`);
    if (r.created) {
      console.log(`[setup] 初始密码：${pass}`);
      console.log(`[setup] 已写入 ${config.DATA_DIR}/initial-password.txt（权限 600）`);
    }
  }
} catch (e) {
  console.error('[setup] 失败：' + (e.message || e));
  process.exit(1);
}