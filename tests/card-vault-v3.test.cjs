const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const phoneCrypto = require('../.test-build/main/card-vault-phone-crypto.js');
const recovery = require('../.test-build/main/card-vault-recovery.js');
const { VaultCryptoDomainError } = require('../.test-build/main/card-vault-crypto.js');

const FAST_KDF_PROFILE = { memoryCost: 19456, timeCost: 2, parallelism: 1, outputLen: 32 };

function sixDigitsFromDigest(digest) {
  return (BigInt(`0x${digest.toString('hex')}`) % 1_000_000n).toString().padStart(6, '0');
}

function v3Context(overrides = {}) {
  return {
    protocolVersion: 3,
    profile: 'V3_PHONE_PIN_PBKDF2',
    vaultId: 'vault-v3-test',
    keyId: 'key-1',
    protectorId: 'protector-1',
    deviceId: 'device-1',
    deviceKeyId: 'device-key-1',
    protectorGeneration: 1,
    ...overrides,
  };
}

function transcriptInput(overrides = {}) {
  return {
    vaultId: 'vault-v3-test',
    requestId: 'request-1',
    deviceId: 'device-1',
    actionType: 'VAULT_REVEAL_PAN',
    cardId: 7,
    cardUid: 'card-uid-1',
    payloadDigestBase64: crypto.randomBytes(32).toString('base64url'),
    challengeBase64: crypto.randomBytes(32).toString('base64url'),
    expiresAt: Date.now() + 60_000,
    ...overrides,
  };
}

function assertDomainError(fn, code) {
  assert.throws(fn, (err) => {
    assert.ok(err instanceof VaultCryptoDomainError, `expected VaultCryptoDomainError, got ${err}`);
    assert.equal(err.code, code);
    return true;
  });
}

/* ------------------------------ V3 root protector ------------------------------ */

test('V3 phone protector wraps and unwraps the vault root key', () => {
  const vaultRootKey = crypto.randomBytes(32);
  const phoneSecret = crypto.randomBytes(32);
  const deviceRootKey = crypto.randomBytes(32);
  const contextSalt = crypto.randomBytes(32);
  const context = v3Context();

  const protector = phoneCrypto.wrapPhoneRootProtectorV3({
    vaultRootKey,
    phoneSecret,
    deviceRootKey,
    contextSalt,
    context,
  });

  assert.equal(protector.version, 1);
  assert.equal(protector.protocolVersion, 3);
  assert.equal(protector.profile, context.profile);
  assert.equal(protector.deviceId, context.deviceId);
  assert.equal(protector.contextSaltBase64url, contextSalt.toString('base64url'));

  const recovered = phoneCrypto.unwrapPhoneRootProtectorV3({
    protector,
    phoneSecret,
    deviceRootKey,
    expectedContext: context,
  });
  assert.deepEqual(recovered, vaultRootKey);
});

test('V3 protector rejects wrong phone secret, wrong device key and context drift', () => {
  const vaultRootKey = crypto.randomBytes(32);
  const phoneSecret = crypto.randomBytes(32);
  const deviceRootKey = crypto.randomBytes(32);
  const context = v3Context();
  const protector = phoneCrypto.wrapPhoneRootProtectorV3({
    vaultRootKey,
    phoneSecret,
    deviceRootKey,
    contextSalt: crypto.randomBytes(32),
    context,
  });

  assertDomainError(
    () =>
      phoneCrypto.unwrapPhoneRootProtectorV3({
        protector,
        phoneSecret: crypto.randomBytes(32),
        deviceRootKey,
        expectedContext: context,
      }),
    'INTEGRITY_FAILED'
  );

  assertDomainError(
    () =>
      phoneCrypto.unwrapPhoneRootProtectorV3({
        protector,
        phoneSecret,
        deviceRootKey: crypto.randomBytes(32),
        expectedContext: context,
      }),
    'INTEGRITY_FAILED'
  );

  assertDomainError(
    () =>
      phoneCrypto.unwrapPhoneRootProtectorV3({
        protector,
        phoneSecret,
        deviceRootKey,
        expectedContext: v3Context({ protectorGeneration: 2 }),
      }),
    'INTEGRITY_FAILED'
  );

  assertDomainError(
    () =>
      phoneCrypto.wrapPhoneRootProtectorV3({
        vaultRootKey,
        phoneSecret,
        deviceRootKey,
        contextSalt: crypto.randomBytes(32),
        context: v3Context({ protocolVersion: 2 }),
      }),
    'VALIDATION_ERROR'
  );
});

