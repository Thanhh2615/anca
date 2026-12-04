const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { isClaudeCookieDomain, isTrustedClaudeLoginUrl } = require('../.test-build/main/claude-login-window.js');
const { claude2ApiAccountToQuotaSnapshot } = require('../.test-build/main/claude2api-client.js');
const { AppDatabase } = require('../.test-build/main/database.js');

test('isClaudeCookieDomain accepts only claude.ai and subdomains', () => {
  assert.equal(isClaudeCookieDomain('claude.ai'), true);
  assert.equal(isClaudeCookieDomain('.claude.ai'), true);
  assert.equal(isClaudeCookieDomain('.api.CLAUDE.AI'), true);

  assert.equal(isClaudeCookieDomain('evilclaude.ai'), false);
  assert.equal(isClaudeCookieDomain('claude.ai.attacker.example'), false);
  assert.equal(isClaudeCookieDomain('evil.example?next=claude.ai'), false);
  assert.equal(isClaudeCookieDomain(''), false);
  assert.equal(isClaudeCookieDomain(null), false);
});

test('isTrustedClaudeLoginUrl restricts auto-fill to HTTPS claude.ai and accounts.google.com', () => {
  assert.equal(isTrustedClaudeLoginUrl('https://claude.ai/login'), true);
  assert.equal(isTrustedClaudeLoginUrl('https://sub.claude.ai/oauth'), true);
  assert.equal(isTrustedClaudeLoginUrl('https://accounts.google.com/v3/signin'), true);

  assert.equal(isTrustedClaudeLoginUrl('http://claude.ai/login'), false);
  assert.equal(isTrustedClaudeLoginUrl('https://evil.example/?next=https://claude.ai'), false);
  assert.equal(isTrustedClaudeLoginUrl('https://accounts.google.com.evil.example/login'), false);
  assert.equal(isTrustedClaudeLoginUrl('javascript:alert(1)'), false);
  assert.equal(isTrustedClaudeLoginUrl('file:///etc/passwd'), false);
});

test('claude2ApiAccountToQuotaSnapshot omits session_key from rawResponse', () => {
  const activeSnapshot = claude2ApiAccountToQuotaSnapshot({
    email: 'claude-user@example.com',
    session_key: 'sk-ant-sid01-SECRET_VALUE_MUST_NOT_LEAK',
    subscription_plan: 'claude_pro',
    status: 'active',
    usage: {
      windows: {
        '5h': { utilization: 0.25, resets_at: 1800000000, status: 'within_limit' },
      },
    },
  });
  const activeRaw = JSON.parse(activeSnapshot.rawResponse);
  assert.equal(activeRaw.subscription_plan, 'claude_pro');
  assert.equal('session_key' in activeRaw, false);
  assert.equal(activeSnapshot.rawResponse.includes('sk-ant-sid01'), false);

  const expiredSnapshot = claude2ApiAccountToQuotaSnapshot({
    email: 'claude-user@example.com',
    session_key: 'sk-ant-sid01-SECRET_VALUE_MUST_NOT_LEAK',
    subscription_plan: 'claude_max',
    status: 'expired',
  });
  const expiredRaw = JSON.parse(expiredSnapshot.rawResponse);
  assert.equal(expiredSnapshot.authRequired, true);
  assert.equal(expiredRaw.subscription_plan, 'claude_max');
  assert.equal('session_key' in expiredRaw, false);
});

test('AppDatabase.importAllData supports claude quota accounts in backups', async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'anca-claude-backup-'));
  const dbPath = path.join(tempDir, 'database.sqlite');
  const noopStorage = {
    isAvailable: () => false,
    isEncrypted: () => false,
    encrypt: (value) => value ?? null,
    decrypt: (value) => value ?? null,
  };
  const database = new AppDatabase(dbPath, undefined, noopStorage);
  try {
    await database.init();
    const restored = database.importAllData({
      version: 2,
      bank_cards: [],
      chatgpt_accounts: [],
      antigravity_accounts: [],
      quota_accounts: [
        {
          id: 1,
          provider: 'claude',
          name: 'claude-backup@example.com',
          api_key: null,
          cookie: null,
          endpoint: null,
          workspace_id: null,
          omni_connection_id: null,
          note: 'Gói: claude_pro (Claude2API)',
          last_checked_at: 1700000000000,
          last_status: 'OK',
          quota_data: JSON.stringify({ checkedAt: 1700000000000, status: 'OK' }),
          created_at: 1700000000000,
          updated_at: 1700000000000,
        },
      ],
      activity_logs: [],
    });
    assert.equal(restored.count, 1);
    const claudeAccounts = database.getQuotaAccounts('claude');
    assert.equal(claudeAccounts.length, 1);
    assert.equal(claudeAccounts[0].name, 'claude-backup@example.com');
  } finally {
    database.db?.close?.();
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});
