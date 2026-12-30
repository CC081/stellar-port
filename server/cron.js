'use strict';
// 星港中枢 · 任务计划（维护 /etc/cron.d/xy-panel）
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const config = require('./config');
const { httpError } = require('./util');

const HEADER = '# 星港中枢 · 任务计划（由面板维护，请勿手改执行行）\n# 格式：每个任务两行，注释里是元数据，下面是对应的 cron.d 执行行\n';

function validateSchedule(s) {
  const str = String(s || '').trim().replace(/\s+/g, ' ');
  const parts = str.split(' ');
  if (parts.length !== 5) throw httpError(400, '执行周期必须是 5 段：分 时 日 月 周（例如 0 3 * * * 表示每天 03:00）');
  for (const p of parts) {
    if (!/^[0-9*\/,\-A-Za-z]+$/.test(p) || p.length > 30) throw httpError(400, '执行周期里有不支持的字符：' + p);
  }
  return str;
}

function validateCmd(s) {
  const c = String(s || '').trim();
  if (!c) throw httpError(400, '请填写要执行的命令');
  if (c.length > 1000) throw httpError(400, '命令太长（最多 1000 字符）');
  if (/[\r\n\0]/.test(c)) throw httpError(400, '命令里不能有换行或控制字符');
  return c;
}

function validateName(s) {
  const n = String(s || '').trim();
  if (!n) throw httpError(400, '请填写任务名称');
  if (n.length > 60) throw httpError(400, '任务名称最多 60 个字符');
  return n;
}

function readJobs() {
  let text = '';
  try { text = fs.readFileSync(config.CRON_FILE, 'utf8'); } catch (_) { return []; }
  const jobs = [];
  for (const line of text.split('\n')) {
    const m = line.match(/^#\s*xy-job:\s*(\{.*\})\s*$/);
    if (!m) continue;
    try {
      const j = JSON.parse(m[1]);
      if (j && j.id) jobs.push(normalize(j));
    } catch (_) {}
  }
  return jobs;
}

function normalize(j) {
  return {
    id: String(j.id),
    name: String(j.name || '未命名任务'),
    schedule: String(j.schedule || '0 3 * * *'),
    cmd: String(j.cmd || ''),
    enabled: j.enabled !== false,
    created: j.created || '',
    updated: j.updated || '',
    lastRun: null,
  };
}

function writeJobs(jobs) {
  const dir = path.dirname(config.CRON_FILE);
  try { fs.mkdirSync(dir, { recursive: true }); } catch (_) {}
  let out = HEADER;
  for (const j of jobs) {
    const meta = { id: j.id, name: j.name, schedule: j.schedule, cmd: j.cmd, enabled: !!j.enabled, created: j.created, updated: j.updated };
    out += '# xy-job: ' + JSON.stringify(meta) + '\n';
    if (j.enabled) out += `${j.schedule} root ${j.cmd}\n`;
  }
  fs.writeFileSync(config.CRON_FILE, out, { mode: 0o644 });
  try { fs.chmodSync(config.CRON_FILE, 0o644); } catch (_) {}
}

function listJobs() {
  const jobs = readJobs();
  const exists = fs.existsSync(config.CRON_FILE);
  return {
    jobs, cronFile: config.CRON_FILE, exists,
    presets: [
      {
        key: 'backup', name: '小缘总管每日备份', schedule: '0 3 * * *',
        cmd: `bash ${config.CLOUDNEST_DIR}/deploy/backup.sh >/dev/null 2>&1`,
        note: '每天 03:00 备份 data + uploads 到 /var/backups/cloudnest，保留 14 天',
      },
    ],
  };
}

function saveJob(input) {
  const name = validateName(input.name);
  const schedule = validateSchedule(input.schedule);
  const cmd = validateCmd(input.cmd);
  const enabled = input.enabled !== false;
  const jobs = readJobs();
  const now = new Date().toISOString();
  if (input.id) {
    const idx = jobs.findIndex(j => j.id === String(input.id));
    if (idx < 0) throw httpError(404, '任务不存在');
    jobs[idx] = Object.assign(jobs[idx], { name, schedule, cmd, enabled, updated: now });
  } else {
    jobs.push({
      id: crypto.randomBytes(4).toString('hex'), name, schedule, cmd, enabled,
      created: now, updated: now,
    });
  }
  writeJobs(jobs);
  return { ok: true, message: '任务已保存', jobs: readJobs() };
}

function deleteJob(id) {
  const jobs = readJobs();
  const next = jobs.filter(j => j.id !== String(id));
  if (next.length === jobs.length) throw httpError(404, '任务不存在');
  writeJobs(next);
  return { ok: true, message: '任务已删除', jobs: readJobs() };
}

function toggleJob(id, enabled) {
  const jobs = readJobs();
  const j = jobs.find(x => x.id === String(id));
  if (!j) throw httpError(404, '任务不存在');
  j.enabled = !!enabled;
  j.updated = new Date().toISOString();
  writeJobs(jobs);
  return { ok: true, message: j.enabled ? '任务已启用' : '任务已停用', jobs: readJobs() };
}

function addPreset(key) {
  if (key !== 'backup') throw httpError(400, '未知的预设任务');
  const jobs = readJobs();
  if (jobs.some(j => j.name === '小缘总管每日备份')) {
    return { ok: true, message: '「小缘总管每日备份」已经存在，不用重复添加', jobs, existed: true };
  }
  const cmd = `bash ${config.CLOUDNEST_DIR}/deploy/backup.sh >/dev/null 2>&1`;
  const now = new Date().toISOString();
  jobs.push({ id: crypto.randomBytes(4).toString('hex'), name: '小缘总管每日备份', schedule: '0 3 * * *', cmd, enabled: true, created: now, updated: now });
  writeJobs(jobs);
  return { ok: true, message: '已添加：每天 03:00 自动备份小缘总管', jobs, existed: false };
}

module.exports = { listJobs, saveJob, deleteJob, toggleJob, addPreset };