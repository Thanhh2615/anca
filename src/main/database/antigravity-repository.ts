import {
  AccountSource,
  AntigravityAccount,
  CreateAntigravityInput,
} from '../../shared/types';
import { appendDefinedAssignment } from './account-update';
import { AntigravityRepositoryContext } from './context';

export interface AntigravityRepository {
  getAntigravityAccounts(filter?: { search?: string; verificationStatus?: string; archived?: boolean }): AntigravityAccount[];
  createAntigravityAccount(data: CreateAntigravityInput): number;
  createAntigravityAccountsBulk(items: CreateAntigravityInput[]): { count: number; ids: number[] };
  updateAntigravityAccount(id: number, data: Partial<AntigravityAccount>): boolean;
  getAntigravityAccountById(id: number): AntigravityAccount | null;
  saveAntigravityCheckResult(
    id: number,
    data: {
      checkStatus?: string;
      checkHealth?: string | null;
      checkReason?: string | null;
      verificationStatus?: string;
      quotaPlan?: string;
      notes?: string;
      source?: AccountSource;
      syncedAt?: string | null;
    }
  ): AntigravityAccount | null;
  deleteAntigravityAccount(id: number): boolean;
  archiveAntigravityAccount(id: number): boolean;
  restoreAntigravityAccount(id: number): boolean;
}

