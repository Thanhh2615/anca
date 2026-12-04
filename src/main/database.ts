import initSqlJs, { Database } from 'sql.js';
import * as fs from 'fs';
import * as os from 'node:os';
import * as path from 'path';
import * as crypto from 'node:crypto';
import { app } from 'electron';
import { OmniConnection, OmniRouteAccess, OmniRouteClient } from './omniroute-client';
import { resolveAppDataRoot } from './profile-paths';
import { classifyOmniUsage, createUnknownHealth, isCodexConnection, isAntigravityConnection, OmniHealthResult, selectOmniConnections } from './omniroute-health';
import {
  probeCockpitAccount,
  readCockpitAccounts,
  readCockpitCodexQuotaSnapshot,
  type CockpitAccount,
  type CockpitCodexQuotaResult,
} from './cockpit-client';
import { z } from 'zod';
import {
  ChatGPTAccount,
  AntigravityAccount,
  BankCard,
  CardFundingType,
  CARD_FUNDING_TYPES,
  isCardFundingType,
  ActivityLog,
  CardRecommendation,
  DashboardSummary,
  CreateChatGPTInput,
  CreateAntigravityInput,
  CreateCardInput,
  ChangeEmailInput,
  ConfirmLinkCardInput,
  OmniRouteSyncResult,
  QuotaAccount,
  QuotaProvider,
  QuotaSnapshot,
  CreateQuotaAccountInput,
  UpdateQuotaAccountInput,
  CockpitInventoryAccount,
  AccountSource,
} from '../shared/types';
import { lookupBin } from '../shared/bin-lookup';
import { CredentialStorage, electronCredentialStorage } from './credential-storage';
import { isCardExpired } from '../shared/card-expiry';
import { ExpiringTrialAccount, readActivityLogs, readDashboardSummary, readExpiringTrialAccounts } from './database/read-models';
import { ReadModelContext } from './database/context';
import { createChatGPTRepository } from './database/chatgpt-repository';
import { createAntigravityRepository } from './database/antigravity-repository';
import { createQuotaStore, UpdateQuotaAccountOptions } from './database/quota-store';
import { containsPanOrCvvPattern } from '../shared/card-vault';

export const CARD_VAULT_V3_MIGRATION_ID = 'card_vault_v3_phone_approval';

export type CardVaultPolicyMode = 'V2_PASSKEY' | 'V3_PHONE_APPROVAL';

function parseCardVaultPolicyMode(value: unknown): CardVaultPolicyMode | null {
  return value === 'V2_PASSKEY' || value === 'V3_PHONE_APPROVAL' ? value : null;
}

export interface CardVaultPhoneDeviceRow {
  deviceId: string;
  vaultId: string;
  label: string;
  deviceTokenHash: string;
  status: 'ACTIVE' | 'REVOKED';
  createdAt: string;
  lastSeenAt: string | null;
  revokedAt: string | null;
}

export interface CardVaultPhoneProtectorRow {
  protectorId: string;
  vaultId: string;
  deviceId: string;
  keyId: string;
  deviceKeyId: string;
  protectorGeneration: number;
  envelopeJson: string;
  status: 'ACTIVE' | 'REVOKED';
  createdAt: string;
  updatedAt: string;
}

export interface CardVaultRecoveryCodeRow {
  recoveryId: string;
  vaultId: string;
  codeLookupHash: string;
  saltBase64: string;
  kdfParamsJson: string;
  envelopeJson: string;
  usedAt: string | null;
  revokedAt: string | null;
  createdAt: string;
}

export interface CardVaultRequestRow {
  requestId: string;
  vaultId: string;
  deviceId: string;
  actionType: string;
  cardId: number | null;
  cardUid: string | null;
  payloadDigest: string;
  transcriptHash: string;
  state: string;
  attempts: number;
  createdAt: string;
  expiresAt: string;
  consumedAt: string | null;
  traceId: string;
}

function redactSensitiveLogDetails(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(redactSensitiveLogDetails);
  if (typeof value === 'string') {
    return containsPanOrCvvPattern(value) ? '[REDACTED_CARD_DATA]' : value;
  }
  if (typeof value !== 'object' || value === null) return value;
  return Object.fromEntries(Object.entries(value).map(([key, nestedValue]) => [
    key,
    /password|two.?factor|secret|token|cookie|api.?key|authorization|pan|full.?pan|otp|recovery|envelope|cipher|cvv|cvc/i.test(key)
      ? '[REDACTED]'
      : redactSensitiveLogDetails(nestedValue),
  ]));
}

function sanitizeLogDetailsJson(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    return JSON.stringify(redactSensitiveLogDetails(JSON.parse(value)));
  } catch {
    return containsPanOrCvvPattern(value) ? '[REDACTED_CARD_DATA]' : value;
  }
}

const nullableStringSchema = z.string().nullable().optional();
type SqlBindValue = string | number | Uint8Array | null;

function toBankCardStatus(value: unknown): BankCard['status'] {
  if (value === 'BLOCKED' || value === 'EXPIRED' || value === 'ACTIVE') return value;
  return 'ACTIVE';
}

function mapBankCardRow(row: Record<string, unknown>): BankCard {
  return {
    id: Number(row.id),
    card_uid: typeof row.card_uid === 'string' ? row.card_uid : undefined,
    alias: String(row.alias ?? ''),
    bin_6: String(row.bin_6 ?? ''),
    card_last4: String(row.card_last4 ?? ''),
    bank_name: typeof row.bank_name === 'string' ? row.bank_name : null,
    card_type: typeof row.card_type === 'string' ? row.card_type : null,
    funding_type: isCardFundingType(row.funding_type) ? row.funding_type : null,
    expiry_month_year: typeof row.expiry_month_year === 'string' ? row.expiry_month_year : null,
    usage_count: Number(row.usage_count ?? 0),
    last_used_at: typeof row.last_used_at === 'string' ? row.last_used_at : null,
    status: toBankCardStatus(row.status),
    notes: typeof row.notes === 'string' ? row.notes : null,
    has_full_number: Number(row.has_full_number_flag) === 1,
    has_secret_note: Number(row.has_secret_note_flag) === 1,
    created_at: String(row.created_at ?? ''),
    updated_at: String(row.updated_at ?? ''),
    active_linked_accounts_count: Number(row.active_linked_accounts_count ?? 0),
  };
}
const chatgptAccountRowSchema = z.object({
  id: z.number(), original_email: z.string(), current_email: z.string(), password: nullableStringSchema,
  two_factor_secret: nullableStringSchema, is_email_changed: z.number(), no_phone_update: z.number().optional(),
  trial_start_date: nullableStringSchema, trial_end_date: nullableStringSchema,
  status: z.enum(['ACTIVE', 'HOLD', 'EXPIRED', 'DIE_SUB']), plan: nullableStringSchema,
  check_status: z.enum(['ALIVE', 'DIE', 'UNKNOWN']).optional(), check_health: nullableStringSchema,
  check_reason: nullableStringSchema, last_checked_at: nullableStringSchema,
  source: z.enum(['MANUAL', 'OMNIROUTE', 'COCKPIT', 'OMNIROUTE_COCKPIT']), synced_at: nullableStringSchema,
  linked_card_id: z.number().nullable().optional(), card_last4: nullableStringSchema,
  card_alias: nullableStringSchema, bank_name: nullableStringSchema, notes: nullableStringSchema,
  created_at: z.string(), updated_at: z.string(), is_archived: z.number().optional(), deleted_at: nullableStringSchema,
}).passthrough();
const antigravityAccountRowSchema = z.object({
  id: z.number(), google_email: z.string(), phone_masked: nullableStringSchema, password: nullableStringSchema,
  two_factor_secret: nullableStringSchema,
  verification_status: z.string(), quota_plan: z.string(), trial_end_date: nullableStringSchema,
  check_status: z.enum(['ALIVE', 'DIE', 'UNKNOWN']).optional(), last_checked_at: nullableStringSchema,
  source: z.enum(['MANUAL', 'OMNIROUTE', 'COCKPIT', 'OMNIROUTE_COCKPIT']), synced_at: nullableStringSchema, notes: nullableStringSchema,
  created_at: z.string(), updated_at: z.string(), is_archived: z.number().optional(), deleted_at: nullableStringSchema,
  check_health: nullableStringSchema, check_reason: nullableStringSchema, is_used_for_chatgpt: z.number().optional(),
}).passthrough();

export class AppDatabase {
  private db: Database | null = null;
  private SQL: Awaited<ReturnType<typeof initSqlJs>> | null = null;
  private lastPersistedData: Uint8Array | null = null;
  private dbPath: string;
  private saveBatchDepth = 0;
  private quotaSweepDepth = 0;
  private hasPendingSave = false;
  private scopedConnectionsLoader: (() => Promise<OmniConnection[]>) | null = null;
  private deadAccountListener: ((account: { email: string; provider: string; plan?: string | null }, notify: boolean) => void) | null = null;
  private readonly effectiveCockpitRoot: string | undefined;
  private readonly chatgptRepository = createChatGPTRepository({
    getDb: () => this.db,
    protectCredential: (value) => this.protectCredential(value),
    decryptCredential: (value) => this.credentialStorage.decrypt(value),
    parseChatGPTAccountRow: (row) => chatgptAccountRowSchema.parse(row),
    save: () => this.save(),
    addLog: (actionType, entityType, entityId, description, details) => this.addLog(actionType, entityType, entityId, description, details),
    syncCodexQuotaAccounts: () => this.syncCodexQuotaAccounts(),
  });
  private readonly antigravityRepository = createAntigravityRepository({
    getDb: () => this.db,
    protectCredential: (value) => this.protectCredential(value),
    decryptCredential: (value) => this.credentialStorage.decrypt(value),
    parseAntigravityAccountRow: (row) => antigravityAccountRowSchema.parse(row),
    save: () => this.save(),
    addLog: (actionType, entityType, entityId, description, details) => this.addLog(actionType, entityType, entityId, description, details),
  });
  private readonly quotaStore = createQuotaStore({
    getDb: () => this.db,
    protectCredential: (value) => this.protectCredential(value),
    decryptCredential: (value) => this.credentialStorage.decrypt(value),
    save: () => this.save(),
    saveQuotaResult: () => this.saveQuotaMutation(),
    runInSaveBatch: (fn) => this.runInSaveBatch(fn),
    addLog: (actionType, entityType, entityId, description, details) => this.addLog(actionType, entityType, entityId, description, details),
  });

  public setDeadAccountListener(listener: ((account: { email: string; provider: string; plan?: string | null }, notify: boolean) => void) | null): void {
    this.deadAccountListener = listener;
  }

  constructor(
    customDbPath?: string,
    private readonly omniRoute: OmniRouteAccess = new OmniRouteClient(),
    private readonly credentialStorage: CredentialStorage = electronCredentialStorage,
    private readonly cockpitRoot?: string,
  ) {
    this.effectiveCockpitRoot = this.cockpitRoot ?? (customDbPath ? undefined : path.join(os.homedir(), '.cockpit_tools'));
    if (customDbPath) {
      this.dbPath = customDbPath;
      return;
    }
    let baseDir: string;
    try {
      baseDir = app ? app.getPath('userData') : path.join(resolveAppDataRoot(), 'Anca');
    } catch {
      baseDir = path.join(resolveAppDataRoot(), 'Anca');
    }

    if (!fs.existsSync(baseDir)) {
      fs.mkdirSync(baseDir, { recursive: true });
    }
    this.dbPath = path.join(baseDir, 'database.sqlite');
  }

  public async init(): Promise<void> {
    const SQL = await initSqlJs();
    this.SQL = SQL;
    if (fs.existsSync(this.dbPath)) {
      try {
        const fileBuffer = fs.readFileSync(this.dbPath);
        this.db = new SQL.Database(fileBuffer);
      } catch (err) {
        console.error('Failed to load existing SQLite file; original file was preserved:', err);
        throw new Error('Existing database could not be opened. Its file was left untouched.');
      }
    } else {
      this.db = new SQL.Database();
    }

    try {
      // Back up the exact on-disk bytes before any pre-migration schema change.
      this.backupExistingDatabaseBeforeV3Migration();
      this.createTables();
      this.applyCardVaultV3SchemaMigration();
      this.migrateCredentials();
      this.pruneExcessUpdateQuotaLogsMigration();
      this.migrateSensitiveActivityLogs();
      this.save();
    } catch (error) {
      try { this.db?.close(); } catch { /* Keep the initialization error. */ }
      this.db = null;
      console.error('Database initialization failed; on-disk data was preserved:', error);
      throw new Error('Database could not be opened or migrated. Its file was left untouched.');
    }
  }

  private protectCredential(value: string | null | undefined): string | null {
    return this.credentialStorage.encrypt(value ?? null);
  }

  private migrateCredentials(): void {
    if (!this.db) return;
    const sensitiveColumns = [
      ['chatgpt_accounts', 'password'],
      ['chatgpt_accounts', 'two_factor_secret'],
      ['antigravity_accounts', 'password'],
      ['antigravity_accounts', 'two_factor_secret'],
      ['quota_accounts', 'api_key'],
      ['quota_accounts', 'cookie'],
    ] as const;

    for (const [table, column] of sensitiveColumns) {
      const select = this.db.prepare(`SELECT id, ${column} AS value FROM ${table} WHERE ${column} IS NOT NULL AND ${column} != ''`);
      const rows: { id: number; value: string }[] = [];
      try {
        while (select.step()) rows.push(select.getAsObject() as { id: number; value: string });
      } finally {
        select.free();
      }
      for (const row of rows) {
        if (this.credentialStorage.isEncrypted(row.value)) continue;
        this.db.run(`UPDATE ${table} SET ${column} = ? WHERE id = ?`, [this.credentialStorage.encrypt(row.value), row.id]);
      }
    }
  }

  private migrateSensitiveActivityLogs(): void {
    if (!this.db) return;
    const statement = this.db.prepare('SELECT id, details_json FROM activity_logs WHERE details_json IS NOT NULL');
    const rows: { id: number; details_json: string }[] = [];
    while (statement.step()) {
      rows.push(z.object({ id: z.number(), details_json: z.string() }).parse(statement.getAsObject()));
    }
    statement.free();

    for (const row of rows) {
      try {
        const details = redactSensitiveLogDetails(JSON.parse(row.details_json));
        const sanitizedDetails = JSON.stringify(details);
        if (sanitizedDetails !== row.details_json) {
          this.db.run('UPDATE activity_logs SET details_json = ? WHERE id = ?', [sanitizedDetails, row.id]);
        }
      } catch {
        // Leave malformed historical log entries intact for manual inspection.
      }
    }
  }

  public runInSaveBatch<T>(fn: () => T): T {
    this.saveBatchDepth += 1;
    try {
      return fn();
    } finally {
      this.saveBatchDepth -= 1;
      if (this.saveBatchDepth === 0 && this.quotaSweepDepth === 0 && this.hasPendingSave) {
        this.hasPendingSave = false;
        this.save();
      }
    }
  }

  public async runInSaveBatchAsync<T>(fn: () => Promise<T>): Promise<T> {
    this.saveBatchDepth += 1;
    try {
      return await fn();
    } finally {
      this.saveBatchDepth -= 1;
      if (this.saveBatchDepth === 0 && this.quotaSweepDepth === 0 && this.hasPendingSave) {
        this.hasPendingSave = false;
        this.save();
      }
    }
  }

  public async runQuotaSweep<T>(fn: () => Promise<T>): Promise<T> {
    this.quotaSweepDepth += 1;
    const previousLoader = this.scopedConnectionsLoader;
    const cache: { promise: Promise<OmniConnection[]> | null } = { promise: null };
    this.scopedConnectionsLoader = () => {
      if (!cache.promise) {
        cache.promise = this.omniRoute.getConnections().catch((error: unknown) => {
          cache.promise = null;
          throw error;
        });
      }
      return cache.promise;
    };
    try {
      return await fn();
    } finally {
      this.scopedConnectionsLoader = previousLoader;
      this.quotaSweepDepth -= 1;
      if (this.quotaSweepDepth === 0 && this.saveBatchDepth === 0 && this.hasPendingSave) {
        this.hasPendingSave = false;
        this.save();
      }
    }
  }

  private saveQuotaMutation(): void {
    if (!this.db) return;
    if (this.saveBatchDepth > 0 || this.quotaSweepDepth > 0) {
      this.hasPendingSave = true;
      return;
    }
    this.save();
  }

  private save(): void {
    if (!this.db) return;
    if (this.saveBatchDepth > 0) {
      this.hasPendingSave = true;
      return;
    }
    this.hasPendingSave = false;
    try {
      this.persistDatabase();
    } catch (err) {
      if (this.lastPersistedData && this.SQL) {
        try { this.db?.close(); } catch { /* Preserve the persistence error. */ }
        this.db = new this.SQL.Database(this.lastPersistedData);
      }
      console.error('Failed to persist database:', err);
      throw err;
    }
  }

  private persistDatabase(): void {
    if (!this.db) return;
    const temporaryPath = `${this.dbPath}.tmp-${process.pid}`;
    try {
      const exportedData = Buffer.from(this.db.export());
      fs.writeFileSync(temporaryPath, exportedData);
      this.replaceDatabaseFile(temporaryPath);
      this.lastPersistedData = exportedData;
    } catch (error) {
      try { fs.rmSync(temporaryPath, { force: true }); } catch { /* Keep the original persistence error. */ }
      throw error;
    }
  }

  private replaceDatabaseFile(temporaryPath: string): void {
    const pause = new Int32Array(new SharedArrayBuffer(4));
    for (const delayMs of [0, 10, 25, 50]) {
      // Keep synchronous persistence bounded to 85 ms of retry delays for Windows sharing locks.
      if (delayMs) Atomics.wait(pause, 0, 0, delayMs);
      try {
        fs.renameSync(temporaryPath, this.dbPath);
        return;
      } catch (error) {
        const code = error instanceof Error && 'code' in error ? error.code : undefined;
        if (process.platform !== 'win32' || !['EPERM', 'EBUSY', 'EACCES'].includes(String(code)) || delayMs === 50) throw error;
      }
    }
  }

  private hasAppliedMigration(migrationId: string): boolean {
    if (!this.db) return false;
    try {
      const result = this.db.exec('SELECT 1 FROM application_migrations WHERE id = ?', [migrationId]);
      return (result[0]?.values.length ?? 0) > 0;
    } catch {
      // The migrations table does not exist yet on a legacy database.
      return false;
    }
  }

  /**
   * Copies the untouched database file to a unique sibling backup before the V3 migration.
   * The backup is never overwritten and creation aborts if the copy fails.
   */
  private backupExistingDatabaseBeforeV3Migration(): void {
    if (this.hasAppliedMigration(CARD_VAULT_V3_MIGRATION_ID)) return;
    if (!fs.existsSync(this.dbPath)) return;

    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const backupPath = `${this.dbPath}.bak-v3-${stamp}-${crypto.randomUUID().slice(0, 8)}`;
    fs.copyFileSync(this.dbPath, backupPath, fs.constants.COPYFILE_EXCL);
    console.log('Created pre-migration card vault V3 database backup.');
  }

  /**
   * Additive V3 card vault schema. Never activates V3 policy and never rewrites V2 data.
   */
  private applyCardVaultV3SchemaMigration(): void {
    if (!this.db) return;
    if (this.hasAppliedMigration(CARD_VAULT_V3_MIGRATION_ID)) return;

    this.db.run('BEGIN TRANSACTION');
    try {
      this.db.run(`
        CREATE TABLE IF NOT EXISTS card_vault_phone_devices (
          device_id TEXT PRIMARY KEY,
          vault_id TEXT NOT NULL,
          label TEXT NOT NULL,
          device_token_hash TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'ACTIVE',
          created_at TEXT NOT NULL,
          last_seen_at TEXT,
          revoked_at TEXT
        );

        CREATE TABLE IF NOT EXISTS card_vault_phone_protectors (
          protector_id TEXT PRIMARY KEY,
          vault_id TEXT NOT NULL,
          device_id TEXT NOT NULL,
          key_id TEXT NOT NULL,
          device_key_id TEXT NOT NULL,
          protector_generation INTEGER NOT NULL DEFAULT 1,
          envelope_json TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'ACTIVE',
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS card_vault_recovery_codes (
          recovery_id TEXT PRIMARY KEY,
          vault_id TEXT NOT NULL,
          code_lookup_hash TEXT NOT NULL,
          salt_base64 TEXT NOT NULL,
          kdf_params_json TEXT NOT NULL,
          envelope_json TEXT NOT NULL,
          used_at TEXT,
          revoked_at TEXT,
          created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS card_vault_requests (
          request_id TEXT PRIMARY KEY,
          vault_id TEXT NOT NULL,
          device_id TEXT NOT NULL,
          action_type TEXT NOT NULL,
          card_id INTEGER,
          card_uid TEXT,
          payload_digest TEXT NOT NULL,
          transcript_hash TEXT NOT NULL,
          state TEXT NOT NULL,
          attempts INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL,
          expires_at TEXT NOT NULL,
          consumed_at TEXT,
          trace_id TEXT NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_card_vault_phone_devices_vault
          ON card_vault_phone_devices(vault_id, status);
        CREATE INDEX IF NOT EXISTS idx_card_vault_phone_protectors_vault
          ON card_vault_phone_protectors(vault_id, status);
        CREATE INDEX IF NOT EXISTS idx_card_vault_recovery_codes_vault
          ON card_vault_recovery_codes(vault_id, used_at, revoked_at);
        CREATE INDEX IF NOT EXISTS idx_card_vault_requests_pending
          ON card_vault_requests(vault_id, state, expires_at);
      `);

      const policyColumns = this.db.exec('PRAGMA table_info(card_vault_policy)')[0]?.values.map((column) => column[1]) ?? [];
      for (const definition of [
        'phone_device_generation INTEGER NOT NULL DEFAULT 0',
        'recovery_codes_remaining INTEGER NOT NULL DEFAULT 0',
      ]) {
        const columnName = definition.split(' ')[0];
        if (!policyColumns.includes(columnName)) {
          this.db.run(`ALTER TABLE card_vault_policy ADD COLUMN ${definition}`);
        }
      }

      this.db.run('INSERT INTO application_migrations (id, applied_at) VALUES (?, ?)', [
        CARD_VAULT_V3_MIGRATION_ID,
        new Date().toISOString(),
      ]);
      this.db.run('COMMIT');
    } catch (error) {
      try { this.db.run('ROLLBACK'); } catch { /* Preserve the migration error. */ }
      throw error;
    }
  }

