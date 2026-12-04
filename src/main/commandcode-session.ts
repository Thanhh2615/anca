import { createHash, randomBytes } from 'crypto';
import { z } from 'zod';
import { QuotaAccount, QuotaSnapshot, BrowserSessionState, BrowserPairing, QuotaProvider } from '../shared/types';
import { OPENCODE_GO_ENDPOINT, openCodeWorkspaceSchema } from './opencode-quota';
import { CLAUDE_COOKIE_NAME, DEFAULT_CLAUDE2API_BASE_URL, importSessionKeyToClaude2Api } from './claude2api-client';

export const COMMANDCODE_COOKIE_NAME = '__Secure-commandcode_prod_.session_token';
export const COMMANDCODE_SESSION_ENDPOINT = 'https://api.commandcode.ai/auth/get-session';
export const COMMANDCODE_CREDITS_ENDPOINT = 'https://api.commandcode.ai/internal/billing/credits';
export const OPENCODE_COOKIE_NAME = '__Host-console_session';
export const OPENCODE_SESSION_ENDPOINT = 'https://opencode.ai/console/auth/session';
export { CLAUDE_COOKIE_NAME };
export const BROWSER_BRIDGE_PORT = 51889;
const sessionTokenSchema = z.string().min(1).max(8192).regex(/^[\x21-\x7E]+$/).refine((value) => !/[;,]/.test(value));
const extensionOriginSchema = z.string().regex(/^chrome-extension:\/\/[a-p]{32}$/);
const emailSchema = z.email().max(254).transform((value) => value.toLowerCase());
export const browserCookieSchema = z.object({ cookie: sessionTokenSchema.nullable(), provider: z.enum(['commandcode', 'opencode', 'claude']).default('commandcode'), workspaceId: openCodeWorkspaceSchema.optional() }).strict();
const identitySchema = z.object({ user: z.object({ id: z.string().min(1), email: emailSchema }) });

export class BrowserSessionError extends Error {
  constructor(readonly code: 'AUTHENTICATION_REQUIRED' | 'SESSION_EXPIRED' | 'NOT_FOUND' | 'CONFLICT' | 'LIMIT_REACHED' | 'PROVIDER_UNAVAILABLE', message: string) { super(message); }
}

export interface BrowserBinding {
  accountId: number;
  token: string;
  origin: string;
  userId: string;
  email: string;
  syncedAt: number | null;
  needsLogin: boolean;
  provider?: QuotaProvider;
  workspaceId?: string;
}

export const browserBindingsSchema = z.array(z.object({
  accountId: z.number().int().positive(), token: z.string().length(64), origin: extensionOriginSchema,
  userId: z.string().min(1), email: emailSchema, syncedAt: z.number().nullable(), needsLogin: z.boolean(),
  provider: z.enum(['commandcode', 'opencode', 'claude']).optional(), workspaceId: openCodeWorkspaceSchema.optional(),
}).strict()).max(50);

interface SessionDependencies {
  getAccount: (id: number) => QuotaAccount | null;
  saveCookie: (id: number, cookie: string, workspaceId?: string) => void;
  saveQuota: (id: number, snapshot: QuotaSnapshot) => void;
  verifySession: (cookie: string, provider: QuotaProvider, workspaceId?: string) => Promise<{ id: string; email: string; workspaceId?: string }>;
  checkQuota: (account: QuotaAccount) => Promise<QuotaSnapshot>;
  loadBindings: () => BrowserBinding[];
  saveBindings: (bindings: BrowserBinding[]) => void;
  onUpdated: () => void;
  now?: () => number;
}

const hashCredential = (credential: string): string => createHash('sha256').update(credential).digest('hex');

