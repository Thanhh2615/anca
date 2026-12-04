const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const root = path.join(os.homedir(), '.omniroute', 'call_logs');
const limit = 300;
const files = [];

function walk(directory) {
  let entries;
  try { entries = fs.readdirSync(directory, { withFileTypes: true }); }
  catch { return; }
  for (const entry of entries) {
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) walk(file);
    else if (entry.isFile() && entry.name.endsWith('.json')) {
      try { files.push({ file, mtime: fs.statSync(file).mtimeMs }); }
      catch {}
    }
  }
}

function percentile(sorted, fraction) {
  const position = (sorted.length - 1) * fraction;
  const lower = Math.floor(position);
  const upper = Math.min(lower + 1, sorted.length - 1);
  return sorted[lower] + (sorted[upper] - sorted[lower]) * (position - lower);
}

walk(root);
files.sort((a, b) => b.mtime - a.mtime);
const counts = { parsed: 0, malformed: 0, outputTiming: 0, successful2xx: 0, non2xx: 0, positiveOutput: 0, positiveDuration: 0, estimatedMarked: 0, included: 0, excludedNonChat: 0, excludedNoOutput: 0, excludedDuration: 0 };
const status = {};
const byModel = new Map();

for (const { file } of files.slice(0, limit)) {
  let data;
  try { data = JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch { counts.malformed += 1; continue; }
  counts.parsed += 1;
  const summary = data?.summary ?? {};
  if (Object.prototype.hasOwnProperty.call(summary, 'outputTiming')) counts.outputTiming += 1;
  const code = summary.status;
  status[String(code)] = (status[String(code)] ?? 0) + 1;
  if (typeof code !== 'number' || !Number.isInteger(code) || code < 200 || code >= 300) {
    counts.non2xx += 1;
    continue;
  }
  counts.successful2xx += 1;
  const pathName = summary.path;
  if (pathName !== '/v1/chat/completions') {
    counts.excludedNonChat += 1;
    continue;
  }
  const tokens = summary.tokens?.out;
  const duration = summary.duration;
  const usage = summary.usage ?? data?.usage ?? {};
  const estimated = usage.estimated === true
    || usage._omniroute?.usageEstimated === true
    || data?.responseBody?._omniroute?.usageEstimated === true;
  if (estimated) {
    counts.estimatedMarked += 1;
    continue;
  }
  if (typeof tokens !== 'number' || !Number.isInteger(tokens) || tokens <= 0) {
    counts.excludedNoOutput += 1;
    continue;
  }
  counts.positiveOutput += 1;
  if (typeof duration !== 'number' || !Number.isFinite(duration) || duration <= 0) {
    counts.excludedDuration += 1;
    continue;
  }
  counts.positiveDuration += 1;
  const model = String(summary.model || summary.requestedModel || 'UNKNOWN');
  if (!byModel.has(model)) byModel.set(model, []);
  byModel.get(model).push(tokens * 1000 / duration);
  counts.included += 1;
}

const models = [...byModel.entries()].map(([model, rates]) => {
  const sorted = rates.slice().sort((a, b) => a - b);
  const median = (a) => a.length % 2 ? a[(a.length - 1) / 2] : (a[a.length / 2 - 1] + a[a.length / 2]) / 2;
  return {
    model_alias: model,
    n: rates.length,
    median_tps: Number(median(sorted).toFixed(2)),
    p10_tps: Number(percentile(sorted, 0.1).toFixed(2)),
    p90_tps: Number(percentile(sorted, 0.9).toFixed(2)),
  };
}).sort((a, b) => b.n - a.n || a.model_alias.localeCompare(b.model_alias));

process.stdout.write(`${JSON.stringify({ logs_dir_exists: fs.existsSync(root), total_files: files.length, window: Math.min(limit, files.length), selection: 'newest by file mtime', formula: 'summary.tokens.out * 1000 / summary.duration', unit: 'log-derived end-to-end request-average output tokens/s', counts, status_distribution: status, models }, null, 2)}\n`);
