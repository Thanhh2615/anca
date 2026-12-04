const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
test('OpenCode shows normalized / 100% without duplicating percentage ratio', () => {
  const source = fs.readFileSync('src/renderer/tabs/quota/QuotaViews.tsx', 'utf8');
  assert.ok(source.includes('/ {isOpenCode ? \'100%\' : capLabel}'), 'OpenCode must display normalized total');
  assert.ok(source.includes("!isOpenCode && data.unit !== 'percent'"), 'Only currency quotas show extra percentage');
});
