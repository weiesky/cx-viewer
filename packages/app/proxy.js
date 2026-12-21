
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { DEFAULT_API_BASE } from './lib/constants.js';
import { homedir } from 'node:os';
import { extractApiErrorMessage, formatProxyRequestError } from "./lib/proxy/proxy-errors.js";
import { setupProxyEnv } from "./lib/proxy/proxy-env.js";
import { readOriginalOpenAiBaseUrl } from './lib/codex-config.js';
import { captureRequestContext } from './lib/capture-context.js';
import { joinUrlPaths } from './lib/proxy-profile.js';
import { getCodexTurnMetadata, parseRequestBodyForLog } from './lib/interceptor-core.js';

let _interceptorReady = null;

async function ensureProxyInterceptor() {
  if (process.env.CXV_TEST === '1') return;
  if (!_interceptorReady) {
    _interceptorReady = import('./interceptor.js').then(mod => {
      mod.setupInterceptor();
    }).catch(err => {
      if (process.env.CXV_DEBUG) console.warn('[CX-Proxy] interceptor setup skipped:', err.message);
    });
  }
  await _interceptorReady;
}

function getOriginalBaseUrl() {
  // 1. CXV_ORIGINAL_BASE_URL: explicitly set by pty-manager/cli when overriding Codex config
  if (process.env.CXV_ORIGINAL_BASE_URL) {
    return process.env.CXV_ORIGINAL_BASE_URL;
  }

  // 2. Codex config.toml (user/system only — skip project-level which may contain our proxy URL)
  const codexUrl = readOriginalOpenAiBaseUrl();
  if (codexUrl) return codexUrl;

  // 3. Check env var
  if (process.env.OPENAI_BASE_URL) {
    return process.env.OPENAI_BASE_URL;
  }

  // 4. Default
  return `${DEFAULT_API_BASE.replace(/\/+$/, '')}/v1`;
}

function buildUpstreamUrl(reqUrl) {
  const originalBaseUrl = getOriginalBaseUrl();
  const target = new URL(originalBaseUrl);
  const request = new URL(reqUrl, target.origin);
  target.pathname = joinUrlPaths(target.pathname, request.pathname);
  target.search = request.search;
  target.hash = '';
  return { fullUrl: target.toString(), originalBaseUrl };
}

// ─── Auth-aware upstream routing (PTY / -c redirect mode) ───
// Codex is redirected to this proxy via `-c openai_base_url="http://127.0.0.1:PORT/v1"`,
// so BOTH ChatGPT-OAuth and API-key sessions arrive here at the SAME path
// (`/v1/responses`). The path therefore can't tell the modes apart — we route by
// the `ChatGPT-Account-Id` request header (present only in OAuth mode), falling
// back to ~/.codex/auth.json. Codex appended its suffix to our injected `/v1`
// base, so we strip that prefix and re-append the suffix to the REAL upstream
// base (which may itself carry a path, e.g. a custom gateway).

const INJECTED_BASE_PATH = '/v1';

// The proxy's own listen port, set in startProxy(); used to break self-forward loops.
let _proxyOwnPort = null;

// Test hook: set/reset the remembered own port without starting a server.
export function _setProxyOwnPortForTests(port) {
  _proxyOwnPort = port;
  globalThis.__cxViewerCaptureProxyPort = port;
}

function _defaultOpenAiBase() {
  return `${DEFAULT_API_BASE.replace(/\/+$/, '')}/v1`;
}
function _defaultChatgptBase() {
  return 'https://chatgpt.com/backend-api/codex';
}

// Lazily-read ChatGPT-OAuth status from ~/.codex/auth.json, cached for the life
// of the proxy (auth mode is stable within a session; the definitive signal is
// the per-request ChatGPT-Account-Id header, so this is only a fallback).
let _authJsonOAuth = null; // null = not yet read
function _authJsonIsOAuth() {
  if (_authJsonOAuth !== null) return _authJsonOAuth;
  _authJsonOAuth = false;
  try {
    const authPath = join(homedir(), '.codex', 'auth.json');
    if (existsSync(authPath)) {
      const a = JSON.parse(readFileSync(authPath, 'utf-8'));
      if (a && a.auth_mode === 'chatgpt') _authJsonOAuth = true;
    }
  } catch { }
  return _authJsonOAuth;
}

