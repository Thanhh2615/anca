const initSqlJs = require('sql.js');
const fs = require('fs');
const os = require('node:os');
const path = require('path');

function mapOmniTestStatus(testStatus) {
  if (!testStatus) return 'UNKNOWN';
  const s = testStatus.toLowerCase().trim();
  if (s === 'active' || s === 'success' || s === 'ok' || s === 'healthy') {
    return 'ALIVE';
  }
  if (s === 'banned' || s === 'deactivated' || s === 'terminated') {
    return 'DIE';
  }
  return 'UNKNOWN';
}

async function importOmniRoute() {
  const omniDbPath = path.join(
    process.env.USERPROFILE || process.env.HOME || os.homedir(),
    '.omniroute',
    'storage.sqlite'
  );

  console.log('=== TIẾN HÀNH IMPORT TÀI KHOẢN TỪ OMNIROUTE ===');
  console.log('Đường dẫn OmniRoute SQLite:', omniDbPath);

  if (!fs.existsSync(omniDbPath)) {
    console.error('Không tìm thấy file SQLite của OmniRoute:', omniDbPath);
    process.exit(1);
  }

  const SQL = await initSqlJs();

  // Đọc OmniRoute database
  const omniBuffer = fs.readFileSync(omniDbPath);
  const omniDb = new SQL.Database(omniBuffer);
  let rows = [];
  try {
    const query = `
      SELECT id, provider, email, name, display_name, test_status, provider_specific_data
      FROM provider_connections
    `;

    const results = omniDb.exec(query);
    if (!results || results.length === 0) {
      console.log('Không có dữ liệu trong provider_connections.');
      return;
    }

    const cols = results[0].columns;
    rows = results[0].values.map((v) =>
      Object.fromEntries(cols.map((c, i) => [c, v[i]]))
    );
  } finally {
    omniDb.close();
  }

  console.log(`Đã đọc ${rows.length} kết nối từ OmniRoute.`);

  // Tìm danh sách file database đích cần đồng bộ
  const targetPaths = [
    path.join(process.env.APPDATA || '', 'account-management', 'database.sqlite'),
    path.join(process.env.APPDATA || '', 'account-card-manager', 'database.sqlite'),
  ];

  const now = new Date().toISOString();
  const today = now.split('T')[0];
  const thirtyDaysLater = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString().split('T')[0];

  for (const targetPath of targetPaths) {
    if (!fs.existsSync(targetPath)) {
      console.log(`Bỏ qua đường dẫn không tồn tại: ${targetPath}`);
      continue;
    }

    console.log(`\n--- Đang nhập dữ liệu vào: ${targetPath} ---`);
    const appBuffer = fs.readFileSync(targetPath);
    const appDb = new SQL.Database(appBuffer);
    try {

    // Migration an toàn cho antigravity_accounts
    try {
      const tableInfo = appDb.exec("PRAGMA table_info(antigravity_accounts)");
      const columns = tableInfo[0]?.values.map((col) => col[1]) || [];
      if (!columns.includes('password')) {
        appDb.run("ALTER TABLE antigravity_accounts ADD COLUMN password TEXT");
      }
      if (!columns.includes('check_status')) {
        appDb.run("ALTER TABLE antigravity_accounts ADD COLUMN check_status TEXT DEFAULT 'UNKNOWN'");
      }
      if (!columns.includes('last_checked_at')) {
        appDb.run("ALTER TABLE antigravity_accounts ADD COLUMN last_checked_at TEXT");
      }
      if (!columns.includes('trial_end_date')) {
        appDb.run("ALTER TABLE antigravity_accounts ADD COLUMN trial_end_date TEXT");
      }
      if (!columns.includes('source')) {
        appDb.run("ALTER TABLE antigravity_accounts ADD COLUMN source TEXT NOT NULL DEFAULT 'MANUAL'");
      }
      if (!columns.includes('synced_at')) {
        appDb.run("ALTER TABLE antigravity_accounts ADD COLUMN synced_at TEXT");
      }
    } catch (migErr) {
      console.warn('Migration warning:', migErr.message);
    }

    // Migration an toàn cho chatgpt_accounts
    try {
      const info = appDb.exec("PRAGMA table_info(chatgpt_accounts)");
      const cols = info[0]?.values.map((c) => c[1]) || [];
      if (!cols.includes('plan')) {
        appDb.run("ALTER TABLE chatgpt_accounts ADD COLUMN plan TEXT");
      }
      if (!cols.includes('check_status')) {
        appDb.run("ALTER TABLE chatgpt_accounts ADD COLUMN check_status TEXT DEFAULT 'UNKNOWN'");
      }
      if (!cols.includes('last_checked_at')) {
        appDb.run("ALTER TABLE chatgpt_accounts ADD COLUMN last_checked_at TEXT");
      }
      if (!cols.includes('source')) {
        appDb.run("ALTER TABLE chatgpt_accounts ADD COLUMN source TEXT NOT NULL DEFAULT 'MANUAL'");
      }
      if (!cols.includes('synced_at')) {
        appDb.run("ALTER TABLE chatgpt_accounts ADD COLUMN synced_at TEXT");
      }
      if (!cols.includes('no_phone_update')) {
        appDb.run("ALTER TABLE chatgpt_accounts ADD COLUMN no_phone_update INTEGER NOT NULL DEFAULT 0");
      }
    } catch (migErr) {
      console.warn('Migration warning (chatgpt_accounts):', migErr.message);
    }

    let agyNew = 0;
    let agyUpdated = 0;
    let codexNew = 0;
    let codexUpdated = 0;

    for (const row of rows) {
      const prov = (row.provider || '').toLowerCase().trim();

      // Antigravity
      if (prov === 'antigravity' || prov === 'agy' || prov.includes('antigravity')) {
        const email = (row.email || row.name || row.display_name || '').trim();
        if (!email || !email.includes('@')) continue;

        const checkStatus = mapOmniTestStatus(row.test_status);

        let quotaPlan = 'FREE';
        if (row.provider_specific_data) {
          try {
            const parsed = JSON.parse(row.provider_specific_data);
            const str = `${parsed.tier || ''} ${parsed.plan || ''} ${parsed.subscriptionTier || ''}`.toLowerCase();
            if (str.includes('enterprise')) quotaPlan = 'ENTERPRISE';
            else if (str.includes('pro')) quotaPlan = 'PRO';
          } catch {}
        }
        if (quotaPlan === 'FREE' && row.display_name) {
          const dn = row.display_name.toLowerCase();
          if (dn.includes('enterprise')) quotaPlan = 'ENTERPRISE';
          else if (dn.includes('pro')) quotaPlan = 'PRO';
        }

        const checkStmt = appDb.prepare(
          'SELECT id, check_status, quota_plan, source FROM antigravity_accounts WHERE LOWER(google_email) = LOWER(?)'
        );
        checkStmt.bind([email]);
        let existingId = null;
        let existingSource = 'MANUAL';
        if (checkStmt.step()) {
          const rowObj = checkStmt.getAsObject();
          existingId = rowObj.id;
          existingSource = rowObj.source || 'MANUAL';
        }
        checkStmt.free();

        if (existingId) {
          if (checkStatus !== 'UNKNOWN') {
            appDb.run(
              `UPDATE antigravity_accounts
               SET check_status = ?, quota_plan = ?, source = 'OMNIROUTE', synced_at = ?, last_checked_at = ?, updated_at = ?
               WHERE id = ?`,
              [checkStatus, quotaPlan, now, now, now, existingId]
            );
          } else {
            appDb.run(
              `UPDATE antigravity_accounts
               SET quota_plan = ?, source = 'OMNIROUTE', synced_at = ?, updated_at = ?
               WHERE id = ?`,
              [quotaPlan, now, now, existingId]
            );
          }
          agyUpdated++;
          console.log(`  [AGY Cập nhật] ${email} -> Plan: ${quotaPlan}, Status: ${checkStatus}, Source: OMNIROUTE (trước: ${existingSource})`);
        } else {
          appDb.run(
            `INSERT INTO antigravity_accounts
             (google_email, phone_masked, verification_status, quota_plan, trial_end_date, check_status, last_checked_at, source, synced_at, notes, created_at, updated_at)
             VALUES (?, NULL, 'VERIFIED', ?, NULL, ?, ?, 'OMNIROUTE', ?, 'Import từ OmniRoute', ?, ?)`,
            [email, quotaPlan, checkStatus, checkStatus === 'ALIVE' ? now : null, now, now, now]
          );
          agyNew++;
          console.log(`  [AGY Thêm mới] ${email} -> Plan: ${quotaPlan}, Status: ${checkStatus}`);
        }
      }

      // Codex / OpenAI
      if (
        prov === 'codex' ||
        prov === 'openai' ||
        prov.includes('codex') ||
        (prov.includes('openai') && !prov.includes('compatible'))
      ) {
        const email = (row.email || row.display_name || row.name || '').trim();
        if (!email || !email.includes('@')) continue;

        let plan = null;
        if (row.provider_specific_data) {
          try {
            const parsed = JSON.parse(row.provider_specific_data);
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
            if (typeof raw === 'string' && raw.trim()) plan = raw.trim();
          } catch {}
        }
        if (!plan && (row.display_name || row.name)) {
          const lower = (row.display_name || row.name).toLowerCase();
          if (lower.includes('plus')) plan = 'Plus';
          else if (lower.includes('k12')) plan = 'K12';
          else if (lower.includes('team')) plan = 'Team';
          else if (lower.includes('pro')) plan = 'Pro';
          else if (lower.includes('enterprise')) plan = 'Enterprise';
        }
        if (plan) {
          const p = plan.toLowerCase();
          if (p === 'plus') plan = 'Plus';
          else if (p === 'k12') plan = 'K12';
          else if (p === 'pro') plan = 'Pro';
          else if (p === 'team') plan = 'Team';
          else if (p === 'enterprise') plan = 'Enterprise';
          else if (p === 'free') plan = 'Free';
        }

        const checkStatus = mapOmniTestStatus(row.test_status);

        const checkStmt = appDb.prepare(
          'SELECT id, source FROM chatgpt_accounts WHERE LOWER(original_email) = LOWER(?) OR LOWER(current_email) = LOWER(?)'
        );
        checkStmt.bind([email, email]);
        let existingId = null;
        let existingSource = 'MANUAL';
        if (checkStmt.step()) {
          const rowObj = checkStmt.getAsObject();
          existingId = rowObj.id;
          existingSource = rowObj.source || 'MANUAL';
        }
        checkStmt.free();

        if (existingId) {
          if (checkStatus !== 'UNKNOWN') {
            appDb.run(
              `UPDATE chatgpt_accounts
               SET status = 'ACTIVE', check_status = ?, plan = COALESCE(?, plan), source = 'OMNIROUTE', synced_at = ?, last_checked_at = ?, updated_at = ?
               WHERE id = ?`,
              [checkStatus, plan, now, now, now, existingId]
            );
          } else {
            appDb.run(
              `UPDATE chatgpt_accounts
               SET status = 'ACTIVE', plan = COALESCE(?, plan), source = 'OMNIROUTE', synced_at = ?, updated_at = ?
               WHERE id = ?`,
              [plan, now, now, existingId]
            );
          }
          codexUpdated++;
          console.log(`  [Codex Cập nhật] ${email} -> ACTIVE, Status: ${checkStatus}, Plan: ${plan || 'giữ nguyên'}, Source: OMNIROUTE (trước: ${existingSource})`);
        } else {
          appDb.run(
            `INSERT INTO chatgpt_accounts
             (original_email, current_email, password, two_factor_secret, is_email_changed, no_phone_update, trial_start_date, trial_end_date, status, check_status, last_checked_at, plan, source, synced_at, notes, created_at, updated_at)
             VALUES (?, ?, '', '', 0, 0, ?, ?, 'ACTIVE', ?, ?, ?, 'OMNIROUTE', ?, 'Import từ OmniRoute', ?, ?)`,
            [email, email, today, thirtyDaysLater, checkStatus, checkStatus === 'ALIVE' ? now : null, plan, now, now, now]
          );
          codexNew++;
          console.log(`  [Codex Thêm mới] ${email} -> Plan: ${plan || 'N/A'}, Status: ${checkStatus}`);
        }
      }
    }

    // Ghi nhật ký vào activity_logs
    try {
      appDb.run(
        `INSERT INTO activity_logs (action_type, entity_type, entity_id, description, details_json, created_at)
         VALUES (?, ?, NULL, ?, ?, ?)`,
        [
          'SYNC_OMNIROUTE',
          'SYSTEM',
          `Script import OmniRoute: +${agyNew} AGY (${agyUpdated} cập nhật), +${codexNew} Codex (${codexUpdated} cập nhật)`,
          JSON.stringify({ agyNew, agyUpdated, codexNew, codexUpdated }),
          now,
        ]
      );
    } catch (e) {
      console.warn('Lỗi ghi log:', e.message);
    }

      const exported = appDb.export();
      const tmpPath = `${targetPath}.tmp-${process.pid}`;
      try {
        fs.writeFileSync(tmpPath, Buffer.from(exported));
        fs.renameSync(tmpPath, targetPath);
      } catch (writeErr) {
        try { fs.rmSync(tmpPath, { force: true }); } catch {}
        throw writeErr;
      }
      console.log(`=> Đã lưu thành công ${targetPath}`);
      console.log(`   Tổng Antigravity: ${agyNew} mới, ${agyUpdated} cập nhật`);
      console.log(`   Tổng Codex: ${codexNew} mới, ${codexUpdated} cập nhật`);
    } finally {
      appDb.close();
    }
  }

  console.log('\n=== HOÀN TẤT NHẬP DỮ LIỆU TỪ OMNIROUTE ===');
}

importOmniRoute().catch((err) => {
  console.error('Lỗi khi thực thi script:', err);
  process.exit(1);
});