test('V3 protector rejects tampered ciphertext and all-zero or short keys', () => {
  const phoneSecret = crypto.randomBytes(32);
  const deviceRootKey = crypto.randomBytes(32);
  const context = v3Context();
  const protector = phoneCrypto.wrapPhoneRootProtectorV3({
    vaultRootKey: crypto.randomBytes(32),
    phoneSecret,
    deviceRootKey,
    contextSalt: crypto.randomBytes(32),
    context,
  });

  const tampered = {
    ...protector,
    outerCiphertextBase64url: `${protector.outerCiphertextBase64url[0] === 'A' ? 'B' : 'A'}${protector.outerCiphertextBase64url.slice(1)}`,
  };
  assertDomainError(
    () =>
      phoneCrypto.unwrapPhoneRootProtectorV3({
        protector: tampered,
        phoneSecret,
        deviceRootKey,
        expectedContext: context,
      }),
    'INTEGRITY_FAILED'
  );

  assertDomainError(
    () =>
      phoneCrypto.wrapPhoneRootProtectorV3({
        vaultRootKey: crypto.randomBytes(32),
        phoneSecret: Buffer.alloc(32),
        deviceRootKey,
        contextSalt: crypto.randomBytes(32),
        context,
      }),
    'VALIDATION_ERROR'
  );

  assertDomainError(
    () =>
      phoneCrypto.wrapPhoneRootProtectorV3({
        vaultRootKey: crypto.randomBytes(32),
        phoneSecret: crypto.randomBytes(16),
        deviceRootKey,
        contextSalt: crypto.randomBytes(32),
        context,
      }),
    'VALIDATION_ERROR'
  );
});

/* ------------------------------- Action transcript ------------------------------ */

test('action transcript is canonical and binds the V3 domain', () => {
  const input = transcriptInput();
  const first = phoneCrypto.buildActionTranscript(input);
  const second = phoneCrypto.buildActionTranscript(input);
  assert.deepEqual(first, second);

  const parsed = JSON.parse(first.toString('utf8'));
  assert.equal(parsed.domain, 'anca-card-action-v3');
  assert.equal(parsed.protocolVersion, 3);
  assert.equal(parsed.actionType, input.actionType);
  assert.equal(parsed.cardUid, input.cardUid);
  assert.equal(parsed.expiresAt, input.expiresAt);

  const otherAction = phoneCrypto.buildActionTranscript(transcriptInput({ actionType: 'VAULT_DELETE_CARD' }));
  assert.notDeepEqual(otherAction, first);

  const otherPayload = phoneCrypto.buildActionTranscript(transcriptInput({ payloadDigestBase64: crypto.randomBytes(32).toString('base64url') }));
  assert.notDeepEqual(otherPayload, first);

  const otherExpiry = phoneCrypto.buildActionTranscript(transcriptInput({ expiresAt: input.expiresAt + 1 }));
  assert.notDeepEqual(otherExpiry, first);
});

test('the public comparison code matches its transcript digest', () => {
  const input = transcriptInput();
  const transcript = phoneCrypto.buildActionTranscript(input);

  const comparisonCode = phoneCrypto.deriveComparisonCode(transcript);
  assert.match(comparisonCode, /^\d{6}$/);
  assert.equal(comparisonCode, sixDigitsFromDigest(crypto.createHash('sha256').update(transcript).digest()));

});

test('transcript input validation rejects malformed digests and expiry', () => {
  assertDomainError(
    () => phoneCrypto.buildActionTranscript(transcriptInput({ payloadDigestBase64: crypto.randomBytes(16).toString('base64url') })),
    'VALIDATION_ERROR'
  );
  assertDomainError(
    () => phoneCrypto.buildActionTranscript(transcriptInput({ challengeBase64: 'not base64url!!' })),
    'VALIDATION_ERROR'
  );
  assertDomainError(() => phoneCrypto.buildActionTranscript(transcriptInput({ expiresAt: 0 })), 'VALIDATION_ERROR');
  assertDomainError(() => phoneCrypto.buildActionTranscript(transcriptInput({ vaultId: '' })), 'VALIDATION_ERROR');

  const nullable = phoneCrypto.buildActionTranscript(transcriptInput({ cardId: null, cardUid: null }));
  assert.equal(JSON.parse(nullable.toString('utf8')).cardId, null);
});

