'use strict';
// 星港中枢 · 数据库（SQLite 查看 / 单库备份 / 完整备份）
const fs = require('fs');
const path = require('path');
const config = require('./config');
const { run, httpError } = require('./util');

let sqlite = null;
try { sqlite = require('node:sqlite'); } catch (_) { sqlite = null; }

function stamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

function listDbFilesRaw() {
  const dir = config.CLOUDNEST_DATA;
  let names = [];
  try { names = fs.readdirSync(dir); } catch (_) { return []; }
  const out = [];
  for (const n of names) {
    if (!/\.(db|sqlite|sqlite3)$/i.test(n)) continue;
    const p = path.join(dir, n);
    try {
      const st = fs.statSync(p);
      if (!st.isFile()) continue;
      out.push({ name: n, path: p, size: st.size, mtime: st.mtime.toISOString() });
    } catch (_) {}
  }
  out.sort((a, b) => b.mtime.localeCompare(a.mtime));
  return out;
}

function inspectSqlite(file) {
  if (!sqlite || !sqlite.DatabaseSync) return { ok: false, tables: [], note: '当前 Node 不支持 node:sqlite（需 22.5+）' };
  let db = null;
  try {
    db = new sqlite.DatabaseSync(file, { readOnly: true });
    const trows = db.prepare("SELECT name, type FROM sqlite_master WHERE type IN ('table','view') AND name NOT LIKE 'sqlite_%' ORDER BY name").all();
    const tables = [];
    for (const t of trows.slice(0, 40)) {
      let count = null;
      try {
        const q = 'SELECT COUNT(*) AS c FROM "' + String(t.name).replace(/"/g, '""') + '"';
        const r = db.prepare(q).get();
        count = r ? Number(r.c) : null;
      } catch (_) {}
      tables.push({ name: t.name, type: t.type, count });
    }
    return { ok: true, tables, note: '' };
  } catch (e) {
    return { ok: false, tables: [], note: '读取失败：' + (e.message || e).slice(0, 160) };
  } finally {
    try { if (db) db.close(); } catch (_) {}
  }
}

function listDatabases() {
  const files = listDbFilesRaw();
  return files.map(f => Object.assign({}, f, inspectSqlite(f.path)));
}

function backupDir() {
  return path.join(config.BACKUP_DIR, 'db');
}

function listBackups(limit = 30) {
  const items = [];
  const addFile = (p, type) => {
    try {
      const st = fs.statSync(p);
      if (!st.isFile()) return;
      items.push({ name: path.basename(p), path: p, type, size: st.size, mtime: st.mtime.toISOString() });
    } catch (_) {}
  };
  try {
    for (const n of fs.readdirSync(config.BACKUP_DIR)) {
      if (/\.(tar\.gz|tgz|zip)$/i.test(n)) addFile(path.join(config.BACKUP_DIR, n), 'archive');
    }
  } catch (_) {}
  try {
    for (const n of fs.readdirSync(backupDir())) {
      if (/\.db$/i.test(n)) addFile(path.join(backupDir(), n), 'sqlite');
    }
  } catch (_) {}
  items.sort((a, b) => b.mtime.localeCompare(a.mtime));
  return items.slice(0, limit);
}

/** 单库热备份：优先 VACUUM INTO，失败则直接复制文件 */
async function backupDatabase(name) {
  const files = listDbFilesRaw();
  const f = files.find(x => x.name === name);
  if (!f) throw httpError(404, '没有找到这个数据库文件');
  const dir = backupDir();
  fs.mkdirSync(dir, { recursive: true });
  const out = path.join(dir, `${path.basename(f.name, path.extname(f.name))}-${stamp()}.db`);
  let used = '';
  let ok = false;
  let errMsg = '';
  if (sqlite && sqlite.DatabaseSync) {
    let db = null;
    try {
      db = new sqlite.DatabaseSync(f.path);
      const safe = out.replace(/'/g, "''");
      db.exec(`VACUUM INTO '${safe}'`);
      ok = fs.existsSync(out) && fs.statSync(out).size > 0;
      used = 'VACUUM INTO';
    } catch (e) { errMsg = e.message || String(e); } finally { try { if (db) db.close(); } catch (_) {} }
  }
  if (!ok) {
    try {
      fs.copyFileSync(f.path, out);
      ok = true; used = '文件复制';
    } catch (e) { throw httpError(500, '备份失败：' + (errMsg || e.message || e)); }
  }
  let size = 0;
  try { size = fs.statSync(out).size; } catch (_) {}
  return { ok: true, message: `已备份 ${f.name} → ${out}（${used}）`, file: out, size };
}

/** 调小缘总管自带的完整备份脚本（data + uploads → /var/backups/cloudnest） */
async function fullBackup() {
  const script = path.join(config.CLOUDNEST_DIR, 'deploy', 'backup.sh');
  if (!fs.existsSync(script)) throw httpError(400, `没找到备份脚本：${script}`);
  const r = await run('bash', [script], { timeout: 180000, cwd: config.CLOUDNEST_DIR, env: { APP_DIR: config.CLOUDNEST_DIR, BACKUP_DIR: config.BACKUP_DIR } });
  const output = ((r.out || '') + '\n' + (r.err || '')).trim();
  if (!r.ok) return { ok: false, message: '完整备份失败', output: output.slice(0, 3000) };
  return { ok: true, message: '完整备份完成（data + uploads）', output: output.slice(0, 3000) };
}

module.exports = { listDatabases, listBackups, backupDatabase, fullBackup, backupDir };