export function isOAuthRequest(headers = {}) {
  // Node lowercases incoming header names; the account-id header is definitive.
  if (headers['chatgpt-account-id']) return true;
  if (process.env.CXV_TEST === '1') return false; // deterministic routing in tests
  return _authJsonIsOAuth();
}

function _isSelfForward(fullUrl) {
  try {
    const u = new URL(fullUrl);
    const host = u.hostname.replace(/^\[|\]$/g, '');
    const loopback = host === '127.0.0.1' || host === 'localhost' || host === '::1' || host === '::ffff:127.0.0.1';
    if (!loopback) return false;
    const port = Number(u.port) || (u.protocol === 'https:' ? 443 : 80);
    return port === _proxyOwnPort || captureProxyPorts.has(port);
  } catch {
    return false;
  }
}

// Strip our injected base path (`/v1`) prefix so we recover the suffix Codex
// appended (e.g. `/responses`). Tolerant: unmatched paths pass through verbatim.
// The caller re-adds a leading slash, so returning `/responses` or `?x=1` is fine.
function _stripInjectedPrefix(reqUrl) {
  if (reqUrl === INJECTED_BASE_PATH) return '/';
  if (reqUrl.startsWith(INJECTED_BASE_PATH + '/') || reqUrl.startsWith(INJECTED_BASE_PATH + '?')) {
    return reqUrl.slice(INJECTED_BASE_PATH.length);
  }
  return reqUrl;
}

export function resolveUpstream(reqUrl, headers = {}) {
  const isOAuth = isOAuthRequest(headers);
  const suffix = _stripInjectedPrefix(reqUrl);
  const cleanSuffix = suffix.startsWith('/') ? suffix : '/' + suffix;

  let cleanBase;
  let fallbackBase;
  if (isOAuth) {
    // ChatGPT-OAuth: model traffic must go to the chatgpt backend, not the
    // openai host. Strip our injected /v1 prefix and re-append the suffix.
    cleanBase = (process.env.CXV_ORIGINAL_CHATGPT_BASE_URL || _defaultChatgptBase()).replace(/\/+$/, '');
    fallbackBase = _defaultChatgptBase().replace(/\/+$/, '');
  } else if (process.env.CXV_ORIGINAL_BASE_URL) {
    // CLI PTY redirect mode: real upstream captured in CXV_ORIGINAL_BASE_URL.
    cleanBase = process.env.CXV_ORIGINAL_BASE_URL.replace(/\/+$/, '');
    fallbackBase = _defaultOpenAiBase();
  } else {
    // SDK/Electron use the configured base. Join overlapping API prefixes once:
    // native SDK requests may arrive as /responses or /v1/responses.
    let { fullUrl } = buildUpstreamUrl(reqUrl);
    if (_isSelfForward(fullUrl)) {
      fullUrl = _defaultOpenAiBase().replace(/\/+$/, '') + cleanSuffix;
    }
    return { fullUrl, originalBaseUrl: getOriginalBaseUrl(), authMode: 'API Key' };
  }

  let fullUrl = cleanBase + cleanSuffix;
  // Never forward to ourselves (would loop): fall back to the public default.
  if (_isSelfForward(fullUrl)) {
    fullUrl = fallbackBase + cleanSuffix;
  }

  return { fullUrl, originalBaseUrl: cleanBase, authMode: isOAuth ? 'OAuth' : 'API Key' };
}

// All live capture ports must be excluded from proxy-profile routing, including
// background SDK sessions. Each controller owns only its own server.
const captureProxyPorts = new Set();
globalThis.__cxViewerCaptureProxyPorts = captureProxyPorts;