/* ------------------------------- Recovery codes -------------------------------- */

test('generates ten distinct 128-bit Base32 recovery codes', () => {
  const codes = recovery.generateRecoveryCodes();
  assert.equal(codes.length, 10);
  assert.equal(new Set(codes.map((code) => code.display)).size, 10);

  for (const code of codes) {
    assert.equal(code.key.byteLength, 16);
    assert.match(code.display, /^ANCA-[A-Z2-7]{5}(-[A-Z2-7]{5}){3}-[A-Z2-7]{6}$/);
    assert.equal(code.display.replace(/-/g, '').length, 4 + 26);
    assert.deepEqual(recovery.parseRecoveryCode(code.display), code.key);
  }
});

test('recovery code parsing is case and separator tolerant but rejects bad input', () => {
  const code = recovery.generateRecoveryCodes(1)[0];
  const lowerNoDashes = code.display.toLowerCase().replace(/-/g, '');
  assert.deepEqual(recovery.parseRecoveryCode(lowerNoDashes), code.key);

  assertDomainError(() => recovery.parseRecoveryCode('XXXX-AAAAA-AAAAA-AAAAA-AAAAA-AAAAAA'), 'VALIDATION_ERROR');
  assertDomainError(() => recovery.parseRecoveryCode('ANCA-11111-11111-11111-11111-111111'), 'VALIDATION_ERROR');
  assertDomainError(() => recovery.parseRecoveryCode('ANCA-AAAAA'), 'VALIDATION_ERROR');
  assertDomainError(() => recovery.formatRecoveryCode(Buffer.alloc(15)), 'VALIDATION_ERROR');
  assertDomainError(() => recovery.generateRecoveryCodes(0), 'VALIDATION_ERROR');
});

test('recovery envelope wraps and unwraps the root key with a fast test profile', async () => {
  const vaultRootKey = crypto.randomBytes(32);
  const code = recovery.generateRecoveryCodes(1)[0];
  const params = { vaultId: 'vault-v3-test', recoveryId: 'recovery-1' };

  const wrapped = await recovery.wrapRecoveryRootKey({
    vaultRootKey,
    codeKey: code.key,
    ...params,
    kdfProfile: FAST_KDF_PROFILE,
  });

  assert.match(wrapped.lookupHash, /^[0-9a-f]{64}$/);
  const kdfParams = JSON.parse(wrapped.kdfParamsJson);
  assert.equal(kdfParams.algorithm, 'argon2id');
  assert.equal(kdfParams.memoryCost, FAST_KDF_PROFILE.memoryCost);
  assert.equal(JSON.parse(wrapped.envelopeJson).version, 1);

  const recovered = await recovery.unwrapRecoveryRootKey({
    codeKey: code.key,
    ...params,
    saltBase64url: wrapped.saltBase64url,
    kdfParamsJson: wrapped.kdfParamsJson,
    envelopeJson: wrapped.envelopeJson,
    expectedLookupHash: wrapped.lookupHash,
  });
  assert.deepEqual(recovered, vaultRootKey);

  const otherCode = recovery.generateRecoveryCodes(1)[0];
  await assert.rejects(
    recovery.unwrapRecoveryRootKey({
      codeKey: otherCode.key,
      ...params,
      saltBase64url: wrapped.saltBase64url,
      kdfParamsJson: wrapped.kdfParamsJson,
      envelopeJson: wrapped.envelopeJson,
      expectedLookupHash: wrapped.lookupHash,
    }),
    (err) => err instanceof VaultCryptoDomainError && err.code === 'INVALID_PROOF'
  );
});

