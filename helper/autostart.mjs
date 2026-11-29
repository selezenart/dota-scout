// Start the helper automatically when you log in, without a terminal window.
//   npm run autostart-on      turn it on (and start it now)
//   npm run autostart-off     turn it off (and stop it)
//   npm run autostart-status  show whether it is on
// The helper then waits in the background and signs the bot in only while Dota is running.
import {execFile} from 'node:child_process';
import {access, chmod, mkdir, rm, writeFile} from 'node:fs/promises';
import {homedir} from 'node:os';
import {dirname, join, posix, win32} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {dataDir, dataFile} from './paths.mjs';

export const LABEL = 'com.captainsdraft.helper';
// Settings from the current environment that the background helper keeps. No secrets:
// the helper reads steam-key.txt and bot-login-token.txt itself.
const PASSED_ENV = ['HELPER_ALLOWED_ORIGINS', 'DOTA_CONSOLE_LOG', 'STEAM_PATH', 'DOTA_ACCOUNT_ID'];

const xml = value => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function launchTarget({sea, execPath, helperDir}) {
  const path = execPath.includes('\\') ? win32 : posix;
  if (sea) return {program: execPath, args: [], workDir: path.dirname(execPath)};
  return {program: execPath, args: [path.join(helperDir, 'server.mjs')], workDir: helperDir};
}

