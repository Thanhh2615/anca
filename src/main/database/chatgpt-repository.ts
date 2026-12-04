import { z } from 'zod';
import {
  ChatGPTAccount,
  ChangeEmailInput,
  CreateChatGPTInput,
} from '../../shared/types';
import { StoredChatGPTLogin } from '../account-lookup';
import { appendDefinedAssignment } from './account-update';
import { ChatGPTRepositoryContext } from './context';

export interface ChatGPTRepository {
  getChatGPTLoginByEmail(email: string): { account: StoredChatGPTLogin | null; error?: string };
  getChatGPTAccounts(filter?: { search?: string; status?: string; isEmailChanged?: boolean; archived?: boolean }): ChatGPTAccount[];
  createChatGPTAccountsBulk(items: CreateChatGPTInput[]): { count: number; ids: number[] };
  updateChatGPTAccount(id: number, data: Partial<ChatGPTAccount>): boolean;
  deleteChatGPTAccount(id: number): boolean;
  archiveChatGPTAccount(id: number): boolean;
  restoreChatGPTAccount(id: number): boolean;
  changeChatGPTEmail(input: ChangeEmailInput): boolean;
}

export function createChatGPTRepository(context: ChatGPTRepositoryContext): ChatGPTRepository {
  return {
    getChatGPTLoginByEmail(email) {
      const db = context.getDb();
      if (!db) return { account: null, error: 'Chưa mở được dữ liệu tài khoản.' };
      const normalized = email.trim().toLowerCase();
      const statement = db.prepare(`SELECT original_email, current_email, password, two_factor_secret FROM chatgpt_accounts
        WHERE deleted_at IS NULL AND (LOWER(TRIM(current_email)) = ? OR LOWER(TRIM(original_email)) = ?)
        ORDER BY id DESC LIMIT 2`);
      try {
        statement.bind([normalized, normalized]);
        if (!statement.step()) return { account: null, error: 'Không tìm thấy Gmail này trong tài khoản ChatGPT Codex đã lưu.' };
        const row = z.object({ original_email: z.string(), current_email: z.string(), password: z.string().nullable(), two_factor_secret: z.string().nullable() }).parse(statement.getAsObject());
        if (statement.step()) return { account: null, error: 'Email trùng nhiều tài khoản. Hãy kiểm tra lại trong Anca.' };
        return { account: {
          email: row.current_email,
          originalEmail: row.original_email,
          password: context.decryptCredential(row.password),
          secret: context.decryptCredential(row.two_factor_secret),
        } };
      } finally { statement.free(); }
    },

    getChatGPTAccounts(filter) {
      const db = context.getDb();
      if (!db) return [];
      let query = `
        SELECT
          c.id, c.original_email, c.current_email, c.password, c.two_factor_secret,
          c.is_email_changed, c.no_phone_update, c.trial_start_date, c.trial_end_date, c.status,
          c.plan, c.check_status, c.last_checked_at, c.check_health, c.check_reason,
          c.source, c.synced_at,
          c.linked_card_id, c.notes, c.created_at, c.updated_at,
          c.is_archived, c.deleted_at,
          b.card_last4, b.alias as card_alias, b.bank_name
        FROM chatgpt_accounts c
        LEFT JOIN bank_cards b ON c.linked_card_id = b.id
        WHERE c.deleted_at IS NULL
      `;
      const params: any[] = [];

      if (filter?.status && filter.status !== 'ALL') {
        query += ` AND c.status = ?`;
        params.push(filter.status);
      }

      if (filter?.isEmailChanged !== undefined) {
        query += ` AND c.is_email_changed = ?`;
        params.push(filter.isEmailChanged ? 1 : 0);
      }

      if (filter?.archived === true) {
        query += ` AND c.is_archived = 1`;
      } else if (filter?.archived === false) {
        query += ` AND (c.is_archived = 0 OR c.is_archived IS NULL)`;
      }

      if (filter?.search && filter.search.trim() !== '') {
        const s = `%${filter.search.trim().toLowerCase()}%`;
        query += ` AND (LOWER(c.original_email) LIKE ? OR LOWER(c.current_email) LIKE ? OR LOWER(COALESCE(c.notes, '')) LIKE ? OR LOWER(COALESCE(b.alias, '')) LIKE ?)`;
        params.push(s, s, s, s);
      }

      query += ` ORDER BY c.id DESC`;

      const stmt = db.prepare(query);
      stmt.bind(params);
      const results: ChatGPTAccount[] = [];
      while (stmt.step()) {
        const account = context.parseChatGPTAccountRow(stmt.getAsObject());
        results.push({
          ...account,
          password: context.decryptCredential(account.password ?? null),
          two_factor_secret: context.decryptCredential(account.two_factor_secret ?? null),
        });
      }
      stmt.free();
      return results;
    },

    createChatGPTAccountsBulk(items) {
      const db = context.getDb();
      if (!db) return { count: 0, ids: [] };
      const now = new Date().toISOString();
      const insertedIds: number[] = [];

      for (const item of items) {
        db.run(
          `INSERT INTO chatgpt_accounts
           (original_email, current_email, password, two_factor_secret, is_email_changed, trial_start_date, trial_end_date, status, plan, notes, created_at, updated_at)
           VALUES (?, ?, ?, ?, 0, ?, ?, 'ACTIVE', ?, ?, ?, ?)`,
          [
            item.original_email.trim(),
            item.original_email.trim(),
            context.protectCredential(item.password || ''),
            context.protectCredential(item.two_factor_secret || ''),
            item.trial_start_date || now.split('T')[0],
            item.trial_end_date || '',
            item.plan || null,
            item.notes || '',
            now,
            now,
          ]
        );
        const res = db.exec("SELECT last_insert_rowid() as id");
        const id = res[0]?.values[0]?.[0] as number;
        if (id) insertedIds.push(id);
      }

      context.save();
      context.addLog(
        'BULK_INSERT',
        'CHATGPT',
        null,
        `Nhập thành công ${insertedIds.length} tài khoản ChatGPT Trial`,
        { count: insertedIds.length }
      );

      return { count: insertedIds.length, ids: insertedIds };
    },

    updateChatGPTAccount(id, data) {
      const db = context.getDb();
      if (!db) return false;
      const now = new Date().toISOString();
      const fields: string[] = [];
      const values: any[] = [];

      appendDefinedAssignment(fields, values, 'status = ?', data.status);
      if (data.no_phone_update !== undefined) {
        appendDefinedAssignment(fields, values, 'no_phone_update = ?', data.no_phone_update ? 1 : 0);
      }
      appendDefinedAssignment(fields, values, 'plan = ?', data.plan);
      if (data.trial_end_date !== undefined) {
        appendDefinedAssignment(fields, values, 'trial_end_date = ?', data.trial_end_date || '');
      }
      appendDefinedAssignment(fields, values, 'trial_start_date = ?', data.trial_start_date);
      if (data.password !== undefined) {
        appendDefinedAssignment(fields, values, 'password = ?', context.protectCredential(data.password));
      }
      if (data.two_factor_secret !== undefined) {
        appendDefinedAssignment(fields, values, 'two_factor_secret = ?', context.protectCredential(data.two_factor_secret));
      }
      appendDefinedAssignment(fields, values, 'notes = ?', data.notes);
      appendDefinedAssignment(fields, values, 'linked_card_id = ?', data.linked_card_id);
      appendDefinedAssignment(fields, values, 'check_status = ?', data.check_status);
      appendDefinedAssignment(fields, values, 'last_checked_at = ?', data.last_checked_at);

      if (fields.length === 0) return true;

      fields.push('updated_at = ?');
      values.push(now);
      values.push(id);

      db.run(`UPDATE chatgpt_accounts SET ${fields.join(', ')} WHERE id = ?`, values);
      context.save();

      context.addLog(
        'UPDATE_ACCOUNT',
        'CHATGPT',
        id,
        `Cập nhật thông tin tài khoản ChatGPT #${id}`,
        data
      );
      return true;
    },

    deleteChatGPTAccount(id) {
      const db = context.getDb();
      if (!db) return false;
      const now = new Date().toISOString();
      const stmt = db.prepare('SELECT current_email, original_email FROM chatgpt_accounts WHERE id = ?');
      stmt.bind([id]);
      let email1 = '';
      let email2 = '';
      if (stmt.step()) {
        const row = stmt.getAsObject() as any;
        email1 = String(row.current_email || '').trim().toLowerCase();
        email2 = String(row.original_email || '').trim().toLowerCase();
      }
      stmt.free();

      db.run('UPDATE chatgpt_accounts SET deleted_at = ?, updated_at = ? WHERE id = ?', [now, now, id]);

      if (email1 || email2) {
        db.run(
          `DELETE FROM quota_accounts WHERE provider = 'codex' AND (LOWER(TRIM(name)) = ? OR LOWER(TRIM(name)) = ?)`,
          [email1 || email2, email2 || email1]
        );
      }

      context.save();
      context.addLog('DELETE_ACCOUNT', 'CHATGPT', id, `Xoá tài khoản ChatGPT #${id}`);
      return true;
    },

    archiveChatGPTAccount(id) {
      const db = context.getDb();
      if (!db) return false;
      const now = new Date().toISOString();
      const stmt = db.prepare('SELECT current_email, original_email FROM chatgpt_accounts WHERE id = ?');
      stmt.bind([id]);
      let email1 = '';
      let email2 = '';
      if (stmt.step()) {
        const row = stmt.getAsObject() as any;
        email1 = String(row.current_email || '').trim().toLowerCase();
        email2 = String(row.original_email || '').trim().toLowerCase();
      }
      stmt.free();

      db.run('UPDATE chatgpt_accounts SET is_archived = 1, updated_at = ? WHERE id = ?', [now, id]);

      if (email1 || email2) {
        db.run(
          `DELETE FROM quota_accounts WHERE provider = 'codex' AND (LOWER(TRIM(name)) = ? OR LOWER(TRIM(name)) = ?)`,
          [email1 || email2, email2 || email1]
        );
      }

      context.save();
      context.addLog('ARCHIVE_CHATGPT', 'CHATGPT', id, `Chuyển tài khoản ChatGPT #${id} vào kho`);
      return true;
    },

    restoreChatGPTAccount(id) {
      const db = context.getDb();
      if (!db) return false;
      const now = new Date().toISOString();
      db.run('UPDATE chatgpt_accounts SET is_archived = 0, updated_at = ? WHERE id = ?', [now, id]);
      context.save();
      context.addLog('RESTORE_CHATGPT', 'CHATGPT', id, `Khôi phục tài khoản ChatGPT #${id}`);
      void context.syncCodexQuotaAccounts();
      return true;
    },

    changeChatGPTEmail(input) {
      const db = context.getDb();
      if (!db) return false;
      const now = new Date().toISOString();
      const newEmail = input.newEmail.trim();

      const stmt = db.prepare('SELECT current_email, original_email FROM chatgpt_accounts WHERE id = ?');
      stmt.bind([input.accountId]);
      let oldEmail = '';
      if (stmt.step()) {
        const row = stmt.getAsObject() as any;
        oldEmail = String(row.current_email || row.original_email || '').trim().toLowerCase();
      }
      stmt.free();

      db.run(
        `UPDATE chatgpt_accounts 
         SET current_email = ?, is_email_changed = 1, notes = COALESCE(notes, '') || ?, updated_at = ?
         WHERE id = ?`,
        [newEmail, input.notes ? `\n[Đổi email: ${newEmail}] ${input.notes}` : `\n[Đổi email: ${newEmail}]`, now, input.accountId]
      );

      if (oldEmail) {
        db.run(
          `UPDATE quota_accounts SET name = ?, updated_at = ? WHERE provider = 'codex' AND LOWER(TRIM(name)) = ?`,
          [newEmail, Date.now(), oldEmail]
        );
      }

      db.run(
        `UPDATE antigravity_accounts SET is_used_for_chatgpt = 1, updated_at = ? WHERE LOWER(TRIM(google_email)) = LOWER(TRIM(?))`,
        [now, newEmail]
      );

      context.save();

      context.addLog(
        'CHANGE_EMAIL',
        'CHATGPT',
        input.accountId,
        `Đổi email tài khoản ChatGPT #${input.accountId} thành: ${newEmail}`,
        { newEmail, notes: input.notes }
      );
      return true;
    },
  };
}