test('recovery unwrap rejects wrong vault binding, tampered envelope and weak KDF params', async () => {
  const vaultRootKey = crypto.randomBytes(32);
  const code = recovery.generateRecoveryCodes(1)[0];
  const wrapped = await recovery.wrapRecoveryRootKey({
    vaultRootKey,
    codeKey: code.key,
    vaultId: 'vault-v3-test',
    recoveryId: 'recovery-1',
    kdfProfile: FAST_KDF_PROFILE,
  });
  const base = {
    codeKey: code.key,
    saltBase64url: wrapped.saltBase64url,
    kdfParamsJson: wrapped.kdfParamsJson,
    envelopeJson: wrapped.envelopeJson,
  };

  await assert.rejects(
    recovery.unwrapRecoveryRootKey({ ...base, vaultId: 'other-vault', recoveryId: 'recovery-1' }),
    (err) => err instanceof VaultCryptoDomainError && err.code === 'INVALID_PROOF'
  );

  const envelope = JSON.parse(wrapped.envelopeJson);
  const tamperedEnvelope = JSON.stringify({
    ...envelope,
    ciphertextBase64url: `${envelope.ciphertextBase64url[0] === 'A' ? 'B' : 'A'}${envelope.ciphertextBase64url.slice(1)}`,
  });
  await assert.rejects(
    recovery.unwrapRecoveryRootKey({ ...base, vaultId: 'vault-v3-test', recoveryId: 'recovery-1', envelopeJson: tamperedEnvelope }),
    (err) => err instanceof VaultCryptoDomainError && err.code === 'INVALID_PROOF'
  );

  const weakParams = JSON.stringify({ algorithm: 'argon2id', memoryCost: 8, timeCost: 1, parallelism: 1, outputLen: 32 });
  await assert.rejects(
    recovery.unwrapRecoveryRootKey({ ...base, vaultId: 'vault-v3-test', recoveryId: 'recovery-1', kdfParamsJson: weakParams }),
    (err) => err instanceof VaultCryptoDomainError && err.code === 'VALIDATION_ERROR'
  );

  await assert.rejects(
    recovery.wrapRecoveryRootKey({
      vaultRootKey: Buffer.alloc(32),
      codeKey: code.key,
      vaultId: 'vault-v3-test',
      recoveryId: 'recovery-1',
      kdfProfile: FAST_KDF_PROFILE,
    }),
    (err) => err instanceof VaultCryptoDomainError && err.code === 'VALIDATION_ERROR'
  );
});

test('recovery lookup hash comparison is constant-time and format-strict', () => {
  const digest = crypto.randomBytes(32).toString('hex');
  assert.equal(recovery.recoveryLookupHashMatches(digest, digest.toUpperCase()), true);
  assert.equal(recovery.recoveryLookupHashMatches(digest, crypto.randomBytes(32).toString('hex')), false);
  assert.equal(recovery.recoveryLookupHashMatches(digest, 'short'), false);
  assert.equal(recovery.recoveryLookupHashMatches(null, digest), false);
});

/* --------------------------------- V3 database --------------------------------- */

async function createDatabase(context, filePath) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'anca-vault-v3-db-'));
  const dbPath = filePath ?? path.join(directory, 'account.sqlite');
  context.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const { AppDatabase } = require('../.test-build/main/database.js');
  const credentialStorage = require('./credential-storage-fixture.cjs');
  const database = new AppDatabase(dbPath, undefined, credentialStorage);
  await database.init();
  return { database, dbPath, directory };
}

async function openDatabaseFile(filePath) {
  const initSqlJs = require('sql.js');
  const SQL = await initSqlJs();
  return new SQL.Database(fs.readFileSync(filePath));
}

function tableNames(database) {
  return database.exec("SELECT name FROM sqlite_master WHERE type = 'table'")[0].values.map((row) => String(row[0]));
}

function columnNames(database, table) {
  return database.exec(`PRAGMA table_info(${table})`)[0].values.map((row) => String(row[1]));
}

function countRows(database, sql) {
  return Number(database.exec(sql)[0].values[0][0]);
}

function listBackups(directory) {
  return fs.readdirSync(directory).filter((name) => name.includes('.bak-v3-'));
}

test('V3 migration adds the four tables, policy columns and marker without activating V3', async (context) => {
  const { dbPath } = await createDatabase(context);
  const database = await openDatabaseFile(dbPath);

  const tables = tableNames(database);
  for (const table of [
    'card_vault_phone_devices',
    'card_vault_phone_protectors',
    'card_vault_recovery_codes',
    'card_vault_requests',
  ]) {
    assert.ok(tables.includes(table), `missing table ${table}`);
  }

  const policyColumns = columnNames(database, 'card_vault_policy');
  assert.ok(policyColumns.includes('phone_device_generation'));
  assert.ok(policyColumns.includes('recovery_codes_remaining'));

  assert.equal(
    countRows(database, "SELECT COUNT(*) FROM application_migrations WHERE id = 'card_vault_v3_phone_approval'"),
    1
  );

  // V2 policy is untouched: no vault row is created and no mode is switched.
  assert.equal(countRows(database, 'SELECT COUNT(*) FROM card_vault_policy'), 0);
  assert.ok(tableNames(database).includes('card_vault_secrets'));
  assert.ok(tableNames(database).includes('card_vault_credentials'));
});

