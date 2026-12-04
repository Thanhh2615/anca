import { createServer, IncomingMessage, ServerResponse } from 'http';
import { z } from 'zod';
import { BROWSER_BRIDGE_PORT, browserCookieSchema, BrowserSessionError, CommandCodeSessionService } from './commandcode-session';

const credentialSchema = z.string().regex(/^Bearer [a-f0-9]{64}$/);
const originSchema = z.string().regex(/^chrome-extension:\/\/[a-p]{32}$/);

class RequestBodyError extends Error {
  constructor(readonly status: number) { super('Yêu cầu kết nối không hợp lệ.'); }
}

function readRequestBody(request: IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    const total = { bytes: 0 };
    request.on('data', (chunk: Buffer) => {
      total.bytes += chunk.length;
      if (total.bytes <= 16384) chunks.push(chunk);
    });
    request.on('end', () => {
      if (total.bytes > 16384) return reject(new RequestBodyError(413));
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
      catch { reject(new RequestBodyError(400)); }
    });
    request.on('error', reject);
    request.on('aborted', () => reject(new RequestBodyError(400)));
  });
}

function sendResponse(response: ServerResponse, status: number, payload: unknown): void {
  if (response.destroyed || response.writableEnded) return;
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  response.end(JSON.stringify(payload));
}

export async function startBrowserSessionBridge(service: CommandCodeSessionService, port = BROWSER_BRIDGE_PORT) {
  const rateLimit = { since: Date.now(), count: 0 };
  const handleRequest = async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
    const address = server.address();
    if (!address || typeof address === 'string') return;
    if (request.headers.host !== `127.0.0.1:${address.port}` || !originSchema.safeParse(request.headers.origin).success) {
      request.resume();
      return sendResponse(response, 403, { error: 'Nguồn kết nối không hợp lệ.' });
    }
    if (request.method !== 'POST' || !['/pair', '/sync'].includes(request.url ?? '')) {
      request.resume();
      return sendResponse(response, 404, { error: 'Không tìm thấy chức năng.' });
    }
    if (Date.now() - rateLimit.since >= 60000) Object.assign(rateLimit, { since: Date.now(), count: 0 });
    rateLimit.count += 1;
    if (rateLimit.count > 240) { request.resume(); return sendResponse(response, 429, { error: 'Hãy thử lại sau một phút.' }); }
    const authorization = credentialSchema.safeParse(request.headers.authorization);
    if (!authorization.success) { request.resume(); return sendResponse(response, 401, { error: 'Thiếu mã kết nối.' }); }
    if (request.headers['content-type']?.split(';')[0].trim() !== 'application/json') {
      request.resume();
      return sendResponse(response, 415, { error: 'Yêu cầu phải dùng JSON.' });
    }
    try {
      const payload = browserCookieSchema.parse(await readRequestBody(request));
      const origin = originSchema.parse(request.headers.origin);
      const token = authorization.data.slice(7);
      if (request.url === '/pair' && payload.cookie === null) return sendResponse(response, 400, { error: 'Hãy đăng nhập Command Code trước khi kết nối.' });
      const result = request.url === '/pair' && payload.cookie !== null
        ? await service.exchangePairing(token, origin, payload.cookie, payload.provider, payload.workspaceId)
        : await service.syncCookie(token, origin, payload.cookie, payload.provider, payload.workspaceId);
      sendResponse(response, 200, result);
    } catch (error: unknown) {
      const domainStatuses = { AUTHENTICATION_REQUIRED: 401, SESSION_EXPIRED: 401, NOT_FOUND: 404, CONFLICT: 409, LIMIT_REACHED: 429, PROVIDER_UNAVAILABLE: 502 };
      const status = error instanceof RequestBodyError ? error.status : error instanceof z.ZodError ? 400 : error instanceof BrowserSessionError ? domainStatuses[error.code] : 503;
      const message = error instanceof BrowserSessionError ? error.message : status === 503 ? 'Không thể đồng bộ phiên. Hãy kiểm tra app và mạng rồi thử lại.' : 'Yêu cầu kết nối không hợp lệ.';
      sendResponse(response, status, { error: message });
    }
  };
  const server = createServer((request, response) => {
    void handleRequest(request, response).catch(() => sendResponse(response, 500, { error: 'Không thể xử lý kết nối.' }));
  });
  server.requestTimeout = 20000;
  server.headersTimeout = 10000;
  // Pairing may verify session, workspace membership and quota sequentially (15 seconds each).
  server.setTimeout(65000, (socket) => socket.destroy());
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => { server.off('error', reject); resolve(); });
  });
  const address = server.address();
  return { port: typeof address === 'object' && address ? address.port : port, close: () => server.close() };
}
