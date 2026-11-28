// Signs in the separate bot Steam account from the setup page. The password goes straight to
// Steam and is dropped; only Steam's sign-in token and the account name are saved.
import {chmod, readFile, writeFile} from 'node:fs/promises';
import {saveToken} from './gc/bot.mjs';
import {dataFile} from './paths.mjs';

export async function saveBotLogin({dir, token, accountName}) {
  await saveToken(dataFile(dir, 'token'), token);
  const accountFile = dataFile(dir, 'account');
  await writeFile(accountFile, JSON.stringify({accountName}), {mode: 0o600});
  await chmod(accountFile, 0o600);
}

export async function readBotAccount(dir) {
  try {
    const name = JSON.parse(await readFile(dataFile(dir, 'account'), 'utf8'))?.accountName;
    return typeof name === 'string' && name ? name : null;
  } catch {
    return null;
  }
}

const ACCOUNT_NAME = /^[A-Za-z0-9_]{2,64}$/;
const GUARD_CODE = /^[A-Z0-9]{5}$/;

export function createSignIn({loadSteamUser, save, onSignedIn, log, timeoutMs = 300000}) {
  let state = {step: 'idle'};
  let session = null; // {user, guard, timer}
  let attempt = 0; // bumped by every start() and cancel(); an older attempt must not touch state

  function end(next) {
    if (session) {
      clearTimeout(session.timer);
      session.user.removeAllListeners();
      session.user.on('error', () => {});
      session.user.logOff();
      session = null;
    }
    if (next) state = next;
  }

  return {
    state: () => state,
    cancel: () => { ++attempt; end({step: 'idle'}); },
    async start({accountName, password} = {}) {
      if (typeof accountName !== 'string' || !ACCOUNT_NAME.test(accountName)) throw new Error('Enter the bot account name (letters, digits, underscore).');
      if (typeof password !== 'string' || !password || password.length > 200) throw new Error('Enter the bot account password.');
      const mine = ++attempt;
      end();
      const SteamUser = await loadSteamUser();
      if (mine !== attempt) return state;
      const user = new SteamUser({dataDirectory: null, autoRelogin: false});
      const current = {user, guard: null, timer: null};
      current.timer = setTimeout(() => { if (session === current) end({step: 'failed', reason: 'Timed out. Try again.'}); }, timeoutMs);
      current.timer.unref?.();
      session = current;
      state = {step: 'signing-in'};
      user.on('steamGuard', (domain, callback, lastCodeWrong) => {
        if (session !== current) return;
        current.guard = callback;
        state = {step: 'code', kind: domain ? 'email' : 'app', domain: domain || null, wrongCode: !!lastCodeWrong};
      });
      user.on('refreshToken', async token => {
        if (session !== current) return;
        end();
        try {
          await save(token, accountName);
          if (mine !== attempt) return;
          state = {step: 'done', accountName};
          onSignedIn(token);
          log('Bot signed in from the setup page.');
        } catch {
          if (mine !== attempt) return;
          state = {step: 'failed', reason: 'Could not save the sign-in token.'};
        }
      });
      user.on('error', error => {
        if (session !== current) return;
        end({step: 'failed', reason: SteamUser.EResult?.[error?.eresult] || 'unknown error'});
      });
      user.logOn({accountName, password});
      return state;
    },
    submitCode(code) {
      if (state.step !== 'code' || !session?.guard) throw new Error('No Steam Guard code is expected right now.');
      const value = String(code ?? '').trim().toUpperCase();
      if (!GUARD_CODE.test(value)) throw new Error('A Steam Guard code has 5 letters or digits.');
      const callback = session.guard;
      session.guard = null;
      state = {step: 'signing-in'};
      callback(value);
      return state;
    },
  };
}
