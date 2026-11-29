// Captain's Draft Board local helper.
// Reads Dota 2's console.log (written when Dota runs with -condebug) to find the
// current lobby, then asks the Dota game coordinator through a separate bot Steam account
// for its players (falling back to the Steam Web API for published games).
// It never reads game memory or injects anything into the game.
import {randomBytes} from 'node:crypto';
import {createServer} from 'node:http';
import {open, readFile, rm, stat} from 'node:fs/promises';
import {homedir} from 'node:os';
import {dirname, join} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {
  DEFAULT_ALLOWED_ORIGINS, corsHeaders, isLocalHost, libraryPathsFromVdf, localAccountFromLoginUsers,
  redact, serverSteamIdFromLog, shapeGcRoster, shapeLiveRoster, steamKeyFrom,
} from './lib.mjs';
import {lastLobbyFromLog} from './gc/lobby-log.mjs';
import {dotaRunningCheck} from './gc/dota-watch.mjs';
import {dataDir, dataFile, installDir, prepareDataDir} from './paths.mjs';
import {VERSION} from './version.mjs';
import {createUpdateCheck} from './update-check.mjs';
import {createSignIn, readBotAccount, saveBotLogin} from './sign-in.mjs';
import {createBotController} from './bot-controller.mjs';
import {createSetupApi} from './setup-api.mjs';
import {autostartState, protectedFolder, setAutostart} from './autostart.mjs';
import {PAGE_CSP, fallbackPage, loadSeaSetupAssets, loadSetupAssets, pageWithToken} from './setup-assets.mjs';
import {installKind, openBrowser, parseCommand, stopRunning, uninstall, writeSetupToken} from './cli.mjs';

const HOST = '127.0.0.1';
const PORT = 8765; // the board links here as LOCAL_HELPER_ORIGIN in web/constants.js
const LOG_TAIL_BYTES = 4 * 1024 * 1024;
const STATUS_PAGE = `<!doctype html><meta charset="utf-8"><title>Captain's Draft Board helper</title>
<body>
<h1>Captain's Draft Board helper is running</h1>
<p>Keep the helper window open while you play. On the board, choose Setup → Enemy scouting → Detect live lineup.</p>
<p><a href="/live-roster">Current live roster status</a></p></body>`;