  private createTables(): void {
    if (!this.db) return;

    this.db.run('PRAGMA foreign_keys = ON;');

    this.db.run(`
      CREATE TABLE IF NOT EXISTS bank_cards (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        card_uid TEXT,
        alias TEXT NOT NULL,
        bin_6 TEXT NOT NULL,
        card_last4 TEXT NOT NULL,
        bank_name TEXT,
        card_type TEXT,
        expiry_month_year TEXT,
        usage_count INTEGER NOT NULL DEFAULT 0,
        last_used_at TEXT,
        status TEXT NOT NULL DEFAULT 'ACTIVE',
        notes TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS card_vault_config (
        singleton_id INTEGER PRIMARY KEY CHECK (singleton_id = 1),
        vault_id TEXT NOT NULL UNIQUE,
        crypto_version INTEGER NOT NULL,
        key_id TEXT NOT NULL,
        device_key_id TEXT NOT NULL,
        envelope_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS card_vault_auth (
        singleton_id INTEGER PRIMARY KEY CHECK (singleton_id = 1),
        vault_id TEXT NOT NULL,
        device_key_id TEXT NOT NULL,
        envelope_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS card_vault_secrets (
        card_uid TEXT PRIMARY KEY,
        key_id TEXT NOT NULL,
        record_version INTEGER NOT NULL,
        pan_record_json TEXT NOT NULL,
        note_record_json TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (card_uid) REFERENCES bank_cards(card_uid) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS card_vault_policy (
        singleton_id INTEGER PRIMARY KEY CHECK (singleton_id = 1),
        vault_id TEXT NOT NULL UNIQUE,
        mode TEXT NOT NULL DEFAULT 'V2_PASSKEY',
        credential_policy_generation INTEGER NOT NULL DEFAULT 1,
        protector_generation INTEGER NOT NULL DEFAULT 1,
        data_generation INTEGER NOT NULL DEFAULT 1,
        canary_record_json TEXT,
        recovery_container_id TEXT,
        recovery_file_path TEXT,
        recovery_verified_at TEXT,
        unbacked_secret_changes_count INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS card_vault_credentials (
        credential_id TEXT PRIMARY KEY,
        vault_id TEXT NOT NULL,
        label TEXT NOT NULL,
        rp_id TEXT NOT NULL,
        cose_public_key_base64 TEXT NOT NULL,
        sign_count INTEGER NOT NULL DEFAULT 0,
        transports_json TEXT NOT NULL,
        prf_supported INTEGER NOT NULL DEFAULT 1,
        status TEXT NOT NULL DEFAULT 'ACTIVE',
        created_at TEXT NOT NULL,
        last_used_at TEXT
      );

      CREATE TABLE IF NOT EXISTS card_vault_protectors (
        protector_id TEXT PRIMARY KEY,
        vault_id TEXT NOT NULL,
        credential_id TEXT NOT NULL,
        key_id TEXT NOT NULL,
        device_key_id TEXT NOT NULL,
        prf_salt_base64 TEXT NOT NULL,
        prf_input_mode TEXT NOT NULL DEFAULT 'PRF_OR_HMAC_SECRET_V2',
        protector_generation INTEGER NOT NULL DEFAULT 1,
        envelope_json TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'ACTIVE',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (credential_id) REFERENCES card_vault_credentials(credential_id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS chatgpt_accounts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        original_email TEXT NOT NULL,
        current_email TEXT NOT NULL,
        password TEXT,
        two_factor_secret TEXT,
        is_email_changed INTEGER NOT NULL DEFAULT 0,
        no_phone_update INTEGER NOT NULL DEFAULT 0,
        trial_start_date TEXT,
        trial_end_date TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'ACTIVE',
        plan TEXT,
        check_status TEXT NOT NULL DEFAULT 'UNKNOWN',
        last_checked_at TEXT,
        source TEXT NOT NULL DEFAULT 'MANUAL',
        synced_at TEXT,
        linked_card_id INTEGER,
        notes TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        is_archived INTEGER NOT NULL DEFAULT 0,
        deleted_at TEXT,
        FOREIGN KEY (linked_card_id) REFERENCES bank_cards(id) ON DELETE SET NULL
      );

      CREATE TABLE IF NOT EXISTS antigravity_accounts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        google_email TEXT NOT NULL UNIQUE,
        phone_masked TEXT,
        password TEXT,
        two_factor_secret TEXT,
        verification_status TEXT NOT NULL DEFAULT 'VERIFIED',
        quota_plan TEXT NOT NULL DEFAULT 'FREE',
        trial_end_date TEXT,
        check_status TEXT NOT NULL DEFAULT 'UNKNOWN',
        last_checked_at TEXT,
        source TEXT NOT NULL DEFAULT 'MANUAL',
        synced_at TEXT,
        notes TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        is_archived INTEGER NOT NULL DEFAULT 0,
        deleted_at TEXT
      );

      CREATE TABLE IF NOT EXISTS quota_accounts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        provider TEXT NOT NULL,
        name TEXT NOT NULL,
        api_key TEXT,
        cookie TEXT,
        endpoint TEXT,
        note TEXT,
        last_checked_at INTEGER,
        last_status TEXT DEFAULT 'UNKNOWN',
        quota_data TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS activity_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        action_type TEXT NOT NULL,
        entity_type TEXT NOT NULL,
        entity_id INTEGER,
        description TEXT NOT NULL,
        details_json TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS account_sync_links (
        provider TEXT NOT NULL,
        email TEXT NOT NULL,
        source TEXT NOT NULL,
        external_id TEXT NOT NULL,
        synced_at TEXT NOT NULL,
        PRIMARY KEY (provider, source, external_id)
      );

      CREATE TABLE IF NOT EXISTS application_migrations (
        id TEXT PRIMARY KEY,
        applied_at TEXT NOT NULL
      );
    `);

    const bankCardColumns = this.db.exec('PRAGMA table_info(bank_cards)')[0]?.values.map((column) => column[1]) ?? [];
    if (!bankCardColumns.includes('card_uid')) {
      this.db.run('ALTER TABLE bank_cards ADD COLUMN card_uid TEXT');
    }
    if (!bankCardColumns.includes('funding_type')) {
      this.db.run("ALTER TABLE bank_cards ADD COLUMN funding_type TEXT CHECK (funding_type IN ('CREDIT', 'DEBIT', 'HYBRID'))");
    }
    this.db.run('CREATE UNIQUE INDEX IF NOT EXISTS idx_bank_cards_card_uid ON bank_cards(card_uid)');
    const missingUidStmt = this.db.prepare("SELECT id FROM bank_cards WHERE card_uid IS NULL OR card_uid = ''");
    const missingUidIds: number[] = [];
    while (missingUidStmt.step()) {
      const row = missingUidStmt.getAsObject() as { id: number };
      missingUidIds.push(row.id);
    }
    missingUidStmt.free();
    for (const id of missingUidIds) {
      this.db.run('UPDATE bank_cards SET card_uid = ? WHERE id = ?', [crypto.randomUUID(), id]);
    }

    const quotaColumns = this.db.exec('PRAGMA table_info(quota_accounts)')[0]?.values.map((column) => column[1]) ?? [];
    if (!quotaColumns.includes('workspace_id')) this.db.run('ALTER TABLE quota_accounts ADD COLUMN workspace_id TEXT');
    if (!quotaColumns.includes('omni_connection_id')) this.db.run('ALTER TABLE quota_accounts ADD COLUMN omni_connection_id TEXT');
    this.db.run('CREATE UNIQUE INDEX IF NOT EXISTS quota_omni_connection ON quota_accounts(omni_connection_id) WHERE omni_connection_id IS NOT NULL');
    for (const table of ['chatgpt_accounts', 'antigravity_accounts']) {
      const columns = this.db.exec(`PRAGMA table_info(${table})`)[0]?.values.map((column) => column[1]) ?? [];
      if (!columns.includes('check_health')) this.db.run(`ALTER TABLE ${table} ADD COLUMN check_health TEXT`);
      if (!columns.includes('check_reason')) this.db.run(`ALTER TABLE ${table} ADD COLUMN check_reason TEXT`);
      if (columns.includes('source')) this.db.run(`UPDATE ${table} SET check_status = 'UNKNOWN', last_checked_at = NULL,
        check_health = 'UNKNOWN', check_reason = 'Trạng thái cũ chưa có bằng chứng kiểm tra live. Hãy check qua OmniRoute.'
        WHERE source = 'OMNIROUTE' AND check_health IS NULL`);
    }

    // Migration an toàn, idempotent cho antigravity_accounts nếu bảng đã tồn tại từ trước
    try {
      const tableInfo = this.db.exec("PRAGMA table_info(antigravity_accounts)");
      const columns = tableInfo[0]?.values.map((col) => col[1]) || [];
      if (!columns.includes('password')) {
        this.db.run("ALTER TABLE antigravity_accounts ADD COLUMN password TEXT");
      }
      if (!columns.includes('two_factor_secret')) {
        this.db.run("ALTER TABLE antigravity_accounts ADD COLUMN two_factor_secret TEXT");
      }
      if (!columns.includes('check_status')) {
        this.db.run("ALTER TABLE antigravity_accounts ADD COLUMN check_status TEXT DEFAULT 'UNKNOWN'");
      }
      if (!columns.includes('last_checked_at')) {
        this.db.run("ALTER TABLE antigravity_accounts ADD COLUMN last_checked_at TEXT");
      }
      if (!columns.includes('trial_end_date')) {
        this.db.run("ALTER TABLE antigravity_accounts ADD COLUMN trial_end_date TEXT");
      }
      if (!columns.includes('source')) {
        this.db.run("ALTER TABLE antigravity_accounts ADD COLUMN source TEXT NOT NULL DEFAULT 'MANUAL'");
      }
      if (!columns.includes('synced_at')) {
        this.db.run("ALTER TABLE antigravity_accounts ADD COLUMN synced_at TEXT");
      }
      if (!columns.includes('is_archived')) {
        this.db.run("ALTER TABLE antigravity_accounts ADD COLUMN is_archived INTEGER NOT NULL DEFAULT 0");
      }
      if (!columns.includes('deleted_at')) {
        this.db.run("ALTER TABLE antigravity_accounts ADD COLUMN deleted_at TEXT");
      }
      if (!columns.includes('is_used_for_chatgpt')) {
        this.db.run("ALTER TABLE antigravity_accounts ADD COLUMN is_used_for_chatgpt INTEGER NOT NULL DEFAULT 0");
      }
    } catch (migErr) {
      console.warn('Migration antigravity_accounts columns warning:', migErr);
    }

    // Migration an toàn, idempotent cho chatgpt_accounts nếu bảng đã tồn tại từ trước
    try {
      const chatgptInfo = this.db.exec("PRAGMA table_info(chatgpt_accounts)");
      const chatgptCols = chatgptInfo[0]?.values.map((col) => col[1]) || [];
      if (!chatgptCols.includes('plan')) {
        this.db.run("ALTER TABLE chatgpt_accounts ADD COLUMN plan TEXT");
      }
      if (!chatgptCols.includes('check_status')) {
        this.db.run("ALTER TABLE chatgpt_accounts ADD COLUMN check_status TEXT DEFAULT 'UNKNOWN'");
      }
      if (!chatgptCols.includes('last_checked_at')) {
        this.db.run("ALTER TABLE chatgpt_accounts ADD COLUMN last_checked_at TEXT");
      }
      if (!chatgptCols.includes('source')) {
        this.db.run("ALTER TABLE chatgpt_accounts ADD COLUMN source TEXT NOT NULL DEFAULT 'MANUAL'");
      }
      if (!chatgptCols.includes('synced_at')) {
        this.db.run("ALTER TABLE chatgpt_accounts ADD COLUMN synced_at TEXT");
      }
      if (!chatgptCols.includes('no_phone_update')) {
        this.db.run("ALTER TABLE chatgpt_accounts ADD COLUMN no_phone_update INTEGER NOT NULL DEFAULT 0");
      }
      if (!chatgptCols.includes('is_archived')) {
        this.db.run("ALTER TABLE chatgpt_accounts ADD COLUMN is_archived INTEGER NOT NULL DEFAULT 0");
      }
      if (!chatgptCols.includes('deleted_at')) {
        this.db.run("ALTER TABLE chatgpt_accounts ADD COLUMN deleted_at TEXT");
      }
    } catch (migErr) {
      console.warn('Migration chatgpt_accounts columns warning:', migErr);
    }

    // Backfill OMNIROUTE cho các tài khoản import từ OmniRoute trước đó
    try {
      this.db.run(`
        UPDATE chatgpt_accounts
        SET source = 'OMNIROUTE',
            synced_at = COALESCE(synced_at, updated_at)
        WHERE (notes = 'Import từ OmniRoute' OR notes LIKE '%OmniRoute%') AND (source = 'MANUAL' OR source IS NULL);

        UPDATE antigravity_accounts
        SET source = 'OMNIROUTE',
            synced_at = COALESCE(synced_at, updated_at)
        WHERE (notes = 'Import từ OmniRoute' OR notes LIKE '%OmniRoute%') AND (source = 'MANUAL' OR source IS NULL);

        UPDATE antigravity_accounts
        SET is_used_for_chatgpt = 1
        WHERE is_used_for_chatgpt = 0
          AND LOWER(TRIM(google_email)) IN (
            SELECT LOWER(TRIM(current_email))
            FROM chatgpt_accounts
            WHERE is_email_changed = 1 AND deleted_at IS NULL AND current_email IS NOT NULL AND TRIM(current_email) != ''
          );
      `);
    } catch (migErr) {
      console.warn('Backfill source warning:', migErr);
    }

    // Tự động dọn dẹp các tài khoản Codex trong quota_accounts nếu tài khoản ChatGPT tương ứng
    // không còn ở trạng thái ACTIVE (ví dụ: đã chuyển vào kho, bị xóa, hoặc đã đổi email)
    try {
      const activeCount = Number(
        this.db.exec(
          `SELECT COUNT(*) FROM chatgpt_accounts WHERE deleted_at IS NULL AND COALESCE(is_archived, 0) = 0 AND status = 'ACTIVE'`
        )[0]?.values[0]?.[0] ?? 0
      );
      if (activeCount > 0) {
        this.db.run(`
          DELETE FROM quota_accounts
          WHERE provider = 'codex'
            AND LOWER(TRIM(name)) NOT IN (
              SELECT LOWER(TRIM(current_email))
              FROM chatgpt_accounts
              WHERE deleted_at IS NULL
                AND COALESCE(is_archived, 0) = 0
                AND status = 'ACTIVE'
                AND current_email IS NOT NULL
                AND TRIM(current_email) != ''
            );
        `);
      }
    } catch (cleanErr) {
      console.warn('Init codex quota accounts purge warning:', cleanErr);
    }
  }

  private pruneExcessUpdateQuotaLogsMigration(): void {
    if (!this.db) return;
    const migrationId = 'prune_excess_update_quota_logs_v1';
    if (this.hasAppliedMigration(migrationId)) return;

    const countResult = this.db.exec("SELECT COUNT(*) FROM activity_logs WHERE action_type = 'UPDATE_QUOTA'");
    const updateQuotaCount = Number(countResult[0]?.values?.[0]?.[0] ?? 0);
    const now = new Date().toISOString();

    if (updateQuotaCount <= 500) {
      this.db.run('INSERT INTO application_migrations (id, applied_at) VALUES (?, ?)', [migrationId, now]);
      return;
    }

    if (fs.existsSync(this.dbPath)) {
      const stamp = now.replace(/[:.]/g, '-');
      const backupPath = `${this.dbPath}.bak-quota-prune-${stamp}-${crypto.randomUUID().slice(0, 8)}`;
      fs.copyFileSync(this.dbPath, backupPath, fs.constants.COPYFILE_EXCL);
    }

    this.db.run('BEGIN TRANSACTION');
    try {
      this.db.run(
        `DELETE FROM activity_logs
         WHERE action_type = 'UPDATE_QUOTA'
           AND id NOT IN (
             SELECT id FROM activity_logs
             WHERE action_type = 'UPDATE_QUOTA'
             ORDER BY id DESC
             LIMIT 200
           )`
      );
      this.db.run('INSERT INTO application_migrations (id, applied_at) VALUES (?, ?)', [migrationId, now]);
      this.db.run('COMMIT');
    } catch (error) {
      try { this.db.run('ROLLBACK'); } catch { /* Preserve migration error. */ }
      throw error;
    }
    this.db.run('VACUUM');
  }

