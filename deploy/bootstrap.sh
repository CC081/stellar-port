#!/usr/bin/env bash
# 星港中枢 STELLAR PORT · 通用远程一键安装脚本（GitHub）
# 用法：
#   curl -fsSL https://raw.githubusercontent.com/CC081/stellar-port/main/deploy/bootstrap.sh | sudo bash
# 可选环境变量：
#   XY_PORT=8787  XY_ADMIN_USER=admin  XY_ADMIN_PASS=自定义密码  XY_INSTALL_DIR=/opt/xy-panel
# 可选参数（通过 bash -s -- 传入）：
#   curl -fsSL .../bootstrap.sh | sudo bash -s -- --port 8899 --user admin
set -euo pipefail

if [ "${EUID:-$(id -u)}" -ne 0 ]; then
  echo "[星港中枢] 请使用 sudo 运行：curl -fsSL .../bootstrap.sh | sudo bash" >&2
  exit 1
fi

REPO="${STELLAR_REPO:-CC081/stellar-port}"
BRANCH="${STELLAR_BRANCH:-main}"
TAR_URL="${STELLAR_TARBALL_URL:-https://github.com/${REPO}/archive/refs/heads/${BRANCH}.tar.gz}"

say() { printf '\033[1;36m[星港中枢]\033[0m %s\n' "$*"; }
die() { printf '\033[1;31m[错误]\033[0m %s\n' "$*" >&2; exit 1; }

command -v curl >/dev/null 2>&1 || { command -v apt-get >/dev/null 2>&1 && apt-get update -y >/dev/null 2>&1 && apt-get install -y curl ca-certificates >/dev/null 2>&1; }
command -v curl >/dev/null 2>&1 || die "缺少 curl，请先执行：sudo apt-get update && sudo apt-get install -y curl tar"
command -v tar >/dev/null 2>&1 || die "缺少 tar，请先执行：sudo apt-get update && sudo apt-get install -y tar"

WORK="$(mktemp -d /tmp/stellar-bootstrap.XXXXXX 2>/dev/null || mktemp -d)"
cleanup() { rm -rf "$WORK"; }
trap cleanup EXIT

say "正在从 GitHub 下载星港中枢源码：${TAR_URL}"
curl -fsSL --connect-timeout 15 --max-time 300 "$TAR_URL" -o "$WORK/stellar.tar.gz" || die "下载失败，请检查网络，或换用本仓库 Releases 里的安装包"
mkdir -p "$WORK/src"
tar -xzf "$WORK/stellar.tar.gz" -C "$WORK/src" || die "解压安装包失败"
SRC="$(find "$WORK/src" -maxdepth 1 -mindepth 1 -type d | head -n 1)"
[ -n "$SRC" ] && [ -f "$SRC/deploy/install.sh" ] || die "安装包内容不完整（缺少 deploy/install.sh）"

say "开始安装星港中枢（保留已有 data/ 与配置）…"
bash "$SRC/deploy/install.sh" "$@"