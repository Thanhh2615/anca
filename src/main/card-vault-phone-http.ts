import http from 'node:http';
import crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { z } from 'zod';
import { PhonePairingCoordinator } from './card-vault-phone';
import type { PhoneApprovalService, PhoneBridgeEvent } from './phone-approval';
import { VaultCryptoDomainError } from './card-vault-crypto';
import { PhoneDomainError } from '../shared/card-vault-phone';

export interface PhoneBridgeOptions {
  coordinator: PhonePairingCoordinator;
  approval?: PhoneApprovalService;
  expectedOrigin: string;
  allowedHosts?: string[];
  port?: number;
  host?: string;
  staticAssetBytes?: Record<string, { bytes: Buffer; contentType: string }>;
  rateLimitMaxClaimsPerMinute?: number;
}

export function loadDistPhoneAssets(distPhoneDir: string): Record<string, { bytes: Buffer; contentType: string }> {
  const assets: Record<string, { bytes: Buffer; contentType: string }> = {};
  if (!fs.existsSync(distPhoneDir)) throw new PhoneDomainError('HTTPS_NOT_READY', 'Phone UI build is missing; build the phone UI before starting Anca');

  function scan(dir: string, base: string) {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const ent of entries) {
      const full = path.join(dir, ent.name);
      const rel = path.posix.join(base, ent.name);
      if (ent.isDirectory()) {
        scan(full, rel);
      } else if (ent.isFile()) {
        const bytes = fs.readFileSync(full);
        let contentType = 'application/octet-stream';
        if (ent.name.endsWith('.html')) contentType = 'text/html; charset=utf-8';
        else if (ent.name.endsWith('.js')) contentType = 'application/javascript; charset=utf-8';
        else if (ent.name.endsWith('.css')) contentType = 'text/css; charset=utf-8';
        else if (ent.name.endsWith('.json')) contentType = 'application/json';
        else if (ent.name.endsWith('.png')) contentType = 'image/png';
        else if (ent.name.endsWith('.svg')) contentType = 'image/svg+xml';
        assets[rel] = { bytes, contentType };
      }
    }
  }

  scan(distPhoneDir, '/');
  const html = assets['/index.html']?.bytes.toString('utf8') ?? '';
  const references = Array.from(html.matchAll(/(?:src|href)=["']([^"']+\.(?:js|css))["']/g), (match) => match[1]);
  if (!references.some((reference) => reference.endsWith('.js'))
    || references.some((reference) => !assets[path.posix.resolve('/', reference)])) {
    throw new PhoneDomainError('HTTPS_NOT_READY', 'Phone UI build is incomplete; rebuild the phone UI before starting Anca');
  }
  return assets;
}

export interface PhoneBridgeInstance {
  port: number;
  close: () => Promise<void>;
  server: http.Server;
}

interface AnonymousSession {
  sessionId: string;
  csrfToken: string;
  createdAt: number;
  claimAttempts: number;
  lastClaimTime: number;
}

const ClaimPayloadSchema = z
  .object({
    pairingId: z.string().min(1, 'Required'),
    token: z.string().min(1, 'Required'),
  })
  .strict();

const CompletePayloadSchema = z
  .object({
    candidateId: z.string().min(1).max(128),
    u: z.string().min(1).max(256),
    label: z.string().min(1).max(100).optional(),
  })
  .strict();

const ApprovalPayloadSchema = z
  .object({
    u: z.string().min(1).max(256),
    proof: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  })
  .strict();

const MAX_BODY_BYTES = 64 * 1024; // 64 KiB strict limit per spec
const SESSION_TTL_MS = 3_600_000;
const MAX_SESSIONS = 256;

