import * as fs from 'fs';
import { z } from 'zod';

export const quotaAutoRefreshIntervalSchema = z.union([
  z.literal(0), z.literal(30), z.literal(60), z.literal(120), z.literal(300),
]);

export class QuotaPollingService {
  private intervalSeconds = 60;
  private hasSavedInterval = false;
  private timer: ReturnType<typeof setInterval> | undefined;
  private running = false;
  private disposed = false;

  constructor(
    private readonly filePath: string,
    private readonly checkAccounts: () => Promise<unknown>,
    private readonly onError: (error: unknown) => void,
  ) {
    if (fs.existsSync(filePath)) {
      try {
        const saved = z.object({ intervalSeconds: quotaAutoRefreshIntervalSchema }).parse(JSON.parse(fs.readFileSync(filePath, 'utf8')));
        this.intervalSeconds = saved.intervalSeconds;
        this.hasSavedInterval = true;
      } catch (error) { onError(error); }
    }
    if (this.hasSavedInterval) this.schedule();
  }

  getInterval(legacyInterval?: number): number {
    // Migrate the renderer preference once; later renderer reloads cannot reset the schedule.
    if (!this.hasSavedInterval && legacyInterval !== undefined) return this.setInterval(legacyInterval);
    return this.intervalSeconds;
  }

  setInterval(seconds: number): number {
    const validated = quotaAutoRefreshIntervalSchema.parse(seconds);
    fs.writeFileSync(this.filePath, JSON.stringify({ intervalSeconds: validated }), 'utf8');
    this.hasSavedInterval = true;
    this.disposed = false;
    if (validated === this.intervalSeconds && (validated === 0 || this.timer !== undefined)) return validated;
    this.intervalSeconds = validated;
    this.schedule();
    return validated;
  }

  dispose(): void {
    this.disposed = true;
    if (this.timer === undefined) return;
    clearInterval(this.timer);
    this.timer = undefined;
  }

  private schedule(): void {
    if (this.timer !== undefined) {
      clearInterval(this.timer);
      this.timer = undefined;
    }
    if (this.disposed || this.intervalSeconds === 0) return;
    this.timer = setInterval(() => { void this.runCheck(); }, this.intervalSeconds * 1000);
  }

  private async runCheck(): Promise<void> {
    if (this.disposed || this.running) return;
    this.running = true;
    try { await this.checkAccounts(); }
    catch (error) { if (!this.disposed) this.onError(error); }
    finally { this.running = false; }
  }
}
