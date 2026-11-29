// helper/cli.mjs
// Command-line parts of the helper: --version, --setup, --stop, --uninstall.
import {randomBytes} from 'node:crypto';
import {spawn} from 'node:child_process';
import {chmod, readFile, rm, unlink as removeFile, writeFile} from 'node:fs/promises';
import http from 'node:http';
import {unsafeForWindows} from './autostart.mjs';
import {dataFile} from './paths.mjs';

export function parseCommand(argv) {
  if (!argv.length) return 'run';
  return {'--setup': 'setup', '--version': 'version', '--stop': 'stop', '--uninstall': 'uninstall'}[argv[0]] || 'help';
}

export async function writeSetupToken(dir) {
  const token = randomBytes(32).toString('hex');
  const file = dataFile(dir, 'setupToken');
  await writeFile(file, token, {mode: 0o600});
  await chmod(file, 0o600);
  return token;
}

function postLocal(options, body) {
  return new Promise((resolve, reject) => {
    const req = http.request(options, res => { res.resume(); res.on('end', () => resolve({status: res.statusCode})); });
    req.setTimeout(5000, () => req.destroy(Object.assign(new Error('timeout'), {code: 'ETIMEDOUT'})));
    req.on('error', reject);
    req.end(body);
  });
}

const NOT_RUNNING = 'The helper is not running.';

export async function stopRunning({dir, port, request = postLocal}) {
  const token = (await readFile(dataFile(dir, 'setupToken'), 'utf8').catch(() => '')).trim();
  try {
    const res = await request({host: '127.0.0.1', port, method: 'POST', path: '/setup/stop', headers: {
      Host: `127.0.0.1:${port}`, Origin: `http://127.0.0.1:${port}`, 'Content-Type': 'application/json', 'X-Setup-Token': token,
    }}, '{}');
    return res.status === 200
      ? {stopped: true, message: 'The helper was stopped.'}
      : {stopped: false, message: 'A helper is running but did not accept the stop request. Close its window, or end it in your task manager.'};
  } catch (error) {
    return {stopped: false, message: error?.code === 'ECONNREFUSED' ? NOT_RUNNING : 'Could not reach the helper.'};
  }
}

export function spawnDetached(command, args) {
  // cmd.exe parses its own command line; Node's argument quoting would break the quoted path.
  const child = spawn(command, args, {detached: true, stdio: 'ignore', windowsHide: true, windowsVerbatimArguments: command === 'cmd.exe'});
  // A missing command (no xdg-open on a headless Linux) arrives as an async 'error'; it must not crash the helper.
  child.on('error', () => {});
  child.unref();
}

export async function uninstall({dir, port, sea, execPath, platform = process.platform, setAutostart, request, unlink = removeFile, spawnDetached: detach = spawnDetached}) {
  const lines = [];
  const stop = await stopRunning({dir, port, request});
  lines.push(stop.message);
  const stillRunning = !stop.stopped && stop.message !== NOT_RUNNING;
  lines.push((await setAutostart(false)).message);
  for (const name of ['token', 'account', 'setupToken']) await rm(dataFile(dir, name), {force: true});
  lines.push('Removed the bot sign-in from this computer.');
  lines.push(`steam-key.txt (if any) and helper.log are still in ${dir}; delete that folder to remove everything.`);
  if (sea && stillRunning) {
    lines.push('The helper is still running, so its program was not removed. Close it, then run --uninstall again.');
  } else if (sea) {
    if (platform === 'win32' && unsafeForWindows(execPath)) {
      // cmd would expand %VAR% in the path and could delete something else.
      lines.push(`Delete ${execPath} yourself.`);
    } else if (platform === 'win32') {
      // A running .exe cannot delete itself; a hidden cmd removes it once this process has exited.
      detach('cmd.exe', ['/d', '/c', `ping -n 3 127.0.0.1 >nul & del /f /q "${execPath}"`]);
      lines.push('Removed the helper program.');
    } else {
      try {
        await unlink(execPath);
        lines.push('Removed the helper program.');
      } catch {
        lines.push(`Delete ${execPath} yourself.`);
      }
    }
  }
  lines.push("To cancel the saved sign-in everywhere: in the bot account's Steam app, Steam Guard → Deauthorize all other devices.");
  return lines;
}

export function installKind({sea, execPath, installDir}) {
  if (!sea) return 'repo';
  const folder = installDir.replace(/[\\/]+$/, '');
  return execPath.startsWith(`${folder}/`) || execPath.startsWith(`${folder}\\`) ? 'script' : 'download';
}

export function openBrowser(url, {platform = process.platform, spawnDetached: detach = spawnDetached} = {}) {
  try {
    if (platform === 'darwin') detach('open', [url]);
    else if (platform === 'win32') detach('explorer.exe', [url]);
    else detach('xdg-open', [url]);
  } catch { /* the console line with the address is enough */ }
}