export async function verifyCommandCodeSession(cookie: string): Promise<{ id: string; email: string }> {
  const response = await fetch(COMMANDCODE_SESSION_ENDPOINT, {
    headers: { Cookie: cookie, Origin: 'https://commandcode.ai', Accept: 'application/json' },
    signal: AbortSignal.timeout(15000), redirect: 'error',
  });
  if (response.status === 401) throw new BrowserSessionError('SESSION_EXPIRED', 'Phiên Command Code đã hết hạn. Hãy đăng nhập lại.');
  if (!response.ok) throw new BrowserSessionError('PROVIDER_UNAVAILABLE', 'Không xác minh được phiên Command Code. Hãy thử lại sau.');
  const parsed = identitySchema.safeParse(await response.json());
  if (!parsed.success) throw new BrowserSessionError('SESSION_EXPIRED', 'Phiên Command Code đã hết hạn hoặc thiếu thông tin tài khoản.');
  return parsed.data.user;
}

export async function verifyBrowserSession(cookie: string, provider: QuotaProvider, workspaceId?: string): Promise<{ id: string; email: string; workspaceId?: string }> {
  if (provider === 'commandcode') return verifyCommandCodeSession(cookie);
  if (provider === 'claude') {
    const imported = await importSessionKeyToClaude2Api(cookie);
    if (!imported.success || !imported.email) {
      const errMsg = imported.error || 'Phiên Claude không hợp lệ hoặc không thể đẩy vào Claude2Api.';
      const isUnavailable = /Không kết nối được Claude2Api|HTTP 5\d\d/i.test(errMsg);
      throw new BrowserSessionError(isUnavailable ? 'PROVIDER_UNAVAILABLE' : 'SESSION_EXPIRED', errMsg);
    }
    return { id: imported.email, email: imported.email };
  }
  const response = await fetch(OPENCODE_SESSION_ENDPOINT, { headers: { Cookie: cookie, Accept: 'application/json' }, signal: AbortSignal.timeout(15000), redirect: 'error' });
  if (response.status === 401) throw new BrowserSessionError('SESSION_EXPIRED', 'Phiên OpenCode đã hết hạn. Hãy đăng nhập lại.');
  if (!response.ok) throw new BrowserSessionError('PROVIDER_UNAVAILABLE', 'Không xác minh được phiên OpenCode. Hãy thử lại sau.');
  const identity = identitySchema.safeParse(await response.json());
  if (!identity.success) throw new BrowserSessionError('SESSION_EXPIRED', 'Phiên OpenCode không có thông tin tài khoản hợp lệ.');
  const workspace = openCodeWorkspaceSchema.parse(workspaceId);
  const orgResponse = await fetch('https://opencode.ai/console/api/orgs', { headers: { Cookie: cookie, Accept: 'application/json' }, signal: AbortSignal.timeout(15000), redirect: 'error' });
  if (!orgResponse.ok) throw new BrowserSessionError('PROVIDER_UNAVAILABLE', 'Không đọc được danh sách workspace OpenCode.');
  const orgs = z.array(z.object({ id: openCodeWorkspaceSchema })).max(1000).safeParse(await orgResponse.json());
  if (!orgs.success || !orgs.data.some((org) => org.id === workspace)) throw new BrowserSessionError('CONFLICT', 'Tài khoản OpenCode không có quyền truy cập workspace đã chọn.');
  return { ...identity.data.user, workspaceId: workspace };
}

export class CommandCodeSessionService {
  private readonly bindings = new Map<string, BrowserBinding>();
  private readonly challenges = new Map<string, { accountId: number; email: string; expiresAt: number }>();
  private readonly pairingVersions = new Map<number, string>();
  private readonly pendingSyncs = new Map<number, Promise<BrowserSessionState>>();
  private readonly now: () => number;

  constructor(private readonly dependencies: SessionDependencies) {
    this.now = dependencies.now ?? Date.now;
    dependencies.loadBindings().forEach((binding) => this.bindings.set(hashCredential(binding.token), binding));
  }

  createPairing(accountId: number, email: string): BrowserPairing {
    this.requireAccount(accountId);
    const expectedEmail = emailSchema.parse(email.trim());
    this.challenges.forEach((challenge, key) => {
      if (challenge.accountId === accountId || challenge.expiresAt <= this.now()) this.challenges.delete(key);
    });
    const code = randomBytes(32).toString('hex');
    const expiresAt = this.now() + 5 * 60000;
    this.challenges.set(hashCredential(code), { accountId, email: expectedEmail, expiresAt });
    this.pairingVersions.set(accountId, hashCredential(code));
    return { code, expiresAt, port: BROWSER_BRIDGE_PORT };
  }

