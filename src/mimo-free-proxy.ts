#!/usr/bin/env node
/**
 * MiMo Free OpenAI-compatible Proxy (Node.js / TypeScript, zero runtime deps)
 *
 * 指纹 -> bootstrap -> JWT(1h 自动刷新) -> /api/free-ai/openai/chat
 * 模型强制 mimo-auto，兼容 OpenAI /v1/chat/completions 端点。
 *
 * 用法:
 *   npm start                          # 默认监听 0.0.0.0:8788
 *   MIMO_PROXY_HOST=127.0.0.1 npm start  # 仅本机
 *   MIMO_PROXY_PORT=9000 npm start     # 自定义端口
 *
 * 环境变量:
 *   MIMO_PROXY_HOST      监听地址 (默认 0.0.0.0)
 *   MIMO_PROXY_PORT      监听端口 (默认 8788)
 *   MIMO_PROXY_KEY       API KEY (不设则无鉴权)
 *   MIMO_FREE_BASE_URL   上游地址 (默认 https://api.xiaomimimo.com)
 *   MIMO_FREE_CLIENT_FILE 指纹文件路径 (默认 /opt/mimo-free-proxy/mimo-free-client)
 */

import * as http from 'node:http';
import * as crypto from 'node:crypto';
import * as os from 'node:os';
import * as fs from 'node:fs';
import * as path from 'node:path';

// ==================== 配置 ====================

const UPSTREAM = (process.env.MIMO_FREE_BASE_URL || 'https://api.xiaomimimo.com').replace(/\/+$/, '');
const BOOTSTRAP_URL = `${UPSTREAM}/api/free-ai/bootstrap`;
const CHAT_URL = `${UPSTREAM}/api/free-ai/openai/chat`;
const CLIENT_FILE = process.env.MIMO_FREE_CLIENT_FILE || '/opt/mimo-free-proxy/mimo-free-client';
const LISTEN_HOST = process.env.MIMO_PROXY_HOST || '0.0.0.0';
const LISTEN_PORT = parseInt(process.env.MIMO_PROXY_PORT || '8788', 10);
const LOCAL_KEY = process.env.MIMO_PROXY_KEY || '';
const UPSTREAM_MODEL = 'mimo-auto';
const MAX_OUTPUT_TOKENS = 131072;
const REFRESH_MARGIN_SEC = 300;

// 上游 body 校验 guard: 请求必须带官方 MiMoCode system prompt 首句
const MIMO_GUARD_TEXT = [
  'You are MiMoCode, an interactive CLI tool that helps users with ',
  'software engineering tasks. Use the instructions below and the tools ',
  'available to you to assist the user.\n\n',
  'IMPORTANT: You must NEVER generate or guess URLs for the user unless you ',
  'are confident that the URLs are for helping the user with programming. ',
  'You may use URLs provided by the user in their messages or local files.\n\n',
  'IMPORTANT: Assist with authorized security testing, defensive security, ',
  'CTF challenges, and educational contexts.',
].join('');

// ==================== JWT 管理 ====================

let _jwt: string | null = null;
let _jwtExpMs: number = 0;

function log(...args: unknown[]): void {
  const ts = new Date().toLocaleTimeString('en-GB', { hour12: false });
  console.error(`[${ts}]`, ...args);
}

function getFingerprint(): string {
  try {
    const v = fs.readFileSync(CLIENT_FILE, 'utf-8').trim();
    if (v) return v;
  } catch { /* ignore */ }

  const cpu = os.cpus()[0]?.model || 'x86_64';
  let user: string;
  try {
    user = os.userInfo().username;
  } catch {
    user = process.env.USER || 'root';
  }
  const raw = [os.hostname(), 'linux', 'x64', cpu, user].join('|');
  const fp = crypto.createHash('sha256').update(raw).digest('hex');

  try {
    fs.mkdirSync(path.dirname(CLIENT_FILE), { recursive: true });
    fs.writeFileSync(CLIENT_FILE, fp, { mode: 0o600 });
  } catch (e) {
    log('warn: cannot persist fingerprint', e);
  }
  return fp;
}

function decodeJwtExp(jwt: string): number {
  try {
    const payload = jwt.split('.')[1];
    const decoded = JSON.parse(
      Buffer.from(payload, 'base64url').toString('utf-8'),
    );
    if (typeof decoded.exp === 'number') {
      return decoded.exp * 1000; // 转为毫秒
    }
  } catch { /* ignore */ }
  // 兜底: 当前时间 + 1 小时
  return Date.now() + 3600 * 1000;
}

async function bootstrap(): Promise<{ jwt: string; expMs: number }> {
  const body = JSON.stringify({ client: getFingerprint() });
  const resp = await fetch(BOOTSTRAP_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body,
    signal: AbortSignal.timeout(30000),
  });
  if (!resp.ok) {
    const text = await resp.text().catch(() => '');
    throw new Error(`bootstrap ${resp.status}: ${text.slice(0, 200)}`);
  }
  const data = (await resp.json()) as { jwt?: string };
  if (!data.jwt) throw new Error('bootstrap missing jwt');
  return { jwt: data.jwt, expMs: decodeJwtExp(data.jwt) };
}

async function getJwt(force = false): Promise<string> {
  const now = Date.now();
  if (!force && _jwt && _jwtExpMs - now > REFRESH_MARGIN_SEC * 1000) {
    return _jwt;
  }
  const { jwt, expMs } = await bootstrap();
  _jwt = jwt;
  _jwtExpMs = expMs;
  log(`JWT refreshed, exp in ${Math.floor((expMs - now) / 1000)}s`);
  return jwt;
}

