# MiMo Free Proxy (Node.js)

MiMo 免费通道的 OpenAI 兼容代理，将 `mimo-auto` 模型暴露为标准 `/v1/chat/completions` 端点，供 OpenAI 客户端直接调用。

**纯 Node.js 实现，零运行时依赖，不注册系统服务，不操作防火墙。**

## ⚠️ 免责声明

- **本项目仅供个人学习、研究和技术交流使用，严禁用于任何商业用途。**
- 本项目的模型服务由第三方提供，开发者不对服务的可用性、稳定性及内容合规性作任何保证。
- 使用者应自行遵守相关服务的使用条款及当地法律法规。
- 开发者不承担因使用本项目而产生的任何直接或间接责任。
- 请勿将本项目用于任何违反中华人民共和国法律法规的活动。
- 本项目非小米官方产品，与小米公司无关。

## 快速开始

```bash
# 克隆
git clone https://github.com/xxx/mimo-free-js.git
cd mimo-free-js

# 启动 (需要 Node.js >= 18)
bash start.sh --local --port 9001
```

输出示例：
```
API 地址: http://127.0.0.1:9001/v1
API KEY : sk-mimo-xxxxxxxxxxxxxxxx
模型名  : mimo-auto

测试连接: curl http://127.0.0.1:9001/v1/health
```

## 使用

```bash
# 用 OpenAI 客户端连接
export OPENAI_API_KEY="sk-mimo-xxxx"
export OPENAI_BASE_URL="http://127.0.0.1:9001/v1"

# 或 curl 直接调用
curl -s http://127.0.0.1:9001/v1/chat/completions \
  -H "Authorization: Bearer sk-mimo-xxxx" \
  -H "Content-Type: application/json" \
  -d '{"messages":[{"role":"user","content":"hello"}]}'
```

## 启动选项

| 选项 | 说明 |
|------|------|
| `--local` | 仅监听 127.0.0.1（默认 0.0.0.0 对外） |
| `--port N` | 自定义端口（默认 8788） |
| `--new-key` | 重新生成 API KEY |
| `--uninstall` | 停止进程并清理文件 |

## 环境变量

| 变量 | 默认值 | 说明 |
|------|--------|------|
| `MIMO_PROXY_HOST` | `0.0.0.0` | 监听地址 |
| `MIMO_PROXY_PORT` | `8788` | 监听端口 |
| `MIMO_PROXY_KEY` | 自动生成 | API 鉴权 KEY |
| `MIMO_FREE_BASE_URL` | `https://api.xiaomimimo.com` | 上游地址 |

## 技术栈

- TypeScript + Node.js (>= 18)
- 仅使用 Node.js 内置模块 (`http`, `crypto`, `fs`, `os`)
- 零运行时依赖

## License

仅供个人学习使用，禁止商业用途。
