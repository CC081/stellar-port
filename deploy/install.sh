#!/usr/bin/env bash
# 星港中枢（stellar-port）一键安装脚本 · Ubuntu 22.04/24.04
# 用法：sudo bash install.sh [--port 8787] [--bind 0.0.0.0] [--dir /opt/xy-panel] [--user admin] [--password 密码] [--no-start]
set -euo pipefail

SRC_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
INSTALL_DIR="${XY_INSTALL_DIR:-/opt/xy-panel}"
PORT="${XY_PORT:-8787}"
BIND="${XY_BIND:-0.0.0.0}"
ADMIN_USER="${XY_ADMIN_USER:-admin}"
ADMIN_PASS="${XY_ADMIN_PASS:-}"
NO_START=0
UNIT_FILE="/etc/systemd/system/xy-panel.service"

while [ $# -gt 0 ]; do
  case "$1" in
    --port) PORT="${2:-}"; shift 2 ;;
    --bind) BIND="${2:-}"; shift 2 ;;
    --dir) INSTALL_DIR="${2:-}"; shift 2 ;;
    --user) ADMIN_USER="${2:-}"; shift 2 ;;
    --password) ADMIN_PASS="${2:-}"; shift 2 ;;
    --no-start) NO_START=1; shift ;;
    -h|--help) sed -n '2,4p' "$0"; exit 0 ;;
    *) echo "[错误] 未知参数：$1（用 --help 查看用法）" >&2; exit 1 ;;
  esac
done

say()  { printf '\033[1;36m[星港中枢]\033[0m %s\n' "$*"; }
ok()   { printf '\033[1;32m[完成]\033[0m %s\n' "$*"; }
warn() { printf '\033[1;33m[提示]\033[0m %s\n' "$*"; }
die()  { printf '\033[1;31m[错误]\033[0m %s\n' "$*" >&2; exit 1; }

[ "$(id -u)" -eq 0 ] || die "请用 root 运行：sudo bash install.sh"
[ -f "$SRC_DIR/server/app.js" ] && [ -f "$SRC_DIR/package.json" ] || die "没有在 $SRC_DIR 找到面板源码，请在解压后的 stellar-port 目录里运行本脚本"
command -v systemctl >/dev/null 2>&1 || warn "本机没有 systemctl（不是标准 systemd 系统），安装后需要手动启动"

# ---------- 1. 检查 / 安装 Node.js 22 ----------
node_ok() {
  command -v node >/dev/null 2>&1 || return 1
  node -e 'const [a,b]=process.versions.node.split(".").map(Number); process.exit((a>22||(a===22&&b>=5))?0:1)' >/dev/null 2>&1
}
if node_ok; then
  NODE_BIN="$(command -v node)"
  ok "已检测到 Node.js $(node -v)（$NODE_BIN），直接复用"
else
  say "未检测到 Node.js 22.5+，开始安装 Node.js 22（NodeSource 源）…"
  command -v apt-get >/dev/null 2>&1 || die "需要 Node.js 22.5+，且本机没有 apt-get，请手动安装 Node 后重跑"
  if ! command -v curl >/dev/null 2>&1; then
    apt-get update -y >/dev/null 2>&1 || true
    apt-get install -y curl ca-certificates >/dev/null 2>&1 || die "安装 curl 失败，请检查网络后重试"
  fi
  if ! curl -fsSL --connect-timeout 15 https://deb.nodesource.com/setup_22.x -o /tmp/nodesource_setup.sh; then
    die "下载 NodeSource 安装脚本失败（网络问题）。可先手动安装 Node.js 22 后重跑本脚本"
  fi
  bash /tmp/nodesource_setup.sh >/dev/null 2>&1 || die "NodeSource 安装脚本执行失败"
  DEBIAN_FRONTEND=noninteractive apt-get install -y nodejs >/dev/null 2>&1 || die "apt 安装 nodejs 失败"
  node_ok || die "Node.js 安装后版本仍低于 22.5，请检查 node -v"
  NODE_BIN="$(command -v node)"
  ok "Node.js $(node -v) 安装完成"
fi

# ---------- 2. 检查端口占用 ----------
if command -v ss >/dev/null 2>&1; then
  if ss -ltn 2>/dev/null | awk '{print $4}' | grep -Eq "[:.]${PORT}$"; then
    if ! systemctl is-active --quiet xy-panel 2>/dev/null; then
      warn "端口 ${PORT} 已被其他程序占用；如果安装后打不开，请改用：--port 8899"
    fi
  fi
fi

