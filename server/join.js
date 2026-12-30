'use strict';
// 星港中枢 · 一键连接（生成一次性加入令牌 + 自包含安装脚本）
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const config = require('./config');
const fleet = require('./fleet');
const system = require('./system');
const { httpError } = require('./util');

const TOKENS_FILE = path.join(config.DATA_DIR, 'join-tokens.json');
const TTL_MS = 2 * 3600 * 1000;       // 加入码 2 小时有效
const KEEP_MS = 24 * 3600 * 1000;     // 过期记录最多保留 1 天
const VALID_KINDS = ['lan', 'remote', 'cloud', 'vm'];

function nowIso() { return new Date().toISOString(); }
function cleanText(s, max) { return String(s == null ? '' : s).trim().slice(0, max || 120); }
function cleanHost(s) {
  let h = cleanText(s, 100).replace(/^https?:\/\//i, '').replace(/\/.*$/, '').trim();
  if (!h) return '';
  if (!/^[A-Za-z0-9._:-]+$/.test(h)) return '';
  return h;
}
function cleanBase(s) {
  const raw = cleanText(s, 200).replace(/\/+$/, '');
  if (!raw) return '';
  try {
    const u = new URL(raw);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
    return u.origin;
  } catch (_) { return ''; }
}
function cleanColor(c) {
  return /^#[0-9a-fA-F]{3,8}$/.test(String(c || '')) ? String(c) : '#ff8a3d';
}
function genPassword(len = 12) {
  const chars = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const buf = crypto.randomBytes(len);
  let s = '';
  for (let i = 0; i < len; i++) s += chars[buf[i] % chars.length];
  return s;
}
function ensureDir() { try { fs.mkdirSync(config.DATA_DIR, { recursive: true, mode: 0o700 }); } catch (_) {} }
function loadTokens() {
  try {
    const j = JSON.parse(fs.readFileSync(TOKENS_FILE, 'utf8'));
    return j && typeof j === 'object' ? j : {};
  } catch (_) { return {}; }
}
function saveTokens(tokens) {
  ensureDir();
  const now = Date.now();
  for (const k of Object.keys(tokens)) {
    const rec = tokens[k];
    if (!rec || (rec.expiresAt && rec.expiresAt + KEEP_MS < now)) delete tokens[k];
  }
  const tmp = TOKENS_FILE + '.tmp-' + process.pid;
  fs.writeFileSync(tmp, JSON.stringify(tokens, null, 2) + '\n', { mode: 0o600 });
  fs.renameSync(tmp, TOKENS_FILE);
}
function validToken(tokens, token) {
  const t = cleanText(token, 100);
  const rec = t ? tokens[t] : null;
  if (!rec) throw httpError(404, '一键连接码无效，请回到主面板重新生成');
  if (rec.expiresAt && rec.expiresAt < Date.now()) throw httpError(410, '一键连接码已过期，请回到主面板重新生成');
  return rec;
}
function commandFor(rec) {
  return `curl -fsSL '${rec.panelBase}/api/join/install.sh?token=${rec.token}' | sudo bash`;
}

function createToken(body, user) {
  const b = body || {};
  const host = cleanHost(b.host);
  // host 留空 = 自动识别：目标机安装完成后把本机 hostname 和全部 IPv4 报回来，由主面板自动选可达 IP
  const port = Number(b.port || 8787);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw httpError(400, '目标面板端口需要是 1–65535 的整数');
  const panelBase = cleanBase(b.panelBase || '');
  if (!panelBase) throw httpError(400, '主面板访问地址需要以 http:// 或 https:// 开头');
  const kind = VALID_KINDS.includes(b.kind) ? (b.kind === 'vm' ? 'lan' : b.kind) : 'lan';
  const username = cleanText(b.username, 32) || 'admin';
  if (!/^[A-Za-z0-9_.-]{1,32}$/.test(username)) throw httpError(400, '新机器登录账号只能包含字母、数字、下划线、点和短横线');
  const name = cleanText(b.name, 40) || (host ? ('新节点 · ' + host) : '新节点 · 自动识别');
  const password = genPassword(12);
  const token = crypto.randomBytes(24).toString('base64url');
  const rec = {
    token, host, autoHost: !host, port, panelBase, kind, name, username, password,
    desc: cleanText(b.desc, 160) || '通过一键连接自动接入',
    color: cleanColor(b.color), createdAt: nowIso(), expiresAt: Date.now() + TTL_MS,
    createdBy: user || '', nodeId: '',
  };
  const tokens = loadTokens();
  tokens[token] = rec;
  saveTokens(tokens);
  return {
    ok: true, token, command: commandFor(rec), installUrl: `${panelBase}/api/join/install.sh?token=${token}`,
    expiresAt: new Date(rec.expiresAt).toISOString(), ttlSeconds: Math.floor(TTL_MS / 1000),
    host, autoHost: !host, name, port, panelBase, kind, username,
  };
}

function buildInstallScript(rec) {
  // 注意：下面所有 ${...} 都是本文件（Node）的模板插值；bash 变量写成 $VAR 形式，避免冲突。
  return `#!/usr/bin/env bash
set -euo pipefail
# 星港中枢 STELLAR PORT · 一键连接安装脚本（由主面板自动生成）
# 目标主机: ${rec.host || '留空 → 由目标机自动上报 IP'}  目标端口: ${rec.port}  节点名称: ${rec.name}
if [ "\${EUID:-$(id -u)}" -ne 0 ]; then
  echo "[星港中枢] 请使用 sudo 运行这条命令：curl ... | sudo bash" >&2
  exit 1
fi
MAIN="${rec.panelBase}"
TOKEN="${rec.token}"
TARGET_PORT="${rec.port}"
LOGIN_USER="${rec.username}"
LOGIN_PASS="${rec.password}"
INSTALL_DIR="/opt/xy-panel"

need() { command -v "$1" >/dev/null 2>&1 || { echo "[星港中枢] 缺少命令 $1，请先安装：sudo apt-get update && sudo apt-get install -y $1" >&2; exit 1; }; }
need curl
need tar

WORK="$(mktemp -d /tmp/stellar-join.XXXXXX 2>/dev/null || mktemp -d)"
cleanup() { rm -rf "$WORK"; }
trap cleanup EXIT

echo "[星港中枢] 1/4 正在从主面板下载安装包：$MAIN"
curl -fsSL --connect-timeout 15 --max-time 600 "$MAIN/api/join/package.tar.gz?token=$TOKEN" -o "$WORK/stellar.tar.gz"
mkdir -p "$WORK/src"
tar -xzf "$WORK/stellar.tar.gz" -C "$WORK/src"
[ -f "$WORK/src/deploy/install.sh" ] || { echo "[星港中枢] 安装包内容不完整，请回主面板重新生成命令" >&2; exit 1; }

echo "[星港中枢] 2/4 正在安装星港中枢（端口 $TARGET_PORT，账号 $LOGIN_USER）..."
bash "$WORK/src/deploy/install.sh" --dir "$INSTALL_DIR" --port "$TARGET_PORT" --user "$LOGIN_USER" --password "$LOGIN_PASS"

if command -v ufw >/dev/null 2>&1 && LC_ALL=C ufw status 2>/dev/null | grep -q "Status: active"; then
  LC_ALL=C ufw allow "$TARGET_PORT/tcp" >/dev/null 2>&1 || true
  echo "[星港中枢] 已在本机 UFW 放行 TCP $TARGET_PORT，方便主面板回连探测。"
fi

echo "[星港中枢] 3/4 读取本机互联密钥并自动接入主面板..."
for _ in 1 2 3 4 5 6 7 8 9 10; do [ -f "$INSTALL_DIR/data/fleet.json" ] && break; sleep 0.5; done
KEY="$(node -e "try{const d=require('$INSTALL_DIR/data/fleet.json');process.stdout.write(d.remoteKey||'')}catch(e){}" 2>/dev/null || true)"
if [ -z "$KEY" ]; then
  echo "[星港中枢] 未能读取互联密钥（$INSTALL_DIR/data/fleet.json），请用主面板手动接入。" >&2
  exit 1
fi
DETECTED_HOSTNAME="$(hostname 2>/dev/null || echo unknown)"
DETECTED_IPS_ALL="$(hostname -I 2>/dev/null || true)"
DETECTED_IP="$(printf '%s\\n' "$DETECTED_IPS_ALL" | awk '{print $1}')"
[ -n "$DETECTED_IP" ] || DETECTED_IP="127.0.0.1"
DETECTED_VIRT="$( (systemd-detect-virt 2>/dev/null || true) | head -n 1 | tr -d '\\r\\n' )"
DETECTED_PRODUCT="$( (tr -d '\\r\\n' < /sys/class/dmi/id/product_name 2>/dev/null) || true )"
echo "[星港中枢] 识别到本机：$DETECTED_HOSTNAME · IP：\${DETECTED_IPS_ALL:-未知} · 类型：\${DETECTED_VIRT:-host} / \${DETECTED_PRODUCT:-未知机型}"

REG_BODY="$(node -e 'const a=process.argv.slice(1);const ips=String(a[3]||"").split(/\\s+/).filter(Boolean).slice(0,16);process.stdout.write(JSON.stringify({token:a[0],remoteKey:a[1],hostname:a[2],ips:ips,panelUrl:"http://"+(ips[0]||"127.0.0.1")+":"+a[4],virt:String(a[5]||""),product:String(a[6]||"")}))' "$TOKEN" "$KEY" "$DETECTED_HOSTNAME" "$DETECTED_IPS_ALL" "$TARGET_PORT" "$DETECTED_VIRT" "$DETECTED_PRODUCT")"
REG_HTTP="$(curl -sS -o "$WORK/reg.json" -w '%{http_code}' -X POST "$MAIN/api/join/register" \\
  -H 'Content-Type: application/json' -H 'X-XY: 1' \\
  -d "$REG_BODY" || true)"
if [ "$REG_HTTP" != "200" ]; then
  echo "[星港中枢] 自动接入主面板失败（HTTP $REG_HTTP）。" >&2
  cat "$WORK/reg.json" 2>/dev/null || true
  echo ""
  echo "可以回主面板手动接入："
  echo "  节点名称：${rec.name}"
  echo "  主机地址：${rec.host}"
  echo "  面板地址：http://${rec.host}:$TARGET_PORT"
  echo "  互联密钥：$KEY"
  exit 1
fi

echo "[星港中枢] 4/4 已自动接入主面板。"
echo
echo "=============================================================="
echo "  星港中枢 · 一键连接完成"
echo "--------------------------------------------------------------"
echo "  已接入主面板 ：$MAIN"
echo "  节点名称     ：${rec.name}"
echo "  本机主机名   ：$DETECTED_HOSTNAME"
echo "  本机 IP      ：\${DETECTED_IPS_ALL:-未知}"
echo "  本机面板     ：http://$DETECTED_IP:$TARGET_PORT"
echo "  登录账号     ：$LOGIN_USER"
echo "  初始密码     ：$LOGIN_PASS"
echo "  （主面板登记的节点地址：${rec.host || '自动识别'}）"
echo "--------------------------------------------------------------"
echo "  现在可以回到主面板 → 星港矩阵 → 点「刷新」，"
echo "  新节点会出现在节点条里，点击即可切换并管理。"
echo "=============================================================="
`;
}

function packagePath() {
  ensureDir();
  const out = path.join(config.DATA_DIR, `join-package-${config.VERSION}.tar.gz`);
  let needBuild = true;
  try {
    const a = fs.statSync(out), b = fs.statSync(path.join(config.ROOT, 'package.json'));
    needBuild = !(a.isFile() && a.size > 1000 && a.mtimeMs >= b.mtimeMs);
  } catch (_) {}
  if (needBuild) {
    const items = ['server', 'public', 'deploy', 'scripts', 'package.json', 'README.md'].filter(x => fs.existsSync(path.join(config.ROOT, x)));
    execFileSync('tar', ['-czf', out, '--exclude=.DS_Store', '--exclude=*.bak', '--exclude=node_modules', '--exclude=data', ...items], { cwd: config.ROOT, stdio: 'ignore' });
  }
  return out;
}

function cleanIps(list) {
  const out = [];
  for (const x of Array.isArray(list) ? list : []) {
    const ip = cleanText(x, 64).replace(/[^0-9a-fA-F:.]/g, '');
    if (ip && !out.includes(ip)) out.push(ip);
    if (out.length >= 16) break;
  }
  return out;
}
function chooseHost(ips) {
  const v4 = ips.filter(ip => /^\d+\.\d+\.\d+\.\d+$/.test(ip));
  const ts = v4.find(ip => { const p = ip.split('.').map(Number); return p[0] === 100 && p[1] >= 64 && p[1] <= 127; });
  const lan = v4.find(ip => /^192\.168\./.test(ip)) || v4.find(ip => /^10\./.test(ip)) || v4.find(ip => /^172\.(1[6-9]|2\d|3[01])\./.test(ip));
  return ts || lan || v4.find(ip => !/^127\./.test(ip)) || ips[0] || '';
}

function registerNode(body) {
  const b = body || {};
  const tokens = loadTokens();
  const rec = validToken(tokens, b.token);
  const remoteKey = cleanText(b.remoteKey, 100);
  if (!remoteKey) throw httpError(400, '缺少本机互联密钥，无法完成自动接入');
  const clientHostname = cleanText(b.hostname, 100);
  const clientIps = cleanIps(b.ips);
  const clientHost = cleanText(b.host, 100) || chooseHost(clientIps);
  const role = system.roleFromVirt(b.virt, b.product);
  // 填了目标 IP 就按填写的地址登记（例如 Tailscale 100.x）；留空则由目标机自动识别的 IP 登记
  const targetHost = rec.host || clientHost;
  if (!targetHost) throw httpError(400, '目标机没有上报可用 IP，请回主面板改成手动填写 IP 后重新生成命令');
  const urlHost = targetHost.includes(':') && !targetHost.startsWith('[') ? `[${targetHost}]` : targetHost;
  const panelUrl = `http://${urlHost}:${rec.port}`;
  const saved = fleet.saveNode({
    id: rec.nodeId || undefined,
    name: rec.name, kind: rec.kind, host: targetHost, panelUrl, remoteKey,
    desc: rec.desc, color: rec.color,
    hostname: clientHostname, ips: clientIps,
    role: role.kind, roleLabel: role.label, virt: role.virt, product: role.product,
  });
  rec.nodeId = saved.id;
  rec.usedAt = nowIso();
  rec.clientHost = clientHost;
  rec.clientHostname = clientHostname;
  rec.clientIps = clientIps;
  rec.clientUrl = String(b.panelUrl || '').slice(0, 200);
  tokens[rec.token] = rec;
  saveTokens(tokens);
  return {
    ok: true, message: `节点已自动添加到设备列表（${clientHostname || targetHost} · ${clientIps.slice(0, 3).join(' / ') || targetHost}）`,
    nodeId: saved.id, node: saved.node, hostname: clientHostname, ips: clientIps, host: targetHost,
    panelUrl, next: '请回到主面板星港矩阵点刷新，然后点击节点卡切换',
  };
}

module.exports = {
  TOKENS_FILE, loadTokens, createToken, validToken, buildInstallScript, packagePath, registerNode,
};