export function createHelperServer({readConsoleLog, getLocalAccountId, fetchRealtimeStats = null, lookupLobby = null, allowedOrigins = DEFAULT_ALLOWED_ORIGINS, port, log = () => {}, setupApi = null, publicStatus = null, onBoardRequest = () => {}, page = STATUS_PAGE, assets = null}) {
  async function liveRoster() {
    const text = await readConsoleLog();
    if (text == null) return {status: 'waiting', message: 'Dota console log not found. Add -condebug to the Dota 2 launch options and restart Dota.'};
    // First choice: the game coordinator lists the lobby's ten players as soon as picks start.
    if (lookupLobby) {
      const lobby = lastLobbyFromLog(text);
      if (lobby && !lobby.ended) {
        let game = null;
        try {
          game = await lookupLobby(lobby.lobbyId);
        } catch {
          log('The game coordinator lookup failed.');
        }
        const roster = game ? shapeGcRoster(game, lobby) : null;
        if (roster?.status === 'ready') return roster;
        if (!fetchRealtimeStats) return roster || {status: 'waiting', message: 'Asking the Dota game coordinator for your lobby…'};
      } else if (!fetchRealtimeStats) {
        return {status: 'waiting', message: 'Waiting for your next match in the Dota console log.'};
      }
    }
    // Fallback: the Steam Web API, which only covers games Valve publishes for spectating.
    const serverSteamId = serverSteamIdFromLog(text);
    if (!serverSteamId) return {status: 'waiting', message: 'Waiting for a live match in the Dota console log.'};
    const accountId = await getLocalAccountId();
    let stats;
    try {
      stats = await fetchRealtimeStats(serverSteamId);
    } catch (error) {
      const hint = error?.status === 403 ? ' Steam rejected the key; check steam-key.txt.' : '';
      const reason = error?.detail ? ` Steam says: ${error.detail}` : '';
      log(`Steam Web API request failed${error?.status ? ` (HTTP ${error.status})` : ''}.${hint}${reason}`);
      return {status: 'error', message: 'Steam Web API request failed. Check the helper window.'};
    }
    return shapeLiveRoster(stats, accountId);
  }

  async function handle(request, send) {
    if (!isLocalHost(request.headers.host, port || server.address()?.port)) return send(421, {'Content-Type': 'text/plain'}, 'Unknown host');
    if (!URL.canParse(request.url, 'http://localhost')) return send(400, {'Content-Type': 'text/plain'}, 'Bad request');
    const path = new URL(request.url, 'http://localhost').pathname;
    // The setup page's own actions are checked in setup-api.mjs and never get CORS headers.
    if (path.startsWith('/setup/')) return setupApi ? setupApi.handle(request, send) : send(404, {'Content-Type': 'text/plain'}, 'Not found');
    // The setup page's own files: same-origin only, exact names, never CORS-readable.
    if (path.startsWith('/assets/')) {
      const own = server.address()?.port;
      if (request.headers.origin !== undefined && ![`http://127.0.0.1:${own}`, `http://localhost:${own}`].includes(request.headers.origin)) return send(403, {'Content-Type': 'text/plain'}, 'Origin not allowed');
      // A cross-site <script src>/<link> without crossorigin sends no Origin; Sec-Fetch-Site still names it.
      const site = request.headers['sec-fetch-site'];
      if (request.headers.origin === undefined && site && !['none', 'same-origin'].includes(site)) return send(403, {'Content-Type': 'text/plain'}, 'Origin not allowed');
      if (request.method !== 'GET') return send(405, {Allow: 'GET'});
      const asset = assets?.get(path);
      if (!asset) return send(404, {'Content-Type': 'text/plain'}, 'Not found');
      return send(200, {'Content-Type': asset.type, 'X-Content-Type-Options': 'nosniff'}, asset.body);
    }
    const cors = corsHeaders(request.headers.origin, allowedOrigins);
    if (!cors) return send(403, {'Content-Type': 'text/plain'}, 'Origin not allowed');
    const boardPath = path === '/live-roster' || (path === '/status' && publicStatus);
    // Browsers omit Origin on no-cors requests (<img>, mode: 'no-cors'); refuse those from other sites.
    const fetchSite = request.headers['sec-fetch-site'];
    if (boardPath && request.headers.origin === undefined && fetchSite && !['none', 'same-origin'].includes(fetchSite)) return send(403, {'Content-Type': 'text/plain'}, 'Origin not allowed');
    if (path === '/' && request.method === 'GET') return send(200, {'Content-Type': 'text/html; charset=utf-8', 'X-Frame-Options': 'DENY', 'Content-Security-Policy': PAGE_CSP}, page);
    if (!boardPath) return send(404, {...cors, 'Content-Type': 'text/plain'}, 'Not found');
    if (request.method === 'OPTIONS') {
      const preflight = {...cors, 'Access-Control-Allow-Methods': 'GET, OPTIONS', 'Access-Control-Max-Age': '600'};
      if (request.headers['access-control-request-private-network'] === 'true') preflight['Access-Control-Allow-Private-Network'] = 'true';
      return send(204, preflight);
    }
    if (request.method !== 'GET') return send(405, {...cors, Allow: 'GET, OPTIONS'});
    if (path === '/status') return send(200, {...cors, 'Content-Type': 'application/json; charset=utf-8'}, JSON.stringify(publicStatus()));
    if (request.headers.origin !== undefined) onBoardRequest();
    let body;
    try {
      body = await liveRoster();
    } catch {
      log('Could not read the live roster.');
      body = {status: 'error', message: 'The helper could not read the live roster.'};
    }
    send(200, {...cors, 'Content-Type': 'application/json; charset=utf-8'}, JSON.stringify(body));
  }

  const server = createServer((request, response) => {
    const send = (status, headers, body = '') => {
      if (response.headersSent) return;
      response.writeHead(status, {'Cache-Control': 'no-store', ...headers});
      response.end(body);
    };
    handle(request, send).catch(() => send(400, {'Content-Type': 'text/plain'}, 'Bad request'));
  });
  // The setup token exists only once this helper owns the port; main() hands the API over then.
  server.setSetup = ({setupApi: api, page: html, assets: files}) => { setupApi = api; page = html; if (files !== undefined) assets = files; };
  return server;
}

