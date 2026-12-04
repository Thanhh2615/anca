import { shell } from 'electron';
import * as http from 'http';
import { AppDatabase } from './database';
import {
  createOAuthRequestProof,
  exchangeGoogleAuthorizationCode,
  GOOGLE_AUTHORIZE_URL,
  GOOGLE_CLIENT_ID,
  GOOGLE_LOAD_CODE_ASSIST_URL,
  GOOGLE_USER_AGENT,
  isOAuthCallbackStateValid,
  verifyGoogleAccountIdentity,
} from './antigravity-oauth';

let isCheckingInProgress = false;

import { AntigravityVerificationStatus } from '../shared/types';

export interface CheckAntigravityResult {
  success: boolean;
  status?: 'ALIVE' | 'DIE' | 'UNKNOWN';
  quota_plan?: string | null;
  verification_status?: AntigravityVerificationStatus;
  error?: string;
}

/**
 * Trích xuất nhãn gói cước từ response loadCodeAssist của Google Cloud Code
 */
function tierName(value: unknown): string {
  if (typeof value === 'string') return value;
  if (typeof value !== 'object' || value === null) return '';
  const tierFields = new Map(Object.entries(value));
  const name = tierFields.get('name');
  const id = tierFields.get('id');
  return typeof name === 'string' ? name : typeof id === 'string' ? id : '';
}

function extractQuotaPlan(data: unknown): string {
  if (typeof data !== 'object' || data === null) return 'FREE';
  const fields = new Map(Object.entries(data));
  const rawTier = [
    tierName(fields.get('paidTier')),
    tierName(fields.get('currentTier')),
    tierName(fields.get('userTier')),
    tierName(fields.get('tier')),
    tierName(fields.get('plan')),
  ].find((value) => value.trim())?.trim() ?? '';

  if (!rawTier) return 'FREE';

  const upper = rawTier.toUpperCase();
  if (upper.includes('ENTERPRISE')) return 'ENTERPRISE';
  if (upper.includes('PRO')) return 'PRO';
  if (upper.includes('FREE') || upper.includes('INELIGIBLE')) return 'FREE';

  return upper;
}

/**
 * Tự động kiểm tra trạng thái nick và gói cước Antigravity qua Google OAuth Loopback
 */
