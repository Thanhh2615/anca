const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

// Render the production component, including legacy cached USD snapshots.
require.extensions['.tsx'] = (module, filename) => {
  const result = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React, esModuleInterop: true },
  });
  module._compile(result.outputText, filename);
};
require.extensions['.ts'] = require.extensions['.tsx'];
const { MiniProgress } = require('../src/renderer/tabs/QuotaTab.tsx');
const renderQuota = (data, provider = 'opencode') => renderToStaticMarkup(
  React.createElement(MiniProgress, { data, provider, nowMs: 0 }),
).replace(/<[^>]+>/g, '');

test('OpenCode shows remaining and used percentages instead of a dollar balance', () => {
  const text = renderQuota({ used: 40.40484778, cap: 60, resetAt: 3600000 });
  assert.match(text, /Còn 32\.7%/);
  assert.match(text, /Đã dùng 67\.3%/);
  assert.match(text, /Reset sau/);
  assert.doesNotMatch(text, /\$/);
});

test('OpenCode does not round a partially used window up to 100 percent remaining', () => {
  const text = renderQuota({ used: 0.01851721, cap: 12 });
  assert.match(text, /Còn 99\.8%/);
  assert.match(text, /Đã dùng 0\.2%/);
});

test('non-OpenCode currency and percentage quotas keep their units', () => {
  assert.match(renderQuota({ used: 2, cap: 12 }, 'commandcode'), /\$10\.00/);
  const text = renderQuota({ used: 30, cap: 100, unit: 'percent' }, 'codex');
  assert.match(text, /70%/);
  assert.doesNotMatch(text, /\$/);
});
