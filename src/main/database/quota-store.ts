import {
  CreateQuotaAccountInput,
  QuotaAccount,
  QuotaProvider,
  UpdateQuotaAccountInput,
} from '../../shared/types';
import { QuotaStoreContext } from './context';

export interface UpdateQuotaAccountOptions {
  skipActivityLog?: boolean;
}

export interface QuotaStore {
  getQuotaAccountCount(): number;
  getQuotaAccounts(provider?: QuotaProvider, page?: { limit: number; offset?: number; recentEmails?: string[] }): QuotaAccount[];
  getQuotaAccountById(id: number): QuotaAccount | null;
  createQuotaAccount(input: CreateQuotaAccountInput): number;
  updateQuotaAccount(id: number, input: UpdateQuotaAccountInput, options?: UpdateQuotaAccountOptions): boolean;
  setQuotaResultListener(listener: ((accountId: number, snapshot: string, notify: boolean) => void) | null): void;
  updateQuotaResult(id: number, status: 'OK' | 'EXHAUSTED' | 'ERROR' | 'UNKNOWN', quotaDataJson: string, notify?: boolean): boolean;
  deleteQuotaAccount(id: number): boolean;
}

export function createQuotaStore(context: QuotaStoreContext): QuotaStore {
  let quotaResultListener: ((accountId: number, snapshot: string, notify: boolean) => void) | null = null;

  const mapRow = (row: any): QuotaAccount => ({
    id: row.id,
    provider: row.provider,
    name: row.name,
    apiKey: context.decryptCredential(row.api_key ?? null),
    cookie: context.decryptCredential(row.cookie ?? null),
    endpoint: row.endpoint,
    workspaceId: typeof row.workspace_id === 'string' ? row.workspace_id : null,
    omniConnectionId: typeof row.omni_connection_id === 'string' ? row.omni_connection_id : null,
    note: row.note,
    lastCheckedAt: row.last_checked_at,
    lastStatus: row.last_status,
    quotaData: row.quota_data,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  });

  const store: QuotaStore = {
    getQuotaAccountCount() {
      const db = context.getDb();
      if (!db) return 0;
      return Number(db.exec('SELECT COUNT(*) FROM quota_accounts')[0]?.values[0]?.[0] ?? 0);
    },

    getQuotaAccounts(provider, page) {
      const db = context.getDb();
      if (!db) return [];
      const recentEmails = [...new Set((page?.recentEmails ?? []).slice(0, 50).map(email => email.trim().toLowerCase()))];
      const priority = recentEmails.length > 0
        ? `CASE WHEN provider = 'codex' THEN CASE LOWER(TRIM(name)) ${recentEmails.map((_, index) => `WHEN ? THEN ${index}`).join(' ')} ELSE ${recentEmails.length} END ELSE ${recentEmails.length} END, `
        : '';
      const query = `SELECT * FROM quota_accounts${provider ? ' WHERE provider = ?' : ''} ORDER BY ${priority}id DESC`;
      const sql = page ? `${query} LIMIT ? OFFSET ?` : query;
      const stmt = db.prepare(sql);
      const parameters: (string | number)[] = provider ? [provider] : [];
      parameters.push(...recentEmails);
      if (page) parameters.push(Math.max(1, Math.min(50, Math.floor(Number(page.limit)) || 20)), Math.max(0, Math.floor(Number(page.offset)) || 0));
      stmt.bind(parameters);

      const items: QuotaAccount[] = [];
      while (stmt.step()) {
        items.push(mapRow(stmt.getAsObject()));
      }
      stmt.free();
      return items;
    },

    getQuotaAccountById(id) {
      const db = context.getDb();
      if (!db) return null;
      const stmt = db.prepare(`SELECT * FROM quota_accounts WHERE id = ? LIMIT 1`);
      stmt.bind([id]);
      let item: QuotaAccount | null = null;
      if (stmt.step()) {
        item = mapRow(stmt.getAsObject());
      }
      stmt.free();
      return item;
    },

    createQuotaAccount(input) {
      const db = context.getDb();
      if (!db) return 0;
      const now = Date.now();
      db.run(
        `INSERT INTO quota_accounts (provider, name, api_key, cookie, endpoint, note, created_at, updated_at, workspace_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          input.provider,
          input.name.trim(),
          context.protectCredential(input.apiKey?.trim() || null),
          context.protectCredential(input.cookie?.trim() || null),
          input.endpoint?.trim() || null,
          input.note?.trim() || null,
          now,
          now,
          input.workspaceId?.trim() || null,
        ]
      );
      const res = db.exec(`SELECT last_insert_rowid() as id`);
      const newId = (res[0]?.values[0]?.[0] as number) || 0;
      context.save();
      context.addLog('CREATE_QUOTA', 'SYSTEM', newId, `Thêm tài khoản quota ${input.provider}: ${input.name}`);
      return newId;
    },

    updateQuotaAccount(id, input, options) {
      const db = context.getDb();
      if (!db) return false;
      const current = store.getQuotaAccountById(id);
      if (!current) return false;

      const normalizeOptional = (value: string | null | undefined): string | null => value?.trim() || null;
      const fields: string[] = [];
      const values: Array<string | number | null> = [];

      const nextName = input.name?.trim();
      const nameChanged = nextName !== undefined && nextName !== '' && nextName !== current.name;
      if (nameChanged) {
        fields.push('name = ?');
        values.push(nextName);
      }

      const providerChanged = input.provider !== undefined && input.provider !== current.provider;
      if (providerChanged && input.provider !== undefined) {
        fields.push('provider = ?');
        values.push(input.provider);
        if (input.provider !== 'codex') {
          fields.push('omni_connection_id = NULL');
        }
      }

      const nextApiKey = input.apiKey !== undefined ? normalizeOptional(input.apiKey) : undefined;
      const apiKeyChanged = nextApiKey !== undefined && nextApiKey !== normalizeOptional(current.apiKey);
      if (apiKeyChanged) {
        fields.push('api_key = ?');
        values.push(context.protectCredential(nextApiKey));
      }

      const nextCookie = input.cookie !== undefined ? normalizeOptional(input.cookie) : undefined;
      const cookieChanged = nextCookie !== undefined && nextCookie !== normalizeOptional(current.cookie);
      if (cookieChanged) {
        fields.push('cookie = ?');
        values.push(context.protectCredential(nextCookie));
      }

      const nextEndpoint = input.endpoint !== undefined ? normalizeOptional(input.endpoint) : undefined;
      const endpointChanged = nextEndpoint !== undefined && nextEndpoint !== normalizeOptional(current.endpoint);
      if (endpointChanged) {
        fields.push('endpoint = ?');
        values.push(nextEndpoint);
      }

      const nextWorkspaceId = input.workspaceId !== undefined ? normalizeOptional(input.workspaceId) : undefined;
      const workspaceChanged = nextWorkspaceId !== undefined && nextWorkspaceId !== normalizeOptional(current.workspaceId);
      if (workspaceChanged) {
        fields.push('workspace_id = ?');
        values.push(nextWorkspaceId);
      }

      const nextNote = input.note !== undefined ? normalizeOptional(input.note) : undefined;
      const noteChanged = nextNote !== undefined && nextNote !== normalizeOptional(current.note);
      if (noteChanged) {
        fields.push('note = ?');
        values.push(nextNote);
      }

      if (fields.length === 0) return true;

      const credentialsChanged = providerChanged || apiKeyChanged || cookieChanged || endpointChanged || workspaceChanged;
      if (credentialsChanged) {
        fields.push("last_status = 'UNKNOWN'");
        fields.push('quota_data = NULL');
      }

      fields.push('updated_at = ?');
      values.push(Date.now());
      values.push(id);

      const hasNonCookieEdit = nameChanged || providerChanged || apiKeyChanged || endpointChanged || workspaceChanged || noteChanged;
      const shouldLog = !options?.skipActivityLog && hasNonCookieEdit;
      const runBatch = context.runInSaveBatch
        ? context.runInSaveBatch.bind(context)
        : <T>(fn: () => T): T => fn();

      return runBatch(() => {
        db.run(`UPDATE quota_accounts SET ${fields.join(', ')} WHERE id = ?`, values);
        context.save();
        if (shouldLog) {
          context.addLog('UPDATE_QUOTA', 'SYSTEM', id, `Cập nhật tài khoản quota #${id}`);
        }
        return true;
      });
    },

    setQuotaResultListener(listener) {
      quotaResultListener = listener;
    },

    updateQuotaResult(id, status, quotaDataJson, notify = false) {
      const db = context.getDb();
      if (!db) return false;
      const now = Date.now();
      db.run(
        `UPDATE quota_accounts
         SET last_status = ?, quota_data = ?, last_checked_at = ?, updated_at = ?
         WHERE id = ?`,
        [status, quotaDataJson, now, now, id]
      );
      if (db.getRowsModified() === 0) return false;
      const persistQuotaResult = context.saveQuotaResult
        ? context.saveQuotaResult.bind(context)
        : context.save.bind(context);
      persistQuotaResult();
      try { quotaResultListener?.(id, quotaDataJson, notify); }
      catch { console.warn('[AppDatabase] Quota result notification failed.'); }
      return true;
    },

    deleteQuotaAccount(id) {
      const db = context.getDb();
      if (!db) return false;
      db.run(`DELETE FROM quota_accounts WHERE id = ?`, [id]);
      context.save();
      context.addLog('DELETE', 'SYSTEM', id, `Xóa tài khoản quota #${id}`);
      return true;
    },
  };

  return store;
}
