import fs from 'fs';
import path from 'path';
import { readTokenStatsSqlite } from './token-stats-sqlite';
import { TokenPeriodStats, TokenUsageStatsSummary } from '../shared/types';

interface PeriodBoundaries {
  today: { start: Date; end: Date; label: string };
}

export function computePeriodBoundaries(now = new Date()): PeriodBoundaries {
  const year = now.getFullYear();
  const month = now.getMonth();
  const date = now.getDate();
  return {
    today: {
      start: new Date(year, month, date),
      // Exclusive next LOCAL midnight also handles 23/25-hour DST days.
      end: new Date(year, month, date + 1),
      label: `Hôm nay (${date}/${month + 1})`,
    },
  };
}

function createEmptyPeriodStats(label: string): TokenPeriodStats {
  return {
    totalTokens: 0,
    inputTokens: 0,
    outputTokens: 0,
    callsCount: 0,
    periodLabel: label,
  };
}

async function queryStatsFromSqlite(boundaries: PeriodBoundaries, dbPath: string): Promise<TokenUsageStatsSummary> {
  const { start, end, label } = boundaries.today;
  try {
    const [calls, total, input, output] = await readTokenStatsSqlite(dbPath, `
      SELECT COUNT(*),
        COALESCE(SUM(COALESCE(tokens_in, 0) + COALESCE(tokens_out, 0)), 0),
        COALESCE(SUM(tokens_in), 0), COALESCE(SUM(tokens_out), 0)
      FROM call_logs
      WHERE LOWER(COALESCE(model, '')) != 'connection-test'
        AND LOWER(COALESCE(requested_model, '')) != 'connection-test'
        AND LOWER(COALESCE(model, '')) NOT LIKE 'model-sync%'
        AND LOWER(COALESCE(requested_model, '')) NOT LIKE 'model-sync%'
        AND timestamp >= ? AND timestamp < ?
    `, [start.toISOString(), end.toISOString()]);
    return { today: { totalTokens: total, inputTokens: input, outputTokens: output, callsCount: calls, periodLabel: label } };
  } catch {
    // Existing SQLite is authoritative; never substitute partial JSON history.
    return { today: createEmptyPeriodStats(label) };
  }
}

function getFallbackJsonStats(boundaries: PeriodBoundaries, home: string): TokenUsageStatsSummary {
  const logsDir = path.join(home, '.omniroute', 'call_logs');

  const summary: TokenUsageStatsSummary = {
    today: createEmptyPeriodStats(boundaries.today.label),
  };

  if (!fs.existsSync(logsDir)) return summary;

  try {
    const start = boundaries.today.start;
    const dayKey = `${start.getFullYear()}-${String(start.getMonth() + 1).padStart(2, '0')}-${String(start.getDate()).padStart(2, '0')}`;
    const dirPath = path.join(logsDir, dayKey);
    let files: string[] = [];
    try {
      files = fs.readdirSync(dirPath).filter((f) => f.endsWith('.json'));
    } catch {
      return summary;
    }

    for (const f of files) {
      try {
        const filePath = path.join(dirPath, f);
        const raw = fs.readFileSync(filePath, 'utf-8');
        const data = JSON.parse(raw);
        const summaryObj = data.summary || data;
        const model = (summaryObj.model || summaryObj.requestedModel || '').toLowerCase();
        if (model === 'connection-test' || model.startsWith('model-sync')) continue;

        const ts = summaryObj.timestamp || data.timestamp || data.createdAt;
        if (!ts) continue;
        const callTime = new Date(ts).getTime();
        if (isNaN(callTime)) continue;

        const inTok = Number(summaryObj.tokens?.in ?? data.tokens?.in ?? 0) || 0;
        const outTok = Number(summaryObj.tokens?.out ?? data.tokens?.out ?? 0) || 0;
        const total = inTok + outTok;

        if (callTime >= boundaries.today.start.getTime() && callTime < boundaries.today.end.getTime()) {
          summary.today.totalTokens += total;
          summary.today.inputTokens += inTok;
          summary.today.outputTokens += outTok;
          summary.today.callsCount += 1;
        }
      } catch {
        // Skip corrupted or unreadable call log entry
      }
    }
  } catch {
    // Ignore folder scan failures
  }

  return summary;
}

export async function calculateTokenUsageStats(home: string, now: Date): Promise<TokenUsageStatsSummary> {
  const boundaries = computePeriodBoundaries(now);
  const dbPath = path.join(home, '.omniroute', 'storage.sqlite');
  return fs.existsSync(dbPath) ? queryStatsFromSqlite(boundaries, dbPath) : getFallbackJsonStats(boundaries, home);
}
