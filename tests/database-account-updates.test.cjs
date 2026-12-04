const { test } = require('node:test');
const assert = require('node:assert/strict');

test('appendDefinedAssignment only skips undefined and keeps literal SQL order', () => {
  const { appendDefinedAssignment } = require('../.test-build/main/database/account-update.js');

  const fields = [];
  const values = [];
  appendDefinedAssignment(fields, values, 'a = ?', undefined);
  appendDefinedAssignment(fields, values, 'b = ?', null);
  appendDefinedAssignment(fields, values, 'c = ?', false);
  appendDefinedAssignment(fields, values, 'd = ?', 0);
  appendDefinedAssignment(fields, values, 'e = ?', '');
  appendDefinedAssignment(fields, values, 'f = ?', 'value');

  assert.deepEqual(fields, ['b = ?', 'c = ?', 'd = ?', 'e = ?', 'f = ?']);
  assert.deepEqual(values, [null, false, 0, '', 'value']);
});