  async exchangePairing(code: string, origin: string, cookie: string, provider: QuotaProvider = 'commandcode', workspaceId?: string): Promise<{ token: string; email: string }> {
    extensionOriginSchema.parse(origin);
    sessionTokenSchema.parse(cookie);
    const key = hashCredential(code);
    const challenge = this.challenges.get(key);
    if (!challenge || challenge.expiresAt <= this.now()) throw new BrowserSessionError('CONFLICT', 'Mã kết nối đã hết hạn hoặc đã được sử dụng.');
    this.challenges.delete(key);
    const account = this.requireAccount(challenge.accountId);
    if (account.provider !== provider) throw new BrowserSessionError('CONFLICT', 'Dịch vụ trong extension không khớp tài khoản đã chọn.');
    const selectedWorkspace = provider === 'opencode' ? openCodeWorkspaceSchema.parse(workspaceId) : undefined;
    const cookieName = provider === 'opencode' ? OPENCODE_COOKIE_NAME : provider === 'claude' ? CLAUDE_COOKIE_NAME : COMMANDCODE_COOKIE_NAME;
    const identity = await this.dependencies.verifySession(`${cookieName}=${cookie}`, provider, selectedWorkspace);
    if (this.pairingVersions.get(challenge.accountId) !== key) throw new BrowserSessionError('CONFLICT', 'Mã kết nối đã bị hủy. Hãy tạo mã mới.');
    if (identity.email.toLowerCase() !== challenge.email) throw new BrowserSessionError('CONFLICT', 'Email đang đăng nhập không khớp email đã chọn trong app.');
    this.requireAccount(challenge.accountId);
    if (this.bindings.size >= 50 && !this.getStatus(challenge.accountId).connected) throw new BrowserSessionError('LIMIT_REACHED', 'Đã đạt giới hạn 50 kết nối.');
    const binding: BrowserBinding = {
      accountId: challenge.accountId, token: randomBytes(32).toString('hex'), origin,
      userId: identity.id, email: challenge.email, syncedAt: null, needsLogin: false, provider, workspaceId: selectedWorkspace,
    };
    this.disconnect(challenge.accountId);
    this.bindings.set(hashCredential(binding.token), binding);
    await this.applyCookie(binding, cookie, identity);
    return { token: binding.token, email: binding.email };
  }

  syncCookie(token: string, origin: string, cookie: string | null, provider: QuotaProvider = 'commandcode', workspaceId?: string): Promise<BrowserSessionState> {
    const binding = this.authenticate(token, origin);
    if ((binding.provider ?? 'commandcode') !== provider || (provider === 'opencode' && workspaceId !== binding.workspaceId)) throw new BrowserSessionError('CONFLICT', 'Dịch vụ hoặc workspace không khớp kết nối đã lưu.');
    if (cookie !== null) sessionTokenSchema.parse(cookie);
    const previous = this.pendingSyncs.get(binding.accountId) ?? Promise.resolve(this.getStatus(binding.accountId));
    const current = previous.catch(() => this.getStatus(binding.accountId)).then(() => this.applyCookie(binding, cookie));
    this.pendingSyncs.set(binding.accountId, current);
    return current.finally(() => {
      if (this.pendingSyncs.get(binding.accountId) === current) this.pendingSyncs.delete(binding.accountId);
    });
  }

  getStatus(accountId: number): BrowserSessionState {
    const binding = [...this.bindings.values()].find((item) => item.accountId === accountId);
    return { accountId, connected: Boolean(binding), email: binding?.email ?? null, syncedAt: binding?.syncedAt ?? null, needsLogin: binding?.needsLogin ?? false };
  }

  disconnect(accountId: number): void {
    this.pairingVersions.delete(accountId);
    this.bindings.forEach((binding, key) => { if (binding.accountId === accountId) this.bindings.delete(key); });
    this.challenges.forEach((challenge, key) => { if (challenge.accountId === accountId) this.challenges.delete(key); });
    this.persist();
    this.dependencies.onUpdated();
  }

