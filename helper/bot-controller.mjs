// helper/bot-controller.mjs
// Owns the bot account: signs it in while Dota runs, takes a new token from the setup page,
// signs out on request and tests the saved token on demand.
import {tokenExpiry} from './bot-status.mjs';
import {startBot} from './gc/bot.mjs';
import {createDotaWatch} from './gc/dota-watch.mjs';

const NO_ANSWER = 'Steam did not answer. Try again.';

export function createBotController({
  loadSteamUser, readToken, deleteToken, isDotaRunning, tokenFile, log, onSecret,
  startBotImpl = startBot, createWatchImpl = createDotaWatch, now = Date.now, checkTimeoutMs = 30000,
}) {
  let token = '', SteamUser = null, watch = null, checking = null;
  let state = 'not-set-up', reason = null;

  // A rejection stays until a new token arrives or a check succeeds; Dota closing must not hide it.
  const follow = (next, why = null) => {
    if (state === 'rejected' && next === 'waiting-for-dota') return;
    state = next;
    reason = next === 'rejected' ? why : null;
  };
  const launch = onStatus => startBotImpl({
    SteamUser, refreshToken: token, tokenFile, log, onStatus,
    onToken: fresh => { token = fresh; onSecret(fresh); },
  });

  async function begin() {
    watch?.stop();
    watch = null;
    token = String((await readToken().catch(() => '')) ?? '').trim();
    state = 'not-set-up'; reason = null;
    if (!token) return;
    onSecret(token);
    try {
      SteamUser = await loadSteamUser();
    } catch {
      state = 'missing-dependency';
      return;
    }
    state = 'waiting-for-dota';
    watch = createWatchImpl({isDotaRunning, startBot: () => launch(follow), log, now, onStop: () => follow('waiting-for-dota')});
  }

  return {
    init: begin,
    async check() { if (watch && !checking) await watch.check(); },
    lookupLobby: async lobbyId => (watch ? watch.lookupLobby(lobbyId) : null),
    async useToken(fresh) { onSecret(fresh); await begin(); },
    async signOut() {
      watch?.stop();
      watch = null;
      await deleteToken();
      token = ''; state = 'not-set-up'; reason = null;
    },
    checkNow() {
      if (!token || !SteamUser) return Promise.resolve({ok: false, reason: 'The bot is not set up.'});
      if (watch?.isActive()) return Promise.resolve(state === 'rejected' ? {ok: false, reason} : {ok: true});
      if (checking) return checking;
      checking = new Promise(resolve => {
        let bot = null, done = null;
        const finish = result => {
          if (done) return;
          done = result;
          clearTimeout(timer);
          bot?.stop();
          if (result.ok) { state = 'waiting-for-dota'; reason = null; }
          else if (result.reason !== NO_ANSWER) { state = 'rejected'; reason = result.reason; }
          resolve(result);
        };
        const timer = setTimeout(() => finish({ok: false, reason: NO_ANSWER}), checkTimeoutMs);
        bot = launch((next, why) => {
          if (next === 'connecting' || next === 'ready') finish({ok: true});
          else if (next === 'rejected') finish({ok: false, reason: why});
        });
        if (done) bot.stop(); // the status arrived while startBot was still returning
      }).finally(() => { checking = null; });
      return checking;
    },
    status: () => ({state, reason, tokenExpiresAt: token ? tokenExpiry(token)?.toISOString() ?? null : null}),
    stop() { watch?.stop(); watch = null; },
  };
}