  // Activity Logs
  public addLog(
    action_type: string,
    entity_type: 'CHATGPT' | 'ANTIGRAVITY' | 'CARD' | 'SYSTEM',
    entity_id: number | null,
    description: string,
    details?: unknown
  ): void {
    if (!this.db) return;
    const now = new Date().toISOString();
    const detailsJson = details ? JSON.stringify(redactSensitiveLogDetails(details)) : null;
    this.db.run(
      `INSERT INTO activity_logs (action_type, entity_type, entity_id, description, details_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [action_type, entity_type, entity_id, description, detailsJson, now]
    );
    this.save();
  }

  public getActivityLogs(limit = 100): ActivityLog[] {
    return readActivityLogs(this.db, limit);
  }

  public clearActivityLogs(): void {
    if (!this.db) return;
    this.db.run('DELETE FROM activity_logs');
    this.save();
  }

  // ChatGPT Accounts
  public getChatGPTLoginByEmail(email: string): { account: import('./account-lookup').StoredChatGPTLogin | null; error?: string } {
    return this.chatgptRepository.getChatGPTLoginByEmail(email);
  }

  public getChatGPTAccounts(filter?: { search?: string; status?: string; isEmailChanged?: boolean; archived?: boolean }): ChatGPTAccount[] {
    return this.chatgptRepository.getChatGPTAccounts(filter);
  }

  public createChatGPTAccountsBulk(items: CreateChatGPTInput[]): { count: number; ids: number[] } {
    return this.chatgptRepository.createChatGPTAccountsBulk(items);
  }

  public updateChatGPTAccount(id: number, data: Partial<ChatGPTAccount>): boolean {
    return this.chatgptRepository.updateChatGPTAccount(id, data);
  }

  public deleteChatGPTAccount(id: number): boolean {
    return this.chatgptRepository.deleteChatGPTAccount(id);
  }

  public archiveChatGPTAccount(id: number): boolean {
    return this.chatgptRepository.archiveChatGPTAccount(id);
  }

  public restoreChatGPTAccount(id: number): boolean {
    return this.chatgptRepository.restoreChatGPTAccount(id);
  }

  public changeChatGPTEmail(input: ChangeEmailInput): boolean {
    return this.chatgptRepository.changeChatGPTEmail(input);
  }

  // Antigravity Accounts
  public getAntigravityAccounts(filter?: { search?: string; verificationStatus?: string; archived?: boolean }): AntigravityAccount[] {
    return this.antigravityRepository.getAntigravityAccounts(filter);
  }

  public createAntigravityAccount(data: CreateAntigravityInput): number {
    return this.antigravityRepository.createAntigravityAccount(data);
  }

  public createAntigravityAccountsBulk(items: CreateAntigravityInput[]): { count: number; ids: number[] } {
    return this.antigravityRepository.createAntigravityAccountsBulk(items);
  }

  public updateAntigravityAccount(id: number, data: Partial<AntigravityAccount>): boolean {
    return this.antigravityRepository.updateAntigravityAccount(id, data);
  }

  public getAntigravityAccountById(id: number): AntigravityAccount | null {
    return this.antigravityRepository.getAntigravityAccountById(id);
  }

  public saveAntigravityCheckResult(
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
  ): AntigravityAccount | null {
    return this.antigravityRepository.saveAntigravityCheckResult(id, data);
  }

  public deleteAntigravityAccount(id: number): boolean {
    return this.antigravityRepository.deleteAntigravityAccount(id);
  }

  public archiveAntigravityAccount(id: number): boolean {
    return this.antigravityRepository.archiveAntigravityAccount(id);
  }

  public restoreAntigravityAccount(id: number): boolean {
    return this.antigravityRepository.restoreAntigravityAccount(id);
  }

  // Cards Management
  public getCards(filter?: { search?: string; status?: string }): BankCard[] {
    if (!this.db) return [];
    let query = `
      SELECT 
        b.id,
        b.card_uid,
        b.alias,
        b.bin_6,
        b.card_last4,
        b.bank_name,
        b.card_type,
        b.funding_type,
        b.expiry_month_year,
        b.usage_count,
        b.last_used_at,
        b.status,
        b.notes,
        b.created_at,
        b.updated_at,
        CASE WHEN s.card_uid IS NOT NULL AND s.pan_record_json IS NOT NULL AND s.pan_record_json != '' THEN 1 ELSE 0 END as has_full_number_flag,
        CASE WHEN s.card_uid IS NOT NULL AND s.note_record_json IS NOT NULL AND s.note_record_json != '' THEN 1 ELSE 0 END as has_secret_note_flag,
        (SELECT COUNT(*) FROM chatgpt_accounts c WHERE c.linked_card_id = b.id AND c.status = 'ACTIVE'
          AND c.deleted_at IS NULL AND COALESCE(c.is_archived, 0) = 0) as active_linked_accounts_count
      FROM bank_cards b
      LEFT JOIN card_vault_secrets s ON s.card_uid = b.card_uid
      WHERE 1=1
    `;
    const params: SqlBindValue[] = [];

    if (filter?.status && filter.status !== 'ALL') {
      query += ` AND b.status = ?`;
      params.push(filter.status);
    }

    if (filter?.search && filter.search.trim() !== '') {
      const s = `%${filter.search.trim().toLowerCase()}%`;
      query += ` AND (LOWER(b.alias) LIKE ? OR LOWER(b.bin_6) LIKE ? OR LOWER(b.card_last4) LIKE ? OR LOWER(COALESCE(b.bank_name, '')) LIKE ?)`;
      params.push(s, s, s, s);
    }

    query += ` ORDER BY b.id DESC`;

    const stmt = this.db.prepare(query);
    const results: BankCard[] = [];
    try {
      stmt.bind(params);
      while (stmt.step()) {
        results.push(mapBankCardRow(stmt.getAsObject() as Record<string, unknown>));
      }
    } finally {
      stmt.free();
    }
    return results;
  }

  public getCardById(id: number): BankCard | null {
    if (!this.db) return null;
    const stmt = this.db.prepare(`
      SELECT 
        b.id,
        b.card_uid,
        b.alias,
        b.bin_6,
        b.card_last4,
        b.bank_name,
        b.card_type,
        b.funding_type,
        b.expiry_month_year,
        b.usage_count,
        b.last_used_at,
        b.status,
        b.notes,
        b.created_at,
        b.updated_at,
        CASE WHEN s.card_uid IS NOT NULL AND s.pan_record_json IS NOT NULL AND s.pan_record_json != '' THEN 1 ELSE 0 END as has_full_number_flag,
        CASE WHEN s.card_uid IS NOT NULL AND s.note_record_json IS NOT NULL AND s.note_record_json != '' THEN 1 ELSE 0 END as has_secret_note_flag,
        (SELECT COUNT(*) FROM chatgpt_accounts c WHERE c.linked_card_id = b.id AND c.status = 'ACTIVE'
          AND c.deleted_at IS NULL AND COALESCE(c.is_archived, 0) = 0) as active_linked_accounts_count
      FROM bank_cards b
      LEFT JOIN card_vault_secrets s ON s.card_uid = b.card_uid
      WHERE b.id = ?
      LIMIT 1
    `);
    try {
      stmt.bind([id]);
      if (!stmt.step()) return null;
      return mapBankCardRow(stmt.getAsObject() as Record<string, unknown>);
    } finally {
      stmt.free();
    }
  }

  public createCard(data: CreateCardInput): number {
    if (!this.db) return 0;
    if (containsPanOrCvvPattern(data.alias) || containsPanOrCvvPattern(data.notes)) {
      throw new Error('Không được dán số thẻ đầy đủ (PAN) hoặc chuỗi thẻ/CVV vào nhãn gợi nhớ hay ghi chú công khai. Hãy dùng ô Số thẻ đầy đủ có bảo vệ Passkey.');
    }
    const now = new Date().toISOString();
    const cardUid = crypto.randomUUID();
    const cleanBin = data.bin_6.trim().replace(/\D/g, '').slice(0, 6);
    const cleanLast4 = data.card_last4.trim().replace(/\D/g, '').slice(-4);

    const binDetails = lookupBin(cleanBin);
    const bankName = data.bank_name?.trim() || binDetails.bankName;
    const cardType = data.card_type?.trim() || binDetails.cardType;

    this.db.run(
      `INSERT INTO bank_cards
       (card_uid, alias, bin_6, card_last4, bank_name, card_type, funding_type, expiry_month_year, usage_count, last_used_at, status, notes, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, NULL, 'ACTIVE', ?, ?, ?)`,
      [
        cardUid,
        data.alias.trim(),
        cleanBin,
        cleanLast4,
        bankName,
        cardType,
        data.funding_type ?? null,
        data.expiry_month_year?.trim() || null,
        data.notes?.trim() || null,
        now,
        now,
      ]
    );

    const res = this.db.exec("SELECT last_insert_rowid() as id");
    const id = res[0]?.values[0]?.[0] as number;
    this.save();

    this.addLog(
      'CREATE_CARD',
      'CARD',
      id,
      `Thêm thẻ mới: ${data.alias} (BIN: ${cleanBin} - Last4: ${cleanLast4})`,
      { alias: data.alias, bin: cleanBin, last4: cleanLast4, bankName }
    );

    return id;
  }

  public updateCard(id: number, data: Partial<BankCard>): boolean {
    if (!this.db) return false;
    if (containsPanOrCvvPattern(data.alias) || containsPanOrCvvPattern(data.notes)) {
      throw new Error('Không được dán số thẻ đầy đủ (PAN) hoặc chuỗi thẻ/CVV vào nhãn gợi nhớ hay ghi chú công khai.');
    }
    const now = new Date().toISOString();
    const fields: string[] = [];
    const values: (string | number | null)[] = [];

    if (data.alias !== undefined) {
      fields.push('alias = ?');
      values.push(data.alias);
    }
    if (data.status !== undefined) {
      fields.push('status = ?');
      values.push(data.status);
    }
    if (data.notes !== undefined) {
      fields.push('notes = ?');
      values.push(data.notes);
    }
    if (data.expiry_month_year !== undefined) {
      fields.push('expiry_month_year = ?');
      values.push(data.expiry_month_year);
    }
    if (data.funding_type !== undefined) {
      fields.push('funding_type = ?');
      values.push(data.funding_type);
    }

    if (fields.length === 0) return true;

    fields.push('updated_at = ?');
    values.push(now);
    values.push(id);

    this.db.run(`UPDATE bank_cards SET ${fields.join(', ')} WHERE id = ?`, values);
    this.save();

    this.addLog('UPDATE_CARD', 'CARD', id, `Cập nhật thẻ #${id}`, {
      alias: data.alias,
      status: data.status,
      expiry_month_year: data.expiry_month_year,
    });
    return true;
  }

  public deleteCard(id: number): boolean {
    if (!this.db) return false;
    const card = this.getCardById(id);
    if (!card) return false;
    if (card.has_full_number || card.has_secret_note) {
      throw new Error('Thẻ đang có dữ liệu bảo vệ trong kho bí mật. Vui lòng xác thực Passkey để xóa.');
    }
    this.db.run('DELETE FROM bank_cards WHERE id = ?', [id]);
    this.save();
    this.addLog('DELETE_CARD', 'CARD', id, `Xoá thẻ #${id}`);
    return true;
  }

  /**
   * Thuật toán Đề xuất Thẻ:
   * 1. Lọc thẻ có trạng thái ACTIVE
   * 2. Tiêu chí chính: LFU (Số tài khoản ACTIVE đang liên kết ít nhất, và usage_count ít nhất)
   * 3. Tiêu chí phụ: LRU (Thời gian sử dụng gần nhất xa nhất - hoặc chưa từng dùng)
   * Lưu ý quy tắc nghiệp vụ:
   * - Không có cooldown cứng
   * - Xem đề xuất KHÔNG làm tăng usage_count
   * - Thử thẻ thất bại ngoài web KHÔNG log lỗi
   */
  public recommendCard(): CardRecommendation | null {
    if (!this.db) return null;

    const cards = this.getCards({ status: 'ACTIVE' }).filter((card) => !isCardExpired(card.expiry_month_year));
    if (cards.length === 0) return null;

    const nowTime = Date.now();

    const scored = cards.map((card) => {
      const activeCount = card.active_linked_accounts_count || 0;
      let daysSinceLastUse: number | null = null;

      if (card.last_used_at) {
        const lastUsedMs = new Date(card.last_used_at).getTime();
        daysSinceLastUse = Math.max(0, Math.floor((nowTime - lastUsedMs) / (1000 * 60 * 60 * 24)));
      }

      let reason = '';
      if (activeCount === 0 && !card.last_used_at) {
        reason = 'Thẻ mới chưa từng liên kết tài khoản nào';
      } else if (activeCount === 0) {
        reason = `Hiện tại 0 tài khoản active, lần dùng gần nhất cách đây ${daysSinceLastUse ?? 0} ngày`;
      } else {
        reason = `Đang liên kết ${activeCount} tài khoản, tổng ${card.usage_count} lần dùng, lần cuối cách đây ${daysSinceLastUse ?? 0} ngày`;
      }

      return {
        card,
        reason,
        activeLinksCount: activeCount,
        daysSinceLastUse,
      };
    });

    scored.sort((a, b) => {
      if (a.activeLinksCount !== b.activeLinksCount) return a.activeLinksCount - b.activeLinksCount;
      if (a.card.usage_count !== b.card.usage_count) return a.card.usage_count - b.card.usage_count;
      const aLastUsed = a.card.last_used_at ? Date.parse(a.card.last_used_at) : 0;
      const bLastUsed = b.card.last_used_at ? Date.parse(b.card.last_used_at) : 0;
      if (aLastUsed !== bLastUsed) return aLastUsed - bLastUsed;
      return a.card.id - b.card.id;
    });

    return scored[0] || null;
  }

  /**
   * Xác nhận liên kết thành công:
   * - Chỉ tăng usage_count và gán thẻ khi người dùng bấm "Xác nhận liên kết thành công"
   * - Cập nhật last_used_at của thẻ
   * - Gán linked_card_id cho tài khoản ChatGPT
   * - Ghi log chi tiết
   */
  public confirmLinkCard(input: ConfirmLinkCardInput): boolean {
    if (!this.db) return false;
    const accountStmt = this.db.prepare(
      'SELECT current_email, linked_card_id FROM chatgpt_accounts WHERE id = ? AND deleted_at IS NULL AND COALESCE(is_archived, 0) = 0'
    );
    let account: { current_email: string; linked_card_id: number | null } | null = null;
    try {
      accountStmt.bind([input.accountId]);
      account = accountStmt.step()
        ? z.object({ current_email: z.string(), linked_card_id: z.number().nullable() }).parse(accountStmt.getAsObject())
        : null;
    } finally {
      accountStmt.free();
    }
    if (!account) return false;

    const cardStmt = this.db.prepare(
      "SELECT alias, card_last4, status, expiry_month_year FROM bank_cards WHERE id = ?"
    );
    let card: { alias: string; card_last4: string; status: string; expiry_month_year?: string | null } | null = null;
    try {
      cardStmt.bind([input.cardId]);
      card = cardStmt.step()
        ? z.object({ alias: z.string(), card_last4: z.string(), status: z.string(), expiry_month_year: nullableStringSchema }).parse(cardStmt.getAsObject())
        : null;
    } finally {
      cardStmt.free();
    }
    if (!card || card.status !== 'ACTIVE' || isCardExpired(card.expiry_month_year)) return false;

    // Repeated confirmation of the same account/card pair is a no-op.
    if (account.linked_card_id === input.cardId) return true;

    const now = new Date().toISOString();
    this.db.run('BEGIN TRANSACTION');
    try {
      this.db.run(
        `UPDATE chatgpt_accounts SET linked_card_id = ?, updated_at = ? WHERE id = ?`,
        [input.cardId, now, input.accountId]
      );
      this.db.run(
        `UPDATE bank_cards SET usage_count = usage_count + 1, last_used_at = ?, updated_at = ? WHERE id = ?`,
        [now, now, input.cardId]
      );
      this.db.run('COMMIT');
    } catch (error) {
      this.db.run('ROLLBACK');
      console.error('[Database] Card link confirmation failed:', error);
      return false;
    }

    this.save();

    this.addLog(
      'CONFIRM_LINK_CARD',
      'CHATGPT',
      input.accountId,
      `Xác nhận liên kết thành công thẻ ${card.alias} (*${card.card_last4}) với tài khoản ${account.current_email}`,
      { accountId: input.accountId, cardId: input.cardId }
    );

    return true;
  }

  // Dashboard Summary
  private readModelContext(): ReadModelContext {
    return {
      getDb: () => this.db,
      getCards: (filter) => this.getCards(filter),
      getChatGPTAccounts: (filter) => this.getChatGPTAccounts(filter),
      getAntigravityAccounts: (filter) => this.getAntigravityAccounts(filter),
    };
  }

  public getDashboardSummary(): DashboardSummary {
    return readDashboardSummary(this.readModelContext());
  }

  // Quét các tài khoản sắp hoặc đã hết hạn trial
  public getExpiringTrialAccounts(): ExpiringTrialAccount[] {
    return readExpiringTrialAccounts(this.readModelContext());
  }

  public getDieAccounts(): {
    id: number;
    email: string;
    provider: 'ChatGPT' | 'Antigravity';
    plan?: string | null;
    lastChecked?: string | null;
  }[] {
    if (!this.db) return [];
    const results: {
      id: number;
      email: string;
      provider: 'ChatGPT' | 'Antigravity';
      plan?: string | null;
      lastChecked?: string | null;
    }[] = [];

    const cgtAccounts = this.getChatGPTAccounts({ archived: false });
    for (const acc of cgtAccounts) {
      if (acc.check_status === 'DIE') {
        results.push({
          id: acc.id,
          email: acc.current_email,
          provider: 'ChatGPT',
          plan: acc.plan,
          lastChecked: acc.last_checked_at,
        });
      }
    }

    const agyAccounts = this.getAntigravityAccounts({ archived: false });
    for (const acc of agyAccounts) {
      if (acc.check_status === 'DIE') {
        results.push({
          id: acc.id,
          email: acc.google_email,
          provider: 'Antigravity',
          plan: acc.quota_plan,
          lastChecked: acc.last_checked_at,
        });
      }
    }

    return results;
  }

  // Sao lưu toàn bộ dữ liệu nghiệp vụ và giữ tương thích với backup phiên bản 1 (không bao gồm dữ liệu kho bí mật).
  public exportAllData() {
    const getAllColumns = (tableName: string, columns: readonly string[]): Record<string, unknown>[] => {
      if (!this.db) return [];
      const stmt = this.db.prepare(`SELECT ${columns.join(', ')} FROM ${tableName} ORDER BY id ASC`);
      const rows: Record<string, unknown>[] = [];
      while (stmt.step()) rows.push(stmt.getAsObject());
      stmt.free();
      return rows;
    };

    return {
      version: 2,
      exported_at: new Date().toISOString(),
      bank_cards: getAllColumns('bank_cards', [
        'id', 'alias', 'bin_6', 'card_last4', 'bank_name', 'card_type', 'funding_type',
        'expiry_month_year', 'usage_count', 'last_used_at', 'status', 'notes',
        'created_at', 'updated_at',
      ]),
      chatgpt_accounts: getAllColumns('chatgpt_accounts', [
        'id', 'original_email', 'current_email', 'password', 'two_factor_secret',
        'is_email_changed', 'no_phone_update', 'trial_start_date', 'trial_end_date',
        'status', 'plan', 'check_status', 'check_health', 'check_reason',
        'last_checked_at', 'source', 'synced_at', 'linked_card_id', 'notes',
        'created_at', 'updated_at', 'is_archived', 'deleted_at',
      ]),
      antigravity_accounts: getAllColumns('antigravity_accounts', [
        'id', 'google_email', 'phone_masked', 'password', 'two_factor_secret', 'verification_status',
        'quota_plan', 'trial_end_date', 'check_status', 'check_health', 'check_reason',
        'last_checked_at', 'source', 'synced_at', 'notes',
        'created_at', 'updated_at', 'is_archived', 'deleted_at', 'is_used_for_chatgpt',
      ]),
      quota_accounts: getAllColumns('quota_accounts', [
        'id', 'provider', 'name', 'api_key', 'cookie', 'endpoint', 'note',
        'last_checked_at', 'last_status', 'quota_data', 'created_at', 'updated_at',
        'workspace_id', 'omni_connection_id',
      ]),
      activity_logs: getAllColumns('activity_logs', [
        'id', 'action_type', 'entity_type', 'entity_id', 'description',
        'details_json', 'created_at',
      ]),
    };
  }

  // Validate the complete backup before creating a recovery copy or mutating the database.
  public importAllData(payload: unknown): { count: number } {
    if (!this.db || !this.SQL) return { count: 0 };

    if (this.hasCardVaultSecrets()) {
      throw new Error(
        'Không thể phục hồi bản sao lưu JSON thông thường khi kho thẻ đang chứa số thẻ đầy đủ (vault secrets). ' +
        'Thao tác này bị chặn để tránh làm mất dữ liệu thẻ đã mã hóa hoặc ghép nhầm thẻ theo ID.'
      );
    }

    const nullableString = z.string().nullable().optional();
    const cardSchema = z.object({
      id: z.number().int().positive(), alias: z.string(), bin_6: z.string(), card_last4: z.string(),
      bank_name: nullableString, card_type: nullableString, expiry_month_year: nullableString,
      funding_type: z.enum(CARD_FUNDING_TYPES).nullable().optional(),
      usage_count: z.number().int().optional(), last_used_at: nullableString, status: z.string().optional(),
      notes: nullableString, created_at: z.string().optional(), updated_at: z.string().optional(),
    }).passthrough();
    const chatgptSchema = z.object({
      id: z.number().int().positive(), original_email: z.string(), current_email: z.string(), trial_end_date: nullableString,
      password: nullableString, two_factor_secret: nullableString, is_email_changed: z.number().int().optional(),
      no_phone_update: z.number().int().optional(), trial_start_date: nullableString, status: z.string().optional(),
      linked_card_id: z.number().int().nullable().optional(), notes: nullableString, plan: nullableString,
      check_status: z.string().optional(), check_health: nullableString, check_reason: nullableString,
      last_checked_at: nullableString, source: z.string().optional(), synced_at: nullableString,
      created_at: z.string().optional(), updated_at: z.string().optional(), is_archived: z.number().int().optional(),
      deleted_at: nullableString, is_used_for_chatgpt: z.number().int().optional(),
    }).passthrough();
    const antigravitySchema = z.object({
      id: z.number().int().positive(), google_email: z.string(), phone_masked: nullableString, password: nullableString,
      two_factor_secret: nullableString,
      verification_status: z.string().optional(), quota_plan: z.string().optional(), trial_end_date: nullableString,
      check_status: z.string().optional(), check_health: nullableString, check_reason: nullableString,
      last_checked_at: nullableString, notes: nullableString, source: z.string().optional(), synced_at: nullableString,
      created_at: z.string().optional(), updated_at: z.string().optional(), is_archived: z.number().int().optional(),
      deleted_at: nullableString, is_used_for_chatgpt: z.number().int().optional(),
    }).passthrough();
    const quotaSchema = z.object({
      id: z.number().int().positive(), provider: z.enum(['commandcode', 'opencode', 'codex', 'claude']), name: z.string(),
      api_key: nullableString, cookie: nullableString, endpoint: nullableString, workspace_id: nullableString,
      omni_connection_id: nullableString, note: nullableString, last_checked_at: z.number().nullable().optional(),
      last_status: z.string().nullable().optional(), quota_data: nullableString,
      created_at: z.number().int(), updated_at: z.number().int(),
    }).passthrough();
    const activityLogSchema = z.object({
      id: z.number().int().positive(), action_type: z.string(), entity_type: z.string(),
      entity_id: z.number().int().nullable().optional(), description: z.string(), details_json: nullableString,
      created_at: z.string(),
    }).passthrough();
    const backupSchema = z.object({
      version: z.number().int().optional(),
      bank_cards: z.array(cardSchema),
      chatgpt_accounts: z.array(chatgptSchema),
      antigravity_accounts: z.array(antigravitySchema),
      quota_accounts: z.array(quotaSchema).optional(),
      activity_logs: z.array(activityLogSchema),
    }).superRefine((backup, context) => {
      if (backup.version !== undefined && backup.version !== 1 && backup.version !== 2) {
        context.addIssue({ code: 'custom', path: ['version'], message: 'Unsupported backup version' });
      }
      if ((backup.version ?? 1) >= 2 && !backup.quota_accounts) {
        context.addIssue({ code: 'custom', path: ['quota_accounts'], message: 'Missing quota account data' });
      }
    });
    const parsed = backupSchema.safeParse(payload);
    if (!parsed.success) throw new Error('Invalid backup format: all account, card, quota and activity log arrays are required.');
    const backup = parsed.data;
    const cards = backup.bank_cards;
    const chatgptAccounts = backup.chatgpt_accounts;
    const antigravityAccounts = backup.antigravity_accounts;
    const quotaAccounts = backup.quota_accounts ?? [];
    const restoreQuotaAccounts = (backup.version !== undefined && backup.version >= 2) || backup.quota_accounts !== undefined;
    const activityLogs = backup.activity_logs;
    const sensitiveValues = [
      ...chatgptAccounts.flatMap((account) => [account.password, account.two_factor_secret]),
      ...antigravityAccounts.flatMap((account) => [account.password, account.two_factor_secret]),
      ...quotaAccounts.flatMap((account) => [account.api_key, account.cookie]),
    ];
    for (const value of sensitiveValues) {
      if (typeof value !== 'string' || value === '') continue;
      try {
        this.credentialStorage.decrypt(value);
      } catch {
        throw new Error('Backup credentials cannot be decrypted by this device account. Import was cancelled before local data changed.');
      }
    }
    const originalData = this.db.export();
    const backupPath = `${this.dbPath}.bak`;
    const backupTemporaryPath = `${backupPath}.tmp-${process.pid}`;

    try {
      fs.writeFileSync(backupTemporaryPath, Buffer.from(originalData));
      fs.renameSync(backupTemporaryPath, backupPath);
    } catch (error) {
      try { fs.rmSync(backupTemporaryPath, { force: true }); } catch { /* Preserve the backup write error. */ }
      throw new Error(`Could not create the safety backup; restore was cancelled: ${error instanceof Error ? error.message : 'unknown error'}`);
    }

    let committed = false;
    let totalCount = 0;
    const now = new Date().toISOString();
    try {
      this.db.run('BEGIN TRANSACTION');
      this.db.run('DELETE FROM chatgpt_accounts');
      this.db.run('DELETE FROM bank_cards');
      this.db.run('DELETE FROM antigravity_accounts');
      if (restoreQuotaAccounts) this.db.run('DELETE FROM quota_accounts');
      this.db.run('DELETE FROM activity_logs');

      for (const card of cards) {
        this.db.run(
          `INSERT INTO bank_cards (id, card_uid, alias, bin_6, card_last4, bank_name, card_type, funding_type, expiry_month_year, usage_count, last_used_at, status, notes, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [card.id, crypto.randomUUID(), card.alias, card.bin_6, card.card_last4, card.bank_name ?? null, card.card_type ?? null,
            card.funding_type ?? null,
            card.expiry_month_year ?? null, card.usage_count ?? 0, card.last_used_at ?? null, card.status ?? 'ACTIVE',
            card.notes ?? null, card.created_at ?? now, card.updated_at ?? now]
        );
        totalCount++;
      }

      for (const account of chatgptAccounts) {
        this.db.run(
          `INSERT INTO chatgpt_accounts (id, original_email, current_email, password, two_factor_secret, is_email_changed, no_phone_update, trial_start_date, trial_end_date, status, plan, check_status, check_health, check_reason, last_checked_at, source, synced_at, linked_card_id, notes, created_at, updated_at, is_archived, deleted_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [account.id, account.original_email, account.current_email, this.protectCredential(account.password), this.protectCredential(account.two_factor_secret),
            account.is_email_changed ?? 0, account.no_phone_update ?? 0, account.trial_start_date ?? null,
            account.trial_end_date ?? '', account.status ?? 'ACTIVE', account.plan ?? null, account.check_status ?? 'UNKNOWN',
            account.check_health ?? null, account.check_reason ?? null, account.last_checked_at ?? null,
            account.source ?? 'MANUAL', account.synced_at ?? null, account.linked_card_id ?? null, account.notes ?? null,
            account.created_at ?? now, account.updated_at ?? now, account.is_archived ?? 0, account.deleted_at ?? null]
        );
        totalCount++;
      }

      for (const account of antigravityAccounts) {
        this.db.run(
          `INSERT INTO antigravity_accounts (id, google_email, phone_masked, password, two_factor_secret, verification_status, quota_plan, trial_end_date, check_status, check_health, check_reason, last_checked_at, source, synced_at, notes, created_at, updated_at, is_archived, deleted_at, is_used_for_chatgpt)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [account.id, account.google_email, account.phone_masked ?? null, this.protectCredential(account.password),
            this.protectCredential(account.two_factor_secret),
            account.verification_status ?? 'VERIFIED', account.quota_plan ?? 'FREE', account.trial_end_date ?? null,
            account.check_status ?? 'UNKNOWN', account.check_health ?? null, account.check_reason ?? null,
            account.last_checked_at ?? null, account.source ?? 'MANUAL', account.synced_at ?? null, account.notes ?? null,
            account.created_at ?? now, account.updated_at ?? now, account.is_archived ?? 0, account.deleted_at ?? null,
            account.is_used_for_chatgpt ?? 0]
        );
        totalCount++;
      }

      if (restoreQuotaAccounts) {
        for (const account of quotaAccounts) {
          this.db.run(
            `INSERT INTO quota_accounts (id, provider, name, api_key, cookie, endpoint, note, last_checked_at, last_status, quota_data, created_at, updated_at, workspace_id, omni_connection_id)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [account.id, account.provider, account.name, this.protectCredential(account.api_key), this.protectCredential(account.cookie),
              account.endpoint ?? null, account.note ?? null, account.last_checked_at ?? null, account.last_status ?? 'UNKNOWN',
              account.quota_data ?? null, account.created_at, account.updated_at, account.workspace_id ?? null,
              account.omni_connection_id ?? null]
          );
          totalCount++;
        }
      }

      for (const log of activityLogs) {
        this.db.run(
          `INSERT INTO activity_logs (id, action_type, entity_type, entity_id, description, details_json, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
          [log.id, log.action_type, log.entity_type, log.entity_id ?? null, log.description,
            sanitizeLogDetailsJson(log.details_json), log.created_at]
        );
        totalCount++;
      }

      this.db.run('COMMIT');
      committed = true;
      this.persistDatabase();
    } catch (error) {
      if (!committed) {
        try { this.db.run('ROLLBACK'); } catch { /* Transaction may not have started. */ }
      } else {
        try { this.db.close(); } catch { /* Replace the in-memory database with the pre-restore snapshot. */ }
        this.db = new this.SQL.Database(originalData);
      }
      throw new Error(`Backup restore failed and current data was preserved: ${error instanceof Error ? error.message : 'unknown error'}`);
    }

    this.addLog('IMPORT_DATA', 'SYSTEM', null, `Phục hồi cơ sở dữ liệu thành công (${totalCount} bản ghi)`);
    return { count: totalCount };
  }

  public syncCockpitInventory(
    input: CockpitInventoryAccount[],
    options?: {
      forceLog?: boolean;
      deferSave?: boolean;
      healthResults?: Array<{ provider: 'codex' | 'antigravity'; email: string; healthResult: OmniHealthResult }>;
    },
  ): OmniRouteSyncResult {
    if (!this.db) throw new Error('Database chưa được khởi tạo.');
    const accounts = z.array(z.object({
      provider: z.enum(['antigravity', 'codex']), id: z.string().min(1).max(200),
      email: z.email().max(254).transform(value => value.toLowerCase()), plan: z.string().max(200).nullable(),
      subscriptionEndDate: z.iso.date().nullable().optional(),
    })).max(2000).parse(input);
    const result: OmniRouteSyncResult = {
      success: true, antigravityCount: 0, codexCount: 0, totalAntigravityFound: 0,
      totalCodexFound: 0, antigravityInserted: 0, antigravityUpdated: 0, codexInserted: 0, codexUpdated: 0,
    };
    const now = new Date().toISOString();
    const imported = new Set<string>();
    const healthMap = new Map<string, OmniHealthResult>();
    for (const item of options?.healthResults ?? []) {
      healthMap.set(`${item.provider}:${item.email.toLowerCase()}`, item.healthResult);
    }
    this.db.run('BEGIN TRANSACTION');
    try {
      for (const account of accounts) {
        this.db.run(`INSERT INTO account_sync_links (provider,email,source,external_id,synced_at)
          VALUES (?,?,'COCKPIT',?,?) ON CONFLICT(provider,source,external_id)
          DO UPDATE SET email=excluded.email,synced_at=excluded.synced_at`, [account.provider, account.email, account.id, now]);
        const key = `${account.provider}:${account.email}`;
        if (imported.has(key)) continue;
        imported.add(key);
        const prefix = account.provider === 'codex' ? 'codex' : 'antigravity';
        const subscriptionEndDate = account.subscriptionEndDate && accounts.every(candidate =>
          candidate.provider !== account.provider || candidate.email !== account.email ||
          candidate.subscriptionEndDate === account.subscriptionEndDate) ? account.subscriptionEndDate : null;
        const action = this.mergeCockpitInventoryAccount({ ...account, subscriptionEndDate }, now, healthMap.get(key));
        result[prefix === 'codex' ? 'totalCodexFound' : 'totalAntigravityFound'] += 1;
        if (action === 'skipped') continue;
        const countKey = prefix === 'codex' ? 'codexCount' : 'antigravityCount';
        result[countKey] += 1;
        const actionKey = prefix === 'codex'
          ? (action === 'inserted' ? 'codexInserted' : 'codexUpdated')
          : (action === 'inserted' ? 'antigravityInserted' : 'antigravityUpdated');
        result[actionKey] = (result[actionKey] ?? 0) + 1;
      }
      this.db.run('COMMIT');
    } catch (error: unknown) {
      this.db.run('ROLLBACK');
      throw error;
    }
    const shouldLog = Boolean(options?.forceLog || (result.antigravityInserted ?? 0) > 0 || (result.codexInserted ?? 0) > 0);
    if (options?.deferSave) {
      this.hasPendingSave = true;
      if (shouldLog) {
        this.saveBatchDepth += 1;
        try {
          this.addLog('SYNC_COCKPIT', 'SYSTEM', null, `Đồng bộ danh sách Cockpit: ${result.antigravityCount} Antigravity, ${result.codexCount} Codex.`);
        } finally {
          this.saveBatchDepth -= 1;
        }
      }
      return result;
    }
    this.runInSaveBatch(() => {
      this.save();
      if (shouldLog) {
        this.addLog('SYNC_COCKPIT', 'SYSTEM', null, `Đồng bộ danh sách Cockpit: ${result.antigravityCount} Antigravity, ${result.codexCount} Codex.`);
      }
    });
    return result;
  }

  private mergeCockpitInventoryAccount(account: CockpitInventoryAccount, now: string, healthResult?: OmniHealthResult): 'inserted' | 'updated' | 'skipped' {
    if (!this.db) throw new Error('Database chưa được khởi tạo.');
    const codex = account.provider === 'codex';
    const table = codex ? 'chatgpt_accounts' : 'antigravity_accounts';
    const matches = this.readAccountSyncMatches(account.provider, account.email);
    if (matches.length > 1 || matches[0]?.deleted || matches[0]?.archived) return 'skipped';
    const hasDetailedHealth = Boolean(healthResult && (healthResult.status !== 'UNKNOWN' || healthResult.health !== 'UNKNOWN'));
    const normalizedPlan = healthResult?.plan?.trim() || null;
    if (matches[0]) {
      this.db.run(`UPDATE ${table} SET source=CASE WHEN source IN ('OMNIROUTE','OMNIROUTE_COCKPIT')
        THEN 'OMNIROUTE_COCKPIT' ELSE 'COCKPIT' END,synced_at=?,updated_at=? WHERE id=?`, [now, now, matches[0].id]);
      if (codex && account.subscriptionEndDate) this.db.run(`UPDATE chatgpt_accounts SET trial_end_date=?
        WHERE id=? AND LOWER(TRIM(COALESCE(NULLIF(TRIM(current_email),''),original_email)))=?`,
        [account.subscriptionEndDate, matches[0].id, account.email]);
      if (hasDetailedHealth && healthResult) {
        const checkedAtValue = healthResult.checkedAt || null;
        if (codex) {
          this.db.run(
            `UPDATE chatgpt_accounts SET check_status=?, check_health=?, check_reason=?, last_checked_at=?,
             plan=CASE WHEN source='MANUAL' THEN COALESCE(NULLIF(plan,''), ?) ELSE COALESCE(?, plan) END WHERE id=?`,
            [healthResult.status, healthResult.health, healthResult.reason, checkedAtValue, normalizedPlan, normalizedPlan, matches[0].id]
          );
        } else {
          const agyPlan = normalizedPlan ? normalizedPlan.toUpperCase() : null;
          this.db.run(
            `UPDATE antigravity_accounts SET check_status=?, check_health=?, check_reason=?, last_checked_at=?,
             quota_plan=CASE WHEN source='MANUAL' THEN COALESCE(NULLIF(NULLIF(quota_plan,'UNKNOWN'),''), ?, 'UNKNOWN') ELSE COALESCE(?, NULLIF(quota_plan,''), 'UNKNOWN') END WHERE id=?`,
            [healthResult.status, healthResult.health, healthResult.reason, checkedAtValue, agyPlan, agyPlan, matches[0].id]
          );
        }
      }
      return 'updated';
    }
    const initialStatus = hasDetailedHealth && healthResult ? healthResult.status : 'UNKNOWN';
    const initialHealth = hasDetailedHealth && healthResult ? healthResult.health : null;
    const initialReason = hasDetailedHealth && healthResult ? healthResult.reason : null;
    const initialCheckedAt = hasDetailedHealth && healthResult && healthResult.checkedAt ? healthResult.checkedAt : null;
    if (codex) this.db.run(`INSERT INTO chatgpt_accounts
      (original_email,current_email,trial_end_date,status,plan,check_status,check_health,check_reason,last_checked_at,source,synced_at,created_at,updated_at)
      VALUES (?,?,?,'ACTIVE',?,?,?,?,?,'COCKPIT',?,?,?)`,
      [account.email, account.email, account.subscriptionEndDate ?? '', normalizedPlan, initialStatus, initialHealth, initialReason, initialCheckedAt, now, now, now]);
    else this.db.run(`INSERT INTO antigravity_accounts
      (google_email,verification_status,quota_plan,check_status,check_health,check_reason,last_checked_at,source,synced_at,created_at,updated_at)
      VALUES (?,'UNVERIFIED',?,?,?,?,?,'COCKPIT',?,?,?)`,
      [account.email, normalizedPlan ? normalizedPlan.toUpperCase() : 'UNKNOWN', initialStatus, initialHealth, initialReason, initialCheckedAt, now, now, now]);
    return 'inserted';
  }

  private readAccountSyncMatches(provider: 'codex' | 'antigravity', email: string): Array<{ id: number; source: string; deleted: boolean; archived: boolean }> {
    if (!this.db) throw new Error('Database chưa được khởi tạo.');
    const codex = provider === 'codex';
    const table = codex ? 'chatgpt_accounts' : 'antigravity_accounts';
    const predicate = codex ? '(LOWER(TRIM(original_email))=? OR LOWER(TRIM(current_email))=?)' : 'LOWER(TRIM(google_email))=?';
    // Retired duplicates block re-import only when no live account matches this email.
    const statement = this.db.prepare(`SELECT id,source,deleted_at,is_archived FROM ${table}
      WHERE ${predicate} ORDER BY (deleted_at IS NOT NULL OR COALESCE(is_archived,0)=1),id LIMIT 2`);
    const matches: Array<{ id: number; source: string; deleted: boolean; archived: boolean }> = [];
    try {
      statement.bind(codex ? [email.toLowerCase(), email.toLowerCase()] : [email.toLowerCase()]);
      while (statement.step()) {
        const row = statement.getAsObject();
        matches.push({ id: Number(row.id), source: String(row.source), deleted: Boolean(row.deleted_at), archived: row.is_archived === 1 });
      }
      const activeMatches = matches.filter(match => !match.deleted && !match.archived);
      return activeMatches.length > 0 ? activeMatches : matches;
    } finally { statement.free(); }
  }

  public async syncFromOmniRoute(omniRouteDbPath?: string): Promise<OmniRouteSyncResult> {
    if (!this.db) {
      return {
        success: false,
        antigravityCount: 0,
        codexCount: 0,
        totalAntigravityFound: 0,
        totalCodexFound: 0,
        error: 'Database chưa được khởi tạo',
      };
    }

    const transaction = { active: false };
    try {
      const rows = await this.readOmniConnections(omniRouteDbPath);

      const now = new Date().toISOString();

      let totalAntigravityFound = 0;
      let totalCodexFound = 0;
      let antigravityInserted = 0;
      let antigravityUpdated = 0;
      let codexInserted = 0;
      let codexUpdated = 0;
      let convertedCount = 0;

      this.db.run('BEGIN TRANSACTION');
      transaction.active = true;
      for (const row of rows) {
        const prov = (row.provider || '').toLowerCase().trim();

        // 1. Antigravity accounts
        if (isAntigravityConnection(prov)) {
          const rawEmail = (row.email || row.name || '').trim();
          if (!rawEmail || !rawEmail.includes('@')) continue;

          totalAntigravityFound++;

          const check_status = this.mapOmniTestStatus(row.test_status);

          let quota_plan: string | null = null;
          if (row.provider_specific_data) {
            try {
              const parsed = JSON.parse(row.provider_specific_data);
              const text = `${parsed.tier || ''} ${parsed.plan || ''} ${parsed.subscriptionTier || ''}`.toLowerCase();
              if (text.includes('enterprise')) {
                quota_plan = 'ENTERPRISE';
              } else if (text.includes('pro')) {
                quota_plan = 'PRO';
              }
            } catch {}
          }
          if (!quota_plan && row.display_name) {
            const dn = row.display_name.toLowerCase();
            if (dn.includes('enterprise')) quota_plan = 'ENTERPRISE';
            else if (dn.includes('pro')) quota_plan = 'PRO';
          }

          // Kiểm tra xem đã có trong antigravity_accounts chưa
          const matches = this.readAccountSyncMatches('antigravity', rawEmail);
          if (matches.length > 1 || matches[0]?.deleted || matches[0]?.archived) continue;
          const existingId = matches[0]?.id;
          const existingSource = matches[0]?.source ?? 'MANUAL';

          if (existingId) {
            // Tự động chuyển đổi nếu trước đó là MANUAL
            if (existingSource !== 'OMNIROUTE') {
              convertedCount++;
            }
            // Cập nhật: nếu không có thông tin chắc chắn (UNKNOWN) thì giữ nguyên check_status cũ
            if (check_status !== 'UNKNOWN') {
              this.db.run(
                `UPDATE antigravity_accounts
                 SET check_status = ?, quota_plan = COALESCE(NULLIF(NULLIF(quota_plan,'UNKNOWN'),''),?,'UNKNOWN'), source = CASE WHEN source IN ('COCKPIT','OMNIROUTE_COCKPIT') THEN 'OMNIROUTE_COCKPIT' ELSE 'OMNIROUTE' END, synced_at = ?, last_checked_at = ?, updated_at = ?
                 WHERE id = ?`,
                [check_status, quota_plan, now, now, now, existingId]
              );
            } else {
              this.db.run(
                `UPDATE antigravity_accounts
                 SET quota_plan = COALESCE(NULLIF(NULLIF(quota_plan,'UNKNOWN'),''),?,'UNKNOWN'), source = CASE WHEN source IN ('COCKPIT','OMNIROUTE_COCKPIT') THEN 'OMNIROUTE_COCKPIT' ELSE 'OMNIROUTE' END, synced_at = ?, updated_at = ?
                 WHERE id = ?`,
                [quota_plan, now, now, existingId]
              );
            }
            antigravityUpdated++;
          } else {
            // Tạo mới
            this.db.run(
              `INSERT INTO antigravity_accounts
               (google_email, phone_masked, verification_status, quota_plan, trial_end_date, check_status, last_checked_at, source, synced_at, notes, created_at, updated_at)
               VALUES (?, NULL, 'UNVERIFIED', ?, NULL, ?, ?, 'OMNIROUTE', ?, 'Import từ OmniRoute', ?, ?)`,
              [rawEmail, quota_plan ?? 'UNKNOWN', check_status, check_status === 'ALIVE' ? now : null, now, now, now]
            );
            antigravityInserted++;
          }
        }

        // 2. Codex / ChatGPT accounts
        if (
          isCodexConnection(prov)
        ) {
          const rawEmail = (row.email || row.name || '').trim();
          if (!rawEmail || !rawEmail.includes('@')) continue;

          totalCodexFound++;

          const check_status = this.mapOmniTestStatus(row.test_status);
          const plan = this.extractChatGPTPlan(row.provider_specific_data, row.display_name || row.name);

          // Kiểm tra xem đã có trong chatgpt_accounts chưa
          const matches = this.readAccountSyncMatches('codex', rawEmail);
          if (matches.length > 1 || matches[0]?.deleted || matches[0]?.archived) continue;
          const existingId = matches[0]?.id;
          const existingSource = matches[0]?.source ?? 'MANUAL';

          if (existingId) {
            if (existingSource !== 'OMNIROUTE') {
              convertedCount++;
            }
            // Nếu không có thông tin chắc chắn (UNKNOWN) thì giữ nguyên check_status cũ
            if (check_status !== 'UNKNOWN') {
              this.db.run(
                `UPDATE chatgpt_accounts
                 SET check_status = ?, plan = COALESCE(NULLIF(plan,''),?), source = CASE WHEN source IN ('COCKPIT','OMNIROUTE_COCKPIT') THEN 'OMNIROUTE_COCKPIT' ELSE 'OMNIROUTE' END, synced_at = ?, last_checked_at = ?, updated_at = ?
                 WHERE id = ?`,
                [check_status, plan, now, now, now, existingId]
              );
            } else {
              this.db.run(
                `UPDATE chatgpt_accounts
                 SET plan = COALESCE(NULLIF(plan,''),?), source = CASE WHEN source IN ('COCKPIT','OMNIROUTE_COCKPIT') THEN 'OMNIROUTE_COCKPIT' ELSE 'OMNIROUTE' END, synced_at = ?, updated_at = ?
                 WHERE id = ?`,
                [plan, now, now, existingId]
              );
            }
            codexUpdated++;
          } else {
            this.db.run(
              `INSERT INTO chatgpt_accounts
               (original_email, current_email, password, two_factor_secret, is_email_changed, no_phone_update, trial_start_date, trial_end_date, status, check_status, last_checked_at, plan, source, synced_at, notes, created_at, updated_at)
               VALUES (?, ?, '', '', 0, 0, ?, ?, 'ACTIVE', ?, ?, ?, 'OMNIROUTE', ?, 'Import từ OmniRoute', ?, ?)`,
              [rawEmail, rawEmail, null, '', check_status, check_status === 'ALIVE' ? now : null, plan, now, now, now]
            );
            codexInserted++;
          }
        }
      }

      this.db.run('COMMIT');
      transaction.active = false;
      this.save();
      this.addLog(
        'SYNC_OMNIROUTE',
        'SYSTEM',
        null,
        `Đồng bộ từ OmniRoute: +${antigravityInserted} AGY mới, ${antigravityUpdated} AGY cập nhật; +${codexInserted} Codex mới, ${codexUpdated} Codex cập nhật (Chuyển đổi ${convertedCount} tài khoản sang OMNIROUTE).`,
        {
          antigravityInserted,
          antigravityUpdated,
          codexInserted,
          codexUpdated,
          converted: convertedCount,
          totalAntigravityFound,
          totalCodexFound,
        }
      );

      return {
        success: true,
        antigravityCount: antigravityInserted + antigravityUpdated,
        codexCount: codexInserted + codexUpdated,
        totalAntigravityFound,
        totalCodexFound,
        antigravityInserted,
        antigravityUpdated,
        codexInserted,
        codexUpdated,
        converted: convertedCount,
      };
    } catch {
      if (transaction.active) this.db.run('ROLLBACK');
      console.error('[AccountSync] OmniRoute inventory sync failed.');
      return {
        success: false,
        antigravityCount: 0,
        codexCount: 0,
        totalAntigravityFound: 0,
        totalCodexFound: 0,
        error: 'Không đồng bộ được danh sách OmniRoute. Kiểm tra dịch vụ local và quyền truy cập.',
      };
    }
  }

  private getOmniRouteDbPath(customPath?: string): string {
    return (
      customPath ||
      path.join(
        process.env.USERPROFILE || process.env.HOME || os.homedir(),
        '.omniroute',
        'storage.sqlite'
      )
    );
  }

  private async readOmniConnections(omniRouteDbPath?: string): Promise<
    Array<{
      id: string;
      provider: string;
      email: string | null;
      name: string | null;
      display_name: string | null;
      test_status: string | null;
      provider_specific_data: string | null;
    }>
  > {
    if (!omniRouteDbPath) return this.omniRoute.getConnections();
    const targetOmniPath = this.getOmniRouteDbPath(omniRouteDbPath);
    if (!fs.existsSync(targetOmniPath)) {
      throw new Error(`Không tìm thấy file SQLite của OmniRoute tại: ${targetOmniPath}`);
    }
    const omniStats = fs.statSync(targetOmniPath);
    if (!omniStats.isFile() || omniStats.size > 50 * 1024 * 1024) {
      throw new Error('File SQLite của OmniRoute vượt quá giới hạn dung lượng cho phép (50 MB).');
    }

    const SQL = await initSqlJs();
    const omniBuffer = fs.readFileSync(targetOmniPath);
    const omniDb = new SQL.Database(omniBuffer);

    try {
      const tableCheck = omniDb.exec(
        "SELECT name FROM sqlite_master WHERE type='table' AND name='provider_connections'"
      );
      if (!tableCheck || tableCheck.length === 0 || !tableCheck[0].values || tableCheck[0].values.length === 0) {
        throw new Error('Bảng provider_connections không tồn tại trong OmniRoute database');
      }

      const stmt = omniDb.prepare(
        `SELECT id, provider, email, name, display_name, test_status, provider_specific_data
         FROM provider_connections`
      );

      const rows: Array<{
        id: string;
        provider: string;
        email: string | null;
        name: string | null;
        display_name: string | null;
        test_status: string | null;
        provider_specific_data: string | null;
      }> = [];

      try {
        while (stmt.step()) {
          const row = stmt.getAsObject() as Record<string, unknown>;
          rows.push({
            id: String(row.id ?? ''),
            provider: String(row.provider ?? ''),
            email: typeof row.email === 'string' ? row.email : null,
            name: typeof row.name === 'string' ? row.name : null,
            display_name: typeof row.display_name === 'string' ? row.display_name : null,
            test_status: typeof row.test_status === 'string' ? row.test_status : null,
            provider_specific_data: typeof row.provider_specific_data === 'string' ? row.provider_specific_data : null,
          });
        }
      } finally {
        stmt.free();
      }
      return rows;
    } finally {
      omniDb.close();
    }
  }

  private extractChatGPTPlan(providerSpecificData?: string | null, fallbackName?: string | null): string | null {
    let plan: string | null = null;
    if (providerSpecificData) {
      try {
        const parsed = JSON.parse(providerSpecificData);
        const raw =
          parsed.workspacePlanType ||
          parsed.chatgptPlanType ||
          parsed.plan ||
          parsed.planType ||
          parsed.tier ||
          parsed.subscriptionTier ||
          parsed.accountPlan ||
          parsed.subscription ||
          parsed.subscription_plan;
        if (typeof raw === 'string' && raw.trim()) {
          plan = raw.trim();
        }
      } catch {}
    }
    if (!plan && fallbackName) {
      const lower = fallbackName.toLowerCase();
      if (lower.includes('plus')) plan = 'Plus';
      else if (lower.includes('k12')) plan = 'K12';
      else if (lower.includes('team')) plan = 'Team';
      else if (lower.includes('pro')) plan = 'Pro';
      else if (lower.includes('enterprise')) plan = 'Enterprise';
    }
    if (plan) {
      const p = plan.toLowerCase();
      if (p === 'plus') return 'Plus';
      if (p === 'k12') return 'K12';
      if (p === 'pro') return 'Pro';
      if (p === 'team') return 'Team';
      if (p === 'enterprise') return 'Enterprise';
      if (p === 'free') return 'Free';
      return plan;
    }
    return null;
  }

  private mapOmniTestStatus(_testStatus?: string | null): 'ALIVE' | 'DIE' | 'UNKNOWN' {
    // A persisted connection status is metadata, never fresh account verification.
    return 'UNKNOWN';
  }

  private readLocalOmniAccountTarget(
    provider: 'codex' | 'antigravity',
    id: number,
  ): {
    email: string;
    source: unknown;
    check_status: unknown;
    check_health: unknown;
    check_reason: unknown;
    last_checked_at: unknown;
  } | null {
    if (!this.db) return null;
    const table = provider === 'codex' ? 'chatgpt_accounts' : 'antigravity_accounts';
    const emailColumn = provider === 'codex' ? "COALESCE(NULLIF(current_email,''), original_email)" : 'google_email';
    const statement = this.db.prepare(
      `SELECT ${emailColumn} AS email, source, check_status, check_health, check_reason, last_checked_at FROM ${table} WHERE id = ? AND deleted_at IS NULL LIMIT 1`
    );
    try {
      statement.bind([id]);
      const local = statement.step() ? statement.getAsObject() : null;
      if (!local || typeof local.email !== 'string') return null;
      return {
        email: local.email,
        source: local.source,
        check_status: local.check_status,
        check_health: local.check_health,
        check_reason: local.check_reason,
        last_checked_at: local.last_checked_at,
      };
    } finally {
      statement.free();
    }
  }

  private applyOmniAccountProbeResult(
    provider: 'codex' | 'antigravity',
    id: number,
    local: {
      email: string;
      source: unknown;
      check_status: unknown;
      check_health: unknown;
      check_reason: unknown;
      last_checked_at: unknown;
    },
    result: OmniHealthResult,
    notify = false,
  ): OmniHealthResult {
    if (!this.db) return result;
    // Preserve direct OAuth verification on manual accounts when Cockpit/OmniRoute simply does not contain the account yet.
    if (result.status === 'UNKNOWN' && result.health === 'MISSING' && local.source === 'MANUAL' && local.check_status === 'ALIVE') {
      return {
        ...result,
        status: 'ALIVE',
        health: typeof local.check_health === 'string' && local.check_health === 'QUOTA_LIMITED' ? 'QUOTA_LIMITED' : 'VERIFIED',
        reason: typeof local.check_reason === 'string' && local.check_reason ? local.check_reason : 'Đã xác minh trực tiếp qua Google OAuth.',
        checkedAt: typeof local.last_checked_at === 'string' ? local.last_checked_at : result.checkedAt,
      };
    }
    const table = provider === 'codex' ? 'chatgpt_accounts' : 'antigravity_accounts';
    const emailColumn = provider === 'codex' ? "COALESCE(NULLIF(current_email,''), original_email)" : 'google_email';
    const plan = result.plan?.trim();
    const planColumn = provider === 'codex' ? 'plan' : 'quota_plan';
    const normalizedPlan = provider === 'antigravity' && plan ? plan.toUpperCase() : plan;
    const checkedAtValue = result.checkedAt || null;
    this.db.run(
      `UPDATE ${table} SET check_status = ?, check_health = ?, check_reason = ?, last_checked_at = ?,
       ${planColumn} = COALESCE(?, ${planColumn}), updated_at = ?
       WHERE id = ? AND deleted_at IS NULL AND ${emailColumn} = ?`,
      [result.status, result.health, result.reason, checkedAtValue, normalizedPlan || null, new Date().toISOString(), id, local.email]
    );
    const updated = this.db.getRowsModified() > 0;
    this.save();
    if (updated && result.status === 'DIE') {
      try { this.deadAccountListener?.({ email: local.email, provider: provider === 'codex' ? 'ChatGPT' : 'Antigravity', plan: normalizedPlan }, notify); }
      catch { console.warn('[AppDatabase] Account status notification failed.'); }
    }
    return result;
  }

  private async checkOmniAccount(
    provider: 'codex' | 'antigravity',
    id: number,
    omniRouteDbPath?: string,
    connections?: OmniConnection[],
    notify = false,
    cockpitRoot?: string,
    cockpitAccounts?: CockpitAccount[],
  ): Promise<OmniHealthResult> {
    if (!this.db) return createUnknownHealth('Database chưa khởi tạo.');
    const local = this.readLocalOmniAccountTarget(provider, id);
    if (!local) return createUnknownHealth('Không tìm thấy tài khoản.','MISSING');
    const result = await this.probeOmniAccount(provider, local.email, omniRouteDbPath, connections, cockpitRoot, cockpitAccounts);
    return this.applyOmniAccountProbeResult(provider, id, local, result, notify);
  }

  private async probeOmniAccount(
    provider: 'codex' | 'antigravity',
    email: string,
    omniRouteDbPath?: string,
    connections?: OmniConnection[],
    cockpitRoot?: string,
    cockpitAccounts?: CockpitAccount[],
  ): Promise<OmniHealthResult> {
    if (cockpitRoot !== undefined || cockpitAccounts !== undefined) {
      return probeCockpitAccount(provider, email, cockpitRoot, cockpitAccounts);
    }
    try {
      const rows = connections ?? await this.readOmniConnections(omniRouteDbPath);
      const matches = selectOmniConnections(rows, provider, email);
      const enabled = matches.filter((connection) => connection.active !== false);
      if (!matches.length) return createUnknownHealth('Không tìm thấy kết nối đúng provider và email trong OmniRoute.','MISSING');
      if (!enabled.length) return createUnknownHealth('Kết nối đang bị tắt trong OmniRoute. Không kết luận tài khoản chết.','DISABLED');
      if (enabled.length !== 1) return createUnknownHealth('Có nhiều kết nối cùng email. Cần chọn đúng kết nối/workspace trong OmniRoute.','AMBIGUOUS');
      if (omniRouteDbPath) return createUnknownHealth('Đây là snapshot SQLite; cần API OmniRoute local để xác minh mới.');
      return classifyOmniUsage(provider, await this.omniRoute.getUsage(enabled[0].id));
    } catch {
      return createUnknownHealth('Không kết nối được API OmniRoute local. Hãy kiểm tra http://localhost:20130.','UNAVAILABLE');
    }
  }

  public async checkAntigravityViaOmni(id: number, _googleEmail?: string, omniRouteDbPath?: string, cockpitRoot?: string) {
    const result = await this.checkOmniAccount('antigravity', id, omniRouteDbPath, undefined, false, cockpitRoot);
    return { ...result, quota_plan: result.plan, error: result.status === 'ALIVE' ? undefined : result.reason };
  }

  public async checkChatGPTViaOmni(id: number, _email?: string, omniRouteDbPath?: string, cockpitRoot?: string) {
    const result = await this.checkOmniAccount('codex', id, omniRouteDbPath, undefined, false, cockpitRoot);
    return { ...result, error: result.status === 'ALIVE' ? undefined : result.reason };
  }

  private readActiveAccountIdsPage(table: 'chatgpt_accounts' | 'antigravity_accounts', offset: number): number[] {
    if (!this.db) return [];
    const statement = this.db.prepare(
      `SELECT id FROM ${table} WHERE deleted_at IS NULL AND COALESCE(is_archived,0) = 0 ORDER BY id LIMIT 50 OFFSET ?`
    );
    try {
      statement.bind([offset]);
      const ids: number[] = [];
      while (statement.step()) {
        const row = statement.getAsObject();
        if (typeof row.id === 'number') ids.push(row.id);
      }
      return ids;
    } finally {
      statement.free();
    }
  }

  private readAllActiveAccountIds(table: 'chatgpt_accounts' | 'antigravity_accounts'): number[] {
    const ids: number[] = [];
    const paging = { offset: 0 };
    while (this.db) {
      const page = this.readActiveAccountIdsPage(table, paging.offset);
      ids.push(...page);
      if (page.length < 50) return ids;
      paging.offset += 50;
    }
    return ids;
  }

  private async probeProviderAccountsViaOmni(
    provider: 'codex' | 'antigravity',
    options: {
      omniRouteDbPath?: string;
      connections?: OmniConnection[];
      cockpitRoot?: string;
      cockpitAccounts?: CockpitAccount[];
    },
  ): Promise<Array<{ id: number; local: ReturnType<AppDatabase['readLocalOmniAccountTarget']>; result: OmniHealthResult }>> {
    const table = provider === 'codex' ? 'chatgpt_accounts' : 'antigravity_accounts';
    const ids = this.readAllActiveAccountIds(table);
    const probed: Array<{ id: number; local: ReturnType<AppDatabase['readLocalOmniAccountTarget']>; result: OmniHealthResult }> = [];
    const cursor = { offset: 0 };
    while (cursor.offset < ids.length) {
      const batch = await Promise.all(
        ids.slice(cursor.offset, cursor.offset + 3).map(async (id) => {
          const local = this.readLocalOmniAccountTarget(provider, id);
          if (!local) return { id, local: null, result: createUnknownHealth('Không tìm thấy tài khoản.', 'MISSING') };
          const result = await this.probeOmniAccount(
            provider,
            local.email,
            options.omniRouteDbPath,
            options.connections,
            options.cockpitRoot,
            options.cockpitAccounts,
          );
          return { id, local, result };
        })
      );
      probed.push(...batch);
      cursor.offset += 3;
    }
    return probed;
  }

  public async checkAllViaOmni(target: 'all' | 'antigravity' | 'chatgpt' = 'all', omniRouteDbPath?: string, notify = false, cockpitRoot?: string) {
    const counts = { success: true, antigravityChecked: 0, chatgptChecked: 0, converted: 0, unknownCount: 0 };
    if (!this.db) return { ...counts, success: false, error: 'Database chưa khởi tạo.' };
    try {
      const cockpitSnapshot = cockpitRoot !== undefined
        ? await readCockpitAccounts(cockpitRoot).catch(() => null)
        : null;
      const codexUsesCockpit = Boolean(cockpitSnapshot && cockpitSnapshot.codexReadable !== false);
      const antigravityUsesCockpit = Boolean(cockpitSnapshot);
      const checkCodex = target === 'all' || target === 'chatgpt';
      const checkAntigravity = target === 'all' || target === 'antigravity';
      const needsOmniConnections = (checkCodex && !codexUsesCockpit) || (checkAntigravity && !antigravityUsesCockpit);
      const omniConnections = needsOmniConnections
        ? await this.readOmniConnections(omniRouteDbPath).catch(() => null)
        : undefined;
      if (needsOmniConnections && omniConnections === null && (!cockpitSnapshot || (target === 'chatgpt' && !codexUsesCockpit))) {
        return { ...counts, success: false, error: 'Không đọc được dữ liệu kiểm tra local. Đã giữ nguyên trạng thái đã xác minh trước đó.' };
      }
      if (cockpitSnapshot) {
        this.syncCockpitInventory(cockpitSnapshot.accounts, { deferSave: true });
      }
      const codexProbed = checkCodex && (codexUsesCockpit || omniConnections !== null)
        ? await this.probeProviderAccountsViaOmni('codex', {
            omniRouteDbPath,
            connections: codexUsesCockpit ? undefined : omniConnections ?? undefined,
            cockpitRoot: codexUsesCockpit ? cockpitRoot : undefined,
            cockpitAccounts: codexUsesCockpit ? cockpitSnapshot?.accounts : undefined,
          })
        : [];
      const antigravityProbed = checkAntigravity && (antigravityUsesCockpit || omniConnections !== null)
        ? await this.probeProviderAccountsViaOmni('antigravity', {
            omniRouteDbPath,
            connections: antigravityUsesCockpit ? undefined : omniConnections ?? undefined,
            cockpitRoot: antigravityUsesCockpit ? cockpitRoot : undefined,
            cockpitAccounts: antigravityUsesCockpit ? cockpitSnapshot?.accounts : undefined,
          })
        : [];
      this.runInSaveBatch(() => {
        for (const item of codexProbed) {
          const applied = item.local
            ? this.applyOmniAccountProbeResult('codex', item.id, item.local, item.result, notify)
            : item.result;
          counts.chatgptChecked += 1;
          if (applied.status === 'UNKNOWN') counts.unknownCount += 1;
        }
        for (const item of antigravityProbed) {
          const applied = item.local
            ? this.applyOmniAccountProbeResult('antigravity', item.id, item.local, item.result, notify)
            : item.result;
          counts.antigravityChecked += 1;
          if (applied.status === 'UNKNOWN') counts.unknownCount += 1;
        }
      });
      return counts;
    } catch {
      return { ...counts, success: false, error: 'Không đọc được dữ liệu kiểm tra local. Đã giữ nguyên trạng thái đã xác minh trước đó.' };
    } finally {
      if (this.saveBatchDepth === 0 && this.quotaSweepDepth === 0 && this.hasPendingSave) {
        this.hasPendingSave = false;
        this.save();
      }
    }
  }

  private resolveCockpitQuotaNote(existingNote: string | null | undefined, plan: string | undefined): string | null {
    const trimmed = existingNote?.trim() || '';
    const isAutoNote =
      !trimmed ||
      trimmed === 'Đồng bộ qua Cockpit' ||
      /^Gói:\s*.+·\s*(?:Cockpit|OmniRoute)$/i.test(trimmed);
    if (!isAutoNote) return existingNote ?? null;
    if (plan) return `Gói: ${plan} · Cockpit`;
    return trimmed ? (existingNote ?? null) : null;
  }

  private readChatGPTCodexEmailSets(): { activeEmails: Map<string, string>; suppressedEmails: Set<string> } {
    const activeEmails = new Map<string, string>();
    const suppressedEmails = new Set<string>();
    if (!this.db) return { activeEmails, suppressedEmails };

    const activeStmt = this.db.prepare(
      `SELECT current_email, original_email
       FROM chatgpt_accounts
       WHERE deleted_at IS NULL AND COALESCE(is_archived, 0) = 0 AND status = 'ACTIVE'`,
    );
    try {
      while (activeStmt.step()) {
        const row = activeStmt.getAsObject();
        const current = typeof row.current_email === 'string' ? row.current_email.trim() : '';
        const original = typeof row.original_email === 'string' ? row.original_email.trim() : '';
        const email = current || original;
        if (email && !activeEmails.has(email.toLowerCase())) {
          activeEmails.set(email.toLowerCase(), email);
        }
      }
    } finally {
      activeStmt.free();
    }

    const inactiveStmt = this.db.prepare(
      `SELECT current_email, original_email
       FROM chatgpt_accounts
       WHERE deleted_at IS NOT NULL OR COALESCE(is_archived, 0) != 0 OR status != 'ACTIVE'`,
    );
    try {
      while (inactiveStmt.step()) {
        const row = inactiveStmt.getAsObject();
        const current = typeof row.current_email === 'string' ? row.current_email.trim() : '';
        const original = typeof row.original_email === 'string' ? row.original_email.trim() : '';
        const email = (current || original).toLowerCase();
        if (email) suppressedEmails.add(email);
      }
    } finally {
      inactiveStmt.free();
    }

    return { activeEmails, suppressedEmails };
  }

  private async syncCodexQuotaAccountsFromCockpit(
    targetRoot: string,
  ): Promise<{ success: boolean; count: number; error?: string } | null> {
    if (!this.db) return { success: false, count: 0, error: 'Database chưa khởi tạo.' };
    const cockpitResult = await readCockpitAccounts(targetRoot).catch(() => null);
    if (!cockpitResult || !cockpitResult.codexReadable) return null;

    const { activeEmails, suppressedEmails } = this.readChatGPTCodexEmailSets();
    const emailMap = new Map<string, string>(activeEmails);
    const cockpitCodexAccounts = cockpitResult.accounts.filter((acc) => acc.provider === 'codex');
    for (const acc of cockpitCodexAccounts) {
      const trimmed = acc.email.trim();
      const lower = trimmed.toLowerCase();
      if (!lower) continue;
      if (suppressedEmails.has(lower) && !activeEmails.has(lower)) continue;
      if (!emailMap.has(lower)) emailMap.set(lower, trimmed);
    }

    const entries = [...emailMap.entries()];
    const snapshots: Array<{ lower: string; email: string; result: CockpitCodexQuotaResult }> = [];
    for (let offset = 0; offset < entries.length; offset += 4) {
      const batch = await Promise.all(
        entries.slice(offset, offset + 4).map(async ([lower, email]) => ({
          lower,
          email,
          result: await readCockpitCodexQuotaSnapshot(email, targetRoot, cockpitCodexAccounts),
        })),
      );
      snapshots.push(...batch);
    }

    const now = Date.now();
    let count = 0;
    this.db.run('BEGIN TRANSACTION');
    try {
      const staleStmt = this.db.prepare(`SELECT id, name FROM quota_accounts WHERE provider = 'codex'`);
      const toDelete: number[] = [];
      try {
        while (staleStmt.step()) {
          const row = staleStmt.getAsObject();
          const name = typeof row.name === 'string' ? row.name.trim().toLowerCase() : '';
          if (typeof row.id === 'number' && !emailMap.has(name)) {
            toDelete.push(row.id);
          }
        }
      } finally {
        staleStmt.free();
      }
      for (const id of toDelete) {
        this.db.run(`DELETE FROM quota_accounts WHERE id = ?`, [id]);
      }

      for (const { lower, email, result } of snapshots) {
        const findStmt = this.db.prepare(
          `SELECT id, note, last_status, last_checked_at, quota_data
           FROM quota_accounts
           WHERE provider = 'codex' AND LOWER(TRIM(name)) = ?
           LIMIT 1`,
        );
        let existingId: number | null = null;
        let existingNote: string | null = null;
        let existingStatus: string | null = null;
        let existingCheckedAt: number | null = null;
        let existingQuotaData: string | null = null;
        try {
          findStmt.bind([lower]);
          if (findStmt.step()) {
            const row = findStmt.getAsObject();
            existingId = typeof row.id === 'number' ? row.id : null;
            existingNote = typeof row.note === 'string' ? row.note : null;
            existingStatus = typeof row.last_status === 'string' ? row.last_status : null;
            existingCheckedAt = typeof row.last_checked_at === 'number' ? row.last_checked_at : null;
            existingQuotaData = typeof row.quota_data === 'string' ? row.quota_data : null;
          }
        } finally {
          findStmt.free();
        }

        const nextNote = this.resolveCockpitQuotaNote(existingNote, result.plan);
        const shouldApplySnapshot = result.matched && (result.snapshot.status !== 'UNKNOWN' || !existingQuotaData);
        const nextStatus = shouldApplySnapshot ? result.snapshot.status : (existingStatus ?? 'UNKNOWN');
        const nextCheckedAt = shouldApplySnapshot ? result.snapshot.checkedAt : existingCheckedAt;
        const nextQuotaData = shouldApplySnapshot ? JSON.stringify(result.snapshot) : existingQuotaData;

        if (existingId !== null) {
          this.db.run(
            `UPDATE quota_accounts
             SET name = ?, omni_connection_id = NULL, note = ?, last_status = ?, last_checked_at = ?, quota_data = ?, updated_at = ?
             WHERE id = ?`,
            [email, nextNote, nextStatus, nextCheckedAt, nextQuotaData, now, existingId],
          );
        } else {
          this.db.run(
            `INSERT INTO quota_accounts (provider, name, omni_connection_id, note, last_status, last_checked_at, quota_data, created_at, updated_at)
             VALUES ('codex', ?, NULL, ?, ?, ?, ?, ?, ?)`,
            [email, nextNote, nextStatus, nextCheckedAt, nextQuotaData, now, now],
          );
        }
        count += 1;
      }

      this.db.run('COMMIT');
    } catch (error: unknown) {
      this.db.run('ROLLBACK');
      throw error;
    }
    this.save();
    return { success: true, count };
  }

  // Quota Accounts CRUD
  public async syncCodexQuotaAccounts(cockpitRootOverride?: string): Promise<{ success: boolean; count: number; error?: string }> {
    if (!this.db) return { success: false, count: 0, error: 'Database chưa khởi tạo.' };
    const targetRoot = cockpitRootOverride ?? this.effectiveCockpitRoot;
    if (targetRoot !== undefined) {
      const cockpitSync = await this.syncCodexQuotaAccountsFromCockpit(targetRoot);
      if (cockpitSync) return cockpitSync;
    }
    try {
      // 1. Chỉ lấy các tài khoản ChatGPT Codex đang sử dụng (ACTIVE, không bị archive, chưa xóa)
      const activeStmt = this.db.prepare(
        `SELECT id, current_email, original_email, source
         FROM chatgpt_accounts
         WHERE deleted_at IS NULL AND COALESCE(is_archived, 0) = 0 AND status = 'ACTIVE'`
      );
      const activeAccounts: Array<{ id: number; current_email: string; original_email: string; source: string }> = [];
      try {
        while (activeStmt.step()) {
          const row = activeStmt.getAsObject() as Record<string, unknown>;
          activeAccounts.push({
            id: Number(row.id),
            current_email: String(row.current_email ?? ''),
            original_email: String(row.original_email ?? ''),
            source: String(row.source ?? ''),
          });
        }
      } finally {
        activeStmt.free();
      }

      // Dọn dẹp ngay các nick codex không thuộc danh sách đang sử dụng (đã lưu kho, xoá, hoặc đổi email)
      // Thao tác này là cục bộ SQLite, chạy ngay lập tức mà không phụ thuộc vào kết nối mạng OmniRoute.
      if (activeAccounts.length > 0) {
        const activeEmailsSet = new Set<string>();
        for (const acc of activeAccounts) {
          const primaryEmail = (acc.current_email?.trim() || acc.original_email?.trim() || '').toLowerCase();
          if (primaryEmail) activeEmailsSet.add(primaryEmail);
        }

        const codexStmt = this.db.prepare(`SELECT id, name FROM quota_accounts WHERE provider = 'codex'`);
        const toDelete: number[] = [];
        try {
          while (codexStmt.step()) {
            const row = codexStmt.getAsObject() as Record<string, unknown>;
            const name = String(row.name || '').trim().toLowerCase();
            if (!activeEmailsSet.has(name)) {
              toDelete.push(Number(row.id));
            }
          }
        } finally {
          codexStmt.free();
        }

        for (const id of toDelete) {
          this.db.run(`DELETE FROM quota_accounts WHERE id = ?`, [id]);
        }
        if (toDelete.length > 0) {
          this.save();
        }
      }

      // 2. Đọc kết nối Codex từ OmniRoute
      const allConnections = await this.omniRoute.getConnections();
      const omniConnections = allConnections.filter(connection => isCodexConnection(connection.provider));

      const now = Date.now();
      const count = { value: 0 };

      this.db.run('BEGIN TRANSACTION');
      try {
        if (activeAccounts.length > 0) {
          for (const acc of activeAccounts) {
            const primaryEmail = (acc.current_email?.trim() || acc.original_email?.trim() || '');
            if (!primaryEmail) continue;
            const primaryLower = primaryEmail.toLowerCase();
            const origLower = (acc.original_email?.trim() || '').toLowerCase();

            const matchingConnections = omniConnections.filter((c) => {
              const connEmail = c.email?.trim().toLowerCase();
              return (
                connEmail === primaryLower ||
                (origLower && connEmail === origLower)
              );
            });
            const matchedConn = matchingConnections.length === 1 ? matchingConnections[0] : undefined;
            if (!matchedConn && acc.source === 'COCKPIT') continue;

            // Tìm xem tài khoản quota codex đã tồn tại chưa bằng email hiện tại
            const findStmt = this.db.prepare(
              `SELECT id, omni_connection_id FROM quota_accounts WHERE provider = 'codex' AND LOWER(name) = ? LIMIT 1`
            );
            let existingId: number | null = null;
            let existingConnId: string | null = null;
            try {
              findStmt.bind([primaryLower]);
              if (findStmt.step()) {
                const row = findStmt.getAsObject() as Record<string, unknown>;
                existingId = Number(row.id);
                existingConnId = typeof row.omni_connection_id === 'string' ? row.omni_connection_id : null;
              }
            } finally {
              findStmt.free();
            }

            const connIdToSet = matchedConn?.id ?? (matchingConnections.some(connection => connection.id === existingConnId) ? existingConnId : null);

            // Đảm bảo không trùng lặp omni_connection_id với tài khoản khác
            if (connIdToSet) {
              this.db.run(
                `UPDATE quota_accounts SET omni_connection_id = NULL WHERE provider = 'codex' AND omni_connection_id = ? ${existingId ? 'AND id != ?' : ''}`,
                existingId ? [connIdToSet, existingId] : [connIdToSet]
              );
            }

            if (existingId) {
              this.db.run(
                `UPDATE quota_accounts SET name = ?, omni_connection_id = ?, updated_at = ? WHERE id = ?`,
                [primaryEmail, connIdToSet, now, existingId]
              );
            } else {
              this.db.run(
                `INSERT INTO quota_accounts (provider, name, omni_connection_id, created_at, updated_at, last_status)
                 VALUES ('codex', ?, ?, ?, ?, 'UNKNOWN')`,
                [primaryEmail, connIdToSet, now, now]
              );
            }
            count.value += 1;
          }
        } else {
          // Fallback nếu bảng chatgpt_accounts chưa có tài khoản nào: đồng bộ từ OmniRoute connections
          for (const row of omniConnections) {
            const email = z.email().safeParse(row.email?.trim());
            if (!email.success) continue;
            this.db.run(
              `INSERT INTO quota_accounts (provider,name,omni_connection_id,created_at,updated_at)
               VALUES ('codex',?,?,?,?) ON CONFLICT(omni_connection_id) WHERE omni_connection_id IS NOT NULL
               DO UPDATE SET name=excluded.name,updated_at=excluded.updated_at`,
              [email.data, row.id, now, now]
            );
            count.value += 1;
          }
        }

        this.db.run('COMMIT');
      } catch (error: unknown) {
        this.db.run('ROLLBACK');
        throw error;
      }
      this.save();
      return { success: true, count: count.value };
    } catch {
      return { success: false, count: 0, error: 'Không đồng bộ được Codex từ API OmniRoute local.' };
    }
  }

  private getConnectionsForCodexCheck(): Promise<OmniConnection[]> {
    return this.scopedConnectionsLoader ? this.scopedConnectionsLoader() : this.omniRoute.getConnections();
  }

  public async checkCodexQuotaAccount(account: QuotaAccount, cockpitRootOverride?: string): Promise<QuotaSnapshot> {
    const checkedAt = Date.now();
    if (account.provider !== 'codex') {
      return { checkedAt, status: 'UNKNOWN', errorMessage: 'Chưa liên kết kết nối Codex OmniRoute.' };
    }

    const targetRoot = cockpitRootOverride ?? this.effectiveCockpitRoot;
    if (targetRoot !== undefined) {
      const cockpitResult = await readCockpitCodexQuotaSnapshot(account.name, targetRoot);
      if (cockpitResult.readable) {
        if (this.db) {
          const current = this.getQuotaAccountById(account.id);
          const existingNote = current?.note ?? account.note ?? null;
          const nextNote = this.resolveCockpitQuotaNote(existingNote, cockpitResult.plan);
          const currentConnId = current ? current.omniConnectionId ?? null : account.omniConnectionId ?? null;
          if (nextNote !== existingNote || currentConnId !== null) {
            this.db.run(
              `UPDATE quota_accounts SET note = ?, omni_connection_id = NULL WHERE id = ?`,
              [nextNote, account.id],
            );
            this.saveQuotaMutation();
          }
        }
        return cockpitResult.snapshot;
      }
    }

    const connState: { id: string | null | undefined; cachedConnections: OmniConnection[] | null } = {
      id: account.omniConnectionId,
      cachedConnections: null,
    };

    if (!connState.id) {
      try {
        const conns = await this.getConnectionsForCodexCheck();
        connState.cachedConnections = conns;
        const matchingConnections = conns.filter(
          (c) => isCodexConnection(c.provider) && c.email?.trim().toLowerCase() === account.name.trim().toLowerCase()
        );
        if (matchingConnections.length > 1) return { checkedAt, status: 'UNKNOWN', errorMessage: 'Có nhiều workspace Codex cùng email trong OmniRoute; chưa tự chọn kết nối.' };
        const matched = matchingConnections[0];
        if (matched) {
          connState.id = matched.id;
          account.omniConnectionId = matched.id;
          if (this.db) {
            this.db.run('UPDATE quota_accounts SET omni_connection_id = ? WHERE id = ?', [matched.id, account.id]);
            this.saveQuotaMutation();
          }
        }
      } catch {}
    }

    if (!connState.id) {
      return { checkedAt, status: 'UNKNOWN', errorMessage: 'Chưa liên kết kết nối Codex OmniRoute.' };
    }

    try {
      const conns = connState.cachedConnections ?? await this.getConnectionsForCodexCheck();
      const connection = conns.find(
        (item) => item.id === connState.id && isCodexConnection(item.provider)
      );
      if (!connection) return { checkedAt, status: 'UNKNOWN', errorMessage: 'Kết nối Codex không còn tồn tại trong OmniRoute.' };
      if (connection.active === false) return { checkedAt, status: 'UNKNOWN', errorMessage: 'Kết nối Codex đang bị tắt trong OmniRoute.' };
      const result = classifyOmniUsage('codex', await this.omniRoute.getUsage(connection.id));
      return result.quota ?? { checkedAt, status: 'ERROR', authRequired: result.health === 'AUTH_REQUIRED', errorMessage: result.reason };
    } catch {
      return { checkedAt, status: 'ERROR', errorMessage: 'Không đọc được quota Codex từ OmniRoute local.' };
    }
  }
  public getQuotaAccountCount(): number {
    return this.quotaStore.getQuotaAccountCount();
  }

  public getQuotaAccounts(provider?: QuotaProvider, page?: { limit: number; offset?: number; recentEmails?: string[] }): QuotaAccount[] {
    return this.quotaStore.getQuotaAccounts(provider, page);
  }

  public getQuotaAccountById(id: number): QuotaAccount | null {
    return this.quotaStore.getQuotaAccountById(id);
  }

  public createQuotaAccount(input: CreateQuotaAccountInput): number {
    return this.quotaStore.createQuotaAccount(input);
  }

  public updateQuotaAccount(id: number, input: UpdateQuotaAccountInput, options?: UpdateQuotaAccountOptions): boolean {
    return this.quotaStore.updateQuotaAccount(id, input, options);
  }

  public setQuotaResultListener(listener: ((accountId: number, snapshot: string, notify: boolean) => void) | null): void {
    this.quotaStore.setQuotaResultListener(listener);
  }

  public updateQuotaResult(
    id: number,
    status: 'OK' | 'EXHAUSTED' | 'ERROR' | 'UNKNOWN',
    quotaDataJson: string,
    notify = false
  ): boolean {
    return this.quotaStore.updateQuotaResult(id, status, quotaDataJson, notify);
  }

  public deleteQuotaAccount(id: number): boolean {
    return this.quotaStore.deleteQuotaAccount(id);
  }

  // ===== Card Vault Persistence (Ciphertext / Envelopes Only) =====

  public hasCardVaultSecrets(): boolean {
    if (!this.db) return false;
    const stmt = this.db.prepare('SELECT COUNT(*) as cnt FROM card_vault_secrets');
    let count = 0;
    if (stmt.step()) {
      count = Number((stmt.getAsObject() as { cnt: unknown }).cnt) || 0;
    }
    stmt.free();
    return count > 0;
  }

  public getCardVaultConfigRow(): {
    vaultId: string;
    cryptoVersion: number;
    keyId: string;
    deviceKeyId: string;
    envelopeJson: string;
    createdAt: string;
    updatedAt: string;
  } | null {
    if (!this.db) return null;
    const stmt = this.db.prepare(
      `SELECT vault_id, crypto_version, key_id, device_key_id, envelope_json, created_at, updated_at
       FROM card_vault_config WHERE singleton_id = 1 LIMIT 1`
    );
    let row: {
      vaultId: string;
      cryptoVersion: number;
      keyId: string;
      deviceKeyId: string;
      envelopeJson: string;
      createdAt: string;
      updatedAt: string;
    } | null = null;
    if (stmt.step()) {
      const obj = stmt.getAsObject() as Record<string, unknown>;
      row = {
        vaultId: String(obj.vault_id ?? ''),
        cryptoVersion: Number(obj.crypto_version ?? 0),
        keyId: String(obj.key_id ?? ''),
        deviceKeyId: String(obj.device_key_id ?? ''),
        envelopeJson: String(obj.envelope_json ?? ''),
        createdAt: String(obj.created_at ?? ''),
        updatedAt: String(obj.updated_at ?? ''),
      };
    }
    stmt.free();
    return row;
  }

  public getCardVaultAuthRow(): {
    vaultId: string;
    deviceKeyId: string;
    envelopeJson: string;
    updatedAt: string;
  } | null {
    if (!this.db) return null;
    const stmt = this.db.prepare(
      `SELECT vault_id, device_key_id, envelope_json, updated_at
       FROM card_vault_auth WHERE singleton_id = 1 LIMIT 1`
    );
    let row: {
      vaultId: string;
      deviceKeyId: string;
      envelopeJson: string;
      updatedAt: string;
    } | null = null;
    if (stmt.step()) {
      const obj = stmt.getAsObject() as Record<string, unknown>;
      row = {
        vaultId: String(obj.vault_id ?? ''),
        deviceKeyId: String(obj.device_key_id ?? ''),
        envelopeJson: String(obj.envelope_json ?? ''),
        updatedAt: String(obj.updated_at ?? ''),
      };
    }
    stmt.free();
    return row;
  }

  public getCardVaultSecretRow(cardUid: string): {
    cardUid: string;
    keyId: string;
    recordVersion: number;
    panRecordJson: string;
    noteRecordJson: string | null;
    createdAt: string;
    updatedAt: string;
  } | null {
    if (!this.db) return null;
    const stmt = this.db.prepare(
      `SELECT card_uid, key_id, record_version, pan_record_json, note_record_json, created_at, updated_at
       FROM card_vault_secrets WHERE card_uid = ? LIMIT 1`
    );
    stmt.bind([cardUid]);
    let row: {
      cardUid: string;
      keyId: string;
      recordVersion: number;
      panRecordJson: string;
      noteRecordJson: string | null;
      createdAt: string;
      updatedAt: string;
    } | null = null;
    if (stmt.step()) {
      const obj = stmt.getAsObject() as Record<string, unknown>;
      row = {
        cardUid: String(obj.card_uid ?? ''),
        keyId: String(obj.key_id ?? ''),
        recordVersion: Number(obj.record_version ?? 0),
        panRecordJson: String(obj.pan_record_json ?? ''),
        noteRecordJson: typeof obj.note_record_json === 'string' && obj.note_record_json.length > 0 ? obj.note_record_json : null,
        createdAt: String(obj.created_at ?? ''),
        updatedAt: String(obj.updated_at ?? ''),
      };
    }
    stmt.free();
    return row;
  }

  public updateVaultAuthState(params: {
    vaultId: string;
    deviceKeyId: string;
    authEnvelopeJson: string;
  }): void {
    if (!this.db) throw new Error('Database not initialized.');
    const now = new Date().toISOString();
    this.db.run(
      `UPDATE card_vault_auth
       SET envelope_json = ?, updated_at = ?
       WHERE singleton_id = 1 AND vault_id = ? AND device_key_id = ?`,
      [params.authEnvelopeJson, now, params.vaultId, params.deviceKeyId]
    );
    if (this.db.getRowsModified() === 0) {
      throw new Error('Vault auth row not found or context mismatch.');
    }
    this.save();
  }

  public upsertCardVaultSecretTransaction(params: {
    cardId: number;
    cardUid: string;
    keyId: string;
    recordVersion: number;
    panRecordJson: string;
    noteRecordJson: string | null;
  }): void {
    if (!this.db) throw new Error('Database not initialized.');
    const card = this.getCardById(params.cardId);
    if (!card || card.card_uid !== params.cardUid) {
      throw new Error('Card identity mismatch: cardId and cardUid do not match.');
    }
    const now = new Date().toISOString();
    let inTx = false;
    try {
      this.db.run('BEGIN TRANSACTION');
      inTx = true;
      this.db.run(
        `INSERT INTO card_vault_secrets (card_uid, key_id, record_version, pan_record_json, note_record_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(card_uid) DO UPDATE SET
           key_id = excluded.key_id,
           record_version = excluded.record_version,
           pan_record_json = excluded.pan_record_json,
           note_record_json = excluded.note_record_json,
           updated_at = excluded.updated_at`,
        [params.cardUid, params.keyId, params.recordVersion, params.panRecordJson, params.noteRecordJson, now, now]
      );
      this.db.run('UPDATE bank_cards SET updated_at = ? WHERE id = ? AND card_uid = ?', [now, params.cardId, params.cardUid]);
      this.db.run(
        `UPDATE card_vault_policy
         SET data_generation = data_generation + 1,
             unbacked_secret_changes_count = unbacked_secret_changes_count + 1,
             updated_at = ?
         WHERE singleton_id = 1`,
        [now]
      );
      this.db.run('COMMIT');
      inTx = false;
      this.save();
    } catch (err) {
      if (inTx) {
        try { this.db.run('ROLLBACK'); } catch { /* ignore */ }
      }
      throw err;
    }
  }

  public createCardWithSecretTransaction(params: {
    cardUid: string;
    alias: string;
    bin6: string;
    cardLast4: string;
    bankName?: string | null;
    cardType?: string | null;
    fundingType?: CardFundingType | null;
    expiryMonthYear?: string | null;
    notes?: string | null;
    keyId: string;
    recordVersion: number;
    panRecordJson: string;
    noteRecordJson: string | null;
  }): number {
    if (!this.db) throw new Error('Database not initialized.');
    const now = new Date().toISOString();
    let inTx = false;
    let cardId = 0;
    try {
      this.db.run('BEGIN TRANSACTION');
      inTx = true;
      this.db.run(
        `INSERT INTO bank_cards (
           card_uid, alias, bin_6, card_last4, bank_name, card_type, funding_type, expiry_month_year,
           usage_count, last_used_at, status, notes, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, NULL, 'ACTIVE', ?, ?, ?)`,
        [
          params.cardUid,
          params.alias.trim(),
          params.bin6,
          params.cardLast4,
          params.bankName ?? null,
          params.cardType ?? 'VISA',
          params.fundingType ?? null,
          params.expiryMonthYear ?? null,
          params.notes ?? null,
          now,
          now,
        ]
      );
      const idStmt = this.db.prepare('SELECT last_insert_rowid() AS id');
      if (idStmt.step()) {
        const row = idStmt.getAsObject() as { id: unknown };
        cardId = Number(row.id);
      }
      idStmt.free();
      if (!cardId) {
        throw new Error('Failed to obtain inserted card ID.');
      }

      this.db.run(
        `INSERT INTO card_vault_secrets (card_uid, key_id, record_version, pan_record_json, note_record_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [params.cardUid, params.keyId, params.recordVersion, params.panRecordJson, params.noteRecordJson, now, now]
      );
      this.db.run(
        `UPDATE card_vault_policy
         SET data_generation = data_generation + 1,
             unbacked_secret_changes_count = unbacked_secret_changes_count + 1,
             updated_at = ?
         WHERE singleton_id = 1`,
        [now]
      );
      this.db.run('COMMIT');
      inTx = false;
      this.save();
    } catch (err) {
      if (inTx) {
        try { this.db.run('ROLLBACK'); } catch { /* ignore */ }
      }
      throw err;
    }
    this.addLog('CREATE_CARD', 'CARD', cardId, `Tạo thẻ mới: ${params.alias.trim()} (•••• ${params.cardLast4})`);
    return cardId;
  }

  public deleteProtectedCardTransaction(params: {
    cardId: number;
    cardUid: string;
  }): boolean {
    if (!this.db) throw new Error('Database not initialized.');
    const card = this.getCardById(params.cardId);
    if (!card || card.card_uid !== params.cardUid) {
      throw new Error('Card identity mismatch.');
    }
    const now = new Date().toISOString();
    let inTx = false;
    try {
      this.db.run('BEGIN TRANSACTION');
      inTx = true;
      this.db.run('DELETE FROM card_vault_secrets WHERE card_uid = ?', [params.cardUid]);
      this.db.run('DELETE FROM bank_cards WHERE id = ? AND card_uid = ?', [params.cardId, params.cardUid]);
      this.db.run(
        `UPDATE card_vault_policy
         SET data_generation = data_generation + 1,
             unbacked_secret_changes_count = unbacked_secret_changes_count + 1,
             updated_at = ?
         WHERE singleton_id = 1`,
        [now]
      );
      this.db.run('COMMIT');
      inTx = false;
      this.save();
    } catch (err) {
      if (inTx) {
        try { this.db.run('ROLLBACK'); } catch { /* ignore */ }
      }
      throw err;
    }
    this.addLog('DELETE_PROTECTED_CARD', 'CARD', params.cardId, `Xoá thẻ có bảo vệ #${params.cardId}`, {
      cardId: params.cardId,
      result: 'SUCCESS',
    });
    return true;
  }

  public getAllCardVaultSecrets(): Array<{
    cardUid: string;
    keyId: string;
    recordVersion: number;
    panRecordJson: string;
    noteRecordJson: string | null;
    createdAt: string;
    updatedAt: string;
  }> {
    if (!this.db) return [];
    const stmt = this.db.prepare(
      `SELECT card_uid, key_id, record_version, pan_record_json, note_record_json, created_at, updated_at
       FROM card_vault_secrets ORDER BY card_uid ASC LIMIT 5000`
    );
    const rows: Array<{
      cardUid: string;
      keyId: string;
      recordVersion: number;
      panRecordJson: string;
      noteRecordJson: string | null;
      createdAt: string;
      updatedAt: string;
    }> = [];
    while (stmt.step()) {
      const obj = stmt.getAsObject() as Record<string, unknown>;
      rows.push({
        cardUid: String(obj.card_uid ?? ''),
        keyId: String(obj.key_id ?? ''),
        recordVersion: Number(obj.record_version ?? 0),
        panRecordJson: String(obj.pan_record_json ?? ''),
        noteRecordJson: typeof obj.note_record_json === 'string' && obj.note_record_json.length > 0 ? obj.note_record_json : null,
        createdAt: String(obj.created_at ?? ''),
        updatedAt: String(obj.updated_at ?? ''),
      });
    }
    stmt.free();
    return rows;
  }

  public getCardByUid(cardUid: string): BankCard | null {
    if (!this.db) return null;
    const stmt = this.db.prepare('SELECT id FROM bank_cards WHERE card_uid = ? LIMIT 1');
    stmt.bind([cardUid]);
    let cardId: number | null = null;
    if (stmt.step()) {
      const obj = stmt.getAsObject() as { id: unknown };
      cardId = Number(obj.id);
    }
    stmt.free();
    if (!cardId) return null;
    return this.getCardById(cardId);
  }

  public getCardVaultPolicyRow(): {
    vaultId: string;
    mode: CardVaultPolicyMode;
    credentialPolicyGeneration: number;
    protectorGeneration: number;
    dataGeneration: number;
    canaryRecordJson: string | null;
    recoveryContainerId: string | null;
    recoveryFilePath: string | null;
    recoveryVerifiedAt: string | null;
    unbackedSecretChangesCount: number;
    phoneDeviceGeneration: number;
    recoveryCodesRemaining: number;
    updatedAt: string;
  } | null {
    if (!this.db) return null;
    const stmt = this.db.prepare(
      `SELECT vault_id, mode, credential_policy_generation, protector_generation, data_generation,
              canary_record_json, recovery_container_id, recovery_file_path, recovery_verified_at,
              unbacked_secret_changes_count, phone_device_generation, recovery_codes_remaining, updated_at
       FROM card_vault_policy WHERE singleton_id = 1 LIMIT 1`
    );
    let row: {
      vaultId: string;
      mode: CardVaultPolicyMode;
      credentialPolicyGeneration: number;
      protectorGeneration: number;
      dataGeneration: number;
      canaryRecordJson: string | null;
      recoveryContainerId: string | null;
      recoveryFilePath: string | null;
      recoveryVerifiedAt: string | null;
      unbackedSecretChangesCount: number;
      phoneDeviceGeneration: number;
      recoveryCodesRemaining: number;
      updatedAt: string;
    } | null = null;
    if (stmt.step()) {
      const obj = stmt.getAsObject() as Record<string, unknown>;
      const mode = parseCardVaultPolicyMode(obj.mode);
      if (!mode) { stmt.free(); return null; }
      row = {
        vaultId: String(obj.vault_id ?? ''),
        mode,
        credentialPolicyGeneration: Number(obj.credential_policy_generation ?? 1),
        protectorGeneration: Number(obj.protector_generation ?? 1),
        dataGeneration: Number(obj.data_generation ?? 1),
        canaryRecordJson: typeof obj.canary_record_json === 'string' && obj.canary_record_json.length > 0 ? obj.canary_record_json : null,
        recoveryContainerId: typeof obj.recovery_container_id === 'string' && obj.recovery_container_id.length > 0 ? obj.recovery_container_id : null,
        recoveryFilePath: typeof obj.recovery_file_path === 'string' && obj.recovery_file_path.length > 0 ? obj.recovery_file_path : null,
        recoveryVerifiedAt: typeof obj.recovery_verified_at === 'string' && obj.recovery_verified_at.length > 0 ? obj.recovery_verified_at : null,
        unbackedSecretChangesCount: Number(obj.unbacked_secret_changes_count ?? 0),
        phoneDeviceGeneration: Number(obj.phone_device_generation ?? 0),
        recoveryCodesRemaining: Number(obj.recovery_codes_remaining ?? 0),
        updatedAt: String(obj.updated_at ?? ''),
      };
    }
    stmt.free();
    return row;
  }

  public upsertCardVaultPolicyRow(params: {
    vaultId: string;
    mode: CardVaultPolicyMode;
    credentialPolicyGeneration: number;
    protectorGeneration: number;
    dataGeneration: number;
    canaryRecordJson: string | null;
    recoveryContainerId: string | null;
    recoveryFilePath: string | null;
    recoveryVerifiedAt: string | null;
    unbackedSecretChangesCount: number;
    phoneDeviceGeneration?: number;
    recoveryCodesRemaining?: number;
  }): void {
    if (!this.db) throw new Error('Database not initialized.');
    const now = new Date().toISOString();
    this.db.run(
      `INSERT INTO card_vault_policy (
         singleton_id, vault_id, mode, credential_policy_generation, protector_generation, data_generation,
         canary_record_json, recovery_container_id, recovery_file_path, recovery_verified_at,
         unbacked_secret_changes_count, phone_device_generation, recovery_codes_remaining, updated_at
       ) VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(singleton_id) DO UPDATE SET
         vault_id = excluded.vault_id,
         mode = excluded.mode,
         credential_policy_generation = excluded.credential_policy_generation,
         protector_generation = excluded.protector_generation,
         data_generation = excluded.data_generation,
         canary_record_json = excluded.canary_record_json,
         recovery_container_id = excluded.recovery_container_id,
         recovery_file_path = excluded.recovery_file_path,
         recovery_verified_at = excluded.recovery_verified_at,
         unbacked_secret_changes_count = excluded.unbacked_secret_changes_count,
         phone_device_generation = excluded.phone_device_generation,
         recovery_codes_remaining = excluded.recovery_codes_remaining,
         updated_at = excluded.updated_at`,
      [
        params.vaultId,
        params.mode,
        params.credentialPolicyGeneration,
        params.protectorGeneration,
        params.dataGeneration,
        params.canaryRecordJson,
        params.recoveryContainerId,
        params.recoveryFilePath,
        params.recoveryVerifiedAt,
        params.unbackedSecretChangesCount,
        params.phoneDeviceGeneration ?? 0,
        params.recoveryCodesRemaining ?? 0,
        now,
      ]
    );
    this.save();
  }

  public getCardVaultCredentials(vaultId?: string): Array<{
    credentialId: string;
    vaultId: string;
    label: string;
    rpId: string;
    cosePublicKeyBase64: string;
    signCount: number;
    transports: string[];
    prfSupported: boolean;
    status: 'ACTIVE' | 'REVOKED';
    createdAt: string;
    lastUsedAt: string | null;
  }> {
    if (!this.db) return [];
    const sql = vaultId
      ? `SELECT * FROM card_vault_credentials WHERE vault_id = ? ORDER BY created_at ASC LIMIT 50`
      : `SELECT * FROM card_vault_credentials ORDER BY created_at ASC LIMIT 50`;
    const stmt = this.db.prepare(sql);
    if (vaultId) stmt.bind([vaultId]);
    const list: Array<{
      credentialId: string;
      vaultId: string;
      label: string;
      rpId: string;
      cosePublicKeyBase64: string;
      signCount: number;
      transports: string[];
      prfSupported: boolean;
      status: 'ACTIVE' | 'REVOKED';
      createdAt: string;
      lastUsedAt: string | null;
    }> = [];
    while (stmt.step()) {
      const obj = stmt.getAsObject() as Record<string, unknown>;
      let transports: string[] = ['hybrid'];
      try {
        const parsed = JSON.parse(String(obj.transports_json ?? '["hybrid"]'));
        if (Array.isArray(parsed)) transports = parsed.map(String);
      } catch { /* ignore */ }
      list.push({
        credentialId: String(obj.credential_id ?? ''),
        vaultId: String(obj.vault_id ?? ''),
        label: String(obj.label ?? ''),
        rpId: String(obj.rp_id ?? ''),
        cosePublicKeyBase64: String(obj.cose_public_key_base64 ?? ''),
        signCount: Number(obj.sign_count ?? 0),
        transports,
        prfSupported: Number(obj.prf_supported ?? 1) === 1,
        status: String(obj.status ?? 'ACTIVE') === 'REVOKED' ? 'REVOKED' : 'ACTIVE',
        createdAt: String(obj.created_at ?? ''),
        lastUsedAt: typeof obj.last_used_at === 'string' ? obj.last_used_at : null,
      });
    }
    stmt.free();
    return list;
  }

  public getCardVaultProtectors(vaultId?: string): Array<{
    protectorId: string;
    vaultId: string;
    credentialId: string;
    keyId: string;
    deviceKeyId: string;
    prfSaltBase64: string;
    prfInputMode: 'PRF_OR_HMAC_SECRET_V2';
    protectorGeneration: number;
    envelopeJson: string;
    status: 'ACTIVE' | 'REVOKED';
    createdAt: string;
    updatedAt: string;
  }> {
    if (!this.db) return [];
    const sql = vaultId
      ? `SELECT * FROM card_vault_protectors WHERE vault_id = ? ORDER BY created_at ASC LIMIT 50`
      : `SELECT * FROM card_vault_protectors ORDER BY created_at ASC LIMIT 50`;
    const stmt = this.db.prepare(sql);
    if (vaultId) stmt.bind([vaultId]);
    const list: Array<{
      protectorId: string;
      vaultId: string;
      credentialId: string;
      keyId: string;
      deviceKeyId: string;
      prfSaltBase64: string;
      prfInputMode: 'PRF_OR_HMAC_SECRET_V2';
      protectorGeneration: number;
      envelopeJson: string;
      status: 'ACTIVE' | 'REVOKED';
      createdAt: string;
      updatedAt: string;
    }> = [];
    while (stmt.step()) {
      const obj = stmt.getAsObject() as Record<string, unknown>;
      list.push({
        protectorId: String(obj.protector_id ?? ''),
        vaultId: String(obj.vault_id ?? ''),
        credentialId: String(obj.credential_id ?? ''),
        keyId: String(obj.key_id ?? ''),
        deviceKeyId: String(obj.device_key_id ?? ''),
        prfSaltBase64: String(obj.prf_salt_base64 ?? ''),
        prfInputMode: 'PRF_OR_HMAC_SECRET_V2',
        protectorGeneration: Number(obj.protector_generation ?? 1),
        envelopeJson: String(obj.envelope_json ?? ''),
        status: String(obj.status ?? 'ACTIVE') === 'REVOKED' ? 'REVOKED' : 'ACTIVE',
        createdAt: String(obj.created_at ?? ''),
        updatedAt: String(obj.updated_at ?? ''),
      });
    }
    stmt.free();
    return list;
  }

  public savePasskeyCredentialAndProtectorTransaction(params: {
    vaultId: string;
    credentialId: string;
    label: string;
    rpId: string;
    cosePublicKeyBase64: string;
    signCount: number;
    transports: string[];
    prfSupported: boolean;
    protectorId: string;
    keyId: string;
    deviceKeyId: string;
    prfSaltBase64: string;
    protectorGeneration: number;
    envelopeJson: string;
    canaryRecordJson: string;
  }): void {
    if (!this.db) throw new Error('Database not initialized.');
    const now = new Date().toISOString();
    let inTx = false;
    try {
      this.db.run('BEGIN TRANSACTION');
      inTx = true;
      this.db.run(
        `INSERT INTO card_vault_credentials (
           credential_id, vault_id, label, rp_id, cose_public_key_base64, sign_count, transports_json, prf_supported, status, created_at, last_used_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', ?, ?)
         ON CONFLICT(credential_id) DO UPDATE SET
           label = excluded.label,
           sign_count = excluded.sign_count,
           status = 'ACTIVE',
           last_used_at = excluded.last_used_at`,
        [
          params.credentialId,
          params.vaultId,
          params.label,
          params.rpId,
          params.cosePublicKeyBase64,
          params.signCount,
          JSON.stringify(params.transports),
          params.prfSupported ? 1 : 0,
          now,
          now,
        ]
      );
      this.db.run(
        `INSERT INTO card_vault_protectors (
           protector_id, vault_id, credential_id, key_id, device_key_id, prf_salt_base64, prf_input_mode, protector_generation, envelope_json, status, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, 'PRF_OR_HMAC_SECRET_V2', ?, ?, 'ACTIVE', ?, ?)`,
        [
          params.protectorId,
          params.vaultId,
          params.credentialId,
          params.keyId,
          params.deviceKeyId,
          params.prfSaltBase64,
          params.protectorGeneration,
          params.envelopeJson,
          now,
          now,
        ]
      );

      const existingPolicy = this.getCardVaultPolicyRow();
      if (!existingPolicy) {
        this.db.run(
          `INSERT INTO card_vault_policy (
             singleton_id, vault_id, mode, credential_policy_generation, protector_generation, data_generation,
             canary_record_json, recovery_container_id, recovery_file_path, recovery_verified_at,
             unbacked_secret_changes_count, updated_at
           ) VALUES (1, ?, 'V2_PASSKEY', 1, ?, 1, ?, NULL, NULL, NULL, 0, ?)`,
          [params.vaultId, params.protectorGeneration, params.canaryRecordJson, now]
        );
      } else {
        this.db.run(
          `UPDATE card_vault_policy
           SET canary_record_json = COALESCE(canary_record_json, ?),
               updated_at = ?
           WHERE singleton_id = 1`,
          [params.canaryRecordJson, now]
        );
      }
      this.db.run('COMMIT');
      inTx = false;
      this.save();
    } catch (err) {
      if (inTx) {
        try { this.db.run('ROLLBACK'); } catch { /* ignore */ }
      }
      throw err;
    }
  }

  public updatePasskeyCredentialCounter(credentialId: string, signCount: number, lastUsedAt: string): void {
    if (!this.db) throw new Error('Database not initialized.');
    this.db.run(
      `UPDATE card_vault_credentials SET sign_count = ?, last_used_at = ? WHERE credential_id = ?`,
      [signCount, lastUsedAt, credentialId]
    );
    this.save();
  }

  /**
   * Compare-and-swap consumption of one recovery code. Returns false when the code was already
   * used, revoked, or never existed, so two concurrent unlock attempts cannot both succeed.
   */
  public consumeRecoveryCode(recoveryId: string, usedAt: string): boolean {
    if (!this.db) throw new Error('Database not initialized.');
    this.db.run(
      `UPDATE card_vault_recovery_codes SET used_at = ?
       WHERE recovery_id = ? AND used_at IS NULL AND revoked_at IS NULL`,
      [usedAt, recoveryId]
    );
    const changed = this.db.getRowsModified() > 0;
    this.save();
    return changed;
  }

  public revokePasskeyCredentialTransaction(params: {
    vaultId: string;
    targetCredentialId: string;
  }): void {
    if (!this.db) throw new Error('Database not initialized.');
    const now = new Date().toISOString();
    let inTx = false;
    try {
      this.db.run('BEGIN TRANSACTION');
      inTx = true;
      this.db.run(
        `UPDATE card_vault_credentials SET status = 'REVOKED' WHERE credential_id = ? AND vault_id = ?`,
        [params.targetCredentialId, params.vaultId]
      );
      this.db.run(
        `UPDATE card_vault_protectors SET status = 'REVOKED', updated_at = ? WHERE credential_id = ? AND vault_id = ?`,
        [now, params.targetCredentialId, params.vaultId]
      );
      this.db.run(
        `UPDATE card_vault_policy
         SET credential_policy_generation = credential_policy_generation + 1,
             updated_at = ?
         WHERE singleton_id = 1 AND vault_id = ?`,
        [now, params.vaultId]
      );
      this.db.run('COMMIT');
      inTx = false;
      this.save();
    } catch (err) {
      if (inTx) {
        try { this.db.run('ROLLBACK'); } catch { /* ignore */ }
      }
      throw err;
    }
  }

  public installPasskeyVaultTransaction(params: {
    vaultId: string;
    cryptoVersion: number;
    keyId: string;
    deviceKeyId: string;
    mode: 'V2_PASSKEY';
    configEnvelopeJson: string;
    authEnvelopeJson: string;
    canaryRecordJson: string;
    recoveryContainerId: string | null;
    recoveryFilePath: string | null;
    recoveryVerifiedAt: string | null;
    dataGeneration: number;
    credential: {
      credentialId: string;
      label: string;
      rpId: string;
      cosePublicKeyBase64: string;
      signCount: number;
      transports: string[];
      prfSupported: boolean;
      protectorId: string;
      prfSaltBase64: string;
      protectorGeneration: number;
      protectorEnvelopeJson: string;
    };
    secrets: Array<{
      cardUid: string;
      alias: string;
      bin6: string;
      last4: string;
      bankName: string | null;
      cardType: string | null;
      fundingType?: CardFundingType | null;
      expiryMonthYear: string | null;
      notes: string | null;
      keyId: string;
      recordVersion: number;
      panRecordJson: string;
      noteRecordJson: string | null;
    }>;
  }): number {
    if (!this.db) throw new Error('Database not initialized.');
    const now = new Date().toISOString();
    let inTx = false;
    let restoredCount = 0;
    try {
      this.db.run('BEGIN TRANSACTION');
      inTx = true;
      this.db.run('DELETE FROM card_vault_protectors');
      this.db.run('DELETE FROM card_vault_credentials');
      this.db.run('DELETE FROM card_vault_policy');
      this.db.run('DELETE FROM card_vault_config');
      this.db.run('DELETE FROM card_vault_auth');
      this.db.run('DELETE FROM card_vault_secrets');

      this.db.run(
        `INSERT INTO card_vault_config (singleton_id, vault_id, crypto_version, key_id, device_key_id, envelope_json, created_at, updated_at)
         VALUES (1, ?, ?, ?, ?, ?, ?, ?)`,
        [params.vaultId, params.cryptoVersion, params.keyId, params.deviceKeyId, params.configEnvelopeJson, now, now]
      );
      this.db.run(
        `INSERT INTO card_vault_auth (singleton_id, vault_id, device_key_id, envelope_json, updated_at)
         VALUES (1, ?, ?, ?, ?)`,
        [params.vaultId, params.deviceKeyId, params.authEnvelopeJson, now]
      );

      for (const item of params.secrets) {
        const existingCardStmt = this.db.prepare('SELECT id FROM bank_cards WHERE card_uid = ? LIMIT 1');
        existingCardStmt.bind([item.cardUid]);
        const exists = existingCardStmt.step();
        existingCardStmt.free();
        if (!exists) {
          this.db.run(
            `INSERT INTO bank_cards (card_uid, alias, bin_6, card_last4, bank_name, card_type, funding_type, expiry_month_year, usage_count, last_used_at, status, notes, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, NULL, 'ACTIVE', ?, ?, ?)`,
            [
              item.cardUid,
              item.alias,
              item.bin6,
              item.last4,
              item.bankName,
              item.cardType,
              item.fundingType ?? null,
              item.expiryMonthYear,
              item.notes,
              now,
              now,
            ]
          );
        }
        this.db.run(
          `INSERT INTO card_vault_secrets (card_uid, key_id, record_version, pan_record_json, note_record_json, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
          [item.cardUid, item.keyId, item.recordVersion, item.panRecordJson, item.noteRecordJson, now, now]
        );
        restoredCount++;
      }

      if (params.credential) {
        const c = params.credential;
        this.db.run(
          `INSERT INTO card_vault_credentials (
             credential_id, vault_id, label, rp_id, cose_public_key_base64, sign_count, transports_json, prf_supported, status, created_at, last_used_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', ?, ?)`,
          [
            c.credentialId,
            params.vaultId,
            c.label,
            c.rpId,
            c.cosePublicKeyBase64,
            c.signCount,
            JSON.stringify(c.transports),
            c.prfSupported ? 1 : 0,
            now,
            now,
          ]
        );
        this.db.run(
          `INSERT INTO card_vault_protectors (
             protector_id, vault_id, credential_id, key_id, device_key_id, prf_salt_base64, prf_input_mode, protector_generation, envelope_json, status, created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, 'PRF_OR_HMAC_SECRET_V2', ?, ?, 'ACTIVE', ?, ?)`,
          [
            c.protectorId,
            params.vaultId,
            c.credentialId,
            params.keyId,
            params.deviceKeyId,
            c.prfSaltBase64,
            c.protectorGeneration,
            c.protectorEnvelopeJson,
            now,
            now,
          ]
        );
      }

      this.db.run(
        `INSERT INTO card_vault_policy (
           singleton_id, vault_id, mode, credential_policy_generation, protector_generation, data_generation,
           canary_record_json, recovery_container_id, recovery_file_path, recovery_verified_at,
           unbacked_secret_changes_count, updated_at
         ) VALUES (1, ?, ?, 1, ?, ?, ?, ?, ?, ?, 0, ?)`,
        [
          params.vaultId,
          params.mode,
          params.credential?.protectorGeneration ?? 1,
          params.dataGeneration,
          params.canaryRecordJson,
          params.recoveryContainerId,
          params.recoveryFilePath,
          params.recoveryVerifiedAt,
          now,
        ]
      );

      this.db.run('COMMIT');
      inTx = false;
      this.save();
      return restoredCount;
    } catch (err) {
      if (inTx) {
        try { this.db.run('ROLLBACK'); } catch { /* ignore */ }
      }
      throw err;
    }
  }

  public resetCardVault(): void {
    if (!this.db) return;
    let inTx = false;
    try {
      this.db.run('BEGIN TRANSACTION');
      inTx = true;
      this.db.run('DELETE FROM card_vault_protectors');
      this.db.run('DELETE FROM card_vault_credentials');
      this.db.run('DELETE FROM card_vault_phone_protectors');
      this.db.run('DELETE FROM card_vault_phone_devices');
      this.db.run('DELETE FROM card_vault_recovery_codes');
      this.db.run('DELETE FROM card_vault_requests');
      this.db.run('DELETE FROM card_vault_policy');
      this.db.run('DELETE FROM card_vault_config');
      this.db.run('DELETE FROM card_vault_auth');
      this.db.run('DELETE FROM card_vault_secrets');
      this.db.run('COMMIT');
      inTx = false;
      this.save();
    } catch (err) {
      if (inTx) {
        try { this.db.run('ROLLBACK'); } catch { /* ignore */ }
      }
      throw err;
    }
  }

  // ===== Card Vault V3 Phone Approval Persistence =====

  public getCardVaultPhoneDevices(vaultId: string): CardVaultPhoneDeviceRow[] {
    if (!this.db) return [];
    const stmt = this.db.prepare(
      `SELECT device_id, vault_id, label, device_token_hash, status, created_at, last_seen_at, revoked_at
       FROM card_vault_phone_devices WHERE vault_id = ? ORDER BY created_at ASC LIMIT 50`
    );
    stmt.bind([vaultId]);
    const list: CardVaultPhoneDeviceRow[] = [];
    while (stmt.step()) {
      const obj = stmt.getAsObject() as Record<string, unknown>;
      list.push({
        deviceId: String(obj.device_id ?? ''),
        vaultId: String(obj.vault_id ?? ''),
        label: String(obj.label ?? ''),
        deviceTokenHash: String(obj.device_token_hash ?? ''),
        status: String(obj.status ?? 'ACTIVE') === 'REVOKED' ? 'REVOKED' : 'ACTIVE',
        createdAt: String(obj.created_at ?? ''),
        lastSeenAt: typeof obj.last_seen_at === 'string' ? obj.last_seen_at : null,
        revokedAt: typeof obj.revoked_at === 'string' ? obj.revoked_at : null,
      });
    }
    stmt.free();
    return list;
  }

  public getActiveCardVaultPhoneDevice(vaultId: string): CardVaultPhoneDeviceRow | null {
    return this.getCardVaultPhoneDevices(vaultId).find((device) => device.status === 'ACTIVE') ?? null;
  }

  public getActiveCardVaultPhoneProtector(vaultId: string, deviceId: string): CardVaultPhoneProtectorRow | null {
    if (!this.db) return null;
    const stmt = this.db.prepare(
      `SELECT protector_id, vault_id, device_id, key_id, device_key_id, protector_generation,
              envelope_json, status, created_at, updated_at
       FROM card_vault_phone_protectors
       WHERE vault_id = ? AND device_id = ? AND status = 'ACTIVE'
       ORDER BY protector_generation DESC LIMIT 1`
    );
    stmt.bind([vaultId, deviceId]);
    let row: CardVaultPhoneProtectorRow | null = null;
    if (stmt.step()) {
      const obj = stmt.getAsObject() as Record<string, unknown>;
      row = {
        protectorId: String(obj.protector_id ?? ''),
        vaultId: String(obj.vault_id ?? ''),
        deviceId: String(obj.device_id ?? ''),
        keyId: String(obj.key_id ?? ''),
        deviceKeyId: String(obj.device_key_id ?? ''),
        protectorGeneration: Number(obj.protector_generation ?? 1),
        envelopeJson: String(obj.envelope_json ?? ''),
        status: 'ACTIVE',
        createdAt: String(obj.created_at ?? ''),
        updatedAt: String(obj.updated_at ?? ''),
      };
    }
    stmt.free();
    return row;
  }

  public touchCardVaultPhoneDevice(deviceId: string): void {
    if (!this.db) return;
    this.db.run(`UPDATE card_vault_phone_devices SET last_seen_at = ? WHERE device_id = ?`, [
      new Date().toISOString(),
      deviceId,
    ]);
    this.save();
  }

  public revokeCardVaultPhoneDeviceTransaction(params: { vaultId: string; deviceId: string }): void {
    if (!this.db) throw new Error('Database not initialized.');
    const now = new Date().toISOString();
    let inTx = false;
    try {
      this.db.run('BEGIN TRANSACTION');
      inTx = true;
      this.db.run(
        `UPDATE card_vault_phone_devices SET status = 'REVOKED', revoked_at = ? WHERE device_id = ? AND vault_id = ?`,
        [now, params.deviceId, params.vaultId]
      );
      this.db.run(
        `UPDATE card_vault_phone_protectors SET status = 'REVOKED', updated_at = ? WHERE device_id = ? AND vault_id = ?`,
        [now, params.deviceId, params.vaultId]
      );
      this.db.run(
        `UPDATE card_vault_policy
         SET phone_device_generation = phone_device_generation + 1, updated_at = ?
         WHERE singleton_id = 1 AND vault_id = ?`,
        [now, params.vaultId]
      );
      this.db.run('COMMIT');
      inTx = false;
      this.save();
    } catch (err) {
      if (inTx) {
        try { this.db.run('ROLLBACK'); } catch { /* ignore */ }
      }
      throw err;
    }
  }

  /**
   * Atomic V3 install for a brand-new vault: config/auth/canary/policy plus the first phone device
   * and its root protector. Legacy passkey rows are cleared so no V2 policy can remain active.
   */
  public installPhoneVaultTransaction(params: {
    vaultId: string;
    cryptoVersion: number;
    keyId: string;
    deviceKeyId: string;
    configEnvelopeJson: string;
    authEnvelopeJson: string;
    canaryRecordJson: string;
    device: { deviceId: string; label: string; deviceTokenHash: string };
    protector: { protectorId: string; protectorGeneration: number; envelopeJson: string };
    recoveryCodesRemaining: number;
  }): void {
    if (!this.db) throw new Error('Database not initialized.');
    const now = new Date().toISOString();
    let inTx = false;
    try {
      this.db.run('BEGIN TRANSACTION');
      inTx = true;
      this.db.run('DELETE FROM card_vault_protectors');
      this.db.run('DELETE FROM card_vault_credentials');
      this.db.run('DELETE FROM card_vault_policy');
      this.db.run('DELETE FROM card_vault_config');
      this.db.run('DELETE FROM card_vault_auth');
      this.db.run('DELETE FROM card_vault_phone_protectors');
      this.db.run('DELETE FROM card_vault_phone_devices');

      this.db.run(
        `INSERT INTO card_vault_config (singleton_id, vault_id, crypto_version, key_id, device_key_id, envelope_json, created_at, updated_at)
         VALUES (1, ?, ?, ?, ?, ?, ?, ?)`,
        [params.vaultId, params.cryptoVersion, params.keyId, params.deviceKeyId, params.configEnvelopeJson, now, now]
      );
      this.db.run(
        `INSERT INTO card_vault_auth (singleton_id, vault_id, device_key_id, envelope_json, updated_at)
         VALUES (1, ?, ?, ?, ?)`,
        [params.vaultId, params.deviceKeyId, params.authEnvelopeJson, now]
      );
      this.db.run(
        `INSERT INTO card_vault_phone_devices (device_id, vault_id, label, device_token_hash, status, created_at, last_seen_at, revoked_at)
         VALUES (?, ?, ?, ?, 'ACTIVE', ?, ?, NULL)`,
        [params.device.deviceId, params.vaultId, params.device.label, params.device.deviceTokenHash, now, now]
      );
      this.db.run(
        `INSERT INTO card_vault_phone_protectors (
           protector_id, vault_id, device_id, key_id, device_key_id, protector_generation, envelope_json, status, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, 'ACTIVE', ?, ?)`,
        [
          params.protector.protectorId,
          params.vaultId,
          params.device.deviceId,
          params.keyId,
          params.deviceKeyId,
          params.protector.protectorGeneration,
          params.protector.envelopeJson,
          now,
          now,
        ]
      );
      this.db.run(
        `INSERT INTO card_vault_policy (
           singleton_id, vault_id, mode, credential_policy_generation, protector_generation, data_generation,
           canary_record_json, recovery_container_id, recovery_file_path, recovery_verified_at,
           unbacked_secret_changes_count, phone_device_generation, recovery_codes_remaining, updated_at
         ) VALUES (1, ?, 'V3_PHONE_APPROVAL', 1, ?, 1, ?, NULL, NULL, NULL, 0, 1, ?, ?)`,
        [
          params.vaultId,
          params.protector.protectorGeneration,
          params.canaryRecordJson,
          params.recoveryCodesRemaining,
          now,
        ]
      );
      this.db.run('COMMIT');
      inTx = false;
      this.save();
    } catch (err) {
      if (inTx) {
        try { this.db.run('ROLLBACK'); } catch { /* ignore */ }
      }
      throw err;
    }
  }

  /**
   * Binds a new phone device to an existing V3 vault, revoking the previous active device and
   * protector in the same transaction so exactly one protector is active.
   */
  public savePhoneDeviceAndProtectorTransaction(params: {
    vaultId: string;
    device: { deviceId: string; label: string; deviceTokenHash: string };
    protector: { protectorId: string; protectorGeneration: number; envelopeJson: string };
  }): void {
    if (!this.db) throw new Error('Database not initialized.');
    const now = new Date().toISOString();
    let inTx = false;
    try {
      this.db.run('BEGIN TRANSACTION');
      inTx = true;
      this.db.run(
        `UPDATE card_vault_phone_devices SET status = 'REVOKED', revoked_at = ?
         WHERE vault_id = ? AND status = 'ACTIVE'`,
        [now, params.vaultId]
      );
      this.db.run(
        `UPDATE card_vault_phone_protectors SET status = 'REVOKED', updated_at = ?
         WHERE vault_id = ? AND status = 'ACTIVE'`,
        [now, params.vaultId]
      );
      this.db.run(
        `INSERT INTO card_vault_phone_devices (device_id, vault_id, label, device_token_hash, status, created_at, last_seen_at, revoked_at)
         VALUES (?, ?, ?, ?, 'ACTIVE', ?, ?, NULL)`,
        [params.device.deviceId, params.vaultId, params.device.label, params.device.deviceTokenHash, now, now]
      );
      this.db.run(
        `INSERT INTO card_vault_phone_protectors (
           protector_id, vault_id, device_id, key_id, device_key_id, protector_generation, envelope_json, status, created_at, updated_at
         ) VALUES (?, ?, ?, (SELECT key_id FROM card_vault_config WHERE singleton_id = 1),
                   (SELECT device_key_id FROM card_vault_config WHERE singleton_id = 1), ?, ?, 'ACTIVE', ?, ?)`,
        [
          params.protector.protectorId,
          params.vaultId,
          params.device.deviceId,
          params.protector.protectorGeneration,
          params.protector.envelopeJson,
          now,
          now,
        ]
      );
      this.db.run(
        `UPDATE card_vault_policy
         SET phone_device_generation = phone_device_generation + 1, updated_at = ?
         WHERE singleton_id = 1 AND vault_id = ?`,
        [now, params.vaultId]
      );
      this.db.run('COMMIT');
      inTx = false;
      this.save();
    } catch (err) {
      if (inTx) {
        try { this.db.run('ROLLBACK'); } catch { /* ignore */ }
      }
      throw err;
    }
  }

  public insertCardVaultRequest(params: {
    requestId: string;
    vaultId: string;
    deviceId: string;
    actionType: string;
    cardId: number | null;
    cardUid: string | null;
    payloadDigest: string;
    transcriptHash: string;
    state: string;
    attempts: number;
    createdAt: string;
    expiresAt: string;
    consumedAt: string | null;
    traceId: string;
  }): void {
    if (!this.db) throw new Error('Database not initialized.');
    this.db.run(
      `INSERT INTO card_vault_requests (
         request_id, vault_id, device_id, action_type, card_id, card_uid, payload_digest,
         transcript_hash, state, attempts, created_at, expires_at, consumed_at, trace_id
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        params.requestId,
        params.vaultId,
        params.deviceId,
        params.actionType,
        params.cardId,
        params.cardUid,
        params.payloadDigest,
        params.transcriptHash,
        params.state,
        params.attempts,
        params.createdAt,
        params.expiresAt,
        params.consumedAt,
        params.traceId,
      ]
    );
    this.save();
  }

  public updateCardVaultRequestState(params: {
    requestId: string;
    state: string;
    attempts?: number;
    consumedAt?: string | null;
  }): void {
    if (!this.db) return;
    if (typeof params.attempts === 'number') {
      this.db.run(
        `UPDATE card_vault_requests SET state = ?, attempts = ?, consumed_at = COALESCE(?, consumed_at)
         WHERE request_id = ?`,
        [params.state, params.attempts, params.consumedAt ?? null, params.requestId]
      );
    } else {
      this.db.run(
        `UPDATE card_vault_requests SET state = ?, consumed_at = COALESCE(?, consumed_at)
         WHERE request_id = ?`,
        [params.state, params.consumedAt ?? null, params.requestId]
      );
    }
    this.save();
  }

  public getCardVaultRequest(requestId: string): CardVaultRequestRow | null {
    if (!this.db) return null;
    const stmt = this.db.prepare(
      `SELECT request_id, vault_id, device_id, action_type, card_id, card_uid, payload_digest,
              transcript_hash, state, attempts, created_at, expires_at, consumed_at, trace_id
       FROM card_vault_requests WHERE request_id = ? LIMIT 1`
    );
    stmt.bind([requestId]);
    let row: CardVaultRequestRow | null = null;
    if (stmt.step()) {
      const obj = stmt.getAsObject() as Record<string, unknown>;
      row = {
        requestId: String(obj.request_id ?? ''),
        vaultId: String(obj.vault_id ?? ''),
        deviceId: String(obj.device_id ?? ''),
        actionType: String(obj.action_type ?? ''),
        cardId: typeof obj.card_id === 'number' ? obj.card_id : null,
        cardUid: typeof obj.card_uid === 'string' ? obj.card_uid : null,
        payloadDigest: String(obj.payload_digest ?? ''),
        transcriptHash: String(obj.transcript_hash ?? ''),
        state: String(obj.state ?? ''),
        attempts: Number(obj.attempts ?? 0),
        createdAt: String(obj.created_at ?? ''),
        expiresAt: String(obj.expires_at ?? ''),
        consumedAt: typeof obj.consumed_at === 'string' ? obj.consumed_at : null,
        traceId: String(obj.trace_id ?? ''),
      };
    }
    stmt.free();
    return row;
  }

  public getCardVaultRecoveryCodes(vaultId: string): CardVaultRecoveryCodeRow[] {
    if (!this.db) return [];
    const stmt = this.db.prepare(
      `SELECT recovery_id, vault_id, code_lookup_hash, salt_base64, kdf_params_json, envelope_json,
              used_at, revoked_at, created_at
       FROM card_vault_recovery_codes WHERE vault_id = ? ORDER BY created_at ASC LIMIT 50`
    );
    stmt.bind([vaultId]);
    const list: CardVaultRecoveryCodeRow[] = [];
    while (stmt.step()) {
      const obj = stmt.getAsObject() as Record<string, unknown>;
      list.push({
        recoveryId: String(obj.recovery_id ?? ''),
        vaultId: String(obj.vault_id ?? ''),
        codeLookupHash: String(obj.code_lookup_hash ?? ''),
        saltBase64: String(obj.salt_base64 ?? ''),
        kdfParamsJson: String(obj.kdf_params_json ?? ''),
        envelopeJson: String(obj.envelope_json ?? ''),
        usedAt: typeof obj.used_at === 'string' ? obj.used_at : null,
        revokedAt: typeof obj.revoked_at === 'string' ? obj.revoked_at : null,
        createdAt: String(obj.created_at ?? ''),
      });
    }
    stmt.free();
    return list;
  }

  public replaceCardVaultRecoveryCodesTransaction(params: {
    vaultId: string;
    codes: Array<{
      recoveryId: string;
      codeLookupHash: string;
      saltBase64: string;
      kdfParamsJson: string;
      envelopeJson: string;
    }>;
  }): void {
    if (!this.db) throw new Error('Database not initialized.');
    const now = new Date().toISOString();
    let inTx = false;
    try {
      this.db.run('BEGIN TRANSACTION');
      inTx = true;
      this.db.run(
        `UPDATE card_vault_recovery_codes SET revoked_at = ? WHERE vault_id = ? AND revoked_at IS NULL`,
        [now, params.vaultId]
      );
      for (const code of params.codes) {
        this.db.run(
          `INSERT INTO card_vault_recovery_codes (
             recovery_id, vault_id, code_lookup_hash, salt_base64, kdf_params_json, envelope_json,
             used_at, revoked_at, created_at
           ) VALUES (?, ?, ?, ?, ?, ?, NULL, NULL, ?)`,
          [
            code.recoveryId,
            params.vaultId,
            code.codeLookupHash,
            code.saltBase64,
            code.kdfParamsJson,
            code.envelopeJson,
            now,
          ]
        );
      }
      this.db.run(
        `UPDATE card_vault_policy SET recovery_codes_remaining = ?, updated_at = ? WHERE singleton_id = 1`,
        [params.codes.length, now]
      );
      this.db.run('COMMIT');
      inTx = false;
      this.save();
    } catch (err) {
      if (inTx) {
        try { this.db.run('ROLLBACK'); } catch { /* ignore */ }
      }
      throw err;
    }
  }

  public addVaultAuditEvent(params: {
    actionType: string;
    cardId: number | null;
    result: 'SUCCESS' | 'DENIED' | 'ERROR';
    reasonCode?: string;
    traceId: string;
  }): void {
    const safeDetails = {
      action: params.actionType,
      cardId: params.cardId,
      result: params.result,
      reasonCode: params.reasonCode ?? null,
      traceId: params.traceId,
      timestamp: new Date().toISOString(),
    };
    this.addLog(
      params.actionType,
      'CARD',
      params.cardId,
      `[Vault] ${params.actionType} (${params.result})`,
      safeDetails
    );
  }
}
