import * as os from 'node:os';
import * as path from 'node:path';

export function resolveAppDataRoot(env: NodeJS.ProcessEnv = process.env, home: string = os.homedir()): string {
  const candidate = env.APPDATA;
  if (typeof candidate === 'string' && path.isAbsolute(candidate)) return candidate;
  return path.join(home, 'AppData', 'Roaming');
}
