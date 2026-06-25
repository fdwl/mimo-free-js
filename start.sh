#!/usr/bin/env bash
# ============================================================
# MiMo 免费通道 Node.js 一键启动脚本
# 独立可执行应用, 不注册系统服务, 不操作防火墙
# ============================================================
set -euo pipefail

BIND_HOST="0.0.0.0"
PORT="8788"
ACTION="start"
NEW_KEY=0
APP_DIR="$(cd "$(dirname "$0")" && pwd)"
ENV_FILE="$APP_DIR/proxy.env"

usage() {
  cat <<'USAGE'
MiMo 免费通道 Node.js 一键启动脚本

用法:
  bash start.sh [选项]

选项:
  --local         只监听 127.0.0.1 (仅本机使用)
  --port N        自定义端口 (默认 8788)
  --new-key       强制重新生成 API KEY (旧 KEY 立即失效)
  --uninstall     停止进程并清理生成文件 (proxy.env / 指纹)
  -h, --help      显示本帮助

示例:
  bash start.sh                     # 对外, 默认端口
  bash start.sh --local             # 仅本机
  bash start.sh --port 9000         # 自定义端口
  bash start.sh --new-key           # 换 KEY
  bash start.sh --uninstall         # 清理

启动后访问: http://<IP>:<PORT>/v1
USAGE
}

while [ $# -gt 0 ]; do
  case "$1" in
    --local)     BIND_HOST="127.0.0.1"; shift ;;
    --port)      PORT="${2:?--port 需要一个端口号}"; shift 2 ;;
    --new-key)   NEW_KEY=1; shift ;;
    --uninstall) ACTION="uninstall"; shift ;;
    -h|--help)   usage; exit 0 ;;
    *) echo "未知参数: $1"; echo; usage; exit 1 ;;
  esac
done

# ---------- 卸载 ----------
if [ "$ACTION" = "uninstall" ]; then
  echo "==> 停止 mimo-free-js 进程..."
  pkill -f "mimo-free-proxy" 2>/dev/null || true
  rm -f "$ENV_FILE"
  rm -f "$APP_DIR/mimo-free-client"
  echo "已清理: 进程/KEY/指纹 已删除。"
  exit 0
fi

# ---------- 检测 Node.js ----------
if ! command -v node >/dev/null 2>&1; then
  echo "错误: 未检测到 Node.js, 请安装 Node.js >= 18"
  exit 1
fi

NODE_MAJOR=$(node -e "console.log(process.versions.node.split('.')[0])")
if [ "$NODE_MAJOR" -lt 18 ]; then
  echo "错误: Node.js 版本过低 (当前 v$(node -v)), 需要 >= 18 (fetch 支持)"
  exit 1
fi

# ---------- 安装依赖 (首次) ----------
if [ ! -d "$APP_DIR/node_modules" ]; then
  echo "==> 安装依赖 (tsx + typescript)..."
  cd "$APP_DIR"
  npm install --silent
fi

# ---------- 端口占用检测 ----------
echo "==> 检查端口 $PORT 占用"
PORT_BUSY=""
if command -v ss >/dev/null 2>&1; then
  PORT_BUSY="$(ss -ltn 2>/dev/null | grep -E "[:.]${PORT}\b" || true)"
elif command -v netstat >/dev/null 2>&1; then
  PORT_BUSY="$(netstat -ltn 2>/dev/null | grep -E "[:.]${PORT}\b" || true)"
fi
if [ -n "$PORT_BUSY" ]; then
  if pgrep -f "mimo-free-proxy" >/dev/null 2>&1; then
    echo "   端口 $PORT 由本服务占用 -> 视为重装, 继续。"
  else
    echo "错误: 端口 $PORT 已被其他进程占用, 请换 --port 或先释放该端口:"
    echo "$PORT_BUSY"
    exit 1
  fi
fi

# ---------- 生成/复用 API KEY ----------
if [ "$NEW_KEY" = "0" ] && [ -f "$ENV_FILE" ] && grep -q '^MIMO_PROXY_KEY=' "$ENV_FILE" 2>/dev/null; then
  API_KEY="$(grep '^MIMO_PROXY_KEY=' "$ENV_FILE" | cut -d= -f2-)"
  echo "==> 复用已有 KEY"
else
  API_KEY="sk-mimo-$(head -c16 /dev/urandom | od -An -tx1 | tr -d ' \n')"
  [ "$NEW_KEY" = "1" ] && echo "==> 强制生成新 KEY (旧 KEY 已失效)" || echo "==> 生成新 KEY"
fi

# ---------- 写入环境文件 ----------
cat > "$ENV_FILE" <<ENVEOF
MIMO_PROXY_HOST=$BIND_HOST
MIMO_PROXY_PORT=$PORT
MIMO_PROXY_KEY=$API_KEY
MIMO_FREE_CLIENT_FILE=$APP_DIR/mimo-free-client
ENVEOF
chmod 600 "$ENV_FILE"

# ---------- 加载环境变量并启动 ----------
echo "==> 启动 MiMo Free Proxy..."
cd "$APP_DIR"

set -a
# shellcheck source=/dev/null
. "$ENV_FILE"
set +a

# ---------- 打印连接信息 ----------
echo ""
if [ "$BIND_HOST" = "0.0.0.0" ]; then
  echo "API 地址: http://<本机IP>:$PORT/v1"
else
  echo "API 地址: http://127.0.0.1:$PORT/v1"
fi
echo "API KEY : $API_KEY"
echo "模型名  : mimo-auto"
echo ""
echo "测试连接: curl http://127.0.0.1:$PORT/v1/health"
echo ""

exec npx tsx src/mimo-free-proxy.ts