# ---------- 3. 部署文件（保留已有 data/ 与 deploy/xy-panel.env） ----------
say "部署文件到 ${INSTALL_DIR} …"
mkdir -p "$INSTALL_DIR/data"
SRC_REAL="$(readlink -f "$SRC_DIR" 2>/dev/null || echo "$SRC_DIR")"
INST_REAL="$(readlink -f "$INSTALL_DIR" 2>/dev/null || echo "$INSTALL_DIR")"
if [ "$SRC_REAL" != "$INST_REAL" ]; then
  for item in server public deploy package.json README.md docs scripts; do
    [ -e "$SRC_DIR/$item" ] || continue
    cp -R "$SRC_DIR/$item" "$INSTALL_DIR/"
  done
else
  say "源码目录就是安装目录，跳过文件复制"
fi
chmod +x "$INSTALL_DIR"/deploy/*.sh 2>/dev/null || true
chmod 700 "$INSTALL_DIR/data" 2>/dev/null || true

ENV_FILE="$INSTALL_DIR/deploy/xy-panel.env"
if [ ! -f "$ENV_FILE" ]; then
  cat > "$ENV_FILE" <<ENVEOF
# 星港中枢 · 环境配置
XY_BIND=${BIND}
XY_PORT=${PORT}
NODE_NO_WARNINGS=1
ENVEOF
else
  # 已存在则沿用里面的端口/地址，只补缺失项
  grep -q '^XY_BIND=' "$ENV_FILE" || echo "XY_BIND=${BIND}" >> "$ENV_FILE"
  grep -q '^XY_PORT=' "$ENV_FILE" || echo "XY_PORT=${PORT}" >> "$ENV_FILE"
  grep -q '^NODE_NO_WARNINGS=' "$ENV_FILE" || echo "NODE_NO_WARNINGS=1" >> "$ENV_FILE"
  PORT="$(grep -E '^XY_PORT=' "$ENV_FILE" | tail -1 | cut -d= -f2 | tr -d '[:space:]')"
  BIND="$(grep -E '^XY_BIND=' "$ENV_FILE" | tail -1 | cut -d= -f2 | tr -d '[:space:]')"
  PORT="${PORT:-8787}"; BIND="${BIND:-0.0.0.0}"
fi
chmod 600 "$ENV_FILE"

# ---------- 4. 初始化管理员账号 ----------
say "初始化面板管理员账号 …"
SETUP_ARGS=(--init --user "$ADMIN_USER" --json)
[ -n "$ADMIN_PASS" ] && SETUP_ARGS+=(--password "$ADMIN_PASS")
SETUP_JSON="$(cd "$INSTALL_DIR" && XY_DATA_DIR="$INSTALL_DIR/data" NODE_NO_WARNINGS=1 "$NODE_BIN" server/setup.js "${SETUP_ARGS[@]}")"
SETUP_SHOW="$(printf '%s' "$SETUP_JSON" | "$NODE_BIN" -e '
let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{
  try{const j=JSON.parse(s.trim().split("\n").pop());
    console.log([j.created?"created":"exists", j.user||"admin", j.password||""].join("\t"));
  }catch(e){console.log("exists\tadmin\t");}
});')"
IFS=$'\t' read -r ACC_STATE ACC_USER ACC_PASS <<< "$SETUP_SHOW"
[ -n "${ACC_USER:-}" ] || ACC_USER="$ADMIN_USER"
chmod 700 "$INSTALL_DIR/data"

# ---------- 5. 写 systemd 单元 ----------
if [ -d /run/systemd/system ] && command -v systemctl >/dev/null 2>&1; then
  cat > "$UNIT_FILE" <<UNITEOF
[Unit]
Description=Stellar Port - Ubuntu server & app dashboard
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=root
WorkingDirectory=${INSTALL_DIR}
EnvironmentFile=-${ENV_FILE}
ExecStart=${NODE_BIN} server/app.js
Restart=on-failure
RestartSec=3
KillMode=mixed
TimeoutStopSec=8

[Install]
WantedBy=multi-user.target
UNITEOF
  systemctl daemon-reload
  if [ "$NO_START" = "1" ]; then
    systemctl enable xy-panel >/dev/null 2>&1 || true
    warn "已按 --no-start 跳过启动；稍后手动执行：systemctl start xy-panel"
  else
    systemctl enable xy-panel >/dev/null 2>&1 || true
    systemctl restart xy-panel
    sleep 1
    systemctl is-active --quiet xy-panel || { journalctl -u xy-panel -n 20 --no-pager || true; die "xy-panel 启动失败，查看日志：journalctl -u xy-panel -n 50"; }
  fi
else
  warn "没有 systemd，跳过服务注册。可手动启动：cd ${INSTALL_DIR} && XY_DATA_DIR=${INSTALL_DIR}/data XY_PORT=${PORT} XY_BIND=${BIND} ${NODE_BIN} server/app.js"
fi

# ---------- 6. 健康检查 ----------
HEALTH_URL="http://127.0.0.1:${PORT}/api/health"
READY=0
for _ in $(seq 1 30); do
  if command -v curl >/dev/null 2>&1; then
    curl -fsS --max-time 2 "$HEALTH_URL" >/dev/null 2>&1 && { READY=1; break; }
  else
    "$NODE_BIN" -e "fetch('$HEALTH_URL').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))" && { READY=1; break; }
  fi
  sleep 0.5
done

# ---------- 7. 探测小缘总管 ----------
CN_DIR="${XY_CLOUDNEST_DIR:-/opt/cloudnest}"
CN_STATE="未检测到（${CN_DIR} 不存在）"
if [ -d "$CN_DIR" ]; then
  CN_STATE="已发现目录 ${CN_DIR}"
  if command -v systemctl >/dev/null 2>&1 && systemctl list-unit-files cloudnest.service >/dev/null 2>&1; then
    if systemctl is-active --quiet cloudnest 2>/dev/null; then
      CN_STATE="${CN_STATE} · cloudnest 服务运行中"
    else
      CN_STATE="${CN_STATE} · cloudnest 服务未运行（进入面板点「一键接管」会尝试拉起）"
    fi
  fi
  if ls /etc/nginx/sites-enabled/cloudnest >/dev/null 2>&1 || grep -rqls "127.0.0.1:3001" /etc/nginx/sites-enabled /etc/nginx/conf.d 2>/dev/null; then
    CN_STATE="${CN_STATE} · Nginx 反代已存在"
  else
    CN_STATE="${CN_STATE} · Nginx 反代未配置（点「一键接管」自动补建）"
  fi
fi

# ---------- 8. 打印结果 ----------
IPS="$(hostname -I 2>/dev/null | awk '{print $1}')"
[ -n "$IPS" ] || IPS="服务器IP"
echo
echo "=============================================================="
echo "  星港中枢 安装完成"
echo "--------------------------------------------------------------"
if [ "$READY" = "1" ]; then
  echo "  面板状态    ：运行中（端口 ${PORT}）"
else
  echo "  面板状态    ：尚未响应，请查看日志 journalctl -u xy-panel -n 50"
fi
echo "  安装目录    ：${INSTALL_DIR}"
if [ "$BIND" = "127.0.0.1" ]; then
  echo "  本机访问    ：http://127.0.0.1:${PORT}/"
  echo "  （只监听本机；远程请用 SSH 隧道：ssh -L ${PORT}:127.0.0.1:${PORT} root@服务器IP）"
else
  echo "  本机访问    ：http://127.0.0.1:${PORT}/"
  echo "  远程访问    ：http://${IPS}:${PORT}/"
fi
echo "  登录账号    ：${ACC_USER}"
if [ "${ACC_STATE:-exists}" = "created" ]; then
  echo "  初始密码    ：${ACC_PASS}"
  echo "  （已保存在 ${INSTALL_DIR}/data/initial-password.txt，登录后请尽快改密码并删除该文件）"
else
  echo "  初始密码    ：沿用已有账号密码（未重置）；忘记可执行："
  echo "                cd ${INSTALL_DIR} && XY_DATA_DIR=${INSTALL_DIR}/data node server/setup.js --reset --user ${ACC_USER} --password '新密码'"
fi
echo "--------------------------------------------------------------"
echo "  小缘总管    ：${CN_STATE}"
echo "  一键接管    ：登录面板 → 首页或「网站」→ 点「一键接管」"
echo "--------------------------------------------------------------"
echo "  下一步："
echo "  1) 云服务器请在安全组放行 TCP ${PORT} 端口"
NEXT_STEP=2
if command -v ufw >/dev/null 2>&1 && ufw status 2>/dev/null | grep -q "Status: active"; then
  echo "  ${NEXT_STEP}) 检测到 UFW 已开启，放行面板端口：sudo ufw allow ${PORT}/tcp"
  NEXT_STEP=$((NEXT_STEP + 1))
fi
echo "  ${NEXT_STEP}) 常用命令：systemctl status xy-panel | restart xy-panel | journalctl -u xy-panel -f"
echo "  $((NEXT_STEP + 1))) 卸载：sudo bash ${INSTALL_DIR}/deploy/uninstall.sh --yes"
echo "=============================================================="
