import * as fs from 'fs';
import { z } from 'zod';

function readLocalDate(date = new Date()): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

export class DailyAccountSyncService {
  private timer: ReturnType<typeof setTimeout> | undefined;
  private disposed = false;
  private lastAttemptDate: string | null = null;

  constructor(
    private readonly filePath: string,
    private readonly synchronizeAccounts: () => Promise<unknown>,
    private readonly onError: (error: unknown) => void,
  ) {
    if (fs.existsSync(filePath)) {
      try {
        const saved = z.object({ lastAttemptDate: z.iso.date() }).parse(JSON.parse(fs.readFileSync(filePath, 'utf8')));
        this.lastAttemptDate = saved.lastAttemptDate;
      } catch (error: unknown) { onError(error); }
    }
    const overdue = this.lastAttemptDate !== null && this.lastAttemptDate < readLocalDate();
    this.schedule(overdue);
  }

  dispose(): void {
    this.disposed = true;
    clearTimeout(this.timer);
    this.timer = undefined;
  }

  private schedule(overdue = false): void {
    if (this.disposed) return;
    const now = new Date();
    const midnight = new Date(now);
    midnight.setHours(24, 0, 0, 0);
    this.timer = setTimeout(() => { void this.runScheduledSync(); }, overdue ? 0 : midnight.getTime() - now.getTime());
    this.timer.unref();
  }

  private async runScheduledSync(): Promise<void> {
    if (this.disposed) return;
    const today = readLocalDate();
    try {
      if (this.lastAttemptDate !== null && this.lastAttemptDate >= today) return;
      // Persist the attempt before work so restarting cannot retry the same automatic batch today.
      fs.writeFileSync(`${this.filePath}.tmp`, JSON.stringify({ lastAttemptDate: today }), 'utf8');
      fs.renameSync(`${this.filePath}.tmp`, this.filePath);
      this.lastAttemptDate = today;
      await this.synchronizeAccounts();
    } catch (error: unknown) { this.onError(error); }
    finally { this.schedule(); }
  }
}
