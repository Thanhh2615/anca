const fs = require('fs');
const path = require('path');
const target = path.join(__dirname, '../dist-electron/package.json');
fs.writeFileSync(target, JSON.stringify({ type: 'commonjs' }, null, 2));
