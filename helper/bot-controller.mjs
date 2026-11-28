// helper/bot-controller.mjs
// Owns the bot account: signs it in while Dota runs, takes a new token from the setup page,
// signs out on request and tests the saved token on demand.
import {tokenExpiry} from './bot-status.mjs';
import {startBot} from './gc/bot.mjs';
import {createDotaWatch} from './gc/dota-watch.mjs';

const NO_ANSWER = 'Steam did not answer. Try again.';
const START_FAILED = 'Could not start the bot.';

export function createBotController({
  loadSteamUser, readToken, deleteToken, isDotaRunning, tokenFile, log, onSecret,
  startBotImpl = startBot, createWatchImpl = createDotaWatch, now = Date.now, checkTimeoutMs = 30000,
}) {
  let token = '', SteamUser = null, watch = null, checking = null, checkRun = null, ticking = null;
  let gen = 0; // bumped whenever the token changes or is removed; late results from older bots are dropped
  let state = 'not-set-up', reason = null;

  // A rejection stays until a new token arrives or a check succeeds; Dota closing must not hide it.
  const follow = (next, why = null) => {
    if (state === 'rejected' && next === 'waiting-for-dota') return;
    state = next;
    reason = next === 'rejected' ? why : null;
  };
  const launch = (onStatus, live = () => true) => startBotImpl({
    SteamUser, refreshToken: token, tokenFile, log, onStatus,
    onToken: fresh => { if (live()) { token = fresh; onSecret(fresh); } },
  });
  const abortCheck = () => { gen++; checkRun?.abort(); };

  async function begin() {
    abortCheck();
    const mine = gen; // a signOut() during the reads below bumps gen and cancels this start
    watch?.stop();
    watch = null;
    const read = String((await readToken().catch(() => '')) ?? '').trim();
    if (mine !== gen) return;
    token = read;
    state = 'not-set-up'; reason = null;
    if (!token) return;
    onSecret(token);
    try {
      const loaded = await loadSteamUser();
      if (mine !== gen) return;
      SteamUser = loaded;
    } catch {
      if (mine !== gen) return;
      state = 'missing-dependency';
      return;
    }
    state = 'waiting-for-dota';
    watch = createWatchImpl({isDotaRunning, startBot: () => launch(follow), log, now, onStop: () => follow('waiting-for-dota')});
  }

  const alreadySignedIn = () => (state === 'rejected' ? {ok: false, reason} : {ok: true});

  async function runCheck(myGen) {
    if (ticking) await ticking.catch(() => {});
    if (myGen !== gen) return {ok: false, reason: 'Cancelled.'};
    if (watch?.isActive()) return alreadySignedIn();
    return new Promise(resolve => {
      let bot = null, done = false;
      const live = () => !done && myGen === gen;
      const finish = (result, write = true) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        checkRun = null;
        bot?.stop();
        if (write && myGen === gen) {
          if (result.ok) { state = 'waiting-for-dota'; reason = null; }
          else if (result.reason !== NO_ANSWER && result.reason !== START_FAILED) { state = 'rejected'; reason = result.reason; }
        }
        resolve(result);
      };
      const timer = setTimeout(() => finish({ok: false, reason: NO_ANSWER}), checkTimeoutMs);
      checkRun = {abort: () => finish({ok: false, reason: 'Cancelled.'}, false)};
      try {
        bot = launch((next, why) => {
          if (!live()) return;
          if (next === 'connecting' || next === 'ready') finish({ok: true});
          else if (next === 'rejected') finish({ok: false, reason: why});
        }, live);
      } catch {
        finish({ok: false, reason: START_FAILED});
        return;
      }
      if (done) bot?.stop(); // the status arrived while startBot was still returning
    });
  }

  return {
    init: begin,
    async check() {
      if (!watch || checking) return;
      ticking = watch.check().finally(() => { ticking = null; });
      await ticking;
    },
    lookupLobby: async lobbyId => (watch ? watch.lookupLobby(lobbyId) : null),
    async useToken(fresh) { onSecret(fresh); await begin(); },
    async signOut() {
      abortCheck();
      watch?.stop();
      watch = null;
      await deleteToken();
      token = ''; state = 'not-set-up'; reason = null;
    },
    checkNow() {
      if (!token) return Promise.resolve({ok: false, reason: 'The bot is not set up.'});
      if (!SteamUser) return Promise.resolve({ok: false, reason: 'The helper is missing its steam-user dependency.'});
      if (checking) return checking;
      if (watch?.isActive()) return Promise.resolve(alreadySignedIn());
      const run = runCheck(gen).finally(() => { if (checking === run) checking = null; });
      checking = run;
      return run;
    },
    status: () => ({state, reason, tokenExpiresAt: token ? tokenExpiry(token)?.toISOString() ?? null : null}),
    stop() { watch?.stop(); watch = null; },
  };
}
