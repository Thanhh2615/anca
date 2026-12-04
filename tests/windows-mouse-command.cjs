const { spawn } = require('node:child_process');

module.exports = async (window, command) => {
  const handle = window.getNativeWindowHandle();
  const nativeHandle = handle.length === 8 ? handle.readBigUInt64LE().toString() : handle.readUInt32LE().toString();
  // WM_APPCOMMAND with FAPPCOMMAND_MOUSE is the Windows side-button command.
  const commandValue = (command === 'back' ? 1 : 2) + 0x8000;
  const messageValue = commandValue * 65536;
  const script = `Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices; public static class MouseCommand { [DllImport("user32.dll")] public static extern IntPtr SendMessage(IntPtr hwnd, uint msg, IntPtr wparam, IntPtr lparam); }'; [MouseCommand]::SendMessage([IntPtr]${nativeHandle}, 793, [IntPtr]${nativeHandle}, [IntPtr]${messageValue}) | Out-Null`;
  await new Promise((resolve, reject) => {
    const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
      windowsHide: true, timeout: 30000, stdio: ['ignore', 'ignore', 'pipe'],
    });
    const output = [];
    child.stderr.on('data', chunk => output.push(chunk));
    child.on('error', reject);
    child.on('close', code => code === 0 ? resolve() : reject(new Error(Buffer.concat(output).toString() || `Windows mouse command failed (exit ${code})`)));
  });
};
