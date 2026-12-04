import { parentPort, workerData } from 'node:worker_threads';
import { z } from 'zod';
import { calculateTokenUsageStats } from './token-stats-calculation';

const input = z.object({ home: z.string(), now: z.number() }).parse(workerData);
void calculateTokenUsageStats(input.home, new Date(input.now)).then(summary => {
  parentPort?.postMessage(summary);
  parentPort?.close();
}).catch(() => {
  process.exitCode = 1;
  parentPort?.close();
});
