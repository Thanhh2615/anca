import { Database } from 'sql.js';
import { ActivityLog, DashboardSummary } from '../../shared/types';
import { isCardExpired } from '../../shared/card-expiry';
import { ReadModelContext } from './context';

export interface ExpiringTrialAccount {
  id: number;
  email: string;
  daysLeft: number;
  trial_end_date: string;
  plan?: string | null;
  type: 'chatgpt' | 'antigravity';
}

export function readActivityLogs(db: Database | null, limit = 100): ActivityLog[] {
  if (!db) return [];
  const stmt = db.prepare(
    `SELECT id, action_type, entity_type, entity_id, description, details_json, created_at
     FROM activity_logs ORDER BY id DESC LIMIT ?`
  );
  stmt.bind([limit]);
  const results: ActivityLog[] = [];
  while (stmt.step()) {
    const row = stmt.getAsObject() as any;
    results.push(row);
  }
  stmt.free();
  return results;
}

export function readDashboardSummary(context: ReadModelContext): DashboardSummary {
  const db = context.getDb();
  if (!db) {
    return {
      chatgptTotal: 0,
      chatgptActive: 0,
      chatgptExpiringSoon: 0,
      chatgptExpired: 0,
      chatgptEmailChanged: 0,
      antigravityTotal: 0,
      cardsTotal: 0,
      cardsActive: 0,
    };
  }

  const today = new Date().toISOString().split('T')[0];
  const threeDaysLater = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString().split('T')[0];

  const execOne = (sql: string, params: any[] = []): number => {
    const stmt = db.prepare(sql);
    stmt.bind(params);
    let val = 0;
    if (stmt.step()) {
      val = Number(Object.values(stmt.getAsObject())[0]) || 0;
    }
    stmt.free();
    return val;
  };

  const chatgptScope = 'deleted_at IS NULL AND COALESCE(is_archived, 0) = 0';
  const antigravityScope = chatgptScope;
  const chatgptTotal = execOne(`SELECT COUNT(*) FROM chatgpt_accounts WHERE ${chatgptScope}`);
  const chatgptActive = execOne(`SELECT COUNT(*) FROM chatgpt_accounts WHERE ${chatgptScope} AND status = 'ACTIVE'`);
  const chatgptExpiringSoon = execOne(
    `SELECT COUNT(*) FROM chatgpt_accounts WHERE ${chatgptScope} AND status = 'ACTIVE' AND trial_end_date IS NOT NULL AND trial_end_date != '' AND trial_end_date >= ? AND trial_end_date <= ?`,
    [today, threeDaysLater]
  );
  const chatgptExpired = execOne(
    `SELECT COUNT(*) FROM chatgpt_accounts WHERE ${chatgptScope} AND (status = 'EXPIRED' OR (status = 'ACTIVE' AND trial_end_date IS NOT NULL AND trial_end_date != '' AND trial_end_date < ?))`,
    [today]
  );
  const chatgptEmailChanged = execOne(`SELECT COUNT(*) FROM chatgpt_accounts WHERE ${chatgptScope} AND is_email_changed = 1`);
  const antigravityTotal = execOne(`SELECT COUNT(*) FROM antigravity_accounts WHERE ${antigravityScope}`);
  const cardsTotal = execOne('SELECT COUNT(*) FROM bank_cards');
  const cardsActive = context.getCards({ status: 'ACTIVE' }).filter((card) => !isCardExpired(card.expiry_month_year)).length;

  // Thẻ được gán gần nhất
  let mostRecentCard: DashboardSummary['mostRecentCard'] = null;
  const recentCardStmt = db.prepare(
    `SELECT alias, bank_name, card_last4, last_used_at
     FROM bank_cards
     WHERE last_used_at IS NOT NULL
     ORDER BY last_used_at DESC LIMIT 1`
  );
  if (recentCardStmt.step()) {
    const r = recentCardStmt.getAsObject() as any;
    const nowMs = Date.now();
    const usedMs = new Date(r.last_used_at).getTime();
    const daysAgo = Math.max(0, Math.floor((nowMs - usedMs) / 86400000));
    const daysAgoText = daysAgo === 0 ? 'Hôm nay' : daysAgo === 1 ? 'Hôm qua' : `${daysAgo} ngày trước`;
    mostRecentCard = {
      alias: r.alias,
      bank_name: r.bank_name || null,
      card_last4: r.card_last4,
      last_used_at: r.last_used_at,
      daysAgo,
      daysAgoText,
    };
  }
  recentCardStmt.free();

  // Thống kê đồng bộ OmniRoute vs Nhập tay
  const chatgptSynced = execOne(`SELECT COUNT(*) FROM chatgpt_accounts WHERE ${chatgptScope} AND source IN ('OMNIROUTE','COCKPIT','OMNIROUTE_COCKPIT')`);
  const chatgptManual = Math.max(0, chatgptTotal - chatgptSynced);
  const antigravitySynced = execOne(`SELECT COUNT(*) FROM antigravity_accounts WHERE ${antigravityScope} AND source IN ('OMNIROUTE','COCKPIT','OMNIROUTE_COCKPIT')`);
  const antigravityManual = Math.max(0, antigravityTotal - antigravitySynced);

  // Thống kê phân bố gói ChatGPT
  const cgtFree = execOne(`SELECT COUNT(*) FROM chatgpt_accounts WHERE ${chatgptScope} AND (plan = 'Free' OR plan IS NULL OR plan = '')`);
  const cgtPlus = execOne(`SELECT COUNT(*) FROM chatgpt_accounts WHERE ${chatgptScope} AND LOWER(plan) LIKE '%plus%'`);
  const cgtTeam = execOne(`SELECT COUNT(*) FROM chatgpt_accounts WHERE ${chatgptScope} AND LOWER(plan) LIKE '%team%'`);
  const cgtPro = execOne(`SELECT COUNT(*) FROM chatgpt_accounts WHERE ${chatgptScope} AND LOWER(plan) LIKE '%pro%'`);
  const cgtEnterprise = execOne(`SELECT COUNT(*) FROM chatgpt_accounts WHERE ${chatgptScope} AND LOWER(plan) LIKE '%enterprise%'`);
  const cgtOther = Math.max(0, chatgptTotal - (cgtFree + cgtPlus + cgtTeam + cgtPro + cgtEnterprise));

  // Trạng thái ALIVE / DIE
  const chatgptAlive = execOne(`SELECT COUNT(*) FROM chatgpt_accounts WHERE ${chatgptScope} AND check_status = 'ALIVE'`);
  const chatgptDie = execOne(`SELECT COUNT(*) FROM chatgpt_accounts WHERE ${chatgptScope} AND check_status = 'DIE'`);
  const antigravityAlive = execOne(`SELECT COUNT(*) FROM antigravity_accounts WHERE ${antigravityScope} AND check_status = 'ALIVE'`);
  const antigravityDie = execOne(`SELECT COUNT(*) FROM antigravity_accounts WHERE ${antigravityScope} AND check_status = 'DIE'`);
  const accountsAlive = chatgptAlive + antigravityAlive;
  const accountsDie = chatgptDie + antigravityDie;

  return {
    chatgptTotal,
    chatgptActive,
    chatgptExpiringSoon,
    chatgptExpired,
    chatgptEmailChanged,
    antigravityTotal,
    cardsTotal,
    cardsActive,
    mostRecentCard,
    chatgptSynced,
    chatgptManual,
    antigravitySynced,
    antigravityManual,
    chatgptPlans: {
      FREE: cgtFree,
      PLUS: cgtPlus,
      TEAM: cgtTeam,
      PRO: cgtPro,
      ENTERPRISE: cgtEnterprise,
      OTHER: cgtOther,
    },
    accountsAlive,
    accountsDie,
    chatgptAlive,
    chatgptDie,
    antigravityAlive,
    antigravityDie,
  };
}