function releaseProxyPort(owner) {
  if (owner.port !== null) {
    captureProxyPorts.delete(owner.port);
    if (globalThis.__cxViewerCaptureProxyPort === owner.port) {
      globalThis.__cxViewerCaptureProxyPort = [...captureProxyPorts].at(-1) ?? null;
    }
    owner.port = null;
  }
}

function stopProxyOwner(owner) {
  if (!owner) return;
  owner.stopped = true;
  owner.cancelStartup?.(new Error('Proxy startup cancelled'));
  owner.cancelStartup = null;
  releaseProxyPort(owner);
  const server = owner.server;
  if (!server) return;
  try { server.close(); } catch { }
  try { server.closeIdleConnections?.(); } catch { }
  try { server.closeAllConnections?.(); } catch { }
}

export function createProxy() {
  let owner = null;
  return {
    start(options = {}) {
      stopProxyOwner(owner);
      owner = { server: null, port: null, stopped: false };
      const captureContext = options.captureContext
        ? Object.freeze({ cwd: options.captureContext.cwd, instanceKey: options.captureContext.instanceKey,
          ...(options.captureContext.sdkTransport === true ? { sdkTransport: true } : {}) })
        : null;
      return startProxyServer({ ...options, captureContext }, owner);
    },
    stop() { stopProxyOwner(owner); },
  };
}

const defaultProxy = createProxy();
export function startProxy(options) { return defaultProxy.start(options); }
export function stopProxy() { defaultProxy.stop(); }

const MODEL_OBSERVE_LIMIT = 256 * 1024;

function normalizeObservedModel(value) {
  if (typeof value !== 'string') return null;
  const model = value.trim();
  return model && model.length <= 256 ? model : null;
}

function isDownstreamClosed(req, res) {
  return Boolean(req.aborted || res.destroyed || res.writableEnded);
}

async function cancelResponseBody(response) {
  try { await response?.body?.cancel(); } catch { }
}

/** Inspect only the bounded SSE/JSON prefix needed to learn response.model. */
export async function observeResponseModelStream(stream, onModel) {
  if (!stream || typeof stream.getReader !== 'function' || typeof onModel !== 'function') return null;
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let lineBuffer = '';
  let jsonSource = '';
  let bytes = 0;
  let lastModel = null;
  const emitModel = (value) => {
    const model = normalizeObservedModel(value);
    if (!model || model === lastModel) return;
    lastModel = model;
    onModel(model);
  };
  try {
    while (bytes < MODEL_OBSERVE_LIMIT) {
      const { value, done } = await reader.read();
      if (done) break;
      const remaining = MODEL_OBSERVE_LIMIT - bytes;
      const bounded = value?.byteLength > remaining ? value.subarray(0, remaining) : value;
      bytes += bounded?.byteLength || 0;
      const text = decoder.decode(bounded, { stream: true });
      jsonSource += text;
      lineBuffer += text;
      const lines = lineBuffer.split(/\r?\n/);
      lineBuffer = lines.pop() || '';
      for (const line of lines) {
        if (!line.startsWith('data:')) continue;
        const payload = line.startsWith('data:') ? line.slice(5).trim() : line.trim();
        if (!payload || payload === '[DONE]') continue;
        try {
          const event = JSON.parse(payload);
          emitModel(event?.response?.model || event?.model);
        } catch { /* wait for another complete SSE/JSON line */ }
      }
    }
    const tail = decoder.decode();
    jsonSource += tail;
    lineBuffer += tail;
    if (lineBuffer.startsWith('data:')) {
      try {
        const event = JSON.parse(lineBuffer.slice(5).trim());
        emitModel(event?.response?.model || event?.model);
      } catch { }
    }
    try {
      const event = JSON.parse(jsonSource.trim());
      emitModel(event?.response?.model || event?.model);
    } catch { /* bounded prefix did not contain model metadata */ }
    return lastModel;
  } finally {
    try { await reader.cancel(); } catch { }
    try { reader.releaseLock(); } catch { }
  }
}