function steamRoots() {
  if (process.env.STEAM_PATH) return [process.env.STEAM_PATH];
  if (process.platform === 'win32') return [join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Steam'), join(process.env.ProgramFiles || 'C:\\Program Files', 'Steam')];
  if (process.platform === 'darwin') return [join(homedir(), 'Library', 'Application Support', 'Steam')];
  return [join(homedir(), '.steam', 'steam'), join(homedir(), '.local', 'share', 'Steam')];
}

const readText = path => readFile(path, 'utf8').catch(() => null);

async function consoleLogCandidates() {
  if (process.env.DOTA_CONSOLE_LOG) return [process.env.DOTA_CONSOLE_LOG];
  const libraries = [];
  for (const root of steamRoots()) libraries.push(root, ...libraryPathsFromVdf(await readText(join(root, 'steamapps', 'libraryfolders.vdf'))));
  return [...new Set(libraries)].map(library => join(library, 'steamapps', 'common', 'dota 2 beta', 'game', 'dota', 'console.log'));
}

// Only the end of the log matters; it can grow large across sessions.
async function readLogTail(path) {
  let file;
  try {
    file = await open(path, 'r');
    const {size} = await file.stat();
    const length = Math.min(size, LOG_TAIL_BYTES);
    const buffer = Buffer.alloc(length);
    await file.read(buffer, 0, length, size - length);
    return buffer.toString('utf8');
  } catch {
    return null;
  } finally {
    await file?.close();
  }
}

async function readConsoleLog() {
  for (const path of await consoleLogCandidates()) {
    const text = await readLogTail(path);
    if (text != null) return text;
  }
  return null;
}

async function consoleLogInfo() {
  for (const path of await consoleLogCandidates()) {
    try {
      return {found: true, modifiedAt: (await stat(path)).mtime.toISOString()};
    } catch { /* try the next Steam library */ }
  }
  return {found: false, modifiedAt: null};
}

async function isSea() {
  try { return (await import('node:sea')).isSea(); } catch { return false; }
}

async function getLocalAccountId() {
  if (/^\d+$/.test(process.env.DOTA_ACCOUNT_ID || '')) return process.env.DOTA_ACCOUNT_ID;
  for (const root of steamRoots()) {
    const account = localAccountFromLoginUsers(await readText(join(root, 'config', 'loginusers.vdf')));
    if (account) return account;
  }
  return null;
}

// The board polls every 5 s; reuse one Steam answer per server for 4 s,
// and back off for 30 s when Steam rejects the key or rate-limits us.
export function steamFetcher(key, fetchImpl = fetch) {
  let cached = {serverSteamId: null, at: 0, result: null};
  let failure = {serverSteamId: null, at: 0, error: null};
  return async serverSteamId => {
    if (failure.serverSteamId === serverSteamId && Date.now() - failure.at < 30000) throw failure.error;
    if (cached.serverSteamId === serverSteamId && Date.now() - cached.at < 4000) return cached.result;
    const url = new URL('https://api.steampowered.com/IDOTA2MatchStats_570/GetRealtimeStats/v1/');
    url.searchParams.set('key', key);
    url.searchParams.set('server_steam_id', serverSteamId);
    let response;
    try {
      response = await fetchImpl(url, {signal: AbortSignal.timeout(10000)});
    } catch (error) {
      throw new Error(redact(error?.message || 'network error', key));
    }
    if (!response.ok) {
      // Steam explains rejected requests in the body (HTML or text); keep a short, key-free reason.
      let reason = '';
      try { reason = String(await response.text()); } catch { /* no readable body */ }
      const detail = redact(reason.slice(0, 4000).replace(/<[^>]*>/g, ' ').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim(), key).slice(0, 200);
      const error = Object.assign(new Error('Steam Web API error'), {status: response.status, detail});
      if ([403, 429].includes(response.status)) failure = {serverSteamId, at: Date.now(), error};
      throw error;
    }
    const result = await response.json().catch(() => ({}));
    cached = {serverSteamId, at: Date.now(), result};
    return result;
  };
}

export async function main() {
  const command = parseCommand(process.argv.slice(2));
  if (command === 'version') { console.log(VERSION); return; }
  if (command === 'help') { console.log('Usage: captains-helper [--setup | --version | --stop | --uninstall]'); return; }
  if (Number(process.versions.node.split('.')[0]) < 20) {
    console.error(`Node.js 20 or newer is required (found ${process.version}). Install the LTS version from https://nodejs.org.`);
    process.exitCode = 1;
    return;
  }
  const rawPort = process.env.HELPER_PORT;
  const port = rawPort ? Number(rawPort) : PORT;
  if (rawPort && !(/^\d+$/.test(rawPort) && port >= 1 && port <= 65535)) {
    console.error('HELPER_PORT must be a number from 1 to 65535.');
    process.exitCode = 1;
    return;
  }
  const dir = dataDir();
  const sea = await isSea();
  const helperDir = dirname(fileURLToPath(import.meta.url));
  if (command === 'stop') { console.log((await stopRunning({dir, port})).message); return; }
  if (command === 'uninstall') {
    for (const line of await uninstall({dir, port, sea, execPath: process.execPath, setAutostart: on => setAutostart(on, {sea})})) console.log(line);
    return;
  }

  const autostarted = process.env.HELPER_AUTOSTART === '1';
  const secrets = [];
  const stamp = () => (autostarted ? `${new Date().toISOString()} ` : '');
  const log = message => console.log(stamp() + secrets.reduce((text, secret) => redact(text, secret), String(message)));
  await prepareDataDir({dir, legacyDir: sea || process.env.HELPER_NO_LEGACY_MIGRATION === '1' ? null : helperDir, log});
  const key = steamKeyFrom(process.env.STEAM_WEB_API_KEY, await readText(dataFile(dir, 'steamKey')));
  if (key && !/^[0-9A-F]{32}$/i.test(key)) {
    console.error(`The Steam Web API key must be 32 letters and digits (0-9, A-F). Check ${dataFile(dir, 'steamKey')}.`);
    process.exitCode = 1;
    return;
  }
  if (key) secrets.push(key);
  const savedAccount = await readBotAccount(dir);
  if (savedAccount) secrets.push(savedAccount);

  const loadSteamUser = async () => (await import('steam-user')).default;
  const controller = createBotController({
    loadSteamUser,
    readToken: () => readText(dataFile(dir, 'token')),
    deleteToken: async () => {
      await rm(dataFile(dir, 'token'), {force: true});
      await rm(dataFile(dir, 'account'), {force: true});
    },
    isDotaRunning: dotaRunningCheck(),
    tokenFile: dataFile(dir, 'token'),
    log,
    onSecret: token => secrets.push(token),
  });
  const signIn = createSignIn({
    loadSteamUser,
    save: (token, accountName) => { secrets.push(accountName); return saveBotLogin({dir, token, accountName}); },
    onSignedIn: token => void controller.useToken(token),
    log,
  });
  const updates = createUpdateCheck({currentVersion: VERSION});
  let boardSeenAt = null;
  let lastLogInfo = {found: false, modifiedAt: null};

  const server = createHelperServer({
    readConsoleLog, getLocalAccountId, fetchRealtimeStats: key ? steamFetcher(key) : null,
    lookupLobby: lobbyId => controller.lookupLobby(lobbyId),
    allowedOrigins: process.env.HELPER_ALLOWED_ORIGINS
      ? process.env.HELPER_ALLOWED_ORIGINS.split(',').map(origin => origin.trim()).filter(Boolean)
      : DEFAULT_ALLOWED_ORIGINS,
    port, log,
    onBoardRequest: () => { boardSeenAt = Date.now(); },
    publicStatus: () => ({version: VERSION, update: updates.available()?.version ?? null, bot: controller.status().state, consoleLog: lastLogInfo.found}),
  });

  const shutdown = () => {
    controller.stop();
    signIn.cancel();
    setTimeout(() => process.exit(0), 300);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
  server.on('error', error => {
    if (error.code === 'EADDRINUSE') {
      console.error(`A helper is already running at http://${HOST}:${port}. Open that address to see it.`);
      // Started at login while another helper is open: stop quietly instead of being restarted.
      process.exitCode = autostarted ? 0 : 1;
    } else {
      console.error(`The helper could not start: ${error?.message ?? error}`);
      process.exitCode = 1;
    }
    setTimeout(() => process.exit(), 300);
  });
  const setupPage = sea
    ? loadSeaSetupAssets((await import('node:sea')).getAsset)
    : await loadSetupAssets(process.env.HELPER_SETUP_PAGE_DIR || join(helperDir, 'setup-page', 'dist'));
  server.listen(port, HOST, async () => {
    // Only now that this helper owns the port: write the page token and let the bot sign in.
    const setupToken = await writeSetupToken(dir).catch(() => {
      log('Could not save the setup token; --stop will not reach this helper.');
      return randomBytes(32).toString('hex');
    });
    server.setSetup({
      page: setupPage ? pageWithToken(setupPage.html, setupToken) : fallbackPage(setupToken),
      assets: setupPage?.assets ?? new Map(),
      setupApi: createSetupApi({
        setupToken, port, signIn, controller, onStop: shutdown,
        autostart: {set: on => setAutostart(on, {sea, startNow: false}), state: () => autostartState({sea})},
        getState: async () => {
          lastLogInfo = await consoleLogInfo();
          return {
            version: VERSION,
            update: updates.available(),
            installKind: installKind({sea, execPath: process.execPath, installDir: installDir()}),
            consoleLog: lastLogInfo,
            dotaRunning: await dotaRunningCheck()().catch(() => null),
            bot: {...controller.status(), accountName: await readBotAccount(dir)},
            signIn: signIn.state(),
            boardSeenAt: boardSeenAt ? new Date(boardSeenAt).toISOString() : null,
            autostart: {
              ...(await autostartState({sea})),
              protectedFolder: process.platform === 'darwin' ? protectedFolder(sea ? dirname(process.execPath) : helperDir) : null,
            },
          };
        },
      }),
    });
    await controller.init();
    void controller.check();
    setInterval(() => void controller.check(), 15000).unref();
    if (process.env.HELPER_NO_UPDATE_CHECK !== '1') {
      void updates.check();
      setInterval(() => void updates.check(), 3600000).unref();
    }
    lastLogInfo = await consoleLogInfo();
    const url = `http://${HOST}:${port}/`;
    console.log(`Captain's Draft Board helper ${VERSION} running at ${url}`);
    if (!setupPage) log(sea ? 'The setup page inside this helper could not be read; serving a short help page.' : 'Setup page not built; serving a short help page. Run npm run build:helper-page in the repository.');
    console.log(lastLogInfo.found ? 'Dota console log found.' : 'Dota console log not found yet. Add -condebug to the Dota 2 launch options, or set DOTA_CONSOLE_LOG.');
    const botState = controller.status().state;
    if (botState === 'not-set-up') console.log(`Bot not set up yet. Open ${url} to sign it in.`);
    if (botState === 'missing-dependency') console.log('The bot needs one dependency. Run this once in the helper folder:  npm ci --ignore-scripts');
    if ((command === 'setup' || (botState === 'not-set-up' && !autostarted)) && process.env.HELPER_NO_BROWSER !== '1') openBrowser(url);
    if (!autostarted) console.log('Keep this window open while you play. Press Ctrl+C to stop.');
  });
}

// Run when started as a script (node server.mjs). Inside the single-file build, sea-entry.mjs starts it instead.
if (!globalThis.__CAPTAINS_HELPER_BUNDLE__ && process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => {
    console.error(`The helper could not start: ${error?.message ?? error}`);
    process.exitCode = 1;
  });
}
