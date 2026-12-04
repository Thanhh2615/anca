import { app, Notification, shell } from 'electron';
import type { AppDatabase } from './database';
import type { QuotaAccount } from '../shared/types';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { z } from 'zod';

const quotaNumber = z.union([z.number(), z.string().trim().min(1)]).transform(Number).pipe(z.number().finite().nonnegative());
const hourlySnapshotSchema = z.object({
  status: z.enum(['OK', 'EXHAUSTED']), checkedAt: quotaNumber,
  authRequired: z.literal(false).optional(),
  fiveHour: z.object({ used: quotaNumber, cap: quotaNumber.pipe(z.number().positive()), resetAt: quotaNumber.nullable().optional() }),
});
const alertStateSchema = z.object({
  key: z.string().max(80),
  resetAt: z.number().finite().nullable(),
  threshold: z.number().int().min(10).max(100),
  lastRemaining: z.number().finite().min(0).max(100).optional(),
});
type QuotaAlertState = z.infer<typeof alertStateSchema>;
const providerLabels = { codex: 'ChatGPT Codex', opencode: 'OpenCode', commandcode: 'Command Code', claude: 'Claude (Claude2Api)' };

export function registerWindowsNotificationIdentity(): void {
  if (process.platform !== 'win32') return;
  try {
    const directory = path.join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs');
    const shortcut = path.join(directory, 'Anca.lnk');
    fs.mkdirSync(directory, { recursive: true });
    const exists = fs.existsSync(shortcut);
    if (exists && shell.readShortcutLink(shortcut).target.toLowerCase() !== process.execPath.toLowerCase()) return;
    const saved = shell.writeShortcutLink(shortcut, exists ? 'update' : 'create', {
      target: process.execPath, args: app.isPackaged ? '' : `"${app.getAppPath()}"`,
      cwd: app.getAppPath(), description: 'Anca - Account & Bank Card', appUserModelId: 'Anca',
      icon: path.join(__dirname, '../../assets/anca.ico'), iconIndex: 0,
    });
    if (!saved) console.warn('[NotificationService] Windows notification shortcut could not be registered.');
  } catch { console.warn('[NotificationService] Windows notification identity could not be registered.'); }
}

export class NotificationService {
  private db: AppDatabase;
  private intervalId: NodeJS.Timeout | null = null;
  private startupTimer: NodeJS.Timeout | null = null;
  private readonly quotaAlertStates = new Map<string, QuotaAlertState>();
  private notifiedSet: Set<string> = new Set(); // Tránh spam nhiều lần trong 1 ngày
  private notifiedDieSet: Set<string> = new Set(); // Tránh spam cảnh báo DIE

  constructor(db: AppDatabase, private readonly quotaStatePath?: string) {
    this.db = db;
    if (!quotaStatePath || !fs.existsSync(quotaStatePath)) return;
    try {
      const states = z.array(alertStateSchema).max(5000).parse(JSON.parse(fs.readFileSync(quotaStatePath, 'utf8')));
      for (const state of states) this.quotaAlertStates.set(state.key, state);
    } catch { console.warn('[NotificationService] Quota alert state could not be loaded.'); }
  }

  public start(): void {
    this.stop();
    this.db.setDeadAccountListener((account, notify) => this.notifyDieAccounts([account], notify));
    this.db.setQuotaResultListener((accountId, serializedSnapshot, notify) => {
      const account = this.db.getQuotaAccountById(accountId);
      if (!account) return;
      try { this.notifyQuotaMilestone(account, JSON.parse(serializedSnapshot), notify); }
      catch { console.warn('[NotificationService] Quota notification could not be delivered.'); }
    });
    // Chạy kiểm tra ngay khi khởi động
    this.startupTimer = setTimeout(() => {
      this.checkExpiringTrials();
    }, 5000);

    // Chu kỳ quét mỗi 2 giờ (2 * 60 * 60 * 1000)
    this.intervalId = setInterval(() => {
      this.checkExpiringTrials();
    }, 2 * 60 * 60 * 1000);
  }

  public stop(): void {
    this.db.setDeadAccountListener(null);
    this.db.setQuotaResultListener(null);
    if (this.startupTimer) clearTimeout(this.startupTimer);
    this.startupTimer = null;
    if (this.intervalId) {
      clearInterval(this.intervalId);
      this.intervalId = null;
    }
  }

  public checkExpiringTrials(): { total: number; notified: number; supported: boolean } {
    const expiring = this.db.getExpiringTrialAccounts();
    const supported = Notification.isSupported();
    const summary = { total: expiring.length, notified: 0, supported };
    if (!supported) return summary;
    const today = new Date().toISOString().split('T')[0];

    for (const item of expiring) {
      // Key phân biệt để không thông báo lặp lại trong ngày cho cùng 1 mốc
      const key = `${today}-${item.type}-${item.id}-${item.daysLeft}`;
      if (this.notifiedSet.has(key)) {
        continue;
      }

      if (item.daysLeft > 0 && ![1, 3, 7].includes(item.daysLeft)) continue;
      const providerTag = item.type === 'antigravity' ? 'Antigravity' : 'ChatGPT Codex';
      const deadline = item.daysLeft < 0 ? `Trial đã quá hạn ${Math.abs(item.daysLeft)} ngày` : item.daysLeft === 0 ? 'Trial hết hạn hôm nay' : `Trial còn ${item.daysLeft} ngày`;
      const title = `${providerTag} · ${deadline}`;
      const body = `${item.email}\n${item.plan ? `Gói ${item.plan} · ` : ''}Hạn dùng: ${item.trial_end_date}\nMở Anca để xem và xử lý tài khoản.`;

      if (title) {
        this.notifiedSet.add(key);
        const notification = new Notification({
          title,
          body,
          icon: path.join(__dirname, '../../assets/anca.png'),
          silent: false,
        });
        notification.show();
        summary.notified += 1;
      }
    }
    return summary;
  }