export function launchAgentPlist({program, args, workDir, logPath, env = {}}) {
  const environment = {...env, HELPER_AUTOSTART: '1'};
  const entries = Object.entries(environment).map(([name, value]) => `      <key>${xml(name)}</key><string>${xml(value)}</string>`).join('\n');
  const argv = [program, ...args].map(value => `      <string>${xml(value)}</string>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
  <dict>
    <key>Label</key><string>${LABEL}</string>
    <key>ProgramArguments</key>
    <array>
${argv}
    </array>
    <key>WorkingDirectory</key><string>${xml(workDir)}</string>
    <key>EnvironmentVariables</key>
    <dict>
${entries}
    </dict>
    <key>RunAtLoad</key><true/>
    <key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict>
    <key>ThrottleInterval</key><integer>60</integer>
    <key>ProcessType</key><string>Background</string>
    <key>StandardOutPath</key><string>${xml(logPath)}</string>
    <key>StandardErrorPath</key><string>${xml(logPath)}</string>
  </dict>
</plist>
`;
}

// VBScript in the Startup folder: runs the helper with no window, output appended to a log file.
export function windowsStartupScript({program, args, workDir, logPath, env = {}}) {
  const vbs = value => `"${String(value).replace(/"/g, '""')}"`;
  const environment = {...env, HELPER_AUTOSTART: '1'};
  const argv = [program, ...args].map(value => `"${value}"`).join(' ');
  const command = `cmd /c "${argv} >> "${logPath}" 2>&1"`;
  return [
    "' Captain's Draft Board helper: starts at sign-in without a window. Turn it off on the setup page, http://127.0.0.1:8765",
    'Set shell = CreateObject("WScript.Shell")',
    `shell.CurrentDirectory = ${vbs(workDir)}`,
    ...Object.entries(environment).map(([name, value]) => `shell.Environment("PROCESS")(${vbs(name)}) = ${vbs(value)}`),
    `shell.Run ${vbs(command)}, 0, False`,
    '',
  ].join('\r\n');
}


// macOS asks for permission before background programs read these folders, and may silently refuse.
export function protectedFolder(dir, home = homedir()) {
  const inside = folder => dir === folder || dir.startsWith(`${folder}/`);
  return ['Documents', 'Desktop', 'Downloads', join('Library', 'Mobile Documents')].map(name => join(home, name)).find(inside) || null;
}

// cmd expands %VAR% even inside quotes, and a line break would end a VBScript statement.
export function unsafeForWindows(value) {
  return /[%\r\n\0"]/.test(String(value));
}

const lastExit = text => text.match(/last exit code = (\S+)/)?.[1];

function run(command, args) {
  return new Promise(resolve => {
    execFile(command, args, {timeout: 15000, windowsHide: true}, (error, stdout, stderr) => resolve({ok: !error, stdout: String(stdout), stderr: String(stderr)}));
  });
}

const exists = path => access(path).then(() => true, () => false);

// The .desktop Exec line and sh both interpret these characters; refuse them instead of escaping.
export function unsafeForLinux(value) {
  return /['"$`%\\\0-\x1f]/.test(String(value));
}

const shellLine = ({program, args, logPath}) => `${[program, ...args].map(value => `"${value}"`).join(' ')} >> "${logPath}" 2>&1`;

export function linuxDesktopEntry({program, args, logPath}) {
  return [
    '[Desktop Entry]',
    'Type=Application',
    "Name=Captain's Draft Board helper",
    `Exec=env HELPER_AUTOSTART=1 sh -c '${shellLine({program, args, logPath})}'`,
    'NoDisplay=true',
    'X-GNOME-Autostart-enabled=true',
    '',
  ].join('\n');
}

export function autostartPaths({platform = process.platform, env = process.env, home = homedir(), dir = dataDir()} = {}) {
  const path = platform === 'win32' ? win32 : posix;
  const log = path.join(dir, 'helper.log');
  if (platform === 'darwin') return {entry: path.join(home, 'Library', 'LaunchAgents', `${LABEL}.plist`), log};
  if (platform === 'win32') return {entry: path.join(env.APPDATA || path.join(home, 'AppData', 'Roaming'), 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup', 'CaptainsDraftHelper.vbs'), log};
  return {entry: path.join(env.XDG_CONFIG_HOME || path.join(home, '.config'), 'autostart', 'captains-helper.desktop'), log};
}

async function isSea() {
  try { return (await import('node:sea')).isSea(); } catch { return false; }
}

async function withDefaults(deps = {}) {
  const dir = deps.dir ?? dataDir();
  const helperDir = deps.helperDir ?? dirname(fileURLToPath(import.meta.url));
  return {
    platform: deps.platform ?? process.platform,
    env: deps.env ?? process.env,
    home: deps.home ?? homedir(),
    dir, helperDir,
    sea: deps.sea ?? await isSea(),
    execPath: deps.execPath ?? process.execPath,
    run: deps.run ?? run,
    hasToken: deps.hasToken ?? (() => exists(dataFile(dir, 'token'))),
    hasSteamUser: deps.hasSteamUser ?? (() => exists(join(helperDir, 'node_modules', 'steam-user'))),
    startNow: deps.startNow ?? true,
    // Inside the launchd job itself (the setup page runs in the helper): never boot the job out from under it.
    inLaunchdJob: deps.inLaunchdJob ?? (deps.env ?? process.env).HELPER_AUTOSTART === '1',
  };
}

export async function autostartState(deps) {
  const d = await withDefaults(deps);
  return {supported: true, on: await exists(autostartPaths(d).entry), untested: d.platform === 'linux'};
}

export async function setAutostart(on, deps) {
  const d = await withDefaults(deps);
  const where = autostartPaths(d);
  if (!on) {
    await rm(where.entry, {force: true});
    if (d.platform === 'darwin') {
      if (d.inLaunchdJob) return {ok: true, message: 'The helper no longer starts at login. The running helper stops at your next log-out.'};
      await d.run('launchctl', ['bootout', `gui/${process.getuid()}/${LABEL}`]);
    }
    return {ok: true, message: d.platform === 'win32'
      ? 'The helper no longer starts at login. A helper that is already running stops at your next sign-out.'
      : 'The helper no longer starts at login.'};
  }
  if (!(await d.hasToken())) return {ok: false, message: 'Sign the bot in first.'};
  if (!d.sea && !(await d.hasSteamUser())) return {ok: false, message: 'Install the helper dependency first: npm ci --ignore-scripts in the helper folder.'};
  const target = launchTarget(d);
  const env = Object.fromEntries(PASSED_ENV.filter(name => d.env[name]).map(name => [name, d.env[name]]));
  if (Object.values(env).some(value => /[\0-\x1f]/.test(value))) return {ok: false, message: `Remove line breaks and control characters from these settings first: ${PASSED_ENV.join(', ')}.`};
  const values = [target.program, ...target.args, target.workDir, where.log, ...Object.values(env)];
  if (d.platform === 'win32' && values.some(unsafeForWindows)) return {ok: false, message: 'Autostart cannot use a folder or setting that contains %, quotes or line breaks. Move the helper to a simpler folder.'};
  if (d.platform === 'linux' && values.some(unsafeForLinux)) return {ok: false, message: 'Autostart cannot use a folder that contains quotes, $, %, backslashes or line breaks. Move the helper to a simpler folder.'};
  await mkdir(dirname(where.entry), {recursive: true});
  await mkdir(dirname(where.log), {recursive: true});
  // A fresh, private log (it lists lobby and match details).
  await writeFile(where.log, '', {mode: 0o600});
  await chmod(where.log, 0o600);
  if (d.platform === 'darwin') {
    const folder = protectedFolder(target.workDir, d.home);
    await writeFile(where.entry, launchAgentPlist({...target, logPath: where.log, env}), {mode: 0o600});
    // Inside the launchd job the job is already loaded; bootout would stop this very process.
    if (!d.inLaunchdJob) {
      const domain = `gui/${process.getuid()}`;
      await d.run('launchctl', ['bootout', `${domain}/${LABEL}`]);
      // With RunAtLoad this also starts a copy; if a helper already owns the port, that copy exits quietly.
      const loaded = await d.run('launchctl', ['bootstrap', domain, where.entry]);
      if (!loaded.ok) return {ok: false, message: `macOS did not accept the autostart entry: ${loaded.stderr.trim() || 'launchctl failed'}`};
    }
    return {ok: true, message: folder
      ? `The helper now starts when you log in. It is inside ${folder}, which macOS may block for background programs; move it to ~/.captains-helper if it does not start.`
      : 'The helper now starts when you log in.'};
  }
  if (d.platform === 'win32') {
    await writeFile(where.entry, windowsStartupScript({...target, logPath: where.log, env}));
    if (d.startNow) await d.run('wscript.exe', [where.entry]);
    return {ok: true, message: 'The helper now starts when you sign in to Windows.'};
  }
  await writeFile(where.entry, linuxDesktopEntry({...target, logPath: where.log}));
  if (d.startNow) await d.run('sh', ['-c', `HELPER_AUTOSTART=1 nohup ${shellLine({...target, logPath: where.log})} &`]);
  return {ok: true, message: 'The helper now starts when you log in to your desktop. Linux support is untested.'};
}

async function main() {
  const action = process.argv[2];
  if (action === 'status') {
    const state = await autostartState();
    console.log(`Autostart is ${state.on ? 'on' : 'off'}. Log: ${autostartPaths().log}`);
    return 0;
  }
  if (action !== 'on' && action !== 'off') {
    console.error('Usage: node autostart.mjs on|off|status');
    return 1;
  }
  const result = await setAutostart(action === 'on');
  (result.ok ? console.log : console.error)(result.message);
  return result.ok ? 0 : 1;
}

if (!globalThis.__CAPTAINS_HELPER_BUNDLE__ && process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().then(code => { process.exitCode = code; });
}