export function readProxyRequestBody(req, maxBytes = 64 * 1024 * 1024) {
  const declaredLength = Number(req.headers?.['content-length']);
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
    const error = new Error(`request body exceeds ${maxBytes} bytes`);
    error.code = 'CXV_REQUEST_TOO_LARGE';
    return Promise.reject(error);
  }
  return new Promise((resolveBody, rejectBody) => {
    const chunks = [];
    let size = 0;
    let settled = false;
    const reject = error => {
      if (settled) return;
      settled = true;
      rejectBody(error);
    };
    req.on('data', chunk => {
      if (settled) return;
      size += chunk.length;
      if (size > maxBytes) {
        const error = new Error(`request body exceeds ${maxBytes} bytes`);
        error.code = 'CXV_REQUEST_TOO_LARGE';
        reject(error);
        return;
      }
      chunks.push(chunk);
    });
    req.once('end', () => {
      if (settled) return;
      settled = true;
      resolveBody(Buffer.concat(chunks, size));
    });
    req.once('aborted', () => reject(new Error('request aborted')));
    req.once('error', reject);
    req.resume();
  });
}

function safeUpstreamLabel(value) {
  try {
    const url = new URL(value);
    return `${url.protocol}//${url.host}${url.pathname}`;
  } catch {
    return '(invalid upstream URL)';
  }
}

