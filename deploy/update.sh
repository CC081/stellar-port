#!/usr/bin/env bash
# 星港中枢 · 升级脚本
# 用法：sudo bash deploy/update.sh [--dir /opt/xy-panel]
# 说明：升级前自动备份 data/ 与旧代码；升级只覆盖程序文件，保留 data/ 和 deploy/xy-panel.env。
set -euo pipefail

SRC_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
INSTALL_DIR="${XY_INSTALL_DIR:-/opt/xy-panel}"
while [ $# -gt 0 ]; do
  case "$1" in
    --dir) INSTALL_DIR="${2:-}"; shift 2 ;;
    -h|--help) sed -n '2,4p' "$0"; exit 0 ;;
    *) echo "[错误] 未知参数：$1" >&2; exit 1 ;;
  esac
done

say()  { printf '\033[1;36m[星港中枢]\033[0m %s\n' "$*"; }
ok()   { printf '\033[1;32m[完成]\033[0m %s\n' "$*"; }
warn() { printf '\033[1;33m[提示]\033[0m %s\n' "$*"; }
die()  { printf '\033[1;31m[错误]\033[0m %s\n' "$*" >&2; exit 1; }

[ "$(id -u)" -eq 0 ] || die "请用 root 运行：sudo bash deploy/update.sh"
[ -d "$INSTALL_DIR" ] || die "没有找到安装目录 ${INSTALL_DIR}，请先运行 install.sh"
[ -f "$SRC_DIR/server/app.js" ] || die "没有在 $SRC_DIR 找到新版源码"
command -v node >/dev/null 2>&1 || die "未找到 node，请确认 Node.js 22 已安装"
NODE_BIN="$(command -v node)"
NODE_BIN="$NODE_BIN"

ENV_FILE="$INSTALL_DIR/deploy/xy-panel.env"
PORT="8787"
if [ -f "$ENV_FILE" ]; then
  P="$(grep -E '^XY_PORT=' "$ENV_FILE" | tail -1 | cut -d= -f2 | tr -d '[:space:]')"; [ -n "$P" ] && PORT="$P"
fi

# 1. 备份
TS="$(date +%Y%m%d-%H%M%S)"
BK_DIR="/var/backups/xy-panel"
mkdir -p "$BK_DIR" 2>/dev/null || BK_DIR="/tmp"
say "备份数据与旧代码到 ${BK_DIR} …"
tar -czf "${BK_DIR}/xy-panel-data-${TS}.tar.gz" -C "$INSTALL_DIR" data 2>/dev/null || warn "备份 data/ 失败（不影响升级）"
tar -czf "${BK_DIR}/xy-panel-code-${TS}.tar.gz" -C "$INSTALL_DIR" --exclude='./data' server public deploy package.json 2>/dev/null || true

# 2. 覆盖程序文件（保留 data/ 与 deploy/xy-panel.env）
SRC_REAL="$(readlink -f "$SRC_DIR" 2>/dev/null || echo "$SRC_DIR")"
INST_REAL="$(readlink -f "$INSTALL_DIR" 2>/dev/null || echo "$INSTALL_DIR")"
if [ "$SRC_REAL" = "$INST_REAL" ]; then
  say "源码目录就是安装目录，跳过复制"
else
  say "更新程序文件到 ${INSTALL_DIR} …"
  for item in server public deploy package.json README.md docs scripts; do
    [ -e "$SRC_DIR/$item" ] || continue
    cp -R "$SRC_DIR/$item" "$INSTALL_DIR/"
  done
  chmod +x "$INSTALL_DIR"/deploy/*.sh 2>/dev/null || true
fi

# 3. 重启 + 健康检查
if [ -d /run/systemd/system ] && command -v systemctl >/dev/null 2>&1; then
  systemctl daemon-reload
  systemctl restart xy-panel
  sleep 1
  if ! systemctl is-active --quiet xy-panel; then
    journalctl -u xy-panel -n 30 --no-pager || true
    die "新版启动失败。回退旧代码：tar -xzf ${BK_DIR}/xy-panel-code-${TS}.tar.gz -C ${INSTALL_DIR} && systemctl restart xy-panel"
  fi
else
  warn "没有 systemd，请手动重启面板进程"
fi

READY=0
for _ in $(seq 1 30); do
  if command -v curl >/dev/null 2>&1; then
    curl -fsS --max-time 2 "http://127.0.0.1:${PORT}/api/health" >/dev/null 2>&1 && { READY=1; break; }
  else
    "$NODE_BIN" -e "fetch('http://127.0.0.1:${PORT}/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))" && { READY=1; break; }
  fi
  sleep 0.5
done
[ "$READY" = "1" ] && ok "星港中枢已升级并正常运行（端口 ${PORT}），账号和数据保持不变" || die "升级后健康检查未通过，查看日志：journalctl -u xy-panel -n 50"
echo "  数据备份：${BK_DIR}/xy-panel-data-${TS}.tar.gz"
echo "  代码备份：${BK_DIR}/xy-panel-code-${TS}.tar.gz"
