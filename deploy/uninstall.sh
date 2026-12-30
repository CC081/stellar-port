#!/usr/bin/env bash
# 星港中枢 · 卸载脚本
# 用法：sudo bash uninstall.sh --yes [--purge]
#   --yes    确认卸载（必须）
#   --purge  同时删除安装目录（含面板数据 data/，不可恢复）
set -euo pipefail
INSTALL_DIR="${XY_INSTALL_DIR:-/opt/xy-panel}"
YES=0; PURGE=0
while [ $# -gt 0 ]; do
  case "$1" in
    --yes|-y) YES=1; shift ;;
    --purge) PURGE=1; shift ;;
    --dir) INSTALL_DIR="${2:-}"; shift 2 ;;
    -h|--help) sed -n '2,6p' "$0"; exit 0 ;;
    *) echo "[错误] 未知参数：$1" >&2; exit 1 ;;
  esac
done
[ "$(id -u)" -eq 0 ] || { echo "[错误] 请用 root 运行：sudo bash uninstall.sh --yes"; exit 1; }
[ "$YES" = "1" ] || { echo "为避免误删，请带上 --yes：sudo bash $0 --yes [--purge]"; exit 1; }

echo "[星港中枢] 停止并移除服务 xy-panel …"
if command -v systemctl >/dev/null 2>&1; then
  systemctl disable --now xy-panel >/dev/null 2>&1 || true
fi
rm -f /etc/systemd/system/xy-panel.service
# v4.6.0：停止并移除所有通过「ZIP 包 · 一键部署」创建的 stellar-pkg-*.service（只删星港中枢自己的单元）
for unit in /etc/systemd/system/stellar-pkg-*.service; do
  [ -e "$unit" ] || continue
  name="$(basename "$unit" .service)"
  echo "[星港中枢] 停止并移除 ZIP 部署应用 ${name} …"
  systemctl disable --now "$name" >/dev/null 2>&1 || true
  rm -f "$unit"
done
# v4.7.0：停止并移除所有通过「整站迁移 A→B」创建的 stellar-site-*.service（只删星港中枢自己的单元）
for unit in /etc/systemd/system/stellar-site-*.service; do
  [ -e "$unit" ] || continue
  name="$(basename "$unit" .service)"
  echo "[星港中枢] 停止并移除整站迁移站点 ${name} …"
  systemctl disable --now "$name" >/dev/null 2>&1 || true
  rm -f "$unit"
done
# 虚拟机专用：星港反向 SSH 隧道（只有存在时才处理，主服务器不受影响）
if [ -f /etc/systemd/system/stellar-main-tunnel.service ]; then
  echo "[星港中枢] 停止并移除虚拟机反向隧道 stellar-main-tunnel …"
  systemctl disable --now stellar-main-tunnel >/dev/null 2>&1 || true
  rm -f /etc/systemd/system/stellar-main-tunnel.service
fi
command -v systemctl >/dev/null 2>&1 && systemctl daemon-reload >/dev/null 2>&1 || true

# 只删除面板自己写的定时任务与封禁文件，不动其它网站与 Nginx 站点
rm -f /etc/cron.d/xy-panel /etc/nginx/conf.d/xy-panel-deny.conf 2>/dev/null || true

# 清理访问网关留下的 UFW 规则（只删带 stellar-gateway 备注的规则，不动其它端口）
if command -v ufw >/dev/null 2>&1; then
  nums="$(ufw status numbered 2>/dev/null | sed -n 's/^\[[[:space:]]*\([0-9][0-9]*\)\].*stellar-gateway.*/\1/p' | sort -rn || true)"
  for n in $nums; do
    ufw --force delete "$n" >/dev/null 2>&1 || true
  done
fi

if [ "$PURGE" = "1" ]; then
  echo "[星港中枢] 删除安装目录 ${INSTALL_DIR} 与历史备份 …"
  rm -rf "$INSTALL_DIR"
  rm -f /opt/xy-panel-backup-*.tar.gz 2>/dev/null || true
  # 面板端口 8787 的 UFW 放行规则也一起撤掉（不影响其它端口）
  if command -v ufw >/dev/null 2>&1; then
    ufw --force delete allow 8787/tcp >/dev/null 2>&1 || true
  fi
  # 虚拟机隧道专用密钥 + 主机 authorized_keys 里带 stellar-vm-tunnel 备注的公钥（不影响其它 SSH 公钥）
  for uh in /root /home/*; do
    [ -d "$uh" ] || continue
    rm -f "$uh/.ssh/stellar_tunnel" "$uh/.ssh/stellar_tunnel.pub" 2>/dev/null || true
    if [ -f "$uh/.ssh/authorized_keys" ] && grep -q 'stellar-vm-tunnel' "$uh/.ssh/authorized_keys" 2>/dev/null; then
      tmp_key="$(mktemp)"
      grep -v 'stellar-vm-tunnel' "$uh/.ssh/authorized_keys" > "$tmp_key" || true
      chmod 600 "$tmp_key" 2>/dev/null || true
      chown --reference="$uh/.ssh/authorized_keys" "$tmp_key" 2>/dev/null || true
      mv "$tmp_key" "$uh/.ssh/authorized_keys"
    fi
    rm -f "$uh/.ssh/authorized_keys.bak-v44"* 2>/dev/null || true
  done
  echo "[完成] 已彻底卸载（/opt/cloudnest 与 Nginx 配置未受影响）"
else
  echo "[完成] 服务已卸载。程序与数据仍保留在 ${INSTALL_DIR}（如需彻底删除：sudo bash $0 --yes --purge）"
fi
