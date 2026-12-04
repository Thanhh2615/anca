const prefix = 'test-safe-storage:v1:';

module.exports = {
  isEncrypted: (value) => value.startsWith(prefix),
  encrypt: (value) => value === null || value === '' || value.startsWith(prefix)
    ? value
    : `${prefix}${Buffer.from(value, 'utf8').toString('base64')}`,
  decrypt: (value) => value === null || value === '' || !value.startsWith(prefix)
    ? value
    : Buffer.from(value.slice(prefix.length), 'base64').toString('utf8'),
};