  markAuthenticationRequired(accountId: number): void {
    const binding = [...this.bindings.values()].find((item) => item.accountId === accountId);
    if (!binding || binding.needsLogin) return;
    binding.needsLogin = true;
    this.persist();
    this.dependencies.onUpdated();
  }

  private authenticate(token: string, origin: string): BrowserBinding {
    const binding = this.bindings.get(hashCredential(token));
    if (!binding || binding.origin !== origin) throw new BrowserSessionError('AUTHENTICATION_REQUIRED', 'Kết nối không hợp lệ. Hãy kết nối lại extension.');
    const account = this.requireAccount(binding.accountId);
    if (account.provider !== (binding.provider ?? 'commandcode')) throw new BrowserSessionError('CONFLICT', 'Dịch vụ tài khoản đã thay đổi. Hãy kết nối lại extension.');
    return binding;
  }

  private requireAccount(id: number): QuotaAccount {
    const account = this.dependencies.getAccount(id);
    if (!account || !['commandcode', 'opencode', 'claude'].includes(account.provider)) throw new BrowserSessionError('NOT_FOUND', 'Không tìm thấy tài khoản quota.');
    return account;
  }

  private persist(): void {
    this.dependencies.saveBindings([...this.bindings.values()]);
  }

  private async applyCookie(binding: BrowserBinding, cookie: string | null, verifiedIdentity?: { id: string; email: string }): Promise<BrowserSessionState> {
    this.authenticate(binding.token, binding.origin);
    if (cookie === null) {
      this.markAuthenticationRequired(binding.accountId);
      return this.getStatus(binding.accountId);
    }
    const provider = binding.provider ?? 'commandcode';
    const cookieName = provider === 'opencode' ? OPENCODE_COOKIE_NAME : provider === 'claude' ? CLAUDE_COOKIE_NAME : COMMANDCODE_COOKIE_NAME;
    const cookieHeader = `${cookieName}=${cookie}`;
    const identity = verifiedIdentity ?? await this.dependencies.verifySession(cookieHeader, provider, binding.workspaceId);
    this.authenticate(binding.token, binding.origin);
    if (identity.id !== binding.userId || identity.email.toLowerCase() !== binding.email) {
      throw new BrowserSessionError('CONFLICT', 'Trình duyệt đang đăng nhập tài khoản khác. Cookie cũ được giữ nguyên.');
    }
    const account = this.requireAccount(binding.accountId);
    const changed = account.cookie !== cookieHeader;
    const normalizeWorkspace = (value: string | null | undefined): string | null => value?.trim() || null;
    // Normalize SQL NULL vs absent commandcode workspaceId so unchanged cookies never trigger DB rewrites.
    const workspaceChanged = normalizeWorkspace(account.workspaceId) !== normalizeWorkspace(binding.workspaceId);
    const needsCheck = changed || workspaceChanged || binding.needsLogin || !account.lastCheckedAt || this.now() - account.lastCheckedAt >= 60000;
    const defaultEndpoint = provider === 'opencode'
      ? OPENCODE_GO_ENDPOINT
      : provider === 'claude'
        ? `${DEFAULT_CLAUDE2API_BASE_URL}/api/accounts`
        : COMMANDCODE_CREDITS_ENDPOINT;
    const snapshot = needsCheck ? await this.dependencies.checkQuota({ ...account, cookie: cookieHeader, apiKey: null, workspaceId: binding.workspaceId, endpoint: defaultEndpoint }) : null;
    this.authenticate(binding.token, binding.origin);
    if (changed || workspaceChanged) this.dependencies.saveCookie(binding.accountId, cookieHeader, binding.workspaceId);
    if (snapshot) this.dependencies.saveQuota(binding.accountId, snapshot);
    binding.syncedAt = this.now();
    binding.needsLogin = snapshot?.authRequired ?? false;
    this.persist();
    this.dependencies.onUpdated();
    return this.getStatus(binding.accountId);
  }
}