test('V3 migration keeps existing tables and applies only once', async (context) => {
  const { database, dbPath } = await createDatabase(context);
  const cardId = database.createCard({
    alias: 'V3 Legacy Card',
    bin_6: '411122',
    card_last4: '4242',
    bank_name: 'Test Bank',
    card_type: 'VISA',
    expiry_month_year: '12/32',
  });
  assert.ok(cardId > 0);

  const { AppDatabase } = require('../.test-build/main/database.js');
  const credentialStorage = require('./credential-storage-fixture.cjs');
  const reopened = new AppDatabase(dbPath, undefined, credentialStorage);
  await reopened.init();

  const fileDb = await openDatabaseFile(dbPath);
  assert.equal(countRows(fileDb, 'SELECT COUNT(*) FROM bank_cards'), 1);
  assert.equal(
    countRows(fileDb, "SELECT COUNT(*) FROM application_migrations WHERE id = 'card_vault_v3_phone_approval'"),
    1
  );
});

test('pre-migration backup copies exact legacy bytes once, before schema changes', async (context) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'anca-vault-v3-backup-'));
  context.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const dbPath = path.join(directory, 'account.sqlite');

  const initSqlJs = require('sql.js');
  const SQL = await initSqlJs();
  const legacy = new SQL.Database();
  legacy.run('CREATE TABLE application_migrations (id TEXT PRIMARY KEY, applied_at TEXT NOT NULL)');
  legacy.run("INSERT INTO application_migrations (id, applied_at) VALUES ('legacy-marker', '2026-01-01T00:00:00.000Z')");
  const legacyBytes = Buffer.from(legacy.export());
  legacy.close();
  fs.writeFileSync(dbPath, legacyBytes);

  const { database, dbPath: initializedPath } = await createDatabase(context, dbPath);
  assert.equal(initializedPath, dbPath);
  const backups = listBackups(directory);
  assert.equal(backups.length, 1, `expected one pre-migration backup, found ${backups.join(', ')}`);
  assert.deepEqual(fs.readFileSync(path.join(directory, backups[0])), legacyBytes);

  // The live database is migrated, so its bytes must now differ from the backup.
  const migratedBytes = fs.readFileSync(dbPath);
  assert.notDeepEqual(migratedBytes, legacyBytes);
  const migrated = await openDatabaseFile(dbPath);
  assert.equal(
    countRows(migrated, "SELECT COUNT(*) FROM application_migrations WHERE id = 'card_vault_v3_phone_approval'"),
    1
  );

  // Re-initializing an already-migrated database must not create another backup.
  const { AppDatabase } = require('../.test-build/main/database.js');
  const credentialStorage = require('./credential-storage-fixture.cjs');
  const reopened = new AppDatabase(dbPath, undefined, credentialStorage);
  await reopened.init();
  assert.equal(listBackups(directory).length, 1);
});

