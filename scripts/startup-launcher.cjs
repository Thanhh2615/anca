delete process.env.ELECTRON_RUN_AS_NODE;
const { spawnSync, spawn } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');

const root = path.resolve(__dirname, '..');
const srcDir = path.join(root, 'src');
const distDir = path.join(root, 'dist');
const distElectronDir = path.join(root, 'dist-electron');
const distPhoneDir = path.join(root, 'dist-phone');

function getLatestMtime(dir) {
  let latest = 0;
  try {
    for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
      const fullPath = path.join(dir, item.name);
      if (item.isDirectory()) {
        latest = Math.max(latest, getLatestMtime(fullPath));
      } else if (item.isFile()) {
        latest = Math.max(latest, fs.statSync(fullPath).mtimeMs);
      }
    }
  } catch {}
  return latest;
}

function shouldBuild() {
  if (!fs.existsSync(distDir) || !fs.existsSync(distElectronDir)) return true;
  if (!fs.existsSync(path.join(distPhoneDir, 'index.html'))) return true;
  const srcLatest = getLatestMtime(srcDir);
  const distLatest = getLatestMtime(distDir);
  const distElectronLatest = getLatestMtime(distElectronDir);
  const distPhoneLatest = getLatestMtime(distPhoneDir);
  return srcLatest > distLatest || srcLatest > distElectronLatest || srcLatest > distPhoneLatest;
}

if (shouldBuild()) {
  try {
    const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
    spawnSync(npmCmd, ['run', 'build'], {
      cwd: root,
      stdio: 'ignore',
      timeout: 60000,
      windowsHide: true,
    });
  } catch {
    // In case build fails, continue to launch with existing build
  }
}

const launchEnv = { ...process.env };
delete launchEnv.ELECTRON_RUN_AS_NODE;
const electron = require('electron');
const child = spawn(electron, [root], {
  cwd: root,
  env: launchEnv,
  detached: true,
  stdio: 'ignore',
  windowsHide: false,
});
child.unref();
process.exit(0);