// ==================== 上游请求 ====================

async function upstreamChat(
  payload: Record<string, unknown>,
): Promise<Response> {
  const p = { ...payload };
  p.model = UPSTREAM_MODEL;

  // 注入 guard system prompt
  const msgs = (Array.isArray(p.messages) ? [...p.messages] : []) as Array<Record<string, unknown>>;
  const firstMsg = msgs[0];
  const hasGuard =
    firstMsg?.role === 'system' &&
    typeof firstMsg.content === 'string' &&
    firstMsg.content.startsWith(MIMO_GUARD_TEXT.slice(0, 80));
  if (!hasGuard) {
    msgs.unshift({ role: 'system', content: MIMO_GUARD_TEXT });
    p.messages = msgs;
  }

  // 限制 max_tokens
  for (const f of ['max_tokens', 'max_completion_tokens']) {
    const v = p[f];
    if (typeof v === 'number' && v > MAX_OUTPUT_TOKENS) {
      log(`clamp ${f} ${v} -> ${MAX_OUTPUT_TOKENS}`);
      p[f] = MAX_OUTPUT_TOKENS;
    }
  }

  async function doRequest(jwt: string): Promise<Response> {
    return fetch(CHAT_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${jwt}`,
        'X-Mimo-Source': 'mimocode-cli-free',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(p),
      signal: AbortSignal.timeout(300_000),
    });
  }

  try {
    return await doRequest(await getJwt());
  } catch (e: unknown) {
    // 401/403 时刷新 JWT 重试一次
    if (
      e &&
      typeof e === 'object' &&
      'status' in e &&
      (e.status === 401 || e.status === 403)
    ) {
      log(`got ${e.status} -> refresh JWT retry`);
      return doRequest(await getJwt(true));
    }
    throw e;
  }
}

// ==================== HTTP 服务器 ====================

const MODELS_RESPONSE = JSON.stringify({
  object: 'list',
  data: [
    {
      id: 'mimo-auto',
      object: 'model',
      created: 0,
      owned_by: 'xiaomi-mimo-free',
    },
  ],
});

function jsonResponse(res: http.ServerResponse, code: number, obj: unknown): void {
  const data = JSON.stringify(obj);
  res.writeHead(code, {
    'Content-Type': 'application/json',
    'Content-Length': String(Buffer.byteLength(data)),
  });
  res.end(data);
}

function checkAuth(req: http.IncomingMessage): boolean {
  if (!LOCAL_KEY) return true;
  return req.headers.authorization === `Bearer ${LOCAL_KEY}`;
}

async function readBody(req: http.IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf-8')));
    req.on('error', reject);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  const pathname = url.pathname.replace(/\/+$/, '');

  // GET /v1/models
  if (req.method === 'GET' && pathname.endsWith('/models')) {
    if (!checkAuth(req)) return jsonResponse(res, 401, { error: { message: 'invalid key' } });
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(MODELS_RESPONSE);
  }

  // GET /v1/health (无需鉴权)
  if (req.method === 'GET' && pathname.endsWith('/health')) {
    return jsonResponse(res, 200, { status: 'ok' });
  }

  // POST /v1/chat/completions
  if (req.method === 'POST' && pathname.includes('/chat/completions')) {
    if (!checkAuth(req)) return jsonResponse(res, 401, { error: { message: 'invalid key' } });

    let payload: Record<string, unknown>;
    try {
      const body = await readBody(req);
      payload = JSON.parse(body) as Record<string, unknown>;
    } catch (e) {
      return jsonResponse(res, 400, { error: { message: `bad request: ${e}` } });
    }

    try {
      const upstreamResp = await upstreamChat(payload);

      // 流式中继
      res.writeHead(200, {
        'Content-Type': upstreamResp.headers.get('content-type') || 'application/json',
        'Connection': 'close',
      });

      const reader = upstreamResp.body?.getReader();
      if (!reader) {
        res.end();
        return;
      }

      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          res.write(value);
        }
      } finally {
        reader.releaseLock();
      }
      res.end();
    } catch (e: unknown) {
      if (e && typeof e === 'object' && 'status' in e) {
        const err = e as { status: number; message?: string };
        // 尝试读取上游错误 body
        try {
          if ('json' in e && typeof (e as { json: () => Promise<unknown> }).json === 'function') {
            const obj = await (e as Response).json();
            return jsonResponse(res, err.status, obj);
          }
        } catch { /* ignore */ }
        return jsonResponse(res, err.status, {
          error: { message: err.message || 'upstream error', code: err.status },
        });
      }
      return jsonResponse(res, 502, { error: { message: String(e) } });
    }
    return;
  }

  // 404
  jsonResponse(res, 404, { error: { message: 'not found' } });
});

// ==================== 启动 ====================

async function main(): Promise<void> {
  // 初始化指纹
  getFingerprint();

  // 尝试获取初始 JWT
  try {
    await getJwt();
    log('startup JWT ok');
  } catch (e) {
    log('startup bootstrap failed (will retry on request):', e);
  }

  server.listen(LISTEN_PORT, LISTEN_HOST, () => {
    log(
      `MiMo Free Proxy on http://${LISTEN_HOST}:${LISTEN_PORT}`,
      `auth=${LOCAL_KEY ? 'ON' : 'OFF'}`,
    );
  });

  // 优雅退出
  const shutdown = () => {
    log('shutting down...');
    server.close(() => process.exit(0));
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((e) => {
  log('fatal:', e);
  process.exit(1);
});