export function createAntigravityRepository(context: AntigravityRepositoryContext): AntigravityRepository {
  const repository: AntigravityRepository = {
    getAntigravityAccounts(filter) {
      const db = context.getDb();
      if (!db) return [];
      let query = `SELECT * FROM antigravity_accounts WHERE deleted_at IS NULL`;
      const params: any[] = [];

      if (filter?.verificationStatus && filter.verificationStatus !== 'ALL') {
        query += ` AND verification_status = ?`;
        params.push(filter.verificationStatus);
      }

      if (filter?.archived === true) {
        query += ` AND is_archived = 1`;
      } else if (filter?.archived === false) {
        query += ` AND (is_archived = 0 OR is_archived IS NULL)`;
      }

      if (filter?.search && filter.search.trim() !== '') {
        const s = `%${filter.search.trim().toLowerCase()}%`;
        query += ` AND (LOWER(google_email) LIKE ? OR LOWER(COALESCE(phone_masked, '')) LIKE ? OR LOWER(COALESCE(notes, '')) LIKE ?)`;
        params.push(s, s, s);
      }

      query += ` ORDER BY id DESC`;

      const stmt = db.prepare(query);
      stmt.bind(params);
      const results: AntigravityAccount[] = [];
      while (stmt.step()) {
        const account = context.parseAntigravityAccountRow(stmt.getAsObject());
        results.push({
          ...account,
          password: context.decryptCredential(account.password ?? null),
          two_factor_secret: context.decryptCredential(account.two_factor_secret ?? null),
        });
      }
      stmt.free();
      return results;
    },

    createAntigravityAccount(data) {
      const db = context.getDb();
      if (!db) return 0;
      const now = new Date().toISOString();
      const phone = data.phone_masked?.trim() || null;

      db.run(
        `INSERT INTO antigravity_accounts
         (google_email, phone_masked, password, two_factor_secret, verification_status, quota_plan, trial_end_date, check_status, last_checked_at, notes, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'UNKNOWN', NULL, ?, ?, ?)`,
        [
          data.google_email.trim(),
          phone,
          context.protectCredential(data.password?.trim() || null),
          context.protectCredential(data.two_factor_secret?.trim() || null),
          data.verification_status || 'VERIFIED',
          data.quota_plan || 'FREE',
          data.trial_end_date || null,
          data.notes || null,
          now,
          now,
        ]
      );
      const res = db.exec("SELECT last_insert_rowid() as id");
      const id = res[0]?.values[0]?.[0] as number;
      context.save();

      context.addLog(
        'CREATE_ANTIGRAVITY',
        'ANTIGRAVITY',
        id,
        `Thêm tài khoản Antigravity: ${data.google_email}`,
        data
      );
      return id;
    },

    createAntigravityAccountsBulk(items) {
      const db = context.getDb();
      if (!db || items.length === 0) return { count: 0, ids: [] };
      const now = new Date().toISOString();
      const createdIds: number[] = [];

      for (const item of items) {
        try {
          const phone = item.phone_masked?.trim() || null;

          db.run(
            `INSERT OR IGNORE INTO antigravity_accounts
             (google_email, phone_masked, password, two_factor_secret, verification_status, quota_plan, trial_end_date, check_status, last_checked_at, notes, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, 'UNKNOWN', NULL, ?, ?, ?)`,
            [
              item.google_email.trim(),
              phone,
              context.protectCredential(item.password?.trim() || null),
              context.protectCredential(item.two_factor_secret?.trim() || null),
              item.verification_status || 'VERIFIED',
              item.quota_plan || 'FREE',
              item.trial_end_date || null,
              item.notes || null,
              now,
              now,
            ]
          );

          if (db.getRowsModified() === 0) continue;

          const res = db.exec("SELECT last_insert_rowid() as id");
          const id = res[0]?.values[0]?.[0] as number;
          if (id) {
            createdIds.push(id);
          }
        } catch (err) {
          console.error('Error inserting antigravity bulk row:', err);
        }
      }

      context.save();
      context.addLog(
        'BULK_CREATE_ANTIGRAVITY',
        'ANTIGRAVITY',
        null,
        `Thêm hàng loạt ${createdIds.length}/${items.length} tài khoản Antigravity`,
        { count: createdIds.length, total: items.length }
      );
      return { count: createdIds.length, ids: createdIds };
    },

    updateAntigravityAccount(id, data) {
      const db = context.getDb();
      if (!db) return false;
      const now = new Date().toISOString();
      const fields: string[] = [];
      const values: any[] = [];

      appendDefinedAssignment(fields, values, 'verification_status = ?', data.verification_status);
      appendDefinedAssignment(fields, values, 'quota_plan = ?', data.quota_plan);
      if (data.trial_end_date !== undefined) {
        appendDefinedAssignment(fields, values, 'trial_end_date = ?', data.trial_end_date || null);
      }
      if (data.phone_masked !== undefined) {
        appendDefinedAssignment(fields, values, 'phone_masked = ?', data.phone_masked?.trim() || null);
      }
      if (data.password !== undefined) {
        appendDefinedAssignment(fields, values, 'password = ?', context.protectCredential(data.password ?? null));
      }
      if (data.two_factor_secret !== undefined) {
        appendDefinedAssignment(fields, values, 'two_factor_secret = ?', context.protectCredential(data.two_factor_secret ?? null));
      }
      appendDefinedAssignment(fields, values, 'notes = ?', data.notes);
      appendDefinedAssignment(fields, values, 'check_status = ?', data.check_status);
      appendDefinedAssignment(fields, values, 'last_checked_at = ?', data.last_checked_at);
      if (data.is_used_for_chatgpt !== undefined) {
        appendDefinedAssignment(fields, values, 'is_used_for_chatgpt = ?', data.is_used_for_chatgpt ? 1 : 0);
      }

      if (fields.length === 0) return true;

      fields.push('updated_at = ?');
      values.push(now);
      values.push(id);

      db.run(`UPDATE antigravity_accounts SET ${fields.join(', ')} WHERE id = ?`, values);
      context.save();

      context.addLog(
        'UPDATE_ANTIGRAVITY',
        'ANTIGRAVITY',
        id,
        `Cập nhật tài khoản Antigravity #${id}`,
        data
      );
      return true;
    },

    getAntigravityAccountById(id) {
      const db = context.getDb();
      if (!db) return null;
      const stmt = db.prepare('SELECT * FROM antigravity_accounts WHERE id = ?');
      stmt.bind([id]);
      let result: AntigravityAccount | null = null;
      if (stmt.step()) {
        const account = context.parseAntigravityAccountRow(stmt.getAsObject());
        result = {
          ...account,
          password: context.decryptCredential(account.password ?? null),
          two_factor_secret: context.decryptCredential(account.two_factor_secret ?? null),
        };
      }
      stmt.free();
      return result;
    },

    saveAntigravityCheckResult(id, data) {
      const db = context.getDb();
      if (!db) return null;
      const now = new Date().toISOString();
      const fields: string[] = ['last_checked_at = ?'];
      const values: any[] = [now];

      if (data.checkStatus !== undefined) {
        fields.push('check_status = ?');
        values.push(data.checkStatus);
      }
      if (data.checkHealth !== undefined) {
        fields.push('check_health = ?');
        values.push(data.checkHealth);
      }
      if (data.checkReason !== undefined) {
        fields.push('check_reason = ?');
        values.push(data.checkReason);
      }

      if (data.verificationStatus) {
        fields.push('verification_status = ?');
        values.push(data.verificationStatus);
      }
      if (data.quotaPlan) {
        fields.push('quota_plan = ?');
        values.push(data.quotaPlan);
      }
      if (data.notes !== undefined) {
        fields.push('notes = ?');
        values.push(data.notes);
      }
      if (data.source) {
        fields.push('source = ?');
        values.push(data.source);
      }
      if (data.syncedAt !== undefined) {
        fields.push('synced_at = ?');
        values.push(data.syncedAt);
      }

      fields.push('updated_at = ?');
      values.push(now);
      values.push(id);

      db.run(`UPDATE antigravity_accounts SET ${fields.join(', ')} WHERE id = ?`, values);
      context.save();

      context.addLog(
        'CHECK_ANTIGRAVITY',
        'ANTIGRAVITY',
        id,
        `Kiểm tra nick Antigravity #${id} kết quả: ${data.checkStatus}`,
        data
      );

      return repository.getAntigravityAccountById(id);
    },

    deleteAntigravityAccount(id) {
      const db = context.getDb();
      if (!db) return false;
      const now = new Date().toISOString();
      db.run('UPDATE antigravity_accounts SET deleted_at = ?, updated_at = ? WHERE id = ?', [now, now, id]);
      context.save();
      context.addLog('DELETE_ANTIGRAVITY', 'ANTIGRAVITY', id, `Xoá tài khoản Antigravity #${id}`);
      return true;
    },

    archiveAntigravityAccount(id) {
      const db = context.getDb();
      if (!db) return false;
      const now = new Date().toISOString();
      db.run('UPDATE antigravity_accounts SET is_archived = 1, updated_at = ? WHERE id = ?', [now, id]);
      context.save();
      context.addLog('ARCHIVE_ANTIGRAVITY', 'ANTIGRAVITY', id, `Chuyển nick Antigravity #${id} vào kho`);
      return true;
    },

    restoreAntigravityAccount(id) {
      const db = context.getDb();
      if (!db) return false;
      const now = new Date().toISOString();
      db.run('UPDATE antigravity_accounts SET is_archived = 0, updated_at = ? WHERE id = ?', [now, id]);
      context.save();
      context.addLog('RESTORE_ANTIGRAVITY', 'ANTIGRAVITY', id, `Khôi phục nick Antigravity #${id}`);
      return true;
    },
  };

  return repository;
}