function startProxyServer({ captureContext = null, resolveNativeRole = null, onResponseModel = null, onSlowUpstream = null, slowUpstreamMs = 30_000, port = 0, health = null, readiness = null, maxRequestBodyBytes = 64 * 1024 * 1024 } = {}, owner) {
  if (!Number.isSafeInteger(port) || port < 0 || port > 65535) {
    throw new TypeError('proxy port must be an integer between 0 and 65535');
  }
  // The capture proxy performs the real upstream fetch itself. Configure
  // undici here so that HTTPS_PROXY/HTTP_PROXY/ALL_PROXY from the user's
  // environment also applies to this hop, not only to the Codex child.
  setupProxyEnv();
  return ensureProxyInterceptor().then(() => new Promise((resolve, reject) => {
    if (owner.stopped) {
      reject(new Error('Proxy startup cancelled'));
      return;
    }
    owner.cancelStartup = reject;
    const server = createServer(async (req, res) => {
      // Normalize the request target. When a client (or an upstream HTTP proxy
      // like Clash/mihomo) routes to us in absolute-form —
      // `POST http://127.0.0.1:PORT/v1/responses` — Node sets req.url to the full
      // URL. Reduce it to path+query so path routing works. (We also add loopback
      // to NO_PROXY when spawning Codex so it connects directly, origin-form.)
      let reqPath = req.url;
      if (/^https?:\/\//i.test(reqPath)) {
        try { const u = new URL(reqPath); reqPath = u.pathname + u.search; } catch { }
      }
      if (health && req.method === 'GET' && reqPath === '/__cxv/health') {
        const healthToken = typeof health?.token === 'string' ? health.token : null;
        if (healthToken && req.headers['x-cxv-health-token'] !== healthToken) {
          res.writeHead(404, { 'cache-control': 'no-store' });
          res.end();
          return;
        }
        const healthBody = health?.body && typeof health.body === 'object' ? health.body : health;
        res.writeHead(200, {
          'content-type': 'application/json; charset=utf-8',
          'cache-control': 'no-store',
        });
        res.end(JSON.stringify(healthBody));
        return;
      }
      if (readiness && req.method === 'GET' && reqPath === '/__cxv/ready') {
        const readinessToken = typeof readiness?.token === 'string' ? readiness.token : null;
        if (readinessToken && req.headers['x-cxv-health-token'] !== readinessToken) {
          res.writeHead(404, { 'cache-control': 'no-store' });
          res.end();
          return;
        }
        try {
          const response = await fetch(readiness.url, {
            method: 'GET',
            headers: { accept: 'application/json' },
            signal: AbortSignal.timeout(readiness.timeoutMs || 5000),
          });
          await response.body?.cancel().catch(() => {});
          res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
          res.end(JSON.stringify({ ready: true, upstreamStatus: response.status }));
        } catch (error) {
          res.writeHead(503, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
          res.end(JSON.stringify({ ready: false, error: formatProxyRequestError(error) }));
        }
        return;
      }
      const { fullUrl, originalBaseUrl, authMode } = resolveUpstream(reqPath, req.headers);
      if (process.env.CXV_DEBUG) console.error(`[CX-Proxy] ${req.method} ${reqPath} [${authMode}] → ${fullUrl}`);

      // A startup models request may be superseded by another Codex process and
      // disconnected while its upstream fetch is still pending. Abort that fetch
      // promptly instead of later trying to pipe into an already-destroyed
      // ServerResponse (Node 24 throws ERR_STREAM_UNABLE_TO_PIPE in that case).
      const upstreamAbort = new AbortController();
      const abortUpstream = () => {
        if (isDownstreamClosed(req, res) && !upstreamAbort.signal.aborted) {
          upstreamAbort.abort();
        }
      };
      req.once('aborted', abortUpstream);
      res.once('close', abortUpstream);

      // Only an owned SDK model request gets an advisory. Discovery/health,
      // compact and other utility traffic cannot create a user-visible wait.
      let watchingSlowUpstream = false;
      let settleSlowUpstream = () => {};
      res.once('close', () => settleSlowUpstream());
      // Use the patched fetch (which logs to cx-viewer)
      try {
        // Convert incoming headers, stripping hop-by-hop + length/encoding headers.
        // undici/fetch computes its own content-length for the Buffer body and
        // manages the connection; forwarding Codex's content-length /
        // transfer-encoding / connection headers makes undici reject the request
        // (→ 502). Host is dropped so fetch sets it from the upstream URL.
        const headers = { ...req.headers };
        for (const name of Object.keys(headers)) {
          if (name.toLowerCase().startsWith('x-cx-viewer-')) delete headers[name];
        }
        for (const h of ['host', 'connection', 'keep-alive', 'proxy-authenticate',
          'proxy-authorization', 'te', 'trailer', 'transfer-encoding', 'upgrade',
          'content-length']) {
          delete headers[h];
        }
        // Force an uncompressed upstream response (like claude-tap). Forwarding
        // Codex's Accept-Encoding (gzip/br/zstd) risks the client and our
        // decompression disagreeing, corrupting the SSE stream; identity avoids it.
        headers['accept-encoding'] = 'identity';

        const body = await readProxyRequestBody(req, maxRequestBodyBytes);

        const fetchOptions = {
          method: req.method,
          headers: headers,
          signal: upstreamAbort.signal,
        };

        // 标记此请求为 CX-Viewer 代理转发的 Codex/OpenAI API 请求
        // 拦截器识别到此 Header 会强制记录，忽略 URL 匹配规则
        fetchOptions.headers['x-cx-viewer-trace'] = 'true';
        // resolveUpstream owns OAuth detection (including auth.json fallback).
        // Keep the marker private to this process; interceptor removes it.
        fetchOptions.headers['x-cx-viewer-auth-mode'] = authMode === 'OAuth' ? 'oauth' : 'api-key';

        if (body.length > 0) {
          fetchOptions.body = body;
        }

        if (typeof onSlowUpstream === 'function' && captureContext?.instanceKey
            && req.method === 'POST' && /^\/(?:v1\/)?(?:responses|chat\/completions|completions)\/?$/.test(reqPath.split('?')[0])) {
          watchingSlowUpstream = true;
          const requestId = randomUUID(), startedAt = Date.now();
          let model = null;
          try { const value = JSON.parse(body.toString()).model; if (typeof value === 'string') model = value; } catch {}
          let fired = false, settled = false;
          const emit = info => { try { onSlowUpstream({ requestId, ...captureContext, ...info }); } catch {} };
          const timer = setTimeout(() => {
            if (settled) return;
            fired = true;
            emit({ type: 'slow', waitingMs: Date.now() - startedAt, model });
          }, slowUpstreamMs);
          timer.unref?.();
          settleSlowUpstream = () => {
            if (settled) return;
            settled = true; clearTimeout(timer);
            if (fired) emit({ type: 'resolved' });
          };
        }
        let requestCaptureContext = captureContext;
        let responseModelThreadId = null;
        if ((captureContext && typeof resolveNativeRole === 'function') || typeof onResponseModel === 'function') {
          // Native children share their root's HTTP session-id; their actual
          // thread_id lives in turn metadata. It is only a lookup key until
          // this proxy owner's protocol resolver proves its ancestry.
          const metadata = getCodexTurnMetadata(parseRequestBodyForLog(body, req.headers));
          const threadId = metadata.thread_id || req.headers['session-id'];
          responseModelThreadId = typeof threadId === 'string' && threadId.length <= 256 && !threadId.includes('\0') ? threadId : null;
          let role = null;
          try { role = captureContext && responseModelThreadId && typeof resolveNativeRole === 'function'
            ? await resolveNativeRole(responseModelThreadId) : null; } catch {}
          if (role === 'main' || role === 'subagent') requestCaptureContext = Object.freeze({
            ...captureContext, proxyRole: role, proxyThreadId: threadId,
          });
        }
        let response = await captureRequestContext.run(requestCaptureContext, () => fetch(fullUrl, fetchOptions));
        // fetch resolves at headers. Keep waiting until the first BODY byte,
        // including error bodies; the native transform preserves backpressure.
        if (watchingSlowUpstream && response.body) {
          response = new Response(response.body.pipeThrough(new TransformStream({
            transform(chunk, controller) { if (chunk.byteLength > 0) settleSlowUpstream(); controller.enqueue(chunk); },
            flush() { settleSlowUpstream(); },
          })), { status: response.status, statusText: response.statusText, headers: response.headers });
        } else if (!response.body) settleSlowUpstream();

        // The downstream can close between fetch resolution and response
        // handoff (notably while the interceptor inspects a cloned JSON body).
        // Do not call writeHead/pipeline on the destroyed response stream.
        if (isDownstreamClosed(req, res)) {
          void cancelResponseBody(response);
          return;
        }

        // fetch 自动解压，需移除编码相关 header 避免客户端重复解压
        const responseHeaders = {};
        for (const [key, value] of response.headers.entries()) {
          // Skip Content-Encoding and Transfer-Encoding to let Node/Client handle it
          if (key.toLowerCase() !== 'content-encoding' && key.toLowerCase() !== 'transfer-encoding' && key.toLowerCase() !== 'content-length') {
            responseHeaders[key] = value;
          }
        }

        // 如果是错误响应，尝试解析并打印具体的错误信息
        if (!response.ok) {
          try {
            const errorText = await response.text();
            if (process.env.CXV_DEBUG) {
              console.error(`[CX-Viewer Proxy] ${extractApiErrorMessage(response.status, errorText)}`);
            }

            if (isDownstreamClosed(req, res)) return;
            res.writeHead(response.status, responseHeaders);
            res.end(errorText);
            return;
          } catch (err) {
            // 读取 body 失败，回退到流式处理
            if (process.env.CXV_DEBUG) {
              console.error('[CX-Viewer Proxy] Failed to read error body:', err);
            }
          }
        }

        res.writeHead(response.status, responseHeaders);

        if (response.body) {
          const { Readable, pipeline } = await import('node:stream');
          let responseBody = response.body;
          if (typeof onResponseModel === 'function' && typeof responseBody.tee === 'function') {
            const [forwardBody, inspectBody] = responseBody.tee();
            responseBody = forwardBody;
            void observeResponseModelStream(inspectBody, model => {
              if (!owner.stopped) onResponseModel(model, {
                threadId: responseModelThreadId, proxyRole: requestCaptureContext?.proxyRole || null,
              });
            }).catch(() => {});
          }
          // @ts-ignore
          const nodeStream = Readable.fromWeb(responseBody);
          // 持久 error handler 兜底：防止 pipeline 清理后延迟到达的 error 事件导致进程崩溃
          nodeStream.on('error', () => {});
          // pipeline handles stream errors; without this, unhandled 'error' events crash the process.
          pipeline(nodeStream, res, (err) => {
            if (err && !isDownstreamClosed(req, res) && process.env.CXV_DEBUG) {
              console.error('[CX-Viewer Proxy] Stream pipeline error:', err.message);
            }
          });
        } else {
          res.end();
        }
      } catch (err) {
        settleSlowUpstream();
        // Client cancellation is expected during Codex startup (the app-server
        // and TUI can supersede each other's models request). It is not an
        // upstream forwarding failure and the downstream is no longer writable.
        if (isDownstreamClosed(req, res)) return;

        if (err?.code === 'CXV_REQUEST_TOO_LARGE') {
          res.writeHead(413, { 'content-type': 'text/plain; charset=utf-8', 'connection': 'close' });
          res.end('Request body too large');
          return;
        }

        // Include the real reason in the 502 body so it shows up directly in
        // Codex's error message. Keep the terminal quiet unless debug logging is
        // explicitly enabled. Only the upstream host is revealed, not credentials.
        const diagnostic = formatProxyRequestError(err);
        if (process.env.CXV_DEBUG) {
          console.error(`${diagnostic} Upstream: ${safeUpstreamLabel(fullUrl)}`);
        }
        res.statusCode = 502;
        res.setHeader('x-cxv-proxy-error', '1');
        res.end(`Proxy Error: ${diagnostic} (upstream: ${safeUpstreamLabel(fullUrl)})`);
      } finally {
        req.off('aborted', abortUpstream);
        res.off('close', abortUpstream);
      }
    });
    server.headersTimeout = 30000;
    server.requestTimeout = 120000;

    // ─── WebSocket upgrade handling: REFUSE to force HTTP/SSE fallback ───
    // Codex's built-in openai provider prefers a Responses-over-WebSocket
    // transport and only falls back to HTTP/SSE when the WS attempt fails. A
    // cleartext logging proxy can only observe the HTTP path, so we deliberately
    // refuse the upgrade with a well-formed non-101 response (not a bare socket
    // reset, which can read as a transient network error and trigger a retry
    // loop). Codex then downgrades to HTTP/SSE, which we log normally.
    server.on('upgrade', (clientReq, clientSocket) => {
      // A peer can disconnect before the 426 flushes. Late EPIPE/ECONNRESET
      // errors arrive on this socket after the synchronous try/catch returns.
      clientSocket.on('error', () => clientSocket.destroy());
      if (process.env.CXV_DEBUG) console.error(`[CX-Proxy WS] refusing upgrade ${clientReq.url} → forcing HTTP/SSE fallback`);
      try {
        clientSocket.end('HTTP/1.1 426 Upgrade Required\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
      } catch {
        try { clientSocket.destroy(); } catch { }
      }
    });

    owner.server = server;

    // Logger bootstrap callers use an ephemeral port. The desktop App logger
    // passes a stable loopback port because config.toml must survive restarts.
    server.listen(port, '127.0.0.1', () => {
      const address = server.address();
      if (owner.stopped) {
        stopProxyOwner(owner);
        reject(new Error('Proxy startup cancelled'));
        return;
      }
      owner.cancelStartup = null;
      owner.port = address.port;
      captureProxyPorts.add(address.port);
      globalThis.__cxViewerCaptureProxyPort = address.port;
      resolve(address.port);
    });

    server.on('error', (err) => {
      owner.cancelStartup = null;
      stopProxyOwner(owner);
      reject(err);
    });

    server.on('close', () => releaseProxyPort(owner));
  }));
}