export function startPhoneBridge(options: PhoneBridgeOptions): Promise<PhoneBridgeInstance> {
  return new Promise((resolve, reject) => {
    const {
      coordinator,
      approval,
      expectedOrigin,
      allowedHosts,
      port = 0,
      staticAssetBytes = {},
      rateLimitMaxClaimsPerMinute = 10,
    } = options;

    const sessions = new Map<string, AnonymousSession>();

    function pruneSessions(now: number): void {
      for (const [id, session] of sessions) {
        if (now - session.createdAt >= SESSION_TTL_MS) {
          sessions.delete(id);
        }
      }
      while (sessions.size >= MAX_SESSIONS) {
        const oldestKey = sessions.keys().next().value;
        if (oldestKey === undefined) break;
        sessions.delete(oldestKey);
      }
    }

    function getSession(req: http.IncomingMessage): AnonymousSession | null {
      const cookies = parseCookies(req.headers.cookie);
      const sid = cookies.sid;
      if (!sid) return null;
      const session = sessions.get(sid);
      if (!session) return null;
      if (Date.now() - session.createdAt >= SESSION_TTL_MS) {
        sessions.delete(sid);
        return null;
      }
      return session;
    }

    function requireSession(req: http.IncomingMessage, res: http.ServerResponse): AnonymousSession | null {
      const session = getSession(req);
      if (!session) {
        sendJson(res, 401, { error: 'SESSION_REQUIRED', message: 'Valid session cookie required' });
        return null;
      }
      return session;
    }

    function requireCsrf(
      req: http.IncomingMessage,
      res: http.ServerResponse,
      session: AnonymousSession
    ): boolean {
      const csrfHeader = req.headers['x-csrf-token'];
      if (typeof csrfHeader !== 'string') {
        sendJson(res, 403, { error: 'CSRF_INVALID', message: 'CSRF token mismatch' });
        return false;
      }
      const provided = Buffer.from(csrfHeader, 'utf8');
      const expected = Buffer.from(session.csrfToken, 'utf8');
      if (provided.length !== expected.length || !crypto.timingSafeEqual(provided, expected)) {
        sendJson(res, 403, { error: 'CSRF_INVALID', message: 'CSRF token mismatch' });
        return false;
      }
      return true;
    }

    function getBoundDevice(req: http.IncomingMessage): { deviceId: string; label: string } | null {
      if (!approval) return null;
      const cookies = parseCookies(req.headers.cookie);
      const token = cookies.device;
      if (!token) return null;
      return approval.verifyDeviceToken(token);
    }

    function mapErrorStatus(code: string): number {
      const statusMap: Record<string, number> = {
        PHONE_NOT_PAIRED: 404,
        PAIRING_EXPIRED: 410,
        REQUEST_EXPIRED: 410,
        REQUEST_REPLAYED: 409,
        REQUEST_DENIED: 403,
        INVALID_APPROVAL_PROOF: 403,
        APPROVAL_ATTEMPTS_EXCEEDED: 429,
        CONCURRENT_REQUEST: 409,
        DEVICE_REVOKED: 403,
        RATE_LIMITED: 429,
        VALIDATION_ERROR: 400,
        INTEGRITY_FAILED: 403,
        VAULT_NOT_CONFIGURED: 409,
        LEGACY_V2_REQUIRES_MIGRATION: 409,
        DEVICE_KEY_UNAVAILABLE: 409,
        USER_VERIFICATION_CANCELED: 410,
        PERSISTENCE_FAILED: 500,
      };
      return statusMap[code] ?? 400;
    }

    function sendDomainError(res: http.ServerResponse, error: unknown): boolean {
      if (error instanceof VaultCryptoDomainError || error instanceof PhoneDomainError) {
        sendJson(res, mapErrorStatus(error.code), { error: error.code, message: error.message });
        return true;
      }
      return false;
    }

    function parseCookies(cookieHeader?: string): Record<string, string> {
      const cookies = Object.create(null) as Record<string, string>;
      if (!cookieHeader) return cookies;
      const parts = cookieHeader.split(';');
      for (const part of parts) {
        const trimmed = part.trim();
        const eqIdx = trimmed.indexOf('=');
        if (eqIdx <= 0) continue;
        const rawKey = trimmed.slice(0, eqIdx).trim();
        const rawValue = trimmed.slice(eqIdx + 1).trim();
        if (!rawKey || !rawValue || rawKey === '__proto__' || rawKey === 'constructor' || rawKey === 'prototype') continue;
        try {
          cookies[rawKey] = decodeURIComponent(rawValue);
        } catch {
          // Ignore malformed percent-encoding from untrusted Cookie headers.
        }
      }
      return cookies;
    }

    function setSecurityHeaders(res: http.ServerResponse): void {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Referrer-Policy', 'no-referrer');
      res.setHeader(
        'Content-Security-Policy',
        "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'"
      );
    }

    function sendJson(res: http.ServerResponse, statusCode: number, data: unknown): void {
      setSecurityHeaders(res);
      const json = JSON.stringify(data);
      res.writeHead(statusCode, {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(json, 'utf8'),
      });
      res.end(json);
    }

    function sendText(res: http.ServerResponse, statusCode: number, text: string): void {
      setSecurityHeaders(res);
      res.writeHead(statusCode, {
        'Content-Type': 'text/plain; charset=utf-8',
        'Content-Length': Buffer.byteLength(text, 'utf8'),
      });
      res.end(text);
    }

    function readJsonBody(req: http.IncomingMessage): Promise<unknown> {
      return new Promise((resBody, rejBody) => {
        let totalBytes = 0;
        let exceeded = false;
        const chunks: Buffer[] = [];

        req.on('data', (chunk: Buffer) => {
          totalBytes += chunk.byteLength;
          if (totalBytes > MAX_BODY_BYTES && !exceeded) {
            exceeded = true;
            req.pause();
            rejBody(new VaultCryptoDomainError('VALIDATION_ERROR', 'Payload Too Large'));
            return;
          }
          if (!exceeded) {
            chunks.push(chunk);
          }
        });

        req.on('end', () => {
          if (exceeded) return;
          const bodyStr = Buffer.concat(chunks).toString('utf8');
          if (!bodyStr.trim()) {
            resBody({});
            return;
          }
          try {
            const parsed = JSON.parse(bodyStr);
            resBody(parsed);
          } catch {
            rejBody(new VaultCryptoDomainError('VALIDATION_ERROR', 'Malformed JSON'));
          }
        });

        req.on('error', (err) => {
          if (!exceeded) rejBody(err);
        });
      });
    }

    const server = http.createServer(async (req, res) => {
      try {
        // Validate Host header against allowlist before URL parsing when configured.
        if (allowedHosts && allowedHosts.length > 0) {
          const host = req.headers.host?.toLowerCase();
          if (!host || !allowedHosts.some((ah) => ah.toLowerCase() === host)) {
            sendJson(res, 403, { error: 'INVALID_HOST', message: 'Host not allowed' });
            return;
          }
        }

        const url = new URL(req.url ?? '/', 'http://127.0.0.1');

        // Static routes allowlist
        if (req.method === 'GET') {
          if (url.pathname === '/') {
            const indexAsset = staticAssetBytes['/index.html'] || staticAssetBytes['/'];
            if (indexAsset) {
              setSecurityHeaders(res);
              res.writeHead(200, {
                'Content-Type': indexAsset.contentType,
                'Content-Length': indexAsset.bytes.byteLength,
              });
              res.end(indexAsset.bytes);
              return;
            }
            sendText(res, 200, 'Anca Phone Bridge Shell');
            return;
          }

          if (url.pathname === '/health') {
            sendJson(res, 200, { status: 'ok' });
            return;
          }

          if (Object.prototype.hasOwnProperty.call(staticAssetBytes, url.pathname)) {
            const asset = staticAssetBytes[url.pathname];
            setSecurityHeaders(res);
            res.writeHead(200, {
              'Content-Type': asset.contentType,
              'Content-Length': asset.bytes.byteLength,
            });
            res.end(asset.bytes);
            return;
          }

          if (url.pathname === '/api/session') {
            const session = requireSession(req, res);
            if (!session) return;
            const status = coordinator.getScopedStatus(session.sessionId);
            sendJson(res, 200, { ...status, device: getBoundDevice(req) });
            return;
          }

          if (url.pathname === '/api/pairing/status') {
            const session = requireSession(req, res);
            if (!session) return;
            sendJson(res, 200, coordinator.getScopedStatus(session.sessionId));
            return;
          }

          if (url.pathname === '/api/requests/active') {
            const device = getBoundDevice(req);
            if (!device) {
              sendJson(res, 401, { error: 'DEVICE_REQUIRED', message: 'Phone is not paired with this PC' });
              return;
            }
            sendJson(res, 200, { request: approval?.getActiveRequest() ?? null, device });
            return;
          }

          if (url.pathname === '/api/events') {
            const device = getBoundDevice(req);
            if (!device) {
              sendJson(res, 401, { error: 'DEVICE_REQUIRED', message: 'Paired device required' });
              return;
            }
            setSecurityHeaders(res);
            res.writeHead(200, {
              'Content-Type': 'text/event-stream; charset=utf-8',
              'Cache-Control': 'no-store',
              Connection: 'keep-alive',
              'X-Accel-Buffering': 'no',
            });
            res.write(': connected\n\n');
            const unsubscribe = approval
              ? approval.subscribe((event: PhoneBridgeEvent) => {
                  try {
                    res.write(`data: ${JSON.stringify(event)}\n\n`);
                  } catch {
                    // Client disconnected; the close handler unsubscribes.
                  }
                })
              : () => undefined;
            const activeRequest = approval?.getActiveRequest();
            if (activeRequest) res.write(`data: ${JSON.stringify({ type: 'approval-pending', request: activeRequest })}\n\n`);
            const heartbeat = setInterval(() => {
              try {
                res.write(': ping\n\n');
              } catch {
                // Ignore write failures on a dead connection.
              }
            }, 15_000);
            heartbeat.unref?.();
            req.on('close', () => {
              clearInterval(heartbeat);
              unsubscribe();
            });
            return;
          }
        }

        // API routes
        if (req.method === 'POST') {
          // Verify Content-Type
          const contentType = req.headers['content-type'];
          if (!contentType || !contentType.toLowerCase().includes('application/json')) {
            sendJson(res, 400, { error: 'VALIDATION_ERROR', message: 'Content-Type must be application/json' });
            return;
          }

          // Origin check (if Origin header is present)
          const reqOrigin = req.headers.origin;
          if (reqOrigin && reqOrigin.toLowerCase() !== expectedOrigin.toLowerCase()) {
            sendJson(res, 403, { error: 'ORIGIN_MISMATCH', message: 'Forbidden origin' });
            return;
          }

          // 1. Session bootstrap endpoint
          if (url.pathname === '/api/session/bootstrap') {
            const sessionId = `sid-${crypto.randomBytes(24).toString('hex')}`;
            const csrfToken = crypto.randomBytes(24).toString('base64url');
            const now = Date.now();
            pruneSessions(now);

            sessions.set(sessionId, {
              sessionId,
              csrfToken,
              createdAt: now,
              claimAttempts: 0,
              lastClaimTime: now,
            });

            // Set SameSite=Strict HttpOnly cookie
            const isHttps = expectedOrigin.startsWith('https://');
            const secureFlag = isHttps ? '; Secure' : '';
            res.setHeader(
              'Set-Cookie',
              `sid=${sessionId}; Path=/; HttpOnly; SameSite=Strict${secureFlag}`
            );

            sendJson(res, 200, {
              csrfToken,
              expiresAt: now + SESSION_TTL_MS,
            });
            return;
          }

          // 2. Pairing claim endpoint
          if (url.pathname === '/api/pairing/claim') {
            const session = requireSession(req, res);
            if (!session) return;
            if (!requireCsrf(req, res, session)) return;

            // Rate limit check
            const now = Date.now();
            if (now - session.lastClaimTime < 60000) {
              if (session.claimAttempts >= rateLimitMaxClaimsPerMinute) {
                sendJson(res, 429, { error: 'RATE_LIMITED', message: 'Too many claim attempts' });
                return;
              }
              session.claimAttempts += 1;
            } else {
              session.claimAttempts = 1;
              session.lastClaimTime = now;
            }

            const rawBody = await readJsonBody(req);
            const parseResult = ClaimPayloadSchema.safeParse(rawBody);
            if (!parseResult.success) {
              sendJson(res, 400, {
                error: 'VALIDATION_ERROR',
                message: parseResult.error.issues[0].message,
              });
              return;
            }

            try {
              const claimResult = coordinator.claimPairing({
                pairingId: parseResult.data.pairingId,
                token: parseResult.data.token,
                clientSessionId: session.sessionId,
              });
              sendJson(res, 200, claimResult);
              return;
            } catch (claimErr: unknown) {
              if (!sendDomainError(res, claimErr)) {
                sendJson(res, 500, { error: 'INTERNAL_ERROR', message: 'Unexpected server error' });
              }
              return;
            }
          }

          // 3. Pairing ready: phone finished PIN setup and generated U (U is NOT sent yet)
          if (url.pathname === '/api/pairing/ready') {
            const session = requireSession(req, res);
            if (!session) return;
            if (!requireCsrf(req, res, session)) return;
            if (!approval) {
              sendJson(res, 503, { error: 'NOT_IMPLEMENTED', message: 'Phone approval service is not available' });
              return;
            }
            try {
              sendJson(res, 200, approval.markPhoneReady(session.sessionId));
            } catch (err) {
              if (!sendDomainError(res, err)) {
                sendJson(res, 500, { error: 'INTERNAL_ERROR', message: 'Unexpected server error' });
              }
            }
            return;
          }

          // 4. Pairing complete: phone delivers U only after the PC confirmed the candidate
          if (url.pathname === '/api/pairing/complete') {
            const session = requireSession(req, res);
            if (!session) return;
            if (!requireCsrf(req, res, session)) return;
            if (!approval) {
              sendJson(res, 503, { error: 'NOT_IMPLEMENTED', message: 'Phone approval service is not available' });
              return;
            }
            const rawBody = await readJsonBody(req);
            const parsed = CompletePayloadSchema.safeParse(rawBody);
            if (!parsed.success) {
              sendJson(res, 400, { error: 'VALIDATION_ERROR', message: parsed.error.issues[0].message });
              return;
            }
            try {
              const result = await approval.completePairing({
                clientSessionId: session.sessionId,
                candidateId: parsed.data.candidateId,
                phoneSecretBase64: parsed.data.u,
              });
              const isHttps = expectedOrigin.startsWith('https://');
              res.setHeader(
                'Set-Cookie',
                `device=${encodeURIComponent(result.deviceToken)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=31536000${isHttps ? '; Secure' : ''}`
              );
              sendJson(res, 200, {
                deviceId: result.deviceId,
                label: result.deviceLabel,
                vaultId: result.vaultId,
              });
            } catch (err) {
              if (!sendDomainError(res, err)) {
                sendJson(res, 500, { error: 'INTERNAL_ERROR', message: 'Unexpected server error' });
              }
            }
            return;
          }

          // 5. Approval lifecycle actions coming from the paired phone
          const requestMatch = url.pathname.match(
            /^\/api\/requests\/([A-Za-z0-9._-]{1,128})\/(approve|deny)$/
          );
          if (requestMatch) {
            const device = getBoundDevice(req);
            if (!device) {
              sendJson(res, 401, { error: 'DEVICE_REQUIRED', message: 'Phone is not paired with this PC' });
              return;
            }
            const session = requireSession(req, res);
            if (!session) return;
            if (!requireCsrf(req, res, session)) return;
            if (!approval) {
              sendJson(res, 503, { error: 'NOT_IMPLEMENTED', message: 'Phone approval service is not available' });
              return;
            }
            const requestId = requestMatch[1];
            const action = requestMatch[2];
            try {
              if (action === 'deny') {
                approval.deny(requestId);
                sendJson(res, 200, { ok: true });
                return;
              }
              const rawBody = await readJsonBody(req);
              const parsed = ApprovalPayloadSchema.safeParse(rawBody);
              if (!parsed.success) {
                sendJson(res, 400, { error: 'VALIDATION_ERROR', message: parsed.error.issues[0].message });
                return;
              }
              approval.approveWithSecret(requestId, parsed.data.u, parsed.data.proof);
              sendJson(res, 200, { ok: true });
              return;
            } catch (err) {
              if (!sendDomainError(res, err)) {
                sendJson(res, 500, { error: 'INTERNAL_ERROR', message: 'Unexpected server error' });
              }
            }
            return;
          }
        }

        // Route not found
        sendJson(res, 404, { error: 'NOT_FOUND', message: 'Resource not found' });
      } catch (err: unknown) {
        if (err instanceof VaultCryptoDomainError && err.message.includes('Payload Too Large')) {
          req.resume();
          sendJson(res, 413, { error: 'PAYLOAD_TOO_LARGE', message: 'Body exceeded 64 KiB limit' });
          return;
        }
        if (sendDomainError(res, err)) {
          return;
        }
        sendJson(res, 500, { error: 'INTERNAL_ERROR', message: 'Internal server error' });
      }
    });

    server.requestTimeout = 20_000;
    server.headersTimeout = 10_000;

    server.on('error', (err) => {
      reject(err);
    });

    // Enforce binding to configured host (default 127.0.0.1)
    const bindHost = options.host || '127.0.0.1';
    server.listen(port, bindHost, () => {
      const address = server.address();
      if (!address || typeof address === 'string') {
        reject(new Error('Failed to obtain bridge server address'));
        return;
      }
      resolve({
        port: address.port,
        server,
        close: () =>
          new Promise((resolveClose) => {
            server.close(() => resolveClose());
          }),
      });
    });
  });
}