export async function checkAntigravityAccount(
  id: number,
  google_email: string,
  db: AppDatabase
): Promise<CheckAntigravityResult> {
  const selectedAccount = db.getAntigravityAccountById(id);
  if (!selectedAccount || selectedAccount.deleted_at ||
      selectedAccount.google_email.trim().toLowerCase() !== google_email.trim().toLowerCase()) {
    return { success: false, error: 'The selected Antigravity account changed or is no longer available.' };
  }
  if (isCheckingInProgress) {
    return {
      success: false,
      error: 'Đang có tiến trình kiểm tra khác đang chạy. Vui lòng chờ hoàn tất.',
    };
  }

  isCheckingInProgress = true;

  return new Promise((resolve) => {
    let resolved = false;
    let codeProcessed = false;
    let expectedState: string | null = null;
    let codeVerifier = '';
    let server: http.Server | null = null;
    let timeoutTimer: NodeJS.Timeout | null = null;
    const requestController = new AbortController();

    const cleanup = () => {
      isCheckingInProgress = false;
      requestController.abort();
      if (timeoutTimer) {
        clearTimeout(timeoutTimer);
        timeoutTimer = null;
      }
      if (server) {
        try {
          server.close();
        } catch {}
        server = null;
      }
    };

    const finish = (result: CheckAntigravityResult) => {
      if (resolved) return;
      resolved = true;
      cleanup();
      resolve(result);
    };

    // Timeout an toàn sau 2 phút nếu người dùng không thao tác
    timeoutTimer = setTimeout(() => {
      requestController.abort();
      handleFailure('Quá thời gian chờ xác thực Google OAuth (2 phút).');
    }, 120000);

    const requestHandler = async (req: http.IncomingMessage, res: http.ServerResponse) => {
      try {
        const reqUrl = new URL(req.url || '', 'http://127.0.0.1');
        if (reqUrl.pathname === '/oauth/callback') {
          const code = reqUrl.searchParams.get('code');
          const errorParam = reqUrl.searchParams.get('error');
          const callbackState = reqUrl.searchParams.get('state');

          if (!code && !errorParam) {
            res.writeHead(400, {
              'Content-Type': 'text/plain; charset=utf-8',
              'Cache-Control': 'no-store',
              'X-Content-Type-Options': 'nosniff',
            });
            res.end('Authorization response is incomplete.');
            return;
          }
          if (!isOAuthCallbackStateValid(expectedState, callbackState)) {
            res.writeHead(400, {
              'Content-Type': 'text/plain; charset=utf-8',
              'Cache-Control': 'no-store',
              'X-Content-Type-Options': 'nosniff',
            });
            res.end('Authorization state verification failed.');
            return;
          }
          expectedState = null;

          if (errorParam) {
            res.writeHead(200, {
              'Content-Type': 'text/html; charset=utf-8',
              'Cache-Control': 'no-store',
              'X-Content-Type-Options': 'nosniff',
            });
            res.end(`
              <!DOCTYPE html>
              <html>
                <head><meta charset="utf-8"><title>Xác thực thất bại</title></head>
                <body style="font-family:sans-serif;background:#0f172a;color:#f8fafc;display:flex;align-items:center;justify-content:center;height:100vh;margin:0;text-align:center">
                  <div>
                    <h2 style="color:#f43f5e">Xác thực Google bị từ chối</h2>
                    <p style="color:#94a3b8">Google từ chối yêu cầu đăng nhập.</p>
                    <p style="color:#64748b;font-size:12px">Bạn có thể đóng tab trình duyệt này.</p>
                  </div>
                </body>
              </html>
            `);
            codeProcessed = true;
            const isCheckpoint = /checkpoint|challenge|verify|access_denied|interaction_required|consent_required/i.test(errorParam);
            if (isCheckpoint) {
              db.updateAntigravityAccount(id, { verification_status: 'GOOGLE_CHECKPOINT' });
            }
            await handleFailure(`Google OAuth từ chối: ${errorParam}`, isCheckpoint ? 'GOOGLE_CHECKPOINT' : undefined);
            return;
          }

          if (code) {
            res.writeHead(200, {
              'Content-Type': 'text/html; charset=utf-8',
              'Cache-Control': 'no-store',
              'X-Content-Type-Options': 'nosniff',
            });
            res.end(`
              <!DOCTYPE html>
              <html>
                <head><meta charset="utf-8"><title>Đang kiểm tra gói cước</title></head>
                <body style="font-family:sans-serif;background:#0f172a;color:#f8fafc;display:flex;align-items:center;justify-content:center;height:100vh;margin:0;text-align:center">
                  <div>
                    <h2 style="color:#38bdf8">Xác thực Google OAuth thành công!</h2>
                    <p style="color:#94a3b8">Đang kiểm tra quota Antigravity và đồng bộ dữ liệu vào ứng dụng...</p>
                    <p style="color:#64748b;font-size:12px">Bạn có thể đóng tab trình duyệt này và quay lại ứng dụng.</p>
                  </div>
                </body>
              </html>
            `);

            if (!codeProcessed) {
              codeProcessed = true;
              await processOAuthCode(code, redirectUri);
            }
            return;
          }
        }

        res.writeHead(404, { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
        res.end('Not found');
      } catch (err: unknown) {
        console.error('[Antigravity Checker] Lỗi HTTP Loopback callback:', err);
      }
    };

    // Khởi tạo HTTP Loopback Server
    server = http.createServer(requestHandler);
    server.requestTimeout = 15_000;
    server.headersTimeout = 10_000;

    const startPort = 20188;
    let redirectUri = `http://127.0.0.1:${startPort}/oauth/callback`;

    const onServerListening = async () => {
      if (!server) return;
      const addr = server.address();
      if (!addr || typeof addr === 'string') {
        await handleFailure('Không lấy được cổng loopback cục bộ để xác thực OAuth.');
        return;
      }
      const port = addr.port;
      redirectUri = `http://127.0.0.1:${port}/oauth/callback`;

      const proof = createOAuthRequestProof();
      expectedState = proof.state;
      codeVerifier = proof.codeVerifier;
      const authUrl = new URL(GOOGLE_AUTHORIZE_URL);
      authUrl.searchParams.set('client_id', GOOGLE_CLIENT_ID);
      authUrl.searchParams.set('response_type', 'code');
      authUrl.searchParams.set('redirect_uri', redirectUri);
      authUrl.searchParams.set('scope', [
        'openid',
        'email',
        'profile',
        'https://www.googleapis.com/auth/cloud-platform',
        'https://www.googleapis.com/auth/cclog',
        'https://www.googleapis.com/auth/experimentsandconfigs',
      ].join(' '));
      authUrl.searchParams.set('access_type', 'offline');
      authUrl.searchParams.set('prompt', 'consent');
      if (google_email && google_email.trim()) {
        authUrl.searchParams.set('login_hint', google_email.trim());
      }
      authUrl.searchParams.set('state', proof.state);
      authUrl.searchParams.set('code_challenge', proof.codeChallenge);
      authUrl.searchParams.set('code_challenge_method', 'S256');

      try {
        await shell.openExternal(authUrl.toString());
      } catch (err: unknown) {
        console.error('[Antigravity Checker] Không thể mở trình duyệt mặc định:', err);
        const msg = err instanceof Error ? err.message : String(err);
        await handleFailure(`Không thể mở trình duyệt mặc định: ${msg}`);
      }
    };

    server.listen(0, '127.0.0.1', () => {
      void onServerListening().catch((err: unknown) => {
        const msg = err instanceof Error ? err.message : String(err);
        void handleFailure(`Lỗi khởi tạo OAuth callback: ${msg}`);
      });
    });

    server.on('error', (err: unknown) => {
      console.error('[Antigravity Checker] Không thể khởi động loopback server:', err);
      finish({ success: false, error: 'Không thể mở local loopback server.' });
    });

    async function processOAuthCode(code: string, currentRedirectUri: string) {
      try {
        const accessToken = await exchangeGoogleAuthorizationCode(
          code,
          currentRedirectUri,
          codeVerifier,
          requestController.signal
        );
        if (resolved || requestController.signal.aborted) return;

        await verifyGoogleAccountIdentity(accessToken, google_email, requestController.signal);
        if (resolved || requestController.signal.aborted) return;

        // Gọi Cloud Code loadCodeAssist API để kiểm tra kết nối và nhận diện gói cước
        const assistRes = await fetch(GOOGLE_LOAD_CODE_ASSIST_URL, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'User-Agent': GOOGLE_USER_AGENT,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            metadata: {
              ideType: 'ANTIGRAVITY',
              ideVersion: '0.1.0',
            },
          }),
          signal: requestController.signal,
        });

        if (!assistRes.ok) {
          await handleFailure(`loadCodeAssist failed (${assistRes.status}).`);
          return;
        }

        const assistData = await assistRes.json();
        if (resolved || requestController.signal.aborted) return;
        const plan = extractQuotaPlan(assistData);
        const currentAccount = db.getAntigravityAccountById(id);
        if (!currentAccount || currentAccount.deleted_at ||
            currentAccount.google_email.trim().toLowerCase() !== google_email.trim().toLowerCase()) {
          await handleFailure('The selected Antigravity account changed during OAuth verification.');
          return;
        }

        // Lưu kết quả thành công vào Database SQLite
        db.saveAntigravityCheckResult(id, {
          checkStatus: 'ALIVE',
          checkHealth: 'VERIFIED',
          checkReason: 'Đã xác minh trực tiếp qua Google OAuth.',
          quotaPlan: plan,
        });

        // Ghi log hoạt động
        db.addLog(
          'CHECK_ANTIGRAVITY_AUTO',
          'ANTIGRAVITY',
          id,
          `Kiểm tra Google OAuth Antigravity ${google_email || `#${id}`}: Hoạt động (ALIVE) - Gói: ${plan}`,
          { plan, status: 'ALIVE', timestamp: new Date().toISOString() }
        );

        finish({
          success: true,
          status: 'ALIVE',
          quota_plan: plan,
        });
      } catch (err: unknown) {
        if (resolved || requestController.signal.aborted) return;
        console.error('[Antigravity Checker] Lỗi khi xử lý code/loadCodeAssist:', err);
        const msg = err instanceof Error ? err.message : String(err);
        await handleFailure(`Lỗi kết nối: ${msg}`);
      }
    }

    async function handleFailure(errorMessage: string, vStatus?: AntigravityVerificationStatus) {
      if (resolved) return;
      const isCheckpoint = vStatus === 'GOOGLE_CHECKPOINT' || /checkpoint|challenge|verify|suspicious|blocked|disabled/i.test(errorMessage);
      if (isCheckpoint) {
        db.updateAntigravityAccount(id, { verification_status: 'GOOGLE_CHECKPOINT' });
      }

      // KHÔNG gọi db.saveAntigravityCheckResult để đè DIE; giữ nguyên trạng thái cũ trong DB
      db.addLog(
        'CHECK_ANTIGRAVITY_AUTO',
        'ANTIGRAVITY',
        id,
        `Kiểm tra Google OAuth Antigravity ${google_email || `#${id}`} không thành công: ${errorMessage}`,
        { error: errorMessage, verification_status: isCheckpoint ? 'GOOGLE_CHECKPOINT' : undefined, timestamp: new Date().toISOString() }
      );

      finish({
        success: false,
        verification_status: isCheckpoint ? 'GOOGLE_CHECKPOINT' : undefined,
        error: errorMessage,
      });
    }
  });
}
