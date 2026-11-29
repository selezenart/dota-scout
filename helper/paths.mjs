// Where the helper keeps its sign-in token, settings and log: one per-user folder, the same
// for the single-file build and for runs from the repository.
import {access, chmod, mkdir, readFile, unlink, writeFile} from 'node:fs/promises';
import {homedir} from 'node:os';
import {posix, win32} from 'node:path';

export const FILES = Object.freeze({
  token: 'bot-login-token.txt',
  account: 'bot-account.json',
  steamKey: 'steam-key.txt',
  log: 'helper.log',
  setupToken: 'setup-token.txt',
});
const PRIVATE = new Set([FILES.token, FILES.account, FILES.log, FILES.setupToken, FILES.steamKey]);
const pathFor = platform => (platform === 'win32' ? win32 : posix);

export function dataDir({platform = process.platform, env = process.env, home = homedir()} = {}) {
  if (env.CAPTAINS_HELPER_DATA) return env.CAPTAINS_HELPER_DATA;
  const {join} = pathFor(platform);
  if (platform === 'win32') return join(env.APPDATA || join(home, 'AppData', 'Roaming'), 'CaptainsHelper');
  if (platform === 'darwin') return join(home, 'Library', 'Application Support', 'CaptainsHelper');
  return join(env.XDG_CONFIG_HOME || join(home, '.config'), 'captains-helper');
}

export function installDir({platform = process.platform, env = process.env, home = homedir()} = {}) {
  const {join} = pathFor(platform);
  if (platform === 'win32') return join(env.LOCALAPPDATA || join(home, 'AppData', 'Local'), 'CaptainsHelper');
  return join(home, '.captains-helper');
}

export function dataFile(dir, name) {
  if (!Object.hasOwn(FILES, name)) throw new Error(`Unknown helper file: ${name}`);
  return pathFor(process.platform).join(dir, FILES[name]);
}

const exists = path => access(path).then(() => true, () => false);

// Creates the folder (private) and MOVES a token or key that older versions kept next to the scripts,
// so signing out or deleting the key is not undone at the next start.
export async function prepareDataDir({dir, legacyDir, log}) {
  try {
    await mkdir(dir, {recursive: true, mode: 0o700});
  } catch {
    log(`Could not create the helper data folder ${dir}. Sign-in and settings will not be saved.`);
    return {ok: false, migrated: []};
  }
  const migrated = [];
  if (!legacyDir) return {ok: true, migrated};
  const {join} = pathFor(process.platform);
  for (const name of [FILES.token, FILES.steamKey]) {
    const from = join(legacyDir, name), to = join(dir, name);
    if (await exists(to) || !(await exists(from))) continue;
    try {
      // 'wx': never overwrite; mode 0600 from the start so there is no loose-permission window.
      await writeFile(to, await readFile(from), {flag: 'wx', mode: 0o600});
      if (PRIVATE.has(name)) await chmod(to, 0o600);
      migrated.push(name);
    } catch {
      log(`Could not copy ${name} into ${dir}.`);
      continue;
    }
    try {
      await unlink(from);
    } catch {
      log(`Delete ${from} yourself; it is now kept in ${dir}.`);
    }
  }
  return {ok: true, migrated};
}