  public notifyDieAccounts(
    dieAccounts: { email: string; provider: string; plan?: string | null; quota?: string | null; lastChecked?: string | null }[],
    showNotification = true
  ): void {
    if (!Notification.isSupported() || !dieAccounts || dieAccounts.length === 0) {
      return;
    }

    const today = new Date().toISOString().split('T')[0];

    for (const acc of dieAccounts) {
      const key = `${today}-die-${acc.provider}-${acc.email}`;
      if (this.notifiedDieSet.has(key)) {
        continue;
      }
      this.notifiedDieSet.add(key);
      if (!showNotification) continue;

      const provider = acc.provider === 'ChatGPT' || acc.provider === 'codex' ? 'ChatGPT Codex' : acc.provider;
      const planInfo = acc.plan || acc.quota;
      const notification = new Notification({
        title: `Tài khoản DEAD · ${provider}`,
        body: `${acc.email}\n${planInfo ? `Gói ${planInfo} · ` : ''}Trạng thái: không còn hoạt động\nMở Anca để xem kết quả kiểm tra.`,
        icon: path.join(__dirname, '../../assets/anca.png'),
        silent: false,
      });
      notification.show();
    }
  }

  private notifyQuotaMilestone(account: QuotaAccount, value: unknown, showNotification: boolean): void {
    if (!Notification.isSupported()) return;
    const parsed = hourlySnapshotSchema.safeParse(value);
    if (!parsed.success) return;
    const { checkedAt, fiveHour } = parsed.data;
    const now = Date.now();
    const key = `${account.provider}:${account.id}`;
    const previous = this.quotaAlertStates.get(key);
    const resetAt = fiveHour.resetAt ?? (previous?.resetAt && previous.resetAt > now ? previous.resetAt : null);
    if (checkedAt < now - 600000 || checkedAt > now + 60000 || resetAt !== null && resetAt <= now) return;
    if (previous?.resetAt && resetAt !== null && resetAt < previous.resetAt - 1000) return;

    const remaining = Math.max(0, Math.min(100, (fiveHour.cap - fiveHour.used) / fiveHour.cap * 100));
    const threshold = [10, 20, 30, 50, 70, 90].find(milestone => remaining <= milestone + 0.000001) ?? 100;

    const wasBelowFull = previous !== undefined && (
      (previous.lastRemaining !== undefined && previous.lastRemaining < 99.9) ||
      previous.threshold < 100
    );
    const isResetToFull = wasBelowFull && remaining >= 99.9;
    if (isResetToFull) {
      if (showNotification) {
        new Notification({
          title: 'Quota 5 giờ · Đã reset 100%',
          body: `${account.name}\nĐã reset về 100% · ${providerLabels[account.provider]}\n${resetAt ? `Reset tiếp theo: ${new Date(resetAt).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit' })}` : 'Chưa có lịch reset từ nhà cung cấp'}`,
          icon: path.join(__dirname, '../../assets/anca.png'),
          silent: false,
        }).show();
      }
      this.quotaAlertStates.set(key, { key, resetAt, threshold: 100, lastRemaining: remaining });
      this.saveQuotaAlertStates();
      return;
    }

    if (!previous) {
      this.quotaAlertStates.set(key, { key, resetAt, threshold, lastRemaining: remaining });
      this.saveQuotaAlertStates();
      return;
    }

    const isNewCycle = Boolean(previous.resetAt !== null && resetAt !== null && resetAt > previous.resetAt + 1000);
    const isUnchanged = previous.lastRemaining !== undefined && Math.abs(remaining - previous.lastRemaining) < 0.0001;

    if (isUnchanged) {
      this.quotaAlertStates.set(key, { key, resetAt, threshold: previous.threshold, lastRemaining: remaining });
      this.saveQuotaAlertStates();
      return;
    }

    const previousThreshold = (isNewCycle && !isUnchanged) ? 100 : previous.threshold;
    const isDropping = isNewCycle || (previous.lastRemaining !== undefined ? remaining < previous.lastRemaining - 0.0001 : threshold < previousThreshold);

    if (isDropping && threshold < previousThreshold && showNotification) {
      new Notification({
        title: `Quota 5 giờ · mốc ${threshold}%`,
        body: `${account.name}\nCòn ${remaining.toLocaleString('vi-VN', { maximumFractionDigits: 1 })}% · ${providerLabels[account.provider]}\n${resetAt ? `Reset: ${new Date(resetAt).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit' })}` : 'Chưa có lịch reset từ nhà cung cấp'}`,
        icon: path.join(__dirname, '../../assets/anca.png'),
        silent: false,
      }).show();
    }

    this.quotaAlertStates.set(key, { key, resetAt, threshold: Math.min(threshold, previousThreshold), lastRemaining: remaining });
    this.saveQuotaAlertStates();
  }

  private saveQuotaAlertStates(): void {
    if (!this.quotaStatePath) return;
    try {
      const states = [...this.quotaAlertStates.values()].slice(-5000);
      fs.writeFileSync(`${this.quotaStatePath}.tmp`, JSON.stringify(states), 'utf8');
      fs.renameSync(`${this.quotaStatePath}.tmp`, this.quotaStatePath);
    } catch { console.warn('[NotificationService] Quota alert state could not be saved.'); }
  }
}