export function readExpiringTrialAccounts(context: ReadModelContext): ExpiringTrialAccount[] {
  if (!context.getDb()) return [];
  const accounts = context.getChatGPTAccounts({ status: 'ACTIVE', archived: false });
  const now = new Date();
  const todayStr = now.toISOString().split('T')[0];
  const todayMs = new Date(todayStr).getTime();

  const results: ExpiringTrialAccount[] = [];

  for (const acc of accounts) {
    if (!acc.trial_end_date) continue;
    const endMs = new Date(acc.trial_end_date).getTime();
    const diffDays = Math.round((endMs - todayMs) / (1000 * 60 * 60 * 24));

    // Kiểm tra các mốc: <= 7 ngày (kể cả quá hạn)
    if (diffDays <= 7) {
      results.push({
        id: acc.id,
        email: acc.current_email,
        daysLeft: diffDays,
        trial_end_date: acc.trial_end_date,
        plan: acc.plan,
        type: 'chatgpt',
      });
    }
  }

  // Antigravity có trial_end_date
  const agyAccounts = context.getAntigravityAccounts({ archived: false });
  for (const ag of agyAccounts) {
    if (!ag.trial_end_date) continue;
    const endMs = new Date(ag.trial_end_date).getTime();
    const diffDays = Math.round((endMs - todayMs) / (1000 * 60 * 60 * 24));
    if (diffDays <= 7) {
      results.push({
        id: ag.id,
        email: ag.google_email,
        daysLeft: diffDays,
        trial_end_date: ag.trial_end_date,
        plan: ag.quota_plan,
        type: 'antigravity',
      });
    }
  }

  return results;
}
