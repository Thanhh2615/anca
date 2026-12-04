const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const output = path.join(root, '.test-build');
const compile = spawnSync(process.execPath, [path.join(root, 'node_modules/typescript/bin/tsc'), '-p', 'tsconfig.tests.json'], { cwd: root, stdio: 'inherit' });
const runTests = () => {
  if (compile.status !== 0) return compile.status || 1;
  fs.writeFileSync(path.join(output, 'package.json'), '{"type":"commonjs"}');
  return spawnSync(process.execPath, ['--test', ...fs.readdirSync(path.join(root, 'tests')).filter((name) => name.endsWith('.test.cjs')).map((name) => path.join(root, 'tests', name))], { cwd: root, stdio: 'inherit' }).status ?? 1;
};
try { process.exitCode = runTests(); }
finally {
  if (path.dirname(output) !== root || path.basename(output) !== '.test-build') throw new Error('Invalid test output directory');
  fs.rmSync(output, { recursive: true, force: true });
}