test('legacy V2 vault migrates additively without auto-activating V3', async (context) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'anca-vault-v2-legacy-'));
  context.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const dbPath = path.join(directory, 'account.sqlite');

  const initSqlJs = require('sql.js');
  const SQL = await initSqlJs();
  const legacy = new SQL.Database();
  legacy.run(`
    CREATE TABLE application_migrations (id TEXT PRIMARY KEY, applied_at TEXT NOT NULL);
    CREATE TABLE card_vault_policy (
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
    CREATE TABLE card_vault_credentials (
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
    CREATE TABLE card_vault_protectors (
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
      updated_at TEXT NOT NULL
    );
  `);
  legacy.run("INSERT INTO application_migrations (id, applied_at) VALUES ('legacy-v2-marker', '2026-10-01T00:00:00.000Z')");
  legacy.run(
    "INSERT INTO card_vault_policy (singleton_id, vault_id, mode, updated_at) VALUES (1, 'vault-v2', 'V2_PASSKEY', '2026-10-01T00:00:00.000Z')"
  );
  legacy.run(
    `INSERT INTO card_vault_credentials
       (credential_id, vault_id, label, rp_id, cose_public_key_base64, transports_json, created_at)
     VALUES ('cred-1', 'vault-v2', 'Legacy iPhone', 'anca-pc.local', 'AAAA', '[]', '2026-10-01T00:00:00.000Z')`
  );
  legacy.run(
    `INSERT INTO card_vault_protectors
       (protector_id, vault_id, credential_id, key_id, device_key_id, prf_salt_base64, envelope_json, created_at, updated_at)
     VALUES ('prot-1', 'vault-v2', 'cred-1', 'key-1', 'device-key-1', 'c2FsdA', '{"version":1}',
             '2026-10-01T00:00:00.000Z', '2026-10-01T00:00:00.000Z')`
  );
  const legacyBytes = Buffer.from(legacy.export());
  legacy.close();
  fs.writeFileSync(dbPath, legacyBytes);

  const { AppDatabase } = require('../.test-build/main/database.js');
  const credentialStorage = require('./credential-storage-fixture.cjs');
  const database = new AppDatabase(dbPath, undefined, credentialStorage);
  await database.init();

  const backups = listBackups(directory);
  assert.equal(backups.length, 1, 'legacy database must be backed up before migration');
  assert.deepEqual(fs.readFileSync(path.join(directory, backups[0])), legacyBytes);

  const migrated = await openDatabaseFile(dbPath);
  for (const table of [
    'card_vault_phone_devices',
    'card_vault_phone_protectors',
    'card_vault_recovery_codes',
    'card_vault_requests',
  ]) {
    assert.ok(tableNames(migrated).includes(table), `missing table ${table}`);
  }
  assert.equal(
    countRows(migrated, "SELECT COUNT(*) FROM application_migrations WHERE id = 'card_vault_v3_phone_approval'"),
    1
  );

  // The V2 policy row keeps its mode and timestamp: migration must never auto-convert.
  assert.equal(
    countRows(
      migrated,
      "SELECT COUNT(*) FROM card_vault_policy WHERE mode = 'V2_PASSKEY' AND updated_at = '2026-10-01T00:00:00.000Z'"
    ),
    1
  );
  assert.equal(countRows(migrated, 'SELECT phone_device_generation FROM card_vault_policy'), 0);
  assert.equal(countRows(migrated, 'SELECT recovery_codes_remaining FROM card_vault_policy'), 0);
  assert.equal(countRows(migrated, 'SELECT COUNT(*) FROM card_vault_credentials'), 1);
  assert.equal(countRows(migrated, 'SELECT COUNT(*) FROM card_vault_protectors'), 1);
  assert.equal(countRows(migrated, 'SELECT COUNT(*) FROM card_vault_recovery_codes'), 0);
});

test('recovery code consumption is compare-and-swap', async (context) => {
  const { dbPath, directory } = await createDatabase(context);
  assert.deepEqual(listBackups(directory), []);

  const initSqlJs = require('sql.js');
  const SQL = await initSqlJs();
  const seeded = new SQL.Database(fs.readFileSync(dbPath));
  seeded.run(
    `INSERT INTO card_vault_recovery_codes (
       recovery_id, vault_id, code_lookup_hash, salt_base64, kdf_params_json,
       envelope_json, used_at, revoked_at, created_at
     ) VALUES (?, ?, ?, ?, ?, ?, NULL, NULL, ?)`,
    ['recovery-1', 'vault-v3-test', 'a'.repeat(64), 'c2FsdA', '{}', '{"version":1}', '2026-10-20T00:00:00.000Z']
  );
  fs.writeFileSync(dbPath, Buffer.from(seeded.export()));
  seeded.close();

  const { AppDatabase } = require('../.test-build/main/database.js');
  const credentialStorage = require('./credential-storage-fixture.cjs');
  const vaultDb = new AppDatabase(dbPath, undefined, credentialStorage);
  await vaultDb.init();

  assert.equal(vaultDb.consumeRecoveryCode('recovery-1', '2026-10-20T01:00:00.000Z'), true);
  assert.equal(vaultDb.consumeRecoveryCode('recovery-1', '2026-10-20T02:00:00.000Z'), false);
  assert.equal(vaultDb.consumeRecoveryCode('missing', '2026-10-20T02:00:00.000Z'), false);

  const fileDb = await openDatabaseFile(dbPath);
  assert.equal(
    String(
      fileDb.exec("SELECT used_at FROM card_vault_recovery_codes WHERE recovery_id = 'recovery-1'")[0].values[0][0]
    ),
    '2026-10-20T01:00:00.000Z'
  );
});
