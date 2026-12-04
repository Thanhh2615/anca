import * as crypto from 'node:crypto';
import { z } from 'zod';

const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const GOOGLE_USERINFO_URL = 'https://openidconnect.googleapis.com/v1/userinfo';
// Public desktop (installed-app) OAuth client identifiers used by the Antigravity IDE flow;
// optional environment overrides allow testing or deploying with custom app credentials.
export const GOOGLE_CLIENT_ID =
  process.env.ANCA_GOOGLE_CLIENT_ID?.trim() ||
  '1071006060591-tmhssin2h21lcre235vtolojh4g403ep.apps.googleusercontent.com';
const PUBLIC_CRED_MASK = 'omniroute-public-v1';
const ANTIGRAVITY_CLIENT_SECRET_BYTES = [
  40, 34, 45, 58, 34, 55, 88, 63, 80, 21, 54, 34, 48, 88, 81, 85, 97, 18,
  125, 37, 92, 3, 37, 48, 87, 6, 44, 38, 25, 10, 67, 19, 40, 40, 5,
] as const;

function resolveGoogleClientSecret(): string {
  const override = process.env.ANCA_GOOGLE_CLIENT_SECRET?.trim();
  if (override) return override;
  return ANTIGRAVITY_CLIENT_SECRET_BYTES.map((byte, idx) =>
    String.fromCharCode(byte ^ PUBLIC_CRED_MASK.charCodeAt(idx % PUBLIC_CRED_MASK.length))
  ).join('');
}

export const GOOGLE_AUTHORIZE_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
export const GOOGLE_LOAD_CODE_ASSIST_URL = 'https://cloudcode-pa.googleapis.com/v1internal:loadCodeAssist';
export const GOOGLE_USER_AGENT = 'antigravity/ide/0.1.0 (win32; x64)';

const accessTokenSchema = z.object({ access_token: z.string().min(1) });
const googleIdentitySchema = z.object({
  sub: z.string().min(1),
  email: z.email(),
  email_verified: z.boolean(),
});

export function createOAuthRequestProof(): { state: string; codeVerifier: string; codeChallenge: string } {
  const state = crypto.randomBytes(32).toString('base64url');
  const codeVerifier = crypto.randomBytes(32).toString('base64url');
  const codeChallenge = crypto.createHash('sha256').update(codeVerifier).digest('base64url');
  return { state, codeVerifier, codeChallenge };
}

export function isOAuthCallbackStateValid(expected: string | null, received: string | null): boolean {
  if (!expected || !received) return false;
  const expectedBytes = Buffer.from(expected, 'utf8');
  const receivedBytes = Buffer.from(received, 'utf8');
  return expectedBytes.length === receivedBytes.length && crypto.timingSafeEqual(expectedBytes, receivedBytes);
}

export async function exchangeGoogleAuthorizationCode(
  code: string,
  redirectUri: string,
  codeVerifier: string,
  signal: AbortSignal,
  fetcher: typeof fetch = fetch
): Promise<string> {
  const response = await fetcher(GOOGLE_TOKEN_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
      'User-Agent': GOOGLE_USER_AGENT,
    },
    body: new URLSearchParams({
      client_id: GOOGLE_CLIENT_ID,
      client_secret: resolveGoogleClientSecret(),
      grant_type: 'authorization_code',
      code,
      redirect_uri: redirectUri,
      code_verifier: codeVerifier,
    }),
    signal,
  });
  if (!response.ok) throw new Error(`Google token exchange failed (${response.status}).`);
  const token = accessTokenSchema.safeParse(await response.json());
  if (!token.success) throw new Error('Google did not return a valid access token.');
  return token.data.access_token;
}

export async function verifyGoogleAccountIdentity(
  accessToken: string,
  expectedEmail: string,
  signal: AbortSignal,
  fetcher: typeof fetch = fetch
): Promise<void> {
  const response = await fetcher(GOOGLE_USERINFO_URL, {
    headers: { Authorization: `Bearer ${accessToken}`, Accept: 'application/json' },
    signal,
  });
  if (!response.ok) throw new Error(`Google identity verification failed (${response.status}).`);
  const identity = googleIdentitySchema.safeParse(await response.json());
  if (!identity.success || !identity.data.email_verified || identity.data.email.toLowerCase() !== expectedEmail.trim().toLowerCase()) {
    throw new Error('The authenticated Google account does not match the selected account.');
  }
}
